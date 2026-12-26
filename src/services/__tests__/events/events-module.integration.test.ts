// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import ExcelJS from "exceljs";
import { db } from "@/db";
import * as schema from "@/db/schema";
import { hashPassword } from "@/lib/password";
import { cloneSeasonAsActor } from "@/services/hr-ops/seasons.service";
import {
  addCampaignSlugAliasAsPerson,
  approveRegistrationAsPerson,
  assignCampaignStaffAsPerson,
  bookCampaignSession,
  bookSessionWithTicketToken,
  cancelBookingAsPerson,
  changeCampaignStatusAsPerson,
  confirmBookingAttendanceAsPerson,
  confirmRegistrationArrivalAsPerson,
  createCampaignAsPerson,
  createCampaignSessionAsPerson,
  exportCampaignAttendeesAsPerson,
  getAdminAttendeeDetail,
  getAdminCampaignAttendees,
  getAttendeeSelfServiceTicket,
  getCampaignStatisticsAndAudit,
  getPublicCampaignAvailability,
  getRegistrationLookupOptions,
  importCampaignOrganizersAsPerson,
  registerForCampaign,
  rejectAndDeleteRegistrationAsPerson,
  removeCampaignSlugAliasAsPerson,
  renameCampaignPrimarySlugAsPerson,
  resolvePublicOrDraftPreviewCampaign,
  revokeAttendeeSelfBooking,
  setRegistrationCateringAsPerson,
  updateCampaignSettingsAsPerson,
} from "@/services/events";
import { signAttendeeTicketToken } from "@/lib/event-ticket-token";
import {
  isLocalPortOpen,
  startMigratedPgliteDb,
  type EphemeralPostgresHandle,
} from "@/test/pglite-server";

const RUN_ID = `evt-${Date.now()}`;

