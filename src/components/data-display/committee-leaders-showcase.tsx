"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { ArrowRight, Crown, UserRound } from "lucide-react";
import {
  groupCommitteesByTrack,
  resolveCommitteeTrackMeta,
} from "@/lib/committee-catalog";
import { formatDisplayName, getFullNameTitle } from "@/lib/display-name";
import { cn } from "@/lib/utils";
import type { CommitteeLeaderSpotlight } from "@/types";

type TrackFilter = "all" | string;

const AVATAR_BG_BY_SLUG: Record<string, string> = {
  "ai-and-machine-learning": "bg-[#002855]",
  "web-development": "bg-[#00629b]",
  "robotics-and-automation": "bg-[#007377]",
  "medical-equipment-and-planning": "bg-[#002855]",
  "r-and-d": "bg-[#007377]",
  "game-development": "bg-[#00629b]",
  "marketing-and-content-creation": "bg-[#772583]",
  "graphic-design": "bg-[#5a1b63]",
  "photography-videography-editing": "bg-[#772583]",
  "human-resources": "bg-[#5a1b63]",
  "public-relations-and-fund-raising": "bg-[#772583]",
  "organizing-and-logistics": "bg-[#5a1b63]",
};

interface CommitteeLeadersShowcaseProps {
  spotlights: CommitteeLeaderSpotlight[];
  monthLabel: string;
  month?: string;
  embedded?: boolean;
}

