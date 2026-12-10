import { redirect } from "next/navigation";

export default async function PublicEventIndexPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  redirect(`/e/${encodeURIComponent(slug)}/register`);
}
