import {
  db,
  withTransaction,
} from "@/db";
import * as schema from "@/db/schema";
import {
  and,
  asc,
  eq,
  inArray,
  ne,
} from "drizzle-orm";
import type { MembershipRole } from "@/lib/auth-helpers";
import {
  canManageCommitteeSessions,
  isAttendeeInstructorContext,
  type OperationalAudience,
} from "@/lib/permissions";

import { upsertScoreLedgerEntry } from "@/db/ledger";

import { deduplicateRecipientsByPerson } from "../tasks.service";
import {
  formatMonthInCairo,
  getPostgresErrorCode,
  resolveActiveSeason,
  sanitizeDbError,
} from "../helpers";
import {
  computePointsForAttendanceStatus,
  isCheckinPunctual,
  type AttendanceActor,
  type SessionAttendanceStatus,
  type SessionRosterRow,
} from "./helpers";

export function isCommitteeSessionRosterRole(role: MembershipRole): boolean {
  return role === "member" || role === "hr_member";
}

export function isCommitteeSessionCheckinRole(role: MembershipRole): boolean {
  return role === "member" || role === "hr_member" || role === "attendee";
}

export async function getSessionAttendanceRosterAsActor(
  sessionId: string,
  actor: AttendanceActor
): Promise<{
  ok: boolean;
  error?: string;
  roster?: SessionRosterRow[];
}> {
  try {
    const [session] = await db
      .select()
      .from(schema.branchSessions)
      .where(eq(schema.branchSessions.id, sessionId))
      .limit(1);
    if (!session) return { ok: false, error: "Session not found." };

    const permCtx = {
      id: actor.profile.id,
      email: actor.profile.email ?? "",
      role: actor.profile.role,
      committeeId: actor.profile.committeeId,
      trackedCommitteeId: actor.profile.trackedCommitteeId,
      trackedAudience: actor.profile.trackedAudience,
      instructedCommitteeId: actor.profile.instructedCommitteeId,
    };
    if (
      !canManageCommitteeSessions(permCtx, session.committeeId, session.audience)
    ) {
      return {
        ok: false,
        error: "Unauthorized: you can only inspect attendance for your assigned committee.",
      };
    }

    const isAttendeeSession = session.audience === "attendees";
    const [rawMembers, dbCommittees, existingRecords] = await Promise.all([
      db
        .select({
          id: schema.rosterMemberships.id,
          personId: schema.rosterMemberships.personId,
          fullName: schema.persons.fullName,
          email: schema.persons.email,
          committeeId: schema.rosterMemberships.committeeId,
          role: schema.rosterMemberships.role,
        })
        .from(schema.rosterMemberships)
        .innerJoin(
          schema.persons,
          eq(schema.rosterMemberships.personId, schema.persons.id)
        )
        .where(
          session.committeeId
            ? and(
                eq(schema.rosterMemberships.seasonId, session.seasonId),
                eq(schema.rosterMemberships.committeeId, session.committeeId),
                eq(schema.rosterMemberships.isActive, true),
                eq(schema.persons.isActive, true),
                isAttendeeSession
                  ? eq(schema.rosterMemberships.role, "attendee")
                  : ne(schema.rosterMemberships.role, "attendee")
              )
            : and(
                eq(schema.rosterMemberships.seasonId, session.seasonId),
                eq(schema.rosterMemberships.isActive, true),
                eq(schema.persons.isActive, true),
                isAttendeeSession
                  ? eq(schema.rosterMemberships.role, "attendee")
                  : ne(schema.rosterMemberships.role, "attendee")
              )
        )
        .orderBy(asc(schema.persons.fullName)),
      db
        .select({ id: schema.committees.id, name: schema.committees.name })
        .from(schema.committees)
        .where(eq(schema.committees.seasonId, session.seasonId)),
      db
        .select()
        .from(schema.attendanceRecords)
        .where(eq(schema.attendanceRecords.sessionId, session.id)),
    ]);

    const commMap = new Map(dbCommittees.map((c) => [c.id, c.name]));
    const recordByMembership = new Map(
      existingRecords.map((r) => [r.membershipId, r])
    );

    const recordIds = existingRecords.map((r) => r.id);
    const attendanceLedgerRows =
      recordIds.length > 0
        ? await db
            .select({
              sourceId: schema.scoreLedger.sourceId,
              points: schema.scoreLedger.points,
            })
            .from(schema.scoreLedger)
            .where(
              and(
                eq(schema.scoreLedger.sourceType, "attendance"),
                inArray(schema.scoreLedger.sourceId, recordIds)
              )
            )
        : [];
    const ledgerPointsByRecordId = new Map<string, number>();
    for (const row of attendanceLedgerRows) {
      if (row.sourceId) {
        ledgerPointsByRecordId.set(row.sourceId, row.points);
      }
    }

    const isCommitteeSession = session.committeeId !== null;
    const scopedRawMembers = isAttendeeSession
      ? rawMembers.filter((m) => m.role === "attendee")
      : isCommitteeSession
        ? rawMembers.filter((m) =>
            isCommitteeSessionRosterRole(m.role as MembershipRole)
          )
        : rawMembers;

    // Deduplicate branch-wide sessions by personId so each human appears once
    const allowedIds = new Set(
      deduplicateRecipientsByPerson(
        scopedRawMembers.map((m) => ({
          id: m.id,
          personId: m.personId,
          role: m.role as MembershipRole,
        }))
      )
    );
    // Keep any eligible membership that already has an attendance record for this session
    const scopedIdSet = new Set(scopedRawMembers.map((m) => m.id));
    for (const rec of existingRecords) {
      if (scopedIdSet.has(rec.membershipId)) {
        allowedIds.add(rec.membershipId);
      }
    }

    const roster: SessionRosterRow[] = scopedRawMembers
      .filter((m) => allowedIds.has(m.id))
      .map((m) => {
        const rec = recordByMembership.get(m.id);
        let status: SessionAttendanceStatus = "absent";
        if (rec) {
          if (rec.status === "excused") {
            status = "excused";
          } else if (rec.status === "absent") {
            status = "absent";
          } else {
            status = rec.isPunctual ? "on_time" : "late";
          }
        }
        return {
          membershipId: m.id,
          fullName: m.fullName,
          email: m.email,
          committeeName: m.committeeId
            ? commMap.get(m.committeeId) ?? "Unassigned"
            : "Branch-wide",
          role: m.role as MembershipRole,
          status,
          pointsAwarded: rec ? (ledgerPointsByRecordId.get(rec.id) ?? 0) : 0,
          checkedInAt: rec?.checkedInAt ? rec.checkedInAt.toISOString() : null,
          statusUpdatedAt: rec
            ? (rec.statusUpdatedAt ?? rec.checkedInAt).toISOString()
            : null,
          overrideReason: rec?.overrideReason ?? null,
        };
      });

    return { ok: true, roster };
  } catch (err: unknown) {
    return {
      ok: false,
      error: sanitizeDbError(err, "Failed to load session attendance roster."),
    };
  }
}

