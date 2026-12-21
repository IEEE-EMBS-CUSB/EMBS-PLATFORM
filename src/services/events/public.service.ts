import { and, asc, eq, ne, sql } from "drizzle-orm";
import { db, withTransaction, type AppDatabase } from "@/db";
import * as schema from "@/db/schema";
import type {
  CampaignBrandingConfig,
  CustomAnswersMap,
  CustomFieldDefinition,
} from "@/db/schema/events";
import {
  removeCloudinaryFile,
  uploadEventAsset,
  type CloudinaryResourceType,
} from "@/lib/cloudinary";
import {
  buildBookingConfirmationEmail,
  buildRegistrationConfirmationEmail,
  buildRegistrationReceivedEmail,
} from "@/lib/event-email-templates";
import {
  buildAttendeeTicketUrl,
  verifyAttendeeTicketToken,
} from "@/lib/event-ticket-token";
import {
  buildPublicEventUrl,
  resolveEventsOrigin,
} from "@/lib/events-routing";
import {
  buildSessionSlots,
  computeSessionCapacity,
  formatCairoEventDateTime,
  formatCairoSlotTime,
  validateSlotSelection,
  type SessionSlotInfo,
} from "@/lib/events-slots";
import {
  ALLOWED_PDF_MIME_TYPE,
  buildCustomFieldsSchema,
  isValidEgyptianNationalId,
  parseEgyptianPhone,
  validateAttendeeName,
  validateMultipartFiles,
} from "@/lib/events-validation";
import { validateEmailWithMx, type MxResolver } from "@/lib/events-email-mx";
import { sendEventEmail } from "@/lib/mailer";
import {
  checkRateLimit,
  consumeRateLimit,
  RATE_LIMIT_POLICIES,
} from "@/lib/rate-limit";
import { recordEventAudit, resolveCampaignAccess } from "./access.service";

const OTHER_SENTINEL_NAME = "Other";

export function resolvePortalOrigin(): string {
  const explicit =
    process.env.FRONTEND_URL?.trim() ||
    process.env.NEXT_PUBLIC_SITE_URL?.trim();
  if (explicit) {
    return explicit.replace(/\/+$/, "");
  }

  const vercelHost =
    process.env.VERCEL_ENV === "production"
      ? process.env.VERCEL_PROJECT_PRODUCTION_URL?.trim() ||
        process.env.VERCEL_URL?.trim()
      : process.env.VERCEL_BRANCH_URL?.trim() ||
        process.env.VERCEL_URL?.trim();

  if (vercelHost) {
    const withProtocol = /^https?:\/\//i.test(vercelHost)
      ? vercelHost
      : `https://${vercelHost}`;
    return withProtocol.replace(/\/+$/, "");
  }

  return "http://localhost:3000";
}

export function resolvePublicEventsOrigin(): string {
  return resolveEventsOrigin(resolvePortalOrigin());
}

export function buildAttendeeCheckInUrl(slug: string, registrationId: string): string {
  return `${resolvePortalOrigin()}/events-admin/${encodeURIComponent(slug)}/attendees/${encodeURIComponent(registrationId)}?scan=1`;
}

export interface UploadedRegistrationFile {
  fieldName: string;
  buffer: Buffer;
  mimeType: string;
  size: number;
  originalName?: string;
}

export interface PublicCampaignAvailability {
  slug: string;
  title: string;
  description: string | null;
  locationName: string | null;
  locationUrl: string | null;
  startsAt: string | null;
  endsAt: string | null;
  registrationDeadline: string | null;
  isRegistrationOpen: boolean;
  registrationClosedReason: string | null;
  isBookingOpen: boolean;
  hasSessions: boolean;
  requiresNationalId: boolean;
  requiresUniversity: boolean;
  requiresFaculty: boolean;
  requiresMajor: boolean;
  maxRegistrations: number | null;
  registeredCount: number;
  remainingRegistrations: number | null;
  registerUrl: string;
  sessions: Array<{
    id: string;
    name: string;
    category: string;
    date: string;
    durationMinutes: number;
    description: string | null;
    location: string | null;
    instructorName?: string | null;
    slotDurationMinutes: number;
    parallelCapacity: number;
    bookingLimit: number;
    bookedCount: number;
    remainingSlots: number;
    isFull: boolean;
    bookingUrl: string;
    slots?: SessionSlotInfo[];
  }>;
}

export async function findCampaignByAnySlug(slug: string) {
  const normalized = slug.trim().toLowerCase();
  if (!normalized) return null;

  const [direct] = await db
    .select()
    .from(schema.campaigns)
    .where(eq(schema.campaigns.slug, normalized))
    .limit(1);

  if (direct) return direct;

  const [aliased] = await db
    .select({ campaign: schema.campaigns })
    .from(schema.campaignSlugAliases)
    .innerJoin(
      schema.campaigns,
      eq(schema.campaignSlugAliases.campaignId, schema.campaigns.id)
    )
    .where(eq(schema.campaignSlugAliases.slug, normalized))
    .limit(1);

  return aliased?.campaign ?? null;
}

export async function getPublishedCampaignBySlug(slug: string) {
  const campaign = await findCampaignByAnySlug(slug);
  if (!campaign || campaign.status !== "published") {
    return null;
  }
  return campaign;
}

/**
 * Resolves a public event page for either:
 * 1) Any visitor when the campaign is `published` (matching primary slug or alias), OR
 * 2) Authorized preview when the campaign is `draft` and `sessionPersonId` is Master Admin
 *    or an assigned Event Lead for that campaign.
 */
export async function resolvePublicOrDraftPreviewCampaign(
  slug: string,
  sessionPersonId?: string | null
): Promise<{
  campaign: typeof schema.campaigns.$inferSelect;
  isDraftPreview: boolean;
} | null> {
  const campaign = await findCampaignByAnySlug(slug);
  if (!campaign) return null;

  if (campaign.status === "published") {
    return { campaign, isDraftPreview: false };
  }

  if (campaign.status === "draft" && sessionPersonId) {
    const access = await resolveCampaignAccess(sessionPersonId, {
      id: campaign.id,
    });
    if (access && (access.actor.isMasterAdmin || access.staffRole === "lead")) {
      return { campaign, isDraftPreview: true };
    }
  }

  return null;
}

