import { describe, expect, it } from "vitest";
import {
  canApproveRegistrations,
  canArchiveCampaign,
  canAssignEventStaffRole,
  canCancelBookings,
  canCheckInAttendees,
  canCreateCampaign,
  canManageCampaignSettings,
  canManageCatering,
  canManageOrganizers,
  canViewCampaignAudit,
  canViewCampaignStats,
  type EventActorPermissionContext,
} from "@/lib/events-permissions";

describe("events-permissions", () => {
  const master: EventActorPermissionContext = {
    isMasterAdmin: true,
    staffRole: null,
    campaignStatus: "published",
  };
  const lead: EventActorPermissionContext = {
    isMasterAdmin: false,
    staffRole: "lead",
    campaignStatus: "published",
  };
  const approver: EventActorPermissionContext = {
    isMasterAdmin: false,
    staffRole: "approver",
    campaignStatus: "published",
  };
  const checkin: EventActorPermissionContext = {
    isMasterAdmin: false,
    staffRole: "checkin",
    campaignStatus: "published",
  };
  const outsider: EventActorPermissionContext = {
    isMasterAdmin: false,
    staffRole: null,
    campaignStatus: "published",
  };

  it("restricts campaign creation and archiving to master_admin", () => {
    expect(canCreateCampaign(true)).toBe(true);
    expect(canCreateCampaign(false)).toBe(false);
    expect(canArchiveCampaign(master)).toBe(true);
    expect(canArchiveCampaign(lead)).toBe(false);
    expect(canArchiveCampaign(approver)).toBe(false);
  });

  it("enforces role matrix across settings, approvals, check-in, catering, organizers, stats, and audit", () => {
    expect(canManageCampaignSettings(master)).toBe(true);
    expect(canManageCampaignSettings(lead)).toBe(true);
    expect(canManageCampaignSettings(approver)).toBe(false);
    expect(canManageCampaignSettings(checkin)).toBe(false);

    expect(canApproveRegistrations(master)).toBe(true);
    expect(canApproveRegistrations(lead)).toBe(true);
    expect(canApproveRegistrations(approver)).toBe(true);
    expect(canApproveRegistrations(checkin)).toBe(false);

    expect(canCancelBookings(approver)).toBe(true);
    expect(canCancelBookings(checkin)).toBe(false);

    expect(canCheckInAttendees(checkin)).toBe(true);
    expect(canCheckInAttendees(outsider)).toBe(false);

    expect(canManageCatering(checkin)).toBe(true);
    expect(canManageCatering(outsider)).toBe(false);

    expect(canManageOrganizers(lead)).toBe(true);
    expect(canManageOrganizers(approver)).toBe(false);

    expect(canViewCampaignStats(approver)).toBe(true);
    expect(canViewCampaignStats(checkin)).toBe(false);

    expect(canViewCampaignAudit(lead)).toBe(true);
    expect(canViewCampaignAudit(approver)).toBe(false);
  });

  it("enforces staff delegation hierarchy (only master_admin manages leads; leads manage approver/checkin)", () => {
    expect(canAssignEventStaffRole(master, "lead")).toBe(true);
    expect(canAssignEventStaffRole(master, "approver")).toBe(true);
    expect(canAssignEventStaffRole(lead, "lead")).toBe(false);
    expect(canAssignEventStaffRole(lead, "approver")).toBe(true);
    expect(canAssignEventStaffRole(lead, "checkin")).toBe(true);
    expect(canAssignEventStaffRole(approver, "checkin")).toBe(false);
  });

  it("makes archived campaigns strictly read-only for operational mutations (only master_admin can unarchive)", () => {
    const archivedLead: EventActorPermissionContext = {
      ...lead,
      campaignStatus: "archived",
    };
    const archivedMaster: EventActorPermissionContext = {
      ...master,
      campaignStatus: "archived",
    };

    expect(canManageCampaignSettings(archivedLead)).toBe(false);
    expect(canApproveRegistrations(archivedLead)).toBe(false);
    expect(canCheckInAttendees(archivedLead)).toBe(false);
    expect(canManageCatering(archivedLead)).toBe(false);
    expect(canAssignEventStaffRole(archivedLead, "checkin")).toBe(false);

    expect(canManageCampaignSettings(archivedMaster)).toBe(false);
    expect(canApproveRegistrations(archivedMaster)).toBe(false);
    expect(canArchiveCampaign(archivedMaster)).toBe(true);
    expect(canViewCampaignStats(archivedLead)).toBe(true);
    expect(canViewCampaignAudit(archivedLead)).toBe(true);
  });
});
