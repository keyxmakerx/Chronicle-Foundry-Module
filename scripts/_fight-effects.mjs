/**
 * Chronicle Sync - effects in a fight: the circles, their bar and the picker (pure)
 *
 * Every effect on a creature in the fight is a circle: its icon inside, and a
 * ring for how long it has left. A ring that empties as turns pass is "end of
 * turn", a dashed ring is "save ends", a plain ring stays until the encounter
 * ends or someone takes it off. A circle opens a bar with a band across the
 * turns it lasts. The effects themselves stay the Draw Steel system's Active
 * Effects (its conditions, their endings and saves); this file only reads
 * plain stand-ins for them and builds markup, so it can be tested without
 * Foundry. Every word from a document is escaped here.
 */

import { escapeHtml } from './_escape-html.mjs';

const esc = (v) => escapeHtml(String(v ?? ''));

/**
 * A picture path made safe inside CSS `url('…')`: the browser decodes HTML
 * entities in a style attribute, so quotes, brackets and backslashes are
 * percent-encoded rather than merely escaped.
 */
export function cssUrl(src) {
  return String(src ?? '').replace(/["'()\\\s<>]/g, (ch) => `%${ch.charCodeAt(0).toString(16).padStart(2, '0').toUpperCase()}`);
}

/** How an effect can end, in the order the picker offers them. */
export const ENDINGS = ['turn', 'save', 'encounter', 'none'];

// The system's names for its endings (effectEnd) against core's expiry events.
const FROM_EXPIRY = { turnEnd: 'turn', save: 'save', combatEnd: 'encounter' };
const TO_EFFECT_END = { turn: 'turn', save: 'save', encounter: 'encounter', none: '' };

/** An effect's ending, from its `duration.expiry`. */
export function endOf(expiry) {
  return FROM_EXPIRY[expiry] ?? 'none';
}

/** The system's `effectEnd` for an ending ('' for "until removed"). */
export function effectEndFor(end) {
  return TO_EFFECT_END[end] ?? '';
}

/** The core expiry event for an ending, for changing one already on. */
export function expiryFor(end) {
  return { turn: 'turnEnd', save: 'save', encounter: 'combatEnd' }[end] ?? null;
}

// Statuses the sheet sets by itself, which the Stamina bar already shows.
const AUTOMATIC = new Set(['dead', 'dying', 'winded']);

/** Does a status come and go on its own (and so stays out of the circles and the picker)? */
export function automaticStatus(status) {
  return AUTOMATIC.has(status?.id) || status?.order === 4 || status?.hud === false;
}

// One colour per Draw Steel condition, so a circle is known at a glance.
const COLOURS = {
  bleeding: '#d04a4e', dazed: '#d9b54a', frightened: '#9a88ee', grabbed: '#d9954a', prone: '#b39a78',
  restrained: '#8fa0ac', slowed: '#4aa3c9', surprised: '#f0d04a', taunted: '#e0578a', weakened: '#a7adb3',
  blind: '#9aa3b5', deaf: '#9aa3b5', invisible: '#9fd4e8', fly: '#9fd4e8', burrow: '#b39a78', sleep: '#8f9fd8',
};
const OTHER = '#5fb89a';

export function colourOf(statusId) {
  return COLOURS[statusId] ?? OTHER;
}

/**
 * The circles for one creature, from its effects.
 * @param {{id: string, name?: string, img?: string, statuses?: Iterable<string>, expiry?: string, by?: string}[]} effects
 *   Temporary, active effects only (the caller drops disabled and suppressed ones).
 * @param {{id: string, name?: string, img?: string, order?: number}[]} statusList  CONFIG.statusEffects.
 * @returns {{id: string, status: string|null, name: string, img: string, end: string, by: string, colour: string}[]}
 */
export function circlesOf(effects, statusList) {
  const statuses = new Map((statusList ?? []).filter((s) => s?.id).map((s) => [s.id, s]));
  const out = [];
  for (const e of effects ?? []) {
    if (!e?.id) continue;
    const ids = [...(e.statuses ?? [])];
    const status = ids.length === 1 ? statuses.get(ids[0]) ?? { id: ids[0] } : null;
    if (status && automaticStatus(status)) continue;
    out.push({
      id: e.id,
      status: status?.id ?? null,
      name: String(e.name || status?.name || ''),
      img: String(e.img || status?.img || ''),
      end: endOf(e.expiry),
      by: String(e.by ?? ''),
      colour: colourOf(status?.id),
    });
  }
  return out;
}

/**
 * How much of an "end of turn" effect is left, 0.12 to 1, from the ribbon's
 * faces: the share of the turns still to come before the creature's own next
 * turn ends. Other endings have no clock and stay full.
 * @param {string} end
 * @param {{id: string, when: string}[]} faces  The ribbon's order (done, now, next, later).
 * @param {string} unitId  The face the effect's creature acts on.
 */
export function ringLeft(end, faces, unitId) {
  if (end !== 'turn') return 1;
  const list = faces ?? [];
  let now = list.findIndex((f) => f.when === 'now');
  if (now < 0) now = list.findIndex((f) => f.when !== 'done');
  if (now < 0) return 1;
  const own = list.findIndex((f, i) => i >= now && f.id === unitId);
  // Already acted this round: it runs through their turn next round.
  if (own < 0) return 1;
  const ahead = list.length - now;
  return Math.max(0.12, Math.min(1, (own - now + 1) / (ahead + 1)));
}

/** One circle: icon inside, ring outside. `attrs` is markup the caller built (ids, roles). */
export function circleHtml(c, left = 1, { attrs = '', label = '' } = {}) {
  const r = 10;
  const len = 2 * Math.PI * r;
  const ring = c.end === 'save' ? `<circle cx="12" cy="12" r="${r}" class="rs"/>`
    : c.end === 'turn' ? `<circle cx="12" cy="12" r="${r}" class="rt"/><circle cx="12" cy="12" r="${r}" class="rf" stroke-dasharray="${(len * left).toFixed(1)} ${len.toFixed(1)}"/>`
      : `<circle cx="12" cy="12" r="${r}" class="${c.end === 'encounter' ? 'rf' : 'rn'}"/>`;
  const icon = c.img
    ? `<i class="cs-fxico" style="--cs-fxmask:url('${esc(cssUrl(c.img))}')"></i>`
    : `<b class="cs-fxico">${esc(c.name.charAt(0))}</b>`;
  const status = c.status ? ` data-status-id="${esc(c.status)}"` : '';
  return `<span class="cs-fxdot end-${c.end}" style="--c:${c.colour}"${status} title="${esc(label)}" aria-label="${esc(label)}" ${attrs}>`
    + `<svg class="cs-fxring" viewBox="0 0 24 24" aria-hidden="true">${ring}</svg>${icon}</span>`;
}

/** A circle's one-line description: name, who caused it, how it ends. */
export function circleLabel(c, t, owner = '') {
  return [c.name + (c.by ? ` ${t('By', { name: c.by })}` : ''), t(`End.${c.end}`), owner].filter(Boolean).join(', ');
}

/** The circles a Combat tab card shows: hover for the line, nothing opens there. */
export function trackerCircles(circles, t) {
  if (!circles?.length) return '';
  return `<span class="cs-fxdots">${circles.map((c) => circleHtml(c, 1, { label: circleLabel(c, t) })).join('')}</span>`;
}

/**
 * Who may change an effect. The Director on anyone; a player on their own
 * hero, and on anyone for an effect their own hero caused.
 * @param {{gm: boolean, ownsTarget: boolean, ownsSource: boolean}} who
 */
export function mayChangeEffect(who) {
  return !!(who?.gm || who?.ownsTarget || who?.ownsSource);
}

/** May this person put effects on this face? The Director on any; a player on their own hero. */
export function mayAddOn(who) {
  return !!(who?.gm || (who?.ownsTarget && who?.side === 'heroes'));
}

/**
 * The bar for one face: a small copy of the ribbon's faces across the top,
 * then a row per effect with a band across the turns it lasts.
 * @param {{name: string, unitId: string, rows: {creature: string, circle: object, may: boolean, effectKey: string}[],
 *   faces: {id: string, when: string, img: string, name: string}[], sel: string|null, adding: object|null}} b
 */
export function fxBarHtml(b, t) {
  const n = Math.max(1, b.faces.length);
  const at = (i) => ((i + 0.5) / n) * 100;
  let now = b.faces.findIndex((f) => f.when === 'now');
  if (now < 0) now = Math.max(0, b.faces.findIndex((f) => f.when !== 'done'));
  const own = b.faces.findIndex((f, i) => i >= now && f.id === b.unitId);
  const heads = b.faces.map((f, i) => `<span class="cs-fxhead${f.id === b.unitId ? ' me' : ''}" style="left:${at(i).toFixed(1)}%" title="${esc(f.name)}">`
    + (f.img ? `<img src="${esc(f.img)}" alt="">` : '<i></i>') + `</span>`).join('');
  const many = new Set(b.rows.map((r) => r.creature)).size > 1;
  const rows = b.rows.map(({ creature, circle: c, may, effectKey }) => {
    const left = ringLeft(c.end, b.faces, b.unitId);
    let to = 100;
    let cap = '';
    if (c.end === 'turn' && own >= 0) { to = at(own); cap = `<i class="cs-fxcap end" style="left:${to.toFixed(1)}%"></i>`; }
    if (c.end === 'save' && own >= 0) cap = `<i class="cs-fxcap save" style="left:${at(own).toFixed(1)}%">d10</i>`;
    const from = at(Math.min(now, n - 1)) - 50 / n;
    const sel = b.sel === effectKey;
    const name = (many ? `${creature}: ` : '') + c.name;
    let detail = '';
    if (sel) {
      const ends = may ? `<div class="cs-fxends" role="group" aria-label="${esc(t('HowItEnds'))}">${ENDINGS.map((e) => `<button type="button" class="cs-fxchip${e === c.end ? ' on' : ''}" data-tr="fxend" data-fx="${esc(effectKey)}" data-end="${e}" aria-pressed="${e === c.end}">${esc(t(`End.${e}`))}</button>`).join('')}</div>` : '';
      detail = `<div class="cs-fxdet"><span class="cs-fmuted">${esc(t(`Long.${c.end}`))}</span>${ends}`
        + (may ? `<div><button type="button" class="cs-fquiet" data-tr="fxoff" data-fx="${esc(effectKey)}">${esc(t('TakeOff'))}</button></div>` : '')
        + `</div>`;
    }
    return `<div class="cs-fxrow${sel ? ' on' : ''}"><button type="button" class="cs-fxname" data-tr="fxsel" data-fx="${esc(effectKey)}" aria-expanded="${sel}">`
      + `${circleHtml(c, left, { label: circleLabel(c, t) })}<span><b>${esc(name)}</b>${c.by ? ` ${esc(t('By', { name: c.by }))}` : ''}</span></button>`
      + `<span class="cs-fxtrack"><span class="cs-fxband end-${c.end}" style="left:${Math.max(0, from).toFixed(1)}%;width:${Math.max(4, to - Math.max(0, from)).toFixed(1)}%;--c:${c.colour}"></span>${cap}</span>`
      + `<span class="cs-fxend">${esc(t(`End.${c.end}`))}</span>${detail}</div>`;
  }).join('');
  const head = rows ? `<div class="cs-fxrow cs-fxhdr"><span></span><span class="cs-fxtrack">${heads}</span><span class="cs-fxend">${esc(t('Ends'))}</span></div>` : '';
  return `<div class="cs-trfxbar" role="dialog" aria-label="${esc(t('EffectsOn', { name: b.name }))}">`
    + `<div class="cs-fxtop"><b>${esc(b.name)}</b><button type="button" class="cs-fxx" data-tr="fxclose" aria-label="${esc(t('Close'))}"><i class="fa-solid fa-xmark" aria-hidden="true"></i></button></div>`
    + `${head}${rows || `<div class="cs-fmuted">${esc(t('None'))}</div>`}${b.adding ? pickerHtml(b.adding, t) : ''}</div>`;
}

/**
 * The picker under the bar: which creature (for a group), the effect, how it ends, and Put it on.
 * @param {{members: {id: string, name: string}[], member: string|null, statuses: {id: string, name: string, img: string}[],
 *   status: string|null, end: string}} a
 */
export function pickerHtml(a, t) {
  const who = a.members.length > 1
    ? `<div class="cs-fxh">${esc(t('On'))}</div><div class="cs-fxchips">${a.members.map((m) => `<button type="button" class="cs-fxchip${a.member === m.id ? ' on' : ''}" data-tr="fxmember" data-id="${esc(m.id)}" aria-pressed="${a.member === m.id}">${esc(m.name)}</button>`).join('')}</div>`
    : '';
  const chips = a.statuses.map((s) => `<button type="button" class="cs-fxchip pick${a.status === s.id ? ' on' : ''}" data-tr="fxpick" data-status="${esc(s.id)}" aria-pressed="${a.status === s.id}" style="--c:${colourOf(s.id)}">`
    + (s.img ? `<i class="cs-fxico" style="--cs-fxmask:url('${esc(cssUrl(s.img))}')"></i>` : '') + `${esc(s.name)}</button>`).join('');
  const ends = ENDINGS.map((e) => `<button type="button" class="cs-fxchip${a.end === e ? ' on' : ''}" data-tr="fxpickend" data-end="${e}" aria-pressed="${a.end === e}">${esc(t(`End.${e}`))}</button>`).join('');
  const ready = !!a.status && (a.members.length <= 1 || !!a.member);
  const chosen = a.status ? a.statuses.find((s) => s.id === a.status)?.name ?? '' : '';
  return `<div class="cs-fxpick">${who}<div class="cs-fxh">${esc(t('Effect'))}</div><div class="cs-fxchips">${chips}</div>`
    + `<div class="cs-fxh">${esc(t('HowItEnds'))}</div><div class="cs-fxchips">${ends}</div>`
    + `<div class="cs-fxgo"><span class="cs-fmuted">${esc(chosen ? `${chosen}, ${t(`End.${a.end}`)}` : t('PickOne'))}</span>`
    + `<button type="button" class="cs-fbtn go" data-tr="fxput"${ready ? '' : ' disabled'}>${esc(t('PutOn'))}</button></div></div>`;
}
