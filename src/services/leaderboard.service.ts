import {
  LEADERBOARD_TOP_LIMIT as CATALOG_TOP_LIMIT,
  OFFICIAL_CHAPTER_COMMITTEES,
} from "@/lib/committee-catalog";
import { db } from "@/db";
import * as schema from "@/db/schema";
import { eq, desc, and, asc } from "drizzle-orm";
import { formatDateInCairo } from "@/lib/format";
import {
  DEFAULT_COMMITTEE_TRACKS,
  inferDefaultTrackSlug,
  normalizeSeasonSettings,
} from "@/lib/season-settings";
import { assignCompetitionRanks } from "@/lib/ranking";
import {
  isAttendeeBoardEligibleRole,
  isCommitteeBoardEligibleRole,
  isHrMemberEligibleForCommittee,
} from "@/services/scoring.service";
import type {
  Committee,
  CommitteeLeaderSpotlight,
  LeaderboardEntry,
  LeaderboardHistorySummary,
  MonthKey,
  MonthlyLeaderboard,
  PublishedMonthOption,
} from "@/types";

export const LEADERBOARD_TOP_LIMIT = CATALOG_TOP_LIMIT;

interface SnapshotEntryShape {
  rank?: number;
  previousRank?: number | null;
  previousCommitteeRank?: number | null;
  memberId: string;
  memberName: string;
  committeeSlug: string;
  committeeName: string;
  role: string;
  monthlyScore: number;
}

interface SnapshotJsonShape {
  monthLabel?: string;
  entries?: SnapshotEntryShape[];
  overallEntries?: SnapshotEntryShape[];
  committeeEntries?: Record<string, SnapshotEntryShape[]>;
}

/**
 * Extracts ranked entries for a single committee from a published snapshot,
 * keeping `member` and `hr_member` roles only (and restricting `hr_member`
 * strictly to the `human-resources` committee board).
 */
export function extractCommitteeEntriesFromSnapshot(
  json: SnapshotJsonShape,
  committeeSlug: string,
  topLimit?: number,
  audience: schema.OperationalAudience = "members"
): LeaderboardEntry[] {
  const hasCommitteeEntries = Array.isArray(
    json.committeeEntries?.[committeeSlug]
  );
  const rawCommEntries = hasCommitteeEntries
    ? json.committeeEntries![committeeSlug]
    : (json.entries ?? json.overallEntries ?? []).filter(
        (e) => e.committeeSlug === committeeSlug
      );

  const filtered =
    audience === "attendees"
      ? rawCommEntries.filter((entry) => isAttendeeBoardEligibleRole(entry.role))
      : rawCommEntries.filter(
          (entry) =>
            isCommitteeBoardEligibleRole(entry.role) &&
            isHrMemberEligibleForCommittee(entry.role, committeeSlug)
        );
  const wasFiltered = filtered.length !== rawCommEntries.length;
  const ranked = assignCompetitionRanks(filtered, (entry) => entry.monthlyScore);
  const limited = topLimit !== undefined ? ranked.slice(0, topLimit) : ranked;

  return limited.map((entry) => ({
    rank: entry.rank,
    previousRank: wasFiltered
      ? null
      : entry.previousCommitteeRank !== undefined
        ? entry.previousCommitteeRank
        : (entry.previousRank ?? null),
    memberId: entry.memberId,
    memberName: entry.memberName,
    committeeSlug: entry.committeeSlug,
    committeeName: entry.committeeName,
    role: entry.role,
    monthlyScore: entry.monthlyScore,
  }));
}

async function resolvePublicSeason(): Promise<{
  id: string;
  name: string;
  publicTopN: number;
} | null> {
  const [activeSeason] = await db
    .select({
      id: schema.seasons.id,
      name: schema.seasons.name,
      settingsJson: schema.seasons.settingsJson,
    })
    .from(schema.seasons)
    .where(eq(schema.seasons.status, "active"))
    .limit(1);

  if (activeSeason) {
    return {
      id: activeSeason.id,
      name: activeSeason.name,
      publicTopN: normalizeSeasonSettings(activeSeason.settingsJson).leaderboard
        .publicTopN,
    };
  }

  // Fallback only to most recent archived season if no season is active
  const [archivedSeason] = await db
    .select({
      id: schema.seasons.id,
      name: schema.seasons.name,
      settingsJson: schema.seasons.settingsJson,
    })
    .from(schema.seasons)
    .where(eq(schema.seasons.status, "archived"))
    .orderBy(desc(schema.seasons.startDate))
    .limit(1);

  if (!archivedSeason) return null;
  return {
    id: archivedSeason.id,
    name: archivedSeason.name,
    publicTopN: normalizeSeasonSettings(archivedSeason.settingsJson).leaderboard
      .publicTopN,
  };
}