export async function setSessionMemberAttendanceAsActor(
  input: {
    sessionId: string;
    membershipId: string;
    status: SessionAttendanceStatus;
    overrideReason?: string;
  },
  actor: AttendanceActor
): Promise<{
  ok: boolean;
  error?: string;
  pointsAwarded?: number;
  status?: SessionAttendanceStatus;
  statusUpdatedAt?: string;
}> {
  try {
    const [session] = await db
      .select()
      .from(schema.branchSessions)
      .where(eq(schema.branchSessions.id, input.sessionId))
      .limit(1);
    if (!session) return { ok: false, error: "Session not found." };

    const seasonRes = await resolveActiveSeason(session.seasonId);
    if (!seasonRes.ok) return { ok: false, error: seasonRes.error };

    const permCtx = {
      id: actor.profile.id,
      email: actor.profile.email ?? "",
      role: actor.profile.role,
      committeeId: actor.profile.committeeId,
      trackedCommitteeId: actor.profile.trackedCommitteeId,
      trackedAudience: actor.profile.trackedAudience,
      instructedCommitteeId: actor.profile.instructedCommitteeId,
    };
    if (
      !canManageCommitteeSessions(permCtx, session.committeeId, session.audience)
    ) {
      return {
        ok: false,
        error: "Unauthorized: you can only edit attendance for your assigned committee.",
      };
    }

    const [member] = await db
      .select()
      .from(schema.rosterMemberships)
      .where(
        and(
          eq(schema.rosterMemberships.id, input.membershipId),
          eq(schema.rosterMemberships.seasonId, session.seasonId),
          eq(schema.rosterMemberships.isActive, true)
        )
      )
      .limit(1);
    if (!member) {
      return { ok: false, error: "Active member not found in this season." };
    }
    const isAttendeeSession = session.audience === "attendees";
    if (isAttendeeSession && member.role !== "attendee") {
      return {
        ok: false,
        error: "Attendee workshop sessions only record attendance for attendees.",
      };
    }
    if (!isAttendeeSession && member.role === "attendee") {
      return {
        ok: false,
        error: "Member sessions do not accept attendee attendance records.",
      };
    }
    if (
      actor.profile.role === "hr_member" &&
      member.role !== (isAttendeeSession ? "attendee" : "member")
    ) {
      return {
        ok: false,
        error:
          member.role === "committee_head"
            ? "Unauthorized: HR members cannot modify attendance points for a Committee Head."
            : "Unauthorized: HR members cannot modify attendance points outside their assigned audience.",
      };
    }
    if (
      actor.profile.role === "committee_head" &&
      member.role !== (isAttendeeSession ? "attendee" : "member")
    ) {
      return {
        ok: false,
        error:
          "Unauthorized: Committee Heads can only record attendance for members or attendees in their committee.",
      };
    }
    if (
      isAttendeeInstructorContext(actor.profile) &&
      member.role !== "attendee"
    ) {
      return {
        ok: false,
        error:
          "Unauthorized: Workshop Instructors can only record attendance for attendees in their assigned committee.",
      };
    }
    if (
      session.committeeId !== null &&
      !isCommitteeSessionCheckinRole(member.role as MembershipRole)
    ) {
      return {
        ok: false,
        error:
          "Committee session attendance is for committee members or attendees only. Heads attend branch-wide sessions.",
      };
    }
    if (
      session.committeeId !== null &&
      member.committeeId !== session.committeeId
    ) {
      return {
        ok: false,
        error: "Participant does not belong to this session's committee.",
      };
    }

    const monthKey = formatMonthInCairo(session.startsAt);

    const { dbStatus, isPunctual, pointsAwarded } =
      computePointsForAttendanceStatus({
        status: input.status,
        basePoints: session.basePoints,
        punctualityBonus: session.punctualityBonus,
      });

    const reasonText =
      input.overrideReason?.trim() || "Manual HR attendance update";
    const statusChangedAt = new Date();

    let persistedUpdatedAt = statusChangedAt;

    await withTransaction(async (tx) => {
      const [record] = await tx
        .insert(schema.attendanceRecords)
        .values({
          sessionId: session.id,
          membershipId: member.id,
          checkedInAt: statusChangedAt,
          statusUpdatedAt: statusChangedAt,
          status: dbStatus,
          isPunctual,
          overrideReason: reasonText,
        })
        .onConflictDoUpdate({
          target: [
            schema.attendanceRecords.sessionId,
            schema.attendanceRecords.membershipId,
          ],
          set: {
            status: dbStatus,
            isPunctual,
            overrideReason: reasonText,
            statusUpdatedAt: statusChangedAt,
          },
        })
        .returning();

      persistedUpdatedAt = record.statusUpdatedAt ?? statusChangedAt;

      const statusLabel =
        input.status === "on_time"
          ? "On Time"
          : input.status === "late"
            ? "Late"
            : input.status === "excused"
              ? "Excused"
              : "Absent";

      await upsertScoreLedgerEntry(tx, {
        seasonId: session.seasonId,
        membershipId: member.id,
        month: monthKey,
        sourceType: "attendance",
        sourceId: record.id,
        postingScope: session.committeeId ? "committee" : "open",
        committeeId: session.committeeId,
        points: pointsAwarded,
        reason: `Attendance: ${session.title} (${statusLabel})`,
        createdBy: actor.profile.id,
      });
    });

    return {
      ok: true,
      pointsAwarded,
      status: input.status,
      statusUpdatedAt: persistedUpdatedAt.toISOString(),
    };
  } catch (err: unknown) {
    return {
      ok: false,
      error: sanitizeDbError(err, "Failed to update attendance status."),
    };
  }
}

