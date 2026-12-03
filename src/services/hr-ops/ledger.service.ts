import { db } from "@/db";
import * as schema from "@/db/schema";
import { eq } from "drizzle-orm";
import {
  upsertScoreLedgerEntry,
  type LedgerPostingScope,
} from "@/db/ledger";
import type { MembershipRole } from "@/lib/auth-helpers";
import { canAwardBonus } from "@/lib/permissions";
import type { HrActor } from "./helpers";
import {
  assertMonthNotPublished,
  getDirectorTrackCommitteeIds,
  isSamePersonOrMembership,
  isValidMonthKey,
  resolveActiveSeason,
  sanitizeDbError,
} from "./helpers";

/**
 * Resolves manual ledger posting scope:
 * - Always posts to the recipient's committee board + global (`"committee"`) when
 *   the recipient belongs to a committee.
 * - Falls back to `"open"` only when the recipient has no assigned committee.
 */
export function resolveManualLedgerPostingScope(input: {
  actorRole?: MembershipRole;
  requestedScope?: LedgerPostingScope;
  memberCommitteeId: string | null;
}): { postingScope: LedgerPostingScope; committeeId: string | null } {
  if (!input.memberCommitteeId) {
    return { postingScope: "open", committeeId: null };
  }

  return { postingScope: "committee", committeeId: input.memberCommitteeId };
}

export async function addManualLedgerEntryAsActor(
  input: {
    membershipId: string;
    points: number;
    month: string;
    reason: string;
    postingScope?: LedgerPostingScope;
  },
  actor: HrActor
) {
  if (!isValidMonthKey(input.month)) {
    return { ok: false, error: "Invalid month format. Expected YYYY-MM." };
  }
  if (!Number.isInteger(input.points) || input.points === 0 || Math.abs(input.points) > 500) {
    return {
      ok: false,
      error: "Points must be a non-zero integer between -500 and +500.",
    };
  }
  const trimmedReason = input.reason?.trim() ?? "";
  if (!trimmedReason) {
    return { ok: false, error: "A clear reason is required for point adjustments." };
  }

  try {
    const [member] = await db
      .select({
        id: schema.rosterMemberships.id,
        seasonId: schema.rosterMemberships.seasonId,
        personId: schema.rosterMemberships.personId,
        committeeId: schema.rosterMemberships.committeeId,
        role: schema.rosterMemberships.role,
        isActive: schema.rosterMemberships.isActive,
        personIsActive: schema.persons.isActive,
      })
      .from(schema.rosterMemberships)
      .innerJoin(
        schema.persons,
        eq(schema.rosterMemberships.personId, schema.persons.id)
      )
      .where(eq(schema.rosterMemberships.id, input.membershipId))
      .limit(1);

    if (!member || !member.isActive || !member.personIsActive) {
      return { ok: false, error: "Active member not found." };
    }
    if (member.role === "attendee") {
      return {
        ok: false,
        error: "Attendees do not participate in member score ledgers.",
      };
    }
    if (isSamePersonOrMembership(actor.profile, member)) {
      return {
        ok: false,
        error: "You cannot award manual bonus points to yourself.",
      };
    }

    const permCtx = {
      id: actor.profile.id,
      email: actor.profile.email ?? "",
      role: actor.profile.role,
      committeeId: actor.profile.committeeId,
      trackedCommitteeId: actor.profile.trackedCommitteeId,
    };
    if (!canAwardBonus(permCtx, member.committeeId, member.role as MembershipRole)) {
      return {
        ok: false,
        error:
          actor.profile.role === "director"
            ? "Unauthorized: Directors have read-only access to the points ledger and cannot edit points."
            : actor.profile.role === "hr_member" && member.role !== "member"
              ? "Unauthorized: HR members cannot modify points for committee heads or leadership."
              : actor.profile.role === "committee_head" && member.role !== "member"
                ? "Unauthorized: Committee Heads cannot modify points for other heads or leadership."
                : "Unauthorized: cannot award points to this member.",
      };
    }

    const seasonRes = await resolveActiveSeason(member.seasonId);
    if (!seasonRes.ok) return { ok: false, error: seasonRes.error };

    const directorTrackCommitteeIds = await getDirectorTrackCommitteeIds(
      seasonRes.season.id,
      actor.profile.role,
      actor.profile.managedTrackId
    );
    if (
      directorTrackCommitteeIds &&
      (!member.committeeId || !directorTrackCommitteeIds.has(member.committeeId))
    ) {
      return {
        ok: false,
        error:
          "Unauthorized: Track Directors can only award points to members in their assigned committee track.",
      };
    }

    const monthGuard = await assertMonthNotPublished(
      seasonRes.season.id,
      input.month.trim()
    );
    if (!monthGuard.ok) return { ok: false, error: monthGuard.error };

    const resolvedScope = resolveManualLedgerPostingScope({
      actorRole: actor.profile.role,
      requestedScope: input.postingScope,
      memberCommitteeId: member.committeeId,
    });

    const inserted = await upsertScoreLedgerEntry(db, {
      seasonId: seasonRes.season.id,
      membershipId: member.id,
      month: input.month.trim(),
      sourceType: "manual_override",
      sourceId: null,
      postingScope: resolvedScope.postingScope,
      committeeId: resolvedScope.committeeId,
      points: input.points,
      reason: trimmedReason,
      createdBy: actor.profile.id,
    });

    return { ok: true, id: inserted.id };
  } catch (err: unknown) {
    return {
      ok: false,
      error: sanitizeDbError(err, "Failed to save ledger entry."),
    };
  }
}

