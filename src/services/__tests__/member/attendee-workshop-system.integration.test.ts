// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import * as schema from "@/db/schema";
import { hashPassword } from "@/lib/password";
import {
  assignCommitteeAttendeeInstructorAsActor,
  assignHrTrackedScopesAsActor,
  enrollCampaignRegistrantsAsAttendeesAsActor,
} from "@/services/hr-ops/roster.service";
import {
  createSessionAsActor,
  getSessionAttendanceRosterAsActor,
  recordMemberCheckin,
  setSessionMemberAttendanceAsActor,
} from "@/services/hr-ops/attendance.service";
import {
  createTaskAsActor,
  gradeTaskSubmissionAsActor,
  submitMemberTask,
  toggleMemberTaskCompletion,
  toggleTaskCompletionAsActor,
} from "@/services/hr-ops/tasks.service";
import { addManualLedgerEntryAsActor } from "@/services/hr-ops/ledger.service";
import { addHrFeedbackAsActor } from "@/services/hr-ops/feedback.service";
import {
  getSnapshotForPublishingPage,
  publishMonthlySnapshotAsActor,
} from "@/services/hr-ops/publishing.service";
import { listEligibleContextsForPerson } from "@/services/context.service";
import { getCommitteeLeaderboard } from "@/services/leaderboard.service";
import {
  getAttendeeAttendance,
  getAttendeeDashboard,
  getAttendeeFeedback,
  getAttendeeMonthlyScores,
  getAttendeeUpcomingSessions,
  getAttendeeWorkItems,
  getAttendeeWorkshopLeaderboard,
} from "@/services/attendee.service";
import {
  startMigratedPgliteDb,
  type EphemeralPostgresHandle,
} from "@/test/pglite-server";

