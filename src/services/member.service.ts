import { db } from "@/db";
import * as schema from "@/db/schema";
import { eq, and, asc, desc, gte, inArray, isNull, ne, or } from "drizzle-orm";
import type { MembershipRole } from "@/lib/auth-helpers";
import {
  DEFAULT_SEASON_SETTINGS,
  deriveActivityTier,
  normalizeSeasonSettings,
} from "@/lib/season-settings";
import { computeCompetitionRank } from "@/lib/ranking";
import { formatDateInCairo } from "@/lib/format";
import { getSessionCheckinState } from "@/services/hr-ops/attendance.service";
import { formatMonthInCairo } from "@/services/hr-ops/helpers";
import { isCommitteeBoardEligibleRole } from "@/services/scoring.service";
import type {
  MemberAttendanceRecord,
  MemberDashboardData,
  MemberEngagementMetrics,
  MemberProfile,
  MemberRole,
  MemberTask,
  MemberUpcomingSession,
  MonthKey,
  MonthlyScoreRecord,
  PublishedFeedback,
  ScoreComponent,
} from "@/types";

function formatMonthLabel(monthKey: string): string {
  const [y, m] = monthKey.split("-").map(Number);
  if (!y || !m) return monthKey;
  return new Intl.DateTimeFormat("en-US", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(y, m - 1, 1)));
}

function formatAuthorRoleLabel(role?: string | null): string {
  switch (role) {
    case "master_admin":
      return "Chapter Administration";
    case "director":
      return "Chapter Director";
    case "hr_admin":
      return "HR Lead";
    case "hr_member":
      return "HR Member";
    case "committee_head":
      return "Committee Head";
    default:
      return "HR Team";
  }
}

export function formatMemberProfileRoleLabel(role: MembershipRole): MemberRole {
  switch (role) {
    case "master_admin":
      return "Master Admin";
    case "director":
      return "Director";
    case "hr_admin":
      return "HR Admin";
    case "hr_member":
      return "HR Member";
    case "committee_head":
      return "Head";
    case "attendee":
      return "Attendee";
    case "member":
    default:
      return "Member";
  }
}

export interface SeasonLedgerPointRow {
  membershipId: string;
  personId: string;
  membershipRole?: MembershipRole;
  month: string;
  sourceType: "attendance" | "task" | "assignment" | "event" | "manual_override";
  postingScope?: "committee" | "open";
  committeeId?: string | null;
  points: number;
}

/**
 * Deterministically derives a person's monthly score history across ALL of their
 * memberships in the season so switching active hats never hides or reattributes scores.
 * Member rankings (`overallRank`, `committeeRank`) are strictly separated from leadership
 * roles: only board-eligible roles (`member`, `hr_member`) are ranked, and only against
 * other board-eligible members (never comparing heads against members).
 */
