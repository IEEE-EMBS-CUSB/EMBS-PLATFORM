import type { MembershipRole } from "@/lib/auth-helpers";
import type {
  AdminStatisticsFilters,
  StatisticsCommitteeRef,
  StatisticsLedgerRecord,
  StatisticsMemberRecord,
  TierDistributionSlice,
} from "./types";

export const ROLE_LABELS: Record<MembershipRole, string> = {
  master_admin: "Master",
  director: "Director",
  hr_admin: "HR Admin",
  hr_member: "HR Member",
  committee_head: "Head",
  member: "Member",
  attendee: "Attendee",
};

export const ROLE_COLORS: Record<MembershipRole, string> = {
  master_admin: "#002855",
  director: "#5a1b63",
  hr_admin: "#772583",
  hr_member: "#007377",
  committee_head: "#00629b",
  member: "#78be20",
  attendee: "#ffc627",
};

export const TIER_COLORS: Record<TierDistributionSlice["tier"], string> = {
  Diamond: "#772583",
  Gold: "#ffc627",
  Silver: "#00629b",
  Bronze: "#007377",
  Member: "#64748b",
};

export function isLeaderboardRole(role: MembershipRole): boolean {
  return role === "member" || role === "hr_member";
}

export function roundPercent(numerator: number, denominator: number): number {
  if (denominator <= 0) return 0;
  return Math.min(100, Math.max(0, Math.round((numerator / denominator) * 100)));
}

export function computeMedian(values: number[], decimals = 0): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const raw =
    sorted.length % 2 === 1
      ? sorted[mid]
      : (sorted[mid - 1] + sorted[mid]) / 2;
  if (decimals <= 0) return Math.round(raw);
  const factor = 10 ** decimals;
  return Math.round(raw * factor) / factor;
}

export function roundDecimal(values: number[], decimals = 1): number | null {
  if (values.length === 0) return null;
  const avg = values.reduce((s, v) => s + v, 0) / values.length;
  const factor = 10 ** decimals;
  return Math.round(avg * factor) / factor;
}

export function formatShortMonthLabel(monthKey: string): string {
  const [y, m] = monthKey.split("-").map(Number);
  if (!y || !m) return monthKey;
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(y, m - 1, 1)));
}

export function getMemberTrackedCommitteeIds(m: StatisticsMemberRecord): string[] {
  if (m.role !== "hr_member") return [];
  if (m.trackedCommitteeIds && m.trackedCommitteeIds.length > 0) {
    return m.trackedCommitteeIds;
  }
  return m.trackedCommitteeId ? [m.trackedCommitteeId] : [];
}

export function getMemberDisplayCommitteeId(m: StatisticsMemberRecord): string | null {
  if (m.role === "hr_member") {
    return getMemberTrackedCommitteeIds(m)[0] ?? null;
  }
  return m.committeeId;
}

export function getMemberTrackId(
  m: StatisticsMemberRecord,
  committeeById: ReadonlyMap<string, StatisticsCommitteeRef>
): string | null {
  if (m.role === "director") {
    return m.managedTrackId;
  }
  const primaryCommId = getMemberDisplayCommitteeId(m) ?? m.committeeId;
  return primaryCommId ? (committeeById.get(primaryCommId)?.trackId ?? null) : null;
}

export function matchesMemberFilters(
  m: StatisticsMemberRecord,
  filters: AdminStatisticsFilters,
  committeeById: ReadonlyMap<string, StatisticsCommitteeRef>
): boolean {
  if (filters.status === "active" && !m.isActive) return false;
  if (filters.status === "inactive" && m.isActive) return false;

  if (filters.role !== "all" && m.role !== filters.role) return false;

  if (filters.committeeId === "unassigned") {
    const displayComm = getMemberDisplayCommitteeId(m);
    if (displayComm !== null) return false;
  } else if (filters.committeeId !== "all") {
    const matchesHome = m.committeeId === filters.committeeId;
    const matchesTracked =
      m.role === "hr_member" &&
      getMemberTrackedCommitteeIds(m).includes(filters.committeeId);
    if (!matchesHome && !matchesTracked) return false;
  }

  if (filters.trackId !== "all") {
    const memberTrack = getMemberTrackId(m, committeeById);
    const homeTrack = m.committeeId
      ? (committeeById.get(m.committeeId)?.trackId ?? null)
      : null;
    const matchesTrackedTrack =
      m.role === "hr_member" &&
      getMemberTrackedCommitteeIds(m).some(
        (cid) => committeeById.get(cid)?.trackId === filters.trackId
      );
    if (
      memberTrack !== filters.trackId &&
      homeTrack !== filters.trackId &&
      !matchesTrackedTrack
    ) {
      return false;
    }
  }

  const q = filters.search.trim().toLowerCase();
  if (q.length > 0) {
    const nameMatch = m.fullName.toLowerCase().includes(q);
    const emailMatch = m.email.toLowerCase().includes(q);
    const digitsQ = q.replace(/\D/g, "");
    const phoneMatch =
      digitsQ.length >= 3 &&
      (m.phoneNumber ?? "").replace(/\D/g, "").includes(digitsQ);
    if (!nameMatch && !emailMatch && !phoneMatch) return false;
  }

  return true;
}

export function computePointBreakdownForPerson(
  personId: string,
  ledgerRows: readonly StatisticsLedgerRecord[],
  committeeFocusId: string | null,
  allowedMembershipIds: ReadonlySet<string>
): {
  total: number;
  attendancePoints: number;
  assignmentPoints: number;
  taskPoints: number;
  bonusPoints: number;
  deductionPoints: number;
  activeMonths: Set<string>;
} {
  let total = 0;
  let attendancePoints = 0;
  let assignmentPoints = 0;
  let taskPoints = 0;
  let bonusPoints = 0;
  let deductionPoints = 0;
  const activeMonths = new Set<string>();

  for (const row of ledgerRows) {
    if (row.personId !== personId) continue;
    let included = false;
    if (row.postingScope === "open") {
      included = true;
    } else if (committeeFocusId !== null) {
      if (
        row.committeeId === committeeFocusId ||
        (row.committeeId === null && allowedMembershipIds.has(row.membershipId))
      ) {
        included = true;
      }
    } else if (allowedMembershipIds.has(row.membershipId)) {
      included = true;
    }

    if (!included) continue;
    total += row.points;
    if (row.points !== 0) activeMonths.add(row.month);
    if (row.sourceType === "attendance") attendancePoints += row.points;
    else if (row.sourceType === "assignment") assignmentPoints += row.points;
    else if (row.sourceType === "task") taskPoints += row.points;
    else if (row.sourceType === "manual_override" || row.sourceType === "event") {
      if (row.points >= 0) bonusPoints += row.points;
      else deductionPoints += row.points;
    }
  }

  return {
    total,
    attendancePoints,
    assignmentPoints,
    taskPoints,
    bonusPoints,
    deductionPoints,
    activeMonths,
  };
}

export function computePointsForPerson(
  personId: string,
  ledgerRows: readonly StatisticsLedgerRecord[],
  committeeFocusId: string | null,
  allowedMembershipIds: ReadonlySet<string>
): number {
  return computePointBreakdownForPerson(
    personId,
    ledgerRows,
    committeeFocusId,
    allowedMembershipIds
  ).total;
}

