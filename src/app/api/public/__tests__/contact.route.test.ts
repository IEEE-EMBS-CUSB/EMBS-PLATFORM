import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import * as schema from "@/db/schema";

const mockSendEventEmail = vi.hoisted(() => vi.fn());
const mockConsumeRateLimit = vi.hoisted(() => vi.fn());

vi.mock("@/lib/mailer", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/mailer")>();
  return {
    ...actual,
    sendEventEmail: mockSendEventEmail,
  };
});

vi.mock("@/lib/rate-limit", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/rate-limit")>();
  return {
    ...actual,
    consumeRateLimit: mockConsumeRateLimit,
  };
});

import { POST } from "@/app/api/public/contact/route";
import { config as proxyConfig } from "@/proxy";

const TEST_SECRET = "super-secret-contact-token-32-chars-min";

function buildRequest(
  body: unknown,
  options?: {
    authHeader?: string | null;
    rawBody?: string;
    ip?: string;
  }
): NextRequest {
  const headers: Record<string, string> = {
    "content-type": "application/json",
  };
  if (options?.authHeader !== null) {
    headers.authorization =
      options?.authHeader ?? `Bearer ${TEST_SECRET}`;
  }
  if (options?.ip) {
    headers["x-forwarded-for"] = options.ip;
  }

  return new NextRequest("http://localhost:3000/api/public/contact", {
    method: "POST",
    headers,
    body: options?.rawBody ?? JSON.stringify(body),
  });
}

