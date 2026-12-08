import { and, eq, inArray } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { db } from "@/db";
import * as schema from "@/db/schema";
import {
  createSessionAsActor,
  deleteSessionAsActor,
  setSessionMemberAttendanceAsActor,
} from "@/services/hr-ops/attendance.service";
import {
  addManualLedgerEntryAsActor,
  deleteManualLedgerEntryAsActor,
  updateManualLedgerEntryAsActor,
} from "@/services/hr-ops/ledger.service";
import {
  getSnapshotForPublishingPage,
  publishMonthlySnapshotAsActor,
} from "@/services/hr-ops/publishing.service";
import {
  createTaskAsActor,
  deleteTaskAsActor,
  gradeTaskSubmissionAsActor,
  submitMemberTask,
} from "@/services/hr-ops/tasks.service";
import { getCommitteeLeaderboard } from "@/services/leaderboard.service";
import { getMemberMonthlyScores } from "@/services/member.service";

const PUBLISHED_MONTH = "2026-10";

describe("published-month scoring and immutable leaderboard snapshots", () => {
  const createdTaskIds: string[] = [];
  const createdSessionIds: string[] = [];
  const createdLedgerIds: string[] = [];

  afterAll(async () => {
    for (const id of createdLedgerIds) {
      await db.delete(schema.scoreLedger).where(eq(schema.scoreLedger.id, id));
    }
    for (const taskId of createdTaskIds) {
      const subs = await db
        .select({ id: schema.taskSubmissions.id })
        .from(schema.taskSubmissions)
        .where(eq(schema.taskSubmissions.taskId, taskId));
      if (subs.length > 0) {
        await db
          .delete(schema.scoreLedger)
          .where(
            and(
              inArray(schema.scoreLedger.sourceType, ["task", "assignment"]),
              inArray(
                schema.scoreLedger.sourceId,
                subs.map((s) => s.id)
              )
            )
          );
      }
      await db.delete(schema.tasks).where(eq(schema.tasks.id, taskId));
    }
    for (const sessionId of createdSessionIds) {
      const recs = await db
        .select({ id: schema.attendanceRecords.id })
        .from(schema.attendanceRecords)
        .where(eq(schema.attendanceRecords.sessionId, sessionId));
      if (recs.length > 0) {
        await db
          .delete(schema.scoreLedger)
          .where(
            and(
              eq(schema.scoreLedger.sourceType, "attendance"),
              inArray(
                schema.scoreLedger.sourceId,
                recs.map((r) => r.id)
              )
            )
          );
      }
      await db
        .delete(schema.branchSessions)
        .where(eq(schema.branchSessions.id, sessionId));
    }
  });

  async function loadTestActors() {
    const [season] = await db
      .select()
      .from(schema.seasons)
      .where(eq(schema.seasons.status, "active"))
      .limit(1);
    if (!season) throw new Error("Active season not found in test DB");

    const [aiCommittee] = await db
      .select()
      .from(schema.committees)
      .where(
        and(
          eq(schema.committees.seasonId, season.id),
          eq(schema.committees.slug, "ai-and-machine-learning")
        )
      )
      .limit(1);
    if (!aiCommittee) throw new Error("AI committee not found in test DB");

    const [masterAdminRow] = await db
      .select({
        id: schema.rosterMemberships.id,
        personId: schema.rosterMemberships.personId,
        role: schema.rosterMemberships.role,
        committeeId: schema.rosterMemberships.committeeId,
        email: schema.persons.email,
      })
      .from(schema.rosterMemberships)
      .innerJoin(
        schema.persons,
        eq(schema.rosterMemberships.personId, schema.persons.id)
      )
      .where(
        and(
          eq(schema.rosterMemberships.seasonId, season.id),
          eq(schema.rosterMemberships.role, "master_admin"),
          eq(schema.rosterMemberships.isActive, true)
        )
      )
      .limit(1);
    if (!masterAdminRow) throw new Error("Master Admin not found in test DB");

    const [aiMemberRow] = await db
      .select({
        id: schema.rosterMemberships.id,
        personId: schema.rosterMemberships.personId,
        committeeId: schema.rosterMemberships.committeeId,
      })
      .from(schema.rosterMemberships)
      .where(
        and(
          eq(schema.rosterMemberships.seasonId, season.id),
          eq(schema.rosterMemberships.committeeId, aiCommittee.id),
          eq(schema.rosterMemberships.role, "member"),
          eq(schema.rosterMemberships.isActive, true)
        )
      )
      .limit(1);
    if (!aiMemberRow) throw new Error("AI member not found in test DB");

    const [aiHeadRow] = await db
      .select({
        id: schema.rosterMemberships.id,
      })
      .from(schema.rosterMemberships)
      .where(
        and(
          eq(schema.rosterMemberships.seasonId, season.id),
          eq(schema.rosterMemberships.committeeId, aiCommittee.id),
          eq(schema.rosterMemberships.role, "committee_head"),
          eq(schema.rosterMemberships.isActive, true)
        )
      )
      .limit(1);
    if (!aiHeadRow) throw new Error("AI Committee Head not found in test DB");

    return {
      season,
      aiCommittee,
      aiHeadId: aiHeadRow.id,
      hrAdminActor: {
        profile: {
          id: masterAdminRow.id,
          personId: masterAdminRow.personId,
          email: masterAdminRow.email ?? "",
          role: "master_admin" as const,
          committeeId: masterAdminRow.committeeId,
          trackedCommitteeId: null,
        },
      },
      aiMember: aiMemberRow,
    };
  }

  it("allows grading and re-grading ungraded assignments in a published month without altering the frozen leaderboard snapshot or drifting into another month", async () => {
    const { season, aiCommittee, hrAdminActor, aiMember } =
      await loadTestActors();

    // Confirm 2026-10 is already published & snapshot frozen
    const beforeLeaderboard = await getCommitteeLeaderboard(
      "ai-and-machine-learning",
      PUBLISHED_MONTH
    );
    expect(beforeLeaderboard).not.toBeNull();
    const beforePublishingPage =
      await getSnapshotForPublishingPage(PUBLISHED_MONTH);
    expect(beforePublishingPage?.status).toBe("published");

    const beforeScores = await getMemberMonthlyScores(aiMember.id);
    const beforeOctTotal =
      beforeScores.find((m) => m.month === PUBLISHED_MONTH)?.totalScore ?? 0;

    // Create an assignment due in the already-published month (2026-10)
    const createRes = await createTaskAsActor(
      {
        title: "Late-Graded October Assignment",
        description: "Test assignment due in a locked month",
        workType: "assignment",
        targetCommitteeId: aiCommittee.id,
        targetType: "group",
        targetGroup: "committee_members",
        dueAt: "2026-10-25T18:00:00.000Z",
        maxPoints: 50,
      },
      hrAdminActor
    );
    expect(createRes.ok, createRes.error).toBe(true);
    const taskId = createRes.taskId!;
    createdTaskIds.push(taskId);

    // Member submits
    const submitRes = await submitMemberTask(
      {
        taskId,
        submissionUrl: "https://example.com/late-october-deliverable",
      },
      aiMember.id
    );
    expect(submitRes.ok).toBe(true);

    const [submission] = await db
      .select()
      .from(schema.taskSubmissions)
      .where(
        and(
          eq(schema.taskSubmissions.taskId, taskId),
          eq(schema.taskSubmissions.membershipId, aiMember.id)
        )
      )
      .limit(1);
    expect(submission).toBeDefined();

    // Grade the previously ungraded assignment AFTER 2026-10 is locked
    const firstGrade = await gradeTaskSubmissionAsActor(
      {
        submissionId: submission.id,
        effortScore: 4,
        qualityScore: 4,
        timelinessScore: 4,
        notes: "Graded after month lock",
      },
      hrAdminActor
    );
    expect(firstGrade.ok).toBe(true);
    expect(firstGrade.totalPoints).toBeGreaterThan(0);

    // Ledger entry must be attributed to 2026-10 (task due month)
    const [ledgerAfterFirst] = await db
      .select()
      .from(schema.scoreLedger)
      .where(
        and(
          eq(schema.scoreLedger.seasonId, season.id),
          eq(schema.scoreLedger.sourceId, submission.id)
        )
      )
      .limit(1);
    expect(ledgerAfterFirst?.month).toBe(PUBLISHED_MONTH);
    expect(ledgerAfterFirst?.points).toBe(firstGrade.totalPoints);

    // Re-grade the same submission (e.g. score correction for documentation)
    const secondGrade = await gradeTaskSubmissionAsActor(
      {
        submissionId: submission.id,
        effortScore: 5,
        qualityScore: 5,
        timelinessScore: 5,
        notes: "Updated grade for documentation",
      },
      hrAdminActor
    );
    expect(secondGrade.ok).toBe(true);
    expect(secondGrade.totalPoints).toBe(50);

    // Re-grading must STILL stay pinned to 2026-10 and never drift into the current month!
    const [ledgerAfterSecond] = await db
      .select()
      .from(schema.scoreLedger)
      .where(
        and(
          eq(schema.scoreLedger.seasonId, season.id),
          eq(schema.scoreLedger.sourceId, submission.id)
        )
      )
      .limit(1);
    expect(ledgerAfterSecond?.month).toBe(PUBLISHED_MONTH);
    expect(ledgerAfterSecond?.points).toBe(50);

    // Member's live overall/ledger score reflects the +50 points
    const afterScores = await getMemberMonthlyScores(aiMember.id);
    const afterOctTotal =
      afterScores.find((m) => m.month === PUBLISHED_MONTH)?.totalScore ?? 0;
    expect(afterOctTotal).toBe(beforeOctTotal + 50);

    // Frozen leaderboard snapshot MUST remain completely unchanged
    const afterLeaderboard = await getCommitteeLeaderboard(
      "ai-and-machine-learning",
      PUBLISHED_MONTH
    );
    expect(afterLeaderboard).toEqual(beforeLeaderboard);

    // Re-publishing an already published month remains a no-op (never overwrites snapshot)
    const republishRes = await publishMonthlySnapshotAsActor(
      PUBLISHED_MONTH,
      hrAdminActor
    );
    expect(republishRes.ok).toBe(true);
    const afterRepublishLeaderboard = await getCommitteeLeaderboard(
      "ai-and-machine-learning",
      PUBLISHED_MONTH
    );
    expect(afterRepublishLeaderboard).toEqual(beforeLeaderboard);

    // Clean up task via deleteTaskAsActor (verifying deletion in a published month also works)
    const deleteRes = await deleteTaskAsActor(taskId, hrAdminActor);
    expect(deleteRes.ok).toBe(true);
    createdTaskIds.pop();
  });

  it("allows updating attendance and manual ledger entries in a published month while keeping the frozen snapshot unchanged", async () => {
    const { aiCommittee, aiHeadId, hrAdminActor, aiMember } =
      await loadTestActors();

    const beforeLeaderboard = await getCommitteeLeaderboard(
      "ai-and-machine-learning",
      PUBLISHED_MONTH
    );

    // 1. Attendance in a published month
    const sessionRes = await createSessionAsActor(
      {
        title: "October Retroactive Session",
        sessionMode: "offline",
        committeeId: aiCommittee.id,
        instructorMembershipIds: [aiHeadId],
        startsAt: "2026-10-20T16:00:00.000Z",
        basePoints: 10,
        punctualityBonus: 5,
      },
      hrAdminActor
    );
    expect(sessionRes.ok, sessionRes.error).toBe(true);
    const sessionId = sessionRes.sessionId!;
    createdSessionIds.push(sessionId);

    const attRes = await setSessionMemberAttendanceAsActor(
      {
        sessionId,
        membershipId: aiMember.id,
        status: "on_time",
        overrideReason: "Late documentation",
      },
      hrAdminActor
    );
    expect(attRes.ok).toBe(true);
    expect(attRes.pointsAwarded).toBe(15);

    const delSessionRes = await deleteSessionAsActor(sessionId, hrAdminActor);
    expect(delSessionRes.ok).toBe(true);
    createdSessionIds.pop();

    // 2. Manual ledger add / edit / delete in a published month
    const addRes = await addManualLedgerEntryAsActor(
      {
        membershipId: aiMember.id,
        month: PUBLISHED_MONTH,
        points: 12,
        reason: "Retroactive bonus documentation",
      },
      hrAdminActor
    );
    expect(addRes.ok).toBe(true);
    const entryId = addRes.id!;
    createdLedgerIds.push(entryId);

    const editRes = await updateManualLedgerEntryAsActor(
      {
        entryId,
        month: PUBLISHED_MONTH,
        points: 18,
        reason: "Updated retroactive bonus",
      },
      hrAdminActor
    );
    expect(editRes.ok).toBe(true);

    const deleteLedgerRes = await deleteManualLedgerEntryAsActor(
      entryId,
      hrAdminActor
    );
    expect(deleteLedgerRes.ok).toBe(true);
    createdLedgerIds.pop();

    // Frozen leaderboard snapshot is still untouched
    const afterLeaderboard = await getCommitteeLeaderboard(
      "ai-and-machine-learning",
      PUBLISHED_MONTH
    );
    expect(afterLeaderboard).toEqual(beforeLeaderboard);
  });

  it("accepts 0/0/0 grades and scales 1/1/1 proportionally to 4 pts on a 20-point assignment through the real grading service", async () => {
    const { season, aiCommittee, hrAdminActor, aiMember } =
      await loadTestActors();

    const createRes = await createTaskAsActor(
      {
        title: "20pt Proportional Rubric Test",
        description: "Verify 0-5 bounds and proportional scaling",
        workType: "assignment",
        targetCommitteeId: aiCommittee.id,
        targetType: "group",
        targetGroup: "committee_members",
        dueAt: "2026-11-20T18:00:00.000Z",
        maxPoints: 20,
      },
      hrAdminActor
    );
    expect(createRes.ok, createRes.error).toBe(true);
    const taskId = createRes.taskId!;
    createdTaskIds.push(taskId);

    const [submission] = await db
      .select()
      .from(schema.taskSubmissions)
      .where(
        and(
          eq(schema.taskSubmissions.taskId, taskId),
          eq(schema.taskSubmissions.membershipId, aiMember.id)
        )
      )
      .limit(1);
    expect(submission).toBeDefined();

    // Negative score must still be rejected
    const negRes = await gradeTaskSubmissionAsActor(
      {
        submissionId: submission.id,
        effortScore: -1,
        qualityScore: 2,
        timelinessScore: 2,
      },
      hrAdminActor
    );
    expect(negRes.ok).toBe(false);

    // 1, 1, 1 on a 20pt assignment must award 4 pts (not 20 pts)
    const lowRes = await gradeTaskSubmissionAsActor(
      {
        submissionId: submission.id,
        effortScore: 1,
        qualityScore: 1,
        timelinessScore: 1,
      },
      hrAdminActor
    );
    expect(lowRes.ok, lowRes.error).toBe(true);
    expect(lowRes.totalPoints).toBe(4);

    // 0, 0, 0 must be accepted and award 0 pts
    const zeroRes = await gradeTaskSubmissionAsActor(
      {
        submissionId: submission.id,
        effortScore: 0,
        qualityScore: 0,
        timelinessScore: 0,
      },
      hrAdminActor
    );
    expect(zeroRes.ok, zeroRes.error).toBe(true);
    expect(zeroRes.totalPoints).toBe(0);

    const [ledgerRow] = await db
      .select()
      .from(schema.scoreLedger)
      .where(
        and(
          eq(schema.scoreLedger.seasonId, season.id),
          eq(schema.scoreLedger.sourceId, submission.id)
        )
      )
      .limit(1);
    expect(ledgerRow?.points).toBe(0);

    const delRes = await deleteTaskAsActor(taskId, hrAdminActor);
    expect(delRes.ok).toBe(true);
    createdTaskIds.pop();
  });

  it("stores date-only assignment deadlines at 11:59 PM Africa/Cairo time", async () => {
    const { aiCommittee, hrAdminActor } = await loadTestActors();

    const createRes = await createTaskAsActor(
      {
        title: "End-of-Day Cairo Deadline Test",
        workType: "assignment",
        targetCommitteeId: aiCommittee.id,
        targetType: "group",
        targetGroup: "committee_members",
        dueAt: "2026-12-13",
        maxPoints: 20,
      },
      hrAdminActor
    );
    expect(createRes.ok, createRes.error).toBe(true);
    const taskId = createRes.taskId!;
    createdTaskIds.push(taskId);

    const [savedTask] = await db
      .select({ dueAt: schema.tasks.dueAt })
      .from(schema.tasks)
      .where(eq(schema.tasks.id, taskId))
      .limit(1);
    expect(savedTask?.dueAt?.toISOString()).toBe("2026-12-13T21:59:00.000Z");

    const delRes = await deleteTaskAsActor(taskId, hrAdminActor);
    expect(delRes.ok).toBe(true);
    createdTaskIds.pop();
  });
});
