import type { MembershipRole } from "@/lib/auth-helpers";
import {
  type SeasonSettings,
} from "@/lib/season-settings";

export type StatisticsScopeKind = "chapter" | "track" | "committee";
export type StatisticsStatusFilter = "active" | "all" | "inactive";
export type PersonStatusFlag = "on_track" | "inactive" | "needs_attention";

export interface StatisticsSeasonOption {
  id: string;
  name: string;
  status: "draft" | "active" | "archived";
}

export interface StatisticsTrackRef {
  id: string;
  name: string;
}

export interface StatisticsCommitteeRef {
  id: string;
  name: string;
  slug: string;
  trackId: string | null;
}

export interface StatisticsMemberRecord {
  id: string;
  personId: string;
  fullName: string;
  email: string;
  phoneNumber?: string | null;
  role: MembershipRole;
  committeeId: string | null;
  trackedCommitteeId: string | null;
  trackedCommitteeIds?: string[];
  managedTrackId: string | null;
  isActive: boolean;
  mustChangePassword: boolean | null;
}

export interface StatisticsSessionRecord {
  id: string;
  committeeId: string | null;
  startsAt: string;
  month: string;
}

export interface StatisticsAttendanceRecord {
  sessionId: string;
  membershipId: string;
  personId: string;
  status: "present" | "excused" | "absent";
  isPunctual: boolean;
  hasOverride: boolean;
}

export interface StatisticsTaskRecord {
  id: string;
  committeeId: string | null;
  workType: "assignment" | "task";
  dueAt: string;
  month: string;
  maxPoints: number;
}

export interface StatisticsSubmissionRecord {
  taskId: string;
  membershipId: string;
  personId: string;
  effortScore: number | null;
  qualityScore: number | null;
  timelinessScore: number | null;
  totalPoints: number | null;
  submittedAt: string | null;
  gradedAt: string | null;
}

export interface StatisticsLedgerRecord {
  membershipId: string;
  personId: string;
  month: string;
  sourceType: "attendance" | "task" | "assignment" | "event" | "manual_override";
  postingScope: "committee" | "open";
  committeeId: string | null;
  points: number;
}

export interface StatisticsFeedbackRecord {
  membershipId: string;
  personId: string;
  month: string;
  category:
    | "recognition"
    | "excused_absence"
    | "warning"
    | "other"
    | "internal_note";
  pointsDelta: number;
  isPublished: boolean;
  isWarning: boolean;
}

export interface StatisticsSnapshotRef {
  month: string;
  status: "draft" | "published";
}

export interface AdminStatisticsDataset {
  viewerRole: MembershipRole;
  scopeKind: StatisticsScopeKind;
  scopeLabel: string;
  canViewHiddenFeedback: boolean;
  canViewPortalActivation: boolean;
  canViewManualOverrideRate: boolean;
  canViewHrHealth: boolean;
  canSwitchSeason: boolean;
  selectedSeason: StatisticsSeasonOption | null;
  availableSeasons: StatisticsSeasonOption[];
  seasonSettings: SeasonSettings;
  tracks: StatisticsTrackRef[];
  committees: StatisticsCommitteeRef[];
  members: StatisticsMemberRecord[];
  sessions: StatisticsSessionRecord[];
  attendance: StatisticsAttendanceRecord[];
  tasks: StatisticsTaskRecord[];
  submissions: StatisticsSubmissionRecord[];
  ledger: StatisticsLedgerRecord[];
  feedback: StatisticsFeedbackRecord[];
  snapshots: StatisticsSnapshotRef[];
  hrCoveredCommitteeIds: string[];
}

export interface AdminStatisticsFilters {
  search: string;
  role: "all" | MembershipRole;
  committeeId: "all" | "unassigned" | string;
  trackId: "all" | string;
  status: StatisticsStatusFilter;
  month: "all" | string;
}

export const DEFAULT_STATISTICS_FILTERS: AdminStatisticsFilters = {
  search: "",
  role: "all",
  committeeId: "all",
  trackId: "all",
  status: "active",
  month: "all",
};

export interface StatisticsSummary {
  managedPeopleCount: number;
  totalScopedPeopleCount: number;
  attendeeCount: number;
  participatingPeopleCount: number;
  activeParticipationRate: number;
  inactiveMembersCount: number;
  eligibleMemberCount: number;
  portalActivationRate: number | null;
  activatedPeopleCount: number | null;
  netPoints: number;
  avgMemberPoints: number;
  medianMemberPoints: number;
  sessionsHeldCount: number;
  branchWideSessionsCount: number;
  committeeSessionsCount: number;
  attendanceRate: number;
  punctualityRate: number;
  manualOverrideRate: number | null;
  needsAttentionCount: number;
}

export interface AttendanceStatusSlice {
  key: "on_time" | "late" | "excused" | "absent";
  label: string;
  count: number;
  color: string;
}

export interface PointsSourceSlice {
  key: "attendance" | "assignment" | "task" | "bonus" | "deduction" | "event";
  label: string;
  points: number;
  color: string;
}

export interface TierDistributionSlice {
  tier: "Diamond" | "Gold" | "Silver" | "Bronze" | "Member";
  count: number;
  percent: number;
  color: string;
}

export interface RoleDistributionSlice {
  role: MembershipRole;
  label: string;
  count: number;
  color: string;
}

