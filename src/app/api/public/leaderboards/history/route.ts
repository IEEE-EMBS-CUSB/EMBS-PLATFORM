import { NextRequest, NextResponse } from "next/server";
import {
  PUBLIC_API_CORS_HEADERS,
  PUBLIC_API_HEADERS,
  toPublicHistoryItem,
} from "@/lib/public-leaderboard-api";
import {
  getLeaderboardHistory,
  getPublicSeasonLabel,
} from "@/services/leaderboard.service";

export function OPTIONS() {
  return new NextResponse(null, {
    status: 204,
    headers: PUBLIC_API_CORS_HEADERS,
  });
}

export async function GET(request?: NextRequest) {
  const audienceParam = request?.nextUrl.searchParams.get("audience") ?? null;
  if (
    audienceParam !== null &&
    audienceParam !== "" &&
    audienceParam !== "members" &&
    audienceParam !== "attendees"
  ) {
    return NextResponse.json(
      { error: "Invalid audience. Expected 'members' or 'attendees'." },
      { status: 400, headers: PUBLIC_API_CORS_HEADERS }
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
    { status: 200, headers: PUBLIC_API_HEADERS }
  );
}
