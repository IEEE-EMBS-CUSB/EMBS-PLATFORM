import { db, withTransaction } from "@/db";
import * as schema from "@/db/schema";
import { and, eq, inArray, isNotNull, ne, or } from "drizzle-orm";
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
  resolveWorkScopeCommitteeId,
  type OperationalAudience,
  type WorkItemType,
} from "@/lib/permissions";
import {
  upsertScoreLedgerEntry,
  type LedgerPostingScope,
} from "@/db/ledger";
import {
  calculateRubricPoints,
  normalizeSeasonSettings,
  type TaskCompletionMode,
} from "@/lib/season-settings";
import { parseTaskDueAt } from "@/lib/format";
import { ensureHrCommitteeForSeason } from "./committees.service";
import {
  formatMonthInCairo,
  getDirectorTrackCommitteeIds,
  isSamePersonOrMembership,
  isValidHttpUrl,
  resolveActiveSeason,
  sanitizeDbError,
} from "./helpers";

export const TASK_TARGET_TYPES = ["group", "specific_person"] as const;
export type TaskTargetType = (typeof TASK_TARGET_TYPES)[number];

export const TASK_TARGET_GROUPS = [
  "everyone",
  "all_heads",
  "all_members",
  "all_hr_members",
  "committee_all",
  "committee_heads",
  "committee_members",
  "all_attendees",
  "committee_attendees",
] as const;
export type TaskTargetGroup = (typeof TASK_TARGET_GROUPS)[number];

export function isAttendeeTargetGroup(group?: string | null): boolean {
  return group === "all_attendees" || group === "committee_attendees";
}

const VALID_TASK_TARGET_TYPES = new Set<string>(TASK_TARGET_TYPES);
const VALID_TASK_TARGET_GROUPS = new Set<string>(TASK_TARGET_GROUPS);

export function isValidTaskTargetType(value: unknown): value is TaskTargetType {
  return typeof value === "string" && VALID_TASK_TARGET_TYPES.has(value);
}

export function isValidTaskTargetGroup(value: unknown): value is TaskTargetGroup {
  return typeof value === "string" && VALID_TASK_TARGET_GROUPS.has(value);
}

export interface CreateTaskInput {
  title: string;
  description?: string;
  dueAt: string;
  maxPoints?: number;
  workType?: WorkItemType;
  audience?: OperationalAudience;
  completionMode?: TaskCompletionMode;
  targetType: TaskTargetType;
  assignedToMembershipId?: string;
  targetGroup?: TaskTargetGroup;
  targetCommitteeId?: string | null;
  seasonId?: string;
}

/**
 * Pure check for whether a member is allowed to self-check a work item on their portal.
 * Only tasks explicitly configured with `completionMode === "self_report"` are self-checkable.
 */
export function isTaskSelfReportable(task: {
  workType: string;
  completionMode?: string | null;
}): boolean {
  if (task.workType !== "task") return false;
  return (task.completionMode ?? "self_report") === "self_report";
}

/**
 * Pure role + workType + group-target policy validation for task/assignment broadcasting.
 */
