import crypto from "node:crypto";
import { db, withTransaction } from "@/db";
import * as schema from "@/db/schema";
import { and, asc, eq, inArray, isNotNull, lt, ne } from "drizzle-orm";
import type { MembershipRole } from "@/lib/auth-helpers";
import {
  canManageCommitteeSessions,
  getOperationalCommitteeScope,
  isAttendeeInstructorContext,
  isEligibleSessionInstructor,
  isSlideDeckRequiredForRole,
  isWebConferencingRequiredForRole,
  type OperationalAudience,
} from "@/lib/permissions";
import {
  getAttendanceScoringForMode,
  normalizeSeasonSettings,
  type SessionMode,
} from "@/lib/season-settings";
import { upsertScoreLedgerEntry } from "@/db/ledger";
import { parseTaskDueAt } from "@/lib/format";
import { deduplicateRecipientsByPerson } from "./tasks.service";
import {
  formatMonthInCairo,
  getPostgresErrorCode,
  isValidHttpUrl,
  resolveActiveSeason,
  sanitizeDbError,
} from "./helpers";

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

async function generateUnique6DigitCode(seasonId: string): Promise<string> {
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

export async function createSessionAsActor(
  input: CreateSessionInput,
  actor: AttendanceActor
): Promise<CreateSessionResult> {
  const actorScopeCommitteeId = getOperationalCommitteeScope(actor.profile);
  const targetCommitteeId =
    input.committeeId !== undefined ? input.committeeId : actorScopeCommitteeId;

  const resolvedAudience: OperationalAudience = isAttendeeInstructorContext(
    actor.profile
  )
    ? "attendees"
    : actor.profile.role === "hr_member"
      ? (actor.profile.trackedAudience ?? "members")
      : input.audience === "attendees"
        ? "attendees"
        : "members";

  const permCtx = {
    id: actor.profile.id,
    email: actor.profile.email ?? "",
    role: actor.profile.role,
    committeeId: actor.profile.committeeId,
    trackedCommitteeId: actor.profile.trackedCommitteeId,
    trackedAudience: actor.profile.trackedAudience,
    instructedCommitteeId: actor.profile.instructedCommitteeId,
  };

  if (
    !canManageCommitteeSessions(
      permCtx,
      targetCommitteeId ?? null,
      resolvedAudience
    )
  ) {
    return {
      ok: false,
      error:
        "Unauthorized: you do not have permission to create sessions for this scope.",
    };
  }

  const trimmedTitle = input.title?.trim() ?? "";
  if (!trimmedTitle) {
    return { ok: false, error: "Session title is required." };
  }
  const startsAtDate = parseTaskDueAt(input.startsAt);
  if (!startsAtDate) {
    return { ok: false, error: "A valid session start date/time is required." };
  }

  const deliveryCheck = validateSessionDeliveryFields({
    role: actor.profile.role,
    sessionMode: input.sessionMode,
    slideDeckUrl: input.slideDeckUrl,
    webConferencingUrl: input.webConferencingUrl,
    locationUrl: input.locationUrl,
    locationAddress: input.locationAddress,
  });
  if (!deliveryCheck.ok) {
    return { ok: false, error: deliveryCheck.error };
  }
  const {
    sessionMode,
    slideDeckUrl,
    webConferencingUrl,
    locationUrl,
    locationAddress,
  } = deliveryCheck;

  const requestedInstructorIds = Array.from(
    new Set(
      (input.instructorMembershipIds ?? [])
        .map((id) => (typeof id === "string" ? id.trim() : ""))
        .filter(Boolean)
    )
  );
  if (requestedInstructorIds.length === 0) {
    return {
      ok: false,
      error: "Please assign at least one instructor for this session.",
    };
  }

  try {
    const seasonRes = await resolveActiveSeason(input.seasonId);
    if (!seasonRes.ok) return { ok: false, error: seasonRes.error };
    const seasonId = seasonRes.season.id;
    const attDefaults = normalizeSeasonSettings(
      seasonRes.season.settingsJson
    ).attendance;
    const modeScoring = getAttendanceScoringForMode(attDefaults, sessionMode);

    const windowMinutes =
      input.checkinWindowMinutes ?? attDefaults.defaultCheckinWindowMinutes;
    const punctualityCutoff =
      input.punctualityCutoffMinutes ?? attDefaults.punctualityCutoffMinutes;
    // Committee heads always inherit HR's mode-specific scoring; HR/Master roles may override per session
    const canOverrideSessionPoints =
      actor.profile.role === "master_admin" ||
      actor.profile.role === "hr_admin" ||
      actor.profile.role === "hr_member";
    const basePoints = canOverrideSessionPoints
      ? (input.basePoints ?? modeScoring.basePoints)
      : modeScoring.basePoints;
    const punctualityBonus = canOverrideSessionPoints
      ? (input.punctualityBonus ?? modeScoring.punctualityBonus)
      : modeScoring.punctualityBonus;

    if (!Number.isFinite(windowMinutes) || windowMinutes < 1 || windowMinutes > 720) {
      return { ok: false, error: "Check-in window must be between 1 and 720 minutes." };
    }
    if (!Number.isFinite(punctualityCutoff) || punctualityCutoff < 0 || punctualityCutoff > 240) {
      return { ok: false, error: "Punctuality cutoff must be between 0 and 240 minutes." };
    }
    if (!Number.isInteger(basePoints) || basePoints < 0 || basePoints > 500) {
      return { ok: false, error: "Base points must be an integer between 0 and 500." };
    }
    if (!Number.isInteger(punctualityBonus) || punctualityBonus < 0 || punctualityBonus > 500) {
      return { ok: false, error: "Punctuality bonus must be an integer between 0 and 500." };
    }

    let committeeName = "Branch-wide";
    let sessionHrCommitteeId: string | null = null;
    if (targetCommitteeId) {
      const [comm] = await db
        .select({
          id: schema.committees.id,
          name: schema.committees.name,
          slug: schema.committees.slug,
        })
        .from(schema.committees)
        .where(
          and(
            eq(schema.committees.id, targetCommitteeId),
            eq(schema.committees.seasonId, seasonId),
            eq(schema.committees.isActive, true)
          )
        )
        .limit(1);
      if (!comm) {
        return { ok: false, error: "Selected committee does not exist in the active season." };
      }
      committeeName = comm.name;
      if (
        comm.slug === "human-resources" ||
        comm.name.toLowerCase() === "human resources"
      ) {
        sessionHrCommitteeId = comm.id;
      }
    }

    const dbInstructorRows = await db
      .select({
        membershipId: schema.rosterMemberships.id,
        personId: schema.rosterMemberships.personId,
        fullName: schema.persons.fullName,
        role: schema.rosterMemberships.role,
        committeeId: schema.rosterMemberships.committeeId,
        membershipActive: schema.rosterMemberships.isActive,
        personActive: schema.persons.isActive,
      })
      .from(schema.rosterMemberships)
      .innerJoin(
        schema.persons,
        eq(schema.rosterMemberships.personId, schema.persons.id)
      )
      .where(
        and(
          eq(schema.rosterMemberships.seasonId, seasonId),
          inArray(schema.rosterMemberships.id, requestedInstructorIds)
        )
      );

    let attendeeInstructorIds: Set<string> | null = null;
    if (resolvedAudience === "attendees" && targetCommitteeId) {
      const instRows = await db
        .select({ membershipId: schema.committeeAttendeeInstructors.membershipId })
        .from(schema.committeeAttendeeInstructors)
        .where(
          and(
            eq(schema.committeeAttendeeInstructors.seasonId, seasonId),
            eq(schema.committeeAttendeeInstructors.committeeId, targetCommitteeId)
          )
        );
      attendeeInstructorIds = new Set(instRows.map((r) => r.membershipId));
    }

    const instructorCheck = validateSessionInstructors({
      requestedIds: requestedInstructorIds,
      resolvedCandidates: dbInstructorRows.map((r) => ({
        membershipId: r.membershipId,
        personId: r.personId,
        fullName: r.fullName,
        role: r.role as MembershipRole,
        committeeId: r.committeeId,
        isActive: r.membershipActive && r.personActive,
      })),
      sessionCommitteeId: targetCommitteeId || null,
      hrCommitteeId: sessionHrCommitteeId,
      audience: resolvedAudience,
      attendeeInstructorMembershipIds: attendeeInstructorIds,
    });
    if (!instructorCheck.ok) {
      return { ok: false, error: instructorCheck.error };
    }

    const now = new Date();
    // Always assign 1 persistent 6-digit code / QR at creation so presenters can add it to slides early
    const code = await generateUnique6DigitCode(seasonId);
    const { checkinOpen, checkinStartsAt, checkinEndsAt } =
      computeInitialSessionWindow(startsAtDate, windowMinutes, now);

    const session = await withTransaction(async (tx) => {
      const [inserted] = await tx
        .insert(schema.branchSessions)
        .values({
          seasonId,
          committeeId: targetCommitteeId || null,
          audience: resolvedAudience,
          title: trimmedTitle,
          startsAt: startsAtDate,
          checkinOpen,
          checkinCode: code,
          checkinStartsAt,
          checkinEndsAt,
          punctualityStartsAt: null,
          punctualityCutoffMinutes: punctualityCutoff,
          basePoints,
          punctualityBonus,
          sessionMode,
          slideDeckUrl,
          webConferencingUrl,
          locationUrl,
          locationAddress,
        })
        .returning();

      await tx.insert(schema.branchSessionInstructors).values(
        instructorCheck.instructors.map((inst) => ({
          seasonId,
          sessionId: inserted.id,
          membershipId: inst.membershipId,
        }))
      );

      return inserted;
    });

    const createdSummary: CreatedSessionSummary = {
      id: session.id,
      title: session.title,
      committeeId: session.committeeId,
      committeeName,
      audience: session.audience,
      startsAt: session.startsAt,
      checkinOpen: session.checkinOpen,
      checkinCode: session.checkinCode,
      checkinStartsAt: session.checkinStartsAt,
      checkinEndsAt: session.checkinEndsAt,
      punctualityStartsAt: session.punctualityStartsAt,
      punctualityCutoffMinutes: session.punctualityCutoffMinutes,
      basePoints: session.basePoints,
      punctualityBonus: session.punctualityBonus,
      sessionMode: (session.sessionMode === "online" ? "online" : "offline"),
      slideDeckUrl: session.slideDeckUrl,
      webConferencingUrl: session.webConferencingUrl,
      locationUrl: session.locationUrl,
      locationAddress: session.locationAddress,
      instructors: instructorCheck.instructors,
      attendanceCount: 0,
    };

    return {
      ok: true,
      sessionId: session.id,
      session: createdSummary,
      checkinCode: session.checkinCode,
      checkinStartsAt: session.checkinStartsAt,
      checkinEndsAt: session.checkinEndsAt,
      punctualityStartsAt: session.punctualityStartsAt,
      checkinOpen: session.checkinOpen,
    };
  } catch (err: unknown) {
    return { ok: false, error: sanitizeDbError(err, "Failed to create session.") };
  }
}

export interface UpdateSessionInput {
  sessionId: string;
  title: string;
  startsAt: string;
  sessionMode?: SessionMode;
  slideDeckUrl?: string | null;
  webConferencingUrl?: string | null;
  locationUrl?: string | null;
  locationAddress?: string | null;
  basePoints: number;
  punctualityBonus: number;
  checkinWindowMinutes?: number;
  punctualityCutoffMinutes: number;
  instructorMembershipIds?: string[];
}

export async function updateSessionAsActor(
  input: UpdateSessionInput,
  actor: AttendanceActor
): Promise<CreateSessionResult> {
  const trimmedTitle = input.title?.trim() ?? "";
  if (!trimmedTitle) {
    return { ok: false, error: "Session title is required." };
  }
  const startsAtDate = parseTaskDueAt(input.startsAt);
  if (!startsAtDate) {
    return { ok: false, error: "Please provide a valid session start date and time." };
  }
  if (
    input.checkinWindowMinutes !== undefined &&
    (!Number.isFinite(input.checkinWindowMinutes) ||
      input.checkinWindowMinutes < 1 ||
      input.checkinWindowMinutes > 720)
  ) {
    return { ok: false, error: "Check-in window must be between 1 and 720 minutes." };
  }
  if (!Number.isInteger(input.basePoints) || input.basePoints < 0 || input.basePoints > 500) {
    return { ok: false, error: "Base points must be an integer between 0 and 500." };
  }
  if (
    !Number.isInteger(input.punctualityBonus) ||
    input.punctualityBonus < 0 ||
    input.punctualityBonus > 500
  ) {
    return { ok: false, error: "Punctuality bonus must be an integer between 0 and 500." };
  }
  if (
    !Number.isInteger(input.punctualityCutoffMinutes) ||
    input.punctualityCutoffMinutes < 0 ||
    input.punctualityCutoffMinutes > 240
  ) {
    return {
      ok: false,
      error: "Punctuality cutoff must be between 0 and 240 minutes.",
    };
  }

  try {
    const [existing] = await db
      .select()
      .from(schema.branchSessions)
      .where(eq(schema.branchSessions.id, input.sessionId))
      .limit(1);
    if (!existing) {
      return { ok: false, error: "Session not found." };
    }

    const seasonRes = await resolveActiveSeason(existing.seasonId);
    if (!seasonRes.ok) return { ok: false, error: seasonRes.error };

    const permCtx = {
      id: actor.profile.id,
      email: actor.profile.email ?? "",
      role: actor.profile.role,
      committeeId: actor.profile.committeeId,
      trackedCommitteeId: actor.profile.trackedCommitteeId,
      trackedAudience: actor.profile.trackedAudience,
      instructedCommitteeId: actor.profile.instructedCommitteeId,
    };
    if (
      !canManageCommitteeSessions(permCtx, existing.committeeId, existing.audience)
    ) {
      return {
        ok: false,
        error: "Unauthorized: you can only edit sessions for your assigned committee.",
      };
    }

    const sessionMode: SessionMode =
      input.sessionMode ?? (existing.sessionMode === "online" ? "online" : "offline");
    const slideDeckUrl = input.slideDeckUrl?.trim() || null;
    const webConferencingUrl =
      sessionMode === "online" ? input.webConferencingUrl?.trim() || null : null;
    const locationUrl =
      sessionMode === "offline" ? input.locationUrl?.trim() || null : null;
    const locationAddress =
      sessionMode === "offline" ? input.locationAddress?.trim() || null : null;

    if (isSlideDeckRequiredForRole(actor.profile.role) && !slideDeckUrl) {
      return {
        ok: false,
        error: "A valid http:// or https:// slide deck URL is required.",
      };
    }
    if (slideDeckUrl && !isValidHttpUrl(slideDeckUrl)) {
      return {
        ok: false,
        error: "Slide deck link must be a valid http:// or https:// URL.",
      };
    }
    if (
      sessionMode === "online" &&
      isWebConferencingRequiredForRole(actor.profile.role, sessionMode) &&
      !webConferencingUrl
    ) {
      return {
        ok: false,
        error: "A valid http:// or https:// meeting link is required for online sessions.",
      };
    }
    if (webConferencingUrl && !isValidHttpUrl(webConferencingUrl)) {
      return {
        ok: false,
        error: "Meeting link must be a valid http:// or https:// URL.",
      };
    }
    if (locationUrl && !isValidHttpUrl(locationUrl)) {
      return {
        ok: false,
        error: "Location URL must be a valid http:// or https:// URL.",
      };
    }

    const oldMonth = formatMonthInCairo(existing.startsAt);
    const newMonth = formatMonthInCairo(startsAtDate);

    let validatedInstructors: SessionInstructorSummary[] | null = null;
    if (input.instructorMembershipIds !== undefined) {
      const requestedInstructorIds = Array.from(
        new Set(
          input.instructorMembershipIds
            .map((id) => (typeof id === "string" ? id.trim() : ""))
            .filter(Boolean)
        )
      );

      let sessionHrCommitteeId: string | null = null;
      if (existing.committeeId) {
        const [comm] = await db
          .select({
            id: schema.committees.id,
            slug: schema.committees.slug,
            name: schema.committees.name,
          })
          .from(schema.committees)
          .where(eq(schema.committees.id, existing.committeeId))
          .limit(1);
        if (
          comm &&
          (comm.slug === "human-resources" ||
            comm.name.toLowerCase() === "human resources")
        ) {
          sessionHrCommitteeId = comm.id;
        }
      }

      const dbInstructorRows =
        requestedInstructorIds.length > 0
          ? await db
              .select({
                membershipId: schema.rosterMemberships.id,
                personId: schema.rosterMemberships.personId,
                fullName: schema.persons.fullName,
                role: schema.rosterMemberships.role,
                committeeId: schema.rosterMemberships.committeeId,
                membershipActive: schema.rosterMemberships.isActive,
                personActive: schema.persons.isActive,
              })
              .from(schema.rosterMemberships)
              .innerJoin(
                schema.persons,
                eq(schema.rosterMemberships.personId, schema.persons.id)
              )
              .where(
                and(
                  eq(schema.rosterMemberships.seasonId, existing.seasonId),
                  inArray(schema.rosterMemberships.id, requestedInstructorIds)
                )
              )
          : [];

      let attendeeInstructorIds: Set<string> | null = null;
      if (existing.audience === "attendees" && existing.committeeId) {
        const instRows = await db
          .select({
            membershipId: schema.committeeAttendeeInstructors.membershipId,
          })
          .from(schema.committeeAttendeeInstructors)
          .where(
            and(
              eq(
                schema.committeeAttendeeInstructors.seasonId,
                existing.seasonId
              ),
              eq(
                schema.committeeAttendeeInstructors.committeeId,
                existing.committeeId
              )
            )
          );
        attendeeInstructorIds = new Set(instRows.map((r) => r.membershipId));
      }

      const instructorCheck = validateSessionInstructors({
        requestedIds: requestedInstructorIds,
        resolvedCandidates: dbInstructorRows.map((r) => ({
          membershipId: r.membershipId,
          personId: r.personId,
          fullName: r.fullName,
          role: r.role as MembershipRole,
          committeeId: r.committeeId,
          isActive: r.membershipActive && r.personActive,
        })),
        sessionCommitteeId: existing.committeeId,
        hrCommitteeId: sessionHrCommitteeId,
        audience: existing.audience,
        attendeeInstructorMembershipIds: attendeeInstructorIds,
      });
      if (!instructorCheck.ok) {
        return { ok: false, error: instructorCheck.error };
      }
      validatedInstructors = instructorCheck.instructors;
    }

    const attDefaults = normalizeSeasonSettings(
      seasonRes.season.settingsJson
    ).attendance;
    const canOverrideSessionPoints =
      actor.profile.role === "master_admin" ||
      actor.profile.role === "hr_admin" ||
      actor.profile.role === "hr_member";
    let effectiveBasePoints = existing.basePoints;
    let effectivePunctualityBonus = existing.punctualityBonus;
    if (canOverrideSessionPoints) {
      effectiveBasePoints = input.basePoints;
      effectivePunctualityBonus = input.punctualityBonus;
    } else if (sessionMode !== existing.sessionMode) {
      const modeScoring = getAttendanceScoringForMode(attDefaults, sessionMode);
      effectiveBasePoints = modeScoring.basePoints;
      effectivePunctualityBonus = modeScoring.punctualityBonus;
    }

    const startsAtChanged = existing.startsAt.getTime() !== startsAtDate.getTime();
    const shouldRecomputeWindow =
      startsAtChanged || input.checkinWindowMinutes !== undefined;
    let nextCheckinOpen = existing.checkinOpen;
    let nextCheckinStartsAt = existing.checkinStartsAt;
    let nextCheckinEndsAt = existing.checkinEndsAt;
    if (shouldRecomputeWindow) {
      const existingWindowMins =
        existing.checkinStartsAt && existing.checkinEndsAt
          ? Math.min(
              720,
              Math.max(
                1,
                Math.round(
                  (existing.checkinEndsAt.getTime() -
                    existing.checkinStartsAt.getTime()) /
                    60_000
                )
              )
            )
          : attDefaults.defaultCheckinWindowMinutes;
      const windowMins = input.checkinWindowMinutes ?? existingWindowMins;
      const computedWindow = computeInitialSessionWindow(
        startsAtDate,
        windowMins,
        new Date()
      );
      nextCheckinOpen = computedWindow.checkinOpen;
      nextCheckinStartsAt = computedWindow.checkinStartsAt;
      nextCheckinEndsAt = computedWindow.checkinEndsAt;
    }
    const nextPunctualityStartsAt = startsAtChanged
      ? null
      : existing.punctualityStartsAt;

    const pointsOrMonthChanged =
      existing.basePoints !== effectiveBasePoints ||
      existing.punctualityBonus !== effectivePunctualityBonus ||
      oldMonth !== newMonth ||
      existing.title !== trimmedTitle;

    const updated = await withTransaction(async (tx) => {
      const [row] = await tx
        .update(schema.branchSessions)
        .set({
          title: trimmedTitle,
          startsAt: startsAtDate,
          sessionMode,
          slideDeckUrl,
          webConferencingUrl,
          locationUrl,
          locationAddress,
          basePoints: effectiveBasePoints,
          punctualityBonus: effectivePunctualityBonus,
          punctualityCutoffMinutes: input.punctualityCutoffMinutes,
          checkinOpen: nextCheckinOpen,
          checkinStartsAt: nextCheckinStartsAt,
          checkinEndsAt: nextCheckinEndsAt,
          punctualityStartsAt: nextPunctualityStartsAt,
        })
        .where(eq(schema.branchSessions.id, existing.id))
        .returning();

      if (validatedInstructors !== null) {
        await tx
          .delete(schema.branchSessionInstructors)
          .where(eq(schema.branchSessionInstructors.sessionId, existing.id));
        await tx.insert(schema.branchSessionInstructors).values(
          validatedInstructors.map((inst) => ({
            seasonId: existing.seasonId,
            sessionId: existing.id,
            membershipId: inst.membershipId,
          }))
        );
      }

      if (pointsOrMonthChanged) {
        const existingAttendance = await tx
          .select({
            rec: schema.attendanceRecords,
            role: schema.rosterMemberships.role,
          })
          .from(schema.attendanceRecords)
          .innerJoin(
            schema.rosterMemberships,
            eq(schema.attendanceRecords.membershipId, schema.rosterMemberships.id)
          )
          .where(eq(schema.attendanceRecords.sessionId, existing.id));

        for (const { rec } of existingAttendance) {
          const nextPoints =
            rec.status !== "present"
              ? 0
              : effectiveBasePoints + (rec.isPunctual ? effectivePunctualityBonus : 0);

          if (nextPoints > 0) {
            await upsertScoreLedgerEntry(tx, {
              seasonId: existing.seasonId,
              membershipId: rec.membershipId,
              month: newMonth,
              sourceType: "attendance",
              sourceId: rec.id,
              postingScope: existing.committeeId ? "committee" : "open",
              committeeId: existing.committeeId,
              points: nextPoints,
              reason: `Attendance: ${trimmedTitle}${rec.isPunctual ? " (Punctual)" : ""}`,
              createdBy: actor.profile.id,
            });
          } else {
            await tx
              .delete(schema.scoreLedger)
              .where(
                and(
                  eq(schema.scoreLedger.sourceType, "attendance"),
                  eq(schema.scoreLedger.sourceId, rec.id)
                )
              );
          }
        }
      }

      return row;
    });

    let committeeName = "Branch-wide";
    if (updated.committeeId) {
      const [comm] = await db
        .select({ name: schema.committees.name })
        .from(schema.committees)
        .where(eq(schema.committees.id, updated.committeeId))
        .limit(1);
      if (comm) committeeName = comm.name;
    }

    const currentInstructors =
      validatedInstructors ??
      (
        await db
          .select({
            membershipId: schema.rosterMemberships.id,
            fullName: schema.persons.fullName,
            role: schema.rosterMemberships.role,
          })
          .from(schema.branchSessionInstructors)
          .innerJoin(
            schema.rosterMemberships,
            eq(schema.branchSessionInstructors.membershipId, schema.rosterMemberships.id)
          )
          .innerJoin(
            schema.persons,
            eq(schema.rosterMemberships.personId, schema.persons.id)
          )
          .where(eq(schema.branchSessionInstructors.sessionId, updated.id))
      ).map((r) => ({
        membershipId: r.membershipId,
        fullName: r.fullName,
        role: r.role as MembershipRole,
      }));

    return {
      ok: true,
      sessionId: updated.id,
      session: {
        id: updated.id,
        title: updated.title,
        committeeId: updated.committeeId,
        committeeName,
        startsAt: updated.startsAt,
        checkinOpen: getSessionCheckinState(updated) !== "closed",
        checkinCode: updated.checkinCode,
        checkinStartsAt: updated.checkinStartsAt,
        checkinEndsAt: updated.checkinEndsAt,
        punctualityStartsAt: updated.punctualityStartsAt,
        punctualityCutoffMinutes: updated.punctualityCutoffMinutes,
        basePoints: updated.basePoints,
        punctualityBonus: updated.punctualityBonus,
        sessionMode: updated.sessionMode === "online" ? "online" : "offline",
        slideDeckUrl: updated.slideDeckUrl,
        webConferencingUrl: updated.webConferencingUrl,
        locationUrl: updated.locationUrl,
        locationAddress: updated.locationAddress,
        instructors: currentInstructors,
        attendanceCount: 0,
      },
    };
  } catch (err: unknown) {
    return { ok: false, error: sanitizeDbError(err, "Failed to update session.") };
  }
}

export async function deleteSessionAsActor(
  sessionId: string,
  actor: AttendanceActor
): Promise<{ ok: boolean; error?: string }> {
  try {
    const [existing] = await db
      .select()
      .from(schema.branchSessions)
      .where(eq(schema.branchSessions.id, sessionId))
      .limit(1);
    if (!existing) {
      return { ok: false, error: "Session not found." };
    }

    const seasonRes = await resolveActiveSeason(existing.seasonId);
    if (!seasonRes.ok) return { ok: false, error: seasonRes.error };

    const permCtx = {
      id: actor.profile.id,
      email: actor.profile.email ?? "",
      role: actor.profile.role,
      committeeId: actor.profile.committeeId,
      trackedCommitteeId: actor.profile.trackedCommitteeId,
      trackedAudience: actor.profile.trackedAudience,
      instructedCommitteeId: actor.profile.instructedCommitteeId,
    };
    if (
      !canManageCommitteeSessions(permCtx, existing.committeeId, existing.audience)
    ) {
      return {
        ok: false,
        error: "Unauthorized: you can only delete sessions for your assigned committee.",
      };
    }

    await withTransaction(async (tx) => {
      const attRows = await tx
        .select({ id: schema.attendanceRecords.id })
        .from(schema.attendanceRecords)
        .where(eq(schema.attendanceRecords.sessionId, existing.id));

      if (attRows.length > 0) {
        const attIds = attRows.map((r) => r.id);
        await tx
          .delete(schema.scoreLedger)
          .where(
            and(
              eq(schema.scoreLedger.sourceType, "attendance"),
              inArray(schema.scoreLedger.sourceId, attIds)
            )
          );
      }

      await tx
        .delete(schema.branchSessions)
        .where(eq(schema.branchSessions.id, existing.id));
    });

    return { ok: true };
  } catch (err: unknown) {
    return { ok: false, error: sanitizeDbError(err, "Failed to delete session.") };
  }
}

export async function toggleSessionCheckinAsActor(
  sessionId: string,
  open: boolean,
  windowMinutes: number,
  actor: AttendanceActor,
  options?: CheckinOpenOptions
): Promise<CreateSessionResult> {
  if (open && (!Number.isFinite(windowMinutes) || windowMinutes < 1 || windowMinutes > 720)) {
    return { ok: false, error: "Check-in window must be between 1 and 720 minutes." };
  }

  try {
    const [session] = await db
      .select()
      .from(schema.branchSessions)
      .where(eq(schema.branchSessions.id, sessionId))
      .limit(1);
    if (!session) return { ok: false, error: "Session not found." };

    const seasonRes = await resolveActiveSeason(session.seasonId);
    if (!seasonRes.ok) return { ok: false, error: seasonRes.error };

    const permCtx = {
      id: actor.profile.id,
      email: actor.profile.email ?? "",
      role: actor.profile.role,
      committeeId: actor.profile.committeeId,
      trackedCommitteeId: actor.profile.trackedCommitteeId,
      trackedAudience: actor.profile.trackedAudience,
      instructedCommitteeId: actor.profile.instructedCommitteeId,
    };
    if (
      !canManageCommitteeSessions(permCtx, session.committeeId, session.audience)
    ) {
      return {
        ok: false,
        error: "Unauthorized: you can only manage check-in for your assigned committee.",
      };
    }

    // Preserve the session's 1 persistent check-in code across close and re-open cycles
    const code =
      session.checkinCode ?? (await generateUnique6DigitCode(session.seasonId));
    const now = new Date();
    const endsAt = open
      ? new Date(now.getTime() + windowMinutes * 60_000)
      : null;
    const nextPunctualityStartsAt =
      open && options?.resetPunctualityFromNow
        ? now
        : session.punctualityStartsAt;

    const [updated] = await db
      .update(schema.branchSessions)
      .set({
        checkinOpen: open,
        checkinCode: code,
        checkinStartsAt: open ? now : null,
        checkinEndsAt: endsAt,
        punctualityStartsAt: nextPunctualityStartsAt,
      })
      .where(eq(schema.branchSessions.id, sessionId))
      .returning();

    return {
      ok: true,
      checkinOpen: updated.checkinOpen,
      checkinCode: updated.checkinCode,
      checkinStartsAt: updated.checkinStartsAt,
      checkinEndsAt: updated.checkinEndsAt,
      punctualityStartsAt: updated.punctualityStartsAt,
    };
  } catch (err: unknown) {
    return {
      ok: false,
      error: sanitizeDbError(err, "Failed to update check-in status."),
    };
  }
}

export async function extendSessionCheckinWindowAsActor(
  sessionId: string,
  extraMinutes: number,
  actor: AttendanceActor,
  options?: CheckinOpenOptions
): Promise<CreateSessionResult> {
  if (!Number.isFinite(extraMinutes) || extraMinutes < 1 || extraMinutes > 240) {
    return { ok: false, error: "Extension must be between 1 and 240 minutes." };
  }

  try {
    const [session] = await db
      .select()
      .from(schema.branchSessions)
      .where(eq(schema.branchSessions.id, sessionId))
      .limit(1);
    if (!session) return { ok: false, error: "Session not found." };

    const seasonRes = await resolveActiveSeason(session.seasonId);
    if (!seasonRes.ok) return { ok: false, error: seasonRes.error };

    const permCtx = {
      id: actor.profile.id,
      email: actor.profile.email ?? "",
      role: actor.profile.role,
      committeeId: actor.profile.committeeId,
      trackedCommitteeId: actor.profile.trackedCommitteeId,
      trackedAudience: actor.profile.trackedAudience,
      instructedCommitteeId: actor.profile.instructedCommitteeId,
    };
    if (
      !canManageCommitteeSessions(permCtx, session.committeeId, session.audience)
    ) {
      return {
        ok: false,
        error: "Unauthorized: you cannot extend check-in for this session.",
      };
    }

    const now = new Date();
    const currentEnd = session.checkinEndsAt;
    const isActiveOrScheduled =
      session.checkinOpen &&
      currentEnd !== null &&
      currentEnd.getTime() > now.getTime();
    const baseTime = isActiveOrScheduled ? currentEnd.getTime() : now.getTime();
    const nextEnd = new Date(baseTime + extraMinutes * 60_000);
    const nextStart = isActiveOrScheduled
      ? (session.checkinStartsAt ?? now)
      : now;
    const nextPunctualityStartsAt =
      !isActiveOrScheduled && options?.resetPunctualityFromNow
        ? now
        : session.punctualityStartsAt;
    const code =
      session.checkinCode ?? (await generateUnique6DigitCode(session.seasonId));

    const [updated] = await db
      .update(schema.branchSessions)
      .set({
        checkinOpen: true,
        checkinCode: code,
        checkinStartsAt: nextStart,
        checkinEndsAt: nextEnd,
        punctualityStartsAt: nextPunctualityStartsAt,
      })
      .where(eq(schema.branchSessions.id, sessionId))
      .returning();

    return {
      ok: true,
      checkinOpen: updated.checkinOpen,
      checkinCode: updated.checkinCode,
      checkinStartsAt: updated.checkinStartsAt,
      checkinEndsAt: updated.checkinEndsAt,
      punctualityStartsAt: updated.punctualityStartsAt,
    };
  } catch (err: unknown) {
    return {
      ok: false,
      error: sanitizeDbError(err, "Failed to extend check-in window."),
    };
  }
}

/**
 * Committee sessions (`sessionCommitteeId !== null`) only track attendance for regular
 * committee members (`member`) and HR members for HR meetings (`hr_member`).
 * Heads (`committee_head`, `hr_admin`) and leadership (`director`, `master_admin`)
 * are only tracked on branch-wide sessions (`sessionCommitteeId === null`).
 */
export function isCommitteeSessionRosterRole(role: MembershipRole): boolean {
  return role === "member" || role === "hr_member";
}

export function isCommitteeSessionCheckinRole(role: MembershipRole): boolean {
  return role === "member" || role === "hr_member" || role === "attendee";
}

export async function getSessionAttendanceRosterAsActor(
  sessionId: string,
  actor: AttendanceActor
): Promise<{
  ok: boolean;
  error?: string;
  roster?: SessionRosterRow[];
}> {
  try {
    const [session] = await db
      .select()
      .from(schema.branchSessions)
      .where(eq(schema.branchSessions.id, sessionId))
      .limit(1);
    if (!session) return { ok: false, error: "Session not found." };

    const permCtx = {
      id: actor.profile.id,
      email: actor.profile.email ?? "",
      role: actor.profile.role,
      committeeId: actor.profile.committeeId,
      trackedCommitteeId: actor.profile.trackedCommitteeId,
      trackedAudience: actor.profile.trackedAudience,
      instructedCommitteeId: actor.profile.instructedCommitteeId,
    };
    if (
      !canManageCommitteeSessions(permCtx, session.committeeId, session.audience)
    ) {
      return {
        ok: false,
        error: "Unauthorized: you can only inspect attendance for your assigned committee.",
      };
    }

    const isAttendeeSession = session.audience === "attendees";
    const [rawMembers, dbCommittees, existingRecords] = await Promise.all([
      db
        .select({
          id: schema.rosterMemberships.id,
          personId: schema.rosterMemberships.personId,
          fullName: schema.persons.fullName,
          email: schema.persons.email,
          committeeId: schema.rosterMemberships.committeeId,
          role: schema.rosterMemberships.role,
        })
        .from(schema.rosterMemberships)
        .innerJoin(
          schema.persons,
          eq(schema.rosterMemberships.personId, schema.persons.id)
        )
        .where(
          session.committeeId
            ? and(
                eq(schema.rosterMemberships.seasonId, session.seasonId),
                eq(schema.rosterMemberships.committeeId, session.committeeId),
                eq(schema.rosterMemberships.isActive, true),
                eq(schema.persons.isActive, true),
                isAttendeeSession
                  ? eq(schema.rosterMemberships.role, "attendee")
                  : ne(schema.rosterMemberships.role, "attendee")
              )
            : and(
                eq(schema.rosterMemberships.seasonId, session.seasonId),
                eq(schema.rosterMemberships.isActive, true),
                eq(schema.persons.isActive, true),
                isAttendeeSession
                  ? eq(schema.rosterMemberships.role, "attendee")
                  : ne(schema.rosterMemberships.role, "attendee")
              )
        )
        .orderBy(asc(schema.persons.fullName)),
      db
        .select({ id: schema.committees.id, name: schema.committees.name })
        .from(schema.committees)
        .where(eq(schema.committees.seasonId, session.seasonId)),
      db
        .select()
        .from(schema.attendanceRecords)
        .where(eq(schema.attendanceRecords.sessionId, session.id)),
    ]);

    const commMap = new Map(dbCommittees.map((c) => [c.id, c.name]));
    const recordByMembership = new Map(
      existingRecords.map((r) => [r.membershipId, r])
    );

    const recordIds = existingRecords.map((r) => r.id);
    const attendanceLedgerRows =
      recordIds.length > 0
        ? await db
            .select({
              sourceId: schema.scoreLedger.sourceId,
              points: schema.scoreLedger.points,
            })
            .from(schema.scoreLedger)
            .where(
              and(
                eq(schema.scoreLedger.sourceType, "attendance"),
                inArray(schema.scoreLedger.sourceId, recordIds)
              )
            )
        : [];
    const ledgerPointsByRecordId = new Map<string, number>();
    for (const row of attendanceLedgerRows) {
      if (row.sourceId) {
        ledgerPointsByRecordId.set(row.sourceId, row.points);
      }
    }

    const isCommitteeSession = session.committeeId !== null;
    const scopedRawMembers = isAttendeeSession
      ? rawMembers.filter((m) => m.role === "attendee")
      : isCommitteeSession
        ? rawMembers.filter((m) =>
            isCommitteeSessionRosterRole(m.role as MembershipRole)
          )
        : rawMembers;

    // Deduplicate branch-wide sessions by personId so each human appears once
    const allowedIds = new Set(
      deduplicateRecipientsByPerson(
        scopedRawMembers.map((m) => ({
          id: m.id,
          personId: m.personId,
          role: m.role as MembershipRole,
        }))
      )
    );
    // Keep any eligible membership that already has an attendance record for this session
    const scopedIdSet = new Set(scopedRawMembers.map((m) => m.id));
    for (const rec of existingRecords) {
      if (scopedIdSet.has(rec.membershipId)) {
        allowedIds.add(rec.membershipId);
      }
    }

    const roster: SessionRosterRow[] = scopedRawMembers
      .filter((m) => allowedIds.has(m.id))
      .map((m) => {
        const rec = recordByMembership.get(m.id);
        let status: SessionAttendanceStatus = "absent";
        if (rec) {
          if (rec.status === "excused") {
            status = "excused";
          } else if (rec.status === "absent") {
            status = "absent";
          } else {
            status = rec.isPunctual ? "on_time" : "late";
          }
        }
        return {
          membershipId: m.id,
          fullName: m.fullName,
          email: m.email,
          committeeName: m.committeeId
            ? commMap.get(m.committeeId) ?? "Unassigned"
            : "Branch-wide",
          role: m.role as MembershipRole,
          status,
          pointsAwarded: rec ? (ledgerPointsByRecordId.get(rec.id) ?? 0) : 0,
          checkedInAt: rec?.checkedInAt ? rec.checkedInAt.toISOString() : null,
          statusUpdatedAt: rec
            ? (rec.statusUpdatedAt ?? rec.checkedInAt).toISOString()
            : null,
          overrideReason: rec?.overrideReason ?? null,
        };
      });

    return { ok: true, roster };
  } catch (err: unknown) {
    return {
      ok: false,
      error: sanitizeDbError(err, "Failed to load session attendance roster."),
    };
  }
}

export async function setSessionMemberAttendanceAsActor(
  input: {
    sessionId: string;
    membershipId: string;
    status: SessionAttendanceStatus;
    overrideReason?: string;
  },
  actor: AttendanceActor
): Promise<{
  ok: boolean;
  error?: string;
  pointsAwarded?: number;
  status?: SessionAttendanceStatus;
  statusUpdatedAt?: string;
}> {
  try {
    const [session] = await db
      .select()
      .from(schema.branchSessions)
      .where(eq(schema.branchSessions.id, input.sessionId))
      .limit(1);
    if (!session) return { ok: false, error: "Session not found." };

    const seasonRes = await resolveActiveSeason(session.seasonId);
    if (!seasonRes.ok) return { ok: false, error: seasonRes.error };

    const permCtx = {
      id: actor.profile.id,
      email: actor.profile.email ?? "",
      role: actor.profile.role,
      committeeId: actor.profile.committeeId,
      trackedCommitteeId: actor.profile.trackedCommitteeId,
      trackedAudience: actor.profile.trackedAudience,
      instructedCommitteeId: actor.profile.instructedCommitteeId,
    };
    if (
      !canManageCommitteeSessions(permCtx, session.committeeId, session.audience)
    ) {
      return {
        ok: false,
        error: "Unauthorized: you can only edit attendance for your assigned committee.",
      };
    }

    const [member] = await db
      .select()
      .from(schema.rosterMemberships)
      .where(
        and(
          eq(schema.rosterMemberships.id, input.membershipId),
          eq(schema.rosterMemberships.seasonId, session.seasonId),
          eq(schema.rosterMemberships.isActive, true)
        )
      )
      .limit(1);
    if (!member) {
      return { ok: false, error: "Active member not found in this season." };
    }
    const isAttendeeSession = session.audience === "attendees";
    if (isAttendeeSession && member.role !== "attendee") {
      return {
        ok: false,
        error: "Attendee workshop sessions only record attendance for attendees.",
      };
    }
    if (!isAttendeeSession && member.role === "attendee") {
      return {
        ok: false,
        error: "Member sessions do not accept attendee attendance records.",
      };
    }
    if (
      actor.profile.role === "hr_member" &&
      member.role !== (isAttendeeSession ? "attendee" : "member")
    ) {
      return {
        ok: false,
        error:
          member.role === "committee_head"
            ? "Unauthorized: HR members cannot modify attendance points for a Committee Head."
            : "Unauthorized: HR members cannot modify attendance points outside their assigned audience.",
      };
    }
    if (
      actor.profile.role === "committee_head" &&
      member.role !== (isAttendeeSession ? "attendee" : "member")
    ) {
      return {
        ok: false,
        error:
          "Unauthorized: Committee Heads can only record attendance for members or attendees in their committee.",
      };
    }
    if (
      isAttendeeInstructorContext(actor.profile) &&
      member.role !== "attendee"
    ) {
      return {
        ok: false,
        error:
          "Unauthorized: Workshop Instructors can only record attendance for attendees in their assigned committee.",
      };
    }
    if (
      session.committeeId !== null &&
      !isCommitteeSessionCheckinRole(member.role as MembershipRole)
    ) {
      return {
        ok: false,
        error:
          "Committee session attendance is for committee members or attendees only. Heads attend branch-wide sessions.",
      };
    }
    if (
      session.committeeId !== null &&
      member.committeeId !== session.committeeId
    ) {
      return {
        ok: false,
        error: "Participant does not belong to this session's committee.",
      };
    }

    const monthKey = formatMonthInCairo(session.startsAt);

    const { dbStatus, isPunctual, pointsAwarded } =
      computePointsForAttendanceStatus({
        status: input.status,
        basePoints: session.basePoints,
        punctualityBonus: session.punctualityBonus,
      });

    const reasonText =
      input.overrideReason?.trim() || "Manual HR attendance update";
    const statusChangedAt = new Date();

    let persistedUpdatedAt = statusChangedAt;

    await withTransaction(async (tx) => {
      const [record] = await tx
        .insert(schema.attendanceRecords)
        .values({
          sessionId: session.id,
          membershipId: member.id,
          checkedInAt: statusChangedAt,
          statusUpdatedAt: statusChangedAt,
          status: dbStatus,
          isPunctual,
          overrideReason: reasonText,
        })
        .onConflictDoUpdate({
          target: [
            schema.attendanceRecords.sessionId,
            schema.attendanceRecords.membershipId,
          ],
          set: {
            status: dbStatus,
            isPunctual,
            overrideReason: reasonText,
            statusUpdatedAt: statusChangedAt,
          },
        })
        .returning();

      persistedUpdatedAt = record.statusUpdatedAt ?? statusChangedAt;

      const statusLabel =
        input.status === "on_time"
          ? "On Time"
          : input.status === "late"
            ? "Late"
            : input.status === "excused"
              ? "Excused"
              : "Absent";

      await upsertScoreLedgerEntry(tx, {
        seasonId: session.seasonId,
        membershipId: member.id,
        month: monthKey,
        sourceType: "attendance",
        sourceId: record.id,
        postingScope: session.committeeId ? "committee" : "open",
        committeeId: session.committeeId,
        points: pointsAwarded,
        reason: `Attendance: ${session.title} (${statusLabel})`,
        createdBy: actor.profile.id,
      });
    });

    return {
      ok: true,
      pointsAwarded,
      status: input.status,
      statusUpdatedAt: persistedUpdatedAt.toISOString(),
    };
  } catch (err: unknown) {
    return {
      ok: false,
      error: sanitizeDbError(err, "Failed to update attendance status."),
    };
  }
}

export interface CheckinMembershipCandidate {
  id: string;
  role: MembershipRole;
  committeeId: string | null;
}

/**
 * Resolves which active membership of a person should record check-in for a session:
 * - Branch-wide sessions (sessionCommitteeId === null) always stamp the active hat.
 * - Committee sessions stamp the active hat if eligible (same committee, master_admin, or hr_admin);
 *   otherwise fall back to another active hat owned by the same person in that committee
 *   (preferring non-attendee roles if multiple exist).
 */
export function selectCheckinMembershipForSession<
  T extends CheckinMembershipCandidate,
>(input: {
  activeMembership: T;
  allPersonSeasonMemberships: readonly T[];
  sessionCommitteeId: string | null;
  sessionAudience?: OperationalAudience;
}): T | null {
  const {
    activeMembership,
    allPersonSeasonMemberships,
    sessionCommitteeId,
    sessionAudience = "members",
  } = input;

  if (sessionAudience === "attendees") {
    if (sessionCommitteeId === null) {
      if (activeMembership.role === "attendee") return activeMembership;
      return (
        allPersonSeasonMemberships.find((m) => m.role === "attendee") ?? null
      );
    }
    if (
      activeMembership.role === "attendee" &&
      activeMembership.committeeId === sessionCommitteeId
    ) {
      return activeMembership;
    }
    return (
      allPersonSeasonMemberships.find(
        (m) => m.role === "attendee" && m.committeeId === sessionCommitteeId
      ) ?? null
    );
  }

  if (sessionCommitteeId === null) {
    if (activeMembership.role !== "attendee") {
      return activeMembership;
    }
    return (
      allPersonSeasonMemberships.find((m) => m.role !== "attendee") ?? null
    );
  }

  if (
    activeMembership.committeeId === sessionCommitteeId &&
    activeMembership.role !== "attendee" &&
    isCommitteeSessionCheckinRole(activeMembership.role)
  ) {
    return activeMembership;
  }

  const matching = allPersonSeasonMemberships.filter(
    (m) =>
      m.committeeId === sessionCommitteeId &&
      m.role !== "attendee" &&
      isCommitteeSessionCheckinRole(m.role)
  );
  if (matching.length === 0) {
    return null;
  }

  return matching[0];
}

export async function recordMemberCheckin(
  checkinCode: string,
  membershipId: string
): Promise<{
  ok: boolean;
  error?: string;
  pointsAwarded?: number;
  punctualityBonusAwarded?: number;
  isPunctual?: boolean;
  sessionTitle?: string;
}> {
  const code = checkinCode?.trim() ?? "";
  if (!/^\d{6}$/.test(code)) {
    return { ok: false, error: "Please enter a valid 6-digit numeric check-in code." };
  }

  try {
    const seasonRes = await resolveActiveSeason();
    if (!seasonRes.ok) {
      return { ok: false, error: seasonRes.error };
    }

    const [sessionRow] = await db
      .select()
      .from(schema.branchSessions)
      .where(
        and(
          eq(schema.branchSessions.seasonId, seasonRes.season.id),
          eq(schema.branchSessions.checkinCode, code),
          eq(schema.branchSessions.checkinOpen, true)
        )
      )
      .limit(1);

    if (!sessionRow) {
      return {
        ok: false,
        error: "Invalid check-in code or check-in is not currently open.",
      };
    }

    const now = new Date();
    const start = sessionRow.checkinStartsAt ?? sessionRow.startsAt;
    const end = sessionRow.checkinEndsAt;
    if (start && now.getTime() < start.getTime()) {
      return { ok: false, error: "Check-in has not started yet." };
    }
    if (end && now.getTime() > end.getTime()) {
      return { ok: false, error: "This check-in window has expired." };
    }

    const [activeMembership] = await db
      .select()
      .from(schema.rosterMemberships)
      .where(
        and(
          eq(schema.rosterMemberships.id, membershipId),
          eq(schema.rosterMemberships.seasonId, sessionRow.seasonId),
          eq(schema.rosterMemberships.isActive, true)
        )
      )
      .limit(1);

    if (!activeMembership) {
      return { ok: false, error: "Active member record not found in this season." };
    }

    const personSeasonMemberships = await db
      .select()
      .from(schema.rosterMemberships)
      .where(
        and(
          eq(schema.rosterMemberships.personId, activeMembership.personId),
          eq(schema.rosterMemberships.seasonId, sessionRow.seasonId),
          eq(schema.rosterMemberships.isActive, true)
        )
      );

    const member = selectCheckinMembershipForSession({
      activeMembership: {
        ...activeMembership,
        role: activeMembership.role as MembershipRole,
      },
      allPersonSeasonMemberships: personSeasonMemberships.map((m) => ({
        ...m,
        role: m.role as MembershipRole,
      })),
      sessionCommitteeId: sessionRow.committeeId,
      sessionAudience: sessionRow.audience,
    });

    if (!member) {
      return {
        ok: false,
        error:
          sessionRow.audience === "attendees"
            ? "This check-in code is for workshop attendees enrolled in this committee only."
            : "Committee session attendance is for committee members only. Heads attend branch-wide sessions.",
      };
    }

    // Prevent a multi-hat person from double-checking-in to the same session under two hats,
    // while allowing members previously marked absent/excused to upgrade cleanly to present
    const personMembershipIds = personSeasonMemberships.map((m) => m.id);
    const [existing] = await db
      .select({
        id: schema.attendanceRecords.id,
        status: schema.attendanceRecords.status,
      })
      .from(schema.attendanceRecords)
      .where(
        and(
          eq(schema.attendanceRecords.sessionId, sessionRow.id),
          inArray(schema.attendanceRecords.membershipId, personMembershipIds)
        )
      )
      .limit(1);

    if (existing && existing.status === "present") {
      return { ok: false, error: "You have already checked in to this session." };
    }

    const isPunctual = isCheckinPunctual(sessionRow, now);
    const punctualityBonusAwarded = isPunctual
      ? sessionRow.punctualityBonus
      : 0;
    const pointsAwarded = sessionRow.basePoints + punctualityBonusAwarded;

    const monthKey = formatMonthInCairo(sessionRow.startsAt);

    await withTransaction(async (tx) => {
      const record = existing
        ? (
            await tx
              .update(schema.attendanceRecords)
              .set({
                membershipId: member.id,
                status: "present",
                checkedInAt: now,
                statusUpdatedAt: now,
                isPunctual,
                overrideReason: null,
              })
              .where(eq(schema.attendanceRecords.id, existing.id))
              .returning()
          )[0]!
        : (
            await tx
              .insert(schema.attendanceRecords)
              .values({
                sessionId: sessionRow.id,
                membershipId: member.id,
                checkedInAt: now,
                statusUpdatedAt: now,
                isPunctual,
              })
              .returning()
          )[0]!;

      if (pointsAwarded > 0) {
        await upsertScoreLedgerEntry(tx, {
          seasonId: sessionRow.seasonId,
          membershipId: member.id,
          month: monthKey,
          sourceType: "attendance",
          sourceId: record.id,
          postingScope: sessionRow.committeeId ? "committee" : "open",
          committeeId: sessionRow.committeeId,
          points: pointsAwarded,
          reason: `Attendance: ${sessionRow.title}${isPunctual ? " (Punctual)" : ""}`,
        });
      } else if (existing) {
        await tx
          .delete(schema.scoreLedger)
          .where(
            and(
              eq(schema.scoreLedger.sourceType, "attendance"),
              eq(schema.scoreLedger.sourceId, record.id)
            )
          );
      }
    });

    return {
      ok: true,
      pointsAwarded,
      punctualityBonusAwarded,
      isPunctual,
      sessionTitle: sessionRow.title,
    };
  } catch (err: unknown) {
    if (getPostgresErrorCode(err) === "23505") {
      return { ok: false, error: "You have already checked in to this session." };
    }
    return {
      ok: false,
      error: sanitizeDbError(err, "Failed to record check-in."),
    };
  }
}
