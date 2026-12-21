import { redirect } from "next/navigation";
import { buildPublicEventPath } from "@/lib/events-routing";
import { isRequestOnEventsHost } from "@/lib/events-routing-server";

export default async function PublicEventIndexPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ preview?: string }>;
}) {
  const [{ slug }, sp, dedicatedHost] = await Promise.all([
    params,
    searchParams,
    isRequestOnEventsHost(),
  ]);
  redirect(
    buildPublicEventPath(slug, "register", {
      dedicatedHost,
      preview: sp.preview === "1",
    })
  );
}