async function resolvePublicSeasonId(): Promise<string | null> {
  const s = await resolvePublicSeason();
  return s?.id ?? null;
}

export async function getPublicSeasonLabel(): Promise<string | null> {
  try {
    const season = await resolvePublicSeason();
    return season?.name ?? null;
  } catch {
    return null;
  }
}

export async function getCommittees(): Promise<Committee[]> {
  try {
    const seasonId = await resolvePublicSeasonId();
    if (!seasonId) return [];

    const rows = await db
      .select({
        id: schema.committees.id,
        slug: schema.committees.slug,
        name: schema.committees.name,
        category: schema.committees.category,
        trackId: schema.committees.trackId,
        trackSlug: schema.committeeTracks.slug,
        trackName: schema.committeeTracks.name,
        trackSortOrder: schema.committeeTracks.sortOrder,
      })
      .from(schema.committees)
      .leftJoin(
        schema.committeeTracks,
        eq(schema.committees.trackId, schema.committeeTracks.id)
      )
      .where(
        and(
          eq(schema.committees.seasonId, seasonId),
          eq(schema.committees.isActive, true)
        )
      )
      .orderBy(
        asc(schema.committeeTracks.sortOrder),
        asc(schema.committees.name)
      );

    if (rows.length > 0) {
      const catalogMap = new Map(
        OFFICIAL_CHAPTER_COMMITTEES.map((c) => [c.slug, c])
      );
      const defaultTrackBySlug = new Map(
        DEFAULT_COMMITTEE_TRACKS.map((t) => [t.slug, t])
      );

      return rows.map((c) => {
        const existing = catalogMap.get(c.slug);
        const inferredSlug = inferDefaultTrackSlug({
          name: c.name,
          slug: c.slug,
          category: c.category,
        });
        const fallbackTrack = defaultTrackBySlug.get(inferredSlug);
        return {
          id: c.id,
          slug: c.slug,
          name: c.name,
          shortName: existing?.shortName ?? c.name,
          track: c.category as "technical" | "non_technical",
          trackId: c.trackId ?? null,
          trackSlug: c.trackSlug ?? inferredSlug,
          trackName: c.trackName ?? fallbackTrack?.name ?? inferredSlug,
          trackSortOrder:
            c.trackSortOrder ?? fallbackTrack?.sortOrder ?? 99,
          description: existing?.description ?? "",
        };
      });
    }
  } catch {
    // Graceful fallback when DB is unreachable
  }
  return [];
}

export async function getPublishedMonths(
  audience: schema.OperationalAudience = "members"
): Promise<PublishedMonthOption[]> {
  try {
    const seasonId = await resolvePublicSeasonId();
    if (!seasonId) return [];

    const snapshots = await db
      .select({
        month: schema.monthlySnapshots.month,
        publishedAt: schema.monthlySnapshots.publishedAt,
        snapshotJson: schema.monthlySnapshots.snapshotJson,
      })
      .from(schema.monthlySnapshots)
      .where(
        and(
          eq(schema.monthlySnapshots.status, "published"),
          eq(schema.monthlySnapshots.seasonId, seasonId),
          eq(schema.monthlySnapshots.audience, audience)
        )
      )
      .orderBy(desc(schema.monthlySnapshots.month));

    if (snapshots.length > 0) {
      return snapshots.map((s) => {
        const json = s.snapshotJson as SnapshotJsonShape;
        return {
          month: s.month as MonthKey,
          monthLabel: json.monthLabel ?? s.month,
          publishedAt: s.publishedAt
            ? formatDateInCairo(s.publishedAt)
            : "",
        };
      });
    }
  } catch {
    // Graceful fallback
  }
  return [];
}

