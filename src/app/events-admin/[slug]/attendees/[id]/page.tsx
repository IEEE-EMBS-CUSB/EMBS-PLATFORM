import { redirect } from "next/navigation";
import { getServerSession } from "@/lib/session-cookie";

export const dynamic = "force-dynamic";

/**
 * QR code landing redirect: forwards native camera QR scans straight into the
 * unified Quick QR Check-In tool (`/events-admin/[slug]/checkin?scan=<id>`).
 */
export default async function AttendeeQrRedirectPage({
  params,
}: {
  params: Promise<{ slug: string; id: string }>;
}) {
  const { slug, id } = await params;
  const target = `/events-admin/${encodeURIComponent(slug)}/checkin?scan=${encodeURIComponent(id)}`;

  const session = await getServerSession();
  if (!session) {
    redirect(`/login?next=${encodeURIComponent(target)}`);
  }

  redirect(target);
}
