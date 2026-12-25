import type { MembershipRole } from "./auth-helpers";
import type { OperationalAudience } from "@/db/schema";

export type { OperationalAudience };

export interface UserPermissionContext {
  id: string;
  personId?: string | null;
  email: string;
  role: MembershipRole;
  committeeId: string | null;
  trackedCommitteeId?: string | null;
  trackedAudience?: OperationalAudience | null;
  instructedCommitteeId?: string | null;
}

/**
 * Returns true when a regular `member` is currently operating in their assigned
 * Workshop Instructor view for a committee's `attendees` audience.
 */
export function isAttendeeInstructorContext(
  user: Pick<UserPermissionContext, "role" | "instructedCommitteeId">
): boolean {
  return user.role === "member" && Boolean(user.instructedCommitteeId);
}

/**
 * Returns the operational audiences (`members`, `attendees`) an actor is permitted
 * to operate on in their current session context.
 */
export function getAllowedOperationalAudiences(
  user: Pick<
    UserPermissionContext,
    "role" | "trackedAudience" | "instructedCommitteeId"
  >
): OperationalAudience[] {
  if (
    user.role === "master_admin" ||
    user.role === "director" ||
    user.role === "hr_admin" ||
    user.role === "committee_head"
  ) {
    return ["members", "attendees"];
  }
  if (user.role === "hr_member") {
    return [user.trackedAudience ?? "members"];
  }
  if (isAttendeeInstructorContext(user)) {
    return ["attendees"];
  }
  return [];
}

export function canOperateOnAudience(
  user: Pick<
    UserPermissionContext,
    "role" | "trackedAudience" | "instructedCommitteeId"
  >,
  audience: OperationalAudience
): boolean {
  return getAllowedOperationalAudiences(user).includes(audience);
}

/**
 * Returns the committee ID that bounds an operational user's committee-scoped actions.
 * - `hr_member`: always belongs to the Human Resources home committee (`committeeId`), while
 *   their operational HR duties (attendance, HR tasks, bonuses) scope to `trackedCommitteeId`.
 *   When `trackedCommitteeId` is explicitly present (including `null` when unassigned), it is
 *   authoritative so an HR member never gains HR-committee management scope by accident.
 * - `member` acting as Workshop Instructor: scoped strictly to `instructedCommitteeId`.
 * - Other committee-scoped roles (`committee_head`, etc.): scoped to `committeeId`.
 */
export function getOperationalCommitteeScope(
  user: Pick<
    UserPermissionContext,
    "role" | "committeeId" | "trackedCommitteeId" | "instructedCommitteeId"
  >
): string | null {
  if (user.role === "hr_member") {
    return user.trackedCommitteeId !== undefined
      ? user.trackedCommitteeId
      : user.committeeId;
  }
  if (isAttendeeInstructorContext(user)) {
    return user.instructedCommitteeId ?? null;
  }
  return user.committeeId;
}

export type HrModuleName =
  | "statistics"
  | "seasons"
  | "committees"
  | "roster"
  | "attendance"
  | "tasks"
  | "ledger"
  | "feedback"
  | "publishing"
  | "inquiries";

export type WorkItemType = "assignment" | "task";

/**
 * Determines which work item types a role is allowed to create:
 * - director & committee_head: Assignments only
 * - hr_member: Tasks only
 * - master_admin & hr_admin: Both Assignments and Tasks
 */
export function getAllowedWorkTypesForRole(
  role: MembershipRole,
  options?: { isAttendeeInstructor?: boolean }
): WorkItemType[] {
  if (role === "member" && options?.isAttendeeInstructor) {
    return ["assignment"];
  }
  switch (role) {
    case "master_admin":
    case "hr_admin":
      return ["assignment", "task"];
    case "director":
    case "committee_head":
      return ["assignment"];
    case "hr_member":
      return ["task"];
    default:
      return [];
  }
}

export function canCreateWorkType(
  role: MembershipRole,
  workType: WorkItemType,
  options?: { isAttendeeInstructor?: boolean }
): boolean {
  return getAllowedWorkTypesForRole(role, options).includes(workType);
}

