import { redirect } from "next/navigation";
import { PortalShell } from "@/components/layout/portal-shell";
import { requireMemberSession } from "@/lib/portal-guards";
import {
  getMemberProfile,
  getOperationalUserProfile,
} from "@/services/member.service";
import {
  listEligibleContextsForPerson,
  toContextPickerOptions,
} from "@/services/context.service";
import { getMemberNavNotifications } from "@/services/notifications.service";
import { canAccessEventsWorkspace } from "@/services/events/access.service";
import type { MembershipRole } from "@/lib/auth-helpers";

export default async function MemberPortalLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const session = await requireMemberSession();
  const [profile, opProfile, eligibleContexts, navBadges, showEventsWorkspace] =
    await Promise.all([
      getMemberProfile(session.participantId),
      getOperationalUserProfile(
        session.participantId,
        session.trackedCommitteeId,
        session.trackedAudience,
        session.instructedCommitteeId
      ),
      listEligibleContextsForPerson(session.personId),
      getMemberNavNotifications(session.participantId, session.personId),
      canAccessEventsWorkspace(session.personId).catch(() => false),
    ]);

  if (!profile) {
    redirect("/login?session=invalid");
  }

  // Chapter leadership and HR admins without committee personal-work views operate through /hr.
  // Committee heads and HR members can switch freely between /hr and /member
  // to view and submit personal work assigned to them.
  if (
    opProfile &&
    (opProfile.role === "master_admin" ||
      opProfile.role === "director" ||
      opProfile.role === "hr_admin")
  ) {
    redirect("/api/session/refresh");
  }

  const role: MembershipRole =
    opProfile?.role ??
    (profile.role === "Head" ? "committee_head" : "member");

  return (
    <PortalShell
      portalType="member"
      userName={profile.fullName}
      subtitle={
        profile.role !== "Member"
          ? `${profile.committee.name} · ${profile.role}`
          : profile.committee.name
      }
      currentUserRole={role}
      contexts={toContextPickerOptions(eligibleContexts)}
      activeMembershipId={session.participantId}
      activeTrackedCommitteeId={session.trackedCommitteeId ?? null}
      activeTrackedAudience={session.trackedAudience ?? null}
      activeInstructedCommitteeId={session.instructedCommitteeId ?? null}
      navBadges={navBadges}
      showEventsWorkspace={showEventsWorkspace}
    >
      {children}
    </PortalShell>
  );
}
