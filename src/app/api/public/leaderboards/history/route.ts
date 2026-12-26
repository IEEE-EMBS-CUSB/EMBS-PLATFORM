import { NextRequest, NextResponse } from "next/server";
import {
  getPublicApiHeaders,
  getPublicCorsHeaders,
  toPublicHistoryItem,
} from "@/lib/public-leaderboard-api";
import {
  getLeaderboardHistory,
  getPublicSeasonLabel,
} from "@/services/leaderboard.service";

export function OPTIONS(request?: NextRequest) {
  return new NextResponse(null, {
    status: 204,
    headers: getPublicCorsHeaders(request?.headers.get("origin")),
  });
}

export async function GET(request?: NextRequest) {
  const origin = request?.headers.get("origin");
  const audienceParam = request?.nextUrl.searchParams.get("audience") ?? null;
  if (
    audienceParam !== null &&
    audienceParam !== "" &&
    audienceParam !== "members" &&
    audienceParam !== "attendees"
  ) {
    return NextResponse.json(
      { error: "Invalid audience. Expected 'members' or 'attendees'." },
      { status: 400, headers: getPublicCorsHeaders(origin) }
    );
  }
  const audience = audienceParam === "attendees" ? "attendees" : "members";

  const [seasonLabel, history] = await Promise.all([
    getPublicSeasonLabel(),
    getLeaderboardHistory(audience),
  ]);

  return NextResponse.json(
    {
      seasonLabel,
      months: history.map(toPublicHistoryItem),
    },
    { status: 200, headers: getPublicApiHeaders(origin) }
  );
}