export async function getRegistrationLookupOptions() {
  const [universitiesList, facultiesList] = await Promise.all([
    db
      .select({ id: schema.universities.id, name: schema.universities.name })
      .from(schema.universities)
      .where(ne(schema.universities.name, OTHER_SENTINEL_NAME))
      .orderBy(asc(schema.universities.name)),
    db
      .select({ id: schema.faculties.id, name: schema.faculties.name })
      .from(schema.faculties)
      .where(ne(schema.faculties.name, OTHER_SENTINEL_NAME))
      .orderBy(asc(schema.faculties.name)),
  ]);

  return {
    universities: universitiesList,
    faculties: facultiesList,
  };
}

export async function getPublicCampaignAvailability(
  slug: string,
  options?: { allowDraftPreviewForPersonId?: string | null }
): Promise<PublicCampaignAvailability | null> {
  const campaign = options?.allowDraftPreviewForPersonId
    ? (
        await resolvePublicOrDraftPreviewCampaign(
          slug,
          options.allowDraftPreviewForPersonId
        )
      )?.campaign ?? null
    : await getPublishedCampaignBySlug(slug);
  if (!campaign) return null;

  const now = new Date();
  const [{ count: registeredCount }] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(schema.eventRegistrations)
    .where(eq(schema.eventRegistrations.campaignId, campaign.id));

  const deadlinePassed =
    campaign.registrationDeadline !== null &&
    now.getTime() > campaign.registrationDeadline.getTime();
  const limitReached =
    campaign.maxRegistrations !== null &&
    registeredCount >= campaign.maxRegistrations;
  const effectiveRegistrationOpen =
    campaign.isRegistrationOpen && !deadlinePassed && !limitReached;

  const registrationClosedReason = !campaign.isRegistrationOpen
    ? "Registration has been closed by the event organizers."
    : deadlinePassed
      ? "The registration deadline for this event has passed."
      : limitReached
        ? "All available registration spots have been filled."
        : null;

  const remainingRegistrations =
    campaign.maxRegistrations !== null
      ? Math.max(0, campaign.maxRegistrations - registeredCount)
      : null;

  const sessionsRows = campaign.hasSessions
    ? await db
        .select()
        .from(schema.campaignSessions)
        .where(
          and(
            eq(schema.campaignSessions.campaignId, campaign.id),
            eq(schema.campaignSessions.isShown, true)
          )
        )
        .orderBy(asc(schema.campaignSessions.date), asc(schema.campaignSessions.name))
    : [];

  const bookingsRows =
    sessionsRows.length > 0
      ? await db
          .select({
            sessionId: schema.eventBookings.sessionId,
            slotStart: schema.eventBookings.slotStart,
          })
          .from(schema.eventBookings)
          .innerJoin(
            schema.campaignSessions,
            eq(schema.eventBookings.sessionId, schema.campaignSessions.id)
          )
          .where(eq(schema.campaignSessions.campaignId, campaign.id))
      : [];

  const bookingsBySession = new Map<string, (Date | null)[]>();
  for (const b of bookingsRows) {
    const arr = bookingsBySession.get(b.sessionId) ?? [];
    arr.push(b.slotStart);
    bookingsBySession.set(b.sessionId, arr);
  }

  const origin = resolvePublicEventsOrigin();

  const sessions = sessionsRows.map((s) => {
    const sessionBookings = bookingsBySession.get(s.id) ?? [];
    const bookedCount = sessionBookings.length;
    const totalCapacity = computeSessionCapacity(s);
    const remainingSlots = Math.max(0, totalCapacity - bookedCount);
    const slots =
      s.slotDurationMinutes > 0
        ? buildSessionSlots({
            date: s.date,
            durationMinutes: s.durationMinutes,
            slotDurationMinutes: s.slotDurationMinutes,
            parallelCapacity: s.parallelCapacity,
            bookedSlotStarts: sessionBookings,
          })
        : undefined;

    return {
      id: s.id,
      name: s.name,
      category: s.category,
      date: s.date.toISOString(),
      durationMinutes: s.durationMinutes,
      description: s.description,
      location: s.location,
      instructorName: s.instructorName,
      slotDurationMinutes: s.slotDurationMinutes,
      parallelCapacity: s.parallelCapacity,
      bookingLimit: totalCapacity,
      bookedCount,
      remainingSlots,
      isFull: remainingSlots === 0,
      bookingUrl: buildPublicEventUrl(
        origin,
        campaign.slug,
        `sessions/${encodeURIComponent(s.id)}`
      ),
      ...(slots ? { slots } : {}),
    };
  });

  return {
    slug: campaign.slug,
    title: campaign.title,
    description: campaign.description,
    locationName: campaign.locationName,
    locationUrl: campaign.locationUrl,
    startsAt: campaign.startsAt?.toISOString() ?? null,
    endsAt: campaign.endsAt?.toISOString() ?? null,
    registrationDeadline: campaign.registrationDeadline?.toISOString() ?? null,
    isRegistrationOpen: effectiveRegistrationOpen,
    registrationClosedReason,
    isBookingOpen: campaign.hasSessions && campaign.isBookingOpen,
    hasSessions: campaign.hasSessions,
    requiresNationalId: campaign.requiresNationalId,
    requiresUniversity: campaign.requiresUniversity,
    requiresFaculty: campaign.requiresFaculty,
    requiresMajor: campaign.requiresMajor,
    maxRegistrations: campaign.maxRegistrations,
    registeredCount,
    remainingRegistrations,
    registerUrl: buildPublicEventUrl(origin, campaign.slug, "register"),
    sessions,
  };
}

