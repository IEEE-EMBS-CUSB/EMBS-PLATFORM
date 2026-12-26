import { formatDisplayName } from "@/lib/display-name";
import type {
  Committee,
  CommitteeLeaderEntry,
  CommitteeLeaderSpotlight,
  LeaderboardEntry,
  LeaderboardHistorySummary,
  MonthKey,
  PublishedMonthOption,
} from "@/types";

const MONTH_KEY_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;

const DEFAULT_ALLOWED_PUBLIC_ORIGINS = [
  "https://embs.ieeecusb.org",
  "https://events.embs.ieeecusb.org",
] as const;

const DEV_ALLOWED_PUBLIC_ORIGINS = [
  "http://localhost:3000",
  "http://127.0.0.1:3000",
] as const;

function getAllowedPublicOrigins(): Set<string> {
  const configured = (process.env.PUBLIC_API_ALLOWED_ORIGINS ?? "")
    .split(",")
    .map((origin) => origin.trim().replace(/\/+$/, ""))
    .filter(Boolean);

  const origins = new Set<string>([
    ...DEFAULT_ALLOWED_PUBLIC_ORIGINS,
    ...configured,
  ]);
  if (process.env.NODE_ENV !== "production") {
    for (const devOrigin of DEV_ALLOWED_PUBLIC_ORIGINS) {
      origins.add(devOrigin);
    }
  }
  return origins;
}

export function getPublicCorsHeaders(
  origin?: string | null
): Record<string, string> {
  const allowed = getAllowedPublicOrigins();
  const normalized = origin ? origin.trim().replace(/\/+$/, "") : null;
  const allowOrigin =
    normalized && allowed.has(normalized)
      ? normalized
      : DEFAULT_ALLOWED_PUBLIC_ORIGINS[0];

  return {
    "Access-Control-Allow-Origin": allowOrigin,
    "Access-Control-Allow-Methods": "GET, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    Vary: "Origin",
  };
}

export function getPublicApiHeaders(
  origin?: string | null
): Record<string, string> {
  return {
    ...getPublicCorsHeaders(origin),
    "Cache-Control": "public, max-age=60, s-maxage=60, stale-while-revalidate=300",
  };
}

export const PUBLIC_API_CORS_HEADERS = {
  "Access-Control-Allow-Origin": DEFAULT_ALLOWED_PUBLIC_ORIGINS[0],
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
  Vary: "Origin",
} as const;

export const PUBLIC_API_HEADERS = {
  ...PUBLIC_API_CORS_HEADERS,
  "Cache-Control": "public, max-age=60, s-maxage=60, stale-while-revalidate=300",
} as const;

export interface PublicCommittee {
  slug: string;
  name: string;
  shortName: string;
  track: "technical" | "non_technical";
  trackSlug: string;
  trackName: string;
  trackSortOrder: number;
  description: string;
}

export interface PublicPublishedMonth {
  month: MonthKey;
  monthLabel: string;
  publishedAt: string;
}

export interface PublicCommitteeLeader {
  memberName: string;
  monthlyScore: number;
}

export interface PublicCommitteeLeaderSpotlight {
  committee: PublicCommittee;
  month: MonthKey;
  monthLabel: string;
  leader: PublicCommitteeLeader | null;
  leaders: PublicCommitteeLeader[];
}

export interface PublicLeaderboardEntry {
  rank: number;
  previousRank: number | null;
  memberName: string;
  committeeSlug: string;
  committeeName: string;
  monthlyScore: number;
}

export interface PublicLeaderboardHistoryItem {
  month: MonthKey;
  monthLabel: string;
  publishedAt: string;
  totalRankedMembers: number;
  committeeCount: number;
}

export function isValidMonthKey(value: string): value is MonthKey {
  return MONTH_KEY_PATTERN.test(value);
}

export function toPublicCommittee(committee: Committee): PublicCommittee {
  return {
    slug: committee.slug,
    name: committee.name,
    shortName: committee.shortName,
    track: committee.track,
    trackSlug: committee.trackSlug ?? "",
    trackName: committee.trackName ?? "",
    trackSortOrder: committee.trackSortOrder ?? 99,
    description: committee.description,
  };
}

export function toPublicPublishedMonth(
  option: PublishedMonthOption
): PublicPublishedMonth {
  return {
    month: option.month,
    monthLabel: option.monthLabel,
    publishedAt: option.publishedAt,
  };
}

function toPublicLeader(entry: CommitteeLeaderEntry): PublicCommitteeLeader {
  return {
    memberName: formatDisplayName(entry.memberName),
    monthlyScore: entry.monthlyScore,
  };
}

export function toPublicLeaderSpotlight(
  spotlight: CommitteeLeaderSpotlight
): PublicCommitteeLeaderSpotlight {
  const rawLeaders =
    spotlight.leaders && spotlight.leaders.length > 0
      ? spotlight.leaders
      : spotlight.leader
        ? [spotlight.leader]
        : [];
  const leaders = rawLeaders.map(toPublicLeader);

  return {
    committee: toPublicCommittee(spotlight.committee),
    month: spotlight.month,
    monthLabel: spotlight.monthLabel,
    leader: leaders[0] ?? null,
    leaders,
  };
}

export function toPublicLeaderboardEntry(
  entry: LeaderboardEntry
): PublicLeaderboardEntry {
  return {
    rank: entry.rank,
    previousRank: entry.previousRank,
    memberName: formatDisplayName(entry.memberName),
    committeeSlug: entry.committeeSlug,
    committeeName: entry.committeeName,
    monthlyScore: entry.monthlyScore,
  };
}

export function toPublicHistoryItem(
  item: LeaderboardHistorySummary
): PublicLeaderboardHistoryItem {
  return {
    month: item.month,
    monthLabel: item.monthLabel,
    publishedAt: item.publishedAt,
    totalRankedMembers: item.totalRankedMembers,
    committeeCount: item.committeeCount,
  };
}
