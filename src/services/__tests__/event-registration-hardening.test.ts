import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { db } from "@/db";
import * as schema from "@/db/schema";
import { eq, like } from "drizzle-orm";
import {
  clearRateLimit,
  consumeRateLimit,
  type RateLimitPolicy,
} from "@/lib/rate-limit";
import { detectUploadedFileMimeType, validateAttendeeName } from "@/lib/events-validation";
import { sendEventEmail, type MailTransporter } from "@/lib/mailer";
import { registerForCampaign } from "@/services/events/public.service";
import { resendRegistrationQrAsPerson } from "@/services/events/admin.service";
import { POST as registerPost } from "@/app/api/public/events/[slug]/register/route";

const VALID_JPEG_BYTES = Buffer.from([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0xff,
  0xd9,
]);

describe("Event registration hardening & email reliability", () => {
  const runId = `evt-hard-${Date.now()}`;
  const slug = `hardening-${runId}`;
  let campaignId = "";
  let personId = "";
  let uniId = 0;
  let facId = 0;

  beforeAll(async () => {
    const [person] = await db
      .insert(schema.persons)
      .values({
        email: `${runId}-admin@cu.edu.eg`,
        fullName: "Hardening Lead",
        isActive: true,
      })
      .returning();
    personId = person.id;

    const [uni] = await db
      .select({ id: schema.universities.id })
      .from(schema.universities)
      .limit(1);
    const [fac] = await db
      .select({ id: schema.faculties.id })
      .from(schema.faculties)
      .limit(1);
    uniId = uni.id;
    facId = fac.id;

    const [campaign] = await db
      .insert(schema.campaigns)
      .values({
        slug,
        title: "Hardening Test Event",
        status: "published",
        isRegistrationOpen: true,
        requiresNationalId: false,
        requiresPayment: false,
        requiresApproval: true,
        hasSessions: false,
        createdBy: personId,
      })
      .returning();
    campaignId = campaign.id;

    await db.insert(schema.eventStaff).values({
      campaignId,
      personId,
      role: "lead",
    });
  });

  afterAll(async () => {
    await db
      .delete(schema.authRateLimits)
      .where(like(schema.authRateLimits.key, `%${runId}%`));
    await db
      .delete(schema.authRateLimits)
      .where(like(schema.authRateLimits.key, `%198.51.100.%`));
    if (campaignId) {
      await db.delete(schema.campaigns).where(eq(schema.campaigns.id, campaignId));
    }
    if (personId) {
      await db.delete(schema.persons).where(eq(schema.persons.id, personId));
    }
  });

  it("consumeRateLimit counts every attempt and locks out once maxAttempts is exceeded", async () => {
    const key = `test:consume:${runId}`;
    const policy: RateLimitPolicy = {
      maxAttempts: 2,
      windowSeconds: 60,
      lockoutSeconds: 120,
    };
    await clearRateLimit(key);
    const t0 = new Date("2026-12-12T10:00:00Z");

    const r1 = await consumeRateLimit(key, policy, t0);
    expect(r1.allowed).toBe(true);

    const r2 = await consumeRateLimit(key, policy, new Date(t0.getTime() + 1000));
    expect(r2.allowed).toBe(true);

    const r3 = await consumeRateLimit(key, policy, new Date(t0.getTime() + 2000));
    expect(r3.allowed).toBe(false);
    expect(r3.retryAfterSeconds).toBeGreaterThan(0);

    await clearRateLimit(key);
  });

  it("detects valid image/PDF magic bytes and rejects spoofed MIME types", () => {
    expect(detectUploadedFileMimeType(VALID_JPEG_BYTES)).toBe("image/jpeg");
    expect(
      detectUploadedFileMimeType(
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
      )
    ).toBe("image/png");
    expect(detectUploadedFileMimeType(Buffer.from("<html>not-an-image</html>"))).toBeNull();
  });

  it("rejects attendee names containing URLs or exceeding 100 characters", () => {
    expect(validateAttendeeName("Sara Hassan").ok).toBe(true);
    expect(validateAttendeeName("Click https://evil.example now").ok).toBe(false);
    expect(validateAttendeeName("Line1\nLine2").ok).toBe(false);
    expect(validateAttendeeName("A".repeat(101)).ok).toBe(false);
  });

  it("rate limits POST /api/public/events/[slug]/register with 429 and Retry-After", async () => {
    const testIp = `198.51.100.${Math.floor(Math.random() * 200) + 10}`;

    let lastRes: Response | null = null;
    for (let i = 0; i < 7; i++) {
      const fd = new FormData();
      fd.set("name", "Rate Test");
      const req = new NextRequest(
        `http://localhost:3000/api/public/events/${slug}/register`,
        {
          method: "POST",
          body: fd,
          headers: { "x-forwarded-for": testIp },
        }
      );
      lastRes = await registerPost(req, { params: Promise.resolve({ slug }) });
    }

    expect(lastRes?.status).toBe(429);
    expect(Number(lastRes?.headers.get("retry-after"))).toBeGreaterThan(0);
  });

  it("validates university/faculty BEFORE uploading files to Cloudinary", async () => {
    const mockUpload = vi.fn().mockResolvedValue("https://res.cloudinary.com/x/image/upload/v1/a.jpg");
    const mockMx = vi.fn().mockResolvedValue([{ exchange: "mx.cu.edu.eg", priority: 10 }]);

    // Update campaign temporarily to require payment image
    await db
      .update(schema.campaigns)
      .set({ requiresPayment: true })
      .where(eq(schema.campaigns.id, campaignId));

    try {
      const res = await registerForCampaign(
        {
          slug,
          name: "Bad Uni User",
          email: `${runId}-baduni@cu.edu.eg`,
          phone: "01012345678",
          isMale: true,
          universityId: 999999,
          facultyId: facId,
          major: "SBME",
          files: [
            {
              fieldName: "paymentImg",
              buffer: VALID_JPEG_BYTES,
              mimeType: "image/jpeg",
              size: VALID_JPEG_BYTES.length,
            },
          ],
        },
        { resolveMx: mockMx, uploadAsset: mockUpload }
      );
      expect(res.ok).toBe(false);
      expect(mockUpload).not.toHaveBeenCalled();
    } finally {
      await db
        .update(schema.campaigns)
        .set({ requiresPayment: false })
        .where(eq(schema.campaigns.id, campaignId));
    }
  });

  it("retries transient SMTP failure once before failing", async () => {
    const prevTesting = process.env.TESTING;
    delete process.env.TESTING;
    try {
      let calls = 0;
      const flakyTransporter: MailTransporter = {
        verify: vi.fn().mockResolvedValue(true),
        sendMail: vi.fn().mockImplementation(async () => {
          calls += 1;
          if (calls === 1) throw new Error("Temporary 421 SMTP busy");
          return { messageId: "ok-2" };
        }),
      };

      const res = await sendEventEmail(
        {
          to: "student@cu.edu.eg",
          subject: "Test",
          html: "<p>Hi</p>",
        },
        flakyTransporter,
        { retryDelayMs: 5 }
      );

      expect(res.skipped).toBe(false);
      expect(calls).toBe(2);
    } finally {
      if (prevTesting !== undefined) process.env.TESTING = prevTesting;
    }
  });

  it("allows staff to resend a failed Registration Received email for pending registrations", async () => {
    const mockMx = vi.fn().mockResolvedValue([{ exchange: "mx.cu.edu.eg", priority: 10 }]);
    const failingEmail = vi.fn().mockRejectedValue(new Error("SMTP timeout"));

    const reg = await registerForCampaign(
      {
        slug,
        name: "Pending Retry Student",
        email: `${runId}-pending@cu.edu.eg`,
        phone: "01055667788",
        isMale: false,
        universityId: uniId,
        facultyId: facId,
        major: "SBME",
      },
      { resolveMx: mockMx, sendEmail: failingEmail }
    );
    expect(reg.ok).toBe(true);
    if (!reg.ok) return;

    const retryEmail = vi.fn().mockResolvedValue({ skipped: false });
    const resendRes = await resendRegistrationQrAsPerson(
      personId,
      slug,
      reg.registrationId,
      { sendEmail: retryEmail }
    );

    expect(resendRes.ok).toBe(true);
    expect(retryEmail).toHaveBeenCalledTimes(1);
    expect(retryEmail.mock.calls[0][0].subject).toContain("Registration Received");
  });
});