export async function updateManualLedgerEntryAsActor(
  input: {
    entryId: string;
    points: number;
    month: string;
    reason: string;
  },
  actor: HrActor
) {
  if (!isValidMonthKey(input.month)) {
    return { ok: false, error: "Invalid month format. Expected YYYY-MM." };
  }
  if (
    !Number.isInteger(input.points) ||
    input.points === 0 ||
    Math.abs(input.points) > 500
  ) {
    return {
      ok: false,
      error: "Points must be a non-zero integer between -500 and +500.",
    };
  }
  const trimmedReason = input.reason?.trim() ?? "";
  if (!trimmedReason) {
    return {
      ok: false,
      error: "A clear reason is required for point adjustments.",
    };
  }

  try {
    const [entry] = await db
      .select()
      .from(schema.scoreLedger)
      .where(eq(schema.scoreLedger.id, input.entryId))
      .limit(1);

    if (!entry) {
      return { ok: false, error: "Ledger entry not found." };
    }
    if (entry.sourceType !== "manual_override") {
      return {
        ok: false,
        error:
          "Only manual point adjustments can be edited directly here. Edit attendance or task grades from their pages.",
      };
    }
    if (entry.sourceId?.startsWith("feedback:")) {
      return {
        ok: false,
        error:
          "This adjustment is linked to a feedback entry. Edit it from the Feedback page.",
      };
    }

    const [member] = await db
      .select({
        id: schema.rosterMemberships.id,
        personId: schema.rosterMemberships.personId,
        committeeId: schema.rosterMemberships.committeeId,
        role: schema.rosterMemberships.role,
      })
      .from(schema.rosterMemberships)
      .where(eq(schema.rosterMemberships.id, entry.membershipId))
      .limit(1);

    if (!member) {
      return { ok: false, error: "Member not found." };
    }
    if (isSamePersonOrMembership(actor.profile, member)) {
      return {
        ok: false,
        error: "You cannot edit manual point entries for yourself.",
      };
    }

    const permCtx = {
      id: actor.profile.id,
      email: actor.profile.email ?? "",
      role: actor.profile.role,
      committeeId: actor.profile.committeeId,
      trackedCommitteeId: actor.profile.trackedCommitteeId,
    };
    const isAdmin =
      actor.profile.role === "master_admin" ||
      actor.profile.role === "hr_admin";
    const isAuthor =
      Boolean(entry.createdBy) && entry.createdBy === actor.profile.id;
    if (
      (!isAdmin && !isAuthor) ||
      !canAwardBonus(permCtx, member.committeeId, member.role as MembershipRole)
    ) {
      return {
        ok: false,
        error: "Unauthorized: you cannot edit this manual point adjustment.",
      };
    }

    const seasonRes = await resolveActiveSeason(entry.seasonId);
    if (!seasonRes.ok) return { ok: false, error: seasonRes.error };

    const oldMonthGuard = await assertMonthNotPublished(
      seasonRes.season.id,
      entry.month
    );
    if (!oldMonthGuard.ok) return { ok: false, error: oldMonthGuard.error };

    const nextMonth = input.month.trim();
    if (nextMonth !== entry.month) {
      const newMonthGuard = await assertMonthNotPublished(
        seasonRes.season.id,
        nextMonth
      );
      if (!newMonthGuard.ok) return { ok: false, error: newMonthGuard.error };
    }

    await db
      .update(schema.scoreLedger)
      .set({
        points: input.points,
        month: nextMonth,
        reason: trimmedReason,
      })
      .where(eq(schema.scoreLedger.id, entry.id));

    return { ok: true, id: entry.id };
  } catch (err: unknown) {
    return {
      ok: false,
      error: sanitizeDbError(err, "Failed to update ledger entry."),
    };
  }
}

