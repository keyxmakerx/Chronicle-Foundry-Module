/**
 * Chronicle Sync - the panels of a player's own screen
 *
 * My hero, abilities, the party, rules, the calendar and the dice, each drawn
 * here, and the Satchel's own parts (notebook, quests, stash, crafting, cut
 * scenes, trackers) drawn by the Satchel's code rather than a copy of it.
 *
 * A player reads another hero's Stamina only when Foundry already lets them
 * open that hero (Observer or more); otherwise the face and name are all
 * that is drawn, as on the turn ribbon.
 */

import { escapeHtml as esc } from './_escape-html.mjs';
import { log } from './logger.mjs';
import { getSetting } from './settings.mjs';
import { staminaBar } from './_fight-view.mjs';
import { circleHtml, circleLabel } from './_fight-effects.mjs';
import { circlesFor, unitsOf } from './fight-tab.mjs';
import { isPractice } from './_fight-practice.mjs';
import { FLAG_SCOPE } from './constants.mjs';
import { spendForSurges } from './turn-ribbon.mjs';
import { mountSatchelTab } from './satchel.mjs';
import { craftingAvailable } from './crafting-relay.mjs';
import { stashesAvailable } from './stash-client.mjs';
import { CHANGED_HOOK as SCENES_HOOK, cutscenesAvailable, rememberedShowings } from './cutscenes.mjs';
import { notebookAvailable, openCalendarWindow } from './player-notebook.mjs';
import { showCutscenesTab } from './_satchel.mjs';
import { LETTERS_HOOK, myLetters } from './letters.mjs';
import { calendarView } from './calendar-bar.mjs';
import { formatDate, formatTime } from './_calendar-view-model.mjs';
import { mountDiceMat } from './dice-mat.mjs';
import { isShopJournal } from './_shop-journal.mjs';
import { framePanel } from './screen-frame.mjs';
import { openShopFromJournal } from './shop-room-window.mjs';
import { WORKED_OUT_HOOK, watchWorkedOut, workedOut } from './worked-out-relay.mjs';
import { countLines } from './_worked-out-relay.mjs';
import { shortOf } from './_rule-cards.mjs';
import { abilityButton, once, resourceOf, useAbility } from './screen-player-turn.mjs';
import { abilityList, findRules, winded } from './_screen-player.mjs';

const t = (key, data) => (data
  ? game.i18n.format(`CHRONICLE.Table.Player.${key}`, data)
  : game.i18n.localize(`CHRONICLE.Table.Player.${key}`));
const fxT = (key, data) => (data
  ? game.i18n.format(`CHRONICLE.Fight.Effects.${key}`, data)
  : game.i18n.localize(`CHRONICLE.Fight.Effects.${key}`));

const ACTOR_HOOKS = ['updateActor', 'createActiveEffect', 'updateActiveEffect', 'deleteActiveEffect'];
const word = (act, label, more = '') => `<button type="button" class="cs-sp-word" data-sp="${act}"${more}>${esc(label)}</button>`;

/**
 * Keep a drawn panel current: `html` is drawn into `el`, drawn again on each
 * hook, and `press` runs for a press on anything marked data-sp.
 * @returns {() => void} the tidy-up
 */
function live(el, { cls = '', html, hooks = [], press = null }) {
  const root = document.createElement('div');
  root.className = `cs-sp ${cls}`.trim();
  el.append(root);
  const draw = () => {
    try { root.innerHTML = html(); } catch (err) { log.warn('A panel of the player screen could not be drawn', err); }
  };
  const later = foundry.utils.debounce(() => { if (root.isConnected) draw(); }, 50);
  const ids = hooks.map((h) => [h, Hooks.on(h, later)]);
  const onClick = (ev) => {
    const b = ev.target.closest('[data-sp]');
    if (!b || !root.contains(b)) return;
    Promise.resolve().then(() => press?.(b, ev, draw)).catch((err) => {
      log.warn('A press on the player screen failed', err);
      ui.notifications?.error(game.i18n.localize('CHRONICLE.Fight.Failed'));
    });
  };
  root.addEventListener('click', onClick);
  draw();
  return () => {
    for (const [h, id] of ids) Hooks.off(h, id);
    root.remove();
  };
}

