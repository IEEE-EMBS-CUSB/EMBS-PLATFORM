"use server";

import { revalidatePath } from "next/cache";
import { getActorContext, unauthorizedResult } from "@/lib/action-auth";
import type { MembershipRole } from "@/lib/auth-helpers";
import {
  addRosterMemberAsActor,
  assignCommitteeAttendeeInstructorAsActor,
  assignDirectorTrackAsActor,
  assignHrTrackedCommitteesAsActor,
  assignHrTrackedScopesAsActor,
  assignMemberCommitteeAsActor,
  assignMemberRoleAsActor,
  bulkImportRosterAsActor,
  enrollCampaignRegistrantsAsAttendeesAsActor,
  reactivateRosterMemberAsActor,
  removeCommitteeAttendeeInstructorAsActor,
  removeRosterMemberAsActor,
  resetMemberPasswordAsActor,
  updatePersonInfoAsActor,
  updatePersonPhoneNumberAsActor,
  type AddRosterMemberInput,
  type HrTrackedScopeInput,
  type UpdatePersonInfoInput,
} from "@/services/hr-ops/roster.service";

export type { AddRosterMemberInput, HrTrackedScopeInput, UpdatePersonInfoInput };

function safeRevalidateRoster() {
  try {
    revalidatePath("/hr", "layout");
    revalidatePath("/hr/roster");
    revalidatePath("/hr");
  } catch {
    // Outside Next.js request context
  }
}

export async function addRosterMemberAction(input: AddRosterMemberInput) {
  const actor = await getActorContext();
  if (!actor) return unauthorizedResult();
  const res = await addRosterMemberAsActor(input, actor);
  if (res.ok) safeRevalidateRoster();
  return res;
}

export async function bulkImportRosterAction(csvContent: string) {
  const actor = await getActorContext();
  if (!actor) return unauthorizedResult();
  const res = await bulkImportRosterAsActor(csvContent, actor);
  if (res.ok) safeRevalidateRoster();
  return res;
}

export async function removeRosterMemberAction(memberId: string) {
  const actor = await getActorContext();
  if (!actor) return unauthorizedResult();
  const res = await removeRosterMemberAsActor(memberId, actor);
  if (res.ok) safeRevalidateRoster();
  return res;
}

export async function reactivateRosterMemberAction(memberId: string) {
  const actor = await getActorContext();
  if (!actor) return unauthorizedResult();
  const res = await reactivateRosterMemberAsActor(memberId, actor);
  if (res.ok) safeRevalidateRoster();
  return res;
}

export async function resetMemberPasswordAction(memberId: string) {
  const actor = await getActorContext();
  if (!actor) return { ok: false, tempPassword: "", error: "Unauthorized" };
  const res = await resetMemberPasswordAsActor(memberId, actor);
  if (res.ok) safeRevalidateRoster();
  return res;
}

export async function assignMemberRoleAction(
  memberId: string,
  newRole: MembershipRole
) {
  const actor = await getActorContext();
  if (!actor) return unauthorizedResult();
  const res = await assignMemberRoleAsActor(memberId, newRole, actor);
  if (res.ok) safeRevalidateRoster();
  return res;
}

export async function assignMemberCommitteeAction(
  memberId: string,
  committeeId: string | null
) {
  const actor = await getActorContext();
  if (!actor) return unauthorizedResult();
  const res = await assignMemberCommitteeAsActor(memberId, committeeId, actor);
  if (res.ok) safeRevalidateRoster();
  return res;
}

export async function assignHrTrackedCommitteesAction(
  memberId: string,
  committeeIds: string[]
) {
  const actor = await getActorContext();
  if (!actor) return unauthorizedResult();
  const res = await assignHrTrackedCommitteesAsActor(
    memberId,
    committeeIds,
    actor
  );
  if (res.ok) safeRevalidateRoster();
  return res;
}

export async function assignHrTrackedScopesAction(
  memberId: string,
  scopes: HrTrackedScopeInput[]
) {
  const actor = await getActorContext();
  if (!actor) return unauthorizedResult();
  const res = await assignHrTrackedScopesAsActor(memberId, scopes, actor);
  if (res.ok) safeRevalidateRoster();
  return res;
}

export async function assignCommitteeAttendeeInstructorAction(input: {
  committeeId: string;
  membershipId: string;
}) {
  const actor = await getActorContext();
  if (!actor) return unauthorizedResult();
  const res = await assignCommitteeAttendeeInstructorAsActor(input, actor);
  if (res.ok) {
    safeRevalidateRoster();
    try {
      revalidatePath("/hr/attendance");
      revalidatePath("/hr/tasks");
    } catch {
      // Outside Next.js request context
    }
  }
  return res;
}

export async function removeCommitteeAttendeeInstructorAction(input: {
  committeeId: string;
  membershipId: string;
}) {
  const actor = await getActorContext();
  if (!actor) return unauthorizedResult();
  const res = await removeCommitteeAttendeeInstructorAsActor(input, actor);
  if (res.ok) {
    safeRevalidateRoster();
    try {
      revalidatePath("/hr/attendance");
      revalidatePath("/hr/tasks");
    } catch {
      // Outside Next.js request context
    }
  }
  return res;
}

export async function enrollCampaignRegistrantsAsAttendeesAction(input: {
  campaignId: string;
  committeeId: string;
  registrationIds?: string[];
}) {
  const actor = await getActorContext();
  if (!actor) return unauthorizedResult();
  const res = await enrollCampaignRegistrantsAsAttendeesAsActor(input, actor);
  if (res.ok) {
    safeRevalidateRoster();
    try {
      revalidatePath("/hr/attendance");
      revalidatePath("/hr/tasks");
      revalidatePath("/events-admin");
    } catch {
      // Outside Next.js request context
    }
  }
  return res;
}

export async function updatePersonPhoneAction(
  memberId: string,
  phoneNumber: string | null
) {
  const actor = await getActorContext();
  if (!actor) return unauthorizedResult();
  const res = await updatePersonPhoneNumberAsActor(memberId, phoneNumber, actor);
  if (res.ok) {
    safeRevalidateRoster();
    try {
      revalidatePath("/hr/statistics");
    } catch {
      // Outside Next.js request context
    }
  }
  return res;
}

export async function updatePersonInfoAction(input: UpdatePersonInfoInput) {
  const actor = await getActorContext();
  if (!actor) return unauthorizedResult();
  const res = await updatePersonInfoAsActor(input, actor);
  if (res.ok) {
    safeRevalidateRoster();
    try {
      revalidatePath("/hr/statistics");
      revalidatePath("/hr/feedback");
      revalidatePath("/hr/ledger");
      revalidatePath("/hr/attendance");
      revalidatePath("/hr/tasks");
    } catch {
      // Outside Next.js request context
    }
  }
  return res;
}

export async function assignDirectorTrackAction(
  memberId: string,
  trackId: string | null
) {
  const actor = await getActorContext();
  if (!actor) return unauthorizedResult();
  const res = await assignDirectorTrackAsActor(memberId, trackId, actor);
  if (res.ok) {
    safeRevalidateRoster();
    try {
      revalidatePath("/hr/committees");
      revalidatePath("/hr/tasks");
      revalidatePath("/hr/ledger");
      revalidatePath("/hr/feedback");
    } catch {
      // Outside Next.js request context
    }
  }
  return res;
}
