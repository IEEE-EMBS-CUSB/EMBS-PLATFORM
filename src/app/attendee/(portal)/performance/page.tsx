import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { Info, Trophy } from "lucide-react";
import { ScoreBreakdown } from "@/components/data-display/score-breakdown";
import { ScoreTrendChart } from "@/components/data-display/score-trend-chart";
import { EmptyState } from "@/components/states/empty-state";
import { MemberPerformanceLoadingState } from "@/components/states/loading-state";
import { Badge } from "@/components/ui/badge";
import { requireAttendeeSession } from "@/lib/portal-guards";
import { cn } from "@/lib/utils";
import {
  getAttendeeMonthlyScores,
  getAttendeeWorkshopLeaderboard,
} from "@/services/attendee.service";

export const metadata: Metadata = {
  title: "Workshop performance & leaderboard",
  description:
    "Activity-based workshop score breakdown, monthly standings, and committee attendee leaderboard.",
};

interface AttendeePerformancePageProps {
  searchParams: Promise<{ month?: string }>;
}

async function AttendeePerformanceContent({
  searchParams,
}: AttendeePerformancePageProps) {
  const [{ month: requestedMonth }, session] = await Promise.all([
    searchParams,
    requireAttendeeSession(),
  ]);

  const scores = await getAttendeeMonthlyScores(session.participantId);
  const selectedRecord =
    (requestedMonth
      ? scores.find((record) => record.month === requestedMonth)
      : undefined) ?? scores[0] ?? null;

  const leaderboard = await getAttendeeWorkshopLeaderboard(
    session.participantId,
    selectedRecord?.month ?? requestedMonth
  );

  if (scores.length === 0 && !leaderboard) {
    return (
      <div className="space-y-6">
        <div className="space-y-1.5 border-b border-border pb-5">
          <h1 className="font-heading text-2xl font-bold text-[#002855] sm:text-3xl">
            Performance &amp; Leaderboard
          </h1>
          <p className="text-sm text-muted-foreground">
            Activity-based monthly workshop scores across attendance,
            assignments, tasks, and bonuses.
          </p>
        </div>
        <EmptyState
          title="No monthly scores recorded yet"
          description="Your workshop score breakdown and committee leaderboard will appear here once attendance or assignments are logged."
        />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-border pb-4">
        <h1 className="font-heading text-2xl font-bold text-[#002855]">
          Performance &amp; Leaderboard
        </h1>
      </div>

      <div className="flex items-start gap-2.5 rounded-lg border border-[#00629b]/25 bg-[#ebf3f8]/60 px-4 py-3 text-xs leading-relaxed text-[#002855]">
        <Info
          className="mt-0.5 h-4 w-4 shrink-0 text-[#00629b]"
          aria-hidden="true"
        />
        <p>
          Workshop scores track your attendance, graded assignments, HR tasks,
          and recognition bonuses independently from internal chapter member
          standings.
        </p>
      </div>

      {scores.length > 0 && selectedRecord && (
        <>
          <ScoreTrendChart records={scores} />

          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="font-heading text-lg font-bold text-[#002855]">
                Inspect monthly breakdown
              </h2>
              <div className="flex flex-wrap gap-1.5">
                {scores.map((record) => {
                  const isSelected = record.month === selectedRecord.month;
                  return (
                    <Link
                      key={record.month}
                      href={`/attendee/performance?month=${record.month}`}
                      aria-current={isSelected ? "true" : undefined}
                      className={cn(
                        "rounded-md border px-3 py-1.5 text-xs font-semibold transition-colors tabular-nums",
                        isSelected
                          ? "border-[#772583] bg-[#772583] text-white"
                          : "border-border bg-white text-foreground/85 hover:bg-muted"
                      )}
                    >
                      {record.monthLabel}
                    </Link>
                  );
                })}
              </div>
            </div>

            <ScoreBreakdown
              components={selectedRecord.components}
              totalScore={selectedRecord.totalScore}
              monthLabel={selectedRecord.monthLabel}
            />
          </div>
        </>
      )}

      {leaderboard && leaderboard.entries.length > 0 && (
        <section
          id="workshop-leaderboard"
          aria-label="Workshop leaderboard"
          className="space-y-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Trophy className="h-5 w-5 text-[#772583]" aria-hidden="true" />
              <h2 className="font-heading text-lg font-bold text-[#002855]">
                {leaderboard.committeeName} Workshop Leaderboard
              </h2>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-medium text-muted-foreground">
                {leaderboard.monthLabel}
              </span>
              <Badge
                className={
                  leaderboard.isPublished
                    ? "bg-[#78be20] text-[10px] font-semibold text-white"
                    : "bg-[#ebf3f8] text-[10px] font-semibold text-[#00629b]"
                }
              >
                {leaderboard.isPublished ? "Published" : "Live standings"}
              </Badge>
            </div>
          </div>

          <div className="overflow-hidden rounded-lg border border-border bg-white">
            <div className="grid grid-cols-[56px_minmax(0,1fr)_88px] items-center gap-2 border-b border-border bg-muted/45 px-4 py-2.5 text-xs font-semibold text-[#002855]">
              <span>Rank</span>
              <span>Attendee</span>
              <span className="text-right">Score</span>
            </div>
            <ul className="divide-y divide-border/70">
              {leaderboard.entries.map((entry) => (
                <li
                  key={entry.membershipId}
                  className={cn(
                    "grid grid-cols-[56px_minmax(0,1fr)_88px] items-center gap-2 px-4 py-3 text-sm",
                    entry.isCurrentUser && "bg-[#f5edf7]/70"
                  )}
                >
                  <span
                    className={cn(
                      "font-heading font-bold tabular-nums",
                      entry.rank <= 3 ? "text-[#772583]" : "text-[#002855]"
                    )}
                  >
                    #{entry.rank}
                  </span>
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="truncate font-semibold text-foreground">
                      {entry.fullName}
                    </span>
                    {entry.isCurrentUser && (
                      <Badge className="shrink-0 bg-[#772583] text-[10px] font-semibold text-white">
                        You
                      </Badge>
                    )}
                  </div>
                  <span className="text-right font-heading text-sm font-bold text-[#002855] tabular-nums">
                    {entry.totalScore} pts
                  </span>
                </li>
              ))}
            </ul>
          </div>
        </section>
      )}

      {scores.length > 0 && (
        <div className="space-y-3">
          <h2 className="font-heading text-lg font-bold text-[#002855]">
            Historical monthly standings
          </h2>
          <div className="overflow-hidden rounded-lg border border-border bg-white">
            <div className="hidden border-b border-border bg-muted/45 px-4 py-2.5 text-xs font-semibold text-[#002855] sm:grid sm:grid-cols-[minmax(0,1fr)_130px_130px_100px] sm:items-center sm:gap-3">
              <span>Month</span>
              <span>All workshops</span>
              <span>Workshop rank</span>
              <span className="text-right">Monthly score</span>
            </div>
            <div className="divide-y divide-border/70">
              {scores.map((record) => (
                <div
                  key={record.month}
                  className="space-y-1.5 px-4 py-3.5 sm:grid sm:grid-cols-[minmax(0,1fr)_130px_130px_100px] sm:items-center sm:gap-3 sm:space-y-0"
                >
                  <div className="flex items-center justify-between gap-2 sm:block">
                    <span className="font-semibold text-foreground">
                      {record.monthLabel}
                    </span>
                    <span className="font-heading text-base font-bold text-[#002855] tabular-nums sm:hidden">
                      {record.totalScore} pts
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground tabular-nums sm:contents sm:text-sm">
                    <span>
                      <span className="font-medium text-foreground/70 sm:hidden">
                        All workshops:{" "}
                      </span>
                      {record.overallRank !== null &&
                      record.overallTotal !== null
                        ? `#${record.overallRank} of ${record.overallTotal}`
                        : "Unranked"}
                    </span>
                    <span>
                      <span className="font-medium text-foreground/70 sm:hidden">
                        Workshop:{" "}
                      </span>
                      {record.committeeRank !== null &&
                      record.committeeTotal !== null
                        ? `#${record.committeeRank} of ${record.committeeTotal}`
                        : "Unranked"}
                    </span>
                  </div>
                  <div className="hidden text-right font-heading text-base font-bold text-[#002855] tabular-nums sm:block">
                    {record.totalScore}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default function AttendeePerformancePage({
  searchParams,
}: AttendeePerformancePageProps) {
  return (
    <Suspense fallback={<MemberPerformanceLoadingState />}>
      <AttendeePerformanceContent searchParams={searchParams} />
    </Suspense>
  );
}
