import {
  db,
  withTransaction,
} from "@/db";
import * as schema from "@/db/schema";
import {
  and,
  eq,
  inArray,
} from "drizzle-orm";

import {
  hashPassword,
  getDefaultMemberPassword,
} from "@/lib/password";
import {
  normalizeEmail,
  type MembershipRole,
} from "@/lib/auth-helpers";
import { normalizePhoneNumber } from "@/lib/phone";
import {
  canAssignAttendeeInstructors,
  canAssignRoles,
} from "@/lib/permissions";
import { parseRosterCsv } from "@/services/hr.service";
import { ensureHrCommitteeForSeason } from "../committees.service";
import {
  getDirectorTrackCommitteeIds,
  resolveActiveSeason,
  resolveMutableSeason,
  sanitizeDbError,
} from "../helpers";
import {
  HR_ROLE_ONLY_COMMITTEE_ERROR,
  type RosterActor,
} from "./helpers";

export async function bulkImportRosterAsActor(
  csvContent: string,
  actor: RosterActor
): Promise<{
  ok: boolean;
  importedCount?: number;
  skippedCount?: number;
  imported?: Array<{
    id: string;
    personId: string;
    fullName: string;
    email: string;
    phoneNumber?: string | null;
    role: MembershipRole;
    committeeId: string | null;
    trackedCommitteeId?: string | null;
    trackedCommitteeIds?: string[];
    tempPassword?: string;
  }>;
  errors?: string[];
  error?: string;
}> {
  if (!canAssignRoles(actor.profile.role)) {
    return {
      ok: false,
      error:
        "Unauthorized: only Master Admin can bulk import roster members.",
    };
  }

  const parsed = parseRosterCsv(csvContent);
  if (parsed.validRecords.length === 0) {
    return {
      ok: false,
      error:
        parsed.errors.length > 0
          ? `No valid rows found (${parsed.errors.length} error(s)).`
          : "CSV contains no records to import.",
    };
  }

  const seasonRes = await resolveMutableSeason();
  if (!seasonRes.ok) return { ok: false, error: seasonRes.error };
  const seasonId = seasonRes.season.id;

  const committees = await db
    .select()
    .from(schema.committees)
    .where(
      and(
        eq(schema.committees.seasonId, seasonId),
        eq(schema.committees.isActive, true)
      )
    );
  const committeeBySlug = new Map(
    committees.map((c) => [c.slug.toLowerCase(), c.id])
  );

  const imported: Array<{
    id: string;
    personId: string;
    fullName: string;
    email: string;
    phoneNumber?: string | null;
    role: MembershipRole;
    committeeId: string | null;
    trackedCommitteeId?: string | null;
    trackedCommitteeIds?: string[];
    tempPassword?: string;
  }> = [];
  const rowErrors: string[] = parsed.errors.map(
    (e) => `Line ${e.line}: ${e.message}`
  );
  let skippedCount = parsed.errors.length;

  for (const rec of parsed.validRecords) {
    const committeeId = rec.committeeSlug
      ? committeeBySlug.get(rec.committeeSlug.toLowerCase()) ?? null
      : null;

    if (rec.committeeSlug && !committeeId) {
      skippedCount++;
      rowErrors.push(
        `Unknown committee slug "${rec.committeeSlug}" for ${rec.email}`
      );
      continue;
    }

    try {
      const rowImported = await withTransaction(async (tx) => {
        const [existingPerson] = await tx
          .select()
          .from(schema.persons)
          .where(eq(schema.persons.email, rec.email))
          .limit(1);

        let personId: string;
        let personFullName: string;
        let personPhoneNumber: string | null = null;
        let tempPassword: string | undefined;

        const normalizedCsvPhone = rec.phoneNumber
          ? normalizePhoneNumber(rec.phoneNumber)
          : null;

        if (existingPerson) {
          personId = existingPerson.id;
          personFullName = existingPerson.fullName;
          personPhoneNumber = existingPerson.phoneNumber ?? null;
          if (!existingPerson.phoneNumber && normalizedCsvPhone) {
            await tx
              .update(schema.persons)
              .set({ phoneNumber: normalizedCsvPhone, updatedAt: new Date() })
              .where(eq(schema.persons.id, existingPerson.id));
            personPhoneNumber = normalizedCsvPhone;
          }
        } else {
          tempPassword = getDefaultMemberPassword();
          const [createdPerson] = await tx
            .insert(schema.persons)
            .values({
              email: rec.email,
              phoneNumber: normalizedCsvPhone,
              fullName: rec.fullName,
              passwordHash: hashPassword(tempPassword),
              mustChangePassword: true,
              isActive: true,
            })
            .returning();
          personId = createdPerson.id;
          personFullName = createdPerson.fullName;
          personPhoneNumber = createdPerson.phoneNumber ?? null;
        }

        let membershipCommitteeId =
          rec.role === "director" || rec.role === "master_admin"
            ? null
            : committeeId;
        let membershipTrackedCommitteeId: string | null = null;
        if (rec.role === "hr_admin") {
          const hrComm = await ensureHrCommitteeForSeason(seasonId, tx);
          membershipCommitteeId = hrComm.id;
        } else if (rec.role === "hr_member") {
          const hrComm = await ensureHrCommitteeForSeason(seasonId, tx);
          membershipTrackedCommitteeId =
            committeeId && committeeId !== hrComm.id ? committeeId : null;
          membershipCommitteeId = hrComm.id;
        } else if (
          (rec.role === "member" || rec.role === "committee_head") &&
          membershipCommitteeId
        ) {
          const hrComm = await ensureHrCommitteeForSeason(seasonId, tx);
          if (membershipCommitteeId === hrComm.id) {
            throw new Error(HR_ROLE_ONLY_COMMITTEE_ERROR);
          }
        }

        const [inserted] = await tx
          .insert(schema.rosterMemberships)
          .values({
            seasonId,
            personId,
            role: rec.role,
            committeeId: membershipCommitteeId,
            trackedCommitteeId: membershipTrackedCommitteeId,
            isActive: true,
          })
          .returning();

        if (rec.role === "hr_member" && membershipTrackedCommitteeId) {
          await tx
            .insert(schema.hrMemberTrackedCommittees)
            .values({
              seasonId,
              membershipId: inserted.id,
              committeeId: membershipTrackedCommitteeId,
            })
            .onConflictDoNothing();
        }

        return {
          id: inserted.id,
          personId,
          fullName: personFullName,
          email: rec.email,
          phoneNumber: personPhoneNumber,
          role: inserted.role as MembershipRole,
          committeeId: inserted.committeeId,
          trackedCommitteeId: inserted.trackedCommitteeId,
          ...(inserted.trackedCommitteeId
            ? { trackedCommitteeIds: [inserted.trackedCommitteeId] }
            : {}),
          ...(tempPassword ? { tempPassword } : {}),
        };
      });

      imported.push(rowImported);
    } catch (err) {
      skippedCount++;
      rowErrors.push(
        `Failed to import ${rec.email}: ${sanitizeDbError(err, "database error")}`
      );
    }
  }

  return {
    ok: imported.length > 0,
    importedCount: imported.length,
    skippedCount,
    imported,
    errors: rowErrors,
    error:
      imported.length === 0
        ? rowErrors[0] ?? "No members were imported."
        : undefined,
  };
}

