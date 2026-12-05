/**
 * Characteristic tests rolled from the Chronicle hero sheet: a small panel
 * under the characteristic picks the skill, shows each result's chance and
 * nudges an edge or bane, then rolls through Draw Steel's own test. Draw
 * Steel's window is sent hidden when the panel has already settled
 * everything it would ask, and shown whenever its figures differ from the
 * panel's, so the odds shown are always the odds rolled.
 */

import { SKILL_BONUS, extraFor, flatBonus, rollNet, testBase } from './_ability-odds.mjs';
import { contextNeedsChoice, dialogNeedsChoice, labelFor, quietRoll } from './hero-abilities.mjs';

const t = (key, data) => (data ? game.i18n.format(`CHRONICLE.HeroSheet.Tests.${key}`, data) : game.i18n.localize(`CHRONICLE.HeroSheet.Tests.${key}`));

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/** The hero's skills as Draw Steel lists them, by label. */
export function skillChoices(actor) {
  const owned = actor?.system?.skills?.value;
  const list = globalThis.ds?.CONFIG?.skills?.list ?? {};
  const mods = actor?.system?.skills?.modifiers ?? {};
  if (!owned || typeof owned[Symbol.iterator] !== 'function') return [];
  return [...owned]
    .map((value) => {
      // A skill's own edges or banes are named, as Draw Steel's window names them.
      const extra = [];
      if (Number(mods[value]?.edges) > 0) extra.push(t('SkillEdges', { n: Number(mods[value].edges) }));
      if (Number(mods[value]?.banes) > 0) extra.push(t('SkillBanes', { n: Number(mods[value].banes) }));
      return { value, label: game.i18n.localize(list[value]?.label ?? value), extra: extra.join(', ') };
    })
    .sort((a, b) => a.label.localeCompare(b.label));
}

/** Whether two skill lists hold the same skills; Foundry may copy the list into the window. */
function sameSkills(a, b) {
  if (!a || !b) return !a && !b;
  const x = new Set(a);
  const y = new Set(b);
  return x.size === y.size && [...x].every((v) => y.has(v));
}

/**
 * The figures the panel needs for one characteristic and skill: the test's
 * name, and, when the dice are plain 2d10, the bonus and Draw Steel's own
 * edges and banes for the odds.
 */
export function testFigures(actor, key, skill) {
  const chr = actor?.system?.characteristics?.[key];
  if (!chr) return null;
  const label = game.i18n.localize(globalThis.ds?.CONFIG?.characteristics?.[key]?.label ?? key);
  const fig = { key, name: t('Title', { name: label }), value: Number(chr.value) || 0, odds: false };
  try {
    const base = globalThis.ds?.rolls?.PowerRoll?.baseDiceFormula?.(chr.dice) ?? '2d10';
    const flat = flatBonus(`${base} + ${fig.value}`);
    if (flat === null) return fig;
    const mods = testBase(chr, key, actor.statuses, skill ? actor.system.skills?.modifiers?.[skill] : null);
    const bonus = flat + (skill ? SKILL_BONUS : 0);
    return { ...fig, odds: true, bonus, edges: mods.edges, banes: mods.banes, crit: 19, label: labelFor(bonus, rollNet(mods.edges, mods.banes)) };
  } catch (err) {
    console.warn('Chronicle Sync | test odds unavailable', err);
    return fig;
  }
}

/** True when Draw Steel's figures are the ones the panel's odds used. */
export function sameModifiers(mods, expected) {
  const n = (v) => Number(v) || 0;
  return n(mods?.edges) === n(expected.edges) && n(mods?.banes) === n(expected.banes) && n(mods?.bonuses) === n(expected.bonuses);
}

/**
 * Roll a characteristic test with the panel's skill and pick.
 * @param {Actor} actor
 * @param {string} key  the characteristic
 * @param {string} skill  a skill key, or '' for none
 * @param {number} picked  the net picked in the panel, -2..2
 */