export interface CheckinMembershipCandidate {
  id: string;
  role: MembershipRole;
  committeeId: string | null;
}

/**
 * Resolves which active membership of a person should record check-in for a session:
 * - Branch-wide sessions (sessionCommitteeId === null) always stamp the active hat.
 * - Committee sessions stamp the active hat if eligible (same committee, master_admin, or hr_admin);
 *   otherwise fall back to another active hat owned by the same person in that committee
 *   (preferring non-attendee roles if multiple exist).
 */
export function selectCheckinMembershipForSession<
  T extends CheckinMembershipCandidate,
>(input: {
  activeMembership: T;
  allPersonSeasonMemberships: readonly T[];
  sessionCommitteeId: string | null;
  sessionAudience?: OperationalAudience;
}): T | null {
  const {
    activeMembership,
    allPersonSeasonMemberships,
    sessionCommitteeId,
    sessionAudience = "members",
  } = input;

  if (sessionAudience === "attendees") {
    if (sessionCommitteeId === null) {
      if (activeMembership.role === "attendee") return activeMembership;
      return (
        allPersonSeasonMemberships.find((m) => m.role === "attendee") ?? null
      );
    }
    if (
      activeMembership.role === "attendee" &&
      activeMembership.committeeId === sessionCommitteeId
    ) {
      return activeMembership;
    }
    return (
      allPersonSeasonMemberships.find(
        (m) => m.role === "attendee" && m.committeeId === sessionCommitteeId
      ) ?? null
    );
  }

  if (sessionCommitteeId === null) {
    if (activeMembership.role !== "attendee") {
      return activeMembership;
    }
    return (
      allPersonSeasonMemberships.find((m) => m.role !== "attendee") ?? null
    );
  }

  if (
    activeMembership.committeeId === sessionCommitteeId &&
    activeMembership.role !== "attendee" &&
    isCommitteeSessionCheckinRole(activeMembership.role)
  ) {
    return activeMembership;
  }

  const matching = allPersonSeasonMemberships.filter(
    (m) =>
      m.committeeId === sessionCommitteeId &&
      m.role !== "attendee" &&
      isCommitteeSessionCheckinRole(m.role)
  );
  if (matching.length === 0) {
    return null;
  }

  return matching[0];
}

