/**
 * Chronicle Sync - "Waiting for you" on the one screen (pure)
 *
 * Reads Chronicle's list into lines and draws them. Everything in a line is
 * text from Chronicle and is escaped here; a button's address is used only
 * when it is a path on that same Chronicle. tools/test-screen-waiting.mjs
 * pins this.
 */

import { escapeHtml as esc } from './_escape-html.mjs';
import { word, words } from './_screen-parts.mjs';

const KINDS = ['link', 'remind', 'putback', 'hide'];
const text = (v, max = 300) => (typeof v === 'string' ? v.slice(0, max) : '');

/** A path on Chronicle itself, or '' for an address that leads anywhere else. */
export function sitePath(url) {
  const s = text(url, 500);
  return /^\/(?![/\\])[^\\\s]*$/.test(s) ? s : '';
}

/** Chronicle's answer as lines that can be drawn; anything malformed is left out. */
export function cleanLines(answer) {
  const list = Array.isArray(answer) ? answer : answer?.lines;
  return (Array.isArray(list) ? list : []).filter((l) => text(l?.key) && text(l?.title)).map((l) => ({
    key: l.key, title: text(l.title), why: text(l.why),
    count: Math.max(1, Math.trunc(Number(l.count)) || 1),
    actions: (Array.isArray(l.actions) ? l.actions : [])
      .filter((a) => KINDS.includes(a?.kind) && text(a.label))
      .map((a) => ({ kind: a.kind, label: text(a.label, 80), url: sitePath(a.url) }))
      .filter((a) => a.url || a.kind === 'remind' || a.kind === 'hide'),
  }));
}

/** The page a line is about, or '' for a line that is about no page. */
export function pageOf(line) {
  const hit = /^(?:hero|creature):([\w-]+)$/.exec(line.key);
  if (hit) return hit[1];
  return line.key.startsWith('emptied:') ? putBackOf(line)?.entity ?? '' : '';
}

/** Which change a line's "Put them back" is about: {entity, row} or null. */
export function putBackOf(line) {
  const url = line.actions.find((a) => a.kind === 'putback')?.url ?? '';
  const hit = /\/waiting\/put-back\/([\w-]+)\/(\d+)$/.exec(url);
  return hit ? { entity: hit[1], row: hit[2] } : null;
}

/** What a put-back would write, as [label, value] pairs. */
export function cleanPreview(answer) {
  return (Array.isArray(answer?.values) ? answer.values : [])
    .map((v) => [text(v?.label, 80), String(v?.value ?? '').slice(0, 200)]).filter(([label]) => label);
}

/**
 * One line with its words.
 * @param {object} line - one of cleanLines'
 * @param {{t: (key: string) => string, here?: boolean, preview?: string[][]|null}} opts
 *   `here`: an actor in this world is that page; `preview`: what a put-back would write
 */
export function lineHtml(line, { t, here = false, preview = null }) {
  const act = (a, i) => word(a.label, { wait: a.kind, at: i }, a.kind === 'hide' ? 'is-off' : '');
  const buttons = line.actions.map(act);
  if (here) buttons.unshift(word(t('Waiting.Sheet'), { wait: 'sheet' }));
  const ask = preview ? `<div class="scr-wl-back"><p>${esc(t(preview.length ? 'Waiting.Writes' : 'Waiting.NothingLeft'))}</p>`
    + `${preview.length ? `<dl>${preview.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl>` : ''}`
    + `${words(preview.length ? word(t('Waiting.Yes'), { wait: 'putback-yes' }, 'is-sel') : '', word(t('Waiting.No'), { wait: 'putback-no' }, 'is-off'))}</div>` : '';
  return `<div class="scr-wl" data-line="${esc(line.key)}"><b>${esc(line.title)}${line.count > 1 ? ` <small>${line.count}</small>` : ''}</b>`
    + `${line.why ? `<p class="scr-mut">${esc(line.why)}</p>` : ''}${preview ? ask : words(...buttons)}</div>`;
}
