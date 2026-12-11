/**
 * Lossless client-side image compression for PNG and JPEG uploads.
 *
 * - PNG: strips ancillary metadata chunks (tEXt, iTXt, zTXt, eXIf, tIME, etc.)
 *   while preserving all critical & color-management chunks, and optionally compares
 *   against a pixel-exact browser `<canvas>` PNG re-encode, keeping whichever is smallest.
 * - JPEG: strips non-essential metadata segments (COM, XMP/Adobe/IPTC, and EXIF APP1
 *   when orientation is normal or absent) without decoding/re-encoding DCT scan data.
 * - WebP / PDF / other: returned untouched (zero quality loss).
 *
 * Guarantees the returned File is never larger than the original File.
 */

const PNG_SIGNATURE = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
]);

const PNG_KEEP_CHUNKS = new Set([
  "IHDR",
  "PLTE",
  "IDAT",
  "IEND",
  "tRNS",
  "cHRM",
  "gAMA",
  "iCCP",
  "sBIT",
  "sRGB",
  "bKGD",
  "pHYs",
  "acTL",
  "fcTL",
  "fdAT",
]);

function hasBytesAt(buf: Uint8Array, offset: number, sig: Uint8Array): boolean {
  if (offset + sig.length > buf.length) return false;
  for (let i = 0; i < sig.length; i++) {
    if (buf[offset + i] !== sig[i]) return false;
  }
  return true;
}

export function stripPngMetadataLossless(bytes: Uint8Array): Uint8Array {
  if (!hasBytesAt(bytes, 0, PNG_SIGNATURE)) return bytes;

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const kept: Uint8Array[] = [bytes.subarray(0, 8)];
  let offset = 8;
  let totalLength = 8;

  while (offset + 12 <= bytes.length) {
    const length = view.getUint32(offset, false);
    const chunkTotal = 12 + length;
    if (offset + chunkTotal > bytes.length) {
      // Truncated/malformed PNG: abort stripping safely
      return bytes;
    }

    const type = String.fromCharCode(
      bytes[offset + 4],
      bytes[offset + 5],
      bytes[offset + 6],
      bytes[offset + 7]
    );

    if (PNG_KEEP_CHUNKS.has(type)) {
      const slice = bytes.subarray(offset, offset + chunkTotal);
      kept.push(slice);
      totalLength += slice.length;
    }

    offset += chunkTotal;
    if (type === "IEND") break;
  }

  if (totalLength >= bytes.length) return bytes;

  const out = new Uint8Array(totalLength);
  let pos = 0;
  for (const part of kept) {
    out.set(part, pos);
    pos += part.length;
  }
  return out;
}

/**
 * Inspects an EXIF APP1 payload (`Exif\0\0...`) to detect if Orientation != 1.
 * If Orientation is non-default (2..8), we keep the APP1 segment so rotated
 * smartphone photos render upright everywhere.
 */
function exifHasNonNormalOrientation(payload: Uint8Array): boolean {
  // Minimum EXIF header: "Exif\0\0" (6) + TIFF header (8)
  if (payload.length < 14) return false;
  if (
    payload[0] !== 0x45 || // E
    payload[1] !== 0x78 || // x
    payload[2] !== 0x69 || // i
    payload[3] !== 0x66 || // f
    payload[4] !== 0x00 ||
    payload[5] !== 0x00
  ) {
    return false;
  }

  const tiffStart = 6;
  const littleEndian = payload[tiffStart] === 0x49 && payload[tiffStart + 1] === 0x49;
  const bigEndian = payload[tiffStart] === 0x4d && payload[tiffStart + 1] === 0x4d;
  if (!littleEndian && !bigEndian) return true; // Unknown TIFF header -> keep safely

  const view = new DataView(
    payload.buffer,
    payload.byteOffset + tiffStart,
    payload.byteLength - tiffStart
  );
  const ifd0Offset = view.getUint32(4, littleEndian);
  if (ifd0Offset + 2 > view.byteLength) return false;

  const entryCount = view.getUint16(ifd0Offset, littleEndian);
  for (let i = 0; i < entryCount; i++) {
    const entryOffset = ifd0Offset + 2 + i * 12;
    if (entryOffset + 12 > view.byteLength) break;
    const tag = view.getUint16(entryOffset, littleEndian);
    if (tag === 0x0112) {
      const orientation = view.getUint16(entryOffset + 8, littleEndian);
      return orientation !== 1;
    }
  }
  return false;
}

