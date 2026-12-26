import { buildSessionSlots } from "@/lib/events-slots";
import { parseTaskDueAt } from "@/lib/format";

export const IEEE_BRAND_SWATCHES = [
  { name: "CUBES Gold", hex: "#ffc627" },
  { name: "EMBS Purple", hex: "#772583" },
  { name: "IEEE Blue", hex: "#00629b" },
  { name: "IEEE Navy", hex: "#002855" },
  { name: "EMBS Teal", hex: "#009ca6" },
  { name: "EMBS Cyan", hex: "#00a3e0" },
  { name: "EMBS Green", hex: "#78be20" },
] as const;

export const SLOT_PRESET_MINUTES = [10, 15, 20, 30, 45, 60] as const;

export function previewSlotSchedule(input: {
  dateLocal: string;
  durationMinutes: string;
  slotDurationMinutes: string;
  parallelCapacity: string;
}) {
  const dur = Math.max(0, Math.floor(Number(input.durationMinutes) || 0));
  const slotDur = Math.max(0, Math.floor(Number(input.slotDurationMinutes) || 0));
  const parallel = Math.max(1, Math.floor(Number(input.parallelCapacity) || 1));
  if (dur <= 0 || slotDur <= 0 || slotDur > dur) {
    return { slotCount: 0, totalCapacity: 0, labels: [] as string[] };
  }
  const baseDate =
    (input.dateLocal.trim() ? parseTaskDueAt(input.dateLocal.trim()) : null) ??
    new Date("2026-01-01T08:00:00Z"); // 10:00 AM Cairo fallback when date not picked yet
  const slots = buildSessionSlots({
    date: baseDate,
    durationMinutes: dur,
    slotDurationMinutes: slotDur,
    parallelCapacity: parallel,
    bookedSlotStarts: [],
  });
  return {
    slotCount: slots.length,
    totalCapacity: slots.length * parallel,
    labels: slots.map((s) => s.label),
  };
}
