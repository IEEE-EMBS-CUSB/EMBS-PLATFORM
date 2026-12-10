import { NextRequest, NextResponse } from "next/server";
import { revokeAttendeeSelfBooking } from "@/services/events";

export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ slug: string; id: string; bookingId: string }> }
) {
  const { slug, id, bookingId } = await context.params;

  let token = (request.nextUrl.searchParams.get("t") ?? "").trim();
  if (!token) {
    try {
      const body = (await request.json()) as { token?: string };
      token = (body.token ?? "").trim();
    } catch {
      // ignore empty body
    }
  }

  if (!token) {
    return NextResponse.json(
      { error: "Missing ticket verification token." },
      { status: 403 }
    );
  }

  const result = await revokeAttendeeSelfBooking({
    slug,
    registrationId: id,
    token,
    bookingId,
  });

  if (!result.ok) {
    return NextResponse.json(
      { error: result.error },
      { status: result.status }
    );
  }

  return NextResponse.json({ ok: true, message: result.message });
}
