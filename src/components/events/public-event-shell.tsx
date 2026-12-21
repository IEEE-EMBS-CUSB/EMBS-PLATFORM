import Link from "next/link";
import type { ReactNode } from "react";
import { ArrowLeft, Calendar, Eye, ExternalLink, MapPin } from "lucide-react";
import { EmbsMark } from "@/components/brand/embs-mark";
import { EventDescriptionMarkdown } from "@/components/events/event-description-markdown";
import {
  SavedTicketBanner,
  SavedTicketNavTab,
} from "@/components/events/saved-ticket-banner";
import type { CampaignBrandingConfig } from "@/db/schema/events";
import { formatCairoEventDateTime } from "@/lib/events-slots";
import { buildPublicEventPath } from "@/lib/events-routing";
import { MAIN_SITE_URL } from "@/lib/url";
import { cn } from "@/lib/utils";

interface PublicEventShellProps {
  slug: string;
  canonicalSlug?: string;
  title: string;
  description?: string | null;
  locationName?: string | null;
  locationUrl?: string | null;
  startsAt?: Date | string | null;
  hasSessions: boolean;
  branding?: CampaignBrandingConfig;
  activeSection: "register" | "sessions" | "ticket";
  dedicatedEventsHost?: boolean;
  draftPreview?: {
    adminHref: string;
  };
  children: ReactNode;
}

