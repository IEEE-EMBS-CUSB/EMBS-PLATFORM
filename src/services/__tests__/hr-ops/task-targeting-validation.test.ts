import { afterEach, describe, expect, it } from "vitest";
import { db } from "@/db";
import * as schema from "@/db/schema";
import { eq } from "drizzle-orm";
import {
  createTaskAsActor,
  selectSubmissionMembershipForTask,
  validateTaskGroupPermission,
  type TaskTargetGroup,
  type TaskTargetType,
} from "@/services/hr-ops/tasks.service";

describe("Task targeting validation (service boundary & DB check constraints)", () => {
  const createdTaskIds: string[] = [];

  afterEach(async () => {
    for (const taskId of createdTaskIds.splice(0)) {
      await db
        .delete(schema.taskSubmissions)
        .where(eq(schema.taskSubmissions.taskId, taskId));
      await db.delete(schema.tasks).where(eq(schema.tasks.id, taskId));
    }
  });

  it("rejects an invalid targetType at the service boundary", async () => {
    const res = await createTaskAsActor(
      {
        title: "Invalid target type task",
        dueAt: "2026-12-25",
        targetType: "broadcast_typo" as TaskTargetType,
      },
      { profile: { role: "master_admin", committeeId: null, id: "test" } }
    );

    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/invalid target type/i);
  });

  it("rejects an invalid targetGroup for master_admin, director, and hr_admin", async () => {
    const roles = ["master_admin", "director", "hr_admin"] as const;

    for (const role of roles) {
      const perm = validateTaskGroupPermission(
        role,
        role === "hr_admin" ? "task" : "assignment",
        "all_headz" as TaskTargetGroup
      );
      expect(perm.ok).toBe(false);
      if (!perm.ok) {
        expect(perm.error).toMatch(/invalid target group/i);
      }

      const res = await createTaskAsActor(
        {
          title: `Typo group ${role}`,
          dueAt: "2026-12-25",
          workType: role === "hr_admin" ? "task" : "assignment",
          targetType: "group",
          targetGroup: "all_headz" as TaskTargetGroup,
        },
        { profile: { role, committeeId: null, id: "test" } }
      );
      expect(res.ok).toBe(false);
      expect(res.error).toMatch(/invalid target group/i);
    }
  });

  it("clears targetGroup to null when targetType is specific_person", async () => {
    const [omar] = await db
      .select({
        id: schema.rosterMemberships.id,
        committeeId: schema.rosterMemberships.committeeId,
      })
      .from(schema.rosterMemberships)
      .innerJoin(
        schema.persons,
        eq(schema.rosterMemberships.personId, schema.persons.id)
      )
      .where(eq(schema.persons.email, "omar.tarek@cu.edu.eg"))
      .limit(1);
    expect(omar).toBeDefined();

    const res = await createTaskAsActor(
      {
        title: `Specific person ignores group ${Date.now()}`,
        dueAt: "2026-12-25",
        targetType: "specific_person",
        assignedToMembershipId: omar.id,
        targetGroup: "everyone",
      },
      { profile: { role: "master_admin", committeeId: null, id: "test" } }
    );

    expect(res.ok).toBe(true);
    createdTaskIds.push(res.taskId!);

    const [task] = await db
      .select()
      .from(schema.tasks)
      .where(eq(schema.tasks.id, res.taskId!));
    expect(task.targetType).toBe("specific_person");
    expect(task.targetGroup).toBeNull();
  });

  it("enforces all_hr_members and fails closed on unknown targetGroup in selectSubmissionMembershipForTask", () => {
    const memberHat = { id: "m-1", role: "member" as const, committeeId: "comm-hr" };
    const hrHat = { id: "m-2", role: "hr_member" as const, committeeId: "comm-hr" };

    // Only hr_member is eligible for all_hr_members
    expect(
      selectSubmissionMembershipForTask({
        activeMembership: memberHat,
        allPersonSeasonMemberships: [memberHat],
        existingSubmissionMembershipIds: [],
        taskCommitteeId: "comm-hr",
        taskTargetType: "group",
        taskTargetGroup: "all_hr_members",
      })
    ).toBeNull();

    expect(
      selectSubmissionMembershipForTask({
        activeMembership: hrHat,
        allPersonSeasonMemberships: [hrHat],
        existingSubmissionMembershipIds: [],
        taskCommitteeId: "comm-hr",
        taskTargetType: "group",
        taskTargetGroup: "all_hr_members",
      })
    ).toBe("m-2");

    // Unknown/typoed targetGroup must fail closed (never return true)
    expect(
      selectSubmissionMembershipForTask({
        activeMembership: memberHat,
        allPersonSeasonMemberships: [memberHat],
        existingSubmissionMembershipIds: [],
        taskCommitteeId: null,
        taskTargetType: "group",
        taskTargetGroup: "all_headz",
      })
    ).toBeNull();
  });

  it("enforces PostgreSQL CHECK constraints on tasks.target_type and tasks.target_group", async () => {
    const [activeSeason] = await db
      .select({ id: schema.seasons.id })
      .from(schema.seasons)
      .where(eq(schema.seasons.status, "active"))
      .limit(1);

    await expect(
      db.insert(schema.tasks).values({
        seasonId: activeSeason.id,
        title: "Bad DB target_type",
        dueAt: new Date("2026-12-30T12:00:00Z"),
        targetType: "not_a_real_type",
      })
    ).rejects.toThrow();

    await expect(
      db.insert(schema.tasks).values({
        seasonId: activeSeason.id,
        title: "Bad DB target_group",
        dueAt: new Date("2026-12-30T12:00:00Z"),
        targetType: "group",
        targetGroup: "not_a_real_group",
      })
    ).rejects.toThrow();
  });
});