export function validateTaskGroupPermission(
  actorRole: MembershipRole,
  workType: WorkItemType,
  targetGroup: TaskTargetGroup,
  options?: {
    isAttendeeInstructor?: boolean;
    trackedAudience?: OperationalAudience | null;
  }
): { ok: true } | { ok: false; error: string } {
  if (!isValidTaskTargetGroup(targetGroup)) {
    return { ok: false, error: "Invalid target group." };
  }

  if (!canCreateWorkType(actorRole, workType, options)) {
    const allowedLabel = actorRole === "hr_member" ? "tasks" : "assignments";
    return {
      ok: false,
      error: `Unauthorized: your role can only create ${allowedLabel}.`,
    };
  }

  if (actorRole === "master_admin") {
    return { ok: true };
  }

  if (actorRole === "director") {
    if (targetGroup === "all_hr_members") {
      return {
        ok: false,
        error: "Unauthorized: Directors cannot broadcast directly to all HR members.",
      };
    }
    return { ok: true };
  }

  if (actorRole === "hr_admin") {
    if (workType === "assignment") {
      if (targetGroup !== "all_hr_members") {
        return {
          ok: false,
          error:
            "Unauthorized: HR Admin can only issue Assignments to their own committee (Human Resources).",
        };
      }
      return { ok: true };
    }
    // HR Admin can issue Tasks to everyone, including heads-only and attendee groups
    return { ok: true };
  }

  if (actorRole === "committee_head") {
    if (
      targetGroup !== "committee_members" &&
      targetGroup !== "committee_attendees"
    ) {
      return {
        ok: false,
        error:
          "Unauthorized: Committee Heads can only assign group items to members or attendees of their committee.",
      };
    }
    return { ok: true };
  }

  if (actorRole === "hr_member") {
    const expectedGroup =
      (options?.trackedAudience ?? "members") === "attendees"
        ? "committee_attendees"
        : "committee_members";
    if (targetGroup !== expectedGroup) {
      return {
        ok: false,
        error:
          "Unauthorized: you can only assign group items matching your assigned committee and audience.",
      };
    }
    return { ok: true };
  }

  if (actorRole === "member" && options?.isAttendeeInstructor) {
    if (targetGroup !== "committee_attendees") {
      return {
        ok: false,
        error:
          "Unauthorized: Workshop Instructors can only assign group items to attendees of their assigned committee.",
      };
    }
    return { ok: true };
  }

  return { ok: false, error: "Unauthorized." };
}

export interface TaskActor {
  profile: {
    id: string;
    personId?: string | null;
    role: MembershipRole;
    committeeId: string | null;
    trackedCommitteeId?: string | null;
    trackedAudience?: OperationalAudience | null;
    instructedCommitteeId?: string | null;
    managedTrackId?: string | null;
    email?: string;
    fullName?: string;
  };
}

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function resolveActorPersonId(actor: TaskActor): Promise<string | null> {
  if (actor.profile.personId) return actor.profile.personId;
  if (!actor.profile.id || !UUID_PATTERN.test(actor.profile.id)) return null;
  const [row] = await db
    .select({ personId: schema.rosterMemberships.personId })
    .from(schema.rosterMemberships)
    .where(eq(schema.rosterMemberships.id, actor.profile.id))
    .limit(1);
  return row?.personId ?? null;
}

const BROADCAST_ROLE_PRIORITY: Record<MembershipRole, number> = {
  committee_head: 1,
  hr_member: 2,
  member: 3,
  director: 4,
  hr_admin: 5,
  master_admin: 6,
  attendee: 7,
};

/**
 * Deduplicates global broadcast recipients by personId so a multi-hat member
 * receives and earns a global work item at most once.
 */
export function deduplicateRecipientsByPerson(
  memberships: readonly {
    id: string;
    personId: string;
    role: MembershipRole;
  }[]
): string[] {
  const bestByPerson = new Map<
    string,
    { id: string; personId: string; role: MembershipRole }
  >();

  for (const m of memberships) {
    const existing = bestByPerson.get(m.personId);
    if (!existing) {
      bestByPerson.set(m.personId, m);
      continue;
    }
    const curRank = BROADCAST_ROLE_PRIORITY[m.role] ?? 99;
    const prevRank = BROADCAST_ROLE_PRIORITY[existing.role] ?? 99;
    if (
      curRank < prevRank ||
      (curRank === prevRank && m.id.localeCompare(existing.id) < 0)
    ) {
      bestByPerson.set(m.personId, m);
    }
  }

  return Array.from(bestByPerson.values()).map((m) => m.id);
}

export function resolveLedgerSourceTypeForWorkItem(
  workType: string
): "task" | "assignment" {
  return workType === "task" ? "task" : "assignment";
}

export function resolveLedgerPostingScopeForWorkItem(
  taskCommitteeId: string | null
): { postingScope: LedgerPostingScope; committeeId: string | null } {
  return taskCommitteeId
    ? { postingScope: "committee", committeeId: taskCommitteeId }
    : { postingScope: "open", committeeId: null };
}

