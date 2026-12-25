import type { ReactNode } from "react";
import { eq } from "drizzle-orm";
import { HrShell } from "@/components/hr/hr-shell";
import { db } from "@/db";
import * as schema from "@/db/schema";
import { requireOperationalSession } from "@/lib/portal-guards";
import {
  listEligibleContextsForPerson,
  toContextPickerOptions,
} from "@/services/context.service";
import { getHrNavNotifications } from "@/services/notifications.service";
import { canAccessEventsWorkspace } from "@/services/events/access.service";

export default async function HrLayout({ children }: { children: ReactNode }) {
  const { session, profile } = await requireOperationalSession();

  const [eligibleContexts, activeSeasonName, navBadges, showEventsWorkspace] =
    await Promise.all([
      listEligibleContextsForPerson(session.personId),
      db
        .select({ name: schema.seasons.name })
        .from(schema.seasons)
        .where(eq(schema.seasons.status, "active"))
        .limit(1)
        .then(([activeSeason]) => activeSeason?.name ?? "Active Season")
        .catch(() => "Active Season"),
      getHrNavNotifications(profile),
      canAccessEventsWorkspace(session.personId).catch(() => false),
    ]);

  return (
    <HrShell
      currentUserRole={profile.role}
      userName={profile.fullName}
      userCommitteeName={
        profile.role === "hr_member"
          ? profile.trackedCommitteeName
            ? `HR · Tracking ${profile.trackedCommitteeName}${
                profile.trackedAudience === "attendees" ? " (Attendees)" : ""
              }`
            : profile.committeeName ?? "Human Resources"
          : profile.role === "member" && profile.instructedCommitteeName
            ? `${profile.instructedCommitteeName} · Attendees`
            : (profile.committeeName ??
              (profile.managedTrackName ? `${profile.managedTrackName} Track` : undefined))
      }
      activeSeasonName={activeSeasonName}
      contexts={toContextPickerOptions(eligibleContexts)}
      activeMembershipId={session.participantId}
      activeTrackedCommitteeId={profile.trackedCommitteeId ?? null}
      activeTrackedAudience={profile.trackedAudience ?? null}
      activeInstructedCommitteeId={profile.instructedCommitteeId ?? null}
      navBadges={navBadges}
      showEventsWorkspace={showEventsWorkspace}
    >
      {children}
    </HrShell>
  );
}
