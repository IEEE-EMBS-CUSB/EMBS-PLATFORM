import { notFound, redirect } from "next/navigation";
import { QuickQrCheckInView } from "@/components/events/quick-qr-checkin-view";
import {
  canCheckInAttendees,
  canManageCatering,
} from "@/lib/events-permissions";
import { getServerSession } from "@/lib/session-cookie";
import {
  getAdminCampaignAttendees,
  getAdminCampaignSessions,
  resolveCampaignAccess,
} from "@/services/events";

export const dynamic = "force-dynamic";

export default async function CampaignQuickQrCheckInPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const session = await getServerSession();
  if (!session) {
    redirect(
      `/login?next=${encodeURIComponent(`/events-admin/${slug}/checkin`)}`
    );
  }

  const access = await resolveCampaignAccess(session.personId, { slug });
  if (!access || !canCheckInAttendees(access.permissions)) {
    notFound();
  }

  const [sessions, attendees] = await Promise.all([
    getAdminCampaignSessions(session.personId, slug),
    getAdminCampaignAttendees(session.personId, slug),
  ]);

  return (
    <QuickQrCheckInView
      campaignSlug={access.campaign.slug}
      campaignTitle={access.campaign.title}
      hasSessions={access.campaign.hasSessions}
      hasCatering={access.campaign.hasCatering}
      canManageCatering={canManageCatering(access.permissions)}
      sessions={(sessions ?? []).map((s) => ({
        id: s.id,
        name: s.name,
        category: s.category,
        location: s.location,
      }))}
      attendees={(attendees ?? []).map((a) => ({
        id: a.id,
        name: a.name,
        email: a.email,
        phone: a.phone,
        nationalId: a.nationalId,
        isApproved: a.isApproved,
        isConfirmed: a.isConfirmed,
      }))}
    />
  );
}
