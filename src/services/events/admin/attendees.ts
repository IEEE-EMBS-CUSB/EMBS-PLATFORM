import {
  and,
  asc,
  desc,
  eq,
} from "drizzle-orm";
import {
  db,
  withTransaction,
} from "@/db";
import * as schema from "@/db/schema";
import type {
  CampaignBrandingConfig,
  CustomAnswersMap,
  CustomFieldDefinition,
  FieldVerificationsMap,
} from "@/db/schema/events";
import { removeCloudinaryFile } from "@/lib/cloudinary";
import {
  buildRegistrationConfirmationEmail,
  buildRegistrationReceivedEmail,
  buildRegistrationRejectionEmail,
} from "@/lib/event-email-templates";
import {
  buildAttendeeTicketPath,
  buildAttendeeTicketUrl,
} from "@/lib/event-ticket-token";
import {
  canApproveRegistrations,
  canCheckInAttendees,
  canManageCatering,
  canRejectRegistrations,
} from "@/lib/events-permissions";
import {
  formatCairoEventDateTime,
} from "@/lib/events-slots";

import { sendEventEmail } from "@/lib/mailer";

import {
  recordEventAudit,
  resolveCampaignAccess,
} from "../access.service";
import {
  buildPublicEventUrl,
  usesDedicatedEventsHost,
} from "@/lib/events-routing";
import {
  buildAttendeeCheckInUrl,
  resolvePublicEventsOrigin,
} from "../public.service";

import type { ServiceResult } from "./helpers";

// 3. Attendees Queries & Lifecycle Actions
// ============================================================================

export async function getAdminCampaignAttendees(personId: string, slug: string) {
  const access = await resolveCampaignAccess(personId, { slug });
  if (!access) return null;

  const rows = await db
    .select({
      reg: schema.eventRegistrations,
      universityName: schema.universities.name,
      facultyName: schema.faculties.name,
    })
    .from(schema.eventRegistrations)
    .leftJoin(
      schema.universities,
      eq(schema.eventRegistrations.universityId, schema.universities.id)
    )
    .leftJoin(
      schema.faculties,
      eq(schema.eventRegistrations.facultyId, schema.faculties.id)
    )
    .where(eq(schema.eventRegistrations.campaignId, access.campaign.id))
    .orderBy(desc(schema.eventRegistrations.createdAt));

  const eventsOrigin = resolvePublicEventsOrigin();
  const dedicatedEventsHost = usesDedicatedEventsHost(eventsOrigin);

  return rows.map(({ reg, universityName, facultyName }) => ({
    id: reg.id,
    name: reg.name,
    email: reg.email,
    phone: reg.phone,
    nationalId: reg.nationalId,
    isMale: reg.isMale,
    university: reg.otherUniversityName
      ? `${universityName ?? "Other"} (${reg.otherUniversityName})`
      : (universityName ?? ""),
    faculty: reg.otherFacultyName
      ? `${facultyName ?? "Other"} (${reg.otherFacultyName})`
      : (facultyName ?? ""),
    major: reg.major ?? "",
    nationalIdImg: reg.nationalIdImg,
    paymentImg: reg.paymentImg,
    customAnswers: (reg.customAnswersJson ?? {}) as CustomAnswersMap,
    fieldVerifications: (reg.fieldVerificationsJson ?? {}) as FieldVerificationsMap,
    isApproved: reg.approvedAt !== null,
    approvedAt: reg.approvedAt?.toISOString() ?? null,
    ticketPath: buildAttendeeTicketPath(
      access.campaign.slug,
      access.campaign.id,
      reg.id,
      { dedicatedHost: dedicatedEventsHost }
    ),
    ticketUrl: buildAttendeeTicketUrl(
      eventsOrigin,
      access.campaign.slug,
      access.campaign.id,
      reg.id
    ),
    isConfirmed: reg.confirmedAt !== null,
    confirmedAt: reg.confirmedAt?.toISOString() ?? null,
    isCateringReceived: reg.cateringReceivedAt !== null,
    cateringReceivedAt: reg.cateringReceivedAt?.toISOString() ?? null,
    lastEmailStatus: reg.lastEmailStatus as
      | "sent"
      | "skipped_testing"
      | "failed"
      | null,
    lastEmailAt: reg.lastEmailAt?.toISOString() ?? null,
    lastEmailError: reg.lastEmailError,
    createdAt: reg.createdAt.toISOString(),
  }));
}