export function computePersonMonthlyScores(input: {
  personId: string;
  activeCommitteeId: string | null;
  activeRole?: MembershipRole;
  allSeasonLedger: readonly SeasonLedgerPointRow[];
  publishedMonths: ReadonlySet<string>;
  activeCommitteeMembershipIds: ReadonlySet<string>;
  activeCommitteePersonIds?: ReadonlySet<string>;
  activeSeasonRankedPersonIds?: ReadonlySet<string>;
}): MonthlyScoreRecord[] {
  const {
    personId,
    activeCommitteeId,
    activeRole,
    allSeasonLedger,
    publishedMonths,
    activeCommitteeMembershipIds,
    activeCommitteePersonIds,
    activeSeasonRankedPersonIds,
  } = input;

  const isRankedParticipant =
    activeRole === undefined || isCommitteeBoardEligibleRole(activeRole);
  const rankEligibleLedger = allSeasonLedger.filter(
    (e) =>
      e.membershipRole === undefined ||
      isCommitteeBoardEligibleRole(e.membershipRole)
  );

  const personLedger = allSeasonLedger.filter((l) => l.personId === personId);
  const months = Array.from(new Set(personLedger.map((l) => l.month))).sort();
  if (months.length === 0) return [];

  const results: MonthlyScoreRecord[] = [];
  let prevOverallRank: number | null = null;

  for (const month of months) {
    const monthEntries = personLedger.filter((l) => l.month === month);
    const totalScore = monthEntries.reduce((sum, e) => sum + e.points, 0);

    let overallRank: number | null = null;
    let overallTotal: number | null = null;
    let committeeRank: number | null = null;
    let committeeTotal: number | null = null;

    if (isRankedParticipant) {
      // Overall rank: sum points once per board-eligible person across the season
      const overallPointsByPerson = new Map<string, number>();
      for (const pid of activeSeasonRankedPersonIds ?? []) {
        overallPointsByPerson.set(pid, 0);
      }
      for (const e of rankEligibleLedger) {
        if (e.month !== month) continue;
        overallPointsByPerson.set(
          e.personId,
          (overallPointsByPerson.get(e.personId) ?? 0) + e.points
        );
      }

      const myOverallScore = overallPointsByPerson.get(personId);
      overallRank =
        myOverallScore !== undefined
          ? computeCompetitionRank(overallPointsByPerson.values(), myOverallScore)
          : overallPointsByPerson.size + 1;
      overallTotal = Math.max(overallPointsByPerson.size, 1);

      // Committee rank: committee-scoped entries for activeCommitteeId + open entries (counted once per eligible person)
      committeeRank = 1;
      committeeTotal = 1;
      if (activeCommitteeId && activeCommitteeMembershipIds.size > 0) {
        const commEligiblePersons = new Set<string>(
          activeCommitteePersonIds ?? []
        );
        if (commEligiblePersons.size === 0) {
          for (const e of rankEligibleLedger) {
            if (activeCommitteeMembershipIds.has(e.membershipId)) {
              commEligiblePersons.add(e.personId);
            }
          }
          commEligiblePersons.add(personId);
        }

        const commPointsByPerson = new Map<string, number>();
        for (const pid of commEligiblePersons) {
          commPointsByPerson.set(pid, 0);
        }
        for (const e of rankEligibleLedger) {
          if (e.month !== month) continue;
          if (!commEligiblePersons.has(e.personId)) continue;
          const isOpen = e.postingScope === "open";
          const isThisCommittee =
            e.postingScope !== "open" &&
            (e.committeeId !== undefined
              ? e.committeeId === activeCommitteeId
              : activeCommitteeMembershipIds.has(e.membershipId));
          if (isOpen || isThisCommittee) {
            commPointsByPerson.set(
              e.personId,
              (commPointsByPerson.get(e.personId) ?? 0) + e.points
            );
          }
        }
        const myCommScore = commPointsByPerson.get(personId);
        committeeRank =
          myCommScore !== undefined
            ? computeCompetitionRank(commPointsByPerson.values(), myCommScore)
            : commPointsByPerson.size + 1;
        committeeTotal = Math.max(commPointsByPerson.size, 1);
      }
    }

    const components: ScoreComponent[] = [
      {
        key: "attendance",
        label: "Attendance & Punctuality",
        points: monthEntries
          .filter((l) => l.sourceType === "attendance")
          .reduce((s, i) => s + i.points, 0),
      },
      {
        key: "tasks",
        label: "Tasks & Assignments",
        points: monthEntries
          .filter(
            (l) => l.sourceType === "task" || l.sourceType === "assignment"
          )
          .reduce((s, i) => s + i.points, 0),
      },
      {
        key: "bonuses",
        label: "HR Recognition & Bonuses",
        points: monthEntries
          .filter(
            (l) => l.sourceType === "manual_override" || l.sourceType === "event"
          )
          .reduce((s, i) => s + i.points, 0),
      },
    ];

    results.push({
      month: month as MonthKey,
      monthLabel: formatMonthLabel(month),
      isPublished: publishedMonths.has(month),
      totalScore,
      overallRank,
      overallTotal,
      committeeRank,
      committeeTotal,
      previousOverallRank: prevOverallRank,
      components,
    });

    prevOverallRank = overallRank;
  }

  return results.sort((a, b) => b.month.localeCompare(a.month));
}

async function resolvePersonSeasonScope(memberId: string): Promise<{
  personId: string;
  seasonId: string;
  activeRole: MembershipRole;
  committeeId: string | null;
  membershipIds: string[];
} | null> {
  const [member] = await db
    .select({
      personId: schema.rosterMemberships.personId,
      seasonId: schema.rosterMemberships.seasonId,
      role: schema.rosterMemberships.role,
      committeeId: schema.rosterMemberships.committeeId,
    })
    .from(schema.rosterMemberships)
    .where(
      and(
        eq(schema.rosterMemberships.id, memberId),
        eq(schema.rosterMemberships.isActive, true)
      )
    )
    .limit(1);

  if (!member) return null;

  const seasonHats = await db
    .select({
      id: schema.rosterMemberships.id,
    })
    .from(schema.rosterMemberships)
    .where(
      and(
        eq(schema.rosterMemberships.personId, member.personId),
        eq(schema.rosterMemberships.seasonId, member.seasonId),
        ne(schema.rosterMemberships.role, "attendee")
      )
    );

  const membershipIds = Array.from(
    new Set([memberId, ...seasonHats.map((h) => h.id)])
  );

  return {
    personId: member.personId,
    seasonId: member.seasonId,
    activeRole: member.role as MembershipRole,
    committeeId: member.committeeId,
    membershipIds,
  };
}

