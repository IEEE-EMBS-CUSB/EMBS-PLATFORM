import { afterAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import * as schema from "@/db/schema";
import { hashPassword } from "@/lib/password";
import {
  createTaskAsActor,
  gradeTaskSubmissionAsActor,
  toggleTaskCompletionAsActor,
  updateTaskAsActor,
} from "@/services/hr-ops/tasks.service";
import {
  getMemberDashboard,
  getMemberMonthlyScores,
  getMemberTasks,
} from "@/services/member.service";

const RUN_ID = `w3-${Date.now()}`;

describe("Wave 3: Task maxPoints/dueAt sync and Member Portal metric accuracy", () => {
  const createdTaskIds: string[] = [];
  const createdSessionIds: string[] = [];
  const createdPersonIds: string[] = [];
  const createdCommitteeIds: string[] = [];
  const createdSnapshotIds: string[] = [];

  afterAll(async () => {
    for (const id of createdSnapshotIds) {
      await db.delete(schema.monthlySnapshots).where(eq(schema.monthlySnapshots.id, id));
    }
    for (const id of createdTaskIds) {
      await db.delete(schema.tasks).where(eq(schema.tasks.id, id));
    }
    for (const id of createdSessionIds) {
      await db.delete(schema.branchSessions).where(eq(schema.branchSessions.id, id));
    }
    for (const id of createdPersonIds) {
      await db
        .delete(schema.rosterMemberships)
        .where(eq(schema.rosterMemberships.personId, id));
      await db.delete(schema.persons).where(eq(schema.persons.id, id));
    }
    for (const id of createdCommitteeIds) {
      await db.delete(schema.committees).where(eq(schema.committees.id, id));
    }
  });

  async function loadSeasonBase() {
    const [season] = await db
      .select()
      .from(schema.seasons)
      .where(eq(schema.seasons.status, "active"))
      .limit(1);
    if (!season) throw new Error("No active season");

    const tracks = await db
      .select()
      .from(schema.committeeTracks)
      .where(eq(schema.committeeTracks.seasonId, season.id));

    const memberships = await db
      .select({
        id: schema.rosterMemberships.id,
        personId: schema.rosterMemberships.personId,
        role: schema.rosterMemberships.role,
        committeeId: schema.rosterMemberships.committeeId,
        email: schema.persons.email,
      })
      .from(schema.rosterMemberships)
      .innerJoin(schema.persons, eq(schema.rosterMemberships.personId, schema.persons.id))
      .where(
        and(
          eq(schema.rosterMemberships.seasonId, season.id),
          eq(schema.rosterMemberships.isActive, true)
        )
      );

    const master = memberships.find((m) => m.role === "master_admin")!;
    const activeRankedPersons = new Set(
      memberships
        .filter((m) => m.role === "member" || m.role === "hr_member")
        .map((m) => m.personId)
    );
    return { season, tracks, master, activeRankedPersons };
  }

  it("supports maxPoints up to 1000 on updateTaskAsActor and recalculates graded assignment & checkable task ledger entries", async () => {
    const { season, tracks, master } = await loadSeasonBase();
    const pw = hashPassword("Test1234!");

    const [comm] = await db
      .insert(schema.committees)
      .values({
        seasonId: season.id,
        trackId: tracks[0]!.id,
        name: `W3 Sync Comm ${RUN_ID}`,
        slug: `w3-sync-${RUN_ID}`,
        category: "technical",
        isActive: true,
      })
      .returning();
    createdCommitteeIds.push(comm.id);

    const [p] = await db
      .insert(schema.persons)
      .values({
        fullName: `W3 Member ${RUN_ID}`,
        email: `w3-mem-${RUN_ID}@test.local`,
        passwordHash: pw,
        isActive: true,
        mustChangePassword: false,
      })
      .returning();
    createdPersonIds.push(p.id);

    const [mem] = await db
      .insert(schema.rosterMemberships)
      .values({
        seasonId: season.id,
        personId: p.id,
        role: "member",
        committeeId: comm.id,
        isActive: true,
      })
      .returning();

    const masterActor = {
      profile: {
        id: master.id,
        personId: master.personId,
        email: master.email ?? "master@cu.edu.eg",
        role: "master_admin" as const,
        committeeId: master.committeeId,
        managedTrackId: null,
      },
    };

    // 1. Assignment initially maxPoints 20 in Nov -> graded 5/5/5 (20 pts) -> updated to maxPoints 600 in Dec!
    const createdAsg = await createTaskAsActor(
      {
        title: `W3 Asg ${RUN_ID}`,
        workType: "assignment",
        dueAt: "2026-11-20",
        maxPoints: 20,
        targetType: "specific_person",
        assignedToMembershipId: mem.id,
      },
      masterActor
    );
    expect(createdAsg.ok, createdAsg.error).toBe(true);
    const asgId = createdAsg.taskId!;
    createdTaskIds.push(asgId);

    const [subRow] = await db
      .select()
      .from(schema.taskSubmissions)
      .where(
        and(
          eq(schema.taskSubmissions.taskId, asgId),
          eq(schema.taskSubmissions.membershipId, mem.id)
        )
      );

    const graded = await gradeTaskSubmissionAsActor(
      {
        submissionId: subRow.id,
        effortScore: 5,
        qualityScore: 5,
        timelinessScore: 5,
        notes: "Perfect",
      },
      masterActor
    );
    expect(graded.ok, graded.error).toBe(true);

    const updatedAsg = await updateTaskAsActor(
      {
        taskId: asgId,
        title: `W3 Asg Updated ${RUN_ID}`,
        description: "Updated specs",
        dueAt: "2026-12-10",
        maxPoints: 600,
      },
      masterActor
    );
    expect(updatedAsg.ok, updatedAsg.error).toBe(true);

    const [recalcedSub] = await db
      .select()
      .from(schema.taskSubmissions)
      .where(eq(schema.taskSubmissions.id, subRow.id));
    expect(recalcedSub.totalPoints).toBe(600);

    const [asgLedger] = await db
      .select()
      .from(schema.scoreLedger)
      .where(eq(schema.scoreLedger.sourceId, subRow.id));
    expect(asgLedger?.points).toBe(600);
    expect(asgLedger?.month).toBe("2026-12");

    // 2. Checkable task initially 10 pts -> completed -> updated to 50 pts!
    const createdTask = await createTaskAsActor(
      {
        title: `W3 Task ${RUN_ID}`,
        workType: "task",
        completionMode: "hr_only",
        dueAt: "2026-11-22",
        maxPoints: 10,
        targetType: "specific_person",
        assignedToMembershipId: mem.id,
      },
      masterActor
    );
    expect(createdTask.ok, createdTask.error).toBe(true);
    const tid = createdTask.taskId!;
    createdTaskIds.push(tid);

    const [tSub] = await db
      .select()
      .from(schema.taskSubmissions)
      .where(
        and(
          eq(schema.taskSubmissions.taskId, tid),
          eq(schema.taskSubmissions.membershipId, mem.id)
        )
      );
    const toggled = await toggleTaskCompletionAsActor(
      { submissionId: tSub.id, completed: true },
      masterActor
    );
    expect(toggled.ok, toggled.error).toBe(true);

    const updatedTask = await updateTaskAsActor(
      {
        taskId: tid,
        title: `W3 Task Updated ${RUN_ID}`,
        dueAt: "2026-12-05",
        maxPoints: 50,
      },
      masterActor
    );
    expect(updatedTask.ok, updatedTask.error).toBe(true);

    const [recalcedTaskSub] = await db
      .select()
      .from(schema.taskSubmissions)
      .where(eq(schema.taskSubmissions.id, tSub.id));
    expect(recalcedTaskSub.totalPoints).toBe(50);

    const [tLedger] = await db
      .select()
      .from(schema.scoreLedger)
      .where(eq(schema.scoreLedger.sourceId, tSub.id));
    expect(tLedger?.points).toBe(50);
    expect(tLedger?.month).toBe("2026-12");
  });

  it("reports Unranked (null) instead of #1 for 0-pt members, full overallTotal cohort, cumulative livePoints, true streak, no fake maxPoints, real deadline onTime, and multi-hat branch-wide tasks", async () => {
    const { season, tracks, master, activeRankedPersons } = await loadSeasonBase();
    const pw = hashPassword("Test1234!");

    const [commA, commB] = await db
      .insert(schema.committees)
      .values([
        {
          seasonId: season.id,
          trackId: tracks[0]!.id,
          name: `W3 Comm A ${RUN_ID}`,
          slug: `w3-ca-${RUN_ID}`,
          category: "technical",
          isActive: true,
        },
        {
          seasonId: season.id,
          trackId: tracks[0]!.id,
          name: `W3 Comm B ${RUN_ID}`,
          slug: `w3-cb-${RUN_ID}`,
          category: "technical",
          isActive: true,
        },
      ])
      .returning();
    createdCommitteeIds.push(commA.id, commB.id);

    const [pZero, pMulti] = await db
      .insert(schema.persons)
      .values([
        {
          fullName: `W3 Zero Member ${RUN_ID}`,
          email: `w3-zero-${RUN_ID}@test.local`,
          passwordHash: pw,
          isActive: true,
          mustChangePassword: false,
        },
        {
          fullName: `W3 Multi Member ${RUN_ID}`,
          email: `w3-multi-${RUN_ID}@test.local`,
          passwordHash: pw,
          isActive: true,
          mustChangePassword: false,
        },
      ])
      .returning();
    createdPersonIds.push(pZero.id, pMulti.id);

    const [memZero, memMultiA, memMultiB] = await db
      .insert(schema.rosterMemberships)
      .values([
        {
          seasonId: season.id,
          personId: pZero.id,
          role: "member",
          committeeId: commA.id,
          isActive: true,
        },
        {
          seasonId: season.id,
          personId: pMulti.id,
          role: "committee_head",
          committeeId: commA.id,
          isActive: true,
        },
        {
          seasonId: season.id,
          personId: pMulti.id,
          role: "member",
          committeeId: commB.id,
          isActive: true,
        },
      ])
      .returning();

    // Publish 2026-12 snapshot so December is live/published in monthlyHistory too
    const [snapDec] = await db
      .insert(schema.monthlySnapshots)
      .values({
        seasonId: season.id,
        month: "2026-12",
        status: "published",
        snapshotJson: { month: "2026-12", rankings: [] },
        publishedBy: master.id,
      })
      .onConflictDoNothing()
      .returning();
    if (snapDec) createdSnapshotIds.push(snapDec.id);

    // 1. 0-point member dashboard -> currentRank must be null (NOT 1!)
    const zeroDash = await getMemberDashboard(memZero.id);
    expect(zeroDash).not.toBeNull();
    expect(zeroDash!.engagement!.currentRank).toBeNull();

    // 2. Give memMultiB 50 pts in 2026-10 and 80 pts in 2026-12 -> cumulative livePoints = 130,
    // overallTotal >= activeRankedPersons.size, components have no hardcoded maxPoints!
    await db.insert(schema.scoreLedger).values([
      {
        seasonId: season.id,
        membershipId: memMultiB.id,
        month: "2026-10",
        sourceType: "manual_override",
        postingScope: "committee",
        committeeId: commB.id,
        points: 50,
        reason: "Bonus Oct",
        createdBy: master.id,
      },
      {
        seasonId: season.id,
        membershipId: memMultiB.id,
        month: "2026-12",
        sourceType: "manual_override",
        postingScope: "committee",
        committeeId: commB.id,
        points: 80,
        reason: "Bonus Dec",
        createdBy: master.id,
      },
    ]);

    // 3. Attendance records for memMultiB: oldest Present -> middle Absent -> newest Present -> streak = 1 (not 2!)
    //    Plus an Excused session after Present should NOT break streak!
    const [s1, s2, s3, s4] = await db
      .insert(schema.branchSessions)
      .values([
        {
          seasonId: season.id,
          committeeId: commB.id,
          title: `W3 S1 ${RUN_ID}`,
          startsAt: new Date("2026-12-01T12:00:00Z"),
          sessionMode: "offline",
          checkinOpen: false,
          checkinCode: `${Math.floor(100000 + Math.random() * 899999)}`,
          basePoints: 10,
          punctualityBonus: 5,
          punctualityCutoffMinutes: 15,
        },
        {
          seasonId: season.id,
          committeeId: commB.id,
          title: `W3 S2 ${RUN_ID}`,
          startsAt: new Date("2026-12-02T12:00:00Z"),
          sessionMode: "offline",
          checkinOpen: false,
          checkinCode: `${Math.floor(100000 + Math.random() * 899999)}`,
          basePoints: 10,
          punctualityBonus: 5,
          punctualityCutoffMinutes: 15,
        },
        {
          seasonId: season.id,
          committeeId: commB.id,
          title: `W3 S3 ${RUN_ID}`,
          startsAt: new Date("2026-12-03T12:00:00Z"),
          sessionMode: "offline",
          checkinOpen: false,
          checkinCode: `${Math.floor(100000 + Math.random() * 899999)}`,
          basePoints: 10,
          punctualityBonus: 5,
          punctualityCutoffMinutes: 15,
        },
        {
          seasonId: season.id,
          committeeId: commB.id,
          title: `W3 S4 ${RUN_ID}`,
          startsAt: new Date("2026-12-04T12:00:00Z"),
          sessionMode: "offline",
          checkinOpen: false,
          checkinCode: `${Math.floor(100000 + Math.random() * 899999)}`,
          basePoints: 10,
          punctualityBonus: 5,
          punctualityCutoffMinutes: 15,
        },
      ])
      .returning();
    createdSessionIds.push(s1.id, s2.id, s3.id, s4.id);

    await db.insert(schema.attendanceRecords).values([
      { sessionId: s1.id, membershipId: memMultiB.id, status: "present", isPunctual: true, pointsAwarded: 15 },
      { sessionId: s2.id, membershipId: memMultiB.id, status: "absent", isPunctual: false, pointsAwarded: 0 },
      { sessionId: s3.id, membershipId: memMultiB.id, status: "present", isPunctual: true, pointsAwarded: 15 },
      { sessionId: s4.id, membershipId: memMultiB.id, status: "excused", isPunctual: false, pointsAwarded: 0 },
    ]);

    const multiDash = await getMemberDashboard(memMultiB.id);
    expect(multiDash).not.toBeNull();
    // Streak stops at absent s2 (s4 is excused, s3 is attended -> streak is 1, not 2!)
    expect(multiDash!.engagement!.attendanceStreak).toBe(1);
    // Cumulative season ledger (Dec: 80 + Oct: 50 -> 130)
    expect(multiDash!.engagement!.livePoints).toBe(130);

    const scores = await getMemberMonthlyScores(memMultiB.id);
    const decScore = scores.find((s) => s.month === "2026-12") ?? scores[0]!;
    expect(decScore.overallTotal).toBeGreaterThanOrEqual(activeRankedPersons.size);
    for (const comp of decScore.components) {
      expect(comp.maxPoints).toBeUndefined();
    }

    // 4. Task submission submitted BEFORE dueAt but given low timelinessScore=2 must NOT have onTime=false!
    //    AND branch-wide task submitted on memMultiA hat must show under getMemberTasks(memMultiB.id)!
    const [branchTask] = await db
      .insert(schema.tasks)
      .values({
        seasonId: season.id,
        committeeId: null,
        title: `W3 Branch Multihat Task ${RUN_ID}`,
        workType: "assignment",
        completionMode: "self_report",
        maxPoints: 20,
        dueAt: new Date("2026-12-20T21:59:00.000Z"),
        createdBy: master.id,
      })
      .returning();
    createdTaskIds.push(branchTask.id);

    await db.insert(schema.taskSubmissions).values({
      taskId: branchTask.id,
      membershipId: memMultiA.id,
      submittedAt: new Date("2026-12-19T10:00:00.000Z"),
      gradedAt: new Date("2026-12-21T10:00:00.000Z"),
      effortScore: 4,
      qualityScore: 4,
      timelinessScore: 2,
      totalPoints: 14,
    });

    const multiTasks = await getMemberTasks(memMultiB.id);
    const bt = multiTasks.find((t) => t.id === branchTask.id);
    expect(bt).toBeDefined();
    expect(bt!.onTime).toBe(true);
    expect(bt!.timeliness).toBe(2);
  });
});
