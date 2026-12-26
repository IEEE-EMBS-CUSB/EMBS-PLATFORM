import crypto from "node:crypto";
import { db } from "@/db";
import * as schema from "@/db/schema";
import {
  and,
  eq,
  isNotNull,
  lt,
} from "drizzle-orm";
import type { MembershipRole } from "@/lib/auth-helpers";
import {
  isEligibleSessionInstructor,
  isSlideDeckRequiredForRole,
  isWebConferencingRequiredForRole,
  type OperationalAudience,
} from "@/lib/permissions";
import {
  type SessionMode,
} from "@/lib/season-settings";

import {
  isValidHttpUrl,
} from "../helpers";

export type SessionAttendanceStatus = "on_time" | "late" | "excused" | "absent";

export interface SessionRosterRow {
  membershipId: string;
  fullName: string;
  email: string;
  committeeName: string;
  role: MembershipRole;
  status: SessionAttendanceStatus;
  pointsAwarded: number;
  checkedInAt: string | null;
  statusUpdatedAt: string | null;
  overrideReason: string | null;
}

export type SessionCheckinState = "scheduled" | "live" | "closed";

export interface CheckinOpenOptions {
  resetPunctualityFromNow?: boolean;
}

/**
 * Pure source-of-truth check for a session's check-in lifecycle state:
 * - "closed": `checkinOpen` is false, or `checkinEndsAt` has passed.
 * - "scheduled": `checkinOpen` is armed, deadline is in the future, and `now < checkinStartsAt`.
 * - "live": `checkinOpen` is true and `now` is inside `[checkinStartsAt, checkinEndsAt]`.
 */
export function getSessionCheckinState(
  session: {
    checkinOpen: boolean;
    checkinStartsAt?: Date | string | null;
    checkinEndsAt?: Date | string | null;
  },
  now: Date = new Date()
): SessionCheckinState {
  if (!session.checkinOpen) return "closed";
  const nowMs = now.getTime();
  if (session.checkinEndsAt) {
    const deadline =
      session.checkinEndsAt instanceof Date
        ? session.checkinEndsAt
        : new Date(session.checkinEndsAt);
    if (!Number.isNaN(deadline.getTime()) && nowMs > deadline.getTime()) {
      return "closed";
    }
  }
  if (session.checkinStartsAt) {
    const start =
      session.checkinStartsAt instanceof Date
        ? session.checkinStartsAt
        : new Date(session.checkinStartsAt);
    if (!Number.isNaN(start.getTime()) && nowMs < start.getTime()) {
      return "scheduled";
    }
  }
  return "live";
}

/**
 * Pure source-of-truth check for whether a session's check-in window is currently live.
 * Returns false when scheduled for the future or once `checkinEndsAt` has passed.
 */
export function isSessionCheckinLive(
  session: {
    checkinOpen: boolean;
    checkinStartsAt?: Date | string | null;
    checkinEndsAt?: Date | string | null;
  },
  now: Date = new Date()
): boolean {
  return getSessionCheckinState(session, now) === "live";
}

/**
 * Computes the default auto-scheduled check-in window for a newly created session.
 * Sessions always auto-open at `startsAt` and remain open until `startsAt + windowMinutes`:
 * - Future start -> armed/scheduled (`checkinOpen: true`, opens automatically at `startsAt`).
 * - Recent past with countdown remaining -> live immediately for the remaining time.
 * - Older past whose window already elapsed -> closed (`checkinOpen: false`, can be re-opened).
 */
export function computeInitialSessionWindow(
  startsAt: Date,
  windowMinutes: number,
  now: Date = new Date()
): {
  checkinOpen: boolean;
  checkinStartsAt: Date;
  checkinEndsAt: Date;
} {
  const checkinEndsAt = new Date(startsAt.getTime() + windowMinutes * 60_000);
  return {
    checkinOpen: checkinEndsAt.getTime() > now.getTime(),
    checkinStartsAt: startsAt,
    checkinEndsAt,
  };
}

/**
 * Returns the effective timestamp from which punctuality cutoff is measured:
 * `punctualityStartsAt` when a delayed session was manually re-opened with a fresh grace period,
 * otherwise the session's original `startsAt`.
 */
