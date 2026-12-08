import { describe, expect, it } from "vitest";
import {
  formatCairoDateTimeLocal,
  formatDateInCairo,
  formatDisplayDateTime,
  parseTaskDueAt,
} from "@/lib/format";

describe("Cairo deadline parsing and formatting", () => {
  it("parses YYYY-MM-DD date-only deadlines as 11:59 PM Africa/Cairo in winter (UTC+2)", () => {
    const parsed = parseTaskDueAt("2026-12-13");
    expect(parsed).not.toBeNull();
    expect(parsed!.toISOString()).toBe("2026-12-13T21:59:00.000Z");
    expect(formatDisplayDateTime(parsed)).toBe("Dec 13, 2026, 11:59 PM");
    expect(formatCairoDateTimeLocal(parsed)).toBe("2026-12-13T23:59");
  });

  it("parses YYYY-MM-DD date-only deadlines as 11:59 PM Africa/Cairo during Egypt DST (UTC+3)", () => {
    const parsed = parseTaskDueAt("2026-07-15");
    expect(parsed).not.toBeNull();
    expect(parsed!.toISOString()).toBe("2026-07-15T20:59:00.000Z");
    expect(formatDisplayDateTime(parsed)).toBe("Jul 15, 2026, 11:59 PM");
    expect(formatCairoDateTimeLocal(parsed)).toBe("2026-07-15T23:59");
  });

  it("parses timezone-naive datetime-local inputs as Africa/Cairo wall time and preserves explicit ISO timestamps", () => {
    const naive = parseTaskDueAt("2026-12-13T23:59");
    expect(naive?.toISOString()).toBe("2026-12-13T21:59:00.000Z");

    const explicit = parseTaskDueAt("2026-12-13T18:00:00.000Z");
    expect(explicit?.toISOString()).toBe("2026-12-13T18:00:00.000Z");
  });

  it("rejects invalid or non-existent calendar dates", () => {
    expect(parseTaskDueAt("")).toBeNull();
    expect(parseTaskDueAt("not-a-date")).toBeNull();
    expect(parseTaskDueAt("2026-02-30")).toBeNull();
    expect(parseTaskDueAt("2026-13-01")).toBeNull();
  });

  it("formats UTC timestamps crossing midnight into Africa/Cairo YYYY-MM-DD", () => {
    // 2026-11-30 22:30 UTC == 2026-12-01 00:30 Africa/Cairo (UTC+2)
    expect(formatDateInCairo("2026-11-30T22:30:00.000Z")).toBe("2026-12-01");
    expect(formatDateInCairo(new Date("2026-12-13T21:59:00.000Z"))).toBe("2026-12-13");
  });
});
