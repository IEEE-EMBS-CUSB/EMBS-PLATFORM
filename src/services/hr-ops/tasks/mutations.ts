import {
  db,
  withTransaction,
} from "@/db";
import * as schema from "@/db/schema";
import {
  and,
  eq,
  inArray,
  isNotNull,
  ne,
  or,
} from "drizzle-orm";
import type { MembershipRole } from "@/lib/auth-helpers";
import {
  canAssignTask,
  canAssignTaskToRole,
  canCreateWorkType,
  canManageWorkItem,
  canOperateOnAudience,
  getDefaultWorkTypeForRole,
  getOperationalCommitteeScope,
  isAttendeeInstructorContext,
  type OperationalAudience,
  type WorkItemType,
} from "@/lib/permissions";
import {
  upsertScoreLedgerEntry,
} from "@/db/ledger";
import {
  calculateRubricPoints,
  normalizeSeasonSettings,
  type TaskCompletionMode,
} from "@/lib/season-settings";
import { parseTaskDueAt } from "@/lib/format";
import { ensureHrCommitteeForSeason } from "../committees.service";
import {
  formatMonthInCairo,
  getDirectorTrackCommitteeIds,
  resolveActiveSeason,
  sanitizeDbError,
} from "../helpers";
import {
  deduplicateRecipientsByPerson,
  isAttendeeTargetGroup,
  isValidTaskTargetGroup,
  isValidTaskTargetType,
  resolveLedgerPostingScopeForWorkItem,
  resolveLedgerSourceTypeForWorkItem,
  validateTaskGroupPermission,
  type CreateTaskInput,
  type TaskActor,
} from "./helpers";

