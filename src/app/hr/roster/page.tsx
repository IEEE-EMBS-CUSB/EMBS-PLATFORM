import {
  WorkshopInstructorsCard,
  type WorkshopInstructorCandidate,
  type WorkshopInstructorRecord,
} from "@/components/hr/workshop-instructors-card";
import { requireHrModule } from "@/lib/portal-guards";
import {
  RosterManagerView,
  type RosterMemberItem,
  type CommitteeOption,
  type TrackOption,
  type PersonDirectoryEntry,
} from "@/components/hr/roster-manager-view";
import { db } from "@/db";
import * as schema from "@/db/schema";
import { and, asc, eq } from "drizzle-orm";
import { ensureDefaultTracksForSeason } from "@/services/hr-ops/committees.service";
import {
  resetMemberPasswordAction,
  assignMemberRoleAction,
  assignMemberCommitteeAction,
  assignHrTrackedCommitteesAction,
  assignHrTrackedScopesAction,
  assignCommitteeAttendeeInstructorAction,
  removeCommitteeAttendeeInstructorAction,
  assignDirectorTrackAction,
  addRosterMemberAction,
  bulkImportRosterAction,
  reactivateRosterMemberAction,
  removeRosterMemberAction,
  updatePersonInfoAction,
  updatePersonPhoneAction,
} from "./actions";

