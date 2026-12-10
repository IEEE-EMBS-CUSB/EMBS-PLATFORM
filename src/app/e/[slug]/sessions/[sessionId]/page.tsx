import { notFound } from "next/navigation";
import { PublicEventShell } from "@/components/events/public-event-shell";
import { SessionBookingForm } from "@/components/events/session-booking-form";
import type { CampaignBrandingConfig } from "@/db/schema/events";
import {
  getPublicCampaignAvailability,
  getPublishedCampaignBySlug,
} from "@/services/events";

export const dynamic = "force-dynamic";

export default async function SingleSessionBookingPage({
  params,
}: {
  params: Promise<{ slug: string; sessionId: string }>;
}) {
  const { slug, sessionId } = await params;

  const [campaign, availability] = await Promise.all([
    getPublishedCampaignBySlug(slug),
    getPublicCampaignAvailability(slug),
  ]);

  if (!campaign || !availability || !campaign.hasSessions) {
    notFound();
  }

  const session = availability.sessions.find((s) => s.id === sessionId);
  if (!session) {
    notFound();
  }

  const branding = (campaign.brandingJson ?? {}) as CampaignBrandingConfig;

  return (
    <PublicEventShell
      slug={campaign.slug}
      title={campaign.title}
      description={campaign.description}
      locationName={campaign.locationName}
      locationUrl={campaign.locationUrl}
      startsAt={campaign.startsAt}
      hasSessions={campaign.hasSessions}
      branding={branding}
      activeSection="sessions"
    >
      <SessionBookingForm
        slug={campaign.slug}
        session={session}
        isBookingOpen={availability.isBookingOpen}
        requiresNationalId={campaign.requiresNationalId}
      />
    </PublicEventShell>
  );
}
