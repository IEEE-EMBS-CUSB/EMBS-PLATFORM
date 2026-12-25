"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { getActorContext, unauthorizedResult } from "@/lib/action-auth";
import { getServerSession } from "@/lib/session-cookie";
import {
  checkRateLimit,
  clearRateLimit,
  extractClientIp,
  formatRateLimitMessage,
  RATE_LIMIT_POLICIES,
  recordRateLimitFailure,
} from "@/lib/rate-limit";
import {
  createSessionAsActor,
  deleteSessionAsActor,
  extendSessionCheckinWindowAsActor,
  getSessionAttendanceRosterAsActor,
  recordMemberCheckin,
  setSessionMemberAttendanceAsActor,
  toggleSessionCheckinAsActor,
  updateSessionAsActor,
  type CheckinOpenOptions,
  type CreatedSessionSummary,
  type CreateSessionInput,
  type CreateSessionResult,
  type InstructorCandidate,
  type SessionAttendanceStatus,
  type SessionInstructorSummary,
  type SessionRosterRow,
  type UpdateSessionInput,
} from "@/services/hr-ops/attendance.service";

export type {
  CheckinOpenOptions,
  CreatedSessionSummary,
  CreateSessionInput,
  CreateSessionResult,
  InstructorCandidate,
  SessionAttendanceStatus,
  SessionInstructorSummary,
  SessionRosterRow,
  UpdateSessionInput,
};

function safeRevalidateAttendance() {
  try {
    revalidatePath("/hr", "layout");
    revalidatePath("/member", "layout");
    revalidatePath("/attendee", "layout");
    revalidatePath("/hr/attendance");
    revalidatePath("/hr");
    revalidatePath("/hr/ledger");
    revalidatePath("/hr/publishing");
    revalidatePath("/member/attendance");
    revalidatePath("/member");
    revalidatePath("/member/performance");
    revalidatePath("/attendee/attendance");
    revalidatePath("/attendee");
    revalidatePath("/attendee/performance");
  } catch {
    // Outside Next.js request context
  }
}

export async function createSessionAction(
  input: CreateSessionInput
): Promise<CreateSessionResult> {
  const actor = await getActorContext();
  if (!actor) return unauthorizedResult() as CreateSessionResult;
  const res = await createSessionAsActor(input, actor);
  if (res.ok) safeRevalidateAttendance();
  return res;
}

export async function updateSessionAction(
  input: UpdateSessionInput
): Promise<CreateSessionResult> {
  const actor = await getActorContext();
  if (!actor) return unauthorizedResult() as CreateSessionResult;
  const res = await updateSessionAsActor(input, actor);
  if (res.ok) safeRevalidateAttendance();
  return res;
}

export async function deleteSessionAction(
  sessionId: string
): Promise<{ ok: boolean; error?: string }> {
  const actor = await getActorContext();
  if (!actor) return unauthorizedResult();
  const res = await deleteSessionAsActor(sessionId, actor);
  if (res.ok) safeRevalidateAttendance();
  return res;
}

export async function toggleSessionCheckinAction(
  sessionId: string,
  open: boolean,
  windowMinutes: number = 30,
  options?: CheckinOpenOptions
): Promise<CreateSessionResult> {
  const actor = await getActorContext();
  if (!actor) return unauthorizedResult() as CreateSessionResult;
  const res = await toggleSessionCheckinAsActor(
    sessionId,
    open,
    windowMinutes,
    actor,
    options
  );
  if (res.ok) safeRevalidateAttendance();
  return res;
}

export async function extendSessionCheckinWindowAction(
  sessionId: string,
  extraMinutes: number = 15,
  options?: CheckinOpenOptions
): Promise<CreateSessionResult> {
  const actor = await getActorContext();
  if (!actor) return unauthorizedResult() as CreateSessionResult;
  const res = await extendSessionCheckinWindowAsActor(
    sessionId,
    extraMinutes,
    actor,
    options
  );
  if (res.ok) safeRevalidateAttendance();
  return res;
}

export async function getSessionAttendanceRosterAction(
  sessionId: string
): Promise<{
  ok: boolean;
  error?: string;
  roster?: SessionRosterRow[];
}> {
  const actor = await getActorContext();
  if (!actor) return unauthorizedResult();
  return getSessionAttendanceRosterAsActor(sessionId, actor);
}

export async function setSessionMemberAttendanceAction(input: {
  sessionId: string;
  membershipId: string;
  status: SessionAttendanceStatus;
  overrideReason?: string;
}): Promise<{
  ok: boolean;
  error?: string;
  pointsAwarded?: number;
  status?: SessionAttendanceStatus;
  statusUpdatedAt?: string;
}> {
  const actor = await getActorContext();
  if (!actor) return unauthorizedResult();
  const res = await setSessionMemberAttendanceAsActor(input, actor);
  if (res.ok) safeRevalidateAttendance();
  return res;
}

/**
 * Authenticated self-check-in for signed-in members/attendees.
 * Strictly ignores any client-supplied membershipId to prevent IDOR.
 */
export async function memberCheckinAction(
  checkinCode: string,
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  _unusedMembershipId?: string
): Promise<{
  ok: boolean;
  error?: string;
  pointsAwarded?: number;
  punctualityBonusAwarded?: number;
  isPunctual?: boolean;
  sessionTitle?: string;
}> {
  const session = await getServerSession();
  if (!session) {
    return {
      ok: false,
      error: "Unauthorized: please sign in to check in to a live session.",
    };
  }

  let clientIp = "unknown";
  try {
    const hdrs = await headers();
    clientIp = extractClientIp((name) => hdrs.get(name));
  } catch {
    // Outside Next.js request context
  }

  const personKey = `checkin:person:${session.personId}`;
  const ipKey = `checkin:ip:${clientIp}`;
  const [personLimit, ipLimit] = await Promise.all([
    checkRateLimit(personKey, RATE_LIMIT_POLICIES.checkinPerson),
    checkRateLimit(ipKey, RATE_LIMIT_POLICIES.checkinIp),
  ]);

  if (!personLimit.allowed || !ipLimit.allowed) {
    const retryAfter = Math.max(
      personLimit.retryAfterSeconds,
      ipLimit.retryAfterSeconds
    );
    return {
      ok: false,
      error: formatRateLimitMessage(retryAfter, "check-in"),
    };
  }

  const res = await recordMemberCheckin(checkinCode, session.participantId);
  if (res.ok) {
    await clearRateLimit(personKey);
    safeRevalidateAttendance();
  } else {
    await recordRateLimitFailure(personKey, RATE_LIMIT_POLICIES.checkinPerson);
    const isInvalidCodeError =
      /invalid check-in code|valid 6-digit numeric/i.test(res.error ?? "");
    if (isInvalidCodeError) {
      await recordRateLimitFailure(ipKey, RATE_LIMIT_POLICIES.checkinIp);
    }
  }
  return res;
}
