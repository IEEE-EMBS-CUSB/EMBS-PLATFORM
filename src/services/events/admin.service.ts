import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { db, withTransaction } from "@/db";
import * as schema from "@/db/schema";
import type {
  CampaignBrandingConfig,
  CampaignStatus,
  CustomAnswersMap,
  CustomFieldDefinition,
  EventStaffRole,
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
  canArchiveCampaign,
  canAssignEventStaffRole,
  canCancelBookings,
  canCheckInAttendees,
  canCreateCampaign,
  canExportAttendees,
  canManageCampaignSessions,
  canManageCampaignSettings,
  canManageCatering,
  canManageOrganizers,
  canRejectRegistrations,
  canViewCampaignAudit,
  canViewCampaignStats,
} from "@/lib/events-permissions";
import {
  buildSessionSlots,
  computeSessionCapacity,
  formatCairoEventDateTime,
} from "@/lib/events-slots";
import { parseScannedAttendeeQr } from "@/lib/events-qr";
import {
  buildAttendeesCsv,
  buildAttendeesXlsx,
  parseOrganizersXlsx,
  type AttendeeExportRow,
} from "@/lib/events-spreadsheets";
import {
  campaignBrandingSchema,
  customFieldDefinitionSchema,
  isValidCampaignSlug,
  normalizeCampaignSlug,
  validateCampaignSettingsFields,
} from "@/lib/events-validation";
import { formatDateInCairo, formatDisplayDateTime } from "@/lib/format";
import { sendEventEmail } from "@/lib/mailer";
import { z } from "zod";
import {
  recordEventAudit,
  resolveCampaignAccess,
  resolveEventActor,
} from "./access.service";
import {
  buildPublicEventUrl,
  usesDedicatedEventsHost,
} from "@/lib/events-routing";
import {
  buildAttendeeCheckInUrl,
  resolvePublicEventsOrigin,
} from "./public.service";

export type ServiceResult<T extends object = object> =
  | ({ ok: true } & T)
  | {
      ok: false;
      error: string;
      status?: number;
      fieldErrors?: Record<string, string>;
      conflictCampaignSlug?: string;
      conflictCampaignTitle?: string;
    };

// ============================================================================
// 1. Campaign CRUD (Create, Settings Update, Status Change)
// ============================================================================

export async function createCampaignAsPerson(
  personId: string,
  input: {
    title: string;
    slug: string;
    description?: string | null;
    locationName?: string | null;
    locationUrl?: string | null;
    seasonId?: string | null;
    startsAt?: string | null;
    endsAt?: string | null;
    registrationDeadline?: string | null;
    maxRegistrations?: number | null;
    maxSessionsPerAttendee?: number | null;
    requiresNationalId?: boolean;
    requiresUniversity?: boolean;
    requiresFaculty?: boolean;
    requiresMajor?: boolean;
    requiresPayment?: boolean;
    requiresApproval?: boolean;
    hasSessions?: boolean;
    hasCatering?: boolean;
  }
): Promise<ServiceResult<{ campaignId: string; slug: string }>> {
  const actor = await resolveEventActor(personId);
  if (!actor || !canCreateCampaign(actor.isMasterAdmin)) {
    return {
      ok: false,
      status: 403,
      error: "Unauthorized: only Master Admin can create event campaigns.",
    };
  }

  const title = (input.title ?? "").trim();
  const slug = normalizeCampaignSlug(input.slug || title);
  if (!title) return { ok: false, status: 400, error: "Event title is required." };
  if (!isValidCampaignSlug(slug)) {
    return {
      ok: false,
      status: 400,
      error:
        "Slug must be 2-64 lowercase alphanumeric characters or hyphens and cannot be a reserved path.",
    };
  }

  const [existingAlias] = await db
    .select({ id: schema.campaignSlugAliases.id })
    .from(schema.campaignSlugAliases)
    .where(eq(schema.campaignSlugAliases.slug, slug))
    .limit(1);
  if (existingAlias) {
    return {
      ok: false,
      status: 409,
      error: `Slug "${slug}" is already used as an alias on another event.`,
    };
  }

  let seasonId = input.seasonId ?? null;
  if (!seasonId) {
    const [activeSeason] = await db
      .select({ id: schema.seasons.id })
      .from(schema.seasons)
      .where(eq(schema.seasons.status, "active"))
      .limit(1);
    seasonId = activeSeason?.id ?? null;
  }

  const parseDateOpt = (val?: string | null): Date | null => {
    if (!val || !val.trim()) return null;
    const d = new Date(val);
    return Number.isNaN(d.getTime()) ? null : d;
  };

  try {
    const created = await withTransaction(async (tx) => {
      const [campaign] = await tx
        .insert(schema.campaigns)
        .values({
          seasonId,
          slug,
          title,
          description:
            input.description && input.description.trim().length > 0
              ? input.description.replace(/\r\n?/g, "\n")
              : null,
          locationName: input.locationName?.trim() || null,
          locationUrl: input.locationUrl?.trim() || null,
          status: "draft",
          startsAt: parseDateOpt(input.startsAt),
          endsAt: parseDateOpt(input.endsAt),
          registrationDeadline: parseDateOpt(input.registrationDeadline),
          isRegistrationOpen: false,
          isBookingOpen: false,
          maxRegistrations:
            typeof input.maxRegistrations === "number" && input.maxRegistrations > 0
              ? Math.floor(input.maxRegistrations)
              : null,
          maxSessionsPerAttendee:
            typeof input.maxSessionsPerAttendee === "number" &&
            input.maxSessionsPerAttendee > 0
              ? Math.floor(input.maxSessionsPerAttendee)
              : null,
          requiresNationalId: input.requiresNationalId ?? true,
          requiresUniversity: input.requiresUniversity ?? true,
          requiresFaculty: input.requiresFaculty ?? true,
          requiresMajor: input.requiresMajor ?? true,
          requiresPayment: input.requiresPayment ?? false,
          requiresApproval: input.requiresApproval ?? true,
          hasSessions: input.hasSessions ?? true,
          hasCatering: input.hasCatering ?? false,
          brandingJson: {},
          customFieldsJson: [],
          createdBy: actor.personId,
          updatedBy: actor.personId,
        })
        .returning();

      await recordEventAudit(
        {
          campaignId: campaign.id,
          actorPersonId: actor.personId,
          action: "campaign.created",
          targetType: "campaign",
          targetId: campaign.id,
          targetLabel: campaign.title,
          metadataJson: { slug: campaign.slug, seasonId },
        },
        tx
      );

      return campaign;
    });

    return { ok: true, campaignId: created.id, slug: created.slug };
  } catch (err: unknown) {
    const pgCode =
      (err as { code?: string; cause?: { code?: string } })?.code ??
      (err as { cause?: { code?: string } })?.cause?.code;
    if (pgCode === "23505") {
      return {
        ok: false,
        status: 409,
        error: `A campaign with slug "${slug}" already exists.`,
      };
    }
    console.error("createCampaignAsPerson failed:", err);
    return { ok: false, status: 500, error: "Failed to create campaign." };
  }
}

