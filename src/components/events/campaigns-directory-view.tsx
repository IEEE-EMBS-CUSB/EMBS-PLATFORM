"use client";

import { useEffect, useState, useTransition, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Calendar,
  Eye,
  ExternalLink,
  Loader2,
  Plus,
  QrCode,
  Settings2,
  Users,
  X,
} from "lucide-react";
import { createCampaignAction } from "@/app/events-admin/actions";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { CampaignStatus } from "@/db/schema/events";
import { formatDisplayDateTime } from "@/lib/format";
import {
  buildPublicEventPath,
  buildPublicEventUrl,
  usesDedicatedEventsHost,
} from "@/lib/events-routing";
import { normalizeCampaignSlug } from "@/lib/events-validation";
import { cn } from "@/lib/utils";

interface CampaignSummary {
  id: string;
  slug: string;
  aliases?: string[];
  title: string;
  description: string | null;
  status: CampaignStatus;
  seasonId: string | null;
  seasonName: string;
  startsAt: string | null;
  isRegistrationOpen: boolean;
  isBookingOpen: boolean;
  maxRegistrations: number | null;
  myRole: string | null;
  counts: {
    total: number;
    approved: number;
    checkedIn: number;
  };
}

interface SeasonOption {
  id: string;
  name: string;
  status: string;
}

interface CampaignsDirectoryViewProps {
  isMasterAdmin: boolean;
  eventsOrigin?: string;
  seasons: SeasonOption[];
  activeSeasonId: string | null;
  selectedSeasonFilter: string;
  campaigns: CampaignSummary[];
}

const STATUS_BADGE: Record<CampaignStatus, string> = {
  draft: "bg-amber-100 text-amber-800 border-amber-200",
  published: "bg-[#78be20]/15 text-[#1e6b0a] border-[#78be20]/30",
  archived: "bg-slate-100 text-slate-700 border-slate-200",
};

