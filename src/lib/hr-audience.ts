import type { OperationalAudience } from "@/db/schema";
import {
  getAllowedOperationalAudiences,
  isAttendeeInstructorContext,
  type UserPermissionContext,
} from "@/lib/permissions";

export interface ResolvedHrAudience {
  audience: OperationalAudience;
  canSwitch: boolean;
  isAttendeeInstructor: boolean;
}

/**
 * Server-side authoritative audience resolver for `/hr/*` pages.
 * - Assigned Workshop Instructors are always locked to `"attendees"`.
 * - `hr_member` is always locked to their active `trackedAudience` (`"members"` or `"attendees"`).
 * - `master_admin`, `director`, `hr_admin`, and `committee_head` can toggle between
 *   `"members"` and `"attendees"` via `?audience=attendees`.
 */
export function resolveActiveHrAudience(
  profile: Pick<
    UserPermissionContext,
    "role" | "trackedAudience" | "instructedCommitteeId"
  >,
  requestedAudience?: string | string[] | null
): ResolvedHrAudience {
  const isAttendeeInstructor = isAttendeeInstructorContext(profile);
  const allowed = getAllowedOperationalAudiences(profile);

  if (allowed.length <= 1) {
    return {
      audience: allowed[0] ?? "members",
      canSwitch: false,
      isAttendeeInstructor,
    };
  }

  const raw = Array.isArray(requestedAudience)
    ? requestedAudience[0]
    : requestedAudience;
  const audience: OperationalAudience =
    raw === "attendees" ? "attendees" : "members";

  return {
    audience,
    canSwitch: true,
    isAttendeeInstructor,
  };
}
