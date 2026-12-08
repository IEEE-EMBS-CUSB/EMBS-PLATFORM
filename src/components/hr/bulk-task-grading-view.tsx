"use client";

import { useState } from "react";
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  Pencil,
  Trash2,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { formatDisplayName, getFullNameTitle } from "@/lib/display-name";
import {
  formatCairoDateTimeLocal,
  formatDisplayDateTime,
  parseTaskDueAt,
} from "@/lib/format";
import {
  calculateRubricPoints,
  DEFAULT_SEASON_SETTINGS,
  type SeasonGradingSettings,
  type TaskCompletionMode,
} from "@/lib/season-settings";

export interface TaskHeaderRef {
  id: string;
  title: string;
  description?: string | null;
  dueAt?: string | null;
  workType?: "assignment" | "task";
  completionMode?: TaskCompletionMode;
  committeeName: string;
  maxPoints: number;
}

export interface SubmissionGradingItem {
  submissionId?: string;
  membershipId: string;
  memberName: string;
  effortScore: number | null;
  qualityScore: number | null;
  timelinessScore: number | null;
  totalPoints: number | null;
  notes: string;
  submissionUrl?: string | null;
  submissionText?: string | null;
  submittedAt?: string | null;
  gradedAt?: string | null;
  completed?: boolean;
  canGrade?: boolean;
}

interface BulkTaskGradingViewProps {
  task: TaskHeaderRef;
  submissions: SubmissionGradingItem[];
  gradingWeights?: SeasonGradingSettings;
  collapsible?: boolean;
  defaultExpanded?: boolean;
  readOnly?: boolean;
  canManageTask?: boolean;
  onGrade?: (input: {
    submissionId: string;
    effortScore: number;
    qualityScore: number;
    timelinessScore: number;
    notes?: string;
  }) => Promise<{ ok: boolean; error?: string } | void>;
  onToggleTask?: (input: {
    submissionId: string;
    completed: boolean;
  }) => Promise<
    | { ok: boolean; completed?: boolean; totalPoints?: number; error?: string }
    | void
  >;
  onUpdateTask?: (input: {
    taskId: string;
    title: string;
    description?: string | null;
    dueAt: string;
    maxPoints: number;
  }) => Promise<{ ok: boolean; error?: string } | void>;
  onDeleteTask?: (
    taskId: string
  ) => Promise<{ ok: boolean; error?: string } | void>;
}

