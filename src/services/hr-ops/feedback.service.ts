import { db, withTransaction } from "@/db";
import * as schema from "@/db/schema";
import { and, eq, gte, isNull, lte } from "drizzle-orm";
import { upsertScoreLedgerEntry } from "@/db/ledger";
import type { MembershipRole } from "@/lib/auth-helpers";
import {
  canAwardBonus,
  canGiveFeedback,
  canIssueFeedbackWarnings,
  type UserPermissionContext,
} from "@/lib/permissions";
import {
  normalizeSeasonSettings,
  type SeasonFeedbackSettings,
} from "@/lib/season-settings";
import type { HrActor } from "./helpers";
import {
  formatMonthInCairo,
  getDirectorTrackCommitteeIds,
  isSamePersonOrMembership,
  resolveActiveSeason,
  sanitizeDbError,
} from "./helpers";

import {
  FEEDBACK_CATEGORY_META,
  type FeedbackCategory,
  type FeedbackCategoryMeta,
} from "@/lib/feedback-categories";

export { FEEDBACK_CATEGORY_META };
export type { FeedbackCategory, FeedbackCategoryMeta };

export function resolveFeedbackSubmissionPolicy(input: {
  actorRole: MembershipRole;
  category?: FeedbackCategory;
  isWarning?: boolean;
  isPublished?: boolean;
}):
  | {
      ok: true;
      category: FeedbackCategory;
      isPublished: boolean;
      isWarning: boolean;
    }
  | { ok: false; error: string } {
  const canWarnOrHide = canIssueFeedbackWarnings(input.actorRole);

  let category: FeedbackCategory;
  if (input.category) {
    if (!(input.category in FEEDBACK_CATEGORY_META)) {
      return { ok: false, error: "Invalid feedback category." };
    }
    category = input.category;
  } else if (input.isWarning) {
    // Legacy callers passing `{ isWarning: true }` without category default to hidden internal_note
    // unless `isPublished: true` was explicitly requested for a member-visible official warning.
    category = input.isPublished === true ? "warning" : "internal_note";
  } else if (input.isPublished === false) {
    category = "internal_note";
  } else {
    category = "recognition";
  }

  if (
    (category === "warning" || category === "internal_note") &&
    !canWarnOrHide
  ) {
    return {
      ok: false,
      error:
        "Unauthorized: only HR, Directors, or Master Admin can issue official warnings or log hidden HR notes.",
    };
  }

  if (category === "internal_note") {
    return {
      ok: true,
      category: "internal_note",
      isPublished: false,
      isWarning: Boolean(input.isWarning),
    };
  }

  if (category === "warning") {
    return {
      ok: true,
      category: "warning",
      isPublished: true,
      isWarning: true,
    };
  }

  return {
    ok: true,
    category,
    isPublished: true,
    isWarning: false,
  };
}

export function validateFeedbackPointsDelta(input: {
  pointsDelta: number;
  actor: UserPermissionContext;
  targetCommitteeId: string | null;
  targetRole: MembershipRole;
  caps: SeasonFeedbackSettings;
}): { ok: true } | { ok: false; error: string } {
  const { pointsDelta, actor, targetCommitteeId, targetRole, caps } = input;

  if (!Number.isInteger(pointsDelta)) {
    return {
      ok: false,
      error: "Feedback bonus/deduction must be a whole number.",
    };
  }

  if (pointsDelta === 0) {
    return { ok: true };
  }

  if (!canAwardBonus(actor, targetCommitteeId, targetRole)) {
    return {
      ok: false,
      error:
        actor.role === "director"
          ? "Unauthorized: Directors cannot modify member points."
          : actor.role === "hr_member"
            ? targetRole === "committee_head"
              ? "Unauthorized: HR members cannot award or deduct points for a Committee Head."
              : "Unauthorized: HR members can only award or deduct points within their assigned committee and audience."
            : actor.role === "committee_head" &&
                targetRole !== "member" &&
                targetRole !== "attendee"
              ? "Unauthorized: Committee Heads can only award or deduct points for members or attendees in their committee."
              : "Unauthorized: you do not have permission to award or deduct points for this recipient.",
    };
  }

  if (pointsDelta > caps.maxBonusPoints) {
    return {
      ok: false,
      error: `Feedback bonus cannot exceed the season cap of +${caps.maxBonusPoints} pts.`,
    };
  }

  if (pointsDelta < -caps.maxDeductionPoints) {
    return {
      ok: false,
      error: `Feedback deduction cannot exceed the season cap of -${caps.maxDeductionPoints} pts.`,
    };
  }

  return { ok: true };
}

