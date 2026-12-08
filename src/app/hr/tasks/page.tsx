import { BulkTaskGradingView } from "@/components/hr/bulk-task-grading-view";
import {
  TaskDelegationView,
  type AssignedTaskItem,
  type EligibleAssignee,
} from "@/components/hr/task-delegation-view";
import { requireHrModule } from "@/lib/portal-guards";
import type { MembershipRole } from "@/lib/auth-helpers";
import {
  canGradeWorkSubmission,
  canManageWorkItem,
  canTaskHaveVisibleSubmissions,
  canViewWorkSubmission,
  getOperationalCommitteeScope,
  type WorkItemType,
} from "@/lib/permissions";
import {
  DEFAULT_SEASON_SETTINGS,
  normalizeSeasonSettings,
  type SeasonGradingSettings,
  type SeasonTaskSettings,
  type TaskCompletionMode,
} from "@/lib/season-settings";
import { db } from "@/db";
import * as schema from "@/db/schema";
import { and, desc, eq, inArray, isNull, ne, or } from "drizzle-orm";
import {
  deleteTaskAction,
  gradeTaskSubmissionAction,
  hrToggleTaskCompletionAction,
  updateTaskAction,
} from "./actions";

export default async function HrTasksPage() {
  const { profile } = await requireHrModule("tasks");
  let eligibleMembers: EligibleAssignee[] = [];
  let dbCommitteesList: Array<{ id: string; name: string }> = [];
  let assignedToMe: AssignedTaskItem[] = [];
  let gradingWeights: SeasonGradingSettings = DEFAULT_SEASON_SETTINGS.grading;
  let taskDefaults: SeasonTaskSettings = DEFAULT_SEASON_SETTINGS.tasks;

  type BulkTask = {
    id: string;
    title: string;
    description?: string | null;
    dueAt?: string | null;
    workType: WorkItemType;
    completionMode: TaskCompletionMode;
    committeeName: string;
    maxPoints: number;
  };
  type BulkSubmission = {
    submissionId?: string;
    membershipId: string;
    memberName: string;
    effortScore: number | null;
    qualityScore: number | null;
    timelinessScore: number | null;
    totalPoints: number | null;
    notes: string;
    submissionUrl?: string | null;
    submissionText?: string | null;
    submittedAt?: string | null;
    gradedAt?: string | null;
    completed?: boolean;
    canGrade?: boolean;
  };
  const bulkTasks: {
    task: BulkTask;
    submissions: BulkSubmission[];
    readOnly: boolean;
    canManageTask: boolean;
  }[] = [];

  const isCommitteeScoped =
    profile.role === "committee_head" || profile.role === "hr_member";
  const operationalCommitteeId = getOperationalCommitteeScope(profile);
  const isTrackDirector =
    profile.role === "director" && Boolean(profile.managedTrackId);

  try {
    const [activeSeason] = await db
      .select()
      .from(schema.seasons)
      .where(eq(schema.seasons.status, "active"))
      .limit(1);

    if (activeSeason) {
      const seasonId = activeSeason.id;
      const seasonSettings = normalizeSeasonSettings(activeSeason.settingsJson);
      gradingWeights = seasonSettings.grading;
      taskDefaults = seasonSettings.tasks;

      const memberFilter =
        isCommitteeScoped && operationalCommitteeId
          ? and(
              eq(schema.rosterMemberships.seasonId, seasonId),
              eq(schema.rosterMemberships.committeeId, operationalCommitteeId),
              eq(schema.rosterMemberships.isActive, true),
              ne(schema.rosterMemberships.role, "attendee")
            )
          : and(
              eq(schema.rosterMemberships.seasonId, seasonId),
              eq(schema.rosterMemberships.isActive, true),
              ne(schema.rosterMemberships.role, "attendee")
            );

      const shouldSkipTaskQuery = isCommitteeScoped && !operationalCommitteeId;
      const taskFilter =
        isCommitteeScoped && operationalCommitteeId
          ? and(
              eq(schema.tasks.seasonId, seasonId),
              or(
                eq(schema.tasks.committeeId, operationalCommitteeId),
                isNull(schema.tasks.committeeId)
              )
            )
          : eq(schema.tasks.seasonId, seasonId);

      const [dbMembers, dbCommittees, dbMySubmissions, dbTasks] =
        await Promise.all([
          db
            .select({
              id: schema.rosterMemberships.id,
              fullName: schema.persons.fullName,
              email: schema.persons.email,
              phoneNumber: schema.persons.phoneNumber,
              role: schema.rosterMemberships.role,
              committeeId: schema.rosterMemberships.committeeId,
            })
            .from(schema.rosterMemberships)
            .innerJoin(
              schema.persons,
              eq(schema.rosterMemberships.personId, schema.persons.id)
            )
            .where(and(memberFilter, eq(schema.persons.isActive, true))),
          db
            .select()
            .from(schema.committees)
            .where(
              and(
                eq(schema.committees.seasonId, seasonId),
                eq(schema.committees.isActive, true)
              )
            ),
          profile.role === "hr_admin"
            ? db
                .select({
                  taskId: schema.tasks.id,
                  title: schema.tasks.title,
                  description: schema.tasks.description,
                  workType: schema.tasks.workType,
                  completionMode: schema.tasks.completionMode,
                  createdBy: schema.tasks.createdBy,
                  dueAt: schema.tasks.dueAt,
                  maxPoints: schema.tasks.maxPoints,
                  totalPoints: schema.taskSubmissions.totalPoints,
                  effortScore: schema.taskSubmissions.effortScore,
                  qualityScore: schema.taskSubmissions.qualityScore,
                  timelinessScore: schema.taskSubmissions.timelinessScore,
                  notes: schema.taskSubmissions.notes,
                  submittedAt: schema.taskSubmissions.submittedAt,
                  gradedAt: schema.taskSubmissions.gradedAt,
                  submissionUrl: schema.taskSubmissions.submissionUrl,
                  submissionText: schema.taskSubmissions.submissionText,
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
          shouldSkipTaskQuery
            ? Promise.resolve([])
            : db
                .select()
                .from(schema.tasks)
                .where(taskFilter)
                .orderBy(desc(schema.tasks.createdAt)),
        ]);

      const commMap = new Map(dbCommittees.map((c) => [c.id, c.name]));
      const hrCommitteeId =
        dbCommittees.find(
          (c) =>
            c.slug === "human-resources" ||
            c.name.toLowerCase() === "human resources"
        )?.id ?? null;
      const directorTrackCommitteeIds = isTrackDirector
        ? new Set(
            dbCommittees
              .filter((c) => c.trackId === profile.managedTrackId)
              .map((c) => c.id)
          )
        : null;

      dbCommitteesList = isCommitteeScoped
        ? dbCommittees
            .filter(
              (c) =>
                operationalCommitteeId !== null &&
                c.id === operationalCommitteeId
            )
            .map((c) => ({ id: c.id, name: c.name }))
        : directorTrackCommitteeIds
          ? dbCommittees
              .filter((c) => directorTrackCommitteeIds.has(c.id))
              .map((c) => ({ id: c.id, name: c.name }))
          : dbCommittees.map((c) => ({ id: c.id, name: c.name }));

      const scopedMembers =
        isCommitteeScoped && !operationalCommitteeId
          ? []
          : profile.role === "committee_head"
            ? dbMembers.filter((m) => m.role === "member")
            : directorTrackCommitteeIds
            ? dbMembers.filter((m) => {
                const effectiveCommId =
                  m.committeeId ??
                  (m.role === "hr_admin" ? hrCommitteeId : null);
                return (
                  effectiveCommId !== null &&
                  directorTrackCommitteeIds.has(effectiveCommId)
                );
              })
            : dbMembers;

      eligibleMembers = scopedMembers.map((m) => {
        const effectiveCommId =
          m.role === "hr_admin"
            ? (m.committeeId ?? hrCommitteeId)
            : m.committeeId;
        return {
          id: m.id,
          fullName: m.fullName,
          email: m.email,
          phoneNumber: m.phoneNumber ?? null,
          role: m.role,
          committeeId: effectiveCommId,
          committeeName: effectiveCommId
            ? commMap.get(effectiveCommId)
            : m.role === "hr_admin"
              ? "Human Resources"
              : undefined,
        };
      });

      // Resolve creator names & roles for items assigned to current user
      const creatorIds = Array.from(
        new Set(
          dbMySubmissions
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
          creatorMap.set(c.id, { fullName: c.fullName, role: c.role });
        }
      }

      assignedToMe = dbMySubmissions.map((s) => {
        const creator = s.createdBy ? creatorMap.get(s.createdBy) : undefined;
        return {
          id: s.taskId,
          title: s.title,
          description: s.description ?? null,
          workType: s.workType === "task" ? "task" : "assignment",
          completionMode:
            s.completionMode === "hr_only" ? "hr_only" : "self_report",
          assignedByName: creator?.fullName ?? "Leadership",
          assignerRole:
            creator?.role ?? (s.workType === "task" ? "hr_admin" : "director"),
          dueAt: s.dueAt,
          submittedAt: s.submittedAt ? s.submittedAt.toISOString() : null,
          gradedAt: s.gradedAt ? s.gradedAt.toISOString() : null,
          maxPoints: s.maxPoints,
          totalPoints: s.totalPoints,
          effortScore: s.effortScore,
          qualityScore: s.qualityScore,
          timelinessScore: s.timelinessScore,
          notes: s.notes ?? null,
          status:
            s.totalPoints !== null
              ? "completed"
              : s.submittedAt
                ? "in_progress"
                : "not_started",
          submissionUrl: s.submissionUrl,
          submissionText: s.submissionText,
        };
      });

      // Pre-filter tasks strictly by role work-type and committee/track authority before loading submissions
      const actorPermCtx = {
        id: profile.id,
        personId: profile.personId,
        email: profile.email,
        role: profile.role,
        committeeId: profile.committeeId,
        trackedCommitteeId: profile.trackedCommitteeId,
      };
      const roleAuthorizedTasks = dbTasks.filter((t) => {
        const itemWorkType: WorkItemType =
          t.workType === "task" ? "task" : "assignment";
        return canTaskHaveVisibleSubmissions({
          actor: actorPermCtx,
          workType: itemWorkType,
          taskCommitteeId: t.committeeId,
          directorTrackCommitteeIds,
          hrCommitteeId,
        });
      });

      // Load all submissions for visible tasks in a single query (eliminates N+1)
      if (roleAuthorizedTasks.length > 0) {
        const taskById = new Map(roleAuthorizedTasks.map((t) => [t.id, t]));
        const taskIds = roleAuthorizedTasks.map((t) => t.id);
        const allSubs = await db
          .select({
            sub: schema.taskSubmissions,
            member: {
              id: schema.rosterMemberships.id,
              personId: schema.rosterMemberships.personId,
              role: schema.rosterMemberships.role,
              committeeId: schema.rosterMemberships.committeeId,
              fullName: schema.persons.fullName,
            },
          })
          .from(schema.taskSubmissions)
          .innerJoin(
            schema.rosterMemberships,
            eq(schema.taskSubmissions.membershipId, schema.rosterMemberships.id)
          )
          .innerJoin(
            schema.persons,
            eq(schema.rosterMemberships.personId, schema.persons.id)
          )
          .where(inArray(schema.taskSubmissions.taskId, taskIds));

        const subsByTask = new Map<string, BulkSubmission[]>();
        const gradeableByTask = new Map<string, boolean>();
        for (const { sub, member } of allSubs) {
          const parentTask = taskById.get(sub.taskId);
          if (!parentTask) continue;

          const itemWorkType: WorkItemType =
            parentTask.workType === "task" ? "task" : "assignment";
          const submissionCheckInput = {
            actor: actorPermCtx,
            workType: itemWorkType,
            taskCommitteeId: parentTask.committeeId,
            submissionMembershipId: member.id,
            submissionPersonId: member.personId,
            memberRole: member.role as MembershipRole,
            memberCommitteeId: member.committeeId,
            directorTrackCommitteeIds,
            hrCommitteeId,
          };

          if (!canViewWorkSubmission(submissionCheckInput)) {
            continue;
          }

          const rowCanGrade = canGradeWorkSubmission(submissionCheckInput);
          if (rowCanGrade) {
            gradeableByTask.set(sub.taskId, true);
          }

          const list = subsByTask.get(sub.taskId) ?? [];
          list.push({
            submissionId: sub.id,
            membershipId: member.id,
            memberName: member.fullName,
            effortScore: sub.effortScore,
            qualityScore: sub.qualityScore,
            timelinessScore: sub.timelinessScore,
            totalPoints: sub.totalPoints,
            notes: sub.notes ?? "",
            submissionUrl: sub.submissionUrl,
            submissionText: sub.submissionText,
            submittedAt: sub.submittedAt ? sub.submittedAt.toISOString() : null,
            gradedAt: sub.gradedAt ? sub.gradedAt.toISOString() : null,
            completed: sub.gradedAt !== null && (sub.totalPoints ?? 0) > 0,
            canGrade: rowCanGrade,
          });
          subsByTask.set(sub.taskId, list);
        }

        // Only surface assignments/tasks that actually have visible submissions for this actor
        const visibleTasks = roleAuthorizedTasks.filter(
          (t) => (subsByTask.get(t.id)?.length ?? 0) > 0
        );

        const manageActorCtx = {
          id: profile.id,
          email: profile.email ?? "",
          role: profile.role,
          committeeId: operationalCommitteeId,
          trackedCommitteeId: profile.trackedCommitteeId,
        };

        for (const t of visibleTasks) {
          const itemWorkType: WorkItemType =
            t.workType === "task" ? "task" : "assignment";
          const isCreator =
            Boolean(t.createdBy) && t.createdBy === profile.id;
          const baseCanManage =
            profile.role === "master_admin" ||
            (canManageWorkItem(manageActorCtx, itemWorkType, t.committeeId) &&
              (t.committeeId !== null ||
                isCreator ||
                profile.role === "hr_admin" ||
                profile.role === "director"));
          const trackBlocked =
            directorTrackCommitteeIds !== null &&
            ((t.committeeId !== null &&
              !directorTrackCommitteeIds.has(t.committeeId)) ||
              (t.committeeId === null && !isCreator));
          const canManageTask = baseCanManage && !trackBlocked;

          bulkTasks.push({
            task: {
              id: t.id,
              title: t.title,
              description: t.description ?? null,
              dueAt: t.dueAt ? t.dueAt.toISOString() : null,
              workType: itemWorkType,
              completionMode:
                t.completionMode === "hr_only" ? "hr_only" : "self_report",
              committeeName: t.committeeId
                ? commMap.get(t.committeeId) ?? "Committee"
                : "Branch-wide",
              maxPoints: t.maxPoints,
            },
            submissions: subsByTask.get(t.id) ?? [],
            readOnly: !(gradeableByTask.get(t.id) ?? false),
            canManageTask,
          });
        }
      }
    }
  } catch {
    // If DB is offline during build
  }

  return (
    <div className="space-y-10">
      <TaskDelegationView
        currentUserRole={profile.role}
        currentUserId={profile.id}
        currentUserCommitteeId={operationalCommitteeId}
        defaultMaxPoints={gradingWeights.defaultMaxPoints}
        taskDefaults={taskDefaults}
        assignedToMe={assignedToMe}
        eligibleMembers={eligibleMembers}
        committees={dbCommitteesList}
      />

      <div id="grading" className="space-y-4 border-t border-border pt-8">
        <div>
          <h2 className="font-heading text-xl font-bold tracking-tight text-[#002855]">
            Assignments &amp; Tasks ({bulkTasks.length})
          </h2>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Tap any item to review submissions or update completion.
          </p>
        </div>
        {bulkTasks.length === 0 ? (
          <p className="rounded-lg border border-dashed border-border bg-white px-4 py-6 text-center text-xs text-muted-foreground">
            No assignments or tasks in this scope yet.
          </p>
        ) : (
          <div className="space-y-2.5">
            {bulkTasks.map(({ task, submissions, readOnly, canManageTask }) => (
              <BulkTaskGradingView
                key={task.id}
                task={task}
                submissions={submissions}
                gradingWeights={gradingWeights}
                collapsible
                defaultExpanded={false}
                readOnly={readOnly}
                canManageTask={canManageTask}
                onGrade={readOnly ? undefined : gradeTaskSubmissionAction}
                onToggleTask={readOnly ? undefined : hrToggleTaskCompletionAction}
                onUpdateTask={canManageTask ? updateTaskAction : undefined}
                onDeleteTask={canManageTask ? deleteTaskAction : undefined}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
