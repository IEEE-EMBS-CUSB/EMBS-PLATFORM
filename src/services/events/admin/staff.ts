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
  EventStaffRole,
} from "@/db/schema/events";

import {
  canAssignEventStaffRole,
} from "@/lib/events-permissions";

import {
  recordEventAudit,
  resolveCampaignAccess,
} from "../access.service";

import type { ServiceResult } from "./helpers";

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
