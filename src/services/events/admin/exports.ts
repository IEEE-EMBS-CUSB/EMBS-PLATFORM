import {
  desc,
  eq,
} from "drizzle-orm";
import { db } from "@/db";
import * as schema from "@/db/schema";
import type {
  CustomFieldDefinition,
} from "@/db/schema/events";

import {
  canExportAttendees,
  canViewCampaignAudit,
  canViewCampaignStats,
} from "@/lib/events-permissions";

import {
  buildAttendeesCsv,
  buildAttendeesXlsx,
  type AttendeeExportRow,
} from "@/lib/events-spreadsheets";

import {
  formatDateInCairo,
  formatDisplayDateTime,
} from "@/lib/format";

import {
  resolveCampaignAccess,
} from "../access.service";

import { getAdminCampaignAttendees } from "./attendees";
import { getAdminCampaignSessions } from "./bookings";
import { getAdminCampaignOrganizers } from "./organizers";

// 7. Attendee Export (CSV & XLSX)
// ============================================================================

export async function exportCampaignAttendeesAsPerson(
  personId: string,
  slug: string,
  format: "csv" | "xlsx"
): Promise<
  | { ok: true; contentType: string; filename: string; body: Buffer | string }
  | { ok: false; status: number; error: string }
> {
  const access = await resolveCampaignAccess(personId, { slug });
  if (!access || !canExportAttendees(access.permissions)) {
    return { ok: false, status: 403, error: "Unauthorized to export attendees." };
  }

  const attendees = await getAdminCampaignAttendees(personId, slug);
  if (!attendees) {
    return { ok: false, status: 404, error: "Campaign not found." };
  }

  const customFields = (access.campaign.customFieldsJson ?? []) as CustomFieldDefinition[];
  const definedKeys = new Set(customFields.map((f) => f.key));
  const orphanKeys = new Set<string>();
  for (const a of attendees) {
    for (const [k, v] of Object.entries(a.customAnswers ?? {})) {
      if (definedKeys.has(k)) continue;
      if (v !== null && v !== undefined && v !== "") {
        orphanKeys.add(k);
      }
    }
  }
  const customColumns = [
    ...customFields.map((f) => ({ key: f.key, label: f.label })),
    ...Array.from(orphanKeys)
      .sort()
      .map((key) => ({ key, label: `${key} (Removed)` })),
  ];

  const exportRows: AttendeeExportRow[] = attendees.map((a) => ({
    name: a.name,
    email: a.email,
    phone: a.phone,
    nationalId: a.nationalId ?? "",
    gender: a.isMale ? "Male" : "Female",
    university: a.university,
    faculty: a.faculty,
    major: a.major,
    status: a.isApproved ? "Approved" : "Pending",
    checkedIn: a.isConfirmed ? "Yes" : "No",
    catering: a.isCateringReceived ? "Received" : "Not yet",
    createdAt: formatDisplayDateTime(a.createdAt),
    customAnswers: a.customAnswers,
  }));

  if (format === "csv") {
    const csv = buildAttendeesCsv(exportRows, customColumns);
    return {
      ok: true,
      contentType: "text/csv; charset=utf-8",
      filename: `${access.campaign.slug}-attendees.csv`,
      body: csv,
    };
  }

  const buffer = await buildAttendeesXlsx(
    exportRows,
    customColumns,
    access.campaign.title
  );
  return {
    ok: true,
    contentType:
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    filename: `${access.campaign.slug}-attendees.xlsx`,
    body: buffer,
  };
}

// ============================================================================
// 8. Statistics & Action Accountability Audit Log
// ============================================================================