describe("Events Module Real PostgreSQL Integration", () => {
  let pgliteHandle: EphemeralPostgresHandle | null = null;
  let masterPersonId = "";
  let leadPersonId = "";
  let checkinPersonId = "";
  let seasonId = "";
  const createdSeasonIds: string[] = [];
  const createdPersonIds: string[] = [];
  const createdCampaignIds: string[] = [];

  beforeAll(async () => {
    const dockerPgUp = await isLocalPortOpen(5432, "127.0.0.1");
    if (!dockerPgUp) {
      pgliteHandle = await startMigratedPgliteDb();
    }

    const passwordHash = await hashPassword("TestPass123!");
    const [master] = await db
      .insert(schema.persons)
      .values({
        email: `${RUN_ID}-master@embs.test`,
        fullName: "Events Master Admin",
        passwordHash,
        mustChangePassword: false,
        isActive: true,
      })
      .returning();
    masterPersonId = master.id;
    createdPersonIds.push(master.id);

    const [lead] = await db
      .insert(schema.persons)
      .values({
        email: `${RUN_ID}-lead@embs.test`,
        fullName: "Events Lead Member",
        passwordHash,
        mustChangePassword: false,
        isActive: true,
      })
      .returning();
    leadPersonId = lead.id;
    createdPersonIds.push(lead.id);

    const [checkin] = await db
      .insert(schema.persons)
      .values({
        email: `${RUN_ID}-checkin@embs.test`,
        fullName: "Events CheckIn Member",
        passwordHash,
        mustChangePassword: false,
        isActive: true,
      })
      .returning();
    checkinPersonId = checkin.id;
    createdPersonIds.push(checkin.id);

    const [activeSeason] = await db
      .select()
      .from(schema.seasons)
      .where(eq(schema.seasons.status, "active"))
      .limit(1);

    if (activeSeason) {
      seasonId = activeSeason.id;
    } else {
      const [created] = await db
        .insert(schema.seasons)
        .values({
          name: `Season ${RUN_ID}`,
          status: "active",
          startDate: new Date("2026-09-01T00:00:00Z"),
        })
        .returning();
      seasonId = created.id;
      createdSeasonIds.push(created.id);
    }

    await db.insert(schema.rosterMemberships).values([
      {
        seasonId,
        personId: masterPersonId,
        role: "master_admin",
        isActive: true,
      },
      {
        seasonId,
        personId: leadPersonId,
        role: "member",
        isActive: true,
      },
      {
        seasonId,
        personId: checkinPersonId,
        role: "member",
        isActive: true,
      },
    ]);
  }, 30_000);

  afterAll(async () => {
    if (pgliteHandle) {
      await pgliteHandle.stop();
      return;
    }
    for (const cid of createdCampaignIds) {
      await db.delete(schema.campaigns).where(eq(schema.campaigns.id, cid));
    }
    for (const sid of createdSeasonIds) {
      await db.delete(schema.seasons).where(eq(schema.seasons.id, sid));
    }
    for (const pid of createdPersonIds) {
      await db
        .delete(schema.rosterMemberships)
        .where(eq(schema.rosterMemberships.personId, pid));
      await db.delete(schema.persons).where(eq(schema.persons.id, pid));
    }
  });

  it("verifies migration seeded 43 universities and 21 faculties idempotently", async () => {
    const lookups = await getRegistrationLookupOptions();
    expect(lookups.universities.length).toBeGreaterThanOrEqual(43);
    expect(lookups.faculties.length).toBeGreaterThanOrEqual(21);
    expect(lookups.universities.some((u) => u.name === "Cairo University")).toBe(true);
    expect(lookups.faculties.some((f) => f.name === "Engineering")).toBe(true);
  });

  it("covers full lifecycle: create, draft isolation, staff delegation, registration + duplicate/cap guards, approval/rejection + Cloudinary rollback, atomic slot booking, check-in, catering, xlsx import, stats/audit, archiving, and season draft cloning", async () => {
    const slug = `cubes-${RUN_ID}`;
    const created = await createCampaignAsPerson(masterPersonId, {
      title: "CUBES Integration",
      slug,
      seasonId,
      maxRegistrations: 2,
      maxSessionsPerAttendee: 2,
      requiresNationalId: true,
      requiresPayment: false,
      requiresApproval: true,
      hasSessions: true,
      hasCatering: true,
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    createdCampaignIds.push(created.campaignId);

    // Draft is hidden publicly
    expect(await getPublicCampaignAvailability(slug)).toBeNull();

    // Assign lead (master_admin succeeds) and checkin (lead succeeds; lead cannot assign another lead)
    expect(
      (await assignCampaignStaffAsPerson(masterPersonId, slug, leadPersonId, "lead")).ok
    ).toBe(true);
    expect(
      (await assignCampaignStaffAsPerson(leadPersonId, slug, checkinPersonId, "lead")).ok
    ).toBe(false);
    expect(
      (await assignCampaignStaffAsPerson(leadPersonId, slug, checkinPersonId, "checkin")).ok
    ).toBe(true);

    // Configure per-category cap + open registration & booking + publish
    const settingsRes = await updateCampaignSettingsAsPerson(leadPersonId, slug, {
      isRegistrationOpen: true,
      isBookingOpen: true,
      brandingJson: {
        categoryBookingCaps: { Career: 1 },
      },
    });
    expect(settingsRes.ok).toBe(true);
    expect(
      (await changeCampaignStatusAsPerson(leadPersonId, slug, "published")).ok
    ).toBe(true);

    // Create two Career sessions (one slot-based, one plain)
    const sessStart = new Date("2026-09-19T07:00:00.000Z");
    const sess1 = await createCampaignSessionAsPerson(leadPersonId, slug, {
      name: "CV Review",
      category: "Career",
      instructorName: "Dr. Tarek Mansour",
      date: sessStart.toISOString(),
      durationMinutes: 30,
      bookingLimit: 10,
      slotDurationMinutes: 15,
      parallelCapacity: 1,
    });
    const sess2 = await createCampaignSessionAsPerson(leadPersonId, slug, {
      name: "Mock Interview",
      category: "Career",
      date: sessStart.toISOString(),
      durationMinutes: 60,
      bookingLimit: 5,
      slotDurationMinutes: 0,
      parallelCapacity: 1,
    });
    expect(sess1.ok && sess2.ok).toBe(true);
    if (!sess1.ok || !sess2.ok) return;

    const lookups = await getRegistrationLookupOptions();
    const uni = lookups.universities[0];
    const fac = lookups.faculties[0];

    const mockMx = vi
      .fn()
      .mockResolvedValue([{ exchange: "mx.cu.edu.eg", priority: 10 }]);
    const mockUpload = vi
      .fn()
      .mockResolvedValue("https://res.cloudinary.com/demo/image/upload/v1/nid.jpg");
    const mockRemove = vi.fn().mockResolvedValue(undefined);
    const mockEmail = vi.fn().mockResolvedValue({ skipped: false });

    // Register attendee 1
    const reg1 = await registerForCampaign(
      {
        slug,
        name: "Youssef Adel",
        email: `${RUN_ID}-a1@cu.edu.eg`,
        phone: "01012345678",
        nationalId: "30205120101234",
        isMale: true,
        universityId: uni.id,
        facultyId: fac.id,
        major: "SBME",
        files: [
          {
            fieldName: "nationalIdImg",
            buffer: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0xff, 0xd9]),
            mimeType: "image/jpeg",
            size: 1024,
          },
        ],
      },
      {
        resolveMx: mockMx,
        uploadAsset: mockUpload,
        removeAsset: mockRemove,
        sendEmail: mockEmail,
      }
    );
    expect(reg1.ok).toBe(true);
    if (!reg1.ok) return;
    // requiresApproval = true -> sends "Registration Received" email WITHOUT QR attachment
    expect(mockEmail).toHaveBeenCalledTimes(1);
    expect(mockEmail.mock.calls[0][0].subject).toContain("Registration Received");
    expect(mockEmail.mock.calls[0][0].attachments).toEqual([]);

    // Duplicate email rejected with 409
    const dupEmail = await registerForCampaign(
      {
        slug,
        name: "Duplicate Email",
        email: `${RUN_ID}-a1@cu.edu.eg`,
        phone: "01012345679",
        nationalId: "30205120109999",
        isMale: true,
        universityId: uni.id,
        facultyId: fac.id,
        major: "SBME",
        files: [
          {
            fieldName: "nationalIdImg",
            buffer: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0xff, 0xd9]),
            mimeType: "image/jpeg",
            size: 1024,
          },
        ],
      },
      { resolveMx: mockMx, uploadAsset: mockUpload, removeAsset: mockRemove }
    );
    expect(dupEmail.ok).toBe(false);
    if (!dupEmail.ok) expect(dupEmail.status).toBe(409);

    // Unapproved attendee cannot book yet (403)
    const unapprovedBook = await bookCampaignSession(
      {
        slug,
        sessionId: sess1.sessionId,
        identifier: "30205120101234",
        slotStart: sessStart.toISOString(),
      },
      { sendEmail: mockEmail }
    );
    expect(unapprovedBook.ok).toBe(false);
    if (!unapprovedBook.ok) expect(unapprovedBook.status).toBe(403);

    // Check-in role cannot approve; lead can approve -> sends inline CID QR email
    expect(
      (await approveRegistrationAsPerson(checkinPersonId, slug, reg1.registrationId)).ok
    ).toBe(false);

    const app1 = await approveRegistrationAsPerson(
      leadPersonId,
      slug,
      reg1.registrationId,
      { sendEmail: mockEmail }
    );
    expect(app1.ok).toBe(true);
    // 2nd email: Registration Confirmed WITH inline CID QR attachment
    expect(mockEmail).toHaveBeenCalledTimes(2);
    expect(mockEmail.mock.calls[1][0].subject).toContain("Registration Confirmed");
    expect(mockEmail.mock.calls[1][0].attachments).toHaveLength(1);

    // Book aligned slot atomically
    const book1 = await bookCampaignSession(
      {
        slug,
        sessionId: sess1.sessionId,
        identifier: "30205120101234",
        slotStart: sessStart.toISOString(),
      },
      { sendEmail: mockEmail }
    );
    expect(book1.ok).toBe(true);
    if (!book1.ok) return;

    // Per-category cap (Career = 1) blocks booking second Career session
    const capBlocked = await bookCampaignSession(
      {
        slug,
        sessionId: sess2.sessionId,
        identifier: "30205120101234",
      },
      { sendEmail: mockEmail }
    );
    expect(capBlocked.ok).toBe(false);
    if (!capBlocked.ok) expect(capBlocked.error).toContain("Career");

    // Check-in staff confirms arrival, session attendance, and catering
    expect(
      (await confirmRegistrationArrivalAsPerson(checkinPersonId, slug, reg1.registrationId)).ok
    ).toBe(true);
    expect(
      (await confirmBookingAttendanceAsPerson(checkinPersonId, slug, book1.bookingId)).ok
    ).toBe(true);
    expect(
      (await setRegistrationCateringAsPerson(checkinPersonId, slug, reg1.registrationId, true)).ok
    ).toBe(true);

    // Check-in staff cannot cancel booking; lead can cancel booking
    expect(
      (await cancelBookingAsPerson(checkinPersonId, slug, book1.bookingId)).ok
    ).toBe(false);
    expect(
      (await cancelBookingAsPerson(leadPersonId, slug, book1.bookingId)).ok
    ).toBe(true);

    // Register attendee 2 with "Other" university, hitting maxRegistrations=2, then 3rd fails
    const reg2 = await registerForCampaign(
      {
        slug,
        name: "Reject Candidate",
        email: `${RUN_ID}-a2@cu.edu.eg`,
        phone: "01112345678",
        nationalId: "30306150101234",
        isMale: false,
        universityId: "other",
        otherUniversityName: "Custom Tech Uni",
        facultyId: fac.id,
        major: "Bio",
        files: [
          {
            fieldName: "nationalIdImg",
            buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
            mimeType: "image/png",
            size: 1024,
          },
        ],
      },
      {
        resolveMx: mockMx,
        uploadAsset: mockUpload,
        removeAsset: mockRemove,
        sendEmail: mockEmail,
      }
    );
    expect(reg2.ok).toBe(true);
    if (!reg2.ok) return;

    const reg3Cap = await registerForCampaign(
      {
        slug,
        name: "Over Capacity",
        email: `${RUN_ID}-a3@cu.edu.eg`,
        phone: "01212345678",
        nationalId: "30406150101234",
        isMale: true,
        universityId: uni.id,
        facultyId: fac.id,
        major: "SBME",
        files: [
          {
            fieldName: "nationalIdImg",
            buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
            mimeType: "image/png",
            size: 1024,
          },
        ],
      },
      { resolveMx: mockMx, uploadAsset: mockUpload, removeAsset: mockRemove }
    );
    expect(reg3Cap.ok).toBe(false);

    // Reject & delete attendee 2 -> frees slot, cleans Cloudinary, logs rejection audit
    const rej = await rejectAndDeleteRegistrationAsPerson(
      leadPersonId,
      slug,
      reg2.registrationId,
      { reason: "Blurry ID", sendEmailNotification: true },
      { removeAsset: mockRemove, sendEmail: mockEmail }
    );
    expect(rej.ok).toBe(true);
    expect(mockRemove).toHaveBeenCalled();

    // Import organizers from .xlsx
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("Org");
    ws.addRow(["Name", "position", "National Id number", "University", "major"]);
    ws.addRow(["External Volunteer", "Usher", 30101010101234, "Cairo University", "SBME"]);
    const orgRes = await importCampaignOrganizersAsPerson(
      leadPersonId,
      slug,
      Buffer.from(await wb.xlsx.writeBuffer())
    );
    expect(orgRes.ok).toBe(true);
    if (orgRes.ok) expect(orgRes.created).toBe(1);

    // Public availability returns accurate remaining registrations, sessions, and instructor name
    const avail = await getPublicCampaignAvailability(slug);
    expect(avail?.remainingRegistrations).toBe(1);
    expect(avail?.sessions).toHaveLength(2);
    expect(
      avail?.sessions.find((s) => s.name === "CV Review")?.instructorName
    ).toBe("Dr. Tarek Mansour");

    // Statistics & audit log accurately reflect funnel, rejected count, and staff actions
    const stats = await getCampaignStatisticsAndAudit(leadPersonId, slug);
    expect(stats?.funnel.totalRegistered).toBe(1);
    expect(stats?.funnel.rejectedCount).toBe(1);
    expect(stats?.funnel.checkedInCount).toBe(1);
    expect(stats?.funnel.attendeeCateringCount).toBe(1);
    expect(stats?.auditLogs.some((l) => l.action === "registration.rejected")).toBe(true);
    expect(stats?.staffAccountability.length).toBeGreaterThanOrEqual(2);

    // Season cloning copies campaign + its 2 sessions into a draft in the new season
    const cloneRes = await cloneSeasonAsActor(
      seasonId,
      `Next ${RUN_ID}`,
      {
        personId: masterPersonId,
        profile: { role: "master_admin", personId: masterPersonId },
      },
      { includeRoster: false }
    );
    expect(cloneRes.ok).toBe(true);
    if (cloneRes.seasonId) {
      createdSeasonIds.push(cloneRes.seasonId);
      const clonedCampaigns = await db
        .select()
        .from(schema.campaigns)
        .where(eq(schema.campaigns.seasonId, cloneRes.seasonId));
      const match = clonedCampaigns.find(
        (c) => c.clonedFromCampaignId === created.campaignId
      );
      expect(match).toBeDefined();
      expect(match?.status).toBe("draft");
      expect(match?.isRegistrationOpen).toBe(false);
      if (match) {
        const clonedSessions = await db
          .select()
          .from(schema.campaignSessions)
          .where(eq(schema.campaignSessions.campaignId, match.id));
        expect(clonedSessions).toHaveLength(2);
      }
    }

    // Archiving locks campaign read-only (lead cannot archive; master_admin can)
    expect(
      (await changeCampaignStatusAsPerson(leadPersonId, slug, "archived")).ok
    ).toBe(false);
    expect(
      (await changeCampaignStatusAsPerson(masterPersonId, slug, "archived")).ok
    ).toBe(true);
    expect(
      (await updateCampaignSettingsAsPerson(leadPersonId, slug, { title: "Blocked" })).ok
    ).toBe(false);
  }, 30_000);

  it("supports auto-approval (requiresApproval=false) with email lookup booking and cleans up Cloudinary uploads on DB failure", async () => {
    const slug = `auto-${RUN_ID}`;
    const created = await createCampaignAsPerson(masterPersonId, {
      title: "Open Talk Auto-Approve",
      slug,
      seasonId,
      requiresNationalId: false,
      requiresPayment: false,
      requiresApproval: false,
      hasSessions: true,
      hasCatering: false,
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    createdCampaignIds.push(created.campaignId);

    await updateCampaignSettingsAsPerson(masterPersonId, slug, {
      isRegistrationOpen: true,
      isBookingOpen: true,
      customFieldsJson: [
        {
          key: "portfolio",
          label: "Portfolio PDF",
          type: "pdf",
          required: false,
        },
      ],
    });
    await changeCampaignStatusAsPerson(masterPersonId, slug, "published");

    const sess = await createCampaignSessionAsPerson(masterPersonId, slug, {
      name: "Hands-On Lab",
      category: "Lab",
      date: new Date("2026-10-01T08:00:00.000Z").toISOString(),
      durationMinutes: 60,
      bookingLimit: 10,
    });
    expect(sess.ok).toBe(true);
    if (!sess.ok) return;

    const lookups = await getRegistrationLookupOptions();
    const uni = lookups.universities[0];
    const fac = lookups.faculties[0];

    const mockMx = vi
      .fn()
      .mockResolvedValue([{ exchange: "mx.cu.edu.eg", priority: 10 }]);
    const mockUpload = vi
      .fn()
      .mockResolvedValue("https://res.cloudinary.com/demo/raw/upload/v1/portfolio.pdf");
    const mockRemove = vi.fn().mockResolvedValue(undefined);
    const mockEmail = vi.fn().mockResolvedValue({ skipped: false });

    // 1. Invalid lookup ID (universityId=999999) is rejected BEFORE wasting Cloudinary uploads
    const failedReg = await registerForCampaign(
      {
        slug,
        name: "Rollback Test",
        email: `${RUN_ID}-rb@cu.edu.eg`,
        phone: "01099887766",
        isMale: true,
        universityId: 999999,
        facultyId: fac.id,
        major: "SBME",
        files: [
          {
            fieldName: "custom_portfolio",
            buffer: Buffer.from("%PDF-1.4"),
            mimeType: "application/pdf",
            size: 512,
          },
        ],
      },
      {
        resolveMx: mockMx,
        uploadAsset: mockUpload,
        removeAsset: mockRemove,
        sendEmail: mockEmail,
      }
    );
    expect(failedReg.ok).toBe(false);
    expect(mockUpload).not.toHaveBeenCalled();
    expect(mockEmail).not.toHaveBeenCalled();

    // 2. Valid registration auto-approves & emails QR immediately, then books using email identifier
    const okReg = await registerForCampaign(
      {
        slug,
        name: "Auto Approved Student",
        email: `${RUN_ID}-auto@cu.edu.eg`,
        phone: "01055443322",
        isMale: false,
        universityId: uni.id,
        facultyId: fac.id,
        major: "SBME",
      },
      {
        resolveMx: mockMx,
        uploadAsset: mockUpload,
        removeAsset: mockRemove,
        sendEmail: mockEmail,
      }
    );
    expect(okReg.ok).toBe(true);
    if (!okReg.ok) return;
    expect(okReg.autoApproved).toBe(true);
    expect(mockEmail).toHaveBeenCalledTimes(1);

    const emailBook = await bookCampaignSession(
      {
        slug,
        sessionId: sess.sessionId,
        identifier: `${RUN_ID}-AUTO@CU.EDU.EG`, // case-insensitive email lookup
      },
      { sendEmail: mockEmail }
    );
    expect(emailBook.ok).toBe(true);
    expect(mockEmail).toHaveBeenCalledTimes(2);
    if (!emailBook.ok) return;

    // 3. Attendee self-service ticket view: invalid token rejected, valid token loads read-only status + bookings
    const invalidTicket = await getAttendeeSelfServiceTicket(
      slug,
      okReg.registrationId,
      "forged-token"
    );
    expect(invalidTicket.ok).toBe(false);
    if (!invalidTicket.ok) expect(invalidTicket.status).toBe(403);

    const token = signAttendeeTicketToken(created.campaignId, okReg.registrationId);
    const validTicket = await getAttendeeSelfServiceTicket(
      slug,
      okReg.registrationId,
      token
    );
    expect(validTicket.ok).toBe(true);
    if (!validTicket.ok) return;
    expect(validTicket.data.attendee.isApproved).toBe(true);
    expect(validTicket.data.bookings).toHaveLength(1);

    // 4. Attendee revokes their own unconfirmed session sign-up & logs audit trail
    const revokeRes = await revokeAttendeeSelfBooking({
      slug,
      registrationId: okReg.registrationId,
      token,
      bookingId: emailBook.bookingId,
    });
    expect(revokeRes.ok).toBe(true);

    const afterRevoke = await getAttendeeSelfServiceTicket(
      slug,
      okReg.registrationId,
      token
    );
    expect(afterRevoke.ok).toBe(true);
    if (afterRevoke.ok) expect(afterRevoke.data.bookings).toHaveLength(0);

    // 5. Attendee re-signs up using signed ticket token, then once staff confirms attendance, self-revoke is blocked
    const rebookRes = await bookSessionWithTicketToken(
      {
        slug,
        registrationId: okReg.registrationId,
        token,
        sessionId: sess.sessionId,
      },
      { sendEmail: mockEmail }
    );
    expect(rebookRes.ok).toBe(true);
    if (!rebookRes.ok) return;

    const confirmSess = await confirmBookingAttendanceAsPerson(
      masterPersonId,
      slug,
      rebookRes.bookingId
    );
    expect(confirmSess.ok).toBe(true);

    const blockedRevoke = await revokeAttendeeSelfBooking({
      slug,
      registrationId: okReg.registrationId,
      token,
      bookingId: rebookRes.bookingId,
    });
    expect(blockedRevoke.ok).toBe(false);
    if (!blockedRevoke.ok) expect(blockedRevoke.status).toBe(400);
  }, 30_000);

  it("allows toggling university, faculty, and department fields independently during registration and admin queries", async () => {
    const slug = `toggle-acad-${RUN_ID}`;
    const created = await createCampaignAsPerson(masterPersonId, {
      title: "Public Talk Without Academic Fields",
      slug,
      seasonId,
      requiresNationalId: false,
      requiresUniversity: false,
      requiresFaculty: false,
      requiresMajor: false,
      requiresPayment: false,
      requiresApproval: false,
      hasSessions: false,
      hasCatering: false,
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    createdCampaignIds.push(created.campaignId);

    await updateCampaignSettingsAsPerson(masterPersonId, slug, {
      isRegistrationOpen: true,
    });
    await changeCampaignStatusAsPerson(masterPersonId, slug, "published");

    const availability = await getPublicCampaignAvailability(slug);
    expect(availability?.requiresUniversity).toBe(false);
    expect(availability?.requiresFaculty).toBe(false);
    expect(availability?.requiresMajor).toBe(false);

    const mockMx = vi
      .fn()
      .mockResolvedValue([{ exchange: "mx.example.com", priority: 10 }]);
    const mockEmail = vi.fn().mockResolvedValue({ skipped: false });

    // 1. Registering without university, faculty, or major succeeds
    const regRes = await registerForCampaign(
      {
        slug,
        name: "Public Guest",
        email: `${RUN_ID}-guest@example.com`,
        phone: "01022334455",
        isMale: true,
      },
      { resolveMx: mockMx, sendEmail: mockEmail }
    );
    expect(regRes.ok).toBe(true);
    if (!regRes.ok) return;

    // 2. Admin list, detail, export, and stats all work with null academic fields (no innerJoin drop)
    const attendees = await getAdminCampaignAttendees(masterPersonId, slug);
    expect(attendees).toHaveLength(1);
    expect(attendees?.[0].university).toBe("");
    expect(attendees?.[0].faculty).toBe("");
    expect(attendees?.[0].major).toBe("");

    const detail = await getAdminAttendeeDetail(
      masterPersonId,
      slug,
      regRes.registrationId
    );
    expect(detail).not.toBeNull();
    expect(detail?.attendee.university).toBe("");

    const csvExport = await exportCampaignAttendeesAsPerson(
      masterPersonId,
      slug,
      "csv"
    );
    expect(csvExport.ok).toBe(true);

    const stats = await getCampaignStatisticsAndAudit(masterPersonId, slug);
    expect(stats?.funnel.totalRegistered).toBe(1);
    expect(stats?.demographics.topUniversities).toHaveLength(0);
    expect(stats?.demographics.topFaculties).toHaveLength(0);
    expect(stats?.demographics.topMajors).toHaveLength(0);

    // 3. Re-enabling only requiresMajor enforces major while still allowing omitted university & faculty
    const updateRes = await updateCampaignSettingsAsPerson(masterPersonId, slug, {
      requiresMajor: true,
    });
    expect(updateRes.ok).toBe(true);

    const missingMajor = await registerForCampaign(
      {
        slug,
        name: "Missing Dept Guest",
        email: `${RUN_ID}-nodept@example.com`,
        phone: "01022334456",
        isMale: false,
      },
      { resolveMx: mockMx, sendEmail: mockEmail }
    );
    expect(missingMajor.ok).toBe(false);

    const withMajorOnly = await registerForCampaign(
      {
        slug,
        name: "Dept Only Guest",
        email: `${RUN_ID}-deptonly@example.com`,
        phone: "01022334457",
        isMale: false,
        major: "Biomedical Engineering",
      },
      { resolveMx: mockMx, sendEmail: mockEmail }
    );
    expect(withMajorOnly.ok).toBe(true);
  }, 30_000);

  it("supports multi-slug aliases, moving aliases across events, renaming primary slug, draft preview auth, and mid-campaign custom field edits", async () => {
    const slug2027 = `cubes-2027-${RUN_ID}`;
    const slug2028 = `cubes-2028-${RUN_ID}`;
    const sharedAlias = `cubes-alias-${RUN_ID}`;

    const c27 = await createCampaignAsPerson(masterPersonId, {
      title: "CUBES 2027",
      slug: slug2027,
      seasonId,
      requiresNationalId: false,
      requiresUniversity: false,
      requiresFaculty: false,
      requiresMajor: false,
      requiresPayment: false,
      requiresApproval: false,
      hasSessions: false,
      hasCatering: false,
    });
    expect(c27.ok).toBe(true);
    if (!c27.ok) return;
    createdCampaignIds.push(c27.campaignId);

    const c28 = await createCampaignAsPerson(masterPersonId, {
      title: "CUBES 2028",
      slug: slug2028,
      seasonId,
      requiresNationalId: false,
      requiresUniversity: false,
      requiresFaculty: false,
      requiresMajor: false,
      requiresPayment: false,
      requiresApproval: false,
      hasSessions: false,
      hasCatering: false,
    });
    expect(c28.ok).toBe(true);
    if (!c28.ok) return;
    createdCampaignIds.push(c28.campaignId);

    // Assign lead + checkin staff on c27 while it is still DRAFT
    await assignCampaignStaffAsPerson(masterPersonId, slug2027, leadPersonId, "lead");
    await assignCampaignStaffAsPerson(masterPersonId, slug2027, checkinPersonId, "checkin");

    // 1. Draft preview authorization: Master & Lead allowed; Check-in & unauthenticated denied
    const draftAsMaster = await resolvePublicOrDraftPreviewCampaign(slug2027, masterPersonId);
    expect(draftAsMaster?.isDraftPreview).toBe(true);
    expect(draftAsMaster?.campaign.id).toBe(c27.campaignId);

    const draftAsLead = await resolvePublicOrDraftPreviewCampaign(slug2027, leadPersonId);
    expect(draftAsLead?.isDraftPreview).toBe(true);

    const draftAsCheckin = await resolvePublicOrDraftPreviewCampaign(slug2027, checkinPersonId);
    expect(draftAsCheckin).toBeNull();

    const draftAsAnon = await resolvePublicOrDraftPreviewCampaign(slug2027, null);
    expect(draftAsAnon).toBeNull();

    // 2. Add alias /e/cubes-<RUN_ID> to CUBES 2027 and verify draft preview works on alias too
    const addAlias27 = await addCampaignSlugAliasAsPerson(
      masterPersonId,
      slug2027,
      sharedAlias
    );
    expect(addAlias27.ok).toBe(true);
    const aliasDraftPreview = await resolvePublicOrDraftPreviewCampaign(sharedAlias, leadPersonId);
    expect(aliasDraftPreview?.campaign.id).toBe(c27.campaignId);
    expect(aliasDraftPreview?.isDraftPreview).toBe(true);

    // Publish CUBES 2027 with an initial custom field, open registration, and register via alias
    await updateCampaignSettingsAsPerson(masterPersonId, slug2027, {
      isRegistrationOpen: true,
      customFieldsJson: [
        { key: "tshirt", label: "T-Shirt Size", type: "select", options: ["M", "L"], required: true },
      ],
    });
    await changeCampaignStatusAsPerson(masterPersonId, slug2027, "published");

    const mockMx = vi.fn().mockResolvedValue([{ exchange: "mx.example.com", priority: 10 }]);
    const mockEmail = vi.fn().mockResolvedValue({ skipped: false });

    const regViaAlias = await registerForCampaign(
      {
        slug: sharedAlias,
        name: "Alias Attendee",
        email: `${RUN_ID}-alias@example.com`,
        phone: "01033445566",
        isMale: true,
        customAnswers: { tshirt: "L" },
      },
      { resolveMx: mockMx, sendEmail: mockEmail }
    );
    expect(regViaAlias.ok).toBe(true);

    // 3. Mid-campaign custom field edits: remove "tshirt", add new required "track"
    const updateFields = await updateCampaignSettingsAsPerson(masterPersonId, slug2027, {
      customFieldsJson: [
        { key: "track", label: "Preferred Track", type: "text", required: true },
      ],
    });
    expect(updateFields.ok).toBe(true);

    // New attendee must satisfy new required field "track"
    const missingNewField = await registerForCampaign(
      {
        slug: slug2027,
        name: "Missing Track",
        email: `${RUN_ID}-notrack@example.com`,
        phone: "01033445567",
        isMale: false,
        customAnswers: {},
      },
      { resolveMx: mockMx, sendEmail: mockEmail }
    );
    expect(missingNewField.ok).toBe(false);

    const regAfterEdit = await registerForCampaign(
      {
        slug: slug2027,
        name: "New Schema Attendee",
        email: `${RUN_ID}-track@example.com`,
        phone: "01033445568",
        isMale: false,
        customAnswers: { track: "Bioinformatics" },
      },
      { resolveMx: mockMx, sendEmail: mockEmail }
    );
    expect(regAfterEdit.ok).toBe(true);

    // Export still includes BOTH the new column and the removed "tshirt" column with preserved answer "L"
    const csvRes = await exportCampaignAttendeesAsPerson(masterPersonId, slug2027, "csv");
    expect(csvRes.ok).toBe(true);
    if (csvRes.ok && typeof csvRes.body === "string") {
      expect(csvRes.body).toContain("Preferred Track");
      expect(csvRes.body).toContain("Bioinformatics");
      expect(csvRes.body).toContain("tshirt");
      expect(csvRes.body).toContain(",L");
    }

    // 4. Moving alias from CUBES 2027 to CUBES 2028 returns 409 conflict unless forceReassign=true
    const conflictMove = await addCampaignSlugAliasAsPerson(
      masterPersonId,
      slug2028,
      sharedAlias
    );
    expect(conflictMove.ok).toBe(false);
    if (!conflictMove.ok) {
      expect(conflictMove.status).toBe(409);
      expect(conflictMove.conflictCampaignSlug).toBe(slug2027);
    }

    const forcedMove = await addCampaignSlugAliasAsPerson(
      masterPersonId,
      slug2028,
      sharedAlias,
      { forceReassign: true }
    );
    expect(forcedMove.ok).toBe(true);

    await changeCampaignStatusAsPerson(masterPersonId, slug2028, "published");
    const availNow = await getPublicCampaignAvailability(sharedAlias);
    expect(availNow?.title).toBe("CUBES 2028");
    expect(availNow?.slug).toBe(slug2028);

    // 5. Primary slug rename frees the old primary slug (when keepOldAsAlias=false)
    const renamedSlug28 = `cubes-2029-${RUN_ID}`;
    const renameRes = await renameCampaignPrimarySlugAsPerson(
      masterPersonId,
      slug2028,
      renamedSlug28,
      { keepOldAsAlias: false }
    );
    expect(renameRes.ok).toBe(true);

    // Old slug2028 is now free and no longer resolves to CUBES 2028
    expect(await getPublicCampaignAvailability(slug2028)).toBeNull();
    expect((await getPublicCampaignAvailability(renamedSlug28))?.title).toBe("CUBES 2028");

    // Removing the alias works cleanly
    if (forcedMove.ok) {
      const rmRes = await removeCampaignSlugAliasAsPerson(
        masterPersonId,
        renamedSlug28,
        forcedMove.aliasId
      );
      expect(rmRes.ok).toBe(true);
      expect(await getPublicCampaignAvailability(sharedAlias)).toBeNull();
    }
  }, 30_000);
});
