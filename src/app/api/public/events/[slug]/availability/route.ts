import { NextRequest, NextResponse } from "next/server";
import { PUBLIC_API_CORS_HEADERS } from "@/lib/public-leaderboard-api";
import { getPublicCampaignAvailability } from "@/services/events";

const EVENT_AVAILABILITY_HEADERS = {
  ...PUBLIC_API_CORS_HEADERS,
  "Cache-Control": "public, max-age=15, s-maxage=15, stale-while-revalidate=60",
} as const;

export function OPTIONS() {
  return new NextResponse(null, {
    status: 204,
    headers: PUBLIC_API_CORS_HEADERS,
  });
}

export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ slug: string }> }
) {
  const { slug } = await context.params;
  const availability = await getPublicCampaignAvailability(slug);
  if (!availability) {
    return NextResponse.json(
      { error: "Event not found." },
      { status: 404, headers: PUBLIC_API_CORS_HEADERS }
    );
  }

  return NextResponse.json(availability, {
    status: 200,
    headers: EVENT_AVAILABILITY_HEADERS,
  });
}