export function validateDeliverableSubmission(input: {
  workType: string;
  submissionText?: string;
  submissionUrl?: string;
}):
  | { ok: true; url: string; text: string | null }
  | { ok: false; error: string } {
  if (input.workType === "task") {
    return {
      ok: false,
      error:
        "Tasks are completed directly by checking them off rather than submitting a link.",
    };
  }

  const url = input.submissionUrl?.trim() || null;
  const text = input.submissionText?.trim() || null;

  if (!url || !isValidHttpUrl(url)) {
    return {
      ok: false,
      error:
        "Assignments require a valid http:// or https:// deliverable link.",
    };
  }

  return { ok: true, url, text };
}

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

export async function gradeTaskSubmissionAsActor(
  input: {
    submissionId: string;
    effortScore: number;
    qualityScore: number;
    timelinessScore: number;
    notes?: string;
  },
  actor: TaskActor
) {
  const scores = [input.effortScore, input.qualityScore, input.timelinessScore];
  if (scores.some((s) => !Number.isInteger(s) || s < 0 || s > 5)) {
    return {
      ok: false,
      error: "Effort, quality, and timeliness scores must be integers between 0 and 5.",
    };
  }

  try {
    const [submission] = await db
      .select()
      .from(schema.taskSubmissions)
      .where(eq(schema.taskSubmissions.id, input.submissionId))
      .limit(1);
    if (!submission) return { ok: false, error: "Submission not found." };

    const [task] = await db
      .select()
      .from(schema.tasks)
      .where(eq(schema.tasks.id, submission.taskId))
      .limit(1);
    if (!task) return { ok: false, error: "Task not found." };
    if (task.workType === "task") {
      return {
        ok: false,
        error:
          "Tasks are completed via checklist rather than rubric grading.",
      };
    }

    const seasonRes = await resolveActiveSeason(task.seasonId);
    if (!seasonRes.ok) return { ok: false, error: seasonRes.error };

    const [member] = await db
      .select()
      .from(schema.rosterMemberships)
      .where(eq(schema.rosterMemberships.id, submission.membershipId))
      .limit(1);
    if (!member) return { ok: false, error: "Assignee record not found." };
    const taskAudience: OperationalAudience =
      task.audience === "attendees" || member.role === "attendee"
        ? "attendees"
        : "members";
    if (
      actor.profile.role === "hr_member" &&
      member.role !==
        ((actor.profile.trackedAudience ?? "members") === "attendees"
          ? "attendee"
          : "member")
    ) {
      return {
        ok: false,
        error:
          member.role === "committee_head"
            ? "Unauthorized: HR members cannot verify or change points for a Committee Head."
            : "Unauthorized: HR members cannot verify or change points outside their assigned audience.",
      };
    }

    const actorPersonId = await resolveActorPersonId(actor);
    if (
      isSamePersonOrMembership(
        { id: actor.profile.id, personId: actorPersonId },
        member
      )
    ) {
      return {
        ok: false,
        error: "You cannot grade your own assignment submission.",
      };
    }

    const hrCommitteeId =
      (!task.committeeId && !member.committeeId && member.role === "hr_admin") ||
      (actor.profile.role === "hr_admin" && !actor.profile.committeeId)
        ? (await ensureHrCommitteeForSeason(task.seasonId)).id
        : null;
    const scopeCommitteeId = resolveWorkScopeCommitteeId({
      taskCommitteeId: task.committeeId,
      memberCommitteeId: member.committeeId,
      memberRole: member.role as MembershipRole,
      hrCommitteeId,
    });
    const effectiveActorCommitteeId =
      actor.profile.role === "hr_admin" && !actor.profile.committeeId
        ? hrCommitteeId
        : actor.profile.committeeId;
    const permCtx = {
      id: actor.profile.id,
      email: actor.profile.email ?? "",
      role: actor.profile.role,
      committeeId: effectiveActorCommitteeId,
      trackedCommitteeId: actor.profile.trackedCommitteeId,
      trackedAudience: actor.profile.trackedAudience,
      instructedCommitteeId: actor.profile.instructedCommitteeId,
    };
    if (!canManageWorkItem(permCtx, "assignment", scopeCommitteeId, taskAudience)) {
      return {
        ok: false,
        error:
          actor.profile.role === "hr_admin"
            ? "Unauthorized: HR Admin can only grade Assignments for the HR committee."
            : "Unauthorized: you can only grade assignments for your assigned scope.",
      };
    }

    const directorTrackCommitteeIds = await getDirectorTrackCommitteeIds(
      task.seasonId,
      actor.profile.role,
      actor.profile.managedTrackId
    );
    if (
      directorTrackCommitteeIds &&
      (!scopeCommitteeId || !directorTrackCommitteeIds.has(scopeCommitteeId))
    ) {
      return {
        ok: false,
        error:
          "Unauthorized: Track Directors can only grade deliverables within their assigned track.",
      };
    }

    const monthKey = formatMonthInCairo(
      task.dueAt ?? submission.gradedAt ?? new Date()
    );

    const seasonSettings = normalizeSeasonSettings(seasonRes.season.settingsJson);
    const totalPoints = calculateRubricPoints({
      effortScore: input.effortScore,
      qualityScore: input.qualityScore,
      timelinessScore: input.timelinessScore,
      maxPoints: task.maxPoints,
      grading: seasonSettings.grading,
    });

    await withTransaction(async (tx) => {
      await tx
        .update(schema.taskSubmissions)
        .set({
          effortScore: input.effortScore,
          qualityScore: input.qualityScore,
          timelinessScore: input.timelinessScore,
          totalPoints,
          notes: input.notes?.trim() || null,
          gradedBy: actor.profile.id,
          gradedAt: submission.gradedAt ?? new Date(),
        })
        .where(eq(schema.taskSubmissions.id, input.submissionId));

      const workLabel = task.workType === "task" ? "Task" : "Assignment";
      const sourceType = resolveLedgerSourceTypeForWorkItem(task.workType);
      const scope = resolveLedgerPostingScopeForWorkItem(task.committeeId);
      await upsertScoreLedgerEntry(tx, {
        seasonId: task.seasonId,
        membershipId: submission.membershipId,
        month: monthKey,
        sourceType,
        sourceId: submission.id,
        postingScope: scope.postingScope,
        committeeId: scope.committeeId,
        points: totalPoints,
        reason: `${workLabel}: ${task.title}`,
        createdBy: actor.profile.id,
      });
    });

    return { ok: true, totalPoints };
  } catch (err: unknown) {
    return {
      ok: false,
      error: sanitizeDbError(err, "Failed to save grade."),
    };
  }
}

