import { describe, expect, it } from "vitest";
import { parseCloudinaryAssetFromUrl } from "@/lib/cloudinary";

describe("cloudinary helpers", () => {
  it("extracts publicId and resourceType from standard Cloudinary image and raw URLs", () => {
    expect(
      parseCloudinaryAssetFromUrl(
        "https://res.cloudinary.com/embs-demo/image/upload/v1720000000/events/cubes-2026/national-id-abc.jpg"
      )
    ).toEqual({
      publicId: "events/cubes-2026/national-id-abc",
      resourceType: "image",
    });

    expect(
      parseCloudinaryAssetFromUrl(
        "https://res.cloudinary.com/embs-demo/raw/upload/v1720000000/events/cubes-2026/cv-123.pdf"
      )
    ).toEqual({
      publicId: "events/cubes-2026/cv-123.pdf",
      resourceType: "raw",
    });
  });

  it("returns null for non-Cloudinary or malformed URLs", () => {
    expect(parseCloudinaryAssetFromUrl("https://example.com/foo.png")).toBeNull();
    expect(parseCloudinaryAssetFromUrl("not-a-url")).toBeNull();
  });
});