export async function getMemberProfile(
  memberId: string
): Promise<MemberProfile | null> {
  try {
    const memberRows = await db
      .select({
        id: schema.rosterMemberships.id,
        fullName: schema.persons.fullName,
        role: schema.rosterMemberships.role,
        committeeId: schema.committees.id,
        committeeSlug: schema.committees.slug,
        committeeName: schema.committees.name,
        committeeCategory: schema.committees.category,
        seasonName: schema.seasons.name,
      })
      .from(schema.rosterMemberships)
      .innerJoin(
        schema.persons,
        eq(schema.rosterMemberships.personId, schema.persons.id)
      )
      .leftJoin(
        schema.committees,
        eq(schema.rosterMemberships.committeeId, schema.committees.id)
      )
      .leftJoin(
        schema.seasons,
        eq(schema.rosterMemberships.seasonId, schema.seasons.id)
      )
      .where(
        and(
          eq(schema.rosterMemberships.id, memberId),
          eq(schema.rosterMemberships.isActive, true),
          eq(schema.persons.isActive, true)
        )
      )
      .limit(1);

    const member = memberRows[0];
    if (member && member.role !== "attendee") {
      const committee =
        member.committeeId && member.committeeSlug && member.committeeName
          ? {
              id: member.committeeId,
              slug: member.committeeSlug,
              name: member.committeeName,
              shortName: member.committeeName,
              track: member.committeeCategory as "technical" | "non_technical",
              description: "",
            }
          : {
              id: "leadership",
              slug: "leadership",
              name: "Chapter Leadership",
              shortName: "Leadership",
              track: "non_technical" as const,
              description: "Chapter Executive Leadership and Administration",
            };

      return {
        id: member.id,
        displayId: `EMBS-${member.id.slice(0, 6)}`,
        fullName: member.fullName,
        role: formatMemberProfileRoleLabel(member.role as MembershipRole),
        seasonLabel: member.seasonName ?? "Current Season",
        committee,
      };
    }
  } catch {
    // Database unreachable or invalid UUID
  }
  return null;
}

export interface OperationalUserProfile {
  id: string;
  personId: string;
  fullName: string;
  email: string;
  role: MembershipRole;
  committeeId: string | null;
  committeeName?: string;
  trackedCommitteeId?: string | null;
  trackedCommitteeName?: string;
  trackedAudience?: schema.OperationalAudience | null;
  trackedCommitteeIds?: string[];
  trackedCommittees?: Array<{
    id: string;
    name: string;
    audience: schema.OperationalAudience;
  }>;
  instructedCommitteeId?: string | null;
  instructedCommitteeName?: string;
  instructedCommittees?: Array<{ id: string; name: string }>;
  managedTrackId: string | null;
  managedTrackName?: string;
  seasonId?: string;
}

