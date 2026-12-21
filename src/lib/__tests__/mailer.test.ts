import { afterEach, describe, expect, it, vi } from "vitest";
import { sendEventEmail, type MailTransporter } from "@/lib/mailer";

describe("mailer", () => {
  const originalTesting = process.env.TESTING;
  const originalFrom = process.env.SMTP_FROM;

  afterEach(() => {
    if (originalTesting === undefined) delete process.env.TESTING;
    else process.env.TESTING = originalTesting;
    if (originalFrom === undefined) delete process.env.SMTP_FROM;
    else process.env.SMTP_FROM = originalFrom;
  });

  it("completely skips SMTP including verify() when TESTING=true", async () => {
    process.env.TESTING = "true";
    const mockTransporter: MailTransporter = {
      verify: vi.fn().mockResolvedValue(true),
      sendMail: vi.fn().mockResolvedValue({ messageId: "test" }),
    };

    const result = await sendEventEmail(
      {
        to: "attendee@example.com",
        subject: "Test",
        html: "<p>Hello</p>",
      },
      mockTransporter
    );

    expect(result).toEqual({ skipped: true });
    expect(mockTransporter.verify).not.toHaveBeenCalled();
    expect(mockTransporter.sendMail).not.toHaveBeenCalled();
  });

  it("verifies transporter and sends email with CID attachments when TESTING is not true", async () => {
    process.env.TESTING = "false";
    process.env.SMTP_FROM = "IEEE EMBS <events@embs.ieeecusb.org>";

    const mockTransporter: MailTransporter = {
      verify: vi.fn().mockResolvedValue(true),
      sendMail: vi.fn().mockResolvedValue({ messageId: "msg-1" }),
    };

    const qrBuffer = Buffer.from("fake-png");
    const result = await sendEventEmail(
      {
        to: "student@cu.edu.eg",
        subject: "Registration Confirmed",
        html: '<img src="cid:attendance-qr@embs" />',
        attachments: [
          {
            filename: "attendance-qr.png",
            content: qrBuffer,
            cid: "attendance-qr@embs",
            contentType: "image/png",
          },
        ],
      },
      mockTransporter
    );

    expect(result).toEqual({ skipped: false });
    expect(mockTransporter.verify).toHaveBeenCalledTimes(1);
    expect(mockTransporter.sendMail).toHaveBeenCalledWith(
      expect.objectContaining({
        from: "IEEE EMBS <events@embs.ieeecusb.org>",
        to: "student@cu.edu.eg",
        subject: "Registration Confirmed",
        attachments: expect.arrayContaining([
          expect.objectContaining({ cid: "attendance-qr@embs" }),
        ]),
      })
    );
  });

  it("forwards replyTo header when provided", async () => {
    process.env.TESTING = "false";
    process.env.SMTP_FROM = "IEEE EMBS <events@embs.ieeecusb.org>";

    const mockTransporter: MailTransporter = {
      verify: vi.fn().mockResolvedValue(true),
      sendMail: vi.fn().mockResolvedValue({ messageId: "msg-2" }),
    };

    const result = await sendEventEmail(
      {
        to: "embs@ieeecusb.org",
        replyTo: "omar@example.com",
        subject: "New Contact Inquiry",
        html: "<p>Hello</p>",
      },
      mockTransporter
    );

    expect(result).toEqual({ skipped: false });
    expect(mockTransporter.sendMail).toHaveBeenCalledWith(
      expect.objectContaining({
        to: "embs@ieeecusb.org",
        replyTo: "omar@example.com",
      })
    );
  });
});
