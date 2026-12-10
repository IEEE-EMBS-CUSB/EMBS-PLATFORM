import { NextRequest, NextResponse } from "next/server";
import { MAX_TOTAL_UPLOAD_BYTES } from "@/lib/events-validation";
import {
  registerForCampaign,
  type UploadedRegistrationFile,
} from "@/services/events";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ slug: string }> }
) {
  const { slug } = await context.params;

  const contentLength = Number(request.headers.get("content-length") ?? "0");
  // Allow modest overhead for text fields & multipart boundaries (~256 KiB) above 4 MiB file cap
  if (contentLength > MAX_TOTAL_UPLOAD_BYTES + 512 * 1024) {
    return NextResponse.json(
      { error: "Request payload is too large. Total uploads must be under 4 MB." },
      { status: 413 }
    );
  }

  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return NextResponse.json(
      { error: "Invalid multipart form data." },
      { status: 400 }
    );
  }

  const getStr = (key: string): string => {
    const val = formData.get(key);
    return typeof val === "string" ? val : "";
  };

  let customAnswers: Record<string, unknown> = {};
  const customJsonRaw = getStr("customAnswers");
  if (customJsonRaw) {
    try {
      const parsed = JSON.parse(customJsonRaw);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        customAnswers = parsed as Record<string, unknown>;
      }
    } catch {
      return NextResponse.json(
        { error: "Invalid customAnswers payload." },
        { status: 400 }
      );
    }
  }

  const files: UploadedRegistrationFile[] = [];

  for (const [key, value] of formData.entries()) {
    if (value instanceof File && value.size > 0) {
      const arrayBuf = await value.arrayBuffer();
      files.push({
        fieldName: key,
        buffer: Buffer.from(arrayBuf),
        mimeType: value.type || "application/octet-stream",
        size: value.size,
        originalName: value.name,
      });
    } else if (typeof value === "string" && key.startsWith("custom_")) {
      const customKey = key.slice("custom_".length);
      if (!(customKey in customAnswers)) {
        customAnswers[customKey] = value;
      }
    }
  }

  const result = await registerForCampaign({
    slug,
    name: getStr("name"),
    email: getStr("email"),
    phone: getStr("phone"),
    nationalId: getStr("nationalId") || null,
    isMale: getStr("isMale"),
    universityId: getStr("universityId"),
    facultyId: getStr("facultyId"),
    otherUniversityName: getStr("otherUniversityName") || null,
    otherFacultyName: getStr("otherFacultyName") || null,
    major: getStr("major"),
    customAnswers,
    files,
  });

  if (!result.ok) {
    return NextResponse.json(
      { error: result.error },
      { status: result.status }
    );
  }

  return NextResponse.json(
    {
      ok: true,
      registrationId: result.registrationId,
      autoApproved: result.autoApproved,
      ...(result.ticketUrl ? { ticketUrl: result.ticketUrl } : {}),
      message: result.message,
    },
    { status: 201 }
  );
}
