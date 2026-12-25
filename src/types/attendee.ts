import type {
  ArrivalStatus,
  AttendanceStatus,
  AttendeeAssignmentStatus,
  MonthKey,
} from "./common";
import type {
  MemberUpcomingSession,
  MonthlyScoreRecord,
  PublishedFeedback,
} from "./member";
import type { SessionMode } from "@/lib/season-settings";

export interface AttendeeProfile {
  id: string;
  displayId: string;
  fullName: string;
  programTrack: string;
  cohortLabel: string;
  committeeId?: string | null;
  committeeName?: string | null;
  committeeSlug?: string | null;
  seasonId?: string;
}

export interface AttendeeSessionRecord {
  id: string;
  month?: MonthKey;
  date: string;
  sessionTitle: string;
  committeeName: string;
  deliveredBy: string;
  sessionMode?: SessionMode;
  status: AttendanceStatus;
  arrival?: ArrivalStatus;
  excuseReason?: string;
  pointsAwarded?: number;
  slideDeckUrl?: string | null;
  webConferencingUrl?: string | null;
  locationUrl?: string | null;
  locationAddress?: string | null;
}

export interface AttendeeAssignment {
  id: string;
  title: string;
  description?: string | null;
  sessionTitle: string;
  dueDate: string;
  submittedAt?: string;
  status: AttendeeAssignmentStatus;
  mark: number | null;
  maxMark: number | null;
  instructorNote?: string;
}

export interface AttendeeParticipationSummary {
  sessionsAttended: number;
  totalSessions: number;
  assignmentsCompleted: number;
  totalAssignments: number;
  marksSummaryLabel: string;
  participationStanding: string;
  nextMilestoneNote?: string;
}

export interface AttendeeWorkshopLeaderboardEntry {
  rank: number;
  membershipId: string;
  personId: string;
  fullName: string;
  totalScore: number;
  isCurrentUser: boolean;
}

export interface AttendeeWorkshopLeaderboard {
  month: MonthKey;
  monthLabel: string;
  committeeName: string;
  isPublished: boolean;
  entries: AttendeeWorkshopLeaderboardEntry[];
  currentUserRank: number | null;
  totalParticipants: number;
}

export interface AttendeeDashboardData {
  profile: AttendeeProfile;
  participation: AttendeeParticipationSummary;
  recentSessions: AttendeeSessionRecord[];
  recentAssignments: AttendeeAssignment[];
  currentMonthScore?: MonthlyScoreRecord | null;
  monthlyHistory?: MonthlyScoreRecord[];
  livePoints?: number;
  bonusesPoints?: number;
  upcomingSessions?: MemberUpcomingSession[];
  recentFeedback?: PublishedFeedback[];
  tasksCompleted?: number;
  totalTasks?: number;
}
