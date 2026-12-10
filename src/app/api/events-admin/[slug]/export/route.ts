import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "@/lib/session-cookie";
import { exportCampaignAttendeesAsPerson } from "@/services/events";

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ slug: string }> }
) {
  const session = await getServerSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  const { slug } = await context.params;
  const formatParam = request.nextUrl.searchParams.get("format");
  const format = formatParam === "xlsx" ? "xlsx" : "csv";

  const result = await exportCampaignAttendeesAsPerson(
    session.personId,
    slug,
    format
  );

  if (!result.ok) {
    return NextResponse.json(
      { error: result.error },
      { status: result.status ?? 400 }
    );
  }

  const body =
    typeof result.body === "string"
      ? result.body
      : new Uint8Array(result.body);

  return new NextResponse(body, {
    status: 200,
    headers: {
      "Content-Type": result.contentType,
      "Content-Disposition": `attachment; filename="${result.filename}"`,
      "Cache-Control": "no-store",
    },
  });
}
