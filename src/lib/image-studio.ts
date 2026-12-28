export type PortalBannerLayoutMode = "auto" | "poster" | "wide";
export type BgRemovalMode = "edge" | "global";

export const POSTER_ASPECT_THRESHOLD = 1.15;

export interface RgbColor {
  r: number;
  g: number;
  b: number;
}

export interface CropRectNorm {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface AspectPreset {
  id: string;
  label: string;
  ratio: number | null;
}

export const ASPECT_PRESETS: readonly AspectPreset[] = [
  { id: "free", label: "Original / Free", ratio: null },
  { id: "ig-4-5", label: "4:5 Instagram (1080×1350)", ratio: 4 / 5 },
  { id: "square", label: "1:1 Square", ratio: 1 },
  { id: "portrait-3-4", label: "3:4 Portrait", ratio: 3 / 4 },
  { id: "hero-16-9", label: "16:9 Photo / Hero", ratio: 16 / 9 },
  { id: "wide-3-1", label: "3:1 Wide Banner", ratio: 3 },
];

export function isPosterDimensions(
  width?: number | null,
  height?: number | null
): boolean {
  if (
    typeof width !== "number" ||
    typeof height !== "number" ||
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width <= 0 ||
    height <= 0
  ) {
    return false;
  }
  return width / height <= POSTER_ASPECT_THRESHOLD;
}

export function resolvePortalBannerLayout(input: {
  layout?: PortalBannerLayoutMode | null;
  width?: number | null;
  height?: number | null;
}): "poster" | "wide" {
  if (input.layout === "poster") return "poster";
  if (input.layout === "wide") return "wide";
  return isPosterDimensions(input.width, input.height) ? "poster" : "wide";
}

export function autoSampleCornerColor(imageData: ImageData): RgbColor {
  const { width, height, data } = imageData;
  if (width <= 0 || height <= 0) {
    return { r: 255, g: 255, b: 255 };
  }

  const coords: Array<[number, number]> = [
    [0, 0],
    [width - 1, 0],
    [0, height - 1],
    [width - 1, height - 1],
  ];

  let rSum = 0;
  let gSum = 0;
  let bSum = 0;
  let count = 0;

  for (const [x, y] of coords) {
    const idx = (y * width + x) * 4;
    if (data[idx + 3] === 0) continue;
    rSum += data[idx];
    gSum += data[idx + 1];
    bSum += data[idx + 2];
    count += 1;
  }

  if (count === 0) {
    return { r: 255, g: 255, b: 255 };
  }

  return {
    r: Math.round(rSum / count),
    g: Math.round(gSum / count),
    b: Math.round(bSum / count),
  };
}

function colorDistance(
  r: number,
  g: number,
  b: number,
  target: RgbColor
): number {
  const dr = r - target.r;
  const dg = g - target.g;
  const db = b - target.b;
  return Math.sqrt(dr * dr + dg * dg + db * db);
}

export interface RemoveBackgroundOptions {
  targetRgb: RgbColor;
  tolerance: number;
  feather: number;
  mode: BgRemovalMode;
}

export function removeBackgroundSmart(
  source: ImageData,
  options: RemoveBackgroundOptions
): ImageData {
  const { width, height } = source;
  const out = new Uint8ClampedArray(source.data);

  const maxDist = Math.max(0, options.tolerance) * 2.55;
  const featherWidth = Math.max(0, options.feather) * 2.55;
  const softMax = maxDist + featherWidth;

  const computeAlphaScale = (dist: number): number => {
    if (dist <= maxDist) return 0;
    if (featherWidth > 0 && dist < softMax) {
      return (dist - maxDist) / featherWidth;
    }
    return 1;
  };

  if (options.mode === "global") {
    for (let i = 0; i < out.length; i += 4) {
      if (out[i + 3] === 0) continue;
      const dist = colorDistance(out[i], out[i + 1], out[i + 2], options.targetRgb);
      const scale = computeAlphaScale(dist);
      if (scale < 1) {
        out[i + 3] = Math.round(out[i + 3] * scale);
      }
    }
    return { data: out, width, height, colorSpace: "srgb" } as ImageData;
  }

  const visited = new Uint8Array(width * height);
  const stack: number[] = [];

  const pushIfBorder = (x: number, y: number) => {
    const p = y * width + x;
    if (visited[p]) return;
    visited[p] = 1;
    const idx = p * 4;
    if (out[idx + 3] === 0) {
      stack.push(p);
      return;
    }
    const dist = colorDistance(
      out[idx],
      out[idx + 1],
      out[idx + 2],
      options.targetRgb
    );
    if (dist < softMax) {
      stack.push(p);
    }
  };

  for (let x = 0; x < width; x++) {
    pushIfBorder(x, 0);
    if (height > 1) pushIfBorder(x, height - 1);
  }
  for (let y = 1; y < height - 1; y++) {
    pushIfBorder(0, y);
    if (width > 1) pushIfBorder(width - 1, y);
  }

  while (stack.length > 0) {
    const p = stack.pop()!;
    const idx = p * 4;
    const dist =
      out[idx + 3] === 0
        ? 0
        : colorDistance(out[idx], out[idx + 1], out[idx + 2], options.targetRgb);
    const scale = computeAlphaScale(dist);
    out[idx + 3] = Math.round(out[idx + 3] * scale);

    if (dist > maxDist) continue;

    const x = p % width;
    const y = (p - x) / width;

    const tryNeighbor = (nx: number, ny: number) => {
      const np = ny * width + nx;
      if (visited[np]) return;
      visited[np] = 1;
      const nIdx = np * 4;
      if (out[nIdx + 3] === 0) {
        stack.push(np);
        return;
      }
      const nd = colorDistance(
        out[nIdx],
        out[nIdx + 1],
        out[nIdx + 2],
        options.targetRgb
      );
      if (nd < softMax) {
        stack.push(np);
      }
    };

    if (x > 0) tryNeighbor(x - 1, y);
    if (x < width - 1) tryNeighbor(x + 1, y);
    if (y > 0) tryNeighbor(x, y - 1);
    if (y < height - 1) tryNeighbor(x, y + 1);
  }

  return { data: out, width, height, colorSpace: "srgb" } as ImageData;
}

export function trimTransparentMargins(
  source: HTMLCanvasElement,
  paddingPx = 8
): HTMLCanvasElement {
  const ctx = source.getContext("2d");
  if (!ctx) return source;
  const { width, height } = source;
  const data = ctx.getImageData(0, 0, width, height).data;

  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (data[(y * width + x) * 4 + 3] > 8) {
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      }
    }
  }

  if (maxX < minX || maxY < minY) return source;

  const cropX = Math.max(0, minX - paddingPx);
  const cropY = Math.max(0, minY - paddingPx);
  const cropW = Math.min(width - cropX, maxX - minX + 1 + paddingPx * 2);
  const cropH = Math.min(height - cropY, maxY - minY + 1 + paddingPx * 2);

  const out = document.createElement("canvas");
  out.width = cropW;
  out.height = cropH;
  const outCtx = out.getContext("2d");
  if (!outCtx) return source;
  outCtx.drawImage(source, cropX, cropY, cropW, cropH, 0, 0, cropW, cropH);
  return out;
}