export async function getOperationalUserProfile(
  memberId: string,
  activeTrackedCommitteeId?: string | null,
  activeTrackedAudience?: schema.OperationalAudience | null,
  activeInstructedCommitteeId?: string | null
): Promise<OperationalUserProfile | null> {
  try {
    const memberRows = await db
      .select({
        id: schema.rosterMemberships.id,
        personId: schema.persons.id,
        fullName: schema.persons.fullName,
        email: schema.persons.email,
        role: schema.rosterMemberships.role,
        committeeId: schema.rosterMemberships.committeeId,
        committeeName: schema.committees.name,
        trackedCommitteeId: schema.rosterMemberships.trackedCommitteeId,
        managedTrackId: schema.rosterMemberships.managedTrackId,
        managedTrackName: schema.committeeTracks.name,
        seasonId: schema.rosterMemberships.seasonId,
      })
      .from(schema.rosterMemberships)
      .innerJoin(
        schema.persons,
        eq(schema.rosterMemberships.personId, schema.persons.id)
      )
      .leftJoin(
        schema.committees,
        eq(schema.rosterMemberships.committeeId, schema.committees.id)
      )
      .leftJoin(
        schema.committeeTracks,
        eq(schema.rosterMemberships.managedTrackId, schema.committeeTracks.id)
      )
      .where(
        and(
          eq(schema.rosterMemberships.id, memberId),
          eq(schema.rosterMemberships.isActive, true),
          eq(schema.persons.isActive, true)
        )
      )
      .limit(1);

    const member = memberRows[0];
    if (member && member.role !== "attendee") {
      let trackedCommittees: Array<{
        id: string;
        name: string;
        audience: schema.OperationalAudience;
      }> = [];
      let resolvedTrackedCommitteeId: string | null =
        member.trackedCommitteeId ?? null;
      let resolvedTrackedAudience: schema.OperationalAudience | null = null;
      let trackedCommitteeName: string | undefined;

      let instructedCommittees: Array<{ id: string; name: string }> = [];
      let resolvedInstructedCommitteeId: string | null = null;
      let instructedCommitteeName: string | undefined;

      if (member.role === "hr_member") {
        const joinRows = await db
          .select({
            id: schema.committees.id,
            name: schema.committees.name,
            audience: schema.hrMemberTrackedCommittees.audience,
          })
          .from(schema.hrMemberTrackedCommittees)
          .innerJoin(
            schema.committees,
            eq(schema.hrMemberTrackedCommittees.committeeId, schema.committees.id)
          )
          .where(
            and(
              eq(schema.hrMemberTrackedCommittees.membershipId, member.id),
              eq(schema.committees.isActive, true)
            )
          )
          .orderBy(
            asc(schema.committees.name),
            asc(schema.hrMemberTrackedCommittees.audience)
          );

        if (joinRows.length > 0) {
          trackedCommittees = joinRows.map((jr) => ({
            id: jr.id,
            name: jr.name,
            audience: jr.audience === "attendees" ? "attendees" : "members",
          }));
        } else if (member.trackedCommitteeId) {
          const [tracked] = await db
            .select({ id: schema.committees.id, name: schema.committees.name })
            .from(schema.committees)
            .where(
              and(
                eq(schema.committees.id, member.trackedCommitteeId),
                eq(schema.committees.isActive, true)
              )
            )
            .limit(1);
          if (tracked) {
            trackedCommittees = [{ ...tracked, audience: "members" }];
          }
        }

        const requestedAud: schema.OperationalAudience =
          activeTrackedAudience ?? "members";
        const exactMatch = activeTrackedCommitteeId
          ? trackedCommittees.find(
              (c) => c.id === activeTrackedCommitteeId && c.audience === requestedAud
            )
          : undefined;
        const committeeMatch = activeTrackedCommitteeId
          ? trackedCommittees.find((c) => c.id === activeTrackedCommitteeId)
          : undefined;
        const effectiveTracked =
          exactMatch ?? committeeMatch ?? trackedCommittees[0] ?? null;
        resolvedTrackedCommitteeId = effectiveTracked?.id ?? null;
        resolvedTrackedAudience = effectiveTracked?.audience ?? "members";
        trackedCommitteeName = effectiveTracked?.name;
      } else if (member.role === "member") {
        const instRows = await db
          .select({
            id: schema.committees.id,
            name: schema.committees.name,
          })
          .from(schema.committeeAttendeeInstructors)
          .innerJoin(
            schema.committees,
            eq(schema.committeeAttendeeInstructors.committeeId, schema.committees.id)
          )
          .where(
            and(
              eq(schema.committeeAttendeeInstructors.membershipId, member.id),
              eq(schema.committees.isActive, true)
            )
          )
          .orderBy(asc(schema.committees.name));

        instructedCommittees = instRows;
        if (activeInstructedCommitteeId) {
          const matchedInst = instRows.find(
            (ic) => ic.id === activeInstructedCommitteeId
          );
          if (matchedInst) {
            resolvedInstructedCommitteeId = matchedInst.id;
            instructedCommitteeName = matchedInst.name;
          }
        }
      } else if (member.trackedCommitteeId) {
        const [tracked] = await db
          .select({ name: schema.committees.name })
          .from(schema.committees)
          .where(
            and(
              eq(schema.committees.id, member.trackedCommitteeId),
              eq(schema.committees.isActive, true)
            )
          )
          .limit(1);
        trackedCommitteeName = tracked?.name;
      }

      return {
        id: member.id,
        personId: member.personId,
        fullName: member.fullName,
        email: member.email,
        role: member.role as MembershipRole,
        committeeId: member.committeeId,
        committeeName: member.committeeName ?? undefined,
        trackedCommitteeId: resolvedTrackedCommitteeId,
        trackedCommitteeName,
        trackedAudience: resolvedTrackedAudience,
        trackedCommitteeIds: trackedCommittees.map((c) => c.id),
        trackedCommittees,
        instructedCommitteeId: resolvedInstructedCommitteeId,
        instructedCommitteeName,
        instructedCommittees,
        managedTrackId: member.managedTrackId ?? null,
        managedTrackName: member.managedTrackName ?? undefined,
        seasonId: member.seasonId,
      };
    }
  } catch {
    // Database unreachable or invalid UUID
  }
  return null;
}

export async function getMemberMonthlyScores(
  memberId: string
): Promise<MonthlyScoreRecord[]> {
  try {
    const scope = await resolvePersonSeasonScope(memberId);
    if (!scope) return [];

    const [
      allSeasonLedger,
      publishedSnapshots,
      committeeMembers,
      seasonRankedMembers,
    ] = await Promise.all([
      db
        .select({
          membershipId: schema.scoreLedger.membershipId,
          personId: schema.rosterMemberships.personId,
          membershipRole: schema.rosterMemberships.role,
          month: schema.scoreLedger.month,
          sourceType: schema.scoreLedger.sourceType,
          postingScope: schema.scoreLedger.postingScope,
          committeeId: schema.scoreLedger.committeeId,
          points: schema.scoreLedger.points,
        })
        .from(schema.scoreLedger)
        .innerJoin(
          schema.rosterMemberships,
          eq(schema.scoreLedger.membershipId, schema.rosterMemberships.id)
        )
        .where(
          and(
            eq(schema.scoreLedger.seasonId, scope.seasonId),
            ne(schema.rosterMemberships.role, "attendee")
          )
        ),
      db
        .select({ month: schema.monthlySnapshots.month })
        .from(schema.monthlySnapshots)
        .where(
          and(
            eq(schema.monthlySnapshots.seasonId, scope.seasonId),
            eq(schema.monthlySnapshots.audience, "members"),
            eq(schema.monthlySnapshots.status, "published")
          )
        ),
      scope.committeeId
        ? db
            .select({
              id: schema.rosterMemberships.id,
              personId: schema.rosterMemberships.personId,
            })
            .from(schema.rosterMemberships)
            .innerJoin(
              schema.persons,
              eq(schema.rosterMemberships.personId, schema.persons.id)
            )
            .where(
              and(
                eq(schema.rosterMemberships.seasonId, scope.seasonId),
                eq(schema.rosterMemberships.committeeId, scope.committeeId),
                eq(schema.rosterMemberships.isActive, true),
                eq(schema.persons.isActive, true),
                inArray(schema.rosterMemberships.role, ["member", "hr_member"])
              )
            )
        : Promise.resolve([]),
      db
        .select({ personId: schema.rosterMemberships.personId })
        .from(schema.rosterMemberships)
        .innerJoin(
          schema.persons,
          eq(schema.rosterMemberships.personId, schema.persons.id)
        )
        .where(
          and(
            eq(schema.rosterMemberships.seasonId, scope.seasonId),
            eq(schema.rosterMemberships.isActive, true),
            eq(schema.persons.isActive, true),
            inArray(schema.rosterMemberships.role, ["member", "hr_member"])
          )
        ),
    ]);

    return computePersonMonthlyScores({
      personId: scope.personId,
      activeCommitteeId: scope.committeeId,
      activeRole: scope.activeRole,
      allSeasonLedger: allSeasonLedger.map((row) => ({
        ...row,
        membershipRole: row.membershipRole as MembershipRole,
      })),
      publishedMonths: new Set(publishedSnapshots.map((s) => s.month)),
      activeCommitteeMembershipIds: new Set(committeeMembers.map((c) => c.id)),
      activeCommitteePersonIds: new Set(committeeMembers.map((c) => c.personId)),
      activeSeasonRankedPersonIds: new Set(
        seasonRankedMembers.map((m) => m.personId)
      ),
    });
  } catch {
    // Graceful fallback
  }
  return [];
}

