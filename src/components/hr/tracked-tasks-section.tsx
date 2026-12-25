"use client";

import { useMemo, useState } from "react";
import type { OperationalAudience } from "@/db/schema";
import type { SeasonGradingSettings } from "@/lib/season-settings";
import {
  BulkTaskGradingView,
  type SubmissionGradingItem,
  type TaskHeaderRef,
} from "@/components/hr/bulk-task-grading-view";

export interface TrackedTaskEntry {
  task: TaskHeaderRef;
  submissions: SubmissionGradingItem[];
  readOnly: boolean;
  canManageTask: boolean;
}

interface TrackedTasksSectionProps {
  items: TrackedTaskEntry[];
  gradingWeights: SeasonGradingSettings;
  canFilterAudience: boolean;
  committees: Array<{ id: string; name: string }>;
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

export function TrackedTasksSection({
  items,
  gradingWeights,
  canFilterAudience,
  committees,
  onGrade,
  onToggleTask,
  onUpdateTask,
  onDeleteTask,
}: TrackedTasksSectionProps) {
  const [audienceFilter, setAudienceFilter] = useState<
    "all" | OperationalAudience
  >("all");
  const [committeeFilter, setCommitteeFilter] = useState<string>("all");

  const showCommitteeFilter = committees.length > 1;

  const filtered = useMemo(() => {
    return items.filter(({ task }) => {
      if (canFilterAudience && audienceFilter !== "all") {
        const itemAud: OperationalAudience =
          task.audience === "attendees" ? "attendees" : "members";
        if (itemAud !== audienceFilter) return false;
      }
      if (showCommitteeFilter && committeeFilter !== "all") {
        if (committeeFilter === "branch_wide") {
          if (task.committeeId) return false;
        } else if (task.committeeId !== committeeFilter) {
          return false;
        }
      }
      return true;
    });
  }, [
    items,
    canFilterAudience,
    audienceFilter,
    showCommitteeFilter,
    committeeFilter,
  ]);

  return (
    <div id="grading" className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 className="font-heading text-xl font-bold tracking-tight text-[#002855]">
            Assignments &amp; Tasks ({filtered.length}
            {filtered.length !== items.length ? ` of ${items.length}` : ""})
          </h2>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Tap any item to review submissions or update completion.
          </p>
        </div>

        {(canFilterAudience || showCommitteeFilter) && (
          <div className="flex flex-wrap items-center gap-2">
            {canFilterAudience && (
              <div
                role="group"
                aria-label="Filter tasks by audience"
                className="inline-flex rounded-lg border border-border bg-white p-0.5 shadow-xs"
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
                    className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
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

            {showCommitteeFilter && (
              <select
                aria-label="Filter tasks by committee"
                value={committeeFilter}
                onChange={(e) => setCommitteeFilter(e.target.value)}
                className="h-9 min-w-0 max-w-full rounded-lg border border-border bg-white px-2.5 text-xs font-semibold text-[#002855] shadow-xs focus:outline-2 focus:outline-[#772583]"
              >
                <option value="all">All Committees</option>
                <option value="branch_wide">Branch-wide</option>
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

      {filtered.length === 0 ? (
        <p className="rounded-lg border border-dashed border-border bg-white px-4 py-6 text-center text-xs text-muted-foreground">
          {items.length === 0
            ? "No assignments or tasks in this scope yet."
            : "No assignments or tasks match the selected filters."}
        </p>
      ) : (
        <div className="space-y-2.5">
          {filtered.map(({ task, submissions, readOnly, canManageTask }) => (
            <BulkTaskGradingView
              key={task.id}
              task={task}
              submissions={submissions}
              gradingWeights={gradingWeights}
              collapsible
              defaultExpanded={false}
              readOnly={readOnly}
              canManageTask={canManageTask}
              onGrade={readOnly ? undefined : onGrade}
              onToggleTask={readOnly ? undefined : onToggleTask}
              onUpdateTask={canManageTask ? onUpdateTask : undefined}
              onDeleteTask={canManageTask ? onDeleteTask : undefined}
            />
          ))}
        </div>
      )}
    </div>
  );
}
