import {
  and,
  asc,
  eq,
} from "drizzle-orm";
import {
  db,
  withTransaction,
} from "@/db";
import * as schema from "@/db/schema";
import type {
  CampaignBrandingConfig,
  CampaignStatus,
  CustomFieldDefinition,
} from "@/db/schema/events";

import {
  canArchiveCampaign,
  canCreateCampaign,
  canManageCampaignSettings,
} from "@/lib/events-permissions";

import {
  campaignBrandingSchema,
  customFieldDefinitionSchema,
  isValidCampaignSlug,
  normalizeCampaignSlug,
  validateCampaignSettingsFields,
} from "@/lib/events-validation";

import { z } from "zod";
import {
  recordEventAudit,
  resolveCampaignAccess,
  resolveEventActor,
} from "../access.service";

import type { ServiceResult } from "./helpers";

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
