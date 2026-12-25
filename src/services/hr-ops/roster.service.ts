import { db, withTransaction } from "@/db";
import * as schema from "@/db/schema";
import { and, eq, inArray, isNull, ne } from "drizzle-orm";
import { resetPersonPassword } from "@/services/auth-password.service";
import { hashPassword, getDefaultMemberPassword } from "@/lib/password";
import { normalizeEmail, type MembershipRole } from "@/lib/auth-helpers";
import { normalizePhoneNumber } from "@/lib/phone";
import {
  canAssignAttendeeInstructors,
  canAssignHrCommittees,
  canAssignRoles,
} from "@/lib/permissions";
import { parseRosterCsv } from "@/services/hr.service";
import { ensureHrCommitteeForSeason } from "./committees.service";
import {
  getDirectorTrackCommitteeIds,
  isSamePersonOrMembership,
  resolveActiveSeason,
  resolveMutableSeason,
  sanitizeDbError,
} from "./helpers";

export interface AddRosterMemberInput {
  fullName: string;
  email: string;
  phoneNumber?: string | null;
  role: MembershipRole;
  committeeId?: string | null;
  trackedCommitteeId?: string | null;
  trackedCommitteeIds?: string[];
  managedTrackId?: string | null;
  seasonId?: string;
}

export interface RosterActor {
  profile: {
    id?: string;
    personId?: string;
    role: MembershipRole;
    committeeId?: string | null;
    managedTrackId?: string | null;
  };
}

const HR_ROLE_ONLY_COMMITTEE_ERROR =
  "Cannot assign Member or Committee Head to Human Resources. Use the HR Member or HR Admin role instead.";

function isHrCommitteeRecord(comm: {
  slug?: string | null;
  name?: string | null;
}): boolean {
  return (
    comm.slug === "human-resources" ||
    (comm.name ?? "").trim().toLowerCase() === "human resources"
  );
}

const VALID_ROLES = new Set<MembershipRole>([
  "master_admin",
  "director",
  "hr_admin",
  "hr_member",
  "committee_head",
  "member",
  "attendee",
]);

const PROTECTED_FROM_HR_ADMIN_RESET = new Set<MembershipRole>([
  "master_admin",
  "director",
  "hr_admin",
]);

/**
 * Returns true if any active role held by a person is privileged and therefore
 * protected from password reset by an hr_admin.
 */
export function isProtectedFromHrAdminPasswordReset(
  roles: readonly MembershipRole[]
): boolean {
  return roles.some((role) => PROTECTED_FROM_HR_ADMIN_RESET.has(role));
}

export interface AddRosterMemberResult {
  ok: boolean;
  memberId?: string;
  personId?: string;
  phoneNumber?: string | null;
  existingPerson?: boolean;
  tempPassword?: string;
  error?: string;
}

