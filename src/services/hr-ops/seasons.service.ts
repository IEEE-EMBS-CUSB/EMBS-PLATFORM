import { db, withTransaction } from "@/db";
import * as schema from "@/db/schema";
import { and, eq } from "drizzle-orm";
import { canManageRubrics, canManageSeasons } from "@/lib/permissions";
import type { MembershipRole } from "@/lib/auth-helpers";
import {
  DEFAULT_COMMITTEE_TRACKS,
  DEFAULT_SEASON_SETTINGS,
  normalizeSeasonSettings,
  validateSeasonSettings,
  type SeasonSettings,
} from "@/lib/season-settings";
import {
  ensureDefaultTracksForSeason,
  ensureHrCommitteeForSeason,
} from "./committees.service";
import { normalizeCampaignSlug } from "@/lib/events-validation";
import { isValidDateString, sanitizeDbError } from "./helpers";

interface SeasonActor {
  personId?: string | null;
  profile: { role: MembershipRole; personId?: string | null };
}

export interface SeasonMutationResult {
  ok: boolean;
  error?: string;
  seasonId?: string;
  committeeCount?: number;
  tracks?: Array<{
    id: string;
    name: string;
    slug: string;
    description: string | null;
    committeeCount: number;
    directorNames: string[];
  }>;
}

export async function createSeasonAsActor(
  input: {
    name: string;
    startDate: string;
    endDate?: string;
    settings?: SeasonSettings;
  },
  actor: SeasonActor
): Promise<SeasonMutationResult> {
  if (!canManageSeasons(actor.profile.role)) {
    return {
      ok: false,
      error: "Unauthorized: only Master Admin can manage seasons.",
    };
  }

  const trimmedName = input.name?.trim() ?? "";
  if (!trimmedName) {
    return { ok: false, error: "Season name is required." };
  }
  if (!isValidDateString(input.startDate)) {
    return { ok: false, error: "A valid start date is required." };
  }
  const startDate = new Date(input.startDate);
  let endDate: Date | null = null;
  if (input.endDate && input.endDate.trim()) {
    if (!isValidDateString(input.endDate)) {
      return { ok: false, error: "End date is invalid." };
    }
    endDate = new Date(input.endDate);
    if (endDate.getTime() < startDate.getTime()) {
      return {
        ok: false,
        error: "End date must be on or after the start date.",
      };
    }
  }

  const settings = input.settings
    ? normalizeSeasonSettings(input.settings)
    : DEFAULT_SEASON_SETTINGS;
  const validation = validateSeasonSettings(settings);
  if (!validation.ok) {
    return { ok: false, error: validation.error };
  }

  try {
    const result = await withTransaction(async (tx) => {
      const [season] = await tx
        .insert(schema.seasons)
        .values({
          name: trimmedName,
          status: "draft",
          startDate,
          endDate,
          settingsJson: settings,
        })
        .returning();

      // Seed the 3 default editable committee tracks and guarantee core Human Resources committee exists
      await tx
        .insert(schema.committeeTracks)
        .values(
          DEFAULT_COMMITTEE_TRACKS.map((t) => ({
            seasonId: season.id,
            name: t.name,
            slug: t.slug,
            description: t.description,
            sortOrder: t.sortOrder,
          }))
        )
        .onConflictDoNothing();

      await ensureHrCommitteeForSeason(season.id, tx);
      const insertedTracks = await tx
        .select()
        .from(schema.committeeTracks)
        .where(eq(schema.committeeTracks.seasonId, season.id));
      insertedTracks.sort((a, b) => a.sortOrder - b.sortOrder);

      return {
        seasonId: season.id,
        committeeCount: 1,
        tracks: insertedTracks.map((t) => ({
          id: t.id,
          name: t.name,
          slug: t.slug,
          description: t.description,
          committeeCount: t.slug === "operations" ? 1 : 0,
          directorNames: [] as string[],
        })),
      };
    });

    return { ok: true, ...result };
  } catch (err: unknown) {
    return {
      ok: false,
      error: sanitizeDbError(err, "Failed to create season."),
    };
  }
}