export function CampaignsDirectoryView({
  isMasterAdmin,
  eventsOrigin,
  seasons,
  activeSeasonId,
  selectedSeasonFilter,
  campaigns,
}: CampaignsDirectoryViewProps) {
  const dedicatedEventsHost = eventsOrigin
    ? usesDedicatedEventsHost(eventsOrigin)
    : false;
  const slugPrefix = dedicatedEventsHost ? "/" : "/e/";
  const router = useRouter();
  const [isPendingSeason, startSeasonTransition] = useTransition();
  const [modalOpen, setModalOpen] = useState(false);

  useEffect(() => {
    if (!modalOpen) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") setModalOpen(false);
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [modalOpen]);

  // Create form state
  const [title, setTitle] = useState("");
  const [slug, setSlug] = useState("");
  const [slugTouched, setSlugTouched] = useState(false);
  const [description, setDescription] = useState("");
  const [locationName, setLocationName] = useState("");
  const [locationUrl, setLocationUrl] = useState("");
  const [seasonId, setSeasonId] = useState(activeSeasonId ?? "");
  const [maxRegistrations, setMaxRegistrations] = useState("");
  const [requiresNationalId, setRequiresNationalId] = useState(true);
  const [requiresUniversity, setRequiresUniversity] = useState(true);
  const [requiresFaculty, setRequiresFaculty] = useState(true);
  const [requiresMajor, setRequiresMajor] = useState(true);
  const [requiresPayment, setRequiresPayment] = useState(false);
  const [requiresApproval, setRequiresApproval] = useState(true);
  const [hasSessions, setHasSessions] = useState(true);
  const [hasCatering, setHasCatering] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const totalRegs = campaigns.reduce((sum, c) => sum + c.counts.total, 0);
  const totalApproved = campaigns.reduce((sum, c) => sum + c.counts.approved, 0);
  const totalCheckedIn = campaigns.reduce(
    (sum, c) => sum + c.counts.checkedIn,
    0
  );

  function handleSeasonChange(nextFilter: string) {
    const qs =
      nextFilter === "active"
        ? ""
        : `?season=${encodeURIComponent(nextFilter)}`;
    startSeasonTransition(() => {
      router.push(`/events-admin${qs}`);
    });
  }

  async function handleCreate(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const res = await createCampaignAction({
        title: title.trim(),
        slug: slug.trim() || normalizeCampaignSlug(title),
        description:
          description.trim().length > 0
            ? description.replace(/\r\n?/g, "\n")
            : null,
        locationName: locationName.trim() || null,
        locationUrl: locationUrl.trim() || null,
        seasonId: seasonId || null,
        maxRegistrations: maxRegistrations ? Number(maxRegistrations) : null,
        requiresNationalId,
        requiresUniversity,
        requiresFaculty,
        requiresMajor,
        requiresPayment,
        requiresApproval,
        hasSessions,
        hasCatering,
      });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setModalOpen(false);
      router.push(`/events-admin/${encodeURIComponent(res.slug)}`);
      router.refresh();
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-6">
      {/* Page Header & Season Filter */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0">
          <h1 className="font-heading text-2xl font-bold text-[#002855]">
            Events Workspace
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Manage multi-event registrations, session bookings, on-site check-in,
            catering, and statistics.
          </p>
        </div>

        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <div className="relative min-w-0">
            <label htmlFor="season-filter" className="sr-only">
              Filter by season
            </label>
            <select
              id="season-filter"
              disabled={isPendingSeason}
              value={selectedSeasonFilter}
              onChange={(e) => handleSeasonChange(e.target.value)}
              className="h-10 w-full rounded-md border border-input bg-white pl-3 pr-8 text-sm font-medium text-[#002855] disabled:opacity-60 sm:w-52"
            >
              <option value="active">Active Season</option>
              <option value="all">All Seasons</option>
              {seasons.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} ({s.status})
                </option>
              ))}
            </select>
            {isPendingSeason && (
              <Loader2
                className="pointer-events-none absolute top-1/2 right-7 h-3.5 w-3.5 -translate-y-1/2 animate-spin text-[#772583]"
                aria-hidden="true"
              />
            )}
          </div>

          {isMasterAdmin && (
            <Button
              type="button"
              onClick={() => setModalOpen(true)}
              className="h-10 gap-1.5 bg-[#772583] text-white hover:bg-[#5a1b63]"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              <span>Create Campaign</span>
            </Button>
          )}
        </div>
      </div>

      {/* Season Rollup KPIs */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-lg border border-border bg-white p-4">
          <p className="text-xs font-medium text-muted-foreground">Campaigns</p>
          <p className="mt-1 font-heading text-2xl font-bold text-[#002855]">
            {campaigns.length}
          </p>
        </div>
        <div className="rounded-lg border border-border bg-white p-4">
          <p className="text-xs font-medium text-muted-foreground">
            Registrations
          </p>
          <p className="mt-1 font-heading text-2xl font-bold text-[#772583]">
            {totalRegs}
          </p>
        </div>
        <div className="rounded-lg border border-border bg-white p-4">
          <p className="text-xs font-medium text-muted-foreground">Approved</p>
          <p className="mt-1 font-heading text-2xl font-bold text-[#00629b]">
            {totalApproved}
          </p>
        </div>
        <div className="rounded-lg border border-border bg-white p-4">
          <p className="text-xs font-medium text-muted-foreground">Checked In</p>
          <p className="mt-1 font-heading text-2xl font-bold text-[#1e6b0a]">
            {totalCheckedIn}
          </p>
        </div>
      </div>

      {/* Campaigns Grid */}
      {campaigns.length === 0 ? (
        <div className="rounded-xl border border-border bg-white p-10 text-center">
          <p className="font-heading text-base font-bold text-[#002855]">
            No event campaigns found for this season filter
          </p>
          <p className="mt-1 text-sm text-muted-foreground">
            {isMasterAdmin
              ? "Create a new campaign or switch the season filter to view previous seasons."
              : "You are not assigned to any event campaigns in this season."}
          </p>
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {campaigns.map((camp) => (
            <div
              key={camp.id}
              className="flex min-w-0 flex-col justify-between rounded-xl border border-border bg-white p-5 shadow-xs"
            >
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span
                    className={cn(
                      "rounded-full border px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wide",
                      STATUS_BADGE[camp.status]
                    )}
                  >
                    {camp.status}
                  </span>
                  <span className="rounded-full bg-[#f5edf7] px-2.5 py-0.5 text-[11px] font-semibold text-[#5a1b63]">
                    {camp.seasonName}
                  </span>
                </div>

                <div className="min-w-0">
                  <h2 className="truncate font-heading text-lg font-bold text-[#002855]">
                    {camp.title}
                  </h2>
                  <div className="mt-0.5 flex flex-wrap items-center gap-1.5 font-mono text-xs text-muted-foreground">
                    <span className="truncate">{slugPrefix}{camp.slug}</span>
                    {(camp.aliases ?? []).map((alias) => (
                      <span
                        key={alias}
                        className="rounded bg-[#f5edf7] px-1.5 py-0.5 text-[10px] font-semibold text-[#5a1b63]"
                      >
                        {slugPrefix}{alias}
                      </span>
                    ))}
                  </div>
                </div>

                {camp.startsAt && (
                  <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                    <Calendar className="h-3.5 w-3.5 text-[#772583]" aria-hidden="true" />
                    <span>{formatDisplayDateTime(camp.startsAt)}</span>
                  </p>
                )}

                <div className="grid grid-cols-3 gap-2 rounded-lg bg-[#f8f9fb] p-2.5 text-center">
                  <div>
                    <p className="text-[11px] text-muted-foreground">Registered</p>
                    <p className="font-heading text-sm font-bold text-[#002855]">
                      {camp.counts.total}
                      {camp.maxRegistrations ? `/${camp.maxRegistrations}` : ""}
                    </p>
                  </div>
                  <div>
                    <p className="text-[11px] text-muted-foreground">Approved</p>
                    <p className="font-heading text-sm font-bold text-[#00629b]">
                      {camp.counts.approved}
                    </p>
                  </div>
                  <div>
                    <p className="text-[11px] text-muted-foreground">Checked In</p>
                    <p className="font-heading text-sm font-bold text-[#1e6b0a]">
                      {camp.counts.checkedIn}
                    </p>
                  </div>
                </div>
              </div>

              <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
                {camp.myRole && camp.myRole !== "master_admin" ? (
                  <span className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground">
                    <Users className="h-3.5 w-3.5" aria-hidden="true" />
                    {camp.myRole === "lead"
                      ? "Event Lead"
                      : camp.myRole === "approver"
                        ? "Approver"
                        : camp.myRole === "checkin"
                          ? "Check-in"
                          : camp.myRole}
                  </span>
                ) : (
                  <span />
                )}

                <div className="flex items-center gap-2">
                  {camp.status !== "archived" && (
                    <Link
                      href={`/events-admin/${encodeURIComponent(camp.slug)}/checkin`}
                      className={cn(
                        buttonVariants({ variant: "outline", size: "sm" }),
                        "gap-1 border-[#772583]/40 text-xs font-semibold text-[#772583] hover:bg-[#f5edf7]"
                      )}
                    >
                      <QrCode className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>QR Scan</span>
                    </Link>
                  )}
                  {camp.status === "published" && (
                    <a
                      href={
                        dedicatedEventsHost && eventsOrigin
                          ? buildPublicEventUrl(eventsOrigin, camp.slug, "register")
                          : buildPublicEventPath(camp.slug, "register")
                      }
                      target="_blank"
                      rel="noopener noreferrer"
                      className={cn(
                        buttonVariants({ variant: "outline", size: "sm" }),
                        "gap-1 text-xs"
                      )}
                    >
                      <span>Public</span>
                      <ExternalLink className="h-3 w-3" aria-hidden="true" />
                    </a>
                  )}
                  {camp.status === "draft" &&
                    (camp.myRole === "master_admin" || camp.myRole === "lead") && (
                      <Link
                        href={buildPublicEventPath(camp.slug, "register", {
                          dedicatedHost: false,
                          preview: true,
                        })}
                        target="_blank"
                        className={cn(
                          buttonVariants({ variant: "outline", size: "sm" }),
                          "gap-1 text-xs"
                        )}
                      >
                        <Eye className="h-3 w-3" aria-hidden="true" />
                        <span>Preview</span>
                      </Link>
                    )}
                  <Link
                    href={`/events-admin/${encodeURIComponent(camp.slug)}`}
                    className={cn(
                      buttonVariants({ size: "sm" }),
                      "gap-1.5 bg-[#772583] text-xs text-white hover:bg-[#5a1b63]"
                    )}
                  >
                    <Settings2 className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Manage</span>
                  </Link>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Create Campaign Modal */}
      {modalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Create event campaign"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
        >
          <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-xl border border-border bg-white p-5 shadow-xl sm:p-6">
            <div className="flex items-center justify-between border-b border-border pb-3">
              <h2 className="font-heading text-lg font-bold text-[#002855]">
                Create Event Campaign
              </h2>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="rounded-md p-1 text-muted-foreground hover:bg-muted"
                aria-label="Close modal"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleCreate} className="mt-4 space-y-4">
              {error && (
                <p
                  role="alert"
                  className="rounded-md bg-[#ba0c2f]/10 p-3 text-xs font-semibold text-[#ba0c2f]"
                >
                  {error}
                </p>
              )}

              <div className="space-y-1.5">
                <Label htmlFor="new-camp-title">Event Title *</Label>
                <Input
                  id="new-camp-title"
                  required
                  value={title}
                  onChange={(e) => {
                    const next = e.target.value;
                    setTitle(next);
                    if (!slugTouched) setSlug(normalizeCampaignSlug(next));
                  }}
                  placeholder="e.g. CUBES 2027"
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="new-camp-slug">URL Slug *</Label>
                <Input
                  id="new-camp-slug"
                  required
                  value={slug}
                  onChange={(e) => {
                    setSlugTouched(true);
                    setSlug(e.target.value.toLowerCase());
                  }}
                  placeholder="cubes-2027"
                />
                <p className="text-[11px] text-muted-foreground">
                  Public registration URL: <code>/e/{slug || "your-slug"}/register</code>
                </p>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="min-w-0 space-y-1.5">
                  <Label htmlFor="new-camp-season">Season</Label>
                  <select
                    id="new-camp-season"
                    value={seasonId}
                    onChange={(e) => setSeasonId(e.target.value)}
                    className="h-10 w-full rounded-md border border-input bg-background pl-3 pr-8 text-sm"
                  >
                    <option value="">No Season</option>
                    {seasons.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name} ({s.status})
                      </option>
                    ))}
                  </select>
                </div>

                <div className="min-w-0 space-y-1.5">
                  <Label htmlFor="new-camp-max">Max Registrations (optional)</Label>
                  <Input
                    id="new-camp-max"
                    type="number"
                    min={1}
                    value={maxRegistrations}
                    onChange={(e) => setMaxRegistrations(e.target.value)}
                    placeholder="Unlimited"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="new-camp-desc">Description</Label>
                <textarea
                  id="new-camp-desc"
                  rows={3}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                  placeholder="Short event summary (Markdown supported)..."
                />
                <p className="text-[11px] text-muted-foreground">
                  Supports Markdown (bold, italic, lists, links). Line breaks and spacing are preserved.
                </p>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="min-w-0 space-y-1.5">
                  <Label htmlFor="new-camp-loc">Venue / Location Name</Label>
                  <Input
                    id="new-camp-loc"
                    value={locationName}
                    onChange={(e) => setLocationName(e.target.value)}
                    placeholder="e.g. Faculty of Engineering, Cairo University"
                  />
                </div>
                <div className="min-w-0 space-y-1.5">
                  <Label htmlFor="new-camp-loc-url">Google Maps URL (optional)</Label>
                  <Input
                    id="new-camp-loc-url"
                    type="url"
                    value={locationUrl}
                    onChange={(e) => setLocationUrl(e.target.value)}
                    placeholder="https://maps.google.com/..."
                  />
                </div>
              </div>

              <div className="space-y-3 rounded-lg border border-border bg-[#f8f9fb] p-3">
                {[
                  {
                    heading: "Attendee Form Fields",
                    items: [
                      {
                        label: "Require Egyptian National ID & Photo",
                        checked: requiresNationalId,
                        set: setRequiresNationalId,
                      },
                      {
                        label: "Show University Field",
                        checked: requiresUniversity,
                        set: setRequiresUniversity,
                      },
                      {
                        label: "Show Faculty Field",
                        checked: requiresFaculty,
                        set: setRequiresFaculty,
                      },
                      {
                        label: "Show Major / Department Field",
                        checked: requiresMajor,
                        set: setRequiresMajor,
                      },
                      {
                        label: "Require Payment Receipt Upload",
                        checked: requiresPayment,
                        set: setRequiresPayment,
                      },
                    ],
                  },
                  {
                    heading: "Approval & Modules",
                    items: [
                      {
                        label: "Require Manual Approval Before Emailing QR",
                        checked: requiresApproval,
                        set: setRequiresApproval,
                      },
                      {
                        label: "Enable Session / Workshop Booking",
                        checked: hasSessions,
                        set: setHasSessions,
                      },
                      {
                        label: "Enable On-Site Catering Tracking",
                        checked: hasCatering,
                        set: setHasCatering,
                      },
                    ],
                  },
                ].map((group) => (
                  <div key={group.heading} className="space-y-1.5">
                    <p className="text-[11px] font-bold uppercase tracking-wider text-[#002855]">
                      {group.heading}
                    </p>
                    <div className="space-y-1.5">
                      {group.items.map((item) => (
                        <label
                          key={item.label}
                          className="flex cursor-pointer items-center gap-2 text-xs text-foreground"
                        >
                          <input
                            type="checkbox"
                            checked={item.checked}
                            onChange={(e) => item.set(e.target.checked)}
                            className="h-4 w-4 accent-[#772583]"
                          />
                          <span>{item.label}</span>
                        </label>
                      ))}
                    </div>
                  </div>
                ))}
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setModalOpen(false)}
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  disabled={submitting}
                  className="bg-[#772583] text-white hover:bg-[#5a1b63]"
                >
                  {submitting ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    "Create Draft Campaign"
                  )}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
