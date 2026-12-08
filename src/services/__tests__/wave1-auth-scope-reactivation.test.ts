import { and, eq } from "drizzle-orm";
import { NextRequest } from "next/server";
import { afterAll, describe, expect, it } from "vitest";
import { db } from "@/db";
import * as schema from "@/db/schema";
import { SESSION_COOKIE_NAME } from "@/lib/session-cookie";
import { GET as refreshSessionRoute } from "@/app/api/session/refresh/route";
import { createSessionForMember, encodeSessionToken } from "@/services/session.service";
import {
  addRosterMemberAsActor,
  assignMemberRoleAsActor,
  reactivateRosterMemberAsActor,
  removeRosterMemberAsActor,
  resetMemberPasswordAsActor,
  updatePersonPhoneNumberAsActor,
} from "@/services/hr-ops/roster.service";
import {
  addCommitteeAsActor,
  removeCommitteeAsActor,
} from "@/services/hr-ops/committees.service";
import {
  createTaskAsActor,
  deleteTaskAsActor,
  updateTaskAsActor,
} from "@/services/hr-ops/tasks.service";
import {
  createSessionAsActor,
  deleteSessionAsActor,
  setSessionMemberAttendanceAsActor,
  updateSessionAsActor,
} from "@/services/hr-ops/attendance.service";
import {
  addHrFeedbackAsActor,
  deleteHrFeedbackAsActor,
  updateHrFeedbackAsActor,
} from "@/services/hr-ops/feedback.service";