export async function updateSeasonSettingsAsActor(
  seasonId: string,
  settingsInput: SeasonSettings,
  actor: SeasonActor
) {
  // Master Admin and HR Admin can configure season grading/attendance rules
  if (!canManageRubrics(actor.profile.role)) {
    return {
      ok: false,
      error:
        "Unauthorized: only Master Admin and HR Admin can adjust season settings.",
    };
  }

  const normalized = normalizeSeasonSettings(settingsInput);
  const validation = validateSeasonSettings(normalized);
  if (!validation.ok) {
    return { ok: false, error: validation.error };
  }

  try {
    const [target] = await db
      .select()
      .from(schema.seasons)
      .where(eq(schema.seasons.id, seasonId))
      .limit(1);

    if (!target) {
      return { ok: false, error: "Season not found." };
    }
    if (target.status === "archived") {
      return {
        ok: false,
        error:
          "Archived seasons are permanently frozen and their settings cannot be modified.",
      };
    }

    await db
      .update(schema.seasons)
      .set({
        settingsJson: normalized,
        updatedAt: new Date(),
      })
      .where(eq(schema.seasons.id, seasonId));

    return { ok: true, settings: normalized };
  } catch (err: unknown) {
    return {
      ok: false,
      error: sanitizeDbError(err, "Failed to save season settings."),
    };
  }
}