export function getDefaultWorkTypeForRole(role: MembershipRole): WorkItemType {
  if (role === "hr_member" || role === "hr_admin") {
    return "task";
  }
  return "assignment";
}

/**
 * Exclusive power to manage the global email whitelist.
 * Only master_admin can add or remove emails from whitelist access.
 */
export function canManageWhitelist(role: MembershipRole): boolean {
  return role === "master_admin";
}

/**
 * Exclusive power to assign roles across all users.
 * Only master_admin can assign Master, HR Admin, HR Member, Committee Head, etc.
 */
export function canAssignRoles(role: MembershipRole): boolean {
  return role === "master_admin";
}

/**
 * Assign HR members to specific committees.
 * Granted to master_admin and hr_admin.
 */
export function canAssignHrCommittees(role: MembershipRole): boolean {
  return role === "master_admin" || role === "hr_admin";
}

/**
 * View all committees across the chapter.
 * Granted to master_admin, director, and hr_admin.
 */
export function canViewAllCommittees(role: MembershipRole): boolean {
  return (
    role === "master_admin" ||
    role === "director" ||
    role === "hr_admin"
  );
}

/**
 * Manage committees (create, rename, deactivate, delete).
 * ONLY master_admin has exclusive authority to add or remove committees.
 */
export function canManageCommittees(role: MembershipRole): boolean {
  return role === "master_admin";
}

/**
 * Manage seasons (create, clone, activate, archive).
 * ONLY master_admin has exclusive power over seasons.
 */
export function canManageSeasons(role: MembershipRole): boolean {
  return role === "master_admin";
}

/**
 * Manage committees and seasonal scoring rubrics.
 */
export function canManageRubrics(role: MembershipRole): boolean {
  return role === "master_admin" || role === "hr_admin";
}

/**
 * Publish and freeze monthly leaderboard snapshots.
 */
export function canPublishLeaderboard(role: MembershipRole): boolean {
  return role === "master_admin" || role === "hr_admin";
}

/**
 * View and manage public website contact inquiries.
 * Strictly restricted to master_admin.
 */
export function canManageContactInquiries(role: MembershipRole): boolean {
  return role === "master_admin";
}

/**
 * Assign/remove committee members as Workshop Instructors over a committee's attendees.
 * Granted to master_admin, director (track-checked in service), and the committee's head.
 */
export function canAssignAttendeeInstructors(
  user: Pick<UserPermissionContext, "role" | "committeeId">,
  committeeId: string | null
): boolean {
  if (!committeeId) return false;
  if (user.role === "master_admin" || user.role === "director") {
    return true;
  }
  if (user.role === "committee_head") {
    return user.committeeId !== null && user.committeeId === committeeId;
  }
  return false;
}

/**
 * Manage sessions / events for a committee and audience (`members` or `attendees`).
 * Master and HR Admin can manage for all committees and both audiences.
 * HR Member can manage only for their assigned (trackedCommitteeId, trackedAudience).
 * Committee Head can manage both member and attendee sessions for their committee.
 * Assigned Member Instructor can manage attendee sessions ONLY for their instructed committee.
 */
export function canManageCommitteeSessions(
  user: UserPermissionContext,
  committeeId: string | null,
  audience: OperationalAudience = "members"
): boolean {
  if (!canOperateOnAudience(user, audience)) {
    return false;
  }
  if (user.role === "master_admin" || user.role === "hr_admin") {
    return true;
  }
  if (user.role === "hr_member" || user.role === "committee_head") {
    const scopeId = getOperationalCommitteeScope(user);
    return scopeId !== null && scopeId === committeeId;
  }
  if (isAttendeeInstructorContext(user)) {
    return (
      audience === "attendees" &&
      user.instructedCommitteeId !== null &&
      user.instructedCommitteeId === committeeId
    );
  }
  return false;
}

/**
 * Slide deck URLs are required when creating attendance sessions for committee heads
 * and HR members, and optional for HR Admin, Director, and Master Admin.
 */
export function isSlideDeckRequiredForRole(role: MembershipRole): boolean {
  return (
    role !== "hr_admin" && role !== "director" && role !== "master_admin"
  );
}

/**
 * Web conferencing links are required when creating an ONLINE attendance session
 * for non-admin operational roles (committee_head, hr_member), and optional for
 * HR Admin, Director, and Master Admin — matching slide deck requirements.
 */