export function CommitteeLeadersShowcase({
  spotlights,
  monthLabel,
  month,
  embedded = false,
}: CommitteeLeadersShowcaseProps) {
  const [trackFilter, setTrackFilter] = useState<TrackFilter>("all");

  const trackGroups = useMemo(
    () => groupCommitteesByTrack(spotlights.map((item) => item.committee)),
    [spotlights]
  );

  const filtered =
    trackFilter === "all"
      ? spotlights
      : spotlights.filter(
          (item) => resolveCommitteeTrackMeta(item.committee).slug === trackFilter
        );

  const filterOptions: {
    id: TrackFilter;
    label: string;
    count: number;
  }[] = [
    { id: "all", label: "All", count: spotlights.length },
    ...trackGroups.map((group) => ({
      id: group.slug,
      label: group.name,
      count: group.committees.length,
    })),
  ];

  return (
    <section
      className={cn(
        embedded ? "w-full" : "mx-auto max-w-6xl px-4 py-12 sm:px-6"
      )}
    >
      <div
        className={cn(
          "mb-6 flex flex-col gap-3",
          embedded
            ? "xl:flex-row xl:items-end xl:justify-between"
            : "lg:flex-row lg:items-end lg:justify-between"
        )}
      >
        <div className="min-w-0">
          <h2
            className={cn(
              "font-heading text-xl font-bold text-[#002855]",
              !embedded && "sm:text-2xl"
            )}
          >
            {monthLabel} Committee Leaders
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Top-ranked member leading each committee this month.
          </p>
        </div>

        <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 sm:justify-end">
          <div
            role="group"
            aria-label="Filter committees by track"
            className="inline-flex max-w-full flex-wrap items-center gap-0.5 rounded-lg border border-border bg-white p-1 sm:flex-nowrap"
          >
            {filterOptions.map((option) => {
              const isActive = trackFilter === option.id;
              return (
                <button
                  key={option.id}
                  type="button"
                  aria-pressed={isActive}
                  onClick={() => setTrackFilter(option.id)}
                  className={cn(
                    "inline-flex min-h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md px-2.5 py-1 text-xs font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#00629b]",
                    isActive
                      ? "bg-[#002855] text-white"
                      : "text-foreground/80 hover:bg-[#f5edf7]/70 hover:text-[#002855]"
                  )}
                >
                  <span>{option.label}</span>
                  <span
                    className={cn(
                      "rounded-full px-1.5 py-0.5 text-[11px] leading-none tabular-nums",
                      isActive
                        ? "bg-white/18 text-white"
                        : "bg-muted text-muted-foreground"
                    )}
                  >
                    {option.count}
                  </span>
                </button>
              );
            })}
          </div>

          {!embedded && (
            <Link
              href="/leaderboards"
              className="inline-flex min-h-9 items-center gap-1 text-sm font-semibold text-[#00629b] hover:text-[#002855] hover:underline"
            >
              <span>All standings</span>
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>
          )}
        </div>
      </div>

      {/* Open card-free roster of crowned honorees */}
      <ul
        className={cn(
          "grid grid-cols-2 items-start gap-x-4 gap-y-8 pt-2 sm:grid-cols-3",
          embedded ? "md:grid-cols-3 xl:grid-cols-4" : "md:grid-cols-4 lg:grid-cols-6"
        )}
      >
        {filtered.map(({ committee, leader, leaders }) => {
          const topLeaders =
            leaders && leaders.length > 0 ? leaders : leader ? [leader] : [];
          const sharedScore = topLeaders[0]?.monthlyScore;
          const avatarBg =
            AVATAR_BG_BY_SLUG[committee.slug] ??
            (committee.track === "technical" ? "bg-[#00629b]" : "bg-[#772583]");
          const committeeHref = month
            ? `/leaderboards/committees/${committee.slug}?month=${month}`
            : `/leaderboards/committees/${committee.slug}`;

          return (
            <li key={committee.id} className="flex justify-center">
              <Link
                href={committeeHref}
                className="group flex w-full flex-col items-center rounded-xl px-1 py-1 text-center focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#00629b]"
              >
                {/* Crowned user emblem with locked vertical rhythm */}
                <div className="relative flex flex-col items-center motion-safe:transition-transform motion-safe:duration-200 group-hover:-translate-y-1">
                  <div
                    data-slot="leader-crown-slot"
                    className="relative z-10 -mb-1.5 flex h-7 items-end justify-center"
                  >
                    <Crown
                      data-slot="leader-crown"
                      aria-hidden="true"
                      className="h-6 w-6 fill-[#ffc627] text-[#a37000] drop-shadow-[0_1px_1px_rgba(0,40,85,0.2)]"
                      strokeWidth={1.75}
                    />
                  </div>

                  <div
                    className={cn(
                      "flex h-16 w-16 items-center justify-center rounded-full text-white shadow-sm ring-2 ring-white transition-shadow group-hover:ring-[#ffc627] sm:h-[72px] sm:w-[72px]",
                      avatarBg
                    )}
                  >
                    <UserRound
                      data-slot="leader-user-icon"
                      aria-hidden="true"
                      className="h-8 w-8 sm:h-9 sm:w-9"
                      strokeWidth={1.75}
                    />
                  </div>

                  <div className="relative z-10 -mt-3 flex h-5 items-center justify-center">
                    {sharedScore !== undefined && (
                      <span className="inline-flex h-5 items-center rounded-full bg-white px-2 font-heading text-[11px] font-bold text-[#002855] shadow-xs ring-1 ring-border tabular-nums">
                        {sharedScore}
                      </span>
                    )}
                  </div>
                </div>

                {/* Member name(s) & committee with consistent height slots */}
                {topLeaders.length === 0 ? (
                  <p className="mt-2.5 w-full truncate font-heading text-sm font-bold leading-5 text-[#002855] transition-colors group-hover:text-[#772583]">
                    Unranked
                  </p>
                ) : topLeaders.length === 1 ? (
                  <p
                    className="mt-2.5 w-full truncate font-heading text-sm font-bold leading-5 text-[#002855] transition-colors group-hover:text-[#772583]"
                    title={getFullNameTitle(topLeaders[0].memberName)}
                  >
                    {formatDisplayName(topLeaders[0].memberName)}
                  </p>
                ) : topLeaders.length === 2 ? (
                  <div
                    className="mt-2.5 w-full space-y-0.5 font-heading text-xs font-bold leading-4 text-[#002855] transition-colors group-hover:text-[#772583]"
                    title={topLeaders.map((l) => l.memberName).join(" & ")}
                  >
                    <p className="truncate">
                      {formatDisplayName(topLeaders[0].memberName)}
                    </p>
                    <p className="text-[10px] font-semibold leading-3 text-[#772583]/75">
                      &amp;
                    </p>
                    <p className="truncate">
                      {formatDisplayName(topLeaders[1].memberName)}
                    </p>
                  </div>
                ) : (
                  <p
                    className="mt-2.5 w-full truncate font-heading text-sm font-bold leading-5 text-[#002855] transition-colors group-hover:text-[#772583]"
                    title={`${topLeaders.length} tied: ${topLeaders
                      .map((l) => l.memberName)
                      .join(", ")}`}
                  >
                    Multiple leaders ({topLeaders.length})
                  </p>
                )}
                <p
                  data-slot="leader-committee"
                  className="mt-0.5 min-h-8 text-balance text-xs font-medium leading-4 text-muted-foreground"
                >
                  {committee.name}
                </p>
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
