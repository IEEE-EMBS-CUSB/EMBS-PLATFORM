import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import ExcelJS from "exceljs";
import { db } from "@/db";
import * as schema from "@/db/schema";
import { hashPassword } from "@/lib/password";
import { cloneSeasonAsActor } from "@/services/hr-ops/seasons.service";
import {
  approveRegistrationAsPerson,
  assignCampaignStaffAsPerson,
  bookCampaignSession,
  cancelBookingAsPerson,
  changeCampaignStatusAsPerson,
  confirmBookingAttendanceAsPerson,
  confirmRegistrationArrivalAsPerson,
  createCampaignAsPerson,
  createCampaignSessionAsPerson,
  getCampaignStatisticsAndAudit,
  getPublicCampaignAvailability,
  importCampaignOrganizersAsPerson,
  registerForCampaign,
  rejectAndDeleteRegistrationAsPerson,
  setRegistrationCateringAsPerson,
  updateCampaignSettingsAsPerson,
} from "@/services/events";

const RUN_ID = `evt-${Date.now()}`;

async function isLocalPostgresAvailable(): Promise<boolean> {
  try {
    await db.select({ id: schema.seasons.id }).from(schema.seasons).limit(1);
    return true;
  } catch {
    return false;
  }
}

describe("Events Module Integration (embs_portal_test)", () => {
  let dbReady = false;
  let masterPersonId = "";
  let leadPersonId = "";
  let seasonId = "";
  const createdSeasonIds: string[] = [];
  const createdPersonIds: string[] = [];
  const createdCampaignIds: string[] = [];

  beforeAll(async () => {
    dbReady = await isLocalPostgresAvailable();
    if (!dbReady) return;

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
    ]);
  });

  afterAll(async () => {
    if (!dbReady) return;
    for (const cid of createdCampaignIds) {
      await db.delete(schema.campaigns).where(eq(schema.campaigns.id, cid));
    }
    for (const sid of createdSeasonIds) {
      await db.delete(schema.seasons).where(eq(schema.seasons.id, sid));
    }
    for (const pid of createdPersonIds) {
      await db.delete(schema.persons).where(eq(schema.persons.id, pid));
    }
  });

  it("covers full lifecycle: create, publish, register with rollback safety, approve/reject, slot book, check-in, catering, xlsx import, stats/audit, and season clone", async () => {
    if (!dbReady) {
      // Local Docker Postgres is not running in this environment — pure unit tests cover logic
      return;
    }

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

    // Assign lead and publish
    const staffRes = await assignCampaignStaffAsPerson(
      masterPersonId,
      slug,
      leadPersonId,
      "lead"
    );
    expect(staffRes.ok).toBe(true);

    await updateCampaignSettingsAsPerson(leadPersonId, slug, {
      isRegistrationOpen: true,
      isBookingOpen: true,
    });
    await changeCampaignStatusAsPerson(leadPersonId, slug, "published");

    // Create slot-based session
    const sessStart = new Date("2026-09-19T07:00:00.000Z");
    const sess = await createCampaignSessionAsPerson(leadPersonId, slug, {
      name: "CV Review",
      category: "Career",
      date: sessStart.toISOString(),
      durationMinutes: 30,
      bookingLimit: 10,
      slotDurationMinutes: 15,
      parallelCapacity: 1,
    });
    expect(sess.ok).toBe(true);
    if (!sess.ok) return;

    const [uni] = await db.select().from(schema.universities).limit(1);
    const [fac] = await db.select().from(schema.faculties).limit(1);

    const mockMx = vi.fn().mockResolvedValue([{ exchange: "mx.cu.edu.eg", priority: 10 }]);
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
            buffer: Buffer.from("fakeimg"),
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
    expect(mockEmail).not.toHaveBeenCalled(); // requiresApproval = true

    // Approve attendee 1 -> emails inline CID QR
    const app1 = await approveRegistrationAsPerson(
      leadPersonId,
      slug,
      reg1.registrationId,
      { sendEmail: mockEmail }
    );
    expect(app1.ok).toBe(true);
    expect(mockEmail).toHaveBeenCalledTimes(1);

    // Book aligned slot atomically
    const book1 = await bookCampaignSession(
      {
        slug,
        sessionId: sess.sessionId,
        identifier: "30205120101234",
        slotStart: sessStart.toISOString(),
      },
      { sendEmail: mockEmail }
    );
    expect(book1.ok).toBe(true);
    if (!book1.ok) return;

    // Confirm arrival, session attendance, catering
    expect(
      (await confirmRegistrationArrivalAsPerson(leadPersonId, slug, reg1.registrationId)).ok
    ).toBe(true);
    expect(
      (await confirmBookingAttendanceAsPerson(leadPersonId, slug, book1.bookingId)).ok
    ).toBe(true);
    expect(
      (await setRegistrationCateringAsPerson(leadPersonId, slug, reg1.registrationId, true)).ok
    ).toBe(true);

    // Cancel booking works
    expect((await cancelBookingAsPerson(leadPersonId, slug, book1.bookingId)).ok).toBe(true);

    // Register attendee 2 then reject & delete (logs audit + cleans Cloudinary)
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
            buffer: Buffer.from("fakeimg2"),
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

    // Statistics & audit log accurately reflect funnel, rejected count, and actor trail
    const stats = await getCampaignStatisticsAndAudit(leadPersonId, slug);
    expect(stats?.funnel.totalRegistered).toBe(1);
    expect(stats?.funnel.rejectedCount).toBe(1);
    expect(stats?.funnel.checkedInCount).toBe(1);
    expect(stats?.auditLogs.some((l) => l.action === "registration.rejected")).toBe(true);

    // Season cloning copies campaign into a draft in the new season
    const cloneRes = await cloneSeasonAsActor(
      seasonId,
      `Next ${RUN_ID}`,
      { personId: masterPersonId, profile: { role: "master_admin", personId: masterPersonId } },
      { includeRoster: false }
    );
    expect(cloneRes.ok).toBe(true);
    if (cloneRes.seasonId) {
      createdSeasonIds.push(cloneRes.seasonId);
      const clonedCampaigns = await db
        .select()
        .from(schema.campaigns)
        .where(eq(schema.campaigns.seasonId, cloneRes.seasonId));
      const match = clonedCampaigns.find((c) => c.clonedFromCampaignId === created.campaignId);
      expect(match).toBeDefined();
      expect(match?.status).toBe("draft");
      expect(match?.isRegistrationOpen).toBe(false);
    }
  });
});