export async function rollTest(actor, key, skill, picked) {
  const sys = actor?.system;
  const chr = sys?.characteristics?.[key];
  if (!chr || typeof sys.rollCharacteristic !== 'function') return null;
  const skillMods = skill ? sys.skills?.modifiers?.[skill] ?? {} : {};
  const base = testBase(chr, key, actor.statuses, skillMods);
  const extra = extraFor(picked, base);
  const bonuses = skill ? SKILL_BONUS : 0;
  const config = { edges: extra.edges + (Number(skillMods.edges) || 0), banes: extra.banes + (Number(skillMods.banes) || 0), bonuses };
  const expected = { edges: base.edges + extra.edges, banes: base.banes + extra.banes, bonuses };
  const skills = sys.skills?.value ?? null;
  return quietRoll({
    key: `${actor.uuid}.test.${key}`,
    hooks: ['renderPowerRollDialog'],
    // A test's window: no ability, and this hero's skills.
    claims: (app) => !app?.options?.ability && sameSkills(app?.options?.context?.skills ?? null, skills),
    needsChoice: (app) => dialogNeedsChoice(app.element, { settled: ['skill'] })
      || contextNeedsChoice(app.options.context)
      || !sameModifiers(app.options.context?.modifiers, expected),
    // Draw Steel adds +2 for a skill when it is picked in its window; picking it here passes the same.
    run: () => sys.rollCharacteristic(key, config, skill ? { context: { skill } } : {}),
  });
}

const RANGES = ['≤11', '12–16', '17+'];

/**
 * The panel's markup. It carries the same data attributes and result lines
 * as an ability row, so the ability list's odds and nudge code draws it.
 * Every value is escaped; skill labels come from Draw Steel's settings.
 * @param {object} fig  testFigures()
 * @param {{skill?: string, net?: number, odds?: boolean, skills?: Array<{value: string, label: string}>}} state
 */
export function testPanelHtml(fig, state = {}) {
  const a = (k) => game.i18n.localize(`CHRONICLE.HeroSheet.Abilities.${k}`);
  const data = fig.odds
    ? ` data-cs-bonus="${esc(fig.bonus)}" data-cs-edges="${esc(fig.edges)}" data-cs-banes="${esc(fig.banes)}" data-cs-crit="${esc(fig.crit)}"`
    : '';
  const skills = state.skills ?? [];
  const tiers = [1, 2, 3].map((n, i) => `<dt class="tier${n}">${RANGES[i]}</dt><dd class="tier${n}">${esc(t(`Result.${n}`))}</dd>`).join('');
  const options = [`<option value="">${esc(t('Skill'))}</option>`]
    .concat(skills.map((s) => `<option value="${esc(s.value)}"${s.value === state.skill ? ' selected' : ''}>${esc(t(s.extra ? 'WithSkillExtra' : 'WithSkill', { skill: s.label, extra: s.extra }))}</option>`))
    .join('');
  const net = Number(state.net) || 0;
  return `<div class="cs-test-panel${state.odds && fig.odds ? ' cs-odds-on' : ''}" role="dialog" aria-label="${esc(fig.name)}" data-cs-test="${esc(fig.key)}" data-cs-net="${esc(net)}"${data}>`
    + `<div class="cs-tp-head"><span class="cs-tp-title">${esc(fig.name)}</span>`
    + `<button type="button" class="cs-tp-close" data-action="csTestClose" aria-label="${esc(t('Close'))}"><i class="fa-solid fa-xmark" inert></i></button></div>`
    + `<dl class="power-roll-display">${tiers}</dl>`
    + `<div class="cs-ab-bar">`
    + (skills.length ? `<select class="cs-tp-skill" aria-label="${esc(t('Skill'))}">${options}</select>` : '')
    + (fig.odds ? `<button type="button" class="cs-ab-quiet" data-action="csTestOdds" aria-expanded="${state.odds ? 'true' : 'false'}"><i class="fa-solid fa-angle-right" inert></i> ${esc(a('Odds'))}</button>`
      + `<span class="cs-ab-slot"><span class="cs-ab-nudge" role="group" aria-label="${esc(a('EdgeOrBane'))}">`
      + `<button type="button" data-action="csTestNudge" data-step="-1" aria-label="${esc(a('TowardBane'))}">‹</button>`
      + `<output data-cs-net-label>${esc(a(`Net.${net}`))}</output>`
      + `<button type="button" data-action="csTestNudge" data-step="1" aria-label="${esc(a('TowardEdge'))}">›</button></span></span>` : '')
    + `<span class="cs-ab-gap"></span>`
    + `<button type="button" class="cs-ab-go" data-action="csTestRoll">◆ <span data-cs-roll-label>${esc(fig.odds ? fig.label : a('Roll'))}</span></button>`
    + `</div></div>`;
}