export async function getAdminAttendeeDetail(
  personId: string,
  slug: string,
  registrationId: string
) {
  const access = await resolveCampaignAccess(personId, { slug });
  if (!access) return null;

  const [row] = await db
    .select({
      reg: schema.eventRegistrations,
      universityName: schema.universities.name,
      facultyName: schema.faculties.name,
    })
    .from(schema.eventRegistrations)
    .leftJoin(
      schema.universities,
      eq(schema.eventRegistrations.universityId, schema.universities.id)
    )
    .leftJoin(
      schema.faculties,
      eq(schema.eventRegistrations.facultyId, schema.faculties.id)
    )
    .where(
      and(
        eq(schema.eventRegistrations.id, registrationId),
        eq(schema.eventRegistrations.campaignId, access.campaign.id)
      )
    )
    .limit(1);

  if (!row) return null;

  const bookings = await db
    .select({
      bookingId: schema.eventBookings.id,
      sessionId: schema.campaignSessions.id,
      sessionName: schema.campaignSessions.name,
      category: schema.campaignSessions.category,
      date: schema.campaignSessions.date,
      location: schema.campaignSessions.location,
      durationMinutes: schema.campaignSessions.durationMinutes,
      slotDurationMinutes: schema.campaignSessions.slotDurationMinutes,
      slotStart: schema.eventBookings.slotStart,
      confirmedAt: schema.eventBookings.confirmedAt,
      createdAt: schema.eventBookings.createdAt,
    })
    .from(schema.eventBookings)
    .innerJoin(
      schema.campaignSessions,
      eq(schema.eventBookings.sessionId, schema.campaignSessions.id)
    )
    .where(eq(schema.eventBookings.registrationId, row.reg.id))
    .orderBy(asc(schema.campaignSessions.date), asc(schema.eventBookings.slotStart));

  const { reg, universityName, facultyName } = row;
  return {
    access,
    attendee: {
      id: reg.id,
      name: reg.name,
      email: reg.email,
      phone: reg.phone,
      nationalId: reg.nationalId,
      isMale: reg.isMale,
      university: reg.otherUniversityName
        ? `${universityName ?? "Other"} (${reg.otherUniversityName})`
        : (universityName ?? ""),
      faculty: reg.otherFacultyName
        ? `${facultyName ?? "Other"} (${reg.otherFacultyName})`
        : (facultyName ?? ""),
      major: reg.major ?? "",
      nationalIdImg: reg.nationalIdImg,
      paymentImg: reg.paymentImg,
      customAnswers: (reg.customAnswersJson ?? {}) as CustomAnswersMap,
      fieldVerifications: (reg.fieldVerificationsJson ?? {}) as FieldVerificationsMap,
      isApproved: reg.approvedAt !== null,
      approvedAt: reg.approvedAt?.toISOString() ?? null,
      ticketPath: buildAttendeeTicketPath(
        access.campaign.slug,
        access.campaign.id,
        reg.id
      ),
      isConfirmed: reg.confirmedAt !== null,
      confirmedAt: reg.confirmedAt?.toISOString() ?? null,
      isCateringReceived: reg.cateringReceivedAt !== null,
      cateringReceivedAt: reg.cateringReceivedAt?.toISOString() ?? null,
      lastEmailStatus: reg.lastEmailStatus as
        | "sent"
        | "skipped_testing"
        | "failed"
        | null,
      lastEmailAt: reg.lastEmailAt?.toISOString() ?? null,
      lastEmailError: reg.lastEmailError,
      createdAt: reg.createdAt.toISOString(),
      bookings: bookings.map((b) => ({
        bookingId: b.bookingId,
        sessionId: b.sessionId,
        sessionName: b.sessionName,
        category: b.category,
        date: b.date.toISOString(),
        location: b.location,
        durationMinutes: b.durationMinutes,
        slotDurationMinutes: b.slotDurationMinutes,
        slotStart: b.slotStart?.toISOString() ?? null,
        confirmedAt: b.confirmedAt?.toISOString() ?? null,
        bookedAt: b.createdAt.toISOString(),
      })),
    },
  };
}