export function getEffectivePunctualityAnchor(session: {
  startsAt: Date | string;
  punctualityStartsAt?: Date | string | null;
}): Date {
  const raw = session.punctualityStartsAt ?? session.startsAt;
  return raw instanceof Date ? raw : new Date(raw);
}

/**
 * Returns true if `now` is strictly after the session's effective punctuality cutoff.
 */
export function hasPunctualityCutoffPassed(
  session: {
    startsAt: Date | string;
    punctualityStartsAt?: Date | string | null;
    punctualityCutoffMinutes: number;
  },
  now: Date = new Date()
): boolean {
  const anchor = getEffectivePunctualityAnchor(session);
  const cutoffMs =
    anchor.getTime() + session.punctualityCutoffMinutes * 60_000;
  return now.getTime() > cutoffMs;
}

/**
 * Evaluates whether a check-in occurring at `now` qualifies as punctual.
 */
export function isCheckinPunctual(
  session: {
    startsAt: Date | string;
    punctualityStartsAt?: Date | string | null;
    punctualityCutoffMinutes: number;
  },
  now: Date = new Date()
): boolean {
  return !hasPunctualityCutoffPassed(session, now);
}

/**
 * Deterministically maps a manual HR attendance status to DB fields and points.
 */
export function computePointsForAttendanceStatus(input: {
  status: SessionAttendanceStatus;
  basePoints: number;
  punctualityBonus: number;
  isAttendee?: boolean;
}): {
  dbStatus: "present" | "excused" | "absent";
  isPunctual: boolean;
  pointsAwarded: number;
} {
  const { status, basePoints, punctualityBonus } = input;
  switch (status) {
    case "on_time":
      return {
        dbStatus: "present",
        isPunctual: true,
        pointsAwarded: basePoints + punctualityBonus,
      };
    case "late":
      return {
        dbStatus: "present",
        isPunctual: false,
        pointsAwarded: basePoints,
      };
    case "excused":
      return {
        dbStatus: "excused",
        isPunctual: false,
        pointsAwarded: 0,
      };
    case "absent":
    default:
      return {
        dbStatus: "absent",
        isPunctual: false,
        pointsAwarded: 0,
      };
  }
}

/**
 * Lazily closes any expired check-in windows for a season so DB state stays consistent
 * without needing an external cron daemon. Preserves `checkinCode` so the session's
 * 1 persistent QR code stays valid if HR re-opens check-in later.
 */
export async function closeExpiredSessionsForSeason(
  seasonId: string,
  now: Date = new Date()
): Promise<void> {
  try {
    await db
      .update(schema.branchSessions)
      .set({
        checkinOpen: false,
      })
      .where(
        and(
          eq(schema.branchSessions.seasonId, seasonId),
          eq(schema.branchSessions.checkinOpen, true),
          isNotNull(schema.branchSessions.checkinEndsAt),
          lt(schema.branchSessions.checkinEndsAt, now)
        )
      );
  } catch {
    // Non-fatal lazy cleanup
  }
}

function generate6DigitCode(): string {
  return crypto.randomInt(100000, 1000000).toString();
}

export async function generateUnique6DigitCode(seasonId: string): Promise<string> {
  for (let attempt = 0; attempt < 10; attempt++) {
    const candidate = generate6DigitCode();
    const [existing] = await db
      .select({ id: schema.branchSessions.id })
      .from(schema.branchSessions)
      .where(
        and(
          eq(schema.branchSessions.seasonId, seasonId),
          eq(schema.branchSessions.checkinCode, candidate)
        )
      )
      .limit(1);
    if (!existing) return candidate;
  }
  return generate6DigitCode();
}

export interface SessionInstructorSummary {
  membershipId: string;
  fullName: string;
  role: MembershipRole;
}

export interface InstructorCandidate {
  membershipId: string;
  personId: string;
  fullName: string;
  email?: string;
  phoneNumber?: string | null;
  role: MembershipRole;
  committeeId: string | null;
  committeeName?: string | null;
  isActive?: boolean;
}

const INSTRUCTOR_ROLE_PRIORITY: Record<MembershipRole, number> = {
  master_admin: 1,
  director: 2,
  hr_admin: 3,
  committee_head: 4,
  hr_member: 5,
  member: 6,
  attendee: 7,
};