export async function cloneSeasonAsActor(
  sourceSeasonId: string,
  newName: string,
  actor: SeasonActor,
  options?: { includeRoster?: boolean }
): Promise<SeasonMutationResult> {
  if (!canManageSeasons(actor.profile.role)) {
    return {
      ok: false,
      error: "Unauthorized: only Master Admin can clone seasons.",
    };
  }

  const trimmedName = newName?.trim() ?? "";
  if (!trimmedName) {
    return { ok: false, error: "New season name is required." };
  }

  try {
    const [source] = await db
      .select()
      .from(schema.seasons)
      .where(eq(schema.seasons.id, sourceSeasonId));
    if (!source) {
      return { ok: false, error: "Source season not found." };
    }

    const sourceTracks = await ensureDefaultTracksForSeason(sourceSeasonId);
    const clonedSettings = normalizeSeasonSettings(source.settingsJson);

    const cloneResult = await withTransaction(async (tx) => {
      const [newSeason] = await tx
        .insert(schema.seasons)
        .values({
          name: trimmedName,
          status: "draft",
          startDate: source.startDate,
          endDate: source.endDate,
          settingsJson: clonedSettings,
        })
        .returning();

      // Clone committee tracks (preserving custom titles and sort order)
      const trackMap = new Map<string, string>();
      const clonedTracks: Array<{
        id: string;
        name: string;
        slug: string;
        description: string | null;
        sortOrder: number;
      }> = [];
      for (const t of sourceTracks) {
        const [nt] = await tx
          .insert(schema.committeeTracks)
          .values({
            seasonId: newSeason.id,
            name: t.name,
            slug: t.slug,
            description: t.description,
            sortOrder: t.sortOrder,
          })
          .returning();
        trackMap.set(t.id, nt.id);
        clonedTracks.push(nt);
      }

      const committees = await tx
        .select()
        .from(schema.committees)
        .where(eq(schema.committees.seasonId, sourceSeasonId));

      const committeeMap = new Map<string, string>();
      const committeesPerTrack = new Map<string, number>();
      let activeClonedCommitteeCount = 0;
      for (const c of committees) {
        const clonedTrackId = c.trackId ? trackMap.get(c.trackId) ?? null : null;
        const [nc] = await tx
          .insert(schema.committees)
          .values({
            seasonId: newSeason.id,
            trackId: clonedTrackId,
            name: c.name,
            slug: c.slug,
            category: c.category,
            isActive: c.isActive,
          })
          .returning();
        committeeMap.set(c.id, nc.id);
        if (c.isActive) {
          activeClonedCommitteeCount += 1;
          if (clonedTrackId) {
            committeesPerTrack.set(
              clonedTrackId,
              (committeesPerTrack.get(clonedTrackId) ?? 0) + 1
            );
          }
        }
      }

      const rubrics = await tx
        .select()
        .from(schema.scoringRubrics)
        .where(eq(schema.scoringRubrics.seasonId, sourceSeasonId));

      if (rubrics.length > 0) {
        await tx.insert(schema.scoringRubrics).values(
          rubrics.map((r) => ({
            seasonId: newSeason.id,
            name: r.name,
            maxPoints: r.maxPoints,
            weight: r.weight,
            leadersOnly: r.leadersOnly,
            sortOrder: r.sortOrder,
          }))
        );
      }

      if (options?.includeRoster) {
        const [members, sourceTrackedRows] = await Promise.all([
          tx
            .select({
              id: schema.rosterMemberships.id,
              personId: schema.rosterMemberships.personId,
              committeeId: schema.rosterMemberships.committeeId,
              trackedCommitteeId: schema.rosterMemberships.trackedCommitteeId,
              managedTrackId: schema.rosterMemberships.managedTrackId,
              role: schema.rosterMemberships.role,
              isActive: schema.rosterMemberships.isActive,
            })
            .from(schema.rosterMemberships)
            .innerJoin(
              schema.persons,
              eq(schema.rosterMemberships.personId, schema.persons.id)
            )
            .where(
              and(
                eq(schema.rosterMemberships.seasonId, sourceSeasonId),
                eq(schema.rosterMemberships.isActive, true),
                eq(schema.persons.isActive, true)
              )
            ),
          tx
            .select({
              membershipId: schema.hrMemberTrackedCommittees.membershipId,
              committeeId: schema.hrMemberTrackedCommittees.committeeId,
            })
            .from(schema.hrMemberTrackedCommittees)
            .where(
              eq(schema.hrMemberTrackedCommittees.seasonId, sourceSeasonId)
            ),
        ]);

        const activeMembers = members;
        if (activeMembers.length > 0) {
          const insertedMembers = await tx
            .insert(schema.rosterMemberships)
            .values(
              activeMembers.map((m) => ({
                seasonId: newSeason.id,
                personId: m.personId,
                committeeId: m.committeeId
                  ? committeeMap.get(m.committeeId) ?? null
                  : null,
                trackedCommitteeId: m.trackedCommitteeId
                  ? committeeMap.get(m.trackedCommitteeId) ?? null
                  : null,
                managedTrackId: m.managedTrackId
                  ? trackMap.get(m.managedTrackId) ?? null
                  : null,
                role: m.role,
                isActive: m.isActive,
              }))
            )
            .returning({ id: schema.rosterMemberships.id });

          const membershipIdMap = new Map<string, string>();
          activeMembers.forEach((m, idx) => {
            const newId = insertedMembers[idx]?.id;
            if (newId) {
              membershipIdMap.set(m.id, newId);
            }
          });

          const clonedTrackedValues: Array<{
            seasonId: string;
            membershipId: string;
            committeeId: string;
          }> = [];
          const seenPairs = new Set<string>();

          for (const row of sourceTrackedRows) {
            const newMembershipId = membershipIdMap.get(row.membershipId);
            const newCommitteeId = committeeMap.get(row.committeeId);
            if (!newMembershipId || !newCommitteeId) continue;
            const key = `${newMembershipId}:${newCommitteeId}`;
            if (seenPairs.has(key)) continue;
            seenPairs.add(key);
            clonedTrackedValues.push({
              seasonId: newSeason.id,
              membershipId: newMembershipId,
              committeeId: newCommitteeId,
            });
          }

          // Fallback for any legacy hr_member rows that only had trackedCommitteeId
          for (const m of activeMembers) {
            if (m.role !== "hr_member" || !m.trackedCommitteeId) continue;
            const newMembershipId = membershipIdMap.get(m.id);
            const newCommitteeId = committeeMap.get(m.trackedCommitteeId);
            if (!newMembershipId || !newCommitteeId) continue;
            const key = `${newMembershipId}:${newCommitteeId}`;
            if (seenPairs.has(key)) continue;
            seenPairs.add(key);
            clonedTrackedValues.push({
              seasonId: newSeason.id,
              membershipId: newMembershipId,
              committeeId: newCommitteeId,
            });
          }

          if (clonedTrackedValues.length > 0) {
            await tx
              .insert(schema.hrMemberTrackedCommittees)
              .values(clonedTrackedValues)
              .onConflictDoNothing();
          }
        }
      }

      // Copy source season's event campaigns over into the new season as `draft` templates
      const sourceCampaigns = await tx
        .select()
        .from(schema.campaigns)
        .where(eq(schema.campaigns.seasonId, sourceSeasonId));

      if (sourceCampaigns.length > 0) {
        const existingSlugRows = await tx
          .select({ slug: schema.campaigns.slug })
          .from(schema.campaigns);
        const usedSlugs = new Set(existingSlugRows.map((r) => r.slug));
        const seasonSuffix = normalizeCampaignSlug(trimmedName) || "next";
        const actorPersonId = actor.personId ?? actor.profile.personId ?? null;

        for (const srcCamp of sourceCampaigns) {
          const baseSlug = normalizeCampaignSlug(
            `${srcCamp.slug}-${seasonSuffix}`
          );
          let candidateSlug = baseSlug || `event-${Date.now()}`;
          let attempt = 2;
          while (usedSlugs.has(candidateSlug)) {
            candidateSlug = `${baseSlug.slice(0, 56)}-${attempt}`;
            attempt += 1;
          }
          usedSlugs.add(candidateSlug);

          const [clonedCampaign] = await tx
            .insert(schema.campaigns)
            .values({
              seasonId: newSeason.id,
              clonedFromCampaignId: srcCamp.id,
              slug: candidateSlug,
              title: srcCamp.title,
              description: srcCamp.description,
              locationName: srcCamp.locationName,
              locationUrl: srcCamp.locationUrl,
              status: "draft",
              startsAt: null,
              endsAt: null,
              registrationDeadline: null,
              isRegistrationOpen: false,
              isBookingOpen: false,
              maxRegistrations: srcCamp.maxRegistrations,
              maxSessionsPerAttendee: srcCamp.maxSessionsPerAttendee,
              requiresNationalId: srcCamp.requiresNationalId,
              requiresPayment: srcCamp.requiresPayment,
              requiresApproval: srcCamp.requiresApproval,
              hasSessions: srcCamp.hasSessions,
              hasCatering: srcCamp.hasCatering,
              brandingJson: srcCamp.brandingJson,
              customFieldsJson: srcCamp.customFieldsJson,
              createdBy: actorPersonId,
              updatedBy: actorPersonId,
            })
            .returning();

          const srcSessions = await tx
            .select()
            .from(schema.campaignSessions)
            .where(eq(schema.campaignSessions.campaignId, srcCamp.id));

          if (srcSessions.length > 0) {
            await tx.insert(schema.campaignSessions).values(
              srcSessions.map((s) => ({
                campaignId: clonedCampaign.id,
                name: s.name,
                category: s.category,
                date: s.date,
                durationMinutes: s.durationMinutes,
                description: s.description,
                location: s.location,
                instructorName: s.instructorName,
                bookingLimit: s.bookingLimit,
                slotDurationMinutes: s.slotDurationMinutes,
                parallelCapacity: s.parallelCapacity,
                isShown: s.isShown,
                createdBy: actorPersonId,
              }))
            );
          }

          await tx.insert(schema.eventAuditLogs).values({
            campaignId: clonedCampaign.id,
            actorPersonId,
            action: "campaign.cloned",
            targetType: "campaign",
            targetId: clonedCampaign.id,
            targetLabel: clonedCampaign.title,
            metadataJson: {
              sourceCampaignId: srcCamp.id,
              sourceCampaignSlug: srcCamp.slug,
              sourceSeasonId,
              targetSeasonId: newSeason.id,
              copiedSessionsCount: srcSessions.length,
            },
          });
        }
      }

      return {
        seasonId: newSeason.id,
        committeeCount: activeClonedCommitteeCount,
        tracks: clonedTracks
          .sort((a, b) => a.sortOrder - b.sortOrder)
          .map((t) => ({
            id: t.id,
            name: t.name,
            slug: t.slug,
            description: t.description,
            committeeCount: committeesPerTrack.get(t.id) ?? 0,
            directorNames: [] as string[],
          })),
      };
    });

    return { ok: true, ...cloneResult };
  } catch (err: unknown) {
    return {
      ok: false,
      error: sanitizeDbError(err, "Failed to clone season."),
    };
  }
}