export async function toggleTaskCompletionAsActor(
  input: { submissionId: string; completed: boolean },
  actor: TaskActor
) {
  try {
    const [submission] = await db
      .select()
      .from(schema.taskSubmissions)
      .where(eq(schema.taskSubmissions.id, input.submissionId))
      .limit(1);
    if (!submission) return { ok: false, error: "Submission not found." };

    const [task] = await db
      .select()
      .from(schema.tasks)
      .where(eq(schema.tasks.id, submission.taskId))
      .limit(1);
    if (!task) return { ok: false, error: "Task not found." };

    if (task.workType !== "task") {
      return {
        ok: false,
        error:
          "Assignments must be graded with the rubric rather than checked off.",
      };
    }

    const seasonRes = await resolveActiveSeason(task.seasonId);
    if (!seasonRes.ok) return { ok: false, error: seasonRes.error };

    const [member] = await db
      .select()
      .from(schema.rosterMemberships)
      .where(eq(schema.rosterMemberships.id, submission.membershipId))
      .limit(1);
    if (!member) return { ok: false, error: "Assignee record not found." };
    const taskAudience: OperationalAudience =
      task.audience === "attendees" || member.role === "attendee"
        ? "attendees"
        : "members";
    if (
      actor.profile.role === "hr_member" &&
      member.role !==
        ((actor.profile.trackedAudience ?? "members") === "attendees"
          ? "attendee"
          : "member")
    ) {
      return {
        ok: false,
        error:
          member.role === "committee_head"
            ? "Unauthorized: HR members cannot verify or change points for a Committee Head."
            : "Unauthorized: HR members cannot verify or change points outside their assigned audience.",
      };
    }

    const actorPersonId = await resolveActorPersonId(actor);
    if (
      task.completionMode === "hr_only" &&
      isSamePersonOrMembership(
        { id: actor.profile.id, personId: actorPersonId },
        member
      )
    ) {
      return {
        ok: false,
        error: "You cannot verify your own HR-only task.",
      };
    }

    const hrCommitteeId =
      !task.committeeId && !member.committeeId && member.role === "hr_admin"
        ? (await ensureHrCommitteeForSeason(task.seasonId)).id
        : null;
    const scopeCommitteeId = resolveWorkScopeCommitteeId({
      taskCommitteeId: task.committeeId,
      memberCommitteeId: member.committeeId,
      memberRole: member.role as MembershipRole,
      hrCommitteeId,
    });
    const permCtx = {
      id: actor.profile.id,
      email: actor.profile.email ?? "",
      role: actor.profile.role,
      committeeId: actor.profile.committeeId,
      trackedCommitteeId: actor.profile.trackedCommitteeId,
      trackedAudience: actor.profile.trackedAudience,
      instructedCommitteeId: actor.profile.instructedCommitteeId,
    };
    if (!canManageWorkItem(permCtx, "task", scopeCommitteeId, taskAudience)) {
      return {
        ok: false,
        error:
          actor.profile.role === "director"
            ? "Unauthorized: tasks remain HR's responsibility and cannot be graded or checked off by Directors."
            : "Unauthorized: you can only manage HR tasks for your assigned scope.",
      };
    }

    const directorTrackCommitteeIds = await getDirectorTrackCommitteeIds(
      task.seasonId,
      actor.profile.role,
      actor.profile.managedTrackId
    );
    if (
      directorTrackCommitteeIds &&
      (!scopeCommitteeId || !directorTrackCommitteeIds.has(scopeCommitteeId))
    ) {
      return {
        ok: false,
        error:
          "Unauthorized: Track Directors can only manage deliverables within their assigned track.",
      };
    }

    const monthKey = formatMonthInCairo(
      task.dueAt ?? submission.gradedAt ?? new Date()
    );

    const now = new Date();
    const totalPoints = input.completed ? task.maxPoints : 0;

    await withTransaction(async (tx) => {
      await tx
        .update(schema.taskSubmissions)
        .set({
          submittedAt: input.completed ? submission.submittedAt ?? now : null,
          gradedAt: input.completed ? submission.gradedAt ?? now : null,
          gradedBy: input.completed ? actor.profile.id : null,
          totalPoints: input.completed ? task.maxPoints : null,
        })
        .where(eq(schema.taskSubmissions.id, submission.id));

      const scope = resolveLedgerPostingScopeForWorkItem(task.committeeId);
      await upsertScoreLedgerEntry(tx, {
        seasonId: task.seasonId,
        membershipId: submission.membershipId,
        month: monthKey,
        sourceType: "task",
        sourceId: submission.id,
        postingScope: scope.postingScope,
        committeeId: scope.committeeId,
        points: totalPoints,
        reason: input.completed
          ? `Task: ${task.title}`
          : `Task unchecked: ${task.title}`,
        createdBy: actor.profile.id,
      });
    });

    return { ok: true, completed: input.completed, totalPoints };
  } catch (err: unknown) {
    return {
      ok: false,
      error: sanitizeDbError(err, "Failed to update task completion."),
    };
  }
}