export interface AddHrFeedbackInput {
  membershipId: string;
  content: string;
  category?: FeedbackCategory;
  pointsDelta?: number;
  isWarning?: boolean;
  isPublished?: boolean;
}

export async function addHrFeedbackAsActor(
  input: AddHrFeedbackInput,
  actor: HrActor
) {
  const trimmedContent = input.content?.trim() ?? "";
  if (!trimmedContent) {
    return { ok: false, error: "Feedback content is required." };
  }

  const pointsDelta = input.pointsDelta ?? 0;

  try {
    const [member] = await db
      .select({
        id: schema.rosterMemberships.id,
        seasonId: schema.rosterMemberships.seasonId,
        personId: schema.rosterMemberships.personId,
        committeeId: schema.rosterMemberships.committeeId,
        role: schema.rosterMemberships.role,
        isActive: schema.rosterMemberships.isActive,
        personIsActive: schema.persons.isActive,
      })
      .from(schema.rosterMemberships)
      .innerJoin(
        schema.persons,
        eq(schema.rosterMemberships.personId, schema.persons.id)
      )
      .where(eq(schema.rosterMemberships.id, input.membershipId))
      .limit(1);

    if (!member || !member.isActive || !member.personIsActive) {
      return { ok: false, error: "Active member not found." };
    }

    if (isSamePersonOrMembership(actor.profile, member)) {
      return {
        ok: false,
        error: "You cannot submit feedback or warnings about yourself.",
      };
    }

    const permCtx: UserPermissionContext = {
      id: actor.profile.id,
      email: actor.profile.email ?? "",
      role: actor.profile.role,
      committeeId: actor.profile.committeeId,
      trackedCommitteeId: actor.profile.trackedCommitteeId,
      trackedAudience: actor.profile.trackedAudience,
      instructedCommitteeId: actor.profile.instructedCommitteeId,
    };
    if (!canGiveFeedback(permCtx, member.committeeId, member.role as MembershipRole)) {
      return {
        ok: false,
        error:
          actor.profile.role === "committee_head" &&
          member.role !== "member" &&
          member.role !== "attendee"
            ? "Unauthorized: Committee Heads can only submit feedback for members or attendees in their committee."
            : "Unauthorized: cannot submit feedback for this recipient.",
      };
    }

    const policy = resolveFeedbackSubmissionPolicy({
      actorRole: actor.profile.role,
      category: input.category,
      isWarning: input.isWarning,
      isPublished: input.isPublished,
    });
    if (!policy.ok) {
      return { ok: false, error: policy.error };
    }

    const seasonRes = await resolveActiveSeason(member.seasonId);
    if (!seasonRes.ok) return { ok: false, error: seasonRes.error };

    const directorTrackCommitteeIds = await getDirectorTrackCommitteeIds(
      seasonRes.season.id,
      actor.profile.role,
      actor.profile.managedTrackId
    );
    if (
      directorTrackCommitteeIds &&
      (!member.committeeId || !directorTrackCommitteeIds.has(member.committeeId))
    ) {
      return {
        ok: false,
        error:
          "Unauthorized: Track Directors can only submit feedback for members in their assigned committee track.",
      };
    }

    const seasonSettings = normalizeSeasonSettings(
      seasonRes.season.settingsJson
    );
    const pointsCheck = validateFeedbackPointsDelta({
      pointsDelta,
      actor: permCtx,
      targetCommitteeId: member.committeeId,
      targetRole: member.role as MembershipRole,
      caps: seasonSettings.feedback,
    });
    if (!pointsCheck.ok) {
      return { ok: false, error: pointsCheck.error };
    }

    const monthKey = formatMonthInCairo(new Date());

    const row = await withTransaction(async (tx) => {
      const [inserted] = await tx
        .insert(schema.hrFeedback)
        .values({
          seasonId: seasonRes.season.id,
          membershipId: member.id,
          content: trimmedContent,
          category: policy.category,
          pointsDelta,
          isPublished: policy.isPublished,
          isWarning: policy.isWarning,
          createdBy: actor.profile.id,
        })
        .returning();

      if (pointsDelta !== 0) {
        const metaLabel = FEEDBACK_CATEGORY_META[policy.category].label;
        const excerpt =
          trimmedContent.length > 80
            ? `${trimmedContent.slice(0, 77)}...`
            : trimmedContent;
        await upsertScoreLedgerEntry(tx, {
          seasonId: seasonRes.season.id,
          membershipId: member.id,
          month: monthKey,
          sourceType: "manual_override",
          sourceId: `feedback:${inserted.id}`,
          postingScope: member.committeeId ? "committee" : "open",
          committeeId: member.committeeId,
          points: pointsDelta,
          reason: `${metaLabel}: ${excerpt}`,
          createdBy: actor.profile.id,
        });
      }

      return inserted;
    });

    return {
      ok: true,
      id: row.id,
      category: policy.category,
      isPublished: policy.isPublished,
      isWarning: policy.isWarning,
      pointsDelta,
    };
  } catch (err: unknown) {
    return {
      ok: false,
      error: sanitizeDbError(err, "Failed to save feedback."),
    };
  }
}

