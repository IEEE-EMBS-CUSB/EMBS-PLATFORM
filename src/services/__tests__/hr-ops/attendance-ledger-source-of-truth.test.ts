import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "@/db";
import * as schema from "@/db/schema";
import { and, eq } from "drizzle-orm";
import {
  getSessionAttendanceRosterAsActor,
  setSessionMemberAttendanceAsActor,
} from "@/services/hr-ops/attendance.service";
import { getMemberAttendance } from "@/services/member.service";

describe("Attendance points single source of truth (score_ledger)", () => {
  const tag = `att-sot-${Date.now()}`;
  let seasonId = "";
  let committeeId = "";
  let personId = "";
  let membershipId = "";
  let sessionId = "";
  let recordId = "";
  let masterMembershipId = "";

  beforeAll(async () => {
    const [activeSeason] = await db
      .select({ id: schema.seasons.id })
      .from(schema.seasons)
      .where(eq(schema.seasons.status, "active"))
      .limit(1);
    seasonId = activeSeason.id;

    const [committee] = await db
      .select({ id: schema.committees.id })
      .from(schema.committees)
      .where(eq(schema.committees.seasonId, seasonId))
      .limit(1);
    committeeId = committee.id;

    const [master] = await db
      .select({ id: schema.rosterMemberships.id })
      .from(schema.rosterMemberships)
      .where(
        and(
          eq(schema.rosterMemberships.seasonId, seasonId),
          eq(schema.rosterMemberships.role, "master_admin")
        )
      )
      .limit(1);
    masterMembershipId = master.id;

    const [person] = await db
      .insert(schema.persons)
      .values({
        email: `${tag}@cu.edu.eg`,
        fullName: `Ledger SOT Member ${tag}`,
        isActive: true,
      })
      .returning();
    personId = person.id;

    const [membership] = await db
      .insert(schema.rosterMemberships)
      .values({
        seasonId,
        personId,
        committeeId,
        role: "member",
        isActive: true,
      })
      .returning();
    membershipId = membership.id;

    const [session] = await db
      .insert(schema.branchSessions)
      .values({
        seasonId,
        committeeId,
        title: `Ledger SOT Session ${tag}`,
        startsAt: new Date("2026-11-15T15:00:00Z"),
        basePoints: 10,
        punctualityBonus: 5,
      })
      .returning();
    sessionId = session.id;

    // Seed stale pointsAwarded=99 on attendance_records while score_ledger holds 25
    const [record] = await db
      .insert(schema.attendanceRecords)
      .values({
        sessionId,
        membershipId,
        status: "present",
        isPunctual: true,
        pointsAwarded: 99,
      })
      .returning();
    recordId = record.id;

    await db.insert(schema.scoreLedger).values({
      seasonId,
      membershipId,
      month: "2026-11",
      sourceType: "attendance",
      sourceId: recordId,
      postingScope: "committee",
      committeeId,
      points: 25,
      reason: `Attendance: Ledger SOT Session ${tag}`,
      createdBy: masterMembershipId,
    });
  });

  afterAll(async () => {
    if (recordId) {
      await db
        .delete(schema.scoreLedger)
        .where(
          and(
            eq(schema.scoreLedger.sourceType, "attendance"),
            eq(schema.scoreLedger.sourceId, recordId)
          )
        );
    }
    if (sessionId) {
      await db
        .delete(schema.attendanceRecords)
        .where(eq(schema.attendanceRecords.sessionId, sessionId));
      await db
        .delete(schema.branchSessions)
        .where(eq(schema.branchSessions.id, sessionId));
    }
    if (membershipId) {
      await db
        .delete(schema.rosterMemberships)
        .where(eq(schema.rosterMemberships.id, membershipId));
    }
    if (personId) {
      await db.delete(schema.persons).where(eq(schema.persons.id, personId));
    }
  });

  it("reads attendance points from score_ledger in getMemberAttendance and getSessionAttendanceRosterAsActor", async () => {
    const memberRows = await getMemberAttendance(membershipId);
    const matchingMemberRow = memberRows.find((r) => r.id === recordId);
    expect(matchingMemberRow).toBeDefined();
    expect(matchingMemberRow?.bonusPoints).toBe(25);

    const rosterRes = await getSessionAttendanceRosterAsActor(sessionId, {
      profile: {
        id: masterMembershipId,
        role: "master_admin",
        committeeId: null,
      },
    });
    expect(rosterRes.ok).toBe(true);
    const matchingRosterRow = rosterRes.roster?.find(
      (r) => r.membershipId === membershipId
    );
    expect(matchingRosterRow).toBeDefined();
    expect(matchingRosterRow?.pointsAwarded).toBe(25);
  });

  it("writes attendance points only to score_ledger (not duplicating onto attendance_records.points_awarded)", async () => {
    // Delete pre-seeded record so we verify fresh insert leaves deprecated points_awarded at 0
    await db
      .delete(schema.scoreLedger)
      .where(
        and(
          eq(schema.scoreLedger.sourceType, "attendance"),
          eq(schema.scoreLedger.sourceId, recordId)
        )
      );
    await db
      .delete(schema.attendanceRecords)
      .where(eq(schema.attendanceRecords.id, recordId));

    const res = await setSessionMemberAttendanceAsActor(
      {
        sessionId,
        membershipId,
        status: "on_time",
      },
      {
        profile: {
          id: masterMembershipId,
          role: "master_admin",
          committeeId: null,
        },
      }
    );

    expect(res.ok).toBe(true);
    expect(res.pointsAwarded).toBe(15);

    const [attRow] = await db
      .select()
      .from(schema.attendanceRecords)
      .where(
        and(
          eq(schema.attendanceRecords.sessionId, sessionId),
          eq(schema.attendanceRecords.membershipId, membershipId)
        )
      );
    expect(attRow).toBeDefined();
    recordId = attRow.id;
    expect(attRow.pointsAwarded).toBe(0);

    const [ledgerRow] = await db
      .select()
      .from(schema.scoreLedger)
      .where(
        and(
          eq(schema.scoreLedger.sourceType, "attendance"),
          eq(schema.scoreLedger.sourceId, attRow.id)
        )
      );
    expect(ledgerRow?.points).toBe(15);
  });
});
