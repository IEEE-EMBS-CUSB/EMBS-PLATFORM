import { describe, expect, it } from "vitest";
import {
  canAccessHrModule,
  canAssignAttendeeInstructors,
  canAssignTask,
  canAwardBonus,
  canGiveFeedback,
  canGradeWorkSubmission,
  canIssueFeedbackWarnings,
  canManageCommitteeAttendance,
  canManageCommitteeSessions,
  canManageWorkItem,
  canOperateOnAudience,
  canViewHiddenFeedback,
  canViewWorkSubmission,
  getOperationalCommitteeScope,
  isEligibleSessionInstructor,
  type UserPermissionContext,
} from "../permissions";
import { buildContextPickerModel } from "../context-picker";
import {
  resolveContextSwitch,
  resolveDestinationForContext,
  type EligibleContextOption,
} from "@/services/context.service";
import {
  createSessionForMember,
  decodeSessionToken,
  encodeSessionToken,
  switchSessionMembership,
} from "@/services/session.service";

describe("Attendee & Workshop Audience Permissions (Phase 2 TDD)", () => {
  const aiCommId = "comm-ai";
  const embCommId = "comm-emb";

  const instructorCtx: UserPermissionContext = {
    id: "mem-instructor",
    personId: "person-1",
    email: "inst@embs.org",
    role: "member",
    committeeId: aiCommId,
    instructedCommitteeId: aiCommId,
  };

  const hrMembersOnlyCtx: UserPermissionContext = {
    id: "mem-hr-1",
    personId: "person-hr-1",
    email: "hr1@embs.org",
    role: "hr_member",
    committeeId: "comm-hr",
    trackedCommitteeId: aiCommId,
    trackedAudience: "members",
  };

  const hrAttendeesOnlyCtx: UserPermissionContext = {
    id: "mem-hr-1",
    personId: "person-hr-1",
    email: "hr1@embs.org",
    role: "hr_member",
    committeeId: "comm-hr",
    trackedCommitteeId: aiCommId,
    trackedAudience: "attendees",
  };

  const headCtx: UserPermissionContext = {
    id: "mem-head-ai",
    personId: "person-head-ai",
    email: "head@embs.org",
    role: "committee_head",
    committeeId: aiCommId,
  };

  it("isolates assigned member instructors strictly to attendees of their instructed committee", () => {
    expect(getOperationalCommitteeScope(instructorCtx)).toBe(aiCommId);
    expect(canOperateOnAudience(instructorCtx, "attendees")).toBe(true);
    expect(canOperateOnAudience(instructorCtx, "members")).toBe(false);

    // Sessions: attendees in AI allowed; members in AI and attendees in Embedded blocked
    expect(canManageCommitteeSessions(instructorCtx, aiCommId, "attendees")).toBe(true);
    expect(canManageCommitteeSessions(instructorCtx, aiCommId, "members")).toBe(false);
    expect(canManageCommitteeSessions(instructorCtx, embCommId, "attendees")).toBe(false);

    // Attendance sheets/QR: HR-only (instructors create sessions, HR manages attendance)
    expect(canManageCommitteeAttendance(instructorCtx, aiCommId, "attendees")).toBe(false);

    // Assignments: can manage attendee assignments in AI only (never tasks, never member assignments)
    expect(canManageWorkItem(instructorCtx, "assignment", aiCommId, "attendees")).toBe(true);
    expect(canManageWorkItem(instructorCtx, "assignment", aiCommId, "members")).toBe(false);
    expect(canManageWorkItem(instructorCtx, "task", aiCommId, "attendees")).toBe(false);

    // Assign task/assignment
    const attendeeTarget: UserPermissionContext = {
      id: "mem-att-ai",
      personId: "person-att-1",
      email: "att@embs.org",
      role: "attendee",
      committeeId: aiCommId,
    };
    const memberTarget: UserPermissionContext = {
      id: "mem-peer-ai",
      personId: "person-peer-1",
      email: "peer@embs.org",
      role: "member",
      committeeId: aiCommId,
    };
    expect(canAssignTask(instructorCtx, attendeeTarget, "assignment")).toBe(true);
    expect(canAssignTask(instructorCtx, memberTarget, "assignment")).toBe(false);
    expect(canAssignTask(instructorCtx, attendeeTarget, "task")).toBe(false);

    // Bonuses and public feedback: attendees in AI only
    expect(canAwardBonus(instructorCtx, aiCommId, "attendee")).toBe(true);
    expect(canAwardBonus(instructorCtx, aiCommId, "member")).toBe(false);
    expect(canAwardBonus(instructorCtx, embCommId, "attendee")).toBe(false);
    expect(canGiveFeedback(instructorCtx, aiCommId, "attendee")).toBe(true);
    expect(canGiveFeedback(instructorCtx, aiCommId, "member")).toBe(false);

    // Never warnings or hidden HR notes
    expect(canIssueFeedbackWarnings(instructorCtx.role)).toBe(false);
    expect(canViewHiddenFeedback(instructorCtx.role)).toBe(false);

    // Self-grading guard across hats (same personId)
    expect(
      canGradeWorkSubmission({
        actor: instructorCtx,
        workType: "assignment",
        audience: "attendees",
        taskCommitteeId: aiCommId,
        submissionMembershipId: "mem-att-same-person",
        submissionPersonId: "person-1",
        memberRole: "attendee",
        memberCommitteeId: aiCommId,
      })
    ).toBe(false);

    // Can grade another person's attendee submission in AI
    expect(
      canGradeWorkSubmission({
        actor: instructorCtx,
        workType: "assignment",
        audience: "attendees",
        taskCommitteeId: aiCommId,
        submissionMembershipId: "mem-att-ai",
        submissionPersonId: "person-att-1",
        memberRole: "attendee",
        memberCommitteeId: aiCommId,
      })
    ).toBe(true);

    // Module visibility for member instructor
    expect(canAccessHrModule("member", "attendance", { isAttendeeInstructor: true })).toBe(true);
    expect(canAccessHrModule("member", "tasks", { isAttendeeInstructor: true })).toBe(true);
    expect(canAccessHrModule("member", "ledger", { isAttendeeInstructor: true })).toBe(true);
    expect(canAccessHrModule("member", "feedback", { isAttendeeInstructor: true })).toBe(true);
    expect(canAccessHrModule("member", "statistics", { isAttendeeInstructor: true })).toBe(true);
    expect(canAccessHrModule("member", "roster", { isAttendeeInstructor: true })).toBe(false);
    expect(canAccessHrModule("member", "publishing", { isAttendeeInstructor: true })).toBe(false);
    expect(canAccessHrModule("member", "seasons", { isAttendeeInstructor: true })).toBe(false);
    expect(canAccessHrModule("member", "committees", { isAttendeeInstructor: true })).toBe(false);
  });

  it("strictly separates HR member tracking of members vs attendees even on the same committee", () => {
    expect(canOperateOnAudience(hrMembersOnlyCtx, "members")).toBe(true);
    expect(canOperateOnAudience(hrMembersOnlyCtx, "attendees")).toBe(false);
    expect(canOperateOnAudience(hrAttendeesOnlyCtx, "attendees")).toBe(true);
    expect(canOperateOnAudience(hrAttendeesOnlyCtx, "members")).toBe(false);

    // Sessions & attendance
    expect(canManageCommitteeSessions(hrMembersOnlyCtx, aiCommId, "members")).toBe(true);
    expect(canManageCommitteeSessions(hrMembersOnlyCtx, aiCommId, "attendees")).toBe(false);
    expect(canManageCommitteeAttendance(hrMembersOnlyCtx, aiCommId, "attendees")).toBe(false);
    expect(canManageCommitteeAttendance(hrAttendeesOnlyCtx, aiCommId, "attendees")).toBe(true);
    expect(canManageCommitteeAttendance(hrAttendeesOnlyCtx, aiCommId, "members")).toBe(false);

    // HR tasks
    expect(canManageWorkItem(hrMembersOnlyCtx, "task", aiCommId, "members")).toBe(true);
    expect(canManageWorkItem(hrMembersOnlyCtx, "task", aiCommId, "attendees")).toBe(false);
    expect(canManageWorkItem(hrAttendeesOnlyCtx, "task", aiCommId, "attendees")).toBe(true);
    expect(canManageWorkItem(hrAttendeesOnlyCtx, "task", aiCommId, "members")).toBe(false);

    // Read-only visibility of assignments respects audience
    expect(
      canViewWorkSubmission({
        actor: hrAttendeesOnlyCtx,
        workType: "assignment",
        audience: "attendees",
        taskCommitteeId: aiCommId,
        submissionMembershipId: "mem-att-ai",
        submissionPersonId: "person-att-1",
        memberRole: "attendee",
        memberCommitteeId: aiCommId,
      })
    ).toBe(true);
    expect(
      canViewWorkSubmission({
        actor: hrMembersOnlyCtx,
        workType: "assignment",
        audience: "attendees",
        taskCommitteeId: aiCommId,
        submissionMembershipId: "mem-att-ai",
        submissionPersonId: "person-att-1",
        memberRole: "attendee",
        memberCommitteeId: aiCommId,
      })
    ).toBe(false);

    // Bonuses & feedback respect trackedAudience
    expect(canAwardBonus(hrMembersOnlyCtx, aiCommId, "member")).toBe(true);
    expect(canAwardBonus(hrMembersOnlyCtx, aiCommId, "attendee")).toBe(false);
    expect(canAwardBonus(hrAttendeesOnlyCtx, aiCommId, "attendee")).toBe(true);
    expect(canAwardBonus(hrAttendeesOnlyCtx, aiCommId, "member")).toBe(false);
    expect(canGiveFeedback(hrAttendeesOnlyCtx, aiCommId, "attendee")).toBe(true);
    expect(canGiveFeedback(hrAttendeesOnlyCtx, aiCommId, "member")).toBe(false);
  });

  it("allows heads, directors, and master_admin to assign attendee instructors and manage both audiences", () => {
    expect(canAccessHrModule("committee_head", "roster")).toBe(true);
    expect(canAssignAttendeeInstructors(headCtx, aiCommId)).toBe(true);
    expect(canAssignAttendeeInstructors(headCtx, embCommId)).toBe(false);
    expect(canAssignAttendeeInstructors(instructorCtx, aiCommId)).toBe(false);
    expect(canManageCommitteeSessions(headCtx, aiCommId, "attendees")).toBe(true);
    expect(canManageWorkItem(headCtx, "assignment", aiCommId, "attendees")).toBe(true);
    expect(canAwardBonus(headCtx, aiCommId, "attendee")).toBe(true);

    // Assigned member is eligible session instructor ONLY on attendee sessions
    expect(
      isEligibleSessionInstructor(
        { id: "mem-instructor", role: "member", committeeId: aiCommId, isActive: true },
        aiCommId,
        null,
        { audience: "attendees", attendeeInstructorMembershipIds: new Set(["mem-instructor"]) }
      )
    ).toBe(true);
    expect(
      isEligibleSessionInstructor(
        { id: "mem-instructor", role: "member", committeeId: aiCommId, isActive: true },
        aiCommId,
        null,
        { audience: "members", attendeeInstructorMembershipIds: new Set(["mem-instructor"]) }
      )
    ).toBe(false);
  });

  it("encodes and switches trackedAudience and instructedCommitteeId cleanly in session & context picker", () => {
    const baseSession = createSessionForMember({
      id: "mem-hr-1",
      personId: "person-hr-1",
      fullName: "Salma HR",
      role: "hr_member",
      trackedCommitteeId: aiCommId,
      trackedAudience: "attendees",
    });
    const decoded = decodeSessionToken(encodeSessionToken(baseSession));
    expect(decoded?.trackedCommitteeId).toBe(aiCommId);
    expect(decoded?.trackedAudience).toBe("attendees");

    const switchedToInstructor = switchSessionMembership(baseSession, {
      id: "mem-instructor",
      fullName: "Salma HR",
      role: "member",
      instructedCommitteeId: aiCommId,
    });
    const decodedInst = decodeSessionToken(encodeSessionToken(switchedToInstructor));
    expect(decodedInst?.instructedCommitteeId).toBe(aiCommId);
    expect(decodedInst?.trackedAudience).toBeNull();

    const hrContext: EligibleContextOption = {
      membershipId: "mem-hr-1",
      personId: "person-hr-1",
      seasonId: "s-1",
      seasonName: "2026/2027",
      seasonStatus: "active",
      role: "hr_member",
      committeeId: "comm-hr",
      committeeName: "Human Resources",
      committeeSlug: "human-resources",
      trackedCommitteeId: aiCommId,
      trackedCommitteeName: "AI & ML",
      trackedAudience: "members",
      trackedCommittees: [
        { id: aiCommId, name: "AI & ML", audience: "members" },
        { id: aiCommId, name: "AI & ML", audience: "attendees" },
      ],
      managedTrackId: null,
      managedTrackName: null,
      isActive: true,
      createdAt: new Date(),
    };

    const sw = resolveContextSwitch([hrContext], "mem-hr-1", aiCommId, "attendees");
    expect(sw.ok).toBe(true);
    if (sw.ok) {
      expect(sw.context.trackedAudience).toBe("attendees");
    }

    const memberInstCtx: EligibleContextOption = {
      membershipId: "mem-instructor",
      personId: "person-1",
      seasonId: "s-1",
      seasonName: "2026/2027",
      seasonStatus: "active",
      role: "member",
      committeeId: aiCommId,
      committeeName: "AI & ML",
      committeeSlug: "ai-and-ml",
      instructedCommittees: [{ id: aiCommId, name: "AI & ML" }],
      managedTrackId: null,
      managedTrackName: null,
      isActive: true,
      createdAt: new Date(),
    };

    const swInst = resolveContextSwitch([memberInstCtx], "mem-instructor", null, null, aiCommId);
    expect(swInst.ok).toBe(true);
    if (swInst.ok) {
      expect(swInst.context.instructedCommitteeId).toBe(aiCommId);
      expect(resolveDestinationForContext(swInst.context, "manage")).toBe("/hr");
      expect(resolveDestinationForContext(swInst.context, "personal")).toBe("/member");
    }

    const picker = buildContextPickerModel({
      contexts: [
        {
          membershipId: "mem-hr-1",
          role: "hr_member",
          committeeName: "Human Resources",
          trackedCommitteeId: aiCommId,
          trackedAudience: "attendees",
          trackedCommittees: [
            { id: aiCommId, name: "AI & ML", audience: "members" },
            { id: aiCommId, name: "AI & ML", audience: "attendees" },
          ],
        },
      ],
      activeMembershipId: "mem-hr-1",
      activeTrackedCommitteeId: aiCommId,
      activeTrackedAudience: "attendees",
      activePortal: "hr",
    });

    expect(picker.groups.map((g) => g.heading)).toEqual([
      "HR · Member",
      "HR · AI & ML",
    ]);
    const aiLabels = picker.groups[1].views.map((v) => v.label);
    expect(aiLabels).toEqual(["Track members", "Track attendees"]);
    expect(picker.activeHeading).toBe("HR · AI & ML");
    expect(picker.activeViewLabel).toBe("Track attendees");
  });
});