export async function activateSeasonAsActor(
  seasonId: string,
  actor: SeasonActor
) {
  if (!canManageSeasons(actor.profile.role)) {
    return {
      ok: false,
      error: "Unauthorized: only Master Admin can activate seasons.",
    };
  }
  try {
    const [target] = await db
      .select()
      .from(schema.seasons)
      .where(eq(schema.seasons.id, seasonId))
      .limit(1);

    if (!target) {
      return { ok: false, error: "Season not found." };
    }
    if (target.status === "active") {
      return { ok: true };
    }

    await withTransaction(async (tx) => {
      await tx
        .update(schema.seasons)
        .set({ status: "archived" })
        .where(eq(schema.seasons.status, "active"));
      await tx
        .update(schema.seasons)
        .set({ status: "active" })
        .where(eq(schema.seasons.id, seasonId));
    });

    return { ok: true };
  } catch (err: unknown) {
    return {
      ok: false,
      error: sanitizeDbError(err, "Failed to activate season."),
    };
  }
}

export async function archiveSeasonAsActor(
  seasonId: string,
  actor: SeasonActor
) {
  if (!canManageSeasons(actor.profile.role)) {
    return {
      ok: false,
      error: "Unauthorized: only Master Admin can archive seasons.",
    };
  }
  try {
    const [target] = await db
      .select()
      .from(schema.seasons)
      .where(eq(schema.seasons.id, seasonId))
      .limit(1);

    if (!target) {
      return { ok: false, error: "Season not found." };
    }
    if (target.status === "active") {
      return {
        ok: false,
        error:
          "Cannot archive the active season directly. Activate another season to archive this one.",
      };
    }
    if (target.status === "archived") {
      return { ok: true };
    }

    await db
      .update(schema.seasons)
      .set({ status: "archived" })
      .where(eq(schema.seasons.id, seasonId));

    return { ok: true };
  } catch (err: unknown) {
    return {
      ok: false,
      error: sanitizeDbError(err, "Failed to archive season."),
    };
  }
}
