import { NextRequest, NextResponse } from "next/server";
import {
  isValidMonthKey,
  PUBLIC_API_CORS_HEADERS,
  PUBLIC_API_HEADERS,
  toPublicCommittee,
  toPublicLeaderSpotlight,
  toPublicPublishedMonth,
} from "@/lib/public-leaderboard-api";
import {
  getCommitteeLeaders,
  getCommittees,
  getPublicSeasonLabel,
  getPublishedMonths,
} from "@/services/leaderboard.service";
import type { MonthKey } from "@/types";

export function OPTIONS() {
  return new NextResponse(null, {
    status: 204,
    headers: PUBLIC_API_CORS_HEADERS,
  });
}

export async function GET(request: NextRequest) {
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

  const [seasonLabel, committees, publishedMonths, spotlights] =
    await Promise.all([
      getPublicSeasonLabel(),
      getCommittees(),
      getPublishedMonths(),
      getCommitteeLeaders(requestedMonth),
    ]);

  const selectedMonthOption = requestedMonth
    ? publishedMonths.find((m) => m.month === requestedMonth) ?? null
    : publishedMonths[0] ?? null;

  return NextResponse.json(
    {
      seasonLabel,
      month: selectedMonthOption?.month ?? requestedMonth ?? null,
      monthLabel: selectedMonthOption?.monthLabel ?? null,
      publishedAt: selectedMonthOption?.publishedAt ?? null,
      publishedMonths: publishedMonths.map(toPublicPublishedMonth),
      leaders: selectedMonthOption
        ? spotlights.map(toPublicLeaderSpotlight)
        : [],
      committees: committees.map(toPublicCommittee),
    },
    { status: 200, headers: PUBLIC_API_HEADERS }
  );
}
