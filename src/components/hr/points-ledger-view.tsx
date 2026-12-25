"use client";

import { useEffect, useMemo, useState } from "react";
import { formatDisplayName, getFullNameTitle } from "@/lib/display-name";
import { formatDateInCairo } from "@/lib/format";
import { formatDisplayDateTime } from "@/lib/format";
import {
  ArrowDownRight,
  ArrowUpRight,
  Eye,
  Pencil,
  Plus,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { MemberMultiCombobox } from "@/components/ui/member-combobox";
import type { OperationalAudience } from "@/db/schema";

const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
] as const;

const SHORT_MONTH_NAMES = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

function formatMonthLabel(ym: string, currentYm: string, short = false): string {
  const match = /^(\d{4})-(\d{2})$/.exec(ym);
  if (!match) return ym;
  const year = Number(match[1]);
  const monthIdx = Number(match[2]) - 1;
  if (monthIdx < 0 || monthIdx > 11) return ym;
  const name = short ? SHORT_MONTH_NAMES[monthIdx] : MONTH_NAMES[monthIdx];
  return !short && ym === currentYm ? `${name} ${year} (Current)` : `${name} ${year}`;
}

function buildLedgerMonthOptions(
  currentYm: string,
  extraYm?: string
): Array<{ value: string; label: string }> {
  const match = /^(\d{4})-(\d{2})$/.exec(currentYm);
  const baseYear = match ? Number(match[1]) : new Date().getUTCFullYear();
  const baseMonthIdx = match ? Number(match[2]) - 1 : new Date().getUTCMonth();

  const values: string[] = [];
  for (let offset = 1; offset >= -10; offset -= 1) {
    const d = new Date(Date.UTC(baseYear, baseMonthIdx + offset, 1));
    const ym = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
    values.push(ym);
  }
  if (extraYm && /^\d{4}-\d{2}$/.test(extraYm) && !values.includes(extraYm)) {
    values.push(extraYm);
    values.sort((a, b) => b.localeCompare(a));
  }
  return values.map((value) => ({
    value,
    label: formatMonthLabel(value, currentYm),
  }));
}

export interface LedgerEntryItem {
  id: string;
  membershipId: string;
  memberName: string;
  memberEmail: string;
  committeeId?: string | null;
  committeeName: string;
  audience?: OperationalAudience;
  month: string;
  sourceType: "attendance" | "task" | "assignment" | "event" | "manual_override";
  points: number;
  reason: string;
  createdByName?: string;
  createdAt: string;
  canEdit?: boolean;
}

export interface MemberOption {
  id: string;
  fullName: string;
  committeeName: string;
  email: string;
  phoneNumber?: string | null;
  roleLabel?: string;
}

interface PointsLedgerViewProps {
  entries: LedgerEntryItem[];
  members: MemberOption[];
  currentUserName?: string;
  defaultMonth?: string;
  readOnly?: boolean;
  scopedTrackName?: string;
  canFilterAudience?: boolean;
  committees?: Array<{ id: string; name: string }>;
  onAddEntry?: (input: {
    membershipId: string;
    points: number;
    month: string;
    reason: string;
  }) => Promise<{ ok: boolean; id?: string; error?: string } | void>;
  onUpdateEntry?: (input: {
    entryId: string;
    points: number;
    month: string;
    reason: string;
  }) => Promise<{ ok: boolean; error?: string } | void>;
  onDeleteEntry?: (
    entryId: string
  ) => Promise<{ ok: boolean; error?: string } | void>;
}

