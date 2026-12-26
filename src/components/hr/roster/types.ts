import type { ReactNode } from "react";
import type { OperationalAudience } from "@/db/schema";
import type { MembershipRole } from "@/lib/auth-helpers";

export interface HrTrackedScopeItem {
  committeeId: string;
  audience: OperationalAudience;
}

export interface RosterMemberItem {
  id: string;
  personId?: string;
  fullName: string;
  email: string;
  phoneNumber?: string | null;
  committeeId?: string | null;
  trackedCommitteeIds?: string[];
  trackedScopes?: HrTrackedScopeItem[];
  instructedCommitteeNames?: string[];
  committeeName: string;
  trackId?: string | null;
  managedTrackId?: string | null;
  managedTrackName?: string | null;
  role: MembershipRole;
  isActive: boolean;
}

export interface CommitteeOption {
  id: string;
  name: string;
  slug?: string;
  trackId?: string | null;
}

export interface TrackOption {
  id: string;
  name: string;
}

export interface PersonDirectoryEntry {
  id: string;
  fullName: string;
  email: string;
  phoneNumber?: string | null;
}

export interface BulkImportResult {
  ok: boolean;
  importedCount?: number;
  skippedCount?: number;
  imported?: Array<{
    id: string;
    personId?: string;
    fullName: string;
    email: string;
    phoneNumber?: string | null;
    role: MembershipRole;
    committeeId: string | null;
    trackedCommitteeId?: string | null;
    trackedCommitteeIds?: string[];
    tempPassword?: string;
  }>;
  errors?: string[];
  error?: string;
}

export interface RosterManagerViewProps {
  members: RosterMemberItem[];
  peopleDirectory?: PersonDirectoryEntry[];
  currentUserRole?: MembershipRole;
  currentUserId?: string;
  currentUserPersonId?: string;
  scopedTrackName?: string | null;
  scopedCommitteeName?: string | null;
  availableCommittees?: CommitteeOption[];
  availableTracks?: TrackOption[];
  onAssignRole?: (
    memberId: string,
    newRole: MembershipRole
  ) => Promise<{ ok: boolean; error?: string } | void> | void;
  onAssignCommittee?: (
    memberId: string,
    committeeId: string | null
  ) => Promise<{ ok: boolean; error?: string } | void> | void;
  onAssignHrTrackedCommittees?: (
    memberId: string,
    committeeIds: string[]
  ) => Promise<{ ok: boolean; error?: string } | void> | void;
  onAssignHrTrackedScopes?: (
    memberId: string,
    scopes: HrTrackedScopeItem[]
  ) => Promise<{ ok: boolean; error?: string } | void> | void;
  topSupplementarySection?: ReactNode;
  onAssignDirectorTrack?: (
    memberId: string,
    trackId: string | null
  ) => Promise<{ ok: boolean; error?: string } | void> | void;
  onResetPassword?: (
    memberId: string
  ) => Promise<{ ok: boolean; tempPassword: string; error?: string } | null>;
  onAddMember?: (data: {
    fullName: string;
    email: string;
    phoneNumber?: string | null;
    role: MembershipRole;
    committeeId?: string | null;
    trackedCommitteeIds?: string[];
    managedTrackId?: string | null;
  }) => Promise<
    {
      ok: boolean;
      memberId?: string;
      personId?: string;
      phoneNumber?: string | null;
      existingPerson?: boolean;
      tempPassword?: string;
      error?: string;
    } | void
  >;
  onBulkImport?: (csvContent: string) => Promise<BulkImportResult>;
  onRemoveMember?: (
    memberId: string
  ) => Promise<{ ok: boolean; error?: string } | void>;
  onReactivateMember?: (
    memberId: string
  ) => Promise<{ ok: boolean; error?: string } | void>;
  onUpdatePhone?: (
    memberId: string,
    phoneNumber: string | null
  ) => Promise<{ ok: boolean; phoneNumber?: string | null; error?: string } | void>;
  onUpdatePersonInfo?: (input: {
    memberId: string;
    fullName: string;
    email: string;
    phoneNumber?: string | null;
  }) => Promise<{
    ok: boolean;
    fullName?: string;
    email?: string;
    phoneNumber?: string | null;
    error?: string;
  } | void>;
}

export const PROTECTED_RESET_ROLES = new Set<MembershipRole>([
  "master_admin",
  "director",
  "hr_admin",
]);

export const ROLE_LABELS: Record<MembershipRole, string> = {
  master_admin: "Master",
  director: "Director",
  hr_admin: "HR Admin",
  hr_member: "HR Member",
  committee_head: "Head",
  member: "Member",
  attendee: "Attendee",
};

export const ROLE_BADGE_COLORS: Record<MembershipRole, string> = {
  master_admin: "bg-[#002855] text-white border border-[#ffc627]",
  director: "bg-[#5a1b63] text-white border border-[#ffc627]/40",
  hr_admin: "bg-[#772583] text-white",
  hr_member: "bg-[#007377] text-white",
  committee_head: "bg-[#00629b] text-white",
  member: "bg-[#ebf3f8] text-[#002855]",
  attendee: "bg-[#f5edf7] text-[#5a1b63]",
};

export const SELECT_CLASS =
  "h-9 w-full min-w-0 truncate rounded-md border border-border bg-white pl-2.5 pr-7 text-xs font-semibold text-[#002855] focus:outline-2 focus:outline-[#772583] lg:h-8";

export const FILTER_SELECT_CLASS =
  "h-10 w-full min-w-0 max-w-full rounded-lg border border-border bg-white px-3 text-xs font-semibold text-[#002855] focus:outline-2 focus:outline-[#772583] sm:w-auto";