export interface MonthlyTrendPoint {
  month: string;
  monthLabel: string;
  isPublished: boolean;
  totalPoints: number;
  avgMemberPoints: number;
  attendanceRate: number;
  sessionsCount: number;
}

export interface AssignmentPipelineMetrics {
  totalItems: number;
  totalSubmissions: number;
  submittedCount: number;
  gradedCount: number;
  submissionRate: number;
  gradedRate: number;
  onTimeRate: number;
  overdueCount: number;
  pendingGradingCount: number;
  upcomingCount: number;
  medianTurnaroundHours: number | null;
  avgEffort: number | null;
  avgQuality: number | null;
  avgTimeliness: number | null;
  avgScorePercent: number | null;
}

export interface TaskPipelineMetrics {
  totalItems: number;
  totalSubmissions: number;
  completedCount: number;
  selfReportedPendingCount: number;
  completionRate: number;
  onTimeRate: number;
  overdueCount: number;
  upcomingCount: number;
}

export interface FeedbackMetrics {
  recognition: number;
  excusedAbsence: number;
  other: number;
  warning: number;
  internalNote: number | null;
  bonusPoints: number;
  deductionPoints: number;
  totalCount: number;
}

export interface CommitteeStatRow {
  committeeId: string;
  committeeName: string;
  trackName: string | null;
  managedPeopleCount: number;
  eligibleMemberCount: number;
  participationRate: number;
  avgPoints: number;
  medianPoints: number;
  attendanceRate: number;
  punctualityRate: number;
  assignmentCompletionRate: number;
  taskCompletionRate: number;
  workCompletionRate: number;
  pendingGradingCount: number;
  warningsCount: number;
  needsAttentionCount: number;
}

export interface TrackRollupRow {
  trackId: string;
  trackName: string;
  committeesCount: number;
  managedPeopleCount: number;
  avgPoints: number;
  attendanceRate: number;
  workCompletionRate: number;
}

export interface HrHealthMetrics {
  totalCommittees: number;
  coveredCommittees: number;
  uncoveredCommittees: string[];
  activeMonthsCount: number;
  publishedMonthsCount: number;
  unpublishedMonths: string[];
}

export interface PersonStatRow {
  personId: string;
  fullName: string;
  email: string;
  phoneNumber: string | null;
  roles: MembershipRole[];
  committeeNames: string[];
  isActive: boolean;
  isLeaderboardEligible: boolean;
  points: number;
  attendancePoints: number;
  assignmentPoints: number;
  taskPoints: number;
  bonusPoints: number;
  deductionPoints: number;
  tier: "Diamond" | "Gold" | "Silver" | "Bronze" | "Member";
  attendedCount: number;
  expectedSessionsCount: number;
  excusedCount: number;
  lateCount: number;
  attendanceRate: number | null;
  punctualityRate: number;
  completedWorkCount: number;
  assignedWorkCount: number;
  assignmentsCompletedCount: number;
  assignmentsAssignedCount: number;
  tasksCompletedCount: number;
  tasksAssignedCount: number;
  workCompletionRate: number;
  overdueCount: number;
  avgEffort: number | null;
  avgQuality: number | null;
  avgTimeliness: number | null;
  recognitionsCount: number;
  warningsCount: number;
  internalNotesCount: number | null;
  attentionReasons: string[];
  statusFlag: PersonStatusFlag;
}

export interface SeasonLeaderboardFilters {
  search: string;
  trackId: "all" | string;
  committeeId: "all" | string;
  role: "all" | "member" | "hr_member";
  tier: "all" | TierDistributionSlice["tier"];
  warnings: "all" | "with_warnings" | "no_warnings";
  status: "active" | "all";
}

export const DEFAULT_SEASON_LEADERBOARD_FILTERS: SeasonLeaderboardFilters = {
  search: "",
  trackId: "all",
  committeeId: "all",
  role: "all",
  tier: "all",
  warnings: "all",
  status: "active",
};

export interface SeasonLeaderboardEntry {
  rank: number;
  overallRank: number;
  personId: string;
  fullName: string;
  email: string;
  phoneNumber: string | null;
  roles: MembershipRole[];
  committeeNames: string[];
  trackNames: string[];
  isActive: boolean;
  seasonPoints: number;
  tier: TierDistributionSlice["tier"];
  attendancePoints: number;
  assignmentPoints: number;
  taskPoints: number;
  manualNetPoints: number;
  attendanceRate: number | null;
  punctualityRate: number;
  workCompletionRate: number;
  overdueCount: number;
  warningsCount: number;
  recognitionsCount: number;
  internalNotesCount: number | null;
  activeMonthsCount: number;
}

export interface ComputedAdminStatistics {
  availableMonths: Array<{ month: string; label: string; isPublished: boolean }>;
  summary: StatisticsSummary;
  attendanceBreakdown: AttendanceStatusSlice[];
  pointsBySource: PointsSourceSlice[];
  tierDistribution: TierDistributionSlice[];
  roleDistribution: RoleDistributionSlice[];
  monthlyTrend: MonthlyTrendPoint[];
  assignments: AssignmentPipelineMetrics;
  tasks: TaskPipelineMetrics;
  feedback: FeedbackMetrics;
  committeeComparison: CommitteeStatRow[];
  trackRollup: TrackRollupRow[];
  hrHealth: HrHealthMetrics | null;
  people: PersonStatRow[];
}