async function resolveUniversityOrFaculty(
  tx: AppDatabase,
  rawId: string | number | null | undefined,
  otherName: string | null | undefined,
  kind: "university" | "faculty"
): Promise<{ id: number; otherName: string | null }> {
  const isOther =
    rawId === 0 ||
    rawId === "0" ||
    (typeof rawId === "string" && rawId.trim().toLowerCase() === "other");

  if (isOther) {
    const trimmed = (otherName ?? "").trim();
    if (!trimmed) {
      throw new Error(
        `Please enter your ${kind} name when selecting "Other".`
      );
    }
    if (kind === "university") {
      await tx
        .insert(schema.universities)
        .values({ name: OTHER_SENTINEL_NAME })
        .onConflictDoNothing();
      const [row] = await tx
        .select({ id: schema.universities.id })
        .from(schema.universities)
        .where(eq(schema.universities.name, OTHER_SENTINEL_NAME))
        .limit(1);
      return { id: row.id, otherName: trimmed };
    }

    await tx
      .insert(schema.faculties)
      .values({ name: OTHER_SENTINEL_NAME })
      .onConflictDoNothing();
    const [row] = await tx
      .select({ id: schema.faculties.id })
      .from(schema.faculties)
      .where(eq(schema.faculties.name, OTHER_SENTINEL_NAME))
      .limit(1);
    return { id: row.id, otherName: trimmed };
  }

  const parsedId = Number(rawId);
  if (!Number.isInteger(parsedId) || parsedId <= 0) {
    throw new Error(`Please select a valid ${kind}.`);
  }

  const table = kind === "university" ? schema.universities : schema.faculties;
  const [existing] = await tx
    .select({ id: table.id })
    .from(table)
    .where(eq(table.id, parsedId))
    .limit(1);

  if (!existing) {
    throw new Error(`Selected ${kind} was not found.`);
  }

  return { id: existing.id, otherName: null };
}

export interface RegisterForCampaignDeps {
  resolveMx?: MxResolver;
  uploadAsset?: typeof uploadEventAsset;
  removeAsset?: typeof removeCloudinaryFile;
  sendEmail?: typeof sendEventEmail;
}

export async function registerForCampaign(
  input: {
    slug: string;
    name: string;
    email: string;
    phone: string;
    nationalId?: string | null;
    isMale: boolean | string | null | undefined;
    universityId?: string | number | null;
    facultyId?: string | number | null;
    otherUniversityName?: string | null;
    otherFacultyName?: string | null;
    major?: string | null;
    customAnswers?: Record<string, unknown>;
    files?: UploadedRegistrationFile[];
  },
  deps: RegisterForCampaignDeps = {}
): Promise<
  | {
      ok: true;
      registrationId: string;
      autoApproved: boolean;
      ticketUrl?: string;
      message: string;
    }
  | { ok: false; status: number; error: string }
