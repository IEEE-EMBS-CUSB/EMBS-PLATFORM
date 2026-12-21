import { notFound } from "next/navigation";
import { PublicEventShell } from "@/components/events/public-event-shell";
import { SessionBookingForm } from "@/components/events/session-booking-form";
import type { CampaignBrandingConfig } from "@/db/schema/events";
import { isRequestOnEventsHost } from "@/lib/events-routing-server";
import { getServerSession } from "@/lib/session-cookie";
import {
  getPublicCampaignAvailability,
  resolvePublicOrDraftPreviewCampaign,
} from "@/services/events";

export const dynamic = "force-dynamic";

export default async function SingleSessionBookingPage({
  params,
}: {
  params: Promise<{ slug: string; sessionId: string }>;
}) {
  const [{ slug, sessionId }, sessionUser, dedicatedHost] = await Promise.all([
    params,
    getServerSession(),
    isRequestOnEventsHost(),
  ]);

  const [resolved, availability] = await Promise.all([
    resolvePublicOrDraftPreviewCampaign(slug, sessionUser?.personId),
    getPublicCampaignAvailability(slug, {
      allowDraftPreviewForPersonId: sessionUser?.personId,
    }),
  ]);

  if (!resolved || !availability || !resolved.campaign.hasSessions) {
    notFound();
  }

  const { campaign, isDraftPreview } = resolved;
  const session = availability.sessions.find((s) => s.id === sessionId);
  if (!session) {
    notFound();
  }

  const branding = (campaign.brandingJson ?? {}) as CampaignBrandingConfig;

  return (
    <PublicEventShell
      slug={slug}
      canonicalSlug={campaign.slug}
      title={campaign.title}
      description={campaign.description}
      locationName={campaign.locationName}
      locationUrl={campaign.locationUrl}
      startsAt={campaign.startsAt}
      hasSessions={campaign.hasSessions}
      branding={branding}
      activeSection="sessions"
      dedicatedEventsHost={dedicatedHost}
      draftPreview={
        isDraftPreview
          ? { adminHref: `/events-admin/${encodeURIComponent(campaign.slug)}` }
          : undefined
      }
    >
      <SessionBookingForm
        slug={campaign.slug}
        session={session}
        isBookingOpen={availability.isBookingOpen && !isDraftPreview}
        requiresNationalId={campaign.requiresNationalId}
        dedicatedEventsHost={dedicatedHost}
        isDraftPreview={isDraftPreview}
      />
    </PublicEventShell>
  );
}
