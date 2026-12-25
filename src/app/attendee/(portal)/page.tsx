import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import {
  ArrowRight,
  ClipboardList,
  Info,
  Radio,
  Trophy,
} from "lucide-react";
import { FeedbackList } from "@/components/data-display/feedback-list";
import { ScoreBreakdown } from "@/components/data-display/score-breakdown";
import { MemberTaskStatusBadge } from "@/components/data-display/status-badge";
import { EmptyState } from "@/components/states/empty-state";
import { AttendeeDashboardLoadingState } from "@/components/states/loading-state";
import { Badge } from "@/components/ui/badge";
import { formatDisplayDate, formatDisplayDateTime } from "@/lib/format";
import { requireAttendeeSession } from "@/lib/portal-guards";
import {
  getAttendeeDashboard,
  getAttendeeWorkItems,
} from "@/services/attendee.service";

export const metadata: Metadata = {
  title: "Attendee dashboard",
  description:
    "View your IEEE EMBS CUSB workshop score, leaderboard rank, attendance, assignments, tasks, and published feedback.",
};

async function AttendeeDashboardContent() {
  const session = await requireAttendeeSession();
  const [dashboard, allWork] = await Promise.all([
    getAttendeeDashboard(session.participantId),
    getAttendeeWorkItems(session.participantId),
  ]);

  if (!dashboard) {
    return (
      <EmptyState
        title="Attendee profile not found"
        description="Your session is active, but no attendee record was found. Please contact HR."
      />
    );
  }

  const {
    profile,
    participation,
    currentMonthScore,
    bonusesPoints = 0,
    upcomingSessions = [],
    recentFeedback = [],
  } = dashboard;

  const assignments = allWork.filter((item) => item.workType !== "task");
  const hrTasks = allWork.filter((item) => item.workType === "task");
  const completedAssignments = assignments.filter(
    (item) => item.status === "completed"
  ).length;
  const completedTasks = hrTasks.filter(
    (item) => item.status === "completed"
  ).length;

  const liveSession = upcomingSessions.find((s) => s.checkinState === "live");

  const totalMilestones =
    participation.totalSessions + assignments.length + hrTasks.length;
  const completedMilestones =
    participation.sessionsAttended + completedAssignments + completedTasks;
  const trackProgressPct =
    totalMilestones > 0
      ? Math.min(100, Math.round((completedMilestones / totalMilestones) * 100))
      : 0;
  const firstName = profile.fullName.split(" ")[0];

  const workshopRankText =
    currentMonthScore?.committeeRank !== null &&
    currentMonthScore?.committeeRank !== undefined
      ? `#${currentMonthScore.committeeRank}`
      : "-";

  const overallRankText =
    currentMonthScore?.overallRank !== null &&
    currentMonthScore?.overallRank !== undefined
      ? `#${currentMonthScore.overallRank}`
      : "-";

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-border pb-4">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="font-heading text-2xl font-bold text-[#002855]">
              Welcome back, {firstName}
            </h1>
            <Badge
              variant="secondary"
              className="bg-[#ebf3f8] font-semibold text-[#002855]"
            >
              {participation.participationStanding}
            </Badge>
          </div>
          <p className="text-sm text-muted-foreground">
            {profile.programTrack} · {profile.cohortLabel}
            {currentMonthScore ? ` · ${currentMonthScore.monthLabel}` : ""}
          </p>
        </div>

        <Link
          href="/attendee/performance#workshop-leaderboard"
          className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#00629b] hover:text-[#002855] hover:underline"
        >
          <Trophy className="h-4 w-4" aria-hidden="true" />
          Workshop leaderboard
          <ArrowRight className="h-4 w-4" aria-hidden="true" />
        </Link>
      </div>

      {liveSession && (
        <section
          aria-label="Live workshop check-in"
          className="flex flex-col gap-3 rounded-lg border border-[#78be20]/45 bg-[#eaf5dd]/80 p-4 sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="flex min-w-0 items-start gap-2.5">
            <Radio
              className="mt-0.5 h-5 w-5 shrink-0 text-[#1e6b0a]"
              aria-hidden="true"
            />
            <div className="min-w-0">
              <p className="text-sm font-bold text-[#1e6b0a]">
                Check-in is open for {liveSession.title}
              </p>
              <p className="text-xs text-[#1e6b0a]/85">
                Enter the 6-digit code shown by your instructor to record your
                attendance.
              </p>
            </div>
          </div>
          <Link
            href="/attendee/attendance"
            className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-md bg-[#772583] px-4 py-2 text-xs font-bold text-white hover:bg-[#5a1b63]"
          >
            Check in now
            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </Link>
        </section>
      )}

      {/* Unified workshop standing summary band */}
      <section
        aria-label="Workshop standing"
        className="overflow-hidden rounded-lg border border-border bg-white"
      >
        <div className="grid grid-cols-2 divide-y divide-border sm:grid-cols-4 sm:divide-x sm:divide-y-0">
          <div className="p-5">
            <p className="text-xs font-medium text-muted-foreground">
              Monthly score
            </p>
            <p className="mt-1.5 font-heading text-2xl font-bold text-[#772583] tabular-nums">
              {currentMonthScore ? currentMonthScore.totalScore : 0}
            </p>
          </div>

          <div className="p-5">
            <p className="text-xs font-medium text-muted-foreground">
              {profile.committeeName ? `${profile.committeeName} rank` : "Workshop rank"}
            </p>
            <p className="mt-1.5 font-heading text-2xl font-bold text-[#00629b] tabular-nums">
              {workshopRankText}
              {currentMonthScore?.committeeTotal && (
                <span className="ml-1 text-xs font-normal text-muted-foreground">
                  / {currentMonthScore.committeeTotal}
                </span>
              )}
            </p>
          </div>

          <div className="p-5">
            <p className="text-xs font-medium text-muted-foreground">
              All workshops rank
            </p>
            <p className="mt-1.5 font-heading text-2xl font-bold text-[#002855] tabular-nums">
              {overallRankText}
              {currentMonthScore?.overallTotal && (
                <span className="ml-1 text-xs font-normal text-muted-foreground">
                  / {currentMonthScore.overallTotal}
                </span>
              )}
            </p>
          </div>

          <div className="p-5">
            <p className="text-xs font-medium text-muted-foreground">Bonuses</p>
            <p className="mt-1.5 font-heading text-2xl font-bold text-[#007377] tabular-nums">
              {bonusesPoints > 0 ? `+${bonusesPoints}` : String(bonusesPoints)}
            </p>
          </div>
        </div>

        {/* Inline operational links */}
        <div className="grid gap-3 border-t border-border bg-[#f8f9fb] px-5 py-3.5 text-sm sm:grid-cols-3">
          <Link
            href="/attendee/attendance"
            className="flex items-center justify-between gap-2 rounded-md px-1 py-0.5 transition-colors hover:text-[#772583]"
          >
            <span className="text-muted-foreground">Attendance</span>
            <span className="font-semibold text-[#002855] tabular-nums">
              {participation.sessionsAttended} / {participation.totalSessions} sessions
            </span>
          </Link>

          <Link
            href="/attendee/assignments"
            className="flex items-center justify-between gap-2 rounded-md px-1 py-0.5 transition-colors hover:text-[#772583]"
          >
            <span className="text-muted-foreground">Assignments</span>
            <span className="font-semibold text-[#002855] tabular-nums">
              {completedAssignments} / {assignments.length} completed
            </span>
          </Link>

          <Link
            href="/attendee/tasks"
            className="flex items-center justify-between gap-2 rounded-md px-1 py-0.5 transition-colors hover:text-[#772583]"
          >
            <span className="text-muted-foreground">Tasks</span>
            <span className="font-semibold text-[#002855] tabular-nums">
              {completedTasks} / {hrTasks.length} completed
            </span>
          </Link>
        </div>
      </section>

      {/* Workshop progress bar */}
      <section
        aria-label="Workshop progress"
        className="space-y-3 rounded-lg border border-border bg-white p-4 sm:p-5"
      >
        <div className="flex items-baseline justify-between gap-2">
          <p className="text-sm font-semibold text-[#002855]">
            Workshop progress
          </p>
          <p className="font-heading text-sm font-bold text-[#007377] tabular-nums">
            {completedMilestones} / {totalMilestones} completed
          </p>
        </div>
        <div
          className="h-2 w-full overflow-hidden rounded-full bg-muted"
          role="progressbar"
          aria-valuenow={trackProgressPct}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-label="Workshop completion progress"
        >
          <div
            className="embs-bar-fill h-full rounded-full bg-[#00629b]"
            style={{ width: `${trackProgressPct}%` }}
          />
        </div>
        {participation.nextMilestoneNote && (
          <p className="flex items-start gap-2 text-xs leading-relaxed text-muted-foreground">
            <Info
              className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#00629b]"
              aria-hidden="true"
            />
            <span>{participation.nextMilestoneNote}</span>
          </p>
        )}
      </section>

      {/* Performance breakdown */}
      {currentMonthScore && (
        <section aria-label="Performance breakdown" className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-heading text-base font-bold text-[#002855]">
              Performance breakdown
            </h2>
            <Link
              href="/attendee/performance"
              className="inline-flex items-center gap-1 text-sm font-semibold text-[#00629b] hover:text-[#002855] hover:underline"
            >
              Score &amp; leaderboard
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>
          </div>
          <ScoreBreakdown
            components={currentMonthScore.components}
            totalScore={currentMonthScore.totalScore}
            monthLabel={currentMonthScore.monthLabel}
            compact={true}
          />
        </section>
      )}

      {/* Assignments + Feedback */}
      <div className="grid gap-8 xl:grid-cols-12">
        <section className="space-y-3 xl:col-span-7">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-heading text-base font-bold text-[#002855]">
              Recent assignments
            </h2>
            <Link
              href="/attendee/assignments"
              className="inline-flex items-center gap-1 text-sm font-semibold text-[#00629b] hover:text-[#002855] hover:underline"
            >
              All assignments
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>
          </div>
          {assignments.length === 0 ? (
            <EmptyState
              icon={<ClipboardList className="h-5 w-5" aria-hidden="true" />}
              title="No assignments yet"
              description="Workshop assignments from your instructors or Committee Head will appear here."
            />
          ) : (
            <ul className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-white">
              {assignments.slice(0, 4).map((item) => (
                <li
                  key={item.id}
                  className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5"
                >
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-foreground">
                      {item.title}
                    </p>
                    <p className="mt-0.5 text-xs text-muted-foreground tabular-nums">
                      Due{" "}
                      {item.dueAt
                        ? formatDisplayDateTime(item.dueAt)
                        : formatDisplayDate(item.dueDate)}
                      {(item.submittedAt || item.submittedDate) && (
                        <>
                          {" · Submitted "}
                          {item.submittedAt
                            ? formatDisplayDateTime(item.submittedAt)
                            : formatDisplayDate(item.submittedDate!)}
                        </>
                      )}
                    </p>
                  </div>
                  <div className="flex items-center gap-2.5">
                    <MemberTaskStatusBadge status={item.status} />
                    <span className="font-heading text-xs font-bold text-[#002855] tabular-nums">
                      {item.taskPoints !== null ? `${item.taskPoints} pts` : "-"}
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="space-y-3 xl:col-span-5">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-heading text-base font-bold text-[#002855]">
              Published feedback
            </h2>
            <Link
              href="/attendee/feedback"
              className="inline-flex items-center gap-1 text-sm font-semibold text-[#00629b] hover:text-[#002855] hover:underline"
            >
              All feedback
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>
          </div>
          <FeedbackList items={recentFeedback} />
        </section>
      </div>
    </div>
  );
}

export default function AttendeeDashboardPage() {
  return (
    <Suspense fallback={<AttendeeDashboardLoadingState />}>
      <AttendeeDashboardContent />
    </Suspense>
  );
}
