import { afterAll, describe, expect, it } from "vitest";
import { and, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import * as schema from "@/db/schema";
import { hashPassword } from "@/lib/password";
import { parseRosterCsv } from "@/services/hr.service";
import {
  assignMemberRoleAsActor,
  bulkImportRosterAsActor,
} from "@/services/hr-ops/roster.service";
import {
  computeHrActionableWorkCount,
  getHrNavNotifications,
} from "@/services/notifications.service";
import { listEligibleContextsForPerson } from "@/services/context.service";
import { getOperationalUserProfile } from "@/services/member.service";

const RUN_ID = `w5-${Date.now()}`;

describe("Wave 5: CSV phone validation, role transitions, inactive committee filtering, and notification scoping", () => {
  const createdPersonIds: string[] = [];
  const createdCommitteeIds: string[] = [];
  const createdFeedbackIds: string[] = [];

  afterAll(async () => {
    if (createdFeedbackIds.length > 0) {
      await db
        .delete(schema.hrFeedback)
        .where(inArray(schema.hrFeedback.id, createdFeedbackIds));
    }
    if (createdPersonIds.length > 0) {
      await db
        .delete(schema.rosterMemberships)
        .where(inArray(schema.rosterMemberships.personId, createdPersonIds));
      await db
        .delete(schema.persons)
        .where(inArray(schema.persons.id, createdPersonIds));
    }
    if (createdCommitteeIds.length > 0) {
      await db
        .delete(schema.committees)
        .where(inArray(schema.committees.id, createdCommitteeIds));
    }
  });

  it("parseRosterCsv rejects invalid non-empty phones and normalizes valid ones", () => {
    const csv = [
      "full_name,email,committee_slug,role,phone_number",
      `Valid User,valid.${RUN_ID}@cu.edu.eg,ai-ml,member,01012345678`,
      `Bad Phone User,badphone.${RUN_ID}@cu.edu.eg,ai-ml,member,not-a-phone`,
      `No Phone User,nophone.${RUN_ID}@cu.edu.eg,ai-ml,member,`,
    ].join("\n");

    const res = parseRosterCsv(csv);
    expect(res.errors).toHaveLength(1);
    expect(res.errors[0].line).toBe(3);
    expect(res.errors[0].message).toMatch(/phone/i);
    expect(res.validRecords).toHaveLength(2);
    expect(res.validRecords[0].phoneNumber).toBe("+201012345678");
    expect(res.validRecords[1].phoneNumber).toBeUndefined();
  });

  it("computeHrActionableWorkCount excludes non-member submissions for committee_head and hr_member", () => {
    const submissions = [
      {
        submissionId: "sub-member",
        membershipId: "m-mem",
        personId: "p-mem",
        workType: "assignment" as const,
        completionMode: "self_report" as const,
        taskCommitteeId: "comm-ai",
        memberCommitteeId: "comm-ai",
        memberRole: "member" as const,
        submittedAt: new Date(),
        gradedAt: null,
      },
      {
        submissionId: "sub-head",
        membershipId: "m-other-head",
        personId: "p-other-head",
        workType: "assignment" as const,
        completionMode: "self_report" as const,
        taskCommitteeId: "comm-ai",
        memberCommitteeId: "comm-ai",
        memberRole: "committee_head" as const,
        submittedAt: new Date(),
        gradedAt: null,
      },
      {
        submissionId: "sub-hr-task-on-head",
        membershipId: "m-other-head",
        personId: "p-other-head",
        workType: "task" as const,
        completionMode: "hr_only" as const,
        taskCommitteeId: "comm-ai",
        memberCommitteeId: "comm-ai",
        memberRole: "committee_head" as const,
        submittedAt: null,
        gradedAt: null,
      },
    ];

    const headCount = computeHrActionableWorkCount({
      actor: {
        id: "m-head-actor",
        personId: "p-head-actor",
        email: "head@cu.edu.eg",
        role: "committee_head",
        committeeId: "comm-ai",
        trackedCommitteeId: null,
      },
      submissions,
      directorTrackCommitteeIds: null,
    });
    expect(headCount).toBe(1);

    const hrMemberCount = computeHrActionableWorkCount({
      actor: {
        id: "m-hr-actor",
        personId: "p-hr-actor",
        email: "hr@cu.edu.eg",
        role: "hr_member",
        committeeId: "comm-hr",
        trackedCommitteeId: "comm-ai",
      },
      submissions,
      directorTrackCommitteeIds: null,
    });
    expect(hrMemberCount).toBe(0);
  });

  it("handles bulk import skippedCount/master_admin/hr_member fields, role demotion cleanup, nav feedback scoping, and inactive committee filtering", async () => {
    const [activeSeason] = await db
      .select()
      .from(schema.seasons)
      .where(eq(schema.seasons.status, "active"))
      .limit(1);
    if (!activeSeason) throw new Error("No active season found");

    const committees = await db
      .select()
      .from(schema.committees)
      .where(
        and(
          eq(schema.committees.seasonId, activeSeason.id),
          eq(schema.committees.isActive, true)
        )
      );
    const aiComm = committees.find((c) => c.slug !== "human-resources");
    if (!aiComm) throw new Error("No non-HR active committee found");

    // Create master actor + temporary persons
    const [masterPerson, headActorPerson, peerHeadPerson, hrMemberPerson] =
      await db
        .insert(schema.persons)
        .values([
          {
            fullName: `W5 Master ${RUN_ID}`,
            email: `w5master.${RUN_ID}@cu.edu.eg`,
            passwordHash: hashPassword("Pass123!"),
            isActive: true,
          },
          {
            fullName: `W5 Head ${RUN_ID}`,
            email: `w5head.${RUN_ID}@cu.edu.eg`,
            passwordHash: hashPassword("Pass123!"),
            isActive: true,
          },
          {
            fullName: `W5 PeerHead ${RUN_ID}`,
            email: `w5peerhead.${RUN_ID}@cu.edu.eg`,
            passwordHash: hashPassword("Pass123!"),
            isActive: true,
          },
          {
            fullName: `W5 HRMem ${RUN_ID}`,
            email: `w5hrmem.${RUN_ID}@cu.edu.eg`,
            passwordHash: hashPassword("Pass123!"),
            isActive: true,
          },
        ])
        .returning();
    createdPersonIds.push(
      masterPerson.id,
      headActorPerson.id,
      peerHeadPerson.id,
      hrMemberPerson.id
    );

    const [masterMem, headMem, peerHeadMem, hrMem] = await db
      .insert(schema.rosterMemberships)
      .values([
        {
          seasonId: activeSeason.id,
          personId: masterPerson.id,
          role: "master_admin",
          isActive: true,
        },
        {
          seasonId: activeSeason.id,
          personId: headActorPerson.id,
          role: "committee_head",
          committeeId: aiComm.id,
          isActive: true,
        },
        {
          seasonId: activeSeason.id,
          personId: peerHeadPerson.id,
          role: "committee_head",
          committeeId: aiComm.id,
          isActive: true,
        },
        {
          seasonId: activeSeason.id,
          personId: hrMemberPerson.id,
          role: "hr_member",
          trackedCommitteeId: aiComm.id,
          isActive: true,
        },
      ])
      .returning();

    const masterActor = {
      profile: {
        id: masterMem.id,
        personId: masterPerson.id,
        email: masterPerson.email,
        role: "master_admin" as const,
      },
    };

    // 1. Bulk import with 1 parse error (bad phone), 1 master_admin with committee slug, 1 hr_member with committee slug
    const uniquePhone = `010${String(Date.now()).slice(-8)}`;
    const csv = [
      "full_name,email,committee_slug,role,phone_number",
      `W5 Imported Master,w5impmaster.${RUN_ID}@cu.edu.eg,${aiComm.slug},master_admin,${uniquePhone}`,
      `W5 Imported HR,w5imphr.${RUN_ID}@cu.edu.eg,${aiComm.slug},hr_member,`,
      `W5 Bad Phone,w5bad.${RUN_ID}@cu.edu.eg,${aiComm.slug},member,abc`,
    ].join("\n");

    const importRes = await bulkImportRosterAsActor(csv, masterActor);
    importRes.imported?.forEach((i) => createdPersonIds.push(i.personId));
    expect(importRes.ok, importRes.error).toBe(true);
    expect(importRes.importedCount).toBe(2);
    expect(importRes.skippedCount).toBe(1);
    expect(importRes.errors?.length).toBeGreaterThanOrEqual(1);

    const importedMaster = importRes.imported?.find(
      (i) => i.email === `w5impmaster.${RUN_ID}@cu.edu.eg`
    );
    const importedHr = importRes.imported?.find(
      (i) => i.email === `w5imphr.${RUN_ID}@cu.edu.eg`
    );

    expect(importedMaster?.committeeId).toBeNull();
    expect(importedHr?.trackedCommitteeId).toBe(aiComm.id);
    expect(importedHr?.trackedCommitteeIds).toEqual([aiComm.id]);

    // 2. assignMemberRoleAsActor to attendee/master_admin clears committeeId = null
    const toAttendee = await assignMemberRoleAsActor(
      peerHeadMem.id,
      "attendee",
      masterActor
    );
    expect(toAttendee.ok).toBe(true);
    const [attRow] = await db
      .select()
      .from(schema.rosterMemberships)
      .where(eq(schema.rosterMemberships.id, peerHeadMem.id));
    expect(attRow.committeeId).toBeNull();

    // Restore to committee_head for feedback test, then test master_admin clearing
    await db
      .update(schema.rosterMemberships)
      .set({ role: "committee_head", committeeId: aiComm.id })
      .where(eq(schema.rosterMemberships.id, peerHeadMem.id));

    // 3. Feedback nav notification scoping for committee_head & hr_member seenKey
    const [fb] = await db
      .insert(schema.hrFeedback)
      .values({
        seasonId: activeSeason.id,
        membershipId: peerHeadMem.id,
        createdBy: masterMem.id,
        category: "recognition",
        content: "Great leadership on sprint",
        isPublished: true,
        isWarning: false,
      })
      .returning();
    createdFeedbackIds.push(fb.id);

    const headNav = await getHrNavNotifications({
      id: headMem.id,
      personId: headActorPerson.id,
      fullName: headActorPerson.fullName,
      email: headActorPerson.email,
      role: "committee_head",
      committeeId: aiComm.id,
      committeeName: aiComm.name,
      trackedCommitteeId: null,
      managedTrackId: null,
      seasonId: activeSeason.id,
    });
    expect(headNav["/hr/feedback"]).toBeUndefined();

    // Also add published feedback for hrMember test (using importedHr or a new regular member? Reuse peerHead? No, hrMember only tracks aiComm -> wait: let's set peerHead temporarily to member to verify hrMember seenKey!)
    await db
      .update(schema.rosterMemberships)
      .set({ role: "member", committeeId: aiComm.id })
      .where(eq(schema.rosterMemberships.id, peerHeadMem.id));

    const hrNav = await getHrNavNotifications({
      id: hrMem.id,
      personId: hrMemberPerson.id,
      fullName: hrMemberPerson.fullName,
      email: hrMemberPerson.email,
      role: "hr_member",
      committeeId: null,
      trackedCommitteeId: aiComm.id,
      trackedCommitteeName: aiComm.name,
      managedTrackId: null,
      seasonId: activeSeason.id,
    });
    expect(hrNav["/hr/feedback"]?.seenKey).toBe(
      `hr_feedback:${hrMem.id}:${aiComm.id}`
    );

    // Reassign peerHead -> master_admin clears committeeId = null
    const toMaster = await assignMemberRoleAsActor(
      peerHeadMem.id,
      "master_admin",
      masterActor
    );
    expect(toMaster.ok).toBe(true);
    const [masteredRow] = await db
      .select()
      .from(schema.rosterMemberships)
      .where(eq(schema.rosterMemberships.id, peerHeadMem.id));
    expect(masteredRow.committeeId).toBeNull();

    // 4. Deactivated committees excluded from context.service & member.service tracked committees
    const [inactiveComm] = await db
      .insert(schema.committees)
      .values({
        seasonId: activeSeason.id,
        name: `Inactive Comm ${RUN_ID}`,
        slug: `inactive-${RUN_ID}`,
        category: "technical",
        isActive: false,
      })
      .returning();
    createdCommitteeIds.push(inactiveComm.id);

    // Point hrMem legacy column + join table at inactiveComm alongside aiComm
    await db
      .update(schema.rosterMemberships)
      .set({ trackedCommitteeId: inactiveComm.id })
      .where(eq(schema.rosterMemberships.id, hrMem.id));
    await db.insert(schema.hrMemberTrackedCommittees).values({
      seasonId: activeSeason.id,
      membershipId: hrMem.id,
      committeeId: inactiveComm.id,
    });

    const contexts = await listEligibleContextsForPerson(hrMemberPerson.id);
    const hrCtx = contexts.find((c) => c.membershipId === hrMem.id);
    expect(hrCtx).toBeDefined();
    expect(hrCtx?.trackedCommittees?.some((c) => c.id === inactiveComm.id) ?? false).toBe(
      false
    );

    const profile = await getOperationalUserProfile(hrMem.id, inactiveComm.id);
    expect(
      profile?.trackedCommittees?.some((c) => c.id === inactiveComm.id)
    ).toBe(false);
    expect(profile?.trackedCommitteeId).toBeNull();
  });
});
