import { and, desc, eq, inArray, ne, or, ilike } from "drizzle-orm";
import { db, type AppDatabase } from "@/db";
import * as schema from "@/db/schema";
import type {
  CampaignStatus,
  EventAuditAction,
  EventAuditTargetType,
  EventStaffRole,
} from "@/db/schema/events";
import type { EventActorPermissionContext } from "@/lib/events-permissions";

export interface EventActor {
  personId: string;
  fullName: string;
  email: string;
  isMasterAdmin: boolean;
}

export interface CampaignAccessResolution {
  actor: EventActor;
  campaign: typeof schema.campaigns.$inferSelect;
  staffRole: EventStaffRole | null;
  permissions: EventActorPermissionContext;
}

export interface PersonPickerCandidate {
  personId: string;
  fullName: string;
  email: string;
  phoneNumber: string | null;
  role: string;
  committeeName: string | null;
}

/**
 * Resolves a person's global Events workspace identity strictly from `persons.id`
 * and active-season `master_admin` status (completely independent of their active HR/Member hat).
 */
export async function resolveEventActor(
  personId: string | null | undefined
): Promise<EventActor | null> {
  if (!personId) return null;

  const [person] = await db
    .select({
      id: schema.persons.id,
      fullName: schema.persons.fullName,
      email: schema.persons.email,
      isActive: schema.persons.isActive,
    })
    .from(schema.persons)
    .where(eq(schema.persons.id, personId))
    .limit(1);

  if (!person || !person.isActive) {
    return null;
  }

  const [activeSeason] = await db
    .select({ id: schema.seasons.id })
    .from(schema.seasons)
    .where(eq(schema.seasons.status, "active"))
    .limit(1);

  let isMasterAdmin = false;
  if (activeSeason) {
    const [masterHat] = await db
      .select({ id: schema.rosterMemberships.id })
      .from(schema.rosterMemberships)
      .where(
        and(
          eq(schema.rosterMemberships.seasonId, activeSeason.id),
          eq(schema.rosterMemberships.personId, person.id),
          eq(schema.rosterMemberships.role, "master_admin"),
          eq(schema.rosterMemberships.isActive, true)
        )
      )
      .limit(1);
    isMasterAdmin = Boolean(masterHat);
  }

  return {
    personId: person.id,
    fullName: person.fullName,
    email: person.email,
    isMasterAdmin,
  };
}

/**
 * Determines whether a logged-in person should see the top-level **Events** workspace link.
 * Visible only to active-season `master_admin` and users with at least one `event_staff` row.
 */
export async function canAccessEventsWorkspace(
  personId: string | null | undefined
): Promise<boolean> {
  const actor = await resolveEventActor(personId);
  if (!actor) return false;
  if (actor.isMasterAdmin) return true;

  const [assignment] = await db
    .select({ id: schema.eventStaff.id })
    .from(schema.eventStaff)
    .where(eq(schema.eventStaff.personId, actor.personId))
    .limit(1);

  return Boolean(assignment);
}

/**
 * Resolves an actor's access to a specific campaign by slug or ID.
 */
export async function resolveCampaignAccess(
  personId: string | null | undefined,
  campaignSlugOrId: { slug?: string; id?: string }
): Promise<CampaignAccessResolution | null> {
  const actor = await resolveEventActor(personId);
  if (!actor) return null;

  let campaign: typeof schema.campaigns.$inferSelect | undefined;
  if (campaignSlugOrId.id) {
    [campaign] = await db
      .select()
      .from(schema.campaigns)
      .where(eq(schema.campaigns.id, campaignSlugOrId.id))
      .limit(1);
  } else if (campaignSlugOrId.slug) {
    const normalizedSlug = campaignSlugOrId.slug.trim().toLowerCase();
    [campaign] = await db
      .select()
      .from(schema.campaigns)
      .where(eq(schema.campaigns.slug, normalizedSlug))
      .limit(1);

    if (!campaign) {
      const [aliasMatch] = await db
        .select({ campaign: schema.campaigns })
        .from(schema.campaignSlugAliases)
        .innerJoin(
          schema.campaigns,
          eq(schema.campaignSlugAliases.campaignId, schema.campaigns.id)
        )
        .where(eq(schema.campaignSlugAliases.slug, normalizedSlug))
        .limit(1);
      campaign = aliasMatch?.campaign;
    }
  }

  if (!campaign) return null;

  const [staffRow] = await db
    .select({ role: schema.eventStaff.role })
    .from(schema.eventStaff)
    .where(
      and(
        eq(schema.eventStaff.campaignId, campaign.id),
        eq(schema.eventStaff.personId, actor.personId)
      )
    )
    .limit(1);

  const staffRole = staffRow?.role ?? null;
  if (!actor.isMasterAdmin && !staffRole) {
    return null;
  }

  return {
    actor,
    campaign,
    staffRole,
    permissions: {
      isMasterAdmin: actor.isMasterAdmin,
      staffRole,
      campaignStatus: campaign.status as CampaignStatus,
    },
  };
}

