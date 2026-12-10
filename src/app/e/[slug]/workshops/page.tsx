import { redirect } from "next/navigation";

export default async function EventWorkshopsAliasPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ session?: string; category?: string }>;
}) {
  const { slug } = await params;
  const sp = await searchParams;

  if (sp.session && sp.session.trim()) {
    redirect(
      `/e/${encodeURIComponent(slug)}/sessions/${encodeURIComponent(sp.session.trim())}`
    );
  }

  const qs = sp.category ? `?category=${encodeURIComponent(sp.category)}` : "";
  redirect(`/e/${encodeURIComponent(slug)}/sessions${qs}`);
}