describe("Wave 1: Auth refresh, self-lockouts, reactivation, and scope guards", () => {
  const createdPersonIds: string[] = [];
  const createdCommitteeIds: string[] = [];
  const createdTaskIds: string[] = [];
  const createdSessionIds: string[] = [];
  const createdFeedbackIds: string[] = [];

  afterAll(async () => {
    for (const id of createdFeedbackIds) {
      await db.delete(schema.hrFeedback).where(eq(schema.hrFeedback.id, id));
    }
    for (const id of createdSessionIds) {
      await db.delete(schema.branchSessions).where(eq(schema.branchSessions.id, id));
    }
    for (const id of createdTaskIds) {
      await db.delete(schema.tasks).where(eq(schema.tasks.id, id));
    }
    for (const id of createdCommitteeIds) {
      await db.delete(schema.committees).where(eq(schema.committees.id, id));
    }
    for (const id of createdPersonIds) {
      await db
        .delete(schema.rosterMemberships)
        .where(eq(schema.rosterMemberships.personId, id));
      await db.delete(schema.persons).where(eq(schema.persons.id, id));
    }
  });

  async function loadSeasonFixtures() {
    const [season] = await db
      .select()
      .from(schema.seasons)
      .where(eq(schema.seasons.status, "active"))
      .limit(1);
    if (!season) throw new Error("No active season");

    const tracks = await db
      .select()
      .from(schema.committeeTracks)
      .where(eq(schema.committeeTracks.seasonId, season.id));

    const committees = await db
      .select()
      .from(schema.committees)
      .where(
        and(
          eq(schema.committees.seasonId, season.id),
          eq(schema.committees.isActive, true)
        )
      );

    const memberships = await db
      .select({
        id: schema.rosterMemberships.id,
        personId: schema.rosterMemberships.personId,
        role: schema.rosterMemberships.role,
        committeeId: schema.rosterMemberships.committeeId,
        managedTrackId: schema.rosterMemberships.managedTrackId,
        email: schema.persons.email,
        fullName: schema.persons.fullName,
      })
      .from(schema.rosterMemberships)
      .innerJoin(
        schema.persons,
        eq(schema.rosterMemberships.personId, schema.persons.id)
      )
      .where(
        and(
          eq(schema.rosterMemberships.seasonId, season.id),
          eq(schema.rosterMemberships.isActive, true),
          eq(schema.persons.isActive, true)
        )
      );

    const masterAdmin = memberships.find((m) => m.role === "master_admin")!;
    const hrAdmin = memberships.find((m) => m.role === "hr_admin");
    const aiComm = committees.find((c) => c.slug === "ai-and-machine-learning")!;
    const webComm = committees.find((c) => c.slug === "web-development")!;
    const gdComm = committees.find((c) => c.slug === "graphic-design")!;
    const aiHead = memberships.find(
      (m) => m.committeeId === aiComm.id && m.role === "committee_head"
    )!;
    const aiMember = memberships.find(
      (m) => m.committeeId === aiComm.id && m.role === "member"
    )!;
    const otherCommMember = memberships.find(
      (m) => m.role === "member" && m.committeeId && m.committeeId !== aiComm.id
    )!;

    return {
      season,
      tracks,
      aiComm,
      webComm,
      gdComm,
      masterAdmin,
      hrAdmin,
      aiHead,
      aiMember,
      otherCommMember,
    };
  }

  it("refreshes stale role cookies via GET /api/session/refresh and clears revoked cookies", async () => {
    const { season, masterAdmin } = await loadSeasonFixtures();
    const stamp = Date.now();
    const actor = {
      profile: {
        id: masterAdmin.id,
        personId: masterAdmin.personId,
        role: "master_admin" as const,
      },
    };
    const created = await addRosterMemberAsActor(
      {
        fullName: "Promoted Refresh User",
        email: `refresh.user.${stamp}@cu.edu.eg`,
        role: "hr_admin",
        seasonId: season.id,
      },
      actor
    );
    expect(created.ok, created.error).toBe(true);
    createdPersonIds.push(created.personId!);
    await db
      .update(schema.persons)
      .set({ mustChangePassword: false, passwordChangedAt: null })
      .where(eq(schema.persons.id, created.personId!));

    // Simulate a member who was promoted in DB to hr_admin while holding a stale member cookie
    const staleToken = encodeSessionToken(
      createSessionForMember({
        id: created.memberId!,
        personId: created.personId!,
        fullName: "Promoted Refresh User",
        role: "member",
      })
    );

    const res = await refreshSessionRoute(
      new NextRequest("http://localhost:3000/api/session/refresh", {
        headers: { cookie: `${SESSION_COOKIE_NAME}=${staleToken}` },
      })
    );
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toBe("http://localhost:3000/hr");
    expect(res.headers.get("set-cookie")).toContain(`${SESSION_COOKIE_NAME}=`);

    // Revoked / invalid token redirects to /login?session=invalid and clears cookie
    const revokedRes = await refreshSessionRoute(
      new NextRequest("http://localhost:3000/api/session/refresh", {
        headers: { cookie: `${SESSION_COOKIE_NAME}=invalid-token` },
      })
    );
    expect(revokedRes.status).toBe(307);
    expect(revokedRes.headers.get("location")).toBe(
      "http://localhost:3000/login?session=invalid"
    );
    expect(revokedRes.headers.get("set-cookie")).toContain("Max-Age=0");
  });

  it("blocks Master Admin self-password-reset and self-demotion, and blocks hr_admin from altering protected phone numbers", async () => {
    const { season, masterAdmin, aiComm } = await loadSeasonFixtures();
    const stamp = Date.now();

    // Create a disposable hr_admin + master_admin for phone/demotion checks without mutating existing users
    const tempHrAdmin = await addRosterMemberAsActor(
      {
        fullName: "Temp HR Admin",
        email: `temp.hr.admin.${stamp}@cu.edu.eg`,
        role: "hr_admin",
        seasonId: season.id,
      },
      { profile: { id: masterAdmin.id, personId: masterAdmin.personId, role: "master_admin" } }
    );
    expect(tempHrAdmin.ok, tempHrAdmin.error).toBe(true);
    createdPersonIds.push(tempHrAdmin.personId!);

    const selfReset = await resetMemberPasswordAsActor(masterAdmin.id, {
      profile: {
        id: masterAdmin.id,
        personId: masterAdmin.personId,
        role: "master_admin",
      },
    });
    expect(selfReset.ok).toBe(false);
    expect(selfReset.error).toMatch(/own password/i);

    const selfDemote = await assignMemberRoleAsActor(masterAdmin.id, "member", {
      profile: {
        id: masterAdmin.id,
        personId: masterAdmin.personId,
        role: "master_admin",
      },
    });
    expect(selfDemote.ok).toBe(false);
    expect(selfDemote.error).toMatch(/own active role|cannot/i);

    const phoneOverwrite = await updatePersonPhoneNumberAsActor(
      masterAdmin.id,
      "+201099887766",
      {
        profile: {
          id: tempHrAdmin.memberId!,
          personId: tempHrAdmin.personId!,
          role: "hr_admin",
        },
      }
    );
    expect(phoneOverwrite.ok).toBe(false);
    expect(phoneOverwrite.error).toMatch(/unauthorized/i);

    // Ensure aiComm referenced cleanly
    expect(aiComm.id).toBeTruthy();
  });

  it("allows reactivating deactivated roster members and soft-deleted committees", async () => {
    const { season, masterAdmin, aiComm, tracks } = await loadSeasonFixtures();
    const stamp = Date.now();
    const actor = {
      profile: {
        id: masterAdmin.id,
        personId: masterAdmin.personId,
        role: "master_admin" as const,
      },
    };

    const email = `reactivate.mem.${stamp}@cu.edu.eg`;
    const added = await addRosterMemberAsActor(
      {
        fullName: "Reactivate Member",
        email,
        role: "member",
        committeeId: aiComm.id,
        seasonId: season.id,
      },
      actor
    );
    expect(added.ok, added.error).toBe(true);
    createdPersonIds.push(added.personId!);

    const removed = await removeRosterMemberAsActor(added.memberId!, actor);
    expect(removed.ok, removed.error).toBe(true);

    // Re-adding the same person + role + committee should reactivate seamlessly
    const readded = await addRosterMemberAsActor(
      {
        fullName: "Reactivate Member",
        email,
        role: "member",
        committeeId: aiComm.id,
        seasonId: season.id,
      },
      actor
    );
    expect(readded.ok, readded.error).toBe(true);
    expect(readded.memberId).toBe(added.memberId);

    // Remove again and reactivate directly via reactivateRosterMemberAsActor
    await removeRosterMemberAsActor(added.memberId!, actor);
    const reactivated = await reactivateRosterMemberAsActor(
      added.memberId!,
      actor
    );
    expect(reactivated.ok, reactivated.error).toBe(true);

    const [row] = await db
      .select({ isActive: schema.rosterMemberships.isActive })
      .from(schema.rosterMemberships)
      .where(eq(schema.rosterMemberships.id, added.memberId!));
    expect(row?.isActive).toBe(true);

    // Soft-deleted committee can also be re-added (reactivated)
    const commName = `Bioinformatics ${stamp}`;
    const commAdded = await addCommitteeAsActor(
      {
        seasonId: season.id,
        name: commName,
        trackId: tracks[0]!.id,
      },
      { profile: { role: "master_admin" } }
    );
    expect(commAdded.ok, commAdded.error).toBe(true);
    createdCommitteeIds.push(commAdded.committeeId!);

    const commRemoved = await removeCommitteeAsActor(commAdded.committeeId!, {
      profile: { role: "master_admin" },
    });
    expect(commRemoved.ok, commRemoved.error).toBe(true);

    const commReadded = await addCommitteeAsActor(
      {
        seasonId: season.id,
        name: commName,
        trackId: tracks[0]!.id,
      },
      { profile: { role: "master_admin" } }
    );
    expect(commReadded.ok, commReadded.error).toBe(true);
    expect(commReadded.committeeId).toBe(commAdded.committeeId);
  });

  it("blocks Track Directors from editing/deleting chapter-wide assignments, Committee Heads from overriding session points, cross-committee attendance, and out-of-scope feedback edits", async () => {
    const {
      season,
      tracks,
      masterAdmin,
      aiComm,
      gdComm,
      aiHead,
      otherCommMember,
    } = await loadSeasonFixtures();
    const techTrack = tracks.find((t) => t.id === aiComm.trackId) ?? tracks[0]!;

    // 1. Track Director cannot edit or delete Master Admin's chapter-wide assignment (committeeId: null)
    const chapterAsg = await createTaskAsActor(
      {
        title: "Chapter-Wide Policy Review",
        workType: "assignment",
        targetType: "group",
        targetGroup: "everyone",
        dueAt: "2026-12-20",
        maxPoints: 50,
      },
      {
        profile: {
          id: masterAdmin.id,
          personId: masterAdmin.personId,
          role: "master_admin",
          committeeId: null,
        },
      }
    );
    expect(chapterAsg.ok, chapterAsg.error).toBe(true);
    createdTaskIds.push(chapterAsg.taskId!);

    const trackDirectorActor = {
      profile: {
        id: "track-dir-id",
        personId: "track-dir-person",
        role: "director" as const,
        committeeId: null,
        managedTrackId: techTrack.id,
      },
    };
    const tdEdit = await updateTaskAsActor(
      {
        taskId: chapterAsg.taskId!,
        title: "Hijacked Title",
        dueAt: "2026-12-20",
        maxPoints: 50,
      },
      trackDirectorActor
    );
    expect(tdEdit.ok).toBe(false);
    expect(tdEdit.error).toMatch(/unauthorized/i);

    const tdDelete = await deleteTaskAsActor(
      chapterAsg.taskId!,
      trackDirectorActor
    );
    expect(tdDelete.ok).toBe(false);
    expect(tdDelete.error).toMatch(/unauthorized/i);

    // 2. committee_head cannot override basePoints / punctualityBonus in updateSessionAsActor
    const sess = await createSessionAsActor(
      {
        title: "AI Session Points Lock Test",
        sessionMode: "offline",
        slideDeckUrl: "https://docs.google.com/presentation/d/ai-lock-test",
        committeeId: aiComm.id,
        instructorMembershipIds: [aiHead.id],
        startsAt: "2026-12-20T18:00",
      },
      {
        profile: {
          id: aiHead.id,
          role: "committee_head",
          committeeId: aiComm.id,
        },
      }
    );
    expect(sess.ok, sess.error).toBe(true);
    createdSessionIds.push(sess.sessionId!);
    const originalBase = sess.session!.basePoints;

    const headEditSess = await updateSessionAsActor(
      {
        sessionId: sess.sessionId!,
        title: "AI Session Points Lock Test Updated",
        startsAt: "2026-12-20T18:00",
        slideDeckUrl: "https://docs.google.com/presentation/d/ai-lock-test",
        basePoints: 500,
        punctualityBonus: 500,
        punctualityCutoffMinutes: 15,
      },
      {
        profile: {
          id: aiHead.id,
          role: "committee_head",
          committeeId: aiComm.id,
        },
      }
    );
    expect(headEditSess.ok, headEditSess.error).toBe(true);
    const [reloadedSess] = await db
      .select({
        basePoints: schema.branchSessions.basePoints,
        punctualityBonus: schema.branchSessions.punctualityBonus,
      })
      .from(schema.branchSessions)
      .where(eq(schema.branchSessions.id, sess.sessionId!));
    expect(reloadedSess?.basePoints).toBe(originalBase);

    // 3. setSessionMemberAttendanceAsActor rejects member from a different committee
    const crossAtt = await setSessionMemberAttendanceAsActor(
      {
        sessionId: sess.sessionId!,
        membershipId: otherCommMember.id,
        status: "on_time",
      },
      {
        profile: {
          id: aiHead.id,
          role: "committee_head",
          committeeId: aiComm.id,
        },
      }
    );
    expect(crossAtt.ok).toBe(false);
    expect(crossAtt.error).toMatch(/committee/i);

    await deleteSessionAsActor(sess.sessionId!, {
      profile: { id: masterAdmin.id, role: "master_admin", committeeId: null },
    });
    createdSessionIds.pop();

    // 4. Out-of-scope Track Director cannot edit/delete feedback for a committee outside their track
    const masterActor = {
      profile: {
        id: masterAdmin.id,
        personId: masterAdmin.personId,
        role: "master_admin" as const,
        committeeId: null,
      },
    };
    const [gdMember] = await db
      .select({ id: schema.rosterMemberships.id })
      .from(schema.rosterMemberships)
      .where(
        and(
          eq(schema.rosterMemberships.seasonId, season.id),
          eq(schema.rosterMemberships.committeeId, gdComm.id),
          eq(schema.rosterMemberships.role, "member"),
          eq(schema.rosterMemberships.isActive, true)
        )
      )
      .limit(1);
    if (gdMember) {
      const fb = await addHrFeedbackAsActor(
        {
          membershipId: gdMember.id,
          content: "Creative deliverable feedback",
          category: "other",
          pointsDelta: 0,
        },
        masterActor
      );
      expect(fb.ok, fb.error).toBe(true);
      createdFeedbackIds.push(fb.id!);

      const outOfTrackDirector = {
        profile: {
          id: masterAdmin.id, // pretend track-scoped director with managedTrackId
          personId: masterAdmin.personId,
          role: "director" as const,
          committeeId: null,
          managedTrackId: techTrack.id,
        },
      };
      const fbEdit = await updateHrFeedbackAsActor(
        { feedbackId: fb.id!, content: "Tampered", pointsDelta: 0 },
        outOfTrackDirector
      );
      expect(fbEdit.ok).toBe(false);

      const fbDel = await deleteHrFeedbackAsActor(fb.id!, outOfTrackDirector);
      expect(fbDel.ok).toBe(false);
    }
  });
});