export function PublicEventShell({
  slug,
  canonicalSlug,
  title,
  description,
  locationName,
  locationUrl,
  startsAt,
  hasSessions,
  branding,
  activeSection,
  dedicatedEventsHost = false,
  draftPreview,
  children,
}: PublicEventShellProps) {
  const storageSlug = canonicalSlug ?? slug;
  const isDraftPreview = Boolean(draftPreview);
  const accentColor =
    branding?.accentColor && /^#[0-9a-fA-F]{6}$/.test(branding.accentColor)
      ? branding.accentColor
      : "#ffc627";

  const startDate =
    startsAt instanceof Date
      ? startsAt
      : typeof startsAt === "string" && startsAt
        ? new Date(startsAt)
        : null;

  return (
    <div className="flex min-h-screen flex-col bg-[#f8f9fb]">
      {/* Locked IEEE EMBS solid #772583 top bar */}
      <header className="sticky top-0 z-30 border-b border-[#5a1b63] bg-[#772583] text-white">
        <div className="mx-auto flex h-16 max-w-4xl items-center justify-between gap-3 px-4 sm:px-6">
          <a
            href={MAIN_SITE_URL}
            className="shrink-0 rounded-md focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white"
          >
            <EmbsMark inverted />
          </a>

          <div className="flex min-w-0 items-center gap-2">
            {branding?.websiteUrl && (
              <a
                href={branding.websiteUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 rounded-md border border-white/25 bg-white/10 px-2.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-white/20"
              >
                <ArrowLeft className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span className="hidden sm:inline">Event Website</span>
                <ExternalLink className="h-3 w-3 shrink-0 sm:hidden" aria-hidden="true" />
              </a>
            )}
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-4xl flex-1 px-4 py-6 sm:px-6 sm:py-8">
        {draftPreview && (
          <div
            role="status"
            className="mb-5 flex flex-col gap-2.5 rounded-xl border-2 border-[#ffc627] bg-[#fff9e6] px-4 py-3.5 text-[#002855] shadow-xs sm:flex-row sm:items-center sm:justify-between"
          >
            <div className="flex items-start gap-2.5">
              <Eye
                className="mt-0.5 h-4 w-4 shrink-0 text-[#772583]"
                aria-hidden="true"
              />
              <div className="min-w-0">
                <p className="font-heading text-sm font-bold text-[#002855]">
                  Draft Preview &mdash; Only you can see this page
                </p>
                <p className="text-xs text-[#002855]/80">
                  This event is still a draft and hidden from the public. Only Master Admin and assigned Event Leads have preview access.
                </p>
              </div>
            </div>
            <Link
              href={draftPreview.adminHref}
              className="inline-flex shrink-0 items-center justify-center rounded-md border border-[#002855]/25 bg-white px-3 py-1.5 text-xs font-semibold text-[#002855] hover:bg-[#f5edf7]"
            >
              Back to Event Admin
            </Link>
          </div>
        )}

        {/* Event Hero Banner Card */}
        <div className="mb-6 overflow-hidden rounded-xl border border-border bg-white shadow-xs">
          {branding?.headerImageUrl ? (
            <div className="relative aspect-[3/1] w-full overflow-hidden bg-[#772583]">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={branding.headerImageUrl}
                alt={title}
                className="h-full w-full object-cover"
              />
            </div>
          ) : (
            <div className="bg-[#772583] px-5 py-6 text-white sm:px-7">
              <p className="text-[11px] font-bold uppercase tracking-wider text-white/80">
                IEEE EMBS CUSB Event
              </p>
              <h1 className="mt-1 font-heading text-2xl font-bold tracking-tight sm:text-3xl">
                {title}
              </h1>
            </div>
          )}

          <div
            className="h-1 w-full"
            style={{ backgroundColor: accentColor }}
            aria-hidden="true"
          />

          <div className="space-y-3 p-5 sm:p-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex min-w-0 items-center gap-3">
                {branding?.logoUrl && (
                  /* eslint-disable-next-line @next/next/no-img-element */
                  <img
                    src={branding.logoUrl}
                    alt={`${title} logo`}
                    className="h-10 w-auto max-w-[140px] shrink-0 object-contain sm:h-12"
                  />
                )}
                <div className="min-w-0">
                  {branding?.headerImageUrl && (
                    <h1 className="font-heading text-xl font-bold text-[#002855] sm:text-2xl">
                      {title}
                    </h1>
                  )}
                  {startDate && !Number.isNaN(startDate.getTime()) && (
                    <p className="mt-0.5 flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                      <Calendar className="h-3.5 w-3.5 shrink-0 text-[#772583]" aria-hidden="true" />
                      <span>{formatCairoEventDateTime(startDate)} (Cairo)</span>
                    </p>
                  )}
                  {locationName && (
                    <p className="mt-0.5 flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                      <MapPin className="h-3.5 w-3.5 shrink-0 text-[#772583]" aria-hidden="true" />
                      {locationUrl ? (
                        <a
                          href={locationUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-[#00629b] hover:underline"
                        >
                          <span>{locationName}</span>
                          <ExternalLink className="h-3 w-3 shrink-0" />
                        </a>
                      ) : (
                        <span>{locationName}</span>
                      )}
                    </p>
                  )}
                </div>
              </div>

              {/* Minimal Portal Task Switcher: My Ticket / Registration / Sessions */}
              <nav aria-label="Event portal sections" className="flex flex-wrap items-center gap-1.5">
                {!draftPreview && (
                  <SavedTicketNavTab
                    slug={storageSlug}
                    isActive={activeSection === "ticket"}
                    dedicatedEventsHost={dedicatedEventsHost}
                  />
                )}
                <Link
                  href={buildPublicEventPath(slug, "register", {
                    dedicatedHost: dedicatedEventsHost,
                    preview: isDraftPreview,
                  })}
                  className={cn(
                    "rounded-md px-3 py-1.5 text-xs font-semibold transition-colors",
                    activeSection === "register"
                      ? "bg-[#772583] text-white"
                      : "border border-border bg-white text-[#002855] hover:bg-[#f5edf7]"
                  )}
                >
                  Registration
                </Link>
                {hasSessions && (
                  <Link
                    href={buildPublicEventPath(slug, "sessions", {
                      dedicatedHost: dedicatedEventsHost,
                      preview: isDraftPreview,
                    })}
                    className={cn(
                      "rounded-md px-3 py-1.5 text-xs font-semibold transition-colors",
                      activeSection === "sessions"
                        ? "bg-[#772583] text-white"
                        : "border border-border bg-white text-[#002855] hover:bg-[#f5edf7]"
                    )}
                  >
                    Sessions
                  </Link>
                )}
              </nav>
            </div>

            {description && <EventDescriptionMarkdown content={description} />}
          </div>
        </div>

        {activeSection !== "ticket" && !draftPreview && (
          <SavedTicketBanner
            slug={storageSlug}
            dedicatedEventsHost={dedicatedEventsHost}
          />
        )}

        {children}
      </main>

      <footer className="border-t border-border bg-white py-4 text-center text-xs text-muted-foreground">
        IEEE EMBS Cairo University Student Branch &middot; Event Registration Portal
      </footer>
    </div>
  );
}