function isSafeHttpUrl(url: string | null | undefined): url is string {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

function isSubmissionSubmitted(sub: SubmissionGradingItem): boolean {
  return Boolean(
    sub.submittedAt ||
      sub.submissionUrl?.trim() ||
      sub.submissionText?.trim()
  );
}

export function BulkTaskGradingView({
  task,
  submissions: initialSubmissions,
  gradingWeights = DEFAULT_SEASON_SETTINGS.grading,
  collapsible = false,
  defaultExpanded = true,
  readOnly = false,
  canManageTask,
  onGrade,
  onToggleTask,
  onUpdateTask,
  onDeleteTask,
}: BulkTaskGradingViewProps) {
  const [taskState, setTaskState] = useState(task);
  const [prevTaskProp, setPrevTaskProp] = useState(task);
  if (task !== prevTaskProp) {
    setPrevTaskProp(task);
    setTaskState(task);
  }
  const [deleted, setDeleted] = useState(false);
  const [editModalOpen, setEditModalOpen] = useState(false);
  const [editTitle, setEditTitle] = useState(task.title);
  const [editDescription, setEditDescription] = useState(task.description ?? "");
  const [editDueAt, setEditDueAt] = useState(
    formatCairoDateTimeLocal(task.dueAt)
  );
  const [editMaxPoints, setEditMaxPoints] = useState(String(task.maxPoints));
  const [editSaving, setEditSaving] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  const [deletingTask, setDeletingTask] = useState(false);
  const [submissions, setSubmissions] = useState(initialSubmissions);
  const [prevInitialSubmissions, setPrevInitialSubmissions] =
    useState(initialSubmissions);
  const [isExpanded, setIsExpanded] = useState(defaultExpanded);
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
  const [dirtyIds, setDirtyIds] = useState<Set<string>>(() => new Set());
  const [savedNotification, setSavedNotification] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);

  if (initialSubmissions !== prevInitialSubmissions) {
    setPrevInitialSubmissions(initialSubmissions);
    setSubmissions(initialSubmissions);
    setDirtyIds(new Set());
    setHasUnsavedChanges(false);
  }

  const effectiveCanManageTask = canManageTask ?? !readOnly;
  const isCheckableTask = taskState.workType === "task";
  const isHrOnlyTask = taskState.completionMode === "hr_only";
  const completedCount = submissions.filter((sub) =>
    Boolean(sub.completed ?? (sub.totalPoints !== null && sub.totalPoints > 0))
  ).length;
  const submittedCount = submissions.filter(isSubmissionSubmitted).length;
  const gradedCount = submissions.filter((sub) => sub.totalPoints !== null).length;
  const pendingGradingCount = isCheckableTask
    ? 0
    : submissions.filter(
        (sub) =>
          sub.canGrade !== false &&
          isSubmissionSubmitted(sub) &&
          sub.totalPoints === null
      ).length;
  const pendingVerifyCount =
    isCheckableTask && isHrOnlyTask
      ? submissions.filter((sub) => {
          const isDone = Boolean(
            sub.completed ?? (sub.totalPoints !== null && sub.totalPoints > 0)
          );
          return sub.canGrade !== false && !isDone;
        }).length
      : 0;
  const attentionCount = readOnly
    ? 0
    : isCheckableTask
      ? pendingVerifyCount
      : pendingGradingCount;

  const handleScoreChange = (
    idx: number,
    field: "effortScore" | "qualityScore" | "timelinessScore",
    val: string
  ) => {
    const parsed = parseInt(val, 10);
    const num =
      val === "" || Number.isNaN(parsed)
        ? null
        : Math.min(5, Math.max(0, parsed));

    setSubmissions((prev) => {
      const copy = [...prev];
      const item = { ...copy[idx], [field]: num };
      if (
        item.effortScore !== null &&
        item.qualityScore !== null &&
        item.timelinessScore !== null
      ) {
        item.totalPoints = calculateRubricPoints({
          effortScore: item.effortScore,
          qualityScore: item.qualityScore,
          timelinessScore: item.timelinessScore,
          maxPoints: taskState.maxPoints,
          grading: gradingWeights,
        });
      } else {
        item.totalPoints = null;
      }
      copy[idx] = item;
      return copy;
    });
    const rowKey = submissions[idx]?.submissionId ?? submissions[idx]?.membershipId;
    if (rowKey) {
      setDirtyIds((prev) => {
        const next = new Set(prev);
        next.add(rowKey);
        return next;
      });
    }
    setHasUnsavedChanges(true);
    setSavedNotification(false);
    setSaveError(null);
  };

  const handleNotesChange = (idx: number, value: string) => {
    setSubmissions((prev) => {
      const copy = [...prev];
      copy[idx] = { ...copy[idx], notes: value };
      return copy;
    });
    const rowKey = submissions[idx]?.submissionId ?? submissions[idx]?.membershipId;
    if (rowKey) {
      setDirtyIds((prev) => {
        const next = new Set(prev);
        next.add(rowKey);
        return next;
      });
    }
    setHasUnsavedChanges(true);
    setSavedNotification(false);
  };

  const handleToggleChecklist = async (idx: number, nextCompleted: boolean) => {
    const sub = submissions[idx];
    if (!sub?.submissionId) return;

    const prevSub = sub;
    const nowIso = new Date().toISOString();
    setSaveError(null);
    setTogglingId(sub.submissionId);

    setSubmissions((prev) => {
      const copy = [...prev];
      copy[idx] = {
        ...copy[idx],
        completed: nextCompleted,
        totalPoints: nextCompleted ? taskState.maxPoints : null,
        submittedAt: nextCompleted ? copy[idx].submittedAt ?? nowIso : null,
        gradedAt: nextCompleted ? copy[idx].gradedAt ?? nowIso : null,
      };
      return copy;
    });

    try {
      if (onToggleTask) {
        const res = await onToggleTask({
          submissionId: sub.submissionId,
          completed: nextCompleted,
        });
        if (res && !res.ok) {
          setSubmissions((prev) => {
            const copy = [...prev];
            copy[idx] = prevSub;
            return copy;
          });
          setSaveError(
            res.error ?? `Failed to update task for ${sub.memberName}.`
          );
        }
      }
    } catch (err: unknown) {
      setSubmissions((prev) => {
        const copy = [...prev];
        copy[idx] = prevSub;
        return copy;
      });
      setSaveError(
        err instanceof Error ? err.message : "Failed to update task completion."
      );
    } finally {
      setTogglingId(null);
    }
  };

  const handleSaveAll = async () => {
    if (!onGrade) return;
    setIsSaving(true);
    setSaveError(null);
    setSavedNotification(false);

    const partialRow = submissions.find((sub) => {
      if (readOnly || sub.canGrade === false) return false;
      const filledCount = [
        sub.effortScore,
        sub.qualityScore,
        sub.timelinessScore,
      ].filter((s) => s !== null).length;
      return filledCount > 0 && filledCount < 3;
    });
    if (partialRow) {
      setSaveError(
        `Please fill all three scores (0-5) for ${partialRow.memberName} or leave all blank.`
      );
      setIsSaving(false);
      return;
    }

    const gradableRows = submissions.filter((sub) => {
      const rowKey = sub.submissionId ?? sub.membershipId;
      return (
        Boolean(sub.submissionId) &&
        !readOnly &&
        sub.canGrade !== false &&
        dirtyIds.has(rowKey) &&
        sub.effortScore !== null &&
        sub.qualityScore !== null &&
        sub.timelinessScore !== null
      );
    });
    if (gradableRows.length === 0) {
      setSaveError("Modify or enter scores (0-5) for at least one member before saving.");
      setIsSaving(false);
      return;
    }

    try {
      for (const sub of gradableRows) {
        if (!sub.submissionId) continue;
        const res = await onGrade({
          submissionId: sub.submissionId,
          effortScore: sub.effortScore!,
          qualityScore: sub.qualityScore!,
          timelinessScore: sub.timelinessScore!,
          notes: sub.notes,
        });
        if (res && !res.ok) {
          setSaveError(res.error ?? `Failed to save grade for ${sub.memberName}.`);
          return;
        }
      }
      const gradedIds = new Set(
        gradableRows.map((r) => r.submissionId).filter(Boolean)
      );
      const gradedIso = new Date().toISOString();
      setSubmissions((prev) =>
        prev.map((row) =>
          row.submissionId && gradedIds.has(row.submissionId)
            ? { ...row, gradedAt: row.gradedAt ?? gradedIso }
            : row
        )
      );
      setDirtyIds((prev) => {
        const next = new Set(prev);
        for (const r of gradableRows) {
          const key = r.submissionId ?? r.membershipId;
          next.delete(key);
        }
        return next;
      });
      setHasUnsavedChanges(false);
      setSavedNotification(true);
      setTimeout(() => setSavedNotification(false), 3000);
    } catch (err: unknown) {
      setSaveError(
        err instanceof Error ? err.message : "Failed to save grades."
      );
    } finally {
      setIsSaving(false);
    }
  };

  const handleSaveTaskEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onUpdateTask || editSaving) return;
    const pts = parseInt(editMaxPoints, 10);
    if (!editTitle.trim()) {
      setEditError("Title is required.");
      return;
    }
    if (Number.isNaN(pts) || pts < 1 || pts > 1000) {
      setEditError("Max points must be between 1 and 1000.");
      return;
    }
    setEditSaving(true);
    setEditError(null);
    try {
      const parsedDue = parseTaskDueAt(editDueAt);
      if (!parsedDue) {
        setEditError("A valid deadline is required.");
        return;
      }
      const isoDue = parsedDue.toISOString();
      const res = await onUpdateTask({
        taskId: taskState.id,
        title: editTitle.trim(),
        description: editDescription.trim() || null,
        dueAt: isoDue,
        maxPoints: pts,
      });
      if (res && !res.ok) {
        setEditError(res.error ?? "Failed to update item.");
        return;
      }
      setTaskState((prev) => ({
        ...prev,
        title: editTitle.trim(),
        description: editDescription.trim() || null,
        dueAt: isoDue,
        maxPoints: pts,
      }));
      setEditModalOpen(false);
    } catch (err: unknown) {
      setEditError(
        err instanceof Error ? err.message : "Failed to update item."
      );
    } finally {
      setEditSaving(false);
    }
  };

  const handleDeleteTask = async () => {
    if (!onDeleteTask || deletingTask) return;
    if (
      typeof window !== "undefined" &&
      !window.confirm(
        `Delete "${taskState.title}"? All submissions and linked points for this item will be removed.`
      )
    ) {
      return;
    }
    setDeletingTask(true);
    setSaveError(null);
    try {
      const res = await onDeleteTask(taskState.id);
      if (res && !res.ok) {
        setSaveError(res.error ?? "Failed to delete item.");
        return;
      }
      setDeleted(true);
    } catch (err: unknown) {
      setSaveError(
        err instanceof Error ? err.message : "Failed to delete item."
      );
    } finally {
      setDeletingTask(false);
    }
  };

  if (deleted) {
    return null;
  }

  const wrapCollapsible = (body: React.ReactNode) => {
    if (!collapsible) return body;

    const totalCount = submissions.length;
    const allTasksDone = isCheckableTask && totalCount > 0 && completedCount === totalCount;
    const gradedDenominator = Math.max(submittedCount, gradedCount);
    const allSubmittedGraded =
      !isCheckableTask &&
      gradedDenominator > 0 &&
      gradedCount >= gradedDenominator;

    return (
      <div
        className={`overflow-hidden rounded-xl border bg-white shadow-xs transition-colors hover:border-[#772583]/40 ${
          attentionCount > 0 ? "border-[#772583]/45" : "border-border"
        }`}
      >
        <button
          type="button"
          aria-expanded={isExpanded}
          onClick={() => setIsExpanded((prev) => !prev)}
          className="flex w-full flex-col gap-2.5 px-4 py-3.5 text-left transition-colors hover:bg-[#f8f9fb] focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[#772583] sm:flex-row sm:items-center sm:justify-between sm:gap-3 sm:px-5"
        >
          <div className="flex min-w-0 items-start gap-2.5 sm:items-center sm:gap-3">
            {isExpanded ? (
              <ChevronDown
                className="mt-0.5 h-4 w-4 shrink-0 text-[#772583] sm:mt-0"
                aria-hidden="true"
              />
            ) : (
              <ChevronRight
                className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground sm:mt-0"
                aria-hidden="true"
              />
            )}
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
                <span
                  className={
                    isCheckableTask
                      ? "inline-flex shrink-0 rounded-full bg-[#f5edf7] px-2 py-0.5 text-[11px] font-semibold text-[#5a1b63]"
                      : "inline-flex shrink-0 rounded-full bg-[#ebf3f8] px-2 py-0.5 text-[11px] font-semibold text-[#00629b]"
                  }
                >
                  {isCheckableTask ? "Task" : "Assignment"}
                </span>
                {isCheckableTask && (
                  <span
                    className={
                      isHrOnlyTask
                        ? "inline-flex shrink-0 rounded-full bg-[#002855]/10 px-2 py-0.5 text-[11px] font-semibold text-[#002855]"
                        : "inline-flex shrink-0 rounded-full bg-[#eef8e0] px-2 py-0.5 text-[11px] font-semibold text-[#2f600b]"
                    }
                  >
                    {isHrOnlyTask ? "HR-Only" : "Self-Report"}
                  </span>
                )}
                {readOnly && (
                  <span className="inline-flex shrink-0 rounded-full bg-muted px-2 py-0.5 text-[11px] font-semibold text-muted-foreground">
                    Read-only
                  </span>
                )}
              </div>
              <p className="mt-1 break-words font-heading text-sm font-bold leading-snug text-[#002855]">
                {taskState.title}
              </p>
              <p className="mt-0.5 break-words text-xs text-muted-foreground tabular-nums">
                {taskState.committeeName}
                {taskState.dueAt && (
                  <span> · Due {formatDisplayDateTime(taskState.dueAt)}</span>
                )}
              </p>
            </div>
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-1.5 pl-6.5 sm:justify-end sm:gap-2 sm:pl-0">
            {attentionCount > 0 && (
              <span
                className="inline-flex items-center rounded-full bg-[#772583] px-2.5 py-0.5 text-[11px] font-bold tabular-nums text-white"
              >
                {attentionCount} {isCheckableTask ? "to verify" : "to grade"}
              </span>
            )}
            {isCheckableTask ? (
              <span
                className={
                  allTasksDone
                    ? "inline-flex rounded-full bg-[#eef8e0] px-2.5 py-0.5 text-xs font-semibold tabular-nums text-[#2f600b]"
                    : "inline-flex rounded-full bg-muted px-2.5 py-0.5 text-xs font-semibold tabular-nums text-[#002855]"
                }
              >
                {completedCount} / {totalCount} completed
              </span>
            ) : (
              <>
                <span className="inline-flex rounded-full bg-muted px-2.5 py-0.5 text-xs font-semibold tabular-nums text-[#002855]">
                  Submitted {submittedCount}/{totalCount}
                </span>
                <span
                  className={
                    allSubmittedGraded
                      ? "inline-flex rounded-full bg-[#eef8e0] px-2.5 py-0.5 text-xs font-semibold tabular-nums text-[#2f600b]"
                      : "inline-flex rounded-full bg-muted px-2.5 py-0.5 text-xs font-semibold tabular-nums text-[#002855]"
                  }
                >
                  Graded {gradedCount}/{gradedDenominator}
                </span>
              </>
            )}
            <span className="hidden font-mono text-xs font-bold tabular-nums text-muted-foreground sm:inline">
              {taskState.maxPoints} pts
            </span>
          </div>
        </button>

        {isExpanded && (
          <div className="border-t border-border/80 bg-[#fcfcfd] p-4 sm:p-5">
            {effectiveCanManageTask && (onUpdateTask || onDeleteTask) && (
              <div className="mb-3 flex flex-wrap items-center justify-end gap-2">
                {onUpdateTask && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      setEditTitle(taskState.title);
                      setEditDescription(taskState.description ?? "");
                      setEditDueAt(formatCairoDateTimeLocal(taskState.dueAt));
                      setEditMaxPoints(String(taskState.maxPoints));
                      setEditError(null);
                      setEditModalOpen(true);
                    }}
                    className="h-8 gap-1.5 text-xs"
                  >
                    <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                    Edit {isCheckableTask ? "Task" : "Assignment"}
                  </Button>
                )}
                {onDeleteTask && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={deletingTask}
                    onClick={() => void handleDeleteTask()}
                    className="h-8 gap-1.5 border-[#ba0c2f]/30 text-xs text-[#ba0c2f] hover:bg-[#ba0c2f]/10 hover:text-[#ba0c2f]"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    {deletingTask ? "Deleting..." : "Delete"}
                  </Button>
                )}
              </div>
            )}
            {body}
          </div>
        )}

        {editModalOpen && (
          <div
            role="dialog"
            aria-modal="true"
            aria-label={`Edit ${isCheckableTask ? "Task" : "Assignment"}`}
            onClick={(e) => {
              if (e.target === e.currentTarget && !editSaving) {
                setEditModalOpen(false);
              }
            }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          >
            <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-xl border border-border bg-white p-6 shadow-xl">
              <div className="flex items-center justify-between border-b pb-3">
                <h3 className="font-heading text-base font-bold text-[#002855]">
                  Edit {isCheckableTask ? "Task" : "Assignment"}
                </h3>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  aria-label="Close modal"
                  onClick={() => setEditModalOpen(false)}
                  className="h-8 w-8 p-0"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </Button>
              </div>
              <form onSubmit={handleSaveTaskEdit} className="mt-4 space-y-3.5">
                {editError && (
                  <div
                    role="alert"
                    className="rounded-md bg-[#ba0c2f]/10 p-2.5 text-xs font-semibold text-[#ba0c2f]"
                  >
                    {editError}
                  </div>
                )}
                <div>
                  <label
                    htmlFor={`edit-task-title-${taskState.id}`}
                    className="block text-xs font-semibold text-[#002855]"
                  >
                    Title
                  </label>
                  <Input
                    id={`edit-task-title-${taskState.id}`}
                    required
                    value={editTitle}
                    onChange={(e) => setEditTitle(e.target.value)}
                    className="mt-1 h-9 text-sm"
                  />
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor={`edit-task-due-${taskState.id}`}
                      className="block text-xs font-semibold text-[#002855]"
                    >
                      Deadline
                    </label>
                    <Input
                      id={`edit-task-due-${taskState.id}`}
                      type="datetime-local"
                      required
                      value={editDueAt}
                      onChange={(e) => setEditDueAt(e.target.value)}
                      className="mt-1 h-9 text-xs"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor={`edit-task-pts-${taskState.id}`}
                      className="block text-xs font-semibold text-[#002855]"
                    >
                      Max Points
                    </label>
                    <Input
                      id={`edit-task-pts-${taskState.id}`}
                      type="number"
                      min={1}
                      max={1000}
                      required
                      value={editMaxPoints}
                      onChange={(e) => setEditMaxPoints(e.target.value)}
                      className="mt-1 h-9 text-sm"
                    />
                  </div>
                </div>
                <div>
                  <label
                    htmlFor={`edit-task-desc-${taskState.id}`}
                    className="block text-xs font-semibold text-[#002855]"
                  >
                    Instructions / Description
                  </label>
                  <textarea
                    id={`edit-task-desc-${taskState.id}`}
                    rows={4}
                    value={editDescription}
                    onChange={(e) => setEditDescription(e.target.value)}
                    placeholder="Assignment instructions or guidelines..."
                    className="mt-1 w-full rounded-lg border border-input bg-white px-3 py-2 text-xs leading-relaxed text-foreground focus:outline-2 focus:outline-[#772583]"
                  />
                </div>
                <div className="flex justify-end gap-2 pt-2">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setEditModalOpen(false)}
                    disabled={editSaving}
                    className="h-9 text-xs"
                  >
                    Cancel
                  </Button>
                  <Button
                    type="submit"
                    disabled={editSaving}
                    className="h-9 bg-[#772583] px-4 text-xs font-semibold text-white hover:bg-[#5a1b63]"
                  >
                    {editSaving ? "Saving..." : "Save changes"}
                  </Button>
                </div>
              </form>
            </div>
          </div>
        )}
      </div>
    );
  };

  if (initialSubmissions.length === 0) {
    return wrapCollapsible(
      <div className="rounded-lg border border-border bg-white p-6 text-center text-sm text-muted-foreground">
        No submissions to grade for this task.
      </div>
    );
  }

  if (isCheckableTask) {
    return wrapCollapsible(
      <div className="space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div>
            {!collapsible && (
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="font-heading text-xl font-bold tracking-tight text-[#002855]">
                  Task Completion Checklist
                </h2>
                <span className="inline-flex rounded-full bg-[#f5edf7] px-2.5 py-0.5 text-[11px] font-semibold text-[#5a1b63]">
                  Task
                </span>
                <span
                  className={
                    isHrOnlyTask
                      ? "inline-flex rounded-full bg-[#002855]/10 px-2.5 py-0.5 text-[11px] font-semibold text-[#002855]"
                      : "inline-flex rounded-full bg-[#eef8e0] px-2.5 py-0.5 text-[11px] font-semibold text-[#2f600b]"
                  }
                >
                  {isHrOnlyTask ? "HR-Only" : "Self-Report"}
                </span>
              </div>
            )}
            <p className="mt-0.5 text-xs text-muted-foreground">
              {taskState.title} · {taskState.committeeName} ({taskState.maxPoints} pts on
              completion).{" "}
              {isHrOnlyTask
                ? "HR-only verification: only HR or the assigner can mark this task completed."
                : "Members can self-check on their portal, or HR can toggle below."}
            </p>
            {taskState.description?.trim() && (
              <p className="mt-1.5 whitespace-pre-wrap break-words rounded-md border border-border/70 bg-white px-3 py-2 text-xs leading-relaxed text-foreground">
                {taskState.description}
              </p>
            )}
          </div>
          {saveError && (
            <span role="alert" className="text-xs font-semibold text-[#ba0c2f]">
              {saveError}
            </span>
          )}
        </div>

        <Card className="overflow-hidden border-border bg-white shadow-xs">
          <CardContent className="p-0">
            <div className="hidden border-b border-border bg-[#f8f9fb] px-4 py-2.5 text-xs font-bold text-[#002855] sm:grid sm:grid-cols-[minmax(0,1fr)_112px_96px] sm:items-center sm:gap-3">
              <span>Member</span>
              <span>Status</span>
              <span className="text-right">Points</span>
            </div>
            <div className="divide-y divide-border/70">
              {submissions.map((sub, idx) => {
                const rowReadOnly = readOnly || sub.canGrade === false;
                const isDone = Boolean(
                  sub.completed ?? (sub.totalPoints !== null && sub.totalPoints > 0)
                );
                const markedTimestamp = sub.submittedAt ?? sub.gradedAt ?? null;
                return (
                  <div
                    key={sub.membershipId}
                    className="flex flex-wrap items-center justify-between gap-2.5 px-4 py-3 sm:grid sm:grid-cols-[minmax(0,1fr)_112px_96px] sm:gap-3"
                  >
                    <div className="flex min-w-0 items-start gap-2.5">
                      {!rowReadOnly && (
                        <input
                          type="checkbox"
                          checked={isDone}
                          disabled={!sub.submissionId || togglingId === sub.submissionId}
                          onChange={(e) =>
                            handleToggleChecklist(idx, e.target.checked)
                          }
                          aria-label={`Mark ${taskState.title} completed for ${sub.memberName}`}
                          className="mt-0.5 h-4 w-4 shrink-0 cursor-pointer rounded border-border accent-[#772583]"
                        />
                      )}
                      <div className="min-w-0">
                        <span
                          className="block truncate font-heading text-sm font-bold text-[#002855]"
                          title={getFullNameTitle(sub.memberName)}
                        >
                          {formatDisplayName(sub.memberName)}
                        </span>
                        {markedTimestamp && (
                          <span className="mt-0.5 block text-[11px] text-muted-foreground tabular-nums">
                            Marked {formatDisplayDateTime(markedTimestamp)}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-2 sm:contents">
                      <span
                        className={
                          isDone
                            ? "inline-flex rounded-full bg-[#eef8e0] px-2.5 py-0.5 text-xs font-semibold text-[#2f600b]"
                            : "inline-flex rounded-full bg-muted px-2.5 py-0.5 text-xs font-semibold text-muted-foreground"
                        }
                      >
                        {isDone ? "Completed" : "Pending"}
                      </span>
                      <span className="text-right font-heading text-sm font-bold text-[#002855] tabular-nums">
                        {isDone
                          ? `${sub.totalPoints ?? taskState.maxPoints} pts`
                          : `0 / ${taskState.maxPoints} pts`}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          </CardContent>
        </Card>
      </div>
    );
  }

  return wrapCollapsible(
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          {!collapsible && (
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-heading text-xl font-bold tracking-tight text-[#002855]">
                Grading
              </h2>
              <span className="inline-flex rounded-full bg-[#ebf3f8] px-2.5 py-0.5 text-[11px] font-semibold text-[#00629b]">
                Assignment
              </span>
            </div>
          )}
          <p className="mt-0.5 text-xs text-muted-foreground">
            {!collapsible && `${taskState.title} · ${taskState.committeeName} · `}
            Max {taskState.maxPoints} pts · 0–5 scale (Effort ×
            {gradingWeights.effortWeight}, Quality ×{gradingWeights.qualityWeight}
            , Timeliness ×{gradingWeights.timelinessWeight})
            {readOnly ? " · Read-only" : ""}
          </p>
          {taskState.description?.trim() && (
            <p className="mt-1.5 whitespace-pre-wrap break-words rounded-md border border-border/70 bg-white px-3 py-2 text-xs leading-relaxed text-foreground">
              {taskState.description}
            </p>
          )}
        </div>

        {!readOnly && (
          <div className="flex flex-wrap items-center gap-2">
            {hasUnsavedChanges && !isSaving && (
              <span className="text-xs font-medium text-muted-foreground">
                Unsaved changes
              </span>
            )}
            {onGrade && (
              <Button
                type="button"
                onClick={handleSaveAll}
                disabled={isSaving}
                className="h-9 bg-[#772583] px-4 text-xs font-semibold text-white hover:bg-[#5a1b63]"
              >
                {isSaving ? "Saving..." : "Save Grades"}
              </Button>
            )}
            {saveError && (
              <span role="alert" className="text-xs font-semibold text-[#ba0c2f]">
                {saveError}
              </span>
            )}
            {savedNotification && (
              <span className="inline-flex items-center gap-1.5 rounded-lg bg-[#ebf3f8] px-3 py-1.5 text-xs font-semibold text-[#00629b]">
                <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                Saved
              </span>
            )}
          </div>
        )}
      </div>

      <Card className="overflow-hidden border-border bg-white shadow-xs">
        <CardContent className="p-0">
          {/* Desktop column header */}
          <div className="hidden border-b border-border bg-[#f8f9fb] px-4 py-2.5 font-heading text-xs font-bold text-[#002855] lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_236px_74px_minmax(0,1.4fr)] lg:items-center lg:gap-3">
            <span>Member</span>
            <span>Submission</span>
            <div className="grid grid-cols-3 gap-1.5 text-center">
              <span>Effort</span>
              <span>Quality</span>
              <span>Time</span>
            </div>
            <span className="text-right">Total</span>
            <span>Feedback Notes</span>
          </div>

          <div className="divide-y divide-border/80">
            {submissions.map((sub, idx) => {
              const rowReadOnly = readOnly || sub.canGrade === false;
              const safeUrl = isSafeHttpUrl(sub.submissionUrl)
                ? sub.submissionUrl
                : null;
              return (
                <div
                  key={sub.membershipId}
                  className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-2 gap-y-3 p-3.5 sm:p-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_236px_74px_minmax(0,1.4fr)] lg:items-start lg:gap-3"
                >
                  {/* Member name */}
                  <div className="min-w-0 lg:order-1">
                    <span
                      className="font-heading text-sm font-bold text-[#002855]"
                      title={getFullNameTitle(sub.memberName)}
                    >
                      {formatDisplayName(sub.memberName)}
                    </span>
                  </div>

                  {/* Total points (single DOM node: pill top-right on mobile, aligned col 4 on desktop) */}
                  <div className="shrink-0 justify-self-end rounded-full bg-[#f5edf7] px-2 py-0.5 font-heading text-xs font-bold text-[#5a1b63] tabular-nums lg:order-4 lg:justify-self-stretch lg:rounded-none lg:bg-transparent lg:px-0 lg:pt-2 lg:text-right lg:text-sm lg:text-[#002855]">
                    {sub.totalPoints ?? "—"} pts
                  </div>

                  {/* Submission link, timestamps & full non-truncated multi-paragraph notes */}
                  <div className="col-span-2 min-w-0 text-xs lg:order-2 lg:col-span-1">
                    {(() => {
                      const isLate = Boolean(
                        sub.submittedAt &&
                          taskState.dueAt &&
                          new Date(sub.submittedAt).getTime() >
                            new Date(taskState.dueAt).getTime()
                      );
                      const hasPortalSubmission = Boolean(
                        safeUrl ||
                          sub.submissionText?.trim() ||
                          sub.submittedAt
                      );
                      if (!hasPortalSubmission && !sub.gradedAt) {
                        return (
                          <span className="text-muted-foreground">
                            Not submitted
                          </span>
                        );
                      }
                      return (
                        <div className="space-y-1.5">
                          {!hasPortalSubmission && (
                            <p className="text-[11px] font-medium text-muted-foreground">
                              Not submitted on portal
                            </p>
                          )}
                          {safeUrl && (
                            <a
                              href={safeUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 font-semibold text-[#00629b] underline-offset-2 hover:underline"
                            >
                              <span>Open link</span>
                              <ExternalLink
                                className="h-3 w-3"
                                aria-hidden="true"
                              />
                            </a>
                          )}
                          {sub.submittedAt && (
                            <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground tabular-nums">
                              <span>
                                Submitted{" "}
                                {formatDisplayDateTime(sub.submittedAt)}
                              </span>
                              {isLate && (
                                <span className="rounded bg-[#ba0c2f]/10 px-1.5 py-0.5 text-[10px] font-semibold text-[#ba0c2f]">
                                  Late
                                </span>
                              )}
                            </div>
                          )}
                          {sub.gradedAt && (
                            <p className="text-[11px] text-muted-foreground tabular-nums">
                              Graded {formatDisplayDateTime(sub.gradedAt)}
                            </p>
                          )}
                          {sub.submissionText?.trim() && (
                            <p className="whitespace-pre-wrap break-words rounded-md border border-border/70 bg-[#f8f9fb] px-2.5 py-2 text-xs leading-relaxed text-foreground">
                              {sub.submissionText}
                            </p>
                          )}
                        </div>
                      );
                    })()}
                  </div>

                  {/* 3-column Rubric Score Inputs (Effort / Quality / Timeliness) */}
                  <div className="col-span-2 grid grid-cols-3 gap-2 lg:order-3 lg:col-span-1 lg:gap-1.5">
                    <div>
                      <span className="mb-1 block text-[11px] font-semibold text-muted-foreground lg:hidden">
                        Effort (0-5)
                      </span>
                      {rowReadOnly ? (
                        <span className="block rounded-md bg-muted/50 py-1.5 text-center font-heading text-sm font-bold tabular-nums text-[#002855]">
                          {sub.effortScore ?? "—"}
                        </span>
                      ) : (
                        <Input
                          type="number"
                          min={0}
                          max={5}
                          aria-label={`Effort score for ${sub.memberName}`}
                          value={sub.effortScore ?? ""}
                          onChange={(e) =>
                            handleScoreChange(idx, "effortScore", e.target.value)
                          }
                          className="h-9 w-full text-center font-heading font-bold tabular-nums"
                        />
                      )}
                    </div>
                    <div>
                      <span className="mb-1 block text-[11px] font-semibold text-muted-foreground lg:hidden">
                        Quality (0-5)
                      </span>
                      {rowReadOnly ? (
                        <span className="block rounded-md bg-muted/50 py-1.5 text-center font-heading text-sm font-bold tabular-nums text-[#002855]">
                          {sub.qualityScore ?? "—"}
                        </span>
                      ) : (
                        <Input
                          type="number"
                          min={0}
                          max={5}
                          aria-label={`Quality score for ${sub.memberName}`}
                          value={sub.qualityScore ?? ""}
                          onChange={(e) =>
                            handleScoreChange(idx, "qualityScore", e.target.value)
                          }
                          className="h-9 w-full text-center font-heading font-bold tabular-nums"
                        />
                      )}
                    </div>
                    <div>
                      <span className="mb-1 block text-[11px] font-semibold text-muted-foreground lg:hidden">
                        Timeliness (0-5)
                      </span>
                      {rowReadOnly ? (
                        <span className="block rounded-md bg-muted/50 py-1.5 text-center font-heading text-sm font-bold tabular-nums text-[#002855]">
                          {sub.timelinessScore ?? "—"}
                        </span>
                      ) : (
                        <Input
                          type="number"
                          min={0}
                          max={5}
                          aria-label={`Timeliness score for ${sub.memberName}`}
                          value={sub.timelinessScore ?? ""}
                          onChange={(e) =>
                            handleScoreChange(
                              idx,
                              "timelinessScore",
                              e.target.value
                            )
                          }
                          className="h-9 w-full text-center font-heading font-bold tabular-nums"
                        />
                      )}
                    </div>
                  </div>

                  {/* Full multi-line Feedback Notes */}
                  <div className="col-span-2 min-w-0 lg:order-5 lg:col-span-1">
                    <span className="mb-1 block text-[11px] font-semibold text-muted-foreground lg:hidden">
                      Feedback notes
                    </span>
                    {rowReadOnly ? (
                      <p className="whitespace-pre-wrap break-words text-xs leading-relaxed text-foreground">
                        {sub.notes?.trim() ? sub.notes : "—"}
                      </p>
                    ) : (
                      <textarea
                        rows={2}
                        aria-label={`Feedback notes for ${sub.memberName}`}
                        placeholder="Add feedback notes..."
                        value={sub.notes}
                        onChange={(e) => handleNotesChange(idx, e.target.value)}
                        className="w-full min-h-[64px] resize-y rounded-lg border border-input bg-white px-2.5 py-1.5 text-xs leading-relaxed text-foreground placeholder:text-muted-foreground focus:outline-2 focus:outline-[#772583]"
                      />
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
