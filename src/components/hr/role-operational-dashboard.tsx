"use client";

import Link from "next/link";
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  CheckSquare,
  Clock,
  Mail,
  Radio,
  Trophy,
  UserCheck,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { MembershipRole } from "@/lib/auth-helpers";
import type { AssignedTaskItem } from "@/components/hr/task-delegation-view";
import type { OperationalAudience } from "@/db/schema";

export interface DashboardKpis {
  activeMembers: number;
  committeeCount: number;
  hrMembers: number;
  assignedTasksCount: number;
  pendingGradingCount: number;
  avgMemberPoints: number;
  sessionsCount: number;
  publishedMonthsCount: number;
}

export interface DashboardSessionItem {
  id: string;
  title: string;
  committeeName: string | null;
  audience: OperationalAudience;
  startsAtIso: string;
  checkinOpen: boolean;
  checkinCode: string | null;
  presentCount: number;
  isUpcoming?: boolean;
}

export interface DashboardGradingQueueItem {
  taskId: string;
  title: string;
  committeeName: string | null;
  ungradedCount: number;
  dueAtIso: string;
}

export interface DashboardWorkItem {
  id: string;
  title: string;
  workType: "assignment" | "task";
  committeeName: string | null;
  audience: OperationalAudience;
  dueAtIso: string;
  maxPoints: number;
  assignedCount: number;
  submittedCount: number;
  ungradedCount: number;
  isOverdue?: boolean;
}

export interface DashboardPerformerItem {
  membershipId: string;
  fullName: string;
  committeeName: string | null;
  points: number;
}

export interface DashboardOverviewData {
  liveSessions: DashboardSessionItem[];
  recentSessions: DashboardSessionItem[];
  gradingQueue: DashboardGradingQueueItem[];
  upcomingWork: DashboardWorkItem[];
  topPerformers: DashboardPerformerItem[];
  unreadInquiriesCount: number;
}

interface RoleOperationalDashboardProps {
  currentUserRole: MembershipRole;
  userName?: string;
  committeeName?: string;
  assignedTasks?: AssignedTaskItem[];
  kpis?: DashboardKpis;
  overviewData?: DashboardOverviewData;
}

const DEFAULT_KPIS: DashboardKpis = {
  activeMembers: 0,
  committeeCount: 0,
  hrMembers: 0,
  assignedTasksCount: 0,
  pendingGradingCount: 0,
  avgMemberPoints: 0,
  sessionsCount: 0,
  publishedMonthsCount: 0,
};

const DEFAULT_OVERVIEW_DATA: DashboardOverviewData = {
  liveSessions: [],
  recentSessions: [],
  gradingQueue: [],
  upcomingWork: [],
  topPerformers: [],
  unreadInquiriesCount: 0,
};

interface KpiCardConfig {
  label: string;
  value: number;
  hint: string;
  href: string;
  valueClassName: string;
  hintClassName: string;
}

interface RoleDashboardConfig {
  title: string;
  headingAs: "h1" | "h2";
  subtitle: string;
  badgeClassName?: string;
  canShowAttendance: boolean;
  canShowGrading: boolean;
  canShowInquiries: boolean;
  kpis: KpiCardConfig[];
}

function formatAssignerPrefix(role: MembershipRole): string {
  switch (role) {
    case "master_admin":
      return "Master Admin";
    case "director":
      return "Director";
    case "hr_admin":
      return "HR Admin";
    case "committee_head":
      return "Committee Head";
    default:
      return "Leadership";
  }
}

function formatCairoShortDate(iso: string): string {
  return new Date(iso).toLocaleDateString("en-US", {
    timeZone: "Africa/Cairo",
    month: "short",
    day: "numeric",
  });
}

