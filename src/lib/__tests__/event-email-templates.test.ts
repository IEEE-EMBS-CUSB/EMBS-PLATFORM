import { describe, expect, it } from "vitest";
import {
  ATTENDANCE_QR_CID,
  buildBookingConfirmationEmail,
  buildRegistrationConfirmationEmail,
  buildRegistrationReceivedEmail,
  buildRegistrationRejectionEmail,
} from "@/lib/event-email-templates";

describe("event-email-templates", () => {
  it("generates an in-memory QR PNG CID attachment and uses solid #772583 fallback banner when no headerImageUrl", async () => {
    const email = await buildRegistrationConfirmationEmail({
      attendeeName: "Mona <script>alert(1)</script>",
      campaignTitle: "CUBES 2026",
      campaignDateLabel: "September 19, 2026",
      checkInUrl: "https://portal.embs.ieeecusb.org/events-admin/cubes-2026/attendees/reg-1",
      branding: {},
    });

    expect(email.subject).toContain("CUBES 2026");
    expect(email.html).toContain(`cid:${ATTENDANCE_QR_CID}`);
    expect(email.html).toContain("#772583");
    expect(email.html).not.toContain("<script>");
    expect(email.html).toContain("&lt;script&gt;");
    expect(email.attachments).toHaveLength(1);
    expect(email.attachments[0].cid).toBe(ATTENDANCE_QR_CID);
    expect(email.attachments[0].contentType).toBe("image/png");
    expect(Buffer.isBuffer(email.attachments[0].content)).toBe(true);
    // PNG magic bytes: 89 50 4E 47
    expect((email.attachments[0].content as Buffer).subarray(0, 4)).toEqual(
      Buffer.from([0x89, 0x50, 0x4e, 0x47])
    );
  });

  it("builds a Registration Received email without QR attachment while awaiting approval", () => {
    const email = buildRegistrationReceivedEmail({
      attendeeName: "Hana",
      campaignTitle: "CUBES 2026",
      campaignDateLabel: "September 19, 2026",
      locationName: "Cairo University",
      manageTicketUrl: "https://portal.embs.ieeecusb.org/e/cubes-2026/ticket/reg-1?t=abc",
      branding: {},
    });

    expect(email.subject).toBe("Registration Received — CUBES 2026");
    expect(email.html).toContain("received your application");
    expect(email.html).toContain("Cairo University");
    expect(email.html).toContain("https://portal.embs.ieeecusb.org/e/cubes-2026/ticket/reg-1?t=abc");
    expect(email.html).not.toContain(`cid:${ATTENDANCE_QR_CID}`);
    expect(email.attachments).toEqual([]);
  });

  it("includes campaign header image, logo, and Cairo slot time for slot-based session booking without re-attaching QR", async () => {
    const email = await buildBookingConfirmationEmail({
      attendeeName: "Omar",
      campaignTitle: "CUBES 2026",
      sessionName: "CV Review",
      sessionDateLabel: "September 19, 2026, 10:00 AM",
      slotTimeLabel: "10:15 AM",
      manageTicketUrl: "https://portal.embs.ieeecusb.org/e/cubes-2026/ticket/reg-1?t=abc",
      branding: {
        headerImageUrl: "https://res.cloudinary.com/demo/image/upload/header.jpg",
        logoUrl: "https://res.cloudinary.com/demo/image/upload/logo.png",
        accentColor: "#FFC627",
      },
    });

    expect(email.html).toContain("https://res.cloudinary.com/demo/image/upload/header.jpg");
    expect(email.html).toContain("https://res.cloudinary.com/demo/image/upload/logo.png");
    expect(email.html).toContain("10:15 AM");
    expect(email.html).toContain("https://portal.embs.ieeecusb.org/e/cubes-2026/ticket/reg-1?t=abc");
    expect(email.html).not.toContain(`cid:${ATTENDANCE_QR_CID}`);
    expect(email.attachments).toEqual([]);
  });

  it("builds a clean rejection notice with escaped reason and no QR attachment", () => {
    const email = buildRegistrationRejectionEmail({
      attendeeName: "Salma",
      campaignTitle: "CUBES 2026",
      reason: "Payment receipt was blurry — please re-register.",
      registerUrl: "https://portal.embs.ieeecusb.org/e/cubes-2026/register",
      branding: {},
    });

    expect(email.html).toContain("Payment receipt was blurry");
    expect(email.html).toContain("https://portal.embs.ieeecusb.org/e/cubes-2026/register");
    expect(email.attachments).toEqual([]);
  });

  it("renders a centered uncropped poster block in email HTML for 4:5 Instagram poster branding", async () => {
    const email = await buildRegistrationConfirmationEmail({
      attendeeName: "Laila",
      campaignTitle: "CUBES 2027",
      campaignDateLabel: "March 14, 2027",
      checkInUrl: "https://portal.embs.ieeecusb.org/events-admin/cubes-2027/attendees/reg-2",
      branding: {
        headerImageUrl: "https://res.cloudinary.com/demo/image/upload/poster.jpg",
        headerImageWidth: 819,
        headerImageHeight: 1024,
      },
    });

    expect(email.html).toContain("https://res.cloudinary.com/demo/image/upload/poster.jpg");
    expect(email.html).toContain("max-width:320px");
  });
});
