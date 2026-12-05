/**
 * Chronicle Sync - the check on a moving token's file (pure)
 *
 * A loop is a short WebM Chronicle has already verified; the copy into the
 * world is checked again here because the bytes cross a network and end up in
 * a folder every player's browser loads. Anything that is not exactly what
 * Chronicle serves for a loop is refused, and the token keeps its still.
 */

/** Chronicle's own cap on a loop; a larger file is not one of its loops. */
export const MAX_LOOP_BYTES = 2 * 1024 * 1024;
export const LOOP_MIME = 'video/webm';
/** The media row's usage for a moving token. */
export const LOOP_USAGE = 'token_loop';
const EBML_MAGIC = [0x1a, 0x45, 0xdf, 0xa3];

/** Whether Chronicle's media record describes a loop worth fetching. */
export function loopMetaOk(meta) {
  if (!meta || meta.mime_type !== LOOP_MIME || meta.usage_type !== LOOP_USAGE) return false;
  const size = Number(meta.file_size);
  return !(Number.isFinite(size) && size > MAX_LOOP_BYTES);
}

/** Whether a response's headers describe a loop: the exact type, a declared size within the cap. */
export function loopHeadersOk({ contentType, contentLength }) {
  if (contentType !== LOOP_MIME) return false;
  if (contentLength === null || contentLength === undefined || contentLength === '') return true;
  const n = Number(contentLength);
  return Number.isFinite(n) && n >= 0 && n <= MAX_LOOP_BYTES;
}

/** Whether the bytes are within the cap and open with the EBML magic. */
export function loopBytesOk(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes ?? []);
  if (b.length < EBML_MAGIC.length || b.length > MAX_LOOP_BYTES) return false;
  return EBML_MAGIC.every((v, i) => b[i] === v);
}