export async function verifyRegistrationFieldAsPerson(
  personId: string,
  slug: string,
  registrationId: string,
  fieldKey: string,
  verified: boolean
): Promise<ServiceResult<{ fieldVerifications: FieldVerificationsMap }>> {
  const access = await resolveCampaignAccess(personId, { slug });
  if (!access || !canApproveRegistrations(access.permissions)) {
    return { ok: false, status: 403, error: "Unauthorized or campaign archived." };
  }

  const [reg] = await db
    .select()
    .from(schema.eventRegistrations)
    .where(
      and(
        eq(schema.eventRegistrations.id, registrationId),
        eq(schema.eventRegistrations.campaignId, access.campaign.id)
      )
    )
    .limit(1);

  if (!reg) return { ok: false, status: 404, error: "Registration not found." };

  const currentMap: FieldVerificationsMap = {
    ...((reg.fieldVerificationsJson ?? {}) as FieldVerificationsMap),
  };
  currentMap[fieldKey] = {
    verified,
    by: access.actor.personId,
    byName: access.actor.fullName,
    at: new Date().toISOString(),
  };

  await withTransaction(async (tx) => {
    await tx
      .update(schema.eventRegistrations)
      .set({ fieldVerificationsJson: currentMap })
      .where(eq(schema.eventRegistrations.id, reg.id));

    await recordEventAudit(
      {
        campaignId: access.campaign.id,
        actorPersonId: access.actor.personId,
        action: "registration.field_verified",
        targetType: "registration",
        targetId: reg.id,
        targetLabel: `${reg.name} (${reg.email})`,
        metadataJson: { fieldKey, verified },
      },
      tx
    );
  });

  return { ok: true, fieldVerifications: currentMap };
}

