import type { OperationalAudience } from "@/db/schema";
import type {
  TaskTargetGroup,
  TaskTargetType,
} from "@/app/hr/tasks/actions";
import type { MembershipRole } from "@/lib/auth-helpers";
import { formatCairoDateTimeLocal } from "@/lib/format";
import type { WorkItemType } from "@/lib/permissions";
import type {
  SeasonTaskSettings,
  TaskCompletionMode,
} from "@/lib/season-settings";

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

export interface TaskDelegationViewProps {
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

export function getDeadlineOffsetValue(daysFromNow: number): string {
  const d = new Date();
  d.setDate(d.getDate() + daysFromNow);
  const cairoDate = formatCairoDateTimeLocal(d).slice(0, 10);
  return `${cairoDate}T23:59`;
}

export function getMonthEndDeadlineValue(): string {
  const nowCairo = formatCairoDateTimeLocal(new Date()).slice(0, 10);
  const [yStr, mStr] = nowCairo.split("-");
  const year = Number(yStr);
  const month = Number(mStr);
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return `${year}-${String(month).padStart(2, "0")}-${String(lastDay).padStart(2, "0")}T23:59`;
}

export interface TargetGroupOption {
  value: TaskTargetGroup;
  label: string;
}

export const ROLE_LABELS: Record<MembershipRole, string> = {
  master_admin: "Master",
  director: "Director",
  hr_admin: "HR Admin",
  hr_member: "HR Member",
  committee_head: "Head",
  member: "Member",
  attendee: "Attendee",
};

export function getTargetGroupOptions(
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
