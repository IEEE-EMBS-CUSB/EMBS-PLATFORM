import type { OperationalAudience } from "@/db/schema";
import type {
  CheckinOpenOptions,
  CreateSessionInput,
  CreateSessionResult,
  InstructorCandidate,
  SessionAttendanceStatus,
  SessionInstructorSummary,
  SessionRosterRow,
  UpdateSessionInput,
} from "@/app/hr/attendance/actions";
import type { MemberComboboxOption } from "@/components/ui/member-combobox";
import type { MembershipRole } from "@/lib/auth-helpers";
import { formatCairoDateTimeLocal } from "@/lib/format";
import { isEligibleSessionInstructor } from "@/lib/permissions";
import type {
  SeasonAttendanceSettings,
  SessionMode,
} from "@/lib/season-settings";

export interface SessionItem {
  id: string;
  title: string;
  committeeId?: string | null;
  committeeName: string;
  audience?: OperationalAudience;
  startsAt: Date;
  checkinOpen: boolean;
  checkinCode: string | null;
  checkinStartsAt?: Date | null;
  checkinEndsAt?: Date | null;
  punctualityStartsAt?: Date | null;
  punctualityCutoffMinutes?: number;
  basePoints: number;
  punctualityBonus: number;
  sessionMode?: SessionMode;
  slideDeckUrl?: string | null;
  webConferencingUrl?: string | null;
  locationUrl?: string | null;
  locationAddress?: string | null;
  instructors?: SessionInstructorSummary[];
  attendanceCount: number;
}

export interface CommitteeRef {
  id: string;
  name: string;
}

export interface AttendanceManagerViewProps {
  sessions: SessionItem[];
  currentUserId?: string | null;
  currentUserRole?: MembershipRole;
  currentUserCommitteeId?: string | null;
  currentUserCommitteeName?: string | null;
  audience?: OperationalAudience;
  allowedAudiences?: readonly OperationalAudience[];
  isAttendeeInstructor?: boolean;
  attendeeInstructorMembershipIds?: string[];
  committees?: CommitteeRef[];
  instructorCandidates?: InstructorCandidate[];
  attendanceDefaults?: SeasonAttendanceSettings;
  onCreateSession?: (
    input: CreateSessionInput
  ) => Promise<CreateSessionResult | unknown>;
  onUpdateSession?: (
    input: UpdateSessionInput
  ) => Promise<CreateSessionResult | unknown>;
  onDeleteSession?: (
    sessionId: string
  ) => Promise<{ ok: boolean; error?: string } | unknown>;
  onToggleCheckin?: (
    sessionId: string,
    open: boolean,
    windowMinutes?: number,
    options?: CheckinOpenOptions
  ) => Promise<CreateSessionResult | unknown>;
  onExtendCheckin?: (
    sessionId: string,
    extraMinutes?: number,
    options?: CheckinOpenOptions
  ) => Promise<{
    ok: boolean;
    error?: string;
    checkinCode?: string | null;
    checkinStartsAt?: Date | null;
    checkinEndsAt?: Date | null;
    punctualityStartsAt?: Date | null;
  }>;
  onLoadSessionRoster?: (sessionId: string) => Promise<{
    ok: boolean;
    error?: string;
    roster?: SessionRosterRow[];
  }>;
  onSetMemberAttendance?: (input: {
    sessionId: string;
    membershipId: string;
    status: SessionAttendanceStatus;
    overrideReason?: string;
  }) => Promise<{
    ok: boolean;
    error?: string;
    pointsAwarded?: number;
    status?: SessionAttendanceStatus;
    statusUpdatedAt?: string;
  }>;
}

export type SessionLifecycleState = "scheduled" | "live" | "closed";

export function getSessionStateAt(
  sess: SessionItem,
  nowMs: number
): SessionLifecycleState {
  if (!sess.checkinOpen) return "closed";
  if (
    sess.checkinEndsAt &&
    new Date(sess.checkinEndsAt).getTime() <= nowMs
  ) {
    return "closed";
  }
  if (
    sess.checkinStartsAt &&
    new Date(sess.checkinStartsAt).getTime() > nowMs
  ) {
    return "scheduled";
  }
  return "live";
}

