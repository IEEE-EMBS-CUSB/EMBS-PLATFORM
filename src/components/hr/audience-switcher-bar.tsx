"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { GraduationCap, Users } from "lucide-react";
import type { OperationalAudience } from "@/db/schema";
import { cn } from "@/lib/utils";

interface AudienceSwitcherBarProps {
  audience: OperationalAudience;
  canSwitch: boolean;
  lockedScopeLabel?: string;
}

export function AudienceSwitcherBar({
  audience,
  canSwitch,
  lockedScopeLabel,
}: AudienceSwitcherBarProps) {
  const pathname = usePathname();
  const searchParams = useSearchParams();

  const buildHref = (nextAudience: OperationalAudience) => {
    const params = new URLSearchParams(searchParams?.toString() ?? "");
    if (nextAudience === "members") {
      params.delete("audience");
    } else {
      params.set("audience", "attendees");
    }
    const qs = params.toString();
    return qs ? `${pathname}?${qs}` : pathname;
  };

  if (!canSwitch) {
    return (
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-white px-3.5 py-2.5">
        <div className="flex min-w-0 items-center gap-2 text-xs font-semibold text-[#002855]">
          {audience === "attendees" ? (
            <GraduationCap
              className="h-4 w-4 shrink-0 text-[#772583]"
              aria-hidden="true"
            />
          ) : (
            <Users
              className="h-4 w-4 shrink-0 text-[#00629b]"
              aria-hidden="true"
            />
          )}
          <span className="truncate">
            Active Audience:{" "}
            <strong className="text-[#772583]">
              {audience === "attendees" ? "Workshop Attendees" : "Chapter Members"}
            </strong>
            {lockedScopeLabel ? ` · ${lockedScopeLabel}` : ""}
          </span>
        </div>
      </div>
    );
  }

  return (
    <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-white px-3.5 py-2.5">
      <div className="min-w-0 text-xs text-muted-foreground">
        <span className="font-semibold text-[#002855]">Leaderboard Track:</span>{" "}
        {audience === "attendees"
          ? "Publishing workshop attendee leaderboards (independent from chapter members)"
          : "Publishing chapter member leaderboards"}
      </div>
      <div
        className="inline-flex shrink-0 items-center rounded-lg border border-border bg-[#f8f9fb] p-0.5"
        role="group"
        aria-label="Select audience workspace"
      >
        <Link
          href={buildHref("members")}
          aria-current={audience === "members" ? "page" : undefined}
          className={cn(
            "inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors",
            audience === "members"
              ? "bg-[#772583] text-white"
              : "text-foreground/80 hover:bg-[#f5edf7] hover:text-[#5a1b63]"
          )}
        >
          <Users className="h-3.5 w-3.5" aria-hidden="true" />
          Members
        </Link>
        <Link
          href={buildHref("attendees")}
          aria-current={audience === "attendees" ? "page" : undefined}
          className={cn(
            "inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors",
            audience === "attendees"
              ? "bg-[#772583] text-white"
              : "text-foreground/80 hover:bg-[#f5edf7] hover:text-[#5a1b63]"
          )}
        >
          <GraduationCap className="h-3.5 w-3.5" aria-hidden="true" />
          Attendees
        </Link>
      </div>
    </div>
  );
}