export function PointsLedgerView({
  entries: initialEntries,
  members,
  currentUserName = "HR Team",
  defaultMonth,
  readOnly = false,
  scopedTrackName,
  canFilterAudience = false,
  committees = [],
  onAddEntry,
  onUpdateEntry,
  onDeleteEntry,
}: PointsLedgerViewProps) {
  const resolvedDefaultMonth =
    defaultMonth ?? formatDateInCairo(new Date()).slice(0, 7);

  const [entries, setEntries] = useState(initialEntries);
  const [prevInitialEntries, setPrevInitialEntries] = useState(initialEntries);
  if (initialEntries !== prevInitialEntries) {
    setPrevInitialEntries(initialEntries);
    setEntries(initialEntries);
  }
  const [searchQuery, setSearchQuery] = useState("");
  const [typeFilter, setTypeFilter] = useState<string>("all");
  const [audienceFilter, setAudienceFilter] = useState<
    "all" | OperationalAudience
  >("all");
  const [committeeFilter, setCommitteeFilter] = useState<string>("all");
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingEntry, setEditingEntry] = useState<LedgerEntryItem | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [listError, setListError] = useState<string | null>(null);

  // New / Edit adjustment form state
  const [selectedMemberIds, setSelectedMemberIds] = useState<string[]>([]);
  const [direction, setDirection] = useState<"plus" | "minus">("plus");
  const [pointsAmount, setPointsAmount] = useState("10");
  const [month, setMonth] = useState(resolvedDefaultMonth);
  const [reason, setReason] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const monthOptions = useMemo(
    () => buildLedgerMonthOptions(resolvedDefaultMonth, editingEntry?.month ?? month),
    [resolvedDefaultMonth, editingEntry?.month, month]
  );

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setIsModalOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const filteredEntries = entries.filter((entry) => {
    const matchesSearch =
      entry.memberName.toLowerCase().includes(searchQuery.toLowerCase()) ||
      entry.memberEmail.toLowerCase().includes(searchQuery.toLowerCase()) ||
      entry.reason.toLowerCase().includes(searchQuery.toLowerCase());

    const matchesType =
      typeFilter === "all" || entry.sourceType === typeFilter;

    const matchesAudience =
      !canFilterAudience ||
      audienceFilter === "all" ||
      (entry.audience === "attendees" ? "attendees" : "members") ===
        audienceFilter;

    const matchesCommittee =
      committees.length <= 1 ||
      committeeFilter === "all" ||
      (committeeFilter === "unassigned"
        ? !entry.committeeId
        : entry.committeeId === committeeFilter);

    return matchesSearch && matchesType && matchesAudience && matchesCommittee;
  });

  const openEditModal = (entry: LedgerEntryItem) => {
    setEditingEntry(entry);
    setSelectedMemberIds([entry.membershipId]);
    setDirection(entry.points < 0 ? "minus" : "plus");
    setPointsAmount(String(Math.abs(entry.points)));
    setMonth(entry.month);
    setReason(entry.reason);
    setFormError(null);
    setIsModalOpen(true);
  };

  const handleDeleteEntry = async (entry: LedgerEntryItem) => {
    if (deletingId) return;
    if (
      typeof window !== "undefined" &&
      !window.confirm(
        `Delete ${entry.points >= 0 ? "+" : ""}${entry.points} pts adjustment for ${formatDisplayName(entry.memberName)}?`
      )
    ) {
      return;
    }
    setDeletingId(entry.id);
    setListError(null);
    try {
      if (onDeleteEntry) {
        const res = await onDeleteEntry(entry.id);
        if (res && !res.ok) {
          setListError(res.error ?? "Failed to delete adjustment.");
          return;
        }
      }
      setEntries((prev) => prev.filter((item) => item.id !== entry.id));
    } catch (err: unknown) {
      setListError(
        err instanceof Error ? err.message : "Failed to delete adjustment."
      );
    } finally {
      setDeletingId(null);
    }
  };

  const handleSaveAdjustment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reason.trim() || isSubmitting) return;

    const targetMembers = selectedMemberIds
      .map((id) => members.find((m) => m.id === id))
      .filter((m): m is MemberOption => Boolean(m));
    if (!editingEntry && targetMembers.length === 0) {
      setFormError("Please select at least one recipient.");
      return;
    }

    const rawMagnitude = parseInt(pointsAmount, 10);
    if (Number.isNaN(rawMagnitude) || rawMagnitude === 0) {
      setFormError("Points adjustment must be a non-zero integer.");
      return;
    }
    const pts =
      rawMagnitude < 0
        ? rawMagnitude
        : direction === "minus"
          ? -Math.abs(rawMagnitude)
          : Math.abs(rawMagnitude);

    const targetMonth = month.trim() || resolvedDefaultMonth;
    setIsSubmitting(true);
    setFormError(null);

    try {
      if (editingEntry) {
        if (onUpdateEntry) {
          const res = await onUpdateEntry({
            entryId: editingEntry.id,
            points: pts,
            month: targetMonth,
            reason: reason.trim(),
          });
          if (res && !res.ok) {
            setFormError(res.error ?? "Failed to update adjustment.");
            return;
          }
        }
        setEntries((prev) =>
          prev.map((item) =>
            item.id === editingEntry.id
              ? {
                  ...item,
                  points: pts,
                  month: targetMonth,
                  reason: reason.trim(),
                }
              : item
          )
        );
        setEditingEntry(null);
        setIsModalOpen(false);
        setReason("");
        setDirection("plus");
        setPointsAmount("10");
        return;
      }

      const createdEntries: LedgerEntryItem[] = [];
      const failedNames: string[] = [];
      for (let i = 0; i < targetMembers.length; i += 1) {
        const targetMember = targetMembers[i];
        let createdId = `led-${Date.now()}-${i}`;
        if (onAddEntry) {
          const res = await onAddEntry({
            membershipId: targetMember.id,
            points: pts,
            month: targetMonth,
            reason: reason.trim(),
          });
          if (res && !res.ok) {
            failedNames.push(
              `${formatDisplayName(targetMember.fullName)} (${res.error ?? "failed"})`
            );
            continue;
          }
          if (res && res.id) createdId = res.id;
        }
        createdEntries.push({
          id: createdId,
          membershipId: targetMember.id,
          memberName: targetMember.fullName,
          memberEmail: targetMember.email,
          committeeName: targetMember.committeeName,
          month: targetMonth,
          sourceType: "manual_override",
          points: pts,
          reason: reason.trim(),
          createdByName: currentUserName,
          createdAt: new Date().toISOString(),
          canEdit: true,
        });
      }

      if (createdEntries.length > 0) {
        setEntries((prev) => [...createdEntries, ...prev]);
      }
      if (failedNames.length > 0) {
        setFormError(`Could not save for: ${failedNames.join(", ")}.`);
        return;
      }

      setIsModalOpen(false);
      setSelectedMemberIds([]);
      setReason("");
      setDirection("plus");
      setPointsAmount("10");
    } catch (err: unknown) {
      setFormError(
        err instanceof Error ? err.message : "Failed to save adjustment."
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const getSourceBadge = (source: LedgerEntryItem["sourceType"]) => {
    switch (source) {
      case "manual_override":
        return (
          <span className="inline-flex items-center rounded-md bg-[#fff8e6] px-2 py-0.5 text-xs font-semibold text-[#92400e] border border-[#ffc627]/60">
            Manual Override
          </span>
        );
      case "attendance":
        return (
          <span className="inline-flex items-center rounded-md bg-[#e6f4f5] px-2 py-0.5 text-xs font-semibold text-[#007377] border border-[#b3e0e2]">
            Attendance
          </span>
        );
      case "task":
        return (
          <span className="inline-flex items-center rounded-md bg-[#f5edf7] px-2 py-0.5 text-xs font-semibold text-[#5a1b63] border border-[#772583]/25">
            Task
          </span>
        );
      case "assignment":
        return (
          <span className="inline-flex items-center rounded-md bg-[#ebf3f8] px-2 py-0.5 text-xs font-semibold text-[#00629b] border border-[#b2d5ea]">
            Assignment
          </span>
        );
      case "event":
        return (
          <span className="inline-flex items-center rounded-md bg-[#eef8e0] px-2 py-0.5 text-xs font-semibold text-[#2f600b] border border-[#78be20]/40">
            Event
          </span>
        );
      default:
        return (
          <span className="inline-flex items-center rounded-md bg-muted px-2 py-0.5 text-xs font-semibold text-muted-foreground border">
            {source}
          </span>
        );
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 border-b border-border pb-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="font-heading text-2xl font-bold tracking-tight text-[#002855]">
            Points Ledger
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {readOnly
              ? "Points history across your committees."
              : "All point transactions and manual adjustments."}
          </p>
        </div>

        {!readOnly && (
          <Button
            type="button"
            disabled={members.length === 0}
            onClick={() => {
              setEditingEntry(null);
              setFormError(null);
              setSelectedMemberIds([]);
              setDirection("plus");
              setPointsAmount("10");
              setMonth(resolvedDefaultMonth);
              setReason("");
              setIsModalOpen(true);
            }}
            className="inline-flex h-10 shrink-0 items-center gap-2 bg-[#772583] px-4 text-xs font-semibold text-white hover:bg-[#5a1b63]"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            <span>Adjust Points</span>
          </Button>
        )}
      </div>

      {readOnly && (
        <div className="flex items-start gap-3 rounded-lg border border-[#00629b]/25 bg-[#f0f6fa] p-4 text-xs text-[#002855]">
          <Eye
            className="mt-0.5 h-4 w-4 shrink-0 text-[#00629b]"
            aria-hidden="true"
          />
          <div>
            <span className="font-bold">Read-Only View:</span>{" "}
            {scopedTrackName
              ? `Showing points for ${scopedTrackName}. `
              : "Showing points across your committees. "}
            Manual adjustments are managed by HR.
          </div>
        </div>
      )}

      {/* Filter and Search Bar */}
      <Card className="border-border">
        <CardContent className="p-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
            <div className="relative flex-1">
              <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                placeholder="Search by member or reason..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="pl-9"
              />
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {canFilterAudience && (
                <div
                  role="group"
                  aria-label="Filter ledger by audience"
                  className="inline-flex rounded-lg border border-input bg-[#fafafa] p-0.5"
                >
                  {(
                    [
                      { key: "all", label: "All" },
                      { key: "members", label: "Members" },
                      { key: "attendees", label: "Attendees" },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.key}
                      type="button"
                      onClick={() => setAudienceFilter(opt.key)}
                      className={`rounded-md px-2.5 py-1.5 text-xs font-semibold transition-colors ${
                        audienceFilter === opt.key
                          ? "bg-[#772583] text-white"
                          : "text-muted-foreground hover:text-foreground"
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              )}

              {committees.length > 1 && (
                <select
                  aria-label="Filter ledger by committee"
                  value={committeeFilter}
                  onChange={(e) => setCommitteeFilter(e.target.value)}
                  className="h-10 w-full min-w-0 rounded-md border border-input bg-background px-3 py-1 text-sm shadow-xs focus-visible:outline-2 focus-visible:outline-[#00629b] sm:w-auto"
                >
                  <option value="all">All Committees</option>
                  {committees.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              )}

              <select
                aria-label="Filter by type"
                value={typeFilter}
                onChange={(e) => setTypeFilter(e.target.value)}
                className="h-10 w-full rounded-md border border-input bg-background px-3 py-1 text-sm shadow-xs focus-visible:outline-2 focus-visible:outline-[#00629b] sm:w-auto"
              >
                <option value="all">All Types</option>
                <option value="manual_override">Manual Overrides</option>
                <option value="attendance">Attendance</option>
                <option value="task">Tasks</option>
                <option value="assignment">Assignments</option>
                <option value="event">Events</option>
              </select>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Transactions Table */}
      {listError && (
        <div
          role="alert"
          className="rounded-md border border-[#ba0c2f]/30 bg-[#ba0c2f]/10 px-3 py-2 text-xs font-semibold text-[#ba0c2f]"
        >
          {listError}
        </div>
      )}
      <Card className="overflow-hidden border-border">
        <CardHeader className="border-b bg-[#fafafa] px-4 py-3.5 sm:px-6 sm:py-4">
          <CardTitle className="text-base font-semibold text-[#002855]">
            Ledger Records ({filteredEntries.length})
          </CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          <div
            className={`hidden border-b border-border bg-[#f8f9fb] px-4 py-2.5 text-xs font-semibold text-muted-foreground lg:grid lg:items-center lg:gap-4 ${
              readOnly
                ? "lg:grid-cols-[136px_minmax(0,1.3fr)_minmax(0,1.15fr)_116px_minmax(0,1.4fr)_86px_minmax(0,1fr)]"
                : "lg:grid-cols-[136px_minmax(0,1.3fr)_minmax(0,1.15fr)_116px_minmax(0,1.3fr)_86px_minmax(0,0.95fr)_74px]"
            }`}
          >
            <span>Date</span>
            <span>Member</span>
            <span>Committee</span>
            <span>Type</span>
            <span>Reason</span>
            <span className="text-right">Points</span>
            <span>Author</span>
            {!readOnly && <span className="text-right">Actions</span>}
          </div>

          {filteredEntries.length === 0 ? (
            <div className="py-8 text-center text-sm text-muted-foreground">
              No ledger entries matching your search.
            </div>
          ) : (
            <div className="divide-y divide-border/70">
              {filteredEntries.map((entry) => (
                <div
                  key={entry.id}
                  className={`grid grid-cols-[minmax(0,1fr)_auto] gap-x-2 gap-y-2 p-4 lg:items-center lg:gap-4 lg:py-3 ${
                    readOnly
                      ? "lg:grid-cols-[136px_minmax(0,1.3fr)_minmax(0,1.15fr)_116px_minmax(0,1.4fr)_86px_minmax(0,1fr)]"
                      : "lg:grid-cols-[136px_minmax(0,1.3fr)_minmax(0,1.15fr)_116px_minmax(0,1.3fr)_86px_minmax(0,0.95fr)_74px]"
                  }`}
                >
                  {/* Member */}
                  <div className="min-w-0 lg:order-2">
                    <div className="flex min-w-0 items-center gap-1.5">
                      <span
                        className="truncate text-sm font-semibold text-foreground"
                        title={getFullNameTitle(entry.memberName)}
                      >
                        {formatDisplayName(entry.memberName)}
                      </span>
                      {entry.audience === "attendees" && (
                        <span className="inline-flex shrink-0 rounded-full bg-[#f5edf7] px-1.5 py-0.5 text-[10px] font-semibold leading-none text-[#772583]">
                          Attendee
                        </span>
                      )}
                    </div>
                    <div
                      className="truncate text-xs text-muted-foreground"
                      title={entry.memberEmail}
                    >
                      {entry.memberEmail}
                    </div>
                  </div>

                  {/* Points (single DOM node) */}
                  <div className="shrink-0 justify-self-end font-mono font-bold lg:order-6 lg:justify-self-stretch lg:text-right">
                    {entry.points >= 0 ? (
                      <span className="inline-flex items-center gap-0.5 rounded-full border border-[#78be20]/40 bg-[#78be20]/10 px-2 py-0.5 text-xs text-[#1e6b0a]">
                        <ArrowUpRight className="h-3 w-3" aria-hidden="true" />+
                        {entry.points} pts
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-0.5 rounded-full border border-[#ba0c2f]/30 bg-[#ba0c2f]/10 px-2 py-0.5 text-xs text-[#ba0c2f]">
                        <ArrowDownRight className="h-3 w-3" aria-hidden="true" />
                        {entry.points} pts
                      </span>
                    )}
                  </div>

                  {/* Meta row on mobile (Committee + Type + Date) / dissolved into grid columns on desktop */}
                  <div className="col-span-2 flex flex-wrap items-center gap-2 text-xs lg:contents">
                    <span className="font-medium text-foreground lg:order-3">
                      {entry.committeeName}
                    </span>
                    <div className="lg:order-4">
                      {getSourceBadge(entry.sourceType)}
                    </div>
                    <span className="text-muted-foreground tabular-nums lg:order-1">
                      {formatDisplayDateTime(entry.createdAt)}
                    </span>
                  </div>

                  {/* Full Reason */}
                  <div className="col-span-2 whitespace-pre-wrap break-words text-xs leading-relaxed text-foreground/90 lg:order-5 lg:col-span-1">
                    {entry.reason}
                  </div>

                  {/* Author + Actions */}
                  <div className="col-span-2 flex items-center justify-between gap-2 text-xs text-muted-foreground lg:contents">
                    <span className="truncate lg:order-7">
                      <span className="lg:hidden">By </span>
                      {formatDisplayName(entry.createdByName || "System")}
                    </span>

                    {!readOnly && (
                      <div className="text-right whitespace-nowrap lg:order-8">
                        {entry.canEdit && (onUpdateEntry || onDeleteEntry) ? (
                          <div className="inline-flex items-center gap-1">
                            {onUpdateEntry && (
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                aria-label={`Edit adjustment for ${entry.memberName}`}
                                onClick={() => openEditModal(entry)}
                                className="h-7 px-2 text-xs"
                              >
                                <Pencil className="h-3 w-3" aria-hidden="true" />
                              </Button>
                            )}
                            {onDeleteEntry && (
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                aria-label={`Delete adjustment for ${entry.memberName}`}
                                disabled={deletingId === entry.id}
                                onClick={() => void handleDeleteEntry(entry)}
                                className="h-7 border-[#ba0c2f]/30 px-2 text-xs text-[#ba0c2f] hover:bg-[#ba0c2f]/10 hover:text-[#ba0c2f]"
                              >
                                <Trash2 className="h-3 w-3" aria-hidden="true" />
                              </Button>
                            )}
                          </div>
                        ) : (
                          <span className="hidden text-xs text-muted-foreground lg:inline">
                            —
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Adjust Points Modal Dialog */}
      {isModalOpen &&
        (() => {
          const isPlus = direction === "plus";
          const parsedAmt = Math.abs(parseInt(pointsAmount, 10) || 0);
          const presets = isPlus ? [5, 10, 15, 25] : [5, 10, 15, 20];
          const recipientLabel =
            selectedMemberIds.length === 1
              ? formatDisplayName(
                  members.find((m) => m.id === selectedMemberIds[0])?.fullName ??
                    "1 person"
                )
              : selectedMemberIds.length > 1
                ? `${selectedMemberIds.length} people`
                : null;
          const submitLabel = editingEntry
            ? "Save Changes"
            : isPlus
              ? `Award +${parsedAmt} pts${recipientLabel ? ` to ${recipientLabel}` : ""}`
              : `Deduct −${parsedAmt} pts${recipientLabel ? ` from ${recipientLabel}` : ""}`;

          return (
            <div
              role="dialog"
              aria-modal="true"
              aria-label="Log Point Adjustment"
              onClick={(e) => {
                if (e.target === e.currentTarget) setIsModalOpen(false);
              }}
              className="fixed inset-0 z-50 m-0! flex items-center justify-center bg-black/60 p-3 backdrop-blur-xs sm:p-4"
            >
              <div className="flex max-h-[90vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-border bg-white shadow-2xl">
                <div className="flex shrink-0 items-start justify-between gap-3 border-b border-border/70 bg-[#f8f9fb] px-5 py-4 sm:px-6">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="font-heading text-lg font-extrabold text-[#002855]">
                        {editingEntry
                          ? `Edit Point Adjustment · ${formatDisplayName(editingEntry.memberName)}`
                          : "Log Point Adjustment"}
                      </h2>
                      <span className="inline-flex shrink-0 items-center rounded-full bg-[#ebf3f8] px-2.5 py-0.5 text-[11px] font-bold text-[#00629b]">
                        {formatMonthLabel(month, resolvedDefaultMonth, true)}
                      </span>
                    </div>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      {editingEntry
                        ? "Update points, month, or reason for this manual ledger entry."
                        : "Award a bonus or log a deduction for one or more recipients."}
                    </p>
                  </div>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    aria-label="Close modal"
                    onClick={() => setIsModalOpen(false)}
                    className="h-8 w-8 shrink-0 p-0"
                  >
                    <X className="h-4 w-4" aria-hidden="true" />
                  </Button>
                </div>

                <form
                  onSubmit={handleSaveAdjustment}
                  className="flex min-h-0 flex-1 flex-col"
                >
                  <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-5 sm:px-6">
                    {formError && (
                      <div
                        role="alert"
                        className="rounded-lg border border-[#ba0c2f]/30 bg-[#ba0c2f]/10 p-2.5 text-xs font-semibold text-[#ba0c2f]"
                      >
                        {formError}
                      </div>
                    )}

                    {/* Bonus vs Deduction Segmented Switch */}
                    <div
                      role="radiogroup"
                      aria-label="Adjustment direction"
                      className="grid grid-cols-2 gap-1.5 rounded-xl border border-border bg-muted/70 p-1"
                    >
                      <button
                        type="button"
                        role="radio"
                        aria-checked={isPlus}
                        onClick={() => setDirection("plus")}
                        className={`rounded-lg py-2 text-xs font-bold transition-all ${
                          isPlus
                            ? "bg-white text-[#1e6b0a] shadow-xs"
                            : "text-muted-foreground hover:text-[#002855]"
                        }`}
                      >
                        + Bonus Points
                      </button>
                      <button
                        type="button"
                        role="radio"
                        aria-checked={!isPlus}
                        onClick={() => setDirection("minus")}
                        className={`rounded-lg py-2 text-xs font-bold transition-all ${
                          !isPlus
                            ? "bg-white text-[#ba0c2f] shadow-xs"
                            : "text-muted-foreground hover:text-[#002855]"
                        }`}
                      >
                        − Deduction
                      </button>
                    </div>

                    {!editingEntry && (
                      <div className="min-w-0">
                        <label
                          htmlFor="memberSelect"
                          className="block font-heading text-xs font-bold text-[#002855]"
                        >
                          Recipients
                        </label>
                        <div className="mt-1.5">
                          <MemberMultiCombobox
                            id="memberSelect"
                            ariaLabel="Select member"
                            options={members}
                            values={selectedMemberIds}
                            onChange={setSelectedMemberIds}
                            placeholder="Search by name, email, phone, or committee..."
                            emptyText="No matching people found."
                          />
                        </div>
                      </div>
                    )}

                    {/* Quick Points Chips + Custom Amount */}
                    <div className="space-y-2">
                      <label
                        htmlFor="pointsInput"
                        className="block font-heading text-xs font-bold text-[#002855]"
                      >
                        Points Adjustment
                      </label>
                      <div className="flex flex-wrap items-center gap-2">
                        <div className="flex flex-wrap gap-1.5">
                          {presets.map((amt) => {
                            const active = parsedAmt === amt;
                            return (
                              <button
                                key={amt}
                                type="button"
                                onClick={() => setPointsAmount(String(amt))}
                                className={`rounded-full border px-3 py-1.5 font-mono text-xs font-bold transition-colors ${
                                  active
                                    ? isPlus
                                      ? "border-[#1e6b0a] bg-[#eaf5dd] text-[#1e6b0a]"
                                      : "border-[#ba0c2f] bg-[#ba0c2f]/10 text-[#ba0c2f]"
                                    : "border-border bg-white text-muted-foreground hover:border-[#772583]/40 hover:text-[#002855]"
                                }`}
                              >
                                {isPlus ? `+${amt}` : `−${amt}`}
                              </button>
                            );
                          })}
                        </div>
                        <div className="flex items-center gap-1.5">
                          <Input
                            id="pointsInput"
                            type="number"
                            min={1}
                            max={500}
                            value={pointsAmount}
                            onChange={(e) => {
                              const val = e.target.value;
                              if (val.startsWith("-")) {
                                setDirection("minus");
                                setPointsAmount(val.slice(1));
                              } else {
                                setPointsAmount(val);
                              }
                            }}
                            className="h-9 w-24 rounded-lg font-mono text-sm font-bold text-[#002855]"
                            placeholder="10"
                            required
                          />
                          <span className="text-xs font-semibold text-muted-foreground">
                            pts
                          </span>
                        </div>
                      </div>
                    </div>

                    {/* Human-readable Month Selector */}
                    <div>
                      <label
                        htmlFor="monthInput"
                        className="block font-heading text-xs font-bold text-[#002855]"
                      >
                        Month
                      </label>
                      <select
                        id="monthInput"
                        value={month}
                        onChange={(e) => setMonth(e.target.value)}
                        className="mt-1.5 flex h-10 w-full min-w-0 rounded-xl border border-border bg-white pl-3 pr-7 text-xs font-semibold text-[#002855] focus:outline-2 focus:outline-[#772583]"
                        required
                      >
                        {monthOptions.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </div>

                    {/* Clean Reason Textarea */}
                    <div>
                      <label
                        htmlFor="reasonInput"
                        className="block font-heading text-xs font-bold text-[#002855]"
                      >
                        Reason
                      </label>
                      <textarea
                        id="reasonInput"
                        rows={3}
                        value={reason}
                        onChange={(e) => setReason(e.target.value)}
                        placeholder="Explain why points are being awarded or deducted..."
                        className="mt-1.5 block w-full rounded-xl border border-input bg-white p-2.5 text-sm shadow-xs focus-visible:outline-2 focus-visible:outline-[#772583]"
                        required
                      />
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center justify-end gap-2 border-t border-border/70 bg-[#f8f9fb] px-5 py-3.5 sm:px-6">
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => setIsModalOpen(false)}
                      className="h-9 px-4 text-xs font-semibold"
                    >
                      Cancel
                    </Button>
                    <Button
                      type="submit"
                      disabled={isSubmitting}
                      className={`h-9 px-4 text-xs font-bold text-white ${
                        editingEntry
                          ? "bg-[#772583] hover:bg-[#5a1b63]"
                          : isPlus
                            ? "bg-[#1e6b0a] hover:bg-[#175408]"
                            : "bg-[#ba0c2f] hover:bg-[#990a26]"
                      }`}
                    >
                      {isSubmitting ? "Saving..." : submitLabel}
                    </Button>
                  </div>
                </form>
              </div>
            </div>
          );
        })()}
    </div>
  );
}
