const CAIRO_TIME_ZONE = "Africa/Cairo";

export interface SessionSlotInfo {
  start: string;
  label: string;
  capacity: number;
  booked: number;
  remaining: number;
}

/**
 * Formats a Date into a concise Cairo wall-clock time label (e.g. "10:00 AM").
 */
export function formatCairoSlotTime(date: Date): string {
  return new Intl.DateTimeFormat("en-US", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
    timeZone: CAIRO_TIME_ZONE,
  }).format(date);
}

/**
 * Formats a Date into full Cairo date & time (e.g. "September 19, 2026, 10:00 AM").
 */
export function formatCairoEventDateTime(date: Date): string {
  const datePart = new Intl.DateTimeFormat("en-US", {
    month: "long",
    day: "numeric",
    year: "numeric",
    timeZone: CAIRO_TIME_ZONE,
  }).format(date);
  const timePart = formatCairoSlotTime(date);
  return `${datePart}, ${timePart}`;
}

/**
 * Computes effective total seat capacity for a campaign session:
 * - Plain capacity session (`slotDurationMinutes <= 0`): `bookingLimit`
 * - Slot-based session (`slotDurationMinutes > 0`):
 *   `floor(durationMinutes / slotDurationMinutes) * parallelCapacity`
 */
export function computeSessionCapacity(session: {
  durationMinutes: number;
  bookingLimit: number;
  slotDurationMinutes: number;
  parallelCapacity: number;
}): number {
  if (session.slotDurationMinutes > 0) {
    const slotCount = Math.floor(
      Math.max(0, session.durationMinutes) / session.slotDurationMinutes
    );
    return slotCount * Math.max(1, session.parallelCapacity);
  }
  return Math.max(0, session.bookingLimit);
}

/**
 * Builds the time-slot grid for a slot-based session with per-slot remaining capacity.
 */
export function buildSessionSlots(input: {
  date: Date;
  durationMinutes: number;
  slotDurationMinutes: number;
  parallelCapacity: number;
  bookedSlotStarts: readonly (Date | null | undefined)[];
}): SessionSlotInfo[] {
  if (input.slotDurationMinutes <= 0 || input.durationMinutes <= 0) {
    return [];
  }

  const slotCount = Math.floor(input.durationMinutes / input.slotDurationMinutes);
  const capacity = Math.max(1, input.parallelCapacity);
  const bookedBySlot = new Map<number, number>();

  for (const slotStart of input.bookedSlotStarts) {
    if (!slotStart) continue;
    const ms = slotStart.getTime();
    bookedBySlot.set(ms, (bookedBySlot.get(ms) ?? 0) + 1);
  }

  const startMs = input.date.getTime();
  const slotDurationMs = input.slotDurationMinutes * 60_000;
  const slots: SessionSlotInfo[] = [];

  for (let i = 0; i < slotCount; i += 1) {
    const start = new Date(startMs + i * slotDurationMs);
    const booked = bookedBySlot.get(start.getTime()) ?? 0;
    slots.push({
      start: start.toISOString(),
      label: formatCairoSlotTime(start),
      capacity,
      booked,
      remaining: Math.max(0, capacity - booked),
    });
  }

  return slots;
}

/**
 * Validates that a selected slot timestamp falls within the session's window
 * and aligns strictly on a `slotDurationMinutes` boundary from `session.date`.
 */
export function validateSlotSelection(
  session: {
    date: Date;
    durationMinutes: number;
    slotDurationMinutes: number;
  },
  slotStart: Date | null | undefined
): { ok: true; slotDate: Date } | { ok: false; error: string } {
  if (!slotStart || Number.isNaN(slotStart.getTime())) {
    return { ok: false, error: "Please select a valid time slot." };
  }
  if (session.slotDurationMinutes <= 0) {
    return { ok: false, error: "This session does not use time slots." };
  }

  const diffMs = slotStart.getTime() - session.date.getTime();
  const slotDurationMs = session.slotDurationMinutes * 60_000;
  const windowMs = session.durationMinutes * 60_000;

  if (diffMs < 0 || diffMs + slotDurationMs > windowMs) {
    return { ok: false, error: "The selected time slot is outside the session window." };
  }
  if (diffMs % slotDurationMs !== 0) {
    return { ok: false, error: "The selected time slot is not aligned to the session grid." };
  }

  return { ok: true, slotDate: slotStart };
}
