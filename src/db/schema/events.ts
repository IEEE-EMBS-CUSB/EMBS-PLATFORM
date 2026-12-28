import { relations, sql } from "drizzle-orm";
import {
  boolean,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { committees, persons, rosterMemberships, seasons } from "../schema";

// ============================================================================
// Types for JSONB Configs & Verification Maps
// ============================================================================

export type CampaignStatus = "draft" | "published" | "archived";
export type EventStaffRole = "lead" | "approver" | "checkin";

export type CustomFieldType =
  | "text"
  | "textarea"
  | "select"
  | "checkbox"
  | "image"
  | "pdf";

export type CustomFieldValidator =
  | "url"
  | "email"
  | "eg_phone"
  | "eg_national_id"
  | "numeric"
  | "regex";

export interface CustomFieldDefinition {
  key: string;
  label: string;
  type: CustomFieldType;
  options?: string[];
  required?: boolean;
  validator?: CustomFieldValidator;
  pattern?: string;
  requiresReview?: boolean;
  helpText?: string;
}

export interface CampaignFeesConfig {
  amount: number;
  currency: string;
  vodafoneCash?: string;
  instaPay?: string;
  telda?: string;
  instructions?: string;
}

export interface CampaignBrandingConfig {
  headerImageUrl?: string;
  originalHeaderImageUrl?: string;
  headerImageWidth?: number;
  headerImageHeight?: number;
  headerImageLayout?: "auto" | "poster" | "wide";
  logoUrl?: string;
  originalLogoUrl?: string;
  accentColor?: string;
  websiteUrl?: string;
  fees?: CampaignFeesConfig;
  categoryBookingCaps?: Record<string, number>;
}

export interface FieldVerificationEntry {
  verified: boolean;
  by: string;
  byName?: string;
  at: string;
}

export type FieldVerificationsMap = Record<string, FieldVerificationEntry>;
export type CustomAnswersMap = Record<string, string | boolean | null>;

export type EventAuditAction =
  | "campaign.created"
  | "campaign.updated"
  | "campaign.status_changed"
  | "campaign.cloned"
  | "campaign.slug_renamed"
  | "campaign.slug_alias_added"
  | "campaign.slug_alias_removed"
  | "campaign.slug_alias_moved"
  | "registration.approved"
  | "registration.auto_approved"
  | "registration.rejected"
  | "registration.qr_resent"
  | "registration.field_verified"
  | "registration.checked_in"
  | "registration.checkin_reset"
  | "registration.catering_marked"
  | "registration.catering_reset"
  | "booking.confirmed"
  | "booking.checkin_reset"
  | "booking.cancelled"
  | "session.created"
  | "session.updated"
  | "session.deleted"
  | "organizer.added"
  | "organizer.imported"
  | "organizer.deleted"
  | "organizer.catering_marked"
  | "organizer.catering_reset"
  | "staff.assigned"
  | "staff.role_updated"
  | "staff.removed";

export type EventAuditTargetType =
  | "campaign"
  | "registration"
  | "booking"
  | "session"
  | "organizer"
  | "staff";

// ============================================================================
// Enums
// ============================================================================

export const campaignStatusEnum = pgEnum("campaign_status", [
  "draft",
  "published",
  "archived",
]);

export const eventStaffRoleEnum = pgEnum("event_staff_role", [
  "lead",
  "approver",
  "checkin",
]);

// ============================================================================
// 1. Campaigns (Top-Level Event)
// ============================================================================

export const campaigns = pgTable(
  "campaigns",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    seasonId: uuid("season_id").references(() => seasons.id, {
      onDelete: "set null",
    }),
    targetCommitteeId: uuid("target_committee_id").references(
      () => committees.id,
      { onDelete: "set null" }
    ),
    clonedFromCampaignId: uuid("cloned_from_campaign_id"),
    slug: text("slug").notNull(),
    title: text("title").notNull(),
    description: text("description"),
    locationName: text("location_name"),
    locationUrl: text("location_url"),
    status: campaignStatusEnum("status").notNull().default("draft"),
    startsAt: timestamp("starts_at", { withTimezone: true, mode: "date" }),
    endsAt: timestamp("ends_at", { withTimezone: true, mode: "date" }),
    registrationDeadline: timestamp("registration_deadline", {
      withTimezone: true,
      mode: "date",
    }),
    isRegistrationOpen: boolean("is_registration_open").notNull().default(false),
    isBookingOpen: boolean("is_booking_open").notNull().default(false),
    maxRegistrations: integer("max_registrations"),
    maxSessionsPerAttendee: integer("max_sessions_per_attendee"),
    // Feature toggles
    requiresNationalId: boolean("requires_national_id").notNull().default(true),
    requiresUniversity: boolean("requires_university").notNull().default(true),
    requiresFaculty: boolean("requires_faculty").notNull().default(true),
    requiresMajor: boolean("requires_major").notNull().default(true),
    requiresPayment: boolean("requires_payment").notNull().default(false),
    requiresApproval: boolean("requires_approval").notNull().default(true),
    hasSessions: boolean("has_sessions").notNull().default(true),
    hasCatering: boolean("has_catering").notNull().default(false),
    // JSONB configuration
    brandingJson: jsonb("branding_json")
      .$type<CampaignBrandingConfig>()
      .notNull()
      .default({}),
    customFieldsJson: jsonb("custom_fields_json")
      .$type<CustomFieldDefinition[]>()
      .notNull()
      .default([]),
    // Accountability
    createdBy: uuid("created_by").references(() => persons.id, {
      onDelete: "set null",
    }),
    updatedBy: uuid("updated_by").references(() => persons.id, {
      onDelete: "set null",
    }),
    archivedAt: timestamp("archived_at", { withTimezone: true, mode: "date" }),
    archivedBy: uuid("archived_by").references(() => persons.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("campaigns_slug_idx").on(table.slug),
    index("campaigns_season_id_idx").on(table.seasonId),
    index("campaigns_status_idx").on(table.status),
  ]
);

// ============================================================================
// 1b. Campaign Slug Aliases (Multiple Movable Slugs per Campaign)
// ============================================================================

export const campaignSlugAliases = pgTable(
  "campaign_slug_aliases",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    campaignId: uuid("campaign_id")
      .notNull()
      .references(() => campaigns.id, { onDelete: "cascade" }),
    slug: text("slug").notNull(),
    createdBy: uuid("created_by").references(() => persons.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("campaign_slug_aliases_slug_uniq").on(table.slug),
    index("campaign_slug_aliases_campaign_id_idx").on(table.campaignId),
  ]
);

// ============================================================================
// 2. Campaign Sessions (Unified Workshops / Slot-Based Sessions)
// ============================================================================

export const campaignSessions = pgTable(
  "campaign_sessions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    campaignId: uuid("campaign_id")
      .notNull()
      .references(() => campaigns.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    category: text("category").notNull().default("Workshop"),
    date: timestamp("date", { withTimezone: true, mode: "date" }).notNull(),
    durationMinutes: integer("duration_minutes").notNull().default(0),
    description: text("description"),
    location: text("location"),
    instructorName: text("instructor_name"),
    bookingLimit: integer("booking_limit").notNull().default(0),
    // 0 = plain capacity session; > 0 (e.g., 15) = time-slot grid session
    slotDurationMinutes: integer("slot_duration_minutes").notNull().default(0),
    parallelCapacity: integer("parallel_capacity").notNull().default(1),
    isShown: boolean("is_shown").notNull().default(true),
    createdBy: uuid("created_by").references(() => persons.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("campaign_sessions_campaign_id_idx").on(table.campaignId),
    index("campaign_sessions_category_idx").on(table.campaignId, table.category),
  ]
);

// ============================================================================
// 3. Shared Lookup Tables: Universities & Faculties
// ============================================================================

export const universities = pgTable(
  "universities",
  {
    id: serial("id").primaryKey(),
    name: text("name").notNull(),
  },
  (table) => [uniqueIndex("universities_name_idx").on(table.name)]
);

export const faculties = pgTable(
  "faculties",
  {
    id: serial("id").primaryKey(),
    name: text("name").notNull(),
  },
  (table) => [uniqueIndex("faculties_name_idx").on(table.name)]
);

// ============================================================================
// 4. Event Registrations (Public Attendees — Isolated from `persons`)
// ============================================================================

export const eventRegistrations = pgTable(
  "event_registrations",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    campaignId: uuid("campaign_id")
      .notNull()
      .references(() => campaigns.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    email: text("email").notNull(),
    phone: text("phone").notNull(),
    nationalId: text("national_id"),
    // Mandatory core + toggleable academic attendee fields
    isMale: boolean("is_male").notNull(),
    universityId: integer("university_id").references(() => universities.id, {
      onDelete: "restrict",
    }),
    facultyId: integer("faculty_id").references(() => faculties.id, {
      onDelete: "restrict",
    }),
    otherUniversityName: text("other_university_name"),
    otherFacultyName: text("other_faculty_name"),
    major: text("major"),
    // Uploaded documents (Cloudinary URLs)
    nationalIdImg: text("national_id_img"),
    paymentImg: text("payment_img"),
    // Custom field answers and review verification stamps
    customAnswersJson: jsonb("custom_answers_json")
      .$type<CustomAnswersMap>()
      .notNull()
      .default({}),
    fieldVerificationsJson: jsonb("field_verifications_json")
      .$type<FieldVerificationsMap>()
      .notNull()
      .default({}),
    // Lifecycle timestamps & actor accountability
    approvedAt: timestamp("approved_at", { withTimezone: true, mode: "date" }),
    approvedBy: uuid("approved_by").references(() => persons.id, {
      onDelete: "set null",
    }),
    confirmedAt: timestamp("confirmed_at", { withTimezone: true, mode: "date" }),
    confirmedBy: uuid("confirmed_by").references(() => persons.id, {
      onDelete: "set null",
    }),
    cateringReceivedAt: timestamp("catering_received_at", {
      withTimezone: true,
      mode: "date",
    }),
    cateringReceivedBy: uuid("catering_received_by").references(
      () => persons.id,
      { onDelete: "set null" }
    ),
    // Email delivery tracking (replaces blind resend button)
    lastEmailStatus: text("last_email_status"), // "sent" | "skipped_testing" | "failed"
    lastEmailAt: timestamp("last_email_at", { withTimezone: true, mode: "date" }),
    lastEmailError: text("last_email_error"),
    enrolledMembershipId: uuid("enrolled_membership_id").references(
      () => rosterMemberships.id,
      { onDelete: "set null" }
    ),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("event_registrations_campaign_id_idx").on(table.campaignId),
    index("event_registrations_enrolled_membership_id_idx").on(
      table.enrolledMembershipId
    ),
    index("event_registrations_created_at_idx").on(
      table.campaignId,
      table.createdAt
    ),
    uniqueIndex("event_registrations_campaign_national_id_uniq")
      .on(table.campaignId, table.nationalId)
      .where(sql`${table.nationalId} IS NOT NULL`),
    uniqueIndex("event_registrations_campaign_email_uniq").on(
      table.campaignId,
      sql`lower(${table.email})`
    ),
  ]
);

// ============================================================================
// 5. Event Bookings
// ============================================================================

export const eventBookings = pgTable(
  "event_bookings",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    registrationId: uuid("registration_id")
      .notNull()
      .references(() => eventRegistrations.id, { onDelete: "cascade" }),
    sessionId: uuid("session_id")
      .notNull()
      .references(() => campaignSessions.id, { onDelete: "cascade" }),
    slotStart: timestamp("slot_start", { withTimezone: true, mode: "date" }),
    confirmedAt: timestamp("confirmed_at", { withTimezone: true, mode: "date" }),
    confirmedBy: uuid("confirmed_by").references(() => persons.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("event_bookings_registration_session_uniq").on(
      table.registrationId,
      table.sessionId
    ),
    index("event_bookings_session_id_idx").on(table.sessionId),
    index("event_bookings_session_slot_idx").on(table.sessionId, table.slotStart),
    index("event_bookings_registration_id_idx").on(table.registrationId),
  ]
);

// ============================================================================
// 6. Event Staff (Workspace Delegation Keyed to `persons.id`)
// ============================================================================

export const eventStaff = pgTable(
  "event_staff",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    campaignId: uuid("campaign_id")
      .notNull()
      .references(() => campaigns.id, { onDelete: "cascade" }),
    personId: uuid("person_id")
      .notNull()
      .references(() => persons.id, { onDelete: "cascade" }),
    role: eventStaffRoleEnum("role").notNull(),
    assignedBy: uuid("assigned_by").references(() => persons.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("event_staff_campaign_person_uniq").on(
      table.campaignId,
      table.personId
    ),
    index("event_staff_person_id_idx").on(table.personId),
    index("event_staff_campaign_id_idx").on(table.campaignId),
  ]
);

// ============================================================================
// 7. Event Organizers (On-Site Catering List — Nullable `person_id`)
// ============================================================================

export const eventOrganizers = pgTable(
  "event_organizers",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    campaignId: uuid("campaign_id")
      .notNull()
      .references(() => campaigns.id, { onDelete: "cascade" }),
    personId: uuid("person_id").references(() => persons.id, {
      onDelete: "set null",
    }),
    name: text("name").notNull(),
    position: text("position").notNull().default("Member"),
    nationalId: text("national_id"),
    university: text("university").notNull().default(""),
    major: text("major").notNull().default(""),
    cateringReceivedAt: timestamp("catering_received_at", {
      withTimezone: true,
      mode: "date",
    }),
    cateringReceivedBy: uuid("catering_received_by").references(
      () => persons.id,
      { onDelete: "set null" }
    ),
    createdBy: uuid("created_by").references(() => persons.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("event_organizers_campaign_id_idx").on(table.campaignId),
    index("event_organizers_person_id_idx").on(table.personId),
  ]
);

// ============================================================================
// 8. Event Audit Logs (Append-Only Accountability & Trackability Ledger)
// ============================================================================

export const eventAuditLogs = pgTable(
  "event_audit_logs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    campaignId: uuid("campaign_id")
      .notNull()
      .references(() => campaigns.id, { onDelete: "cascade" }),
    actorPersonId: uuid("actor_person_id").references(() => persons.id, {
      onDelete: "set null",
    }),
    action: text("action").$type<EventAuditAction>().notNull(),
    targetType: text("target_type").$type<EventAuditTargetType>().notNull(),
    targetId: text("target_id").notNull(),
    targetLabel: text("target_label"),
    metadataJson: jsonb("metadata_json")
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("event_audit_logs_campaign_created_idx").on(
      table.campaignId,
      table.createdAt
    ),
    index("event_audit_logs_campaign_action_idx").on(
      table.campaignId,
      table.action
    ),
    index("event_audit_logs_actor_idx").on(table.actorPersonId),
  ]
);

// ============================================================================
// Drizzle Relations
// ============================================================================

export const campaignsRelations = relations(campaigns, ({ one, many }) => ({
  season: one(seasons, {
    fields: [campaigns.seasonId],
    references: [seasons.id],
  }),
  slugAliases: many(campaignSlugAliases),
  sessions: many(campaignSessions),
  registrations: many(eventRegistrations),
  staff: many(eventStaff),
  organizers: many(eventOrganizers),
  auditLogs: many(eventAuditLogs),
}));

export const campaignSlugAliasesRelations = relations(
  campaignSlugAliases,
  ({ one }) => ({
    campaign: one(campaigns, {
      fields: [campaignSlugAliases.campaignId],
      references: [campaigns.id],
    }),
  })
);

export const campaignSessionsRelations = relations(
  campaignSessions,
  ({ one, many }) => ({
    campaign: one(campaigns, {
      fields: [campaignSessions.campaignId],
      references: [campaigns.id],
    }),
    bookings: many(eventBookings),
  })
);

export const eventRegistrationsRelations = relations(
  eventRegistrations,
  ({ one, many }) => ({
    campaign: one(campaigns, {
      fields: [eventRegistrations.campaignId],
      references: [campaigns.id],
    }),
    university: one(universities, {
      fields: [eventRegistrations.universityId],
      references: [universities.id],
    }),
    faculty: one(faculties, {
      fields: [eventRegistrations.facultyId],
      references: [faculties.id],
    }),
    bookings: many(eventBookings),
  })
);

export const eventBookingsRelations = relations(eventBookings, ({ one }) => ({
  registration: one(eventRegistrations, {
    fields: [eventBookings.registrationId],
    references: [eventRegistrations.id],
  }),
  session: one(campaignSessions, {
    fields: [eventBookings.sessionId],
    references: [campaignSessions.id],
  }),
}));

export const eventStaffRelations = relations(eventStaff, ({ one }) => ({
  campaign: one(campaigns, {
    fields: [eventStaff.campaignId],
    references: [campaigns.id],
  }),
  person: one(persons, {
    fields: [eventStaff.personId],
    references: [persons.id],
  }),
}));

export const eventOrganizersRelations = relations(
  eventOrganizers,
  ({ one }) => ({
    campaign: one(campaigns, {
      fields: [eventOrganizers.campaignId],
      references: [campaigns.id],
    }),
    person: one(persons, {
      fields: [eventOrganizers.personId],
      references: [persons.id],
    }),
  })
);

export const eventAuditLogsRelations = relations(eventAuditLogs, ({ one }) => ({
  campaign: one(campaigns, {
    fields: [eventAuditLogs.campaignId],
    references: [campaigns.id],
  }),
  actor: one(persons, {
    fields: [eventAuditLogs.actorPersonId],
    references: [persons.id],
  }),
}));