export async function updateCampaignSettingsAsPerson(
  personId: string,
  slug: string,
  input: {
    title?: string;
    description?: string | null;
    locationName?: string | null;
    locationUrl?: string | null;
    startsAt?: string | null;
    endsAt?: string | null;
    registrationDeadline?: string | null;
    isRegistrationOpen?: boolean;
    isBookingOpen?: boolean;
    maxRegistrations?: number | null;
    maxSessionsPerAttendee?: number | null;
    requiresNationalId?: boolean;
    requiresUniversity?: boolean;
    requiresFaculty?: boolean;
    requiresMajor?: boolean;
    requiresPayment?: boolean;
    requiresApproval?: boolean;
    hasSessions?: boolean;
    hasCatering?: boolean;
    brandingJson?: CampaignBrandingConfig;
    customFieldsJson?: CustomFieldDefinition[];
  }
): Promise<ServiceResult> {
  const access = await resolveCampaignAccess(personId, { slug });
  if (!access || !canManageCampaignSettings(access.permissions)) {
    return {
      ok: false,
      status: 403,
      error: "Unauthorized or campaign is archived.",
    };
  }

  const preErrors = validateCampaignSettingsFields({
    title: input.title,
    locationUrl: input.locationUrl,
    brandingJson: input.brandingJson,
    customFieldsJson: input.customFieldsJson,
  });
  if (Object.keys(preErrors).length > 0) {
    const firstMsg = Object.values(preErrors)[0] || "Please fix the highlighted fields.";
    return {
      ok: false,
      status: 400,
      error: firstMsg,
      fieldErrors: preErrors,
    };
  }

  let validatedBranding = access.campaign.brandingJson as CampaignBrandingConfig;
  if (input.brandingJson !== undefined) {
    const parsed = campaignBrandingSchema.safeParse(input.brandingJson);
    if (!parsed.success) {
      const firstIssue = parsed.error.issues[0];
      const fieldKey = `branding.${firstIssue?.path.join(".") || "root"}`;
      const msg = firstIssue?.message || "Invalid branding configuration.";
      return {
        ok: false,
        status: 400,
        error: msg,
        fieldErrors: { [fieldKey]: msg },
      };
    }
    validatedBranding = parsed.data;
  }

  let validatedCustomFields =
    (access.campaign.customFieldsJson ?? []) as CustomFieldDefinition[];
  if (input.customFieldsJson !== undefined) {
    const parsed = z.array(customFieldDefinitionSchema).safeParse(input.customFieldsJson);
    if (!parsed.success) {
      const firstIssue = parsed.error.issues[0];
      const fieldKey = `customFields.${firstIssue?.path.join(".") || "root"}`;
      const msg = firstIssue?.message || "Invalid custom field definition.";
      return {
        ok: false,
        status: 400,
        error: msg,
        fieldErrors: { [fieldKey]: msg },
      };
    }
    // Enforce unique custom field keys
    const keys = new Set<string>();
    for (let i = 0; i < parsed.data.length; i += 1) {
      const f = parsed.data[i];
      if (keys.has(f.key)) {
        const msg = `Duplicate custom field key "${f.key}".`;
        return {
          ok: false,
          status: 400,
          error: msg,
          fieldErrors: { [`customFields.${i}.key`]: msg },
        };
      }
      keys.add(f.key);
    }
    validatedCustomFields = parsed.data;
  }

  const parseDateOpt = (val?: string | null): Date | null => {
    if (!val || !val.trim()) return null;
    const d = new Date(val);
    return Number.isNaN(d.getTime()) ? null : d;
  };

  const nextTitle =
    input.title !== undefined ? input.title.trim() : access.campaign.title;
  if (!nextTitle) {
    return {
      ok: false,
      status: 400,
      error: "Event title is required.",
      fieldErrors: { title: "Event title is required." },
    };
  }

  await withTransaction(async (tx) => {
    await tx
      .update(schema.campaigns)
      .set({
        title: nextTitle,
        description:
          input.description !== undefined
            ? input.description && input.description.trim().length > 0
              ? input.description.replace(/\r\n?/g, "\n")
              : null
            : access.campaign.description,
        locationName:
          input.locationName !== undefined
            ? input.locationName?.trim() || null
            : access.campaign.locationName,
        locationUrl:
          input.locationUrl !== undefined
            ? input.locationUrl?.trim() || null
            : access.campaign.locationUrl,
        startsAt:
          input.startsAt !== undefined
            ? parseDateOpt(input.startsAt)
            : access.campaign.startsAt,
        endsAt:
          input.endsAt !== undefined
            ? parseDateOpt(input.endsAt)
            : access.campaign.endsAt,
        registrationDeadline:
          input.registrationDeadline !== undefined
            ? parseDateOpt(input.registrationDeadline)
            : access.campaign.registrationDeadline,
        isRegistrationOpen:
          input.isRegistrationOpen ?? access.campaign.isRegistrationOpen,
        isBookingOpen: input.isBookingOpen ?? access.campaign.isBookingOpen,
        maxRegistrations:
          input.maxRegistrations !== undefined
            ? input.maxRegistrations && input.maxRegistrations > 0
              ? Math.floor(input.maxRegistrations)
              : null
            : access.campaign.maxRegistrations,
        maxSessionsPerAttendee:
          input.maxSessionsPerAttendee !== undefined
            ? input.maxSessionsPerAttendee && input.maxSessionsPerAttendee > 0
              ? Math.floor(input.maxSessionsPerAttendee)
              : null
            : access.campaign.maxSessionsPerAttendee,
        requiresNationalId:
          input.requiresNationalId ?? access.campaign.requiresNationalId,
        requiresUniversity:
          input.requiresUniversity ?? access.campaign.requiresUniversity,
        requiresFaculty:
          input.requiresFaculty ?? access.campaign.requiresFaculty,
        requiresMajor:
          input.requiresMajor ?? access.campaign.requiresMajor,
        requiresPayment:
          input.requiresPayment ?? access.campaign.requiresPayment,
        requiresApproval:
          input.requiresApproval ?? access.campaign.requiresApproval,
        hasSessions: input.hasSessions ?? access.campaign.hasSessions,
        hasCatering: input.hasCatering ?? access.campaign.hasCatering,
        brandingJson: validatedBranding,
        customFieldsJson: validatedCustomFields,
        updatedBy: access.actor.personId,
        updatedAt: new Date(),
      })
      .where(eq(schema.campaigns.id, access.campaign.id));

    await recordEventAudit(
      {
        campaignId: access.campaign.id,
        actorPersonId: access.actor.personId,
        action: "campaign.updated",
        targetType: "campaign",
        targetId: access.campaign.id,
        targetLabel: nextTitle,
        metadataJson: {
          updatedKeys: Object.keys(input),
        },
      },
      tx
    );
  });

  return { ok: true };
}

// ============================================================================
// 1b. Campaign Slugs & Movable Aliases
// ============================================================================

export async function getCampaignSlugAliases(
  campaignId: string
): Promise<Array<{ id: string; slug: string }>> {
  return db
    .select({
      id: schema.campaignSlugAliases.id,
      slug: schema.campaignSlugAliases.slug,
    })
    .from(schema.campaignSlugAliases)
    .where(eq(schema.campaignSlugAliases.campaignId, campaignId))
    .orderBy(asc(schema.campaignSlugAliases.slug));
}

export async function addCampaignSlugAliasAsPerson(
  personId: string,
  campaignSlug: string,
  rawAlias: string,
  options: { forceReassign?: boolean } = {}
): Promise<
  ServiceResult<{
    aliasId: string;
    slug: string;
    movedFromSlug?: string | null;
  }>