function formatCairoDateTime(iso: string): string {
  return new Date(iso).toLocaleString("en-US", {
    timeZone: "Africa/Cairo",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function getRoleConfig(
  role: MembershipRole,
  userName: string,
  committeeName: string | undefined,
  kpis: DashboardKpis
): RoleDashboardConfig {
  switch (role) {
    case "committee_head":
      return {
        title: "Committee Leadership Console",
        headingAs: "h2",
        subtitle: `Welcome back, ${userName}. Manage deliverables, grading, and feedback for your committee.`,
        badgeClassName: "bg-[#00629b] text-white",
        canShowAttendance: true,
        canShowGrading: true,
        canShowInquiries: false,
        kpis: [
          {
            label: "Active Members",
            value: kpis.activeMembers,
            hint: `In ${committeeName ?? "your committee"}`,
            href: "/hr/roster",
            valueClassName: "text-[#002855]",
            hintClassName: "text-[#00629b]",
          },
          {
            label: "Assigned Tasks",
            value: kpis.assignedTasksCount,
            hint: "Active deliverables",
            href: "/hr/tasks",
            valueClassName: "text-[#002855]",
            hintClassName: "text-[#1e6b0a]",
          },
          {
            label: "Pending Grading",
            value: kpis.pendingGradingCount,
            hint: "Submissions to score",
            href: "/hr/tasks#grading",
            valueClassName: "text-[#772583]",
            hintClassName: "text-muted-foreground",
          },
          {
            label: "Avg Member Points",
            value: kpis.avgMemberPoints,
            hint: "Current season average",
            href: "/hr/ledger",
            valueClassName: "text-[#002855]",
            hintClassName: "text-[#007377]",
          },
        ],
      };

    case "director":
      return {
        title: "Committee Overseer & Heads Delegation",
        headingAs: "h2",
        subtitle: `Welcome back, ${userName}. Supervise your ${kpis.committeeCount || "chapter"} committees, delegate deliverables, and review track standings.`,
        canShowAttendance: false,
        canShowGrading: true,
        canShowInquiries: false,
        kpis: [
          {
            label: "Active Members",
            value: kpis.activeMembers,
            hint: "Across your scope",
            href: "/hr/roster",
            valueClassName: "text-[#002855]",
            hintClassName: "text-[#00629b]",
          },
          {
            label: "Committees",
            value: kpis.committeeCount,
            hint: "Active this season",
            href: "/hr/committees",
            valueClassName: "text-[#002855]",
            hintClassName: "text-[#007377]",
          },
          {
            label: "Pending Grading",
            value: kpis.pendingGradingCount,
            hint: "Submissions to score",
            href: "/hr/tasks#grading",
            valueClassName: "text-[#772583]",
            hintClassName: "text-muted-foreground",
          },
          {
            label: "Avg Member Points",
            value: kpis.avgMemberPoints,
            hint: "Current season average",
            href: "/hr/ledger",
            valueClassName: "text-[#002855]",
            hintClassName: "text-[#1e6b0a]",
          },
        ],
      };

    case "hr_admin":
      return {
        title: "Human Resources Operations Console",
        headingAs: "h2",
        subtitle: `Welcome back, ${userName}. Supervise HR assignments, attendance, tasks, and monthly leaderboards.`,
        canShowAttendance: true,
        canShowGrading: true,
        canShowInquiries: true,
        kpis: [
          {
            label: "Tracked Members",
            value: kpis.activeMembers,
            hint: `Across ${kpis.committeeCount} committees`,
            href: "/hr/roster",
            valueClassName: "text-[#002855]",
            hintClassName: "text-[#00629b]",
          },
          {
            label: "HR Members",
            value: kpis.hrMembers,
            hint: "Assigned to committees",
            href: "/hr/roster",
            valueClassName: "text-[#007377]",
            hintClassName: "text-muted-foreground",
          },
          {
            label: "Attendance Sessions",
            value: kpis.sessionsCount,
            hint: "Logged this season",
            href: "/hr/attendance",
            valueClassName: "text-[#002855]",
            hintClassName: "text-[#1e6b0a]",
          },
          {
            label: "Published Months",
            value: kpis.publishedMonthsCount,
            hint: "Published to leaderboards",
            href: "/hr/publishing",
            valueClassName: "text-[#772583]",
            hintClassName: "text-muted-foreground",
          },
        ],
      };

    case "master_admin":
      return {
        title: "Chapter Governance",
        headingAs: "h1",
        subtitle: `Welcome back, ${userName}. Manage seasons, chapter roster access, and daily operations.`,
        canShowAttendance: true,
        canShowGrading: true,
        canShowInquiries: true,
        kpis: [
          {
            label: "Active Members",
            value: kpis.activeMembers,
            hint: `Across ${kpis.committeeCount} committees`,
            href: "/hr/roster",
            valueClassName: "text-[#002855]",
            hintClassName: "text-[#00629b]",
          },
          {
            label: "Sessions Logged",
            value: kpis.sessionsCount,
            hint: "Active season",
            href: "/hr/attendance",
            valueClassName: "text-[#002855]",
            hintClassName: "text-[#1e6b0a]",
          },
          {
            label: "Pending Grading",
            value: kpis.pendingGradingCount,
            hint: "Open task submissions",
            href: "/hr/tasks#grading",
            valueClassName: "text-[#772583]",
            hintClassName: "text-muted-foreground",
          },
          {
            label: "Published Months",
            value: kpis.publishedMonthsCount,
            hint: "Frozen leaderboard snapshots",
            href: "/hr/publishing",
            valueClassName: "text-[#002855]",
            hintClassName: "text-muted-foreground",
          },
        ],
      };

    default:
      return {
        title: "Committee HR Operations",
        headingAs: "h2",
        subtitle: `Welcome back, ${userName}. Manage check-ins, HR tasks, points, and feedback for your assigned committee.`,
        badgeClassName: "bg-[#007377] text-white",
        canShowAttendance: true,
        canShowGrading: false,
        canShowInquiries: false,
        kpis: [
          {
            label: "Active Members",
            value: kpis.activeMembers,
            hint: committeeName ? `In ${committeeName}` : "Tracked committee",
            href: "/hr/roster",
            valueClassName: "text-[#002855]",
            hintClassName: "text-[#00629b]",
          },
          {
            label: "Sessions Logged",
            value: kpis.sessionsCount,
            hint: "Active season",
            href: "/hr/attendance",
            valueClassName: "text-[#002855]",
            hintClassName: "text-[#1e6b0a]",
          },
          {
            label: "Active Tasks",
            value: kpis.assignedTasksCount,
            hint: "Committee HR tasks",
            href: "/hr/tasks",
            valueClassName: "text-[#772583]",
            hintClassName: "text-muted-foreground",
          },
          {
            label: "Avg Member Points",
            value: kpis.avgMemberPoints,
            hint: "Current season average",
            href: "/hr/ledger",
            valueClassName: "text-[#002855]",
            hintClassName: "text-[#007377]",
          },
        ],
      };
  }
}

export function RoleOperationalDashboard({
  currentUserRole,
  userName = "Officer",
  committeeName,
  assignedTasks = [],
  kpis = DEFAULT_KPIS,
  overviewData = DEFAULT_OVERVIEW_DATA,
}: RoleOperationalDashboardProps) {
  const config = getRoleConfig(currentUserRole, userName, committeeName, kpis);
  const HeadingTag = config.headingAs;

  const visibleLiveSessions = config.canShowAttendance
    ? overviewData.liveSessions
    : [];
  const visibleGradingQueue = config.canShowGrading
    ? overviewData.gradingQueue
    : [];
  const visibleUnreadInquiries = config.canShowInquiries
    ? overviewData.unreadInquiriesCount
    : 0;

  const hasUrgentItems =
    visibleGradingQueue.length > 0 || visibleUnreadInquiries > 0;
  const isAllCaughtUp =
    visibleLiveSessions.length === 0 && !hasUrgentItems;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="space-y-1.5 border-b border-border pb-4">
        <div className="flex flex-wrap items-center gap-2">
          <HeadingTag className="font-heading text-xl font-bold tracking-tight text-[#002855] sm:text-2xl">
            {config.title}
          </HeadingTag>
          {committeeName && config.badgeClassName && (
            <Badge className={`${config.badgeClassName} text-xs font-semibold`}>
              {committeeName}
            </Badge>
          )}
        </div>
        <p className="text-xs text-muted-foreground sm:text-sm">
          {config.subtitle}
        </p>
      </div>

      {/* Live Check-in Banner */}
      {visibleLiveSessions.length > 0 && (
        <div
          role="region"
          aria-label="Live check-in sessions"
          className="space-y-2.5 rounded-lg border border-[#1e6b0a]/40 bg-[#e6f4ea] p-4"
        >
          <div className="flex items-center gap-2 text-xs font-bold tracking-wide text-[#1e6b0a] uppercase">
            <Radio className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>
              {visibleLiveSessions.length === 1
                ? "Live Check-in Open"
                : `${visibleLiveSessions.length} Live Check-ins Open`}
            </span>
          </div>
          <div className="space-y-2">
            {visibleLiveSessions.map((session) => (
              <div
                key={session.id}
                className="flex min-w-0 flex-col gap-2 rounded-md border border-[#1e6b0a]/20 bg-white px-3 py-2.5 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="truncate font-heading text-sm font-bold text-[#002855]">
                      {session.title}
                    </p>
                    {session.committeeName && (
                      <Badge
                        variant="outline"
                        className="border-[#1e6b0a]/30 text-[10px] font-semibold text-[#1e6b0a]"
                      >
                        {session.committeeName}
                      </Badge>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                    {session.checkinCode && (
                      <span>
                        Code:{" "}
                        <span className="font-mono font-bold text-[#002855]">
                          {session.checkinCode}
                        </span>
                      </span>
                    )}
                    <span className="tabular-nums">
                      {session.presentCount} checked in
                    </span>
                  </div>
                </div>
                <Link
                  href="/hr/attendance"
                  className={buttonVariants({
                    size: "sm",
                    className:
                      "h-8 shrink-0 bg-[#1e6b0a] px-3 text-xs font-semibold text-white hover:bg-[#144a07]",
                  })}
                >
                  Open Check-in
                </Link>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Directives from Director (hr_admin only when tasks exist) */}
      {currentUserRole === "hr_admin" && assignedTasks.length > 0 && (
        <div className="space-y-3">
          <div className="border-b border-border pb-2">
            <h2 className="font-heading text-lg font-bold text-[#002855]">
              Directives from Director
            </h2>
            <p className="text-xs text-muted-foreground">
              Assignments delegated to HR Administration by your overseeing track director.
            </p>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            {assignedTasks.map((task) => (
              <Card
                key={task.id}
                className="border-border bg-white shadow-xs transition-colors hover:border-[#772583]"
              >
                <CardHeader className="pb-2">
                  <div className="flex items-center justify-between gap-2">
                    <Badge className="bg-[#772583] text-[10px] font-semibold text-white">
                      {task.status.replace("_", " ")}
                    </Badge>
                    <span className="font-mono text-xs font-bold text-[#002855] tabular-nums">
                      {task.maxPoints} pts
                    </span>
                  </div>
                  <CardTitle className="mt-1 font-heading text-sm font-bold text-[#002855]">
                    {task.title}
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-2 pt-0 text-xs text-muted-foreground">
                  <div className="flex items-center gap-1.5 text-foreground/85">
                    <UserCheck
                      className="h-3.5 w-3.5 shrink-0 text-[#00629b]"
                      aria-hidden="true"
                    />
                    <span className="truncate">
                      Assigned by {formatAssignerPrefix(task.assignerRole)}
                      {task.assignedByName && task.assignedByName !== "Leadership"
                        ? ` ${task.assignedByName}`
                        : ""}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <Clock
                        className="h-3.5 w-3.5 shrink-0 text-muted-foreground"
                        aria-hidden="true"
                      />
                      <span>
                        Due{" "}
                        {formatCairoShortDate(new Date(task.dueAt).toISOString())}
                      </span>
                    </div>
                    <Link
                      href="/hr/tasks"
                      className={buttonVariants({
                        variant: "outline",
                        size: "sm",
                        className:
                          "h-7 border-[#772583]/30 px-2.5 text-[11px] font-semibold text-[#772583] hover:bg-[#772583] hover:text-white",
                      })}
                    >
                      Open &amp; Submit
                    </Link>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        </div>
      )}

      {/* Clickable 4-KPI Strip */}
      <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
        {config.kpis.map((kpi) => (
          <Link
            key={kpi.label}
            href={kpi.href}
            className="group min-w-0 rounded-xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#00629b]"
          >
            <Card className="h-full border-border bg-white shadow-xs transition-colors group-hover:border-[#772583]">
              <CardContent className="p-4 sm:p-5">
                <p className="truncate text-xs font-semibold text-muted-foreground">
                  {kpi.label}
                </p>
                <p
                  className={`mt-1 font-heading text-2xl font-bold tabular-nums ${kpi.valueClassName}`}
                >
                  {kpi.value}
                </p>
                <p className={`mt-1 truncate text-[11px] ${kpi.hintClassName}`}>
                  {kpi.hint}
                </p>
              </CardContent>
            </Card>
          </Link>
        ))}
      </div>

      {/* Needs Attention Queue */}
      {hasUrgentItems ? (
        <Card className="border-[#772583]/25 bg-white shadow-xs">
          <CardHeader className="pb-2">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <AlertCircle
                  className="h-4 w-4 shrink-0 text-[#772583]"
                  aria-hidden="true"
                />
                <CardTitle className="font-heading text-sm font-bold text-[#002855]">
                  Needs Attention
                </CardTitle>
              </div>
              <Badge className="bg-[#f5edf7] text-[11px] font-semibold text-[#5a1b63]">
                Action required
              </Badge>
            </div>
          </CardHeader>
          <CardContent className="divide-y divide-border pt-0">
            {visibleUnreadInquiries > 0 && (
              <Link
                href="/hr/inquiries"
                className="flex min-w-0 items-center justify-between gap-3 py-2.5 text-sm transition-colors hover:bg-[#f5edf7]/60"
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-[#ebf3f8] text-[#00629b]">
                    <Mail className="h-4 w-4" aria-hidden="true" />
                  </div>
                  <div className="min-w-0">
                    <p className="truncate font-semibold text-[#002855]">
                      Unread public inquiries
                    </p>
                    <p className="truncate text-xs text-muted-foreground">
                      New messages waiting for review in Inbox
                    </p>
                  </div>
                </div>
                <Badge className="shrink-0 bg-[#00629b] text-[11px] font-semibold text-white tabular-nums">
                  {visibleUnreadInquiries} new
                </Badge>
              </Link>
            )}
            {visibleGradingQueue.map((item) => (
              <Link
                key={item.taskId}
                href="/hr/tasks#grading"
                className="flex min-w-0 items-center justify-between gap-3 py-2.5 text-sm transition-colors hover:bg-[#f5edf7]/60"
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-[#f5edf7] text-[#772583]">
                    <CheckSquare className="h-4 w-4" aria-hidden="true" />
                  </div>
                  <div className="min-w-0">
                    <p className="truncate font-semibold text-[#002855]">
                      {item.title}
                    </p>
                    <p className="truncate text-xs text-muted-foreground">
                      {item.committeeName ?? "Branch-wide"} · Due{" "}
                      {formatCairoShortDate(item.dueAtIso)}
                    </p>
                  </div>
                </div>
                <Badge className="shrink-0 bg-[#772583] text-[11px] font-semibold text-white tabular-nums">
                  {item.ungradedCount} ungraded
                </Badge>
              </Link>
            ))}
          </CardContent>
        </Card>
      ) : (
        isAllCaughtUp && (
          <Card className="border-border bg-white shadow-xs">
            <CardContent className="flex items-center gap-2.5 px-4 py-3 text-xs text-muted-foreground">
              <CheckCircle2
                className="h-4 w-4 shrink-0 text-[#1e6b0a]"
                aria-hidden="true"
              />
              <span>
                All caught up — no pending grading or urgent items right now.
              </span>
            </CardContent>
          </Card>
        )
      )}

      {/* Two-Column Operational Pulse */}
      <div
        className={
          config.canShowAttendance ? "grid gap-4 lg:grid-cols-2" : "grid gap-4"
        }
      >
        {config.canShowAttendance && (
          <Card className="min-w-0 border-border bg-white shadow-xs">
            <CardHeader className="flex flex-row items-center justify-between gap-2 pb-2">
              <CardTitle className="font-heading text-sm font-bold text-[#002855]">
                Upcoming &amp; Recent Sessions
              </CardTitle>
              <Link
                href="/hr/attendance"
                className="inline-flex shrink-0 items-center gap-1 text-xs font-semibold text-[#00629b] hover:text-[#002855]"
              >
                <span>View all</span>
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
            </CardHeader>
            <CardContent className="pt-0">
              {overviewData.recentSessions.length === 0 ? (
                <p className="py-6 text-center text-xs text-muted-foreground">
                  No sessions scheduled yet for this season.
                </p>
              ) : (
                <div className="divide-y divide-border">
                  {overviewData.recentSessions.map((session) => {
                    const isUpcoming = Boolean(session.isUpcoming);
                    return (
                      <Link
                        key={session.id}
                        href="/hr/attendance"
                        className="flex min-w-0 items-center justify-between gap-3 py-2.5 transition-colors hover:bg-[#f5edf7]/50"
                      >
                        <div className="min-w-0 space-y-0.5">
                          <div className="flex items-center gap-1.5">
                            <p className="truncate text-sm font-semibold text-[#002855]">
                              {session.title}
                            </p>
                            {session.audience === "attendees" && (
                              <Badge className="shrink-0 bg-[#f5edf7] px-1.5 py-0 text-[10px] font-semibold text-[#5a1b63]">
                                Attendees
                              </Badge>
                            )}
                          </div>
                          <p className="truncate text-xs text-muted-foreground">
                            {session.committeeName ?? "Branch-wide"} ·{" "}
                            {formatCairoDateTime(session.startsAtIso)}
                          </p>
                        </div>
                        <div className="flex shrink-0 flex-col items-end gap-1">
                          {session.checkinOpen ? (
                            <Badge className="bg-[#1e6b0a] px-1.5 py-0 text-[10px] font-bold text-white">
                              LIVE
                            </Badge>
                          ) : isUpcoming ? (
                            <Badge
                              variant="outline"
                              className="border-[#00629b]/30 px-1.5 py-0 text-[10px] font-semibold text-[#00629b]"
                            >
                              Upcoming
                            </Badge>
                          ) : (
                            <Badge
                              variant="outline"
                              className="px-1.5 py-0 text-[10px] font-medium text-muted-foreground"
                            >
                              Ended
                            </Badge>
                          )}
                          <span className="text-[11px] text-muted-foreground tabular-nums">
                            {session.presentCount} present
                          </span>
                        </div>
                      </Link>
                    );
                  })}
                </div>
              )}
            </CardContent>
          </Card>
        )}

        <Card className="min-w-0 border-border bg-white shadow-xs">
          <CardHeader className="flex flex-row items-center justify-between gap-2 pb-2">
            <CardTitle className="font-heading text-sm font-bold text-[#002855]">
              Active Deadlines &amp; Work
            </CardTitle>
            <Link
              href="/hr/tasks"
              className="inline-flex shrink-0 items-center gap-1 text-xs font-semibold text-[#00629b] hover:text-[#002855]"
            >
              <span>View all</span>
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
          </CardHeader>
          <CardContent className="pt-0">
            {overviewData.upcomingWork.length === 0 ? (
              <p className="py-6 text-center text-xs text-muted-foreground">
                No active tasks or assignments yet.
              </p>
            ) : (
              <div className="divide-y divide-border">
                {overviewData.upcomingWork.map((item) => {
                  const isOverdue = Boolean(item.isOverdue);
                  return (
                    <Link
                      key={item.id}
                      href={
                        item.ungradedCount > 0 && config.canShowGrading
                          ? "/hr/tasks#grading"
                          : "/hr/tasks"
                      }
                      className="flex min-w-0 items-center justify-between gap-3 py-2.5 transition-colors hover:bg-[#f5edf7]/50"
                    >
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex items-center gap-1.5">
                          <Badge
                            className={`shrink-0 px-1.5 py-0 text-[10px] font-semibold ${
                              item.workType === "task"
                                ? "bg-[#e3f5f6] text-[#005559]"
                                : "bg-[#f5edf7] text-[#5a1b63]"
                            }`}
                          >
                            {item.workType === "task" ? "Task" : "Assignment"}
                          </Badge>
                          <p className="truncate text-sm font-semibold text-[#002855]">
                            {item.title}
                          </p>
                        </div>
                        <p className="truncate text-xs text-muted-foreground">
                          {item.committeeName ?? "Branch-wide"} ·{" "}
                          <span
                            className={
                              isOverdue
                                ? "font-semibold text-[#b42318]"
                                : undefined
                            }
                          >
                            {isOverdue ? "Overdue " : "Due "}
                            {formatCairoShortDate(item.dueAtIso)}
                          </span>
                        </p>
                      </div>
                      <div className="flex shrink-0 flex-col items-end gap-0.5 text-right">
                        <span className="font-mono text-xs font-semibold text-[#002855] tabular-nums">
                          {item.submittedCount}/{item.assignedCount}
                        </span>
                        {item.ungradedCount > 0 && config.canShowGrading ? (
                          <span className="text-[11px] font-semibold text-[#772583] tabular-nums">
                            {item.ungradedCount} to grade
                          </span>
                        ) : (
                          <span className="text-[11px] text-muted-foreground tabular-nums">
                            {item.maxPoints} pts
                          </span>
                        )}
                      </div>
                    </Link>
                  );
                })}
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Season Standings Pulse */}
      <Card className="min-w-0 border-border bg-white shadow-xs">
        <CardHeader className="flex flex-row items-center justify-between gap-2 pb-2">
          <div className="flex items-center gap-2">
            <Trophy
              className="h-4 w-4 shrink-0 text-[#772583]"
              aria-hidden="true"
            />
            <CardTitle className="font-heading text-sm font-bold text-[#002855]">
              Season Standings Pulse
            </CardTitle>
          </div>
          <Link
            href="/hr/ledger"
            className="inline-flex shrink-0 items-center gap-1 text-xs font-semibold text-[#00629b] hover:text-[#002855]"
          >
            <span>Open Ledger</span>
            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </Link>
        </CardHeader>
        <CardContent className="pt-0">
          {overviewData.topPerformers.length === 0 ? (
            <p className="py-5 text-center text-xs text-muted-foreground">
              No points recorded yet this season.
            </p>
          ) : (
            <div className="divide-y divide-border">
              {overviewData.topPerformers.map((performer, index) => (
                <div
                  key={performer.membershipId}
                  className="flex min-w-0 items-center justify-between gap-3 py-2"
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <span
                      className={`inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full font-mono text-[11px] font-bold tabular-nums ${
                        index === 0
                          ? "bg-[#772583] text-white"
                          : index === 1
                            ? "bg-[#00629b] text-white"
                            : index === 2
                              ? "bg-[#007377] text-white"
                              : "bg-muted text-muted-foreground"
                      }`}
                    >
                      #{index + 1}
                    </span>
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold text-[#002855]">
                        {performer.fullName}
                      </p>
                      <p className="truncate text-xs text-muted-foreground">
                        {performer.committeeName ?? "Chapter-wide"}
                      </p>
                    </div>
                  </div>
                  <span className="shrink-0 font-mono text-sm font-bold text-[#002855] tabular-nums">
                    {performer.points} pts
                  </span>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
