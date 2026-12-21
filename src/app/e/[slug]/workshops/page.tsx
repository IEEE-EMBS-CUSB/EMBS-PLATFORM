import { redirect } from "next/navigation";
import { buildPublicEventPath } from "@/lib/events-routing";
import { isRequestOnEventsHost } from "@/lib/events-routing-server";

export default async function EventWorkshopsAliasPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ session?: string; category?: string; preview?: string }>;
}) {
  const [{ slug }, sp, dedicatedHost] = await Promise.all([
    params,
    searchParams,
    isRequestOnEventsHost(),
  ]);
  const preview = sp.preview === "1";

  if (sp.session && sp.session.trim()) {
    redirect(
      buildPublicEventPath(
        slug,
        `sessions/${encodeURIComponent(sp.session.trim())}`,
        { dedicatedHost, preview }
      )
    );
  }

  const qs = sp.category ? `?category=${encodeURIComponent(sp.category)}` : "";
  redirect(
    buildPublicEventPath(slug, `sessions${qs}`, { dedicatedHost, preview })
  );
}