export interface SubmissionMembershipCandidate {
  id: string;
  role: MembershipRole;
  committeeId: string | null;
}

function isMembershipEligibleForTaskTarget(
  membership: SubmissionMembershipCandidate,
  taskCommitteeId: string | null,
  taskTargetGroup?: string | null
): boolean {
  if (taskCommitteeId !== null && membership.committeeId !== taskCommitteeId) {
    return false;
  }
  switch (taskTargetGroup) {
    case "all_heads":
    case "committee_heads":
      return (
        membership.role === "committee_head" ||
        membership.role === "hr_admin"
      );
    case "all_members":
      return membership.role === "member";
    case "committee_members":
      return (
        membership.role === "member" ||
        (taskCommitteeId !== null && membership.role === "hr_member")
      );
    case "all_hr_members":
      return membership.role === "hr_member";
    case "all_attendees":
    case "committee_attendees":
      return membership.role === "attendee";
    case "everyone":
    case "committee_all":
      return membership.role !== "attendee";
    default:
      return taskTargetGroup == null ? membership.role !== "attendee" : false;
  }
}

/**
 * Resolves which active membership of a person owns a task submission:
 * 1. If a submission row already exists for the active hat, use it.
 * 2. Else if a submission row already exists for another active hat of this person, use that assigned hat.
 * 3. Else if the task is a `specific_person` assignment, return null (never let an unassigned person claim it).
 * 4. Else check committee + targetGroup eligibility on the active hat first, then other active hats.
 * 5. Otherwise return null (unauthorized).
 */