export async function assignCommitteeAttendeeInstructorAsActor(
  input: {
    committeeId: string;
    membershipId: string;
  },
  actor: RosterActor
): Promise<{ ok: boolean; id?: string; error?: string }> {
  if (
    !canAssignAttendeeInstructors(
      {
        role: actor.profile.role,
        committeeId: actor.profile.committeeId ?? null,
      },
      input.committeeId
    )
  ) {
    return {
      ok: false,
      error:
        "Unauthorized: only Master Admin, overseeing Directors, or the Committee Head can assign workshop instructors.",
    };
  }

  try {
    const seasonRes = await resolveActiveSeason();
    if (!seasonRes.ok) return { ok: false, error: seasonRes.error };
    const seasonId = seasonRes.season.id;

    const directorTrackIds = await getDirectorTrackCommitteeIds(
      seasonId,
      actor.profile.role,
      actor.profile.managedTrackId
    );
    if (directorTrackIds && !directorTrackIds.has(input.committeeId)) {
      return {
        ok: false,
        error:
          "Unauthorized: Track Directors can only assign workshop instructors within their managed track.",
      };
    }

    const [committee] = await db
      .select({ id: schema.committees.id })
      .from(schema.committees)
      .where(
        and(
          eq(schema.committees.id, input.committeeId),
          eq(schema.committees.seasonId, seasonId),
          eq(schema.committees.isActive, true)
        )
      )
      .limit(1);
    if (!committee) {
      return { ok: false, error: "Committee not found in the active season." };
    }

    const [member] = await db
      .select({
        id: schema.rosterMemberships.id,
        role: schema.rosterMemberships.role,
        committeeId: schema.rosterMemberships.committeeId,
        isActive: schema.rosterMemberships.isActive,
        personIsActive: schema.persons.isActive,
      })
      .from(schema.rosterMemberships)
      .innerJoin(
        schema.persons,
        eq(schema.rosterMemberships.personId, schema.persons.id)
      )
      .where(
        and(
          eq(schema.rosterMemberships.id, input.membershipId),
          eq(schema.rosterMemberships.seasonId, seasonId)
        )
      )
      .limit(1);

    if (!member || !member.isActive || !member.personIsActive) {
      return { ok: false, error: "Active member not found in the active season." };
    }
    if (member.role !== "member") {
      return {
        ok: false,
        error:
          "Only regular committee members can be assigned as Workshop Instructors (heads and directors already have access).",
      };
    }
    if (member.committeeId !== committee.id) {
      return {
        ok: false,
        error:
          "Workshop instructors must belong to the selected committee.",
      };
    }

    const [inserted] = await db
      .insert(schema.committeeAttendeeInstructors)
      .values({
        seasonId,
        committeeId: committee.id,
        membershipId: member.id,
        assignedBy: actor.profile.id ?? null,
      })
      .onConflictDoNothing()
      .returning({ id: schema.committeeAttendeeInstructors.id });

    return { ok: true, id: inserted?.id };
  } catch (err: unknown) {
    return {
      ok: false,
      error: sanitizeDbError(err, "Failed to assign workshop instructor."),
    };
  }
}

