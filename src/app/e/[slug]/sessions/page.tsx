import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ArrowRight, Calendar, Clock, MapPin, User, Users } from "lucide-react";
import { PublicEventShell } from "@/components/events/public-event-shell";
import { buttonVariants } from "@/components/ui/button";
import type { CampaignBrandingConfig } from "@/db/schema/events";
import { formatCairoEventDateTime } from "@/lib/events-slots";
import { buildPublicEventPath } from "@/lib/events-routing";
import { isRequestOnEventsHost } from "@/lib/events-routing-server";
import { cn } from "@/lib/utils";
import { getServerSession } from "@/lib/session-cookie";
import {
  getPublicCampaignAvailability,
  resolvePublicOrDraftPreviewCampaign,
} from "@/services/events";

export const dynamic = "force-dynamic";

export default async function EventSessionsListPage({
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

  if (sp.session && sp.session.trim()) {
    redirect(
      buildPublicEventPath(
        slug,
        `sessions/${encodeURIComponent(sp.session.trim())}`,
        { dedicatedHost, preview: sp.preview === "1" }
      )
    );
  }

  const session = await getServerSession();
  const [resolved, availability] = await Promise.all([
    resolvePublicOrDraftPreviewCampaign(slug, session?.personId),
    getPublicCampaignAvailability(slug, {
      allowDraftPreviewForPersonId: session?.personId,
    }),
  ]);

  if (!resolved || !availability || !resolved.campaign.hasSessions) {
    notFound();
  }

  const { campaign, isDraftPreview } = resolved;

  const categories = Array.from(
    new Set(availability.sessions.map((s) => s.category))
  );
  const selectedCategory = sp.category?.trim() || "";
  const visibleSessions = selectedCategory
    ? availability.sessions.filter(
        (s) => s.category.toLowerCase() === selectedCategory.toLowerCase()
      )
    : availability.sessions;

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
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-heading text-lg font-bold text-[#002855]">
              Sessions &amp; Workshops
            </h2>
            <p className="text-xs text-muted-foreground">
              {availability.isBookingOpen
                ? "Select a session below to reserve your seat."
                : "Session booking is currently closed."}
            </p>
          </div>

          {categories.length > 1 && (
            <div className="flex flex-wrap gap-1.5">
              <Link
                href={buildPublicEventPath(slug, "sessions", {
                  dedicatedHost,
                  preview: isDraftPreview,
                })}
                className={cn(
                  "rounded-full px-3 py-1 text-xs font-semibold transition-colors",
                  !selectedCategory
                    ? "bg-[#772583] text-white"
                    : "border border-border bg-white text-[#002855] hover:bg-[#f5edf7]"
                )}
              >
                All
              </Link>
              {categories.map((cat) => {
                const active =
                  selectedCategory.toLowerCase() === cat.toLowerCase();
                return (
                  <Link
                    key={cat}
                    href={buildPublicEventPath(
                      slug,
                      `sessions?category=${encodeURIComponent(cat)}`,
                      { dedicatedHost, preview: isDraftPreview }
                    )}
                    className={cn(
                      "rounded-full px-3 py-1 text-xs font-semibold transition-colors",
                      active
                        ? "bg-[#772583] text-white"
                        : "border border-border bg-white text-[#002855] hover:bg-[#f5edf7]"
                    )}
                  >
                    {cat}
                  </Link>
                );
              })}
            </div>
          )}
        </div>

        {visibleSessions.length === 0 ? (
          <div className="rounded-xl border border-border bg-white p-8 text-center text-sm text-muted-foreground">
            No sessions are currently available to book.
          </div>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2">
            {visibleSessions.map((session) => (
              <div
                key={session.id}
                className="flex min-w-0 flex-col justify-between rounded-xl border border-border bg-white p-5 shadow-xs"
              >
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="rounded-full bg-[#f5edf7] px-2.5 py-0.5 text-[11px] font-semibold text-[#5a1b63]">
                      {session.category}
                    </span>
                    <span
                      className={cn(
                        "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold",
                        session.isFull
                          ? "bg-[#ba0c2f]/10 text-[#ba0c2f]"
                          : "bg-[#78be20]/15 text-[#1e6b0a]"
                      )}
                    >
                      <Users className="h-3 w-3" aria-hidden="true" />
                      {session.isFull
                        ? "Full"
                        : `${session.remainingSlots} left`}
                    </span>
                  </div>

                  <h3 className="font-heading text-base font-bold text-[#002855]">
                    {session.name}
                  </h3>

                  <div className="space-y-1 text-xs text-muted-foreground">
                    {session.instructorName && (
                      <p className="flex items-center gap-1.5 font-medium text-[#002855]">
                        <User className="h-3.5 w-3.5 text-[#772583]" aria-hidden="true" />
                        <span>Instructor: {session.instructorName}</span>
                      </p>
                    )}
                    <p className="flex items-center gap-1.5">
                      <Calendar className="h-3.5 w-3.5 text-[#772583]" aria-hidden="true" />
                      <span>{formatCairoEventDateTime(new Date(session.date))}</span>
                    </p>
                    {session.durationMinutes > 0 && (
                      <p className="flex items-center gap-1.5">
                        <Clock className="h-3.5 w-3.5 text-[#772583]" aria-hidden="true" />
                        <span>
                          {session.durationMinutes} min
                          {session.slotDurationMinutes > 0
                            ? ` · ${session.slotDurationMinutes}-min time slots`
                            : ""}
                        </span>
                      </p>
                    )}
                    {session.location && (
                      <p className="flex items-center gap-1.5">
                        <MapPin className="h-3.5 w-3.5 text-[#772583]" aria-hidden="true" />
                        <span>{session.location}</span>
                      </p>
                    )}
                  </div>

                  {session.description && (
                    <p className="line-clamp-3 pt-1 text-xs leading-relaxed text-muted-foreground">
                      {session.description}
                    </p>
                  )}
                </div>

                <div className="mt-4 pt-3 border-t border-border">
                  <Link
                    href={buildPublicEventPath(
                      slug,
                      `sessions/${encodeURIComponent(session.id)}`,
                      { dedicatedHost, preview: isDraftPreview }
                    )}
                    className={cn(
                      buttonVariants({ size: "sm" }),
                      "w-full justify-center gap-1.5",
                      session.isFull || !availability.isBookingOpen
                        ? "bg-muted text-muted-foreground hover:bg-muted"
                        : "bg-[#772583] text-white hover:bg-[#5a1b63]"
                    )}
                  >
                    <span>
                      {session.isFull
                        ? "View Details (Full)"
                        : availability.isBookingOpen
                          ? session.slotDurationMinutes > 0
                            ? "Choose Time Slot"
                            : "Book Seat"
                          : "View Details"}
                    </span>
                    <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </Link>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </PublicEventShell>
  );
}
