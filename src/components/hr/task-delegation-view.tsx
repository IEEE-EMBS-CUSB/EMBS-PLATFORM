"use client";

import { useEffect, useMemo, useState } from "react";
import {
  CheckCircle2,
  ChevronDown,
  Clock,
  ExternalLink,
  Lock,
  Plus,
  Send,
  UserCheck,
  X,
} from "lucide-react";
import { TaskCheckToggle } from "@/components/member/task-check-toggle";
import { TaskSubmitForm } from "@/components/member/task-submit-form";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  MemberMultiCombobox,
  type MemberComboboxOption,
} from "@/components/ui/member-combobox";
import type { MembershipRole } from "@/lib/auth-helpers";
import { formatCairoDateTimeLocal, formatDisplayDateTime } from "@/lib/format";
import {
  canAssignTask,
  canAssignTaskToRole,
  getAllowedWorkTypesForRole,
  getDefaultWorkTypeForRole,
  type WorkItemType,
} from "@/lib/permissions";
import {
  DEFAULT_SEASON_SETTINGS,
  type SeasonTaskSettings,
  type TaskCompletionMode,
} from "@/lib/season-settings";
import {
  createTaskAction,
  type TaskTargetGroup,
  type TaskTargetType,
} from "@/app/hr/tasks/actions";

export interface AssignedTaskItem {
  id: string;
  title: string;
  description?: string | null;
  workType?: WorkItemType;
  completionMode?: TaskCompletionMode;
  assignedByName: string;
  assignerRole: MembershipRole;
  dueAt: Date;
  submittedAt?: string | null;
  gradedAt?: string | null;
  maxPoints: number;
  totalPoints?: number | null;
  effortScore?: number | null;
  qualityScore?: number | null;
  timelinessScore?: number | null;
  notes?: string | null;
  status: "not_started" | "in_progress" | "completed";
  submissionUrl?: string | null;
  submissionText?: string | null;
}

export interface EligibleAssignee {
  id: string;
  fullName: string;
  email?: string;
  phoneNumber?: string | null;
  role: MembershipRole;
  committeeId?: string | null;
  committeeName?: string;
}

import type { OperationalAudience } from "@/db/schema";

export interface CreateTaskPayload {
  title: string;
  description?: string;
  assignedToMembershipId?: string;
  dueAt: string;
  maxPoints: number;
  workType: WorkItemType;
  audience?: OperationalAudience;
  completionMode?: TaskCompletionMode;
  targetType?: TaskTargetType;
  targetGroup?: TaskTargetGroup;
  targetCommitteeId?: string | null;
}

export interface CommitteeOption {
  id: string;
  name: string;
}

interface TaskDelegationViewProps {
  currentUserRole: MembershipRole;
  currentUserId: string;
  currentUserCommitteeId?: string | null;
  currentUserCommitteeName?: string | null;
  audience?: OperationalAudience;
  allowedAudiences?: readonly OperationalAudience[];
  scopedTrackName?: string | null;
  isAttendeeInstructor?: boolean;
  defaultMaxPoints?: number;
  taskDefaults?: SeasonTaskSettings;
  assignedToMe?: AssignedTaskItem[];
  eligibleMembers?: EligibleAssignee[];
  committees?: CommitteeOption[];
  onCreateTask?: (payload: CreateTaskPayload) => void | Promise<void>;
}

function getDeadlineOffsetValue(daysFromNow: number): string {
  const d = new Date();
  d.setDate(d.getDate() + daysFromNow);
  const cairoDate = formatCairoDateTimeLocal(d).slice(0, 10);
  return `${cairoDate}T23:59`;
}

function getMonthEndDeadlineValue(): string {
  const nowCairo = formatCairoDateTimeLocal(new Date()).slice(0, 10);
  const [yStr, mStr] = nowCairo.split("-");
  const year = Number(yStr);
  const month = Number(mStr);
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return `${year}-${String(month).padStart(2, "0")}-${String(lastDay).padStart(2, "0")}T23:59`;
}

interface TargetGroupOption {
  value: TaskTargetGroup;
  label: string;
}

const ROLE_LABELS: Record<MembershipRole, string> = {
  master_admin: "Master",
  director: "Director",
  hr_admin: "HR Admin",
  hr_member: "HR Member",
  committee_head: "Head",
  member: "Member",
  attendee: "Attendee",
};