> {
  const campaign = await getPublishedCampaignBySlug(input.slug);
  if (!campaign) {
    return { ok: false, status: 404, error: "Event not found." };
  }

  if (!campaign.isRegistrationOpen) {
    return {
      ok: false,
      status: 400,
      error: "Registration for this event is currently closed.",
    };
  }

  if (
    campaign.registrationDeadline &&
    Date.now() > campaign.registrationDeadline.getTime()
  ) {
    return {
      ok: false,
      status: 400,
      error: "The registration deadline for this event has passed.",
    };
  }

  // Mandatory core fields (academic fields are toggleable per campaign)
  const nameCheck = validateAttendeeName(input.name);
  if (!nameCheck.ok) {
    return { ok: false, status: 400, error: nameCheck.error };
  }
  const name = nameCheck.value;
  const email = (input.email ?? "").trim().toLowerCase();
  const trimmedMajor = (input.major ?? "").trim();

  if (campaign.requiresMajor && !trimmedMajor) {
    return { ok: false, status: 400, error: "Major / department is required." };
  }
  const major = campaign.requiresMajor ? trimmedMajor : null;

  let isMale: boolean;
  if (input.isMale === true || input.isMale === "true" || input.isMale === "male") {
    isMale = true;
  } else if (
    input.isMale === false ||
    input.isMale === "false" ||
    input.isMale === "female"
  ) {
    isMale = false;
  } else {
    return { ok: false, status: 400, error: "Gender is required." };
  }

  const normalizedPhone = parseEgyptianPhone(input.phone);
  if (!normalizedPhone) {
    return {
      ok: false,
      status: 400,
      error: "Please enter a valid Egyptian mobile phone number.",
    };
  }

  const emailOk = await validateEmailWithMx(email, deps.resolveMx);
  if (!emailOk) {
    return {
      ok: false,
      status: 400,
      error: "Please enter a valid email address with an active mail domain.",
    };
  }

  let nationalId: string | null = null;
  if (campaign.requiresNationalId) {
    const nid = (input.nationalId ?? "").trim();
    if (!isValidEgyptianNationalId(nid)) {
      return {
        ok: false,
        status: 400,
        error: "Please enter a valid 14-digit Egyptian National ID.",
      };
    }
    nationalId = nid;
  } else if (input.nationalId && input.nationalId.trim()) {
    const nid = input.nationalId.trim();
    if (!isValidEgyptianNationalId(nid)) {
      return {
        ok: false,
        status: 400,
        error: "Provided National ID is invalid.",
      };
    }
    nationalId = nid;
  }

  // Dynamic custom fields validation
  const customFields = (campaign.customFieldsJson ?? []) as CustomFieldDefinition[];
  const customSchema = buildCustomFieldsSchema(customFields);
  const parsedCustom = customSchema.safeParse(input.customAnswers ?? {});
  if (!parsedCustom.success) {
    const firstIssue = parsedCustom.error.issues[0];
    return {
      ok: false,
      status: 400,
      error: firstIssue?.message || "Please check your custom form answers.",
    };
  }

  // Multipart files inspection & validation
  const files = input.files ?? [];
  const fileByField = new Map<string, UploadedRegistrationFile>();
  for (const f of files) {
    fileByField.set(f.fieldName, f);
  }

  const fileDescriptors: Array<{
    fieldName: string;
    mimeType: string;
    size: number;
    allowPdf?: boolean;
    buffer?: Buffer;
  }> = [];

  if (campaign.requiresNationalId) {
    const nidFile = fileByField.get("nationalIdImg");
    if (!nidFile) {
      return {
        ok: false,
        status: 400,
        error: "National ID photo is required.",
      };
    }
    fileDescriptors.push({
      fieldName: "National ID photo",
      mimeType: nidFile.mimeType,
      size: nidFile.size,
      allowPdf: false,
      buffer: nidFile.buffer,
    });
  }

  if (campaign.requiresPayment) {
    const payFile = fileByField.get("paymentImg");
    if (!payFile) {
      return {
        ok: false,
        status: 400,
        error: "Payment receipt image is required.",
      };
    }
    fileDescriptors.push({
      fieldName: "Payment receipt",
      mimeType: payFile.mimeType,
      size: payFile.size,
      allowPdf: false,
      buffer: payFile.buffer,
    });
  }

  const customFileFields = customFields.filter(
    (f) => f.type === "image" || f.type === "pdf"
  );
  for (const cf of customFileFields) {
    const uploaded = fileByField.get(`custom_${cf.key}`);
    if (!uploaded) {
      if (cf.required) {
        return {
          ok: false,
          status: 400,
          error: `${cf.label} upload is required.`,
        };
      }
      continue;
    }
    fileDescriptors.push({
      fieldName: cf.label,
      mimeType: uploaded.mimeType,
      size: uploaded.size,
      allowPdf: cf.type === "pdf",
      buffer: uploaded.buffer,
    });
  }

  const fileValidation = validateMultipartFiles(fileDescriptors);
  if (!fileValidation.ok) {
    return { ok: false, status: 400, error: fileValidation.error };
  }

  // Per-email cooldown across campaigns BEFORE uploading or inserting so no
  // accepted registration ever has its confirmation email dropped.
  const emailCooldownKey = `event_reg:email:${email}`;
  const emailCooldown = await checkRateLimit(
    emailCooldownKey,
    RATE_LIMIT_POLICIES.eventRegisterEmail
  );
  if (!emailCooldown.allowed) {
    const minutes = Math.max(1, Math.ceil(emailCooldown.retryAfterSeconds / 60));
    return {
      ok: false,
      status: 429,
      error: `Too many registrations for this email address recently. Please wait ${minutes} minute${minutes === 1 ? "" : "s"} and try again.`,
    };
  }

  // Validate enabled university and faculty BEFORE uploading to Cloudinary so
  // invalid lookup IDs never waste Cloudinary uploads.
  try {
    if (campaign.requiresUniversity) {
      await resolveUniversityOrFaculty(
        db,
        input.universityId,
        input.otherUniversityName,
        "university"
      );
    }
    if (campaign.requiresFaculty) {
      await resolveUniversityOrFaculty(
        db,
        input.facultyId,
        input.otherFacultyName,
        "faculty"
      );
    }
  } catch (lookupErr) {
    return {
      ok: false,
      status: 400,
      error:
        lookupErr instanceof Error
          ? lookupErr.message
          : "Please select a valid university and faculty.",
    };
  }

  // Early duplicate / capacity check BEFORE uploading to Cloudinary to avoid wasteful uploads
  const [{ count: preCount }] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(schema.eventRegistrations)
    .where(eq(schema.eventRegistrations.campaignId, campaign.id));

  if (
    campaign.maxRegistrations !== null &&
    preCount >= campaign.maxRegistrations
  ) {
    return {
      ok: false,
      status: 400,
      error: "Maximum registration limit has been reached for this event.",
    };
  }

  const [dupEmail] = await db
    .select({ id: schema.eventRegistrations.id })
    .from(schema.eventRegistrations)
    .where(
      and(
        eq(schema.eventRegistrations.campaignId, campaign.id),
        sql`lower(${schema.eventRegistrations.email}) = ${email}`
      )
    )
    .limit(1);

  if (dupEmail) {
    return {
      ok: false,
      status: 409,
      error: "A registration with this email address already exists for this event.",
    };
  }

  if (nationalId) {
    const [dupNid] = await db
      .select({ id: schema.eventRegistrations.id })
      .from(schema.eventRegistrations)
      .where(
        and(
          eq(schema.eventRegistrations.campaignId, campaign.id),
          eq(schema.eventRegistrations.nationalId, nationalId)
        )
      )
      .limit(1);
    if (dupNid) {
      return {
        ok: false,
        status: 409,
        error: "A registration with this National ID already exists for this event.",
      };
    }
  }

  // Upload assets to Cloudinary with strict rollback tracking
  const uploadFn = deps.uploadAsset ?? uploadEventAsset;
  const removeFn = deps.removeAsset ?? removeCloudinaryFile;
  const uploadedUrls: string[] = [];

  const cleanupUploadedAssets = async () => {
    await Promise.all(
      uploadedUrls.map((url) => removeFn(url).catch(() => undefined))
    );
  };

  let nationalIdImgUrl: string | null = null;
  let paymentImgUrl: string | null = null;
  const finalCustomAnswers: CustomAnswersMap = {
    ...(parsedCustom.data as CustomAnswersMap),
  };

  const folderBase = `events/${campaign.slug}/registrations`;

  try {
    const uploadTasks: Array<Promise<void>> = [];

    const nidFile = fileByField.get("nationalIdImg");
    if (campaign.requiresNationalId && nidFile) {
      uploadTasks.push(
        uploadFn({
          buffer: nidFile.buffer,
          folder: `${folderBase}/national-ids`,
          resourceType: "image",
        }).then((url) => {
          nationalIdImgUrl = url;
          uploadedUrls.push(url);
        })
      );
    }

    const payFile = fileByField.get("paymentImg");
    if (campaign.requiresPayment && payFile) {
      uploadTasks.push(
        uploadFn({
          buffer: payFile.buffer,
          folder: `${folderBase}/payments`,
          resourceType: "image",
        }).then((url) => {
          paymentImgUrl = url;
          uploadedUrls.push(url);
        })
      );
    }

    for (const cf of customFileFields) {
      const uploaded = fileByField.get(`custom_${cf.key}`);
      if (!uploaded) continue;
      const resourceType: CloudinaryResourceType =
        uploaded.mimeType === ALLOWED_PDF_MIME_TYPE ? "raw" : "image";
      uploadTasks.push(
        uploadFn({
          buffer: uploaded.buffer,
          folder: `${folderBase}/custom/${cf.key}`,
          resourceType,
        }).then((url) => {
          uploadedUrls.push(url);
          finalCustomAnswers[cf.key] = url;
        })
      );
    }

    const settled = await Promise.allSettled(uploadTasks);
    const failed = settled.find((r) => r.status === "rejected");
    if (failed && failed.status === "rejected") {
      throw failed.reason;
    }
  } catch (err) {
    console.error("Event registration upload failed:", err);
    await cleanupUploadedAssets();
    return {
      ok: false,
      status: 400,
      error:
        "Failed to upload one of your files. Please verify file formats and sizes (max 2 MB each, 4 MB total) and try again.",
    };
  }

  // Transactional DB insert with capacity re-check + automatic Cloudinary rollback on failure
  const autoApproved = !campaign.requiresApproval;
  const now = new Date();

  let createdRegistration: typeof schema.eventRegistrations.$inferSelect;
  try {
    createdRegistration = await withTransaction(async (tx) => {
      // Lock campaign row to serialize capacity check under concurrency
      await tx.execute(
        sql`SELECT id FROM campaigns WHERE id = ${campaign.id} FOR UPDATE`
      );

      if (campaign.maxRegistrations !== null) {
        const [{ count }] = await tx
          .select({ count: sql<number>`count(*)::int` })
          .from(schema.eventRegistrations)
          .where(eq(schema.eventRegistrations.campaignId, campaign.id));
        if (count >= campaign.maxRegistrations) {
          throw new Error("CAPACITY_REACHED");
        }
      }

      const resolvedUni = campaign.requiresUniversity
        ? await resolveUniversityOrFaculty(
            tx,
            input.universityId,
            input.otherUniversityName,
            "university"
          )
        : null;
      const resolvedFac = campaign.requiresFaculty
        ? await resolveUniversityOrFaculty(
            tx,
            input.facultyId,
            input.otherFacultyName,
            "faculty"
          )
        : null;

      const [inserted] = await tx
        .insert(schema.eventRegistrations)
        .values({
          campaignId: campaign.id,
          name,
          email,
          phone: normalizedPhone,
          nationalId,
          isMale,
          universityId: resolvedUni?.id ?? null,
          facultyId: resolvedFac?.id ?? null,
          otherUniversityName: resolvedUni?.otherName ?? null,
          otherFacultyName: resolvedFac?.otherName ?? null,
          major,
          nationalIdImg: nationalIdImgUrl,
          paymentImg: paymentImgUrl,
          customAnswersJson: finalCustomAnswers,
          fieldVerificationsJson: {},
          approvedAt: autoApproved ? now : null,
          approvedBy: null,
        })
        .returning();

      if (autoApproved) {
        await recordEventAudit(
          {
            campaignId: campaign.id,
            actorPersonId: null,
            action: "registration.auto_approved",
            targetType: "registration",
            targetId: inserted.id,
            targetLabel: `${inserted.name} (${inserted.email})`,
            metadataJson: { email: inserted.email },
          },
          tx
        );
      }

      return inserted;
    });
  } catch (err: unknown) {
    await cleanupUploadedAssets();
    const message = err instanceof Error ? err.message : "";
    if (message === "CAPACITY_REACHED") {
      return {
        ok: false,
        status: 400,
        error: "Maximum registration limit has been reached for this event.",
      };
    }
    if (
      message.includes("Please enter your") ||
      message.includes("Please select a valid") ||
      message.includes("was not found")
    ) {
      return { ok: false, status: 400, error: message };
    }
    const pgCode =
      (err as { code?: string; cause?: { code?: string } })?.code ??
      (err as { cause?: { code?: string } })?.cause?.code;
    if (pgCode === "23505") {
      return {
        ok: false,
        status: 409,
        error:
          "A registration with this email or National ID already exists for this event.",
      };
    }
    console.error("Registration DB insert failed:", err);
    return {
      ok: false,
      status: 500,
      error: "Unable to complete registration right now. Please try again.",
    };
  }

  const manageTicketUrl = buildAttendeeTicketUrl(
    resolvePublicEventsOrigin(),
    campaign.slug,
    campaign.id,
    createdRegistration.id
  );

  // Record email cooldown usage now that the registration is persisted
  await consumeRateLimit(
    emailCooldownKey,
    RATE_LIMIT_POLICIES.eventRegisterEmail
  );

  // Send either immediate confirmation (with inline CID QR) when auto-approved,
  // or a "Registration Received" acknowledgment (without QR) while awaiting approval.
  try {
    const emailPayload = autoApproved
      ? await buildRegistrationConfirmationEmail({
          attendeeName: createdRegistration.name,
          campaignTitle: campaign.title,
          campaignDateLabel: campaign.startsAt
            ? formatCairoEventDateTime(campaign.startsAt)
            : null,
          locationName: campaign.locationName,
          manageTicketUrl,
          checkInUrl: buildAttendeeCheckInUrl(
            campaign.slug,
            createdRegistration.id
          ),
          branding: (campaign.brandingJson ?? {}) as CampaignBrandingConfig,
        })
      : buildRegistrationReceivedEmail({
          attendeeName: createdRegistration.name,
          campaignTitle: campaign.title,
          campaignDateLabel: campaign.startsAt
            ? formatCairoEventDateTime(campaign.startsAt)
            : null,
          locationName: campaign.locationName,
          manageTicketUrl,
          branding: (campaign.brandingJson ?? {}) as CampaignBrandingConfig,
        });

    const sendRes = await (deps.sendEmail ?? sendEventEmail)({
      to: createdRegistration.email,
      subject: emailPayload.subject,
      html: emailPayload.html,
      text: emailPayload.text,
      attachments: emailPayload.attachments,
    });
    await db
      .update(schema.eventRegistrations)
      .set({
        lastEmailStatus: sendRes.skipped ? "skipped_testing" : "sent",
        lastEmailAt: new Date(),
        lastEmailError: null,
      })
      .where(eq(schema.eventRegistrations.id, createdRegistration.id));
  } catch (emailErr) {
    console.error(
      autoApproved
        ? "Auto-approval confirmation email failed:"
        : "Registration received email failed:",
      emailErr
    );
    await db
      .update(schema.eventRegistrations)
      .set({
        lastEmailStatus: "failed",
        lastEmailAt: new Date(),
        lastEmailError:
          emailErr instanceof Error ? emailErr.message : "Failed to send email.",
      })
      .where(eq(schema.eventRegistrations.id, createdRegistration.id));
  }

  const ticketUrl = autoApproved ? manageTicketUrl : undefined;

  return {
    ok: true,
    registrationId: createdRegistration.id,
    autoApproved,
    ...(ticketUrl ? { ticketUrl } : {}),
    message: autoApproved
      ? "Registration confirmed! Check your email for your attendance QR code."
      : "Registration received! Check your email for confirmation — we'll send your attendance QR code once an organizer accepts your application.",
  };
}