export function stripJpegMetadataLossless(bytes: Uint8Array): Uint8Array {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) {
    return bytes;
  }

  const kept: Uint8Array[] = [bytes.subarray(0, 2)];
  let totalLength = 2;
  let offset = 2;

  while (offset + 2 <= bytes.length) {
    if (bytes[offset] !== 0xff) {
      return bytes;
    }

    // Skip fill 0xFF bytes
    while (offset < bytes.length && bytes[offset] === 0xff) {
      offset++;
    }
    if (offset >= bytes.length) return bytes;

    const marker = bytes[offset];
    offset++;

    // Start of Scan (0xDA): copy marker + rest of file verbatim (exact DCT scan data)
    if (marker === 0xda) {
      const rest = bytes.subarray(offset - 2);
      kept.push(rest);
      totalLength += rest.length;
      break;
    }

    // Standalone markers without length (EOI, RST0-7, TEM)
    if (marker === 0xd9 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      const standalone = new Uint8Array([0xff, marker]);
      kept.push(standalone);
      totalLength += 2;
      if (marker === 0xd9) break;
      continue;
    }

    if (offset + 2 > bytes.length) return bytes;
    const segLen = (bytes[offset] << 8) | bytes[offset + 1];
    if (segLen < 2 || offset + segLen > bytes.length) return bytes;

    const segStart = offset - 2;
    const segEnd = offset + segLen;
    const payload = bytes.subarray(offset + 2, segEnd);

    let strip = false;
    if (marker === 0xfe) {
      // COM comment
      strip = true;
    } else if (marker === 0xe1) {
      // APP1: XMP or EXIF. Keep only EXIF with non-normal orientation.
      strip = !exifHasNonNormalOrientation(payload);
    } else if (marker === 0xec || marker === 0xed) {
      // APP12 (Ducky) / APP13 (Photoshop IPTC)
      strip = true;
    }

    if (!strip) {
      const seg = bytes.subarray(segStart, segEnd);
      kept.push(seg);
      totalLength += seg.length;
    }

    offset = segEnd;
  }

  if (totalLength >= bytes.length) return bytes;

  const out = new Uint8Array(totalLength);
  let pos = 0;
  for (const part of kept) {
    out.set(part, pos);
    pos += part.length;
  }
  return out;
}

async function tryCanvasLosslessPngReencode(file: File): Promise<Blob | null> {
  if (
    typeof window === "undefined" ||
    typeof document === "undefined" ||
    typeof createImageBitmap !== "function"
  ) {
    return null;
  }
  let bitmap: ImageBitmap | null = null;
  try {
    bitmap = await createImageBitmap(file);
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.drawImage(bitmap, 0, 0);
    return await new Promise<Blob | null>((resolve) => {
      canvas.toBlob((blob) => resolve(blob), "image/png");
    });
  } catch {
    return null;
  } finally {
    bitmap?.close();
  }
}

export interface LosslessCompressionResult {
  file: File;
  originalBytes: number;
  finalBytes: number;
  savedBytes: number;
}

function readFileAsUint8Array(file: File): Promise<Uint8Array> {
  if (typeof file.arrayBuffer === "function") {
    return file.arrayBuffer().then((buf) => new Uint8Array(buf));
  }
  return new Response(file).arrayBuffer().then((buf) => new Uint8Array(buf));
}

export async function compressImageLosslessly(
  file: File
): Promise<LosslessCompressionResult> {
  const originalBytes = file.size;

  if (file.type !== "image/png" && file.type !== "image/jpeg") {
    return { file, originalBytes, finalBytes: originalBytes, savedBytes: 0 };
  }

  try {
    const raw = await readFileAsUint8Array(file);

    if (file.type === "image/jpeg") {
      const stripped = stripJpegMetadataLossless(raw);
      if (stripped.length < originalBytes) {
        const nextBytes = new Uint8Array(stripped);
        const compressed = new File([nextBytes], file.name, {
          type: "image/jpeg",
          lastModified: file.lastModified,
        });
        return {
          file: compressed,
          originalBytes,
          finalBytes: compressed.size,
          savedBytes: originalBytes - compressed.size,
        };
      }
      return { file, originalBytes, finalBytes: originalBytes, savedBytes: 0 };
    }

    // PNG: compare original vs metadata-stripped vs browser canvas pixel-exact PNG
    const stripped = stripPngMetadataLossless(raw);
    let bestBlob: Blob | null =
      stripped.length < originalBytes
        ? new Blob([new Uint8Array(stripped)], { type: "image/png" })
        : null;
    let bestSize = bestBlob ? bestBlob.size : originalBytes;

    const canvasBlob = await tryCanvasLosslessPngReencode(file);
    if (canvasBlob && canvasBlob.size > 0 && canvasBlob.size < bestSize) {
      bestBlob = canvasBlob;
      bestSize = canvasBlob.size;
    }

    if (bestBlob && bestSize < originalBytes) {
      const compressed = new File([bestBlob], file.name, {
        type: "image/png",
        lastModified: file.lastModified,
      });
      return {
        file: compressed,
        originalBytes,
        finalBytes: compressed.size,
        savedBytes: originalBytes - compressed.size,
      };
    }
  } catch {
    // Never break an upload if client-side optimization throws
  }

  return { file, originalBytes, finalBytes: originalBytes, savedBytes: 0 };
}
