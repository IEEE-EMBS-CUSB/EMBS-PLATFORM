"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  ArrowLeft,
  Calendar,
  CheckCircle2,
  Clock,
  ExternalLink,
  Loader2,
  MapPin,
  QrCode,
  RotateCcw,
  Ticket,
  Utensils,
} from "lucide-react";
import {
  confirmBookingAttendanceAction,
  confirmRegistrationArrivalAction,
  resetBookingAttendanceAction,
  resetRegistrationArrivalAction,
  setRegistrationCateringAction,
} from "@/app/events-admin/actions";
import { Button } from "@/components/ui/button";
import {
  formatCairoEventDateTime,
  formatCairoSlotTime,
} from "@/lib/events-slots";
import { formatDisplayDateTime } from "@/lib/format";
import { formatPhoneDisplay } from "@/lib/phone";
import { cn } from "@/lib/utils";

interface AttendeeQrBooking {
  bookingId: string;
  sessionId: string;
  sessionName: string;
  category: string;
  date: string;
  location?: string | null;
  durationMinutes: number;
  slotDurationMinutes: number;
  slotStart: string | null;
  confirmedAt: string | null;
}

interface AttendeeQrCheckInViewProps {
  campaignSlug: string;
  campaignTitle: string;
  campaignLocationName?: string | null;
  hasCatering: boolean;
  canCheckIn: boolean;
  canManageCatering: boolean;
  autoScanBanner?: "checked_in_now" | "already_checked_in" | "not_approved" | null;
  attendee: {
    id: string;
    name: string;
    email: string;
    phone: string;
    nationalId: string | null;
    isMale: boolean;
    university: string;
    faculty: string;
    major: string;
    nationalIdImg: string | null;
    paymentImg: string | null;
    isApproved: boolean;
    approvedAt: string | null;
    ticketPath?: string | null;
    isConfirmed: boolean;
    confirmedAt: string | null;
    isCateringReceived: boolean;
    cateringReceivedAt: string | null;
    bookings: AttendeeQrBooking[];
  };
}