export function formatRemainingCountdown(
  targetAt: Date | null | undefined,
  nowMs: number
): string | null {
  if (!targetAt) return null;
  const remainingSec = Math.max(
    0,
    Math.floor((new Date(targetAt).getTime() - nowMs) / 1000)
  );
  if (remainingSec <= 0) return "00:00";
  const days = Math.floor(remainingSec / 86400);
  const hours = Math.floor((remainingSec % 86400) / 3600);
  const mins = Math.floor((remainingSec % 3600) / 60);
  const secs = remainingSec % 60;
  if (days > 0) {
    return `${days}d ${hours}h`;
  }
  if (hours > 0) {
    return `${hours}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export function formatSessionDateTime(date: Date | null | undefined): string {
  if (!date) return "";
  return new Date(date).toLocaleString("en-US", {
    timeZone: "Africa/Cairo",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

export function formatFullSessionDateTime(
  date: Date | null | undefined
): string {
  if (!date) return "Not scheduled";
  const d = new Date(date);
  if (Number.isNaN(d.getTime())) return "Not scheduled";
  return d.toLocaleString("en-US", {
    timeZone: "Africa/Cairo",
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

export function formatExactTimestamp(iso: string | null | undefined): string {
  if (!iso) return "Not recorded";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "Not recorded";
  return d.toLocaleString("en-US", {
    timeZone: "Africa/Cairo",
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    second: "2-digit",
  });
}

export function isPastPunctualityCutoff(
  sess: SessionItem,
  nowMs: number,
  defaultCutoffMinutes: number
): boolean {
  const cutoffMins = sess.punctualityCutoffMinutes ?? defaultCutoffMinutes;
  const anchor = new Date(sess.punctualityStartsAt ?? sess.startsAt);
  if (Number.isNaN(anchor.getTime())) return false;
  return nowMs > anchor.getTime() + cutoffMins * 60_000;
}

export function getLocalDatetimeInputValue(date: Date = new Date()): string {
  return formatCairoDateTimeLocal(date);
}

export interface SessionQuickTimePreset {
  key: "now" | "slot1" | "slot2";
  label: string;
  value: string;
}

export function getSessionQuickTimePresets(
  nowMs: number
): SessionQuickTimePreset[] {
  const halfHourMs = 30 * 60_000;
  const floorMs = Math.floor(nowMs / halfHourMs) * halfHourMs;
  const slot1Date = new Date(floorMs + halfHourMs);
  const slot2Date = new Date(floorMs + halfHourMs * 2);
  const formatSlotLabel = (d: Date) =>
    d.toLocaleTimeString("en-US", {
      timeZone: "Africa/Cairo",
      hour: "numeric",
      minute: "2-digit",
    });

  return [
    {
      key: "now",
      label: "Starts now",
      value: formatCairoDateTimeLocal(new Date(nowMs)),
    },
    {
      key: "slot1",
      label: formatSlotLabel(slot1Date),
      value: formatCairoDateTimeLocal(slot1Date),
    },
    {
      key: "slot2",
      label: formatSlotLabel(slot2Date),
      value: formatCairoDateTimeLocal(slot2Date),
    },
  ];
}

export const STATUS_META: Record<
  SessionAttendanceStatus,
  { label: string; shortKey: string; activeClass: string; badgeClass: string }
> = {
  on_time: {
    label: "On Time",
    shortKey: "O",
    activeClass: "bg-[#1e6b0a] text-white border-[#1e6b0a]",
    badgeClass: "bg-[#78be20]/15 text-[#1e6b0a]",
  },
  late: {
    label: "Late",
    shortKey: "L",
    activeClass: "bg-[#b45309] text-white border-[#b45309]",
    badgeClass: "bg-[#ffc627]/25 text-[#92400e]",
  },
  excused: {
    label: "Excused",
    shortKey: "E",
    activeClass: "bg-[#00629b] text-white border-[#00629b]",
    badgeClass: "bg-[#00629b]/15 text-[#00629b]",
  },
  absent: {
    label: "Absent",
    shortKey: "A",
    activeClass: "bg-[#ba0c2f] text-white border-[#ba0c2f]",
    badgeClass: "bg-[#ba0c2f]/10 text-[#ba0c2f]",
  },
};

export const ALL_STATUSES: SessionAttendanceStatus[] = [
  "on_time",
  "late",
  "excused",
  "absent",
];

export function formatRoleTag(role: string): string {
  switch (role) {
    case "master_admin":
      return "Admin";
    case "director":
      return "Director";
    case "hr_admin":
      return "HR Head";
    case "hr_member":
      return "HR";
    case "committee_head":
      return "Head";
    case "attendee":
      return "Attendee";
    default:
      return "Member";
  }
}

const ROLE_PRIORITY: Record<MembershipRole, number> = {
  master_admin: 1,
  director: 2,
  hr_admin: 3,
  committee_head: 4,
  hr_member: 5,
  member: 6,
  attendee: 7,
};

export function selectEligibleInstructorOptions(
  candidates: readonly InstructorCandidate[],
  committeeId: string | null,
  hrCommitteeId?: string | null,
  audience: OperationalAudience = "members",
  attendeeInstructorMembershipIds?: ReadonlySet<string> | null
): MemberComboboxOption[] {
  const bestByPerson = new Map<string, InstructorCandidate>();
  for (const cand of candidates) {
    if (
      !isEligibleSessionInstructor(
        {
          id: cand.membershipId,
          role: cand.role,
          committeeId: cand.committeeId,
          isActive: cand.isActive,
        },
        committeeId,
        hrCommitteeId,
        { audience, attendeeInstructorMembershipIds }
      )
    ) {
      continue;
    }
    const existing = bestByPerson.get(cand.personId);
    if (
      !existing ||
      ROLE_PRIORITY[cand.role] < ROLE_PRIORITY[existing.role]
    ) {
      bestByPerson.set(cand.personId, cand);
    }
  }

  return Array.from(bestByPerson.values()).map((c) => ({
    id: c.membershipId,
    fullName: c.fullName,
    email: c.email,
    phoneNumber: c.phoneNumber,
    committeeName: c.committeeName ?? undefined,
    roleLabel: formatRoleTag(c.role),
  }));
}