export async function removeCommitteeAttendeeInstructorAsActor(
  input: {
    committeeId: string;
    membershipId: string;
  },
  actor: RosterActor
): Promise<{ ok: boolean; error?: string }> {
  if (
    !canAssignAttendeeInstructors(
      {
        role: actor.profile.role,
        committeeId: actor.profile.committeeId ?? null,
      },
      input.committeeId
    )
  ) {
    return {
      ok: false,
      error:
        "Unauthorized: only Master Admin, overseeing Directors, or the Committee Head can remove workshop instructors.",
    };
  }

  try {
    const seasonRes = await resolveActiveSeason();
    if (!seasonRes.ok) return { ok: false, error: seasonRes.error };

    const directorTrackIds = await getDirectorTrackCommitteeIds(
      seasonRes.season.id,
      actor.profile.role,
      actor.profile.managedTrackId
    );
    if (directorTrackIds && !directorTrackIds.has(input.committeeId)) {
      return {
        ok: false,
        error:
          "Unauthorized: Track Directors can only manage workshop instructors within their managed track.",
      };
    }

    await db
      .delete(schema.committeeAttendeeInstructors)
      .where(
        and(
          eq(schema.committeeAttendeeInstructors.seasonId, seasonRes.season.id),
          eq(schema.committeeAttendeeInstructors.committeeId, input.committeeId),
          eq(schema.committeeAttendeeInstructors.membershipId, input.membershipId)
        )
      );

    return { ok: true };
  } catch (err: unknown) {
    return {
      ok: false,
      error: sanitizeDbError(err, "Failed to remove workshop instructor."),
    };
  }
}

/**
 * Enrolls approved registrants from an Event campaign into a committee as active
 * `attendee` memberships in the active season. Idempotently reuses existing `persons`
 * by email/phone and links `event_registrations.enrolled_membership_id`.
 */
