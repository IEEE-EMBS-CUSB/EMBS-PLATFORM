import { NextRequest, NextResponse } from "next/server";
import {
  isValidMonthKey,
  PUBLIC_API_CORS_HEADERS,
  PUBLIC_API_HEADERS,
  toPublicCommittee,
  toPublicLeaderboardEntry,
  toPublicPublishedMonth,
} from "@/lib/public-leaderboard-api";
import {
  getCommitteeLeaderboard,
  getPublicSeasonLabel,
  getPublishedMonths,
} from "@/services/leaderboard.service";
import type { MonthKey } from "@/types";

interface CommitteeStandingsRouteContext {
  params: Promise<{ slug: string }>;
}

export function OPTIONS() {
  return new NextResponse(null, {
    status: 204,
    headers: PUBLIC_API_CORS_HEADERS,
  });
}

export async function GET(
  request: NextRequest,
  { params }: CommitteeStandingsRouteContext
) {
  const { slug } = await params;
  if (!slug || slug.length > 100) {
    return NextResponse.json(
      { error: "Published committee leaderboard not found." },
      { status: 404, headers: PUBLIC_API_CORS_HEADERS }
    );
  }

  const monthParam = request.nextUrl.searchParams.get("month");
  let requestedMonth: MonthKey | undefined;

  if (monthParam !== null && monthParam !== "") {
    if (!isValidMonthKey(monthParam)) {
      return NextResponse.json(
        { error: "Invalid month format. Expected YYYY-MM." },
        { status: 400, headers: PUBLIC_API_CORS_HEADERS }
      );
    }
    requestedMonth = monthParam;
  }

  const audienceParam = request.nextUrl.searchParams.get("audience");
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

  const [seasonLabel, leaderboard, publishedMonths] = await Promise.all([
    getPublicSeasonLabel(),
    getCommitteeLeaderboard(slug, requestedMonth, audience),
    getPublishedMonths(audience),
  ]);

  if (!leaderboard) {
    return NextResponse.json(
      { error: "Published committee leaderboard not found." },
      { status: 404, headers: PUBLIC_API_CORS_HEADERS }
    );
  }

  return NextResponse.json(
    {
      seasonLabel,
      month: leaderboard.month,
      monthLabel: leaderboard.monthLabel,
      publishedAt: leaderboard.publishedAt,
      publishedMonths: publishedMonths.map(toPublicPublishedMonth),
      committee: toPublicCommittee(leaderboard.committee),
      entries: leaderboard.entries.map(toPublicLeaderboardEntry),
    },
    { status: 200, headers: PUBLIC_API_HEADERS }
  );
}