export async function createTaskAsActor(input: CreateTaskInput, actor: TaskActor) {
  const actorRole = actor.profile.role;
  const isInstructor = isAttendeeInstructorContext(actor.profile);
  const actorCommitteeId = getOperationalCommitteeScope(actor.profile);

  if (
    actorRole !== "master_admin" &&
    actorRole !== "director" &&
    actorRole !== "hr_admin" &&
    actorRole !== "hr_member" &&
    actorRole !== "committee_head" &&
    !isInstructor
  ) {
    return {
      ok: false,
      error:
        "Unauthorized: your role does not have permission to create or assign work items.",
    };
  }

  const workType: WorkItemType =
    input.workType ?? getDefaultWorkTypeForRole(actorRole);

  if (workType !== "assignment" && workType !== "task") {
    return { ok: false, error: "Invalid work item type." };
  }

  if (!canCreateWorkType(actorRole, workType, { isAttendeeInstructor: isInstructor })) {
    const allowedLabel =
      actorRole === "hr_member" ? "tasks" : "assignments";
    return {
      ok: false,
      error: `Unauthorized: your role can only create ${allowedLabel}. Only Master Admin and HR Admin can create both assignments and tasks.`,
    };
  }

  const isCommitteeScopedCreator =
    actorRole === "committee_head" || actorRole === "hr_member" || isInstructor;

  const trimmedTitle = input.title?.trim() ?? "";
  if (!trimmedTitle) {
    return { ok: false, error: "Task title is required." };
  }
  const dueAtDate = parseTaskDueAt(input.dueAt);
  if (!dueAtDate) {
    return { ok: false, error: "A valid due date is required." };
  }
  const maxPoints = input.maxPoints ?? 100;
  if (!Number.isInteger(maxPoints) || maxPoints < 1 || maxPoints > 1000) {
    return { ok: false, error: "Max points must be an integer between 1 and 1000." };
  }

  if (!isValidTaskTargetType(input.targetType)) {
    return { ok: false, error: "Invalid target type." };
  }
  if (input.targetType === "group") {
    if (!input.targetGroup) {
      return { ok: false, error: "Target group type is required." };
    }
    if (!isValidTaskTargetGroup(input.targetGroup)) {
      return { ok: false, error: "Invalid target group." };
    }
  }

  try {
    const seasonRes = await resolveActiveSeason(input.seasonId);
    if (!seasonRes.ok) return { ok: false, error: seasonRes.error };
    const seasonId = seasonRes.season.id;
    const seasonSettings = normalizeSeasonSettings(seasonRes.season.settingsJson);
    const completionMode: TaskCompletionMode =
      workType === "task"
        ? input.completionMode === "hr_only" || input.completionMode === "self_report"
          ? input.completionMode
          : seasonSettings.tasks.defaultCompletionMode
        : "self_report";
    const directorTrackCommitteeIds = await getDirectorTrackCommitteeIds(
      seasonId,
      actorRole,
      actor.profile.managedTrackId
    );
    const [hrCommitteeRow] = await db
      .select({ id: schema.committees.id })
      .from(schema.committees)
      .where(
        and(
          eq(schema.committees.seasonId, seasonId),
          eq(schema.committees.slug, "human-resources")
        )
      )
      .limit(1);
    const hrCommitteeId = hrCommitteeRow?.id ?? null;

    let targetMembershipIds: string[] = [];
    let taskCommitteeId: string | null = null;
    let taskAudience: OperationalAudience =
      input.audience === "attendees" ? "attendees" : "members";

    if (input.targetType === "specific_person") {
      if (!input.assignedToMembershipId) {
        return { ok: false, error: "Specific recipient ID is required." };
      }

      const [member] = await db
        .select({
          id: schema.rosterMemberships.id,
          personId: schema.rosterMemberships.personId,
          email: schema.persons.email,
          role: schema.rosterMemberships.role,
          committeeId: schema.rosterMemberships.committeeId,
        })
        .from(schema.rosterMemberships)
        .innerJoin(
          schema.persons,
          eq(schema.rosterMemberships.personId, schema.persons.id)
        )
        .where(
          and(
            eq(schema.rosterMemberships.id, input.assignedToMembershipId),
            eq(schema.rosterMemberships.seasonId, seasonId),
            eq(schema.rosterMemberships.isActive, true),
            eq(schema.persons.isActive, true)
          )
        )
        .limit(1);

      if (!member) {
        return { ok: false, error: "Target active member not found in active season." };
      }

      taskAudience = member.role === "attendee" ? "attendees" : "members";

      const allowed = canAssignTask(
        {
          id: actor.profile.id,
          email: actor.profile.email ?? "",
          role: actorRole,
          committeeId: actor.profile.committeeId,
          trackedCommitteeId: actor.profile.trackedCommitteeId,
          trackedAudience: actor.profile.trackedAudience,
          instructedCommitteeId: actor.profile.instructedCommitteeId,
        },
        {
          id: member.id,
          email: member.email,
          role: member.role as MembershipRole,
          committeeId: member.committeeId,
        },
        workType
      );

      if (!allowed) {
        return {
          ok: false,
          error:
            actorRole === "hr_admin" && workType === "assignment"
              ? "Unauthorized: HR Admin can only give Assignments to HR committee members."
              : "Unauthorized: your role cannot assign this work item to this recipient.",
        };
      }

      let effectiveMemberCommitteeId = member.committeeId;
      if (member.role === "hr_admin" && !effectiveMemberCommitteeId) {
        const hrComm = await ensureHrCommitteeForSeason(seasonId);
        effectiveMemberCommitteeId = hrComm.id;
      }

      if (
        directorTrackCommitteeIds &&
        (!effectiveMemberCommitteeId ||
          !directorTrackCommitteeIds.has(effectiveMemberCommitteeId))
      ) {
        return {
          ok: false,
          error:
            "Unauthorized: Track Directors can only assign within their assigned committee track.",
        };
      }

      targetMembershipIds = [member.id];
      taskCommitteeId = effectiveMemberCommitteeId;
    } else if (input.targetType === "group") {
      if (!input.targetGroup) {
        return { ok: false, error: "Target group type is required." };
      }

      const groupPerm = validateTaskGroupPermission(
        actorRole,
        workType,
        input.targetGroup,
        {
          isAttendeeInstructor: isInstructor,
          trackedAudience: actor.profile.trackedAudience,
        }
      );
      if (!groupPerm.ok) {
        return { ok: false, error: groupPerm.error };
      }

      taskAudience = isAttendeeTargetGroup(input.targetGroup)
        ? "attendees"
        : "members";

      if (
        !canOperateOnAudience(
          {
            role: actorRole,
            trackedAudience: actor.profile.trackedAudience,
            instructedCommitteeId: actor.profile.instructedCommitteeId,
          },
          taskAudience
        )
      ) {
        return {
          ok: false,
          error: "Unauthorized: you cannot assign work items to this audience.",
        };
      }

      if (input.targetGroup === "committee_attendees") {
        const commId = input.targetCommitteeId || actorCommitteeId;
        if (!commId) {
          return {
            ok: false,
            error: "A committee must be selected for committee-scoped groups.",
          };
        }
        if (isCommitteeScopedCreator && actorCommitteeId !== commId) {
          return {
            ok: false,
            error:
              "Unauthorized: you can only assign items within your assigned committee.",
          };
        }
        if (directorTrackCommitteeIds && !directorTrackCommitteeIds.has(commId)) {
          return {
            ok: false,
            error:
              "Unauthorized: Track Directors can only assign to committees within their assigned track.",
          };
        }

        taskCommitteeId = commId;
        const commAttendees = await db
          .select({
            id: schema.rosterMemberships.id,
            personId: schema.rosterMemberships.personId,
            role: schema.rosterMemberships.role,
          })
          .from(schema.rosterMemberships)
          .innerJoin(
            schema.persons,
            eq(schema.rosterMemberships.personId, schema.persons.id)
          )
          .where(
            and(
              eq(schema.rosterMemberships.seasonId, seasonId),
              eq(schema.rosterMemberships.committeeId, commId),
              eq(schema.rosterMemberships.role, "attendee"),
              eq(schema.rosterMemberships.isActive, true),
              eq(schema.persons.isActive, true)
            )
          );

        targetMembershipIds = deduplicateRecipientsByPerson(
          commAttendees.map((m) => ({
            id: m.id,
            personId: m.personId,
            role: m.role as MembershipRole,
          }))
        );
      } else if (input.targetGroup === "all_attendees") {
        const allAttendees = await db
          .select({
            id: schema.rosterMemberships.id,
            personId: schema.rosterMemberships.personId,
            role: schema.rosterMemberships.role,
            committeeId: schema.rosterMemberships.committeeId,
          })
          .from(schema.rosterMemberships)
          .innerJoin(
            schema.persons,
            eq(schema.rosterMemberships.personId, schema.persons.id)
          )
          .where(
            and(
              eq(schema.rosterMemberships.seasonId, seasonId),
              eq(schema.rosterMemberships.role, "attendee"),
              eq(schema.rosterMemberships.isActive, true),
              eq(schema.persons.isActive, true)
            )
          );
        const scopedAttendees = directorTrackCommitteeIds
          ? allAttendees.filter(
              (m) =>
                m.committeeId !== null &&
                directorTrackCommitteeIds.has(m.committeeId)
            )
          : allAttendees;
        targetMembershipIds = deduplicateRecipientsByPerson(
          scopedAttendees.map((m) => ({
            id: m.id,
            personId: m.personId,
            role: m.role as MembershipRole,
          }))
        );
      } else if (input.targetGroup === "all_hr_members") {
        const hrComm = await ensureHrCommitteeForSeason(seasonId);
        taskCommitteeId = hrComm.id;
        const hrMembers = await db
          .select({
            id: schema.rosterMemberships.id,
            personId: schema.rosterMemberships.personId,
            role: schema.rosterMemberships.role,
          })
          .from(schema.rosterMemberships)
          .innerJoin(
            schema.persons,
            eq(schema.rosterMemberships.personId, schema.persons.id)
          )
          .where(
            and(
              eq(schema.rosterMemberships.seasonId, seasonId),
              eq(schema.rosterMemberships.role, "hr_member"),
              eq(schema.rosterMemberships.isActive, true),
              eq(schema.persons.isActive, true)
            )
          );
        targetMembershipIds = deduplicateRecipientsByPerson(
          hrMembers.map((m) => ({
            id: m.id,
            personId: m.personId,
            role: m.role as MembershipRole,
          }))
        );
      } else if (
        input.targetGroup === "committee_all" ||
        input.targetGroup === "committee_heads" ||
        input.targetGroup === "committee_members"
      ) {
        const commId = input.targetCommitteeId || actorCommitteeId;
        if (!commId) {
          return {
            ok: false,
            error: "A committee must be selected for committee-scoped groups.",
          };
        }

        if (isCommitteeScopedCreator && actorCommitteeId !== commId) {
          return {
            ok: false,
            error:
              "Unauthorized: you can only assign items within your own committee.",
          };
        }

        if (directorTrackCommitteeIds && !directorTrackCommitteeIds.has(commId)) {
          return {
            ok: false,
            error:
              "Unauthorized: Track Directors can only assign to committees within their assigned track.",
          };
        }

        taskCommitteeId = commId;
        const isHrTargetCommittee =
          hrCommitteeId !== null && commId === hrCommitteeId;

        const commMembers = await db
          .select({
            id: schema.rosterMemberships.id,
            personId: schema.rosterMemberships.personId,
            role: schema.rosterMemberships.role,
          })
          .from(schema.rosterMemberships)
          .innerJoin(
            schema.persons,
            eq(schema.rosterMemberships.personId, schema.persons.id)
          )
          .where(
            and(
              eq(schema.rosterMemberships.seasonId, seasonId),
              isHrTargetCommittee
                ? or(
                    eq(schema.rosterMemberships.committeeId, commId),
                    eq(schema.rosterMemberships.role, "hr_admin")
                  )
                : eq(schema.rosterMemberships.committeeId, commId),
              eq(schema.rosterMemberships.isActive, true),
              eq(schema.persons.isActive, true),
              ne(schema.rosterMemberships.role, "attendee")
            )
          );

        const filteredComm = (
          input.targetGroup === "committee_heads"
            ? commMembers.filter(
                (m) =>
                  m.role === "committee_head" ||
                  (isHrTargetCommittee && m.role === "hr_admin")
              )
            : input.targetGroup === "committee_members"
              ? commMembers.filter(
                  (m) =>
                    m.role === "member" ||
                    (isHrTargetCommittee && m.role === "hr_member")
                )
              : commMembers
        ).filter((m) =>
          canAssignTaskToRole(actorRole, m.role as MembershipRole, workType)
        );

        targetMembershipIds = deduplicateRecipientsByPerson(
          filteredComm.map((m) => ({
            id: m.id,
            personId: m.personId,
            role: m.role as MembershipRole,
          }))
        );
      } else if (input.targetGroup === "everyone") {
        const allMembers = await db
          .select({
            id: schema.rosterMemberships.id,
            personId: schema.rosterMemberships.personId,
            role: schema.rosterMemberships.role,
            committeeId: schema.rosterMemberships.committeeId,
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
              inArray(schema.rosterMemberships.role, [
                "committee_head",
                "hr_admin",
                "hr_member",
                "member",
              ])
            )
          );
        const scopedAll = allMembers.filter((m) => {
          if (!canAssignTaskToRole(actorRole, m.role as MembershipRole, workType)) {
            return false;
          }
          if (!directorTrackCommitteeIds) return true;
          const effectiveCommId =
            m.committeeId ?? (m.role === "hr_admin" ? hrCommitteeId : null);
          return (
            effectiveCommId !== null &&
            directorTrackCommitteeIds.has(effectiveCommId)
          );
        });
        targetMembershipIds = deduplicateRecipientsByPerson(
          scopedAll.map((m) => ({
            id: m.id,
            personId: m.personId,
            role: m.role as MembershipRole,
          }))
        );
      } else if (input.targetGroup === "all_heads") {
        const allHeads = await db
          .select({
            id: schema.rosterMemberships.id,
            personId: schema.rosterMemberships.personId,
            role: schema.rosterMemberships.role,
            committeeId: schema.rosterMemberships.committeeId,
          })
          .from(schema.rosterMemberships)
          .innerJoin(
            schema.persons,
            eq(schema.rosterMemberships.personId, schema.persons.id)
          )
          .where(
            and(
              eq(schema.rosterMemberships.seasonId, seasonId),
              inArray(schema.rosterMemberships.role, [
                "committee_head",
                "hr_admin",
              ]),
              eq(schema.rosterMemberships.isActive, true),
              eq(schema.persons.isActive, true)
            )
          );
        const scopedHeads = allHeads.filter((h) => {
          if (!canAssignTaskToRole(actorRole, h.role as MembershipRole, workType)) {
            return false;
          }
          if (!directorTrackCommitteeIds) return true;
          const effectiveCommId =
            h.committeeId ?? (h.role === "hr_admin" ? hrCommitteeId : null);
          return (
            effectiveCommId !== null &&
            directorTrackCommitteeIds.has(effectiveCommId)
          );
        });
        targetMembershipIds = deduplicateRecipientsByPerson(
          scopedHeads.map((m) => ({
            id: m.id,
            personId: m.personId,
            role: m.role as MembershipRole,
          }))
        );
      } else if (input.targetGroup === "all_members") {
        const allRegular = await db
          .select({
            id: schema.rosterMemberships.id,
            personId: schema.rosterMemberships.personId,
            role: schema.rosterMemberships.role,
            committeeId: schema.rosterMemberships.committeeId,
          })
          .from(schema.rosterMemberships)
          .innerJoin(
            schema.persons,
            eq(schema.rosterMemberships.personId, schema.persons.id)
          )
          .where(
            and(
              eq(schema.rosterMemberships.seasonId, seasonId),
              eq(schema.rosterMemberships.role, "member"),
              eq(schema.rosterMemberships.isActive, true),
              eq(schema.persons.isActive, true)
            )
          );
        const scopedRegular = directorTrackCommitteeIds
          ? allRegular.filter(
              (m) =>
                m.committeeId !== null &&
                directorTrackCommitteeIds.has(m.committeeId)
            )
          : allRegular;
        targetMembershipIds = deduplicateRecipientsByPerson(
          scopedRegular.map((m) => ({
            id: m.id,
            personId: m.personId,
            role: m.role as MembershipRole,
          }))
        );
      }
    }

    if (targetMembershipIds.length === 0) {
      return {
        ok: false,
        error: "No eligible recipients found for this task assignment.",
      };
    }

    const UUID_RE =
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    let resolvedCreatedBy: string | null = null;
    if (actor.profile.id && UUID_RE.test(actor.profile.id)) {
      const [creatorRow] = await db
        .select({ id: schema.rosterMemberships.id })
        .from(schema.rosterMemberships)
        .where(eq(schema.rosterMemberships.id, actor.profile.id))
        .limit(1);
      if (creatorRow) {
        resolvedCreatedBy = creatorRow.id;
      }
    }

    const task = await withTransaction(async (tx) => {
      const [insertedTask] = await tx
        .insert(schema.tasks)
        .values({
          seasonId,
          committeeId: taskCommitteeId,
          audience: taskAudience,
          title: trimmedTitle,
          description: input.description?.trim() || null,
          dueAt: dueAtDate,
          maxPoints,
          workType,
          completionMode,
          targetType: input.targetType,
          targetGroup:
            input.targetType === "group" ? (input.targetGroup ?? null) : null,
          createdBy: resolvedCreatedBy,
        })
        .returning();

      const submissions = targetMembershipIds.map((mId) => ({
        taskId: insertedTask.id,
        membershipId: mId,
      }));

      await tx.insert(schema.taskSubmissions).values(submissions);
      return insertedTask;
    });

    return {
      ok: true,
      taskId: task.id,
      assignedCount: targetMembershipIds.length,
    };
  } catch (err: unknown) {
    return {
      ok: false,
      error: sanitizeDbError(err, "Failed to create and assign task."),
    };
  }
}