export async function bookCampaignSession(
  input: {
    slug: string;
    sessionId: string;
    identifier: string; // National ID when campaign.requiresNationalId, otherwise email
    slotStart?: string | null;
    /** Internal-only: verified via HMAC ticket token by bookSessionWithTicketToken */
    verifiedRegistrationId?: string;
  },
  deps: { sendEmail?: typeof sendEventEmail } = {}
): Promise<
  | { ok: true; bookingId: string; message: string }
  | { ok: false; status: number; error: string }
> {
  const campaign = await getPublishedCampaignBySlug(input.slug);
  if (!campaign) {
    return { ok: false, status: 404, error: "Event not found." };
  }
  if (!campaign.hasSessions || !campaign.isBookingOpen) {
    return {
      ok: false,
      status: 400,
      error: "Session booking is currently closed for this event.",
    };
  }

  let registration: typeof schema.eventRegistrations.$inferSelect | undefined;

  if (input.verifiedRegistrationId) {
    const [found] = await db
      .select()
      .from(schema.eventRegistrations)
      .where(
        and(
          eq(schema.eventRegistrations.campaignId, campaign.id),
          eq(schema.eventRegistrations.id, input.verifiedRegistrationId)
        )
      )
      .limit(1);
    registration = found;
  } else {
    const rawId = (input.identifier ?? "").trim();
    if (!rawId) {
      return {
        ok: false,
        status: 400,
        error: campaign.requiresNationalId
          ? "Please enter your 14-digit National ID."
          : "Please enter the email address you registered with.",
      };
    }

    const [found] = await db
      .select()
      .from(schema.eventRegistrations)
      .where(
        campaign.requiresNationalId
          ? and(
              eq(schema.eventRegistrations.campaignId, campaign.id),
              eq(schema.eventRegistrations.nationalId, rawId)
            )
          : and(
              eq(schema.eventRegistrations.campaignId, campaign.id),
              sql`lower(${schema.eventRegistrations.email}) = ${rawId.toLowerCase()}`
            )
      )
      .limit(1);
    registration = found;
  }

  if (!registration) {
    return {
      ok: false,
      status: 404,
      error: campaign.requiresNationalId
        ? "No registration found for this National ID. Please register for the event first."
        : "No registration found for this email address. Please register for the event first.",
    };
  }

  if (!registration.approvedAt) {
    return {
      ok: false,
      status: 403,
      error:
        "Your registration has not been approved yet. Please wait for approval before booking sessions.",
    };
  }

  let bookedSession: typeof schema.campaignSessions.$inferSelect;
  let slotDate: Date | null = null;
  let bookingId: string;

  try {
    const txResult = await withTransaction(async (tx) => {
      // Lock the session row so capacity / slot checks are 100% atomic
      await tx.execute(
        sql`SELECT id FROM campaign_sessions WHERE id = ${input.sessionId} AND campaign_id = ${campaign.id} FOR UPDATE`
      );

      const [session] = await tx
        .select()
        .from(schema.campaignSessions)
        .where(
          and(
            eq(schema.campaignSessions.id, input.sessionId),
            eq(schema.campaignSessions.campaignId, campaign.id),
            eq(schema.campaignSessions.isShown, true)
          )
        )
        .limit(1);

      if (!session) {
        throw new Error("SESSION_NOT_FOUND");
      }

      const [dup] = await tx
        .select({ id: schema.eventBookings.id })
        .from(schema.eventBookings)
        .where(
          and(
            eq(schema.eventBookings.registrationId, registration.id),
            eq(schema.eventBookings.sessionId, session.id)
          )
        )
        .limit(1);

      if (dup) {
        throw new Error(`ALREADY_BOOKED:${session.name}`);
      }

      // Per-attendee global & per-category booking caps
      const existingAttendeeBookings = await tx
        .select({
          bookingId: schema.eventBookings.id,
          category: schema.campaignSessions.category,
        })
        .from(schema.eventBookings)
        .innerJoin(
          schema.campaignSessions,
          eq(schema.eventBookings.sessionId, schema.campaignSessions.id)
        )
        .where(eq(schema.eventBookings.registrationId, registration.id));

      if (
        campaign.maxSessionsPerAttendee !== null &&
        existingAttendeeBookings.length >= campaign.maxSessionsPerAttendee
      ) {
        throw new Error(
          `CAP_REACHED:You can book at most ${campaign.maxSessionsPerAttendee} session(s) for this event.`
        );
      }

      const categoryCaps =
        (campaign.brandingJson as CampaignBrandingConfig)?.categoryBookingCaps ??
        {};
      const categoryCap = categoryCaps[session.category];
      if (typeof categoryCap === "number" && categoryCap > 0) {
        const sameCategoryCount = existingAttendeeBookings.filter(
          (b) => b.category === session.category
        ).length;
        if (sameCategoryCount >= categoryCap) {
          throw new Error(
            `CAP_REACHED:You can book at most ${categoryCap} ${session.category} session(s).`
          );
        }
      }

      let resolvedSlot: Date | null = null;
      if (session.slotDurationMinutes > 0) {
        const parsedSlot = input.slotStart ? new Date(input.slotStart) : null;
        const slotCheck = validateSlotSelection(session, parsedSlot);
        if (!slotCheck.ok) {
          throw new Error(`SLOT_INVALID:${slotCheck.error}`);
        }
        resolvedSlot = slotCheck.slotDate;

        const [{ count: slotCount }] = await tx
          .select({ count: sql<number>`count(*)::int` })
          .from(schema.eventBookings)
          .where(
            and(
              eq(schema.eventBookings.sessionId, session.id),
              eq(schema.eventBookings.slotStart, resolvedSlot)
            )
          );

        if (slotCount >= Math.max(1, session.parallelCapacity)) {
          throw new Error("SLOT_FULL");
        }
      } else {
        const [{ count: totalBooked }] = await tx
          .select({ count: sql<number>`count(*)::int` })
          .from(schema.eventBookings)
          .where(eq(schema.eventBookings.sessionId, session.id));

        if (totalBooked >= computeSessionCapacity(session)) {
          throw new Error("SESSION_FULL");
        }
      }

      const [created] = await tx
        .insert(schema.eventBookings)
        .values({
          registrationId: registration.id,
          sessionId: session.id,
          slotStart: resolvedSlot,
        })
        .returning();

      return { session, resolvedSlot, bookingId: created.id };
    });

    bookedSession = txResult.session;
    slotDate = txResult.resolvedSlot;
    bookingId = txResult.bookingId;
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "";
    if (msg === "SESSION_NOT_FOUND") {
      return { ok: false, status: 404, error: "Session not found." };
    }
    if (msg.startsWith("ALREADY_BOOKED:")) {
      return {
        ok: false,
        status: 409,
        error: `You have already booked "${msg.slice("ALREADY_BOOKED:".length)}".`,
      };
    }
    if (msg.startsWith("CAP_REACHED:")) {
      return {
        ok: false,
        status: 400,
        error: msg.slice("CAP_REACHED:".length),
      };
    }
    if (msg.startsWith("SLOT_INVALID:")) {
      return {
        ok: false,
        status: 400,
        error: msg.slice("SLOT_INVALID:".length),
      };
    }
    if (msg === "SLOT_FULL") {
      return {
        ok: false,
        status: 409,
        error: "This time slot is full. Please choose another available slot.",
      };
    }
    if (msg === "SESSION_FULL") {
      return {
        ok: false,
        status: 409,
        error: "This session has reached its maximum seat capacity.",
      };
    }
    const pgCode =
      (err as { code?: string; cause?: { code?: string } })?.code ??
      (err as { cause?: { code?: string } })?.cause?.code;
    if (pgCode === "23505") {
      return {
        ok: false,
        status: 409,
        error: "You have already booked this session.",
      };
    }
    console.error("Session booking failed:", err);
    return {
      ok: false,
      status: 500,
      error: "Unable to complete booking right now. Please try again.",
    };
  }

  // Send lightweight booking confirmation email (no duplicate QR attachment)
  try {
    const manageTicketUrl = buildAttendeeTicketUrl(
      resolvePublicEventsOrigin(),
      campaign.slug,
      campaign.id,
      registration.id
    );
    const emailPayload = await buildBookingConfirmationEmail({
      attendeeName: registration.name,
      campaignTitle: campaign.title,
      sessionName: bookedSession.name,
      sessionDateLabel: formatCairoEventDateTime(bookedSession.date),
      sessionLocation: bookedSession.location || campaign.locationName,
      slotTimeLabel: slotDate ? formatCairoSlotTime(slotDate) : null,
      manageTicketUrl,
      branding: (campaign.brandingJson ?? {}) as CampaignBrandingConfig,
    });
    await (deps.sendEmail ?? sendEventEmail)({
      to: registration.email,
      subject: emailPayload.subject,
      html: emailPayload.html,
      text: emailPayload.text,
      attachments: emailPayload.attachments,
    });
  } catch (emailErr) {
    console.error("Booking confirmation email failed:", emailErr);
  }

  return {
    ok: true,
    bookingId,
    message: `Booking confirmed for ${bookedSession.name}! Check your email for confirmation.`,
  };
}

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface AttendeeSelfServiceTicketData {
  campaign: {
    id: string;
    slug: string;
    title: string;
    description: string | null;
    locationName: string | null;
    locationUrl: string | null;
    startsAt: string | null;
    endsAt: string | null;
    isBookingOpen: boolean;
    hasSessions: boolean;
    maxSessionsPerAttendee: number | null;
    brandingJson: CampaignBrandingConfig;
  };
  attendee: {
    id: string;
    name: string;
    email: string;
    isApproved: boolean;
    isConfirmed: boolean;
    confirmedAt: string | null;
  };
  checkInUrl: string;
  bookings: Array<{
    bookingId: string;
    sessionId: string;
    sessionName: string;
    category: string;
    date: string;
    durationMinutes: number;
    location: string | null;
    instructorName?: string | null;
    slotStart: string | null;
    confirmedAt: string | null;
  }>;
  sessions: PublicCampaignAvailability["sessions"];
}