export function isWebConferencingRequiredForRole(
  role: MembershipRole,
  sessionMode: "offline" | "online"
): boolean {
  if (sessionMode !== "online") return false;
  return isSlideDeckRequiredForRole(role);
}

export const BRANCH_WIDE_INSTRUCTOR_ROLES: readonly MembershipRole[] = [
  "master_admin",
  "director",
  "hr_admin",
];

/**
 * Determines whether a roster membership can be assigned as a session instructor:
 * - Committee session (`sessionCommitteeId !== null`): active `committee_head` of that exact committee,
 *   or active `hr_admin` (HR Head) when the session belongs to the Human Resources committee.
 * - Branch-wide session (`sessionCommitteeId === null`): active `master_admin`, `director`, or `hr_admin`.
 */
export function isEligibleSessionInstructor(
  candidate: {
    id?: string;
    role: MembershipRole;
    committeeId: string | null;
    isActive?: boolean;
  },
  sessionCommitteeId: string | null,
  hrCommitteeId?: string | null,
  options?: {
    audience?: OperationalAudience;
    attendeeInstructorMembershipIds?: ReadonlySet<string> | null;
  }
): boolean {
  if (candidate.isActive === false) return false;
  if (sessionCommitteeId === null) {
    return (
      candidate.role === "master_admin" ||
      candidate.role === "director" ||
      candidate.role === "hr_admin"
    );
  }
  if (candidate.role === "committee_head") {
    return (
      candidate.committeeId !== null &&
      candidate.committeeId === sessionCommitteeId
    );
  }
  if (
    candidate.role === "member" &&
    options?.audience === "attendees" &&
    candidate.id &&
    options.attendeeInstructorMembershipIds?.has(candidate.id)
  ) {
    return true;
  }
  if (candidate.role === "hr_admin") {
    if (hrCommitteeId) {
      return sessionCommitteeId === hrCommitteeId;
    }
    return (
      candidate.committeeId !== null &&
      candidate.committeeId === sessionCommitteeId
    );
  }
  return false;
}

/**
 * Manage attendance & live QR check-ins for a committee session.
 * Master and HR Admin can manage for all committees and audiences.
 * HR Member can manage only for their assigned (trackedCommitteeId, trackedAudience).
 * Committee Heads and Member Instructors do NOT manage attendance (attendance is an HR duty).
 */
export function canManageCommitteeAttendance(
  user: UserPermissionContext,
  committeeId: string | null,
  audience: OperationalAudience = "members"
): boolean {
  if (!canOperateOnAudience(user, audience)) {
    return false;
  }
  if (user.role === "master_admin" || user.role === "hr_admin") {
    return true;
  }
  if (user.role === "hr_member") {
    const scopeId = getOperationalCommitteeScope(user);
    return scopeId !== null && scopeId === committeeId;
  }
  return false;
}

/**
 * Create tasks/assignments and submit grades for a committee.
 * Master, Director, and HR Admin can manage across all committees.
 * Committee Head (assignments), Assigned Member Instructor (attendee assignments),
 * and HR Member (tasks in tracked audience) can manage only for their operational committee.
 */
export function canManageCommitteeTasks(
  user: UserPermissionContext,
  committeeId: string | null,
  audience: OperationalAudience = "members"
): boolean {
  if (!canOperateOnAudience(user, audience)) {
    return false;
  }
  if (
    user.role === "master_admin" ||
    user.role === "director" ||
    user.role === "hr_admin"
  ) {
    return true;
  }
  if (
    user.role === "committee_head" ||
    user.role === "hr_member" ||
    isAttendeeInstructorContext(user)
  ) {
    const scopeId = getOperationalCommitteeScope(user);
    return scopeId !== null && scopeId === committeeId;
  }
  return false;
}

/**
 * Checks whether a user can manage (grade/check-off) a specific work item kind for a committee & audience:
 * - master_admin: both assignments and tasks chapter-wide (both audiences)
 * - director: assignments only (both audiences, track-scoped in services)
 * - hr_admin: tasks chapter-wide (both audiences); assignments for HR committee members only
 * - committee_head: assignments for their own committee (both audiences)
 * - member (assigned attendee instructor): assignments for their instructed committee's attendees ONLY
 * - hr_member: tasks for their assigned (trackedCommitteeId, trackedAudience) only
 */
