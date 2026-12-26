import {
  and,
  eq,
} from "drizzle-orm";
import {
  db,
  withTransaction,
} from "@/db";
import * as schema from "@/db/schema";

import {
  canManageCampaignSessions,
} from "@/lib/events-permissions";
import {
  computeSessionCapacity,
} from "@/lib/events-slots";

import {
  recordEventAudit,
  resolveCampaignAccess,
} from "../access.service";

import type { ServiceResult } from "./helpers";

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