/**
 * Pure validator for session delivery mode, slide deck, online link, and offline location fields.
 * Enforces role-based requirement for slide deck (all sessions) and web conferencing link (online sessions).
 */
export function validateSessionDeliveryFields(input: {
  role: MembershipRole;
  sessionMode?: SessionMode | string;
  slideDeckUrl?: string | null;
  webConferencingUrl?: string | null;
  locationUrl?: string | null;
  locationAddress?: string | null;
}):
  | {
      ok: true;
      sessionMode: SessionMode;
      slideDeckUrl: string | null;
      webConferencingUrl: string | null;
      locationUrl: string | null;
      locationAddress: string | null;
    }
  | { ok: false; error: string } {
  const rawMode = input.sessionMode ?? "offline";
  if (rawMode !== "offline" && rawMode !== "online") {
    return { ok: false, error: "Session mode must be online or offline." };
  }
  const sessionMode: SessionMode = rawMode;

  const trimmedSlideDeckUrl = input.slideDeckUrl?.trim() ?? "";
  if (isSlideDeckRequiredForRole(input.role) && !trimmedSlideDeckUrl) {
    return { ok: false, error: "Slide deck URL is required." };
  }
  if (trimmedSlideDeckUrl && !isValidHttpUrl(trimmedSlideDeckUrl)) {
    return {
      ok: false,
      error: "Slide deck must be a valid http:// or https:// URL.",
    };
  }

  if (sessionMode === "online") {
    const trimmedWebConferencingUrl = input.webConferencingUrl?.trim() ?? "";
    if (
      isWebConferencingRequiredForRole(input.role, "online") &&
      !trimmedWebConferencingUrl
    ) {
      return {
        ok: false,
        error: "Web conferencing link is required for online sessions.",
      };
    }
    if (
      trimmedWebConferencingUrl &&
      !isValidHttpUrl(trimmedWebConferencingUrl)
    ) {
      return {
        ok: false,
        error:
          "Web conferencing link must be a valid http:// or https:// URL.",
      };
    }
    return {
      ok: true,
      sessionMode,
      slideDeckUrl: trimmedSlideDeckUrl || null,
      webConferencingUrl: trimmedWebConferencingUrl || null,
      locationUrl: null,
      locationAddress: null,
    };
  }

  const trimmedLocationUrl = input.locationUrl?.trim() ?? "";
  if (trimmedLocationUrl && !isValidHttpUrl(trimmedLocationUrl)) {
    return {
      ok: false,
      error: "Location link must be a valid http:// or https:// URL.",
    };
  }
  const trimmedLocationAddress = input.locationAddress?.trim() ?? "";
  if (trimmedLocationAddress.length > 300) {
    return {
      ok: false,
      error: "Location address must be 300 characters or fewer.",
    };
  }

  return {
    ok: true,
    sessionMode,
    slideDeckUrl: trimmedSlideDeckUrl || null,
    webConferencingUrl: null,
    locationUrl: trimmedLocationUrl || null,
    locationAddress: trimmedLocationAddress || null,
  };
}

/**
 * Filters a pool of roster candidates to those eligible to instruct a session for
 * `sessionCommitteeId` (committee heads for committee sessions; master/director/hr_admin
 * for branch-wide sessions), deduplicating multi-hat leaders by `personId`.
 */
export function filterEligibleInstructorCandidates<
  T extends InstructorCandidate,
>(
  candidates: readonly T[],
  sessionCommitteeId: string | null,
  hrCommitteeId?: string | null
): T[] {
  const eligible = candidates.filter((c) =>
    isEligibleSessionInstructor(
      {
        role: c.role,
        committeeId: c.committeeId,
        isActive: c.isActive,
      },
      sessionCommitteeId,
      hrCommitteeId
    )
  );

  const bestByPerson = new Map<string, T>();
  for (const cand of eligible) {
    const existing = bestByPerson.get(cand.personId);
    if (
      !existing ||
      INSTRUCTOR_ROLE_PRIORITY[cand.role] <
        INSTRUCTOR_ROLE_PRIORITY[existing.role]
    ) {
      bestByPerson.set(cand.personId, cand);
    }
  }
  return Array.from(bestByPerson.values());
}