async function loadInstructorNamesBySessionIds(
  sessionIds: readonly string[]
): Promise<Map<string, string[]>> {
  const map = new Map<string, string[]>();
  const uniqueIds = Array.from(new Set(sessionIds));
  if (uniqueIds.length === 0) return map;

  const rows = await db
    .select({
      sessionId: schema.branchSessionInstructors.sessionId,
      fullName: schema.persons.fullName,
    })
    .from(schema.branchSessionInstructors)
    .innerJoin(
      schema.rosterMemberships,
      eq(schema.branchSessionInstructors.membershipId, schema.rosterMemberships.id)
    )
    .innerJoin(
      schema.persons,
      eq(schema.rosterMemberships.personId, schema.persons.id)
    )
    .where(inArray(schema.branchSessionInstructors.sessionId, uniqueIds))
    .orderBy(asc(schema.persons.fullName));

  for (const row of rows) {
    const list = map.get(row.sessionId) ?? [];
    list.push(row.fullName);
    map.set(row.sessionId, list);
  }
  return map;
}

export async function getMemberAttendance(
  memberId: string
): Promise<MemberAttendanceRecord[]> {
  try {
    const scope = await resolvePersonSeasonScope(memberId);
    const membershipIds = scope?.membershipIds ?? [memberId];
    const activeCommitteeId = scope?.committeeId ?? null;

    // Strictly scope committee attendance to the active membership's committee,
    // while still surfacing branch-wide (committeeId IS NULL) sessions attended under any hat.
    const whereClause = activeCommitteeId
      ? or(
          and(
            eq(schema.attendanceRecords.membershipId, memberId),
            or(
              isNull(schema.branchSessions.committeeId),
              eq(schema.branchSessions.committeeId, activeCommitteeId)
            )
          ),
          and(
            inArray(schema.attendanceRecords.membershipId, membershipIds),
            isNull(schema.branchSessions.committeeId)
          )
        )
      : or(
          eq(schema.attendanceRecords.membershipId, memberId),
          and(
            inArray(schema.attendanceRecords.membershipId, membershipIds),
            isNull(schema.branchSessions.committeeId)
          )
        );

    const rawRecords = await db
      .select({
        record: schema.attendanceRecords,
        session: schema.branchSessions,
      })
      .from(schema.attendanceRecords)
      .innerJoin(
        schema.branchSessions,
        eq(schema.attendanceRecords.sessionId, schema.branchSessions.id)
      )
      .where(and(eq(schema.branchSessions.audience, "members"), whereClause))
      .orderBy(desc(schema.branchSessions.startsAt));

    // Deduplicate by session.id (preferring the active membership's own record)
    const bySession = new Map<string, (typeof rawRecords)[number]>();
    for (const row of rawRecords) {
      const existing = bySession.get(row.session.id);
      if (
        !existing ||
        (row.record.membershipId === memberId &&
          existing.record.membershipId !== memberId)
      ) {
        bySession.set(row.session.id, row);
      }
    }
    const records = Array.from(bySession.values());

    if (records.length > 0) {
      const recordIds = records.map((r) => r.record.id);
      const [instructorsBySession, ledgerRows] = await Promise.all([
        loadInstructorNamesBySessionIds(records.map((r) => r.session.id)),
        db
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
          ),
      ]);
      const ledgerPointsByRecordId = new Map<string, number>();
      for (const row of ledgerRows) {
        if (row.sourceId) {
          ledgerPointsByRecordId.set(row.sourceId, row.points);
        }
      }
      return records.map(({ record, session }) => {
        const status: MemberAttendanceRecord["status"] =
          record.status === "excused"
            ? "excused"
            : record.status === "absent"
              ? "absent"
              : "attended";
        return {
          id: record.id,
          month: formatMonthInCairo(session.startsAt) as MonthKey,
          title: session.title,
          date: formatDateInCairo(session.startsAt),
          sessionType: "workshop" as const,
          sessionMode: session.sessionMode === "online" ? "online" : "offline",
          status,
          arrival:
            status === "attended"
              ? record.isPunctual
                ? ("on_time" as const)
                : ("late" as const)
              : undefined,
          excuseReason:
            status === "excused" &&
            record.overrideReason &&
            record.overrideReason !== "Manual HR attendance update"
              ? record.overrideReason
              : undefined,
          bonusPoints: ledgerPointsByRecordId.get(record.id) ?? 0,
          slideDeckUrl: session.slideDeckUrl ?? null,
          webConferencingUrl: session.webConferencingUrl ?? null,
          locationUrl: session.locationUrl ?? null,
          locationAddress: session.locationAddress ?? null,
          instructors: instructorsBySession.get(session.id) ?? [],
        };
      });
    }
  } catch {
    // Graceful fallback
  }
  return [];
}