> {
  const access = await resolveCampaignAccess(personId, { slug: campaignSlug });
  if (!access || !canManageCampaignSettings(access.permissions)) {
    return {
      ok: false,
      status: 403,
      error: "Unauthorized or campaign is archived.",
    };
  }

  const alias = normalizeCampaignSlug(rawAlias);
  if (!isValidCampaignSlug(alias)) {
    return {
      ok: false,
      status: 400,
      error:
        "Alias must be 2-64 lowercase alphanumeric characters or hyphens and cannot be a reserved path.",
    };
  }

  if (alias === access.campaign.slug) {
    return {
      ok: false,
      status: 400,
      error: `"/e/${alias}" is already this event's primary slug.`,
    };
  }

  // Cannot steal another campaign's primary slug
  const [primaryOwner] = await db
    .select({
      id: schema.campaigns.id,
      slug: schema.campaigns.slug,
      title: schema.campaigns.title,
    })
    .from(schema.campaigns)
    .where(eq(schema.campaigns.slug, alias))
    .limit(1);

  if (primaryOwner) {
    return {
      ok: false,
      status: 409,
      error: `"/e/${alias}" is the primary slug of "${primaryOwner.title}". Rename that event's primary slug first to free it.`,
      conflictCampaignSlug: primaryOwner.slug,
      conflictCampaignTitle: primaryOwner.title,
    };
  }

  // Check if alias already exists on this or another campaign
  const [existingAlias] = await db
    .select({
      id: schema.campaignSlugAliases.id,
      campaignId: schema.campaignSlugAliases.campaignId,
      ownerSlug: schema.campaigns.slug,
      ownerTitle: schema.campaigns.title,
    })
    .from(schema.campaignSlugAliases)
    .innerJoin(
      schema.campaigns,
      eq(schema.campaignSlugAliases.campaignId, schema.campaigns.id)
    )
    .where(eq(schema.campaignSlugAliases.slug, alias))
    .limit(1);

  if (existingAlias) {
    if (existingAlias.campaignId === access.campaign.id) {
      return {
        ok: false,
        status: 409,
        error: `"/e/${alias}" is already attached to this event.`,
      };
    }

    if (!options.forceReassign) {
      return {
        ok: false,
        status: 409,
        error: `"/e/${alias}" is currently assigned to "${existingAlias.ownerTitle}". Confirm to move it to this event.`,
        conflictCampaignSlug: existingAlias.ownerSlug,
        conflictCampaignTitle: existingAlias.ownerTitle,
      };
    }

    // Verify permission to detach from the previous campaign
    if (!access.actor.isMasterAdmin) {
      const sourceAccess = await resolveCampaignAccess(personId, {
        id: existingAlias.campaignId,
      });
      if (!sourceAccess || !canManageCampaignSettings(sourceAccess.permissions)) {
        return {
          ok: false,
          status: 403,
          error: `Only Master Admin or an Event Lead of "${existingAlias.ownerTitle}" can move "/e/${alias}".`,
        };
      }
    }

    await withTransaction(async (tx) => {
      await tx
        .update(schema.campaignSlugAliases)
        .set({
          campaignId: access.campaign.id,
          createdBy: access.actor.personId,
        })
        .where(eq(schema.campaignSlugAliases.id, existingAlias.id));

      await recordEventAudit(
        {
          campaignId: existingAlias.campaignId,
          actorPersonId: access.actor.personId,
          action: "campaign.slug_alias_moved",
          targetType: "campaign",
          targetId: existingAlias.campaignId,
          targetLabel: existingAlias.ownerTitle,
          metadataJson: {
            slug: alias,
            movedToCampaignId: access.campaign.id,
            movedToSlug: access.campaign.slug,
          },
        },
        tx
      );

      await recordEventAudit(
        {
          campaignId: access.campaign.id,
          actorPersonId: access.actor.personId,
          action: "campaign.slug_alias_moved",
          targetType: "campaign",
          targetId: access.campaign.id,
          targetLabel: access.campaign.title,
          metadataJson: {
            slug: alias,
            movedFromCampaignId: existingAlias.campaignId,
            movedFromSlug: existingAlias.ownerSlug,
          },
        },
        tx
      );
    });

    return {
      ok: true,
      aliasId: existingAlias.id,
      slug: alias,
      movedFromSlug: existingAlias.ownerSlug,
    };
  }

  const created = await withTransaction(async (tx) => {
    const [inserted] = await tx
      .insert(schema.campaignSlugAliases)
      .values({
        campaignId: access.campaign.id,
        slug: alias,
        createdBy: access.actor.personId,
      })
      .returning();

    await recordEventAudit(
      {
        campaignId: access.campaign.id,
        actorPersonId: access.actor.personId,
        action: "campaign.slug_alias_added",
        targetType: "campaign",
        targetId: access.campaign.id,
        targetLabel: access.campaign.title,
        metadataJson: { slug: alias },
      },
      tx
    );

    return inserted;
  });

  return { ok: true, aliasId: created.id, slug: created.slug };
}

export async function removeCampaignSlugAliasAsPerson(
  personId: string,
  campaignSlug: string,
  aliasId: string
): Promise<ServiceResult<{ removedSlug: string }>> {
  const access = await resolveCampaignAccess(personId, { slug: campaignSlug });
  if (!access || !canManageCampaignSettings(access.permissions)) {
    return {
      ok: false,
      status: 403,
      error: "Unauthorized or campaign is archived.",
    };
  }

  const [existing] = await db
    .select()
    .from(schema.campaignSlugAliases)
    .where(
      and(
        eq(schema.campaignSlugAliases.id, aliasId),
        eq(schema.campaignSlugAliases.campaignId, access.campaign.id)
      )
    )
    .limit(1);

  if (!existing) {
    return { ok: false, status: 404, error: "Alias slug not found." };
  }

  await withTransaction(async (tx) => {
    await tx
      .delete(schema.campaignSlugAliases)
      .where(eq(schema.campaignSlugAliases.id, existing.id));

    await recordEventAudit(
      {
        campaignId: access.campaign.id,
        actorPersonId: access.actor.personId,
        action: "campaign.slug_alias_removed",
        targetType: "campaign",
        targetId: access.campaign.id,
        targetLabel: access.campaign.title,
        metadataJson: { slug: existing.slug },
      },
      tx
    );
  });

  return { ok: true, removedSlug: existing.slug };
}

export async function renameCampaignPrimarySlugAsPerson(
  personId: string,
  currentSlug: string,
  rawNewSlug: string,
  options: { keepOldAsAlias?: boolean; forceReassign?: boolean } = {}
): Promise<ServiceResult<{ slug: string; previousSlug: string }>> {
  const access = await resolveCampaignAccess(personId, { slug: currentSlug });
  if (!access || !canManageCampaignSettings(access.permissions)) {
    return {
      ok: false,
      status: 403,
      error: "Unauthorized or campaign is archived.",
    };
  }

  const nextSlug = normalizeCampaignSlug(rawNewSlug);
  if (!isValidCampaignSlug(nextSlug)) {
    return {
      ok: false,
      status: 400,
      error:
        "Slug must be 2-64 lowercase alphanumeric characters or hyphens and cannot be a reserved path.",
    };
  }

  const oldSlug = access.campaign.slug;
  if (nextSlug === oldSlug) {
    return { ok: true, slug: oldSlug, previousSlug: oldSlug };
  }

  const [primaryConflict] = await db
    .select({
      id: schema.campaigns.id,
      slug: schema.campaigns.slug,
      title: schema.campaigns.title,
    })
    .from(schema.campaigns)
    .where(eq(schema.campaigns.slug, nextSlug))
    .limit(1);

  if (primaryConflict && primaryConflict.id !== access.campaign.id) {
    return {
      ok: false,
      status: 409,
      error: `"/e/${nextSlug}" is already the primary slug of "${primaryConflict.title}".`,
      conflictCampaignSlug: primaryConflict.slug,
      conflictCampaignTitle: primaryConflict.title,
    };
  }

  const [aliasConflict] = await db
    .select({
      id: schema.campaignSlugAliases.id,
      campaignId: schema.campaignSlugAliases.campaignId,
      ownerSlug: schema.campaigns.slug,
      ownerTitle: schema.campaigns.title,
    })
    .from(schema.campaignSlugAliases)
    .innerJoin(
      schema.campaigns,
      eq(schema.campaignSlugAliases.campaignId, schema.campaigns.id)
    )
    .where(eq(schema.campaignSlugAliases.slug, nextSlug))
    .limit(1);

  if (aliasConflict && aliasConflict.campaignId !== access.campaign.id) {
    if (!options.forceReassign) {
      return {
        ok: false,
        status: 409,
        error: `"/e/${nextSlug}" is currently an alias on "${aliasConflict.ownerTitle}". Confirm to move it here as the primary slug.`,
        conflictCampaignSlug: aliasConflict.ownerSlug,
        conflictCampaignTitle: aliasConflict.ownerTitle,
      };
    }
    if (!access.actor.isMasterAdmin) {
      const sourceAccess = await resolveCampaignAccess(personId, {
        id: aliasConflict.campaignId,
      });
      if (!sourceAccess || !canManageCampaignSettings(sourceAccess.permissions)) {
        return {
          ok: false,
          status: 403,
          error: `Only Master Admin or an Event Lead of "${aliasConflict.ownerTitle}" can move "/e/${nextSlug}".`,
        };
      }
    }
  }

  await withTransaction(async (tx) => {
    if (aliasConflict) {
      await tx
        .delete(schema.campaignSlugAliases)
        .where(eq(schema.campaignSlugAliases.id, aliasConflict.id));

      if (aliasConflict.campaignId !== access.campaign.id) {
        await recordEventAudit(
          {
            campaignId: aliasConflict.campaignId,
            actorPersonId: access.actor.personId,
            action: "campaign.slug_alias_moved",
            targetType: "campaign",
            targetId: aliasConflict.campaignId,
            targetLabel: aliasConflict.ownerTitle,
            metadataJson: {
              slug: nextSlug,
              movedToCampaignId: access.campaign.id,
              movedToSlug: nextSlug,
            },
          },
          tx
        );
      }
    }

    await tx
      .update(schema.campaigns)
      .set({
        slug: nextSlug,
        updatedBy: access.actor.personId,
        updatedAt: new Date(),
      })
      .where(eq(schema.campaigns.id, access.campaign.id));

    if (options.keepOldAsAlias) {
      await tx
        .insert(schema.campaignSlugAliases)
        .values({
          campaignId: access.campaign.id,
          slug: oldSlug,
          createdBy: access.actor.personId,
        })
        .onConflictDoNothing();
    }

    await recordEventAudit(
      {
        campaignId: access.campaign.id,
        actorPersonId: access.actor.personId,
        action: "campaign.slug_renamed",
        targetType: "campaign",
        targetId: access.campaign.id,
        targetLabel: access.campaign.title,
        metadataJson: {
          from: oldSlug,
          to: nextSlug,
          keepOldAsAlias: Boolean(options.keepOldAsAlias),
        },
      },
      tx
    );
  });

  return { ok: true, slug: nextSlug, previousSlug: oldSlug };
}

