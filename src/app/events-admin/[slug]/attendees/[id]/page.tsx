import { notFound, redirect } from "next/navigation";
import { AttendeeQrCheckInView } from "@/components/events/attendee-qr-checkin-view";
import {
  canCheckInAttendees,
  canManageCatering,
} from "@/lib/events-permissions";
import { getServerSession } from "@/lib/session-cookie";
import {
  confirmRegistrationArrivalAsPerson,
  getAdminAttendeeDetail,
} from "@/services/events";

export const dynamic = "force-dynamic";

export default async function AttendeeQrScanPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string; id: string }>;
  searchParams: Promise<{ scan?: string }>;
}) {
  const { slug, id } = await params;
  const sp = await searchParams;
  const isQrScan = sp.scan === "1";

  const session = await getServerSession();
  if (!session) {
    const nextUrl = `/events-admin/${slug}/attendees/${id}${isQrScan ? "?scan=1" : ""}`;
    redirect(`/login?next=${encodeURIComponent(nextUrl)}`);
  }

  let detail = await getAdminAttendeeDetail(session.personId, slug, id);
  if (!detail) {
    notFound();
  }

  const canCheckIn = canCheckInAttendees(detail.access.permissions);
  let autoScanBanner: "checked_in_now" | "already_checked_in" | "not_approved" | null =
    null;

  // QR Auto Check-In: only triggers when arriving from a scanned QR (`?scan=1`)
  if (isQrScan && canCheckIn) {
    if (!detail.attendee.isApproved) {
      autoScanBanner = "not_approved";
    } else if (detail.attendee.isConfirmed) {
      autoScanBanner = "already_checked_in";
    } else {
      const res = await confirmRegistrationArrivalAsPerson(
        session.personId,
        slug,
        id,
        { via: "qr_auto_scan" }
      );
      if (res.ok) {
        autoScanBanner = res.alreadyConfirmed
          ? "already_checked_in"
          : "checked_in_now";
        detail = (await getAdminAttendeeDetail(session.personId, slug, id)) ?? detail;
      }
    }
  }

  return (
    <AttendeeQrCheckInView
      campaignSlug={detail.access.campaign.slug}
      campaignTitle={detail.access.campaign.title}
      campaignLocationName={detail.access.campaign.locationName}
      hasCatering={detail.access.campaign.hasCatering}
      canCheckIn={canCheckIn}
      canManageCatering={canManageCatering(detail.access.permissions)}
      autoScanBanner={autoScanBanner}
      attendee={detail.attendee}
    />
  );
}
