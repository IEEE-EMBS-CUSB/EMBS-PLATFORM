import {
  and,
  asc,
  eq,
  inArray,
} from "drizzle-orm";
import {
  db,
  withTransaction,
} from "@/db";
import * as schema from "@/db/schema";

import {
  canCancelBookings,
  canCheckInAttendees,
} from "@/lib/events-permissions";
import {
  buildSessionSlots,
  computeSessionCapacity,
} from "@/lib/events-slots";
import { parseScannedAttendeeQr } from "@/lib/events-qr";

import {
  recordEventAudit,
  resolveCampaignAccess,
} from "../access.service";

import type { ServiceResult } from "./helpers";
import {
  confirmRegistrationArrivalAsPerson,
  getAdminAttendeeDetail,
} from "./attendees";

// 4. Admin Sessions & Bookings Operations
// ============================================================================

export async function getAdminCampaignSessions(personId: string, slug: string) {
  const access = await resolveCampaignAccess(personId, { slug });
  if (!access) return null;

  const sessionsRows = await db
    .select()
    .from(schema.campaignSessions)
    .where(eq(schema.campaignSessions.campaignId, access.campaign.id))
    .orderBy(asc(schema.campaignSessions.date), asc(schema.campaignSessions.name));

  const sessionIds = sessionsRows.map((s) => s.id);
  const bookingsRows =
    sessionIds.length > 0
      ? await db
          .select({
            bookingId: schema.eventBookings.id,
            sessionId: schema.eventBookings.sessionId,
            slotStart: schema.eventBookings.slotStart,
            confirmedAt: schema.eventBookings.confirmedAt,
            createdAt: schema.eventBookings.createdAt,
            registrationId: schema.eventRegistrations.id,
            attendeeName: schema.eventRegistrations.name,
            attendeePhone: schema.eventRegistrations.phone,
            attendeeEmail: schema.eventRegistrations.email,
          })
          .from(schema.eventBookings)
          .innerJoin(
            schema.eventRegistrations,
            eq(schema.eventBookings.registrationId, schema.eventRegistrations.id)
          )
          .where(inArray(schema.eventBookings.sessionId, sessionIds))
          .orderBy(asc(schema.eventBookings.createdAt))
      : [];

  const bookingsBySession = new Map<string, typeof bookingsRows>();
  for (const b of bookingsRows) {
    const arr = bookingsBySession.get(b.sessionId) ?? [];
    arr.push(b);
    bookingsBySession.set(b.sessionId, arr);
  }

  return sessionsRows.map((s) => {
    const list = bookingsBySession.get(s.id) ?? [];
    if (s.slotDurationMinutes > 0) {
      list.sort((a, b) => {
        const at = a.slotStart ? a.slotStart.getTime() : 0;
        const bt = b.slotStart ? b.slotStart.getTime() : 0;
        return at - bt;
      });
    }
    const capacity = computeSessionCapacity(s);
    return {
      id: s.id,
      name: s.name,
      category: s.category,
      date: s.date.toISOString(),
      durationMinutes: s.durationMinutes,
      description: s.description,
      location: s.location,
      instructorName: s.instructorName,
      bookingLimit: capacity,
      slotDurationMinutes: s.slotDurationMinutes,
      parallelCapacity: s.parallelCapacity,
      isShown: s.isShown,
      bookedCount: list.length,
      remainingSlots: Math.max(0, capacity - list.length),
      attendedCount: list.filter((b) => b.confirmedAt !== null).length,
      slots:
        s.slotDurationMinutes > 0
          ? buildSessionSlots({
              date: s.date,
              durationMinutes: s.durationMinutes,
              slotDurationMinutes: s.slotDurationMinutes,
              parallelCapacity: s.parallelCapacity,
              bookedSlotStarts: list.map((b) => b.slotStart),
            })
          : undefined,
      bookings: list.map((b) => ({
        bookingId: b.bookingId,
        registrationId: b.registrationId,
        name: b.attendeeName,
        phone: b.attendeePhone,
        email: b.attendeeEmail,
        slotStart: b.slotStart?.toISOString() ?? null,
        confirmedAt: b.confirmedAt?.toISOString() ?? null,
      })),
    };
  });
}