export async function changeCampaignStatusAsPerson(
  personId: string,
  slug: string,
  nextStatus: CampaignStatus
): Promise<ServiceResult> {
  const access = await resolveCampaignAccess(personId, { slug });
  if (!access) {
    return { ok: false, status: 403, error: "Unauthorized." };
  }

  const isArchiveTransition =
    nextStatus === "archived" || access.campaign.status === "archived";
  if (isArchiveTransition) {
    if (!canArchiveCampaign(access.permissions)) {
      return {
        ok: false,
        status: 403,
        error: "Only Master Admin can archive or unarchive campaigns.",
      };
    }
  } else if (!canManageCampaignSettings(access.permissions)) {
    return {
      ok: false,
      status: 403,
      error: "Only Master Admin or Event Lead can publish/unpublish campaigns.",
    };
  }

  const previousStatus = access.campaign.status;
  if (previousStatus === nextStatus) return { ok: true };

  const now = new Date();
  await withTransaction(async (tx) => {
    await tx
      .update(schema.campaigns)
      .set({
        status: nextStatus,
        ...(nextStatus === "archived"
          ? {
              isRegistrationOpen: false,
              isBookingOpen: false,
              archivedAt: now,
              archivedBy: access.actor.personId,
            }
          : {
              archivedAt: null,
              archivedBy: null,
            }),
        updatedBy: access.actor.personId,
        updatedAt: now,
      })
      .where(eq(schema.campaigns.id, access.campaign.id));

    await recordEventAudit(
      {
        campaignId: access.campaign.id,
        actorPersonId: access.actor.personId,
        action: "campaign.status_changed",
        targetType: "campaign",
        targetId: access.campaign.id,
        targetLabel: access.campaign.title,
        metadataJson: { from: previousStatus, to: nextStatus },
      },
      tx
    );
  });

  return { ok: true };
}

// ============================================================================
// 2. Campaign Sessions CRUD
// ============================================================================

export async function createCampaignSessionAsPerson(
  personId: string,
  slug: string,
  input: {
    name: string;
    category?: string;
    date: string;
    durationMinutes: number;
    description?: string | null;
    location?: string | null;
    instructorName?: string | null;
    bookingLimit: number;
    slotDurationMinutes?: number;
    parallelCapacity?: number;
    isShown?: boolean;
  }
): Promise<ServiceResult<{ sessionId: string }>> {
  const access = await resolveCampaignAccess(personId, { slug });
  if (!access || !canManageCampaignSessions(access.permissions)) {
    return { ok: false, status: 403, error: "Unauthorized or campaign archived." };
  }

  const name = (input.name ?? "").trim();
  const category = (input.category ?? "Workshop").trim() || "Workshop";
  const date = new Date(input.date);
  if (!name) return { ok: false, status: 400, error: "Session name is required." };
  if (Number.isNaN(date.getTime())) {
    return { ok: false, status: 400, error: "Valid session date/time is required." };
  }

  const durationMinutes = Math.max(0, Math.floor(Number(input.durationMinutes) || 0));
  const slotDurationMinutes = Math.max(
    0,
    Math.floor(Number(input.slotDurationMinutes) || 0)
  );
  const parallelCapacity = Math.max(
    1,
    Math.floor(Number(input.parallelCapacity) || 1)
  );
  const rawLimit = Math.max(0, Math.floor(Number(input.bookingLimit) || 0));
  const effectiveLimit = computeSessionCapacity({
    durationMinutes,
    bookingLimit: rawLimit,
    slotDurationMinutes,
    parallelCapacity,
  });

  const [created] = await withTransaction(async (tx) => {
    const rows = await tx
      .insert(schema.campaignSessions)
      .values({
        campaignId: access.campaign.id,
        name,
        category,
        date,
        durationMinutes,
        description: input.description?.trim() || null,
        location: input.location?.trim() || null,
        instructorName: input.instructorName?.trim() || null,
        bookingLimit: effectiveLimit,
        slotDurationMinutes,
        parallelCapacity,
        isShown: input.isShown ?? true,
        createdBy: access.actor.personId,
      })
      .returning();

    await recordEventAudit(
      {
        campaignId: access.campaign.id,
        actorPersonId: access.actor.personId,
        action: "session.created",
        targetType: "session",
        targetId: rows[0].id,
        targetLabel: name,
        metadataJson: {
          category,
          bookingLimit: effectiveLimit,
          slotDurationMinutes,
          parallelCapacity,
        },
      },
      tx
    );

    return rows;
  });

  return { ok: true, sessionId: created.id };
}

export async function updateCampaignSessionAsPerson(
  personId: string,
  slug: string,
  sessionId: string,
  input: {
    name?: string;
    category?: string;
    date?: string;
    durationMinutes?: number;
    description?: string | null;
    location?: string | null;
    instructorName?: string | null;
    bookingLimit?: number;
    slotDurationMinutes?: number;
    parallelCapacity?: number;
    isShown?: boolean;
  }
): Promise<ServiceResult> {
  const access = await resolveCampaignAccess(personId, { slug });
  if (!access || !canManageCampaignSessions(access.permissions)) {
    return { ok: false, status: 403, error: "Unauthorized or campaign archived." };
  }

  const [existing] = await db
    .select()
    .from(schema.campaignSessions)
    .where(
      and(
        eq(schema.campaignSessions.id, sessionId),
        eq(schema.campaignSessions.campaignId, access.campaign.id)
      )
    )
    .limit(1);

  if (!existing) {
    return { ok: false, status: 404, error: "Session not found." };
  }

  const name = input.name !== undefined ? input.name.trim() : existing.name;
  if (!name) return { ok: false, status: 400, error: "Session name is required." };

  const category =
    input.category !== undefined
      ? input.category.trim() || "Workshop"
      : existing.category;
  const date = input.date !== undefined ? new Date(input.date) : existing.date;
  if (Number.isNaN(date.getTime())) {
    return { ok: false, status: 400, error: "Invalid session date." };
  }

  const durationMinutes =
    input.durationMinutes !== undefined
      ? Math.max(0, Math.floor(Number(input.durationMinutes) || 0))
      : existing.durationMinutes;
  const slotDurationMinutes =
    input.slotDurationMinutes !== undefined
      ? Math.max(0, Math.floor(Number(input.slotDurationMinutes) || 0))
      : existing.slotDurationMinutes;
  const parallelCapacity =
    input.parallelCapacity !== undefined
      ? Math.max(1, Math.floor(Number(input.parallelCapacity) || 1))
      : existing.parallelCapacity;
  const rawLimit =
    input.bookingLimit !== undefined
      ? Math.max(0, Math.floor(Number(input.bookingLimit) || 0))
      : existing.bookingLimit;
  const effectiveLimit = computeSessionCapacity({
    durationMinutes,
    bookingLimit: rawLimit,
    slotDurationMinutes,
    parallelCapacity,
  });

  await withTransaction(async (tx) => {
    await tx
      .update(schema.campaignSessions)
      .set({
        name,
        category,
        date,
        durationMinutes,
        description:
          input.description !== undefined
            ? input.description?.trim() || null
            : existing.description,
        location:
          input.location !== undefined
            ? input.location?.trim() || null
            : existing.location,
        instructorName:
          input.instructorName !== undefined
            ? input.instructorName?.trim() || null
            : existing.instructorName,
        bookingLimit: effectiveLimit,
        slotDurationMinutes,
        parallelCapacity,
        isShown: input.isShown ?? existing.isShown,
        updatedAt: new Date(),
      })
      .where(eq(schema.campaignSessions.id, existing.id));

    await recordEventAudit(
      {
        campaignId: access.campaign.id,
        actorPersonId: access.actor.personId,
        action: "session.updated",
        targetType: "session",
        targetId: existing.id,
        targetLabel: name,
        metadataJson: { category, bookingLimit: effectiveLimit },
      },
      tx
    );
  });

  return { ok: true };
}

