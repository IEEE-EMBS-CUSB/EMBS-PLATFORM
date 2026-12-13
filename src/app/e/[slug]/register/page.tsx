import { notFound } from "next/navigation";
import { EventRegisterForm } from "@/components/events/event-register-form";
import { PublicEventShell } from "@/components/events/public-event-shell";
import type {
  CampaignBrandingConfig,
  CustomFieldDefinition,
} from "@/db/schema/events";
import {
  getPublicCampaignAvailability,
  getPublishedCampaignBySlug,
  getRegistrationLookupOptions,
} from "@/services/events";

export const dynamic = "force-dynamic";

export default async function EventRegisterPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const [campaign, availability, lookups] = await Promise.all([
    getPublishedCampaignBySlug(slug),
    getPublicCampaignAvailability(slug),
    getRegistrationLookupOptions(),
  ]);

  if (!campaign || !availability) {
    notFound();
  }

  const branding = (campaign.brandingJson ?? {}) as CampaignBrandingConfig;
  const customFields = (campaign.customFieldsJson ?? []) as CustomFieldDefinition[];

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
      activeSection="register"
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
      />
    </PublicEventShell>
  );
}