export async function addRosterMemberAsActor(
  input: AddRosterMemberInput,
  actor: RosterActor
): Promise<AddRosterMemberResult> {
  if (!canAssignRoles(actor.profile.role)) {
    return {
      ok: false,
      error: "Unauthorized: only Master Admin can add members to the roster.",
    };
  }

  try {
    const normalizedEmail = normalizeEmail(input.email);
    const trimmedName = input.fullName?.trim() ?? "";
    if (!normalizedEmail || !normalizedEmail.includes("@") || !trimmedName) {
      return {
        ok: false,
        error: "Full name and a valid email address are required.",
      };
    }
    if (!VALID_ROLES.has(input.role)) {
      return { ok: false, error: "Invalid membership role." };
    }

    const rawPhone = input.phoneNumber?.trim() ?? "";
    let normalizedPhone: string | null = null;
    if (rawPhone.length > 0) {
      normalizedPhone = normalizePhoneNumber(rawPhone);
      if (!normalizedPhone) {
        return {
          ok: false,
          error:
            "Invalid phone number. Enter an Egyptian mobile (e.g. 01012345678) or international E.164 number (+20...).",
        };
      }
    }

    const seasonRes = await resolveMutableSeason(input.seasonId);
    if (!seasonRes.ok) return { ok: false, error: seasonRes.error };
    const seasonId = seasonRes.season.id;

    let committeeId: string | null = input.committeeId || null;
    if (committeeId) {
      const [comm] = await db
        .select()
        .from(schema.committees)
        .where(
          and(
            eq(schema.committees.id, committeeId),
            eq(schema.committees.seasonId, seasonId),
            eq(schema.committees.isActive, true)
          )
        )
        .limit(1);
      if (!comm) {
        return {
          ok: false,
          error: "Selected committee does not belong to this season.",
        };
      }
      if (
        (input.role === "member" || input.role === "committee_head") &&
        isHrCommitteeRecord(comm)
      ) {
        return {
          ok: false,
          error: HR_ROLE_ONLY_COMMITTEE_ERROR,
        };
      }
      committeeId = comm.id;
    }

    // For hr_admin: automatically belongs to Human Resources as HR Head.
    // For hr_member: home committee is ALWAYS Human Resources (auto-ensured if missing);
    // the assigned committee(s) become tracked committees in hr_member_tracked_committees
    // (with trackedCommitteeId kept in sync as the primary tracked committee).
    let trackedCommitteeId: string | null = null;
    let trackedCommitteeIds: string[] = [];
    if (input.role === "hr_admin") {
      const hrComm = await ensureHrCommitteeForSeason(seasonId);
      committeeId = hrComm.id;
    } else if (input.role === "hr_member") {
      const hrComm = await ensureHrCommitteeForSeason(seasonId);
      const rawRequestedIds: string[] =
        input.trackedCommitteeIds !== undefined
          ? input.trackedCommitteeIds
          : input.trackedCommitteeId !== undefined
            ? input.trackedCommitteeId
              ? [input.trackedCommitteeId]
              : []
            : committeeId && committeeId !== hrComm.id
              ? [committeeId]
              : [];

      const uniqueRequested = Array.from(
        new Set(
          rawRequestedIds
            .map((id) => id?.trim())
            .filter((id): id is string => Boolean(id) && id !== hrComm.id)
        )
      );

      if (uniqueRequested.length > 0) {
        const validComms = await db
          .select({ id: schema.committees.id })
          .from(schema.committees)
          .where(
            and(
              inArray(schema.committees.id, uniqueRequested),
              eq(schema.committees.seasonId, seasonId),
              eq(schema.committees.isActive, true)
            )
          );
        const validSet = new Set(validComms.map((c) => c.id));
        if (validSet.size !== uniqueRequested.length) {
          return {
            ok: false,
            error: "Selected tracked committee does not belong to this season.",
          };
        }
        trackedCommitteeIds = uniqueRequested;
        trackedCommitteeId = trackedCommitteeIds[0] ?? null;
      }
      committeeId = hrComm.id;
    }

    let managedTrackId: string | null =
      input.role === "director" ? input.managedTrackId || null : null;
    if (managedTrackId) {
      const [track] = await db
        .select()
        .from(schema.committeeTracks)
        .where(
          and(
            eq(schema.committeeTracks.id, managedTrackId),
            eq(schema.committeeTracks.seasonId, seasonId)
          )
        )
        .limit(1);
      if (!track) {
        return {
          ok: false,
          error: "Selected director track does not belong to this season.",
        };
      }
      managedTrackId = track.id;
    }

    if (normalizedPhone) {
      const [phoneOwner] = await db
        .select({ id: schema.persons.id, email: schema.persons.email })
        .from(schema.persons)
        .where(eq(schema.persons.phoneNumber, normalizedPhone))
        .limit(1);
      if (phoneOwner && phoneOwner.email !== normalizedEmail) {
        return {
          ok: false,
          error: "This phone number is already assigned to another member.",
        };
      }
    }

    const {
      inserted,
      personId,
      resolvedPhoneNumber,
      existingPersonFlag,
      tempPassword,
    } = await withTransaction(async (tx) => {
        // Reuse existing person identity & password if this email already exists across any season
        const [existingPerson] = await tx
          .select()
          .from(schema.persons)
          .where(eq(schema.persons.email, normalizedEmail))
          .limit(1);

        let resolvedPersonId: string;
        let resolvedPhone: string | null = normalizedPhone;
        let resolvedTempPassword: string | undefined;
        let isExistingPerson = false;

        if (existingPerson) {
          resolvedPersonId = existingPerson.id;
          isExistingPerson = true;
          resolvedPhone = existingPerson.phoneNumber ?? normalizedPhone;
          if (!existingPerson.isActive) {
            await tx
              .update(schema.persons)
              .set({ isActive: true, updatedAt: new Date() })
              .where(eq(schema.persons.id, existingPerson.id));
          }
          if (!existingPerson.phoneNumber && normalizedPhone) {
            await tx
              .update(schema.persons)
              .set({ phoneNumber: normalizedPhone, updatedAt: new Date() })
              .where(eq(schema.persons.id, existingPerson.id));
          }
        } else {
          resolvedTempPassword = getDefaultMemberPassword();
          const passwordHash = hashPassword(resolvedTempPassword);
          const [createdPerson] = await tx
            .insert(schema.persons)
            .values({
              email: normalizedEmail,
              phoneNumber: normalizedPhone,
              fullName: trimmedName,
              passwordHash,
              mustChangePassword: true,
              isActive: true,
            })
            .returning();
          resolvedPersonId = createdPerson.id;
          resolvedPhone = createdPerson.phoneNumber;
        }

        const resolvedCommitteeId = input.role === "director" ? null : committeeId;
        const inactiveMatchWhere =
          input.role === "master_admin" || input.role === "hr_admin"
            ? and(
                eq(schema.rosterMemberships.seasonId, seasonId),
                eq(schema.rosterMemberships.personId, resolvedPersonId),
                eq(schema.rosterMemberships.role, input.role),
                eq(schema.rosterMemberships.isActive, false)
              )
            : input.role === "director"
              ? and(
                  eq(schema.rosterMemberships.seasonId, seasonId),
                  eq(schema.rosterMemberships.personId, resolvedPersonId),
                  eq(schema.rosterMemberships.role, "director"),
                  managedTrackId
                    ? eq(schema.rosterMemberships.managedTrackId, managedTrackId)
                    : isNull(schema.rosterMemberships.managedTrackId),
                  eq(schema.rosterMemberships.isActive, false)
                )
              : and(
                  eq(schema.rosterMemberships.seasonId, seasonId),
                  eq(schema.rosterMemberships.personId, resolvedPersonId),
                  eq(schema.rosterMemberships.role, input.role),
                  resolvedCommitteeId
                    ? eq(schema.rosterMemberships.committeeId, resolvedCommitteeId)
                    : isNull(schema.rosterMemberships.committeeId),
                  eq(schema.rosterMemberships.isActive, false)
                );

        const [inactiveExisting] = isExistingPerson
          ? await tx
              .select()
              .from(schema.rosterMemberships)
              .where(inactiveMatchWhere)
              .limit(1)
          : [];

        const membership = inactiveExisting
          ? (
              await tx
                .update(schema.rosterMemberships)
                .set({
                  committeeId: resolvedCommitteeId,
                  trackedCommitteeId,
                  managedTrackId,
                  isActive: true,
                })
                .where(eq(schema.rosterMemberships.id, inactiveExisting.id))
                .returning()
            )[0]
          : (
              await tx
                .insert(schema.rosterMemberships)
                .values({
                  seasonId,
                  personId: resolvedPersonId,
                  role: input.role,
                  committeeId: resolvedCommitteeId,
                  trackedCommitteeId,
                  managedTrackId,
                  isActive: true,
                })
                .returning()
            )[0];

        if (input.role === "hr_member") {
          await tx
            .delete(schema.hrMemberTrackedCommittees)
            .where(eq(schema.hrMemberTrackedCommittees.membershipId, membership.id));
          if (trackedCommitteeIds.length > 0) {
            await tx
              .insert(schema.hrMemberTrackedCommittees)
              .values(
                trackedCommitteeIds.map((tcId) => ({
                  seasonId,
                  membershipId: membership.id,
                  committeeId: tcId,
                }))
              )
              .onConflictDoNothing();
          }
        }

        return {
          inserted: membership,
          personId: resolvedPersonId,
          resolvedPhoneNumber: resolvedPhone,
          existingPersonFlag: isExistingPerson,
          tempPassword: resolvedTempPassword,
        };
      });

    return {
      ok: true,
      memberId: inserted.id,
      personId,
      phoneNumber: resolvedPhoneNumber,
      existingPerson: existingPersonFlag,
      ...(tempPassword ? { tempPassword } : {}),
    };
  } catch (err: unknown) {
    return {
      ok: false,
      error: sanitizeDbError(err, "Failed to add member to roster."),
    };
  }
}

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

