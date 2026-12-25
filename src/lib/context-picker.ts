import type { MembershipRole } from "@/lib/auth-helpers";
import type { OperationalAudience } from "@/db/schema";

export type ContextPickerViewMode = "manage" | "personal";
export type ActivePortalKind = "hr" | "member" | "attendee";

export interface ContextPickerTrackedCommittee {
  id: string;
  name: string;
  audience?: OperationalAudience;
}

export interface ContextPickerOption {
  membershipId: string;
  role: MembershipRole;
  committeeName: string | null;
  trackedCommitteeId?: string | null;
  trackedCommitteeName?: string | null;
  trackedAudience?: OperationalAudience | null;
  trackedCommittees?: readonly ContextPickerTrackedCommittee[];
  instructedCommitteeId?: string | null;
  instructedCommittees?: readonly { id: string; name: string }[];
  managedTrackName?: string | null;
}

export interface ContextPickerViewItem {
  key: string;
  membershipId: string;
  viewMode: ContextPickerViewMode;
  trackedCommitteeId?: string | null;
  trackedAudience?: OperationalAudience | null;
  instructedCommitteeId?: string | null;
  label: string;
  href: "/hr" | "/member" | "/attendee";
  isActive: boolean;
}

export interface ContextPickerGroup {
  key: string;
  membershipId: string;
  heading: string;
  role: MembershipRole;
  views: ContextPickerViewItem[];
}

export interface ContextPickerModel {
  groups: ContextPickerGroup[];
  activeHeading: string;
  activeViewLabel: string | null;
  activeTriggerLabel: string;
  isInteractive: boolean;
  totalOptions: number;
}

function formatRoleHeading(ctx: ContextPickerOption): string {
  switch (ctx.role) {
    case "committee_head":
      return ctx.committeeName ? `${ctx.committeeName} · Head` : "Head";
    case "hr_member":
      if (
        !ctx.committeeName ||
        ctx.committeeName.toLowerCase() === "human resources"
      ) {
        return "HR · Member";
      }
      return `${ctx.committeeName} · HR`;
    case "member":
      return ctx.committeeName ? `${ctx.committeeName} · Member` : "Member";
    case "attendee":
      return ctx.committeeName ? `${ctx.committeeName} · Attendee` : "Attendee";
    case "master_admin":
      return "Master Admin";
    case "director":
      return ctx.managedTrackName
        ? `${ctx.managedTrackName} · Director`
        : "Director";
    case "hr_admin":
      return "HR · Admin";
    default:
      return "Member";
  }
}