export interface UpdateTaskInput {
  taskId: string;
  title: string;
  description?: string | null;
  dueAt: string;
  maxPoints: number;
}

export async function updateTaskAsActor(
  input: UpdateTaskInput,
  actor: TaskActor
): Promise<{ ok: boolean; error?: string }> {
  const trimmedTitle = input.title?.trim() ?? "";
  if (!trimmedTitle) {
    return { ok: false, error: "Title is required." };
  }
  const dueAtDate = parseTaskDueAt(input.dueAt);
  if (!dueAtDate) {
    return { ok: false, error: "Please provide a valid deadline date." };
  }
  if (
    !Number.isInteger(input.maxPoints) ||
    input.maxPoints < 1 ||
    input.maxPoints > 1000
  ) {
    return { ok: false, error: "Max points must be an integer between 1 and 1000." };
  }

  try {
    const [task] = await db
      .select()
      .from(schema.tasks)
      .where(eq(schema.tasks.id, input.taskId))
      .limit(1);
    if (!task) return { ok: false, error: "Task or assignment not found." };

    const seasonRes = await resolveActiveSeason(task.seasonId);
    if (!seasonRes.ok) return { ok: false, error: seasonRes.error };

    const workType: WorkItemType =
      task.workType === "task" ? "task" : "assignment";

    let hrCommitteeId: string | null = null;
    if (actor.profile.role === "hr_admin") {
      hrCommitteeId = (await ensureHrCommitteeForSeason(seasonRes.season.id)).id;
    }
    const effectiveActor = {
      id: actor.profile.id,
      email: actor.profile.email ?? "",
      role: actor.profile.role,
      committeeId:
        actor.profile.role === "hr_admin" && !actor.profile.committeeId
          ? hrCommitteeId
          : actor.profile.committeeId,
      trackedCommitteeId: actor.profile.trackedCommitteeId,
      trackedAudience: actor.profile.trackedAudience,
      instructedCommitteeId: actor.profile.instructedCommitteeId,
    };

    const isCreator = Boolean(task.createdBy) && task.createdBy === actor.profile.id;
    const canManage =
      actor.profile.role === "master_admin" ||
      (canManageWorkItem(effectiveActor, workType, task.committeeId, task.audience) &&
        (task.committeeId !== null || isCreator || actor.profile.role === "hr_admin" || actor.profile.role === "director"));

    if (!canManage) {
      return {
        ok: false,
        error: "Unauthorized: you cannot edit this task or assignment.",
      };
    }

    const directorTrackCommitteeIds = await getDirectorTrackCommitteeIds(
      seasonRes.season.id,
      actor.profile.role,
      actor.profile.managedTrackId
    );
    if (
      directorTrackCommitteeIds &&
      ((task.committeeId && !directorTrackCommitteeIds.has(task.committeeId)) ||
        (!task.committeeId && !isCreator))
    ) {
      return {
        ok: false,
        error: "Unauthorized: Track Directors can only edit items in their track.",
      };
    }

    const trimmedDesc = input.description?.trim() || null;
    const maxPointsChanged = task.maxPoints !== input.maxPoints;
    const oldDueTime = task.dueAt ? task.dueAt.getTime() : null;
    const dueAtChanged = oldDueTime !== dueAtDate.getTime();
    const titleChanged = task.title !== trimmedTitle;
    const seasonSettings = normalizeSeasonSettings(seasonRes.season.settingsJson);
    const monthKey = formatMonthInCairo(dueAtDate);
    const sourceType = resolveLedgerSourceTypeForWorkItem(task.workType);
    const scope = resolveLedgerPostingScopeForWorkItem(task.committeeId);
    const workLabel = task.workType === "task" ? "Task" : "Assignment";

    await withTransaction(async (tx) => {
      await tx
        .update(schema.tasks)
        .set({
          title: trimmedTitle,
          description: trimmedDesc,
          dueAt: dueAtDate,
          maxPoints: input.maxPoints,
        })
        .where(eq(schema.tasks.id, task.id));

      if (maxPointsChanged || dueAtChanged || titleChanged) {
        const gradedSubs = await tx
          .select({
            sub: schema.taskSubmissions,
            memberRole: schema.rosterMemberships.role,
          })
          .from(schema.taskSubmissions)
          .innerJoin(
            schema.rosterMemberships,
            eq(schema.taskSubmissions.membershipId, schema.rosterMemberships.id)
          )
          .where(
            and(
              eq(schema.taskSubmissions.taskId, task.id),
              isNotNull(schema.taskSubmissions.gradedAt)
            )
          );

        for (const { sub } of gradedSubs) {
          let nextPoints = sub.totalPoints;
          if (maxPointsChanged) {
            if (task.workType === "task") {
              if (sub.totalPoints !== null && sub.totalPoints > 0) {
                nextPoints = input.maxPoints;
              }
            } else if (
              sub.effortScore !== null &&
              sub.qualityScore !== null &&
              sub.timelinessScore !== null
            ) {
              nextPoints = calculateRubricPoints({
                effortScore: sub.effortScore,
                qualityScore: sub.qualityScore,
                timelinessScore: sub.timelinessScore,
                maxPoints: input.maxPoints,
                grading: seasonSettings.grading,
              });
            }

            if (nextPoints !== sub.totalPoints) {
              await tx
                .update(schema.taskSubmissions)
                .set({ totalPoints: nextPoints })
                .where(eq(schema.taskSubmissions.id, sub.id));
            }
          }

          if (nextPoints !== null && nextPoints > 0) {
            await upsertScoreLedgerEntry(tx, {
              seasonId: task.seasonId,
              membershipId: sub.membershipId,
              month: monthKey,
              sourceType,
              sourceId: sub.id,
              postingScope: scope.postingScope,
              committeeId: scope.committeeId,
              points: nextPoints,
              reason: `${workLabel}: ${trimmedTitle}`,
              createdBy: actor.profile.id,
            });
          }
        }
      }
    });

    return { ok: true };
  } catch (err: unknown) {
    return {
      ok: false,
      error: sanitizeDbError(err, "Failed to update task."),
    };
  }
}