export async function confirmBookingAttendanceAsPerson(
  personId: string,
  slug: string,
  bookingId: string
): Promise<ServiceResult<{ alreadyConfirmed: boolean; confirmedAt: string }>> {
  const access = await resolveCampaignAccess(personId, { slug });
  if (!access || !canCheckInAttendees(access.permissions)) {
    return { ok: false, status: 403, error: "Unauthorized or campaign archived." };
  }

  const [row] = await db
    .select({
      booking: schema.eventBookings,
      sessionName: schema.campaignSessions.name,
      campaignId: schema.campaignSessions.campaignId,
      attendeeName: schema.eventRegistrations.name,
    })
    .from(schema.eventBookings)
    .innerJoin(
      schema.campaignSessions,
      eq(schema.eventBookings.sessionId, schema.campaignSessions.id)
    )
    .innerJoin(
      schema.eventRegistrations,
      eq(schema.eventBookings.registrationId, schema.eventRegistrations.id)
    )
    .where(
      and(
        eq(schema.eventBookings.id, bookingId),
        eq(schema.campaignSessions.campaignId, access.campaign.id)
      )
    )
    .limit(1);

  if (!row) return { ok: false, status: 404, error: "Booking not found." };
  if (row.booking.confirmedAt) {
    return {
      ok: true,
      alreadyConfirmed: true,
      confirmedAt: row.booking.confirmedAt.toISOString(),
    };
  }

  const now = new Date();
  await withTransaction(async (tx) => {
    await tx
      .update(schema.eventBookings)
      .set({
        confirmedAt: now,
        confirmedBy: access.actor.personId,
      })
      .where(eq(schema.eventBookings.id, row.booking.id));

    await recordEventAudit(
      {
        campaignId: access.campaign.id,
        actorPersonId: access.actor.personId,
        action: "booking.confirmed",
        targetType: "booking",
        targetId: row.booking.id,
        targetLabel: `${row.attendeeName} — ${row.sessionName}`,
        metadataJson: {
          sessionId: row.booking.sessionId,
          slotStart: row.booking.slotStart?.toISOString() ?? null,
        },
      },
      tx
    );
  });

  return { ok: true, alreadyConfirmed: false, confirmedAt: now.toISOString() };
}

export async function resetBookingAttendanceAsPerson(
  personId: string,
  slug: string,
  bookingId: string
): Promise<ServiceResult> {
  const access = await resolveCampaignAccess(personId, { slug });
  if (!access || !canCheckInAttendees(access.permissions)) {
    return { ok: false, status: 403, error: "Unauthorized or campaign archived." };
  }

  const [row] = await db
    .select({
      booking: schema.eventBookings,
      sessionName: schema.campaignSessions.name,
      attendeeName: schema.eventRegistrations.name,
    })
    .from(schema.eventBookings)
    .innerJoin(
      schema.campaignSessions,
      eq(schema.eventBookings.sessionId, schema.campaignSessions.id)
    )
    .innerJoin(
      schema.eventRegistrations,
      eq(schema.eventBookings.registrationId, schema.eventRegistrations.id)
    )
    .where(
      and(
        eq(schema.eventBookings.id, bookingId),
        eq(schema.campaignSessions.campaignId, access.campaign.id)
      )
    )
    .limit(1);

  if (!row) return { ok: false, status: 404, error: "Booking not found." };
  if (!row.booking.confirmedAt) return { ok: true };

  await withTransaction(async (tx) => {
    await tx
      .update(schema.eventBookings)
      .set({
        confirmedAt: null,
        confirmedBy: null,
      })
      .where(eq(schema.eventBookings.id, row.booking.id));

    await recordEventAudit(
      {
        campaignId: access.campaign.id,
        actorPersonId: access.actor.personId,
        action: "booking.checkin_reset",
        targetType: "booking",
        targetId: row.booking.id,
        targetLabel: `${row.attendeeName} — ${row.sessionName}`,
      },
      tx
    );
  });

  return { ok: true };
}

export interface QuickScanCheckInResult {
  ok: true;
  outcome:
    | "checked_in_now"
    | "already_checked_in"
    | "not_approved"
    | "not_booked";
  message: string;
  attendee: {
    id: string;
    name: string;
    email: string;
    phone: string;
    university: string;
    isApproved: boolean;
    isConfirmed: boolean;
    confirmedAt: string | null;
    isCateringReceived: boolean;
  };
  sessionBooking?: {
    bookingId: string;
    sessionName: string;
    slotStart: string | null;
    confirmedAt: string | null;
  };
}

/**
 * Processes a QR scan (or direct attendee ID selection) inside the Quick QR Check-In Reader.
 * Supports both Event Arrival check-in (`mode: "arrival"`) and Per-Session attendance check-in (`mode: "session"`).
 */