function buildGroupsForContext(
  ctx: ContextPickerOption,
  isActiveMembership: boolean,
  activePortal: ActivePortalKind,
  activeTrackedCommitteeId?: string | null,
  activeTrackedAudience?: OperationalAudience | null,
  activeInstructedCommitteeId?: string | null
): ContextPickerGroup[] {
  if (ctx.role === "hr_member") {
    const trackedList: Array<{
      id: string;
      name: string;
      audience: OperationalAudience;
    }> =
      ctx.trackedCommittees && ctx.trackedCommittees.length > 0
        ? ctx.trackedCommittees.map((tc) => ({
            id: tc.id,
            name: tc.name,
            audience: tc.audience ?? "members",
          }))
        : ctx.trackedCommitteeName
          ? [
              {
                id: ctx.trackedCommitteeId ?? "__single__",
                name: ctx.trackedCommitteeName,
                audience: ctx.trackedAudience ?? "members",
              },
            ]
          : [];

    const personalView: ContextPickerViewItem = {
      key: `${ctx.membershipId}:personal`,
      membershipId: ctx.membershipId,
      viewMode: "personal",
      trackedCommitteeId: null,
      trackedAudience: null,
      label: "My work",
      href: "/member",
      isActive: isActiveMembership && activePortal === "member",
    };

    if (trackedList.length === 0) {
      return [
        {
          key: ctx.membershipId,
          membershipId: ctx.membershipId,
          heading: formatRoleHeading(ctx),
          role: ctx.role,
          views: [
            personalView,
            {
              key: `${ctx.membershipId}:manage`,
              membershipId: ctx.membershipId,
              viewMode: "manage",
              trackedCommitteeId: null,
              trackedAudience: "members",
              label: "HR duties",
              href: "/hr",
              isActive: isActiveMembership && activePortal === "hr",
            },
          ],
        },
      ];
    }

    const effectiveActiveAudience: OperationalAudience =
      activeTrackedAudience ?? ctx.trackedAudience ?? "members";
    const matchedActive = trackedList.find(
      (c) =>
        c.id === activeTrackedCommitteeId &&
        c.audience === effectiveActiveAudience
    );
    const resolvedActive =
      matchedActive ??
      trackedList.find((c) => c.id === activeTrackedCommitteeId) ??
      trackedList[0];

    const byCommittee = new Map<
      string,
      { id: string; name: string; audiences: OperationalAudience[] }
    >();
    for (const tc of trackedList) {
      const existing = byCommittee.get(tc.id);
      if (existing) {
        if (!existing.audiences.includes(tc.audience)) {
          existing.audiences.push(tc.audience);
        }
      } else {
        byCommittee.set(tc.id, {
          id: tc.id,
          name: tc.name,
          audiences: [tc.audience],
        });
      }
    }

    const trackedGroups: ContextPickerGroup[] = Array.from(
      byCommittee.values()
    ).map((comm) => {
      const orderedAudiences = [...comm.audiences].sort((a, b) =>
        a === b ? 0 : a === "members" ? -1 : 1
      );
      return {
        key: `${ctx.membershipId}:hr:${comm.id}`,
        membershipId: ctx.membershipId,
        heading: `HR · ${comm.name}`,
        role: ctx.role,
        views: orderedAudiences.map((aud) => ({
          key:
            comm.id === "__single__"
              ? `${ctx.membershipId}:manage:${aud}`
              : `${ctx.membershipId}:manage:${comm.id}:${aud}`,
          membershipId: ctx.membershipId,
          viewMode: "manage" as const,
          trackedCommitteeId: comm.id === "__single__" ? null : comm.id,
          trackedAudience: aud,
          label: aud === "attendees" ? "Track attendees" : "Track members",
          href: "/hr" as const,
          isActive:
            isActiveMembership &&
            activePortal === "hr" &&
            comm.id === resolvedActive.id &&
            aud === resolvedActive.audience,
        })),
      };
    });

    return [
      {
        key: `${ctx.membershipId}:personal`,
        membershipId: ctx.membershipId,
        heading: formatRoleHeading(ctx),
        role: ctx.role,
        views: [personalView],
      },
      ...trackedGroups,
    ];
  }

  return [
    {
      key: ctx.membershipId,
      membershipId: ctx.membershipId,
      heading: formatRoleHeading(ctx),
      role: ctx.role,
      views: buildViewsForContext(
        ctx,
        isActiveMembership,
        activePortal,
        activeTrackedCommitteeId,
        activeTrackedAudience,
        activeInstructedCommitteeId
      ),
    },
  ];
}

function buildViewsForContext(
  ctx: ContextPickerOption,
  isActiveMembership: boolean,
  activePortal: ActivePortalKind,
  activeTrackedCommitteeId?: string | null,
  activeTrackedAudience?: OperationalAudience | null,
  activeInstructedCommitteeId?: string | null
): ContextPickerViewItem[] {
  switch (ctx.role) {
    case "committee_head":
      return [
        {
          key: `${ctx.membershipId}:personal`,
          membershipId: ctx.membershipId,
          viewMode: "personal",
          label: "My work",
          href: "/member",
          isActive: isActiveMembership && activePortal === "member",
        },
        {
          key: `${ctx.membershipId}:manage`,
          membershipId: ctx.membershipId,
          viewMode: "manage",
          label: "Manage committee",
          href: "/hr",
          isActive: isActiveMembership && activePortal === "hr",
        },
      ];
    case "member": {
      const personalView: ContextPickerViewItem = {
        key: `${ctx.membershipId}:personal`,
        membershipId: ctx.membershipId,
        viewMode: "personal",
        instructedCommitteeId: null,
        label: "My work",
        href: "/member",
        isActive: isActiveMembership && activePortal === "member",
      };

      const instructed = ctx.instructedCommittees ?? [];
      if (instructed.length === 0) {
        return [personalView];
      }

      const resolvedInstructedId =
        activeInstructedCommitteeId &&
        instructed.some((ic) => ic.id === activeInstructedCommitteeId)
          ? activeInstructedCommitteeId
          : instructed[0].id;

      return [
        personalView,
        ...instructed.map((ic) => ({
          key: `${ctx.membershipId}:instruct:${ic.id}`,
          membershipId: ctx.membershipId,
          viewMode: "manage" as const,
          instructedCommitteeId: ic.id,
          trackedAudience: "attendees" as const,
          label: "Instruct workshop",
          href: "/hr" as const,
          isActive:
            isActiveMembership &&
            activePortal === "hr" &&
            ic.id === resolvedInstructedId,
        })),
      ];
    }
    case "attendee":
      return [
        {
          key: `${ctx.membershipId}:personal`,
          membershipId: ctx.membershipId,
          viewMode: "personal",
          label: "Attendee",
          href: "/attendee",
          isActive: isActiveMembership && activePortal === "attendee",
        },
      ];
    case "master_admin":
      return [
        {
          key: `${ctx.membershipId}:manage`,
          membershipId: ctx.membershipId,
          viewMode: "manage",
          label: "Admin console",
          href: "/hr",
          isActive: isActiveMembership && activePortal === "hr",
        },
      ];
    case "director":
      return [
        {
          key: `${ctx.membershipId}:manage`,
          membershipId: ctx.membershipId,
          viewMode: "manage",
          label: ctx.managedTrackName ? "Manage track" : "Chapter console",
          href: "/hr",
          isActive: isActiveMembership && activePortal === "hr",
        },
      ];
    case "hr_admin":
      return [
        {
          key: `${ctx.membershipId}:manage`,
          membershipId: ctx.membershipId,
          viewMode: "manage",
          label: "HR console",
          href: "/hr",
          isActive: isActiveMembership && activePortal === "hr",
        },
      ];
    default:
      return [];
  }
}

