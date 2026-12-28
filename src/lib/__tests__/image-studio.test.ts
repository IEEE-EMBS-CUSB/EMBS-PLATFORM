import { describe, expect, it } from "vitest";
import {
  autoSampleCornerColor,
  computeTrimRect,
  isPosterDimensions,
  removeBackgroundSmart,
  resolvePortalBannerLayout,
} from "@/lib/image-studio";

function makeImageData(
  width: number,
  height: number,
  fill: [number, number, number, number]
): ImageData {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = fill[0];
    data[i + 1] = fill[1];
    data[i + 2] = fill[2];
    data[i + 3] = fill[3];
  }
  return { data, width, height, colorSpace: "srgb" } as ImageData;
}

function setPixel(
  img: ImageData,
  x: number,
  y: number,
  rgba: [number, number, number, number]
) {
  const i = (y * img.width + x) * 4;
  img.data[i] = rgba[0];
  img.data[i + 1] = rgba[1];
  img.data[i + 2] = rgba[2];
  img.data[i + 3] = rgba[3];
}

function getAlpha(img: ImageData, x: number, y: number): number {
  return img.data[(y * img.width + x) * 4 + 3];
}

describe("image-studio helpers", () => {
  it("classifies 4:5 Instagram posters vs wide photos", () => {
    expect(isPosterDimensions(819, 1024)).toBe(true);
    expect(isPosterDimensions(1080, 1350)).toBe(true);
    expect(isPosterDimensions(1080, 1080)).toBe(true);
    expect(isPosterDimensions(1920, 1080)).toBe(false);
    expect(isPosterDimensions(1200, 400)).toBe(false);
    expect(isPosterDimensions(undefined, undefined)).toBe(false);
  });

  it("resolves portal banner layout respecting explicit overrides", () => {
    expect(
      resolvePortalBannerLayout({ layout: "auto", width: 819, height: 1024 })
    ).toBe("poster");
    expect(
      resolvePortalBannerLayout({ layout: "auto", width: 1200, height: 400 })
    ).toBe("wide");
    expect(
      resolvePortalBannerLayout({ layout: "poster", width: 1200, height: 400 })
    ).toBe("poster");
    expect(
      resolvePortalBannerLayout({ layout: "wide", width: 819, height: 1024 })
    ).toBe("wide");
  });

  it("samples corner background color accurately", () => {
    const img = makeImageData(4, 4, [250, 248, 245, 255]);
    expect(autoSampleCornerColor(img)).toEqual({ r: 250, g: 248, b: 245 });
  });

  it("edge mode removes outer white background while preserving enclosed white center", () => {
    // 5x5 white image with a dark 3x3 ring surrounding a white center pixel (2,2)
    const img = makeImageData(5, 5, [255, 255, 255, 255]);
    for (let y = 1; y <= 3; y++) {
      for (let x = 1; x <= 3; x++) {
        if (x === 2 && y === 2) continue;
        setPixel(img, x, y, [0, 40, 85, 255]);
      }
    }

    const edgeResult = removeBackgroundSmart(img, {
      targetRgb: { r: 255, g: 255, b: 255 },
      tolerance: 10,
      feather: 0,
      mode: "edge",
    });

    expect(getAlpha(edgeResult, 0, 0)).toBe(0);
    expect(getAlpha(edgeResult, 1, 1)).toBe(255);
    expect(getAlpha(edgeResult, 2, 2)).toBe(255);

    const globalResult = removeBackgroundSmart(img, {
      targetRgb: { r: 255, g: 255, b: 255 },
      tolerance: 10,
      feather: 0,
      mode: "global",
    });

    expect(getAlpha(globalResult, 0, 0)).toBe(0);
    expect(getAlpha(globalResult, 1, 1)).toBe(255);
    expect(getAlpha(globalResult, 2, 2)).toBe(0);
  });

  it("applies feather smoothing for pixels just outside hard tolerance", () => {
    const img = makeImageData(3, 1, [255, 255, 255, 255]);
    // Distance ≈ sqrt(3 * 30^2) ≈ 51.96; tolerance=10 (25.5), feather=20 (softMax=76.5)
    setPixel(img, 1, 0, [225, 225, 225, 255]);
    setPixel(img, 2, 0, [0, 0, 0, 255]);

    const result = removeBackgroundSmart(img, {
      targetRgb: { r: 255, g: 255, b: 255 },
      tolerance: 10,
      feather: 20,
      mode: "global",
    });

    expect(getAlpha(result, 0, 0)).toBe(0);
    const midAlpha = getAlpha(result, 1, 0);
    expect(midAlpha).toBeGreaterThan(0);
    expect(midAlpha).toBeLessThan(255);
    expect(getAlpha(result, 2, 0)).toBe(255);
  });

  it("re-running background removal from original recovers pixels removed by a harsher pass", () => {
    const img = makeImageData(5, 1, [255, 255, 255, 255]);
    setPixel(img, 2, 0, [235, 235, 235, 255]);

    const harsh = removeBackgroundSmart(img, {
      targetRgb: { r: 255, g: 255, b: 255 },
      tolerance: 30,
      feather: 0,
      mode: "global",
    });
    expect(getAlpha(harsh, 2, 0)).toBe(0);

    const gentleFromOriginal = removeBackgroundSmart(img, {
      targetRgb: { r: 255, g: 255, b: 255 },
      tolerance: 5,
      feather: 0,
      mode: "global",
    });
    expect(getAlpha(gentleFromOriginal, 2, 0)).toBe(255);
  });

  it("computeTrimRect returns normalized opaque bounding box with padding", () => {
    const img = makeImageData(10, 10, [0, 0, 0, 0]);
    setPixel(img, 4, 4, [20, 40, 80, 255]);
    setPixel(img, 5, 5, [20, 40, 80, 255]);

    const fakeCanvas = {
      width: 10,
      height: 10,
      getContext: () => ({ getImageData: () => img }),
    } as unknown as HTMLCanvasElement;

    expect(computeTrimRect(fakeCanvas, 1)).toEqual({
      x: 0.3,
      y: 0.3,
      width: 0.4,
      height: 0.4,
    });
  });
});