export function selectSubmissionMembershipForTask(input: {
  activeMembership: SubmissionMembershipCandidate;
  allPersonSeasonMemberships: readonly SubmissionMembershipCandidate[];
  existingSubmissionMembershipIds: readonly string[];
  taskCommitteeId: string | null;
  taskTargetType?: string | null;
  taskTargetGroup?: string | null;
}): string | null {
  const {
    activeMembership,
    allPersonSeasonMemberships,
    existingSubmissionMembershipIds,
    taskCommitteeId,
    taskTargetType,
    taskTargetGroup,
  } = input;

  if (existingSubmissionMembershipIds.includes(activeMembership.id)) {
    return activeMembership.id;
  }

  const assignedOtherHat = allPersonSeasonMemberships.find((m) =>
    existingSubmissionMembershipIds.includes(m.id)
  );
  if (assignedOtherHat) {
    return assignedOtherHat.id;
  }

  if (taskTargetType === "specific_person") {
    return null;
  }

  if (
    isMembershipEligibleForTaskTarget(
      activeMembership,
      taskCommitteeId,
      taskTargetGroup
    )
  ) {
    return activeMembership.id;
  }

  const matchingEligibleHat = allPersonSeasonMemberships.find((m) =>
    isMembershipEligibleForTaskTarget(m, taskCommitteeId, taskTargetGroup)
  );
  return matchingEligibleHat?.id ?? null;
}

export async function submitMemberTask(
  input: { taskId: string; submissionText?: string; submissionUrl?: string },
  membershipId: string
) {
  const rawUrl = input.submissionUrl?.trim() || null;
  if (rawUrl && !isValidHttpUrl(rawUrl)) {
    return {
      ok: false,
      error: "Submission link must be a valid http:// or https:// URL.",
    };
  }

  try {
    const [task] = await db
      .select()
      .from(schema.tasks)
      .where(eq(schema.tasks.id, input.taskId))
      .limit(1);
    if (!task) return { ok: false, error: "Task not found." };

    const validation = validateDeliverableSubmission({
      workType: task.workType,
      submissionText: input.submissionText,
      submissionUrl: input.submissionUrl,
    });
    if (!validation.ok) {
      return { ok: false, error: validation.error };
    }
    const { text, url } = validation;

    const seasonRes = await resolveActiveSeason(task.seasonId);
    if (!seasonRes.ok) {
      return { ok: false, error: "Submissions are closed for archived or draft seasons." };
    }

    const [activeMembership] = await db
      .select()
      .from(schema.rosterMemberships)
      .where(
        and(
          eq(schema.rosterMemberships.id, membershipId),
          eq(schema.rosterMemberships.seasonId, task.seasonId),
          eq(schema.rosterMemberships.isActive, true)
        )
      )
      .limit(1);
    if (!activeMembership) {
      return { ok: false, error: "You are not an active member of this task's season." };
    }

    const personSeasonMemberships = await db
      .select()
      .from(schema.rosterMemberships)
      .where(
        and(
          eq(schema.rosterMemberships.personId, activeMembership.personId),
          eq(schema.rosterMemberships.seasonId, task.seasonId),
          eq(schema.rosterMemberships.isActive, true)
        )
      );

    const personMembershipIds = personSeasonMemberships.map((m) => m.id);
    const existingSubmissions = await db
      .select()
      .from(schema.taskSubmissions)
      .where(
        and(
          eq(schema.taskSubmissions.taskId, input.taskId),
          inArray(schema.taskSubmissions.membershipId, personMembershipIds)
        )
      );

    const targetMembershipId = selectSubmissionMembershipForTask({
      activeMembership: {
        id: activeMembership.id,
        role: activeMembership.role as MembershipRole,
        committeeId: activeMembership.committeeId,
      },
      allPersonSeasonMemberships: personSeasonMemberships.map((m) => ({
        id: m.id,
        role: m.role as MembershipRole,
        committeeId: m.committeeId,
      })),
      existingSubmissionMembershipIds: existingSubmissions.map(
        (s) => s.membershipId
      ),
      taskCommitteeId: task.committeeId,
      taskTargetType: task.targetType,
      taskTargetGroup: task.targetGroup,
    });

    if (!targetMembershipId) {
      return {
        ok: false,
        error: "Unauthorized: this task is not assigned to you or your committee.",
      };
    }

    const existing = existingSubmissions.find(
      (s) => s.membershipId === targetMembershipId
    );

    if (existing) {
      if (existing.gradedAt) {
        return {
          ok: false,
          error: "This deliverable has already been graded and can no longer be edited.",
        };
      }
      await db
        .update(schema.taskSubmissions)
        .set({
          submissionText: text,
          submissionUrl: url,
          submittedAt: new Date(),
        })
        .where(eq(schema.taskSubmissions.id, existing.id));
    } else {
      await db.insert(schema.taskSubmissions).values({
        taskId: input.taskId,
        membershipId: targetMembershipId,
        submissionText: text,
        submissionUrl: url,
        submittedAt: new Date(),
      });
    }

    return { ok: true };
  } catch (err: unknown) {
    return {
      ok: false,
      error: sanitizeDbError(err, "Failed to submit deliverable."),
    };
  }
}