// ---- Heroes ------------------------------------------------------------------------

const stamina = (actor) => {
  const s = actor?.system?.stamina;
  return s && Number.isFinite(Number(s.max)) ? { value: Number(s.value) || 0, max: Number(s.max) } : null;
};

function effectsHtml(actor, combat) {
  const all = circlesFor(actor, combat ?? null) ?? [];
  return all.length ? `<span class="cs-sp-fx">${all.map((c) => `<span class="cs-sp-fxn">${circleHtml(c, 1, { label: circleLabel(c, fxT) })}<span>${esc(c.name ?? '')}</span></span>`).join('')}</span>` : '';
}

function personHtml(actor, { combat = null } = {}) {
  const st = actor.testUserPermission(game.user, 'OBSERVER') ? stamina(actor) : null;
  return `<div class="cs-sp-person"><img src="${esc(actor.img)}" alt=""><span class="n"><b>${esc(actor.name)}</b>${st && winded(st) ? `<em>${esc(t('Winded'))}</em>` : ''}</span>`
    + (st ? `<span class="hp${winded(st) ? ' is-low' : ''}">${esc(st.value)}/${esc(st.max)}</span>${staminaBar(st.value, st.max)}` : '')
    + `${effectsHtml(actor, combat)}</div>`;
}

/** The hero's counts, as [number, word] pairs. */
function counts(actor) {
  const res = resourceOf(actor);
  const h = actor.system?.hero;
  const rec = actor.system?.recoveries;
  return [
    res && [res.value, res.label], h?.surges != null && [h.surges, t(Number(h.surges) === 1 ? 'Surge' : 'Surges')],
    rec && [`${rec.value}/${rec.max}`, t('Recoveries')], h?.victories != null && [h.victories, t('Victories')],
  ].filter(Boolean);
}

const countsHtml = (actor) => `<div class="cs-sp-nums">${counts(actor).map(([n, w]) => `<span><b>${esc(n)}</b>${esc(w)}</span>`).join('')}</div>`;

function heroWords(actor) {
  const rec = Number(actor.system?.recoveries?.value) || 0;
  const tokens = Number(game.actors?.heroTokens?.value) || 0;
  return `<div class="cs-sp-words">${word('recovery', t('SpendRecovery'), rec > 0 ? '' : ' disabled')}`
    + `${word('token', t('SpendToken'), tokens > 0 ? '' : ' disabled')}${word('sheet', t('OpenSheet'))}</div>`;
}

async function heroPress(b, actor) {
  if (b.dataset.sp === 'recovery') await once(`recovery:${actor.id}`, () => actor.system.spendRecovery?.());
  else if (b.dataset.sp === 'token') await once(`token:${actor.id}`, () => spendForSurges(actor));
  else if (b.dataset.sp === 'sheet') actor.sheet?.render({ force: true });
}

