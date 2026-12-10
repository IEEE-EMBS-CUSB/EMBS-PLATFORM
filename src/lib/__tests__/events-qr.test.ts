import { describe, expect, it } from "vitest";
import { parseScannedAttendeeQr } from "@/lib/events-qr";

describe("parseScannedAttendeeQr", () => {
  const id = "d6c3c5f1-d952-434a-b770-b48993ef881b";

  it("parses full URLs with ?scan=1, relative paths, and raw UUIDs", () => {
    expect(
      parseScannedAttendeeQr(
        `https://portal.embs.ieeecusb.org/events-admin/cubes-2026/attendees/${id}?scan=1`,
        "cubes-2026"
      )
    ).toEqual({ ok: true, registrationId: id, scannedSlug: "cubes-2026" });

    expect(
      parseScannedAttendeeQr(
        `/events-admin/cubes-2026/attendees/${id}`,
        "cubes-2026"
      )
    ).toEqual({ ok: true, registrationId: id, scannedSlug: "cubes-2026" });

    expect(parseScannedAttendeeQr(id, "cubes-2026")).toEqual({
      ok: true,
      registrationId: id,
      scannedSlug: null,
    });
  });

  it("flags QR tickets belonging to a different event campaign", () => {
    const res = parseScannedAttendeeQr(
      `https://portal.embs.ieeecusb.org/events-admin/cubes-2025/attendees/${id}?scan=1`,
      "cubes-2026"
    );
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.code).toBe("wrong_event");
  });

  it("rejects unrelated URLs or garbage strings", () => {
    const res = parseScannedAttendeeQr("https://example.com/hello", "cubes-2026");
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.code).toBe("invalid");
  });
});