export async function deleteCampaignSessionAsPerson(
  personId: string,
  slug: string,
  sessionId: string
): Promise<ServiceResult> {
  const access = await resolveCampaignAccess(personId, { slug });
  if (!access || !canManageCampaignSessions(access.permissions)) {
    return { ok: false, status: 403, error: "Unauthorized or campaign archived." };
  }

  const [existing] = await db
    .select()
    .from(schema.campaignSessions)
    .where(
      and(
        eq(schema.campaignSessions.id, sessionId),
        eq(schema.campaignSessions.campaignId, access.campaign.id)
      )
    )
    .limit(1);

  if (!existing) {
    return { ok: false, status: 404, error: "Session not found." };
  }

  await withTransaction(async (tx) => {
    await tx
      .delete(schema.campaignSessions)
      .where(eq(schema.campaignSessions.id, existing.id));

    await recordEventAudit(
      {
        campaignId: access.campaign.id,
        actorPersonId: access.actor.personId,
        action: "session.deleted",
        targetType: "session",
        targetId: existing.id,
        targetLabel: existing.name,
        metadataJson: { category: existing.category },
      },
      tx
    );
  });

  return { ok: true };
}

// ============================================================================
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
// 4. Admin Sessions & Bookings Operations
// ============================================================================

export async function getAdminCampaignSessions(personId: string, slug: string) {
  const access = await resolveCampaignAccess(personId, { slug });
  if (!access) return null;

  const sessionsRows = await db
    .select()
    .from(schema.campaignSessions)
    .where(eq(schema.campaignSessions.campaignId, access.campaign.id))
    .orderBy(asc(schema.campaignSessions.date), asc(schema.campaignSessions.name));

  const sessionIds = sessionsRows.map((s) => s.id);
  const bookingsRows =
    sessionIds.length > 0
      ? await db
          .select({
            bookingId: schema.eventBookings.id,
            sessionId: schema.eventBookings.sessionId,
            slotStart: schema.eventBookings.slotStart,
            confirmedAt: schema.eventBookings.confirmedAt,
            createdAt: schema.eventBookings.createdAt,
            registrationId: schema.eventRegistrations.id,
            attendeeName: schema.eventRegistrations.name,
            attendeePhone: schema.eventRegistrations.phone,
            attendeeEmail: schema.eventRegistrations.email,
          })
          .from(schema.eventBookings)
          .innerJoin(
            schema.eventRegistrations,
            eq(schema.eventBookings.registrationId, schema.eventRegistrations.id)
          )
          .where(inArray(schema.eventBookings.sessionId, sessionIds))
          .orderBy(asc(schema.eventBookings.createdAt))
      : [];

  const bookingsBySession = new Map<string, typeof bookingsRows>();
  for (const b of bookingsRows) {
    const arr = bookingsBySession.get(b.sessionId) ?? [];
    arr.push(b);
    bookingsBySession.set(b.sessionId, arr);
  }

  return sessionsRows.map((s) => {
    const list = bookingsBySession.get(s.id) ?? [];
    if (s.slotDurationMinutes > 0) {
      list.sort((a, b) => {
        const at = a.slotStart ? a.slotStart.getTime() : 0;
        const bt = b.slotStart ? b.slotStart.getTime() : 0;
        return at - bt;
      });
    }
    const capacity = computeSessionCapacity(s);
    return {
      id: s.id,
      name: s.name,
      category: s.category,
      date: s.date.toISOString(),
      durationMinutes: s.durationMinutes,
      description: s.description,
      location: s.location,
      instructorName: s.instructorName,
      bookingLimit: capacity,
      slotDurationMinutes: s.slotDurationMinutes,
      parallelCapacity: s.parallelCapacity,
      isShown: s.isShown,
      bookedCount: list.length,
      remainingSlots: Math.max(0, capacity - list.length),
      attendedCount: list.filter((b) => b.confirmedAt !== null).length,
      slots:
        s.slotDurationMinutes > 0
          ? buildSessionSlots({
              date: s.date,
              durationMinutes: s.durationMinutes,
              slotDurationMinutes: s.slotDurationMinutes,
              parallelCapacity: s.parallelCapacity,
              bookedSlotStarts: list.map((b) => b.slotStart),
            })
          : undefined,
      bookings: list.map((b) => ({
        bookingId: b.bookingId,
        registrationId: b.registrationId,
        name: b.attendeeName,
        phone: b.attendeePhone,
        email: b.attendeeEmail,
        slotStart: b.slotStart?.toISOString() ?? null,
        confirmedAt: b.confirmedAt?.toISOString() ?? null,
      })),
    };
  });
}

export async function confirmBookingAttendanceAsPerson(
  personId: string,
  slug: string,
  bookingId: string
): Promise<ServiceResult<{ alreadyConfirmed: boolean; confirmedAt: string }>> {
  const access = await resolveCampaignAccess(personId, { slug });
  if (!access || !canCheckInAttendees(access.permissions)) {
    return { ok: false, status: 403, error: "Unauthorized or campaign archived." };
  }

  const [row] = await db
    .select({
      booking: schema.eventBookings,
      sessionName: schema.campaignSessions.name,
      campaignId: schema.campaignSessions.campaignId,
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
        eq(schema.eventBookings.id, bookingId),
        eq(schema.campaignSessions.campaignId, access.campaign.id)
      )
    )
    .limit(1);

  if (!row) return { ok: false, status: 404, error: "Booking not found." };
  if (row.booking.confirmedAt) {
    return {
      ok: true,
      alreadyConfirmed: true,
      confirmedAt: row.booking.confirmedAt.toISOString(),
    };
  }

  const now = new Date();
  await withTransaction(async (tx) => {
    await tx
      .update(schema.eventBookings)
      .set({
        confirmedAt: now,
        confirmedBy: access.actor.personId,
      })
      .where(eq(schema.eventBookings.id, row.booking.id));

    await recordEventAudit(
      {
        campaignId: access.campaign.id,
        actorPersonId: access.actor.personId,
        action: "booking.confirmed",
        targetType: "booking",
        targetId: row.booking.id,
        targetLabel: `${row.attendeeName} — ${row.sessionName}`,
        metadataJson: {
          sessionId: row.booking.sessionId,
          slotStart: row.booking.slotStart?.toISOString() ?? null,
        },
      },
      tx
    );
  });

  return { ok: true, alreadyConfirmed: false, confirmedAt: now.toISOString() };
}

export async function resetBookingAttendanceAsPerson(
  personId: string,
  slug: string,
  bookingId: string
): Promise<ServiceResult> {
  const access = await resolveCampaignAccess(personId, { slug });
  if (!access || !canCheckInAttendees(access.permissions)) {
    return { ok: false, status: 403, error: "Unauthorized or campaign archived." };
  }

  const [row] = await db
    .select({
      booking: schema.eventBookings,
      sessionName: schema.campaignSessions.name,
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
        eq(schema.eventBookings.id, bookingId),
        eq(schema.campaignSessions.campaignId, access.campaign.id)
      )
    )
    .limit(1);

  if (!row) return { ok: false, status: 404, error: "Booking not found." };
  if (!row.booking.confirmedAt) return { ok: true };

  await withTransaction(async (tx) => {
    await tx
      .update(schema.eventBookings)
      .set({
        confirmedAt: null,
        confirmedBy: null,
      })
      .where(eq(schema.eventBookings.id, row.booking.id));

    await recordEventAudit(
      {
        campaignId: access.campaign.id,
        actorPersonId: access.actor.personId,
        action: "booking.checkin_reset",
        targetType: "booking",
        targetId: row.booking.id,
        targetLabel: `${row.attendeeName} — ${row.sessionName}`,
      },
      tx
    );
  });

  return { ok: true };
}

export interface QuickScanCheckInResult {
  ok: true;
  outcome:
    | "checked_in_now"
    | "already_checked_in"
    | "not_approved"
    | "not_booked";
  message: string;
  attendee: {
    id: string;
    name: string;
    email: string;
    phone: string;
    university: string;
    isApproved: boolean;
    isConfirmed: boolean;
    confirmedAt: string | null;
    isCateringReceived: boolean;
  };
  sessionBooking?: {
    bookingId: string;
    sessionName: string;
    slotStart: string | null;
    confirmedAt: string | null;
  };
}

/**
 * Processes a QR scan (or direct attendee ID selection) inside the Quick QR Check-In Reader.
 * Supports both Event Arrival check-in (`mode: "arrival"`) and Per-Session attendance check-in (`mode: "session"`).
 */