/**
 * Returns upcoming and currently-live sessions in the member's active season
 * scoped strictly to the active membership's committee (for `member` / `hr_member`)
 * plus branch-wide sessions (committeeId IS NULL), so switching contexts never mixes committees.
 */
export async function getMemberUpcomingSessions(
  memberId: string
): Promise<MemberUpcomingSession[]> {
  try {
    const scope = await resolvePersonSeasonScope(memberId);
    if (!scope) return [];

    const now = new Date();
    const canSeeActiveCommitteeSessions =
      (scope.activeRole === "member" || scope.activeRole === "hr_member") &&
      Boolean(scope.committeeId);
    const committeeScopeCondition = canSeeActiveCommitteeSessions
      ? or(
          isNull(schema.branchSessions.committeeId),
          eq(schema.branchSessions.committeeId, scope.committeeId!)
        )
      : isNull(schema.branchSessions.committeeId);

    const rows = await db
      .select({
        session: schema.branchSessions,
        committeeName: schema.committees.name,
      })
      .from(schema.branchSessions)
      .leftJoin(
        schema.committees,
        eq(schema.branchSessions.committeeId, schema.committees.id)
      )
      .where(
        and(
          eq(schema.branchSessions.seasonId, scope.seasonId),
          eq(schema.branchSessions.audience, "members"),
          committeeScopeCondition,
          or(
            gte(schema.branchSessions.startsAt, now),
            gte(schema.branchSessions.checkinEndsAt, now),
            eq(schema.branchSessions.checkinOpen, true)
          )
        )
      )
      .orderBy(asc(schema.branchSessions.startsAt));

    const instructorsBySession = await loadInstructorNamesBySessionIds(
      rows.map((r) => r.session.id)
    );

    return rows
      .map(({ session, committeeName }) => {
        const checkinState = getSessionCheckinState(session, now);
        return {
          id: session.id,
          title: session.title,
          committeeName: committeeName ?? "Branch-wide",
          startsAt: session.startsAt.toISOString(),
          checkinState,
          sessionMode:
            session.sessionMode === "online"
              ? ("online" as const)
              : ("offline" as const),
          slideDeckUrl: session.slideDeckUrl ?? null,
          webConferencingUrl: session.webConferencingUrl ?? null,
          locationUrl: session.locationUrl ?? null,
          locationAddress: session.locationAddress ?? null,
          instructors: instructorsBySession.get(session.id) ?? [],
        };
      })
      .filter(
        (s) =>
          s.checkinState === "live" ||
          s.checkinState === "scheduled" ||
          new Date(s.startsAt).getTime() >= now.getTime()
      );
  } catch {
    // Graceful fallback
  }
  return [];
}