export function canManageWorkItem(
  user: UserPermissionContext,
  workType: WorkItemType,
  committeeId: string | null,
  audience: OperationalAudience = "members"
): boolean {
  if (!canOperateOnAudience(user, audience)) {
    return false;
  }

  if (user.role === "master_admin") {
    return true;
  }

  if (user.role === "director") {
    return workType === "assignment";
  }

  if (user.role === "hr_admin") {
    if (workType === "task") {
      return true;
    }
    return (
      audience === "members" &&
      user.committeeId !== null &&
      committeeId !== null &&
      user.committeeId === committeeId
    );
  }

  if (user.role === "committee_head") {
    return (
      workType === "assignment" &&
      user.committeeId !== null &&
      user.committeeId === committeeId
    );
  }

  if (isAttendeeInstructorContext(user)) {
    return (
      audience === "attendees" &&
      workType === "assignment" &&
      user.instructedCommitteeId !== null &&
      user.instructedCommitteeId === committeeId
    );
  }

  if (user.role === "hr_member") {
    const scopeId = getOperationalCommitteeScope(user);
    return (
      workType === "task" &&
      scopeId !== null &&
      scopeId === committeeId
    );
  }

  return false;
}

/**
 * Award bonus or point overrides in score_ledger.
 * Master and HR Admin can award across all committees and audiences.
 * HR Member can award only to `member` (in members tracking) or `attendee` (in attendees tracking)
 * in their tracked committee.
 * Committee Head can award to `member` or `attendee` in their committee.
 * Assigned Member Instructor can award to `attendee` in their instructed committee only.
 * Directors have read-only access to the points ledger and cannot edit points.
 */
export function canAwardBonus(
  user: UserPermissionContext,
  targetMemberCommitteeId: string | null,
  targetMemberRole?: MembershipRole
): boolean {
  if (user.role === "master_admin" || user.role === "hr_admin") {
    return true;
  }
  if (user.role === "hr_member") {
    const expectedTargetRole: MembershipRole =
      (user.trackedAudience ?? "members") === "attendees"
        ? "attendee"
        : "member";
    if (targetMemberRole && targetMemberRole !== expectedTargetRole) {
      return false;
    }
    const scopeId = getOperationalCommitteeScope(user);
    return scopeId !== null && scopeId === targetMemberCommitteeId;
  }
  if (user.role === "committee_head") {
    if (
      targetMemberRole &&
      targetMemberRole !== "member" &&
      targetMemberRole !== "attendee"
    ) {
      return false;
    }
    const scopeId = getOperationalCommitteeScope(user);
    return scopeId !== null && scopeId === targetMemberCommitteeId;
  }
  if (isAttendeeInstructorContext(user)) {
    if (targetMemberRole && targetMemberRole !== "attendee") {
      return false;
    }
    const scopeId = getOperationalCommitteeScope(user);
    return scopeId !== null && scopeId === targetMemberCommitteeId;
  }
  return false;
}

/**
 * Check whether a role can issue official member warnings or log hidden internal HR notes.
 */
export function canIssueFeedbackWarnings(role: MembershipRole): boolean {
  return (
    role === "master_admin" ||
    role === "director" ||
    role === "hr_admin" ||
    role === "hr_member"
  );
}

/**
 * Check whether a role can view hidden (unpublished) internal HR feedback notes
 * within their operational scope. Never granted to committee heads, members, or attendees.
 */
export function canViewHiddenFeedback(role: MembershipRole): boolean {
  return (
    role === "master_admin" ||
    role === "director" ||
    role === "hr_admin" ||
    role === "hr_member"
  );
}

/**
 * Submit feedback and reviews for members.
 * Master, Director (track-scoped in services), and HR Admin can submit across their scope.
 * HR Member can submit for members of their tracked committee.
 * Committee Head can submit member-visible non-warning feedback for members of their committee.
 */
