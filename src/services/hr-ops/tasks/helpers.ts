import { db } from "@/db";
import * as schema from "@/db/schema";
import { eq } from "drizzle-orm";
import type { MembershipRole } from "@/lib/auth-helpers";
import {
  canCreateWorkType,
  type OperationalAudience,
  type WorkItemType,
} from "@/lib/permissions";
import {
  type LedgerPostingScope,
} from "@/db/ledger";
import {
  type TaskCompletionMode,
} from "@/lib/season-settings";

import {
  isValidHttpUrl,
} from "../helpers";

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

export const VALID_TASK_TARGET_TYPES = new Set<string>(TASK_TARGET_TYPES);
export const VALID_TASK_TARGET_GROUPS = new Set<string>(TASK_TARGET_GROUPS);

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

export const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function resolveActorPersonId(actor: TaskActor): Promise<string | null> {
  if (actor.profile.personId) return actor.profile.personId;
  if (!actor.profile.id || !UUID_PATTERN.test(actor.profile.id)) return null;
  const [row] = await db
    .select({ personId: schema.rosterMemberships.personId })
    .from(schema.rosterMemberships)
    .where(eq(schema.rosterMemberships.id, actor.profile.id))
    .limit(1);
  return row?.personId ?? null;
}

export const BROADCAST_ROLE_PRIORITY: Record<MembershipRole, number> = {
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

