/**
 * Chronicle Sync - the one screen's full-screen layouts
 *
 * Each layout is its own way to fill the window with the same things: the
 * date over the campaign's sky, the heroes (or, in a fight, everyone in turn
 * order), and columns the panels go into. A layout only says where things
 * stand; the shell fills `data-slot`, `data-people` and `data-when`, and
 * keeps the panels alive between draws. A new layout is added here, in FULLS
 * and in the columns of _screen-shell.mjs.
 */

import { dialSpots } from './_screen-shell.mjs';
import { staminaLine } from './_screen-parts.mjs';
import { faceHtml, nextStepHtml, turnExtras } from './turn-ribbon.mjs';
import { escapeHtml as esc } from './_escape-html.mjs';

const t = (key, data) => (data ? game.i18n.format(`CHRONICLE.Table.Screen.${key}`, data) : game.i18n.localize(`CHRONICLE.Table.Screen.${key}`));

/** A hero the Director can press for their panel; a player only sees who is there. */
const heroTag = (cls, p, style, inner) => (game.user.isGM
  ? `<button type="button" class="${cls}" data-person="${esc(p.id)}"${style}>${inner}</button>` : `<div class="${cls}"${style}>${inner}</div>`);

const SLOTS = (n, cls) => Array.from({ length: n }, (_, i) => `<div class="scr-col ${cls}" data-slot="${i}"></div>`).join('');

/** Date, time and weather, with the words that move them on. */
export const whenHtml = (d, steps) => (d ? `<b>${esc(d.date)}, ${esc(d.time)}</b>${d.weather ? `<span>${esc(d.weather)}</span>` : ''}${steps}` : '');

/** The round, whose turn it is and the next step, where the date stands otherwise. */
const roundHtml = (model) => `<b>${esc(t('Fight.Round', { n: model.v.round }))}</b><span>${esc(model.pick)}</span>`
  + `<div class="scr-ws">${nextStepHtml(model)}${turnExtras(model).tools}</div>`;

const heroHtml = (p, { hand = '' } = {}) => `<span class="im"><img src="${esc(p.img)}" alt="">${hand}</span><span class="nm">${esc(p.name)}</span>`;

/** The marks round the dial, and the sun where the hour stands. */
function dialMarks(dayShare) {
  const at = (a, r) => `${(280 + r * Math.cos(a)).toFixed(1)} ${(280 + r * Math.sin(a)).toFixed(1)}`;
  const ticks = Array.from({ length: 48 }, (_, i) => {
    const a = (i / 48) * 2 * Math.PI - Math.PI / 2;
    return `<path d="M${at(a, 203)}L${at(a, i % 12 ? (i % 2 ? 207 : 211) : 218)}"/>`;
  }).join('');
  const sun = Number.isFinite(dayShare) ? at(dayShare * 2 * Math.PI - Math.PI / 2, 203).split(' ') : null;
  return `<svg class="scr-marks" viewBox="0 0 560 560" aria-hidden="true">${ticks}${sun ? `<circle cx="${sun[0]}" cy="${sun[1]}" r="6"/>` : ''}</svg>`;
}

export const LAYOUTS = {
  /** A sky dial in the middle, everyone round it, a column each side. */
  dial: {
    html: () => `<div class="scr-sky scr-back"></div>${SLOTS(1, 'is-left')}<div class="scr-col is-right" data-slot="1"></div>`
      + '<div class="scr-dial"><div class="scr-sky scr-disc"></div><div data-marks></div><div class="scr-when" data-when></div><div class="scr-ring" data-people></div></div>',
    marks: dialMarks,
    when: (model, d, steps) => (model ? roundHtml(model) : whenHtml(d, steps)),
    heroes(list, hand) {
      const at = dialSpots(list.length);
      return list.map((p, i) => heroTag('scr-orb', p, ` style="--x:${at[i].x.toFixed(4)};--y:${at[i].y.toFixed(4)}"`,
        `${heroHtml(p, { hand: hand(p.id) })}${p.stamina ? `<span class="r${p.stamina.value * 2 <= p.stamina.max ? ' is-low' : ''}">${esc(p.stamina.value)}/${esc(p.stamina.max)}</span>` : ''}`)).join('');
    },
    turns(model) {
      const { faces } = model;
      const now = faces.findIndex((f) => f.when === 'now');
      const at = dialSpots(faces.length, now >= 0 ? now : Math.max(0, faces.findIndex((f) => f.when === 'next')));
      return faces.map((f, i) => `<div class="scr-orb is-turn${f.when === 'now' ? ' is-now' : ''}" data-orb="${esc(f.key)}" style="--x:${at[i].x.toFixed(4)};--y:${at[i].y.toFixed(4)}">${faceHtml(f)}</div>`).join('');
    },
  },
  /** The sky across the top, everyone standing before it, columns below with tabs. */
  horizon: {
    tabs: ['now', 'play', 'world'],
    html: (cols) => '<div class="scr-sky scr-wide"></div><div class="scr-when" data-when></div><div class="scr-stand" data-people></div>'
      + `<div class="scr-tabs scr-ftabs" role="tablist" data-tabs></div><div class="scr-cols" style="--n:${cols.length}">${SLOTS(cols.length, '')}</div>`,
    when: (model, d, steps) => (model ? roundHtml(model) : whenHtml(d, steps)),
    heroes: (list, hand) => list.map((p) => heroTag('scr-figure', p, '', `${heroHtml(p, { hand: hand(p.id) })}`
      + `${p.tag ? `<em>${esc(p.tag)}</em>` : ''}${staminaLine(p.stamina)}<span class="r">${[p.stamina ? `${p.stamina.value}/${p.stamina.max}` : '', p.right].filter(Boolean).map(esc).join(' · ')}</span>`)).join(''),
    turns: (model) => model.faces.map((f) => `<div class="scr-figure is-turn${f.when === 'now' ? ' is-now' : ''}" data-orb="${esc(f.key)}">${faceHtml(f)}</div>`).join(''),
  },
  /** A folding screen: three leaves, the outer two turned a little inward. */
  leaves: {
    html: () => `<div class="scr-sky scr-back"></div><div class="scr-when" data-when></div><div class="scr-people" data-people></div><div class="scr-three">${SLOTS(3, 'scr-leafed')}</div>`,
    when: (model, d, steps) => (model ? roundHtml(model) : whenHtml(d, steps)),
    heroes: () => '',
    turns: (model) => model.faces.map((f) => `<div class="scr-figure is-turn${f.when === 'now' ? ' is-now' : ''}" data-orb="${esc(f.key)}">${faceHtml(f)}</div>`).join(''),
  },
};
