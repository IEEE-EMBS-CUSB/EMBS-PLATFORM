import { NextRequest, NextResponse } from "next/server";
import { bookSessionWithTicketToken } from "@/services/events";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ slug: string; id: string }> }
) {
  const { slug, id } = await context.params;

  let body: { token?: string; sessionId?: string; slotStart?: string | null };
  try {
    body = (await request.json()) as {
      token?: string;
      sessionId?: string;
      slotStart?: string | null;
    };
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload." }, { status: 400 });
  }

  const token = (body.token ?? request.nextUrl.searchParams.get("t") ?? "").trim();
  const sessionId = (body.sessionId ?? "").trim();

  if (!token) {
    return NextResponse.json(
      { error: "Missing ticket verification token." },
      { status: 403 }
    );
  }
  if (!sessionId) {
    return NextResponse.json(
      { error: "Please choose a session to sign up for." },
      { status: 400 }
    );
  }

  const result = await bookSessionWithTicketToken({
    slug,
    registrationId: id,
    token,
    sessionId,
    slotStart: body.slotStart ?? null,
  });

  if (!result.ok) {
    return NextResponse.json(
      { error: result.error },
      { status: result.status }
    );
  }

  return NextResponse.json(
    {
      ok: true,
      bookingId: result.bookingId,
      message: result.message,
    },
    { status: 201 }
  );
}
