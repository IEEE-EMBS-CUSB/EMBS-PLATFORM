import { db } from "@/db";
import * as schema from "@/db/schema";
import { and, desc, eq, ne } from "drizzle-orm";
import type { MembershipRole } from "@/lib/auth-helpers";
import { canPublishLeaderboard } from "@/lib/permissions";
import { formatDateInCairo } from "@/lib/format";
import { assignCompetitionRanks } from "@/lib/ranking";
import {
  calculateDraftMonthlySnapshot,
  type CalculatedSnapshotEntry,
  type MemberRef,
} from "@/services/hr.service";
import {
  isAttendeeBoardEligibleRole,
  isCommitteeBoardEligibleRole,
  isHrMemberEligibleForCommittee,
} from "@/services/scoring.service";
import {
  isValidMonthKey,
  resolveActiveSeason,
  sanitizeDbError,
} from "./helpers";

interface PublishingActor {
  profile: { id?: string; role: MembershipRole };
}

function formatMonthLabel(monthKey: string): string {
  const [y, m] = monthKey.split("-").map(Number);
  if (!y || !m) return monthKey;
  const date = new Date(Date.UTC(y, m - 1, 1));
  return new Intl.DateTimeFormat("en-US", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(date);
}

interface StoredSnapshotPayload {
  monthLabel?: string;
  committeeEntries?: Record<string, CalculatedSnapshotEntry[]>;
}

function sanitizeStoredCommitteeEntries(
  committeeEntries: Record<string, CalculatedSnapshotEntry[]> | undefined,
  audience: schema.OperationalAudience = "members"
): Record<string, CalculatedSnapshotEntry[]> {
  if (!committeeEntries) return {};
  const result: Record<string, CalculatedSnapshotEntry[]> = {};
  for (const [slug, entries] of Object.entries(committeeEntries)) {
    const raw = entries ?? [];
    const filtered =
      audience === "attendees"
        ? raw.filter((e) => isAttendeeBoardEligibleRole(e.role))
        : raw.filter(
            (e) =>
              isCommitteeBoardEligibleRole(e.role) &&
              isHrMemberEligibleForCommittee(e.role, slug)
          );
    if (filtered.length === 0) continue;
    const wasFiltered = filtered.length !== raw.length;
    const ranked = assignCompetitionRanks(filtered, (e) => e.monthlyScore);
    result[slug] = ranked.map((e) => ({
      ...e,
      previousRank: wasFiltered ? null : e.previousRank,
    }));
  }
  return result;
}

async function buildDraft(
  month: string,
  seasonId: string,
  audience: schema.OperationalAudience = "members"
) {
  const dbMembers = await db
    .select({
      id: schema.rosterMemberships.id,
      personId: schema.rosterMemberships.personId,
      fullName: schema.persons.fullName,
      committeeId: schema.rosterMemberships.committeeId,
      role: schema.rosterMemberships.role,
    })
    .from(schema.rosterMemberships)
    .innerJoin(
      schema.persons,
      eq(schema.rosterMemberships.personId, schema.persons.id)
    )
    .where(
      and(
        eq(schema.rosterMemberships.seasonId, seasonId),
        eq(schema.rosterMemberships.isActive, true),
        eq(schema.persons.isActive, true),
        audience === "attendees"
          ? eq(schema.rosterMemberships.role, "attendee")
          : ne(schema.rosterMemberships.role, "attendee")
      )
    );

  const committees = await db
    .select()
    .from(schema.committees)
    .where(eq(schema.committees.seasonId, seasonId));
  const commMap = new Map(committees.map((c) => [c.id, c]));

  const members = dbMembers.map((m) => ({
    id: m.id,
    personId: m.personId,
    fullName: m.fullName,
    committeeId: m.committeeId,
    committeeSlug: m.committeeId ? commMap.get(m.committeeId)?.slug ?? null : null,
    committeeName: m.committeeId ? commMap.get(m.committeeId)?.name ?? null : null,
    role: m.role,
  }));

  const ledger = await db
    .select({
      membershipId: schema.scoreLedger.membershipId,
      personId: schema.rosterMemberships.personId,
      membershipRole: schema.rosterMemberships.role,
      postingScope: schema.scoreLedger.postingScope,
      committeeId: schema.scoreLedger.committeeId,
      points: schema.scoreLedger.points,
    })
    .from(schema.scoreLedger)
    .innerJoin(
      schema.rosterMemberships,
      eq(schema.scoreLedger.membershipId, schema.rosterMemberships.id)
    )
    .where(
      and(
        eq(schema.scoreLedger.seasonId, seasonId),
        eq(schema.scoreLedger.month, month),
        audience === "attendees"
          ? eq(schema.rosterMemberships.role, "attendee")
          : ne(schema.rosterMemberships.role, "attendee")
      )
    );
  const ledgerEntries = ledger.map((l) => ({
    membershipId: l.membershipId,
    personId: l.personId,
    membershipRole: l.membershipRole,
    postingScope: l.postingScope,
    committeeId: l.committeeId,
    points: l.points,
  }));

  const prevRows = await db
    .select()
    .from(schema.monthlySnapshots)
    .where(
      and(
        eq(schema.monthlySnapshots.seasonId, seasonId),
        eq(schema.monthlySnapshots.audience, audience),
        eq(schema.monthlySnapshots.status, "published")
      )
    )
    .orderBy(desc(schema.monthlySnapshots.month));

  const previous = prevRows.find((r) => r.month < month);
  let previousSnapshot:
    | {
        committees?: Record<
          string,
          { memberId: string; personId?: string; rank: number }[]
        >;
      }
    | undefined;

  if (previous) {
    const json = previous.snapshotJson as StoredSnapshotPayload;
    const prevCommittees = sanitizeStoredCommitteeEntries(
      json.committeeEntries,
      audience
    );
    previousSnapshot = {
      committees: Object.fromEntries(
        Object.entries(prevCommittees).map(([k, v]) => [
          k,
          v.map((e) => ({
            memberId: e.memberId,
            personId: e.personId,
            rank: e.rank,
          })),
        ])
      ),
    };
  }

  const draft = calculateDraftMonthlySnapshot({
    month,
    members: members as MemberRef[],
    ledgerEntries,
    previousSnapshot,
    audience,
  });
  return { draft, members };
}

export async function publishMonthlySnapshotAsActor(
  month: string,
  actor: PublishingActor,
  audience: schema.OperationalAudience = "members"
) {
  if (!canPublishLeaderboard(actor.profile.role)) {
    return {
      ok: false,
      error: "Unauthorized: only Master Admin or HR Admin can publish leaderboards.",
    };
  }
  if (!isValidMonthKey(month)) {
    return { ok: false, error: "Invalid month format. Expected YYYY-MM." };
  }

  try {
    const seasonRes = await resolveActiveSeason();
    if (!seasonRes.ok) return { ok: false, error: seasonRes.error };
    const seasonId = seasonRes.season.id;

    const existing = await db
      .select()
      .from(schema.monthlySnapshots)
      .where(
        and(
          eq(schema.monthlySnapshots.seasonId, seasonId),
          eq(schema.monthlySnapshots.month, month),
          eq(schema.monthlySnapshots.audience, audience)
        )
      )
      .limit(1);

    if (existing.length > 0 && existing[0].status === "published") {
      return { ok: true };
    }

    const { draft } = await buildDraft(month, seasonId, audience);

    const snapshotJson: StoredSnapshotPayload = {
      monthLabel: formatMonthLabel(month),
      committeeEntries: draft.committeeEntries,
    };

    if (existing.length > 0) {
      await db
        .update(schema.monthlySnapshots)
        .set({
          status: "published",
          publishedAt: new Date(),
          publishedBy: actor.profile.id ?? null,
          snapshotJson,
        })
        .where(eq(schema.monthlySnapshots.id, existing[0].id));
    } else {
      await db.insert(schema.monthlySnapshots).values({
        seasonId,
        month,
        audience,
        status: "published",
        publishedAt: new Date(),
        publishedBy: actor.profile.id ?? null,
        snapshotJson,
      });
    }

    return { ok: true };
  } catch (err: unknown) {
    return {
      ok: false,
      error: sanitizeDbError(err, "Failed to publish monthly leaderboard."),
    };
  }
}

/**
 * Server-side query for the HR Publishing page.
 * Returns frozen snapshot committee entries when already published, or live draft entries otherwise.
 */
export async function getSnapshotForPublishingPage(
  month: string,
  audience: schema.OperationalAudience = "members"
) {
  if (!isValidMonthKey(month)) return null;

  const seasonRes = await resolveActiveSeason();
  if (!seasonRes.ok) return null;
  const seasonId = seasonRes.season.id;

  const [existing] = await db
    .select()
    .from(schema.monthlySnapshots)
    .where(
      and(
        eq(schema.monthlySnapshots.seasonId, seasonId),
        eq(schema.monthlySnapshots.month, month),
        eq(schema.monthlySnapshots.audience, audience)
      )
    )
    .limit(1);

  if (existing && existing.status === "published") {
    let publishedByName: string | undefined;
    if (existing.publishedBy) {
      const [publisher] = await db
        .select({ fullName: schema.persons.fullName })
        .from(schema.rosterMemberships)
        .innerJoin(
          schema.persons,
          eq(schema.rosterMemberships.personId, schema.persons.id)
        )
        .where(eq(schema.rosterMemberships.id, existing.publishedBy))
        .limit(1);
      publishedByName = publisher?.fullName;
    }

    const json = existing.snapshotJson as StoredSnapshotPayload;
    const committeeEntries = sanitizeStoredCommitteeEntries(
      json.committeeEntries,
      audience
    );
    return {
      month,
      audience,
      status: "published" as const,
      publishedAt: existing.publishedAt
        ? formatDateInCairo(existing.publishedAt)
        : undefined,
      publishedByName,
      committeeEntries,
    };
  }

  const { draft } = await buildDraft(month, seasonId, audience);
  return {
    month,
    audience,
    status: "draft" as const,
    publishedAt: undefined,
    publishedByName: undefined,
    committeeEntries: draft.committeeEntries,
  };
}

export async function getPublishingMonthOptions(
  providedSeasonId?: string,
  audience: schema.OperationalAudience = "members"
): Promise<Array<{ month: string; status: "draft" | "published" }>> {
  let seasonId = providedSeasonId;
  if (!seasonId) {
    const seasonRes = await resolveActiveSeason();
    if (!seasonRes.ok) return [];
    seasonId = seasonRes.season.id;
  }

  const [ledgerRows, snapshotRows] = await Promise.all([
    db
      .selectDistinct({ month: schema.scoreLedger.month })
      .from(schema.scoreLedger)
      .innerJoin(
        schema.rosterMemberships,
        eq(schema.scoreLedger.membershipId, schema.rosterMemberships.id)
      )
      .where(
        and(
          eq(schema.scoreLedger.seasonId, seasonId),
          audience === "attendees"
            ? eq(schema.rosterMemberships.role, "attendee")
            : ne(schema.rosterMemberships.role, "attendee")
        )
      ),
    db
      .select({
        month: schema.monthlySnapshots.month,
        status: schema.monthlySnapshots.status,
      })
      .from(schema.monthlySnapshots)
      .where(
        and(
          eq(schema.monthlySnapshots.seasonId, seasonId),
          eq(schema.monthlySnapshots.audience, audience)
        )
      ),
  ]);

  const statusMap = new Map<string, "draft" | "published">();
  for (const r of ledgerRows) {
    if (!statusMap.has(r.month)) statusMap.set(r.month, "draft");
  }
  for (const r of snapshotRows) {
    statusMap.set(r.month, r.status === "published" ? "published" : "draft");
  }

  return Array.from(statusMap.entries())
    .map(([month, status]) => ({ month, status }))
    .sort((a, b) => b.month.localeCompare(a.month));
}

export async function getAvailableMonthsForPublishingPage(
  audience: schema.OperationalAudience = "members"
): Promise<string[]> {
  const options = await getPublishingMonthOptions(undefined, audience);
  return options.map((o) => o.month);
}