export async function removeRosterMemberAsActor(
  memberId: string,
  actor: RosterActor
) {
  if (!canAssignRoles(actor.profile.role)) {
    return {
      ok: false,
      error:
        "Unauthorized: only Master Admin can remove members from the roster.",
    };
  }
  try {
    const [target] = await db
      .select()
      .from(schema.rosterMemberships)
      .where(eq(schema.rosterMemberships.id, memberId))
      .limit(1);
    if (!target) return { ok: false, error: "Member not found." };

    const seasonRes = await resolveMutableSeason(target.seasonId);
    if (!seasonRes.ok) return { ok: false, error: seasonRes.error };

    if (isSamePersonOrMembership(actor.profile, target)) {
      return {
        ok: false,
        error: "You cannot deactivate your own active account.",
      };
    }

    await db
      .update(schema.rosterMemberships)
      .set({ isActive: false })
      .where(eq(schema.rosterMemberships.id, memberId));

    return { ok: true };
  } catch (err: unknown) {
    return {
      ok: false,
      error: sanitizeDbError(err, "Failed to remove member from roster."),
    };
  }
}

export async function reactivateRosterMemberAsActor(
  memberId: string,
  actor: RosterActor
) {
  if (!canAssignRoles(actor.profile.role)) {
    return {
      ok: false,
      error: "Unauthorized: only Master Admin can reactivate roster members.",
    };
  }
  try {
    const [target] = await db
      .select()
      .from(schema.rosterMemberships)
      .where(eq(schema.rosterMemberships.id, memberId))
      .limit(1);

    if (!target) {
      return { ok: false, error: "Member not found." };
    }

    const seasonRes = await resolveMutableSeason(target.seasonId);
    if (!seasonRes.ok) return { ok: false, error: seasonRes.error };

    await withTransaction(async (tx) => {
      await tx
        .update(schema.persons)
        .set({ isActive: true, updatedAt: new Date() })
        .where(eq(schema.persons.id, target.personId));

      await tx
        .update(schema.rosterMemberships)
        .set({ isActive: true })
        .where(eq(schema.rosterMemberships.id, memberId));
    });

    return { ok: true };
  } catch (err: unknown) {
    return {
      ok: false,
      error: sanitizeDbError(err, "Failed to reactivate member."),
    };
  }
}