export async function getAttendeeSelfServiceTicket(
  slug: string,
  registrationId: string,
  token: string | null | undefined
): Promise<
  | { ok: true; data: AttendeeSelfServiceTicketData }
  | { ok: false; status: number; error: string }
> {
  if (!UUID_REGEX.test(registrationId)) {
    return { ok: false, status: 404, error: "Invalid ticket link." };
  }

  const campaign = await findCampaignByAnySlug(slug);

  if (!campaign) {
    return { ok: false, status: 404, error: "Event not found." };
  }

  if (!verifyAttendeeTicketToken(campaign.id, registrationId, token)) {
    return {
      ok: false,
      status: 403,
      error: "This ticket link is invalid or has expired.",
    };
  }

  const [registration] = await db
    .select({
      id: schema.eventRegistrations.id,
      name: schema.eventRegistrations.name,
      email: schema.eventRegistrations.email,
      approvedAt: schema.eventRegistrations.approvedAt,
      confirmedAt: schema.eventRegistrations.confirmedAt,
    })
    .from(schema.eventRegistrations)
    .where(
      and(
        eq(schema.eventRegistrations.id, registrationId),
        eq(schema.eventRegistrations.campaignId, campaign.id)
      )
    )
    .limit(1);

  if (!registration) {
    return { ok: false, status: 404, error: "Registration not found." };
  }

  const [bookingRows, availability] = await Promise.all([
    db
      .select({
        bookingId: schema.eventBookings.id,
        sessionId: schema.campaignSessions.id,
        sessionName: schema.campaignSessions.name,
        category: schema.campaignSessions.category,
        date: schema.campaignSessions.date,
        durationMinutes: schema.campaignSessions.durationMinutes,
        location: schema.campaignSessions.location,
        instructorName: schema.campaignSessions.instructorName,
        slotStart: schema.eventBookings.slotStart,
        confirmedAt: schema.eventBookings.confirmedAt,
      })
      .from(schema.eventBookings)
      .innerJoin(
        schema.campaignSessions,
        eq(schema.eventBookings.sessionId, schema.campaignSessions.id)
      )
      .where(eq(schema.eventBookings.registrationId, registration.id))
      .orderBy(asc(schema.campaignSessions.date), asc(schema.eventBookings.slotStart)),
    getPublicCampaignAvailability(slug),
  ]);

  const isApproved = Boolean(registration.approvedAt);

  return {
    ok: true,
    data: {
      campaign: {
        id: campaign.id,
        slug: campaign.slug,
        title: campaign.title,
        description: campaign.description,
        locationName: campaign.locationName,
        locationUrl: campaign.locationUrl,
        startsAt: campaign.startsAt ? campaign.startsAt.toISOString() : null,
        endsAt: campaign.endsAt ? campaign.endsAt.toISOString() : null,
        isBookingOpen:
          campaign.status === "published" && campaign.isBookingOpen,
        hasSessions: campaign.hasSessions,
        maxSessionsPerAttendee: campaign.maxSessionsPerAttendee,
        brandingJson: (campaign.brandingJson ?? {}) as CampaignBrandingConfig,
      },
      attendee: {
        id: registration.id,
        name: registration.name,
        email: registration.email,
        isApproved,
        isConfirmed: Boolean(registration.confirmedAt),
        confirmedAt: registration.confirmedAt
          ? registration.confirmedAt.toISOString()
          : null,
      },
      checkInUrl: buildAttendeeCheckInUrl(campaign.slug, registration.id),
      bookings: bookingRows.map((b) => ({
        bookingId: b.bookingId,
        sessionId: b.sessionId,
        sessionName: b.sessionName,
        category: b.category,
        date: b.date.toISOString(),
        durationMinutes: b.durationMinutes,
        location: b.location,
        instructorName: b.instructorName,
        slotStart: b.slotStart ? b.slotStart.toISOString() : null,
        confirmedAt: b.confirmedAt ? b.confirmedAt.toISOString() : null,
      })),
      sessions: availability?.sessions ?? [],
    },
  };
}

