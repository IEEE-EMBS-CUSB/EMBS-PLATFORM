import {
  db,
  withTransaction,
} from "@/db";
import * as schema from "@/db/schema";
import {
  and,
  eq,
  inArray,
} from "drizzle-orm";
import type { MembershipRole } from "@/lib/auth-helpers";
import {
  canManageCommitteeSessions,
  getOperationalCommitteeScope,
  isAttendeeInstructorContext,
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

import {
  formatMonthInCairo,
  isValidHttpUrl,
  resolveActiveSeason,
  sanitizeDbError,
} from "../helpers";
import {
  computeInitialSessionWindow,
  generateUnique6DigitCode,
  getSessionCheckinState,
  validateSessionDeliveryFields,
  validateSessionInstructors,
  type AttendanceActor,
  type CheckinOpenOptions,
  type CreateSessionInput,
  type CreateSessionResult,
  type CreatedSessionSummary,
  type SessionInstructorSummary,
} from "./helpers";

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
