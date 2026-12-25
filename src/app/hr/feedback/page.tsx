import {
  HrFeedbackView,
  type FeedbackItem,
} from "@/components/hr/hr-feedback-view";
import { requireHrModule } from "@/lib/portal-guards";
import {
  canAwardBonus,
  canIssueFeedbackWarnings,
  canViewHiddenFeedback,
  getAllowedOperationalAudiences,
  getOperationalCommitteeScope,
  isAttendeeInstructorContext,
} from "@/lib/permissions";
import {
  DEFAULT_SEASON_SETTINGS,
  normalizeSeasonSettings,
  type SeasonFeedbackSettings,
} from "@/lib/season-settings";
import { inferFeedbackCategory } from "@/lib/feedback-categories";
import {
  addHrFeedbackAction,
  deleteHrFeedbackAction,
  updateHrFeedbackAction,
} from "./actions";
import { db } from "@/db";
import * as schema from "@/db/schema";
import { and, desc, eq, inArray, notInArray } from "drizzle-orm";

export default async function HrFeedbackPage() {
  const { profile } = await requireHrModule("feedback");
  const allowedAudiences = getAllowedOperationalAudiences(profile);
  const canFilterAudience = allowedAudiences.length > 1;
  const isAttendeeInstructor = isAttendeeInstructorContext(profile);

  let members: Array<{
    id: string;
    fullName: string;
    committeeName: string;
    email: string;
    phoneNumber?: string | null;
    role?: string;
    roleLabel?: string;
    canAwardPoints?: boolean;
  }> = [];
  let feedbackList: FeedbackItem[] = [];
  let dbCommitteesList: Array<{ id: string; name: string }> = [];
  let feedbackCaps: SeasonFeedbackSettings = DEFAULT_SEASON_SETTINGS.feedback;

  const canCreateWarning = canIssueFeedbackWarnings(profile.role);
  const canSeeHidden = canViewHiddenFeedback(profile.role);
  const isCommitteeScoped =
    profile.role === "committee_head" ||
    profile.role === "hr_member" ||
    isAttendeeInstructor;
  const operationalCommitteeId = getOperationalCommitteeScope(profile);
  const canAwardPoints = profile.role !== "director";
  const isTrackDirector =
    profile.role === "director" && Boolean(profile.managedTrackId);

  try {
    const [activeSeason] = await db
      .select()
      .from(schema.seasons)
      .where(eq(schema.seasons.status, "active"))
      .limit(1);

    if (activeSeason) {
      const seasonId = activeSeason.id;
      feedbackCaps = normalizeSeasonSettings(activeSeason.settingsJson).feedback;

      const [allSeasonMembers, dbCommittees] = await Promise.all([
        db
          .select({
            id: schema.rosterMemberships.id,
            personId: schema.rosterMemberships.personId,
            fullName: schema.persons.fullName,
            email: schema.persons.email,
            phoneNumber: schema.persons.phoneNumber,
            personActive: schema.persons.isActive,
            committeeId: schema.rosterMemberships.committeeId,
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
      ]);

      const commMap = new Map(dbCommittees.map((c) => [c.id, c.name]));
      const memberMap = new Map(allSeasonMembers.map((m) => [m.id, m]));
      const authorMap = new Map(
        allSeasonMembers.map((m) => [m.id, m.fullName])
      );

      // Exclude ALL memberships owned by the viewing person (not only their active hat)
      // so a multi-hat user can NEVER view hidden HR notes/warnings written about another hat.
      const ownMembershipIds = Array.from(
        new Set([
          profile.id,
          ...allSeasonMembers
            .filter((m) => m.personId === profile.personId)
            .map((m) => m.id),
        ])
      );
      const ownMembershipIdSet = new Set(ownMembershipIds);
      const directorTrackCommitteeIds = isTrackDirector
        ? new Set(
            dbCommittees
              .filter((c) => c.trackId === profile.managedTrackId)
              .map((c) => c.id)
          )
        : null;

      dbCommitteesList = isCommitteeScoped
        ? dbCommittees
            .filter(
              (c) =>
                operationalCommitteeId !== null &&
                c.id === operationalCommitteeId
            )
            .map((c) => ({ id: c.id, name: c.name }))
        : directorTrackCommitteeIds
          ? dbCommittees
              .filter((c) => directorTrackCommitteeIds.has(c.id))
              .map((c) => ({ id: c.id, name: c.name }))
          : dbCommittees.map((c) => ({ id: c.id, name: c.name }));

      const targetableMembers = allSeasonMembers.filter((m) => {
        if (!m.isActive || !m.personActive) return false;
        if (ownMembershipIdSet.has(m.id)) return false;
        const memberAud: schema.OperationalAudience =
          m.role === "attendee" ? "attendees" : "members";
        if (!allowedAudiences.includes(memberAud)) return false;
        if (
          profile.role === "committee_head" &&
          m.role !== "member" &&
          m.role !== "attendee"
        ) {
          return false;
        }
        if (isCommitteeScoped) {
          return (
            operationalCommitteeId !== null &&
            m.committeeId === operationalCommitteeId
          );
        }
        if (directorTrackCommitteeIds) {
          return (
            m.committeeId !== null &&
            directorTrackCommitteeIds.has(m.committeeId)
          );
        }
        return true;
      });

      const actorPermCtx = {
        id: profile.id,
        email: profile.email,
        role: profile.role,
        committeeId: profile.committeeId,
        trackedCommitteeId: profile.trackedCommitteeId,
        trackedAudience: profile.trackedAudience,
        instructedCommitteeId: profile.instructedCommitteeId,
      };

      const roleLabels: Record<string, string> = {
        master_admin: "Master",
        director: "Director",
        hr_admin: "HR Admin",
        hr_member: "HR Member",
        committee_head: "Head",
        member: "Member",
        attendee: "Attendee",
      };

      members = targetableMembers
        .map((m) => ({
          id: m.id,
          fullName: m.fullName,
          email: m.email,
          phoneNumber: m.phoneNumber ?? null,
          role: m.role,
          roleLabel: roleLabels[m.role] ?? m.role,
          committeeName: m.committeeId
            ? commMap.get(m.committeeId) ?? "Unassigned"
            : "Unassigned",
          canAwardPoints:
            canAwardPoints &&
            canAwardBonus(actorPermCtx, m.committeeId, m.role),
        }))
        .sort((a, b) => a.fullName.localeCompare(b.fullName));

      let dbFeedback: (typeof schema.hrFeedback.$inferSelect)[] = [];
      const scopedMemberIds = targetableMembers.map((m) => m.id);

      if (scopedMemberIds.length > 0) {
        if (canSeeHidden) {
          dbFeedback = await db
            .select()
            .from(schema.hrFeedback)
            .where(
              and(
                eq(schema.hrFeedback.seasonId, seasonId),
                notInArray(schema.hrFeedback.membershipId, ownMembershipIds),
                inArray(schema.hrFeedback.membershipId, scopedMemberIds)
              )
            )
            .orderBy(desc(schema.hrFeedback.createdAt));
        } else if (
          profile.role === "committee_head" ||
          isAttendeeInstructor
        ) {
          dbFeedback = await db
            .select()
            .from(schema.hrFeedback)
            .where(
              and(
                eq(schema.hrFeedback.seasonId, seasonId),
                eq(schema.hrFeedback.isPublished, true),
                notInArray(schema.hrFeedback.membershipId, ownMembershipIds),
                inArray(schema.hrFeedback.membershipId, scopedMemberIds)
              )
            )
            .orderBy(desc(schema.hrFeedback.createdAt));
        }
      }

      feedbackList = dbFeedback.map((f) => {
        const target = memberMap.get(f.membershipId);
        return {
          id: f.id,
          membershipId: f.membershipId,
          memberName: target?.fullName ?? "Unknown",
          memberEmail: target?.email ?? "",
          committeeId: target?.committeeId ?? null,
          committeeName:
            commMap.get(target?.committeeId ?? "") ?? "Unassigned",
          audience: target?.role === "attendee" ? "attendees" : "members",
          category: inferFeedbackCategory({
            category: f.category,
            isPublished: f.isPublished,
            isWarning: f.isWarning,
          }),
          pointsDelta: f.pointsDelta ?? 0,
          content: f.content,
          isPublished: f.isPublished,
          isWarning: f.isWarning,
          createdByName: authorMap.get(f.createdBy) ?? "HR Team",
          createdAt: f.createdAt.toISOString(),
          canEdit:
            profile.role === "master_admin" ||
            profile.role === "hr_admin" ||
            f.createdBy === profile.id,
        };
      });
    }
  } catch {
    // DB offline
  }

  return (
    <HrFeedbackView
      feedbackList={feedbackList}
      members={members}
      canCreateWarning={canCreateWarning}
      canAwardPoints={canAwardPoints}
      feedbackCaps={feedbackCaps}
      currentUserName={profile.fullName}
      canFilterAudience={canFilterAudience}
      committees={dbCommitteesList}
      onAddFeedback={addHrFeedbackAction}
      onUpdateFeedback={updateHrFeedbackAction}
      onDeleteFeedback={deleteHrFeedbackAction}
    />
  );
}