export function canGiveFeedback(
  user: UserPermissionContext,
  targetMemberCommitteeId: string | null,
  targetMemberRole?: MembershipRole
): boolean {
  if (
    user.role === "master_admin" ||
    user.role === "director" ||
    user.role === "hr_admin"
  ) {
    return true;
  }
  if (user.role === "committee_head") {
    if (
      targetMemberRole &&
      targetMemberRole !== "member" &&
      targetMemberRole !== "attendee"
    ) {
      return false;
    }
    const scopeId = getOperationalCommitteeScope(user);
    return scopeId !== null && scopeId === targetMemberCommitteeId;
  }
  if (isAttendeeInstructorContext(user)) {
    if (targetMemberRole && targetMemberRole !== "attendee") {
      return false;
    }
    const scopeId = getOperationalCommitteeScope(user);
    return scopeId !== null && scopeId === targetMemberCommitteeId;
  }
  if (user.role === "hr_member") {
    const activeAudience = user.trackedAudience ?? "members";
    if (activeAudience === "attendees") {
      if (targetMemberRole && targetMemberRole !== "attendee") {
        return false;
      }
    } else if (targetMemberRole === "attendee") {
      return false;
    }
    const scopeId = getOperationalCommitteeScope(user);
    return scopeId !== null && scopeId === targetMemberCommitteeId;
  }
  return false;
}

/**
 * Determine whether a role can switch between active/archived seasons on `/hr/statistics`.
 * Restricted to chapter-wide admin roles (`master_admin` and `hr_admin`).
 */
export function canSwitchStatisticsSeason(role: MembershipRole): boolean {
  return role === "master_admin" || role === "hr_admin";
}

/**
 * Determine which top-level modules in the /hr navigation shell are visible.
 */
export function canAccessHrModule(
  role: MembershipRole,
  moduleName: HrModuleName,
  options?: { isAttendeeInstructor?: boolean }
): boolean {
  const isInstructor = role === "member" && Boolean(options?.isAttendeeInstructor);
  switch (moduleName) {
    case "statistics":
      return (
        role === "master_admin" ||
        role === "director" ||
        role === "hr_admin" ||
        role === "hr_member" ||
        role === "committee_head" ||
        isInstructor
      );

    case "seasons":
      // Master manages lifecycle + settings; HR Admin configures season settings
      return role === "master_admin" || role === "hr_admin";

    case "committees":
      return (
        role === "master_admin" ||
        role === "director" ||
        role === "hr_admin"
      );

    case "roster":
      return (
        role === "master_admin" ||
        role === "director" ||
        role === "hr_admin" ||
        role === "committee_head"
      );

    case "publishing":
      return role === "master_admin" || role === "hr_admin";

    case "inquiries":
      return role === "master_admin";

    case "attendance":
      return (
        role === "master_admin" ||
        role === "hr_admin" ||
        role === "hr_member" ||
        role === "committee_head" ||
        isInstructor
      );

    case "tasks":
      return (
        role === "master_admin" ||
        role === "director" ||
        role === "hr_admin" ||
        role === "hr_member" ||
        role === "committee_head" ||
        isInstructor
      );

    case "ledger":
      return (
        role === "master_admin" ||
        role === "director" ||
        role === "hr_admin" ||
        role === "hr_member" ||
        role === "committee_head" ||
        isInstructor
      );

    case "feedback":
      return (
        role === "master_admin" ||
        role === "director" ||
        role === "hr_admin" ||
        role === "hr_member" ||
        role === "committee_head" ||
        isInstructor
      );

    default:
      return false;
  }
}

/**
 * Checks if a role is permitted to assign tasks/assignments to a target role.
 * Admin-only roles (`master_admin`, `director`) are never assignable.
 * `hr_admin` is assignable only by an overseeing Director (whose track contains Human Resources) or Master Admin.
 * Hierarchy:
 * - master_admin: can assign both assignments and tasks to committee_head, hr_admin, hr_member, member
 * - director: can give assignments to committee_head, hr_admin (if HR is in their track), and member
 * - hr_admin: can give assignments ONLY to hr_member; can give tasks to committee_head, hr_member, member
 * - committee_head: can give assignments to members in their committee
 * - hr_member: can give tasks to members in their tracked committee
 */
