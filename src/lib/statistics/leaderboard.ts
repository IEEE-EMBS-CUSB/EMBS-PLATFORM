import {
  deriveActivityTier,
} from "@/lib/season-settings";
import { assignCompetitionRanks } from "@/lib/ranking";
import { computeAdminStatistics } from "./overview";
import type {
  AdminStatisticsDataset,
  PersonStatRow,
  SeasonLeaderboardEntry,
  SeasonLeaderboardFilters,
  StatisticsMemberRecord,
} from "./types";
import {
  DEFAULT_SEASON_LEADERBOARD_FILTERS,
  DEFAULT_STATISTICS_FILTERS,
} from "./types";

import {
  computePointBreakdownForPerson,
  isLeaderboardRole,
} from "./helpers";

export function computeSeasonLeaderboard(
  dataset: AdminStatisticsDataset,
  filters: SeasonLeaderboardFilters = DEFAULT_SEASON_LEADERBOARD_FILTERS,
  now: Date = new Date()
): SeasonLeaderboardEntry[] {
  const committeeById = new Map(dataset.committees.map((c) => [c.id, c]));
  const trackById = new Map(dataset.tracks.map((t) => [t.id, t]));
  const tierThresholds = dataset.seasonSettings.leaderboard.tierThresholds;

  // 1. Compute baseline full-season overall ranks across the actor's entire scope
  const baselineStats = computeAdminStatistics(
    dataset,
    {
      ...DEFAULT_STATISTICS_FILTERS,
      status: filters.status === "all" ? "all" : "active",
      month: "all",
    },
    now
  );

  const baselineEligible = baselineStats.people
    .filter((p) => p.isLeaderboardEligible)
    .sort((a, b) => {
      if (b.points !== a.points) return b.points - a.points;
      if ((b.attendanceRate ?? -1) !== (a.attendanceRate ?? -1)) {
        return (b.attendanceRate ?? -1) - (a.attendanceRate ?? -1);
      }
      return a.fullName.localeCompare(b.fullName);
    });

  const overallRankByPerson = new Map<string, number>();
  const baselinePersonMap = new Map<string, PersonStatRow>();
  for (const p of assignCompetitionRanks(baselineEligible, (row) => row.points)) {
    overallRankByPerson.set(p.personId, p.rank);
    baselinePersonMap.set(p.personId, p);
  }

  // 2. Resolve eligible memberships matching the leaderboard's status/committee/track/role filters
  const committeeFocusId =
    filters.committeeId !== "all"
      ? filters.committeeId
      : dataset.scopeKind === "committee" && dataset.committees.length === 1
        ? dataset.committees[0].id
        : null;

  const hasScopeFilter = filters.committeeId !== "all" || filters.trackId !== "all";
  const scopedStats = hasScopeFilter
    ? computeAdminStatistics(
        dataset,
        {
          ...DEFAULT_STATISTICS_FILTERS,
          status: filters.status === "all" ? "all" : "active",
          month: "all",
          trackId: filters.trackId,
          committeeId: filters.committeeId,
        },
        now
      )
    : baselineStats;
  const scopedPersonMap = new Map(
    scopedStats.people.map((p) => [p.personId, p])
  );

  const eligibleMemberships = dataset.members.filter((m) => {
    if (!isLeaderboardRole(m.role)) return false;
    if (filters.status === "active" && !m.isActive) return false;
    if (filters.role !== "all" && m.role !== filters.role) return false;

    if (committeeFocusId !== null) {
      // Strictly home committee (matches Spec §4: hr_member only ranks on human-resources)
      if (m.committeeId !== committeeFocusId) return false;
    } else if (dataset.scopeKind === "track") {
      if (m.committeeId === null || !committeeById.has(m.committeeId)) {
        return false;
      }
    }

    if (filters.trackId !== "all") {
      const homeTrackId = m.committeeId
        ? (committeeById.get(m.committeeId)?.trackId ?? null)
        : null;
      if (homeTrackId !== filters.trackId) return false;
    }

    return true;
  });

  const allowedMembershipIds = new Set(eligibleMemberships.map((m) => m.id));
  const hatsByPerson = new Map<string, StatisticsMemberRecord[]>();
  for (const m of eligibleMemberships) {
    const list = hatsByPerson.get(m.personId) ?? [];
    list.push(m);
    hatsByPerson.set(m.personId, list);
  }

  const q = filters.search.trim().toLowerCase();
  const entries: Array<Omit<SeasonLeaderboardEntry, "rank">> = [];

  for (const [personId, hats] of hatsByPerson.entries()) {
    const first = hats[0];
    const digitsQ = q.replace(/\D/g, "");
    const phoneMatch =
      digitsQ.length >= 3 &&
      (first.phoneNumber ?? "").replace(/\D/g, "").includes(digitsQ);
    if (
      q.length > 0 &&
      !first.fullName.toLowerCase().includes(q) &&
      !first.email.toLowerCase().includes(q) &&
      !phoneMatch
    ) {
      continue;
    }

    const breakdown = computePointBreakdownForPerson(
      personId,
      dataset.ledger,
      committeeFocusId,
      allowedMembershipIds
    );
    const tier = deriveActivityTier(breakdown.total, tierThresholds);
    if (filters.tier !== "all" && tier !== filters.tier) continue;

    const metricsRow =
      scopedPersonMap.get(personId) ?? baselinePersonMap.get(personId);
    const warningsCount = metricsRow?.warningsCount ?? 0;
    if (filters.warnings === "with_warnings" && warningsCount === 0) continue;
    if (filters.warnings === "no_warnings" && warningsCount > 0) continue;

    const committeeNames = Array.from(
      new Set(
        hats
          .map((h) =>
            h.committeeId
              ? (committeeById.get(h.committeeId)?.name ?? "Unassigned")
              : "Unassigned"
          )
      )
    );
    const trackNames = Array.from(
      new Set(
        hats
          .map((h) => {
            const c = h.committeeId ? committeeById.get(h.committeeId) : null;
            return c?.trackId ? (trackById.get(c.trackId)?.name ?? null) : null;
          })
          .filter((n): n is string => Boolean(n))
      )
    );

    entries.push({
      overallRank: overallRankByPerson.get(personId) ?? 0,
      personId,
      fullName: first.fullName,
      email: first.email,
      phoneNumber: first.phoneNumber ?? null,
      roles: Array.from(new Set(hats.map((h) => h.role))),
      committeeNames,
      trackNames,
      isActive: hats.some((h) => h.isActive),
      seasonPoints: breakdown.total,
      tier,
      attendancePoints: breakdown.attendancePoints,
      assignmentPoints: breakdown.assignmentPoints,
      taskPoints: breakdown.taskPoints,
      manualNetPoints: breakdown.bonusPoints + breakdown.deductionPoints,
      attendanceRate: metricsRow?.attendanceRate ?? null,
      punctualityRate: metricsRow?.punctualityRate ?? 0,
      workCompletionRate: metricsRow?.workCompletionRate ?? 0,
      overdueCount: metricsRow?.overdueCount ?? 0,
      warningsCount,
      recognitionsCount: metricsRow?.recognitionsCount ?? 0,
      internalNotesCount: dataset.canViewHiddenFeedback
        ? (metricsRow?.internalNotesCount ?? 0)
        : null,
      activeMonthsCount: breakdown.activeMonths.size,
    });
  }

  entries.sort((a, b) => {
    if (b.seasonPoints !== a.seasonPoints) {
      return b.seasonPoints - a.seasonPoints;
    }
    if ((b.attendanceRate ?? -1) !== (a.attendanceRate ?? -1)) {
      return (b.attendanceRate ?? -1) - (a.attendanceRate ?? -1);
    }
    return a.fullName.localeCompare(b.fullName);
  });

  return assignCompetitionRanks(entries, (entry) => entry.seasonPoints).map(
    (entry) => ({
      ...entry,
      overallRank: entry.overallRank || entry.rank,
    })
  );
}