/**
 * Validates that at least one eligible instructor is assigned and that every
 * requested membership ID belongs to an active eligible instructor for the session scope.
 */
export function validateSessionInstructors(input: {
  requestedIds?: readonly string[];
  resolvedCandidates: readonly InstructorCandidate[];
  sessionCommitteeId: string | null;
  hrCommitteeId?: string | null;
  audience?: OperationalAudience;
  attendeeInstructorMembershipIds?: ReadonlySet<string> | null;
}):
  | { ok: true; instructors: SessionInstructorSummary[] }
  | { ok: false; error: string } {
  const uniqueRequestedIds = Array.from(
    new Set(
      (input.requestedIds ?? [])
        .map((id) => (typeof id === "string" ? id.trim() : ""))
        .filter(Boolean)
    )
  );

  if (uniqueRequestedIds.length === 0) {
    return {
      ok: false,
      error: "Please assign at least one instructor for this session.",
    };
  }

  const candidateById = new Map(
    input.resolvedCandidates.map((c) => [c.membershipId, c])
  );
  const seenPersons = new Set<string>();
  const instructors: SessionInstructorSummary[] = [];

  const scopeError =
    input.sessionCommitteeId === null
      ? "All instructors for a branch-wide session must be active Master Admins, Directors, or HR Admins."
      : input.audience === "attendees"
        ? "All instructors for an attendee session must be active Committee Heads or assigned Workshop Instructors of that committee."
        : "All instructors for a committee session must be active Committee Heads (or HR Admins for Human Resources) of that committee.";

  for (const id of uniqueRequestedIds) {
    const candidate = candidateById.get(id);
    if (
      !candidate ||
      !isEligibleSessionInstructor(
        {
          id: candidate.membershipId,
          role: candidate.role,
          committeeId: candidate.committeeId,
          isActive: candidate.isActive,
        },
        input.sessionCommitteeId,
        input.hrCommitteeId,
        {
          audience: input.audience,
          attendeeInstructorMembershipIds: input.attendeeInstructorMembershipIds,
        }
      )
    ) {
      return { ok: false, error: scopeError };
    }
    if (seenPersons.has(candidate.personId)) {
      continue;
    }
    seenPersons.add(candidate.personId);
    instructors.push({
      membershipId: candidate.membershipId,
      fullName: candidate.fullName,
      role: candidate.role,
    });
  }

  return { ok: true, instructors };
}

export interface CreatedSessionSummary {
  id: string;
  title: string;
  committeeId: string | null;
  committeeName: string;
  audience?: OperationalAudience;
  startsAt: Date;
  checkinOpen: boolean;
  checkinCode: string | null;
  checkinStartsAt: Date | null;
  checkinEndsAt: Date | null;
  punctualityStartsAt: Date | null;
  punctualityCutoffMinutes: number;
  basePoints: number;
  punctualityBonus: number;
  sessionMode: SessionMode;
  slideDeckUrl: string | null;
  webConferencingUrl: string | null;
  locationUrl: string | null;
  locationAddress: string | null;
  instructors: SessionInstructorSummary[];
  attendanceCount: number;
}

export interface CreateSessionResult {
  ok: boolean;
  error?: string;
  sessionId?: string;
  session?: CreatedSessionSummary;
  checkinCode?: string | null;
  checkinStartsAt?: Date | null;
  checkinEndsAt?: Date | null;
  punctualityStartsAt?: Date | null;
  checkinOpen?: boolean;
}

export interface CreateSessionInput {
  title: string;
  startsAt: string;
  committeeId?: string | null;
  audience?: OperationalAudience;
  sessionMode?: SessionMode;
  slideDeckUrl?: string | null;
  webConferencingUrl?: string | null;
  locationUrl?: string | null;
  locationAddress?: string | null;
  instructorMembershipIds?: string[];
  checkinWindowMinutes?: number;
  punctualityCutoffMinutes?: number;
  basePoints?: number;
  punctualityBonus?: number;
  seasonId?: string;
}

export interface AttendanceActor {
  profile: {
    id: string;
    role: MembershipRole;
    committeeId: string | null;
    trackedCommitteeId?: string | null;
    trackedAudience?: OperationalAudience | null;
    instructedCommitteeId?: string | null;
    email?: string;
    fullName?: string;
  };
}

