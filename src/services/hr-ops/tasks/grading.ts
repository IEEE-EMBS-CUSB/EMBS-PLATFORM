import {
  db,
  withTransaction,
} from "@/db";
import * as schema from "@/db/schema";
import {
  and,
  eq,
  inArray,
} from "drizzle-orm";
import type { MembershipRole } from "@/lib/auth-helpers";
import {
  canManageWorkItem,
  resolveWorkScopeCommitteeId,
  type OperationalAudience,
} from "@/lib/permissions";
import {
  upsertScoreLedgerEntry,
} from "@/db/ledger";
import {
  calculateRubricPoints,
  normalizeSeasonSettings,
} from "@/lib/season-settings";

import { ensureHrCommitteeForSeason } from "../committees.service";
import {
  formatMonthInCairo,
  getDirectorTrackCommitteeIds,
  isSamePersonOrMembership,
  isValidHttpUrl,
  resolveActiveSeason,
  sanitizeDbError,
} from "../helpers";
import {
  isTaskSelfReportable,
  resolveActorPersonId,
  resolveLedgerPostingScopeForWorkItem,
  resolveLedgerSourceTypeForWorkItem,
  validateDeliverableSubmission,
  type TaskActor,
} from "./helpers";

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