export async function quickScanCheckInAsPerson(
  personId: string,
  slug: string,
  input: {
    scannedValue: string;
    mode: "arrival" | "session";
    sessionId?: string | null;
  }
): Promise<QuickScanCheckInResult | { ok: false; error: string; status?: number }> {
  const access = await resolveCampaignAccess(personId, { slug });
  if (!access || !canCheckInAttendees(access.permissions)) {
    return {
      ok: false,
      status: 403,
      error: "Unauthorized or campaign is archived.",
    };
  }

  const parsed = parseScannedAttendeeQr(input.scannedValue, access.campaign.slug);
  if (!parsed.ok) {
    return { ok: false, status: 400, error: parsed.error };
  }

  const detail = await getAdminAttendeeDetail(
    personId,
    slug,
    parsed.registrationId
  );
  if (!detail) {
    return {
      ok: false,
      status: 404,
      error: "Attendee not found in this event.",
    };
  }

  const att = detail.attendee;
  const baseAttendee = {
    id: att.id,
    name: att.name,
    email: att.email,
    phone: att.phone,
    university: att.university,
    isApproved: att.isApproved,
    isConfirmed: att.isConfirmed,
    confirmedAt: att.confirmedAt,
    isCateringReceived: att.isCateringReceived,
  };

  if (!att.isApproved) {
    return {
      ok: true,
      outcome: "not_approved",
      message: `${att.name}'s registration is still Pending Approval.`,
      attendee: baseAttendee,
    };
  }

  if (input.mode === "session") {
    if (!input.sessionId) {
      return {
        ok: false,
        status: 400,
        error: "Please select a session before scanning in Session mode.",
      };
    }

    const booking = att.bookings.find((b) => b.sessionId === input.sessionId);
    if (!booking) {
      return {
        ok: true,
        outcome: "not_booked",
        message: `${att.name} does NOT have a booking for the selected session.`,
        attendee: baseAttendee,
      };
    }

    const res = await confirmBookingAttendanceAsPerson(
      personId,
      slug,
      booking.bookingId
    );
    if (!res.ok) return res;

    return {
      ok: true,
      outcome: res.alreadyConfirmed ? "already_checked_in" : "checked_in_now",
      message: res.alreadyConfirmed
        ? `${att.name} was already checked into ${booking.sessionName}.`
        : `Checked ${att.name} into ${booking.sessionName}!`,
      attendee: baseAttendee,
      sessionBooking: {
        bookingId: booking.bookingId,
        sessionName: booking.sessionName,
        slotStart: booking.slotStart,
        confirmedAt: res.confirmedAt,
      },
    };
  }

  // Default: Event Arrival check-in
  const arrivalRes = await confirmRegistrationArrivalAsPerson(
    personId,
    slug,
    att.id,
    { via: "qr_auto_scan" }
  );
  if (!arrivalRes.ok) return arrivalRes;

  return {
    ok: true,
    outcome: arrivalRes.alreadyConfirmed
      ? "already_checked_in"
      : "checked_in_now",
    message: arrivalRes.alreadyConfirmed
      ? `${att.name} was already checked in.`
      : `Checked in ${att.name}!`,
    attendee: {
      ...baseAttendee,
      isConfirmed: true,
      confirmedAt: arrivalRes.confirmedAt,
    },
  };
}

export async function cancelBookingAsPerson(
  personId: string,
  slug: string,
  bookingId: string
): Promise<ServiceResult> {
  const access = await resolveCampaignAccess(personId, { slug });
  if (!access || !canCancelBookings(access.permissions)) {
    return { ok: false, status: 403, error: "Unauthorized or campaign archived." };
  }

  const [row] = await db
    .select({
      booking: schema.eventBookings,
      sessionName: schema.campaignSessions.name,
      attendeeName: schema.eventRegistrations.name,
      attendeeEmail: schema.eventRegistrations.email,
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
        eq(schema.eventBookings.id, bookingId),
        eq(schema.campaignSessions.campaignId, access.campaign.id)
      )
    )
    .limit(1);

  if (!row) return { ok: false, status: 404, error: "Booking not found." };

  await withTransaction(async (tx) => {
    await tx
      .delete(schema.eventBookings)
      .where(eq(schema.eventBookings.id, row.booking.id));

    await recordEventAudit(
      {
        campaignId: access.campaign.id,
        actorPersonId: access.actor.personId,
        action: "booking.cancelled",
        targetType: "booking",
        targetId: row.booking.id,
        targetLabel: `${row.attendeeName} — ${row.sessionName}`,
        metadataJson: {
          attendeeEmail: row.attendeeEmail,
          sessionId: row.booking.sessionId,
          slotStart: row.booking.slotStart?.toISOString() ?? null,
        },
      },
      tx
    );
  });

  return { ok: true };
}

// ============================================================================
// 5. Organizers (Catering List + Single Add + .xlsx Import + Delete)
// ============================================================================

export async function getAdminCampaignOrganizers(personId: string, slug: string) {
  const access = await resolveCampaignAccess(personId, { slug });
  if (!access) return null;

  const rows = await db
    .select()
    .from(schema.eventOrganizers)
    .where(eq(schema.eventOrganizers.campaignId, access.campaign.id))
    .orderBy(asc(schema.eventOrganizers.name));

  return rows.map((o) => ({
    id: o.id,
    personId: o.personId,
    name: o.name,
    position: o.position,
    nationalId: o.nationalId,
    university: o.university,
    major: o.major,
    isCateringReceived: o.cateringReceivedAt !== null,
    cateringReceivedAt: o.cateringReceivedAt?.toISOString() ?? null,
    createdAt: o.createdAt.toISOString(),
  }));
}

export async function addCampaignOrganizerAsPerson(
  personId: string,
  slug: string,
  input: {
    personId?: string | null;
    name: string;
    position?: string;
    nationalId?: string | null;
    university?: string;
    major?: string;
  }
): Promise<ServiceResult<{ organizerId: string }>> {
  const access = await resolveCampaignAccess(personId, { slug });
  if (!access || !canManageOrganizers(access.permissions)) {
    return { ok: false, status: 403, error: "Unauthorized or campaign archived." };
  }

  let resolvedName = (input.name ?? "").trim();
  const linkedPersonId = input.personId || null;

  if (linkedPersonId && !resolvedName) {
    const [p] = await db
      .select({ fullName: schema.persons.fullName })
      .from(schema.persons)
      .where(eq(schema.persons.id, linkedPersonId))
      .limit(1);
    if (!p) return { ok: false, status: 404, error: "Selected chapter member not found." };
    resolvedName = p.fullName;
  }

  if (!resolvedName) {
    return { ok: false, status: 400, error: "Organizer name is required." };
  }

  const [created] = await withTransaction(async (tx) => {
    const rows = await tx
      .insert(schema.eventOrganizers)
      .values({
        campaignId: access.campaign.id,
        personId: linkedPersonId,
        name: resolvedName,
        position: (input.position ?? "").trim() || "Member",
        nationalId: input.nationalId?.trim() || null,
        university: (input.university ?? "").trim(),
        major: (input.major ?? "").trim(),
        createdBy: access.actor.personId,
      })
      .returning();

    await recordEventAudit(
      {
        campaignId: access.campaign.id,
        actorPersonId: access.actor.personId,
        action: "organizer.added",
        targetType: "organizer",
        targetId: rows[0].id,
        targetLabel: resolvedName,
        metadataJson: { linkedPersonId, position: rows[0].position },
      },
      tx
    );

    return rows;
  });

  return { ok: true, organizerId: created.id };
}

export async function importCampaignOrganizersAsPerson(
  personId: string,
  slug: string,
  buffer: Buffer
): Promise<ServiceResult<{ created: number; skipped: number }>> {
  const access = await resolveCampaignAccess(personId, { slug });
  if (!access || !canManageOrganizers(access.permissions)) {
    return { ok: false, status: 403, error: "Unauthorized or campaign archived." };
  }

  let parsedRows;
  try {
    parsedRows = await parseOrganizersXlsx(buffer);
  } catch (err: unknown) {
    return {
      ok: false,
      status: 400,
      error: err instanceof Error ? err.message : "Failed to parse .xlsx file.",
    };
  }

  if (parsedRows.length === 0) {
    return { ok: false, status: 400, error: "No valid organizer rows found in spreadsheet." };
  }

  const result = await withTransaction(async (tx) => {
    const existing = await tx
      .select({
        name: schema.eventOrganizers.name,
        nationalId: schema.eventOrganizers.nationalId,
      })
      .from(schema.eventOrganizers)
      .where(eq(schema.eventOrganizers.campaignId, access.campaign.id));

    const existingKeys = new Set(
      existing.map((e) => `${e.name.toLowerCase()}::${e.nationalId ?? ""}`)
    );

    const toInsert: Array<typeof schema.eventOrganizers.$inferInsert> = [];
    let skipped = 0;

    for (const row of parsedRows) {
      const key = `${row.name.toLowerCase()}::${row.nationalId ?? ""}`;
      if (existingKeys.has(key)) {
        skipped += 1;
        continue;
      }
      existingKeys.add(key);
      toInsert.push({
        campaignId: access.campaign.id,
        personId: null,
        name: row.name,
        position: row.position,
        nationalId: row.nationalId,
        university: row.university,
        major: row.major,
        createdBy: access.actor.personId,
      });
    }

    if (toInsert.length > 0) {
      await tx.insert(schema.eventOrganizers).values(toInsert);
    }

    await recordEventAudit(
      {
        campaignId: access.campaign.id,
        actorPersonId: access.actor.personId,
        action: "organizer.imported",
        targetType: "organizer",
        targetId: access.campaign.id,
        targetLabel: `Bulk .xlsx Import (${toInsert.length} added)`,
        metadataJson: { created: toInsert.length, skipped },
      },
      tx
    );

    return { created: toInsert.length, skipped };
  });

  return { ok: true, ...result };
}

