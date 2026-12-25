"use client";

import { useEffect, useMemo, useState } from "react";
import { formatDisplayName, getFullNameTitle } from "@/lib/display-name";
import { formatDisplayDateTime } from "@/lib/format";
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  CalendarCheck,
  EyeOff,
  Lock,
  MessageSquare,
  Pencil,
  Plus,
  Search,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { MemberCombobox } from "@/components/ui/member-combobox";
import {
  FEEDBACK_CATEGORY_META,
  FEEDBACK_CATEGORY_ORDER,
  inferFeedbackCategory,
  type FeedbackCategory,
} from "@/lib/feedback-categories";
import {
  DEFAULT_SEASON_SETTINGS,
  type SeasonFeedbackSettings,
} from "@/lib/season-settings";
import type { OperationalAudience } from "@/db/schema";

export interface FeedbackItem {
  id: string;
  membershipId: string;
  memberName: string;
  memberEmail: string;
  committeeId?: string | null;
  committeeName: string;
  audience?: OperationalAudience;
  category?: FeedbackCategory;
  pointsDelta?: number;
  content: string;
  isPublished: boolean;
  isWarning: boolean;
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
  role?: string;
  roleLabel?: string;
  canAwardPoints?: boolean;
}

interface HrFeedbackViewProps {
  feedbackList: FeedbackItem[];
  members: MemberOption[];
  canCreateWarning?: boolean;
  canAwardPoints?: boolean;
  feedbackCaps?: SeasonFeedbackSettings;
  currentUserName?: string;
  canFilterAudience?: boolean;
  committees?: Array<{ id: string; name: string }>;
  onAddFeedback?: (input: {
    membershipId: string;
    category: FeedbackCategory;
    content: string;
    pointsDelta?: number;
  }) => Promise<{ ok: boolean; id?: string; error?: string } | void>;
  onUpdateFeedback?: (input: {
    feedbackId: string;
    category: FeedbackCategory;
    content: string;
    pointsDelta?: number;
  }) => Promise<{ ok: boolean; error?: string } | void>;
  onDeleteFeedback?: (
    feedbackId: string
  ) => Promise<{ ok: boolean; error?: string } | void>;
}

const CATEGORY_STYLES: Record<
  FeedbackCategory,
  { badgeClass: string; cardClass: string; radioActiveClass: string }
> = {
  recognition: {
    badgeClass: "border-[#78be20]/40 bg-[#78be20]/10 text-[#1e6b0a]",
    cardClass: "border-[#78be20]/30 bg-white",
    radioActiveClass: "border-[#78be20] bg-[#eef8e0] text-[#1e6b0a]",
  },
  excused_absence: {
    badgeClass: "border-[#009ca6]/35 bg-[#e3f5f6] text-[#005b5e]",
    cardClass: "border-[#009ca6]/25 bg-white",
    radioActiveClass: "border-[#009ca6] bg-[#e3f5f6] text-[#005b5e]",
  },
  other: {
    badgeClass: "border-border bg-muted/60 text-foreground",
    cardClass: "border-border bg-white",
    radioActiveClass: "border-[#002855] bg-[#f0f4f8] text-[#002855]",
  },
  warning: {
    badgeClass: "border-[#ba0c2f]/35 bg-[#ba0c2f]/10 text-[#ba0c2f]",
    cardClass: "border-[#ba0c2f]/30 bg-[#ba0c2f]/[0.025]",
    radioActiveClass: "border-[#ba0c2f] bg-[#ba0c2f]/10 text-[#ba0c2f]",
  },
  internal_note: {
    badgeClass: "border-[#772583]/35 bg-[#f5edf7] text-[#5a1b63]",
    cardClass: "border-[#772583]/30 bg-[#f5edf7]/35",
    radioActiveClass: "border-[#772583] bg-[#f5edf7] text-[#5a1b63]",
  },
};

