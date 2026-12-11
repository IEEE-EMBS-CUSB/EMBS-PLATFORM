import { describe, expect, it } from "vitest";
import {
  compressImageLosslessly,
  stripJpegMetadataLossless,
  stripPngMetadataLossless,
} from "@/lib/client-image-compression";

function makePngChunk(type: string, data: Uint8Array): Uint8Array {
  const chunk = new Uint8Array(12 + data.length);
  const view = new DataView(chunk.buffer);
  view.setUint32(0, data.length, false);
  for (let i = 0; i < 4; i++) {
    chunk[4 + i] = type.charCodeAt(i);
  }
  chunk.set(data, 8);
  // Zeroed CRC placeholder is sufficient for chunk-framing tests
  view.setUint32(8 + data.length, 0, false);
  return chunk;
}

function concatBytes(...parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, p) => sum + p.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.length;
  }
  return out;
}

describe("Lossless client-side image compression", () => {
  it("strips ancillary PNG metadata chunks (tEXt/iTXt/eXIf) while preserving IHDR/IDAT/IEND", () => {
    const sig = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const ihdr = makePngChunk("IHDR", new Uint8Array(13));
    const bloatText = makePngChunk("tEXt", new Uint8Array(2048).fill(65));
    const bloatExif = makePngChunk("eXIf", new Uint8Array(1024).fill(66));
    const idat = makePngChunk("IDAT", new Uint8Array([1, 2, 3, 4, 5]));
    const iend = makePngChunk("IEND", new Uint8Array(0));

    const original = concatBytes(sig, ihdr, bloatText, bloatExif, idat, iend);
    const stripped = stripPngMetadataLossless(original);

    expect(stripped.length).toBeLessThan(original.length);
    const expected = concatBytes(sig, ihdr, idat, iend);
    expect(Array.from(stripped)).toEqual(Array.from(expected));
  });

  it("strips JPEG COM and non-orientation APP1 metadata losslessly without touching scan data", () => {
    const soi = new Uint8Array([0xff, 0xd8]);
    // APP0 JFIF (kept)
    const app0Payload = new Uint8Array([0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01]);
    const app0 = concatBytes(
      new Uint8Array([0xff, 0xe0, 0x00, app0Payload.length + 2]),
      app0Payload
    );
    // COM comment (stripped)
    const comPayload = new Uint8Array(500).fill(0x41);
    const comLen = comPayload.length + 2;
    const com = concatBytes(
      new Uint8Array([0xff, 0xfe, (comLen >> 8) & 0xff, comLen & 0xff]),
      comPayload
    );
    // APP1 XMP metadata (stripped)
    const xmpHeader = new TextEncoder().encode("http://ns.adobe.com/xap/1.0/\0");
    const xmpPayload = concatBytes(xmpHeader, new Uint8Array(600).fill(0x58));
    const xmpLen = xmpPayload.length + 2;
    const app1Xmp = concatBytes(
      new Uint8Array([0xff, 0xe1, (xmpLen >> 8) & 0xff, xmpLen & 0xff]),
      xmpPayload
    );
    // SOS + scan data + EOI (preserved byte-for-byte)
    const sosAndImage = new Uint8Array([
      0xff, 0xda, 0x00, 0x04, 0x01, 0x00, 0x11, 0x22, 0x33, 0xff, 0xd9,
    ]);

    const original = concatBytes(soi, app0, com, app1Xmp, sosAndImage);
    const stripped = stripJpegMetadataLossless(original);

    expect(stripped.length).toBeLessThan(original.length);
    expect(Array.from(stripped)).toEqual(
      Array.from(concatBytes(soi, app0, sosAndImage))
    );
  });

  it("never inflates file size and passes PDFs through unchanged", async () => {
    const pdfBytes = new TextEncoder().encode("%PDF-1.4\n1 0 obj\n<<>>\nendobj\n");
    const pdfFile = new File([pdfBytes], "doc.pdf", { type: "application/pdf" });
    const res = await compressImageLosslessly(pdfFile);
    expect(res.file).toBe(pdfFile);
    expect(res.savedBytes).toBe(0);
  });
});