describe("Attendee & Workshop System Real PostgreSQL Integration", () => {
  let pgliteHandle: EphemeralPostgresHandle | null = null;

  beforeAll(async () => {
    pgliteHandle = await startMigratedPgliteDb();
  }, 60_000);

  afterAll(async () => {
    if (pgliteHandle) {
      await pgliteHandle.stop();
    }
  });

  it("enforces full attendee isolation across HR scopes, workshop instructors, check-in, tasks, ledger, feedback, leaderboards, and campaign enrollment", async () => {
    const suffix = `att-${Date.now()}`;
    const pwHash = await hashPassword("TestPass123!");

    // Archive any previously active season so our isolated test season is active
    await db
      .update(schema.seasons)
      .set({ status: "archived" })
      .where(eq(schema.seasons.status, "active"));

    const [season] = await db
      .insert(schema.seasons)
      .values({
        name: `Season ${suffix}`,
        status: "active",
        startDate: new Date("2026-09-01T00:00:00Z"),
      })
      .returning();

    const [aiComm] = await db
      .insert(schema.committees)
      .values({
        seasonId: season.id,
        name: "AI & ML",
        slug: `ai-ml-${suffix}`,
        category: "technical",
      })
      .returning();

    const [embComm] = await db
      .insert(schema.committees)
      .values({
        seasonId: season.id,
        name: "Embedded Systems",
        slug: `embedded-${suffix}`,
        category: "technical",
      })
      .returning();

    const [hrComm] = await db
      .insert(schema.committees)
      .values({
        seasonId: season.id,
        name: "Human Resources",
        slug: "human-resources",
        category: "non_technical",
      })
      .onConflictDoNothing()
      .returning();

    const resolvedHrComm =
      hrComm ??
      (
        await db
          .select()
          .from(schema.committees)
          .where(
            and(
              eq(schema.committees.seasonId, season.id),
              eq(schema.committees.slug, "human-resources")
            )
          )
          .limit(1)
      )[0]!;

    // Create persons
    const [masterP, headP, instP, hrMemberP, multiHatP, pureAttP] = await db
      .insert(schema.persons)
      .values([
        { email: `master-${suffix}@embs.org`, fullName: "Master Admin", passwordHash: pwHash, mustChangePassword: false },
        { email: `head-${suffix}@embs.org`, fullName: "AI Head", passwordHash: pwHash, mustChangePassword: false },
        { email: `inst-${suffix}@embs.org`, fullName: "Assigned Member Instructor", passwordHash: pwHash, mustChangePassword: false },
        { email: `hrmem-${suffix}@embs.org`, fullName: "HR Tracker", passwordHash: pwHash, mustChangePassword: false },
        { email: `multi-${suffix}@embs.org`, fullName: "Multi Hat Member-Attendee", passwordHash: pwHash, mustChangePassword: false },
        { email: `pureatt-${suffix}@embs.org`, fullName: "Pure Attendee", passwordHash: pwHash, mustChangePassword: false },
      ])
      .returning();

    // Create memberships (multiHatP is Member in Embedded AND Attendee in AI)
    const [masterM, headM, instM, hrMemberM, multiMemberEmbM, multiAttAiM, pureAttAiM] =
      await db
        .insert(schema.rosterMemberships)
        .values([
          { seasonId: season.id, personId: masterP.id, role: "master_admin", committeeId: null },
          { seasonId: season.id, personId: headP.id, role: "committee_head", committeeId: aiComm.id },
          { seasonId: season.id, personId: instP.id, role: "member", committeeId: aiComm.id },
          { seasonId: season.id, personId: hrMemberP.id, role: "hr_member", committeeId: resolvedHrComm.id },
          { seasonId: season.id, personId: multiHatP.id, role: "member", committeeId: embComm.id },
          { seasonId: season.id, personId: multiHatP.id, role: "attendee", committeeId: aiComm.id },
          { seasonId: season.id, personId: pureAttP.id, role: "attendee", committeeId: aiComm.id },
        ])
        .returning();

    // 1. AI Head assigns `instM` as Workshop Instructor for AI attendees
    const assignInstRes = await assignCommitteeAttendeeInstructorAsActor(
      { committeeId: aiComm.id, membershipId: instM.id },
      { profile: { id: headM.id, personId: headP.id, role: "committee_head", committeeId: aiComm.id } }
    );
    expect(assignInstRes.ok).toBe(true);

    // Context switcher should expose instructedCommittees for instP
    const instContexts = await listEligibleContextsForPerson(instP.id);
    expect(instContexts[0]?.instructedCommittees?.map((c) => c.id)).toEqual([aiComm.id]);

    // 2. Assign HR member to track (AI, attendees) ONLY — must NOT grant (AI, members)
    const hrScopeRes = await assignHrTrackedScopesAsActor(
      hrMemberM.id,
      [{ committeeId: aiComm.id, audience: "attendees" }],
      { profile: { id: masterM.id, role: "master_admin", committeeId: null } }
    );
    expect(hrScopeRes.ok).toBe(true);

    const hrContexts = await listEligibleContextsForPerson(hrMemberP.id);
    expect(hrContexts[0]?.trackedCommittees).toEqual([
      { id: aiComm.id, name: "AI & ML", audience: "attendees" },
    ]);

    const instructorActor = {
      profile: {
        id: instM.id,
        personId: instP.id,
        role: "member" as const,
        committeeId: aiComm.id,
        instructedCommitteeId: aiComm.id,
      },
    };
    const hrAttendeeActor = {
      profile: {
        id: hrMemberM.id,
        personId: hrMemberP.id,
        role: "hr_member" as const,
        committeeId: resolvedHrComm.id,
        trackedCommitteeId: aiComm.id,
        trackedAudience: "attendees" as const,
      },
    };
    const hrMemberWrongScopeActor = {
      profile: {
        id: hrMemberM.id,
        personId: hrMemberP.id,
        role: "hr_member" as const,
        committeeId: resolvedHrComm.id,
        trackedCommitteeId: aiComm.id,
        trackedAudience: "members" as const,
      },
    };

    // 3. Instructor creates an AI Attendee workshop session (naming themselves as instructor!)
    const nowIso = new Date().toISOString();
    const attSessionRes = await createSessionAsActor(
      {
        title: "AI Workshop Session 1",
        startsAt: nowIso,
        committeeId: aiComm.id,
        audience: "attendees",
        sessionMode: "offline",
        slideDeckUrl: "https://slides.example.com/ai-1",
        instructorMembershipIds: [instM.id],
        checkinWindowMinutes: 60,
        punctualityCutoffMinutes: 30,
      },
      instructorActor
    );
    expect(attSessionRes.ok).toBe(true);
    expect(attSessionRes.session?.audience).toBe("attendees");

    // Instructor must NOT be able to create a MEMBERS session (forced to attendees in createSessionAsActor, and blocked on member session edit/roster)
    const memberSessionRes = await createSessionAsActor(
      {
        title: "AI Member Internal Meeting",
        startsAt: nowIso,
        committeeId: aiComm.id,
        audience: "members",
        sessionMode: "offline",
        slideDeckUrl: "https://slides.example.com/ai-mem",
        instructorMembershipIds: [headM.id],
        checkinWindowMinutes: 60,
      },
      { profile: { id: headM.id, role: "committee_head", committeeId: aiComm.id } }
    );
    expect(memberSessionRes.ok).toBe(true);

    // Instructor cannot inspect the members session roster
    const blockedRoster = await getSessionAttendanceRosterAsActor(
      memberSessionRes.sessionId!,
      instructorActor
    );
    expect(blockedRoster.ok).toBe(false);

    // Attendee session roster shows ONLY AI attendees (multiAttAiM & pureAttAiM), not instM or multiMemberEmbM
    const attRoster = await getSessionAttendanceRosterAsActor(
      attSessionRes.sessionId!,
      hrAttendeeActor
    );
    expect(attRoster.ok).toBe(true);
    expect(attRoster.roster?.map((r) => r.membershipId).sort()).toEqual(
      [multiAttAiM.id, pureAttAiM.id].sort()
    );

    // 4. Live QR check-in isolation:
    // - pureAttAiM checks in to attendee session -> earns points!
    const attCheckin = await recordMemberCheckin(
      attSessionRes.checkinCode!,
      pureAttAiM.id
    );
    expect(attCheckin.ok).toBe(true);
    expect(attCheckin.pointsAwarded).toBeGreaterThan(0);

    // - pureAttAiM tries to check in to AI MEMBERS session -> BLOCKED!
    const crossAudienceCheckin = await recordMemberCheckin(
      memberSessionRes.checkinCode!,
      pureAttAiM.id
    );
    expect(crossAudienceCheckin.ok).toBe(false);

    // - multiHatP (active hat = Embedded Member) scans AI Attendee session -> resolves to their AI Attendee hat!
    const multiCheckin = await recordMemberCheckin(
      attSessionRes.checkinCode!,
      multiMemberEmbM.id
    );
    expect(multiCheckin.ok).toBe(true);

    // - instM (AI Member only, NOT an attendee) tries to check in to AI Attendee session -> BLOCKED!
    const instBlockedCheckin = await recordMemberCheckin(
      attSessionRes.checkinCode!,
      instM.id
    );
    expect(instBlockedCheckin.ok).toBe(false);

    // Manual attendance override on attendee session by HR attendee tracker works; HR member tracker blocked
    const wrongHrAtt = await setSessionMemberAttendanceAsActor(
      { sessionId: attSessionRes.sessionId!, membershipId: pureAttAiM.id, status: "late" },
      hrMemberWrongScopeActor
    );
    expect(wrongHrAtt.ok).toBe(false);

    // 5. Assignments & HR Tasks for Attendees:
    const dueIso = new Date(Date.now() + 86_400_000).toISOString();
    const instAssignRes = await createTaskAsActor(
      {
        title: "Workshop Python Lab 1",
        dueAt: dueIso,
        maxPoints: 50,
        workType: "assignment",
        targetType: "group",
        targetGroup: "committee_attendees",
        targetCommitteeId: aiComm.id,
      },
      instructorActor
    );
    expect(instAssignRes.ok).toBe(true);
    expect(instAssignRes.assignedCount).toBe(2);

    // Instructor cannot broadcast to committee_members
    const instBlockedAssign = await createTaskAsActor(
      {
        title: "Illegal Member Assignment",
        dueAt: dueIso,
        maxPoints: 50,
        workType: "assignment",
        targetType: "group",
        targetGroup: "committee_members",
        targetCommitteeId: aiComm.id,
      },
      instructorActor
    );
    expect(instBlockedAssign.ok).toBe(false);

    // Pure attendee submits assignment & instructor grades it -> posts to score_ledger
    const submitRes = await submitMemberTask(
      { taskId: instAssignRes.taskId!, submissionUrl: "https://github.com/embs/lab1" },
      pureAttAiM.id
    );
    expect(submitRes.ok).toBe(true);

    const [pureAttSub] = await db
      .select()
      .from(schema.taskSubmissions)
      .where(
        and(
          eq(schema.taskSubmissions.taskId, instAssignRes.taskId!),
          eq(schema.taskSubmissions.membershipId, pureAttAiM.id)
        )
      )
      .limit(1);

    const gradeRes = await gradeTaskSubmissionAsActor(
      { submissionId: pureAttSub.id, effortScore: 5, qualityScore: 5, timelinessScore: 5 },
      instructorActor
    );
    expect(gradeRes.ok).toBe(true);
    expect(gradeRes.totalPoints).toBe(50);

    // HR Attendee tracker creates an attendee HR task (self_report + hr_only)
    const hrTaskRes = await createTaskAsActor(
      {
        title: "Submit Workshop Feedback Form",
        dueAt: dueIso,
        maxPoints: 20,
        workType: "task",
        completionMode: "self_report",
        targetType: "group",
        targetGroup: "committee_attendees",
        targetCommitteeId: aiComm.id,
      },
      hrAttendeeActor
    );
    expect(hrTaskRes.ok).toBe(true);

    const selfToggle = await toggleMemberTaskCompletion(
      { taskId: hrTaskRes.taskId!, completed: true },
      pureAttAiM.id
    );
    expect(selfToggle.ok).toBe(true);
    expect(selfToggle.totalPoints).toBe(20);

    const [multiSub] = await db
      .select()
      .from(schema.taskSubmissions)
      .where(
        and(
          eq(schema.taskSubmissions.taskId, hrTaskRes.taskId!),
          eq(schema.taskSubmissions.membershipId, multiAttAiM.id)
        )
      )
      .limit(1);
    const hrVerifyRes = await toggleTaskCompletionAsActor(
      { submissionId: multiSub.id, completed: true },
      hrAttendeeActor
    );
    expect(hrVerifyRes.ok).toBe(true);

    // 6. Ledger bonuses & Feedback:
    const monthKey = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Africa/Cairo",
      year: "numeric",
      month: "2-digit",
    }).format(new Date());

    // Award member bonus to multiHatP's Embedded MEMBER hat
    const memberBonusRes = await addManualLedgerEntryAsActor(
      { membershipId: multiMemberEmbM.id, points: 40, month: monthKey, reason: "Embedded project bonus" },
      { profile: { id: masterM.id, personId: masterP.id, role: "master_admin", committeeId: null } }
    );
    expect(memberBonusRes.ok).toBe(true);

    // Instructor awards attendee bonus to pureAttAiM (allowed), blocked on instM/member (denied)
    const attBonusRes = await addManualLedgerEntryAsActor(
      { membershipId: pureAttAiM.id, points: 10, month: monthKey, reason: "Great lab demo" },
      instructorActor
    );
    expect(attBonusRes.ok).toBe(true);

    const blockedMemberBonus = await addManualLedgerEntryAsActor(
      { membershipId: multiMemberEmbM.id, points: 10, month: monthKey, reason: "Should fail" },
      instructorActor
    );
    expect(blockedMemberBonus.ok).toBe(false);

    // HR Attendee tracker can log hidden internal note for attendee; instructor cannot
    const hrHiddenNote = await addHrFeedbackAsActor(
      { membershipId: pureAttAiM.id, content: "Private HR follow-up", category: "internal_note" },
      hrAttendeeActor
    );
    expect(hrHiddenNote.ok).toBe(true);

    const instHiddenBlocked = await addHrFeedbackAsActor(
      { membershipId: pureAttAiM.id, content: "Should fail", category: "internal_note" },
      instructorActor
    );
    expect(instHiddenBlocked.ok).toBe(false);

    // Instructor logs published recognition for pureAttAiM
    const instRecognition = await addHrFeedbackAsActor(
      { membershipId: pureAttAiM.id, content: "Excellent workshop demo!", category: "recognition" },
      instructorActor
    );
    expect(instRecognition.ok).toBe(true);

    // 7. Leaderboards & Independent Monthly Snapshot Publishing:
    // Publish MEMBERS leaderboard & ATTENDEES leaderboard for the SAME month independently!
    const memberDraft = await getSnapshotForPublishingPage(monthKey, "members");
    const attendeeDraft = await getSnapshotForPublishingPage(monthKey, "attendees");

    // Multi-hat person's Embedded member score MUST be 40 (NOT inflated by AI attendee points!)
    const embBoard = memberDraft?.committeeEntries[embComm.slug] ?? [];
    expect(embBoard).toHaveLength(1);
    expect(embBoard[0].monthlyScore).toBe(40);
    // AI member board must NOT contain pureAttAiM or multiAttAiM
    const aiMemberBoard = memberDraft?.committeeEntries[aiComm.slug] ?? [];
    expect(aiMemberBoard.some((e) => e.role === "attendee")).toBe(false);

    // AI attendee board contains pureAttAiM (#1) and multiAttAiM (#2), with zero Embedded member bonus bleed!
    const aiAttendeeBoard = attendeeDraft?.committeeEntries[aiComm.slug] ?? [];
    expect(aiAttendeeBoard).toHaveLength(2);
    expect(aiAttendeeBoard[0].memberName).toBe("Pure Attendee");
    expect(aiAttendeeBoard[1].memberName).toBe("Multi Hat Member-Attendee");
    expect(aiAttendeeBoard[1].monthlyScore).toBe(35); // 15 attendance + 20 HR task (NOT +40 Embedded member bonus!)

    const pubMembers = await publishMonthlySnapshotAsActor(
      monthKey,
      { profile: { id: masterM.id, role: "master_admin" } },
      "members"
    );
    const pubAttendees = await publishMonthlySnapshotAsActor(
      monthKey,
      { profile: { id: masterM.id, role: "master_admin" } },
      "attendees"
    );
    expect(pubMembers.ok).toBe(true);
    expect(pubAttendees.ok).toBe(true);

    const publicAttendeeBoard = await getCommitteeLeaderboard(
      aiComm.slug,
      monthKey as `${number}-${number}`,
      "attendees"
    );
    expect(publicAttendeeBoard?.entries[0]?.memberName).toBe("Pure Attendee");

    // 8. Events-to-Attendee enrollment bridge (idempotent + reuses existing person!)
    const [campaign] = await db
      .insert(schema.campaigns)
      .values({
        seasonId: season.id,
        slug: `ai-ws-${suffix}`,
        title: "AI Workshop Registration",
        status: "published",
      })
      .returning();

    const [reg1, reg2] = await db
      .insert(schema.eventRegistrations)
      .values([
        {
          campaignId: campaign.id,
          name: "Brand New Attendee",
          email: `newatt-${suffix}@embs.org`,
          phone: "+201099887766",
          isMale: true,
          approvedAt: new Date(),
        },
        {
          campaignId: campaign.id,
          name: "Pending Unapproved",
          email: `pending-${suffix}@embs.org`,
          phone: "+201011223344",
          isMale: false,
          approvedAt: null,
        },
      ])
      .returning();

    const enrollRes1 = await enrollCampaignRegistrantsAsAttendeesAsActor(
      { campaignId: campaign.id, committeeId: embComm.id },
      { profile: { id: masterM.id, role: "master_admin", committeeId: null } }
    );
    expect(enrollRes1.ok).toBe(true);
    expect(enrollRes1.enrolledCount).toBe(1);
    expect(enrollRes1.createdAccounts).toHaveLength(1);
    expect(enrollRes1.createdAccounts?.[0]?.email).toBe(`newatt-${suffix}@embs.org`);

    // Re-running enrollment is idempotent (0 new enrolled, 1 skipped)
    const enrollRes2 = await enrollCampaignRegistrantsAsAttendeesAsActor(
      { campaignId: campaign.id, committeeId: embComm.id },
      { profile: { id: masterM.id, role: "master_admin", committeeId: null } }
    );
    expect(enrollRes2.ok).toBe(true);
    expect(enrollRes2.enrolledCount).toBe(0);
    expect(enrollRes2.skippedCount).toBe(1);

    const [updatedReg1] = await db
      .select()
      .from(schema.eventRegistrations)
      .where(eq(schema.eventRegistrations.id, reg1.id));
    expect(updatedReg1?.enrolledMembershipId).toBeTruthy();

    const [updatedReg2] = await db
      .select()
      .from(schema.eventRegistrations)
      .where(eq(schema.eventRegistrations.id, reg2.id));
    expect(updatedReg2?.enrolledMembershipId).toBeNull();

    // 9. Attendee portal service layer: strict privacy, audience isolation, & workshop leaderboard
    const [
      pureFeedback,
      pureScores,
      multiAttScores,
      pureLeaderboard,
      pureWorkItems,
      pureAttendance,
      pureUpcoming,
      pureDashboard,
    ] = await Promise.all([
      getAttendeeFeedback(pureAttAiM.id),
      getAttendeeMonthlyScores(pureAttAiM.id),
      getAttendeeMonthlyScores(multiAttAiM.id),
      getAttendeeWorkshopLeaderboard(pureAttAiM.id, monthKey),
      getAttendeeWorkItems(pureAttAiM.id),
      getAttendeeAttendance(pureAttAiM.id),
      getAttendeeUpcomingSessions(pureAttAiM.id),
      getAttendeeDashboard(pureAttAiM.id),
    ]);

    // Hidden internal_note MUST NOT leak to attendee portal; published recognition MUST appear
    expect(pureFeedback).toHaveLength(1);
    expect(pureFeedback[0].message).toBe("Excellent workshop demo!");
    expect(pureFeedback[0].authorRole).toBe("Workshop Instructor");

    // Multi-hat attendee's score stays strictly at 35 (zero bleed from 40-pt Embedded member bonus)
    expect(multiAttScores[0]?.totalScore).toBe(35);
    expect(pureScores[0]?.committeeRank).toBe(1);
    expect(pureScores[0]?.isPublished).toBe(true);

    // Workshop leaderboard returns frozen published snapshot for AI & ML attendees
    expect(pureLeaderboard?.isPublished).toBe(true);
    expect(pureLeaderboard?.entries).toHaveLength(2);
    expect(pureLeaderboard?.entries[0]?.isCurrentUser).toBe(true);
    expect(pureLeaderboard?.entries[0]?.fullName).toBe("Pure Attendee");

    // Work items include both assignment and HR task, strictly scoped to attendees
    expect(pureWorkItems.map((w) => w.workType).sort()).toEqual(["assignment", "task"]);
    expect(pureAttendance).toHaveLength(1);
    expect(pureAttendance[0]?.pointsAwarded).toBeGreaterThan(0);
    // Upcoming sessions exclude the AI MEMBERS session
    expect(pureUpcoming.every((s) => s.title !== "AI Member Internal Meeting")).toBe(true);
    expect(pureDashboard?.currentMonthScore?.committeeRank).toBe(1);
  }, 30_000);
});