export async function deleteManualLedgerEntryAsActor(
  entryId: string,
  actor: HrActor
) {
  try {
    const [entry] = await db
      .select()
      .from(schema.scoreLedger)
      .where(eq(schema.scoreLedger.id, entryId))
      .limit(1);

    if (!entry) {
      return { ok: false, error: "Ledger entry not found." };
    }
    if (entry.sourceType !== "manual_override") {
      return {
        ok: false,
        error:
          "Only manual point adjustments can be deleted directly here. Edit attendance or task grades from their pages.",
      };
    }
    if (entry.sourceId?.startsWith("feedback:")) {
      return {
        ok: false,
        error:
          "This adjustment is linked to a feedback entry. Delete or edit it from the Feedback page.",
      };
    }

    const [member] = await db
      .select({
        id: schema.rosterMemberships.id,
        personId: schema.rosterMemberships.personId,
        committeeId: schema.rosterMemberships.committeeId,
        role: schema.rosterMemberships.role,
      })
      .from(schema.rosterMemberships)
      .where(eq(schema.rosterMemberships.id, entry.membershipId))
      .limit(1);

    if (member && isSamePersonOrMembership(actor.profile, member)) {
      return {
        ok: false,
        error: "You cannot delete manual point entries for yourself.",
      };
    }

    const permCtx = {
      id: actor.profile.id,
      email: actor.profile.email ?? "",
      role: actor.profile.role,
      committeeId: actor.profile.committeeId,
      trackedCommitteeId: actor.profile.trackedCommitteeId,
    };
    const isAdmin =
      actor.profile.role === "master_admin" ||
      actor.profile.role === "hr_admin";
    const isAuthor =
      Boolean(entry.createdBy) && entry.createdBy === actor.profile.id;
    if (
      (!isAdmin && !isAuthor) ||
      (member &&
        !canAwardBonus(
          permCtx,
          member.committeeId,
          member.role as MembershipRole
        ))
    ) {
      return {
        ok: false,
        error: "Unauthorized: you cannot delete this manual point adjustment.",
      };
    }

    const seasonRes = await resolveActiveSeason(entry.seasonId);
    if (!seasonRes.ok) return { ok: false, error: seasonRes.error };

    const monthGuard = await assertMonthNotPublished(
      seasonRes.season.id,
      entry.month
    );
    if (!monthGuard.ok) return { ok: false, error: monthGuard.error };

    await db
      .delete(schema.scoreLedger)
      .where(eq(schema.scoreLedger.id, entry.id));

    return { ok: true };
  } catch (err: unknown) {
    return {
      ok: false,
      error: sanitizeDbError(err, "Failed to delete ledger entry."),
    };
  }
}