function CategoryIcon({
  category,
  className = "h-3.5 w-3.5",
}: {
  category: FeedbackCategory;
  className?: string;
}) {
  switch (category) {
    case "recognition":
      return <Sparkles className={className} aria-hidden="true" />;
    case "excused_absence":
      return <CalendarCheck className={className} aria-hidden="true" />;
    case "warning":
      return <AlertTriangle className={className} aria-hidden="true" />;
    case "internal_note":
      return <EyeOff className={className} aria-hidden="true" />;
    default:
      return <MessageSquare className={className} aria-hidden="true" />;
  }
}

export function HrFeedbackView({
  feedbackList: initialFeedback,
  members,
  canCreateWarning = true,
  canAwardPoints = true,
  feedbackCaps = DEFAULT_SEASON_SETTINGS.feedback,
  currentUserName = "HR Team",
  canFilterAudience = false,
  committees = [],
  onAddFeedback,
  onUpdateFeedback,
  onDeleteFeedback,
}: HrFeedbackViewProps) {
  const [feedbackList, setFeedbackList] = useState(initialFeedback);
  const [prevInitialFeedback, setPrevInitialFeedback] =
    useState(initialFeedback);
  if (initialFeedback !== prevInitialFeedback) {
    setPrevInitialFeedback(initialFeedback);
    setFeedbackList(initialFeedback);
  }
  const [activeFilter, setActiveFilter] = useState<
    "all" | "member_visible" | "warnings" | "hidden"
  >("all");
  const [audienceFilter, setAudienceFilter] = useState<
    "all" | OperationalAudience
  >("all");
  const [committeeFilter, setCommitteeFilter] = useState<string>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<FeedbackItem | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [listError, setListError] = useState<string | null>(null);

  // Modal form state (pointsDelta ALWAYS starts at 0)
  const [selectedMemberId, setSelectedMemberId] = useState("");
  const [selectedCategory, setSelectedCategory] =
    useState<FeedbackCategory>("recognition");
  const [pointsDeltaInput, setPointsDeltaInput] = useState("0");
  const [content, setContent] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setIsModalOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const availableCategories = useMemo(
    () =>
      FEEDBACK_CATEGORY_ORDER.filter(
        (cat) =>
          canCreateWarning || !FEEDBACK_CATEGORY_META[cat].requiresWarningAuthority
      ),
    [canCreateWarning]
  );

  const normalizedFeedback = useMemo(
    () =>
      feedbackList.map((item) => ({
        ...item,
        resolvedCategory: inferFeedbackCategory(item),
      })),
    [feedbackList]
  );

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return normalizedFeedback.filter((item) => {
      if (canFilterAudience && audienceFilter !== "all") {
        const itemAud: OperationalAudience =
          item.audience === "attendees" ? "attendees" : "members";
        if (itemAud !== audienceFilter) return false;
      }
      if (committees.length > 1 && committeeFilter !== "all") {
        if (item.committeeId !== committeeFilter) return false;
      }

      const matchesSearch =
        !q ||
        item.memberName.toLowerCase().includes(q) ||
        item.memberEmail.toLowerCase().includes(q) ||
        item.committeeName.toLowerCase().includes(q) ||
        item.content.toLowerCase().includes(q);
      if (!matchesSearch) return false;

      if (activeFilter === "warnings") {
        return item.resolvedCategory === "warning";
      }
      if (activeFilter === "hidden") {
        return item.resolvedCategory === "internal_note" || !item.isPublished;
      }
      if (activeFilter === "member_visible") {
        return item.isPublished;
      }
      return true;
    });
  }, [
    normalizedFeedback,
    searchQuery,
    activeFilter,
    canFilterAudience,
    audienceFilter,
    committees.length,
    committeeFilter,
  ]);

  const openNewModal = () => {
    setEditingItem(null);
    setFormError(null);
    setSelectedMemberId("");
    setSelectedCategory("recognition");
    setPointsDeltaInput("0");
    setContent("");
    setIsModalOpen(true);
  };

  const openEditModal = (item: FeedbackItem) => {
    setEditingItem(item);
    setFormError(null);
    setSelectedMemberId(item.membershipId);
    setSelectedCategory(inferFeedbackCategory(item));
    setPointsDeltaInput(String(item.pointsDelta ?? 0));
    setContent(item.content);
    setIsModalOpen(true);
  };

  const handleDeleteEntry = async (item: FeedbackItem) => {
    if (deletingId) return;
    if (
      typeof window !== "undefined" &&
      !window.confirm(
        `Delete this feedback for ${formatDisplayName(item.memberName)}? Any linked point adjustment will also be removed.`
      )
    ) {
      return;
    }
    setDeletingId(item.id);
    setListError(null);
    try {
      if (onDeleteFeedback) {
        const res = await onDeleteFeedback(item.id);
        if (res && !res.ok) {
          setListError(res.error ?? "Failed to delete feedback.");
          return;
        }
      }
      setFeedbackList((prev) => prev.filter((f) => f.id !== item.id));
    } catch (err: unknown) {
      setListError(
        err instanceof Error ? err.message : "Failed to delete feedback."
      );
    } finally {
      setDeletingId(null);
    }
  };

  const selectedMember = useMemo(
    () => members.find((m) => m.id === selectedMemberId) ?? null,
    [members, selectedMemberId]
  );
  const canAwardPointsForSelected =
    canAwardPoints && (selectedMember?.canAwardPoints ?? true);

  const handleSaveEntry = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!content.trim() || isSubmitting) return;

    const targetMember = members.find((m) => m.id === selectedMemberId);
    if (!editingItem && !targetMember) {
      setFormError("Please search and select a target member.");
      return;
    }

    const allowPoints =
      canAwardPoints && (targetMember?.canAwardPoints ?? true);

    const parsedDelta = allowPoints
      ? parseInt(pointsDeltaInput.trim() === "" ? "0" : pointsDeltaInput, 10)
      : 0;
    if (allowPoints && Number.isNaN(parsedDelta)) {
      setFormError("Bonus / deduction must be a whole number (0 for none).");
      return;
    }
    if (allowPoints && parsedDelta > feedbackCaps.maxBonusPoints) {
      setFormError(
        `Feedback bonus cannot exceed +${feedbackCaps.maxBonusPoints} pts (season cap).`
      );
      return;
    }
    if (allowPoints && parsedDelta < -feedbackCaps.maxDeductionPoints) {
      setFormError(
        `Feedback deduction cannot exceed -${feedbackCaps.maxDeductionPoints} pts (season cap).`
      );
      return;
    }

    const effectiveCategory =
      !canCreateWarning &&
      FEEDBACK_CATEGORY_META[selectedCategory].requiresWarningAuthority
        ? "recognition"
        : selectedCategory;

    setIsSubmitting(true);
    setFormError(null);

    try {
      const meta = FEEDBACK_CATEGORY_META[effectiveCategory];
      if (editingItem) {
        if (onUpdateFeedback) {
          const res = await onUpdateFeedback({
            feedbackId: editingItem.id,
            category: effectiveCategory,
            content: content.trim(),
            pointsDelta: allowPoints ? parsedDelta : 0,
          });
          if (res && !res.ok) {
            setFormError(res.error ?? "Failed to update feedback.");
            return;
          }
        }
        setFeedbackList((prev) =>
          prev.map((f) =>
            f.id === editingItem.id
              ? {
                  ...f,
                  category: effectiveCategory,
                  pointsDelta: allowPoints ? parsedDelta : 0,
                  content: content.trim(),
                  isPublished: meta.visibility === "member",
                  isWarning:
                    effectiveCategory === "warning" ||
                    effectiveCategory === "internal_note",
                }
              : f
          )
        );
        setEditingItem(null);
        setIsModalOpen(false);
        setContent("");
        setSelectedCategory("recognition");
        setPointsDeltaInput("0");
        setSelectedMemberId("");
        return;
      }

      if (!targetMember) return;
      let createdId = `fb-${Date.now()}`;
      if (onAddFeedback) {
        const res = await onAddFeedback({
          membershipId: targetMember.id,
          category: effectiveCategory,
          content: content.trim(),
          pointsDelta: allowPoints ? parsedDelta : 0,
        });
        if (res && !res.ok) {
          setFormError(res.error ?? "Failed to save feedback.");
          return;
        }
        if (res && res.id) createdId = res.id;
      }

      const newItem: FeedbackItem = {
        id: createdId,
        membershipId: targetMember.id,
        memberName: targetMember.fullName,
        memberEmail: targetMember.email,
        committeeName: targetMember.committeeName,
        category: effectiveCategory,
        pointsDelta: allowPoints ? parsedDelta : 0,
        content: content.trim(),
        isPublished: meta.visibility === "member",
        isWarning:
          effectiveCategory === "warning" ||
          effectiveCategory === "internal_note",
        createdByName: currentUserName,
        createdAt: new Date().toISOString(),
        canEdit: true,
      };

      setFeedbackList((prev) => [newItem, ...prev]);
      setIsModalOpen(false);
      setContent("");
      setSelectedCategory("recognition");
      setPointsDeltaInput("0");
      setSelectedMemberId("");
    } catch (err: unknown) {
      setFormError(
        err instanceof Error ? err.message : "Failed to save feedback."
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 border-b border-border pb-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="font-heading text-2xl font-bold tracking-tight text-[#002855]">
            Feedback &amp; Warnings
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Send recognitions, excused-absence confirmations, official warnings,
            or hidden HR notes with optional capped point adjustments.
          </p>
        </div>

        <Button
          type="button"
          disabled={members.length === 0}
          onClick={openNewModal}
          className="inline-flex h-10 shrink-0 items-center gap-2 bg-[#772583] px-4 text-xs font-semibold text-white hover:bg-[#5a1b63]"
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          <span>Add Feedback</span>
        </Button>
      </div>

      {listError && (
        <div
          role="alert"
          className="rounded-md border border-[#ba0c2f]/30 bg-[#ba0c2f]/10 px-3 py-2 text-xs font-semibold text-[#ba0c2f]"
        >
          {listError}
        </div>
      )}

      {/* Compact visibility reminder */}
      {canCreateWarning && (
        <p className="flex items-center gap-2 text-xs text-muted-foreground">
          <Lock
            className="h-3.5 w-3.5 shrink-0 text-[#00629b]"
            aria-hidden="true"
          />
          <span>
            Hidden HR notes are never visible to the member, attendees, or
            committee heads.
          </span>
        </p>
      )}

      {/* Filter and Search Bar */}
      <Card className="border-border">
        <CardContent className="p-4">
          <div className="flex flex-col gap-3">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="relative flex-1">
                <Search className="absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  placeholder="Search by member, committee, or content..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="pl-9"
                />
              </div>

              {(canFilterAudience || committees.length > 1) && (
                <div className="flex flex-wrap items-center gap-2">
                  {canFilterAudience && (
                    <div
                      role="group"
                      aria-label="Filter feedback by audience"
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
                      aria-label="Filter feedback by committee"
                      value={committeeFilter}
                      onChange={(e) => setCommitteeFilter(e.target.value)}
                      className="h-9 min-w-0 max-w-full rounded-md border border-input bg-background px-2.5 text-xs font-semibold text-[#002855] shadow-xs focus-visible:outline-2 focus-visible:outline-[#00629b]"
                    >
                      <option value="all">All Committees</option>
                      {committees.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-input bg-[#fafafa] p-1">
              <button
                type="button"
                onClick={() => setActiveFilter("all")}
                className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                  activeFilter === "all"
                    ? "bg-[#772583] text-white"
                    : "text-foreground hover:bg-muted"
                }`}
              >
                All ({feedbackList.length})
              </button>
              <button
                type="button"
                onClick={() => setActiveFilter("member_visible")}
                className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                  activeFilter === "member_visible"
                    ? "bg-[#772583] text-white"
                    : "text-foreground hover:bg-muted"
                }`}
              >
                Sent to Member
              </button>
              {canCreateWarning && (
                <>
                  <button
                    type="button"
                    onClick={() => setActiveFilter("warnings")}
                    className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                      activeFilter === "warnings"
                        ? "bg-[#ba0c2f] text-white"
                        : "text-foreground hover:bg-muted"
                    }`}
                  >
                    Official Warnings
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveFilter("hidden")}
                    className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                      activeFilter === "hidden"
                        ? "bg-[#5a1b63] text-white"
                        : "text-foreground hover:bg-muted"
                    }`}
                  >
                    Hidden HR Notes
                  </button>
                </>
              )}
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Feedback Feed */}
      <div className="space-y-4">
        {filteredItems.length === 0 ? (
          <Card className="border-border">
            <CardContent className="p-8 text-center text-sm text-muted-foreground">
              No feedback entries found matching your filter.
            </CardContent>
          </Card>
        ) : (
          filteredItems.map((item) => {
            const cat = item.resolvedCategory;
            const meta = FEEDBACK_CATEGORY_META[cat];
            const style = CATEGORY_STYLES[cat];
            const delta = item.pointsDelta ?? 0;

            return (
              <Card
                key={item.id}
                className={`border transition-all ${style.cardClass}`}
              >
                <CardContent className="p-5">
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className="font-bold text-foreground"
                          title={getFullNameTitle(item.memberName)}
                        >
                          {formatDisplayName(item.memberName)}
                        </span>
                        <span className="text-xs text-muted-foreground">
                          · {item.committeeName}
                        </span>
                        {item.audience === "attendees" && (
                          <span className="inline-flex rounded-full border border-[#772583]/30 bg-[#f5edf7] px-1.5 py-0.25 text-[10px] font-semibold text-[#772583]">
                            Attendee
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-muted-foreground">
                        {item.memberEmail}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-semibold ${style.badgeClass}`}
                      >
                        <CategoryIcon category={cat} className="h-3 w-3" />
                        {meta.label}
                      </span>

                      {meta.visibility === "hidden" && (
                        <span className="inline-flex items-center gap-1 rounded-full border border-border bg-white px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
                          <EyeOff className="h-3 w-3" aria-hidden="true" />
                          Hidden from member
                        </span>
                      )}

                      {delta !== 0 && (
                        <span
                          className={
                            delta > 0
                              ? "inline-flex items-center gap-0.5 rounded-full border border-[#78be20]/40 bg-[#78be20]/10 px-2.5 py-0.5 font-mono text-xs font-bold text-[#1e6b0a]"
                              : "inline-flex items-center gap-0.5 rounded-full border border-[#ba0c2f]/30 bg-[#ba0c2f]/10 px-2.5 py-0.5 font-mono text-xs font-bold text-[#ba0c2f]"
                          }
                        >
                          {delta > 0 ? (
                            <ArrowUpRight
                              className="h-3 w-3"
                              aria-hidden="true"
                            />
                          ) : (
                            <ArrowDownRight
                              className="h-3 w-3"
                              aria-hidden="true"
                            />
                          )}
                          {delta > 0 ? `+${delta} pts` : `${delta} pts`}
                        </span>
                      )}
                    </div>
                  </div>

                  <p className="mt-3 whitespace-pre-wrap break-words text-sm leading-relaxed text-foreground">
                    {item.content}
                  </p>

                  <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t pt-3 text-xs text-muted-foreground">
                    <span className="tabular-nums">
                      Logged by {formatDisplayName(item.createdByName || "HR Team")} ·{" "}
                      {formatDisplayDateTime(item.createdAt)}
                    </span>
                    {item.canEdit && (onUpdateFeedback || onDeleteFeedback) && (
                      <div className="flex items-center gap-1.5">
                        {onUpdateFeedback && (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => openEditModal(item)}
                            className="h-7 gap-1 px-2 text-xs"
                          >
                            <Pencil className="h-3 w-3" aria-hidden="true" />
                            Edit
                          </Button>
                        )}
                        {onDeleteFeedback && (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            disabled={deletingId === item.id}
                            onClick={() => void handleDeleteEntry(item)}
                            className="h-7 gap-1 border-[#ba0c2f]/30 px-2 text-xs text-[#ba0c2f] hover:bg-[#ba0c2f]/10 hover:text-[#ba0c2f]"
                          >
                            <Trash2 className="h-3 w-3" aria-hidden="true" />
                            {deletingId === item.id ? "Deleting..." : "Delete"}
                          </Button>
                        )}
                      </div>
                    )}
                  </div>
                </CardContent>
              </Card>
            );
          })
        )}
      </div>

      {/* Add / Edit Feedback Modal Dialog */}
      {isModalOpen &&
        (() => {
          const activeMeta = FEEDBACK_CATEGORY_META[selectedCategory];
          const activeStyle = CATEGORY_STYLES[selectedCategory];
          const isInternalNote = selectedCategory === "internal_note";
          const currentDeltaNum = parseInt(
            pointsDeltaInput.trim() === "" ? "0" : pointsDeltaInput,
            10
          );
          const rawChipValues =
            selectedCategory === "recognition"
              ? [0, 5, 10, 15]
              : selectedCategory === "warning"
                ? [0, -5, -10, -15]
                : selectedCategory === "other" ||
                    selectedCategory === "excused_absence"
                  ? [0, 5, -5]
                  : [];
          const quickPointChips = rawChipValues.filter(
            (n) =>
              n >= -feedbackCaps.maxDeductionPoints &&
              n <= feedbackCaps.maxBonusPoints
          );

          const ctaMeta: Record<
            FeedbackCategory,
            { label: string; className: string }
          > = {
            recognition: {
              label: "Send Public Recognition",
              className: "bg-[#1e6b0a] hover:bg-[#175408]",
            },
            excused_absence: {
              label: "Log Excused Absence",
              className: "bg-[#007377] hover:bg-[#00595c]",
            },
            other: {
              label: "Send General Note",
              className: "bg-[#00629b] hover:bg-[#002855]",
            },
            warning: {
              label: "Issue Official Warning",
              className: "bg-[#ba0c2f] hover:bg-[#990a26]",
            },
            internal_note: {
              label: "Save Hidden HR Note",
              className: "bg-[#772583] hover:bg-[#5a1b63]",
            },
          };

          const cta = editingItem
            ? {
                label: "Save Changes",
                className: "bg-[#772583] hover:bg-[#5a1b63]",
              }
            : ctaMeta[selectedCategory];

          return (
            <div
              role="dialog"
              aria-modal="true"
              aria-label="Log Feedback or Official Warning"
              onClick={(e) => {
                if (e.target === e.currentTarget) setIsModalOpen(false);
              }}
              className="fixed inset-0 z-50 m-0! flex items-center justify-center bg-black/60 p-3 backdrop-blur-xs sm:p-4"
            >
              <div className="flex max-h-[90vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-border bg-white shadow-2xl">
                <div className="flex shrink-0 items-start justify-between gap-3 border-b border-border/70 bg-[#f8f9fb] px-5 py-4 sm:px-6">
                  <div className="min-w-0">
                    <h2 className="font-heading text-lg font-extrabold text-[#002855]">
                      {editingItem
                        ? `Edit Feedback · ${formatDisplayName(editingItem.memberName)}`
                        : "Log Feedback"}
                    </h2>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      Choose a category — visibility and action update
                      automatically.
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
                  onSubmit={handleSaveEntry}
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

                    {!editingItem && (
                      <div>
                        <label
                          htmlFor="fbMemberCombobox"
                          className="block font-heading text-xs font-bold text-[#002855]"
                        >
                          Person
                        </label>
                        <div className="mt-1.5">
                          <MemberCombobox
                            id="fbMemberCombobox"
                            ariaLabel="Select member"
                            options={members}
                            value={selectedMemberId}
                            onChange={setSelectedMemberId}
                            placeholder="Search by name, email, phone, or committee..."
                            required
                          />
                        </div>
                      </div>
                    )}

                    {/* Compact Category Pills + Live Visibility Banner */}
                    <div className="space-y-2">
                      <span className="block font-heading text-xs font-bold text-[#002855]">
                        Category
                      </span>
                      <div
                        role="radiogroup"
                        aria-label="Feedback category"
                        className="flex flex-wrap gap-1.5"
                      >
                        {availableCategories.map((cat) => {
                          const meta = FEEDBACK_CATEGORY_META[cat];
                          const style = CATEGORY_STYLES[cat];
                          const isSelected = selectedCategory === cat;
                          return (
                            <button
                              key={cat}
                              type="button"
                              role="radio"
                              aria-checked={isSelected}
                              onClick={() => {
                                setSelectedCategory(cat);
                                if (cat === "internal_note") {
                                  setPointsDeltaInput("0");
                                }
                              }}
                              className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-bold transition-colors ${
                                isSelected
                                  ? style.radioActiveClass
                                  : "border-border bg-white text-muted-foreground hover:bg-muted/40 hover:text-[#002855]"
                              }`}
                            >
                              <CategoryIcon
                                category={cat}
                                className="h-3.5 w-3.5 shrink-0"
                              />
                              <span>{meta.label}</span>
                            </button>
                          );
                        })}
                      </div>

                      <div
                        className={`rounded-lg border px-3 py-2 text-xs font-semibold ${activeStyle.badgeClass}`}
                      >
                        {activeMeta.visibilitySummary}
                      </div>
                    </div>

                    {/* Message Textarea (front and center) */}
                    <div>
                      <label
                        htmlFor="contentInput"
                        className="block font-heading text-xs font-bold text-[#002855]"
                      >
                        Feedback Content
                      </label>
                      <textarea
                        id="contentInput"
                        rows={3}
                        value={content}
                        onChange={(e) => setContent(e.target.value)}
                        placeholder="Write clear, actionable feedback, recognition, excuse confirmation, or warning details..."
                        className="mt-1.5 block w-full rounded-xl border border-input bg-white p-2.5 text-sm shadow-xs focus-visible:outline-2 focus-visible:outline-[#772583]"
                        required
                      />
                    </div>

                    {/* Optional Points Row (hidden for private HR notes so ledger never leaks) */}
                    {canAwardPointsForSelected && !isInternalNote ? (
                      <div className="space-y-2 rounded-xl border border-border bg-[#f8f9fb] p-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <label
                            htmlFor="fbPointsDelta"
                            className="font-heading text-xs font-bold text-[#002855]"
                          >
                            Optional Bonus / Deduction (pts)
                          </label>
                          <span className="text-[11px] text-muted-foreground tabular-nums">
                            −{feedbackCaps.maxDeductionPoints} to +
                            {feedbackCaps.maxBonusPoints} pts
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          {quickPointChips.length > 0 && (
                            <div className="flex flex-wrap gap-1.5">
                              {quickPointChips.map((n) => {
                                const active = currentDeltaNum === n;
                                return (
                                  <button
                                    key={n}
                                    type="button"
                                    onClick={() =>
                                      setPointsDeltaInput(String(n))
                                    }
                                    className={`rounded-full border px-2.5 py-1 font-mono text-xs font-bold transition-colors ${
                                      active
                                        ? "border-[#772583] bg-[#772583] text-white"
                                        : "border-border bg-white text-muted-foreground hover:border-[#772583]/40 hover:text-[#002855]"
                                    }`}
                                  >
                                    {n === 0
                                      ? "No points"
                                      : n > 0
                                        ? `+${n}`
                                        : `${n}`}
                                  </button>
                                );
                              })}
                            </div>
                          )}
                          <Input
                            id="fbPointsDelta"
                            type="number"
                            min={-feedbackCaps.maxDeductionPoints}
                            max={feedbackCaps.maxBonusPoints}
                            value={pointsDeltaInput}
                            onChange={(e) =>
                              setPointsDeltaInput(e.target.value)
                            }
                            className="h-8 w-24 rounded-lg bg-white font-mono text-xs font-bold"
                          />
                        </div>
                      </div>
                    ) : !canAwardPointsForSelected ? (
                      <p className="rounded-lg border border-border bg-[#f8f9fb] px-3 py-2 text-xs text-muted-foreground">
                        {canAwardPoints &&
                        selectedMember?.canAwardPoints === false
                          ? "Points cannot be awarded or deducted for this role from this scope. Feedback logged here carries 0 point change."
                          : "Point bonuses and deductions are managed by authorized reviewers for eligible roles. Feedback logged here carries 0 point change."}
                      </p>
                    ) : null}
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
                      className={`h-9 px-4 text-xs font-bold text-white ${cta.className}`}
                    >
                      {isSubmitting ? "Saving..." : cta.label}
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
