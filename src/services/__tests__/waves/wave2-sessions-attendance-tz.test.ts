import { afterAll, describe, expect, it, vi } from "vitest";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import * as schema from "@/db/schema";

const mockSessionHolder: {
  current: {
    sessionId: string;
    personId: string;
    participantId: string;
    displayId: string;
    fullName: string;
    participantType: "member" | "attendee";
    keyVersion: number;
    issuedAt: string;
    expiresAt: string;
  } | null;
} = { current: null };

let mockIpCounter = 0;
vi.mock("@/lib/session-cookie", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/session-cookie")>();
  return {
    ...actual,
    getServerSession: vi.fn(async () => mockSessionHolder.current),
  };
});

vi.mock("next/headers", () => ({
  headers: vi.fn(async () => ({
    get: (name: string) =>
      name.toLowerCase() === "x-forwarded-for"
        ? `198.51.100.${10 + mockIpCounter}`
        : null,
  })),
}));

import {
  createSessionAsActor,
  recordMemberCheckin,
  setSessionMemberAttendanceAsActor,
  updateSessionAsActor,
} from "@/services/hr-ops/attendance.service";
import { memberCheckinAction } from "@/app/hr/attendance/actions";
import {
  getMemberAttendance,
  getMemberFeedback,
  getMemberTasks,
} from "@/services/member.service";

const RUN_ID = `w2-${Date.now()}`;

