import type { CampaignStatus, EventStaffRole } from "@/db/schema/events";

export interface EventActorPermissionContext {
  isMasterAdmin: boolean;
  staffRole: EventStaffRole | null;
  campaignStatus: CampaignStatus;
}

function hasAnyEventAccess(ctx: EventActorPermissionContext): boolean {
  return ctx.isMasterAdmin || ctx.staffRole !== null;
}

function isWritable(ctx: EventActorPermissionContext): boolean {
  return ctx.campaignStatus !== "archived";
}

export function canCreateCampaign(isMasterAdmin: boolean): boolean {
  return isMasterAdmin;
}

export function canArchiveCampaign(ctx: EventActorPermissionContext): boolean {
  return ctx.isMasterAdmin;
}

export function canViewCampaign(ctx: EventActorPermissionContext): boolean {
  return hasAnyEventAccess(ctx);
}

export function canManageCampaignSettings(
  ctx: EventActorPermissionContext
): boolean {
  if (!isWritable(ctx)) return false;
  return ctx.isMasterAdmin || ctx.staffRole === "lead";
}

export function canManageCampaignSessions(
  ctx: EventActorPermissionContext
): boolean {
  return canManageCampaignSettings(ctx);
}

export function canApproveRegistrations(
  ctx: EventActorPermissionContext
): boolean {
  if (!isWritable(ctx)) return false;
  return (
    ctx.isMasterAdmin || ctx.staffRole === "lead" || ctx.staffRole === "approver"
  );
}

export function canRejectRegistrations(
  ctx: EventActorPermissionContext
): boolean {
  return canApproveRegistrations(ctx);
}

export function canCancelBookings(ctx: EventActorPermissionContext): boolean {
  return canApproveRegistrations(ctx);
}

export function canExportAttendees(ctx: EventActorPermissionContext): boolean {
  return (
    ctx.isMasterAdmin || ctx.staffRole === "lead" || ctx.staffRole === "approver"
  );
}

export function canCheckInAttendees(ctx: EventActorPermissionContext): boolean {
  if (!isWritable(ctx)) return false;
  return hasAnyEventAccess(ctx);
}

export function canManageCatering(ctx: EventActorPermissionContext): boolean {
  if (!isWritable(ctx)) return false;
  return hasAnyEventAccess(ctx);
}

export function canManageOrganizers(ctx: EventActorPermissionContext): boolean {
  if (!isWritable(ctx)) return false;
  return ctx.isMasterAdmin || ctx.staffRole === "lead";
}

export function canViewCampaignStats(ctx: EventActorPermissionContext): boolean {
  return (
    ctx.isMasterAdmin || ctx.staffRole === "lead" || ctx.staffRole === "approver"
  );
}

export function canViewCampaignAudit(ctx: EventActorPermissionContext): boolean {
  return ctx.isMasterAdmin || ctx.staffRole === "lead";
}

/**
 * Staff delegation hierarchy:
 * - `master_admin`: can assign/update/remove `lead`, `approver`, and `checkin`.
 * - `lead`: can assign/update/remove `approver` and `checkin` only (never `lead`).
 * - Archived campaigns are strictly read-only.
 */
export function canAssignEventStaffRole(
  ctx: EventActorPermissionContext,
  targetRole: EventStaffRole
): boolean {
  if (!isWritable(ctx)) return false;
  if (ctx.isMasterAdmin) return true;
  if (ctx.staffRole === "lead") {
    return targetRole === "approver" || targetRole === "checkin";
  }
  return false;
}