export async function deleteCampaignOrganizerAsPerson(
  personId: string,
  slug: string,
  organizerId: string
): Promise<ServiceResult> {
  const access = await resolveCampaignAccess(personId, { slug });
  if (!access || !canManageOrganizers(access.permissions)) {
    return { ok: false, status: 403, error: "Unauthorized or campaign archived." };
  }

  const [existing] = await db
    .select()
    .from(schema.eventOrganizers)
    .where(
      and(
        eq(schema.eventOrganizers.id, organizerId),
        eq(schema.eventOrganizers.campaignId, access.campaign.id)
      )
    )
    .limit(1);

  if (!existing) return { ok: false, status: 404, error: "Organizer not found." };

  await withTransaction(async (tx) => {
    await tx
      .delete(schema.eventOrganizers)
      .where(eq(schema.eventOrganizers.id, existing.id));

    await recordEventAudit(
      {
        campaignId: access.campaign.id,
        actorPersonId: access.actor.personId,
        action: "organizer.deleted",
        targetType: "organizer",
        targetId: existing.id,
        targetLabel: existing.name,
        metadataJson: { position: existing.position },
      },
      tx
    );
  });

  return { ok: true };
}

export async function setOrganizerCateringAsPerson(
  personId: string,
  slug: string,
  organizerId: string,
  received: boolean
): Promise<ServiceResult<{ cateringReceivedAt: string | null }>> {
  const access = await resolveCampaignAccess(personId, { slug });
  if (!access || !canManageCatering(access.permissions)) {
    return { ok: false, status: 403, error: "Unauthorized or campaign archived." };
  }

  const [existing] = await db
    .select()
    .from(schema.eventOrganizers)
    .where(
      and(
        eq(schema.eventOrganizers.id, organizerId),
        eq(schema.eventOrganizers.campaignId, access.campaign.id)
      )
    )
    .limit(1);

  if (!existing) return { ok: false, status: 404, error: "Organizer not found." };

  const now = received ? new Date() : null;
  await withTransaction(async (tx) => {
    await tx
      .update(schema.eventOrganizers)
      .set({
        cateringReceivedAt: now,
        cateringReceivedBy: received ? access.actor.personId : null,
      })
      .where(eq(schema.eventOrganizers.id, existing.id));

    await recordEventAudit(
      {
        campaignId: access.campaign.id,
        actorPersonId: access.actor.personId,
        action: received
          ? "organizer.catering_marked"
          : "organizer.catering_reset",
        targetType: "organizer",
        targetId: existing.id,
        targetLabel: existing.name,
      },
      tx
    );
  });

  return { ok: true, cateringReceivedAt: now?.toISOString() ?? null };
}

// ============================================================================
// 6. Staff Delegation (`event_staff`)
// ============================================================================

export async function getAdminCampaignStaff(personId: string, slug: string) {
  const access = await resolveCampaignAccess(personId, { slug });
  if (!access) return null;

  const rows = await db
    .select({
      id: schema.eventStaff.id,
      personId: schema.eventStaff.personId,
      role: schema.eventStaff.role,
      createdAt: schema.eventStaff.createdAt,
      fullName: schema.persons.fullName,
      email: schema.persons.email,
      phoneNumber: schema.persons.phoneNumber,
    })
    .from(schema.eventStaff)
    .innerJoin(schema.persons, eq(schema.eventStaff.personId, schema.persons.id))
    .where(eq(schema.eventStaff.campaignId, access.campaign.id))
    .orderBy(asc(schema.persons.fullName));

  return rows.map((r) => ({
    ...r,
    createdAt: r.createdAt.toISOString(),
  }));
}

export async function assignCampaignStaffAsPerson(
  personId: string,
  slug: string,
  targetPersonId: string,
  role: EventStaffRole
): Promise<ServiceResult> {
  const access = await resolveCampaignAccess(personId, { slug });
  if (!access || !canAssignEventStaffRole(access.permissions, role)) {
    return {
      ok: false,
      status: 403,
      error: "Unauthorized to assign this staff role on this campaign.",
    };
  }

  const [targetPerson] = await db
    .select({
      id: schema.persons.id,
      fullName: schema.persons.fullName,
      email: schema.persons.email,
      isActive: schema.persons.isActive,
    })
    .from(schema.persons)
    .where(eq(schema.persons.id, targetPersonId))
    .limit(1);

  if (!targetPerson || !targetPerson.isActive) {
    return { ok: false, status: 404, error: "Selected chapter member not found." };
  }

  const [existing] = await db
    .select()
    .from(schema.eventStaff)
    .where(
      and(
        eq(schema.eventStaff.campaignId, access.campaign.id),
        eq(schema.eventStaff.personId, targetPerson.id)
      )
    )
    .limit(1);

  // A lead cannot demote or modify an existing lead
  if (
    existing &&
    existing.role === "lead" &&
    !canAssignEventStaffRole(access.permissions, "lead")
  ) {
    return {
      ok: false,
      status: 403,
      error: "Only Master Admin can modify an Event Lead assignment.",
    };
  }

  await withTransaction(async (tx) => {
    if (existing) {
      await tx
        .update(schema.eventStaff)
        .set({ role, assignedBy: access.actor.personId })
        .where(eq(schema.eventStaff.id, existing.id));

      await recordEventAudit(
        {
          campaignId: access.campaign.id,
          actorPersonId: access.actor.personId,
          action: "staff.role_updated",
          targetType: "staff",
          targetId: targetPerson.id,
          targetLabel: `${targetPerson.fullName} (${targetPerson.email})`,
          metadataJson: { fromRole: existing.role, toRole: role },
        },
        tx
      );
    } else {
      await tx.insert(schema.eventStaff).values({
        campaignId: access.campaign.id,
        personId: targetPerson.id,
        role,
        assignedBy: access.actor.personId,
      });

      await recordEventAudit(
        {
          campaignId: access.campaign.id,
          actorPersonId: access.actor.personId,
          action: "staff.assigned",
          targetType: "staff",
          targetId: targetPerson.id,
          targetLabel: `${targetPerson.fullName} (${targetPerson.email})`,
          metadataJson: { role },
        },
        tx
      );
    }
  });

  return { ok: true };
}

export async function removeCampaignStaffAsPerson(
  personId: string,
  slug: string,
  targetPersonId: string
): Promise<ServiceResult> {
  const access = await resolveCampaignAccess(personId, { slug });
  if (!access) return { ok: false, status: 403, error: "Unauthorized." };

  const [existing] = await db
    .select({
      id: schema.eventStaff.id,
      role: schema.eventStaff.role,
      fullName: schema.persons.fullName,
      email: schema.persons.email,
    })
    .from(schema.eventStaff)
    .innerJoin(schema.persons, eq(schema.eventStaff.personId, schema.persons.id))
    .where(
      and(
        eq(schema.eventStaff.campaignId, access.campaign.id),
        eq(schema.eventStaff.personId, targetPersonId)
      )
    )
    .limit(1);

  if (!existing) {
    return { ok: false, status: 404, error: "Staff assignment not found." };
  }

  if (!canAssignEventStaffRole(access.permissions, existing.role)) {
    return {
      ok: false,
      status: 403,
      error: "Unauthorized to remove this staff member.",
    };
  }

  await withTransaction(async (tx) => {
    await tx
      .delete(schema.eventStaff)
      .where(eq(schema.eventStaff.id, existing.id));

    await recordEventAudit(
      {
        campaignId: access.campaign.id,
        actorPersonId: access.actor.personId,
        action: "staff.removed",
        targetType: "staff",
        targetId: targetPersonId,
        targetLabel: `${existing.fullName} (${existing.email})`,
        metadataJson: { role: existing.role },
      },
      tx
    );
  });

  return { ok: true };
}

