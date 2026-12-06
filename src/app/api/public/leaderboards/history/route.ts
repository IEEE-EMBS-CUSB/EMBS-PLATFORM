import { NextResponse } from "next/server";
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

export async function GET() {
  const [seasonLabel, history] = await Promise.all([
    getPublicSeasonLabel(),
    getLeaderboardHistory(),
  ]);

  return NextResponse.json(
    {
      seasonLabel,
      months: history.map(toPublicHistoryItem),
    },
    { status: 200, headers: PUBLIC_API_HEADERS }
  );
}
