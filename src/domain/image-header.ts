export type ImageInfo = {
  mime: "image/png" | "image/jpeg";
  width: number;
  height: number;
  /** Set when the file is valid but react-pdf cannot draw it reliably: Adam7 PNG, CMYK/other JPEG. */
  unsupported?: "interlaced" | "cmyk";
};

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** Reads type and size from the header bytes only (no decoding). `null`: not a PNG/JPEG, or truncated. */
export function readImageInfo(bytes: Uint8Array): ImageInfo | null {
  if (PNG_SIGNATURE.every((b, i) => bytes[i] === b)) return readPng(bytes);
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return readJpeg(bytes);
  return null;
}

const u32 = (b: Uint8Array, at: number) => ((b[at] << 24) | (b[at + 1] << 16) | (b[at + 2] << 8) | b[at + 3]) >>> 0;
const u16 = (b: Uint8Array, at: number) => (b[at] << 8) | b[at + 1];

function readPng(b: Uint8Array): ImageInfo | null {
  // signature (8), IHDR length (4), "IHDR" (4), then width, height, depth, colour, compression, filter, interlace
  if (b.length < 29 || u32(b, 8) !== 13 || String.fromCharCode(b[12], b[13], b[14], b[15]) !== "IHDR") return null;
  const width = u32(b, 16);
  const height = u32(b, 20);
  if (width === 0 || height === 0) return null;
  return { mime: "image/png", width, height, ...(b[28] !== 0 ? { unsupported: "interlaced" as const } : {}) };
}

function readJpeg(b: Uint8Array): ImageInfo | null {
  let at = 2;
  while (at + 4 <= b.length) {
    if (b[at] !== 0xff) return null;
    while (b[at + 1] === 0xff) at++; // fill bytes
    const marker = b[at + 1];
    at += 2;
    // standalone markers carry no length
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) continue;
    // end of image, or the scan starts before any frame header
    if (marker === 0xd9 || marker === 0xda) return null;
    if (at + 2 > b.length) return null;
    const len = u16(b, at);
    if (len < 2) return null;
    // baseline, extended and progressive Huffman; the other SOFn (lossless, arithmetic) are not supported
    if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
      if (len < 8 || at + 8 > b.length) return null;
      const height = u16(b, at + 3);
      const width = u16(b, at + 5);
      const components = b[at + 7];
      if (width === 0 || height === 0) return null;
      return { mime: "image/jpeg", width, height, ...(components !== 1 && components !== 3 ? { unsupported: "cmyk" as const } : {}) };
    }
    if ((marker >= 0xc3 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc)) return null;
    at += len;
  }
  return null;
}

/** Display size that fits `maxW` x `maxH` keeping the proportions. */
export function fitLogo(logo: { width: number; height: number }, maxW: number, maxH: number): { width: number; height: number } {
  const scale = Math.min(maxW / logo.width, maxH / logo.height);
  return { width: Math.round(logo.width * scale * 100) / 100, height: Math.round(logo.height * scale * 100) / 100 };
}
