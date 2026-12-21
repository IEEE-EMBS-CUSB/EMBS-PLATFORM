import { notFound } from "next/navigation";
import QRCode from "qrcode";
import { AlertCircle } from "lucide-react";
import { AttendeeTicketView } from "@/components/events/attendee-ticket-view";
import { PublicEventShell } from "@/components/events/public-event-shell";
import { isRequestOnEventsHost } from "@/lib/events-routing-server";
import {
  getAttendeeSelfServiceTicket,
  getPublishedCampaignBySlug,
} from "@/services/events";
import type { CampaignBrandingConfig } from "@/db/schema/events";

export const dynamic = "force-dynamic";

export default async function AttendeeSelfServiceTicketPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string; id: string }>;
  searchParams: Promise<{ t?: string }>;
}) {
  const [{ slug, id }, sp, dedicatedHost] = await Promise.all([
    params,
    searchParams,
    isRequestOnEventsHost(),
  ]);
  const token = (sp.t ?? "").trim();

  const result = await getAttendeeSelfServiceTicket(slug, id, token);

  if (!result.ok) {
    if (result.status === 404) {
      notFound();
    }

    const campaign = await getPublishedCampaignBySlug(slug);
    if (!campaign) {
      notFound();
    }

    return (
      <PublicEventShell
        slug={campaign.slug}
        title={campaign.title}
        description={campaign.description}
        locationName={campaign.locationName}
        locationUrl={campaign.locationUrl}
        startsAt={campaign.startsAt}
        hasSessions={campaign.hasSessions}
        branding={(campaign.brandingJson ?? {}) as CampaignBrandingConfig}
        activeSection="ticket"
        dedicatedEventsHost={dedicatedHost}
      >
        <div className="rounded-xl border border-[#ba0c2f]/30 bg-white p-6 text-center shadow-xs sm:p-8">
          <AlertCircle
            className="mx-auto h-10 w-10 text-[#ba0c2f]"
            aria-hidden="true"
          />
          <h2 className="mt-3 font-heading text-lg font-bold text-[#002855]">
            Invalid Ticket Link
          </h2>
          <p className="mx-auto mt-1 max-w-md text-sm text-muted-foreground">
            {result.error} Please open the personal ticket link directly from
            your confirmation email.
          </p>
        </div>
      </PublicEventShell>
    );
  }

  const { data } = result;

  const qrDataUrl = data.attendee.isApproved
    ? await QRCode.toDataURL(data.checkInUrl, {
        width: 220,
        margin: 2,
        color: { dark: "#772583", light: "#FFFFFF" },
      })
    : null;

  return (
    <PublicEventShell
      slug={data.campaign.slug}
      title={data.campaign.title}
      description={data.campaign.description}
      locationName={data.campaign.locationName}
      locationUrl={data.campaign.locationUrl}
      startsAt={data.campaign.startsAt}
      hasSessions={data.campaign.hasSessions}
      branding={data.campaign.brandingJson}
      activeSection="ticket"
      dedicatedEventsHost={dedicatedHost}
    >
      <AttendeeTicketView data={data} token={token} qrDataUrl={qrDataUrl} />
    </PublicEventShell>
  );
}
