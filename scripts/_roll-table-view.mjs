/**
 * Chronicle's rolling tables as the Tables tab of Table tools shows them: the
 * list rows, who a roll is shown to, and the chat message a roll posts.
 * Every word from Chronicle is escaped here, because a chat message is HTML.
 * tools/test-roll-table-view.mjs pins it.
 */

import { escapeHtml } from './_escape-html.mjs';

const ID_MAX = 128;
const NAME_MAX = 200;
const LINE_MAX = 2000;

const str = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');

/**
 * Chronicle's list answer (`{tables: […]}`, or a bare array or `{data}`).
 * @param {any} body
 * @returns {object[]}
 */
export function unwrapTables(body) {
  if (Array.isArray(body)) return body;
  if (Array.isArray(body?.tables)) return body.tables;
  return Array.isArray(body?.data) ? body.data : [];
}

/**
 * The rows of the list, filtered by what was typed into the find box. A
 * table with no id or no name cannot be rolled and is left out.
 * @param {any} body
 * @param {string} [query]
 * @returns {Array<{id: string, name: string, lines: number, dmOnly: boolean}>}
 */
export function tableRows(body, query = '') {
  const q = String(query ?? '').trim().toLowerCase();
  return unwrapTables(body)
    .map((t) => ({
      id: str(t?.id, ID_MAX),
      name: str(t?.name, NAME_MAX).trim(),
      lines: Number.isFinite(t?.lines) ? Math.max(0, Math.trunc(t.lines)) : 0,
      dmOnly: t?.visibility === 'dm_only',
    }))
    .filter((t) => t.id && t.name && (!q || t.name.toLowerCase().includes(q)));
}

/** The Chronicle path that rolls one table. */
export function rollPath(id) {
  return `/roll-tables/${encodeURIComponent(id)}/roll`;
}

/**
 * Who sees a roll: the GMs alone when it was asked for me only or the table
 * is the Director's, everyone otherwise.
 * @param {{dmOnly: boolean}} table
 * @param {{forMe?: boolean}} [opts]
 * @returns {'gm'|'everyone'}
 */
export function rollAudience(table, { forMe = false } = {}) {
  return forMe || table?.dmOnly ? 'gm' : 'everyone';
}

/**
 * Chronicle's roll answer, checked, or null when it has no result. A table
 * Chronicle now calls Director only rolls for the GMs even if the list said
 * otherwise.
 * @param {any} body
 * @returns {{id: string, name: string, dmOnly: boolean, entry: string, brief: string, index: number, of: number}|null}
 */
export function cleanRoll(body) {
  const entry = str(body?.entry?.name, NAME_MAX).trim();
  const name = str(body?.table?.name, NAME_MAX).trim();
  if (!entry || !name) return null;
  const of = Number.isFinite(body?.of) ? Math.max(0, Math.trunc(body.of)) : 0;
  // Chronicle sends the line's 0-based place among the table's stored lines;
  // people count from 1.
  const index = Number.isFinite(body?.index) ? Math.trunc(body.index) + 1 : 0;
  return {
    id: str(body?.table?.id, ID_MAX),
    name,
    dmOnly: body?.table?.visibility === 'dm_only',
    entry,
    brief: str(body?.entry?.brief, LINE_MAX).trim(),
    index: index >= 1 && index <= of ? index : 0,
    of,
  };
}

/**
 * The chat message for a roll, as HTML with every Chronicle word escaped.
 * @param {{name: string, entry: string, brief: string, index: number, of: number}} roll
 * @param {{rolledIn: string, position: string}} words - already localised;
 *   `position` is the "line 7 of 12" text, or empty
 * @returns {string}
 */
export function rollChatHtml(roll, words) {
  const e = escapeHtml;
  const brief = roll.brief ? `<div class="chronicle-roll-brief">${e(roll.brief)}</div>` : '';
  const foot = [words.rolledIn, words.position].filter(Boolean).map(e).join(' · ');
  return `<div class="chronicle-roll-card"><b>${e(roll.name)}</b>`
    + `<div class="chronicle-roll-entry">${e(roll.entry)}</div>${brief}`
    + `<div class="chronicle-roll-foot">${foot}</div></div>`;
}