/**
 * Pure presentation model for the multi-role Context Switcher (Spec §5).
 * - Never labels a Head's personal view "Member".
 * - Marks single-context users (<= 1 view across all memberships) non-interactive.
 */
export function buildContextPickerModel(input: {
  contexts: readonly ContextPickerOption[];
  activeMembershipId?: string | null;
  activeTrackedCommitteeId?: string | null;
  activeTrackedAudience?: OperationalAudience | null;
  activeInstructedCommitteeId?: string | null;
  activePortal: ActivePortalKind;
  fallbackLabel?: string;
}): ContextPickerModel {
  const {
    contexts,
    activeMembershipId,
    activeTrackedCommitteeId,
    activeTrackedAudience,
    activeInstructedCommitteeId,
    activePortal,
    fallbackLabel = "",
  } = input;

  if (contexts.length === 0) {
    return {
      groups: [],
      activeHeading: fallbackLabel,
      activeViewLabel: null,
      activeTriggerLabel: fallbackLabel,
      isInteractive: false,
      totalOptions: 0,
    };
  }

  const resolvedActiveId = activeMembershipId ?? contexts[0].membershipId;

  const groups: ContextPickerGroup[] = contexts.flatMap((ctx) => {
    const isActiveMembership = ctx.membershipId === resolvedActiveId;
    return buildGroupsForContext(
      ctx,
      isActiveMembership,
      activePortal,
      isActiveMembership ? activeTrackedCommitteeId : null,
      isActiveMembership ? activeTrackedAudience : null,
      isActiveMembership ? activeInstructedCommitteeId : null
    );
  });

  const totalOptions = groups.reduce((acc, g) => acc + g.views.length, 0);
  const isInteractive = totalOptions > 1;

  if (!isInteractive) {
    const singleHeading = groups[0]?.heading ?? fallbackLabel;
    return {
      groups,
      activeHeading: singleHeading,
      activeViewLabel: null,
      activeTriggerLabel: singleHeading,
      isInteractive: false,
      totalOptions,
    };
  }

  const formatTriggerLabel = (
    group: ContextPickerGroup,
    view?: ContextPickerViewItem
  ): string => {
    if (!view || group.role === "attendee") {
      return group.heading;
    }
    return `${group.heading} · ${view.label}`;
  };

  for (const group of groups) {
    const activeView = group.views.find((v) => v.isActive);
    if (activeView) {
      return {
        groups,
        activeHeading: group.heading,
        activeViewLabel: activeView.label,
        activeTriggerLabel: formatTriggerLabel(group, activeView),
        isInteractive: true,
        totalOptions,
      };
    }
  }

  const fallbackGroup =
    groups.find((g) => g.membershipId === resolvedActiveId) ?? groups[0];
  const fallbackView = fallbackGroup.views[0];
  return {
    groups,
    activeHeading: fallbackGroup.heading,
    activeViewLabel: fallbackView?.label ?? null,
    activeTriggerLabel: formatTriggerLabel(fallbackGroup, fallbackView),
    isInteractive: true,
    totalOptions,
  };
}
