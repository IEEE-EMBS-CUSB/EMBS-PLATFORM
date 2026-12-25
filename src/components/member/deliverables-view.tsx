import { Fragment, type ReactNode } from "react";
import { ExternalLink } from "lucide-react";
import { MetricCard } from "@/components/data-display/metric-card";
import { MemberTaskStatusBadge } from "@/components/data-display/status-badge";
import { EmptyState } from "@/components/states/empty-state";
import { TaskCheckToggle } from "@/components/member/task-check-toggle";
import { TaskSubmitForm } from "@/components/member/task-submit-form";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatDisplayDate, formatDisplayDateTime } from "@/lib/format";
import type { MemberTask } from "@/types";

interface MemberDeliverablesViewProps {
  title: string;
  subtitle: string;
  itemLabel: string;
  pointsColumnLabel: string;
  emptyIcon: ReactNode;
  emptyTitle: string;
  emptyDescription: string;
  items: MemberTask[];
  accent?: "blue" | "purple";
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

export function MemberDeliverablesView({
  title,
  subtitle,
  itemLabel,
  pointsColumnLabel,
  emptyIcon,
  emptyTitle,
  emptyDescription,
  items,
  accent = "purple",
}: MemberDeliverablesViewProps) {
  const completedCount = items.filter((t) => t.status === "completed").length;
  const inProgressCount = items.filter((t) => t.status === "in_progress").length;
  const notStartedCount = items.filter((t) => t.status === "not_started").length;
  const isCheckableTaskList =
    items.length > 0 && items.every((item) => item.workType === "task");
  const submittableAssignments = items.filter(
    (item) => item.workType !== "task" && item.status !== "completed"
  );

  return (
    <div className="space-y-6">
      <div className="border-b border-border pb-4">
        <h1 className="font-heading text-2xl font-bold text-[#002855]">
          {title}
        </h1>
        <p className="mt-1 text-xs text-muted-foreground">{subtitle}</p>
      </div>

      <div className="grid grid-cols-3 gap-3 sm:gap-4">
        <MetricCard label="Completed" value={completedCount} accent={accent} />
        <MetricCard label="In progress" value={inProgressCount} accent="blue" />
        <MetricCard label="Not started" value={notStartedCount} />
      </div>

      {items.length === 0 ? (
        <EmptyState
          icon={emptyIcon}
          title={emptyTitle}
          description={emptyDescription}
        />
      ) : (
        <div className="overflow-hidden rounded-lg border border-border bg-white">
          {/* Mobile stacked cards */}
          <ul className="divide-y divide-border md:hidden">
            {items.map((item) => {
              const isTask = item.workType === "task";
              const safeUrl = isSafeHttpUrl(item.submissionUrl)
                ? item.submissionUrl
                : null;
              return (
                <li key={item.id} className="space-y-2.5 p-4">
                  <div className="flex items-start justify-between gap-3">
                    <p className="text-sm font-semibold text-foreground">
                      {item.title}
                    </p>
                    <span className="shrink-0 font-heading text-sm font-bold text-[#002855] tabular-nums">
                      {item.taskPoints !== null
                        ? `${item.taskPoints} pts`
                        : isTask && item.maxPoints
                          ? `0 / ${item.maxPoints} pts`
                          : "—"}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <MemberTaskStatusBadge status={item.status} />
                    {!isTask && item.onTime !== null && (
                      <span
                        className={
                          item.onTime
                            ? "text-xs font-semibold text-[#2f600b]"
                            : "text-xs font-semibold text-[#9b0b27]"
                        }
                      >
                        {item.onTime ? "On time" : "Late"}
                      </span>
                    )}
                    {!isTask && safeUrl && (
                      <a
                        href={safeUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-xs font-semibold text-[#00629b] underline-offset-2 hover:underline"
                      >
                        <span>Submitted link</span>
                        <ExternalLink className="h-3 w-3" aria-hidden="true" />
                      </a>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground tabular-nums">
                    <span>
                      Deadline{" "}
                      {item.dueAt
                        ? formatDisplayDateTime(item.dueAt)
                        : formatDisplayDate(item.dueDate)}
                    </span>
                    {!isTask && (
                      item.effort !== null ? (
                        <>
                          <span>Effort {item.effort}/5</span>
                          {item.quality !== null && (
                            <span>Quality {item.quality}/5</span>
                          )}
                          {item.timeliness !== null &&
                            item.timeliness !== undefined && (
                              <span>Timeliness {item.timeliness}/5</span>
                            )}
                        </>
                      ) : (
                        <span>Pending grade</span>
                      )
                    )}
                    {(item.submittedAt || item.submittedDate) && (
                      <span>
                        {isTask ? "Marked" : "Submitted"}{" "}
                        {item.submittedAt
                          ? formatDisplayDateTime(item.submittedAt)
                          : formatDisplayDate(item.submittedDate!)}
                      </span>
                    )}
                    {(item.completedAt || item.completedDate) &&
                      (!isTask || item.completedAt !== item.submittedAt) && (
                        <span>
                          {isTask ? "Verified" : "Graded"}{" "}
                          {item.completedAt
                            ? formatDisplayDateTime(item.completedAt)
                            : formatDisplayDate(item.completedDate!)}
                        </span>
                      )}
                  </div>

                  {item.description?.trim() &&
                    (isTask || item.status !== "completed") && (
                      <div className="pt-0.5 text-xs">
                        <p className="text-[11px] font-semibold text-[#002855]">
                          Details &amp; guidelines
                        </p>
                        <p className="mt-0.5 whitespace-pre-wrap break-words leading-relaxed text-muted-foreground">
                          {item.description}
                        </p>
                      </div>
                    )}

                  {(item.submissionText || item.notes) && (
                    <div
                      className={
                        item.submissionText && item.notes
                          ? "grid grid-cols-1 gap-2 sm:grid-cols-2"
                          : "grid grid-cols-1"
                      }
                    >
                      {item.submissionText && (
                        <div className="min-w-0 rounded-md border border-border/70 bg-[#f8f9fb] px-3 py-2 text-xs">
                          <p className="text-[11px] font-semibold text-[#002855]">
                            Your submission note
                          </p>
                          <p className="mt-1 whitespace-pre-wrap break-words leading-relaxed text-foreground">
                            {item.submissionText}
                          </p>
                        </div>
                      )}

                      {item.notes && (
                        <div className="min-w-0 rounded-md border border-[#772583]/20 bg-[#f5edf7]/50 px-3 py-2 text-xs">
                          <p className="text-[11px] font-semibold text-[#5a1b63]">
                            Reviewer feedback
                          </p>
                          <p className="mt-1 whitespace-pre-wrap break-words leading-relaxed text-foreground">
                            {item.notes}
                          </p>
                        </div>
                      )}
                    </div>
                  )}

                  {isTask ? (
                    item.completionMode === "hr_only" ? (
                      <span
                        className={
                          item.status === "completed"
                            ? "inline-flex items-center rounded-full bg-[#eef8e0] px-2.5 py-1 text-xs font-semibold text-[#2f600b]"
                            : "inline-flex items-center rounded-full bg-[#f5edf7] px-2.5 py-1 text-xs font-semibold text-[#5a1b63]"
                        }
                      >
                        {item.status === "completed"
                          ? "Verified by HR"
                          : "Pending HR verification"}
                      </span>
                    ) : (
                      <TaskCheckToggle
                        taskId={item.id}
                        title={item.title}
                        maxPoints={item.maxPoints}
                        initialCompleted={item.status === "completed"}
                      />
                    )
                  ) : (
                    item.status !== "completed" && (
                      <TaskSubmitForm
                        taskId={item.id}
                        idPrefix="mobile"
                        requireUrl
                        initialUrl={item.submissionUrl}
                        initialText={item.submissionText}
                      />
                    )
                  )}
                </li>
              );
            })}
          </ul>

          {/* Desktop table */}
          <div className="hidden md:block">
            <Table>
              <TableHeader>
                <TableRow className="bg-muted/45 hover:bg-muted/45">
                  <TableHead className="pl-4 font-semibold text-[#002855]">
                    {itemLabel}
                  </TableHead>
                  <TableHead className="font-semibold text-[#002855]">
                    Deadline
                  </TableHead>
                  <TableHead className="font-semibold text-[#002855]">
                    {isCheckableTaskList ? "Completion" : "Effort / Quality"}
                  </TableHead>
                  <TableHead className="font-semibold text-[#002855]">
                    Status
                  </TableHead>
                  <TableHead className="pr-4 text-right font-semibold text-[#002855]">
                    {pointsColumnLabel}
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {items.map((item) => {
                  const isTask = item.workType === "task";
                  const safeUrl = isSafeHttpUrl(item.submissionUrl)
                    ? item.submissionUrl
                    : null;
                  const hasNotesRow = Boolean(item.submissionText || item.notes);
                  return (
                    <Fragment key={item.id}>
                      <TableRow className={hasNotesRow ? "border-b-0" : undefined}>
                        <TableCell className="py-3.5 pl-4">
                          <p className="font-semibold text-foreground">
                            {item.title}
                          </p>
                          {(item.submittedAt ||
                            item.submittedDate ||
                            item.completedAt ||
                            item.completedDate ||
                            (!isTask && safeUrl)) && (
                            <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-muted-foreground tabular-nums">
                              {(item.submittedAt || item.submittedDate) && (
                                <span>
                                  {isTask ? "Marked" : "Submitted"}{" "}
                                  {item.submittedAt
                                    ? formatDisplayDateTime(item.submittedAt)
                                    : formatDisplayDate(item.submittedDate!)}
                                </span>
                              )}
                              {(item.completedAt || item.completedDate) &&
                                (!isTask ||
                                  item.completedAt !== item.submittedAt) && (
                                  <span>
                                    {isTask ? "Verified" : "Graded"}{" "}
                                    {item.completedAt
                                      ? formatDisplayDateTime(item.completedAt)
                                      : formatDisplayDate(item.completedDate!)}
                                  </span>
                                )}
                              {!isTask && safeUrl && (
                                <a
                                  href={safeUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 font-semibold text-[#00629b] underline-offset-2 hover:underline"
                                >
                                  <span>Submitted link</span>
                                  <ExternalLink
                                    className="h-3 w-3"
                                    aria-hidden="true"
                                  />
                                </a>
                              )}
                            </div>
                          )}
                          {isTask && item.description?.trim() && (
                            <p className="mt-1 max-w-xl whitespace-pre-wrap break-words text-xs leading-relaxed text-muted-foreground">
                              {item.description}
                            </p>
                          )}
                        </TableCell>
                        <TableCell className="whitespace-nowrap py-3.5 text-sm text-muted-foreground tabular-nums">
                          {item.dueAt
                            ? formatDisplayDateTime(item.dueAt)
                            : formatDisplayDate(item.dueDate)}
                        </TableCell>
                        <TableCell className="whitespace-nowrap py-3.5 text-sm text-muted-foreground tabular-nums">
                          {isTask ? (
                            item.completionMode === "hr_only" ? (
                              <span
                                className={
                                  item.status === "completed"
                                    ? "inline-flex items-center rounded-full bg-[#eef8e0] px-2.5 py-0.5 text-xs font-semibold text-[#2f600b]"
                                    : "inline-flex items-center rounded-full bg-[#f5edf7] px-2.5 py-0.5 text-xs font-semibold text-[#5a1b63]"
                                }
                              >
                                {item.status === "completed"
                                  ? "Verified by HR"
                                  : "Pending HR verification"}
                              </span>
                            ) : (
                              <TaskCheckToggle
                                taskId={item.id}
                                title={item.title}
                                maxPoints={item.maxPoints}
                                initialCompleted={item.status === "completed"}
                              />
                            )
                          ) : item.effort !== null ? (
                            <>
                              Effort {item.effort}/5
                              {item.quality !== null
                                ? ` · Quality ${item.quality}/5`
                                : ""}
                              {item.timeliness !== null &&
                              item.timeliness !== undefined
                                ? ` · Timeliness ${item.timeliness}/5`
                                : ""}
                            </>
                          ) : (
                            <span>Pending grade</span>
                          )}
                        </TableCell>
                        <TableCell className="py-3.5">
                          <div className="flex items-center gap-2">
                            <MemberTaskStatusBadge status={item.status} />
                            {!isTask && item.onTime === false && (
                              <span className="text-xs font-semibold text-[#9b0b27]">
                                Late
                              </span>
                            )}
                          </div>
                        </TableCell>
                        <TableCell className="whitespace-nowrap py-3.5 pr-4 text-right font-heading text-sm font-bold text-[#002855] tabular-nums">
                          {item.taskPoints !== null
                            ? item.taskPoints
                            : isTask && item.maxPoints
                              ? `0 / ${item.maxPoints}`
                              : "—"}
                        </TableCell>
                      </TableRow>
                      {hasNotesRow && (
                        <TableRow className="hover:bg-transparent">
                          <TableCell
                            colSpan={5}
                            className="px-4 pt-0 pb-3.5"
                          >
                            <div
                              className={
                                item.submissionText && item.notes
                                  ? "grid grid-cols-2 gap-3"
                                  : "grid grid-cols-1"
                              }
                            >
                              {item.submissionText && (
                                <div className="min-w-0 rounded-md border border-border/70 bg-[#f8f9fb] px-3 py-2 text-xs">
                                  <p className="text-[11px] font-semibold text-[#002855]">
                                    Your submission note
                                  </p>
                                  <p className="mt-0.5 whitespace-pre-wrap break-words leading-relaxed text-foreground">
                                    {item.submissionText}
                                  </p>
                                </div>
                              )}
                              {item.notes && (
                                <div className="min-w-0 rounded-md border border-[#772583]/20 bg-[#f5edf7]/50 px-3 py-2 text-xs">
                                  <p className="text-[11px] font-semibold text-[#5a1b63]">
                                    Reviewer feedback
                                  </p>
                                  <p className="mt-0.5 whitespace-pre-wrap break-words leading-relaxed text-foreground">
                                    {item.notes}
                                  </p>
                                </div>
                              )}
                            </div>
                          </TableCell>
                        </TableRow>
                      )}
                    </Fragment>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        </div>
      )}

      {submittableAssignments.length > 0 && (
        <section className="hidden space-y-3 md:block">
          <h2 className="font-heading text-lg font-bold text-[#002855]">
            Submit {title.toLowerCase()}
          </h2>
          {submittableAssignments.map((item) => (
            <div
              key={item.id}
              className="rounded-lg border border-border bg-white p-4"
            >
              <p className="text-sm font-semibold text-foreground">
                {item.title}
              </p>
              {item.description?.trim() && (
                <div className="mt-2">
                  <p className="text-[11px] font-semibold text-[#002855]">
                    Details &amp; guidelines
                  </p>
                  <p className="mt-0.5 whitespace-pre-wrap break-words text-xs leading-relaxed text-muted-foreground">
                    {item.description}
                  </p>
                </div>
              )}
              <TaskSubmitForm
                taskId={item.id}
                idPrefix="desktop"
                requireUrl
                initialUrl={item.submissionUrl}
                initialText={item.submissionText}
              />
            </div>
          ))}
        </section>
      )}
    </div>
  );
}
