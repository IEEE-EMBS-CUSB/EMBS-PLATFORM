import { describe, expect, it } from "vitest";
import {
  buildSessionSlots,
  computeSessionCapacity,
  formatCairoSlotTime,
  validateSlotSelection,
} from "@/lib/events-slots";

describe("events-slots", () => {
  it("computes capacity for plain vs slot-based sessions", () => {
    expect(
      computeSessionCapacity({
        durationMinutes: 90,
        bookingLimit: 40,
        slotDurationMinutes: 0,
        parallelCapacity: 1,
      })
    ).toBe(40);

    // 120 min / 15 min = 8 slots * 3 reviewers = 24
    expect(
      computeSessionCapacity({
        durationMinutes: 120,
        bookingLimit: 10, // ignored when slotDurationMinutes > 0
        slotDurationMinutes: 15,
        parallelCapacity: 3,
      })
    ).toBe(24);
  });

  it("builds Cairo-formatted slot grids with accurate per-slot remaining counts", () => {
    // 2026-09-19 10:00 Cairo (UTC+3 during Egyptian summer time = 07:00Z)
    const sessionStart = new Date("2026-09-19T07:00:00.000Z");
    const slot2 = new Date("2026-09-19T07:15:00.000Z");
    const slots = buildSessionSlots({
      date: sessionStart,
      durationMinutes: 45,
      slotDurationMinutes: 15,
      parallelCapacity: 2,
      bookedSlotStarts: [sessionStart, sessionStart, slot2],
    });

    expect(slots).toHaveLength(3);
    expect(slots[0]).toMatchObject({
      start: sessionStart.toISOString(),
      capacity: 2,
      booked: 2,
      remaining: 0,
    });
    expect(slots[1]).toMatchObject({
      start: slot2.toISOString(),
      capacity: 2,
      booked: 1,
      remaining: 1,
    });
    expect(slots[2]).toMatchObject({
      capacity: 2,
      booked: 0,
      remaining: 2,
    });
    expect(slots[0].label).toBe(formatCairoSlotTime(sessionStart));
  });

  it("validates slot alignment and session window boundaries", () => {
    const start = new Date("2026-09-19T07:00:00.000Z");
    const session = {
      date: start,
      durationMinutes: 60,
      slotDurationMinutes: 15,
    };

    // Valid aligned slots: +0, +15, +30, +45
    expect(validateSlotSelection(session, start).ok).toBe(true);
    expect(
      validateSlotSelection(session, new Date("2026-09-19T07:45:00.000Z")).ok
    ).toBe(true);

    // Unaligned (+10 min)
    expect(
      validateSlotSelection(session, new Date("2026-09-19T07:10:00.000Z")).ok
    ).toBe(false);

    // Out of window (before start or at/after end)
    expect(
      validateSlotSelection(session, new Date("2026-09-19T06:45:00.000Z")).ok
    ).toBe(false);
    expect(
      validateSlotSelection(session, new Date("2026-09-19T08:00:00.000Z")).ok
    ).toBe(false);
  });
});
