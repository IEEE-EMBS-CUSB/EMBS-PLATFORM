import { v2 as cloudinary } from "cloudinary";

export type CloudinaryResourceType = "image" | "raw";

function ensureCloudinaryConfigured(): void {
  const { CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, CLOUDINARY_API_SECRET } =
    process.env;
  if (!CLOUDINARY_CLOUD_NAME || !CLOUDINARY_API_KEY || !CLOUDINARY_API_SECRET) {
    throw new Error("Cloudinary environment variables must be configured.");
  }
  cloudinary.config({
    cloud_name: CLOUDINARY_CLOUD_NAME,
    api_key: CLOUDINARY_API_KEY,
    api_secret: CLOUDINARY_API_SECRET,
  });
}

/**
 * Parses a Cloudinary secure URL into its `publicId` and `resourceType`.
 * For `raw` assets (like PDFs), Cloudinary preserves the file extension in `public_id`.
 * For `image` assets, Cloudinary strips the file extension from `public_id`.
 */
export function parseCloudinaryAssetFromUrl(
  secureUrl: string
): { publicId: string; resourceType: CloudinaryResourceType } | null {
  try {
    const parsed = new URL(secureUrl);
    if (!parsed.hostname.endsWith("cloudinary.com")) {
      return null;
    }
    const match = parsed.pathname.match(
      /\/(image|raw)\/upload\/(?:v\d+\/)?(.+)$/
    );
    if (!match) return null;

    const resourceType = match[1] as CloudinaryResourceType;
    const rawTail = decodeURIComponent(match[2]);
    const publicId =
      resourceType === "raw" ? rawTail : rawTail.replace(/\.[^/.]+$/, "");
    if (!publicId) return null;

    return { publicId, resourceType };
  } catch {
    return null;
  }
}

/**
 * Uploads an attendee file (National ID, payment receipt, custom image/PDF)
 * or campaign branding image to Cloudinary.
 * Never used for attendance QR codes (those are sent via inline CID PNGs).
 */
export interface UploadedEventAsset {
  url: string;
  width: number | null;
  height: number | null;
}

export async function uploadEventAssetWithMetadata(input: {
  buffer: Buffer;
  folder: string;
  resourceType?: CloudinaryResourceType;
  fileName?: string;
}): Promise<UploadedEventAsset> {
  ensureCloudinaryConfigured();
  const resourceType = input.resourceType ?? "image";

  return new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream(
      {
        folder: input.folder,
        resource_type: resourceType,
        ...(input.fileName ? { public_id: input.fileName } : {}),
      },
      (error, result) => {
        if (error || !result?.secure_url) {
          reject(error || new Error("Cloudinary upload failed."));
        } else {
          resolve({
            url: result.secure_url,
            width: typeof result.width === "number" ? result.width : null,
            height: typeof result.height === "number" ? result.height : null,
          });
        }
      }
    );
    stream.end(input.buffer);
  });
}

export async function uploadEventAsset(input: {
  buffer: Buffer;
  folder: string;
  resourceType?: CloudinaryResourceType;
  fileName?: string;
}): Promise<string> {
  const uploaded = await uploadEventAssetWithMetadata(input);
  return uploaded.url;
}

/**
 * Best-effort removal of a previously uploaded Cloudinary asset (for rollback or rejection cleanup).
 */
export async function removeCloudinaryFile(secureUrl: string): Promise<void> {
  const parsed = parseCloudinaryAssetFromUrl(secureUrl);
  if (!parsed) return;
  ensureCloudinaryConfigured();
  await cloudinary.uploader.destroy(parsed.publicId, {
    resource_type: parsed.resourceType,
  });
}
