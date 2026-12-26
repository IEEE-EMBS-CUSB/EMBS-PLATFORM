import { requireOperationalSession } from "@/lib/portal-guards";
import {
  canGradeWorkSubmission,
  canOperateOnAudience,
  canTaskHaveVisibleSubmissions,
  canViewWorkSubmission,
  getOperationalCommitteeScope,
  type WorkItemType,
} from "@/lib/permissions";
import {
  RoleOperationalDashboard,
  type DashboardGradingQueueItem,
  type DashboardKpis,
  type DashboardOverviewData,
  type DashboardPerformerItem,
  type DashboardSessionItem,
  type DashboardWorkItem,
} from "@/components/hr/role-operational-dashboard";
import type { AssignedTaskItem } from "@/components/hr/task-delegation-view";
import { db } from "@/db";
import * as schema from "@/db/schema";
import { and, desc, eq, inArray, ne } from "drizzle-orm";
import type { MembershipRole } from "@/lib/auth-helpers";

export default async function HrOverviewPage() {
  const { profile } = await requireOperationalSession();

  let assignedTasks: AssignedTaskItem[] = [];
  const kpis: DashboardKpis = {
    activeMembers: 0,
    committeeCount: 0,
    hrMembers: 0,
    assignedTasksCount: 0,
    pendingGradingCount: 0,
    avgMemberPoints: 0,
    sessionsCount: 0,
    publishedMonthsCount: 0,
  };
  const overviewData: DashboardOverviewData = {
    liveSessions: [],
    recentSessions: [],
    gradingQueue: [],
    upcomingWork: [],
    topPerformers: [],
    unreadInquiriesCount: 0,
  };

  try {
    const [activeSeason] = await db
      .select()
      .from(schema.seasons)
      .where(eq(schema.seasons.status, "active"))
      .limit(1);

    if (activeSeason) {
      const seasonId = activeSeason.id;
      const canSeeInquiries =
        profile.role === "master_admin" || profile.role === "hr_admin";

      const [
        dbSubmissions,
        dbMembers,
        dbCommittees,
        dbTasks,
        dbAllTaskSubmissions,
        dbSessions,
        dbPresentAttendance,
        dbLedger,
        dbSnapshots,
        dbUnreadInquiries,
      ] = await Promise.all([
        profile.role === "hr_admin"
          ? db
              .select({
                taskId: schema.tasks.id,
                title: schema.tasks.title,
                workType: schema.tasks.workType,
                createdBy: schema.tasks.createdBy,
                dueAt: schema.tasks.dueAt,
                maxPoints: schema.tasks.maxPoints,
                totalPoints: schema.taskSubmissions.totalPoints,
                submittedAt: schema.taskSubmissions.submittedAt,
              })
              .from(schema.taskSubmissions)
              .innerJoin(
                schema.tasks,
                eq(schema.taskSubmissions.taskId, schema.tasks.id)
              )
              .where(
                and(
                  eq(schema.taskSubmissions.membershipId, profile.id),
                  eq(schema.tasks.seasonId, seasonId)
                )
              )
              .orderBy(desc(schema.tasks.createdAt))
          : Promise.resolve([]),
        db
          .select({
            id: schema.rosterMemberships.id,
            role: schema.rosterMemberships.role,
            committeeId: schema.rosterMemberships.committeeId,
            fullName: schema.persons.fullName,
          })
          .from(schema.rosterMemberships)
          .innerJoin(
            schema.persons,
            eq(schema.rosterMemberships.personId, schema.persons.id)
          )
          .where(
            and(
              eq(schema.rosterMemberships.seasonId, seasonId),
              eq(schema.rosterMemberships.isActive, true),
              eq(schema.persons.isActive, true),
              ne(schema.rosterMemberships.role, "attendee")
            )
          ),
        db
          .select({
            id: schema.committees.id,
            slug: schema.committees.slug,
            name: schema.committees.name,
            trackId: schema.committees.trackId,
          })
          .from(schema.committees)
          .where(
            and(
              eq(schema.committees.seasonId, seasonId),
              eq(schema.committees.isActive, true)
            )
          ),
        db
          .select({
            id: schema.tasks.id,
            title: schema.tasks.title,
            committeeId: schema.tasks.committeeId,
            dueAt: schema.tasks.dueAt,
            workType: schema.tasks.workType,
            audience: schema.tasks.audience,
            maxPoints: schema.tasks.maxPoints,
          })
          .from(schema.tasks)
          .where(eq(schema.tasks.seasonId, seasonId)),
        db
          .select({
            taskId: schema.taskSubmissions.taskId,
            submissionMembershipId: schema.taskSubmissions.membershipId,
            memberPersonId: schema.rosterMemberships.personId,
            memberRole: schema.rosterMemberships.role,
            memberCommitteeId: schema.rosterMemberships.committeeId,
            workType: schema.tasks.workType,
            audience: schema.tasks.audience,
            submittedAt: schema.taskSubmissions.submittedAt,
            gradedAt: schema.taskSubmissions.gradedAt,
            committeeId: schema.tasks.committeeId,
          })
          .from(schema.taskSubmissions)
          .innerJoin(
            schema.tasks,
            eq(schema.taskSubmissions.taskId, schema.tasks.id)
          )
          .innerJoin(
            schema.rosterMemberships,
            eq(schema.taskSubmissions.membershipId, schema.rosterMemberships.id)
          )
          .where(eq(schema.tasks.seasonId, seasonId)),
        db
          .select({
            id: schema.branchSessions.id,
            title: schema.branchSessions.title,
            committeeId: schema.branchSessions.committeeId,
            startsAt: schema.branchSessions.startsAt,
            checkinOpen: schema.branchSessions.checkinOpen,
            checkinCode: schema.branchSessions.checkinCode,
            audience: schema.branchSessions.audience,
          })
          .from(schema.branchSessions)
          .where(eq(schema.branchSessions.seasonId, seasonId)),
        db
          .select({
            sessionId: schema.attendanceRecords.sessionId,
          })
          .from(schema.attendanceRecords)
          .innerJoin(
            schema.branchSessions,
            eq(schema.attendanceRecords.sessionId, schema.branchSessions.id)
          )
          .where(
            and(
              eq(schema.branchSessions.seasonId, seasonId),
              eq(schema.attendanceRecords.status, "present")
            )
          ),
        db
          .select({
            membershipId: schema.scoreLedger.membershipId,
            points: schema.scoreLedger.points,
          })
          .from(schema.scoreLedger)
          .where(eq(schema.scoreLedger.seasonId, seasonId)),
        db
          .select({ id: schema.monthlySnapshots.id })
          .from(schema.monthlySnapshots)
          .where(
            and(
              eq(schema.monthlySnapshots.seasonId, seasonId),
              eq(schema.monthlySnapshots.status, "published")
            )
          ),
        canSeeInquiries
          ? db
              .select({ id: schema.contactInquiries.id })
              .from(schema.contactInquiries)
              .where(eq(schema.contactInquiries.status, "new"))
          : Promise.resolve([]),
      ]);

      const creatorIds = Array.from(
        new Set(
          dbSubmissions
            .map((s) => s.createdBy)
            .filter((id): id is string => Boolean(id))
        )
      );
      const creatorMap = new Map<
        string,
        { fullName: string; role: MembershipRole }
      >();
      if (creatorIds.length > 0) {
        const creators = await db
          .select({
            id: schema.rosterMemberships.id,
            role: schema.rosterMemberships.role,
            fullName: schema.persons.fullName,
          })
          .from(schema.rosterMemberships)
          .innerJoin(
            schema.persons,
            eq(schema.rosterMemberships.personId, schema.persons.id)
          )
          .where(inArray(schema.rosterMemberships.id, creatorIds));
        for (const c of creators) {
          creatorMap.set(c.id, {
            fullName: c.fullName,
            role: c.role as MembershipRole,
          });
        }
      }

      const defaultAssignerRole =
        profile.role === "hr_member" ? "hr_admin" : "director";

      assignedTasks = dbSubmissions.map((s) => {
        const creator = s.createdBy ? creatorMap.get(s.createdBy) : undefined;
        return {
          id: s.taskId,
          title: s.title,
          workType: s.workType === "task" ? "task" : "assignment",
          assignedByName: creator?.fullName ?? "Leadership",
          assignerRole:
            creator?.role ??
            (s.workType === "task" ? "hr_admin" : defaultAssignerRole),
          dueAt: s.dueAt,
          maxPoints: s.maxPoints,
          status:
            s.totalPoints !== null
              ? "completed"
              : s.submittedAt
                ? "in_progress"
                : "not_started",
        };
      });

      const isCommitteeScoped =
        profile.role === "committee_head" || profile.role === "hr_member";
      const operationalCommitteeId = getOperationalCommitteeScope(profile);
      const isTrackDirector =
        profile.role === "director" && Boolean(profile.managedTrackId);
      const directorTrackCommitteeIds = isTrackDirector
        ? new Set(
            dbCommittees
              .filter((c) => c.trackId === profile.managedTrackId)
              .map((c) => c.id)
          )
        : null;

      const scopedMembers = isCommitteeScoped
        ? dbMembers.filter(
            (m) =>
              operationalCommitteeId !== null &&
              m.committeeId === operationalCommitteeId &&
              (profile.role !== "committee_head" || m.role === "member")
          )
        : directorTrackCommitteeIds
          ? dbMembers.filter(
              (m) =>
                m.committeeId !== null &&
                directorTrackCommitteeIds.has(m.committeeId)
            )
          : dbMembers;
      const scopedMemberIds = new Set(scopedMembers.map((m) => m.id));

      const hrCommitteeId =
        dbCommittees.find(
          (c) =>
            c.slug === "human-resources" ||
            c.name.toLowerCase() === "human resources"
        )?.id ?? null;
      const actorPermCtx = {
        id: profile.id,
        personId: profile.personId,
        email: profile.email,
        role: profile.role,
        committeeId: profile.committeeId,
        trackedCommitteeId: profile.trackedCommitteeId,
        trackedAudience: profile.trackedAudience,
        instructedCommitteeId: profile.instructedCommitteeId,
      };
      const roleAuthorizedTasks = dbTasks.filter((t) => {
        const itemWorkType: WorkItemType =
          t.workType === "task" ? "task" : "assignment";
        return canTaskHaveVisibleSubmissions({
          actor: actorPermCtx,
          workType: itemWorkType,
          audience: t.audience,
          taskCommitteeId: t.committeeId,
          directorTrackCommitteeIds,
          hrCommitteeId,
        });
      });
      const roleAuthorizedTaskIds = new Set(
        roleAuthorizedTasks.map((t) => t.id)
      );
      const visibleSubmissions = dbAllTaskSubmissions.filter((s) => {
        if (!roleAuthorizedTaskIds.has(s.taskId)) return false;
        const itemWorkType: WorkItemType =
          s.workType === "task" ? "task" : "assignment";
        return canViewWorkSubmission({
          actor: actorPermCtx,
          workType: itemWorkType,
          audience: s.audience,
          taskCommitteeId: s.committeeId,
          submissionMembershipId: s.submissionMembershipId,
          submissionPersonId: s.memberPersonId,
          memberRole: s.memberRole as MembershipRole,
          memberCommitteeId: s.memberCommitteeId,
          directorTrackCommitteeIds,
          hrCommitteeId,
        });
      });
      const submissionStatsByTaskId = new Map<
        string,
        { assignedCount: number; submittedCount: number }
      >();
      for (const s of visibleSubmissions) {
        const entry = submissionStatsByTaskId.get(s.taskId) ?? {
          assignedCount: 0,
          submittedCount: 0,
        };
        entry.assignedCount += 1;
        if (s.submittedAt !== null) {
          entry.submittedCount += 1;
        }
        submissionStatsByTaskId.set(s.taskId, entry);
      }
      const scopedTasks = roleAuthorizedTasks.filter(
        (t) => (submissionStatsByTaskId.get(t.id)?.assignedCount ?? 0) > 0
      );
      const scopedSubmissions = visibleSubmissions.filter((s) => {
        if (s.workType !== "assignment") return false;
        const itemWorkType: WorkItemType = "assignment";
        return canGradeWorkSubmission({
          actor: actorPermCtx,
          workType: itemWorkType,
          audience: s.audience,
          taskCommitteeId: s.committeeId,
          submissionMembershipId: s.submissionMembershipId,
          submissionPersonId: s.memberPersonId,
          memberRole: s.memberRole as MembershipRole,
          memberCommitteeId: s.memberCommitteeId,
          directorTrackCommitteeIds,
          hrCommitteeId,
        });
      });
      const scopedSessions = dbSessions.filter((s) => {
        if (!canOperateOnAudience(actorPermCtx, s.audience)) return false;
        if (isCommitteeScoped) {
          return (
            operationalCommitteeId !== null &&
            s.committeeId === operationalCommitteeId
          );
        }
        if (directorTrackCommitteeIds) {
          return (
            s.committeeId !== null &&
            directorTrackCommitteeIds.has(s.committeeId)
          );
        }
        return true;
      });

      const pointsByMember = new Map<string, number>();
      let totalScopedPoints = 0;
      for (const l of dbLedger) {
        if (!scopedMemberIds.has(l.membershipId)) continue;
        totalScopedPoints += l.points;
        pointsByMember.set(
          l.membershipId,
          (pointsByMember.get(l.membershipId) ?? 0) + l.points
        );
      }

      const ungradedSubmissions = scopedSubmissions.filter(
        (s) => s.submittedAt !== null && s.gradedAt === null
      );

      kpis.activeMembers = scopedMembers.length;
      kpis.committeeCount = directorTrackCommitteeIds
        ? directorTrackCommitteeIds.size
        : dbCommittees.length;
      kpis.hrMembers = dbMembers.filter(
        (m) => m.role === "hr_member"
      ).length;
      kpis.assignedTasksCount = scopedTasks.length;
      kpis.pendingGradingCount = ungradedSubmissions.length;
      kpis.avgMemberPoints =
        scopedMembers.length > 0
          ? Math.round(totalScopedPoints / scopedMembers.length)
          : 0;
      kpis.sessionsCount = scopedSessions.length;
      kpis.publishedMonthsCount = dbSnapshots.length;

      // Derive rich overview feeds
      const nowMs = Date.now();
      const committeeNameById = new Map(
        dbCommittees.map((c) => [c.id, c.name])
      );
      const taskById = new Map(dbTasks.map((t) => [t.id, t]));

      const presentCountBySessionId = new Map<string, number>();
      for (const row of dbPresentAttendance) {
        presentCountBySessionId.set(
          row.sessionId,
          (presentCountBySessionId.get(row.sessionId) ?? 0) + 1
        );
      }

      if (profile.role !== "director") {
        const toSessionItem = (
          s: (typeof scopedSessions)[number]
        ): DashboardSessionItem => ({
          id: s.id,
          title: s.title,
          committeeName: s.committeeId
            ? (committeeNameById.get(s.committeeId) ?? null)
            : null,
          audience: s.audience,
          startsAtIso: s.startsAt.toISOString(),
          checkinOpen: s.checkinOpen,
          checkinCode: s.checkinCode,
          presentCount: presentCountBySessionId.get(s.id) ?? 0,
          isUpcoming: s.startsAt.getTime() >= nowMs,
        });

        const live = scopedSessions
          .filter((s) => s.checkinOpen)
          .sort((a, b) => b.startsAt.getTime() - a.startsAt.getTime());
        const upcoming = scopedSessions
          .filter((s) => !s.checkinOpen && s.startsAt.getTime() >= nowMs)
          .sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime());
        const past = scopedSessions
          .filter((s) => !s.checkinOpen && s.startsAt.getTime() < nowMs)
          .sort((a, b) => b.startsAt.getTime() - a.startsAt.getTime());

        overviewData.liveSessions = live.map(toSessionItem);
        overviewData.recentSessions = [...live, ...upcoming, ...past]
          .slice(0, 5)
          .map(toSessionItem);
      }

      const ungradedByTaskId = new Map<string, number>();
      for (const s of ungradedSubmissions) {
        ungradedByTaskId.set(
          s.taskId,
          (ungradedByTaskId.get(s.taskId) ?? 0) + 1
        );
      }

      overviewData.gradingQueue = Array.from(ungradedByTaskId.entries())
        .map(([taskId, ungradedCount]): DashboardGradingQueueItem | null => {
          const task = taskById.get(taskId);
          if (!task) return null;
          return {
            taskId,
            title: task.title,
            committeeName: task.committeeId
              ? (committeeNameById.get(task.committeeId) ?? null)
              : null,
            ungradedCount,
            dueAtIso: task.dueAt.toISOString(),
          };
        })
        .filter((item): item is DashboardGradingQueueItem => item !== null)
        .sort((a, b) => {
          if (b.ungradedCount !== a.ungradedCount) {
            return b.ungradedCount - a.ungradedCount;
          }
          return (
            new Date(a.dueAtIso).getTime() - new Date(b.dueAtIso).getTime()
          );
        })
        .slice(0, 5);

      const toWorkItem = (
        t: (typeof scopedTasks)[number]
      ): DashboardWorkItem => {
        const stats = submissionStatsByTaskId.get(t.id) ?? {
          assignedCount: 0,
          submittedCount: 0,
        };
        return {
          id: t.id,
          title: t.title,
          workType: t.workType === "task" ? "task" : "assignment",
          committeeName: t.committeeId
            ? (committeeNameById.get(t.committeeId) ?? null)
            : null,
          audience: t.audience,
          dueAtIso: t.dueAt.toISOString(),
          maxPoints: t.maxPoints,
          assignedCount: stats.assignedCount,
          submittedCount: stats.submittedCount,
          ungradedCount: ungradedByTaskId.get(t.id) ?? 0,
          isOverdue: t.dueAt.getTime() < nowMs,
        };
      };

      const openUpcoming = scopedTasks
        .filter((t) => t.dueAt.getTime() >= nowMs)
        .sort((a, b) => a.dueAt.getTime() - b.dueAt.getTime());
      const overdueActive = scopedTasks
        .filter((t) => {
          if (t.dueAt.getTime() >= nowMs) return false;
          const stats = submissionStatsByTaskId.get(t.id);
          const ungraded = ungradedByTaskId.get(t.id) ?? 0;
          return (
            ungraded > 0 ||
            Boolean(stats && stats.submittedCount < stats.assignedCount)
          );
        })
        .sort((a, b) => b.dueAt.getTime() - a.dueAt.getTime());

      overviewData.upcomingWork = [...openUpcoming, ...overdueActive]
        .slice(0, 5)
        .map(toWorkItem);

      overviewData.topPerformers = scopedMembers
        .map((m): DashboardPerformerItem => ({
          membershipId: m.id,
          fullName: m.fullName,
          committeeName: m.committeeId
            ? (committeeNameById.get(m.committeeId) ?? null)
            : null,
          points: pointsByMember.get(m.id) ?? 0,
        }))
        .filter((p) => p.points > 0)
        .sort((a, b) => {
          if (b.points !== a.points) return b.points - a.points;
          return a.fullName.localeCompare(b.fullName);
        })
        .slice(0, 5);

      overviewData.unreadInquiriesCount = dbUnreadInquiries.length;
    }
  } catch {
    // Graceful fallback when DB is unreachable during build
  }

  return (
    <RoleOperationalDashboard
      currentUserRole={
        profile.role === "member" && profile.instructedCommitteeId
          ? "committee_head"
          : profile.role
      }
      userName={profile.fullName}
      committeeName={
        profile.role === "hr_member"
          ? profile.trackedCommitteeName
            ? `${profile.trackedCommitteeName}${
                profile.trackedAudience === "attendees" ? " (Attendees)" : ""
              }`
            : undefined
          : profile.role === "member" && profile.instructedCommitteeName
            ? `${profile.instructedCommitteeName} (Attendees)`
            : (profile.committeeName ??
              (profile.managedTrackName ? `${profile.managedTrackName} Track` : undefined))
      }
      assignedTasks={assignedTasks}
      kpis={kpis}
      overviewData={overviewData}
    />
  );
}