export function computeTrimRect(
  source: HTMLCanvasElement,
  paddingPx = 4
): CropRectNorm | null {
  const ctx = source.getContext("2d");
  if (!ctx) return null;
  const { width, height } = source;
  if (width <= 0 || height <= 0) return null;
  const { data } = ctx.getImageData(0, 0, width, height);

  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (data[(y * width + x) * 4 + 3] > 10) {
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      }
    }
  }

  if (maxX < minX || maxY < minY) return null;

  const cropX = Math.max(0, minX - paddingPx);
  const cropY = Math.max(0, minY - paddingPx);
  const cropW = Math.min(width - cropX, maxX - minX + 1 + paddingPx * 2);
  const cropH = Math.min(height - cropY, maxY - minY + 1 + paddingPx * 2);

  if (cropX === 0 && cropY === 0 && cropW === width && cropH === height) {
    return null;
  }

  return {
    x: cropX / width,
    y: cropY / height,
    width: cropW / width,
    height: cropH / height,
  };
}

export function rotateCanvas90(source: HTMLCanvasElement): HTMLCanvasElement {
  const out = document.createElement("canvas");
  out.width = source.height;
  out.height = source.width;
  const ctx = out.getContext("2d");
  if (!ctx) return source;
  ctx.translate(out.width / 2, out.height / 2);
  ctx.rotate(Math.PI / 2);
  ctx.drawImage(source, -source.width / 2, -source.height / 2);
  return out;
}

export function cropCanvas(
  source: HTMLCanvasElement,
  cropNorm: CropRectNorm
): HTMLCanvasElement {
  const sx = Math.max(0, Math.round(cropNorm.x * source.width));
  const sy = Math.max(0, Math.round(cropNorm.y * source.height));
  const sw = Math.max(
    1,
    Math.min(source.width - sx, Math.round(cropNorm.width * source.width))
  );
  const sh = Math.max(
    1,
    Math.min(source.height - sy, Math.round(cropNorm.height * source.height))
  );

  const out = document.createElement("canvas");
  out.width = sw;
  out.height = sh;
  const ctx = out.getContext("2d");
  if (!ctx) return source;
  ctx.drawImage(source, sx, sy, sw, sh, 0, 0, sw, sh);
  return out;
}

export function canvasHasTransparency(canvas: HTMLCanvasElement): boolean {
  const ctx = canvas.getContext("2d");
  if (!ctx) return false;
  const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
  for (let i = 3; i < data.length; i += 4) {
    if (data[i] < 250) return true;
  }
  return false;
}

