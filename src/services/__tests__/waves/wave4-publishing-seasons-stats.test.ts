import { afterAll, describe, expect, it } from "vitest";
import { and, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import * as schema from "@/db/schema";
import { hashPassword } from "@/lib/password";
import { DEFAULT_SEASON_SETTINGS } from "@/lib/season-settings";
import {
  getSnapshotForPublishingPage,
  publishMonthlySnapshotAsActor,
} from "@/services/hr-ops/publishing.service";
import {
  cloneSeasonAsActor,
  createSeasonAsActor,
} from "@/services/hr-ops/seasons.service";
import {
  getCommitteeLeaderboard,
  getLeaderboardHistory,
} from "@/services/leaderboard.service";

const RUN_ID = `w4-${Date.now()}`;

describe("Wave 4: Full-roster publishing snapshots (publicTopN > 10) and season create/clone return data", () => {
  const createdSeasonIds: string[] = [];
  const createdPersonIds: string[] = [];

  afterAll(async () => {
    for (const sid of createdSeasonIds) {
      await db.delete(schema.seasons).where(eq(schema.seasons.id, sid));
    }
    for (const pid of createdPersonIds) {
      await db.delete(schema.persons).where(eq(schema.persons.id, pid));
    }
  });

  it("stores full committee entries in snapshots when publicTopN > 10, preserves #11+ rankings, and clones active-person rosters with real tracks", async () => {
    const [activeSeason] = await db
      .select()
      .from(schema.seasons)
      .where(eq(schema.seasons.status, "active"))
      .limit(1);
    if (!activeSeason) throw new Error("No active season");

    const origSettings = activeSeason.settingsJson;
    const expandedSettings = {
      ...DEFAULT_SEASON_SETTINGS,
      leaderboard: {
        ...DEFAULT_SEASON_SETTINGS.leaderboard,
        publicTopN: 15,
      },
    };

    const [master] = await db
      .select({
        id: schema.rosterMemberships.id,
        personId: schema.rosterMemberships.personId,
        email: schema.persons.email,
      })
      .from(schema.rosterMemberships)
      .innerJoin(schema.persons, eq(schema.rosterMemberships.personId, schema.persons.id))
      .where(
        and(
          eq(schema.rosterMemberships.seasonId, activeSeason.id),
          eq(schema.rosterMemberships.role, "master_admin"),
          eq(schema.rosterMemberships.isActive, true)
        )
      )
      .limit(1);

    // 1. Test createSeasonAsActor returns real created tracks + committeeCount: 1
    const createdSeason = await createSeasonAsActor(
      { name: `2026/2027 ${RUN_ID}`, startDate: "2026-10-01" },
      { profile: { role: "master_admin" } }
    );
    expect(createdSeason.ok, createdSeason.error).toBe(true);
    const sNewId = createdSeason.seasonId!;
    createdSeasonIds.push(sNewId);
    expect((createdSeason as { tracks?: Array<{ id: string }> }).tracks?.length).toBeGreaterThanOrEqual(3);
    expect((createdSeason as { committeeCount?: number }).committeeCount).toBe(1);

    // Add 13 active members + 1 inactive-person membership in a committee inside activeSeason?
    // Even cleaner: check cloneSeasonAsActor with 1 inactive person + 1 active person in sNewId!
    const [sNewComm] = await db
      .select()
      .from(schema.committees)
      .where(eq(schema.committees.seasonId, sNewId))
      .limit(1);

    const pw = hashPassword("Test1234!");
    const [activeP, inactiveP] = await db
      .insert(schema.persons)
      .values([
        {
          fullName: `W4 Active ${RUN_ID}`,
          email: `w4-act-${RUN_ID}@test.local`,
          passwordHash: pw,
          isActive: true,
          mustChangePassword: false,
        },
        {
          fullName: `W4 Inactive ${RUN_ID}`,
          email: `w4-inact-${RUN_ID}@test.local`,
          passwordHash: pw,
          isActive: false,
          mustChangePassword: false,
        },
      ])
      .returning();
    createdPersonIds.push(activeP.id, inactiveP.id);

    await db.insert(schema.rosterMemberships).values([
      {
        seasonId: sNewId,
        personId: activeP.id,
        role: "member",
        committeeId: sNewComm.id,
        isActive: true,
      },
      {
        seasonId: sNewId,
        personId: inactiveP.id,
        role: "member",
        committeeId: sNewComm.id,
        isActive: true, // edge case: person.isActive is false while membership.isActive was true
      },
    ]);

    const cloned = await cloneSeasonAsActor(
      sNewId,
      `2027/2028 ${RUN_ID}`,
      { profile: { role: "master_admin" } },
      { includeRoster: true }
    );
    expect(cloned.ok, cloned.error).toBe(true);
    createdSeasonIds.push(cloned.seasonId!);
    expect((cloned as { tracks?: Array<{ id: string }> }).tracks?.length).toBeGreaterThanOrEqual(3);
    expect((cloned as { committeeCount?: number }).committeeCount).toBe(1);

    const clonedRoster = await db
      .select()
      .from(schema.rosterMemberships)
      .where(eq(schema.rosterMemberships.seasonId, cloned.seasonId!));
    expect(clonedRoster.map((r) => r.personId)).toEqual([activeP.id]);

    // 2. Test publishing snapshot keeps >10 entries when committee has >10 eligible members
    const [aiComm] = await db
      .select()
      .from(schema.committees)
      .where(
        and(
          eq(schema.committees.seasonId, activeSeason.id),
          eq(schema.committees.isActive, true)
        )
      )
      .limit(1);

    const extraPersons = await db
      .insert(schema.persons)
      .values(
        Array.from({ length: 13 }, (_, i) => ({
          fullName: `W4 TopN Member ${i + 1} ${RUN_ID}`,
          email: `w4-topn-${i + 1}-${RUN_ID}@test.local`,
          passwordHash: pw,
          isActive: true,
          mustChangePassword: false,
        }))
      )
      .returning();
    createdPersonIds.push(...extraPersons.map((p) => p.id));

    const extraMems = await db
      .insert(schema.rosterMemberships)
      .values(
        extraPersons.map((p) => ({
          seasonId: activeSeason.id,
          personId: p.id,
          role: "member" as const,
          committeeId: aiComm.id,
          isActive: true,
        }))
      )
      .returning();

    const testMonth = "2027-06";
    try {
      await db
        .update(schema.seasons)
        .set({ settingsJson: expandedSettings })
        .where(eq(schema.seasons.id, activeSeason.id));

      await db.insert(schema.scoreLedger).values(
        extraMems.map((m, idx) => ({
          seasonId: activeSeason.id,
          membershipId: m.id,
          month: testMonth,
          sourceType: "manual_override" as const,
          postingScope: "committee" as const,
          committeeId: aiComm.id,
          points: 200 - idx,
          reason: "TopN ranking test",
          createdBy: master.id,
        }))
      );

      const draft = await getSnapshotForPublishingPage(testMonth);
      expect(draft?.committeeEntries[aiComm.slug]!.length).toBeGreaterThanOrEqual(13);

      const pub = await publishMonthlySnapshotAsActor(testMonth, {
        profile: { id: master.id, role: "master_admin" },
      });
      expect(pub.ok, pub.error).toBe(true);

      const board = await getCommitteeLeaderboard(aiComm.slug, testMonth);
      expect(board?.entries.length).toBeGreaterThanOrEqual(13);

      const history = await getLeaderboardHistory();
      const histItem = history.find((h) => h.month === testMonth);
      expect(histItem?.totalRankedMembers).toBeGreaterThanOrEqual(13);
    } finally {
      await db
        .delete(schema.monthlySnapshots)
        .where(
          and(
            eq(schema.monthlySnapshots.seasonId, activeSeason.id),
            eq(schema.monthlySnapshots.month, testMonth)
          )
        );
      await db
        .delete(schema.scoreLedger)
        .where(
          and(
            eq(schema.scoreLedger.seasonId, activeSeason.id),
            eq(schema.scoreLedger.month, testMonth)
          )
        );
      await db
        .delete(schema.rosterMemberships)
        .where(
          inArray(
            schema.rosterMemberships.id,
            extraMems.map((m) => m.id)
          )
        );
      await db
        .update(schema.seasons)
        .set({ settingsJson: origSettings })
        .where(eq(schema.seasons.id, activeSeason.id));
    }
  });
});