export async function enrollCampaignRegistrantsAsAttendeesAsActor(
  input: {
    campaignId: string;
    committeeId: string;
    registrationIds?: string[];
  },
  actor: RosterActor
): Promise<{
  ok: boolean;
  enrolledCount?: number;
  skippedCount?: number;
  createdAccounts?: Array<{
    fullName: string;
    email: string;
    tempPassword: string;
    membershipId: string;
  }>;
  error?: string;
}> {
  if (!canAssignRoles(actor.profile.role)) {
    return {
      ok: false,
      error:
        "Unauthorized: only Master Admin can enroll event registrants as workshop attendees.",
    };
  }

  try {
    const seasonRes = await resolveActiveSeason();
    if (!seasonRes.ok) return { ok: false, error: seasonRes.error };
    const seasonId = seasonRes.season.id;

    const [committee] = await db
      .select({ id: schema.committees.id })
      .from(schema.committees)
      .where(
        and(
          eq(schema.committees.id, input.committeeId),
          eq(schema.committees.seasonId, seasonId),
          eq(schema.committees.isActive, true)
        )
      )
      .limit(1);
    if (!committee) {
      return { ok: false, error: "Selected committee was not found in the active season." };
    }

    const registrations = await db
      .select({
        id: schema.eventRegistrations.id,
        name: schema.eventRegistrations.name,
        email: schema.eventRegistrations.email,
        phone: schema.eventRegistrations.phone,
        approvedAt: schema.eventRegistrations.approvedAt,
        enrolledMembershipId: schema.eventRegistrations.enrolledMembershipId,
      })
      .from(schema.eventRegistrations)
      .where(
        input.registrationIds && input.registrationIds.length > 0
          ? and(
              eq(schema.eventRegistrations.campaignId, input.campaignId),
              inArray(schema.eventRegistrations.id, input.registrationIds)
            )
          : eq(schema.eventRegistrations.campaignId, input.campaignId)
      );

    const eligibleRegs = registrations.filter((r) => Boolean(r.approvedAt));
    let enrolledCount = 0;
    let skippedCount = 0;
    const createdAccounts: Array<{
      fullName: string;
      email: string;
      tempPassword: string;
      membershipId: string;
    }> = [];

    for (const reg of eligibleRegs) {
      const normalizedEmail = normalizeEmail(reg.email);
      if (!normalizedEmail || !normalizedEmail.includes("@")) {
        skippedCount += 1;
        continue;
      }

      const normalizedPhone = reg.phone ? normalizePhoneNumber(reg.phone) : null;

      let [person] = await db
        .select()
        .from(schema.persons)
        .where(eq(schema.persons.email, normalizedEmail))
        .limit(1);

      let newTempPassword: string | null = null;
      if (!person) {
        const defaultPw = getDefaultMemberPassword();
        const pwHash = await hashPassword(defaultPw);
        // Only attach normalized phone if unused by another person
        let safePhone = normalizedPhone;
        if (safePhone) {
          const [conflict] = await db
            .select({ id: schema.persons.id })
            .from(schema.persons)
            .where(eq(schema.persons.phoneNumber, safePhone))
            .limit(1);
          if (conflict) safePhone = null;
        }
        const [created] = await db
          .insert(schema.persons)
          .values({
            email: normalizedEmail,
            phoneNumber: safePhone,
            fullName: reg.name.trim() || normalizedEmail,
            passwordHash: pwHash,
            mustChangePassword: true,
            isActive: true,
          })
          .returning();
        person = created;
        newTempPassword = defaultPw;
      } else if (!person.isActive) {
        await db
          .update(schema.persons)
          .set({ isActive: true, updatedAt: new Date() })
          .where(eq(schema.persons.id, person.id));
      }

      const [existingHat] = await db
        .select({
          id: schema.rosterMemberships.id,
          isActive: schema.rosterMemberships.isActive,
        })
        .from(schema.rosterMemberships)
        .where(
          and(
            eq(schema.rosterMemberships.seasonId, seasonId),
            eq(schema.rosterMemberships.personId, person.id),
            eq(schema.rosterMemberships.role, "attendee"),
            eq(schema.rosterMemberships.committeeId, committee.id)
          )
        )
        .limit(1);

      let membershipId: string;
      if (existingHat) {
        membershipId = existingHat.id;
        if (!existingHat.isActive) {
          await db
            .update(schema.rosterMemberships)
            .set({ isActive: true })
            .where(eq(schema.rosterMemberships.id, existingHat.id));
          enrolledCount += 1;
        } else {
          skippedCount += 1;
        }
      } else {
        const [createdHat] = await db
          .insert(schema.rosterMemberships)
          .values({
            seasonId,
            personId: person.id,
            committeeId: committee.id,
            role: "attendee",
            isActive: true,
          })
          .returning({ id: schema.rosterMemberships.id });
        membershipId = createdHat.id;
        enrolledCount += 1;
        if (newTempPassword) {
          createdAccounts.push({
            fullName: person.fullName,
            email: person.email,
            tempPassword: newTempPassword,
            membershipId,
          });
        }
      }

      if (reg.enrolledMembershipId !== membershipId) {
        await db
          .update(schema.eventRegistrations)
          .set({ enrolledMembershipId: membershipId })
          .where(eq(schema.eventRegistrations.id, reg.id));
      }
    }

    await db
      .update(schema.campaigns)
      .set({ targetCommitteeId: committee.id })
      .where(eq(schema.campaigns.id, input.campaignId));

    return { ok: true, enrolledCount, skippedCount, createdAccounts };
  } catch (err: unknown) {
    return {
      ok: false,
      error: sanitizeDbError(
        err,
        "Failed to enroll campaign registrants as attendees."
      ),
    };
  }
}
