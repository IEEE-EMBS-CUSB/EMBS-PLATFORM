/**
 * Pure, dependency-free dominant color palette extractor for event banners & logos.
 * Downscales images on an offscreen canvas and scores quantized RGB buckets so
 * visually distinct brand colors surface ahead of plain white/black backgrounds.
 */

function toHexByte(n: number): string {
  return Math.max(0, Math.min(255, Math.round(n)))
    .toString(16)
    .padStart(2, "0");
}

function rgbToHex(r: number, g: number, b: number): string {
  return `#${toHexByte(r)}${toHexByte(g)}${toHexByte(b)}`;
}

function hexToRgb(hex: string): [number, number, number] | null {
  const match = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!match) return null;
  const num = Number.parseInt(match[1], 16);
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

/**
 * Returns true when a 6-digit hex color is perceptually light (for dark checkmark contrast).
 */
export function isLightHex(hex: string): boolean {
  const rgb = hexToRgb(hex);
  if (!rgb) return false;
  const [r, g, b] = rgb;
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return luminance >= 0.62;
}

interface ColorBucket {
  count: number;
  rSum: number;
  gSum: number;
  bSum: number;
}

/**
 * Extracts up to `maxColors` distinct `#rrggbb` colors from an RGBA pixel buffer.
 */
export function extractPaletteFromPixels(
  rgba: Uint8ClampedArray,
  maxColors = 5
): string[] {
  if (!rgba || rgba.length < 4 || maxColors <= 0) return [];

  const buckets = new Map<number, ColorBucket>();

  for (let i = 0; i + 3 < rgba.length; i += 4) {
    const a = rgba[i + 3];
    if (a < 128) continue;

    const r = rgba[i];
    const g = rgba[i + 1];
    const b = rgba[i + 2];

    // 4-bit per channel quantization (16 levels per channel)
    const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
    const bucket = buckets.get(key);
    if (bucket) {
      bucket.count += 1;
      bucket.rSum += r;
      bucket.gSum += g;
      bucket.bSum += b;
    } else {
      buckets.set(key, { count: 1, rSum: r, gSum: g, bSum: b });
    }
  }

  if (buckets.size === 0) return [];

  const candidates = Array.from(buckets.values()).map((b) => {
    const r = b.rSum / b.count;
    const g = b.gSum / b.count;
    const bl = b.bSum / b.count;
    const max = Math.max(r, g, bl);
    const min = Math.min(r, g, bl);
    const saturation = max === 0 ? 0 : (max - min) / max;
    const lightness = (max + min) / 510;

    // Favor vibrant, non-extreme tones over pure white/black backgrounds while still
    // keeping high-coverage neutrals available as fallback.
    const isNearWhiteOrBlack = lightness > 0.92 || lightness < 0.08;
    const vibrancyBoost = 1 + saturation * 2.5;
    const extremePenalty = isNearWhiteOrBlack ? 0.2 : 1;
    const score = b.count * vibrancyBoost * extremePenalty;

    return { r, g, b: bl, score };
  });

  candidates.sort((a, b) => b.score - a.score);

  const selected: Array<{ r: number; g: number; b: number }> = [];
  const minDistanceSq = 46 * 46;

  for (const c of candidates) {
    if (selected.length >= maxColors) break;
    const tooClose = selected.some((s) => {
      const dr = s.r - c.r;
      const dg = s.g - c.g;
      const db = s.b - c.b;
      return dr * dr + dg * dg + db * db < minDistanceSq;
    });
    if (!tooClose) {
      selected.push(c);
    }
  }

  return selected.map((c) => rgbToHex(c.r, c.g, c.b));
}

/**
 * Loads an image URL or File into a tiny offscreen canvas and extracts its dominant colors.
 * Returns `[]` gracefully in SSR or when CORS prevents pixel reads.
 */
export async function extractPaletteFromImageSource(
  source: string | File,
  maxColors = 5
): Promise<string[]> {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return [];
  }

  const isFile = typeof File !== "undefined" && source instanceof File;
  const objectUrl = isFile ? URL.createObjectURL(source) : null;
  const imgSrc = objectUrl ?? (typeof source === "string" ? source.trim() : "");
  if (!imgSrc) return [];

  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      if (!isFile) {
        el.crossOrigin = "anonymous";
      }
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("Image load failed"));
      el.src = imgSrc;
    });

    const width = img.naturalWidth || img.width;
    const height = img.naturalHeight || img.height;
    if (!width || !height) return [];

    const maxDim = 64;
    const scale = Math.min(1, maxDim / Math.max(width, height));
    const canvasW = Math.max(1, Math.round(width * scale));
    const canvasH = Math.max(1, Math.round(height * scale));

    const canvas = document.createElement("canvas");
    canvas.width = canvasW;
    canvas.height = canvasH;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return [];

    ctx.drawImage(img, 0, 0, canvasW, canvasH);
    const imageData = ctx.getImageData(0, 0, canvasW, canvasH);
    return extractPaletteFromPixels(imageData.data, maxColors);
  } catch {
    return [];
  } finally {
    if (objectUrl) {
      URL.revokeObjectURL(objectUrl);
    }
  }
}