export function AttendeeQrCheckInView({
  campaignSlug,
  campaignTitle,
  campaignLocationName,
  hasCatering,
  canCheckIn,
  canManageCatering,
  autoScanBanner = null,
  attendee,
}: AttendeeQrCheckInViewProps) {
  const router = useRouter();
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{
    type: "ok" | "err";
    text: string;
  } | null>(null);

  async function run(
    key: string,
    fn: () => Promise<{ ok: boolean; error?: string }>,
    okMsg: string
  ) {
    setBusyKey(key);
    setFeedback(null);
    try {
      const res = await fn();
      if (!res.ok) {
        setFeedback({ type: "err", text: res.error || "Action failed." });
        return;
      }
      setFeedback({ type: "ok", text: okMsg });
      router.refresh();
    } finally {
      setBusyKey(null);
    }
  }

  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Link
          href={`/events-admin/${encodeURIComponent(campaignSlug)}`}
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#00629b] hover:underline"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          Back to {campaignTitle}
        </Link>
        <div className="flex flex-wrap items-center gap-2">
          {attendee.ticketPath && (
            <Link
              href={attendee.ticketPath}
              className="inline-flex items-center gap-1 rounded-full border border-[#772583]/35 bg-white px-2.5 py-0.5 text-[11px] font-semibold text-[#772583] hover:bg-[#f5edf7]"
            >
              <Ticket className="h-3 w-3" aria-hidden="true" />
              View as Attendee
            </Link>
          )}
          <span className="inline-flex items-center gap-1 rounded-full bg-[#f5edf7] px-2.5 py-0.5 text-[11px] font-bold text-[#5a1b63]">
            <QrCode className="h-3.5 w-3.5" aria-hidden="true" />
            Staff Gate Check-In (Staff Only)
          </span>
        </div>
      </div>

      {/* Auto Check-In Status Banner (triggered when opening via ?scan=1 QR code) */}
      {autoScanBanner === "checked_in_now" && (
        <div
          role="status"
          className="flex items-center gap-2.5 rounded-xl border border-[#78be20]/50 bg-[#78be20]/15 px-4 py-3 text-sm font-bold text-[#1e6b0a]"
        >
          <CheckCircle2 className="h-5 w-5 shrink-0" aria-hidden="true" />
          <span>Auto Checked In via QR Scan! Welcome {attendee.name}.</span>
        </div>
      )}
      {autoScanBanner === "already_checked_in" && (
        <div
          role="status"
          className="flex items-center gap-2.5 rounded-xl border border-[#00629b]/35 bg-[#ebf3f8] px-4 py-3 text-sm font-semibold text-[#00629b]"
        >
          <CheckCircle2 className="h-5 w-5 shrink-0" aria-hidden="true" />
          <span>
            Already checked in
            {attendee.confirmedAt
              ? ` at ${formatDisplayDateTime(attendee.confirmedAt)}`
              : ""}
            .
          </span>
        </div>
      )}
      {autoScanBanner === "not_approved" && (
        <div
          role="alert"
          className="flex items-center gap-2.5 rounded-xl border border-[#ba0c2f]/35 bg-[#ba0c2f]/10 px-4 py-3 text-sm font-bold text-[#ba0c2f]"
        >
          <AlertTriangle className="h-5 w-5 shrink-0" aria-hidden="true" />
          <span>
            Registration is still Pending Approval — arrival was NOT auto-checked in.
          </span>
        </div>
      )}

      {feedback && (
        <div
          role="status"
          className={cn(
            "rounded-lg border px-4 py-2.5 text-sm font-medium",
            feedback.type === "ok"
              ? "border-[#78be20]/40 bg-[#78be20]/10 text-[#1e6b0a]"
              : "border-[#ba0c2f]/30 bg-[#ba0c2f]/10 text-[#ba0c2f]"
          )}
        >
          {feedback.text}
        </div>
      )}

      {/* Main Attendee Profile & One-Tap Controls */}
      <div className="space-y-4 rounded-xl border border-border bg-white p-5 shadow-xs">
        <div className="space-y-2">
          <div className="flex flex-wrap gap-1.5">
            <span
              className={cn(
                "rounded-full px-2.5 py-0.5 text-xs font-bold",
                attendee.isApproved
                  ? "bg-[#78be20]/15 text-[#1e6b0a]"
                  : "bg-amber-100 text-amber-800"
              )}
            >
              {attendee.isApproved ? "Approved" : "Pending Approval"}
            </span>
            <span
              className={cn(
                "rounded-full px-2.5 py-0.5 text-xs font-bold",
                attendee.isConfirmed
                  ? "bg-[#ebf3f8] text-[#00629b]"
                  : "bg-slate-100 text-slate-600"
              )}
            >
              {attendee.isConfirmed ? "Arrived ✓" : "Not Checked In"}
            </span>
            {hasCatering && (
              <span
                className={cn(
                  "rounded-full px-2.5 py-0.5 text-xs font-bold",
                  attendee.isCateringReceived
                    ? "bg-[#f5edf7] text-[#5a1b63]"
                    : "bg-slate-100 text-slate-600"
                )}
              >
                {attendee.isCateringReceived ? "Catering Received ✓" : "No Catering Yet"}
              </span>
            )}
          </div>

          <h1 className="font-heading text-2xl font-bold text-[#002855]">
            {attendee.name}
          </h1>
          <p className="text-sm text-muted-foreground">
            {attendee.email} · {formatPhoneDisplay(attendee.phone)}
          </p>
          {campaignLocationName && (
            <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <MapPin className="h-3.5 w-3.5 text-[#772583]" aria-hidden="true" />
              <span>{campaignLocationName}</span>
            </p>
          )}
        </div>

        {/* One-Tap Mobile Action Buttons (with Reset / Undo) */}
        <div className="grid gap-2.5 sm:grid-cols-2">
          {canCheckIn &&
            (attendee.isConfirmed ? (
              <Button
                type="button"
                variant="outline"
                disabled={busyKey === "arrival"}
                onClick={() =>
                  run(
                    "arrival",
                    () =>
                      resetRegistrationArrivalAction(campaignSlug, attendee.id),
                    "Arrival check-in reset."
                  )
                }
                className="h-12 w-full gap-2 border-border text-sm font-bold text-[#002855]"
              >
                {busyKey === "arrival" ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <RotateCcw className="h-4 w-4" />
                )}
                Reset Check-In
              </Button>
            ) : (
              <Button
                type="button"
                disabled={busyKey === "arrival"}
                onClick={() =>
                  run(
                    "arrival",
                    () =>
                      confirmRegistrationArrivalAction(
                        campaignSlug,
                        attendee.id
                      ),
                    "Arrival confirmed!"
                  )
                }
                className="h-12 w-full gap-2 bg-[#772583] text-sm font-bold text-white hover:bg-[#5a1b63]"
              >
                {busyKey === "arrival" ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <CheckCircle2 className="h-5 w-5" />
                )}
                Confirm Arrival
              </Button>
            ))}

          {hasCatering && canManageCatering && (
            <Button
              type="button"
              variant={attendee.isCateringReceived ? "outline" : "default"}
              disabled={busyKey === "catering"}
              onClick={() =>
                run(
                  "catering",
                  () =>
                    setRegistrationCateringAction(
                      campaignSlug,
                      attendee.id,
                      !attendee.isCateringReceived
                    ),
                  attendee.isCateringReceived
                    ? "Catering status reset."
                    : "Catering marked as received!"
                )
              }
              className={cn(
                "h-12 w-full gap-2 text-sm font-bold",
                !attendee.isCateringReceived &&
                  "bg-[#00629b] text-white hover:bg-[#004e7c]"
              )}
            >
              {busyKey === "catering" ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Utensils className="h-5 w-5" />
              )}
              {attendee.isCateringReceived
                ? "Reset Catering"
                : "Mark Catering Received"}
            </Button>
          )}
        </div>

        {/* Details Grid */}
        <div className="grid gap-2 rounded-lg bg-[#f8f9fb] p-3.5 text-xs sm:grid-cols-2">
          <p><strong>University:</strong> {attendee.university}</p>
          <p><strong>Faculty:</strong> {attendee.faculty}</p>
          <p><strong>Major:</strong> {attendee.major}</p>
          <p><strong>Gender:</strong> {attendee.isMale ? "Male" : "Female"}</p>
          {attendee.nationalId && (
            <p className="sm:col-span-2">
              <strong>National ID:</strong> <code>{attendee.nationalId}</code>
            </p>
          )}
        </div>

        {(attendee.nationalIdImg || attendee.paymentImg) && (
          <div className="flex flex-wrap gap-2">
            {attendee.nationalIdImg && (
              <a
                href={attendee.nationalIdImg}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 rounded-md border border-[#772583]/40 px-2.5 py-1 text-xs font-semibold text-[#772583] hover:bg-[#f5edf7]"
              >
                National ID Photo <ExternalLink className="h-3 w-3" />
              </a>
            )}
            {attendee.paymentImg && (
              <a
                href={attendee.paymentImg}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 rounded-md border border-[#00629b]/40 px-2.5 py-1 text-xs font-semibold text-[#00629b] hover:bg-[#ebf3f8]"
              >
                Payment Receipt <ExternalLink className="h-3 w-3" />
              </a>
            )}
          </div>
        )}
      </div>

      {/* Booked Sessions List */}
      <div className="space-y-3 rounded-xl border border-border bg-white p-5 shadow-xs">
        <h2 className="font-heading text-base font-bold text-[#002855]">
          Booked Sessions ({attendee.bookings.length})
        </h2>

        {attendee.bookings.length === 0 ? (
          <p className="py-4 text-center text-sm text-muted-foreground">
            This attendee has not booked any sessions.
          </p>
        ) : (
          <div className="divide-y divide-border rounded-lg border border-border">
            {attendee.bookings.map((b) => {
              const attended = b.confirmedAt !== null;
              const isBusy = busyKey === b.bookingId;
              return (
                <div
                  key={b.bookingId}
                  className="flex flex-col gap-3 p-3.5 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="rounded bg-[#f5edf7] px-2 py-0.5 text-[11px] font-semibold text-[#5a1b63]">
                        {b.category}
                      </span>
                      <p className="font-semibold text-[#002855]">
                        {b.sessionName}
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-3 text-xs text-muted-foreground">
                      <span className="inline-flex items-center gap-1">
                        <Calendar className="h-3.5 w-3.5 text-[#772583]" />
                        {formatCairoEventDateTime(new Date(b.date))}
                      </span>
                      {b.location && (
                        <span className="inline-flex items-center gap-1">
                          <MapPin className="h-3.5 w-3.5 text-[#772583]" />
                          {b.location}
                        </span>
                      )}
                      {b.slotStart && (
                        <span className="inline-flex items-center gap-1 font-bold text-[#5a1b63]">
                          <Clock className="h-3.5 w-3.5" />
                          Slot: {formatCairoSlotTime(new Date(b.slotStart))}
                        </span>
                      )}
                    </div>
                  </div>

                  {canCheckIn &&
                    (attended ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={isBusy}
                        onClick={() =>
                          run(
                            b.bookingId,
                            () =>
                              resetBookingAttendanceAction(
                                campaignSlug,
                                b.bookingId,
                                attendee.id
                              ),
                            `Reset attendance for ${b.sessionName}.`
                          )
                        }
                        className="h-10 shrink-0 gap-1.5 px-3 text-xs font-semibold text-muted-foreground"
                      >
                        {isBusy ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : (
                          <>
                            <RotateCcw className="h-3.5 w-3.5" />
                            Reset
                          </>
                        )}
                      </Button>
                    ) : (
                      <Button
                        type="button"
                        size="sm"
                        disabled={isBusy}
                        onClick={() =>
                          run(
                            b.bookingId,
                            () =>
                              confirmBookingAttendanceAction(
                                campaignSlug,
                                b.bookingId,
                                attendee.id
                              ),
                            `Confirmed attendance for ${b.sessionName}.`
                          )
                        }
                        className="h-10 shrink-0 bg-[#772583] px-4 text-xs font-bold text-white hover:bg-[#5a1b63]"
                      >
                        {isBusy ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : (
                          "Confirm Attendance"
                        )}
                      </Button>
                    ))}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
