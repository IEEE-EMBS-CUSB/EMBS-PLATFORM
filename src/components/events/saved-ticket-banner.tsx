"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowRight, CheckCircle2, Clock, Ticket, X } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import {
  buildStoredTicketPath,
  clearStoredEventTicket,
  saveStoredEventTicket,
} from "@/lib/event-ticket-storage";
import { formatCairoEventDateTime } from "@/lib/events-slots";
import { cn } from "@/lib/utils";
import { useStoredEventTicket } from "./use-stored-event-ticket";

interface LiveTicketStatus {
  registrationId: string;
  name: string;
  isApproved: boolean;
  isConfirmed: boolean;
  confirmedAt: string | null;
  bookingsCount: number;
}

export function SavedTicketNavTab({
  slug,
  isActive,
  dedicatedEventsHost,
}: {
  slug: string;
  isActive: boolean;
  dedicatedEventsHost?: boolean;
}) {
  const stored = useStoredEventTicket(slug);

  if (isActive) {
    return (
      <span className="rounded-md bg-[#772583] px-3 py-1.5 text-xs font-semibold text-white">
        My Ticket
      </span>
    );
  }

  if (!stored) return null;

  return (
    <Link
      href={buildStoredTicketPath(stored, {
        dedicatedHost: dedicatedEventsHost,
      })}
      className="rounded-md border border-border bg-white px-3 py-1.5 text-xs font-semibold text-[#002855] transition-colors hover:bg-[#f5edf7]"
    >
      My Ticket
    </Link>
  );
}

export function SavedTicketBanner({
  slug,
  dedicatedEventsHost,
}: {
  slug: string;
  dedicatedEventsHost?: boolean;
}) {
  const stored = useStoredEventTicket(slug);
  const [live, setLive] = useState<LiveTicketStatus | null>(null);

  const storedRegId = stored?.registrationId ?? null;
  const storedToken = stored?.token ?? null;
  const storedName = stored?.attendeeName ?? "";
  const storedApproved = stored?.isApproved ?? false;
  const storedConfirmed = stored?.isConfirmed ?? false;
  const storedConfirmedAt = stored?.confirmedAt ?? null;

  useEffect(() => {
    if (!storedRegId || !storedToken) return;
    let cancelled = false;

    fetch(
      `/api/public/events/${encodeURIComponent(slug)}/ticket/${encodeURIComponent(storedRegId)}?t=${encodeURIComponent(storedToken)}`,
      { cache: "no-store" }
    )
      .then(async (res) => {
        if (cancelled) return;
        if (res.status === 403 || res.status === 404) {
          clearStoredEventTicket(slug);
          setLive(null);
          return;
        }
        if (!res.ok) return;
        const data = (await res.json()) as {
          ok?: boolean;
          attendee?: {
            id: string;
            name: string;
            isApproved: boolean;
            isConfirmed: boolean;
            confirmedAt: string | null;
          };
          bookingsCount?: number;
        };
        if (cancelled || !data.ok || !data.attendee) return;
        const att = data.attendee;
        setLive({
          registrationId: att.id,
          name: att.name,
          isApproved: att.isApproved,
          isConfirmed: att.isConfirmed,
          confirmedAt: att.confirmedAt,
          bookingsCount: data.bookingsCount ?? 0,
        });
        if (
          att.name !== storedName ||
          att.isApproved !== storedApproved ||
          att.isConfirmed !== storedConfirmed ||
          att.confirmedAt !== storedConfirmedAt
        ) {
          saveStoredEventTicket({
            slug,
            registrationId: storedRegId,
            token: storedToken,
            attendeeName: att.name,
            isApproved: att.isApproved,
            isConfirmed: att.isConfirmed,
            confirmedAt: att.confirmedAt,
          });
        }
      })
      .catch(() => {
        // Offline / transient network error — keep showing cached status
      });

    return () => {
      cancelled = true;
    };
  }, [
    slug,
    storedRegId,
    storedToken,
    storedName,
    storedApproved,
    storedConfirmed,
    storedConfirmedAt,
  ]);

  if (!stored) return null;

  const activeLive =
    live && live.registrationId === stored.registrationId ? live : null;
  const displayName = activeLive?.name ?? stored.attendeeName;
  const isApproved = activeLive?.isApproved ?? stored.isApproved;
  const isConfirmed = activeLive?.isConfirmed ?? stored.isConfirmed;
  const confirmedAt = activeLive?.confirmedAt ?? stored.confirmedAt ?? null;
  const bookingsCount = activeLive?.bookingsCount ?? null;
  const ticketPath = buildStoredTicketPath(stored, {
    dedicatedHost: dedicatedEventsHost,
  });

  return (
    <div
      role="region"
      aria-label="Your saved event ticket"
      className="flex min-w-0 flex-col gap-3 rounded-xl border border-[#772583]/30 bg-[#f5edf7]/60 p-4 shadow-xs sm:flex-row sm:items-center sm:justify-between"
    >
      <div className="min-w-0 space-y-1.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="inline-flex items-center gap-1 text-xs font-bold text-[#5a1b63]">
            <Ticket className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            Welcome back, {displayName}
          </span>
          {isApproved ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-[#78be20]/15 px-2 py-0.5 text-[11px] font-semibold text-[#1e6b0a]">
              <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
              Approved
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 rounded-full bg-[#ffc627]/30 px-2 py-0.5 text-[11px] font-semibold text-[#7a5800]">
              <Clock className="h-3 w-3" aria-hidden="true" />
              Pending Approval
            </span>
          )}
          {isConfirmed ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-[#00629b]/15 px-2 py-0.5 text-[11px] font-semibold text-[#00629b]">
              Checked In
              {confirmedAt
                ? ` · ${formatCairoEventDateTime(new Date(confirmedAt))}`
                : ""}
            </span>
          ) : isApproved ? (
            <span className="rounded-full bg-white/80 px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
              Not Checked In Yet
            </span>
          ) : null}
          {bookingsCount !== null && bookingsCount > 0 && (
            <span className="rounded-full bg-white/80 px-2 py-0.5 text-[11px] font-semibold text-[#002855]">
              {bookingsCount} {bookingsCount === 1 ? "session" : "sessions"} booked
            </span>
          )}
        </div>
        <p className="text-xs text-muted-foreground">
          Your ticket is saved on this device — you can open your QR code or book
          sessions directly without re-entering your ID.
        </p>
      </div>

      <div className="flex shrink-0 items-center gap-2">
        <Link
          href={ticketPath}
          className={cn(
            buttonVariants({ size: "sm" }),
            "gap-1.5 bg-[#772583] text-xs font-semibold text-white hover:bg-[#5a1b63]"
          )}
        >
          <span>My Ticket &amp; QR</span>
          <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
        </Link>
        <button
          type="button"
          onClick={() => clearStoredEventTicket(slug)}
          title="Forget saved ticket on this device"
          aria-label="Forget saved ticket on this device"
          className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-border bg-white text-muted-foreground hover:bg-muted hover:text-foreground"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