export async function resetMemberPasswordAsActor(
  memberId: string,
  actor: RosterActor
): Promise<{ ok: boolean; tempPassword: string; error?: string }> {
  if (
    !canAssignRoles(actor.profile.role) &&
    actor.profile.role !== "hr_admin"
  ) {
    return {
      ok: false,
      tempPassword: "",
      error: "Unauthorized: cannot reset passwords.",
    };
  }
  try {
    const [target] = await db
      .select()
      .from(schema.rosterMemberships)
      .where(eq(schema.rosterMemberships.id, memberId))
      .limit(1);

    if (!target) {
      return { ok: false, tempPassword: "", error: "Member not found." };
    }

    if (isSamePersonOrMembership(actor.profile, target)) {
      return {
        ok: false,
        tempPassword: "",
        error: "You cannot reset your own password from the roster.",
      };
    }

    const seasonRes = await resolveMutableSeason(target.seasonId);
    if (!seasonRes.ok) {
      return { ok: false, tempPassword: "", error: seasonRes.error };
    }

    // Prevent privilege escalation across multi-hat accounts:
    // check ALL active memberships of target.personId, not just the single clicked hat.
    if (actor.profile.role === "hr_admin") {
      const personMemberships = await db
        .select({ role: schema.rosterMemberships.role })
        .from(schema.rosterMemberships)
        .where(
          and(
            eq(schema.rosterMemberships.personId, target.personId),
            eq(schema.rosterMemberships.isActive, true)
          )
        );
      const rolesToCheck: MembershipRole[] = [
        target.role as MembershipRole,
        ...personMemberships.map((m) => m.role as MembershipRole),
      ];
      if (isProtectedFromHrAdminPasswordReset(rolesToCheck)) {
        return {
          ok: false,
          tempPassword: "",
          error:
            "Unauthorized: HR Admin cannot reset passwords for executive leadership or other HR Admins.",
        };
      }
    }

    const result = await resetPersonPassword({ personId: target.personId });
    return result;
  } catch (err: unknown) {
    return {
      ok: false,
      tempPassword: "",
      error: sanitizeDbError(err, "Failed to reset member password."),
    };
  }
}