export async function getCommitteeLeaderboard(
  committeeSlug: string,
  month?: MonthKey,
  audience: schema.OperationalAudience = "members"
): Promise<MonthlyLeaderboard | null> {
  try {
    const comms = await getCommittees();
    const committee = comms.find((c) => c.slug === committeeSlug);
    if (!committee) return null;

    const season = await resolvePublicSeason();
    if (!season) return null;

    const rows = await db
      .select()
      .from(schema.monthlySnapshots)
      .where(
        and(
          eq(schema.monthlySnapshots.status, "published"),
          eq(schema.monthlySnapshots.seasonId, season.id),
          eq(schema.monthlySnapshots.audience, audience)
        )
      )
      .orderBy(desc(schema.monthlySnapshots.month));

    if (rows.length > 0) {
      const target = month ? rows.find((r) => r.month === month) : rows[0];
      if (!target) return null;

      const json = target.snapshotJson as SnapshotJsonShape;
      const committeeEntries = extractCommitteeEntriesFromSnapshot(
        json,
        committee.slug,
        season.publicTopN,
        audience
      );

      return {
        month: target.month as MonthKey,
        monthLabel: json.monthLabel ?? target.month,
        status: target.status,
        publishedAt: target.publishedAt
          ? formatDateInCairo(target.publishedAt)
          : "",
        scope: "committee",
        committee: { ...committee },
        entries: committeeEntries,
      };
    }
  } catch {
    // Graceful fallback
  }
  return null;
}

export async function getLeaderboardHistory(
  audience: schema.OperationalAudience = "members"
): Promise<LeaderboardHistorySummary[]> {
  try {
    const seasonId = await resolvePublicSeasonId();
    if (!seasonId) return [];

    const rows = await db
      .select()
      .from(schema.monthlySnapshots)
      .where(
        and(
          eq(schema.monthlySnapshots.status, "published"),
          eq(schema.monthlySnapshots.seasonId, seasonId),
          eq(schema.monthlySnapshots.audience, audience)
        )
      )
      .orderBy(desc(schema.monthlySnapshots.month));

    if (rows.length > 0) {
      return rows.map((snapshot) => {
        const json = snapshot.snapshotJson as SnapshotJsonShape;
        const committeeSlugs = new Set<string>();
        const distinctMemberIds = new Set<string>();

        if (json.committeeEntries) {
          for (const slug of Object.keys(json.committeeEntries)) {
            const entries = extractCommitteeEntriesFromSnapshot(
              json,
              slug,
              undefined,
              audience
            );
            if (entries.length > 0) {
              committeeSlugs.add(slug);
              for (const entry of entries) {
                distinctMemberIds.add(entry.memberId);
              }
            }
          }
        } else {
          const fallbackEntries = (json.entries ?? json.overallEntries ?? []).filter(
            (e) =>
              audience === "attendees"
                ? isAttendeeBoardEligibleRole(e.role)
                : isCommitteeBoardEligibleRole(e.role) &&
                  isHrMemberEligibleForCommittee(e.role, e.committeeSlug)
          );
          for (const entry of fallbackEntries) {
            committeeSlugs.add(entry.committeeSlug);
            distinctMemberIds.add(entry.memberId);
          }
        }

        return {
          month: snapshot.month as MonthKey,
          monthLabel: json.monthLabel ?? snapshot.month,
          publishedAt: snapshot.publishedAt
            ? formatDateInCairo(snapshot.publishedAt)
            : "",
          totalRankedMembers: distinctMemberIds.size,
          committeeCount: committeeSlugs.size,
        };
      });
    }
  } catch {
    // Graceful fallback
  }
  return [];
}

export async function getCommitteeLeaders(
  month?: MonthKey,
  audience: schema.OperationalAudience = "members"
): Promise<CommitteeLeaderSpotlight[]> {
  try {
    const comms = await getCommittees();
    const seasonId = await resolvePublicSeasonId();
    if (!seasonId) return [];

    const rows = await db
      .select()
      .from(schema.monthlySnapshots)
      .where(
        and(
          eq(schema.monthlySnapshots.status, "published"),
          eq(schema.monthlySnapshots.seasonId, seasonId),
          eq(schema.monthlySnapshots.audience, audience)
        )
      )
      .orderBy(desc(schema.monthlySnapshots.month));

    if (rows.length > 0) {
      const target = month ? rows.find((r) => r.month === month) : rows[0];
      if (!target) return [];

      const json = target.snapshotJson as SnapshotJsonShape;

      return comms.map((committee) => {
        const committeeEntries = extractCommitteeEntriesFromSnapshot(
          json,
          committee.slug,
          undefined,
          audience
        );
        const topEntries = committeeEntries.filter((e) => e.rank === 1);
        const leaders = topEntries.map((entry) => ({
          memberName: entry.memberName,
          role: entry.role,
          monthlyScore: entry.monthlyScore,
        }));

        return {
          committee: { ...committee },
          month: target.month as MonthKey,
          monthLabel: json.monthLabel ?? target.month,
          leader: leaders[0] ?? null,
          leaders,
        };
      });
    }
  } catch {
    // Graceful fallback
  }
  return [];
}
