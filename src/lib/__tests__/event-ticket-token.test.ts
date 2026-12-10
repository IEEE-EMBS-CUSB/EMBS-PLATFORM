import { describe, expect, it } from "vitest";
import {
  buildAttendeeTicketUrl,
  signAttendeeTicketToken,
  verifyAttendeeTicketToken,
} from "@/lib/event-ticket-token";

describe("event-ticket-token", () => {
  it("signs and verifies valid attendee ticket tokens and rejects tampered tokens", () => {
    const token = signAttendeeTicketToken("camp-1", "reg-1");
    expect(verifyAttendeeTicketToken("camp-1", "reg-1", token)).toBe(true);
    expect(verifyAttendeeTicketToken("camp-1", "reg-2", token)).toBe(false);
    expect(verifyAttendeeTicketToken("camp-2", "reg-1", token)).toBe(false);
    expect(verifyAttendeeTicketToken("camp-1", "reg-1", "forged-token")).toBe(
      false
    );
    expect(verifyAttendeeTicketToken("camp-1", "reg-1", "")).toBe(false);
  });

  it("builds a clean self-service ticket URL with signed token query param", () => {
    const url = buildAttendeeTicketUrl(
      "https://portal.embs.ieeecusb.org/",
      "cubes-2026",
      "camp-1",
      "reg-1"
    );
    expect(url).toMatch(
      /^https:\/\/portal\.embs\.ieeecusb\.org\/e\/cubes-2026\/ticket\/reg-1\?t=[A-Za-z0-9_-]+$/
    );
  });
});
