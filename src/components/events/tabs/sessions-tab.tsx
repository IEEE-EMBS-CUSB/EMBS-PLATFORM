"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import {
  CheckCircle2,
  Clock,
  Loader2,
  MapPin,
  RotateCcw,
  Search,
  Trash2,
  User,
  Users,
} from "lucide-react";
import {
  cancelBookingAction,
  confirmBookingAttendanceAction,
  resetBookingAttendanceAction,
} from "@/app/events-admin/actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SearchableSelect } from "@/components/ui/searchable-select";
import {
  formatCairoEventDateTime,
  formatCairoSlotTime,
} from "@/lib/events-slots";
import { formatPhoneDisplay } from "@/lib/phone";
import { cn } from "@/lib/utils";
import type {
  AdminCampaignViewData,
  AdminPermissionsFlags,
  AdminSessionRow,
} from "./types";

interface SessionsTabProps {
  campaign: AdminCampaignViewData;
  sessions: AdminSessionRow[];
  permissions: AdminPermissionsFlags;
}

export function SessionsTab({
  campaign,
  sessions,
  permissions,
}: SessionsTabProps) {
  const router = useRouter();
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [selectedSessionId, setSelectedSessionId] = useState<string>(
    sessions[0]?.id ?? ""
  );
  const [selectedSlotFilter, setSelectedSlotFilter] = useState<string>("all");
  const [search, setSearch] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{
    type: "ok" | "err";
    text: string;
  } | null>(null);

  const categories = Array.from(new Set(sessions.map((s) => s.category)));
  const visibleSessions =
    categoryFilter === "all"
      ? sessions
      : sessions.filter((s) => s.category === categoryFilter);

  const activeSession =
    visibleSessions.find((s) => s.id === selectedSessionId) ??
    visibleSessions[0] ??
    null;

  const filteredBookings = (activeSession?.bookings ?? []).filter((b) => {
    if (
      activeSession?.slotDurationMinutes &&
      selectedSlotFilter !== "all" &&
      b.slotStart !== selectedSlotFilter
    ) {
      return false;
    }
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      b.name.toLowerCase().includes(q) ||
      b.phone.toLowerCase().includes(q) ||
      b.email.toLowerCase().includes(q)
    );
  });

  async function handleConfirm(bookingId: string, name: string) {
    setBusyId(bookingId);
    setFeedback(null);
    try {
      const res = await confirmBookingAttendanceAction(campaign.slug, bookingId);
      if (!res.ok) {
        setFeedback({ type: "err", text: res.error || "Failed to confirm." });
        return;
      }
      setFeedback({ type: "ok", text: `Confirmed attendance for ${name}.` });
      router.refresh();
    } finally {
      setBusyId(null);
    }
  }

  async function handleResetAttendance(bookingId: string, name: string) {
    setBusyId(bookingId);
    setFeedback(null);
    try {
      const res = await resetBookingAttendanceAction(campaign.slug, bookingId);
      if (!res.ok) {
        setFeedback({ type: "err", text: res.error || "Failed to reset check-in." });
        return;
      }
      setFeedback({ type: "ok", text: `Reset session attendance for ${name}.` });
      router.refresh();
    } finally {
      setBusyId(null);
    }
  }

  async function handleCancel(bookingId: string, name: string) {
    if (!window.confirm(`Cancel booking for ${name} and free up their seat?`)) {
      return;
    }
    setBusyId(bookingId);
    setFeedback(null);
    try {
      const res = await cancelBookingAction(campaign.slug, bookingId);
      if (!res.ok) {
        setFeedback({ type: "err", text: res.error || "Failed to cancel booking." });
        return;
      }
      setFeedback({ type: "ok", text: `Cancelled booking for ${name}.` });
      router.refresh();
    } finally {
      setBusyId(null);
    }
  }

  if (sessions.length === 0) {
    return (
      <div className="rounded-xl border border-border bg-white p-8 text-center text-sm text-muted-foreground">
        No sessions have been created for this campaign yet. Add sessions in the
        <strong> Settings &amp; Sessions</strong> tab.
      </div>
    );
  }

  const isSlotBased = (activeSession?.slotDurationMinutes ?? 0) > 0;

  return (
    <div className="space-y-4">
      {/* Category & Session Selectors */}
      <div className="flex flex-col gap-3 rounded-xl border border-border bg-white p-4 sm:flex-row sm:items-center">
        {categories.length > 1 && (
          <div className="min-w-0 sm:w-48">
            <SearchableSelect
              ariaLabel="Filter by session category"
              value={categoryFilter}
              clearValue="all"
              onChange={(nextCategory) => {
                const resolved = nextCategory || "all";
                setCategoryFilter(resolved);
                setSelectedSlotFilter("all");
                const first =
                  resolved === "all"
                    ? sessions[0]
                    : sessions.find((s) => s.category === resolved);
                if (first) setSelectedSessionId(first.id);
              }}
              placeholder="All Categories"
              options={[
                { value: "all", label: "All Categories" },
                ...categories.map((cat) => ({ value: cat, label: cat })),
              ]}
            />
          </div>
        )}

        <div className="min-w-0 sm:flex-1">
          <SearchableSelect
            ariaLabel="Select session"
            value={activeSession?.id ?? ""}
            allowClear={false}
            onChange={(nextId) => {
              if (!nextId) return;
              setSelectedSessionId(nextId);
              setSelectedSlotFilter("all");
            }}
            placeholder="Search session..."
            options={visibleSessions.map((s) => ({
              value: s.id,
              label: s.name,
              badge: s.category,
              subtitle: `${s.bookedCount}/${s.bookingLimit} booked`,
              keywords: `${s.category} ${s.name}`,
            }))}
          />
        </div>

        <div className="relative min-w-0 sm:w-64">
          <Search
            className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <Input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search attendee..."
            className="pl-9"
          />
        </div>
      </div>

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

      {activeSession && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-[#f8f9fb] px-4 py-3 text-xs">
            <div>
              <p className="font-heading text-sm font-bold text-[#002855]">
                {activeSession.name}
              </p>
              {activeSession.instructorName && (
                <p className="mt-0.5 flex items-center gap-1 font-medium text-[#002855]">
                  <User className="h-3.5 w-3.5 text-[#772583]" aria-hidden="true" />
                  <span>Instructor: {activeSession.instructorName}</span>
                </p>
              )}
              <p className="text-muted-foreground">
                {formatCairoEventDateTime(new Date(activeSession.date))} (Cairo) ·{" "}
                {activeSession.durationMinutes} min
                {isSlotBased
                  ? ` · ${activeSession.slotDurationMinutes}-min slots (${activeSession.parallelCapacity} parallel)`
                  : ""}
              </p>
              {activeSession.location && (
                <p className="mt-0.5 flex items-center gap-1 text-muted-foreground">
                  <MapPin className="h-3.5 w-3.5 text-[#772583]" />
                  <span>{activeSession.location}</span>
                </p>
              )}
            </div>
            <div className="flex items-center gap-3">
              <span className="inline-flex items-center gap-1 font-semibold text-[#5a1b63]">
                <Users className="h-3.5 w-3.5" />
                {activeSession.bookedCount} / {activeSession.bookingLimit} booked
              </span>
              <span className="font-semibold text-[#1e6b0a]">
                {activeSession.attendedCount} attended
              </span>
            </div>
          </div>

          {/* Interactive Time-Slot Schedule Filter (for multi-timeslot sessions) */}
          {isSlotBased && activeSession.slots && activeSession.slots.length > 0 && (
            <div className="space-y-2 rounded-xl border border-border bg-white p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="flex items-center gap-1.5 text-xs font-bold text-[#002855]">
                  <Clock className="h-3.5 w-3.5 text-[#772583]" aria-hidden="true" />
                  <span>Filter by Time Slot (Cairo Time)</span>
                </p>
                <span className="text-[11px] text-muted-foreground">
                  {activeSession.slots.length} slots &middot;{" "}
                  {activeSession.parallelCapacity} per slot
                </span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => setSelectedSlotFilter("all")}
                  className={cn(
                    "rounded-md border px-2.5 py-1 text-xs font-semibold transition-colors",
                    selectedSlotFilter === "all"
                      ? "border-[#772583] bg-[#772583] text-white"
                      : "border-border bg-[#f8f9fb] text-[#002855] hover:bg-[#f5edf7]"
                  )}
                >
                  All Slots ({activeSession.bookedCount}/{activeSession.bookingLimit})
                </button>
                {activeSession.slots.map((slot) => {
                  const active = selectedSlotFilter === slot.start;
                  const full = slot.remaining <= 0;
                  return (
                    <button
                      key={slot.start}
                      type="button"
                      onClick={() => setSelectedSlotFilter(slot.start)}
                      className={cn(
                        "inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-semibold transition-colors",
                        active
                          ? "border-[#772583] bg-[#772583] text-white"
                          : full
                            ? "border-[#772583]/30 bg-[#f5edf7] text-[#5a1b63] hover:bg-[#ead8ef]"
                            : slot.booked > 0
                              ? "border-[#00629b]/30 bg-[#ebf3f8] text-[#00629b] hover:bg-[#dcebf4]"
                              : "border-border bg-white text-muted-foreground hover:border-[#772583]/40 hover:text-[#002855]"
                      )}
                    >
                      <span>{slot.label}</span>
                      <span
                        className={cn(
                          "rounded px-1 text-[10px] font-bold",
                          active
                            ? "bg-white/20 text-white"
                            : "bg-black/5 text-current"
                        )}
                      >
                        {slot.booked}/{slot.capacity}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <div className="overflow-x-auto rounded-xl border border-border bg-white">
            <table className="w-full min-w-[600px] text-left text-sm">
              <thead>
                <tr className="border-b border-border bg-[#f5edf7] text-xs font-bold uppercase tracking-wider text-[#5a1b63]">
                  <th className="px-3.5 py-2.5">Attendee</th>
                  <th className="px-3.5 py-2.5">Phone</th>
                  {isSlotBased && <th className="px-3.5 py-2.5">Time Slot</th>}
                  <th className="px-3.5 py-2.5">Attendance</th>
                  <th className="px-3.5 py-2.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {filteredBookings.length === 0 ? (
                  <tr>
                    <td
                      colSpan={isSlotBased ? 5 : 4}
                      className="px-4 py-8 text-center text-sm text-muted-foreground"
                    >
                      No bookings found for this session.
                    </td>
                  </tr>
                ) : (
                  filteredBookings.map((b) => {
                    const isBusy = busyId === b.bookingId;
                    return (
                      <tr key={b.bookingId} className="hover:bg-[#f8f9fb]">
                        <td className="px-3.5 py-2.5">
                          <p className="font-semibold text-[#002855]">
                            {b.name}
                          </p>
                          <p className="text-xs text-muted-foreground">
                            {b.email}
                          </p>
                        </td>
                        <td className="px-3.5 py-2.5 text-xs">
                          {formatPhoneDisplay(b.phone)}
                        </td>
                        {isSlotBased && (
                          <td className="px-3.5 py-2.5 text-xs font-semibold text-[#5a1b63]">
                            {b.slotStart
                              ? formatCairoSlotTime(new Date(b.slotStart))
                              : "—"}
                          </td>
                        )}
                        <td className="px-3.5 py-2.5">
                          <span
                            className={cn(
                              "inline-flex rounded-full px-2 py-0.5 text-xs font-semibold",
                              b.confirmedAt
                                ? "bg-[#78be20]/15 text-[#1e6b0a]"
                                : "bg-amber-100 text-amber-800"
                            )}
                          >
                            {b.confirmedAt ? "Attended" : "Not yet"}
                          </span>
                        </td>
                        <td className="px-3.5 py-2.5 text-right">
                          <div className="flex justify-end gap-1.5">
                            {permissions.canCheckIn &&
                              (b.confirmedAt ? (
                                <Button
                                  size="sm"
                                  variant="outline"
                                  disabled={isBusy}
                                  onClick={() =>
                                    handleResetAttendance(b.bookingId, b.name)
                                  }
                                  className="h-8 px-2.5 text-xs text-muted-foreground"
                                >
                                  {isBusy ? (
                                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                  ) : (
                                    <>
                                      <RotateCcw className="mr-1 h-3.5 w-3.5" />
                                      Reset
                                    </>
                                  )}
                                </Button>
                              ) : (
                                <Button
                                  size="sm"
                                  disabled={isBusy}
                                  onClick={() => handleConfirm(b.bookingId, b.name)}
                                  className="h-8 bg-[#772583] px-2.5 text-xs text-white hover:bg-[#5a1b63]"
                                >
                                  {isBusy ? (
                                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                  ) : (
                                    <>
                                      <CheckCircle2 className="mr-1 h-3.5 w-3.5" />
                                      Confirm
                                    </>
                                  )}
                                </Button>
                              ))}
                            {permissions.canCancelBookings && (
                              <Button
                                size="sm"
                                variant="outline"
                                disabled={isBusy}
                                onClick={() => handleCancel(b.bookingId, b.name)}
                                className="h-8 border-[#ba0c2f]/40 px-2 text-xs text-[#ba0c2f] hover:bg-[#ba0c2f]/10"
                                title="Cancel booking"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </Button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