export async function bookSessionWithTicketToken(
  input: {
    slug: string;
    registrationId: string;
    token: string;
    sessionId: string;
    slotStart?: string | null;
  },
  deps: { sendEmail?: typeof sendEventEmail } = {}
): Promise<
  | { ok: true; bookingId: string; message: string }
  | { ok: false; status: number; error: string }
> {
  if (!UUID_REGEX.test(input.registrationId)) {
    return { ok: false, status: 404, error: "Invalid ticket link." };
  }

  const campaign = await getPublishedCampaignBySlug(input.slug);
  if (!campaign) {
    return { ok: false, status: 404, error: "Event not found." };
  }

  if (!verifyAttendeeTicketToken(campaign.id, input.registrationId, input.token)) {
    return {
      ok: false,
      status: 403,
      error: "Invalid ticket link. Please open the link from your confirmation email.",
    };
  }

  return bookCampaignSession(
    {
      slug: input.slug,
      sessionId: input.sessionId,
      identifier: "",
      slotStart: input.slotStart ?? null,
      verifiedRegistrationId: input.registrationId,
    },
    deps
  );
}

export async function revokeAttendeeSelfBooking(input: {
  slug: string;
  registrationId: string;
  token: string;
  bookingId: string;
}): Promise<
  | { ok: true; message: string }
  | { ok: false; status: number; error: string }