describe("Wave 2: Session edit window/cutoff, absent check-in upgrade, IP rate limit, and Cairo dates", () => {
  const createdSessionIds: string[] = [];
  const createdTaskIds: string[] = [];
  const createdFeedbackIds: string[] = [];
  const createdPersonIds: string[] = [];

  afterAll(async () => {
    for (const id of createdFeedbackIds) {
      await db.delete(schema.hrFeedback).where(eq(schema.hrFeedback.id, id));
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
  });

  async function loadFixtures() {
    const [season] = await db
      .select()
      .from(schema.seasons)
      .where(eq(schema.seasons.status, "active"))
      .limit(1);
    if (!season) throw new Error("No active season");

    const memberships = await db
      .select({
        id: schema.rosterMemberships.id,
        personId: schema.rosterMemberships.personId,
        role: schema.rosterMemberships.role,
        committeeId: schema.rosterMemberships.committeeId,
        email: schema.persons.email,
        fullName: schema.persons.fullName,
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
    const head = memberships.find((m) => m.role === "committee_head" && m.committeeId)!;
    const member = memberships.find(
      (m) => m.role === "member" && m.committeeId === head.committeeId
    )!;
    return { season, master, head, member };
  }

  it("recalculates check-in window, allows punctualityCutoffMinutes=0, and parses Cairo datetime-local on session edit", async () => {
    const { master } = await loadFixtures();
    const actor = {
      profile: {
        id: master.id,
        personId: master.personId,
        email: master.email ?? "master@cu.edu.eg",
        role: "master_admin" as const,
        committeeId: master.committeeId,
        managedTrackId: null,
      },
    };

    // Naive Cairo wall-clock string 2026-12-20T22:00 (20:00Z in winter Cairo UTC+2)
    const created = await createSessionAsActor(
      {
        title: `Cairo Session ${RUN_ID}`,
        startsAt: "2026-12-20T22:00",
        committeeId: null,
        sessionMode: "offline",
        basePoints: 10,
        punctualityBonus: 5,
        checkinWindowMinutes: 30,
        punctualityCutoffMinutes: 0,
        instructorMembershipIds: [master.id],
      },
      actor
    );
    expect(created.ok, created.error).toBe(true);
    const sid = created.sessionId!;
    createdSessionIds.push(sid);
    expect(new Date(created.session!.startsAt).toISOString()).toBe("2026-12-20T20:00:00.000Z");

    // Edit session to 2026-12-21T23:00 (21:00Z) with 90m window and 0 cutoff
    const edited = await updateSessionAsActor(
      {
        sessionId: sid,
        title: `Cairo Session Updated ${RUN_ID}`,
        startsAt: "2026-12-21T23:00",
        sessionMode: "offline",
        basePoints: 10,
        punctualityBonus: 5,
        checkinWindowMinutes: 90,
        punctualityCutoffMinutes: 0,
        instructorMembershipIds: [master.id],
      },
      actor
    );
    expect(edited.ok, edited.error).toBe(true);
    expect(new Date(edited.session!.startsAt).toISOString()).toBe("2026-12-21T21:00:00.000Z");
    expect(new Date(edited.session!.checkinStartsAt!).toISOString()).toBe(
      "2026-12-21T21:00:00.000Z"
    );
    expect(new Date(edited.session!.checkinEndsAt!).toISOString()).toBe(
      "2026-12-21T22:30:00.000Z"
    );
    expect(edited.session!.punctualityCutoffMinutes).toBe(0);
  });

  it("upgrades an absent or excused member to present on self check-in and rejects duplicate present check-ins", async () => {
    const { master, head, member } = await loadFixtures();
    const actor = {
      profile: {
        id: master.id,
        personId: master.personId,
        email: master.email ?? "master@cu.edu.eg",
        role: "master_admin" as const,
        committeeId: master.committeeId,
        managedTrackId: null,
      },
    };

    const now = new Date();
    const created = await createSessionAsActor(
      {
        title: `Upgrade Absent Session ${RUN_ID}`,
        startsAt: now.toISOString(),
        committeeId: member.committeeId,
        sessionMode: "offline",
        basePoints: 10,
        punctualityBonus: 5,
        checkinWindowMinutes: 60,
        punctualityCutoffMinutes: 15,
        instructorMembershipIds: [head.id],
      },
      actor
    );
    expect(created.ok, created.error).toBe(true);
    const sid = created.sessionId!;
    const code = created.session!.checkinCode!;
    createdSessionIds.push(sid);

    // Pre-mark member as absent (e.g., accidentally clicked Absent by HR before they arrived)
    const markedAbsent = await setSessionMemberAttendanceAsActor(
      { sessionId: sid, membershipId: member.id, status: "absent" },
      actor
    );
    expect(markedAbsent.ok, markedAbsent.error).toBe(true);

    // Member self-checks in -> should upgrade absent -> present!
    const checkedIn = await recordMemberCheckin(code, member.id);
    expect(checkedIn.ok, checkedIn.error).toBe(true);
    expect(checkedIn.pointsAwarded).toBe(15);

    const [attRow] = await db
      .select()
      .from(schema.attendanceRecords)
      .where(
        and(
          eq(schema.attendanceRecords.sessionId, sid),
          eq(schema.attendanceRecords.membershipId, member.id)
        )
      );
    expect(attRow?.status).toBe("present");
    expect(attRow?.overrideReason).toBeNull();

    // Second check-in while already present should still be rejected
    const dup = await recordMemberCheckin(code, member.id);
    expect(dup.ok).toBe(false);
    expect(dup.error).toMatch(/already checked in/i);
  });

  it("does not burn shared IP rate limits on benign already-checked-in or not-started check-in responses", async () => {
    const { master, head, member } = await loadFixtures();
    mockIpCounter = 77;
    const actor = {
      profile: {
        id: master.id,
        personId: master.personId,
        email: master.email ?? "master@cu.edu.eg",
        role: "master_admin" as const,
        committeeId: master.committeeId,
        managedTrackId: null,
      },
    };

    const futureStart = new Date(Date.now() + 2 * 60 * 60 * 1000);
    const created = await createSessionAsActor(
      {
        title: `Future Campus Wifi Session ${RUN_ID}`,
        startsAt: futureStart.toISOString(),
        committeeId: member.committeeId,
        sessionMode: "offline",
        basePoints: 10,
        punctualityBonus: 5,
        checkinWindowMinutes: 60,
        punctualityCutoffMinutes: 15,
        instructorMembershipIds: [head.id],
      },
      actor
    );
    expect(created.ok, created.error).toBe(true);
    const code = created.session!.checkinCode!;
    createdSessionIds.push(created.sessionId!);

    // Simulate 16 different people scanning the valid future session QR from the exact same campus Wi-Fi IP
    // Notice checkinIp limit is 15! With a fresh person each call, only IP limit could trigger if incremented.
    for (let i = 0; i < 16; i++) {
      mockSessionHolder.current = {
        sessionId: `sess-${i}`,
        personId: `p-campus-${RUN_ID}-${i}`,
        participantId: member.id,
        displayId: `M-${i}`,
        fullName: `Campus User ${i}`,
        participantType: "member",
        keyVersion: 2,
        issuedAt: new Date().toISOString(),
        expiresAt: new Date(Date.now() + 3600_000).toISOString(),
      };
      const res = await memberCheckinAction(code);
      expect(res.error).toBe("Check-in has not started yet.");
    }
    mockSessionHolder.current = null;
  });

  it("formats attendance, tasks, and feedback dates/months in Africa/Cairo and omits Manual HR boilerplate", async () => {
    const { season, master } = await loadFixtures();
    const [p] = await db
      .insert(schema.persons)
      .values({
        fullName: `Cairo Member ${RUN_ID}`,
        email: `cairo-mem-${RUN_ID}@test.local`,
        passwordHash: "x",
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
        committeeId: null,
        isActive: true,
      })
      .returning();

    // 2026-11-30 22:30:00Z is 2026-12-01 00:30:00 in Africa/Cairo!
    const boundaryUtc = new Date("2026-11-30T22:30:00.000Z");
    const [sess] = await db
      .insert(schema.branchSessions)
      .values({
        seasonId: season.id,
        committeeId: null,
        title: `Cairo Boundary Session ${RUN_ID}`,
        startsAt: boundaryUtc,
        sessionMode: "offline",
        checkinOpen: false,
        checkinCode: `${Math.floor(100000 + Math.random() * 899999)}`,
        basePoints: 10,
        punctualityBonus: 5,
        punctualityCutoffMinutes: 15,
      })
      .returning();
    createdSessionIds.push(sess.id);

    await db.insert(schema.attendanceRecords).values({
      sessionId: sess.id,
      membershipId: mem.id,
      status: "excused",
      isPunctual: false,
      pointsAwarded: 0,
      overrideReason: "Manual HR attendance update",
    });

    const [task] = await db
      .insert(schema.tasks)
      .values({
        seasonId: season.id,
        committeeId: null,
        title: `Cairo Boundary Task ${RUN_ID}`,
        workType: "assignment",
        completionMode: "self_report",
        maxPoints: 20,
        dueAt: boundaryUtc,
        createdAt: boundaryUtc,
        createdBy: master.id,
      })
      .returning();
    createdTaskIds.push(task.id);

    await db.insert(schema.taskSubmissions).values({
      taskId: task.id,
      membershipId: mem.id,
      submittedAt: boundaryUtc,
      gradedAt: boundaryUtc,
      totalPoints: 20,
    });

    const [fb] = await db
      .insert(schema.hrFeedback)
      .values({
        seasonId: season.id,
        membershipId: mem.id,
        content: "Midnight recognition",
        category: "recognition",
        pointsDelta: 0,
        isPublished: true,
        createdAt: boundaryUtc,
        createdBy: master.id,
      })
      .returning();
    createdFeedbackIds.push(fb.id);

    const [attList, taskList, fbList] = await Promise.all([
      getMemberAttendance(mem.id),
      getMemberTasks(mem.id),
      getMemberFeedback(mem.id),
    ]);

    const att = attList.find((r) => r.title.includes(RUN_ID));
    expect(att?.date).toBe("2026-12-01");
    expect(att?.month).toBe("2026-12");
    expect(att?.excuseReason).toBeUndefined();

    const t = taskList.find((r) => r.id === task.id);
    expect(t?.month).toBe("2026-12");
    expect(t?.dueDate).toBe("2026-12-01");
    expect(t?.submittedDate).toBe("2026-12-01");
    expect(t?.completedDate).toBe("2026-12-01");

    const f = fbList.find((r) => r.id === fb.id);
    expect(f?.month).toBe("2026-12");
    expect(f?.publishedAt).toBe("2026-12-01");
  });
});
