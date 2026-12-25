import { redirect } from "next/navigation";
import { getServerSession } from "@/lib/session-cookie";
import { isOperationalRole } from "@/lib/auth-helpers";
import {
  canAccessHrModule,
  type HrModuleName,
} from "@/lib/permissions";
import {
  getOperationalUserProfile,
  type OperationalUserProfile,
} from "@/services/member.service";
import type { SessionUser } from "@/types";

export async function requireMemberSession(): Promise<SessionUser> {
  const session = await getServerSession();
  if (!session) {
    redirect("/login?session=invalid");
  }
  if (session.participantType !== "member") {
    redirect("/api/session/refresh");
  }
  return session;
}

export async function requireAttendeeSession(): Promise<SessionUser> {
  const session = await getServerSession();
  if (!session) {
    redirect("/login?session=invalid");
  }
  if (session.participantType !== "attendee") {
    redirect("/api/session/refresh");
  }
  return session;
}

export async function requireOperationalSession(): Promise<{
  session: SessionUser;
  profile: OperationalUserProfile;
}> {
  const session = await getServerSession();
  if (!session) {
    redirect("/login?session=invalid");
  }
  if (session.participantType !== "member") {
    redirect("/api/session/refresh");
  }

  const profile = await getOperationalUserProfile(
    session.participantId,
    session.trackedCommitteeId,
    session.trackedAudience,
    session.instructedCommitteeId
  );
  if (!profile) {
    redirect("/login?session=invalid");
  }

  const isInstructor =
    profile.role === "member" && Boolean(profile.instructedCommitteeId);
  if (!isOperationalRole(profile.role) && !isInstructor) {
    redirect("/api/session/refresh");
  }

  return { session, profile };
}

/**
 * Enforces module-level RBAC on /hr/* pages.
 * Operational users without permission for the requested module are redirected to /hr.
 */
export async function requireHrModule(moduleName: HrModuleName): Promise<{
  session: SessionUser;
  profile: OperationalUserProfile;
}> {
  const ctx = await requireOperationalSession();
  if (
    !canAccessHrModule(ctx.profile.role, moduleName, {
      isAttendeeInstructor: Boolean(ctx.profile.instructedCommitteeId),
    })
  ) {
    redirect("/hr");
  }
  return ctx;
}
