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

import {
  canManageCatering,
  canManageOrganizers,
} from "@/lib/events-permissions";

import {
  parseOrganizersXlsx,
} from "@/lib/events-spreadsheets";

import {
  recordEventAudit,
  resolveCampaignAccess,
} from "../access.service";

import type { ServiceResult } from "./helpers";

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