export async function deleteTaskAsActor(
  taskId: string,
  actor: TaskActor
): Promise<{ ok: boolean; error?: string }> {
  try {
    const [task] = await db
      .select()
      .from(schema.tasks)
      .where(eq(schema.tasks.id, taskId))
      .limit(1);
    if (!task) return { ok: false, error: "Task or assignment not found." };

    const seasonRes = await resolveActiveSeason(task.seasonId);
    if (!seasonRes.ok) return { ok: false, error: seasonRes.error };

    const workType: WorkItemType =
      task.workType === "task" ? "task" : "assignment";

    let hrCommitteeId: string | null = null;
    if (actor.profile.role === "hr_admin") {
      hrCommitteeId = (await ensureHrCommitteeForSeason(seasonRes.season.id)).id;
    }
    const effectiveActor = {
      id: actor.profile.id,
      email: actor.profile.email ?? "",
      role: actor.profile.role,
      committeeId:
        actor.profile.role === "hr_admin" && !actor.profile.committeeId
          ? hrCommitteeId
          : actor.profile.committeeId,
      trackedCommitteeId: actor.profile.trackedCommitteeId,
      trackedAudience: actor.profile.trackedAudience,
      instructedCommitteeId: actor.profile.instructedCommitteeId,
    };

    const isCreator = Boolean(task.createdBy) && task.createdBy === actor.profile.id;
    const canManage =
      actor.profile.role === "master_admin" ||
      (canManageWorkItem(effectiveActor, workType, task.committeeId, task.audience) &&
        (task.committeeId !== null || isCreator || actor.profile.role === "hr_admin" || actor.profile.role === "director"));

    if (!canManage) {
      return {
        ok: false,
        error: "Unauthorized: you cannot delete this task or assignment.",
      };
    }

    const directorTrackCommitteeIds = await getDirectorTrackCommitteeIds(
      seasonRes.season.id,
      actor.profile.role,
      actor.profile.managedTrackId
    );
    if (
      directorTrackCommitteeIds &&
      ((task.committeeId && !directorTrackCommitteeIds.has(task.committeeId)) ||
        (!task.committeeId && !isCreator))
    ) {
      return {
        ok: false,
        error: "Unauthorized: Track Directors can only delete items in their track.",
      };
    }

    const subs = await db
      .select({
        id: schema.taskSubmissions.id,
      })
      .from(schema.taskSubmissions)
      .where(eq(schema.taskSubmissions.taskId, task.id));

    await withTransaction(async (tx) => {
      if (subs.length > 0) {
        const subIds = subs.map((s) => s.id);
        await tx
          .delete(schema.scoreLedger)
          .where(
            and(
              inArray(schema.scoreLedger.sourceType, ["task", "assignment"]),
              inArray(schema.scoreLedger.sourceId, subIds)
            )
          );
      }

      await tx.delete(schema.tasks).where(eq(schema.tasks.id, task.id));
    });

    return { ok: true };
  } catch (err: unknown) {
    return {
      ok: false,
      error: sanitizeDbError(err, "Failed to delete task."),
    };
  }
}

