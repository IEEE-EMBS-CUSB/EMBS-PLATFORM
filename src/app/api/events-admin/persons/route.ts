import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "@/lib/session-cookie";
import {
  canAccessEventsWorkspace,
  searchActiveChapterPersons,
} from "@/services/events";

export async function GET(request: NextRequest) {
  const session = await getServerSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  const allowed = await canAccessEventsWorkspace(session.personId);
  if (!allowed) {
    return NextResponse.json({ error: "Forbidden." }, { status: 403 });
  }

  const query = request.nextUrl.searchParams.get("q") ?? "";
  const candidates = await searchActiveChapterPersons(query, 40);
  return NextResponse.json({ persons: candidates }, { status: 200 });
}
