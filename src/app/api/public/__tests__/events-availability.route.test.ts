import { describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mockAvailability = vi.hoisted(() => vi.fn());

vi.mock("@/services/events", () => ({
  getPublicCampaignAvailability: mockAvailability,
}));

import {
  GET,
  OPTIONS,
} from "@/app/api/public/events/[slug]/availability/route";

describe("GET /api/public/events/[slug]/availability", () => {
  it("responds 204 with CORS headers on OPTIONS preflight", () => {
    const res = OPTIONS();
    expect(res.status).toBe(204);
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe(
      "https://embs.ieeecusb.org"
    );
    expect(res.headers.get("Vary")).toBe("Origin");
    expect(res.headers.get("Access-Control-Allow-Methods")).toContain("GET");
  });

  it("returns 404 with CORS headers when event is draft or missing", async () => {
    mockAvailability.mockResolvedValueOnce(null);
    const req = new NextRequest(
      "http://localhost:3000/api/public/events/unknown-event/availability"
    );
    const res = await GET(req, { params: Promise.resolve({ slug: "unknown-event" }) });
    expect(res.status).toBe(404);
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe(
      "https://embs.ieeecusb.org"
    );
  });

  it("returns 200 with live seats, slots, and CORS headers for published campaigns", async () => {
    mockAvailability.mockResolvedValueOnce({
      slug: "cubes-2026",
      title: "CUBES 2026",
      description: null,
      startsAt: "2026-09-19T07:00:00.000Z",
      endsAt: null,
      registrationDeadline: null,
      isRegistrationOpen: true,
      isBookingOpen: true,
      hasSessions: true,
      requiresNationalId: true,
      requiresUniversity: true,
      requiresFaculty: true,
      requiresMajor: true,
      maxRegistrations: 200,
      registeredCount: 45,
      remainingRegistrations: 155,
      registerUrl: "http://localhost:3000/e/cubes-2026/register",
      sessions: [
        {
          id: "sess-1",
          name: "CV Review",
          category: "Career",
          date: "2026-09-19T07:00:00.000Z",
          durationMinutes: 60,
          description: null,
          slotDurationMinutes: 15,
          parallelCapacity: 2,
          bookingLimit: 8,
          bookedCount: 1,
          remainingSlots: 7,
          isFull: false,
          bookingUrl: "http://localhost:3000/e/cubes-2026/sessions/sess-1",
          slots: [
            {
              start: "2026-09-19T07:00:00.000Z",
              label: "10:00 AM",
              capacity: 2,
              booked: 1,
              remaining: 1,
            },
          ],
        },
      ],
    });

    const req = new NextRequest(
      "http://localhost:3000/api/public/events/cubes-2026/availability"
    );
    const res = await GET(req, { params: Promise.resolve({ slug: "cubes-2026" }) });
    expect(res.status).toBe(200);
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe(
      "https://embs.ieeecusb.org"
    );
    const json = await res.json();
    expect(json.slug).toBe("cubes-2026");
    expect(json.remainingRegistrations).toBe(155);
    expect(json.sessions[0].slots[0].remaining).toBe(1);
  });
});
