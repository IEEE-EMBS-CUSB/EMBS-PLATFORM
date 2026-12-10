import fs from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { readMigrationFiles } from "drizzle-orm/migrator";
import * as schema from "../src/db/schema";
import { hashPassword } from "../src/lib/password";
import { DEFAULT_COMMITTEE_TRACKS } from "../src/lib/season-settings";

async function main() {
  const dataDir = path.resolve(process.cwd(), ".pglite-dev");
  if (fs.existsSync(dataDir)) {
    fs.rmSync(dataDir, { recursive: true, force: true });
  }

  const pg = new PGlite(dataDir);
  await pg.waitReady;

  const migrations = readMigrationFiles({ migrationsFolder: "./drizzle" });
  for (const migration of migrations) {
    await pg.exec("BEGIN;");
    try {
      for (const stmt of migration.sql) {
        const trimmed = stmt.trim();
        if (!trimmed) continue;
        await pg.exec(trimmed);
      }
      await pg.exec("COMMIT;");
    } catch (err) {
      await pg.exec("ROLLBACK;");
      throw err;
    }
  }

  const db = drizzle(pg, { schema });
  const passwordHash = await hashPassword("TestPass123!");

  // 1. Seasons (archived previous season + active current season)
  const [prevSeason] = await db
    .insert(schema.seasons)
    .values({
      name: "2025/2026",
      status: "archived",
      startDate: new Date("2025-09-01T00:00:00Z"),
      endDate: new Date("2026-06-30T00:00:00Z"),
    })
    .returning();

  const [activeSeason] = await db
    .insert(schema.seasons)
    .values({
      name: "2026/2027",
      status: "active",
      startDate: new Date("2026-09-01T00:00:00Z"),
      endDate: new Date("2027-06-30T00:00:00Z"),
    })
    .returning();

  // Tracks & Committees for active season
  const tracks = await db
    .insert(schema.committeeTracks)
    .values(
      DEFAULT_COMMITTEE_TRACKS.map((t) => ({
        seasonId: activeSeason.id,
        name: t.name,
        slug: t.slug,
        description: t.description,
        sortOrder: t.sortOrder,
      }))
    )
    .returning();

  const techTrack = tracks.find((t) => t.slug === "technical") ?? tracks[0];
  const opsTrack = tracks.find((t) => t.slug === "operations") ?? tracks[0];

  const [hrCommittee, aiCommittee, bioCommittee] = await db
    .insert(schema.committees)
    .values([
      {
        seasonId: activeSeason.id,
        trackId: opsTrack.id,
        name: "Human Resources",
        slug: "human-resources",
        category: "non_technical",
      },
      {
        seasonId: activeSeason.id,
        trackId: techTrack.id,
        name: "AI & Machine Learning",
        slug: "ai-and-machine-learning",
        category: "technical",
      },
      {
        seasonId: activeSeason.id,
        trackId: techTrack.id,
        name: "Biomedical Systems",
        slug: "biomedical-systems",
        category: "technical",
      },
    ])
    .returning();

  // 2. Demo chapter persons
  const [master, lead, checkin, regular] = await db
    .insert(schema.persons)
    .values([
      {
        email: "master@embs.local",
        phoneNumber: "+201000000001",
        fullName: "Ahmed Master Admin",
        passwordHash,
        mustChangePassword: false,
        isActive: true,
      },
      {
        email: "lead@embs.local",
        phoneNumber: "+201000000002",
        fullName: "Salma Event Lead",
        passwordHash,
        mustChangePassword: false,
        isActive: true,
      },
      {
        email: "checkin@embs.local",
        phoneNumber: "+201000000003",
        fullName: "Omar CheckIn Staff",
        passwordHash,
        mustChangePassword: false,
        isActive: true,
      },
      {
        email: "regular@embs.local",
        phoneNumber: "+201000000004",
        fullName: "Nour Regular Member",
        passwordHash,
        mustChangePassword: false,
        isActive: true,
      },
    ])
    .returning();

  await db.insert(schema.rosterMemberships).values([
    {
      seasonId: activeSeason.id,
      personId: master.id,
      committeeId: hrCommittee.id,
      role: "master_admin",
      isActive: true,
    },
    {
      seasonId: activeSeason.id,
      personId: lead.id,
      committeeId: aiCommittee.id,
      role: "member",
      isActive: true,
    },
    {
      seasonId: activeSeason.id,
      personId: checkin.id,
      committeeId: bioCommittee.id,
      role: "member",
      isActive: true,
    },
    {
      seasonId: activeSeason.id,
      personId: regular.id,
      committeeId: aiCommittee.id,
      role: "member",
      isActive: true,
    },
  ]);

  // 3. Campaigns: Archived CUBES 2025 (prev season) + Published CUBES 2026 (active season)
  await db.insert(schema.campaigns).values({
    seasonId: prevSeason.id,
    slug: "cubes-2025",
    title: "CUBES 2025",
    description: "Archived previous season summit for historical season filter testing.",
    status: "archived",
    startsAt: new Date("2025-09-20T07:00:00Z"),
    isRegistrationOpen: false,
    isBookingOpen: false,
    requiresNationalId: true,
    requiresPayment: true,
    requiresApproval: true,
    hasSessions: true,
    hasCatering: true,
    createdBy: master.id,
    archivedAt: new Date("2025-10-01T00:00:00Z"),
    archivedBy: master.id,
  });

  const [cubes2026] = await db
    .insert(schema.campaigns)
    .values({
      seasonId: activeSeason.id,
      slug: "cubes-2026",
      title: "CUBES 2026 — Biomedical Engineering Summit",
      description:
        "Cairo University Biomedical Engineering Summit hosted by IEEE EMBS CUSB.",
      locationName: "Faculty of Engineering, Cairo University — Main Auditorium",
      locationUrl: "https://maps.google.com/?q=Faculty+of+Engineering+Cairo+University",
      status: "published",
      startsAt: new Date("2026-12-20T07:00:00Z"),
      endsAt: new Date("2026-12-20T16:00:00Z"),
      registrationDeadline: new Date("2026-12-19T21:59:00Z"),
      isRegistrationOpen: true,
      isBookingOpen: true,
      maxRegistrations: 200,
      maxSessionsPerAttendee: 3,
      requiresNationalId: false, // Allows testing registration locally without Cloudinary keys too!
      requiresPayment: false,
      requiresApproval: true,
      hasSessions: true,
      hasCatering: true,
      brandingJson: {
        accentColor: "#ffc627",
        websiteUrl: "https://embs.ieeecusb.org",
        fees: {
          amount: 150,
          currency: "EGP",
          vodafoneCash: "01012345678",
          instaPay: "embs.cusb@instapay",
          instructions: "Keep a clear screenshot of your transfer receipt.",
        },
        categoryBookingCaps: {
          Career: 1,
        },
      },
      customFieldsJson: [
        {
          key: "linkedin_url",
          label: "LinkedIn Profile",
          type: "text",
          required: false,
          validator: "url",
          helpText: "Optional — helpful for CV Review mentors.",
        },
        {
          key: "tshirt_size",
          label: "T-Shirt Size",
          type: "select",
          options: ["S", "M", "L", "XL"],
          required: true,
        },
        {
          key: "ieee_member_id",
          label: "IEEE Member ID (Review Required)",
          type: "text",
          required: false,
          validator: "numeric",
          requiresReview: true,
          helpText: "Enter your 8-digit IEEE membership number if applicable.",
        },
      ],
      createdBy: master.id,
      updatedBy: master.id,
    })
    .returning();

  // Assign event staff
  await db.insert(schema.eventStaff).values([
    {
      campaignId: cubes2026.id,
      personId: lead.id,
      role: "lead",
      assignedBy: master.id,
    },
    {
      campaignId: cubes2026.id,
      personId: checkin.id,
      role: "checkin",
      assignedBy: lead.id,
    },
  ]);

  // Sessions: 2 plain workshops + 1 slot-based Career session
  const [ws1, ws2, cvReview] = await db
    .insert(schema.campaignSessions)
    .values([
      {
        campaignId: cubes2026.id,
        name: "AI in Medical Imaging",
        category: "Workshop",
        date: new Date("2026-12-20T08:00:00Z"),
        durationMinutes: 90,
        description: "Hands-on segmentation & DICOM deep learning workshop.",
        location: "SBME Building — Hall 3201",
        instructorName: "Dr. Ahmed Hassan",
        bookingLimit: 40,
        slotDurationMinutes: 0,
        parallelCapacity: 1,
        isShown: true,
        createdBy: lead.id,
      },
      {
        campaignId: cubes2026.id,
        name: "Wearable Biosensors Lab",
        category: "Workshop",
        date: new Date("2026-12-20T10:30:00Z"),
        durationMinutes: 90,
        description: "Build and filter live EMG/PPG analog front-ends.",
        location: "Biomedical Lab 2 (Ground Floor)",
        instructorName: "Eng. Salma Nabil",
        bookingLimit: 30,
        slotDurationMinutes: 0,
        parallelCapacity: 1,
        isShown: true,
        createdBy: lead.id,
      },
      {
        campaignId: cubes2026.id,
        name: "1-on-1 CV Review",
        category: "Career",
        date: new Date("2026-12-20T09:00:00Z"),
        durationMinutes: 60,
        description: "15-minute individual CV review with industry engineers.",
        location: "Career Lounge — Room 104",
        bookingLimit: 8,
        slotDurationMinutes: 15,
        parallelCapacity: 2,
        isShown: true,
        createdBy: lead.id,
      },
    ])
    .returning();

  // Lookup Cairo University & Engineering
  const [cu] = await db
    .select()
    .from(schema.universities)
    .limit(1);
  const [eng] = await db
    .select()
    .from(schema.faculties)
    .limit(1);

  // Sample Attendees: Approved+Booked, Approved+CheckedIn, and Pending Review
  const [attApproved, attCheckedIn, attPending] = await db
    .insert(schema.eventRegistrations)
    .values([
      {
        campaignId: cubes2026.id,
        name: "Mariam Tarek",
        email: "mariam@cu.edu.eg",
        phone: "+201012345678",
        nationalId: "30205120101234",
        isMale: false,
        universityId: cu.id,
        facultyId: eng.id,
        major: "Systems and Biomedical Engineering",
        customAnswersJson: { tshirt_size: "M", linkedin_url: "https://linkedin.com/in/mariam" },
        approvedAt: new Date("2026-12-08T10:00:00Z"),
        approvedBy: lead.id,
        lastEmailStatus: "sent",
        lastEmailAt: new Date("2026-12-08T10:00:05Z"),
      },
      {
        campaignId: cubes2026.id,
        name: "Youssef Khaled",
        email: "youssef@cu.edu.eg",
        phone: "+201122334455",
        nationalId: "30109150105678",
        isMale: true,
        universityId: cu.id,
        facultyId: eng.id,
        major: "Computer Engineering",
        customAnswersJson: { tshirt_size: "L" },
        approvedAt: new Date("2026-12-07T12:00:00Z"),
        approvedBy: lead.id,
        confirmedAt: new Date("2026-12-09T08:30:00Z"),
        confirmedBy: checkin.id,
        cateringReceivedAt: new Date("2026-12-09T11:15:00Z"),
        cateringReceivedBy: checkin.id,
        lastEmailStatus: "failed",
        lastEmailAt: new Date("2026-12-07T12:00:05Z"),
        lastEmailError: "SMTP connection timeout (demo error for testing Retry Email)",
      },
      {
        campaignId: cubes2026.id,
        name: "Hana Mostafa",
        email: "hana@cu.edu.eg",
        phone: "+201233445566",
        nationalId: "30304200109876",
        isMale: false,
        universityId: cu.id,
        facultyId: eng.id,
        major: "Biomedical Engineering",
        customAnswersJson: { tshirt_size: "S", ieee_member_id: "98765432" },
        approvedAt: null,
      },
    ])
    .returning();

  // Sample Bookings for Mariam (great for testing QR scan card!)
  await db.insert(schema.eventBookings).values([
    {
      registrationId: attApproved.id,
      sessionId: ws1.id,
      slotStart: null,
    },
    {
      registrationId: attApproved.id,
      sessionId: cvReview.id,
      slotStart: new Date("2026-12-20T09:15:00Z"),
    },
  ]);

  // Sample Organizers (1 chapter member + 1 external volunteer)
  await db.insert(schema.eventOrganizers).values([
    {
      campaignId: cubes2026.id,
      personId: lead.id,
      name: lead.fullName,
      position: "Event Lead",
      university: "Cairo University",
      major: "SBME",
      createdBy: master.id,
    },
    {
      campaignId: cubes2026.id,
      personId: null,
      name: "Karim External Usher",
      position: "Registration Desk Volunteer",
      nationalId: "30201010101234",
      university: "Ain Shams University",
      major: "Mechatronics",
      createdBy: lead.id,
    },
  ]);

  // Sample Audit Logs
  await db.insert(schema.eventAuditLogs).values([
    {
      campaignId: cubes2026.id,
      actorPersonId: master.id,
      action: "campaign.created",
      targetType: "campaign",
      targetId: cubes2026.id,
      targetLabel: cubes2026.title,
      metadataJson: { slug: cubes2026.slug },
    },
    {
      campaignId: cubes2026.id,
      actorPersonId: lead.id,
      action: "registration.approved",
      targetType: "registration",
      targetId: attApproved.id,
      targetLabel: `${attApproved.name} (${attApproved.email})`,
    },
    {
      campaignId: cubes2026.id,
      actorPersonId: checkin.id,
      action: "registration.checked_in",
      targetType: "registration",
      targetId: attCheckedIn.id,
      targetLabel: `${attCheckedIn.name} (${attCheckedIn.email})`,
    },
  ]);

  console.log("Local PGlite dev database seeded successfully!");
  console.log(`QR_CHECKIN_SAMPLE_URL=/events-admin/cubes-2026/attendees/${attApproved.id}`);
  console.log(`PENDING_ATTENDEE_ID=${attPending.id}`);
  console.log(`WORKSHOP_1_ID=${ws1.id}`);
  console.log(`WORKSHOP_2_ID=${ws2.id}`);
  console.log(`CV_REVIEW_ID=${cvReview.id}`);

  await pg.close();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