export async function quickScanCheckInAsPerson(
  personId: string,
  slug: string,
  input: {
    scannedValue: string;
    mode: "arrival" | "session";
    sessionId?: string | null;
  }
): Promise<QuickScanCheckInResult | { ok: false; error: string; status?: number }> {
  const access = await resolveCampaignAccess(personId, { slug });
  if (!access || !canCheckInAttendees(access.permissions)) {
    return {
      ok: false,
      status: 403,
      error: "Unauthorized or campaign is archived.",
    };
  }

  const parsed = parseScannedAttendeeQr(input.scannedValue, access.campaign.slug);
  if (!parsed.ok) {
    return { ok: false, status: 400, error: parsed.error };
  }

  const detail = await getAdminAttendeeDetail(
    personId,
    slug,
    parsed.registrationId
  );
  if (!detail) {
    return {
      ok: false,
      status: 404,
      error: "Attendee not found in this event.",
    };
  }

  const att = detail.attendee;
  const baseAttendee = {
    id: att.id,
    name: att.name,
    email: att.email,
    phone: att.phone,
    university: att.university,
    isApproved: att.isApproved,
    isConfirmed: att.isConfirmed,
    confirmedAt: att.confirmedAt,
    isCateringReceived: att.isCateringReceived,
  };

  if (!att.isApproved) {
    return {
      ok: true,
      outcome: "not_approved",
      message: `${att.name}'s registration is still Pending Approval.`,
      attendee: baseAttendee,
    };
  }

  if (input.mode === "session") {
    if (!input.sessionId) {
      return {
        ok: false,
        status: 400,
        error: "Please select a session before scanning in Session mode.",
      };
    }

    const booking = att.bookings.find((b) => b.sessionId === input.sessionId);
    if (!booking) {
      return {
        ok: true,
        outcome: "not_booked",
        message: `${att.name} does NOT have a booking for the selected session.`,
        attendee: baseAttendee,
      };
    }

    const res = await confirmBookingAttendanceAsPerson(
      personId,
      slug,
      booking.bookingId
    );
    if (!res.ok) return res;

    return {
      ok: true,
      outcome: res.alreadyConfirmed ? "already_checked_in" : "checked_in_now",
      message: res.alreadyConfirmed
        ? `${att.name} was already checked into ${booking.sessionName}.`
        : `Checked ${att.name} into ${booking.sessionName}!`,
      attendee: baseAttendee,
      sessionBooking: {
        bookingId: booking.bookingId,
        sessionName: booking.sessionName,
        slotStart: booking.slotStart,
        confirmedAt: res.confirmedAt,
      },
    };
  }

  // Default: Event Arrival check-in
  const arrivalRes = await confirmRegistrationArrivalAsPerson(
    personId,
    slug,
    att.id,
    { via: "qr_auto_scan" }
  );
  if (!arrivalRes.ok) return arrivalRes;

  return {
    ok: true,
    outcome: arrivalRes.alreadyConfirmed
      ? "already_checked_in"
      : "checked_in_now",
    message: arrivalRes.alreadyConfirmed
      ? `${att.name} was already checked in.`
      : `Checked in ${att.name}!`,
    attendee: {
      ...baseAttendee,
      isConfirmed: true,
      confirmedAt: arrivalRes.confirmedAt,
    },
  };
}

export async function cancelBookingAsPerson(
  personId: string,
  slug: string,
  bookingId: string
): Promise<ServiceResult> {
  const access = await resolveCampaignAccess(personId, { slug });
  if (!access || !canCancelBookings(access.permissions)) {
    return { ok: false, status: 403, error: "Unauthorized or campaign archived." };
  }

  const [row] = await db
    .select({
      booking: schema.eventBookings,
      sessionName: schema.campaignSessions.name,
      attendeeName: schema.eventRegistrations.name,
      attendeeEmail: schema.eventRegistrations.email,
    })
    .from(schema.eventBookings)
    .innerJoin(
      schema.campaignSessions,
      eq(schema.eventBookings.sessionId, schema.campaignSessions.id)
    )
    .innerJoin(
      schema.eventRegistrations,
      eq(schema.eventBookings.registrationId, schema.eventRegistrations.id)
    )
    .where(
      and(
        eq(schema.eventBookings.id, bookingId),
        eq(schema.campaignSessions.campaignId, access.campaign.id)
      )
    )
    .limit(1);

  if (!row) return { ok: false, status: 404, error: "Booking not found." };

  await withTransaction(async (tx) => {
    await tx
      .delete(schema.eventBookings)
      .where(eq(schema.eventBookings.id, row.booking.id));

    await recordEventAudit(
      {
        campaignId: access.campaign.id,
        actorPersonId: access.actor.personId,
        action: "booking.cancelled",
        targetType: "booking",
        targetId: row.booking.id,
        targetLabel: `${row.attendeeName} — ${row.sessionName}`,
        metadataJson: {
          attendeeEmail: row.attendeeEmail,
          sessionId: row.booking.sessionId,
          slotStart: row.booking.slotStart?.toISOString() ?? null,
        },
      },
      tx
    );
  });

  return { ok: true };
}

// ============================================================================
