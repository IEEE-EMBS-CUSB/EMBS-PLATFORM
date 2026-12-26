import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import * as schema from "@/db/schema";
import { hashPassword } from "@/lib/password";
import type { ActorContext } from "@/lib/action-auth";
import {
  addHrFeedbackAsActor,
  deleteHrFeedbackAsActor,
  updateHrFeedbackAsActor,
} from "@/services/hr-ops/feedback.service";
import {
  createSessionAsActor,
  deleteSessionAsActor,
  setSessionMemberAttendanceAsActor,
  updateSessionAsActor,
} from "@/services/hr-ops/attendance.service";
import { updatePersonInfoAsActor } from "@/services/hr-ops/roster.service";
import {
  createTaskAsActor,
  deleteTaskAsActor,
  gradeTaskSubmissionAsActor,
  submitMemberTask,
  updateTaskAsActor,
  withdrawMemberTaskSubmission,
} from "@/services/hr-ops/tasks.service";
import {
  addManualLedgerEntryAsActor,
  deleteManualLedgerEntryAsActor,
  updateManualLedgerEntryAsActor,
} from "@/services/hr-ops/ledger.service";

const RUN_ID = `edw-${Date.now()}`;

describe("Edit, Delete, and Withdraw flows across Feedback, Sessions, Roster, Tasks, and Ledger (real Postgres)", () => {
  let seasonId: string;
  let commId: string;
  let otherCommId: string;
  let masterActor: ActorContext;
  let hrAdminActor: ActorContext;
  let headActor: ActorContext;
  let otherHeadActor: ActorContext;
  let memberMemId: string;
  let masterMemId: string;
  const createdPersonIds: string[] = [];
  const createdSessionIds: string[] = [];
  const createdTaskIds: string[] = [];

  beforeAll(async () => {
    const [activeSeason] = await db
      .select()
      .from(schema.seasons)
      .where(eq(schema.seasons.status, "active"))
      .limit(1);
    if (!activeSeason) {
      throw new Error("Expected an active seeded season in embs_portal_test.");
    }
    seasonId = activeSeason.id;

    const [comm, otherComm] = await db
      .insert(schema.committees)
      .values([
        {
          seasonId,
          name: `EDW Comm ${RUN_ID}`,
          slug: `edw-comm-${RUN_ID}`,
          category: "technical",
          isActive: true,
        },
        {
          seasonId,
          name: `EDW Other ${RUN_ID}`,
          slug: `edw-other-${RUN_ID}`,
          category: "technical",
          isActive: true,
        },
      ])
      .returning();
    commId = comm.id;
    otherCommId = otherComm.id;

    const pw = hashPassword("TestPass123!");
    const [pMaster, pHrAdmin, pHead, pOtherHead, pMember] = await db
      .insert(schema.persons)
      .values([
        {
          fullName: `Master ${RUN_ID}`,
          email: `master-${RUN_ID}@test.local`,
          passwordHash: pw,
          isActive: true,
        },
        {
          fullName: `HR Admin ${RUN_ID}`,
          email: `hradmin-${RUN_ID}@test.local`,
          passwordHash: pw,
          isActive: true,
        },
        {
          fullName: `Head ${RUN_ID}`,
          email: `head-${RUN_ID}@test.local`,
          passwordHash: pw,
          isActive: true,
        },
        {
          fullName: `Other Head ${RUN_ID}`,
          email: `otherhead-${RUN_ID}@test.local`,
          passwordHash: pw,
          isActive: true,
        },
        {
          fullName: `Member ${RUN_ID}`,
          email: `member-${RUN_ID}@test.local`,
          passwordHash: pw,
          isActive: true,
        },
      ])
      .returning();
    createdPersonIds.push(
      pMaster.id,
      pHrAdmin.id,
      pHead.id,
      pOtherHead.id,
      pMember.id
    );

    const [mMaster, mHrAdmin, mHead, mOtherHead, mMember] = await db
      .insert(schema.rosterMemberships)
      .values([
        {
          seasonId,
          personId: pMaster.id,
          committeeId: null,
          role: "master_admin",
          isActive: true,
        },
        {
          seasonId,
          personId: pHrAdmin.id,
          committeeId: null,
          role: "hr_admin",
          isActive: true,
        },
        {
          seasonId,
          personId: pHead.id,
          committeeId: commId,
          role: "committee_head",
          isActive: true,
        },
        {
          seasonId,
          personId: pOtherHead.id,
          committeeId: otherCommId,
          role: "committee_head",
          isActive: true,
        },
        {
          seasonId,
          personId: pMember.id,
          committeeId: commId,
          role: "member",
          isActive: true,
        },
      ])
      .returning();

    masterMemId = mMaster.id;
    memberMemId = mMember.id;

    masterActor = {
      sessionId: "s-m",
      personId: pMaster.id,
      participantId: mMaster.id,
      profile: {
        id: mMaster.id,
        personId: pMaster.id,
        fullName: pMaster.fullName,
        email: pMaster.email,
        role: "master_admin",
        committeeId: null,
        trackedCommitteeId: null,
        managedTrackId: null,
        seasonId,
      },
    };
    hrAdminActor = {
      sessionId: "s-hr",
      personId: pHrAdmin.id,
      participantId: mHrAdmin.id,
      profile: {
        id: mHrAdmin.id,
        personId: pHrAdmin.id,
        fullName: pHrAdmin.fullName,
        email: pHrAdmin.email,
        role: "hr_admin",
        committeeId: null,
        trackedCommitteeId: null,
        managedTrackId: null,
        seasonId,
      },
    };
    headActor = {
      sessionId: "s-h",
      personId: pHead.id,
      participantId: mHead.id,
      profile: {
        id: mHead.id,
        personId: pHead.id,
        fullName: pHead.fullName,
        email: pHead.email,
        role: "committee_head",
        committeeId: commId,
        trackedCommitteeId: null,
        managedTrackId: null,
        seasonId,
      },
    };
    otherHeadActor = {
      sessionId: "s-oh",
      personId: pOtherHead.id,
      participantId: mOtherHead.id,
      profile: {
        id: mOtherHead.id,
        personId: pOtherHead.id,
        fullName: pOtherHead.fullName,
        email: pOtherHead.email,
        role: "committee_head",
        committeeId: otherCommId,
        trackedCommitteeId: null,
        managedTrackId: null,
        seasonId,
      },
    };
  });

  afterAll(async () => {
    if (createdSessionIds.length > 0) {
      await db
        .delete(schema.branchSessions)
        .where(inArray(schema.branchSessions.id, createdSessionIds));
    }
    if (createdTaskIds.length > 0) {
      await db
        .delete(schema.tasks)
        .where(inArray(schema.tasks.id, createdTaskIds));
    }
    if (createdPersonIds.length > 0) {
      await db
        .delete(schema.rosterMemberships)
        .where(inArray(schema.rosterMemberships.personId, createdPersonIds));
      await db
        .delete(schema.persons)
        .where(inArray(schema.persons.id, createdPersonIds));
    }
    await db
      .delete(schema.committees)
      .where(inArray(schema.committees.id, [commId, otherCommId]));
  });

  it("edits and deletes feedback while keeping score_ledger strictly in sync and enforcing authorization", async () => {
    const added = await addHrFeedbackAsActor(
      {
        membershipId: memberMemId,
        category: "recognition",
        content: "Initial note with typo",
        pointsDelta: 5,
      },
      headActor
    );
    expect(added.ok).toBe(true);
    const fbId = added.id!;

    // Unrelated head cannot edit or delete
    const deniedEdit = await updateHrFeedbackAsActor(
      {
        feedbackId: fbId,
        category: "recognition",
        content: "Hijacked",
        pointsDelta: 5,
      },
      otherHeadActor
    );
    expect(deniedEdit.ok).toBe(false);

    // Author head updates text and points delta (5 -> 10)
    const updated = await updateHrFeedbackAsActor(
      {
        feedbackId: fbId,
        category: "recognition",
        content: "Corrected feedback paragraph",
        pointsDelta: 10,
      },
      headActor
    );
    expect(updated.ok).toBe(true);

    const ledgerAfterUpdate = await db
      .select()
      .from(schema.scoreLedger)
      .where(
        and(
          eq(schema.scoreLedger.membershipId, memberMemId),
          eq(schema.scoreLedger.sourceId, `feedback:${fbId}`)
        )
      );
    expect(ledgerAfterUpdate).toHaveLength(1);
    expect(ledgerAfterUpdate[0].points).toBe(10);

    // Delete feedback removes BOTH feedback row and linked ledger row
    const deleted = await deleteHrFeedbackAsActor(fbId, headActor);
    expect(deleted.ok).toBe(true);

    const [fbRemaining] = await db
      .select()
      .from(schema.hrFeedback)
      .where(eq(schema.hrFeedback.id, fbId));
    expect(fbRemaining).toBeUndefined();

    const ledgerAfterDelete = await db
      .select()
      .from(schema.scoreLedger)
      .where(
        and(
          eq(schema.scoreLedger.membershipId, memberMemId),
          eq(schema.scoreLedger.sourceId, `feedback:${fbId}`)
        )
      );
    expect(ledgerAfterDelete).toHaveLength(0);
  });

  it("edits and deletes sessions while recalculating/cleaning attendance ledger entries", async () => {
    const created = await createSessionAsActor(
      {
        title: `Session Mistake ${RUN_ID}`,
        committeeId: commId,
        startsAt: "2026-12-15T16:00:00.000Z",
        sessionMode: "offline",
        slideDeckUrl: "https://slides.example.com/v1",
        locationAddress: "Room 101",
        basePoints: 10,
        punctualityBonus: 5,
        instructorMembershipIds: [headActor.profile.id],
      },
      headActor
    );
    expect(created.ok).toBe(true);
    const sessId = created.sessionId!;
    createdSessionIds.push(sessId);

    const marked = await setSessionMemberAttendanceAsActor(
      { sessionId: sessId, membershipId: memberMemId, status: "on_time" },
      headActor
    );
    expect(marked.ok).toBe(true);
    expect(marked.pointsAwarded).toBe(15);

    // Unrelated head cannot edit or delete
    const denied = await updateSessionAsActor(
      {
        sessionId: sessId,
        title: "Hijacked",
        startsAt: "2026-12-15T16:00:00.000Z",
        sessionMode: "offline",
        slideDeckUrl: "https://slides.example.com/v2",
        locationAddress: "Room 202",
        basePoints: 20,
        punctualityBonus: 10,
        punctualityCutoffMinutes: 15,
        instructorMembershipIds: [headActor.profile.id],
      },
      otherHeadActor
    );
    expect(denied.ok).toBe(false);

    // Committee head updates session title/slides/location, while custom points are ignored
    const headEdited = await updateSessionAsActor(
      {
        sessionId: sessId,
        title: `Session Fixed ${RUN_ID}`,
        startsAt: "2026-12-15T17:00:00.000Z",
        sessionMode: "offline",
        slideDeckUrl: "https://slides.example.com/v2",
        locationAddress: "Room 202",
        basePoints: 20,
        punctualityBonus: 10,
        punctualityCutoffMinutes: 15,
        instructorMembershipIds: [headActor.profile.id],
      },
      headActor
    );
    expect(headEdited.ok).toBe(true);

    const [headAttRow] = await db
      .select()
      .from(schema.attendanceRecords)
      .where(
        and(
          eq(schema.attendanceRecords.sessionId, sessId),
          eq(schema.attendanceRecords.membershipId, memberMemId)
        )
      );
    expect(headAttRow).toBeDefined();
    const [headAttLedger] = await db
      .select()
      .from(schema.scoreLedger)
      .where(
        and(
          eq(schema.scoreLedger.sourceType, "attendance"),
          eq(schema.scoreLedger.sourceId, headAttRow.id)
        )
      );
    expect(headAttLedger?.points).toBe(15);

    // HR admin overrides session points (10+5 -> 20+10 = 30) and recalculates ledger
    const edited = await updateSessionAsActor(
      {
        sessionId: sessId,
        title: `Session Fixed ${RUN_ID}`,
        startsAt: "2026-12-15T17:00:00.000Z",
        sessionMode: "offline",
        slideDeckUrl: "https://slides.example.com/v2",
        locationAddress: "Room 202",
        basePoints: 20,
        punctualityBonus: 10,
        punctualityCutoffMinutes: 15,
        instructorMembershipIds: [headActor.profile.id],
      },
      hrAdminActor
    );
    expect(edited.ok).toBe(true);

    const [attRow] = await db
      .select()
      .from(schema.attendanceRecords)
      .where(
        and(
          eq(schema.attendanceRecords.sessionId, sessId),
          eq(schema.attendanceRecords.membershipId, memberMemId)
        )
      );
    expect(attRow).toBeDefined();

    const [attLedger] = await db
      .select()
      .from(schema.scoreLedger)
      .where(
        and(
          eq(schema.scoreLedger.sourceType, "attendance"),
          eq(schema.scoreLedger.sourceId, attRow.id)
        )
      );
    expect(attLedger?.points).toBe(30);

    // Delete session removes session AND cleans up linked attendance score_ledger rows
    const delRes = await deleteSessionAsActor(sessId, headActor);
    expect(delRes.ok).toBe(true);

    const [deletedSess] = await db
      .select()
      .from(schema.branchSessions)
      .where(eq(schema.branchSessions.id, sessId));
    expect(deletedSess).toBeUndefined();

    const [orphanedLedger] = await db
      .select()
      .from(schema.scoreLedger)
      .where(
        and(
          eq(schema.scoreLedger.sourceType, "attendance"),
          eq(schema.scoreLedger.sourceId, attRow.id)
        )
      );
    expect(orphanedLedger).toBeUndefined();
  });

  it("edits full person info (name, email, phone) and blocks hr_admin from editing master_admin", async () => {
    const blocked = await updatePersonInfoAsActor(
      {
        memberId: masterMemId,
        fullName: "Hacked Master",
        email: `hacked-${RUN_ID}@test.local`,
        phoneNumber: null,
      },
      hrAdminActor
    );
    expect(blocked.ok).toBe(false);

    const updated = await updatePersonInfoAsActor(
      {
        memberId: memberMemId,
        fullName: `Updated Member ${RUN_ID}`,
        email: `UPDATED-MEMBER-${RUN_ID}@test.local`,
        phoneNumber: "01099887766",
      },
      masterActor
    );
    expect(updated.ok).toBe(true);
    expect(updated.fullName).toBe(`Updated Member ${RUN_ID}`);
    expect(updated.email).toBe(`updated-member-${RUN_ID}@test.local`);
    expect(updated.phoneNumber).toBe("+201099887766");
  });

  it("lets a member withdraw (take back) and resubmit an ungraded assignment, blocks withdraw once graded, and supports task edit/delete", async () => {
    const taskRes = await createTaskAsActor(
      {
        title: `Deliverable ${RUN_ID}`,
        description: "Initial instructions",
        targetCommitteeId: commId,
        workType: "assignment",
        targetType: "group",
        targetGroup: "committee_members",
        maxPoints: 40,
        dueAt: "2026-12-20T23:59:00.000Z",
      },
      headActor
    );
    expect(taskRes.ok).toBe(true);
    const taskId = taskRes.taskId!;
    createdTaskIds.push(taskId);

    // Member submits
    const sub1 = await submitMemberTask(
      {
        taskId,
        submissionUrl: "https://github.com/embs/wrong-repo",
        submissionText: "Oops wrong link",
      },
      memberMemId
    );
    expect(sub1.ok).toBe(true);

    // Member withdraws (takes back) submission
    const withdrawn = await withdrawMemberTaskSubmission(taskId, memberMemId);
    expect(withdrawn.ok).toBe(true);

    const [subAfterWithdraw] = await db
      .select()
      .from(schema.taskSubmissions)
      .where(
        and(
          eq(schema.taskSubmissions.taskId, taskId),
          eq(schema.taskSubmissions.membershipId, memberMemId)
        )
      );
    expect(subAfterWithdraw).toBeDefined();
    expect(subAfterWithdraw.submittedAt).toBeNull();
    expect(subAfterWithdraw.submissionUrl).toBeNull();
    expect(subAfterWithdraw.submissionText).toBeNull();

    // Member resubmits with corrected link & paragraph note
    const sub2 = await submitMemberTask(
      {
        taskId,
        submissionUrl: "https://github.com/embs/final-repo",
        submissionText: "Corrected submission.\n\nSecond paragraph details.",
      },
      memberMemId
    );
    expect(sub2.ok).toBe(true);

    // Edit task title & description
    const taskEdited = await updateTaskAsActor(
      {
        taskId,
        title: `Deliverable Updated ${RUN_ID}`,
        description: "Updated instructions paragraph",
        dueAt: "2026-12-22T23:59:00.000Z",
        maxPoints: 50,
      },
      headActor
    );
    expect(taskEdited.ok).toBe(true);

    // Grade submission -> withdraw must now be blocked
    const graded = await gradeTaskSubmissionAsActor(
      {
        submissionId: subAfterWithdraw.id,
        effortScore: 5,
        qualityScore: 5,
        timelinessScore: 5,
        notes: "Great work",
      },
      headActor
    );
    expect(graded.ok).toBe(true);

    const withdrawAfterGrade = await withdrawMemberTaskSubmission(
      taskId,
      memberMemId
    );
    expect(withdrawAfterGrade.ok).toBe(false);

    // Delete task removes task AND linked assignment ledger entry
    const taskDeleted = await deleteTaskAsActor(taskId, headActor);
    expect(taskDeleted.ok).toBe(true);

    const [subLedger] = await db
      .select()
      .from(schema.scoreLedger)
      .where(
        and(
          eq(schema.scoreLedger.sourceType, "assignment"),
          eq(schema.scoreLedger.sourceId, subAfterWithdraw.id)
        )
      );
    expect(subLedger).toBeUndefined();
  });

  it("edits and deletes manual ledger entries while enforcing RBAC", async () => {
    const added = await addManualLedgerEntryAsActor(
      {
        membershipId: memberMemId,
        points: 10,
        month: "2026-12",
        reason: "Initial bonus typo",
      },
      headActor
    );
    expect(added.ok).toBe(true);
    const entryId = added.id!;

    const denied = await updateManualLedgerEntryAsActor(
      { entryId, points: 25, month: "2026-12", reason: "Hijack" },
      otherHeadActor
    );
    expect(denied.ok).toBe(false);

    const edited = await updateManualLedgerEntryAsActor(
      { entryId, points: 25, month: "2026-12", reason: "Corrected bonus" },
      headActor
    );
    expect(edited.ok).toBe(true);

    const [rowAfterEdit] = await db
      .select()
      .from(schema.scoreLedger)
      .where(eq(schema.scoreLedger.id, entryId));
    expect(rowAfterEdit?.points).toBe(25);
    expect(rowAfterEdit?.reason).toBe("Corrected bonus");

    const deleted = await deleteManualLedgerEntryAsActor(entryId, headActor);
    expect(deleted.ok).toBe(true);

    const [rowAfterDelete] = await db
      .select()
      .from(schema.scoreLedger)
      .where(eq(schema.scoreLedger.id, entryId));
    expect(rowAfterDelete).toBeUndefined();
  });
});