export function canAssignTaskToRole(
  assignerRole: MembershipRole,
  targetRole: MembershipRole,
  workType?: WorkItemType,
  options?: {
    isAttendeeInstructor?: boolean;
    trackedAudience?: OperationalAudience | null;
  }
): boolean {
  if (workType && !canCreateWorkType(assignerRole, workType, options)) {
    return false;
  }

  if (assignerRole === "master_admin") {
    return (
      targetRole === "committee_head" ||
      targetRole === "hr_admin" ||
      targetRole === "hr_member" ||
      targetRole === "member" ||
      targetRole === "attendee"
    );
  }

  if (assignerRole === "director") {
    return (
      targetRole === "committee_head" ||
      targetRole === "hr_admin" ||
      targetRole === "member" ||
      targetRole === "attendee"
    );
  }

  if (assignerRole === "hr_admin") {
    if (workType === "assignment") {
      return targetRole === "hr_member";
    }
    if (workType === "task") {
      return (
        targetRole === "committee_head" ||
        targetRole === "hr_member" ||
        targetRole === "member" ||
        targetRole === "attendee"
      );
    }
    return (
      targetRole === "hr_member" ||
      targetRole === "committee_head" ||
      targetRole === "member" ||
      targetRole === "attendee"
    );
  }

  if (assignerRole === "committee_head") {
    return targetRole === "member" || targetRole === "attendee";
  }

  if (assignerRole === "hr_member") {
    if (options?.trackedAudience === "attendees") {
      return targetRole === "attendee";
    }
    if (options?.trackedAudience === "members") {
      return targetRole === "member";
    }
    return targetRole === "member" || targetRole === "attendee";
  }

  if (assignerRole === "member" && options?.isAttendeeInstructor) {
    return targetRole === "attendee";
  }

  return false;
}

/**
 * Checks if a target role is eligible to receive tasks from an assigner role.
 */
export function canReceiveTasksFromRole(
  targetRole: MembershipRole,
  assignerRole: MembershipRole,
  workType?: WorkItemType
): boolean {
  return canAssignTaskToRole(assignerRole, targetRole, workType);
}

/**
 * Validates whether an assigner user can assign a task/assignment to a specific target user.
 */
export function canAssignTask(
  assigner: UserPermissionContext,
  target: UserPermissionContext,
  workType?: WorkItemType
): boolean {
  const isInstructor = isAttendeeInstructorContext(assigner);
  if (
    !canAssignTaskToRole(assigner.role, target.role, workType, {
      isAttendeeInstructor: isInstructor,
      trackedAudience: assigner.role === "hr_member" ? (assigner.trackedAudience ?? "members") : null,
    })
  ) {
    return false;
  }

  if (assigner.role === "master_admin" || assigner.role === "director") {
    return true;
  }

  if (assigner.role === "hr_admin") {
    if (workType === "assignment") {
      return target.role === "hr_member";
    }
    return true;
  }

  if (assigner.role === "committee_head") {
    const scopeId = getOperationalCommitteeScope(assigner);
    return (
      (target.role === "member" || target.role === "attendee") &&
      scopeId !== null &&
      scopeId === target.committeeId
    );
  }

  if (assigner.role === "hr_member") {
    const expectedRole: MembershipRole =
      (assigner.trackedAudience ?? "members") === "attendees"
        ? "attendee"
        : "member";
    const scopeId = getOperationalCommitteeScope(assigner);
    return (
      target.role === expectedRole &&
      scopeId !== null &&
      scopeId === target.committeeId
    );
  }

  if (isInstructor) {
    const scopeId = getOperationalCommitteeScope(assigner);
    return (
      target.role === "attendee" &&
      scopeId !== null &&
      scopeId === target.committeeId
    );
  }

  return false;
}

/**
 * Resolves the authoritative committee scope for a work submission:
 * committee-bound tasks use `taskCommitteeId`; branch-wide tasks (`null`)
 * fall back to the assignee's committee (or the HR committee for `hr_admin`).
 */
