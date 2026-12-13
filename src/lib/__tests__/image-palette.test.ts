import { describe, expect, it } from "vitest";
import {
  extractPaletteFromPixels,
  isLightHex,
} from "@/lib/image-palette";

function makeSolidRgba(
  blocks: Array<{ r: number; g: number; b: number; a?: number; count: number }>
): Uint8ClampedArray {
  const total = blocks.reduce((acc, b) => acc + b.count, 0);
  const data = new Uint8ClampedArray(total * 4);
  let offset = 0;
  for (const b of blocks) {
    const alpha = b.a ?? 255;
    for (let i = 0; i < b.count; i += 1) {
      data[offset] = b.r;
      data[offset + 1] = b.g;
      data[offset + 2] = b.b;
      data[offset + 3] = alpha;
      offset += 4;
    }
  }
  return data;
}

describe("image-palette", () => {
  it("extracts distinct dominant colors and skips transparent pixels", () => {
    const rgba = makeSolidRgba([
      { r: 255, g: 255, b: 255, a: 0, count: 500 }, // fully transparent
      { r: 119, g: 37, b: 131, count: 120 }, // EMBS purple
      { r: 0, g: 98, b: 155, count: 90 }, // IEEE blue
      { r: 255, g: 198, b: 39, count: 60 }, // CUBES gold
    ]);

    const palette = extractPaletteFromPixels(rgba, 5);
    expect(palette.length).toBeGreaterThanOrEqual(3);
    expect(palette.every((hex) => /^#[0-9a-f]{6}$/i.test(hex))).toBe(true);
    // All extracted colors must be unique
    expect(new Set(palette).size).toBe(palette.length);
  });

  it("returns an empty array when all pixels are transparent", () => {
    const rgba = makeSolidRgba([{ r: 0, g: 0, b: 0, a: 0, count: 100 }]);
    expect(extractPaletteFromPixels(rgba, 5)).toEqual([]);
  });

  it("detects light vs dark hex colors accurately for checkmark contrast", () => {
    expect(isLightHex("#ffc627")).toBe(true);
    expect(isLightHex("#ffffff")).toBe(true);
    expect(isLightHex("#772583")).toBe(false);
    expect(isLightHex("#002855")).toBe(false);
  });
});