export async function recordMemberCheckin(
  checkinCode: string,
  membershipId: string
): Promise<{
  ok: boolean;
  error?: string;
  pointsAwarded?: number;
  punctualityBonusAwarded?: number;
  isPunctual?: boolean;
  sessionTitle?: string;
}> {
  const code = checkinCode?.trim() ?? "";
  if (!/^\d{6}$/.test(code)) {
    return { ok: false, error: "Please enter a valid 6-digit numeric check-in code." };
  }

  try {
    const seasonRes = await resolveActiveSeason();
    if (!seasonRes.ok) {
      return { ok: false, error: seasonRes.error };
    }

    const [sessionRow] = await db
      .select()
      .from(schema.branchSessions)
      .where(
        and(
          eq(schema.branchSessions.seasonId, seasonRes.season.id),
          eq(schema.branchSessions.checkinCode, code),
          eq(schema.branchSessions.checkinOpen, true)
        )
      )
      .limit(1);

    if (!sessionRow) {
      return {
        ok: false,
        error: "Invalid check-in code or check-in is not currently open.",
      };
    }

    const now = new Date();
    const start = sessionRow.checkinStartsAt ?? sessionRow.startsAt;
    const end = sessionRow.checkinEndsAt;
    if (start && now.getTime() < start.getTime()) {
      return { ok: false, error: "Check-in has not started yet." };
    }
    if (end && now.getTime() > end.getTime()) {
      return { ok: false, error: "This check-in window has expired." };
    }

    const [activeMembership] = await db
      .select()
      .from(schema.rosterMemberships)
      .where(
        and(
          eq(schema.rosterMemberships.id, membershipId),
          eq(schema.rosterMemberships.seasonId, sessionRow.seasonId),
          eq(schema.rosterMemberships.isActive, true)
        )
      )
      .limit(1);

    if (!activeMembership) {
      return { ok: false, error: "Active member record not found in this season." };
    }

    const personSeasonMemberships = await db
      .select()
      .from(schema.rosterMemberships)
      .where(
        and(
          eq(schema.rosterMemberships.personId, activeMembership.personId),
          eq(schema.rosterMemberships.seasonId, sessionRow.seasonId),
          eq(schema.rosterMemberships.isActive, true)
        )
      );

    const member = selectCheckinMembershipForSession({
      activeMembership: {
        ...activeMembership,
        role: activeMembership.role as MembershipRole,
      },
      allPersonSeasonMemberships: personSeasonMemberships.map((m) => ({
        ...m,
        role: m.role as MembershipRole,
      })),
      sessionCommitteeId: sessionRow.committeeId,
      sessionAudience: sessionRow.audience,
    });

    if (!member) {
      return {
        ok: false,
        error:
          sessionRow.audience === "attendees"
            ? "This check-in code is for workshop attendees enrolled in this committee only."
            : "Committee session attendance is for committee members only. Heads attend branch-wide sessions.",
      };
    }

    // Prevent a multi-hat person from double-checking-in to the same session under two hats,
    // while allowing members previously marked absent/excused to upgrade cleanly to present
    const personMembershipIds = personSeasonMemberships.map((m) => m.id);
    const [existing] = await db
      .select({
        id: schema.attendanceRecords.id,
        status: schema.attendanceRecords.status,
      })
      .from(schema.attendanceRecords)
      .where(
        and(
          eq(schema.attendanceRecords.sessionId, sessionRow.id),
          inArray(schema.attendanceRecords.membershipId, personMembershipIds)
        )
      )
      .limit(1);

    if (existing && existing.status === "present") {
      return { ok: false, error: "You have already checked in to this session." };
    }

    const isPunctual = isCheckinPunctual(sessionRow, now);
    const punctualityBonusAwarded = isPunctual
      ? sessionRow.punctualityBonus
      : 0;
    const pointsAwarded = sessionRow.basePoints + punctualityBonusAwarded;

    const monthKey = formatMonthInCairo(sessionRow.startsAt);

    await withTransaction(async (tx) => {
      const record = existing
        ? (
            await tx
              .update(schema.attendanceRecords)
              .set({
                membershipId: member.id,
                status: "present",
                checkedInAt: now,
                statusUpdatedAt: now,
                isPunctual,
                overrideReason: null,
              })
              .where(eq(schema.attendanceRecords.id, existing.id))
              .returning()
          )[0]!
        : (
            await tx
              .insert(schema.attendanceRecords)
              .values({
                sessionId: sessionRow.id,
                membershipId: member.id,
                checkedInAt: now,
                statusUpdatedAt: now,
                isPunctual,
              })
              .returning()
          )[0]!;

      if (pointsAwarded > 0) {
        await upsertScoreLedgerEntry(tx, {
          seasonId: sessionRow.seasonId,
          membershipId: member.id,
          month: monthKey,
          sourceType: "attendance",
          sourceId: record.id,
          postingScope: sessionRow.committeeId ? "committee" : "open",
          committeeId: sessionRow.committeeId,
          points: pointsAwarded,
          reason: `Attendance: ${sessionRow.title}${isPunctual ? " (Punctual)" : ""}`,
        });
      } else if (existing) {
        await tx
          .delete(schema.scoreLedger)
          .where(
            and(
              eq(schema.scoreLedger.sourceType, "attendance"),
              eq(schema.scoreLedger.sourceId, record.id)
            )
          );
      }
    });

    return {
      ok: true,
      pointsAwarded,
      punctualityBonusAwarded,
      isPunctual,
      sessionTitle: sessionRow.title,
    };
  } catch (err: unknown) {
    if (getPostgresErrorCode(err) === "23505") {
      return { ok: false, error: "You have already checked in to this session." };
    }
    return {
      ok: false,
      error: sanitizeDbError(err, "Failed to record check-in."),
    };
  }
}
