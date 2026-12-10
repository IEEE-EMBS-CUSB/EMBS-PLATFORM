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
  quickScanCheckInAsPerson,
  resolveCampaignAccess,
  type QuickScanCheckInResult,
} from "@/services/events";

export const dynamic = "force-dynamic";

export default async function CampaignQuickQrCheckInPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ scan?: string }>;
}) {
  const { slug } = await params;
  const sp = await searchParams;
  const scanId = sp.scan?.trim() || "";

  const session = await getServerSession();
  if (!session) {
    const nextPath = `/events-admin/${slug}/checkin${scanId ? `?scan=${encodeURIComponent(scanId)}` : ""}`;
    redirect(`/login?next=${encodeURIComponent(nextPath)}`);
  }

  const access = await resolveCampaignAccess(session.personId, { slug });
  if (!access || !canCheckInAttendees(access.permissions)) {
    notFound();
  }

  let initialResult: QuickScanCheckInResult | null = null;
  if (scanId) {
    const scanRes = await quickScanCheckInAsPerson(session.personId, slug, {
      scannedValue: scanId,
      mode: "arrival",
    });
    if (scanRes.ok) {
      initialResult = scanRes;
    }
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
      initialResult={initialResult}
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