/**
 * Searches active-season non-attendee chapter members for `<PersonPicker />`.
 * Deduplicates multi-hat members into one entry per `persons.id`.
 */
export async function searchActiveChapterPersons(
  query = "",
  limit = 50
): Promise<PersonPickerCandidate[]> {
  const [activeSeason] = await db
    .select({ id: schema.seasons.id })
    .from(schema.seasons)
    .where(eq(schema.seasons.status, "active"))
    .limit(1);

  if (!activeSeason) return [];

  const trimmed = query.trim();
  const baseConditions = [
    eq(schema.rosterMemberships.seasonId, activeSeason.id),
    eq(schema.rosterMemberships.isActive, true),
    eq(schema.persons.isActive, true),
    ne(schema.rosterMemberships.role, "attendee"),
  ];

  const rows = await db
    .select({
      personId: schema.persons.id,
      fullName: schema.persons.fullName,
      email: schema.persons.email,
      phoneNumber: schema.persons.phoneNumber,
      role: schema.rosterMemberships.role,
      committeeName: schema.committees.name,
    })
    .from(schema.rosterMemberships)
    .innerJoin(
      schema.persons,
      eq(schema.rosterMemberships.personId, schema.persons.id)
    )
    .leftJoin(
      schema.committees,
      eq(schema.rosterMemberships.committeeId, schema.committees.id)
    )
    .where(
      trimmed
        ? and(
            ...baseConditions,
            or(
              ilike(schema.persons.fullName, `%${trimmed}%`),
              ilike(schema.persons.email, `%${trimmed}%`),
              ilike(schema.committees.name, `%${trimmed}%`)
            )
          )
        : and(...baseConditions)
    )
    .orderBy(schema.persons.fullName)
    .limit(limit * 2);

  const byPerson = new Map<string, PersonPickerCandidate>();
  for (const row of rows) {
    if (!byPerson.has(row.personId)) {
      byPerson.set(row.personId, {
        personId: row.personId,
        fullName: row.fullName,
        email: row.email,
        phoneNumber: row.phoneNumber,
        role: row.role,
        committeeName: row.committeeName ?? null,
      });
    }
    if (byPerson.size >= limit) break;
  }

  return Array.from(byPerson.values());
}

/**
 * Lists all seasons and accessible campaigns for `/events-admin` with optional season filter.
 */
