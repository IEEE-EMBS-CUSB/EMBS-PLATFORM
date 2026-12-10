import { NextRequest, NextResponse } from "next/server";
import { getAttendeeSelfServiceTicket } from "@/services/events";

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ slug: string; id: string }> }
) {
  const { slug, id } = await context.params;
  const token = (request.nextUrl.searchParams.get("t") ?? "").trim();

  if (!token) {
    return NextResponse.json(
      { error: "Missing ticket verification token." },
      { status: 403 }
    );
  }

  const result = await getAttendeeSelfServiceTicket(slug, id, token);
  if (!result.ok) {
    return NextResponse.json(
      { error: result.error },
      { status: result.status }
    );
  }

  return NextResponse.json({
    ok: true,
    attendee: result.data.attendee,
    bookingsCount: result.data.bookings.length,
    bookedSessionIds: result.data.bookings.map((b) => b.sessionId),
  });
}
