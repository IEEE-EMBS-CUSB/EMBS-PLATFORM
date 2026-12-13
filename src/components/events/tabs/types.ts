import type {
  CampaignBrandingConfig,
  CampaignStatus,
  CustomAnswersMap,
  CustomFieldDefinition,
  EventStaffRole,
  FieldVerificationsMap,
} from "@/db/schema/events";
import type { SessionSlotInfo } from "@/lib/events-slots";

export interface AdminCampaignSlugAlias {
  id: string;
  slug: string;
}

export interface AdminCampaignViewData {
  id: string;
  slug: string;
  aliases?: AdminCampaignSlugAlias[];
  title: string;
  description: string | null;
  locationName: string | null;
  locationUrl: string | null;
  status: CampaignStatus;
  startsAt: string | null;
  endsAt: string | null;
  registrationDeadline: string | null;
  isRegistrationOpen: boolean;
  isBookingOpen: boolean;
  maxRegistrations: number | null;
  maxSessionsPerAttendee: number | null;
  requiresNationalId: boolean;
  requiresUniversity: boolean;
  requiresFaculty: boolean;
  requiresMajor: boolean;
  requiresPayment: boolean;
  requiresApproval: boolean;
  hasSessions: boolean;
  hasCatering: boolean;
  brandingJson: CampaignBrandingConfig;
  customFieldsJson: CustomFieldDefinition[];
}

export interface AdminAttendeeRow {
  id: string;
  name: string;
  email: string;
  phone: string;
  nationalId: string | null;
  isMale: boolean;
  university: string;
  faculty: string;
  major: string;
  nationalIdImg: string | null;
  paymentImg: string | null;
  customAnswers: CustomAnswersMap;
  fieldVerifications: FieldVerificationsMap;
  isApproved: boolean;
  approvedAt: string | null;
  ticketPath?: string | null;
  ticketUrl?: string | null;
  isConfirmed: boolean;
  confirmedAt: string | null;
  isCateringReceived: boolean;
  cateringReceivedAt: string | null;
  lastEmailStatus: "sent" | "skipped_testing" | "failed" | null;
  lastEmailAt: string | null;
  lastEmailError: string | null;
  createdAt: string;
}

export interface AdminSessionRow {
  id: string;
  name: string;
  category: string;
  date: string;
  durationMinutes: number;
  description: string | null;
  location: string | null;
  instructorName: string | null;
  bookingLimit: number;
  slotDurationMinutes: number;
  parallelCapacity: number;
  isShown: boolean;
  bookedCount: number;
  remainingSlots: number;
  attendedCount: number;
  slots?: SessionSlotInfo[];
  bookings: Array<{
    bookingId: string;
    registrationId: string;
    name: string;
    phone: string;
    email: string;
    slotStart: string | null;
    confirmedAt: string | null;
  }>;
}

export interface AdminOrganizerRow {
  id: string;
  personId: string | null;
  name: string;
  position: string;
  nationalId: string | null;
  university: string;
  major: string;
  isCateringReceived: boolean;
  cateringReceivedAt: string | null;
  createdAt: string;
}

export interface AdminStaffRow {
  id: string;
  personId: string;
  role: EventStaffRole;
  createdAt: string;
  fullName: string;
  email: string;
  phoneNumber: string | null;
}

export interface AdminStatsData {
  funnel: {
    totalRegistered: number;
    pendingCount: number;
    approvedCount: number;
    rejectedCount: number;
    checkedInCount: number;
    approvalRate: number;
    showUpRate: number;
    attendeeCateringCount: number;
    organizerTotalCount: number;
    organizerCateringCount: number;
  };
  registrationsByDay: Array<{ date: string; count: number }>;
  demographics: {
    gender: { male: number; female: number };
    topUniversities: Array<{ name: string; count: number }>;
    topFaculties: Array<{ name: string; count: number }>;
    topMajors: Array<{ name: string; count: number }>;
  };
  sessionsSummary: Array<{
    id: string;
    name: string;
    category: string;
    capacity: number;
    booked: number;
    attended: number;
    fillRate: number;
    attendanceRate: number;
  }>;
  staffAccountability: Array<{
    actorName: string;
    approvals: number;
    rejections: number;
    checkIns: number;
    sessionConfirmations: number;
    cateringActions: number;
    totalActions: number;
  }>;
  canViewAuditLog: boolean;
  auditLogs: Array<{
    id: string;
    action: string;
    targetType: string;
    targetId: string;
    targetLabel: string | null;
    actorName: string;
    metadata: Record<string, unknown>;
    createdAt: string;
  }>;
}

export interface AdminPermissionsFlags {
  isMasterAdmin: boolean;
  staffRole: EventStaffRole | null;
  canManageSettings: boolean;
  canApprove: boolean;
  canCancelBookings: boolean;
  canCheckIn: boolean;
  canManageCatering: boolean;
  canManageOrganizers: boolean;
  canExport: boolean;
  canViewStats: boolean;
  canViewAudit: boolean;
  canAssignLead: boolean;
  canAssignStaff: boolean;
  canArchive: boolean;
}
