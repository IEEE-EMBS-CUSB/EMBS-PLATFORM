import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { Info } from "lucide-react";
import { ScoreBreakdown } from "@/components/data-display/score-breakdown";
import { ScoreTrendChart } from "@/components/data-display/score-trend-chart";
import { EmptyState } from "@/components/states/empty-state";
import { MemberPerformanceLoadingState } from "@/components/states/loading-state";
import { requireMemberSession } from "@/lib/portal-guards";
import { cn } from "@/lib/utils";
import { getMemberMonthlyScores } from "@/services/member.service";

export const metadata: Metadata = {
  title: "Monthly performance",
  description:
    "Activity-based monthly score breakdown and historical standings.",
};

interface MemberPerformancePageProps {
  searchParams: Promise<{ month?: string }>;
}

async function MemberPerformanceContent({
  searchParams,
}: MemberPerformancePageProps) {
  const [{ month: requestedMonth }, session] = await Promise.all([
    searchParams,
    requireMemberSession(),
  ]);

  const scores = await getMemberMonthlyScores(session.participantId);

  if (scores.length === 0) {
    return (
      <div className="space-y-6">
        <div className="space-y-1.5 border-b border-border pb-5">
          <h1 className="font-heading text-2xl font-bold text-[#002855] sm:text-3xl">
            Performance and monthly scores
          </h1>
          <p className="text-sm text-muted-foreground">
            Activity-based monthly scores across attendance, tasks, assignments,
            and HR adjustments.
          </p>
        </div>
        <EmptyState
          title="No monthly scores recorded yet"
          description="Your monthly score breakdown will appear here after your first published cycle."
        />
      </div>
    );
  }

  const selectedRecord =
    (requestedMonth
      ? scores.find((record) => record.month === requestedMonth)
      : undefined) ?? scores[0];
  const hasRankings = scores.some(
    (record) => record.overallRank !== null || record.committeeRank !== null
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-border pb-4">
        <h1 className="font-heading text-2xl font-bold text-[#002855]">
          Performance
        </h1>
      </div>

      <div className="flex items-start gap-2.5 rounded-lg border border-[#00629b]/25 bg-[#ebf3f8]/60 px-4 py-3 text-xs leading-relaxed text-[#002855]">
        <Info
          className="mt-0.5 h-4 w-4 shrink-0 text-[#00629b]"
          aria-hidden="true"
        />
        <p>
          {hasRankings
            ? "Monthly activity scores track ongoing participation across attendance, tasks, assignments, and HR adjustments for monthly leaderboard standings."
            : "Monthly activity scores track your personal participation across attendance, tasks, assignments, and HR adjustments."}
        </p>
      </div>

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
                  href={`/member/performance?month=${record.month}`}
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

      <div className="space-y-3">
        <h2 className="font-heading text-lg font-bold text-[#002855]">
          {hasRankings ? "Historical monthly standings" : "Monthly score history"}
        </h2>
        <div className="overflow-hidden rounded-lg border border-border bg-white">
          <div
            className={`hidden border-b border-border bg-muted/45 px-4 py-2.5 text-xs font-semibold text-[#002855] sm:grid sm:items-center sm:gap-3 ${
              hasRankings
                ? "sm:grid-cols-[minmax(0,1fr)_130px_130px_100px]"
                : "sm:grid-cols-[minmax(0,1fr)_120px]"
            }`}
          >
            <span>Month</span>
            {hasRankings && (
              <>
                <span>Overall rank</span>
                <span>Committee rank</span>
              </>
            )}
            <span className="text-right">Monthly score</span>
          </div>
          <div className="divide-y divide-border/70">
            {scores.map((record) => (
              <div
                key={record.month}
                className={`space-y-1.5 px-4 py-3.5 sm:grid sm:items-center sm:gap-3 sm:space-y-0 ${
                  hasRankings
                    ? "sm:grid-cols-[minmax(0,1fr)_130px_130px_100px]"
                    : "sm:grid-cols-[minmax(0,1fr)_120px]"
                }`}
              >
                <div className="flex items-center justify-between gap-2 sm:block">
                  <span className="font-semibold text-foreground">
                    {record.monthLabel}
                  </span>
                  <span className="font-heading text-base font-bold text-[#002855] tabular-nums sm:hidden">
                    {record.totalScore} pts
                  </span>
                </div>
                {hasRankings && (
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground tabular-nums sm:contents sm:text-sm">
                    <span>
                      <span className="font-medium text-foreground/70 sm:hidden">
                        Overall:{" "}
                      </span>
                      {record.overallRank !== null &&
                      record.overallTotal !== null
                        ? `#${record.overallRank} of ${record.overallTotal}`
                        : "Unranked"}
                    </span>
                    <span>
                      <span className="font-medium text-foreground/70 sm:hidden">
                        Committee:{" "}
                      </span>
                      {record.committeeRank !== null &&
                      record.committeeTotal !== null
                        ? `#${record.committeeRank} of ${record.committeeTotal}`
                        : "Unranked"}
                    </span>
                  </div>
                )}
                <div className="hidden text-right font-heading text-base font-bold text-[#002855] tabular-nums sm:block">
                  {record.totalScore}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

export default function MemberPerformancePage({
  searchParams,
}: MemberPerformancePageProps) {
  return (
    <Suspense fallback={<MemberPerformanceLoadingState />}>
      <MemberPerformanceContent searchParams={searchParams} />
    </Suspense>
  );
}
