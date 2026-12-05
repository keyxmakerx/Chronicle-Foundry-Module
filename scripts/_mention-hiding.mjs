/**
 * Mentions of pages players cannot open. Chronicle sends the Director's key
 * every mention with the page's name in the link text, and a journal's saved
 * text is readable by every player, so before saving each such mention
 * becomes a neutral placeholder; the original is kept in memory (as GM-only
 * text is) and put back on a push, so Chronicle's own text is never changed.
 * Pure: `tools/test-mention-hiding.mjs`.
 */

/** Marks the stand-in span; its value keys the original mention. */
export const HIDDEN_MENTION_ATTR = 'data-chronicle-hidden-mention';
/** Prefix of every placeholder key, apart from GM-only text's. */
export const HIDDEN_MENTION_PREFIX = 'chrm';

const escapeText = (t) => String(t).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const OPEN_A = /<a\b[^>]*>/gi;
const ANCHOR_TAG = /<(\/?)a\b[^>]*>/gi;
const MENTION_ID = /\sdata-mention-id\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>"']+))/i;
const HAS_MENTION_ATTR = /\sdata-mention-id\b/i;

/** End of the anchor opened at `from` (just past its `</a>`), or the end of the text when it never closes. */
function anchorEnd(html, from) {
  ANCHOR_TAG.lastIndex = from;
  let depth = 1;
  for (let m = ANCHOR_TAG.exec(html); m; m = ANCHOR_TAG.exec(html)) {
    depth += m[1] ? -1 : 1;
    if (depth === 0) return m.index + m[0].length;
  }
  return html.length;
}

/**
 * Replace each mention whose page players cannot open. A mention with no
 * readable id counts as one players cannot open.
 * @param {string} html
 * @param {(entityId: string) => boolean} canOpen
 * @param {string} label plain text shown in its place
 * @param {(content: string) => Promise<string>} keyOf keyed hash, as for GM-only text
 * @returns {Promise<{html: string, pieces: Map<string, string>}>} pieces: key -> the original mention
 */
export async function hideUnviewableMentions(html, canOpen, label, keyOf) {
  const input = String(html || '');
  const pieces = new Map();
  if (!/data-mention-id/i.test(input)) return { html: input, pieces };
  let out = '';
  let at = 0;
  OPEN_A.lastIndex = 0;
  for (let m = OPEN_A.exec(input); m; m = OPEN_A.exec(input)) {
    if (!HAS_MENTION_ATTR.test(m[0])) continue;
    const idMatch = MENTION_ID.exec(m[0]);
    const id = idMatch ? (idMatch[1] ?? idMatch[2] ?? idMatch[3] ?? '') : '';
    const end = anchorEnd(input, m.index + m[0].length);
    if (id && canOpen(id) === true) {
      OPEN_A.lastIndex = end;
      continue;
    }
    const original = input.slice(m.index, end);
    const key = `${HIDDEN_MENTION_PREFIX}${await keyOf(original)}`;
    pieces.set(key, original);
    out += `${input.slice(at, m.index)}<span ${HIDDEN_MENTION_ATTR}="${key}">${escapeText(label)}</span>`;
    at = end;
    OPEN_A.lastIndex = end;
  }
  return { html: out + input.slice(at), pieces };
}

const STAND_IN = new RegExp(
  `<span\\b[^>]*\\s${HIDDEN_MENTION_ATTR}\\s*=\\s*(["'])([^"']*)\\1[^>]*>[\\s\\S]*?<\\/span>`, 'gi',
);

/**
 * Before a push: every stand-in gets its original mention back.
 * `missing` lists stand-ins with no known original; a caller must not send
 * the text then, or the link would be lost from Chronicle.
 * @param {string} html
 * @param {Map<string, string>} pieces key -> original, from hideUnviewableMentions
 * @returns {{html: string, missing: string[]}}
 */
export function restoreHiddenMentions(html, pieces) {
  const input = String(html || '');
  const missing = [];
  if (!input.includes(HIDDEN_MENTION_ATTR)) return { html: input, missing };
  const restored = input.replace(STAND_IN, (whole, _q, key) => {
    const original = pieces.get(key);
    if (original === undefined) {
      missing.push(key);
      return whole;
    }
    return original;
  });
  return { html: restored, missing };
}
