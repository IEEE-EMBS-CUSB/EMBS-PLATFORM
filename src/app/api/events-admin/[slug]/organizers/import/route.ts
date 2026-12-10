import { NextRequest, NextResponse } from "next/server";
import { isSameOriginRequest } from "@/lib/request-origin";
import { getServerSession } from "@/lib/session-cookie";
import { importCampaignOrganizersAsPerson } from "@/services/events";

const MAX_XLSX_BYTES = 4 * 1024 * 1024;

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ slug: string }> }
) {
  if (!isSameOriginRequest(request)) {
    return NextResponse.json({ error: "Invalid request origin." }, { status: 403 });
  }

  const session = await getServerSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  const { slug } = await context.params;

  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return NextResponse.json({ error: "Invalid form data." }, { status: 400 });
  }

  const file = formData.get("file");
  if (!(file instanceof File) || file.size === 0) {
    return NextResponse.json(
      { error: "Please attach an .xlsx file." },
      { status: 400 }
    );
  }

  if (file.size > MAX_XLSX_BYTES) {
    return NextResponse.json(
      { error: "Spreadsheet exceeds the 4 MB size limit." },
      { status: 413 }
    );
  }

  const buffer = Buffer.from(await file.arrayBuffer());
  const result = await importCampaignOrganizersAsPerson(
    session.personId,
    slug,
    buffer
  );

  if (!result.ok) {
    return NextResponse.json(
      { error: result.error },
      { status: result.status ?? 400 }
    );
  }

  return NextResponse.json(
    { ok: true, created: result.created, skipped: result.skipped },
    { status: 200 }
  );
}
