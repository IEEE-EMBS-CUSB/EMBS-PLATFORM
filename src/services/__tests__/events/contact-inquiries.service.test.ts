import { afterEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import * as schema from "@/db/schema";
import {
  listContactInquiriesAsActor,
  updateContactInquiryStatusAsActor,
} from "@/services/hr-ops/inquiries.service";

describe("Contact Inquiries HR Service (Master Admin Only)", () => {
  const createdIds: string[] = [];

  afterEach(async () => {
    for (const id of createdIds.splice(0)) {
      await db
        .delete(schema.contactInquiries)
        .where(eq(schema.contactInquiries.id, id));
    }
  });

  it("blocks non-master_admin roles from listing or updating inquiries and allows master_admin", async () => {
    const [inserted] = await db
      .insert(schema.contactInquiries)
      .values({
        name: "Nour El-Din",
        email: "nour@example.com",
        organization: "Cairo University",
        topic: "Workshops",
        message: "Would love to collaborate on a biomedical signal processing workshop.",
        status: "new",
      })
      .returning();
    createdIds.push(inserted.id);

    for (const role of [
      "hr_admin",
      "director",
      "hr_member",
      "committee_head",
      "member",
      "attendee",
    ] as const) {
      const listDenied = await listContactInquiriesAsActor({
        profile: { role },
      });
      expect(listDenied.ok).toBe(false);
      if (!listDenied.ok) {
        expect(listDenied.error).toMatch(/master admin|unauthorized/i);
      }

      const updateDenied = await updateContactInquiryStatusAsActor(
        { inquiryId: inserted.id, status: "read" },
        { profile: { role } }
      );
      expect(updateDenied.ok).toBe(false);
      if (!updateDenied.ok) {
        expect(updateDenied.error).toMatch(/master admin|unauthorized/i);
      }
    }

    const listAllowed = await listContactInquiriesAsActor({
      profile: { role: "master_admin" },
    });
    expect(listAllowed.ok).toBe(true);
    expect(listAllowed.inquiries.some((i) => i.id === inserted.id)).toBe(true);

    const markRead = await updateContactInquiryStatusAsActor(
      { inquiryId: inserted.id, status: "read" },
      { profile: { role: "master_admin" } }
    );
    expect(markRead.ok).toBe(true);

    const [afterRead] = await db
      .select()
      .from(schema.contactInquiries)
      .where(eq(schema.contactInquiries.id, inserted.id))
      .limit(1);
    expect(afterRead.status).toBe("read");

    const markReplied = await updateContactInquiryStatusAsActor(
      { inquiryId: inserted.id, status: "replied" },
      { profile: { role: "master_admin" } }
    );
    expect(markReplied.ok).toBe(true);

    const [afterReplied] = await db
      .select()
      .from(schema.contactInquiries)
      .where(eq(schema.contactInquiries.id, inserted.id))
      .limit(1);
    expect(afterReplied.status).toBe("replied");
  });
});