function getTargetGroupOptions(
  role: MembershipRole,
  workType: WorkItemType,
  allowedAudiences: readonly OperationalAudience[],
  isAttendeeInstructor = false,
  scopedTrackName?: string | null
): TargetGroupOption[] {
  const allowMembers = allowedAudiences.includes("members");
  const allowAttendees = allowedAudiences.includes("attendees");

  if (role === "master_admin") {
    const opts: TargetGroupOption[] = [];
    if (allowMembers) {
      opts.push(
        { value: "everyone", label: "Everyone (All Chapter Members & Heads)" },
        { value: "all_heads", label: "All Committee Heads" },
        { value: "all_members", label: "All Regular Members" },
        { value: "all_hr_members", label: "HR Committee (All HR Members)" },
        { value: "committee_all", label: "Committee: All (Heads & Members)" },
        { value: "committee_heads", label: "Committee: Heads Only" },
        { value: "committee_members", label: "Committee: Members Only" }
      );
    }
    if (allowAttendees) {
      opts.push(
        { value: "all_attendees", label: "All Workshop Attendees" },
        { value: "committee_attendees", label: "Committee: Workshop Attendees" }
      );
    }
    return opts;
  }

  if (role === "director") {
    const trackSuffix = scopedTrackName ? ` (${scopedTrackName} Track)` : "";
    const opts: TargetGroupOption[] = [];
    if (allowMembers) {
      opts.push(
        { value: "all_heads", label: `All Committee Heads${trackSuffix}` },
        { value: "all_members", label: `All Regular Members${trackSuffix}` },
        { value: "everyone", label: `All Heads & Members${trackSuffix}` },
        { value: "committee_all", label: "Committee: All (Heads & Members)" },
        { value: "committee_heads", label: "Committee: Heads Only" },
        { value: "committee_members", label: "Committee: Members Only" }
      );
    }
    if (allowAttendees) {
      opts.push(
        { value: "all_attendees", label: `All Workshop Attendees${trackSuffix}` },
        { value: "committee_attendees", label: "Committee: Workshop Attendees" }
      );
    }
    return opts;
  }

  if (role === "hr_admin") {
    if (workType === "assignment") {
      return allowMembers
        ? [{ value: "all_hr_members", label: "HR Committee (All HR Members)" }]
        : [];
    }
    const opts: TargetGroupOption[] = [];
    if (allowMembers) {
      opts.push(
        { value: "everyone", label: "Everyone (All Chapter Members & Heads)" },
        { value: "all_heads", label: "All Committee Heads" },
        { value: "all_members", label: "All Regular Members" },
        { value: "all_hr_members", label: "HR Committee (All HR Members)" },
        { value: "committee_all", label: "Committee: All (Heads & Members)" },
        { value: "committee_heads", label: "Committee: Heads Only" },
        { value: "committee_members", label: "Committee: Members Only" }
      );
    }
    if (allowAttendees) {
      opts.push(
        { value: "all_attendees", label: "All Workshop Attendees" },
        { value: "committee_attendees", label: "Committee: Workshop Attendees" }
      );
    }
    return opts;
  }

  if (role === "committee_head") {
    const opts: TargetGroupOption[] = [];
    if (allowMembers) {
      opts.push({
        value: "committee_members",
        label: "All Members of My Committee",
      });
    }
    if (allowAttendees) {
      opts.push({
        value: "committee_attendees",
        label: "All Workshop Attendees of My Committee",
      });
    }
    return opts;
  }

  if (role === "hr_member") {
    if (allowAttendees && !allowMembers) {
      return [
        {
          value: "committee_attendees",
          label: "All Workshop Attendees of Tracked Committee",
        },
      ];
    }
    return [
      {
        value: "committee_members",
        label: "All Members of Tracked Committee",
      },
    ];
  }

  if (role === "member" && isAttendeeInstructor) {
    return [
      {
        value: "committee_attendees",
        label: "All Workshop Attendees of My Committee",
      },
    ];
  }

  return [];
}

