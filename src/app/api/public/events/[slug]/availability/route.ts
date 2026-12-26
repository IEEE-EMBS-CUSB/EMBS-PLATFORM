import { NextRequest, NextResponse } from "next/server";
import { getPublicCorsHeaders } from "@/lib/public-leaderboard-api";
import { getPublicCampaignAvailability } from "@/services/events";

export function OPTIONS(request?: NextRequest) {
  return new NextResponse(null, {
    status: 204,
    headers: getPublicCorsHeaders(request?.headers.get("origin")),
  });
}

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ slug: string }> }
) {
  const corsHeaders = getPublicCorsHeaders(request.headers.get("origin"));
  const { slug } = await context.params;
  const availability = await getPublicCampaignAvailability(slug);
  if (!availability) {
    return NextResponse.json(
      { error: "Event not found." },
      { status: 404, headers: corsHeaders }
    );
  }

  return NextResponse.json(availability, {
    status: 200,
    headers: {
      ...corsHeaders,
      "Cache-Control": "public, max-age=15, s-maxage=15, stale-while-revalidate=60",
    },
  });
}