// ============================================================================
// 7. Attendee Export (CSV & XLSX)
// ============================================================================

export async function exportCampaignAttendeesAsPerson(
  personId: string,
  slug: string,
  format: "csv" | "xlsx"
): Promise<
  | { ok: true; contentType: string; filename: string; body: Buffer | string }
  | { ok: false; status: number; error: string }
> {
  const access = await resolveCampaignAccess(personId, { slug });
  if (!access || !canExportAttendees(access.permissions)) {
    return { ok: false, status: 403, error: "Unauthorized to export attendees." };
  }

  const attendees = await getAdminCampaignAttendees(personId, slug);
  if (!attendees) {
    return { ok: false, status: 404, error: "Campaign not found." };
  }

  const customFields = (access.campaign.customFieldsJson ?? []) as CustomFieldDefinition[];
  const definedKeys = new Set(customFields.map((f) => f.key));
  const orphanKeys = new Set<string>();
  for (const a of attendees) {
    for (const [k, v] of Object.entries(a.customAnswers ?? {})) {
      if (definedKeys.has(k)) continue;
      if (v !== null && v !== undefined && v !== "") {
        orphanKeys.add(k);
      }
    }
  }
  const customColumns = [
    ...customFields.map((f) => ({ key: f.key, label: f.label })),
    ...Array.from(orphanKeys)
      .sort()
      .map((key) => ({ key, label: `${key} (Removed)` })),
  ];

  const exportRows: AttendeeExportRow[] = attendees.map((a) => ({
    name: a.name,
    email: a.email,
    phone: a.phone,
    nationalId: a.nationalId ?? "",
    gender: a.isMale ? "Male" : "Female",
    university: a.university,
    faculty: a.faculty,
    major: a.major,
    status: a.isApproved ? "Approved" : "Pending",
    checkedIn: a.isConfirmed ? "Yes" : "No",
    catering: a.isCateringReceived ? "Received" : "Not yet",
    createdAt: formatDisplayDateTime(a.createdAt),
    customAnswers: a.customAnswers,
  }));

  if (format === "csv") {
    const csv = buildAttendeesCsv(exportRows, customColumns);
    return {
      ok: true,
      contentType: "text/csv; charset=utf-8",
      filename: `${access.campaign.slug}-attendees.csv`,
      body: csv,
    };
  }

  const buffer = await buildAttendeesXlsx(
    exportRows,
    customColumns,
    access.campaign.title
  );
  return {
    ok: true,
    contentType:
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    filename: `${access.campaign.slug}-attendees.xlsx`,
    body: buffer,
  };
}

// ============================================================================
// 8. Statistics & Action Accountability Audit Log
// ============================================================================

export async function getCampaignStatisticsAndAudit(
  personId: string,
  slug: string
) {
  const access = await resolveCampaignAccess(personId, { slug });
  if (!access || !canViewCampaignStats(access.permissions)) {
    return null;
  }

  const [attendees, sessions, organizers, auditRows] = await Promise.all([
    getAdminCampaignAttendees(personId, slug),
    getAdminCampaignSessions(personId, slug),
    getAdminCampaignOrganizers(personId, slug),
    db
      .select({
        id: schema.eventAuditLogs.id,
        action: schema.eventAuditLogs.action,
        targetType: schema.eventAuditLogs.targetType,
        targetId: schema.eventAuditLogs.targetId,
        targetLabel: schema.eventAuditLogs.targetLabel,
        metadataJson: schema.eventAuditLogs.metadataJson,
        createdAt: schema.eventAuditLogs.createdAt,
        actorPersonId: schema.eventAuditLogs.actorPersonId,
        actorName: schema.persons.fullName,
      })
      .from(schema.eventAuditLogs)
      .leftJoin(
        schema.persons,
        eq(schema.eventAuditLogs.actorPersonId, schema.persons.id)
      )
      .where(eq(schema.eventAuditLogs.campaignId, access.campaign.id))
      .orderBy(desc(schema.eventAuditLogs.createdAt))
      .limit(250),
  ]);

  const regList = attendees ?? [];
  const sessList = sessions ?? [];
  const orgList = organizers ?? [];

  const totalRegistered = regList.length;
  const approvedCount = regList.filter((r) => r.isApproved).length;
  const pendingCount = totalRegistered - approvedCount;
  const checkedInCount = regList.filter((r) => r.isConfirmed).length;
  const attendeeCateringCount = regList.filter((r) => r.isCateringReceived).length;
  const organizerCateringCount = orgList.filter((o) => o.isCateringReceived).length;

  const rejectedCount = auditRows.filter(
    (a) => a.action === "registration.rejected"
  ).length;

  // Daily registration timeline (Africa/Cairo date keys)
  const byDayMap = new Map<string, number>();
  for (const r of regList) {
    const day = formatDateInCairo(r.createdAt);
    if (!day) continue;
    byDayMap.set(day, (byDayMap.get(day) ?? 0) + 1);
  }
  const registrationsByDay = Array.from(byDayMap.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, count]) => ({ date, count }));

  // Demographics
  const maleCount = regList.filter((r) => r.isMale).length;
  const femaleCount = totalRegistered - maleCount;

  const tally = (values: string[]) => {
    const m = new Map<string, number>();
    for (const v of values) {
      const k = v.trim();
      if (!k) continue;
      m.set(k, (m.get(k) ?? 0) + 1);
    }
    return Array.from(m.entries())
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 10);
  };

  // Staff accountability rollups
  const staffActionsMap = new Map<
    string,
    {
      actorName: string;
      approvals: number;
      rejections: number;
      checkIns: number;
      sessionConfirmations: number;
      cateringActions: number;
      totalActions: number;
    }
  >();

  for (const log of auditRows) {
    const key = log.actorPersonId ?? "system";
    const entry = staffActionsMap.get(key) ?? {
      actorName: log.actorName ?? "System / Auto",
      approvals: 0,
      rejections: 0,
      checkIns: 0,
      sessionConfirmations: 0,
      cateringActions: 0,
      totalActions: 0,
    };
    entry.totalActions += 1;
    if (log.action === "registration.approved" || log.action === "registration.auto_approved") {
      entry.approvals += 1;
    } else if (log.action === "registration.rejected") {
      entry.rejections += 1;
    } else if (log.action === "registration.checked_in") {
      entry.checkIns += 1;
    } else if (log.action === "booking.confirmed") {
      entry.sessionConfirmations += 1;
    } else if (
      log.action === "registration.catering_marked" ||
      log.action === "organizer.catering_marked"
    ) {
      entry.cateringActions += 1;
    }
    staffActionsMap.set(key, entry);
  }

  return {
    funnel: {
      totalRegistered,
      pendingCount,
      approvedCount,
      rejectedCount,
      checkedInCount,
      approvalRate:
        totalRegistered + rejectedCount > 0
          ? Math.round((approvedCount / (totalRegistered + rejectedCount)) * 100)
          : 0,
      showUpRate:
        approvedCount > 0 ? Math.round((checkedInCount / approvedCount) * 100) : 0,
      attendeeCateringCount,
      organizerTotalCount: orgList.length,
      organizerCateringCount,
    },
    registrationsByDay,
    demographics: {
      gender: { male: maleCount, female: femaleCount },
      topUniversities: tally(regList.map((r) => r.university)),
      topFaculties: tally(regList.map((r) => r.faculty)),
      topMajors: tally(regList.map((r) => r.major)),
    },
    sessionsSummary: sessList.map((s) => ({
      id: s.id,
      name: s.name,
      category: s.category,
      capacity: s.bookingLimit,
      booked: s.bookedCount,
      attended: s.attendedCount,
      fillRate:
        s.bookingLimit > 0
          ? Math.round((s.bookedCount / s.bookingLimit) * 100)
          : 0,
      attendanceRate:
        s.bookedCount > 0
          ? Math.round((s.attendedCount / s.bookedCount) * 100)
          : 0,
    })),
    staffAccountability: Array.from(staffActionsMap.values()).sort(
      (a, b) => b.totalActions - a.totalActions
    ),
    canViewAuditLog: canViewCampaignAudit(access.permissions),
    auditLogs: canViewCampaignAudit(access.permissions)
      ? auditRows.map((a) => ({
          id: a.id,
          action: a.action,
          targetType: a.targetType,
          targetId: a.targetId,
          targetLabel: a.targetLabel,
          actorName: a.actorName ?? "System / Auto",
          metadata: a.metadataJson,
          createdAt: a.createdAt.toISOString(),
        }))
      : [],
  };
}