export async function getMemberTasks(memberId: string): Promise<MemberTask[]> {
  try {
    const scope = await resolvePersonSeasonScope(memberId);
    const taskScopeWhere = scope
      ? and(
          eq(schema.tasks.seasonId, scope.seasonId),
          or(
            eq(schema.taskSubmissions.membershipId, memberId),
            and(
              inArray(schema.taskSubmissions.membershipId, scope.membershipIds),
              isNull(schema.tasks.committeeId)
            )
          )
        )
      : eq(schema.taskSubmissions.membershipId, memberId);

    const rawTasks = await db
      .select({
        submission: schema.taskSubmissions,
        task: schema.tasks,
      })
      .from(schema.taskSubmissions)
      .innerJoin(schema.tasks, eq(schema.taskSubmissions.taskId, schema.tasks.id))
      .where(taskScopeWhere)
      .orderBy(desc(schema.tasks.dueAt));

    // Deduplicate by task.id, preferring the active membership's own submission
    const byTaskId = new Map<string, (typeof rawTasks)[number]>();
    for (const row of rawTasks) {
      const existing = byTaskId.get(row.task.id);
      if (
        !existing ||
        (row.submission.membershipId === memberId &&
          existing.submission.membershipId !== memberId)
      ) {
        byTaskId.set(row.task.id, row);
      }
    }
    const tasks = Array.from(byTaskId.values());

    if (tasks.length > 0) {
      return tasks.map(({ submission, task }) => ({
        id: task.id,
        submissionId: submission.id,
        month: formatMonthInCairo(task.dueAt ?? new Date()) as MonthKey,
        title: task.title,
        description: task.description ?? null,
        workType: task.workType === "task" ? ("task" as const) : ("assignment" as const),
        completionMode:
          task.completionMode === "hr_only"
            ? ("hr_only" as const)
            : ("self_report" as const),
        status: submission.gradedAt
          ? ("completed" as const)
          : submission.submittedAt
          ? ("in_progress" as const)
          : ("not_started" as const),
        assignedDate: task.createdAt
          ? formatDateInCairo(task.createdAt)
          : "",
        dueDate: task.dueAt ? formatDateInCairo(task.dueAt) : "",
        dueAt: task.dueAt ? task.dueAt.toISOString() : null,
        submittedDate: submission.submittedAt
          ? formatDateInCairo(submission.submittedAt)
          : undefined,
        submittedAt: submission.submittedAt
          ? submission.submittedAt.toISOString()
          : null,
        completedDate: submission.gradedAt
          ? formatDateInCairo(submission.gradedAt)
          : undefined,
        completedAt: submission.gradedAt
          ? submission.gradedAt.toISOString()
          : null,
        effort: submission.effortScore ?? null,
        quality: submission.qualityScore,
        timeliness: submission.timelinessScore ?? null,
        onTime:
          submission.submittedAt && task.dueAt
            ? submission.submittedAt.getTime() <= task.dueAt.getTime()
            : null,
        taskPoints: submission.totalPoints,
        maxPoints: task.maxPoints,
        submissionUrl: submission.submissionUrl,
        submissionText: submission.submissionText,
        notes: submission.notes ?? undefined,
      }));
    }
  } catch {
    // Graceful fallback
  }
  return [];
}

export async function getMemberFeedback(
  memberId: string
): Promise<PublishedFeedback[]> {
  try {
    // Data-layer privacy: hidden HR notes (isPublished === false) are ALWAYS
    // filtered at the SQL query layer and never returned to members/attendees.
    // Published Official Warnings (isPublished === true, category === "warning")
    // ARE delivered to the warned member, strictly scoped to the active membership.
    const feedbackRows = await db
      .select()
      .from(schema.hrFeedback)
      .where(
        and(
          eq(schema.hrFeedback.membershipId, memberId),
          eq(schema.hrFeedback.isPublished, true)
        )
      )
      .orderBy(desc(schema.hrFeedback.createdAt));

    if (feedbackRows.length === 0) return [];

    const authorIds = Array.from(
      new Set(
        feedbackRows
          .map((f) => f.createdBy)
          .filter((id): id is string => Boolean(id))
      )
    );
    const authorRoleMap = new Map<string, string>();
    if (authorIds.length > 0) {
      const authors = await db
        .select({
          id: schema.rosterMemberships.id,
          role: schema.rosterMemberships.role,
        })
        .from(schema.rosterMemberships)
        .where(inArray(schema.rosterMemberships.id, authorIds));
      for (const a of authors) {
        authorRoleMap.set(a.id, a.role);
      }
    }

    return feedbackRows.map((f) => {
      const reviewType: PublishedFeedback["reviewType"] =
        f.category === "warning" || f.isWarning
          ? "warning"
          : f.category === "excused_absence"
            ? "excused_absence"
            : f.category === "other"
              ? "other"
              : "recognition";

      return {
        id: f.id,
        month: formatMonthInCairo(f.createdAt) as MonthKey,
        publishedAt: formatDateInCairo(f.createdAt),
        authorRole: formatAuthorRoleLabel(
          f.createdBy ? authorRoleMap.get(f.createdBy) : null
        ),
        reviewType,
        message: f.content,
        pointsDelta: f.pointsDelta ?? 0,
        visibility: "published" as const,
      };
    });
  } catch {
    // Graceful fallback
  }
  return [];
}