export async function listAccessibleCampaigns(input: {
  personId: string;
  seasonFilter?: string; // "active" | "all" | <seasonId>
}) {
  const actor = await resolveEventActor(input.personId);
  if (!actor) return null;

  const seasonsList = await db
    .select({
      id: schema.seasons.id,
      name: schema.seasons.name,
      status: schema.seasons.status,
      startDate: schema.seasons.startDate,
    })
    .from(schema.seasons)
    .orderBy(desc(schema.seasons.startDate));

  const activeSeason = seasonsList.find((s) => s.status === "active") ?? null;
  const seasonNameById = new Map(seasonsList.map((s) => [s.id, s.name]));

  const staffRows = await db
    .select({
      campaignId: schema.eventStaff.campaignId,
      role: schema.eventStaff.role,
    })
    .from(schema.eventStaff)
    .where(eq(schema.eventStaff.personId, actor.personId));

  const staffRoleByCampaignId = new Map(
    staffRows.map((r) => [r.campaignId, r.role])
  );

  if (!actor.isMasterAdmin && staffRows.length === 0) {
    return null;
  }

  const filter = input.seasonFilter ?? "active";
  const allCampaigns = actor.isMasterAdmin
    ? await db
        .select()
        .from(schema.campaigns)
        .orderBy(desc(schema.campaigns.createdAt))
    : await db
        .select()
        .from(schema.campaigns)
        .where(
          inArray(
            schema.campaigns.id,
            staffRows.map((r) => r.campaignId)
          )
        )
        .orderBy(desc(schema.campaigns.createdAt));

  const filteredCampaigns = allCampaigns.filter((c) => {
    if (filter === "all") return true;
    if (filter === "active") {
      return activeSeason ? c.seasonId === activeSeason.id : true;
    }
    return c.seasonId === filter;
  });

  const campaignIds = filteredCampaigns.map((c) => c.id);
  const [registrations, aliasRows] =
    campaignIds.length > 0
      ? await Promise.all([
          db
            .select({
              campaignId: schema.eventRegistrations.campaignId,
              approvedAt: schema.eventRegistrations.approvedAt,
              confirmedAt: schema.eventRegistrations.confirmedAt,
            })
            .from(schema.eventRegistrations)
            .where(inArray(schema.eventRegistrations.campaignId, campaignIds)),
          db
            .select({
              campaignId: schema.campaignSlugAliases.campaignId,
              slug: schema.campaignSlugAliases.slug,
            })
            .from(schema.campaignSlugAliases)
            .where(inArray(schema.campaignSlugAliases.campaignId, campaignIds)),
        ])
      : [[], []];

  const aliasesByCampaign = new Map<string, string[]>();
  for (const row of aliasRows) {
    const arr = aliasesByCampaign.get(row.campaignId) ?? [];
    arr.push(row.slug);
    aliasesByCampaign.set(row.campaignId, arr);
  }

  const countsByCampaign = new Map<
    string,
    { total: number; approved: number; checkedIn: number }
  >();
  for (const reg of registrations) {
    const cur = countsByCampaign.get(reg.campaignId) ?? {
      total: 0,
      approved: 0,
      checkedIn: 0,
    };
    cur.total += 1;
    if (reg.approvedAt) cur.approved += 1;
    if (reg.confirmedAt) cur.checkedIn += 1;
    countsByCampaign.set(reg.campaignId, cur);
  }

  return {
    actor,
    seasons: seasonsList,
    activeSeasonId: activeSeason?.id ?? null,
    selectedSeasonFilter: filter,
    campaigns: filteredCampaigns.map((c) => {
      const counts = countsByCampaign.get(c.id) ?? {
        total: 0,
        approved: 0,
        checkedIn: 0,
      };
      return {
        ...c,
        aliases: (aliasesByCampaign.get(c.id) ?? []).sort(),
        seasonName: c.seasonId ? seasonNameById.get(c.seasonId) ?? "Unassigned" : "Unassigned",
        myRole: actor.isMasterAdmin
          ? ("master_admin" as const)
          : staffRoleByCampaignId.get(c.id) ?? null,
        counts,
      };
    }),
  };
}

/**
 * Appends an accountability entry into `event_audit_logs`.
 */
export async function recordEventAudit(
  entry: {
    campaignId: string;
    actorPersonId: string | null;
    action: EventAuditAction;
    targetType: EventAuditTargetType;
    targetId: string;
    targetLabel?: string | null;
    metadataJson?: Record<string, unknown>;
  },
  executor: AppDatabase = db
): Promise<void> {
  await executor.insert(schema.eventAuditLogs).values({
    campaignId: entry.campaignId,
    actorPersonId: entry.actorPersonId,
    action: entry.action,
    targetType: entry.targetType,
    targetId: entry.targetId,
    targetLabel: entry.targetLabel ?? null,
    metadataJson: entry.metadataJson ?? {},
  });
}
