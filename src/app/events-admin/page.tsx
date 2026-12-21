import { redirect } from "next/navigation";
import { CampaignsDirectoryView } from "@/components/events/campaigns-directory-view";
import { getServerSession } from "@/lib/session-cookie";
import {
  listAccessibleCampaigns,
  resolvePublicEventsOrigin,
} from "@/services/events";

export const dynamic = "force-dynamic";

export default async function EventsAdminPage({
  searchParams,
}: {
  searchParams: Promise<{ season?: string }>;
}) {
  const session = await getServerSession();
  if (!session) redirect("/login?next=/events-admin");

  const sp = await searchParams;
  const data = await listAccessibleCampaigns({
    personId: session.personId,
    seasonFilter: sp.season || "active",
  });

  if (!data) redirect("/");

  return (
    <CampaignsDirectoryView
      isMasterAdmin={data.actor.isMasterAdmin}
      eventsOrigin={resolvePublicEventsOrigin()}
      seasons={data.seasons.map((s) => ({
        id: s.id,
        name: s.name,
        status: s.status,
      }))}
      activeSeasonId={data.activeSeasonId}
      selectedSeasonFilter={data.selectedSeasonFilter}
      campaigns={data.campaigns.map((c) => ({
        id: c.id,
        slug: c.slug,
        aliases: c.aliases,
        title: c.title,
        description: c.description,
        status: c.status,
        seasonId: c.seasonId,
        seasonName: c.seasonName,
        startsAt: c.startsAt?.toISOString() ?? null,
        isRegistrationOpen: c.isRegistrationOpen,
        isBookingOpen: c.isBookingOpen,
        maxRegistrations: c.maxRegistrations,
        myRole: c.myRole,
        counts: c.counts,
      }))}
    />
  );
}