export default async function HrRosterPage() {
  const { profile } = await requireHrModule("roster");
  let members: RosterMemberItem[] = [];
  let availableCommittees: CommitteeOption[] = [];
  let availableTracks: TrackOption[] = [];
  let peopleDirectory: PersonDirectoryEntry[] = [];
  const workshopInstructors: WorkshopInstructorRecord[] = [];
  let workshopInstructorCandidates: WorkshopInstructorCandidate[] = [];

  try {
    const [activeSeason] = await db
      .select()
      .from(schema.seasons)
      .where(eq(schema.seasons.status, "active"))
      .limit(1);

    if (activeSeason) {
      const seasonId = activeSeason.id;
      const dbTracks = await ensureDefaultTracksForSeason(seasonId);

      const [
        dbMembers,
        dbCommittees,
        dbHrTrackedRows,
        dbInstructorRows,
        dbPersons,
      ] = await Promise.all([
        db
          .select({
            id: schema.rosterMemberships.id,
            personId: schema.persons.id,
            fullName: schema.persons.fullName,
            email: schema.persons.email,
            phoneNumber: schema.persons.phoneNumber,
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
          .where(eq(schema.rosterMemberships.seasonId, seasonId)),
        db
          .select()
          .from(schema.committees)
          .where(
            and(
              eq(schema.committees.seasonId, seasonId),
              eq(schema.committees.isActive, true)
            )
          ),
        db
          .select({
            membershipId: schema.hrMemberTrackedCommittees.membershipId,
            committeeId: schema.hrMemberTrackedCommittees.committeeId,
            audience: schema.hrMemberTrackedCommittees.audience,
          })
          .from(schema.hrMemberTrackedCommittees)
          .where(eq(schema.hrMemberTrackedCommittees.seasonId, seasonId)),
        db
          .select({
            id: schema.committeeAttendeeInstructors.id,
            committeeId: schema.committeeAttendeeInstructors.committeeId,
            membershipId: schema.committeeAttendeeInstructors.membershipId,
          })
          .from(schema.committeeAttendeeInstructors)
          .where(eq(schema.committeeAttendeeInstructors.seasonId, seasonId)),
        profile.role === "master_admin"
          ? db
              .select({
                id: schema.persons.id,
                fullName: schema.persons.fullName,
                email: schema.persons.email,
                phoneNumber: schema.persons.phoneNumber,
              })
              .from(schema.persons)
              .where(eq(schema.persons.isActive, true))
              .orderBy(asc(schema.persons.fullName))
          : Promise.resolve([]),
      ]);

      peopleDirectory = dbPersons;
      const committeeMap = new Map(dbCommittees.map((c) => [c.id, c]));
      const trackMap = new Map(dbTracks.map((t) => [t.id, t.name]));
      const memberById = new Map(dbMembers.map((m) => [m.id, m]));

      const isCommitteeHead = profile.role === "committee_head";
      const headCommitteeId = isCommitteeHead ? profile.committeeId : null;
      const isTrackDirector =
        profile.role === "director" && Boolean(profile.managedTrackId);
      const directorTrackCommitteeIds = isTrackDirector
        ? new Set(
            dbCommittees
              .filter((c) => c.trackId === profile.managedTrackId)
              .map((c) => c.id)
          )
        : null;

      const trackedScopesByMembership = new Map<
        string,
        Array<{ committeeId: string; audience: schema.OperationalAudience }>
      >();
      const trackedIdsByMembership = new Map<string, string[]>();
      for (const row of dbHrTrackedRows) {
        if (!committeeMap.has(row.committeeId)) continue;
        const list = trackedIdsByMembership.get(row.membershipId) ?? [];
        if (!list.includes(row.committeeId)) {
          list.push(row.committeeId);
        }
        trackedIdsByMembership.set(row.membershipId, list);

        const scopeList = trackedScopesByMembership.get(row.membershipId) ?? [];
        const aud: schema.OperationalAudience =
          row.audience === "attendees" ? "attendees" : "members";
        if (
          !scopeList.some(
            (s) => s.committeeId === row.committeeId && s.audience === aud
          )
        ) {
          scopeList.push({ committeeId: row.committeeId, audience: aud });
        }
        trackedScopesByMembership.set(row.membershipId, scopeList);
      }

      const instructedNamesByMembership = new Map<string, string[]>();
      for (const inst of dbInstructorRows) {
        if (isCommitteeHead && inst.committeeId !== headCommitteeId) {
          continue;
        }
        if (
          directorTrackCommitteeIds &&
          !directorTrackCommitteeIds.has(inst.committeeId)
        ) {
          continue;
        }
        const comm = committeeMap.get(inst.committeeId);
        const mem = memberById.get(inst.membershipId);
        if (!comm || !mem || !mem.isActive) continue;
        const names = instructedNamesByMembership.get(inst.membershipId) ?? [];
        if (!names.includes(comm.name)) names.push(comm.name);
        instructedNamesByMembership.set(inst.membershipId, names);
        workshopInstructors.push({
          id: inst.id,
          committeeId: inst.committeeId,
          committeeName: comm.name,
          membershipId: inst.membershipId,
          memberName: mem.fullName,
          memberEmail: mem.email,
        });
      }
      workshopInstructors.sort(
        (a, b) =>
          a.committeeName.localeCompare(b.committeeName) ||
          a.memberName.localeCompare(b.memberName)
      );

      workshopInstructorCandidates = dbMembers
        .filter((m) => m.isActive && m.role === "member")
        .filter((m) => !isCommitteeHead || m.committeeId === headCommitteeId)
        .filter(
          (m) =>
            !directorTrackCommitteeIds ||
            (m.committeeId !== null &&
              directorTrackCommitteeIds.has(m.committeeId))
        )
        .map((m) => ({
          membershipId: m.id,
          fullName: m.fullName,
          email: m.email,
          phoneNumber: m.phoneNumber ?? null,
          committeeId: m.committeeId,
          committeeName:
            (m.committeeId ? committeeMap.get(m.committeeId)?.name : null) ??
            "Unassigned",
        }))
        .sort((a, b) => a.fullName.localeCompare(b.fullName));

      const resolveHrTrackedScopes = (m: {
        id: string;
        role: string;
        trackedCommitteeId: string | null;
      }): Array<{ committeeId: string; audience: schema.OperationalAudience }> => {
        if (m.role !== "hr_member") return [];
        const fromJoin = trackedScopesByMembership.get(m.id);
        if (fromJoin && fromJoin.length > 0) {
          return [...fromJoin].sort((a, b) => {
            const nameDiff = (
              committeeMap.get(a.committeeId)?.name ?? ""
            ).localeCompare(committeeMap.get(b.committeeId)?.name ?? "");
            return nameDiff !== 0
              ? nameDiff
              : a.audience.localeCompare(b.audience);
          });
        }
        return m.trackedCommitteeId && committeeMap.has(m.trackedCommitteeId)
          ? [{ committeeId: m.trackedCommitteeId, audience: "members" }]
          : [];
      };

      const resolveHrTrackedIds = (m: {
        id: string;
        role: string;
        trackedCommitteeId: string | null;
      }): string[] =>
        Array.from(new Set(resolveHrTrackedScopes(m).map((s) => s.committeeId)));

      availableTracks = dbTracks.map((t) => ({ id: t.id, name: t.name }));
      availableCommittees = dbCommittees
        .filter((c) => {
          if (isCommitteeHead) {
            return headCommitteeId !== null && c.id === headCommitteeId;
          }
          return !isTrackDirector || c.trackId === profile.managedTrackId;
        })
        .map((c) => ({
          id: c.id,
          name: c.name,
          slug: c.slug,
          trackId: c.trackId ?? null,
        }));

      const hrCommittee =
        dbCommittees.find(
          (c) =>
            c.slug === "human-resources" ||
            c.name.toLowerCase() === "human resources"
        ) ?? null;
      const hrCommitteeId = hrCommittee?.id ?? null;

      members = dbMembers
        .filter((m) => {
          if (isCommitteeHead) {
            if (!headCommitteeId || m.committeeId !== headCommitteeId) {
              return false;
            }
            return (
              m.role === "member" ||
              m.role === "attendee" ||
              m.role === "committee_head"
            );
          }
          if (!directorTrackCommitteeIds) return true;
          if (m.id === profile.id) return true;
          if (m.role === "hr_member") {
            const trackedIds = resolveHrTrackedIds(m);
            if (trackedIds.some((cid) => directorTrackCommitteeIds.has(cid))) {
              return true;
            }
          }
          const effectiveCommId =
            m.role === "hr_admin"
              ? (m.committeeId ?? hrCommitteeId)
              : m.committeeId;
          return (
            effectiveCommId !== null &&
            directorTrackCommitteeIds.has(effectiveCommId)
          );
        })
        .map((m) => {
          const isHrMember = m.role === "hr_member";
          const isHrAdmin = m.role === "hr_admin";
          const hrTrackedScopes = isHrMember ? resolveHrTrackedScopes(m) : [];
          const hrTrackedIds = isHrMember ? resolveHrTrackedIds(m) : [];
          const displayCommitteeId = isHrMember
            ? (hrTrackedIds[0] ?? null)
            : isHrAdmin
              ? (m.committeeId ?? hrCommitteeId)
              : m.committeeId;
          const displayCommittee = displayCommitteeId
            ? committeeMap.get(displayCommitteeId)
            : undefined;
          const trackedLabels = hrTrackedScopes
            .map((s) => {
              const name = committeeMap.get(s.committeeId)?.name;
              if (!name) return null;
              return `${name} (${s.audience === "attendees" ? "Attendees" : "Members"})`;
            })
            .filter((label): label is string => Boolean(label));
          const displayCommitteeName = isHrMember
            ? trackedLabels.length > 0
              ? `Tracks ${trackedLabels.join(", ")}`
              : "Unassigned"
            : isHrAdmin
              ? (displayCommittee?.name ?? "Human Resources")
              : displayCommittee?.name ?? "Unassigned";

          const trackId =
            m.role === "director"
              ? m.managedTrackId
              : (displayCommittee?.trackId ?? null);

          return {
            id: m.id,
            personId: m.personId,
            fullName: m.fullName,
            email: m.email,
            phoneNumber: m.phoneNumber ?? null,
            committeeId: displayCommitteeId,
            trackedCommitteeIds: isHrMember ? hrTrackedIds : undefined,
            trackedScopes: isHrMember ? hrTrackedScopes : undefined,
            instructedCommitteeNames: instructedNamesByMembership.get(m.id),
            committeeName: displayCommitteeName,
            trackId,
            managedTrackId: m.managedTrackId,
            managedTrackName: m.managedTrackId
              ? trackMap.get(m.managedTrackId) ?? null
              : null,
            role: m.role,
            isActive: m.isActive,
          };
        });
    }
  } catch {
    // If database is temporarily offline during build
  }

  const nonHrCommittees = availableCommittees
    .filter(
      (c) =>
        c.slug !== "human-resources" &&
        c.name.toLowerCase() !== "human resources"
    )
    .map((c) => ({ id: c.id, name: c.name }));

  const canManageInstructors =
    profile.role === "master_admin" ||
    profile.role === "director" ||
    (profile.role === "committee_head" && Boolean(profile.committeeId));
  const canViewInstructors =
    canManageInstructors || profile.role === "hr_admin";

  const topSupplementarySection =
    canViewInstructors && nonHrCommittees.length > 0 ? (
      <WorkshopInstructorsCard
        committees={nonHrCommittees}
        instructors={workshopInstructors}
        candidates={workshopInstructorCandidates}
        readOnly={!canManageInstructors}
        onAssign={
          canManageInstructors ? assignCommitteeAttendeeInstructorAction : undefined
        }
        onRemove={
          canManageInstructors ? removeCommitteeAttendeeInstructorAction : undefined
        }
      />
    ) : null;

  return (
    <RosterManagerView
      members={members}
      peopleDirectory={peopleDirectory}
      currentUserRole={profile.role}
      currentUserId={profile.id}
      currentUserPersonId={profile.personId}
      scopedTrackName={
        profile.role === "director" ? profile.managedTrackName ?? null : null
      }
      scopedCommitteeName={
        profile.role === "committee_head" ? profile.committeeName ?? null : null
      }
      availableCommittees={
        availableCommittees.length > 0 ? availableCommittees : undefined
      }
      availableTracks={availableTracks.length > 0 ? availableTracks : undefined}
      topSupplementarySection={topSupplementarySection}
      onResetPassword={resetMemberPasswordAction}
      onAssignRole={assignMemberRoleAction}
      onAssignCommittee={assignMemberCommitteeAction}
      onAssignHrTrackedCommittees={assignHrTrackedCommitteesAction}
      onAssignHrTrackedScopes={assignHrTrackedScopesAction}
      onAssignDirectorTrack={assignDirectorTrackAction}
      onAddMember={addRosterMemberAction}
      onBulkImport={bulkImportRosterAction}
      onRemoveMember={removeRosterMemberAction}
      onReactivateMember={reactivateRosterMemberAction}
      onUpdatePhone={updatePersonPhoneAction}
      onUpdatePersonInfo={updatePersonInfoAction}
    />
  );
}