export async function assignMemberRoleAsActor(
  memberId: string,
  newRole: MembershipRole,
  actor: RosterActor
) {
  if (!canAssignRoles(actor.profile.role)) {
    return {
      ok: false,
      error: "Unauthorized: only Master Admin can assign roles.",
    };
  }
  if (!VALID_ROLES.has(newRole)) {
    return { ok: false, error: "Invalid membership role." };
  }
  try {
    const [target] = await db
      .select()
      .from(schema.rosterMemberships)
      .where(eq(schema.rosterMemberships.id, memberId))
      .limit(1);
    if (!target) return { ok: false, error: "Member not found." };

    const seasonRes = await resolveMutableSeason(target.seasonId);
    if (!seasonRes.ok) return { ok: false, error: seasonRes.error };

    if (
      isSamePersonOrMembership(actor.profile, target) &&
      (target.id === actor.profile.id ||
        (target.role === "master_admin" && newRole !== "master_admin"))
    ) {
      return {
        ok: false,
        error: "You cannot change or demote your own active role.",
      };
    }

    if (newRole === "hr_member") {
      const hrComm = await ensureHrCommitteeForSeason(target.seasonId);
      const preservedTracked =
        target.trackedCommitteeId ??
        (target.committeeId && target.committeeId !== hrComm.id
          ? target.committeeId
          : null);
      await withTransaction(async (tx) => {
        await tx
          .update(schema.rosterMemberships)
          .set({
            role: newRole,
            committeeId: hrComm.id,
            trackedCommitteeId: preservedTracked,
            managedTrackId: null,
          })
          .where(eq(schema.rosterMemberships.id, memberId));

        if (preservedTracked) {
          await tx
            .insert(schema.hrMemberTrackedCommittees)
            .values({
              seasonId: target.seasonId,
              membershipId: memberId,
              committeeId: preservedTracked,
            })
            .onConflictDoNothing();
        }
      });
      return { ok: true };
    }

    if (newRole === "hr_admin") {
      const hrComm = await ensureHrCommitteeForSeason(target.seasonId);
      await withTransaction(async (tx) => {
        await tx
          .update(schema.rosterMemberships)
          .set({
            role: newRole,
            committeeId: hrComm.id,
            trackedCommitteeId: null,
            managedTrackId: null,
          })
          .where(eq(schema.rosterMemberships.id, memberId));

        await tx
          .delete(schema.hrMemberTrackedCommittees)
          .where(eq(schema.hrMemberTrackedCommittees.membershipId, memberId));
      });
      return { ok: true };
    }

    let nextCommitteeId = target.committeeId;
    if (
      (newRole === "member" || newRole === "committee_head") &&
      target.committeeId
    ) {
      const hrComm = await ensureHrCommitteeForSeason(target.seasonId);
      if (target.committeeId === hrComm.id) {
        nextCommitteeId = null;
      }
    }

    await withTransaction(async (tx) => {
      await tx
        .update(schema.rosterMemberships)
        .set({
          role: newRole,
          trackedCommitteeId: null,
          ...(newRole === "director"
            ? { committeeId: null }
            : newRole === "master_admin" || newRole === "attendee"
              ? { committeeId: null, managedTrackId: null }
              : { committeeId: nextCommitteeId, managedTrackId: null }),
        })
        .where(eq(schema.rosterMemberships.id, memberId));

      await tx
        .delete(schema.hrMemberTrackedCommittees)
        .where(eq(schema.hrMemberTrackedCommittees.membershipId, memberId));
    });
    return { ok: true };
  } catch (err: unknown) {
    return {
      ok: false,
      error: sanitizeDbError(err, "Failed to update member role."),
    };
  }
}

export async function assignMemberCommitteeAsActor(
  memberId: string,
  committeeId: string | null,
  actor: RosterActor
) {
  if (
    !canAssignRoles(actor.profile.role) &&
    !canAssignHrCommittees(actor.profile.role)
  ) {
    return { ok: false, error: "Unauthorized: cannot assign committee." };
  }
  try {
    const [target] = await db
      .select()
      .from(schema.rosterMemberships)
      .where(eq(schema.rosterMemberships.id, memberId))
      .limit(1);
    if (!target) return { ok: false, error: "Member not found." };

    const seasonRes = await resolveMutableSeason(target.seasonId);
    if (!seasonRes.ok) return { ok: false, error: seasonRes.error };

    // HR Admin can only assign committees for hr_member accounts (per permissions.ts)
    if (actor.profile.role === "hr_admin" && target.role !== "hr_member") {
      return {
        ok: false,
        error:
          "Unauthorized: HR Admin can only assign committees for HR Members.",
      };
    }

    // HR Admin is inherently Head of Human Resources and cannot be moved to another committee
    if (target.role === "hr_admin") {
      return {
        ok: false,
        error: "HR Admins automatically belong to the Human Resources committee.",
      };
    }

    let resolvedCommitteeId: string | null = committeeId || null;
    if (resolvedCommitteeId) {
      const [comm] = await db
        .select()
        .from(schema.committees)
        .where(
          and(
            eq(schema.committees.id, resolvedCommitteeId),
            eq(schema.committees.seasonId, target.seasonId),
            eq(schema.committees.isActive, true)
          )
        )
        .limit(1);
      if (!comm) {
        return {
          ok: false,
          error: "Committee not found in this member's season.",
        };
      }
      if (
        (target.role === "member" || target.role === "committee_head") &&
        isHrCommitteeRecord(comm)
      ) {
        return {
          ok: false,
          error: HR_ROLE_ONLY_COMMITTEE_ERROR,
        };
      }
      resolvedCommitteeId = comm.id;
    }

    if (target.role === "hr_member") {
      const hrComm = await ensureHrCommitteeForSeason(target.seasonId);
      const nextTracked =
        resolvedCommitteeId && resolvedCommitteeId !== hrComm.id
          ? resolvedCommitteeId
          : null;
      await withTransaction(async (tx) => {
        await tx
          .update(schema.rosterMemberships)
          .set({
            committeeId: hrComm.id,
            trackedCommitteeId: nextTracked,
          })
          .where(eq(schema.rosterMemberships.id, memberId));

        await tx
          .delete(schema.hrMemberTrackedCommittees)
          .where(eq(schema.hrMemberTrackedCommittees.membershipId, memberId));

        if (nextTracked) {
          await tx
            .insert(schema.hrMemberTrackedCommittees)
            .values({
              seasonId: target.seasonId,
              membershipId: memberId,
              committeeId: nextTracked,
            })
            .onConflictDoNothing();
        }
      });
    } else {
      await db
        .update(schema.rosterMemberships)
        .set({ committeeId: resolvedCommitteeId })
        .where(eq(schema.rosterMemberships.id, memberId));
    }

    return { ok: true };
  } catch (err: unknown) {
    return {
      ok: false,
      error: sanitizeDbError(err, "Failed to update member committee."),
    };
  }
}

