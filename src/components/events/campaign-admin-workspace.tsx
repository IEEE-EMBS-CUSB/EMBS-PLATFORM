"use client";

import { useState } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  BarChart3,
  CalendarClock,
  ExternalLink,
  QrCode,
  Settings,
  Shield,
  Users,
  Utensils,
} from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import {
  buildPublicEventPath,
  buildPublicEventUrl,
  usesDedicatedEventsHost,
} from "@/lib/events-routing";
import { cn } from "@/lib/utils";
import { AttendeesTab } from "./tabs/attendees-tab";
import { OrganizersTab } from "./tabs/organizers-tab";
import { SessionsTab } from "./tabs/sessions-tab";
import { SettingsTab } from "./tabs/settings-tab";
import { StaffTab } from "./tabs/staff-tab";
import { StatisticsTab } from "./tabs/statistics-tab";
import type {
  AdminAttendeeRow,
  AdminCampaignViewData,
  AdminOrganizerRow,
  AdminPermissionsFlags,
  AdminSessionRow,
  AdminStaffRow,
  AdminStatsData,
} from "./tabs/types";

type TabKey =
  | "attendees"
  | "sessions"
  | "organizers"
  | "statistics"
  | "settings"
  | "staff";

interface CampaignAdminWorkspaceProps {
  campaign: AdminCampaignViewData;
  attendees: AdminAttendeeRow[];
  sessions: AdminSessionRow[];
  organizers: AdminOrganizerRow[];
  staff: AdminStaffRow[];
  stats: AdminStatsData | null;
  permissions: AdminPermissionsFlags;
  portalOrigin: string;
  eventsOrigin?: string;
}