export async function approveRegistrationAsPerson(
  personId: string,
  slug: string,
  registrationId: string,
  deps: { sendEmail?: typeof sendEventEmail } = {}
): Promise<ServiceResult<{ alreadyApproved: boolean; approvedAt: string }>> {
  const access = await resolveCampaignAccess(personId, { slug });
  if (!access || !canApproveRegistrations(access.permissions)) {
    return { ok: false, status: 403, error: "Unauthorized or campaign archived." };
  }

  const [reg] = await db
    .select()
    .from(schema.eventRegistrations)
    .where(
      and(
        eq(schema.eventRegistrations.id, registrationId),
        eq(schema.eventRegistrations.campaignId, access.campaign.id)
      )
    )
    .limit(1);

  if (!reg) return { ok: false, status: 404, error: "Registration not found." };

  if (reg.approvedAt) {
    return {
      ok: true,
      alreadyApproved: true,
      approvedAt: reg.approvedAt.toISOString(),
    };
  }

  const now = new Date();
  await withTransaction(async (tx) => {
    await tx
      .update(schema.eventRegistrations)
      .set({
        approvedAt: now,
        approvedBy: access.actor.personId,
      })
      .where(eq(schema.eventRegistrations.id, reg.id));

    await recordEventAudit(
      {
        campaignId: access.campaign.id,
        actorPersonId: access.actor.personId,
        action: "registration.approved",
        targetType: "registration",
        targetId: reg.id,
        targetLabel: `${reg.name} (${reg.email})`,
        metadataJson: { email: reg.email },
      },
      tx
    );
  });

  // Send confirmation email with inline CID QR attachment & record delivery status
  try {
    const checkInUrl = buildAttendeeCheckInUrl(access.campaign.slug, reg.id);
    const manageTicketUrl = buildAttendeeTicketUrl(
      resolvePublicEventsOrigin(),
      access.campaign.slug,
      access.campaign.id,
      reg.id
    );
    const emailPayload = await buildRegistrationConfirmationEmail({
      attendeeName: reg.name,
      campaignTitle: access.campaign.title,
      campaignDateLabel: access.campaign.startsAt
        ? formatCairoEventDateTime(access.campaign.startsAt)
        : null,
      locationName: access.campaign.locationName,
      manageTicketUrl,
      checkInUrl,
      branding: (access.campaign.brandingJson ?? {}) as CampaignBrandingConfig,
    });
    const sendRes = await (deps.sendEmail ?? sendEventEmail)({
      to: reg.email,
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
      .where(eq(schema.eventRegistrations.id, reg.id));
  } catch (err) {
    console.error("Failed to send approval confirmation email:", err);
    await db
      .update(schema.eventRegistrations)
      .set({
        lastEmailStatus: "failed",
        lastEmailAt: new Date(),
        lastEmailError:
          err instanceof Error ? err.message : "Failed to send email.",
      })
      .where(eq(schema.eventRegistrations.id, reg.id));
  }

  return { ok: true, alreadyApproved: false, approvedAt: now.toISOString() };
}

export async function resendRegistrationQrAsPerson(
  personId: string,
  slug: string,
  registrationId: string,
  deps: { sendEmail?: typeof sendEventEmail } = {}
): Promise<ServiceResult> {
  const access = await resolveCampaignAccess(personId, { slug });
  if (!access || !canApproveRegistrations(access.permissions)) {
    return { ok: false, status: 403, error: "Unauthorized or campaign archived." };
  }

  const [reg] = await db
    .select()
    .from(schema.eventRegistrations)
    .where(
      and(
        eq(schema.eventRegistrations.id, registrationId),
        eq(schema.eventRegistrations.campaignId, access.campaign.id)
      )
    )
    .limit(1);

  if (!reg) return { ok: false, status: 404, error: "Registration not found." };

  const manageTicketUrl = buildAttendeeTicketUrl(
    resolvePublicEventsOrigin(),
    access.campaign.slug,
    access.campaign.id,
    reg.id
  );
  const campaignDateLabel = access.campaign.startsAt
    ? formatCairoEventDateTime(access.campaign.startsAt)
    : null;
  const branding = (access.campaign.brandingJson ?? {}) as CampaignBrandingConfig;

  const emailPayload = reg.approvedAt
    ? await buildRegistrationConfirmationEmail({
        attendeeName: reg.name,
        campaignTitle: access.campaign.title,
        campaignDateLabel,
        locationName: access.campaign.locationName,
        manageTicketUrl,
        checkInUrl: buildAttendeeCheckInUrl(access.campaign.slug, reg.id),
        branding,
      })
    : buildRegistrationReceivedEmail({
        attendeeName: reg.name,
        campaignTitle: access.campaign.title,
        campaignDateLabel,
        locationName: access.campaign.locationName,
        manageTicketUrl,
        branding,
      });

  try {
    const sendRes = await (deps.sendEmail ?? sendEventEmail)({
      to: reg.email,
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
      .where(eq(schema.eventRegistrations.id, reg.id));
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : "Failed to send email.";
    await db
      .update(schema.eventRegistrations)
      .set({
        lastEmailStatus: "failed",
        lastEmailAt: new Date(),
        lastEmailError: errMsg,
      })
      .where(eq(schema.eventRegistrations.id, reg.id));
    return { ok: false, status: 500, error: `Email failed: ${errMsg}` };
  }

  await recordEventAudit({
    campaignId: access.campaign.id,
    actorPersonId: access.actor.personId,
    action: "registration.qr_resent",
    targetType: "registration",
    targetId: reg.id,
    targetLabel: `${reg.name} (${reg.email})`,
    metadataJson: { email: reg.email },
  });

  return { ok: true };
}

export async function rejectAndDeleteRegistrationAsPerson(
  personId: string,
  slug: string,
  registrationId: string,
  options: { reason?: string; sendEmailNotification?: boolean } = {},
  deps: {
    removeAsset?: typeof removeCloudinaryFile;
    sendEmail?: typeof sendEventEmail;
  } = {}
): Promise<ServiceResult> {
  const access = await resolveCampaignAccess(personId, { slug });
  if (!access || !canRejectRegistrations(access.permissions)) {
    return { ok: false, status: 403, error: "Unauthorized or campaign archived." };
  }

  const [reg] = await db
    .select()
    .from(schema.eventRegistrations)
    .where(
      and(
        eq(schema.eventRegistrations.id, registrationId),
        eq(schema.eventRegistrations.campaignId, access.campaign.id)
      )
    )
    .limit(1);

  if (!reg) return { ok: false, status: 404, error: "Registration not found." };
  if (reg.approvedAt) {
    return {
      ok: false,
      status: 400,
      error: "Approved registrations cannot be rejected.",
    };
  }

  // Collect all Cloudinary URLs attached to this registration for cleanup
  const urlsToDelete: string[] = [];
  if (reg.nationalIdImg) urlsToDelete.push(reg.nationalIdImg);
  if (reg.paymentImg) urlsToDelete.push(reg.paymentImg);
  const customFields = (access.campaign.customFieldsJson ?? []) as CustomFieldDefinition[];
  const customAnswers = (reg.customAnswersJson ?? {}) as CustomAnswersMap;
  for (const f of customFields) {
    if (f.type === "image" || f.type === "pdf") {
      const val = customAnswers[f.key];
      if (typeof val === "string" && val.startsWith("http")) {
        urlsToDelete.push(val);
      }
    }
  }

  await withTransaction(async (tx) => {
    await tx
      .delete(schema.eventRegistrations)
      .where(eq(schema.eventRegistrations.id, reg.id));

    await recordEventAudit(
      {
        campaignId: access.campaign.id,
        actorPersonId: access.actor.personId,
        action: "registration.rejected",
        targetType: "registration",
        targetId: reg.id,
        targetLabel: `${reg.name} (${reg.email})`,
        metadataJson: {
          email: reg.email,
          reason: options.reason?.trim() || null,
          emailNotified: Boolean(options.sendEmailNotification),
        },
      },
      tx
    );
  });

  // Best-effort Cloudinary cleanup
  const removeFn = deps.removeAsset ?? removeCloudinaryFile;
  await Promise.all(urlsToDelete.map((u) => removeFn(u).catch(() => undefined)));

  if (options.sendEmailNotification) {
    try {
      const registerUrl = buildPublicEventUrl(
        resolvePublicEventsOrigin(),
        access.campaign.slug,
        "register"
      );
      const emailPayload = buildRegistrationRejectionEmail({
        attendeeName: reg.name,
        campaignTitle: access.campaign.title,
        reason: options.reason,
        registerUrl,
        branding: (access.campaign.brandingJson ?? {}) as CampaignBrandingConfig,
      });
      await (deps.sendEmail ?? sendEventEmail)({
        to: reg.email,
        subject: emailPayload.subject,
        html: emailPayload.html,
        text: emailPayload.text,
      });
    } catch (err) {
      console.error("Failed to send rejection email:", err);
    }
  }

  return { ok: true };
}

export async function confirmRegistrationArrivalAsPerson(
  personId: string,
  slug: string,
  registrationId: string,
  options: { via?: "manual" | "qr_auto_scan" } = {}
): Promise<ServiceResult<{ alreadyConfirmed: boolean; confirmedAt: string }>> {
  const access = await resolveCampaignAccess(personId, { slug });
  if (!access || !canCheckInAttendees(access.permissions)) {
    return { ok: false, status: 403, error: "Unauthorized or campaign archived." };
  }

  const [reg] = await db
    .select()
    .from(schema.eventRegistrations)
    .where(
      and(
        eq(schema.eventRegistrations.id, registrationId),
        eq(schema.eventRegistrations.campaignId, access.campaign.id)
      )
    )
    .limit(1);

  if (!reg) return { ok: false, status: 404, error: "Registration not found." };
  if (reg.confirmedAt) {
    return {
      ok: true,
      alreadyConfirmed: true,
      confirmedAt: reg.confirmedAt.toISOString(),
    };
  }

  const now = new Date();
  await withTransaction(async (tx) => {
    await tx
      .update(schema.eventRegistrations)
      .set({
        confirmedAt: now,
        confirmedBy: access.actor.personId,
      })
      .where(eq(schema.eventRegistrations.id, reg.id));

    await recordEventAudit(
      {
        campaignId: access.campaign.id,
        actorPersonId: access.actor.personId,
        action: "registration.checked_in",
        targetType: "registration",
        targetId: reg.id,
        targetLabel: `${reg.name} (${reg.email})`,
        metadataJson: { via: options.via ?? "manual" },
      },
      tx
    );
  });

  return { ok: true, alreadyConfirmed: false, confirmedAt: now.toISOString() };
}

export async function resetRegistrationArrivalAsPerson(
  personId: string,
  slug: string,
  registrationId: string
): Promise<ServiceResult> {
  const access = await resolveCampaignAccess(personId, { slug });
  if (!access || !canCheckInAttendees(access.permissions)) {
    return { ok: false, status: 403, error: "Unauthorized or campaign archived." };
  }

  const [reg] = await db
    .select()
    .from(schema.eventRegistrations)
    .where(
      and(
        eq(schema.eventRegistrations.id, registrationId),
        eq(schema.eventRegistrations.campaignId, access.campaign.id)
      )
    )
    .limit(1);

  if (!reg) return { ok: false, status: 404, error: "Registration not found." };
  if (!reg.confirmedAt) return { ok: true };

  await withTransaction(async (tx) => {
    await tx
      .update(schema.eventRegistrations)
      .set({
        confirmedAt: null,
        confirmedBy: null,
      })
      .where(eq(schema.eventRegistrations.id, reg.id));

    await recordEventAudit(
      {
        campaignId: access.campaign.id,
        actorPersonId: access.actor.personId,
        action: "registration.checkin_reset",
        targetType: "registration",
        targetId: reg.id,
        targetLabel: `${reg.name} (${reg.email})`,
      },
      tx
    );
  });

  return { ok: true };
}

export async function setRegistrationCateringAsPerson(
  personId: string,
  slug: string,
  registrationId: string,
  received: boolean
): Promise<ServiceResult<{ cateringReceivedAt: string | null }>> {
  const access = await resolveCampaignAccess(personId, { slug });
  if (!access || !canManageCatering(access.permissions)) {
    return { ok: false, status: 403, error: "Unauthorized or campaign archived." };
  }

  const [reg] = await db
    .select()
    .from(schema.eventRegistrations)
    .where(
      and(
        eq(schema.eventRegistrations.id, registrationId),
        eq(schema.eventRegistrations.campaignId, access.campaign.id)
      )
    )
    .limit(1);

  if (!reg) return { ok: false, status: 404, error: "Registration not found." };

  const now = received ? new Date() : null;
  await withTransaction(async (tx) => {
    await tx
      .update(schema.eventRegistrations)
      .set({
        cateringReceivedAt: now,
        cateringReceivedBy: received ? access.actor.personId : null,
      })
      .where(eq(schema.eventRegistrations.id, reg.id));

    await recordEventAudit(
      {
        campaignId: access.campaign.id,
        actorPersonId: access.actor.personId,
        action: received
          ? "registration.catering_marked"
          : "registration.catering_reset",
        targetType: "registration",
        targetId: reg.id,
        targetLabel: `${reg.name} (${reg.email})`,
      },
      tx
    );
  });

  return { ok: true, cateringReceivedAt: now?.toISOString() ?? null };
}

// ============================================================================