export interface HrTrackedScopeInput {
  committeeId: string;
  audience: schema.OperationalAudience;
}

export async function assignHrTrackedScopesAsActor(
  memberId: string,
  scopes: HrTrackedScopeInput[],
  actor: RosterActor
) {
  if (
    !canAssignRoles(actor.profile.role) &&
    !canAssignHrCommittees(actor.profile.role)
  ) {
    return {
      ok: false,
      error: "Unauthorized: cannot assign HR tracked scopes.",
    };
  }
  try {
    const [target] = await db
      .select()
      .from(schema.rosterMemberships)
      .where(eq(schema.rosterMemberships.id, memberId))
      .limit(1);
    if (!target) return { ok: false, error: "Member not found." };

    if (target.role !== "hr_member") {
      return {
        ok: false,
        error: "Tracked scopes can only be assigned to HR Members.",
      };
    }

    const seasonRes = await resolveMutableSeason(target.seasonId);
    if (!seasonRes.ok) return { ok: false, error: seasonRes.error };

    const hrComm = await ensureHrCommitteeForSeason(target.seasonId);
    const dedupMap = new Map<string, HrTrackedScopeInput>();
    for (const s of scopes ?? []) {
      const cid = s?.committeeId?.trim();
      const aud: schema.OperationalAudience =
        s?.audience === "attendees" ? "attendees" : "members";
      if (!cid || cid === hrComm.id) continue;
      dedupMap.set(`${cid}:${aud}`, { committeeId: cid, audience: aud });
    }
    const uniqueScopes = Array.from(dedupMap.values());
    const uniqueCommitteeIds = Array.from(
      new Set(uniqueScopes.map((s) => s.committeeId))
    );

    if (uniqueCommitteeIds.length > 0) {
      const validComms = await db
        .select({ id: schema.committees.id })
        .from(schema.committees)
        .where(
          and(
            inArray(schema.committees.id, uniqueCommitteeIds),
            eq(schema.committees.seasonId, target.seasonId),
            eq(schema.committees.isActive, true)
          )
        );
      if (validComms.length !== uniqueCommitteeIds.length) {
        return {
          ok: false,
          error: "One or more selected committees were not found in this season.",
        };
      }
    }

    await withTransaction(async (tx) => {
      await tx
        .update(schema.rosterMemberships)
        .set({
          committeeId: hrComm.id,
          trackedCommitteeId: uniqueScopes[0]?.committeeId ?? null,
        })
        .where(eq(schema.rosterMemberships.id, memberId));

      await tx
        .delete(schema.hrMemberTrackedCommittees)
        .where(eq(schema.hrMemberTrackedCommittees.membershipId, memberId));

      if (uniqueScopes.length > 0) {
        await tx
          .insert(schema.hrMemberTrackedCommittees)
          .values(
            uniqueScopes.map((s) => ({
              seasonId: target.seasonId,
              membershipId: memberId,
              committeeId: s.committeeId,
              audience: s.audience,
            }))
          )
          .onConflictDoNothing();
      }
    });

    return {
      ok: true,
      trackedCommitteeIds: uniqueCommitteeIds,
      trackedScopes: uniqueScopes,
    };
  } catch (err: unknown) {
    return {
      ok: false,
      error: sanitizeDbError(err, "Failed to update HR tracked scopes."),
    };
  }
}

