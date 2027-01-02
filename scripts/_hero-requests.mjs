/**
 * Hero picks marked "Ask first" in Chronicle, as the Waiting tab shows them:
 * reading the list, one row's markup and the body of a note back. Chronicle
 * lists them at `GET /hero-requests` and answers at `.../allow` and
 * `.../suggest`, for the owner's or a co-DM's key only. Every word is
 * escaped. tools/test-hero-requests.mjs pins it.
 */
import { escapeHtml } from './_escape-html.mjs';

/** The longest note Chronicle keeps with "Suggest another". */
export const NOTE_MAX = 300;
/** What marks a Waiting row as a hero pick rather than a Homebrew ask. */
export const ROW_PREFIX = 'hero:';

const str = (v, max) => (typeof v === 'string' ? v.slice(0, max).trim() : '');

/**
 * @param {any} body - `{data: […]}` or a bare array
 * @returns {Array<{id: string, player: string, entry: string, hero: string, field: string}>}
 */
export function cleanRequests(body) {
  const rows = Array.isArray(body) ? body : (Array.isArray(body?.data) ? body.data : []);
  const out = [];
  for (const r of rows) {
    if (!Number.isSafeInteger(r?.id) || r.id <= 0) continue;
    const entry = str(r.entryName, 200);
    if (!entry) continue;
    out.push({ id: String(r.id), player: str(r.playerName, 80), entry, hero: str(r.entityName, 120), field: str(r.fieldLabel, 80).toLowerCase() });
  }
  return out;
}

/** The note sent with "Suggest another": one line, no control characters, no longer than Chronicle keeps. */
export function noteBody(text) {
  // eslint-disable-next-line no-control-regex
  const message = String(text ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  return { message: [...message].slice(0, NOTE_MAX).join('') };
}

/**
 * One row, with the Homebrew asks' classes and click attributes so the tab
 * keeps one look and one reply box.
 * @param {{id: string, player: string, entry: string, hero: string, field: string}} r
 * @param {(key: string, data?: object) => string} t
 */
export function requestRowHtml(r, t) {
  const e = escapeHtml;
  const who = r.player || t('Someone');
  const title = t('AsksFor', { who, entry: r.entry });
  const under = r.field && (r.hero ? t('AsHeros', { hero: r.hero, field: r.field }) : t('AsTheir', { field: r.field }));
  return `<div class="dms-ask cs-peek" data-hb-ask="${ROW_PREFIX}${e(r.id)}">
    <b class="dms-ask-title"><i class="fa-solid fa-circle-question" aria-hidden="true"></i> ${e(title)}</b>
    ${under ? `<span class="dms-small">${e(under)}</span>` : ''}
    <div class="chronicle-hb-actions"><button type="button" class="chronicle-hb-yes" data-hb-pane="allow">${e(t('Allow'))}</button>`
    + `<button type="button" data-hb-pane="other" aria-expanded="false">${e(t('Suggest'))}</button></div>
    <div class="chronicle-hb-reply" hidden><input type="text" maxlength="${NOTE_MAX}" aria-label="${e(t('Reads', { who }))}" placeholder="${e(t('NoteHint'))}" data-hb-reply>`
    + `<button type="button" data-hb-pane="send-other">${e(t('Send'))}</button></div></div>`;
}