export function CampaignAdminWorkspace({
  campaign,
  attendees,
  sessions,
  organizers,
  staff,
  stats,
  permissions,
  portalOrigin,
  eventsOrigin,
}: CampaignAdminWorkspaceProps) {
  const effectiveEventsOrigin = eventsOrigin ?? portalOrigin;
  const usesExternalEventsHost = usesDedicatedEventsHost(effectiveEventsOrigin);
  const registerHref =
    campaign.status === "draft"
      ? buildPublicEventPath(campaign.slug, "register", {
          dedicatedHost: false,
          preview: true,
        })
      : usesExternalEventsHost
        ? buildPublicEventUrl(effectiveEventsOrigin, campaign.slug, "register")
        : buildPublicEventPath(campaign.slug, "register");
  const sessionsHref =
    campaign.status === "draft"
      ? buildPublicEventPath(campaign.slug, "sessions", {
          dedicatedHost: false,
          preview: true,
        })
      : usesExternalEventsHost
        ? buildPublicEventUrl(effectiveEventsOrigin, campaign.slug, "sessions")
        : buildPublicEventPath(campaign.slug, "sessions");
  const [activeTab, setActiveTab] = useState<TabKey>("attendees");

  const tabs: Array<{ key: TabKey; label: string; icon: typeof Users; visible: boolean }> = [
    { key: "attendees", label: `Attendees (${attendees.length})`, icon: Users, visible: true },
    {
      key: "sessions",
      label: `Sessions (${sessions.length})`,
      icon: CalendarClock,
      visible: campaign.hasSessions || sessions.length > 0,
    },
    {
      key: "organizers",
      label: `Organizers (${organizers.length})`,
      icon: Utensils,
      visible: true,
    },
    {
      key: "statistics",
      label: "Statistics & Audit",
      icon: BarChart3,
      visible: permissions.canViewStats && stats !== null,
    },
    {
      key: "settings",
      label: "Settings & Sessions",
      icon: Settings,
      visible: permissions.canManageSettings || permissions.canArchive,
    },
    {
      key: "staff",
      label: `Staff (${staff.length})`,
      icon: Shield,
      visible: permissions.canAssignStaff || permissions.isMasterAdmin,
    },
  ];

  const visibleTabs = tabs.filter((t) => t.visible);

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0 space-y-1">
          <Link
            href="/events-admin"
            className="inline-flex items-center gap-1 text-xs font-semibold text-[#00629b] hover:underline"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            All Events
          </Link>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="truncate font-heading text-2xl font-bold text-[#002855]">
              {campaign.title}
            </h1>
            <span
              className={cn(
                "rounded-full px-2.5 py-0.5 text-[11px] font-bold uppercase",
                campaign.status === "published"
                  ? "bg-[#78be20]/15 text-[#1e6b0a]"
                  : campaign.status === "archived"
                    ? "bg-slate-200 text-slate-700"
                    : "bg-amber-100 text-amber-800"
              )}
            >
              {campaign.status}
            </span>
          </div>
          {campaign.status === "archived" && (
            <p className="text-xs font-medium text-muted-foreground">
              This campaign is archived and read-only.
            </p>
          )}
        </div>

        <div className="flex flex-wrap gap-2">
          {permissions.canCheckIn && (
            <Link
              href={`/events-admin/${encodeURIComponent(campaign.slug)}/checkin`}
              className={cn(
                buttonVariants({ size: "sm" }),
                "gap-1.5 bg-[#772583] text-xs font-semibold text-white hover:bg-[#5a1b63]"
              )}
            >
              <QrCode className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Quick QR Check-In</span>
            </Link>
          )}
          {(campaign.status === "published" ||
            (campaign.status === "draft" && permissions.canManageSettings)) && (
            <>
              <a
                href={registerHref}
                target="_blank"
                rel="noopener noreferrer"
                className={cn(
                  buttonVariants({ variant: "outline", size: "sm" }),
                  "gap-1.5 text-xs"
                )}
              >
                <span>
                  {campaign.status === "draft" ? "Preview Register" : "Public Register"}
                </span>
                <ExternalLink className="h-3.5 w-3.5" />
              </a>
              {campaign.hasSessions && (
                <a
                  href={sessionsHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={cn(
                    buttonVariants({ variant: "outline", size: "sm" }),
                    "gap-1.5 text-xs"
                  )}
                >
                  <span>
                    {campaign.status === "draft" ? "Preview Sessions" : "Public Sessions"}
                  </span>
                  <ExternalLink className="h-3.5 w-3.5" />
                </a>
              )}
            </>
          )}
        </div>
      </div>

      {/* Horizontal Scrollable Tab Bar (mobile-first down to 360px) */}
      <div className="no-scrollbar -mx-4 overflow-x-auto border-b border-border px-4 sm:mx-0 sm:px-0">
        <div role="tablist" aria-label="Campaign management sections" className="flex min-w-max gap-1">
          {visibleTabs.map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.key;
            return (
              <button
                key={tab.key}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setActiveTab(tab.key)}
                className={cn(
                  "inline-flex items-center gap-1.5 border-b-2 px-3.5 py-2.5 text-xs font-semibold whitespace-nowrap transition-colors sm:text-sm",
                  active
                    ? "border-[#772583] text-[#772583]"
                    : "border-transparent text-muted-foreground hover:text-foreground"
                )}
              >
                <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Active Tab Content */}
      <div>
        {activeTab === "attendees" && (
          <AttendeesTab
            campaign={campaign}
            attendees={attendees}
            permissions={permissions}
          />
        )}
        {activeTab === "sessions" && (
          <SessionsTab
            campaign={campaign}
            sessions={sessions}
            permissions={permissions}
          />
        )}
        {activeTab === "organizers" && (
          <OrganizersTab
            campaign={campaign}
            organizers={organizers}
            permissions={permissions}
          />
        )}
        {activeTab === "statistics" && stats && <StatisticsTab stats={stats} />}
        {activeTab === "settings" && (
          <SettingsTab
            campaign={campaign}
            sessions={sessions}
            permissions={permissions}
            portalOrigin={portalOrigin}
            eventsOrigin={effectiveEventsOrigin}
          />
        )}
        {activeTab === "staff" && (
          <StaffTab
            campaign={campaign}
            staff={staff}
            permissions={permissions}
          />
        )}
      </div>
    </div>
  );
}
