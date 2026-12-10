import { notFound, redirect } from "next/navigation";
import { AttendeeQrCheckInView } from "@/components/events/attendee-qr-checkin-view";
import {
  canCheckInAttendees,
  canManageCatering,
} from "@/lib/events-permissions";
import { getServerSession } from "@/lib/session-cookie";
import { getAdminAttendeeDetail } from "@/services/events";

export const dynamic = "force-dynamic";

export default async function AttendeeQrScanPage({
  params,
}: {
  params: Promise<{ slug: string; id: string }>;
}) {
  const { slug, id } = await params;
  const session = await getServerSession();
  if (!session) {
    redirect(
      `/login?next=${encodeURIComponent(`/events-admin/${slug}/attendees/${id}`)}`
    );
  }

  const detail = await getAdminAttendeeDetail(session.personId, slug, id);
  if (!detail) {
    notFound();
  }

  return (
    <AttendeeQrCheckInView
      campaignSlug={detail.access.campaign.slug}
      campaignTitle={detail.access.campaign.title}
      hasCatering={detail.access.campaign.hasCatering}
      canCheckIn={canCheckInAttendees(detail.access.permissions)}
      canManageCatering={canManageCatering(detail.access.permissions)}
      attendee={detail.attendee}
    />
  );
}
