import { desc, eq } from "drizzle-orm";
import { db } from "@/db";
import * as schema from "@/db/schema";
import type { MembershipRole } from "@/lib/auth-helpers";
import { canManageContactInquiries } from "@/lib/permissions";

export type ContactInquiryStatus = "new" | "read" | "replied";

const VALID_STATUSES = new Set<ContactInquiryStatus>(["new", "read", "replied"]);
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface ContactInquiryRecord {
  id: string;
  name: string;
  email: string;
  organization: string | null;
  topic: string;
  message: string;
  status: ContactInquiryStatus;
  submittedAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

export interface MinimalInquiryActor {
  profile: {
    role: MembershipRole;
  };
}

export interface UpdateContactInquiryStatusInput {
  inquiryId: string;
  status: ContactInquiryStatus;
}

export async function listContactInquiriesAsActor(
  actor: MinimalInquiryActor
): Promise<
  | { ok: true; inquiries: ContactInquiryRecord[] }
  | { ok: false; inquiries: []; error: string }
> {
  if (!canManageContactInquiries(actor.profile.role)) {
    return {
      ok: false,
      inquiries: [],
      error: "Unauthorized: only Master Admin can view contact inquiries.",
    };
  }

  const rows = await db
    .select()
    .from(schema.contactInquiries)
    .orderBy(
      desc(schema.contactInquiries.submittedAt),
      desc(schema.contactInquiries.createdAt)
    );

  return {
    ok: true,
    inquiries: rows.map((row) => ({
      id: row.id,
      name: row.name,
      email: row.email,
      organization: row.organization,
      topic: row.topic,
      message: row.message,
      status: row.status,
      submittedAt: row.submittedAt,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    })),
  };
}

export async function updateContactInquiryStatusAsActor(
  input: UpdateContactInquiryStatusInput,
  actor: MinimalInquiryActor
): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!canManageContactInquiries(actor.profile.role)) {
    return {
      ok: false,
      error: "Unauthorized: only Master Admin can update contact inquiries.",
    };
  }

  const inquiryId = input.inquiryId?.trim();
  if (!inquiryId || !UUID_PATTERN.test(inquiryId)) {
    return { ok: false, error: "Invalid inquiry ID." };
  }

  if (!VALID_STATUSES.has(input.status)) {
    return { ok: false, error: "Invalid inquiry status." };
  }

  const updated = await db
    .update(schema.contactInquiries)
    .set({
      status: input.status,
      updatedAt: new Date(),
    })
    .where(eq(schema.contactInquiries.id, inquiryId))
    .returning({ id: schema.contactInquiries.id });

  if (updated.length === 0) {
    return { ok: false, error: "Contact inquiry not found." };
  }

  return { ok: true };
}