export async function assignHrTrackedCommitteesAsActor(
  memberId: string,
  committeeIds: string[],
  actor: RosterActor
) {
  return assignHrTrackedScopesAsActor(
    memberId,
    (committeeIds ?? []).map((committeeId) => ({
      committeeId,
      audience: "members" as const,
    })),
    actor
  );
}

export async function assignDirectorTrackAsActor(
  memberId: string,
  trackId: string | null,
  actor: RosterActor
) {
  if (!canAssignRoles(actor.profile.role)) {
    return {
      ok: false,
      error:
        "Unauthorized: only Master Admin can assign committee tracks to Directors.",
    };
  }

  try {
    const [target] = await db
      .select()
      .from(schema.rosterMemberships)
      .where(eq(schema.rosterMemberships.id, memberId))
      .limit(1);

    if (!target) {
      return { ok: false, error: "Member not found." };
    }
    if (target.role !== "director") {
      return {
        ok: false,
        error: "Only Directors can be assigned to oversee a committee track.",
      };
    }

    const seasonRes = await resolveMutableSeason(target.seasonId);
    if (!seasonRes.ok) return { ok: false, error: seasonRes.error };

    let resolvedTrackId: string | null = trackId || null;
    if (resolvedTrackId) {
      const [track] = await db
        .select()
        .from(schema.committeeTracks)
        .where(
          and(
            eq(schema.committeeTracks.id, resolvedTrackId),
            eq(schema.committeeTracks.seasonId, target.seasonId)
          )
        )
        .limit(1);
      if (!track) {
        return {
          ok: false,
          error:
            "Selected track does not belong to this Director's season.",
        };
      }
      resolvedTrackId = track.id;
    }

    await db
      .update(schema.rosterMemberships)
      .set({ managedTrackId: resolvedTrackId })
      .where(eq(schema.rosterMemberships.id, memberId));

    return { ok: true };
  } catch (err: unknown) {
    return {
      ok: false,
      error: sanitizeDbError(err, "Failed to assign director track."),
    };
  }
}

export async function updatePersonPhoneNumberAsActor(
  memberId: string,
  rawPhoneNumber: string | null,
  actor: RosterActor
): Promise<{ ok: boolean; phoneNumber?: string | null; error?: string }> {
  if (!canAssignHrCommittees(actor.profile.role)) {
    return {
      ok: false,
      error:
        "Unauthorized: only Master Admin and HR Admin can update member phone numbers.",
    };
  }

  const trimmed = rawPhoneNumber?.trim() ?? "";
  let normalizedPhone: string | null = null;
  if (trimmed.length > 0) {
    normalizedPhone = normalizePhoneNumber(trimmed);
    if (!normalizedPhone) {
      return {
        ok: false,
        error:
          "Invalid phone number. Enter an Egyptian mobile (e.g. 01012345678) or international E.164 number (+20...).",
      };
    }
  }

  try {
    const [target] = await db
      .select({
        id: schema.rosterMemberships.id,
        personId: schema.rosterMemberships.personId,
        seasonId: schema.rosterMemberships.seasonId,
        role: schema.rosterMemberships.role,
      })
      .from(schema.rosterMemberships)
      .where(eq(schema.rosterMemberships.id, memberId))
      .limit(1);

    if (!target) {
      return { ok: false, error: "Member not found." };
    }

    const seasonRes = await resolveMutableSeason(target.seasonId);
    if (!seasonRes.ok) return { ok: false, error: seasonRes.error };

    // Prevent HR Admin from modifying executive leadership or other HR Admins across any hat
    if (actor.profile.role === "hr_admin") {
      const personMemberships = await db
        .select({ role: schema.rosterMemberships.role })
        .from(schema.rosterMemberships)
        .where(
          and(
            eq(schema.rosterMemberships.personId, target.personId),
            eq(schema.rosterMemberships.isActive, true)
          )
        );
      const rolesToCheck: MembershipRole[] = [
        target.role as MembershipRole,
        ...personMemberships.map((m) => m.role as MembershipRole),
      ];
      if (isProtectedFromHrAdminPasswordReset(rolesToCheck)) {
        return {
          ok: false,
          error:
            "Unauthorized: HR Admin cannot edit executive leadership or other HR Admins.",
        };
      }
    }

    if (normalizedPhone) {
      const [conflict] = await db
        .select({ id: schema.persons.id })
        .from(schema.persons)
        .where(
          and(
            eq(schema.persons.phoneNumber, normalizedPhone),
            ne(schema.persons.id, target.personId)
          )
        )
        .limit(1);
      if (conflict) {
        return {
          ok: false,
          error: "This phone number is already assigned to another member.",
        };
      }
    }

    await db
      .update(schema.persons)
      .set({
        phoneNumber: normalizedPhone,
        updatedAt: new Date(),
      })
      .where(eq(schema.persons.id, target.personId));

    return { ok: true, phoneNumber: normalizedPhone };
  } catch (err: unknown) {
    return {
      ok: false,
      error: sanitizeDbError(err, "Failed to update phone number."),
    };
  }
}

