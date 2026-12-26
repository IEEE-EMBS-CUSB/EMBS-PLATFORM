import { type MembershipRole } from "@/lib/auth-helpers";

export interface AddRosterMemberInput {
  fullName: string;
  email: string;
  phoneNumber?: string | null;
  role: MembershipRole;
  committeeId?: string | null;
  trackedCommitteeId?: string | null;
  trackedCommitteeIds?: string[];
  managedTrackId?: string | null;
  seasonId?: string;
}

export interface RosterActor {
  profile: {
    id?: string;
    personId?: string;
    role: MembershipRole;
    committeeId?: string | null;
    managedTrackId?: string | null;
  };
}

export const HR_ROLE_ONLY_COMMITTEE_ERROR =
  "Cannot assign Member or Committee Head to Human Resources. Use the HR Member or HR Admin role instead.";

export function isHrCommitteeRecord(comm: {
  slug?: string | null;
  name?: string | null;
}): boolean {
  return (
    comm.slug === "human-resources" ||
    (comm.name ?? "").trim().toLowerCase() === "human resources"
  );
}

export const VALID_ROLES = new Set<MembershipRole>([
  "master_admin",
  "director",
  "hr_admin",
  "hr_member",
  "committee_head",
  "member",
  "attendee",
]);

export const PROTECTED_FROM_HR_ADMIN_RESET = new Set<MembershipRole>([
  "master_admin",
  "director",
  "hr_admin",
]);

/**
 * Returns true if any active role held by a person is privileged and therefore
 * protected from password reset by an hr_admin.
 */
export function isProtectedFromHrAdminPasswordReset(
  roles: readonly MembershipRole[]
): boolean {
  return roles.some((role) => PROTECTED_FROM_HR_ADMIN_RESET.has(role));
}

export interface AddRosterMemberResult {
  ok: boolean;
  memberId?: string;
  personId?: string;
  phoneNumber?: string | null;
  existingPerson?: boolean;
  tempPassword?: string;
  error?: string;
}

