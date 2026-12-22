// Shared cover image checks. Only JPEG, PNG, GIF and WebP are accepted, and
// the file signature decides the format so declared MIME types cannot smuggle
// SVG, HTML or other content past the cover store.

export const COVER_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/gif', 'image/webp']);

export function detectPictureFormat(data) {
  if (!data || typeof data.length !== 'number') return null;
  const bytes = Buffer.isBuffer(data)
    ? data
    : data instanceof Uint8Array
      ? Buffer.from(data.buffer, data.byteOffset, data.byteLength)
      : null;
  if (!bytes) return null;
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 &&
    bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a
  ) return 'image/png';
  if (
    bytes.length >= 6 &&
    bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38 &&
    (bytes[4] === 0x37 || bytes[4] === 0x39) && bytes[5] === 0x61
  ) return 'image/gif';
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
    bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
  ) return 'image/webp';
  return null;
}

export function normalizePictureFormat(format, data) {
  if (data !== undefined && data !== null) return detectPictureFormat(data);
  const f = String(format ?? '').trim().toLowerCase();
  if (f === 'jpg' || f === 'jpeg' || f === 'image/jpg' || f === 'image/jpeg') return 'image/jpeg';
  if (f === 'png' || f === 'image/png') return 'image/png';
  if (f === 'webp' || f === 'image/webp') return 'image/webp';
  if (f === 'gif' || f === 'image/gif') return 'image/gif';
  return null;
}