export function resolveWorkScopeCommitteeId(input: {
  taskCommitteeId: string | null;
  memberCommitteeId: string | null;
  memberRole: MembershipRole;
  hrCommitteeId?: string | null;
}): string | null {
  let scopeCommitteeId = input.taskCommitteeId ?? input.memberCommitteeId;
  if (!scopeCommitteeId && input.memberRole === "hr_admin") {
    scopeCommitteeId = input.hrCommitteeId ?? null;
  }
  return scopeCommitteeId;
}

/**
 * Pre-filters tasks before loading submissions in `/hr/tasks`, eliminating any
 * task whose workType or explicit committeeId cannot possibly be graded/verified
 * by the actor (including out-of-track committee tasks for Track Directors).
 */
export function canTaskHaveGradeableSubmissions(input: {
  actor: UserPermissionContext;
  workType: WorkItemType;
  audience?: OperationalAudience;
  taskCommitteeId: string | null;
  directorTrackCommitteeIds?: ReadonlySet<string> | null;
  hrCommitteeId?: string | null;
}): boolean {
  const {
    actor,
    workType,
    audience = "members",
    taskCommitteeId,
    directorTrackCommitteeIds,
    hrCommitteeId,
  } = input;

  if (!canOperateOnAudience(actor, audience)) {
    return false;
  }

  const effectiveActor: UserPermissionContext =
    actor.role === "hr_admin" && !actor.committeeId
      ? { ...actor, committeeId: hrCommitteeId ?? null }
      : actor;

  if (taskCommitteeId !== null) {
    if (!canManageWorkItem(effectiveActor, workType, taskCommitteeId, audience)) {
      return false;
    }
    if (
      directorTrackCommitteeIds &&
      !directorTrackCommitteeIds.has(taskCommitteeId)
    ) {
      return false;
    }
    return true;
  }

  if (actor.role === "master_admin") return true;
  if (actor.role === "director") return workType === "assignment";
  if (actor.role === "hr_admin") {
    return (
      workType === "task" ||
      (audience === "members" && Boolean(effectiveActor.committeeId))
    );
  }
  if (actor.role === "committee_head") {
    return workType === "assignment" && Boolean(actor.committeeId);
  }
  if (isAttendeeInstructorContext(actor)) {
    return (
      audience === "attendees" &&
      workType === "assignment" &&
      Boolean(actor.instructedCommitteeId)
    );
  }
  if (actor.role === "hr_member") {
    return workType === "task" && Boolean(getOperationalCommitteeScope(actor));
  }
  return false;
}

/**
 * Single source of truth for whether an operational actor can grade/verify a
 * specific work submission — matches server-side `gradeTaskSubmissionAsActor`
 * and `toggleTaskCompletionAsActor` guards so UI visibility never diverges.
 */
export function canGradeWorkSubmission(input: {
  actor: UserPermissionContext;
  workType: WorkItemType;
  audience?: OperationalAudience;
  taskCommitteeId: string | null;
  submissionMembershipId: string;
  submissionPersonId?: string | null;
  memberRole: MembershipRole;
  memberCommitteeId: string | null;
  directorTrackCommitteeIds?: ReadonlySet<string> | null;
  hrCommitteeId?: string | null;
}): boolean {
  const {
    actor,
    workType,
    taskCommitteeId,
    submissionMembershipId,
    submissionPersonId,
    memberRole,
    memberCommitteeId,
    directorTrackCommitteeIds,
    hrCommitteeId,
  } = input;

  const audience: OperationalAudience =
    input.audience ?? (memberRole === "attendee" ? "attendees" : "members");

  if (!canOperateOnAudience(actor, audience)) {
    return false;
  }

  if (submissionMembershipId === actor.id) {
    return false;
  }

  if (actor.personId && submissionPersonId && actor.personId === submissionPersonId) {
    return false;
  }

  if (actor.role === "hr_member") {
    const expectedRole: MembershipRole =
      (actor.trackedAudience ?? "members") === "attendees"
        ? "attendee"
        : "member";
    if (memberRole !== expectedRole) {
      return false;
    }
  }

  if (actor.role === "committee_head") {
    if (memberRole !== "member" && memberRole !== "attendee") {
      return false;
    }
  }

  if (isAttendeeInstructorContext(actor)) {
    if (memberRole !== "attendee") {
      return false;
    }
  }

  const scopeCommitteeId = resolveWorkScopeCommitteeId({
    taskCommitteeId,
    memberCommitteeId,
    memberRole,
    hrCommitteeId,
  });

  const effectiveActor: UserPermissionContext =
    actor.role === "hr_admin" && !actor.committeeId
      ? { ...actor, committeeId: hrCommitteeId ?? null }
      : actor;

  if (!canManageWorkItem(effectiveActor, workType, scopeCommitteeId, audience)) {
    return false;
  }

  if (
    directorTrackCommitteeIds &&
    (!scopeCommitteeId || !directorTrackCommitteeIds.has(scopeCommitteeId))
  ) {
    return false;
  }

  return true;
}