> {
  if (
    !UUID_REGEX.test(input.registrationId) ||
    !UUID_REGEX.test(input.bookingId)
  ) {
    return { ok: false, status: 404, error: "Invalid booking reference." };
  }

  const campaign = await getPublishedCampaignBySlug(input.slug);
  if (!campaign) {
    return { ok: false, status: 404, error: "Event not found." };
  }

  if (!verifyAttendeeTicketToken(campaign.id, input.registrationId, input.token)) {
    return {
      ok: false,
      status: 403,
      error: "Invalid ticket link. Please open the link from your confirmation email.",
    };
  }

  if (!campaign.hasSessions || !campaign.isBookingOpen) {
    return {
      ok: false,
      status: 400,
      error: "Session changes are currently closed for this event.",
    };
  }

  const [existing] = await db
    .select({
      bookingId: schema.eventBookings.id,
      sessionId: schema.eventBookings.sessionId,
      sessionName: schema.campaignSessions.name,
      slotStart: schema.eventBookings.slotStart,
      confirmedAt: schema.eventBookings.confirmedAt,
      attendeeEmail: schema.eventRegistrations.email,
      attendeeName: schema.eventRegistrations.name,
    })
    .from(schema.eventBookings)
    .innerJoin(
      schema.campaignSessions,
      eq(schema.eventBookings.sessionId, schema.campaignSessions.id)
    )
    .innerJoin(
      schema.eventRegistrations,
      eq(schema.eventBookings.registrationId, schema.eventRegistrations.id)
    )
    .where(
      and(
        eq(schema.eventBookings.id, input.bookingId),
        eq(schema.eventBookings.registrationId, input.registrationId),
        eq(schema.campaignSessions.campaignId, campaign.id)
      )
    )
    .limit(1);

  if (!existing) {
    return { ok: false, status: 404, error: "Booking not found." };
  }

  if (existing.confirmedAt) {
    return {
      ok: false,
      status: 400,
      error:
        "You cannot revoke this session because your attendance has already been confirmed.",
    };
  }

  await withTransaction(async (tx) => {
    await tx
      .delete(schema.eventBookings)
      .where(eq(schema.eventBookings.id, existing.bookingId));

    await recordEventAudit(
      {
        campaignId: campaign.id,
        actorPersonId: null,
        action: "booking.cancelled",
        targetType: "booking",
        targetId: existing.bookingId,
        targetLabel: `${existing.attendeeName} — ${existing.sessionName}`,
        metadataJson: {
          via: "attendee_self_revoke",
          registrationId: input.registrationId,
          attendeeName: existing.attendeeName,
          attendeeEmail: existing.attendeeEmail,
          sessionId: existing.sessionId,
          sessionName: existing.sessionName,
          slotStart: existing.slotStart ? existing.slotStart.toISOString() : null,
        },
      },
      tx
    );
  });

  return {
    ok: true,
    message: `Removed your booking for ${existing.sessionName}.`,
  };
}
