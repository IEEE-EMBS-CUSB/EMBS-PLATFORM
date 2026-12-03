import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "@/db";
import * as schema from "@/db/schema";
import { eq, inArray } from "drizzle-orm";
import {
  getMemberAttendance,
  getMemberFeedback,
  getMemberTasks,
  getMemberUpcomingSessions,
} from "@/services/member.service";
import { getMemberNavNotifications } from "@/services/notifications.service";

describe("Member portal strict per-committee context separation", () => {
  const tag = `ctx-sep-${Date.now()}`;
  let seasonId = "";
  let gdCommitteeId = "";
  let aiCommitteeId = "";
  let personId = "";
  let gdMembershipId = "";
  let aiMembershipId = "";
  const createdTaskIds: string[] = [];
  const createdSessionIds: string[] = [];
  const createdFeedbackIds: string[] = [];

  beforeAll(async () => {
    const [activeSeason] = await db
      .select({ id: schema.seasons.id })
      .from(schema.seasons)
      .where(eq(schema.seasons.status, "active"))
      .limit(1);
    seasonId = activeSeason.id;

    const committees = await db
      .select({ id: schema.committees.id, slug: schema.committees.slug })
      .from(schema.committees)
      .where(eq(schema.committees.seasonId, seasonId));

    gdCommitteeId = committees.find((c) => c.slug === "graphic-design")!.id;
    aiCommitteeId = committees.find(
      (c) => c.slug === "ai-and-machine-learning"
    )!.id;

    const [person] = await db
      .insert(schema.persons)
      .values({
        fullName: `Multi Committee Member ${tag}`,
        email: `${tag}@cu.edu.eg`,
        isActive: true,
      })
      .returning();
    personId = person.id;

    const [gdMem] = await db
      .insert(schema.rosterMemberships)
      .values({
        personId,
        seasonId,
        committeeId: gdCommitteeId,
        role: "member",
        isActive: true,
      })
      .returning();
    gdMembershipId = gdMem.id;

    const [aiMem] = await db
      .insert(schema.rosterMemberships)
      .values({
        personId,
        seasonId,
        committeeId: aiCommitteeId,
        role: "member",
        isActive: true,
      })
      .returning();
    aiMembershipId = aiMem.id;

    const futureDue = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);

    // 1. Assignments in Graphic Design vs AI & ML
    const [gdTask] = await db
      .insert(schema.tasks)
      .values({
        seasonId,
        committeeId: gdCommitteeId,
        title: `Photoshop Basics ${tag}`,
        workType: "assignment",
        dueAt: futureDue,
        maxPoints: 50,
      })
      .returning();
    createdTaskIds.push(gdTask.id);

    const [aiTask] = await db
      .insert(schema.tasks)
      .values({
        seasonId,
        committeeId: aiCommitteeId,
        title: `AI Task 1 ${tag}`,
        workType: "assignment",
        dueAt: futureDue,
        maxPoints: 50,
      })
      .returning();
    createdTaskIds.push(aiTask.id);

    await db.insert(schema.taskSubmissions).values([
      { taskId: gdTask.id, membershipId: gdMembershipId },
      { taskId: aiTask.id, membershipId: aiMembershipId },
    ]);

    // 2. Live upcoming sessions + past attendance records in GD vs AI + Branch-wide
    const now = new Date();
    const soonStart = new Date(now.getTime() + 30 * 60 * 1000);
    const liveEnd = new Date(now.getTime() + 90 * 60 * 1000);
    const pastStart = new Date(now.getTime() - 24 * 60 * 60 * 1000);

    const [gdUpcoming] = await db
      .insert(schema.branchSessions)
      .values({
        seasonId,
        committeeId: gdCommitteeId,
        title: `GD Live Workshop ${tag}`,
        startsAt: soonStart,
        checkinOpen: true,
        checkinStartsAt: now,
        checkinEndsAt: liveEnd,
      })
      .returning();
    createdSessionIds.push(gdUpcoming.id);

    const [aiUpcoming] = await db
      .insert(schema.branchSessions)
      .values({
        seasonId,
        committeeId: aiCommitteeId,
        title: `AI Live Workshop ${tag}`,
        startsAt: soonStart,
        checkinOpen: true,
        checkinStartsAt: now,
        checkinEndsAt: liveEnd,
      })
      .returning();
    createdSessionIds.push(aiUpcoming.id);

    const [branchUpcoming] = await db
      .insert(schema.branchSessions)
      .values({
        seasonId,
        committeeId: null,
        title: `Branch Opening ${tag}`,
        startsAt: soonStart,
        checkinOpen: false,
      })
      .returning();
    createdSessionIds.push(branchUpcoming.id);

    const [gdPast] = await db
      .insert(schema.branchSessions)
      .values({
        seasonId,
        committeeId: gdCommitteeId,
        title: `GD Past Session ${tag}`,
        startsAt: pastStart,
      })
      .returning();
    createdSessionIds.push(gdPast.id);

    const [aiPast] = await db
      .insert(schema.branchSessions)
      .values({
        seasonId,
        committeeId: aiCommitteeId,
        title: `AI Past Session ${tag}`,
        startsAt: pastStart,
      })
      .returning();
    createdSessionIds.push(aiPast.id);

    await db.insert(schema.attendanceRecords).values([
      {
        sessionId: gdPast.id,
        membershipId: gdMembershipId,
        status: "present",
        isPunctual: true,
        pointsAwarded: 15,
      },
      {
        sessionId: aiPast.id,
        membershipId: aiMembershipId,
        status: "present",
        isPunctual: true,
        pointsAwarded: 15,
      },
    ]);

    const [author] = await db
      .select({ id: schema.rosterMemberships.id })
      .from(schema.rosterMemberships)
      .where(eq(schema.rosterMemberships.seasonId, seasonId))
      .limit(1);

    // 3. Published feedback in GD vs AI
    const [gdFb] = await db
      .insert(schema.hrFeedback)
      .values({
        seasonId,
        membershipId: gdMembershipId,
        category: "recognition",
        content: `Great poster layout ${tag}`,
        isPublished: true,
        isWarning: false,
        createdBy: author.id,
      })
      .returning();
    createdFeedbackIds.push(gdFb.id);

    const [aiFb] = await db
      .insert(schema.hrFeedback)
      .values({
        seasonId,
        membershipId: aiMembershipId,
        category: "recognition",
        content: `Great neural net ${tag}`,
        isPublished: true,
        isWarning: false,
        createdBy: author.id,
      })
      .returning();
    createdFeedbackIds.push(aiFb.id);
  });

  afterAll(async () => {
    if (createdFeedbackIds.length > 0) {
      await db
        .delete(schema.hrFeedback)
        .where(inArray(schema.hrFeedback.id, createdFeedbackIds));
    }
    if (createdSessionIds.length > 0) {
      await db
        .delete(schema.attendanceRecords)
        .where(inArray(schema.attendanceRecords.sessionId, createdSessionIds));
      await db
        .delete(schema.branchSessions)
        .where(inArray(schema.branchSessions.id, createdSessionIds));
    }
    if (createdTaskIds.length > 0) {
      await db
        .delete(schema.taskSubmissions)
        .where(inArray(schema.taskSubmissions.taskId, createdTaskIds));
      await db
        .delete(schema.tasks)
        .where(inArray(schema.tasks.id, createdTaskIds));
    }
    if (gdMembershipId || aiMembershipId) {
      await db
        .delete(schema.rosterMemberships)
        .where(
          inArray(schema.rosterMemberships.id, [gdMembershipId, aiMembershipId])
        );
    }
    if (personId) {
      await db.delete(schema.persons).where(eq(schema.persons.id, personId));
    }
  });

  it("shows only Graphic Design tasks, sessions, attendance, feedback, and badges when Graphic Design context is active", async () => {
    const [gdTasks, gdUpcoming, gdAttendance, gdFeedback, gdBadges] =
      await Promise.all([
        getMemberTasks(gdMembershipId),
        getMemberUpcomingSessions(gdMembershipId),
        getMemberAttendance(gdMembershipId),
        getMemberFeedback(gdMembershipId),
        getMemberNavNotifications(gdMembershipId, personId),
      ]);

    // Tasks / Assignments: ONLY Graphic Design, NEVER AI
    expect(gdTasks.map((t) => t.title)).toContain(`Photoshop Basics ${tag}`);
    expect(gdTasks.map((t) => t.title)).not.toContain(`AI Task 1 ${tag}`);

    // Upcoming & live sessions: Graphic Design + Branch-wide, NEVER AI
    const upcomingTitles = gdUpcoming.map((s) => s.title);
    expect(upcomingTitles).toContain(`GD Live Workshop ${tag}`);
    expect(upcomingTitles).toContain(`Branch Opening ${tag}`);
    expect(upcomingTitles).not.toContain(`AI Live Workshop ${tag}`);

    // Past attendance: ONLY Graphic Design, NEVER AI
    const attendanceTitles = gdAttendance.map((a) => a.title);
    expect(attendanceTitles).toContain(`GD Past Session ${tag}`);
    expect(attendanceTitles).not.toContain(`AI Past Session ${tag}`);

    // Feedback: ONLY Graphic Design, NEVER AI
    const fbMessages = gdFeedback.map((f) => f.message);
    expect(fbMessages).toContain(`Great poster layout ${tag}`);
    expect(fbMessages).not.toContain(`Great neural net ${tag}`);

    // Nav badges: count ONLY Graphic Design items (1 assignment, 1 live check-in, 1 feedback — NOT 2!)
    expect(gdBadges["/member/assignments"]?.count).toBe(1);
    expect(gdBadges["/member/attendance"]?.count).toBe(1);
    expect(gdBadges["/member/feedback"]?.count).toBe(1);
  });

  it("symmetrically shows only AI & ML items when AI context is active", async () => {
    const [aiTasks, aiUpcoming, aiAttendance, aiFeedback, aiBadges] =
      await Promise.all([
        getMemberTasks(aiMembershipId),
        getMemberUpcomingSessions(aiMembershipId),
        getMemberAttendance(aiMembershipId),
        getMemberFeedback(aiMembershipId),
        getMemberNavNotifications(aiMembershipId, personId),
      ]);

    expect(aiTasks.map((t) => t.title)).toContain(`AI Task 1 ${tag}`);
    expect(aiTasks.map((t) => t.title)).not.toContain(`Photoshop Basics ${tag}`);

    const upcomingTitles = aiUpcoming.map((s) => s.title);
    expect(upcomingTitles).toContain(`AI Live Workshop ${tag}`);
    expect(upcomingTitles).toContain(`Branch Opening ${tag}`);
    expect(upcomingTitles).not.toContain(`GD Live Workshop ${tag}`);

    const attendanceTitles = aiAttendance.map((a) => a.title);
    expect(attendanceTitles).toContain(`AI Past Session ${tag}`);
    expect(attendanceTitles).not.toContain(`GD Past Session ${tag}`);

    const fbMessages = aiFeedback.map((f) => f.message);
    expect(fbMessages).toContain(`Great neural net ${tag}`);
    expect(fbMessages).not.toContain(`Great poster layout ${tag}`);

    expect(aiBadges["/member/assignments"]?.count).toBe(1);
    expect(aiBadges["/member/attendance"]?.count).toBe(1);
    expect(aiBadges["/member/feedback"]?.count).toBe(1);
  });
});
