import { NextRequest, NextResponse } from "next/server";
import { bookCampaignSession } from "@/services/events";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ slug: string }> }
) {
  const { slug } = await context.params;

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload." }, { status: 400 });
  }

  const sessionId =
    typeof body.sessionId === "string" ? body.sessionId.trim() : "";
  const identifier =
    typeof body.identifier === "string"
      ? body.identifier
      : typeof body.nationalId === "string"
        ? body.nationalId
        : typeof body.email === "string"
          ? body.email
          : "";
  const slotStart =
    typeof body.slotStart === "string" ? body.slotStart : null;

  if (!sessionId) {
    return NextResponse.json(
      { error: "sessionId is required." },
      { status: 400 }
    );
  }

  const result = await bookCampaignSession({
    slug,
    sessionId,
    identifier,
    slotStart,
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