export async function getCampaignStatisticsAndAudit(
  personId: string,
  slug: string
) {
  const access = await resolveCampaignAccess(personId, { slug });
  if (!access || !canViewCampaignStats(access.permissions)) {
    return null;
  }

  const [attendees, sessions, organizers, auditRows] = await Promise.all([
    getAdminCampaignAttendees(personId, slug),
    getAdminCampaignSessions(personId, slug),
    getAdminCampaignOrganizers(personId, slug),
    db
      .select({
        id: schema.eventAuditLogs.id,
        action: schema.eventAuditLogs.action,
        targetType: schema.eventAuditLogs.targetType,
        targetId: schema.eventAuditLogs.targetId,
        targetLabel: schema.eventAuditLogs.targetLabel,
        metadataJson: schema.eventAuditLogs.metadataJson,
        createdAt: schema.eventAuditLogs.createdAt,
        actorPersonId: schema.eventAuditLogs.actorPersonId,
        actorName: schema.persons.fullName,
      })
      .from(schema.eventAuditLogs)
      .leftJoin(
        schema.persons,
        eq(schema.eventAuditLogs.actorPersonId, schema.persons.id)
      )
      .where(eq(schema.eventAuditLogs.campaignId, access.campaign.id))
      .orderBy(desc(schema.eventAuditLogs.createdAt))
      .limit(250),
  ]);

  const regList = attendees ?? [];
  const sessList = sessions ?? [];
  const orgList = organizers ?? [];

  const totalRegistered = regList.length;
  const approvedCount = regList.filter((r) => r.isApproved).length;
  const pendingCount = totalRegistered - approvedCount;
  const checkedInCount = regList.filter((r) => r.isConfirmed).length;
  const attendeeCateringCount = regList.filter((r) => r.isCateringReceived).length;
  const organizerCateringCount = orgList.filter((o) => o.isCateringReceived).length;

  const rejectedCount = auditRows.filter(
    (a) => a.action === "registration.rejected"
  ).length;

  // Daily registration timeline (Africa/Cairo date keys)
  const byDayMap = new Map<string, number>();
  for (const r of regList) {
    const day = formatDateInCairo(r.createdAt);
    if (!day) continue;
    byDayMap.set(day, (byDayMap.get(day) ?? 0) + 1);
  }
  const registrationsByDay = Array.from(byDayMap.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, count]) => ({ date, count }));

  // Demographics
  const maleCount = regList.filter((r) => r.isMale).length;
  const femaleCount = totalRegistered - maleCount;

  const tally = (values: string[]) => {
    const m = new Map<string, number>();
    for (const v of values) {
      const k = v.trim();
      if (!k) continue;
      m.set(k, (m.get(k) ?? 0) + 1);
    }
    return Array.from(m.entries())
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 10);
  };

  // Staff accountability rollups
  const staffActionsMap = new Map<
    string,
    {
      actorName: string;
      approvals: number;
      rejections: number;
      checkIns: number;
      sessionConfirmations: number;
      cateringActions: number;
      totalActions: number;
    }
  >();

  for (const log of auditRows) {
    const key = log.actorPersonId ?? "system";
    const entry = staffActionsMap.get(key) ?? {
      actorName: log.actorName ?? "System / Auto",
      approvals: 0,
      rejections: 0,
      checkIns: 0,
      sessionConfirmations: 0,
      cateringActions: 0,
      totalActions: 0,
    };
    entry.totalActions += 1;
    if (log.action === "registration.approved" || log.action === "registration.auto_approved") {
      entry.approvals += 1;
    } else if (log.action === "registration.rejected") {
      entry.rejections += 1;
    } else if (log.action === "registration.checked_in") {
      entry.checkIns += 1;
    } else if (log.action === "booking.confirmed") {
      entry.sessionConfirmations += 1;
    } else if (
      log.action === "registration.catering_marked" ||
      log.action === "organizer.catering_marked"
    ) {
      entry.cateringActions += 1;
    }
    staffActionsMap.set(key, entry);
  }

  return {
    funnel: {
      totalRegistered,
      pendingCount,
      approvedCount,
      rejectedCount,
      checkedInCount,
      approvalRate:
        totalRegistered + rejectedCount > 0
          ? Math.round((approvedCount / (totalRegistered + rejectedCount)) * 100)
          : 0,
      showUpRate:
        approvedCount > 0 ? Math.round((checkedInCount / approvedCount) * 100) : 0,
      attendeeCateringCount,
      organizerTotalCount: orgList.length,
      organizerCateringCount,
    },
    registrationsByDay,
    demographics: {
      gender: { male: maleCount, female: femaleCount },
      topUniversities: tally(regList.map((r) => r.university)),
      topFaculties: tally(regList.map((r) => r.faculty)),
      topMajors: tally(regList.map((r) => r.major)),
    },
    sessionsSummary: sessList.map((s) => ({
      id: s.id,
      name: s.name,
      category: s.category,
      capacity: s.bookingLimit,
      booked: s.bookedCount,
      attended: s.attendedCount,
      fillRate:
        s.bookingLimit > 0
          ? Math.round((s.bookedCount / s.bookingLimit) * 100)
          : 0,
      attendanceRate:
        s.bookedCount > 0
          ? Math.round((s.attendedCount / s.bookedCount) * 100)
          : 0,
    })),
    staffAccountability: Array.from(staffActionsMap.values()).sort(
      (a, b) => b.totalActions - a.totalActions
    ),
    canViewAuditLog: canViewCampaignAudit(access.permissions),
    auditLogs: canViewCampaignAudit(access.permissions)
      ? auditRows.map((a) => ({
          id: a.id,
          action: a.action,
          targetType: a.targetType,
          targetId: a.targetId,
          targetLabel: a.targetLabel,
          actorName: a.actorName ?? "System / Auto",
          metadata: a.metadataJson,
          createdAt: a.createdAt.toISOString(),
        }))
      : [],
  };
}
