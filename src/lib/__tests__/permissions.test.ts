import { describe, expect, it } from "vitest";
import {
  canManageWhitelist,
  canAssignRoles,
  canAssignHrCommittees,
  canManageSeasons,
  canManageRubrics,
  canPublishLeaderboard,
  canManageCommitteeAttendance,
  canManageCommitteeTasks,
  canManageWorkItem,
  canAwardBonus,
  canGiveFeedback,
  canIssueFeedbackWarnings,
  canViewHiddenFeedback,
  canManageCommitteeSessions,
  canViewAllCommittees,
  canAccessHrModule,
  canSwitchStatisticsSeason,
  canAssignTaskToRole,
  canReceiveTasksFromRole,
  canAssignTask,
  getAllowedWorkTypesForRole,
  canCreateWorkType,
  canGradeWorkSubmission,
  canTaskHaveGradeableSubmissions,
  canViewWorkSubmission,
  canTaskHaveVisibleSubmissions,
  resolveWorkScopeCommitteeId,
  isWebConferencingRequiredForRole,
  isEligibleSessionInstructor,
  type UserPermissionContext,
} from "@/lib/permissions";

describe("RBAC Permissions Engine", () => {
  const commAi = "comm-ai-ml";
  const commWeb = "comm-web-dev";

  const masterUser: UserPermissionContext = {
    id: "usr-master",
    email: "master@cu.edu.eg",
    role: "master_admin",
    committeeId: null,
  };

  const directorUser: UserPermissionContext = {
    id: "usr-director",
    email: "director@cu.edu.eg",
    role: "director",
    committeeId: null,
  };

  const hrAdminUser: UserPermissionContext = {
    id: "usr-hr-admin",
    email: "hr.lead@cu.edu.eg",
    role: "hr_admin",
    committeeId: "comm-hr",
  };

  const hrMemberAiUser: UserPermissionContext = {
    id: "usr-hr-member",
    email: "hr.member@cu.edu.eg",
    role: "hr_member",
    committeeId: commAi,
  };

  const headAiUser: UserPermissionContext = {
    id: "usr-head-ai",
    email: "salma@cu.edu.eg",
    role: "committee_head",
    committeeId: commAi,
  };

  const memberAiUser: UserPermissionContext = {
    id: "usr-member-ai",
    email: "omar@cu.edu.eg",
    role: "member",
    committeeId: commAi,
  };

  const attendeeUser: UserPermissionContext = {
    id: "usr-attendee",
    email: "mariam@gmail.com",
    role: "attendee",
    committeeId: null,
  };

  describe("Master Admin Exclusive Capabilities", () => {
    it("allows only master_admin to manage email whitelist, assign user roles, and manage seasons", () => {
      expect(canManageWhitelist("master_admin")).toBe(true);
      expect(canManageWhitelist("director")).toBe(false);
      expect(canManageWhitelist("hr_admin")).toBe(false);
      expect(canManageWhitelist("hr_member")).toBe(false);
      expect(canManageWhitelist("committee_head")).toBe(false);
      expect(canManageWhitelist("member")).toBe(false);
      expect(canManageWhitelist("attendee")).toBe(false);

      expect(canAssignRoles("master_admin")).toBe(true);
      expect(canAssignRoles("director")).toBe(false);
      expect(canAssignRoles("hr_admin")).toBe(false);
      expect(canAssignRoles("hr_member")).toBe(false);
      expect(canAssignRoles("committee_head")).toBe(false);

      // Only master can manage seasons
      expect(canManageSeasons("master_admin")).toBe(true);
      expect(canManageSeasons("director")).toBe(false);
      expect(canManageSeasons("hr_admin")).toBe(false);
      expect(canManageSeasons("hr_member")).toBe(false);
      expect(canManageSeasons("committee_head")).toBe(false);
    });
  });

  describe("HR Admin, Director, and Master Capabilities", () => {
    it("allows master_admin and hr_admin to assign HR members to committees", () => {
      expect(canAssignHrCommittees("master_admin")).toBe(true);
      expect(canAssignHrCommittees("hr_admin")).toBe(true);
      expect(canAssignHrCommittees("director")).toBe(false);
      expect(canAssignHrCommittees("hr_member")).toBe(false);
      expect(canAssignHrCommittees("committee_head")).toBe(false);
      expect(canAssignHrCommittees("member")).toBe(false);
    });

    it("allows master_admin, director, and hr_admin to view all committees", () => {
      expect(canViewAllCommittees("master_admin")).toBe(true);
      expect(canViewAllCommittees("director")).toBe(true);
      expect(canViewAllCommittees("hr_admin")).toBe(true);
      expect(canViewAllCommittees("hr_member")).toBe(false);
      expect(canViewAllCommittees("committee_head")).toBe(false);
    });

    it("allows master_admin and hr_admin to manage rubrics and publish leaderboard", () => {
      expect(canManageRubrics("master_admin")).toBe(true);
      expect(canManageRubrics("hr_admin")).toBe(true);
      expect(canManageRubrics("director")).toBe(false);
      expect(canManageRubrics("committee_head")).toBe(false);

      expect(canPublishLeaderboard("master_admin")).toBe(true);
      expect(canPublishLeaderboard("hr_admin")).toBe(true);
      expect(canPublishLeaderboard("director")).toBe(false);
      expect(canPublishLeaderboard("hr_member")).toBe(false);
    });
  });

  describe("Committee-Scoped Attendance Permissions", () => {
    it("allows HR admin across all committees, but restricts HR member to their committee", () => {
      expect(canManageCommitteeAttendance(hrAdminUser, commAi)).toBe(true);
      expect(canManageCommitteeAttendance(hrAdminUser, commWeb)).toBe(true);

      // HR member can only manage their assigned committee
      expect(canManageCommitteeAttendance(hrMemberAiUser, commAi)).toBe(true);
      expect(canManageCommitteeAttendance(hrMemberAiUser, commWeb)).toBe(false);

      // Committee heads, members, attendees cannot manage attendance
      expect(canManageCommitteeAttendance(headAiUser, commAi)).toBe(false);
      expect(canManageCommitteeAttendance(memberAiUser, commAi)).toBe(false);
      expect(canManageCommitteeAttendance(attendeeUser, commAi)).toBe(false);
    });
  });

  describe("Committee Head Tasks, Sessions, and Feedback Permissions", () => {
    it("allows committee heads to make sessions, give tasks, and give feedback for their committee only", () => {
      // Sessions
      expect(canManageCommitteeSessions(headAiUser, commAi)).toBe(true);
      expect(canManageCommitteeSessions(headAiUser, commWeb)).toBe(false);

      // Tasks / Assignments
      expect(canManageCommitteeTasks(headAiUser, commAi)).toBe(true);
      expect(canManageCommitteeTasks(headAiUser, commWeb)).toBe(false);
      expect(canManageCommitteeTasks(hrMemberAiUser, commAi)).toBe(true);
      expect(canManageCommitteeTasks(hrMemberAiUser, commWeb)).toBe(false);

      // Feedback: committee head for own committee; hr_member for tracked committee
      expect(canGiveFeedback(headAiUser, commAi)).toBe(true);
      expect(canGiveFeedback(headAiUser, commWeb)).toBe(false);
      expect(canGiveFeedback(hrMemberAiUser, commAi)).toBe(true);
      expect(canGiveFeedback(hrMemberAiUser, commWeb)).toBe(false);
      expect(canGiveFeedback(memberAiUser, commAi)).toBe(false);

      // Official warnings & hidden notes allowed for master, director, hr_admin, hr_member (not committee_head)
      expect(canIssueFeedbackWarnings("master_admin")).toBe(true);
      expect(canIssueFeedbackWarnings("director")).toBe(true);
      expect(canIssueFeedbackWarnings("hr_admin")).toBe(true);
      expect(canIssueFeedbackWarnings("hr_member")).toBe(true);
      expect(canIssueFeedbackWarnings("committee_head")).toBe(false);

      expect(canViewHiddenFeedback("master_admin")).toBe(true);
      expect(canViewHiddenFeedback("director")).toBe(true);
      expect(canViewHiddenFeedback("hr_admin")).toBe(true);
      expect(canViewHiddenFeedback("hr_member")).toBe(true);
      expect(canViewHiddenFeedback("committee_head")).toBe(false);
      expect(canViewHiddenFeedback("member")).toBe(false);
    });

    it("allows HR members to create events/sessions for their assigned committee", () => {
      expect(canManageCommitteeSessions(hrMemberAiUser, commAi)).toBe(true);
      expect(canManageCommitteeSessions(hrMemberAiUser, commWeb)).toBe(false);
    });
  });

  describe("Bonus / Points Override Permissions", () => {
    it("allows master and hr admin everywhere, HR member and committee head for their committee, and blocks directors from editing ledger", () => {
      expect(canAwardBonus(masterUser, commAi)).toBe(true);
      expect(canAwardBonus(hrAdminUser, commWeb)).toBe(true);

      // Director has read-only ledger access and CANNOT edit/award points
      expect(canAwardBonus(directorUser, commAi)).toBe(false);

      // HR member can award bonus to regular members of their committee,
      // but CANNOT award/deduct points for committee heads or other leadership roles
      expect(canAwardBonus(hrMemberAiUser, commAi)).toBe(true);
      expect(canAwardBonus(hrMemberAiUser, commAi, "member")).toBe(true);
      expect(canAwardBonus(hrMemberAiUser, commAi, "committee_head")).toBe(false);
      expect(canAwardBonus(hrMemberAiUser, commAi, "director")).toBe(false);
      expect(canAwardBonus(hrMemberAiUser, commAi, "hr_admin")).toBe(false);
      expect(canAwardBonus(hrMemberAiUser, commWeb)).toBe(false);

      // Master admin & HR admin CAN award bonus to committee heads
      expect(canAwardBonus(masterUser, commAi, "committee_head")).toBe(true);
      expect(canAwardBonus(hrAdminUser, commAi, "committee_head")).toBe(true);

      // HR member cannot verify/grade task submissions belonging to a committee head
      expect(
        canGradeWorkSubmission({
          actor: hrMemberAiUser,
          workType: "task",
          taskCommitteeId: commAi,
          submissionMembershipId: headAiUser.id,
          memberRole: "committee_head",
          memberCommitteeId: commAi,
        })
      ).toBe(false);
      expect(
        canGradeWorkSubmission({
          actor: hrMemberAiUser,
          workType: "task",
          taskCommitteeId: commAi,
          submissionMembershipId: memberAiUser.id,
          memberRole: "member",
          memberCommitteeId: commAi,
        })
      ).toBe(true);

      // Committee head can award bonus to members of their committee
      expect(canAwardBonus(headAiUser, commAi)).toBe(true);
      expect(canAwardBonus(headAiUser, commWeb)).toBe(false);

      // Regular member cannot award bonus
      expect(canAwardBonus(memberAiUser, commAi)).toBe(false);
    });
  });

  describe("HR Operations Portal Access by Module", () => {
    it("determines module visibility for each role in /hr", () => {
      // Seasons module (master_admin for lifecycle + settings; hr_admin for settings)
      expect(canAccessHrModule("master_admin", "seasons")).toBe(true);
      expect(canAccessHrModule("hr_admin", "seasons")).toBe(true);
      expect(canAccessHrModule("director", "seasons")).toBe(false);
      expect(canAccessHrModule("hr_member", "seasons")).toBe(false);
      expect(canAccessHrModule("committee_head", "seasons")).toBe(false);

      // Attendance / Sessions module
      expect(canAccessHrModule("hr_admin", "attendance")).toBe(true);
      expect(canAccessHrModule("hr_member", "attendance")).toBe(true);
      expect(canAccessHrModule("committee_head", "attendance")).toBe(true);
      expect(canAccessHrModule("director", "attendance")).toBe(false);

      // Tasks & Assignments module
      expect(canAccessHrModule("master_admin", "tasks")).toBe(true);
      expect(canAccessHrModule("director", "tasks")).toBe(true);
      expect(canAccessHrModule("hr_admin", "tasks")).toBe(true);
      expect(canAccessHrModule("committee_head", "tasks")).toBe(true);
      expect(canAccessHrModule("hr_member", "tasks")).toBe(true);

      // Ledger / Bonus module (director has read-only access)
      expect(canAccessHrModule("director", "ledger")).toBe(true);
      expect(canAccessHrModule("hr_admin", "ledger")).toBe(true);
      expect(canAccessHrModule("hr_member", "ledger")).toBe(true);
      expect(canAccessHrModule("committee_head", "ledger")).toBe(true);

      // Feedback module (now includes hr_member)
      expect(canAccessHrModule("director", "feedback")).toBe(true);
      expect(canAccessHrModule("hr_admin", "feedback")).toBe(true);
      expect(canAccessHrModule("hr_member", "feedback")).toBe(true);
      expect(canAccessHrModule("committee_head", "feedback")).toBe(true);

      // Publishing module
      expect(canAccessHrModule("master_admin", "publishing")).toBe(true);
      expect(canAccessHrModule("hr_admin", "publishing")).toBe(true);
      expect(canAccessHrModule("director", "publishing")).toBe(false);
      expect(canAccessHrModule("hr_member", "publishing")).toBe(false);
      expect(canAccessHrModule("committee_head", "publishing")).toBe(false);

      // Statistics module (accessible to every role that enters /hr, blocked for member/attendee)
      expect(canAccessHrModule("master_admin", "statistics")).toBe(true);
      expect(canAccessHrModule("director", "statistics")).toBe(true);
      expect(canAccessHrModule("hr_admin", "statistics")).toBe(true);
      expect(canAccessHrModule("hr_member", "statistics")).toBe(true);
      expect(canAccessHrModule("committee_head", "statistics")).toBe(true);
      expect(canAccessHrModule("member", "statistics")).toBe(false);
      expect(canAccessHrModule("attendee", "statistics")).toBe(false);

      // Season switching on statistics (chapter-wide admin roles only)
      expect(canSwitchStatisticsSeason("master_admin")).toBe(true);
      expect(canSwitchStatisticsSeason("hr_admin")).toBe(true);
      expect(canSwitchStatisticsSeason("director")).toBe(false);
      expect(canSwitchStatisticsSeason("hr_member")).toBe(false);
      expect(canSwitchStatisticsSeason("committee_head")).toBe(false);
      expect(canSwitchStatisticsSeason("member")).toBe(false);

      // Contact Inquiries module (strictly master_admin only)
      expect(canAccessHrModule("master_admin", "inquiries")).toBe(true);
      expect(canAccessHrModule("hr_admin", "inquiries")).toBe(false);
      expect(canAccessHrModule("director", "inquiries")).toBe(false);
      expect(canAccessHrModule("hr_member", "inquiries")).toBe(false);
      expect(canAccessHrModule("committee_head", "inquiries")).toBe(false);
      expect(canAccessHrModule("member", "inquiries")).toBe(false);
      expect(canAccessHrModule("attendee", "inquiries")).toBe(false);
    });
  });

  describe("Task Delegation Hierarchy (Director, Head, HR Admin, HR Member)", () => {
    it("allows directors to assign assignments to heads, HR admins, and members — but never grade/manage tasks", () => {
      // Director assigning to Committee Head
      expect(canAssignTaskToRole("director", "committee_head", "assignment")).toBe(true);
      expect(canAssignTask(directorUser, headAiUser, "assignment")).toBe(true);
      expect(canReceiveTasksFromRole("committee_head", "director")).toBe(true);

      // Director assigning to HR Admin
      expect(canAssignTaskToRole("director", "hr_admin", "assignment")).toBe(true);
      expect(canAssignTask(directorUser, hrAdminUser, "assignment")).toBe(true);
      expect(canReceiveTasksFromRole("hr_admin", "director")).toBe(true);

      // Director CAN assign assignments directly to regular members too
      expect(canAssignTaskToRole("director", "member", "assignment")).toBe(true);
      expect(canAssignTask(directorUser, memberAiUser, "assignment")).toBe(true);

      // Director CANNOT grade or toggle HR tasks
      expect(canManageWorkItem(directorUser, "assignment", commAi)).toBe(true);
      expect(canManageWorkItem(directorUser, "task", commAi)).toBe(false);
    });

    it("restricts HR admin assignments to HR committee (hr_member) while allowing HR admin tasks to everyone", () => {
      // Assignments: HR committee (hr_member) only
      expect(canAssignTaskToRole("hr_admin", "hr_member", "assignment")).toBe(true);
      expect(canAssignTask(hrAdminUser, hrMemberAiUser, "assignment")).toBe(true);
      expect(canAssignTaskToRole("hr_admin", "member", "assignment")).toBe(false);
      expect(canAssignTaskToRole("hr_admin", "committee_head", "assignment")).toBe(false);
      expect(canAssignTask(hrAdminUser, memberAiUser, "assignment")).toBe(false);

      // Tasks: operational members & heads (never master_admin, director, or hr_admin)
      expect(canAssignTaskToRole("hr_admin", "hr_member", "task")).toBe(true);
      expect(canAssignTaskToRole("hr_admin", "member", "task")).toBe(true);
      expect(canAssignTaskToRole("hr_admin", "committee_head", "task")).toBe(true);
      expect(canAssignTaskToRole("hr_admin", "director", "task")).toBe(false);
      expect(canAssignTaskToRole("hr_admin", "master_admin", "task")).toBe(false);
      expect(canAssignTaskToRole("hr_admin", "hr_admin", "task")).toBe(false);
      expect(canAssignTask(hrAdminUser, headAiUser, "task")).toBe(true);
      expect(canAssignTask(hrAdminUser, memberAiUser, "task")).toBe(true);
      expect(canReceiveTasksFromRole("hr_member", "hr_admin")).toBe(true);
    });

    it("separates work-item management by role (head=assignments, hr_member=tasks)", () => {
      expect(canManageWorkItem(headAiUser, "assignment", commAi)).toBe(true);
      expect(canManageWorkItem(headAiUser, "task", commAi)).toBe(false);
      expect(canManageWorkItem(hrMemberAiUser, "task", commAi)).toBe(true);
      expect(canManageWorkItem(hrMemberAiUser, "assignment", commAi)).toBe(false);
      expect(canManageWorkItem(hrAdminUser, "task", commWeb)).toBe(true);
      expect(canManageWorkItem(hrAdminUser, "assignment", "comm-hr")).toBe(true);
      expect(canManageWorkItem(hrAdminUser, "assignment", commWeb)).toBe(false);
    });

    it("allows committee head to assign tasks to members in their committee", () => {
      expect(canAssignTaskToRole("committee_head", "member")).toBe(true);
      expect(canAssignTask(headAiUser, memberAiUser)).toBe(true);
      expect(canReceiveTasksFromRole("member", "committee_head")).toBe(true);

      // Head cannot assign tasks to members in another committee
      const memberWebUser: UserPermissionContext = {
        id: "usr-web",
        email: "web@cu.edu.eg",
        role: "member",
        committeeId: commWeb,
      };
      expect(canAssignTask(headAiUser, memberWebUser)).toBe(false);
    });

    it("blocks assigning work to admin-only roles (master_admin, director) while keeping hr_admin assignable by overseeing director/master", () => {
      expect(canAssignTaskToRole("master_admin", "master_admin")).toBe(false);
      expect(canAssignTaskToRole("master_admin", "director")).toBe(false);
      expect(canAssignTaskToRole("master_admin", "hr_admin")).toBe(true);
      expect(canAssignTaskToRole("master_admin", "committee_head")).toBe(true);
      expect(canAssignTaskToRole("master_admin", "hr_member")).toBe(true);
      expect(canAssignTaskToRole("master_admin", "member")).toBe(true);
      expect(canAssignTaskToRole("director", "director", "assignment")).toBe(false);
      expect(canAssignTaskToRole("director", "master_admin", "assignment")).toBe(false);
      expect(canAssignTaskToRole("director", "hr_admin", "assignment")).toBe(true);
    });

    it("enforces Assignments vs Tasks role rules (only master_admin and hr_admin can give both)", () => {
      expect(getAllowedWorkTypesForRole("director")).toEqual(["assignment"]);
      expect(getAllowedWorkTypesForRole("committee_head")).toEqual(["assignment"]);
      expect(getAllowedWorkTypesForRole("hr_member")).toEqual(["task"]);
      expect(getAllowedWorkTypesForRole("hr_admin")).toEqual(["assignment", "task"]);
      expect(getAllowedWorkTypesForRole("master_admin")).toEqual(["assignment", "task"]);

      expect(canCreateWorkType("director", "assignment")).toBe(true);
      expect(canCreateWorkType("director", "task")).toBe(false);
      expect(canCreateWorkType("committee_head", "assignment")).toBe(true);
      expect(canCreateWorkType("committee_head", "task")).toBe(false);
      expect(canCreateWorkType("hr_member", "task")).toBe(true);
      expect(canCreateWorkType("hr_member", "assignment")).toBe(false);
      expect(canCreateWorkType("hr_admin", "assignment")).toBe(true);
      expect(canCreateWorkType("hr_admin", "task")).toBe(true);
      expect(canCreateWorkType("master_admin", "assignment")).toBe(true);
      expect(canCreateWorkType("master_admin", "task")).toBe(true);

      // HR member can assign tasks to members of their own committee only
      expect(canAssignTask(hrMemberAiUser, memberAiUser)).toBe(true);
      expect(
        canAssignTask(hrMemberAiUser, {
          id: "usr-web",
          email: "web@cu.edu.eg",
          role: "member",
          committeeId: commWeb,
        })
      ).toBe(false);
    });
  });

  describe("Grading Visibility & Track Director Scoping", () => {
    const commDesign = "comm-graphic-design";
    const commMedia = "comm-media";
    const commHr = "comm-hr";
    const creativeTrackIds = new Set([commDesign, commMedia]);

    const creativeDirector: UserPermissionContext = {
      id: "usr-creative-dir",
      email: "creative.dir@cu.edu.eg",
      role: "director",
      committeeId: null,
    };

    it("excludes out-of-track committee assignments from Creative Director even when an assignee belongs to a Creative committee", () => {
      expect(
        resolveWorkScopeCommitteeId({
          taskCommitteeId: commAi,
          memberCommitteeId: commDesign,
          memberRole: "member",
          hrCommitteeId: commHr,
        })
      ).toBe(commAi);

      expect(
        canTaskHaveGradeableSubmissions({
          actor: creativeDirector,
          workType: "assignment",
          taskCommitteeId: commAi,
          directorTrackCommitteeIds: creativeTrackIds,
          hrCommitteeId: commHr,
        })
      ).toBe(false);

      expect(
        canGradeWorkSubmission({
          actor: creativeDirector,
          workType: "assignment",
          taskCommitteeId: commAi,
          submissionMembershipId: "mem-design-1",
          memberRole: "member",
          memberCommitteeId: commDesign,
          directorTrackCommitteeIds: creativeTrackIds,
          hrCommitteeId: commHr,
        })
      ).toBe(false);
    });

    it("allows Creative Director to see and grade assignments in Creative committees and Creative assignees on branch-wide assignments only", () => {
      expect(
        canTaskHaveGradeableSubmissions({
          actor: creativeDirector,
          workType: "assignment",
          taskCommitteeId: commDesign,
          directorTrackCommitteeIds: creativeTrackIds,
          hrCommitteeId: commHr,
        })
      ).toBe(true);
      expect(
        canGradeWorkSubmission({
          actor: creativeDirector,
          workType: "assignment",
          taskCommitteeId: commDesign,
          submissionMembershipId: "mem-design-1",
          memberRole: "member",
          memberCommitteeId: commDesign,
          directorTrackCommitteeIds: creativeTrackIds,
          hrCommitteeId: commHr,
        })
      ).toBe(true);

      // Branch-wide assignment (taskCommitteeId = null): only Creative assignees are gradeable
      expect(
        canTaskHaveGradeableSubmissions({
          actor: creativeDirector,
          workType: "assignment",
          taskCommitteeId: null,
          directorTrackCommitteeIds: creativeTrackIds,
          hrCommitteeId: commHr,
        })
      ).toBe(true);
      expect(
        canGradeWorkSubmission({
          actor: creativeDirector,
          workType: "assignment",
          taskCommitteeId: null,
          submissionMembershipId: "mem-media-head",
          memberRole: "committee_head",
          memberCommitteeId: commMedia,
          directorTrackCommitteeIds: creativeTrackIds,
          hrCommitteeId: commHr,
        })
      ).toBe(true);
      expect(
        canGradeWorkSubmission({
          actor: creativeDirector,
          workType: "assignment",
          taskCommitteeId: null,
          submissionMembershipId: "mem-ai-head",
          memberRole: "committee_head",
          memberCommitteeId: commAi,
          directorTrackCommitteeIds: creativeTrackIds,
          hrCommitteeId: commHr,
        })
      ).toBe(false);
      expect(
        canGradeWorkSubmission({
          actor: creativeDirector,
          workType: "assignment",
          taskCommitteeId: null,
          submissionMembershipId: "mem-hr-admin",
          memberRole: "hr_admin",
          memberCommitteeId: null,
          directorTrackCommitteeIds: creativeTrackIds,
          hrCommitteeId: commHr,
        })
      ).toBe(false);

      // Directors never grade HR tasks or their own submissions
      expect(
        canTaskHaveGradeableSubmissions({
          actor: creativeDirector,
          workType: "task",
          taskCommitteeId: commDesign,
          directorTrackCommitteeIds: creativeTrackIds,
          hrCommitteeId: commHr,
        })
      ).toBe(false);
      expect(
        canGradeWorkSubmission({
          actor: creativeDirector,
          workType: "assignment",
          taskCommitteeId: commDesign,
          submissionMembershipId: creativeDirector.id,
          memberRole: "director",
          memberCommitteeId: commDesign,
          directorTrackCommitteeIds: creativeTrackIds,
          hrCommitteeId: commHr,
        })
      ).toBe(false);
    });

    it("allows HR Admin with null committeeId to grade HR assignments via hrCommitteeId fallback while excluding non-HR assignments", () => {
      const hrAdminNoComm: UserPermissionContext = {
        id: "usr-hr-admin-null",
        email: "hr.lead@cu.edu.eg",
        role: "hr_admin",
        committeeId: null,
      };

      expect(
        canGradeWorkSubmission({
          actor: hrAdminNoComm,
          workType: "assignment",
          taskCommitteeId: null,
          submissionMembershipId: "mem-hr-1",
          memberRole: "hr_member",
          memberCommitteeId: commHr,
          hrCommitteeId: commHr,
        })
      ).toBe(true);

      expect(
        canGradeWorkSubmission({
          actor: hrAdminNoComm,
          workType: "assignment",
          taskCommitteeId: commDesign,
          submissionMembershipId: "mem-design-1",
          memberRole: "member",
          memberCommitteeId: commDesign,
          hrCommitteeId: commHr,
        })
      ).toBe(false);
    });
  });

  describe("Session Online Link Requirements & Instructor Eligibility", () => {
    it("requires web conferencing link on online sessions only for non-admin operational roles", () => {
      expect(isWebConferencingRequiredForRole("committee_head", "online")).toBe(true);
      expect(isWebConferencingRequiredForRole("hr_member", "online")).toBe(true);
      expect(isWebConferencingRequiredForRole("hr_admin", "online")).toBe(false);
      expect(isWebConferencingRequiredForRole("director", "online")).toBe(false);
      expect(isWebConferencingRequiredForRole("master_admin", "online")).toBe(false);

      // Never required on offline sessions
      expect(isWebConferencingRequiredForRole("committee_head", "offline")).toBe(false);
      expect(isWebConferencingRequiredForRole("hr_member", "offline")).toBe(false);
    });

    it("restricts committee session instructors to active heads of that committee and branch-wide instructors to masters, directors, and hr_admins", () => {
      // Committee session: only committee_head of that committee
      expect(
        isEligibleSessionInstructor(
          { role: "committee_head", committeeId: commAi, isActive: true },
          commAi
        )
      ).toBe(true);
      expect(
        isEligibleSessionInstructor(
          { role: "committee_head", committeeId: commWeb, isActive: true },
          commAi
        )
      ).toBe(false);
      expect(
        isEligibleSessionInstructor(
          { role: "member", committeeId: commAi, isActive: true },
          commAi
        )
      ).toBe(false);
      expect(
        isEligibleSessionInstructor(
          { role: "hr_admin", committeeId: null, isActive: true },
          commAi
        )
      ).toBe(false);
      expect(
        isEligibleSessionInstructor(
          { role: "hr_admin", committeeId: "comm-hr", isActive: true },
          "comm-hr"
        )
      ).toBe(true);
      expect(
        isEligibleSessionInstructor(
          { role: "hr_admin", committeeId: null, isActive: true },
          "comm-hr",
          "comm-hr"
        )
      ).toBe(true);
      expect(
        isEligibleSessionInstructor(
          { role: "hr_admin", committeeId: null, isActive: true },
          commAi,
          "comm-hr"
        )
      ).toBe(false);
      expect(
        isEligibleSessionInstructor(
          { role: "committee_head", committeeId: commAi, isActive: false },
          commAi
        )
      ).toBe(false);

      // Branch-wide session: master_admin, director, hr_admin only
      expect(
        isEligibleSessionInstructor(
          { role: "master_admin", committeeId: null, isActive: true },
          null
        )
      ).toBe(true);
      expect(
        isEligibleSessionInstructor(
          { role: "director", committeeId: null, isActive: true },
          null
        )
      ).toBe(true);
      expect(
        isEligibleSessionInstructor(
          { role: "hr_admin", committeeId: "comm-hr", isActive: true },
          null
        )
      ).toBe(true);
      expect(
        isEligibleSessionInstructor(
          { role: "committee_head", committeeId: commAi, isActive: true },
          null
        )
      ).toBe(false);
      expect(
        isEligibleSessionInstructor(
          { role: "hr_member", committeeId: "comm-hr", isActive: true },
          null
        )
      ).toBe(false);
      expect(
        isEligibleSessionInstructor(
          { role: "member", committeeId: commAi, isActive: true },
          null
        )
      ).toBe(false);
    });

    it("lets hr_member view tracked-committee member assignments read-only without grading or seeing head assignments", () => {
      const hrTrackedAi: UserPermissionContext = {
        id: "m-hr-ai",
        personId: "p-hr",
        email: "hr.ai@cu.edu.eg",
        role: "hr_member",
        committeeId: "comm-hr",
        trackedCommitteeId: commAi,
      };
      const hrUnassigned: UserPermissionContext = {
        id: "m-hr-none",
        personId: "p-hr-none",
        email: "hr.none@cu.edu.eg",
        role: "hr_member",
        committeeId: "comm-hr",
        trackedCommitteeId: null,
      };

      // Task pre-filter allows member-scoped assignments in tracked committee
      expect(
        canTaskHaveVisibleSubmissions({
          actor: hrTrackedAi,
          workType: "assignment",
          taskCommitteeId: commAi,
        })
      ).toBe(true);
      expect(
        canTaskHaveVisibleSubmissions({
          actor: hrTrackedAi,
          workType: "assignment",
          taskCommitteeId: commWeb,
        })
      ).toBe(false);
      expect(
        canTaskHaveVisibleSubmissions({
          actor: hrUnassigned,
          workType: "assignment",
          taskCommitteeId: commAi,
        })
      ).toBe(false);

      // Submission-level view: regular member in tracked committee is visible
      expect(
        canViewWorkSubmission({
          actor: hrTrackedAi,
          workType: "assignment",
          taskCommitteeId: commAi,
          submissionMembershipId: "m-ai-1",
          submissionPersonId: "p-ai-1",
          memberRole: "member",
          memberCommitteeId: commAi,
        })
      ).toBe(true);

      // Still NOT gradeable or creatable by hr_member
      expect(
        canGradeWorkSubmission({
          actor: hrTrackedAi,
          workType: "assignment",
          taskCommitteeId: commAi,
          submissionMembershipId: "m-ai-1",
          submissionPersonId: "p-ai-1",
          memberRole: "member",
          memberCommitteeId: commAi,
        })
      ).toBe(false);
      expect(canCreateWorkType("hr_member", "assignment")).toBe(false);

      // Read-only visibility ALSO includes assignments given to committee heads they follow
      // (both committee-scoped and branch-wide `all_heads` assignments), still non-gradeable
      expect(
        canViewWorkSubmission({
          actor: hrTrackedAi,
          workType: "assignment",
          taskCommitteeId: commAi,
          submissionMembershipId: "m-head-ai",
          submissionPersonId: "p-head-ai",
          memberRole: "committee_head",
          memberCommitteeId: commAi,
        })
      ).toBe(true);
      expect(
        canViewWorkSubmission({
          actor: hrTrackedAi,
          workType: "assignment",
          taskCommitteeId: null,
          submissionMembershipId: "m-head-ai",
          submissionPersonId: "p-head-ai",
          memberRole: "committee_head",
          memberCommitteeId: commAi,
        })
      ).toBe(true);
      expect(
        canGradeWorkSubmission({
          actor: hrTrackedAi,
          workType: "assignment",
          taskCommitteeId: commAi,
          submissionMembershipId: "m-head-ai",
          submissionPersonId: "p-head-ai",
          memberRole: "committee_head",
          memberCommitteeId: commAi,
        })
      ).toBe(false);
      // Heads in OTHER committees remain hidden from hr_member
      expect(
        canViewWorkSubmission({
          actor: hrTrackedAi,
          workType: "assignment",
          taskCommitteeId: null,
          submissionMembershipId: "m-head-web",
          submissionPersonId: "p-head-web",
          memberRole: "committee_head",
          memberCommitteeId: commWeb,
        })
      ).toBe(false);

      // Never exposes hr_member's own submission across another hat
      expect(
        canViewWorkSubmission({
          actor: hrTrackedAi,
          workType: "assignment",
          taskCommitteeId: commAi,
          submissionMembershipId: "m-ai-self",
          submissionPersonId: "p-hr",
          memberRole: "member",
          memberCommitteeId: commAi,
        })
      ).toBe(false);

      // Never exposes assignments from another committee or HR home committee
      expect(
        canViewWorkSubmission({
          actor: hrTrackedAi,
          workType: "assignment",
          taskCommitteeId: commWeb,
          submissionMembershipId: "m-web-1",
          submissionPersonId: "p-web-1",
          memberRole: "member",
          memberCommitteeId: commWeb,
        })
      ).toBe(false);
      expect(
        canViewWorkSubmission({
          actor: hrTrackedAi,
          workType: "assignment",
          taskCommitteeId: "comm-hr",
          submissionMembershipId: "m-hr-other",
          submissionPersonId: "p-hr-other",
          memberRole: "member",
          memberCommitteeId: "comm-hr",
        })
      ).toBe(false);
    });

    it("restricts committee_head feedback and bonus awards strictly to regular members (never co-heads or leadership)", () => {
      expect(canGiveFeedback(headAiUser, commAi, "member")).toBe(true);
      expect(canGiveFeedback(headAiUser, commAi, "committee_head")).toBe(false);
      expect(canGiveFeedback(headAiUser, commAi, "hr_admin")).toBe(false);
      expect(canGiveFeedback(headAiUser, commAi, "director")).toBe(false);

      expect(canAwardBonus(headAiUser, commAi, "member")).toBe(true);
      expect(canAwardBonus(headAiUser, commAi, "committee_head")).toBe(false);
      expect(canAwardBonus(headAiUser, commAi, "hr_admin")).toBe(false);
      expect(canAwardBonus(headAiUser, commAi, "director")).toBe(false);
    });

    it("lets hr_admin make/grade assignments for hr_members and SEE (read-only) assignments for all other committees", () => {
      const hrComm = "comm-hr";
      const hrAdminCtx = {
        id: "m-hr-admin",
        personId: "p-hr-admin",
        email: "hr.admin@embs.org",
        role: "hr_admin" as const,
        committeeId: hrComm,
      };

      // Can create & grade assignments for HR members
      expect(canCreateWorkType("hr_admin", "assignment")).toBe(true);
      expect(
        canAssignTask(
          hrAdminCtx,
          { id: "m-hr-1", email: "hr1@embs.org", role: "hr_member", committeeId: hrComm },
          "assignment"
        )
      ).toBe(true);
      expect(
        canAssignTask(
          hrAdminCtx,
          { id: "m-ai-1", email: "ai1@embs.org", role: "member", committeeId: commAi },
          "assignment"
        )
      ).toBe(false);
      expect(
        canGradeWorkSubmission({
          actor: hrAdminCtx,
          workType: "assignment",
          taskCommitteeId: hrComm,
          submissionMembershipId: "m-hr-1",
          submissionPersonId: "p-hr-1",
          memberRole: "hr_member",
          memberCommitteeId: hrComm,
          hrCommitteeId: hrComm,
        })
      ).toBe(true);

      // Can SEE (read-only) assignments for ALL other committees (members and heads)
      expect(
        canTaskHaveVisibleSubmissions({
          actor: hrAdminCtx,
          workType: "assignment",
          taskCommitteeId: commAi,
          hrCommitteeId: hrComm,
        })
      ).toBe(true);
      expect(
        canViewWorkSubmission({
          actor: hrAdminCtx,
          workType: "assignment",
          taskCommitteeId: commAi,
          submissionMembershipId: "m-ai-1",
          submissionPersonId: "p-ai-1",
          memberRole: "member",
          memberCommitteeId: commAi,
          hrCommitteeId: hrComm,
        })
      ).toBe(true);
      expect(
        canViewWorkSubmission({
          actor: hrAdminCtx,
          workType: "assignment",
          taskCommitteeId: null,
          submissionMembershipId: "m-head-web",
          submissionPersonId: "p-head-web",
          memberRole: "committee_head",
          memberCommitteeId: commWeb,
          hrCommitteeId: hrComm,
        })
      ).toBe(true);

      // Still CANNOT grade other committees' assignments or see/grade own assignment in grading table
      expect(
        canGradeWorkSubmission({
          actor: hrAdminCtx,
          workType: "assignment",
          taskCommitteeId: commAi,
          submissionMembershipId: "m-ai-1",
          submissionPersonId: "p-ai-1",
          memberRole: "member",
          memberCommitteeId: commAi,
          hrCommitteeId: hrComm,
        })
      ).toBe(false);
      expect(
        canViewWorkSubmission({
          actor: hrAdminCtx,
          workType: "assignment",
          taskCommitteeId: null,
          submissionMembershipId: "m-hr-admin",
          submissionPersonId: "p-hr-admin",
          memberRole: "hr_admin",
          memberCommitteeId: hrComm,
          hrCommitteeId: hrComm,
        })
      ).toBe(false);

      // committee_head still cannot view or grade a co-head's submission on a branch-wide all_heads assignment
      expect(
        canViewWorkSubmission({
          actor: headAiUser,
          workType: "assignment",
          taskCommitteeId: null,
          submissionMembershipId: "m-head-ai-2",
          submissionPersonId: "p-head-ai-2",
          memberRole: "committee_head",
          memberCommitteeId: commAi,
        })
      ).toBe(false);
    });
  });
});