export async function getMemberDashboard(
  memberId: string,
  month?: MonthKey
): Promise<MemberDashboardData | null> {
  const profile = await getMemberProfile(memberId);
  if (!profile) return null;

  const [monthlyHistory, feedback, attendance, tasks] = await Promise.all([
    getMemberMonthlyScores(memberId),
    getMemberFeedback(memberId),
    getMemberAttendance(memberId),
    getMemberTasks(memberId),
  ]);

  const currentMonthScore = month
    ? monthlyHistory.find((r) => r.month === month) ?? monthlyHistory[0] ?? null
    : monthlyHistory[0] ?? null;

  const currentMonthPoints = currentMonthScore?.totalScore ?? 0;
  const livePoints = monthlyHistory.reduce((sum, m) => sum + m.totalScore, 0);
  const isRankedMember =
    profile.role === "Member" || profile.role === "HR Member";
  const currentRank = isRankedMember
    ? (currentMonthScore?.overallRank ?? null)
    : null;

  let pointsToNextRank: number | null = null;
  let targetRank: number | null = null;
  if (isRankedMember && currentRank !== null && currentRank > 1 && currentMonthScore) {
    targetRank = currentRank - 1;
    // Compute exact gap to the rank immediately above from board-eligible member ledger rows only
    try {
      const [memberRow] = await db
        .select({ seasonId: schema.rosterMemberships.seasonId })
        .from(schema.rosterMemberships)
        .where(eq(schema.rosterMemberships.id, memberId))
        .limit(1);
      if (memberRow) {
        const monthLedger = await db
          .select({
            personId: schema.rosterMemberships.personId,
            points: schema.scoreLedger.points,
          })
          .from(schema.scoreLedger)
          .innerJoin(
            schema.rosterMemberships,
            eq(schema.scoreLedger.membershipId, schema.rosterMemberships.id)
          )
          .where(
            and(
              eq(schema.scoreLedger.seasonId, memberRow.seasonId),
              eq(schema.scoreLedger.month, currentMonthScore.month),
              inArray(schema.rosterMemberships.role, ["member", "hr_member"])
            )
          );
        const totals = new Map<string, number>();
        for (const e of monthLedger) {
          totals.set(e.personId, (totals.get(e.personId) ?? 0) + e.points);
        }
        const sortedScores = Array.from(totals.values()).sort((a, b) => b - a);
        const strictlyHigher = sortedScores.filter((s) => s > currentMonthPoints);
        const aboveScore = strictlyHigher[strictlyHigher.length - 1];
        if (aboveScore !== undefined) {
          targetRank = computeCompetitionRank(sortedScores, aboveScore);
          pointsToNextRank = Math.max(1, aboveScore - currentMonthPoints + 1);
        }
      }
    } catch {
      pointsToNextRank = null;
    }
  }

  let tierThresholds = DEFAULT_SEASON_SETTINGS.leaderboard.tierThresholds;
  try {
    const [seasonRow] = await db
      .select({ settingsJson: schema.seasons.settingsJson })
      .from(schema.rosterMemberships)
      .innerJoin(
        schema.seasons,
        eq(schema.rosterMemberships.seasonId, schema.seasons.id)
      )
      .where(eq(schema.rosterMemberships.id, memberId))
      .limit(1);
    if (seasonRow) {
      tierThresholds = normalizeSeasonSettings(seasonRow.settingsJson)
        .leaderboard.tierThresholds;
    }
  } catch {
    // Use default thresholds
  }

  const activityTier = deriveActivityTier(livePoints, tierThresholds);

  let streak = 0;
  for (const a of attendance) {
    if (a.status === "absent") break;
    if (a.status === "attended") streak += 1;
  }
  const completedTasks = tasks.filter((t) => t.status === "completed").length;
  const taskCompletionRate =
    tasks.length > 0 ? Math.round((completedTasks / tasks.length) * 100) : 0;

  const engagement: MemberEngagementMetrics = {
    attendanceStreak: streak,
    livePoints,
    currentRank,
    pointsToNextRank,
    targetRank,
    activityTier,
    committeeCompletionRate: taskCompletionRate,
    roleLabel: profile.role,
  };

  const attendedCount = attendance.filter((a) => a.status === "attended").length;
  const totalSessionsCount = attendance.length;
  const onTimeCount = attendance.filter((a) => a.arrival === "on_time").length;
  const lateCount = attendance.filter((a) => a.arrival === "late").length;
  const excusedCount = attendance.filter((a) => a.status === "excused").length;
  const absentCount = attendance.filter((a) => a.status === "absent").length;
  const attendanceSummary = {
    attendedCount,
    totalCount: totalSessionsCount,
    onTimeCount,
    lateCount,
    excusedCount,
    absentCount,
    punctualityRatePct:
      attendedCount > 0 ? Math.round((onTimeCount / attendedCount) * 100) : 0,
    summaryLabel: `${attendedCount}/${totalSessionsCount} sessions attended`,
  };

  const totalTasksCount = tasks.length;
  const gradedTasks = tasks.filter((t) => t.quality !== null);
  const taskSummary = {
    completedCount: completedTasks,
    totalCount: totalTasksCount,
    onTimeCount: tasks.filter((t) => t.onTime === true).length,
    averageQualityScore:
      gradedTasks.length > 0
        ? Math.round(
            (gradedTasks.reduce((sum, t) => sum + (t.quality ?? 0), 0) /
              gradedTasks.length) *
              10
          ) / 10
        : 0,
    summaryLabel: `${completedTasks}/${totalTasksCount} tasks completed`,
  };

  const bonusComponent = currentMonthScore?.components.find(
    (c) => c.key === "bonuses"
  );
  const bonusesPoints = bonusComponent?.points ?? 0;

  return {
    profile,
    currentMonthScore,
    monthlyHistory,
    attendanceSummary,
    taskSummary,
    bonusesPoints,
    recentFeedback: feedback.slice(0, 3),
    engagement,
  };
}
