import type { ReactNode } from "react";
import { redirect } from "next/navigation";
import { EventsShell } from "@/components/events/events-shell";
import { isOperationalRole } from "@/lib/auth-helpers";
import { getServerSession } from "@/lib/session-cookie";
import {
  canAccessEventsWorkspace,
  resolveEventActor,
} from "@/services/events";

export default async function EventsAdminLayout({
  children,
}: {
  children: ReactNode;
}) {
  const session = await getServerSession();
  if (!session) {
    redirect("/login?next=/events-admin");
  }

  const [actor, allowed] = await Promise.all([
    resolveEventActor(session.personId),
    canAccessEventsWorkspace(session.personId),
  ]);

  if (!actor || !allowed) {
    if (session.participantType === "attendee") redirect("/attendee");
    if (session.membershipRole && isOperationalRole(session.membershipRole)) {
      redirect("/hr");
    }
    redirect("/member");
  }

  const backPortalHref =
    session.participantType === "attendee"
      ? "/attendee"
      : session.membershipRole && isOperationalRole(session.membershipRole)
        ? "/hr"
        : "/member";
  const backPortalLabel =
    backPortalHref === "/hr" ? "HR Portal" : "Member Portal";

  return (
    <EventsShell
      userName={actor.fullName}
      isMasterAdmin={actor.isMasterAdmin}
      backPortalHref={backPortalHref}
      backPortalLabel={backPortalLabel}
    >
      {children}
    </EventsShell>
  );
}
