"use client";

import { useState, type ReactNode } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  CalendarDays,
  Menu,
  Trophy,
} from "lucide-react";
import { LogoutButton } from "@/components/auth/logout-button";
import { EmbsMark } from "@/components/brand/embs-mark";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { formatDisplayName, getFullNameTitle } from "@/lib/display-name";
import { MAIN_LEADERBOARDS_URL, MAIN_SITE_URL } from "@/lib/url";

interface EventsShellProps {
  userName: string;
  isMasterAdmin: boolean;
  backPortalHref: string;
  backPortalLabel: string;
  children: ReactNode;
}

export function EventsShell({
  userName,
  isMasterAdmin,
  backPortalHref,
  backPortalLabel,
  children,
}: EventsShellProps) {
  const [mobileOpen, setMobileOpen] = useState(false);

  return (
    <div className="flex min-h-screen flex-col bg-background">
      {/* Locked IEEE EMBS solid #772583 header */}
      <header className="sticky top-0 z-30 border-b border-[#5a1b63] bg-[#772583] text-white">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-3 px-4 sm:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <a
              href={MAIN_SITE_URL}
              className="shrink-0 rounded-md focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white"
            >
              <EmbsMark inverted />
            </a>
            <span
              className="h-5 w-px shrink-0 bg-white/25"
              aria-hidden="true"
            />
            <Link
              href="/events-admin"
              className="inline-flex min-w-0 items-center gap-1.5 rounded-full border border-white/25 bg-white/12 px-2.5 py-1 text-xs font-semibold text-white transition-colors hover:bg-white/20"
            >
              <CalendarDays className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="truncate">Events Workspace</span>
            </Link>
          </div>

          <div className="flex shrink-0 items-center gap-2 sm:gap-3">
            <Link
              href={backPortalHref}
              className="hidden items-center gap-1.5 rounded-md px-2.5 py-1.5 text-sm font-medium text-white/90 transition-colors hover:bg-white/15 hover:text-white md:inline-flex"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              <span>{backPortalLabel}</span>
            </Link>
            <a
              href={MAIN_LEADERBOARDS_URL}
              className="hidden items-center gap-1.5 rounded-md px-2.5 py-1.5 text-sm font-medium text-white/90 transition-colors hover:bg-white/15 hover:text-white lg:inline-flex"
            >
              <Trophy className="h-4 w-4" aria-hidden="true" />
              <span>Leaderboard</span>
            </a>
            <LogoutButton className="hidden border-white/30 bg-white/10 text-white hover:bg-white/20 hover:text-white md:inline-flex" />

            <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
              <SheetTrigger
                render={
                  <Button
                    variant="outline"
                    size="icon"
                    className="h-9 w-9 border-white/30 bg-white/10 text-white hover:bg-white/20 hover:text-white md:hidden"
                    aria-label="Open Events menu"
                  />
                }
              >
                <Menu className="h-5 w-5" aria-hidden="true" />
              </SheetTrigger>
              <SheetContent side="right" className="w-72 overflow-y-auto p-4">
                <SheetHeader className="p-0 text-left">
                  <SheetTitle>
                    <EmbsMark compact />
                  </SheetTitle>
                </SheetHeader>
                <div className="mt-5 border-b border-border pb-4">
                  <p
                    className="font-heading text-sm font-bold text-[#002855]"
                    title={getFullNameTitle(userName)}
                  >
                    {formatDisplayName(userName)}
                  </p>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {isMasterAdmin ? "Master Admin · Global Events" : "Event Staff"}
                  </p>
                </div>
                <div className="mt-4 space-y-1.5">
                  <Link
                    href="/events-admin"
                    onClick={() => setMobileOpen(false)}
                    className="flex min-h-11 items-center gap-2 rounded-md bg-[#f5edf7] px-3 py-2 text-sm font-semibold text-[#5a1b63]"
                  >
                    <CalendarDays className="h-4 w-4" aria-hidden="true" />
                    All Events
                  </Link>
                  <Link
                    href={backPortalHref}
                    onClick={() => setMobileOpen(false)}
                    className="flex min-h-11 items-center gap-2 rounded-md px-3 py-2 text-sm font-medium text-foreground hover:bg-muted"
                  >
                    <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                    {backPortalLabel}
                  </Link>
                  <a
                    href={MAIN_LEADERBOARDS_URL}
                    onClick={() => setMobileOpen(false)}
                    className="flex min-h-11 items-center gap-2 rounded-md px-3 py-2 text-sm font-medium text-[#00629b] hover:bg-[#ebf3f8]"
                  >
                    <Trophy className="h-4 w-4" aria-hidden="true" />
                    Leaderboard
                  </a>
                </div>
                <div className="mt-6 border-t border-border pt-4">
                  <LogoutButton className="h-11 w-full justify-center" />
                </div>
              </SheetContent>
            </Sheet>
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-6 sm:py-8">
        {children}
      </main>
    </div>
  );
}
