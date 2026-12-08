"use client";

import { useEffect, useState } from "react";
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
import { MemberCombobox } from "@/components/ui/member-combobox";

export interface LedgerEntryItem {
  id: string;
  membershipId: string;
  memberName: string;
  memberEmail: string;
  committeeName: string;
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
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingEntry, setEditingEntry] = useState<LedgerEntryItem | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [listError, setListError] = useState<string | null>(null);

  // New adjustment form state
  const [selectedMemberId, setSelectedMemberId] = useState("");
  const [pointsDelta, setPointsDelta] = useState("10");
  const [month, setMonth] = useState(resolvedDefaultMonth);
  const [reason, setReason] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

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

    return matchesSearch && matchesType;
  });

  const openEditModal = (entry: LedgerEntryItem) => {
    setEditingEntry(entry);
    setSelectedMemberId(entry.membershipId);
    setPointsDelta(String(entry.points));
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

    const targetMember = members.find((m) => m.id === selectedMemberId);
    if (!editingEntry && !targetMember) {
      setFormError("Please select a target member.");
      return;
    }

    const pts = parseInt(pointsDelta, 10);
    if (Number.isNaN(pts) || pts === 0) {
      setFormError("Points adjustment must be a non-zero integer.");
      return;
    }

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
        setPointsDelta("10");
        return;
      }

      if (!targetMember) return;
      let createdId = `led-${Date.now()}`;
      if (onAddEntry) {
        const res = await onAddEntry({
          membershipId: targetMember.id,
          points: pts,
          month: targetMonth,
          reason: reason.trim(),
        });
        if (res && !res.ok) {
          setFormError(res.error ?? "Failed to save adjustment.");
          return;
        }
        if (res && res.id) createdId = res.id;
      }

      const newEntry: LedgerEntryItem = {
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
      };

      setEntries((prev) => [newEntry, ...prev]);
      setIsModalOpen(false);
      setReason("");
      setPointsDelta("10");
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
              setSelectedMemberId("");
              setPointsDelta("10");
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
            <div className="flex items-center gap-2">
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
            className={`hidden border-b border-border bg-[#f8f9fb] px-4 py-2.5 text-xs font-semibold text-muted-foreground lg:grid lg:items-center lg:gap-3 ${
              readOnly
                ? "lg:grid-cols-[148px_minmax(0,1.2fr)_minmax(0,0.9fr)_124px_minmax(0,1.5fr)_92px_minmax(0,0.8fr)]"
                : "lg:grid-cols-[148px_minmax(0,1.2fr)_minmax(0,0.9fr)_124px_minmax(0,1.4fr)_92px_minmax(0,0.8fr)_76px]"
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
                  className={`grid grid-cols-[minmax(0,1fr)_auto] gap-x-2 gap-y-2 p-4 lg:items-center lg:gap-3 lg:py-3 ${
                    readOnly
                      ? "lg:grid-cols-[148px_minmax(0,1.2fr)_minmax(0,0.9fr)_124px_minmax(0,1.5fr)_92px_minmax(0,0.8fr)]"
                      : "lg:grid-cols-[148px_minmax(0,1.2fr)_minmax(0,0.9fr)_124px_minmax(0,1.4fr)_92px_minmax(0,0.8fr)_76px]"
                  }`}
                >
                  {/* Member */}
                  <div className="min-w-0 lg:order-2">
                    <div
                      className="font-semibold text-foreground"
                      title={getFullNameTitle(entry.memberName)}
                    >
                      {formatDisplayName(entry.memberName)}
                    </div>
                    <div className="truncate text-xs text-muted-foreground">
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
      {isModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Log Point Adjustment"
          onClick={(e) => {
            if (e.target === e.currentTarget) setIsModalOpen(false);
          }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
        >
          <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-xl border border-border bg-white p-6 shadow-xl">
            <div className="flex items-center justify-between border-b pb-4">
              <h2 className="text-lg font-bold text-[#002855]">
                {editingEntry
                  ? `Edit Point Adjustment · ${formatDisplayName(editingEntry.memberName)}`
                  : "Log Point Adjustment"}
              </h2>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                aria-label="Close modal"
                onClick={() => setIsModalOpen(false)}
                className="h-8 w-8 p-0"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </Button>
            </div>

            <form onSubmit={handleSaveAdjustment} className="mt-4 space-y-4">
              {formError && (
                <div
                  role="alert"
                  className="rounded-md bg-[#ba0c2f]/10 p-2.5 text-xs font-semibold text-[#ba0c2f]"
                >
                  {formError}
                </div>
              )}

              {!editingEntry && (
                <div>
                  <label
                    htmlFor="memberSelect"
                    className="block text-xs font-semibold uppercase tracking-wider text-muted-foreground"
                  >
                    Select Member
                  </label>
                  <div className="mt-1">
                    <MemberCombobox
                      id="memberSelect"
                      ariaLabel="Select member"
                      options={members}
                      value={selectedMemberId}
                      onChange={setSelectedMemberId}
                      placeholder="Type a member's name, email, phone, or committee..."
                      required
                    />
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="monthInput"
                    className="block text-xs font-semibold uppercase tracking-wider text-muted-foreground"
                  >
                    Month (YYYY-MM)
                  </label>
                  <Input
                    id="monthInput"
                    value={month}
                    onChange={(e) => setMonth(e.target.value)}
                    className="mt-1"
                    placeholder="2026-11"
                    pattern="\d{4}-(0[1-9]|1[0-2])"
                    required
                  />
                </div>

                <div>
                  <label
                    htmlFor="pointsInput"
                    className="block text-xs font-semibold uppercase tracking-wider text-muted-foreground"
                  >
                    Points Adjustment (+/-)
                  </label>
                  <Input
                    id="pointsInput"
                    type="number"
                    value={pointsDelta}
                    onChange={(e) => setPointsDelta(e.target.value)}
                    className="mt-1"
                    placeholder="e.g. 10 or -5"
                    required
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="reasonInput"
                  className="block text-xs font-semibold uppercase tracking-wider text-muted-foreground"
                >
                  Reason
                </label>
                <textarea
                  id="reasonInput"
                  rows={3}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="Explain why points are being awarded or deducted..."
                  className="mt-1 block w-full rounded-md border border-input bg-background p-2.5 text-sm shadow-xs focus-visible:outline-2 focus-visible:outline-[#00629b]"
                  required
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setIsModalOpen(false)}
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  disabled={isSubmitting}
                  className="bg-[#772583] text-white hover:bg-[#5a1b63]"
                >
                  {isSubmitting ? "Saving..." : "Save Adjustment"}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