export interface UpdatePersonInfoInput {
  memberId: string;
  fullName: string;
  email: string;
  phoneNumber?: string | null;
}

export async function updatePersonInfoAsActor(
  input: UpdatePersonInfoInput,
  actor: RosterActor
): Promise<{
  ok: boolean;
  fullName?: string;
  email?: string;
  phoneNumber?: string | null;
  error?: string;
}> {
  if (!canAssignHrCommittees(actor.profile.role)) {
    return {
      ok: false,
      error:
        "Unauthorized: only Master Admin and HR Admin can update person details.",
    };
  }

  const trimmedName = input.fullName?.trim().replace(/\s+/g, " ") ?? "";
  if (trimmedName.length < 2) {
    return { ok: false, error: "Full name must be at least 2 characters." };
  }

  const normalizedEmail = normalizeEmail(input.email ?? "");
  if (!normalizedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
    return { ok: false, error: "Please enter a valid email address." };
  }

  const trimmedPhone = input.phoneNumber?.trim() ?? "";
  let normalizedPhone: string | null = null;
  if (trimmedPhone.length > 0) {
    normalizedPhone = normalizePhoneNumber(trimmedPhone);
    if (!normalizedPhone) {
      return {
        ok: false,
        error:
          "Invalid phone number. Enter an Egyptian mobile (e.g. 01012345678) or international E.164 number (+20...).",
      };
    }
  }

  try {
    const [target] = await db
      .select({
        id: schema.rosterMemberships.id,
        personId: schema.rosterMemberships.personId,
        seasonId: schema.rosterMemberships.seasonId,
        role: schema.rosterMemberships.role,
      })
      .from(schema.rosterMemberships)
      .where(eq(schema.rosterMemberships.id, input.memberId))
      .limit(1);

    if (!target) {
      return { ok: false, error: "Member not found." };
    }

    const seasonRes = await resolveMutableSeason(target.seasonId);
    if (!seasonRes.ok) return { ok: false, error: seasonRes.error };

    // Prevent HR Admin from modifying executive leadership or other HR Admins
    if (actor.profile.role === "hr_admin") {
      const personMemberships = await db
        .select({ role: schema.rosterMemberships.role })
        .from(schema.rosterMemberships)
        .where(
          and(
            eq(schema.rosterMemberships.personId, target.personId),
            eq(schema.rosterMemberships.isActive, true)
          )
        );
      const rolesToCheck: MembershipRole[] = [
        target.role as MembershipRole,
        ...personMemberships.map((m) => m.role as MembershipRole),
      ];
      if (isProtectedFromHrAdminPasswordReset(rolesToCheck)) {
        return {
          ok: false,
          error:
            "Unauthorized: HR Admin cannot edit executive leadership or other HR Admins.",
        };
      }
    }

    const [emailConflict] = await db
      .select({ id: schema.persons.id })
      .from(schema.persons)
      .where(
        and(
          eq(schema.persons.email, normalizedEmail),
          ne(schema.persons.id, target.personId)
        )
      )
      .limit(1);
    if (emailConflict) {
      return {
        ok: false,
        error: "This email address is already assigned to another member.",
      };
    }

    if (normalizedPhone) {
      const [phoneConflict] = await db
        .select({ id: schema.persons.id })
        .from(schema.persons)
        .where(
          and(
            eq(schema.persons.phoneNumber, normalizedPhone),
            ne(schema.persons.id, target.personId)
          )
        )
        .limit(1);
      if (phoneConflict) {
        return {
          ok: false,
          error: "This phone number is already assigned to another member.",
        };
      }
    }

    await db
      .update(schema.persons)
      .set({
        fullName: trimmedName,
        email: normalizedEmail,
        phoneNumber: normalizedPhone,
        updatedAt: new Date(),
      })
      .where(eq(schema.persons.id, target.personId));

    return {
      ok: true,
      fullName: trimmedName,
      email: normalizedEmail,
      phoneNumber: normalizedPhone,
    };
  } catch (err: unknown) {
    return {
      ok: false,
      error: sanitizeDbError(err, "Failed to update person details."),
    };
  }
}

/**
 * Assigns an active `member` as a Workshop Instructor for a committee's `attendees` audience.
 * Callable by `master_admin`, overseeing `director` (managed track), or the committee's `committee_head`.
 */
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