/** The party's heroes other than this one: each player's own character, then any other hero in the fight. */
function party(ctx) {
  const seen = new Set([ctx.actor?.id]);
  const out = [];
  const add = (a) => {
    if (a?.type !== 'hero' || seen.has(a.id)) return;
    seen.add(a.id);
    out.push(a);
  };
  for (const u of game.users ?? []) if (!u.isGM) add(u.character);
  const fight = ctx.combat && !isPractice(ctx.combat, FLAG_SCOPE) ? unitsOf(ctx.combat) : [];
  for (const u of fight) if (u.side === 'heroes') for (const m of u.members) if (!m.hidden) add(m.actor);
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

const mePanel = {
  id: 'me', who: 'player', name: 'CHRONICLE.Table.Player.Me', icon: 'fa-solid fa-user', width: 320, full: 'left', hooks: ACTOR_HOOKS,
  has: (ctx) => ctx.actor?.type === 'hero',
  chip(ctx) {
    const st = stamina(ctx.actor);
    const res = resourceOf(ctx.actor);
    return `<img src="${esc(ctx.actor.img)}" alt="">${st ? `<span><b class="${winded(st) ? 'is-low' : ''}">${esc(st.value)}</b>/${esc(st.max)}</span>` : ''}`
      + (res ? `<span>${esc(res.label)} <b>${esc(res.value)}</b></span>` : '');
  },
  line(ctx) {
    const st = stamina(ctx.actor);
    const res = resourceOf(ctx.actor);
    return [st && `${st.value}/${st.max}`, res && `${res.label} ${res.value}`].filter(Boolean).join(', ');
  },
  mount: (el, ctx) => live(el, {
    cls: 'cs-sp-me', hooks: ACTOR_HOOKS, press: (b) => heroPress(b, ctx.actor),
    html: () => personHtml(ctx.actor, { combat: ctx.combat }) + countsHtml(ctx.actor) + heroWords(ctx.actor),
  }),
};

const partyPanel = {
  id: 'party', who: 'player', name: 'CHRONICLE.Table.Player.Party', icon: 'fa-solid fa-users', width: 320, full: 'right', hooks: ACTOR_HOOKS,
  has: (ctx) => party(ctx).length > 0,
  chip: (ctx) => `<span class="cs-sp-faces">${party(ctx).slice(0, 5).map((a) => `<img src="${esc(a.img)}" alt="${esc(a.name)}">`).join('')}</span>`,
  line(ctx) {
    const low = party(ctx).filter((a) => a.testUserPermission(game.user, 'OBSERVER') && winded(stamina(a)));
    return low.length ? t('AreWinded', { names: low.map((a) => a.name).join(', ') }) : '';
  },
  mount: (el, ctx) => live(el, {
    cls: 'cs-sp-party', hooks: ACTOR_HOOKS,
    html: () => party(ctx).map((a) => personHtml(a, { combat: ctx.combat })).join(''),
  }),
};

const abilityPanel = {
  id: 'abil', who: 'player', name: 'CHRONICLE.Table.Player.Abilities', icon: 'fa-solid fa-burst', width: 340, full: 'left',
  hooks: ['updateActor', 'createItem', 'updateItem', 'deleteItem'],
  has: (ctx) => [...(ctx.actor?.items ?? [])].some((i) => i.type === 'ability'),
  chip: () => `<span>${esc(t('Abilities'))}</span>`,
  line: (ctx) => abilityList([...(ctx.actor?.items ?? [])])[0]?.name ?? '',
  mount(el, ctx) {
    const kind = (type) => {
      const label = globalThis.ds?.CONFIG?.abilities?.types?.[type]?.label;
      return label ? game.i18n.localize(label) : '';
    };
    return live(el, {
      cls: 'cs-sp-abils', hooks: abilityPanel.hooks,
      html: () => {
        const res = resourceOf(ctx.actor);
        return abilityList([...ctx.actor.items], res).map((x) => `<div class="cs-sp-abrow">${abilityButton(x, res?.label)}<span class="cs-sp-mut">${esc(kind(x.type))}</span></div>`).join('');
      },
      press: (b, ev) => (b.dataset.sp === 'use' ? useAbility(ctx.actor, b.dataset.id, ev) : null),
    });
  },
};

// ---- Rules, the calendar and dice ----------------------------------------------------

function glossary() {
  const g = getSetting('rulesGlossary');
  return Array.isArray(g) ? g : [];
}

const rulesPanel = {
  id: 'rules', who: 'player', name: 'CHRONICLE.Table.Player.Rules', icon: 'fa-solid fa-book-open', width: 340, full: 'right', hooks: [],
  has: () => glossary().length > 0 || notebookAvailable(),
  chip: () => `<span>${esc(t('Rules'))}</span>`,
  line: (ctx) => findRules(glossary(), '', [...(ctx.actor?.statuses ?? [])]).map((e) => e.name).join(', '),
  mount(el, ctx) {
    // No rules sent to this world yet: Chronicle's own card has them.
    if (!glossary().length) return framePanel('rules', rulesPanel.icon, { who: 'player' }).mount(el);
    const root = document.createElement('div');
    root.className = 'cs-sp cs-sp-rules';
    const box = document.createElement('input');
    box.type = 'search';
    box.placeholder = t('FindRule');
    box.setAttribute('aria-label', t('FindRule'));
    const list = document.createElement('div');
    list.setAttribute('aria-live', 'polite');
    root.append(box, list);
    el.append(root);
    const draw = () => {
      const found = findRules(glossary(), box.value, [...(ctx.actor?.statuses ?? [])]);
      list.innerHTML = found.map((e) => {
        const short = shortOf(e);
        const full = String(e.description || '').trim();
        return full && full !== short
          ? `<details><summary><b>${esc(e.name)}</b><span>${esc(short)}</span></summary>${full.split(/\n\s*\n/).map((p) => `<p>${esc(p.trim())}</p>`).join('')}</details>`
          : `<div class="cs-sp-rule"><b>${esc(e.name)}</b><span>${esc(short)}</span></div>`;
      }).join('') || (box.value.trim() ? `<p class="cs-sp-mut">${esc(t('NoRule'))}</p>` : '');
    };
    box.addEventListener('input', draw);
    const later = foundry.utils.debounce(draw, 50);
    const ids = ['createActiveEffect', 'deleteActiveEffect'].map((h) => [h, Hooks.on(h, later)]);
    draw();
    return () => {
      for (const [h, id] of ids) Hooks.off(h, id);
      root.remove();
    };
  },
};

const DATE_HOOKS = ['updateSetting'];
const calendarPanel = {
  id: 'world', who: 'player', name: 'CHRONICLE.Table.Player.Calendar', icon: 'fa-solid fa-calendar-day', width: 320, full: 'right', hooks: DATE_HOOKS,
  has: () => !!calendarView(),
  chip: () => { const v = calendarView(); return v ? `<span><b>${esc(formatTime(v.calendar, v.date))}</b> ${esc(formatDate(v.calendar, v.date))}</span>` : ''; },
  line: () => { const v = calendarView(); return v ? `${formatDate(v.calendar, v.date)}, ${formatTime(v.calendar, v.date)}` : ''; },
  mount: (el) => live(el, {
    cls: 'cs-sp-cal', hooks: DATE_HOOKS, press: () => openCalendarWindow(),
    html: () => {
      const v = calendarView();
      if (!v) return `<p class="cs-sp-mut">${esc(t('NoCalendar'))}</p>`;
      return `<div class="cs-sp-big">${esc(formatDate(v.calendar, v.date))}, ${esc(formatTime(v.calendar, v.date))}</div>`
        + (v.weather?.label ? `<div class="cs-sp-mut">${esc(v.weather.label)}</div>` : '')
        + (notebookAvailable() ? `<div class="cs-sp-words">${word('calendar', t('OpenCalendar'))}</div>` : '');
    },
  }),
};

const CHARACTERISTICS = ['might', 'agility', 'reason', 'intuition', 'presence'];

/** The dice mat with the hero's characteristic tests beside it, for players and the Director alike. */
export const dicePanel = {
  id: 'dice', who: 'both', name: 'CHRONICLE.Table.Player.Dice', icon: 'fa-solid fa-dice-d20', width: 600, full: 'left', hooks: [],
  has: () => true,
  chip: () => `<span>${esc(t('Dice'))}</span>`,
  line: () => '',
  mount(el, ctx) {
    const root = document.createElement('div');
    root.className = 'cs-sp cs-sp-dice';
    el.append(root);
    const row = document.createElement('div');
    row.className = 'cs-sp-words cs-sp-tests';
    root.append(row);
    /** This person's hero, else whoever's token they have selected, as the Director does. */
    const who = () => [ctx.actor, game.user.character, canvas?.tokens?.controlled?.[0]?.actor].find((a) => a?.system?.characteristics) ?? null;
    const draw = () => {
      const actor = who();
      row.hidden = !actor;
      row.innerHTML = !actor ? '' : (actor === ctx.actor ? '' : `<b>${esc(actor.name)}</b>`) + CHARACTERISTICS.filter((k) => actor.system.characteristics[k]).map((k) => {
        const v = Number(actor.system.characteristics[k].value) || 0;
        const name = game.i18n.localize(globalThis.ds?.CONFIG?.characteristics?.[k]?.label ?? k);
        return word('test', `${name} ${v < 0 ? `\u2212${Math.abs(v)}` : `+${v}`}`, ` data-k="${k}"`);
      }).join('');
    };
    row.addEventListener('click', (ev) => {
      const b = ev.target.closest('[data-k]');
      const actor = who();
      if (b && actor) once(`test:${actor.id}`, () => actor.system.rollCharacteristic?.(b.dataset.k)).catch((err) => log.warn('A test from the dice panel failed', err));
    });
    const later = foundry.utils.debounce(draw, 50);
    const ids = ['controlToken', 'updateActor'].map((h) => [h, Hooks.on(h, later)]);
    draw();
    const mat = mountDiceMat(root);
    return () => {
      for (const [h, id] of ids) Hooks.off(h, id);
      mat.destroy();
      root.remove();
    };
  },
};

// ---- Shops ----------------------------------------------------------------------------

/** The shops this player can walk into: the journals whose own door would open for them. */
function shops() {
  return (game.journal?.contents ?? [...(game.journal ?? [])])
    .filter((j) => isShopJournal(j, FLAG_SCOPE) && j.testUserPermission(game.user, 'OBSERVER') && !j.testUserPermission(game.user, 'OWNER'))
    .sort((a, b) => a.name.localeCompare(b.name));
}

const SHOP_HOOKS = ['createJournalEntry', 'updateJournalEntry', 'deleteJournalEntry'];
const shopsPanel = {
  id: 'shops', who: 'player', name: 'CHRONICLE.Table.Player.Shops', icon: 'fa-solid fa-store', width: 360, full: 'right', hooks: SHOP_HOOKS,
  has: () => shops().length > 0,
  chip: () => `<span>${esc(t('Shops'))}</span>`,
  line: () => shops().map((j) => j.name).join(', '),
  mount: (el) => live(el, {
    cls: 'cs-sp-shops', hooks: SHOP_HOOKS,
    html: () => shops().map((j) => `<div class="cs-sp-row"><span>${esc(j.name)}</span>${word('shop', t('GoIn'), ` data-id="${esc(j.getFlag(FLAG_SCOPE, 'entityId'))}" aria-label="${esc(t('GoInTo', { shop: j.name }))}"`)}</div>`).join(''),
    press: (b) => {
      const j = shops().find((x) => x.getFlag(FLAG_SCOPE, 'entityId') === b.dataset.id);
      return j ? once(`shop:${b.dataset.id}`, () => openShopFromJournal(b.dataset.id, j.name, { enter: true })) : null;
    },
  }),
};

// ---- Mysteries ------------------------------------------------------------------------

const workedOutLine = () => {
  const n = countLines(workedOut());
  return n ? t(n === 1 ? 'WorkedOutOne' : 'WorkedOut', { n }) : '';
};

/** Only the lines the Director has shown, and no count of what is still hidden. */
const mysteriesPanel = {
  id: 'mysteries', who: 'player', name: 'CHRONICLE.Table.Player.Mysteries', icon: 'fa-solid fa-magnifying-glass', width: 380, full: 'right', hooks: [WORKED_OUT_HOOK],
  has: () => workedOut().length > 0,
  chip: () => `<span>${esc(workedOutLine())}</span>`,
  line: workedOutLine,
  mount(el) {
    const stop = watchWorkedOut();
    const off = live(el, {
      cls: 'cs-sp-myst', hooks: [WORKED_OUT_HOOK],
      html: () => workedOut().map((g) => `<section>${g.heading ? `<h4>${esc(g.heading)}</h4>` : ''}${g.lines.map((l) => `<p>${esc(l.body)}${l.page ? `<span class="cs-sp-mut">${esc(t('FromPage', { page: l.page }))}</span>` : ''}</p>`).join('')}</section>`).join('')
        || `<p class="cs-sp-mut">${esc(t('NothingWorkedOut'))}</p>`,
    });
    return () => { stop(); off(); };
  },
};

// ---- The Satchel's parts ---------------------------------------------------------------

/** A panel drawn by the Satchel's own tab. */
function satchelPanel(id, tab, icon, { width = 480, full = 'right', tall = false, has, hooks = [] }) {
  const key = `CHRONICLE.Satchel.Tab.${tab}`;
  return {
    id, who: 'player', name: key, icon, width, full, tall, hooks, has,
    chip: () => `<span>${esc(game.i18n.localize(key))}</span>`,
    line: () => '',
    mount(el, ctx) {
      const part = mountSatchelTab(tab, el, { actor: ctx.actor ?? null });
      return () => part.destroy();
    },
  };
}

export const panels = [
  mePanel,
  abilityPanel,
  partyPanel,
  satchelPanel('quest', 'quests', 'fa-solid fa-thumbtack', { width: 620, has: notebookAvailable }),
  // The notebook is a whole Chronicle page, so it asks for more room.
  satchelPanel('notes', 'notebook', 'fa-solid fa-book', { width: 700, tall: true, has: notebookAvailable }),
  satchelPanel('stash', 'stash', 'fa-solid fa-box-open', { width: 560, has: () => stashesAvailable() }),
  satchelPanel('letters', 'letters', 'fa-solid fa-envelope', { width: 480, hooks: [LETTERS_HOOK], has: () => myLetters().length > 0 }),
  satchelPanel('craft', 'crafting', 'fa-solid fa-flask', { width: 560, has: () => craftingAvailable() }),
  shopsPanel,
  mysteriesPanel,
  satchelPanel('trk', 'trackers', 'fa-solid fa-gauge', { width: 360, has: notebookAvailable }),
  rulesPanel,
  satchelPanel('cuts', 'cutscenes', 'fa-solid fa-film', {
    width: 420, hooks: [SCENES_HOOK], has: () => showCutscenesTab({ available: cutscenesAvailable(), remembered: rememberedShowings().length }),
  }),
  calendarPanel,
  framePanel('tonight', 'fa-scroll', { who: 'player' }),
];

/**
 * The front of a player's full screen: their hero large, with the party
 * standing behind.
 * @param {HTMLElement} el
 * @param {object} ctx
 * @returns {() => void}
 */
export function mountPlayerFront(el, ctx) {
  return live(el, {
    cls: 'cs-sp-front', hooks: ACTOR_HOOKS, press: (b) => heroPress(b, ctx.actor),
    html: () => {
      const a = ctx.actor;
      if (!a) return `<p class="cs-sp-mut">${esc(t('NoHero'))}</p>`;
      const st = stamina(a);
      const others = party(ctx);
      return `<div class="cs-sp-hero"><img class="cs-sp-pic" src="${esc(a.img)}" alt=""><div><h2>${esc(a.name)}</h2>`
        + (st ? `<div class="cs-sp-st"><b class="${winded(st) ? 'is-low' : ''}">${esc(st.value)}</b> ${esc(t(winded(st) ? 'OfMaxWinded' : 'OfMax', { max: st.max }))}</div>${staminaBar(st.value, st.max)}` : '')
        + `${effectsHtml(a, ctx.combat)}${a.type === 'hero' ? countsHtml(a) + heroWords(a) : ''}</div></div>`
        + (others.length ? `<div class="cs-sp-behind">${others.map((o) => {
          const s = o.testUserPermission(game.user, 'OBSERVER') ? stamina(o) : null;
          return `<figure><img src="${esc(o.img)}" alt=""><figcaption>${esc(o.name)}</figcaption>${s ? staminaBar(s.value, s.max) : ''}</figure>`;
        }).join('')}</div>` : '');
    },
  });
}