export interface UpdateHrFeedbackInput {
  feedbackId: string;
  content: string;
  category?: FeedbackCategory;
  pointsDelta?: number;
}

export async function updateHrFeedbackAsActor(
  input: UpdateHrFeedbackInput,
  actor: HrActor
) {
  const trimmedContent = input.content?.trim() ?? "";
  if (!trimmedContent) {
    return { ok: false, error: "Feedback content is required." };
  }

  const nextPointsDelta = input.pointsDelta ?? 0;

  try {
    const [existing] = await db
      .select()
      .from(schema.hrFeedback)
      .where(eq(schema.hrFeedback.id, input.feedbackId))
      .limit(1);

    if (!existing) {
      return { ok: false, error: "Feedback record not found." };
    }

    const [member] = await db
      .select({
        id: schema.rosterMemberships.id,
        seasonId: schema.rosterMemberships.seasonId,
        personId: schema.rosterMemberships.personId,
        committeeId: schema.rosterMemberships.committeeId,
        role: schema.rosterMemberships.role,
        isActive: schema.rosterMemberships.isActive,
        personIsActive: schema.persons.isActive,
      })
      .from(schema.rosterMemberships)
      .innerJoin(
        schema.persons,
        eq(schema.rosterMemberships.personId, schema.persons.id)
      )
      .where(eq(schema.rosterMemberships.id, existing.membershipId))
      .limit(1);

    if (!member) {
      return { ok: false, error: "Feedback target member not found." };
    }

    if (isSamePersonOrMembership(actor.profile, member)) {
      return {
        ok: false,
        error: "You cannot modify feedback or warnings about yourself.",
      };
    }

    const isAdminEditor =
      actor.profile.role === "master_admin" ||
      actor.profile.role === "hr_admin";
    const isAuthor =
      Boolean(existing.createdBy) && existing.createdBy === actor.profile.id;
    if (!isAdminEditor && !isAuthor) {
      return {
        ok: false,
        error:
          "Unauthorized: only the author, HR Admin, or Master Admin can edit this feedback.",
      };
    }

    const permCtx: UserPermissionContext = {
      id: actor.profile.id,
      email: actor.profile.email ?? "",
      role: actor.profile.role,
      committeeId: actor.profile.committeeId,
      trackedCommitteeId: actor.profile.trackedCommitteeId,
      trackedAudience: actor.profile.trackedAudience,
      instructedCommitteeId: actor.profile.instructedCommitteeId,
    };
    if (!canGiveFeedback(permCtx, member.committeeId, member.role as MembershipRole)) {
      return {
        ok: false,
        error: "Unauthorized: cannot modify feedback for this member.",
      };
    }

    const policy = resolveFeedbackSubmissionPolicy({
      actorRole: actor.profile.role,
      category:
        input.category ?? (existing.category as FeedbackCategory | undefined),
      isWarning: existing.isWarning,
      isPublished: existing.isPublished,
    });
    if (!policy.ok) {
      return { ok: false, error: policy.error };
    }

    const seasonRes = await resolveActiveSeason(existing.seasonId);
    if (!seasonRes.ok) return { ok: false, error: seasonRes.error };

    const directorTrackCommitteeIds = await getDirectorTrackCommitteeIds(
      seasonRes.season.id,
      actor.profile.role,
      actor.profile.managedTrackId
    );
    if (
      directorTrackCommitteeIds &&
      (!member.committeeId || !directorTrackCommitteeIds.has(member.committeeId))
    ) {
      return {
        ok: false,
        error:
          "Unauthorized: Track Directors can only modify feedback for members in their assigned committee track.",
      };
    }

    const seasonSettings = normalizeSeasonSettings(
      seasonRes.season.settingsJson
    );
    const pointsCheck = validateFeedbackPointsDelta({
      pointsDelta: nextPointsDelta,
      actor: permCtx,
      targetCommitteeId: member.committeeId,
      targetRole: member.role as MembershipRole,
      caps: seasonSettings.feedback,
    });
    if (!pointsCheck.ok) {
      return { ok: false, error: pointsCheck.error };
    }

    const monthKey = formatMonthInCairo(existing.createdAt);

    const sourceId = `feedback:${existing.id}`;

    await withTransaction(async (tx) => {
      await tx
        .update(schema.hrFeedback)
        .set({
          content: trimmedContent,
          category: policy.category,
          isPublished: policy.isPublished,
          isWarning: policy.isWarning,
          pointsDelta: nextPointsDelta,
        })
        .where(eq(schema.hrFeedback.id, existing.id));

      // Remove any legacy null-sourceId feedback ledger row if points were attached before sourceId linking
      if (existing.pointsDelta !== 0) {
        const [linked] = await tx
          .select({ id: schema.scoreLedger.id })
          .from(schema.scoreLedger)
          .where(
            and(
              eq(schema.scoreLedger.membershipId, member.id),
              eq(schema.scoreLedger.sourceType, "manual_override"),
              eq(schema.scoreLedger.sourceId, sourceId)
            )
          )
          .limit(1);

        if (!linked) {
          const minWindow = new Date(existing.createdAt.getTime() - 5_000);
          const maxWindow = new Date(existing.createdAt.getTime() + 5_000);
          const [legacyRow] = await tx
            .select({ id: schema.scoreLedger.id })
            .from(schema.scoreLedger)
            .where(
              and(
                eq(schema.scoreLedger.seasonId, existing.seasonId),
                eq(schema.scoreLedger.membershipId, member.id),
                eq(schema.scoreLedger.sourceType, "manual_override"),
                isNull(schema.scoreLedger.sourceId),
                eq(schema.scoreLedger.points, existing.pointsDelta),
                gte(schema.scoreLedger.createdAt, minWindow),
                lte(schema.scoreLedger.createdAt, maxWindow)
              )
            )
            .limit(1);
          if (legacyRow) {
            await tx
              .delete(schema.scoreLedger)
              .where(eq(schema.scoreLedger.id, legacyRow.id));
          }
        }
      }

      if (nextPointsDelta === 0) {
        await tx
          .delete(schema.scoreLedger)
          .where(
            and(
              eq(schema.scoreLedger.membershipId, member.id),
              eq(schema.scoreLedger.sourceType, "manual_override"),
              eq(schema.scoreLedger.sourceId, sourceId)
            )
          );
      } else {
        const metaLabel = FEEDBACK_CATEGORY_META[policy.category].label;
        const excerpt =
          trimmedContent.length > 80
            ? `${trimmedContent.slice(0, 77)}...`
            : trimmedContent;
        await upsertScoreLedgerEntry(tx, {
          seasonId: seasonRes.season.id,
          membershipId: member.id,
          month: monthKey,
          sourceType: "manual_override",
          sourceId,
          postingScope: member.committeeId ? "committee" : "open",
          committeeId: member.committeeId,
          points: nextPointsDelta,
          reason: `${metaLabel}: ${excerpt}`,
          createdBy: existing.createdBy ?? actor.profile.id,
        });
      }
    });

    return {
      ok: true,
      id: existing.id,
      category: policy.category,
      isPublished: policy.isPublished,
      isWarning: policy.isWarning,
      pointsDelta: nextPointsDelta,
      content: trimmedContent,
    };
  } catch (err: unknown) {
    return {
      ok: false,
      error: sanitizeDbError(err, "Failed to update feedback."),
    };
  }
}

