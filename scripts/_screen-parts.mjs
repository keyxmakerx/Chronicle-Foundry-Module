/**
 * Chronicle Sync - the one screen's shared pieces of markup (pure)
 *
 * A person with their Stamina, a counter with − and +, a quiet word, a list
 * row and a rule: what the panels in every size are made of, so the same
 * thing looks the same wherever it is shown. Everything from the world is
 * escaped here. tools/test-screen-parts.mjs pins them.
 */

import { escapeHtml as esc } from './_escape-html.mjs';
import { isHurt } from './_screen-shell.mjs';

const attrs = (data = {}) => Object.entries(data).map(([k, v]) => ` data-${k}="${esc(v)}"`).join('');

/** A quiet word that does something: `data` becomes its data attributes. */
export const word = (label, data, cls = '') => `<button type="button" class="scr-w${cls ? ` ${cls}` : ''}"${attrs(data)}>${esc(label)}</button>`;

export const words = (...list) => `<div class="scr-ws">${list.filter(Boolean).join('')}</div>`;

/** One line with something at its end. */
export const line = (left, right = '') => `<div class="scr-fr"><div>${left}</div>${right}</div>`;

export const muted = (text) => `<p class="scr-mut">${esc(text)}</p>`;

/** A name, its number, and − and + when this person may change it. */
export function counter(name, value, { note = '', less = null, more = null, lead = '' } = {}) {
  const b = (data, sign, label) => (data ? `<button type="button" class="scr-ib"${attrs(data)} aria-label="${esc(label)}" title="${esc(label)}">${sign}</button>` : '');
  return `<div class="scr-ct">${lead}<span>${esc(name)}${note ? ` <small>${esc(note)}</small>` : ''}</span>`
    + `${b(less, '−', less?.label ?? name)}<b>${esc(value)}</b>${b(more, '+', more?.label ?? name)}</div>`;
}

/** A thin bar of Stamina, amber at half or less. */
export function staminaLine(stamina) {
  if (!stamina?.max) return '<span class="scr-sta is-blank"></span>';
  const pct = Math.round(Math.max(0, Math.min(1, stamina.value / stamina.max)) * 100);
  return `<span class="scr-sta${isHurt(stamina) ? ' is-low' : ''}"><i style="width:${pct}%"></i></span>`;
}

/**
 * A person: face, name, what is on them, their own figure and Stamina.
 * @param {{id: string, name: string, img: string, tag?: string, right?: string, stamina?: {value: number, max: number}|null, press?: boolean}} p
 */
export function person(p) {
  const low = isHurt(p.stamina);
  const inner = `<img src="${esc(p.img)}" alt=""><span class="n">${esc(p.name)}${p.tag ? `<em>${esc(p.tag)}</em>` : ''}</span>`
    + `<span class="r">${esc(p.right ?? '')}</span>${staminaLine(p.stamina)}`
    + `<span class="hp${low ? ' is-low' : ''}">${p.stamina?.max ? `${esc(p.stamina.value)}/${esc(p.stamina.max)}` : ''}</span>`;
  return p.press ? `<button type="button" class="scr-pr" data-person="${esc(p.id)}">${inner}</button>` : `<div class="scr-pr">${inner}</div>`;
}

/** A few small figures side by side: [[figure, name], …]. */
export const figures = (list) => `<div class="scr-nums">${list.map(([n, name]) => `<span><b>${esc(n)}</b>${esc(name)}</span>`).join('')}</div>`;

/** Text from Chronicle's glossary without its {@category term|shown} marks. */
export function plainRule(text) {
  return String(text ?? '').replace(/\{@\w+ ([^}|]+)(?:\|([^}]+))?\}/g, (_, term, shown) => shown ?? term).trim();
}

/** A rule as its one line, with the whole of it a press away. */
export function rule({ slug, name, short, full, open = false }) {
  const more = full && full.replace(/\s+/g, ' ') !== short.replace(/\s+/g, ' ');
  const body = open && more ? full.split(/\n\s*\n/).map((p) => `<p>${esc(p.trim())}</p>`).join('') : `<p>${esc(short)}</p>`;
  return more
    ? `<div class="scr-ru"><button type="button" data-rule="${esc(slug)}" aria-expanded="${open}"><b>${esc(name)}</b>${body}</button></div>`
    : `<div class="scr-ru"><b>${esc(name)}</b>${body}</div>`;
}

/**
 * The glossary's entries for what was typed: a name that starts with it
 * first, then names that hold it, then rules that mention every word.
 * @param {{slug: string, name: string, summary: string, description: string}[]} glossary
 */
export function findRules(glossary, query, cap = 12) {
  const q = String(query ?? '').trim().toLowerCase();
  if (!q) return [];
  const ws = q.split(/\s+/);
  const score = (e) => {
    const n = e.name.toLowerCase();
    if (n.startsWith(q)) return 0;
    if (ws.every((w) => n.includes(w))) return 1;
    const all = `${n} ${e.summary} ${e.description}`.toLowerCase();
    return ws.every((w) => all.includes(w)) ? 2 : 9;
  };
  return glossary.map((e) => [score(e), e]).filter(([s]) => s < 9)
    .sort((a, b) => a[0] - b[0] || a[1].name.localeCompare(b[1].name)).slice(0, cap).map(([, e]) => e);
}
