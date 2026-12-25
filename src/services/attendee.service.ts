import { db } from "@/db";
import * as schema from "@/db/schema";
import { and, asc, desc, eq, gte, inArray, isNull, or } from "drizzle-orm";
import { formatDateInCairo } from "@/lib/format";
import { assignCompetitionRanks, computeCompetitionRank } from "@/lib/ranking";
import { getSessionCheckinState } from "@/services/hr-ops/attendance.service";
import { formatMonthInCairo } from "@/services/hr-ops/helpers";
import type { CalculatedSnapshotEntry } from "@/services/hr.service";
import type {
  AttendeeAssignment,
  AttendeeDashboardData,
  AttendeeParticipationSummary,
  AttendeeProfile,
  AttendeeSessionRecord,
  AttendeeWorkshopLeaderboard,
  AttendeeWorkshopLeaderboardEntry,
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

function formatAttendeeAuthorRoleLabel(role?: string | null): string {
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
    case "member":
      return "Workshop Instructor";
    default:
      return "HR Team";
  }
}

interface AttendeeScope {
  membershipId: string;
  personId: string;
  seasonId: string;
  committeeId: string | null;
  committeeName: string | null;
  committeeSlug: string | null;
  seasonName: string | null;
  fullName: string;
}

async function resolveAttendeeScope(
  attendeeId: string
): Promise<AttendeeScope | null> {
  const rows = await db
    .select({
      membershipId: schema.rosterMemberships.id,
      personId: schema.rosterMemberships.personId,
      seasonId: schema.rosterMemberships.seasonId,
      committeeId: schema.rosterMemberships.committeeId,
      committeeName: schema.committees.name,
      committeeSlug: schema.committees.slug,
      seasonName: schema.seasons.name,
      fullName: schema.persons.fullName,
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
        eq(schema.rosterMemberships.id, attendeeId),
        eq(schema.rosterMemberships.isActive, true),
        eq(schema.persons.isActive, true),
        eq(schema.rosterMemberships.role, "attendee")
      )
    )
    .limit(1);

  return rows[0] ?? null;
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
      eq(
        schema.branchSessionInstructors.membershipId,
        schema.rosterMemberships.id
      )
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

export async function getAttendeeProfile(
  attendeeId: string
): Promise<AttendeeProfile | null> {
  try {
    const attendee = await resolveAttendeeScope(attendeeId);
    if (attendee) {
      return {
        id: attendee.membershipId,
        displayId: `ATT-${attendee.membershipId.slice(0, 6).toUpperCase()}`,
        fullName: attendee.fullName,
        programTrack: attendee.committeeName
          ? `${attendee.committeeName} Workshop`
          : "IEEE EMBS CUSB Workshop Track",
        cohortLabel: attendee.seasonName ?? "Active Season",
        committeeId: attendee.committeeId,
        committeeName: attendee.committeeName,
        committeeSlug: attendee.committeeSlug,
        seasonId: attendee.seasonId,
      };
    }
  } catch {
    // Graceful fallback
  }
  return null;
}

export async function getAttendeeUpcomingSessions(
  attendeeId: string
): Promise<MemberUpcomingSession[]> {
  try {
    const scope = await resolveAttendeeScope(attendeeId);
    if (!scope) return [];

    const now = new Date();
    const committeeScopeCondition = scope.committeeId
      ? or(
          isNull(schema.branchSessions.committeeId),
          eq(schema.branchSessions.committeeId, scope.committeeId)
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
          eq(schema.branchSessions.audience, "attendees"),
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
          committeeName: committeeName ?? "All Workshops",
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

export async function getAttendeeAttendance(
  attendeeId: string
): Promise<AttendeeSessionRecord[]> {
  try {
    const records = await db
      .select({
        record: schema.attendanceRecords,
        session: schema.branchSessions,
        committee: schema.committees,
      })
      .from(schema.attendanceRecords)
      .innerJoin(
        schema.branchSessions,
        eq(schema.attendanceRecords.sessionId, schema.branchSessions.id)
      )
      .leftJoin(
        schema.committees,
        eq(schema.branchSessions.committeeId, schema.committees.id)
      )
      .where(
        and(
          eq(schema.attendanceRecords.membershipId, attendeeId),
          eq(schema.branchSessions.audience, "attendees")
        )
      )
      .orderBy(desc(schema.branchSessions.startsAt));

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

      return records.map(({ record, session, committee }) => {
        const instructorNames = instructorsBySession.get(session.id) ?? [];
        const status: AttendeeSessionRecord["status"] =
          record.status === "excused"
            ? "excused"
            : record.status === "absent"
              ? "absent"
              : "attended";
        return {
          id: record.id,
          month: formatMonthInCairo(session.startsAt) as MonthKey,
          date: formatDateInCairo(session.startsAt),
          sessionTitle: session.title,
          committeeName: committee?.name ?? "All Workshops",
          deliveredBy:
            instructorNames.length > 0
              ? instructorNames.join(", ")
              : "Workshop Instructor",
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
          pointsAwarded: ledgerPointsByRecordId.get(record.id) ?? 0,
          slideDeckUrl: session.slideDeckUrl ?? null,
          webConferencingUrl: session.webConferencingUrl ?? null,
          locationUrl: session.locationUrl ?? null,
          locationAddress: session.locationAddress ?? null,
        };
      });
    }
  } catch {
    // Graceful fallback
  }
  return [];
}

/**
 * Returns full interactive assignments and HR tasks scoped strictly to this
 * attendee hat (`audience = 'attendees'`), using `MemberTask` shape for full
 * submission, withdrawal, rubric grade, and self-report completion parity.
 */
export async function getAttendeeWorkItems(
  attendeeId: string
): Promise<MemberTask[]> {
  try {
    const scope = await resolveAttendeeScope(attendeeId);
    if (!scope) return [];

    const rows = await db
      .select({
        submission: schema.taskSubmissions,
        task: schema.tasks,
      })
      .from(schema.taskSubmissions)
      .innerJoin(
        schema.tasks,
        eq(schema.taskSubmissions.taskId, schema.tasks.id)
      )
      .where(
        and(
          eq(schema.taskSubmissions.membershipId, attendeeId),
          eq(schema.tasks.seasonId, scope.seasonId),
          eq(schema.tasks.audience, "attendees")
        )
      )
      .orderBy(desc(schema.tasks.dueAt));

    return rows.map(({ submission, task }) => ({
      id: task.id,
      submissionId: submission.id,
      month: formatMonthInCairo(task.dueAt ?? new Date()) as MonthKey,
      title: task.title,
      description: task.description ?? null,
      workType:
        task.workType === "task" ? ("task" as const) : ("assignment" as const),
      completionMode:
        task.completionMode === "hr_only"
          ? ("hr_only" as const)
          : ("self_report" as const),
      status: submission.gradedAt
        ? ("completed" as const)
        : submission.submittedAt
          ? ("in_progress" as const)
          : ("not_started" as const),
      assignedDate: task.createdAt ? formatDateInCairo(task.createdAt) : "",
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
  } catch {
    // Graceful fallback
  }
  return [];
}

export async function getAttendeeAssignments(
  attendeeId: string
): Promise<AttendeeAssignment[]> {
  try {
    const tasks = await db
      .select({
        submission: schema.taskSubmissions,
        task: schema.tasks,
        committee: schema.committees,
      })
      .from(schema.taskSubmissions)
      .innerJoin(
        schema.tasks,
        eq(schema.taskSubmissions.taskId, schema.tasks.id)
      )
      .leftJoin(
        schema.committees,
        eq(schema.tasks.committeeId, schema.committees.id)
      )
      .where(
        and(
          eq(schema.taskSubmissions.membershipId, attendeeId),
          eq(schema.tasks.audience, "attendees"),
          eq(schema.tasks.workType, "assignment")
        )
      )
      .orderBy(desc(schema.tasks.dueAt));

    if (tasks.length > 0) {
      return tasks.map(({ submission, task, committee }) => ({
        id: task.id,
        title: task.title,
        description: task.description ?? null,
        sessionTitle: committee?.name ?? "Workshop Track Deliverable",
        dueDate: task.dueAt ? formatDateInCairo(task.dueAt) : "",
        submittedAt: submission.submittedAt
          ? formatDateInCairo(submission.submittedAt)
          : undefined,
        status: submission.gradedAt
          ? ("graded" as const)
          : submission.submittedAt
            ? ("submitted" as const)
            : ("pending" as const),
        mark: submission.totalPoints,
        maxMark: task.maxPoints,
        instructorNote: submission.notes
          ? submission.notes
          : submission.qualityScore !== null
            ? `Quality: ${submission.qualityScore}/5`
            : undefined,
      }));
    }
  } catch {
    // Graceful fallback
  }
  return [];
}

/**
 * Computes monthly workshop scores strictly for this attendee membership (`role = 'attendee'`).
 * Never mixes in internal member scores even if the same person holds a member hat in another committee.
 */
export async function getAttendeeMonthlyScores(
  attendeeId: string
): Promise<MonthlyScoreRecord[]> {
  try {
    const scope = await resolveAttendeeScope(attendeeId);
    if (!scope) return [];

    const [
      allAttendeeLedger,
      publishedSnapshots,
      committeeAttendees,
      seasonAttendees,
    ] = await Promise.all([
      db
        .select({
          membershipId: schema.scoreLedger.membershipId,
          personId: schema.rosterMemberships.personId,
          committeeId: schema.rosterMemberships.committeeId,
          month: schema.scoreLedger.month,
          sourceType: schema.scoreLedger.sourceType,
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
            eq(schema.rosterMemberships.role, "attendee")
          )
        ),
      db
        .select({ month: schema.monthlySnapshots.month })
        .from(schema.monthlySnapshots)
        .where(
          and(
            eq(schema.monthlySnapshots.seasonId, scope.seasonId),
            eq(schema.monthlySnapshots.audience, "attendees"),
            eq(schema.monthlySnapshots.status, "published")
          )
        ),
      scope.committeeId
        ? db
            .select({ id: schema.rosterMemberships.id })
            .from(schema.rosterMemberships)
            .innerJoin(
              schema.persons,
              eq(schema.rosterMemberships.personId, schema.persons.id)
            )
            .where(
              and(
                eq(schema.rosterMemberships.seasonId, scope.seasonId),
                eq(schema.rosterMemberships.committeeId, scope.committeeId),
                eq(schema.rosterMemberships.role, "attendee"),
                eq(schema.rosterMemberships.isActive, true),
                eq(schema.persons.isActive, true)
              )
            )
        : Promise.resolve([]),
      db
        .select({ id: schema.rosterMemberships.id })
        .from(schema.rosterMemberships)
        .innerJoin(
          schema.persons,
          eq(schema.rosterMemberships.personId, schema.persons.id)
        )
        .where(
          and(
            eq(schema.rosterMemberships.seasonId, scope.seasonId),
            eq(schema.rosterMemberships.role, "attendee"),
            eq(schema.rosterMemberships.isActive, true),
            eq(schema.persons.isActive, true)
          )
        ),
    ]);

    const myLedger = allAttendeeLedger.filter(
      (row) => row.membershipId === scope.membershipId
    );
    const months = Array.from(new Set(myLedger.map((row) => row.month))).sort();
    if (months.length === 0) return [];

    const publishedMonths = new Set(publishedSnapshots.map((s) => s.month));
    const committeeMembershipIds = new Set(committeeAttendees.map((m) => m.id));
    committeeMembershipIds.add(scope.membershipId);
    const seasonMembershipIds = new Set(seasonAttendees.map((m) => m.id));
    seasonMembershipIds.add(scope.membershipId);

    const results: MonthlyScoreRecord[] = [];
    let prevOverallRank: number | null = null;

    for (const month of months) {
      const monthEntries = myLedger.filter((row) => row.month === month);
      const totalScore = monthEntries.reduce((sum, e) => sum + e.points, 0);

      // Overall attendee rank across active attendee hats in this season
      const overallPointsByMembership = new Map<string, number>();
      for (const id of seasonMembershipIds) {
        overallPointsByMembership.set(id, 0);
      }
      for (const e of allAttendeeLedger) {
        if (e.month !== month) continue;
        if (!seasonMembershipIds.has(e.membershipId)) continue;
        overallPointsByMembership.set(
          e.membershipId,
          (overallPointsByMembership.get(e.membershipId) ?? 0) + e.points
        );
      }
      const overallRank = computeCompetitionRank(
        overallPointsByMembership.values(),
        totalScore
      );
      const overallTotal = Math.max(overallPointsByMembership.size, 1);

      // Committee/workshop attendee rank scoped to this attendee's committee
      let committeeRank: number | null = null;
      let committeeTotal: number | null = null;
      if (scope.committeeId) {
        const commPointsByMembership = new Map<string, number>();
        for (const id of committeeMembershipIds) {
          commPointsByMembership.set(id, 0);
        }
        for (const e of allAttendeeLedger) {
          if (e.month !== month) continue;
          if (!committeeMembershipIds.has(e.membershipId)) continue;
          commPointsByMembership.set(
            e.membershipId,
            (commPointsByMembership.get(e.membershipId) ?? 0) + e.points
          );
        }
        committeeRank = computeCompetitionRank(
          commPointsByMembership.values(),
          totalScore
        );
        committeeTotal = Math.max(commPointsByMembership.size, 1);
      }

      const components: ScoreComponent[] = [
        {
          key: "attendance",
          label: "Attendance & Punctuality",
          points: monthEntries
            .filter((e) => e.sourceType === "attendance")
            .reduce((sum, e) => sum + e.points, 0),
        },
        {
          key: "tasks",
          label: "Assignments & Tasks",
          points: monthEntries
            .filter(
              (e) => e.sourceType === "task" || e.sourceType === "assignment"
            )
            .reduce((sum, e) => sum + e.points, 0),
        },
        {
          key: "bonuses",
          label: "Recognition & Bonuses",
          points: monthEntries
            .filter(
              (e) => e.sourceType === "manual_override" || e.sourceType === "event"
            )
            .reduce((sum, e) => sum + e.points, 0),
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
  } catch {
    // Graceful fallback
  }
  return [];
}

/**
 * Returns the committee workshop leaderboard for the attendee's active workshop.
 * Uses the permanently locked `monthly_snapshots` (`audience = 'attendees'`) when published,
 * or deterministic live standings from `score_ledger` while the month is in progress.
 */
export async function getAttendeeWorkshopLeaderboard(
  attendeeId: string,
  requestedMonth?: string
): Promise<AttendeeWorkshopLeaderboard | null> {
  try {
    const scope = await resolveAttendeeScope(attendeeId);
    if (!scope || !scope.committeeId) return null;

    const targetMonth = (requestedMonth && /^\d{4}-\d{2}$/.test(requestedMonth)
      ? requestedMonth
      : formatMonthInCairo(new Date())) as MonthKey;
    const monthLabel = formatMonthLabel(targetMonth);
    const committeeName = scope.committeeName ?? "Workshop";

    // Check if an official published attendee snapshot exists for this month
    const [publishedSnapshot] = await db
      .select({
        snapshotJson: schema.monthlySnapshots.snapshotJson,
      })
      .from(schema.monthlySnapshots)
      .where(
        and(
          eq(schema.monthlySnapshots.seasonId, scope.seasonId),
          eq(schema.monthlySnapshots.month, targetMonth),
          eq(schema.monthlySnapshots.audience, "attendees"),
          eq(schema.monthlySnapshots.status, "published")
        )
      )
      .limit(1);

    if (publishedSnapshot && scope.committeeSlug) {
      const payload = publishedSnapshot.snapshotJson as {
        committeeEntries?: Record<string, CalculatedSnapshotEntry[]>;
      } | null;
      const storedEntries = payload?.committeeEntries?.[scope.committeeSlug];
      if (storedEntries && storedEntries.length > 0) {
        const entries: AttendeeWorkshopLeaderboardEntry[] = storedEntries.map(
          (entry) => ({
            rank: entry.rank,
            membershipId: entry.memberId,
            personId: entry.personId ?? "",
            fullName: entry.memberName,
            totalScore: entry.monthlyScore,
            isCurrentUser:
              entry.memberId === scope.membershipId ||
              (Boolean(entry.personId) && entry.personId === scope.personId),
          })
        );
        const currentUserEntry = entries.find((e) => e.isCurrentUser);
        return {
          month: targetMonth,
          monthLabel,
          committeeName,
          isPublished: true,
          entries,
          currentUserRank: currentUserEntry?.rank ?? null,
          totalParticipants: entries.length,
        };
      }
    }

    // Live deterministic committee attendee standings for this workshop
    const [committeeAttendees, monthLedger] = await Promise.all([
      db
        .select({
          membershipId: schema.rosterMemberships.id,
          personId: schema.rosterMemberships.personId,
          fullName: schema.persons.fullName,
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
            eq(schema.rosterMemberships.role, "attendee"),
            eq(schema.rosterMemberships.isActive, true),
            eq(schema.persons.isActive, true)
          )
        )
        .orderBy(asc(schema.persons.fullName)),
      db
        .select({
          membershipId: schema.scoreLedger.membershipId,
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
            eq(schema.scoreLedger.month, targetMonth),
            eq(schema.rosterMemberships.committeeId, scope.committeeId),
            eq(schema.rosterMemberships.role, "attendee")
          )
        ),
    ]);

    if (committeeAttendees.length === 0) return null;

    const pointsByMembership = new Map<string, number>();
    for (const row of monthLedger) {
      pointsByMembership.set(
        row.membershipId,
        (pointsByMembership.get(row.membershipId) ?? 0) + row.points
      );
    }

    const sorted = committeeAttendees
      .map((a) => ({
        membershipId: a.membershipId,
        personId: a.personId,
        fullName: a.fullName,
        totalScore: pointsByMembership.get(a.membershipId) ?? 0,
        isCurrentUser: a.membershipId === scope.membershipId,
      }))
      .sort(
        (a, b) =>
          b.totalScore - a.totalScore || a.fullName.localeCompare(b.fullName)
      );

    const ranked = assignCompetitionRanks(sorted, (row) => row.totalScore);
    const currentUserEntry = ranked.find((e) => e.isCurrentUser);

    return {
      month: targetMonth,
      monthLabel,
      committeeName,
      isPublished: false,
      entries: ranked,
      currentUserRank: currentUserEntry?.rank ?? null,
      totalParticipants: ranked.length,
    };
  } catch {
    // Graceful fallback
  }
  return null;
}

/**
 * Returns published feedback and official warnings strictly for this attendee hat.
 * Data-layer privacy: hidden HR notes (`isPublished === false`) are NEVER queried or returned.
 */
export async function getAttendeeFeedback(
  attendeeId: string
): Promise<PublishedFeedback[]> {
  try {
    const feedbackRows = await db
      .select()
      .from(schema.hrFeedback)
      .where(
        and(
          eq(schema.hrFeedback.membershipId, attendeeId),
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
      for (const author of authors) {
        authorRoleMap.set(author.id, author.role);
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
        authorRole: formatAttendeeAuthorRoleLabel(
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

export async function getAttendeeDashboard(
  attendeeId: string
): Promise<AttendeeDashboardData | null> {
  const profile = await getAttendeeProfile(attendeeId);
  if (!profile) return null;

  const [
    sessions,
    assignments,
    workItems,
    upcomingSessions,
    monthlyHistory,
    feedback,
  ] = await Promise.all([
    getAttendeeAttendance(attendeeId),
    getAttendeeAssignments(attendeeId),
    getAttendeeWorkItems(attendeeId),
    getAttendeeUpcomingSessions(attendeeId),
    getAttendeeMonthlyScores(attendeeId),
    getAttendeeFeedback(attendeeId),
  ]);

  const sessionsAttended = sessions.filter(
    (s) => s.status === "attended"
  ).length;
  const assignmentsCompleted = assignments.filter(
    (a) => a.status === "graded" || a.status === "submitted"
  ).length;
  const hrTasks = workItems.filter((item) => item.workType === "task");
  const tasksCompleted = hrTasks.filter(
    (item) => item.status === "completed"
  ).length;

  const totalEarnedMarks = assignments.reduce(
    (sum, a) => sum + (a.mark ?? 0),
    0
  );
  const totalPossibleMarks = assignments.reduce(
    (sum, a) => sum + (a.maxMark ?? 0),
    0
  );

  const currentMonthScore = monthlyHistory[0] ?? null;
  const livePoints = monthlyHistory.reduce((sum, m) => sum + m.totalScore, 0);
  const bonusComponent = currentMonthScore?.components.find(
    (c) => c.key === "bonuses"
  );
  const bonusesPoints = bonusComponent?.points ?? 0;

  const participation: AttendeeParticipationSummary = {
    sessionsAttended,
    totalSessions: sessions.length,
    assignmentsCompleted,
    totalAssignments: assignments.length,
    marksSummaryLabel:
      totalPossibleMarks > 0
        ? `${totalEarnedMarks} / ${totalPossibleMarks}`
        : "No graded assignments yet",
    participationStanding:
      sessionsAttended >= 2 ? "Active Participant" : "Enrolled Participant",
    nextMilestoneNote:
      "Complete your workshop sessions, assignments, and HR tasks to climb your workshop leaderboard.",
  };

  return {
    profile,
    participation,
    recentSessions: sessions.slice(0, 5),
    recentAssignments: assignments.slice(0, 5),
    currentMonthScore,
    monthlyHistory,
    livePoints,
    bonusesPoints,
    upcomingSessions,
    recentFeedback: feedback.slice(0, 3),
    tasksCompleted,
    totalTasks: hrTasks.length,
  };
}
