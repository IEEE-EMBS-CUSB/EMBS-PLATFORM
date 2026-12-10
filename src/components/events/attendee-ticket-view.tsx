"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  Calendar,
  CheckCircle2,
  Clock,
  ExternalLink,
  Loader2,
  MapPin,
  PlusCircle,
  QrCode,
  Ticket,
  Trash2,
  User,
  Users,
} from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  formatCairoEventDateTime,
  formatCairoSlotTime,
} from "@/lib/events-slots";
import {
  clearStoredEventTicket,
  saveStoredEventTicket,
} from "@/lib/event-ticket-storage";
import { cn } from "@/lib/utils";
import type { AttendeeSelfServiceTicketData } from "@/services/events";

interface AttendeeTicketViewProps {
  data: AttendeeSelfServiceTicketData;
  token: string;
  qrDataUrl: string | null;
}

export function AttendeeTicketView({
  data,
  token,
  qrDataUrl,
}: AttendeeTicketViewProps) {
  const router = useRouter();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [selectedSlots, setSelectedSlots] = useState<Record<string, string>>({});
  const [feedback, setFeedback] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);
  const [rememberedOnDevice, setRememberedOnDevice] = useState(true);

  const { campaign, attendee, bookings, sessions } = data;

  // Automatically save this ticket to localStorage so returning visits show
  // live attendance status and allow booking sessions without entering an ID.
  useEffect(() => {
    if (!rememberedOnDevice) return;
    saveStoredEventTicket({
      slug: campaign.slug,
      registrationId: attendee.id,
      token,
      attendeeName: attendee.name,
      isApproved: attendee.isApproved,
      isConfirmed: attendee.isConfirmed,
      confirmedAt: attendee.confirmedAt,
    });
  }, [
    rememberedOnDevice,
    campaign.slug,
    attendee.id,
    token,
    attendee.name,
    attendee.isApproved,
    attendee.isConfirmed,
    attendee.confirmedAt,
  ]);
  const bookedSessionIds = new Set(bookings.map((b) => b.sessionId));
  const availableSessions = sessions.filter((s) => !bookedSessionIds.has(s.id));

  async function handleSignUp(sessionId: string, requiresSlot: boolean) {
    const chosenSlot = selectedSlots[sessionId] ?? null;
    if (requiresSlot && !chosenSlot) {
      setFeedback({
        type: "error",
        text: "Please select an available time slot first.",
      });
      return;
    }

    setBusyId(`book:${sessionId}`);
    setFeedback(null);
    try {
      const res = await fetch(
        `/api/public/events/${encodeURIComponent(campaign.slug)}/ticket/${encodeURIComponent(attendee.id)}/book`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            token,
            sessionId,
            slotStart: chosenSlot,
          }),
        }
      );
      const body = (await res.json()) as {
        ok?: boolean;
        message?: string;
        error?: string;
      };
      if (!res.ok || !body.ok) {
        setFeedback({
          type: "error",
          text: body.error || "Could not sign up for this session.",
        });
        return;
      }
      setFeedback({
        type: "success",
        text: body.message || "Signed up for session!",
      });
      router.refresh();
    } catch {
      setFeedback({
        type: "error",
        text: "Network error while signing up. Please try again.",
      });
    } finally {
      setBusyId(null);
    }
  }

  async function handleRevoke(bookingId: string, sessionName: string) {
    setBusyId(`revoke:${bookingId}`);
    setFeedback(null);
    try {
      const res = await fetch(
        `/api/public/events/${encodeURIComponent(campaign.slug)}/ticket/${encodeURIComponent(attendee.id)}/bookings/${encodeURIComponent(bookingId)}?t=${encodeURIComponent(token)}`,
        {
          method: "DELETE",
        }
      );
      const body = (await res.json()) as {
        ok?: boolean;
        message?: string;
        error?: string;
      };
      if (!res.ok || !body.ok) {
        setFeedback({
          type: "error",
          text: body.error || `Could not revoke ${sessionName}.`,
        });
        return;
      }
      setFeedback({
        type: "success",
        text: body.message || `Removed your sign-up for ${sessionName}.`,
      });
      router.refresh();
    } catch {
      setFeedback({
        type: "error",
        text: "Network error while revoking booking. Please try again.",
      });
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="space-y-6">
      {/* Attendee Ticket Card (Read-Only Status + QR + Event Date/Location) */}
      <section className="rounded-xl border border-border bg-white p-5 shadow-xs sm:p-6">
        <div className="flex flex-col gap-5 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0 flex-1 space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1 rounded-full bg-[#f5edf7] px-2.5 py-0.5 text-xs font-semibold text-[#5a1b63]">
                <Ticket className="h-3.5 w-3.5" aria-hidden="true" />
                Personal Attendee Ticket
              </span>
              {attendee.isApproved ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-[#78be20]/15 px-2.5 py-0.5 text-xs font-semibold text-[#1e6b0a]">
                  <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                  Approved
                </span>
              ) : (
                <span className="rounded-full bg-[#ffc627]/25 px-2.5 py-0.5 text-xs font-semibold text-[#7a5800]">
                  Pending Approval
                </span>
              )}
              {attendee.isConfirmed && (
                <span className="rounded-full bg-[#00629b]/15 px-2.5 py-0.5 text-xs font-semibold text-[#00629b]">
                  Checked In at Event
                </span>
              )}
              {rememberedOnDevice ? (
                <button
                  type="button"
                  onClick={() => {
                    clearStoredEventTicket(campaign.slug);
                    setRememberedOnDevice(false);
                  }}
                  className="text-[11px] font-medium text-muted-foreground underline-offset-2 hover:text-[#ba0c2f] hover:underline"
                >
                  Saved on this device · Forget
                </button>
              ) : (
                <span className="text-[11px] text-muted-foreground">
                  Not saved on this device
                </span>
              )}
            </div>

            <div className="min-w-0">
              <h2 className="font-heading text-xl font-bold text-[#002855] break-words">
                {attendee.name}
              </h2>
              <p className="text-xs text-muted-foreground break-all">
                {attendee.email}
              </p>
            </div>

            {/* Event Date & Location Details */}
            <div className="rounded-lg border border-border bg-[#f8f9fb] p-3.5 space-y-2 text-xs">
              <p className="text-[11px] font-bold uppercase tracking-wider text-[#5a1b63]">
                Event Date &amp; Venue
              </p>
              {campaign.startsAt ? (
                <p className="flex items-start gap-2 text-[#002855]">
                  <Calendar
                    className="mt-0.5 h-4 w-4 shrink-0 text-[#772583]"
                    aria-hidden="true"
                  />
                  <span>
                    <strong className="font-semibold">
                      {formatCairoEventDateTime(new Date(campaign.startsAt))}
                    </strong>
                    {campaign.endsAt && (
                      <span className="text-muted-foreground">
                        {" "}
                        &ndash; {formatCairoEventDateTime(new Date(campaign.endsAt))}
                      </span>
                    )}
                    <span className="text-muted-foreground"> (Cairo time)</span>
                  </span>
                </p>
              ) : (
                <p className="text-muted-foreground">
                  Event date will be announced soon.
                </p>
              )}

              {campaign.locationName && (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="flex items-start gap-2 text-[#002855]">
                    <MapPin
                      className="mt-0.5 h-4 w-4 shrink-0 text-[#772583]"
                      aria-hidden="true"
                    />
                    <span className="font-medium">{campaign.locationName}</span>
                  </p>
                  {campaign.locationUrl && (
                    <a
                      href={campaign.locationUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className={cn(
                        buttonVariants({ variant: "outline", size: "sm" }),
                        "h-7 gap-1 border-[#00629b]/30 text-xs text-[#00629b] hover:bg-[#00629b]/5"
                      )}
                    >
                      <span>Open Map</span>
                      <ExternalLink className="h-3 w-3" aria-hidden="true" />
                    </a>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Attendee QR Code (shown only once approved) */}
          {attendee.isApproved && qrDataUrl ? (
            <div className="flex shrink-0 flex-col items-center rounded-xl border-2 border-[#772583]/25 bg-white p-3 text-center sm:w-48">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={qrDataUrl}
                alt={`Attendance QR code for ${attendee.name}`}
                className="h-36 w-36 rounded-md"
              />
              <p className="mt-2 flex items-center gap-1 text-[11px] font-semibold text-[#5a1b63]">
                <QrCode className="h-3.5 w-3.5" aria-hidden="true" />
                Gate Check-In QR
              </p>
              <p className="mt-0.5 text-[10px] leading-snug text-muted-foreground">
                Show this QR code to staff at the event entrance &amp; sessions.
              </p>
            </div>
          ) : (
            <div className="rounded-xl border border-[#ffc627]/50 bg-[#fffbeb] p-4 text-xs text-[#7a5800] sm:w-56">
              Your attendance QR code and session booking will unlock once an
              organizer approves your registration.
            </div>
          )}
        </div>
      </section>

      {feedback && (
        <div
          role={feedback.type === "error" ? "alert" : "status"}
          className={cn(
            "flex items-start gap-2 rounded-lg border px-4 py-3 text-sm",
            feedback.type === "error"
              ? "border-[#ba0c2f]/30 bg-[#ba0c2f]/5 text-[#ba0c2f]"
              : "border-[#78be20]/40 bg-[#78be20]/10 text-[#1e6b0a]"
          )}
        >
          {feedback.type === "error" ? (
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          ) : (
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          )}
          <span>{feedback.text}</span>
        </div>
      )}

      {/* My Booked Sessions */}
      {campaign.hasSessions && attendee.isApproved && (
        <section className="rounded-xl border border-border bg-white p-5 shadow-xs sm:p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="font-heading text-base font-bold text-[#002855]">
                My Signed-Up Sessions ({bookings.length}
                {campaign.maxSessionsPerAttendee
                  ? ` / ${campaign.maxSessionsPerAttendee}`
                  : ""}
                )
              </h3>
              <p className="text-xs text-muted-foreground">
                {campaign.isBookingOpen
                  ? "You can revoke a session sign-up below anytime before attending."
                  : "Session changes are currently closed for this event."}
              </p>
            </div>
          </div>

          {bookings.length === 0 ? (
            <div className="rounded-lg border border-dashed border-border bg-[#f8f9fb] p-5 text-center text-xs text-muted-foreground">
              You haven&apos;t signed up for any sessions yet. Pick from the
              available sessions below!
            </div>
          ) : (
            <div className="space-y-3">
              {bookings.map((b) => {
                const isBusy = busyId === `revoke:${b.bookingId}`;
                const canRevoke = campaign.isBookingOpen && !b.confirmedAt;
                return (
                  <div
                    key={b.bookingId}
                    className="flex min-w-0 flex-col gap-3 rounded-lg border border-border bg-[#f8f9fb] p-4 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="rounded-full bg-[#f5edf7] px-2 py-0.5 text-[11px] font-semibold text-[#5a1b63]">
                          {b.category}
                        </span>
                        {b.confirmedAt ? (
                          <span className="rounded-full bg-[#78be20]/15 px-2 py-0.5 text-[11px] font-semibold text-[#1e6b0a]">
                            Attended
                          </span>
                        ) : (
                          <span className="rounded-full bg-[#00629b]/10 px-2 py-0.5 text-[11px] font-semibold text-[#00629b]">
                            Signed Up
                          </span>
                        )}
                      </div>
                      <p className="font-heading text-sm font-bold text-[#002855] break-words">
                        {b.sessionName}
                      </p>
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                        {b.instructorName && (
                          <span className="inline-flex items-center gap-1 font-medium text-[#002855]">
                            <User className="h-3.5 w-3.5 text-[#772583]" aria-hidden="true" />
                            {b.instructorName}
                          </span>
                        )}
                        <span className="inline-flex items-center gap-1">
                          <Calendar className="h-3.5 w-3.5 text-[#772583]" aria-hidden="true" />
                          {formatCairoEventDateTime(new Date(b.date))}
                        </span>
                        {b.slotStart && (
                          <span className="inline-flex items-center gap-1 font-semibold text-[#5a1b63]">
                            <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                            Slot: {formatCairoSlotTime(new Date(b.slotStart))}
                          </span>
                        )}
                        {b.location && (
                          <span className="inline-flex items-center gap-1">
                            <MapPin className="h-3.5 w-3.5 text-[#772583]" aria-hidden="true" />
                            {b.location}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="shrink-0">
                      {canRevoke ? (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={busyId !== null}
                          onClick={() => handleRevoke(b.bookingId, b.sessionName)}
                          className="w-full gap-1.5 border-[#ba0c2f]/30 text-[#ba0c2f] hover:bg-[#ba0c2f]/5 sm:w-auto"
                        >
                          {isBusy ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                          ) : (
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          )}
                          <span>Revoke Sign-Up</span>
                        </Button>
                      ) : b.confirmedAt ? (
                        <span className="text-[11px] font-medium text-muted-foreground">
                          Attendance recorded
                        </span>
                      ) : null}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* Available Sessions to Sign Up For */}
      {campaign.hasSessions && attendee.isApproved && (
        <section className="rounded-xl border border-border bg-white p-5 shadow-xs sm:p-6 space-y-4">
          <div>
            <h3 className="font-heading text-base font-bold text-[#002855]">
              Sign Up for Sessions
            </h3>
            <p className="text-xs text-muted-foreground">
              {campaign.isBookingOpen
                ? "Reserve a seat in any open session below with one tap."
                : "Session booking is currently closed."}
            </p>
          </div>

          {availableSessions.length === 0 ? (
            <p className="rounded-lg border border-dashed border-border bg-[#f8f9fb] p-5 text-center text-xs text-muted-foreground">
              {sessions.length === 0
                ? "No sessions are open for booking right now."
                : "You have signed up for all currently available sessions!"}
            </p>
          ) : (
            <div className="grid gap-4 sm:grid-cols-2">
              {availableSessions.map((session) => {
                const isSlotBased =
                  session.slotDurationMinutes > 0 &&
                  Array.isArray(session.slots) &&
                  session.slots.length > 0;
                const chosenSlot = selectedSlots[session.id] ?? "";
                const isBusy = busyId === `book:${session.id}`;
                const disabled =
                  !campaign.isBookingOpen ||
                  session.isFull ||
                  busyId !== null ||
                  (isSlotBased && !chosenSlot);

                return (
                  <div
                    key={session.id}
                    className="flex min-w-0 flex-col justify-between rounded-lg border border-border bg-white p-4 space-y-3"
                  >
                    <div className="space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="rounded-full bg-[#f5edf7] px-2.5 py-0.5 text-[11px] font-semibold text-[#5a1b63]">
                          {session.category}
                        </span>
                        <span
                          className={cn(
                            "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold",
                            session.isFull
                              ? "bg-[#ba0c2f]/10 text-[#ba0c2f]"
                              : "bg-[#78be20]/15 text-[#1e6b0a]"
                          )}
                        >
                          <Users className="h-3 w-3" aria-hidden="true" />
                          {session.isFull
                            ? "Full"
                            : `${session.remainingSlots} left`}
                        </span>
                      </div>

                      <h4 className="font-heading text-sm font-bold text-[#002855] break-words">
                        {session.name}
                      </h4>

                      <div className="space-y-1 text-xs text-muted-foreground">
                        {session.instructorName && (
                          <p className="flex items-center gap-1.5 font-medium text-[#002855]">
                            <User className="h-3.5 w-3.5 shrink-0 text-[#772583]" aria-hidden="true" />
                            <span>Instructor: {session.instructorName}</span>
                          </p>
                        )}
                        <p className="flex items-center gap-1.5">
                          <Calendar className="h-3.5 w-3.5 shrink-0 text-[#772583]" aria-hidden="true" />
                          <span>{formatCairoEventDateTime(new Date(session.date))}</span>
                        </p>
                        {session.durationMinutes > 0 && (
                          <p className="flex items-center gap-1.5">
                            <Clock className="h-3.5 w-3.5 shrink-0 text-[#772583]" aria-hidden="true" />
                            <span>
                              {session.durationMinutes} min
                              {isSlotBased
                                ? ` · ${session.slotDurationMinutes}-min slots`
                                : ""}
                            </span>
                          </p>
                        )}
                        {session.location && (
                          <p className="flex items-center gap-1.5">
                            <MapPin className="h-3.5 w-3.5 shrink-0 text-[#772583]" aria-hidden="true" />
                            <span>{session.location}</span>
                          </p>
                        )}
                      </div>

                      {session.description && (
                        <p className="text-xs leading-relaxed text-muted-foreground">
                          {session.description}
                        </p>
                      )}

                      {isSlotBased && session.slots && (
                        <div className="pt-1 space-y-1.5">
                          <p className="text-[11px] font-semibold text-[#002855]">
                            Choose a time slot (Cairo time):
                          </p>
                          <div className="flex flex-wrap gap-1.5">
                            {session.slots.map((slot) => {
                              const full = slot.remaining <= 0;
                              const selected = chosenSlot === slot.start;
                              return (
                                <button
                                  key={slot.start}
                                  type="button"
                                  disabled={full || !campaign.isBookingOpen}
                                  onClick={() =>
                                    setSelectedSlots((prev) => ({
                                      ...prev,
                                      [session.id]: slot.start,
                                    }))
                                  }
                                  className={cn(
                                    "rounded-md border px-2 py-1 text-[11px] font-medium transition-colors",
                                    selected
                                      ? "border-[#772583] bg-[#772583] text-white"
                                      : full
                                        ? "cursor-not-allowed border-border bg-muted text-muted-foreground line-through"
                                        : "border-border bg-white text-[#002855] hover:border-[#772583] hover:bg-[#f5edf7]"
                                  )}
                                >
                                  {slot.label}
                                  {!full && (
                                    <span className="ml-1 opacity-75">
                                      ({slot.remaining})
                                    </span>
                                  )}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      )}
                    </div>

                    <div className="pt-2 border-t border-border">
                      <Button
                        type="button"
                        size="sm"
                        disabled={disabled}
                        onClick={() => handleSignUp(session.id, isSlotBased)}
                        className="w-full gap-1.5 bg-[#772583] text-white hover:bg-[#5a1b63]"
                      >
                        {isBusy ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                        ) : (
                          <PlusCircle className="h-3.5 w-3.5" aria-hidden="true" />
                        )}
                        <span>
                          {session.isFull
                            ? "Session Full"
                            : !campaign.isBookingOpen
                              ? "Booking Closed"
                              : isSlotBased && !chosenSlot
                                ? "Select a Time Slot"
                                : "Sign Up"}
                        </span>
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
