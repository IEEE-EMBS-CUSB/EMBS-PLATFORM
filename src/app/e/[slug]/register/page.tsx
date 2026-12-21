import { notFound } from "next/navigation";
import { EventRegisterForm } from "@/components/events/event-register-form";
import { PublicEventShell } from "@/components/events/public-event-shell";
import type {
  CampaignBrandingConfig,
  CustomFieldDefinition,
} from "@/db/schema/events";
import { isRequestOnEventsHost } from "@/lib/events-routing-server";
import { getServerSession } from "@/lib/session-cookie";
import {
  getPublicCampaignAvailability,
  getRegistrationLookupOptions,
  resolvePublicOrDraftPreviewCampaign,
} from "@/services/events";

export const dynamic = "force-dynamic";

export default async function EventRegisterPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const [{ slug }, session, dedicatedHost] = await Promise.all([
    params,
    getServerSession(),
    isRequestOnEventsHost(),
  ]);
  const [resolved, availability, lookups] = await Promise.all([
    resolvePublicOrDraftPreviewCampaign(slug, session?.personId),
    getPublicCampaignAvailability(slug, {
      allowDraftPreviewForPersonId: session?.personId,
    }),
    getRegistrationLookupOptions(),
  ]);

  if (!resolved || !availability) {
    notFound();
  }

  const { campaign, isDraftPreview } = resolved;
  const branding = (campaign.brandingJson ?? {}) as CampaignBrandingConfig;
  const customFields = (campaign.customFieldsJson ?? []) as CustomFieldDefinition[];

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
      activeSection="register"
      dedicatedEventsHost={dedicatedHost}
      draftPreview={
        isDraftPreview
          ? { adminHref: `/events-admin/${encodeURIComponent(campaign.slug)}` }
          : undefined
      }
    >
      <EventRegisterForm
        slug={campaign.slug}
        title={campaign.title}
        isRegistrationOpen={availability.isRegistrationOpen}
        closedReason={availability.registrationClosedReason}
        remainingRegistrations={availability.remainingRegistrations}
        requiresNationalId={campaign.requiresNationalId}
        requiresUniversity={campaign.requiresUniversity}
        requiresFaculty={campaign.requiresFaculty}
        requiresMajor={campaign.requiresMajor}
        requiresPayment={campaign.requiresPayment}
        requiresApproval={campaign.requiresApproval}
        hasSessions={campaign.hasSessions}
        branding={branding}
        customFields={customFields}
        universities={lookups.universities}
        faculties={lookups.faculties}
        dedicatedEventsHost={dedicatedHost}
        isDraftPreview={isDraftPreview}
      />
    </PublicEventShell>
  );
}