export async function deleteHrFeedbackAsActor(
  feedbackId: string,
  actor: HrActor
) {
  try {
    const [existing] = await db
      .select()
      .from(schema.hrFeedback)
      .where(eq(schema.hrFeedback.id, feedbackId))
      .limit(1);

    if (!existing) {
      return { ok: false, error: "Feedback record not found." };
    }

    const [member] = await db
      .select({
        id: schema.rosterMemberships.id,
        personId: schema.rosterMemberships.personId,
        committeeId: schema.rosterMemberships.committeeId,
        role: schema.rosterMemberships.role,
      })
      .from(schema.rosterMemberships)
      .where(eq(schema.rosterMemberships.id, existing.membershipId))
      .limit(1);

    if (member && isSamePersonOrMembership(actor.profile, member)) {
      return {
        ok: false,
        error: "You cannot delete feedback or warnings about yourself.",
      };
    }

    const isAdminEditor =
      actor.profile.role === "master_admin" ||
      actor.profile.role === "hr_admin";
    const isAuthor =
      Boolean(existing.createdBy) && existing.createdBy === actor.profile.id;
    if (!isAdminEditor && !isAuthor) {
      return {
        ok: false,
        error:
          "Unauthorized: only the author, HR Admin, or Master Admin can delete this feedback.",
      };
    }

    const seasonRes = await resolveActiveSeason(existing.seasonId);
    if (!seasonRes.ok) return { ok: false, error: seasonRes.error };

    if (member) {
      const permCtx: UserPermissionContext = {
        id: actor.profile.id,
        email: actor.profile.email ?? "",
        role: actor.profile.role,
        committeeId: actor.profile.committeeId,
        trackedCommitteeId: actor.profile.trackedCommitteeId,
        trackedAudience: actor.profile.trackedAudience,
        instructedCommitteeId: actor.profile.instructedCommitteeId,
      };
      if (
        !isAdminEditor &&
        !canGiveFeedback(permCtx, member.committeeId, member.role as MembershipRole)
      ) {
        return {
          ok: false,
          error:
            "Unauthorized: you can only delete feedback within your assigned scope.",
        };
      }
      const directorTrackCommitteeIds = await getDirectorTrackCommitteeIds(
        seasonRes.season.id,
        actor.profile.role,
        actor.profile.managedTrackId
      );
      if (
        directorTrackCommitteeIds &&
        (!member.committeeId ||
          !directorTrackCommitteeIds.has(member.committeeId))
      ) {
        return {
          ok: false,
          error:
            "Unauthorized: Track Directors can only delete feedback for members in their assigned committee track.",
        };
      }
    }

    const sourceId = `feedback:${existing.id}`;

    await withTransaction(async (tx) => {
      const deletedLinked = await tx
        .delete(schema.scoreLedger)
        .where(
          and(
            eq(schema.scoreLedger.membershipId, existing.membershipId),
            eq(schema.scoreLedger.sourceType, "manual_override"),
            eq(schema.scoreLedger.sourceId, sourceId)
          )
        )
        .returning({ id: schema.scoreLedger.id });

      if (deletedLinked.length === 0 && existing.pointsDelta !== 0) {
        const minWindow = new Date(existing.createdAt.getTime() - 5_000);
        const maxWindow = new Date(existing.createdAt.getTime() + 5_000);
        const [legacyRow] = await tx
          .select({ id: schema.scoreLedger.id })
          .from(schema.scoreLedger)
          .where(
            and(
              eq(schema.scoreLedger.seasonId, existing.seasonId),
              eq(schema.scoreLedger.membershipId, existing.membershipId),
              eq(schema.scoreLedger.sourceType, "manual_override"),
              isNull(schema.scoreLedger.sourceId),
              eq(schema.scoreLedger.points, existing.pointsDelta),
              gte(schema.scoreLedger.createdAt, minWindow),
              lte(schema.scoreLedger.createdAt, maxWindow)
            )
          )
          .limit(1);
        if (legacyRow) {
          await tx
            .delete(schema.scoreLedger)
            .where(eq(schema.scoreLedger.id, legacyRow.id));
        }
      }

      await tx
        .delete(schema.hrFeedback)
        .where(eq(schema.hrFeedback.id, existing.id));
    });

    return { ok: true };
  } catch (err: unknown) {
    return {
      ok: false,
      error: sanitizeDbError(err, "Failed to delete feedback."),
    };
  }
}
