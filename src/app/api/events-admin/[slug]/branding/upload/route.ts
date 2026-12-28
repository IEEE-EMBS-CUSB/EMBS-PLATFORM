import { NextRequest, NextResponse } from "next/server";
import { uploadEventAssetWithMetadata } from "@/lib/cloudinary";
import { canManageCampaignSettings } from "@/lib/events-permissions";
import {
  ALLOWED_IMAGE_MIME_TYPES,
  detectUploadedFileMimeType,
  MAX_SINGLE_FILE_BYTES,
} from "@/lib/events-validation";
import { isSameOriginRequest } from "@/lib/request-origin";
import { getServerSession } from "@/lib/session-cookie";
import { resolveCampaignAccess } from "@/services/events";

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
  const access = await resolveCampaignAccess(session.personId, { slug });
  if (!access || !canManageCampaignSettings(access.permissions)) {
    return NextResponse.json(
      { error: "Unauthorized or campaign is archived." },
      { status: 403 }
    );
  }

  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return NextResponse.json({ error: "Invalid form data." }, { status: 400 });
  }

  const file = formData.get("file");
  const kind = formData.get("kind") === "logo" ? "logo" : "header";

  if (!(file instanceof File) || file.size === 0) {
    return NextResponse.json(
      { error: "Please select an image file." },
      { status: 400 }
    );
  }

  if (!ALLOWED_IMAGE_MIME_TYPES.has(file.type)) {
    return NextResponse.json(
      { error: "Only JPG, PNG, or WEBP images are allowed." },
      { status: 400 }
    );
  }

  if (file.size > MAX_SINGLE_FILE_BYTES) {
    return NextResponse.json(
      { error: "Branding image must be under 2 MB." },
      { status: 413 }
    );
  }

  try {
    const buffer = Buffer.from(await file.arrayBuffer());
    const detected = detectUploadedFileMimeType(buffer);
    if (!detected || !ALLOWED_IMAGE_MIME_TYPES.has(detected)) {
      return NextResponse.json(
        { error: "Invalid image file content. Only JPG, PNG, or WEBP images are allowed." },
        { status: 400 }
      );
    }
    const uploaded = await uploadEventAssetWithMetadata({
      buffer,
      folder: `events/${access.campaign.slug}/branding/${kind}`,
      resourceType: "image",
    });
    return NextResponse.json(
      {
        ok: true,
        url: uploaded.url,
        width: uploaded.width,
        height: uploaded.height,
      },
      { status: 200 }
    );
  } catch (err) {
    console.error("Branding upload failed:", err);
    return NextResponse.json(
      { error: "Failed to upload branding image to Cloudinary." },
      { status: 500 }
    );
  }
}