export async function withdrawMemberTaskSubmission(
  taskId: string,
  membershipId: string
): Promise<{ ok: boolean; error?: string }> {
  try {
    const [task] = await db
      .select()
      .from(schema.tasks)
      .where(eq(schema.tasks.id, taskId))
      .limit(1);
    if (!task) return { ok: false, error: "Task not found." };

    const seasonRes = await resolveActiveSeason(task.seasonId);
    if (!seasonRes.ok) {
      return {
        ok: false,
        error: "Submissions cannot be changed for archived or draft seasons.",
      };
    }

    const [activeMembership] = await db
      .select()
      .from(schema.rosterMemberships)
      .where(
        and(
          eq(schema.rosterMemberships.id, membershipId),
          eq(schema.rosterMemberships.seasonId, task.seasonId),
          eq(schema.rosterMemberships.isActive, true)
        )
      )
      .limit(1);
    if (!activeMembership) {
      return {
        ok: false,
        error: "You are not an active member of this task's season.",
      };
    }

    const personSeasonMemberships = await db
      .select({ id: schema.rosterMemberships.id })
      .from(schema.rosterMemberships)
      .where(
        and(
          eq(schema.rosterMemberships.personId, activeMembership.personId),
          eq(schema.rosterMemberships.seasonId, task.seasonId),
          eq(schema.rosterMemberships.isActive, true)
        )
      );

    const personMembershipIds = personSeasonMemberships.map((m) => m.id);
    const [existing] = await db
      .select()
      .from(schema.taskSubmissions)
      .where(
        and(
          eq(schema.taskSubmissions.taskId, taskId),
          inArray(schema.taskSubmissions.membershipId, personMembershipIds)
        )
      )
      .limit(1);

    if (
      !existing ||
      (!existing.submittedAt && !existing.submissionUrl && !existing.submissionText)
    ) {
      return { ok: false, error: "No submission found to withdraw." };
    }

    if (existing.gradedAt) {
      return {
        ok: false,
        error:
          "This deliverable has already been graded and can no longer be withdrawn.",
      };
    }

    await db
      .update(schema.taskSubmissions)
      .set({
        submissionUrl: null,
        submissionText: null,
        submittedAt: null,
      })
      .where(eq(schema.taskSubmissions.id, existing.id));

    return { ok: true };
  } catch (err: unknown) {
    return {
      ok: false,
      error: sanitizeDbError(err, "Failed to withdraw submission."),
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

export async function toggleMemberTaskCompletion(
  input: { taskId: string; completed: boolean },
  membershipId: string
): Promise<{
  ok: boolean;
  error?: string;
  completed?: boolean;
  totalPoints?: number;
}> {
  try {
    const [task] = await db
      .select()
      .from(schema.tasks)
      .where(eq(schema.tasks.id, input.taskId))
      .limit(1);
    if (!task) return { ok: false, error: "Task not found." };

    if (task.workType !== "task") {
      return {
        ok: false,
        error:
          "Assignments require submitting a link for grading and cannot be checked off directly.",
      };
    }

    if (!isTaskSelfReportable(task)) {
      return {
        ok: false,
        error:
          "This task is verified by HR only and cannot be self-checked from the member portal.",
      };
    }

    const seasonRes = await resolveActiveSeason(task.seasonId);
    if (!seasonRes.ok) {
      return {
        ok: false,
        error: "Task check-offs are closed for archived or draft seasons.",
      };
    }

    const [activeMembership] = await db
      .select()
      .from(schema.rosterMemberships)
      .where(
        and(
          eq(schema.rosterMemberships.id, membershipId),
          eq(schema.rosterMemberships.seasonId, task.seasonId),
          eq(schema.rosterMemberships.isActive, true)
        )
      )
      .limit(1);
    if (!activeMembership) {
      return {
        ok: false,
        error: "You are not an active member of this task's season.",
      };
    }

    const personSeasonMemberships = await db
      .select()
      .from(schema.rosterMemberships)
      .where(
        and(
          eq(schema.rosterMemberships.personId, activeMembership.personId),
          eq(schema.rosterMemberships.seasonId, task.seasonId),
          eq(schema.rosterMemberships.isActive, true)
        )
      );

    const personMembershipIds = personSeasonMemberships.map((m) => m.id);
    const existingSubmissions = await db
      .select()
      .from(schema.taskSubmissions)
      .where(
        and(
          eq(schema.taskSubmissions.taskId, input.taskId),
          inArray(schema.taskSubmissions.membershipId, personMembershipIds)
        )
      );

    const targetMembershipId = selectSubmissionMembershipForTask({
      activeMembership: {
        id: activeMembership.id,
        role: activeMembership.role as MembershipRole,
        committeeId: activeMembership.committeeId,
      },
      allPersonSeasonMemberships: personSeasonMemberships.map((m) => ({
        id: m.id,
        role: m.role as MembershipRole,
        committeeId: m.committeeId,
      })),
      existingSubmissionMembershipIds: existingSubmissions.map(
        (s) => s.membershipId
      ),
      taskCommitteeId: task.committeeId,
      taskTargetType: task.targetType,
      taskTargetGroup: task.targetGroup,
    });

    if (!targetMembershipId) {
      return {
        ok: false,
        error: "Unauthorized: this task is not assigned to you or your committee.",
      };
    }

    const existing = existingSubmissions.find(
      (s) => s.membershipId === targetMembershipId
    );
    const monthKey = formatMonthInCairo(
      task.dueAt ?? existing?.gradedAt ?? new Date()
    );

    const now = new Date();
    const totalPoints = input.completed ? task.maxPoints : 0;
    let submissionId: string | null = existing?.id ?? null;

    await withTransaction(async (tx) => {
      if (existing) {
        await tx
          .update(schema.taskSubmissions)
          .set({
            submittedAt: input.completed ? existing.submittedAt ?? now : null,
            gradedAt: input.completed ? existing.gradedAt ?? now : null,
            totalPoints: input.completed ? task.maxPoints : null,
          })
          .where(eq(schema.taskSubmissions.id, existing.id));
      } else if (input.completed) {
        const [inserted] = await tx
          .insert(schema.taskSubmissions)
          .values({
            taskId: input.taskId,
            membershipId: targetMembershipId,
            submittedAt: now,
            gradedAt: now,
            totalPoints: task.maxPoints,
          })
          .returning();
        submissionId = inserted.id;
      }

      if (submissionId) {
        const scope = resolveLedgerPostingScopeForWorkItem(task.committeeId);
        await upsertScoreLedgerEntry(tx, {
          seasonId: task.seasonId,
          membershipId: targetMembershipId,
          month: monthKey,
          sourceType: "task",
          sourceId: submissionId,
          postingScope: scope.postingScope,
          committeeId: scope.committeeId,
          points: totalPoints,
          reason: input.completed
            ? `Task: ${task.title}`
            : `Task unchecked: ${task.title}`,
          createdBy: targetMembershipId,
        });
      }
    });

    return { ok: true, completed: input.completed, totalPoints };
  } catch (err: unknown) {
    return {
      ok: false,
      error: sanitizeDbError(err, "Failed to update task status."),
    };
  }
}
