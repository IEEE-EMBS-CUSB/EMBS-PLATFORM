"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import {
  AlertCircle,
  Calendar,
  CheckCircle2,
  Clock,
  Loader2,
  MapPin,
  Ticket,
  User,
  Users,
} from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  buildStoredTicketPath,
  clearStoredEventTicket,
} from "@/lib/event-ticket-storage";
import { buildPublicEventPath } from "@/lib/events-routing";
import { formatCairoEventDateTime, type SessionSlotInfo } from "@/lib/events-slots";
import { cn } from "@/lib/utils";
import { useStoredEventTicket } from "./use-stored-event-ticket";

export interface PublicSessionDetail {
  id: string;
  name: string;
  category: string;
  date: string;
  durationMinutes: number;
  description: string | null;
  location?: string | null;
  instructorName?: string | null;
  slotDurationMinutes: number;
  bookingLimit: number;
  remainingSlots: number;
  isFull: boolean;
  slots?: SessionSlotInfo[];
}

interface SessionBookingFormProps {
  slug: string;
  session: PublicSessionDetail;
  isBookingOpen: boolean;
  requiresNationalId: boolean;
  dedicatedEventsHost?: boolean;
  isDraftPreview?: boolean;
}

export function SessionBookingForm({
  slug,
  session,
  isBookingOpen,
  requiresNationalId,
  dedicatedEventsHost = false,
  isDraftPreview = false,
}: SessionBookingFormProps) {
  const savedTicket = useStoredEventTicket(slug);
  const [useManualId, setUseManualId] = useState(false);
  const [identifier, setIdentifier] = useState("");
  const [selectedSlot, setSelectedSlot] = useState<string>("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const usingSavedTicket = Boolean(savedTicket && !useManualId);
  const isSlotBased = session.slotDurationMinutes > 0;
  const sessionDate = new Date(session.date);

  if (successMsg) {
    return (
      <div className="rounded-xl border border-[#78be20]/40 bg-white p-6 text-center shadow-xs sm:p-8">
        <CheckCircle2
          className="mx-auto h-12 w-12 text-[#1e6b0a]"
          aria-hidden="true"
        />
        <h2 className="mt-3 font-heading text-xl font-bold text-[#002855]">
          Seat Confirmed!
        </h2>
        <p className="mx-auto mt-2 max-w-md text-sm text-muted-foreground">
          {successMsg}
        </p>
        <div className="mt-6 flex flex-wrap items-center justify-center gap-2.5">
          {savedTicket && (
            <Link
              href={buildStoredTicketPath(savedTicket, {
                dedicatedHost: dedicatedEventsHost,
              })}
              className={cn(
                buttonVariants(),
                "bg-[#772583] text-white hover:bg-[#5a1b63]"
              )}
            >
              View My Ticket &amp; Sessions
            </Link>
          )}
          <Link
            href={buildPublicEventPath(slug, "sessions", {
              dedicatedHost: dedicatedEventsHost,
              preview: isDraftPreview,
            })}
            className={cn(
              buttonVariants({ variant: "outline" }),
              "border-[#772583] text-[#772583] hover:bg-[#f5edf7]"
            )}
          >
            Browse Other Sessions
          </Link>
        </div>
      </div>
    );
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);

    if (isSlotBased && !selectedSlot) {
      setError("Please select an available time slot.");
      return;
    }

    setSubmitting(true);
    try {
      const res = usingSavedTicket && savedTicket
        ? await fetch(
            `/api/public/events/${encodeURIComponent(slug)}/ticket/${encodeURIComponent(savedTicket.registrationId)}/book`,
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                token: savedTicket.token,
                sessionId: session.id,
                slotStart: isSlotBased ? selectedSlot : null,
              }),
            }
          )
        : await fetch(`/api/public/events/${encodeURIComponent(slug)}/book`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              sessionId: session.id,
              identifier: identifier.trim(),
              slotStart: isSlotBased ? selectedSlot : null,
            }),
          });

      const data = (await res.json()) as {
        ok?: boolean;
        message?: string;
        error?: string;
      };

      if (!res.ok || !data.ok) {
        if (usingSavedTicket && (res.status === 403 || res.status === 404)) {
          clearStoredEventTicket(slug);
          setUseManualId(true);
        }
        setError(data.error || "Unable to complete booking.");
        return;
      }

      setSuccessMsg(data.message || "Booking confirmed!");
    } catch {
      setError("Network error while booking. Please try again.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-5 rounded-xl border border-border bg-white p-5 shadow-xs sm:p-7">
      <div className="space-y-2 border-b border-border pb-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="rounded-full bg-[#f5edf7] px-2.5 py-0.5 text-xs font-semibold text-[#5a1b63]">
            {session.category}
          </span>
          <span
            className={cn(
              "inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold",
              session.isFull
                ? "bg-[#ba0c2f]/10 text-[#ba0c2f]"
                : "bg-[#78be20]/15 text-[#1e6b0a]"
            )}
          >
            <Users className="h-3.5 w-3.5" aria-hidden="true" />
            {session.isFull
              ? "Full"
              : `${session.remainingSlots} of ${session.bookingLimit} seats left`}
          </span>
        </div>

        <h2 className="font-heading text-xl font-bold text-[#002855]">
          {session.name}
        </h2>

        <div className="flex flex-wrap gap-4 text-xs text-muted-foreground">
          {session.instructorName && (
            <span className="inline-flex items-center gap-1.5 font-semibold text-[#002855]">
              <User className="h-3.5 w-3.5 text-[#772583]" aria-hidden="true" />
              Instructor: {session.instructorName}
            </span>
          )}
          <span className="inline-flex items-center gap-1.5">
            <Calendar className="h-3.5 w-3.5 text-[#772583]" aria-hidden="true" />
            {formatCairoEventDateTime(sessionDate)} (Cairo)
          </span>
          {session.durationMinutes > 0 && (
            <span className="inline-flex items-center gap-1.5">
              <Clock className="h-3.5 w-3.5 text-[#772583]" aria-hidden="true" />
              {session.durationMinutes} min
              {isSlotBased ? ` (${session.slotDurationMinutes}-min slots)` : ""}
            </span>
          )}
          {session.location && (
            <span className="inline-flex items-center gap-1.5">
              <MapPin className="h-3.5 w-3.5 text-[#772583]" aria-hidden="true" />
              {session.location}
            </span>
          )}
        </div>

        {session.description && (
          <p className="pt-1 text-sm leading-relaxed text-muted-foreground">
            {session.description}
          </p>
        )}
      </div>

      {!isBookingOpen ? (
        <div className="rounded-lg border border-border bg-[#f8f9fb] p-4 text-center text-sm text-muted-foreground">
          Session booking is currently closed for this event.
        </div>
      ) : session.isFull ? (
        <div className="rounded-lg border border-[#ba0c2f]/25 bg-[#ba0c2f]/10 p-4 text-center text-sm font-medium text-[#ba0c2f]">
          All seats for this session have been booked.
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="space-y-5">
          {error && (
            <div
              role="alert"
              className="flex items-start gap-2.5 rounded-lg border border-[#ba0c2f]/30 bg-[#ba0c2f]/10 p-3.5 text-sm font-medium text-[#ba0c2f]"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{error}</span>
            </div>
          )}

          {isSlotBased && session.slots && (
            <div className="space-y-2">
              <Label>Choose Your Time Slot (Cairo Time) *</Label>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-4">
                {session.slots.map((slot) => {
                  const full = slot.remaining <= 0;
                  const active = selectedSlot === slot.start;
                  return (
                    <button
                      key={slot.start}
                      type="button"
                      disabled={full}
                      onClick={() => setSelectedSlot(slot.start)}
                      className={cn(
                        "flex flex-col items-center justify-center rounded-lg border px-2 py-2.5 text-center transition-colors",
                        full
                          ? "cursor-not-allowed border-border bg-muted/60 text-muted-foreground line-through opacity-60"
                          : active
                            ? "border-[#772583] bg-[#772583] text-white"
                            : "border-border bg-white text-[#002855] hover:border-[#772583] hover:bg-[#f5edf7]"
                      )}
                    >
                      <span className="text-xs font-bold">{slot.label}</span>
                      <span
                        className={cn(
                          "mt-0.5 text-[11px]",
                          active ? "text-white/85" : "text-muted-foreground"
                        )}
                      >
                        {full ? "Full" : `${slot.remaining} left`}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {usingSavedTicket && savedTicket ? (
            <div className="flex flex-col gap-2 rounded-lg border border-[#772583]/30 bg-[#f5edf7]/50 p-3.5 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <p className="flex items-center gap-1.5 text-sm font-semibold text-[#5a1b63]">
                  <Ticket className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span className="truncate">
                    Booking as {savedTicket.attendeeName}
                  </span>
                </p>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  Using your saved ticket on this device — no{" "}
                  {requiresNationalId ? "National ID" : "email"} needed.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setUseManualId(true)}
                className="shrink-0 text-left text-xs font-semibold text-[#00629b] hover:underline sm:text-right"
              >
                Book for someone else
              </button>
            </div>
          ) : (
            <div className="min-w-0 space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Label htmlFor="book-identifier">
                  {requiresNationalId
                    ? "Registered 14-Digit National ID *"
                    : "Registered Email Address *"}
                </Label>
                {savedTicket && (
                  <button
                    type="button"
                    onClick={() => setUseManualId(false)}
                    className="text-xs font-semibold text-[#772583] hover:underline"
                  >
                    Use saved ticket ({savedTicket.attendeeName})
                  </button>
                )}
              </div>
              <Input
                id="book-identifier"
                required
                type={requiresNationalId ? "text" : "email"}
                inputMode={requiresNationalId ? "numeric" : "email"}
                maxLength={requiresNationalId ? 14 : undefined}
                value={identifier}
                onChange={(e) =>
                  setIdentifier(
                    requiresNationalId
                      ? e.target.value.replace(/\D/g, "")
                      : e.target.value
                  )
                }
                placeholder={
                  requiresNationalId
                    ? "Enter your 14-digit National ID"
                    : "Enter the email you registered with"
                }
              />
              <p className="text-xs text-muted-foreground">
                Only approved registrants for this event can reserve a seat.
              </p>
            </div>
          )}

          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-between">
            <Link
              href={buildPublicEventPath(slug, "sessions", {
                dedicatedHost: dedicatedEventsHost,
                preview: isDraftPreview,
              })}
              className="text-center text-xs font-semibold text-[#00629b] hover:underline sm:text-left"
            >
              &larr; View all sessions
            </Link>
            <Button
              type="submit"
              disabled={submitting}
              className="h-11 bg-[#772583] px-6 font-semibold text-white hover:bg-[#5a1b63]"
            >
              {submitting ? (
                <>
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />
                  Booking...
                </>
              ) : (
                "Confirm Booking"
              )}
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}