export function TaskDelegationView({
  currentUserRole,
  currentUserId,
  currentUserCommitteeId = null,
  currentUserCommitteeName = null,
  audience,
  allowedAudiences: allowedAudiencesProp,
  scopedTrackName = null,
  isAttendeeInstructor = false,
  defaultMaxPoints = 40,
  taskDefaults = DEFAULT_SEASON_SETTINGS.tasks,
  assignedToMe = [],
  eligibleMembers = [],
  committees: initialCommittees,
  onCreateTask,
}: TaskDelegationViewProps) {
  const resolvedAllowedAudiences = useMemo<readonly OperationalAudience[]>(() => {
    if (allowedAudiencesProp && allowedAudiencesProp.length > 0) {
      return allowedAudiencesProp;
    }
    if (isAttendeeInstructor) return ["attendees"];
    if (audience) return [audience];
    if (
      currentUserRole === "master_admin" ||
      currentUserRole === "hr_admin" ||
      currentUserRole === "director" ||
      currentUserRole === "committee_head"
    ) {
      return ["members", "attendees"];
    }
    return ["members"];
  }, [allowedAudiencesProp, isAttendeeInstructor, audience, currentUserRole]);

  const isAttendeeOnly =
    resolvedAllowedAudiences.length === 1 &&
    resolvedAllowedAudiences[0] === "attendees";
  const singleTrackedAudience: OperationalAudience | undefined =
    resolvedAllowedAudiences.length === 1
      ? resolvedAllowedAudiences[0]
      : undefined;

  const allowedWorkTypes = useMemo(() => {
    const base = getAllowedWorkTypesForRole(currentUserRole, {
      isAttendeeInstructor,
    });
    if (isAttendeeOnly && currentUserRole === "hr_admin") {
      return ["task"] as WorkItemType[];
    }
    return base;
  }, [currentUserRole, isAttendeeInstructor, isAttendeeOnly]);
  const canChooseWorkType = allowedWorkTypes.length > 1;
  const [workType, setWorkType] = useState<WorkItemType>(() =>
    getDefaultWorkTypeForRole(currentUserRole)
  );
  const effectiveWorkType: WorkItemType = canChooseWorkType
    ? workType
    : allowedWorkTypes[0] ?? getDefaultWorkTypeForRole(currentUserRole);

  const isAssignment = effectiveWorkType === "assignment";
  const singularLabel = isAssignment ? "Assignment" : "Task";
  const isCommitteeScopedCreator =
    currentUserRole === "committee_head" ||
    currentUserRole === "hr_member" ||
    isAttendeeInstructor;

  const [modalOpen, setModalOpen] = useState(false);
  const [modalAudience, setModalAudience] = useState<OperationalAudience>(
    () => (isAttendeeOnly ? "attendees" : "members")
  );

  const canChooseAudienceInModal =
    resolvedAllowedAudiences.length > 1 &&
    !(currentUserRole === "hr_admin" && effectiveWorkType === "assignment");
  const effectiveModalAudience: OperationalAudience = canChooseAudienceInModal
    ? modalAudience
    : isAttendeeOnly
      ? "attendees"
      : "members";

  const targetGroupOptions = useMemo(
    () =>
      getTargetGroupOptions(
        currentUserRole,
        effectiveWorkType,
        [effectiveModalAudience],
        isAttendeeInstructor,
        scopedTrackName
      ),
    [
      currentUserRole,
      effectiveWorkType,
      effectiveModalAudience,
      isAttendeeInstructor,
      scopedTrackName,
    ]
  );

  const [targetType, setTargetType] = useState<TaskTargetType>("group");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [selectedAssignees, setSelectedAssignees] = useState<string[]>([]);
  const [targetGroup, setTargetGroup] = useState<TaskTargetGroup>(
    () => targetGroupOptions[0]?.value ?? "committee_members"
  );
  const [targetCommitteeId, setTargetCommitteeId] = useState<string>(
    currentUserCommitteeId ?? ""
  );
  const [dueAt, setDueAt] = useState(() => getDeadlineOffsetValue(7));
  const [maxPointsInput, setMaxPointsInput] = useState(() =>
    String(
      effectiveWorkType === "task"
        ? taskDefaults.defaultTaskPoints
        : defaultMaxPoints
    )
  );
  const [pointsManuallyEdited, setPointsManuallyEdited] = useState(false);
  const [completionMode, setCompletionMode] = useState<TaskCompletionMode>(
    taskDefaults.defaultCompletionMode
  );
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [successNotice, setSuccessNotice] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !isSubmitting) {
        setModalOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isSubmitting]);

  const effectiveTargetGroup = useMemo<TaskTargetGroup>(() => {
    if (targetGroupOptions.some((opt) => opt.value === targetGroup)) {
      return targetGroup;
    }
    return targetGroupOptions[0]?.value ?? "committee_members";
  }, [targetGroupOptions, targetGroup]);

  const committees = useMemo(() => {
    if (initialCommittees && initialCommittees.length > 0) {
      return initialCommittees;
    }
    const map = new Map<string, string>();
    for (const m of eligibleMembers) {
      if (m.committeeId && m.committeeName) {
        map.set(m.committeeId, m.committeeName);
      }
    }
    return Array.from(map.entries()).map(([id, name]) => ({ id, name }));
  }, [initialCommittees, eligibleMembers]);

  const assignableMembers = useMemo(() => {
    return eligibleMembers.filter((m) => {
      const targetAud: OperationalAudience =
        m.role === "attendee" ? "attendees" : "members";
      if (!resolvedAllowedAudiences.includes(targetAud)) return false;
      if (targetAud !== effectiveModalAudience) return false;
      return canAssignTask(
        {
          id: currentUserId,
          email: "",
          role: currentUserRole,
          committeeId: currentUserCommitteeId,
          trackedCommitteeId:
            currentUserRole === "hr_member" ? currentUserCommitteeId : undefined,
          trackedAudience:
            currentUserRole === "hr_member" ? singleTrackedAudience : undefined,
          instructedCommitteeId: isAttendeeInstructor
            ? currentUserCommitteeId
            : undefined,
        },
        {
          id: m.id,
          email: "",
          role: m.role,
          committeeId: m.committeeId ?? null,
        },
        effectiveWorkType
      );
    });
  }, [
    eligibleMembers,
    resolvedAllowedAudiences,
    effectiveModalAudience,
    currentUserRole,
    currentUserId,
    currentUserCommitteeId,
    singleTrackedAudience,
    isAttendeeInstructor,
    effectiveWorkType,
  ]);

  const effectiveSelectedAssignees = useMemo(
    () =>
      selectedAssignees.filter((id) =>
        assignableMembers.some((m) => m.id === id)
      ),
    [selectedAssignees, assignableMembers]
  );

  const canAssignAny = useMemo(() => {
    const roles: MembershipRole[] = [];
    if (resolvedAllowedAudiences.includes("members")) {
      roles.push("director", "committee_head", "hr_admin", "hr_member", "member");
    }
    if (resolvedAllowedAudiences.includes("attendees")) {
      roles.push("attendee");
    }
    return roles.some((r) =>
      canAssignTaskToRole(currentUserRole, r, effectiveWorkType, {
        isAttendeeInstructor,
        trackedAudience:
          currentUserRole === "hr_member" ? singleTrackedAudience ?? null : null,
      })
    );
  }, [
    currentUserRole,
    effectiveWorkType,
    resolvedAllowedAudiences,
    singleTrackedAudience,
    isAttendeeInstructor,
  ]);

  const assigneeComboboxOptions = useMemo<MemberComboboxOption[]>(
    () =>
      assignableMembers.map((m) => ({
        id: m.id,
        fullName: m.fullName,
        email: m.email,
        phoneNumber: m.phoneNumber ?? null,
        committeeName: m.committeeName,
        roleLabel: ROLE_LABELS[m.role],
      })),
    [assignableMembers]
  );

  const isCommitteeGroup =
    effectiveTargetGroup === "committee_all" ||
    effectiveTargetGroup === "committee_heads" ||
    effectiveTargetGroup === "committee_members" ||
    effectiveTargetGroup === "committee_attendees";

  const pageHeading = (() => {
    if (isAttendeeInstructor || currentUserRole === "committee_head" || currentUserRole === "director") {
      return "Assignments";
    }
    if (currentUserRole === "hr_member") {
      return "HR Tasks";
    }
    return "Tasks & Assignments";
  })();

  const createButtonLabel = canChooseWorkType
    ? "New Task / Assignment"
    : `New ${singularLabel}`;

  const openCreateModal = () => {
    setErrorMessage(null);
    setTitle("");
    setDescription("");
    setSelectedAssignees([]);
    setModalAudience(isAttendeeOnly ? "attendees" : "members");
    setTargetType("group");
    setTargetCommitteeId(currentUserCommitteeId ?? "");
    setDueAt(getDeadlineOffsetValue(7));
    setPointsManuallyEdited(false);
    setMaxPointsInput(
      String(
        effectiveWorkType === "task"
          ? taskDefaults.defaultTaskPoints
          : defaultMaxPoints
      )
    );
    setCompletionMode(taskDefaults.defaultCompletionMode);
    setModalOpen(true);
  };

  const handleSwitchWorkType = (nextType: WorkItemType) => {
    setWorkType(nextType);
    const nextAudience: OperationalAudience =
      currentUserRole === "hr_admin" && nextType === "assignment"
        ? "members"
        : effectiveModalAudience;
    if (nextAudience !== modalAudience) {
      setModalAudience(nextAudience);
    }
    const nextOptions = getTargetGroupOptions(
      currentUserRole,
      nextType,
      [nextAudience],
      isAttendeeInstructor,
      scopedTrackName
    );
    if (!nextOptions.some((opt) => opt.value === targetGroup)) {
      setTargetGroup(
        nextOptions[0]?.value ??
          (nextAudience === "attendees"
            ? "committee_attendees"
            : "committee_members")
      );
    }
    if (!pointsManuallyEdited) {
      setMaxPointsInput(
        String(
          nextType === "task" ? taskDefaults.defaultTaskPoints : defaultMaxPoints
        )
      );
    }
  };

  const handleSwitchModalAudience = (nextAud: OperationalAudience) => {
    setModalAudience(nextAud);
    setSelectedAssignees([]);
    const nextOptions = getTargetGroupOptions(
      currentUserRole,
      effectiveWorkType,
      [nextAud],
      isAttendeeInstructor,
      scopedTrackName
    );
    setTargetGroup(
      nextOptions[0]?.value ??
        (nextAud === "attendees" ? "committee_attendees" : "committee_members")
    );
  };

  const handleFormSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;

    if (
      targetType === "specific_person" &&
      effectiveSelectedAssignees.length === 0
    ) {
      setErrorMessage("Please select at least one recipient.");
      return;
    }

    if (
      targetType === "group" &&
      isCommitteeGroup &&
      !isCommitteeScopedCreator &&
      !targetCommitteeId
    ) {
      setErrorMessage("Please select a target committee for this group.");
      return;
    }

    const parsedMaxPoints = parseInt(maxPointsInput, 10);
    if (
      !Number.isInteger(parsedMaxPoints) ||
      parsedMaxPoints < 1 ||
      parsedMaxPoints > 1000
    ) {
      setErrorMessage("Points must be an integer between 1 and 1000.");
      return;
    }

    setIsSubmitting(true);
    setErrorMessage(null);

    try {
      if (targetType === "specific_person") {
        const failedNames: string[] = [];
        for (const assigneeId of effectiveSelectedAssignees) {
          const memberObj = assignableMembers.find((m) => m.id === assigneeId);
          const derivedAudience: OperationalAudience =
            memberObj?.role === "attendee"
              ? "attendees"
              : effectiveModalAudience;
          const payload: CreateTaskPayload = {
            title: title.trim(),
            description: description.trim() || undefined,
            dueAt,
            maxPoints: parsedMaxPoints,
            workType: effectiveWorkType,
            audience: derivedAudience,
            completionMode:
              effectiveWorkType === "task" ? completionMode : undefined,
            targetType: "specific_person",
            assignedToMembershipId: assigneeId,
          };
          if (onCreateTask) {
            await onCreateTask(payload);
          } else {
            const res = await createTaskAction({
              ...payload,
              targetType: "specific_person",
            });
            if (!res.ok) {
              failedNames.push(
                `${memberObj?.fullName ?? "Recipient"} (${res.error ?? "failed"})`
              );
            }
          }
        }
        if (failedNames.length > 0) {
          setErrorMessage(`Could not assign to: ${failedNames.join(", ")}.`);
          return;
        }
      } else {
        const derivedAudience: OperationalAudience =
          effectiveTargetGroup === "all_attendees" ||
          effectiveTargetGroup === "committee_attendees"
            ? "attendees"
            : "members";
        const payload: CreateTaskPayload = {
          title: title.trim(),
          description: description.trim() || undefined,
          dueAt,
          maxPoints: parsedMaxPoints,
          workType: effectiveWorkType,
          audience: derivedAudience,
          completionMode:
            effectiveWorkType === "task" ? completionMode : undefined,
          targetType: "group",
          targetGroup: effectiveTargetGroup,
          targetCommitteeId: isCommitteeGroup
            ? targetCommitteeId || currentUserCommitteeId || null
            : undefined,
        };
        if (onCreateTask) {
          await onCreateTask(payload);
        } else {
          const res = await createTaskAction({
            ...payload,
            targetType: "group",
          });
          if (!res.ok) {
            setErrorMessage(
              res.error || `Failed to create ${singularLabel.toLowerCase()}.`
            );
            return;
          }
        }
      }

      setTitle("");
      setDescription("");
      setSelectedAssignees([]);
      setModalOpen(false);
      setSuccessNotice(`${singularLabel} created and assigned successfully.`);
      setTimeout(() => setSuccessNotice(null), 3500);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "";
      setErrorMessage(
        msg && !/minified react error|server components render/i.test(msg)
          ? msg
          : `Error creating ${singularLabel.toLowerCase()}.`
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const deadlinePresets = [
    { label: "+3 days", value: getDeadlineOffsetValue(3) },
    { label: "+1 week", value: getDeadlineOffsetValue(7) },
    { label: "Month end", value: getMonthEndDeadlineValue() },
  ];

  return (
    <div className="space-y-6">
      {/* Top Operational Header + Modal Trigger */}
      <div className="flex flex-col gap-4 border-b border-border pb-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="font-heading text-2xl font-bold tracking-tight text-[#002855]">
            {pageHeading}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {currentUserRole === "hr_member"
              ? "Assign and verify committee tasks."
              : currentUserRole === "committee_head" ||
                  currentUserRole === "director" ||
                  isAttendeeInstructor
                ? "Create deliverables, review submissions, and score work."
                : "Create assignments and HR tasks, grade submissions, and track completion."}
          </p>
        </div>

        {canAssignAny && (
          <Button
            type="button"
            onClick={openCreateModal}
            className="h-10 shrink-0 gap-2 bg-[#772583] px-4 text-xs font-semibold text-white shadow-xs hover:bg-[#5a1b63]"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            <span>{createButtonLabel}</span>
          </Button>
        )}
      </div>

      {successNotice && (
        <div
          role="status"
          className="flex items-center justify-between gap-2 rounded-lg border border-[#78be20]/40 bg-[#eaf5dd] px-4 py-2.5 text-xs font-semibold text-[#1e6b0a]"
        >
          <span className="inline-flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
            {successNotice}
          </span>
          <button
            type="button"
            aria-label="Dismiss notice"
            onClick={() => setSuccessNotice(null)}
            className="rounded p-1 hover:bg-[#1e6b0a]/10"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      )}
      {/* 1. Items Assigned to Me */}
      {assignedToMe.length > 0 && (
        <div className="space-y-4">
          <div className="border-b border-border pb-3">
            <h2 className="font-heading text-lg font-bold text-[#002855]">
              Assigned to You
            </h2>
            <p className="text-xs text-muted-foreground">
              Assignments from leadership and tasks from HR assigned to your
              role.
            </p>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            {assignedToMe.map((item) => {
              const itemIsTask = item.workType === "task";
              return (
                <Card
                  key={item.id}
                  className="border-border bg-white shadow-xs transition-all hover:border-[#772583]"
                >
                  <CardHeader className="pb-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <Badge
                          className={
                            itemIsTask
                              ? "bg-[#772583] text-[11px] font-semibold text-white"
                              : "bg-[#00629b] text-[11px] font-semibold text-white"
                          }
                        >
                          {itemIsTask ? "Task" : "Assignment"}
                        </Badge>
                        <Badge
                          variant="outline"
                          className="text-[11px] font-semibold capitalize"
                        >
                          {item.status.replace("_", " ")}
                        </Badge>
                      </div>
                      <span className="font-mono text-xs font-bold tabular-nums text-[#002855]">
                        {item.maxPoints} pts
                      </span>
                    </div>
                    <CardTitle className="mt-1 font-heading text-base font-bold text-[#002855]">
                      {item.title}
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-2 pt-0 text-xs text-muted-foreground">
                    <div className="flex items-center gap-1.5 text-foreground/85">
                      <UserCheck
                        className="h-3.5 w-3.5 text-[#00629b]"
                        aria-hidden="true"
                      />
                      <span>
                        Assigned by {ROLE_LABELS[item.assignerRole]}{" "}
                        {item.assignedByName}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 tabular-nums">
                      <span className="inline-flex items-center gap-1.5">
                        <Clock
                          className="h-3.5 w-3.5 text-muted-foreground"
                          aria-hidden="true"
                        />
                        Due {formatDisplayDateTime(item.dueAt)}
                      </span>
                      {item.submittedAt && (
                        <span>
                          {itemIsTask ? "Marked" : "Submitted"}{" "}
                          {formatDisplayDateTime(item.submittedAt)}
                        </span>
                      )}
                      {item.gradedAt && !itemIsTask && (
                        <span>
                          Graded {formatDisplayDateTime(item.gradedAt)}
                        </span>
                      )}
                    </div>

                    {item.description?.trim() && (
                      <p className="whitespace-pre-wrap break-words rounded-md border border-border/60 bg-[#f8f9fb] px-2.5 py-2 text-xs leading-relaxed text-foreground">
                        {item.description}
                      </p>
                    )}
                    {item.submissionUrl &&
                      /^https?:\/\//i.test(item.submissionUrl) && (
                        <div className="pt-1">
                          <a
                            href={item.submissionUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 font-semibold text-[#00629b] underline-offset-2 hover:underline"
                          >
                            <ExternalLink
                              className="h-3 w-3"
                              aria-hidden="true"
                            />
                            Open submitted link
                          </a>
                        </div>
                      )}

                    {!itemIsTask ? (
                      item.status !== "completed" ? (
                        <div className="border-t border-border/60 pt-2">
                          <TaskSubmitForm
                            taskId={item.id}
                            idPrefix="hr-assigned"
                            requireUrl
                            initialUrl={item.submissionUrl}
                            initialText={item.submissionText}
                          />
                        </div>
                      ) : (
                        <div className="space-y-1.5 pt-1 text-xs">
                          <div className="inline-flex items-center gap-1 font-semibold text-[#1e6b0a]">
                            <CheckCircle2
                              className="h-3.5 w-3.5"
                              aria-hidden="true"
                            />
                            Graded
                            {item.totalPoints !== null &&
                            item.totalPoints !== undefined
                              ? ` · ${item.totalPoints} / ${item.maxPoints} pts`
                              : ""}
                          </div>
                          {item.effortScore !== null &&
                            item.effortScore !== undefined && (
                              <p className="text-[11px] text-muted-foreground tabular-nums">
                                Effort {item.effortScore}/5 · Quality{" "}
                                {item.qualityScore ?? "—"}/5 · Timeliness{" "}
                                {item.timelinessScore ?? "—"}/5
                              </p>
                            )}
                          {item.notes?.trim() && (
                            <p className="whitespace-pre-wrap break-words rounded-md border border-[#772583]/20 bg-[#f5edf7]/50 px-2.5 py-2 text-xs leading-relaxed text-foreground">
                              {item.notes}
                            </p>
                          )}
                        </div>
                      )
                    ) : item.completionMode === "hr_only" ? (
                      <div className="inline-flex items-center gap-1 pt-1 text-xs font-semibold text-[#002855]">
                        <Lock className="h-3 w-3" aria-hidden="true" />
                        {item.status === "completed"
                          ? "Verified completed"
                          : "Awaiting verification"}
                      </div>
                    ) : (
                      <div className="border-t border-border/60 pt-2">
                        <TaskCheckToggle
                          taskId={item.id}
                          title={item.title}
                          maxPoints={item.maxPoints}
                          initialCompleted={item.status === "completed"}
                        />
                      </div>
                    )}
                  </CardContent>
                </Card>
              );
            })}
          </div>
        </div>
      )}

      {/* 2. Create Assignment / Task Modal */}
      {canAssignAny && modalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`New ${singularLabel}`}
          onClick={(e) => {
            if (e.target === e.currentTarget && !isSubmitting) {
              setModalOpen(false);
            }
          }}
          className="fixed inset-0 z-50 m-0! flex items-center justify-center bg-black/60 p-3 backdrop-blur-xs sm:p-4"
        >
          <div className="relative flex max-h-[90vh] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-border bg-white shadow-2xl">
            {/* Modal Header */}
            <div className="flex shrink-0 items-start justify-between gap-3 border-b border-border/70 bg-[#f8f9fb] px-5 py-4 sm:px-6">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="font-heading text-lg font-extrabold tracking-tight text-[#002855]">
                    New {singularLabel}
                  </h2>
                  {isCommitteeScopedCreator && currentUserCommitteeName && (
                    <span className="inline-flex max-w-full items-center truncate rounded-full bg-[#ebf3f8] px-2.5 py-0.5 text-[11px] font-bold text-[#00629b]">
                      {currentUserCommitteeName}
                    </span>
                  )}
                </div>
                {currentUserRole === "hr_admin" && isAssignment ? (
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    HR Admin assignments go to HR committee members. Switch to
                    Task for chapter-wide tasks.
                  </p>
                ) : (
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {isAssignment
                      ? "Create a graded deliverable with rubric scoring."
                      : "Assign a checkable HR task to individuals or groups."}
                  </p>
                )}
              </div>

              <div className="flex shrink-0 items-center gap-2">
                {canChooseWorkType && (
                  <div
                    role="group"
                    aria-label="Work item type"
                    className="inline-flex rounded-lg border border-border bg-white p-0.5"
                  >
                    <button
                      type="button"
                      onClick={() => handleSwitchWorkType("assignment")}
                      className={`rounded-md px-2.5 py-1 text-xs font-bold transition-colors ${
                        effectiveWorkType === "assignment"
                          ? "bg-[#00629b] text-white shadow-xs"
                          : "text-muted-foreground hover:text-foreground"
                      }`}
                    >
                      Assignment
                    </button>
                    <button
                      type="button"
                      onClick={() => handleSwitchWorkType("task")}
                      className={`rounded-md px-2.5 py-1 text-xs font-bold transition-colors ${
                        effectiveWorkType === "task"
                          ? "bg-[#772583] text-white shadow-xs"
                          : "text-muted-foreground hover:text-foreground"
                      }`}
                    >
                      Task
                    </button>
                  </div>
                )}
                <button
                  type="button"
                  aria-label="Close modal"
                  onClick={() => !isSubmitting && setModalOpen(false)}
                  className="rounded-lg p-1.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                >
                  <X className="h-5 w-5" aria-hidden="true" />
                </button>
              </div>
            </div>

            <form
              onSubmit={handleFormSubmit}
              className="flex min-h-0 flex-1 flex-col"
            >
              <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-5 sm:px-6">
                {errorMessage && (
                  <div
                    role="alert"
                    className="rounded-lg border border-[#ba0c2f]/30 bg-[#ba0c2f]/10 px-3 py-2 text-xs font-semibold text-[#ba0c2f]"
                  >
                    {errorMessage}
                  </div>
                )}

                {/* Hero Title */}
                <div>
                  <label
                    htmlFor="task-title-input"
                    className="block font-heading text-xs font-bold text-[#002855]"
                  >
                    {singularLabel} Title
                  </label>
                  <Input
                    id="task-title-input"
                    type="text"
                    required
                    placeholder={
                      isAssignment
                        ? "e.g. Lab 3: CNN Image Classification"
                        : "e.g. Submit Monthly Attendance Sheet"
                    }
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    className="mt-1.5 h-11 rounded-xl text-sm font-semibold text-[#002855] placeholder:font-normal"
                  />
                </div>

                {/* Compact Audience + Assign To Row */}
                <div
                  className={`grid gap-3 ${
                    canChooseAudienceInModal ? "sm:grid-cols-2" : "grid-cols-1"
                  }`}
                >
                  {canChooseAudienceInModal && (
                    <div className="min-w-0">
                      <span className="block font-heading text-xs font-bold text-[#002855]">
                        Audience
                      </span>
                      <div
                        role="radiogroup"
                        aria-label="Audience"
                        className="mt-1.5 grid grid-cols-2 gap-1 rounded-xl border border-border bg-muted/70 p-1"
                      >
                        <button
                          type="button"
                          role="radio"
                          aria-checked={effectiveModalAudience === "members"}
                          onClick={() => handleSwitchModalAudience("members")}
                          className={`rounded-lg py-1.5 text-center text-xs font-bold transition-all ${
                            effectiveModalAudience === "members"
                              ? "bg-white text-[#002855] shadow-xs"
                              : "text-muted-foreground hover:text-[#002855]"
                          }`}
                        >
                          Members
                        </button>
                        <button
                          type="button"
                          role="radio"
                          aria-checked={effectiveModalAudience === "attendees"}
                          onClick={() => handleSwitchModalAudience("attendees")}
                          className={`rounded-lg py-1.5 text-center text-xs font-bold transition-all ${
                            effectiveModalAudience === "attendees"
                              ? "bg-white text-[#5a1b63] shadow-xs"
                              : "text-muted-foreground hover:text-[#002855]"
                          }`}
                        >
                          Attendees
                        </button>
                      </div>
                    </div>
                  )}

                  <div className="min-w-0">
                    <span className="block font-heading text-xs font-bold text-[#002855]">
                      Assign To
                    </span>
                    <div
                      role="radiogroup"
                      aria-label="Assignment scope"
                      className="mt-1.5 grid grid-cols-2 gap-1 rounded-xl border border-border bg-muted/70 p-1"
                    >
                      <button
                        type="button"
                        role="radio"
                        aria-checked={targetType === "group"}
                        onClick={() => setTargetType("group")}
                        className={`rounded-lg py-1.5 text-center text-xs font-bold transition-all ${
                          targetType === "group"
                            ? "bg-white text-[#002855] shadow-xs"
                            : "text-muted-foreground hover:text-[#002855]"
                        }`}
                      >
                        Whole Group
                      </button>
                      <button
                        type="button"
                        role="radio"
                        aria-checked={targetType === "specific_person"}
                        onClick={() => setTargetType("specific_person")}
                        className={`rounded-lg py-1.5 text-center text-xs font-bold transition-all ${
                          targetType === "specific_person"
                            ? "bg-white text-[#5a1b63] shadow-xs"
                            : "text-muted-foreground hover:text-[#002855]"
                        }`}
                      >
                        Pick People
                      </button>
                    </div>
                  </div>
                </div>

                {/* Target Group & Committee selectors (only when Whole Group has multiple choices) */}
                {targetType === "group" &&
                  (targetGroupOptions.length > 1 ||
                    (isCommitteeGroup && !isCommitteeScopedCreator)) && (
                    <div
                      className={`grid gap-3 ${
                        targetGroupOptions.length > 1 &&
                        isCommitteeGroup &&
                        !isCommitteeScopedCreator
                          ? "sm:grid-cols-2"
                          : "grid-cols-1"
                      }`}
                    >
                      {targetGroupOptions.length > 1 && (
                        <div className="min-w-0">
                          <label
                            htmlFor="task-group-select"
                            className="block font-heading text-xs font-bold text-[#002855]"
                          >
                            Target Group
                          </label>
                          <div className="relative mt-1.5">
                            <select
                              id="task-group-select"
                              aria-label="Target group"
                              required
                              value={effectiveTargetGroup}
                              onChange={(e) =>
                                setTargetGroup(
                                  e.target.value as TaskTargetGroup
                                )
                              }
                              className="block h-10 w-full appearance-none truncate rounded-xl border border-border bg-white py-2 pr-9 pl-3 text-xs font-semibold text-[#002855] focus:outline-2 focus:outline-[#772583]"
                            >
                              {targetGroupOptions.map((opt) => (
                                <option key={opt.value} value={opt.value}>
                                  {opt.label}
                                </option>
                              ))}
                            </select>
                            <ChevronDown
                              className="pointer-events-none absolute top-1/2 right-3 h-4 w-4 -translate-y-1/2 text-muted-foreground"
                              aria-hidden="true"
                            />
                          </div>
                        </div>
                      )}

                      {isCommitteeGroup && !isCommitteeScopedCreator && (
                        <div className="min-w-0">
                          <label
                            htmlFor="task-committee-select"
                            className="block font-heading text-xs font-bold text-[#002855]"
                          >
                            Committee
                          </label>
                          <div className="relative mt-1.5">
                            <select
                              id="task-committee-select"
                              aria-label="Target committee"
                              required
                              value={targetCommitteeId}
                              onChange={(e) =>
                                setTargetCommitteeId(e.target.value)
                              }
                              className="block h-10 w-full appearance-none truncate rounded-xl border border-border bg-white py-2 pr-9 pl-3 text-xs font-semibold text-[#002855] focus:outline-2 focus:outline-[#772583]"
                            >
                              <option value="">Choose committee...</option>
                              {committees.map((c) => (
                                <option key={c.id} value={c.id}>
                                  {c.name}
                                </option>
                              ))}
                            </select>
                            <ChevronDown
                              className="pointer-events-none absolute top-1/2 right-3 h-4 w-4 -translate-y-1/2 text-muted-foreground"
                              aria-hidden="true"
                            />
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                {/* Multi-person Picker (when Pick People is selected) */}
                {targetType === "specific_person" && (
                  <div className="min-w-0">
                    <label
                      htmlFor="task-assignee-select"
                      className="block font-heading text-xs font-bold text-[#002855]"
                    >
                      Select Recipients
                    </label>
                    <div className="mt-1.5">
                      <MemberMultiCombobox
                        id="task-assignee-select"
                        ariaLabel="Assign to"
                        options={assigneeComboboxOptions}
                        values={effectiveSelectedAssignees}
                        onChange={setSelectedAssignees}
                        placeholder="Search by name, email, phone, or committee..."
                        emptyText="No eligible recipients match your search."
                      />
                    </div>
                  </div>
                )}

                {/* Multi-line Details & Guidelines */}
                <div>
                  <label
                    htmlFor="task-desc-input"
                    className="block font-heading text-xs font-bold text-[#002855]"
                  >
                    Instructions &amp; Guidelines
                  </label>
                  <textarea
                    id="task-desc-input"
                    rows={3}
                    placeholder="Key requirements, links, dataset URLs, or checklist..."
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    className="mt-1.5 block w-full rounded-xl border border-input bg-white px-3 py-2 text-xs leading-relaxed text-foreground placeholder:text-muted-foreground focus:outline-2 focus:outline-[#772583]"
                  />
                </div>

                {/* Deadline with Quick Chips + Points */}
                <div className="grid gap-3 sm:grid-cols-12">
                  <div className="min-w-0 space-y-1.5 sm:col-span-8">
                    <div className="flex flex-wrap items-center justify-between gap-1.5">
                      <label
                        htmlFor="task-due-input"
                        className="font-heading text-xs font-bold text-[#002855]"
                      >
                        Deadline
                      </label>
                      <div className="flex flex-wrap gap-1">
                        {deadlinePresets.map((preset) => {
                          const active = dueAt === preset.value;
                          return (
                            <button
                              key={preset.label}
                              type="button"
                              onClick={() => setDueAt(preset.value)}
                              className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold transition-colors ${
                                active
                                  ? "border-[#772583] bg-[#f5edf7] text-[#5a1b63]"
                                  : "border-border bg-white text-muted-foreground hover:border-[#772583]/40 hover:text-[#002855]"
                              }`}
                            >
                              {preset.label}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                    <Input
                      id="task-due-input"
                      type="datetime-local"
                      value={dueAt}
                      onChange={(e) => setDueAt(e.target.value)}
                      className="h-10 rounded-xl text-sm"
                    />
                  </div>

                  <div className="min-w-0 space-y-1.5 sm:col-span-4">
                    <label
                      htmlFor="task-points-input"
                      className="block font-heading text-xs font-bold text-[#002855]"
                    >
                      {isAssignment ? "Max Points" : "Task Points"}
                    </label>
                    <Input
                      id="task-points-input"
                      type="number"
                      min={1}
                      max={1000}
                      value={maxPointsInput}
                      onChange={(e) => {
                        setPointsManuallyEdited(true);
                        setMaxPointsInput(e.target.value);
                      }}
                      className="h-10 rounded-xl font-mono text-sm font-bold text-[#002855]"
                    />
                  </div>
                </div>

                {/* Task Completion Mode Selector (Self-Report vs HR-Only) */}
                {!isAssignment && (
                  <div className="rounded-xl border border-border/80 bg-[#f8f9fb] p-3">
                    <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                      <div>
                        <p className="font-heading text-xs font-bold text-[#002855]">
                          Task Completion Mode
                        </p>
                        <p className="text-[11px] text-muted-foreground">
                          {completionMode === "hr_only"
                            ? "HR-Only: only HR or the assigner can mark this task completed."
                            : "Self-Report: recipients can check off this task on their portal."}
                        </p>
                      </div>
                      <div
                        role="group"
                        aria-label="Task completion mode"
                        className="inline-flex shrink-0 rounded-lg border border-border bg-white p-0.5"
                      >
                        <button
                          type="button"
                          aria-pressed={completionMode === "self_report"}
                          onClick={() => setCompletionMode("self_report")}
                          className={`rounded-md px-3 py-1.5 text-xs font-bold transition-colors ${
                            completionMode === "self_report"
                              ? "bg-[#772583] text-white shadow-xs"
                              : "text-muted-foreground hover:text-foreground"
                          }`}
                        >
                          Self-Report
                        </button>
                        <button
                          type="button"
                          aria-pressed={completionMode === "hr_only"}
                          onClick={() => setCompletionMode("hr_only")}
                          className={`inline-flex items-center gap-1 rounded-md px-3 py-1.5 text-xs font-bold transition-colors ${
                            completionMode === "hr_only"
                              ? "bg-[#002855] text-white shadow-xs"
                              : "text-muted-foreground hover:text-foreground"
                          }`}
                        >
                          <Lock className="h-3 w-3" aria-hidden="true" />
                          HR-Only
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {/* Clean Fixed Footer */}
              <div className="flex shrink-0 items-center justify-end gap-2 border-t border-border/70 bg-[#f8f9fb] px-5 py-3.5 sm:px-6">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setModalOpen(false)}
                  disabled={isSubmitting}
                  className="h-9 px-4 text-xs font-semibold"
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  disabled={
                    isSubmitting ||
                    !title.trim() ||
                    (targetType === "specific_person" &&
                      effectiveSelectedAssignees.length === 0) ||
                    (targetType === "group" &&
                      isCommitteeGroup &&
                      !isCommitteeScopedCreator &&
                      !targetCommitteeId)
                  }
                  className={
                    isAssignment
                      ? "h-9 gap-2 bg-[#00629b] px-4 text-xs font-bold text-white hover:bg-[#002855]"
                      : "h-9 gap-2 bg-[#772583] px-4 text-xs font-bold text-white hover:bg-[#5a1b63]"
                  }
                >
                  <Send className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>
                    {isSubmitting
                      ? "Creating..."
                      : targetType === "group"
                        ? `Create Group ${singularLabel}`
                        : `Create ${singularLabel}`}
                  </span>
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
