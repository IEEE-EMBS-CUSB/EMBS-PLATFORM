import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import * as schema from "@/db/schema";
import { buildContactInquiryEmail } from "@/lib/contact-inquiry-email";
import { sendEventEmail } from "@/lib/mailer";
import {
  consumeRateLimit,
  extractClientIp,
  RATE_LIMIT_POLICIES,
} from "@/lib/rate-limit";

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const ISO_8601_PATTERN =
  /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:\d{2}))?$/;
const DEFAULT_CONTACT_RECIPIENT = "embs@ieeecusb.org";

interface ValidatedContactPayload {
  name: string;
  email: string;
  organization: string | null;
  topic: string;
  message: string;
  submittedAt: Date;
}

function timingSafeTokenMatch(provided: string, expected: string): boolean {
  const providedDigest = crypto.createHash("sha256").update(provided).digest();
  const expectedDigest = crypto.createHash("sha256").update(expected).digest();
  return crypto.timingSafeEqual(providedDigest, expectedDigest);
}

function extractBearerToken(headerValue: string | null): string | null {
  if (!headerValue) return null;
  const match = /^Bearer\s+(.+)$/i.exec(headerValue.trim());
  if (!match) return null;
  const token = match[1].trim();
  return token.length > 0 ? token : null;
}

function validateContactPayload(
  body: unknown
):
  | { ok: true; data: ValidatedContactPayload }
  | { ok: false; error: string } {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { ok: false, error: "Invalid request payload." };
  }

  const record = body as Record<string, unknown>;

  if (typeof record.name !== "string") {
    return { ok: false, error: "Name is required and must be a string." };
  }
  const name = record.name.trim();
  if (name.length < 2 || name.length > 120) {
    return {
      ok: false,
      error: "Name must be between 2 and 120 characters.",
    };
  }

  if (typeof record.email !== "string") {
    return { ok: false, error: "Email is required and must be a string." };
  }
  const email = record.email.trim();
  if (!EMAIL_PATTERN.test(email) || email.length > 200) {
    return { ok: false, error: "A valid email address (max 200 characters) is required." };
  }

  let organization: string | null = null;
  if (record.organization !== undefined && record.organization !== null) {
    if (typeof record.organization !== "string") {
      return { ok: false, error: "Organization must be a string when provided." };
    }
    const trimmedOrg = record.organization.trim();
    if (trimmedOrg.length > 160) {
      return {
        ok: false,
        error: "Organization must be at most 160 characters.",
      };
    }
    organization = trimmedOrg.length > 0 ? trimmedOrg : null;
  }

  if (typeof record.topic !== "string") {
    return { ok: false, error: "Topic is required and must be a string." };
  }
  const topic = record.topic.trim();
  if (topic.length < 1 || topic.length > 120) {
    return {
      ok: false,
      error: "Topic must be between 1 and 120 characters.",
    };
  }

  if (typeof record.message !== "string") {
    return { ok: false, error: "Message is required and must be a string." };
  }
  const message = record.message.trim();
  if (message.length < 10 || message.length > 3000) {
    return {
      ok: false,
      error: "Message must be between 10 and 3000 characters.",
    };
  }

  let submittedAt = new Date();
  if (record.submittedAt !== undefined && record.submittedAt !== null) {
    if (typeof record.submittedAt !== "string") {
      return {
        ok: false,
        error: "submittedAt must be an ISO-8601 timestamp string.",
      };
    }
    const trimmedTimestamp = record.submittedAt.trim();
    if (trimmedTimestamp.length > 0) {
      if (!ISO_8601_PATTERN.test(trimmedTimestamp)) {
        return {
          ok: false,
          error: "submittedAt must be a valid ISO-8601 timestamp.",
        };
      }
      const parsed = new Date(trimmedTimestamp);
      if (Number.isNaN(parsed.getTime())) {
        return {
          ok: false,
          error: "submittedAt must be a valid ISO-8601 timestamp.",
        };
      }
      submittedAt = parsed;
    }
  }

  return {
    ok: true,
    data: {
      name,
      email,
      organization,
      topic,
      message,
      submittedAt,
    },
  };
}

export async function POST(request: NextRequest) {
  const configuredSecret = process.env.EMBS_PLATFORM_CONTACT_SECRET?.trim();
  if (!configuredSecret) {
    return NextResponse.json(
      { error: "Contact inquiry ingestion is not configured." },
      { status: 503 }
    );
  }

  const providedToken = extractBearerToken(request.headers.get("authorization"));
  if (!providedToken || !timingSafeTokenMatch(providedToken, configuredSecret)) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  const clientIp = extractClientIp((name) => request.headers.get(name));
  const ipLimit = await consumeRateLimit(
    `public_contact:ip:${clientIp}`,
    RATE_LIMIT_POLICIES.publicContactIp
  );
  if (!ipLimit.allowed) {
    const minutes = Math.max(1, Math.ceil(ipLimit.retryAfterSeconds / 60));
    return NextResponse.json(
      {
        error: `Too many contact inquiry requests. Please wait ${minutes} minute${minutes === 1 ? "" : "s"} and try again.`,
      },
      {
        status: 429,
        headers: { "Retry-After": String(ipLimit.retryAfterSeconds) },
      }
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const validated = validateContactPayload(body);
  if (!validated.ok) {
    return NextResponse.json({ error: validated.error }, { status: 400 });
  }

  const emailLimit = await consumeRateLimit(
    `public_contact:email:${validated.data.email.toLowerCase()}`,
    RATE_LIMIT_POLICIES.publicContactEmail
  );
  if (!emailLimit.allowed) {
    const minutes = Math.max(1, Math.ceil(emailLimit.retryAfterSeconds / 60));
    return NextResponse.json(
      {
        error: `Too many inquiries submitted for this email address. Please wait ${minutes} minute${minutes === 1 ? "" : "s"} and try again.`,
      },
      {
        status: 429,
        headers: { "Retry-After": String(emailLimit.retryAfterSeconds) },
      }
    );
  }

  const [inserted] = await db
    .insert(schema.contactInquiries)
    .values({
      name: validated.data.name,
      email: validated.data.email,
      organization: validated.data.organization,
      topic: validated.data.topic,
      message: validated.data.message,
      status: "new",
      submittedAt: validated.data.submittedAt,
    })
    .returning({ id: schema.contactInquiries.id });

  const recipient =
    process.env.CONTACT_INQUIRY_TO_EMAIL?.trim() || DEFAULT_CONTACT_RECIPIENT;
  const emailContent = buildContactInquiryEmail({
    id: inserted.id,
    ...validated.data,
  });

  try {
    await sendEventEmail({
      to: recipient,
      replyTo: validated.data.email,
      subject: emailContent.subject,
      html: emailContent.html,
      text: emailContent.text,
    });
  } catch (err) {
    console.error(
      `[public/contact] Saved inquiry ${inserted.id} but failed to send email notification:`,
      err
    );
  }

  return NextResponse.json({ ok: true, id: inserted.id }, { status: 201 });
}