describe("POST /api/public/contact", () => {
  const originalSecret = process.env.EMBS_PLATFORM_CONTACT_SECRET;
  const originalToEmail = process.env.CONTACT_INQUIRY_TO_EMAIL;
  const createdIds: string[] = [];

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.EMBS_PLATFORM_CONTACT_SECRET = TEST_SECRET;
    delete process.env.CONTACT_INQUIRY_TO_EMAIL;
    mockConsumeRateLimit.mockResolvedValue({
      allowed: true,
      retryAfterSeconds: 0,
    });
    mockSendEventEmail.mockResolvedValue({ skipped: false });
  });

  afterEach(async () => {
    if (originalSecret === undefined) {
      delete process.env.EMBS_PLATFORM_CONTACT_SECRET;
    } else {
      process.env.EMBS_PLATFORM_CONTACT_SECRET = originalSecret;
    }
    if (originalToEmail === undefined) {
      delete process.env.CONTACT_INQUIRY_TO_EMAIL;
    } else {
      process.env.CONTACT_INQUIRY_TO_EMAIL = originalToEmail;
    }

    for (const id of createdIds.splice(0)) {
      await db
        .delete(schema.contactInquiries)
        .where(eq(schema.contactInquiries.id, id));
    }
  });

  it("is not intercepted by src/proxy.ts session matchers", () => {
    const matchers = proxyConfig.matcher;
    expect(
      matchers.some(
        (m) => m.startsWith("/api/public") || m === "/api/:path*"
      )
    ).toBe(false);
  });

  it("returns 503 when EMBS_PLATFORM_CONTACT_SECRET is not configured", async () => {
    delete process.env.EMBS_PLATFORM_CONTACT_SECRET;
    const req = buildRequest({
      name: "Omar Tarek",
      email: "omar@example.com",
      topic: "Partnership",
      message: "Interested in partnering with IEEE EMBS CUSB.",
    });

    const res = await POST(req);
    expect(res.status).toBe(503);
    const json = await res.json();
    expect(json.error).toBeTypeOf("string");
    expect(mockSendEventEmail).not.toHaveBeenCalled();
  });

  it("returns 401 when Authorization header is missing, malformed, or mismatched", async () => {
    const payload = {
      name: "Omar Tarek",
      email: "omar@example.com",
      topic: "Partnership",
      message: "Interested in partnering with IEEE EMBS CUSB.",
    };

    const resMissing = await POST(buildRequest(payload, { authHeader: null }));
    expect(resMissing.status).toBe(401);

    const resNonBearer = await POST(
      buildRequest(payload, { authHeader: `Basic ${TEST_SECRET}` })
    );
    expect(resNonBearer.status).toBe(401);

    const resShortMismatch = await POST(
      buildRequest(payload, { authHeader: "Bearer wrong" })
    );
    expect(resShortMismatch.status).toBe(401);

    const resSameLenMismatch = await POST(
      buildRequest(payload, {
        authHeader: `Bearer ${"x".repeat(TEST_SECRET.length)}`,
      })
    );
    expect(resSameLenMismatch.status).toBe(401);
    expect(mockSendEventEmail).not.toHaveBeenCalled();
  });

  it("returns 429 with Retry-After when IP rate limit is exceeded", async () => {
    mockConsumeRateLimit.mockResolvedValueOnce({
      allowed: false,
      retryAfterSeconds: 180,
    });

    const req = buildRequest(
      {
        name: "Omar Tarek",
        email: "omar@example.com",
        topic: "Partnership",
        message: "Interested in partnering with IEEE EMBS CUSB.",
      },
      { ip: "203.0.113.42" }
    );

    const res = await POST(req);
    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBe("180");
    const json = await res.json();
    expect(json.error).toMatch(/too many/i);
    expect(mockSendEventEmail).not.toHaveBeenCalled();
  });

  it("returns 429 with Retry-After when per-email rate limit is exceeded", async () => {
    mockConsumeRateLimit
      .mockResolvedValueOnce({ allowed: true, retryAfterSeconds: 0 })
      .mockResolvedValueOnce({ allowed: false, retryAfterSeconds: 300 });

    const req = buildRequest({
      name: "Omar Tarek",
      email: "omar@example.com",
      topic: "Partnership",
      message: "Interested in partnering with IEEE EMBS CUSB.",
    });

    const res = await POST(req);
    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBe("300");
    const json = await res.json();
    expect(json.error).toMatch(/too many/i);
    expect(mockSendEventEmail).not.toHaveBeenCalled();
  });

  it("returns 400 for invalid JSON or invalid payload fields", async () => {
    const resBadJson = await POST(
      buildRequest(null, { rawBody: "{ invalid json" })
    );
    expect(resBadJson.status).toBe(400);
    expect((await resBadJson.json()).error).toBeTypeOf("string");

    const invalidCases: unknown[] = [
      {
        name: "A",
        email: "omar@example.com",
        topic: "Partnership",
        message: "Valid message longer than ten chars.",
      },
      {
        name: "Omar Tarek",
        email: "not-an-email",
        topic: "Partnership",
        message: "Valid message longer than ten chars.",
      },
      {
        name: "Omar Tarek",
        email: "omar@example.com",
        organization: "x".repeat(161),
        topic: "Partnership",
        message: "Valid message longer than ten chars.",
      },
      {
        name: "Omar Tarek",
        email: "omar@example.com",
        topic: "   ",
        message: "Valid message longer than ten chars.",
      },
      {
        name: "Omar Tarek",
        email: "omar@example.com",
        topic: "Partnership",
        message: "Too short",
      },
      {
        name: "Omar Tarek",
        email: "omar@example.com",
        topic: "Partnership",
        message: "Valid message longer than ten chars.",
        submittedAt: "not-a-timestamp",
      },
    ];

    for (const payload of invalidCases) {
      const res = await POST(buildRequest(payload));
      expect(res.status).toBe(400);
      const json = await res.json();
      expect(json.error).toBeTypeOf("string");
    }

    expect(mockSendEventEmail).not.toHaveBeenCalled();
  });

  it("persists a valid inquiry, escapes HTML in email notification, sets replyTo, and returns 201", async () => {
    process.env.CONTACT_INQUIRY_TO_EMAIL = "board@ieeecusb.org";

    const submittedAt = "2026-12-16T13:00:00.000Z";
    const req = buildRequest({
      name: "  Omar <script>alert(1)</script> Tarek  ",
      email: "  omar@example.com  ",
      organization: "  Cairo & MedTech \"Lab\"  ",
      topic: "  Partnership & Sponsorship  ",
      message: "  Interested in <b>partnering</b> with IEEE EMBS CUSB.\nLine two.  ",
      submittedAt,
    });

    const res = await POST(req);
    expect(res.status).toBe(201);
    const json = await res.json();
    expect(json.ok).toBe(true);
    expect(json.id).toBeTypeOf("string");
    createdIds.push(json.id);

    const [saved] = await db
      .select()
      .from(schema.contactInquiries)
      .where(eq(schema.contactInquiries.id, json.id))
      .limit(1);

    expect(saved).toBeDefined();
    expect(saved.name).toBe("Omar <script>alert(1)</script> Tarek");
    expect(saved.email).toBe("omar@example.com");
    expect(saved.organization).toBe('Cairo & MedTech "Lab"');
    expect(saved.topic).toBe("Partnership & Sponsorship");
    expect(saved.message).toBe(
      "Interested in <b>partnering</b> with IEEE EMBS CUSB.\nLine two."
    );
    expect(saved.status).toBe("new");
    expect(saved.submittedAt.toISOString()).toBe(submittedAt);

    expect(mockSendEventEmail).toHaveBeenCalledTimes(1);
    const mailArgs = mockSendEventEmail.mock.calls[0][0];
    expect(mailArgs.to).toBe("board@ieeecusb.org");
    expect(mailArgs.replyTo).toBe("omar@example.com");
    expect(mailArgs.subject).toContain("Partnership & Sponsorship");
    expect(mailArgs.html).not.toContain("<script>");
    expect(mailArgs.html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(mailArgs.html).toContain("Cairo &amp; MedTech &quot;Lab&quot;");
    expect(mailArgs.html).toContain("&lt;b&gt;partnering&lt;/b&gt;");
    expect(mailArgs.html).toContain("<br />");
  });

  it("defaults recipient to embs@ieeecusb.org, stores omitted organization as null, and keeps DB record if mailer throws", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    mockSendEventEmail.mockRejectedValueOnce(new Error("SMTP connection refused"));

    const req = buildRequest({
      name: "Salma Hassan",
      email: "salma@example.com",
      organization: "   ",
      topic: "Membership",
      message: "How can I join the IEEE EMBS CUSB biomedical track this semester?",
    });

    const res = await POST(req);
    expect(res.status).toBe(201);
    const json = await res.json();
    expect(json.ok).toBe(true);
    expect(json.id).toBeTypeOf("string");
    createdIds.push(json.id);

    const [saved] = await db
      .select()
      .from(schema.contactInquiries)
      .where(eq(schema.contactInquiries.id, json.id))
      .limit(1);

    expect(saved).toBeDefined();
    expect(saved.organization).toBeNull();
    expect(saved.status).toBe("new");
    expect(mockSendEventEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        to: "embs@ieeecusb.org",
        replyTo: "salma@example.com",
      })
    );
    expect(errorSpy).toHaveBeenCalled();
    errorSpy.mockRestore();
  });
});