/**
 * Pre-filters tasks/assignments visible in `/hr/tasks`, including read-only
 * visibility for:
 * - `hr_member`: assignments for their tracked committee & audience
 * - `hr_admin`: assignments across ALL other committees (while keeping HR assignments gradeable)
 */
export function canTaskHaveVisibleSubmissions(input: {
  actor: UserPermissionContext;
  workType: WorkItemType;
  audience?: OperationalAudience;
  taskCommitteeId: string | null;
  directorTrackCommitteeIds?: ReadonlySet<string> | null;
  hrCommitteeId?: string | null;
}): boolean {
  const audience = input.audience ?? "members";
  if (!canOperateOnAudience(input.actor, audience)) {
    return false;
  }

  if (canTaskHaveGradeableSubmissions({ ...input, audience })) {
    return true;
  }

  if (input.actor.role === "hr_member" && input.workType === "assignment") {
    const scopeId = getOperationalCommitteeScope(input.actor);
    if (!scopeId) return false;
    return input.taskCommitteeId === null || input.taskCommitteeId === scopeId;
  }

  if (input.actor.role === "hr_admin" && input.workType === "assignment") {
    return true;
  }

  return false;
}

/**
 * Determines whether an operational actor can view a work submission in `/hr/tasks`.
 * - Anyone who can grade/verify the submission can view it.
 * - `hr_member` can also view (read-only) `assignment` submissions belonging to
 *   their active tracked committee & audience (never their own hats, and never other committees).
 * - `hr_admin` can also view (read-only) `assignment` submissions across ALL
 *   other committees (never their own hats, which appear in Assigned to Me).
 */
export function canViewWorkSubmission(input: {
  actor: UserPermissionContext;
  workType: WorkItemType;
  audience?: OperationalAudience;
  taskCommitteeId: string | null;
  submissionMembershipId: string;
  submissionPersonId?: string | null;
  memberRole: MembershipRole;
  memberCommitteeId: string | null;
  directorTrackCommitteeIds?: ReadonlySet<string> | null;
  hrCommitteeId?: string | null;
}): boolean {
  const audience: OperationalAudience =
    input.audience ?? (input.memberRole === "attendee" ? "attendees" : "members");

  if (!canOperateOnAudience(input.actor, audience)) {
    return false;
  }

  if (canGradeWorkSubmission({ ...input, audience })) {
    return true;
  }

  const {
    actor,
    workType,
    taskCommitteeId,
    submissionMembershipId,
    submissionPersonId,
    memberRole,
    memberCommitteeId,
    hrCommitteeId,
  } = input;

  if (workType !== "assignment") {
    return false;
  }

  if (submissionMembershipId === actor.id) {
    return false;
  }

  if (actor.personId && submissionPersonId && actor.personId === submissionPersonId) {
    return false;
  }

  if (actor.role === "hr_admin") {
    return true;
  }

  if (actor.role !== "hr_member") {
    return false;
  }

  const trackedAud = actor.trackedAudience ?? "members";
  if (trackedAud === "attendees") {
    if (memberRole !== "attendee") return false;
  } else {
    if (memberRole !== "member" && memberRole !== "committee_head") {
      return false;
    }
  }

  const scopeCommitteeId = resolveWorkScopeCommitteeId({
    taskCommitteeId,
    memberCommitteeId,
    memberRole,
    hrCommitteeId,
  });
  const trackedScopeId = getOperationalCommitteeScope(actor);

  return (
    trackedScopeId !== null &&
    scopeCommitteeId !== null &&
    scopeCommitteeId === trackedScopeId
  );
}
