import { notFound, redirect } from "next/navigation";
import { CampaignAdminWorkspace } from "@/components/events/campaign-admin-workspace";
import type {
  CampaignBrandingConfig,
  CustomFieldDefinition,
} from "@/db/schema/events";
import {
  canApproveRegistrations,
  canArchiveCampaign,
  canAssignEventStaffRole,
  canCancelBookings,
  canCheckInAttendees,
  canExportAttendees,
  canManageCampaignSettings,
  canManageCatering,
  canManageOrganizers,
  canViewCampaignAudit,
  canViewCampaignStats,
} from "@/lib/events-permissions";
import { getServerSession } from "@/lib/session-cookie";
import {
  getAdminCampaignAttendees,
  getAdminCampaignOrganizers,
  getAdminCampaignSessions,
  getAdminCampaignStaff,
  getCampaignSlugAliases,
  getCampaignStatisticsAndAudit,
  resolveCampaignAccess,
  resolvePortalOrigin,
  resolvePublicEventsOrigin,
} from "@/services/events";

export const dynamic = "force-dynamic";

export default async function CampaignAdminPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const session = await getServerSession();
  const { slug } = await params;

  if (!session) {
    redirect(`/login?next=${encodeURIComponent(`/events-admin/${slug}`)}`);
  }

  const access = await resolveCampaignAccess(session.personId, { slug });
  if (!access) {
    notFound();
  }

  const [attendees, sessions, organizers, staff, aliases, stats] = await Promise.all([
    getAdminCampaignAttendees(session.personId, slug),
    getAdminCampaignSessions(session.personId, slug),
    getAdminCampaignOrganizers(session.personId, slug),
    getAdminCampaignStaff(session.personId, slug),
    getCampaignSlugAliases(access.campaign.id),
    canViewCampaignStats(access.permissions)
      ? getCampaignStatisticsAndAudit(session.personId, slug)
      : Promise.resolve(null),
  ]);

  const c = access.campaign;

  return (
    <CampaignAdminWorkspace
      campaign={{
        id: c.id,
        slug: c.slug,
        aliases,
        title: c.title,
        description: c.description,
        locationName: c.locationName,
        locationUrl: c.locationUrl,
        status: c.status,
        startsAt: c.startsAt?.toISOString() ?? null,
        endsAt: c.endsAt?.toISOString() ?? null,
        registrationDeadline: c.registrationDeadline?.toISOString() ?? null,
        isRegistrationOpen: c.isRegistrationOpen,
        isBookingOpen: c.isBookingOpen,
        maxRegistrations: c.maxRegistrations,
        maxSessionsPerAttendee: c.maxSessionsPerAttendee,
        requiresNationalId: c.requiresNationalId,
        requiresUniversity: c.requiresUniversity,
        requiresFaculty: c.requiresFaculty,
        requiresMajor: c.requiresMajor,
        requiresPayment: c.requiresPayment,
        requiresApproval: c.requiresApproval,
        hasSessions: c.hasSessions,
        hasCatering: c.hasCatering,
        brandingJson: (c.brandingJson ?? {}) as CampaignBrandingConfig,
        customFieldsJson: (c.customFieldsJson ?? []) as CustomFieldDefinition[],
      }}
      attendees={attendees ?? []}
      sessions={sessions ?? []}
      organizers={organizers ?? []}
      staff={staff ?? []}
      stats={stats}
      portalOrigin={resolvePortalOrigin()}
      eventsOrigin={resolvePublicEventsOrigin()}
      permissions={{
        isMasterAdmin: access.actor.isMasterAdmin,
        staffRole: access.staffRole,
        canManageSettings: canManageCampaignSettings(access.permissions),
        canApprove: canApproveRegistrations(access.permissions),
        canCancelBookings: canCancelBookings(access.permissions),
        canCheckIn: canCheckInAttendees(access.permissions),
        canManageCatering: canManageCatering(access.permissions),
        canManageOrganizers: canManageOrganizers(access.permissions),
        canExport: canExportAttendees(access.permissions),
        canViewStats: canViewCampaignStats(access.permissions),
        canViewAudit: canViewCampaignAudit(access.permissions),
        canAssignLead: canAssignEventStaffRole(access.permissions, "lead"),
        canAssignStaff: canAssignEventStaffRole(access.permissions, "checkin"),
        canArchive: canArchiveCampaign(access.permissions),
      }}
    />
  );
}