export async function loadImageElementFromBlob(
  blob: Blob
): Promise<HTMLImageElement> {
  const objectUrl = URL.createObjectURL(blob);
  try {
    return await new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error("Could not decode image."));
      img.src = objectUrl;
    });
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export function imageElementToCanvas(img: HTMLImageElement): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = img.naturalWidth || img.width;
  canvas.height = img.naturalHeight || img.height;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    ctx.drawImage(img, 0, 0);
  }
  return canvas;
}

async function canvasToBlob(
  canvas: HTMLCanvasElement,
  mimeType: "image/png" | "image/jpeg" | "image/webp",
  quality = 0.92
): Promise<Blob> {
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error("Failed to export image from canvas."));
      },
      mimeType,
      quality
    );
  });
}

function scaleCanvasToMaxDimension(
  source: HTMLCanvasElement,
  maxDim: number
): HTMLCanvasElement {
  const longest = Math.max(source.width, source.height);
  if (longest <= maxDim) return source;
  const ratio = maxDim / longest;
  const out = document.createElement("canvas");
  out.width = Math.max(1, Math.round(source.width * ratio));
  out.height = Math.max(1, Math.round(source.height * ratio));
  const ctx = out.getContext("2d");
  if (!ctx) return source;
  ctx.drawImage(source, 0, 0, out.width, out.height);
  return out;
}

/**
 * Exports a canvas into an uploadable File that stays under `maxBytes`
 * (default 1.9 MiB to clear the portal's 2 MiB server limit with headroom).
 */
export async function canvasToOptimizedFile(
  canvas: HTMLCanvasElement,
  baseName: string,
  maxBytes = 1.9 * 1024 * 1024
): Promise<{ file: File; width: number; height: number }> {
  const hasAlpha = canvasHasTransparency(canvas);
  const safeBase = baseName.replace(/\.[^/.]+$/, "") || "edited-image";

  const dimsToTry = [Infinity, 1600, 1280, 1080, 820];
  const candidates: Array<{
    mime: "image/png" | "image/webp" | "image/jpeg";
    ext: string;
    quality: number;
  }> = hasAlpha
    ? [
        { mime: "image/png", ext: "png", quality: 1 },
        { mime: "image/webp", ext: "webp", quality: 0.9 },
        { mime: "image/webp", ext: "webp", quality: 0.78 },
      ]
    : [
        { mime: "image/jpeg", ext: "jpg", quality: 0.92 },
        { mime: "image/webp", ext: "webp", quality: 0.86 },
        { mime: "image/jpeg", ext: "jpg", quality: 0.8 },
      ];

  for (const maxDim of dimsToTry) {
    const targetCanvas =
      maxDim === Infinity ? canvas : scaleCanvasToMaxDimension(canvas, maxDim);
    for (const c of candidates) {
      const blob = await canvasToBlob(targetCanvas, c.mime, c.quality);
      if (blob.size <= maxBytes) {
        return {
          file: new File([blob], `${safeBase}-edited.${c.ext}`, {
            type: c.mime,
          }),
          width: targetCanvas.width,
          height: targetCanvas.height,
        };
      }
    }
  }

  const fallbackCanvas = scaleCanvasToMaxDimension(canvas, 820);
  const fallbackMime = hasAlpha ? "image/webp" : "image/jpeg";
  const fallbackExt = hasAlpha ? "webp" : "jpg";
  const fallbackBlob = await canvasToBlob(fallbackCanvas, fallbackMime, 0.72);
  return {
    file: new File([fallbackBlob], `${safeBase}-edited.${fallbackExt}`, {
      type: fallbackMime,
    }),
    width: fallbackCanvas.width,
    height: fallbackCanvas.height,
  };
}

export function rgbToHex({ r, g, b }: RgbColor): string {
  const toHex = (n: number) =>
    Math.max(0, Math.min(255, Math.round(n)))
      .toString(16)
      .padStart(2, "0");
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

export function hexToRgb(hex: string): RgbColor {
  const clean = hex.replace("#", "").trim();
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) {
    return { r: 255, g: 255, b: 255 };
  }
  return {
    r: parseInt(clean.slice(0, 2), 16),
    g: parseInt(clean.slice(2, 4), 16),
    b: parseInt(clean.slice(4, 6), 16),
  };
}

export function fitCropToAspect(
  imageWidth: number,
  imageHeight: number,
  targetRatio: number | null
): CropRectNorm {
  if (!targetRatio || imageWidth <= 0 || imageHeight <= 0) {
    return { x: 0, y: 0, width: 1, height: 1 };
  }
  const currentRatio = imageWidth / imageHeight;
  if (currentRatio > targetRatio) {
    const width = targetRatio / currentRatio;
    return { x: (1 - width) / 2, y: 0, width, height: 1 };
  }
  const height = currentRatio / targetRatio;
  return { x: 0, y: (1 - height) / 2, width: 1, height };
}
