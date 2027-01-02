/**
 * Chronicle Sync - the Director's panels on the one screen
 *
 * Everything the Director's bar, side and full screen can hold. What acts on
 * this Foundry world (encounters, the scene's cast, tables, trackers, what is
 * waiting) uses the same panes as Table tools; the party, whoever is hurt,
 * the world and the rules are drawn here from what this world already knows;
 * reveals, notes, adventures, the world turn and mysteries are Chronicle's
 * own DM Screen on that card, so they never fall behind the site. A panel is
 * mounted once per opening and takes its listeners with it.
 */

import { CastPane } from './dm-cast.mjs';
import { PartyPane } from './dm-party.mjs';
import { TablesPane } from './dm-tables.mjs';
import { TrackersPane } from './dm-trackers.mjs';
import { WaitingPane } from './dm-waiting.mjs';
import { sceneCast } from './npc-presence.mjs';
import { CALENDAR_HOOK, calendarView, stepCalendar } from './calendar-bar.mjs';
import { formatTime, monthName } from './_calendar-view-model.mjs';
import { adjustPool, circlesFor, endFight, fightTabOn, heroSheet, mountFightSetup } from './fight-tab.mjs';
import { hostTurnOrder, renderTurnRibbon, screenFight, turnOrder, turnStripHtml } from './turn-ribbon.mjs';
import { FrameHost, chronicle, connect, notebookAvailable, openCalendarWindow, storedGrant } from './player-notebook.mjs';
import { openScreenWindow } from './chronicle-screen.mjs';
import { mountQuestBoard } from './satchel.mjs';
import { openRespite } from './respite.mjs';
import { askRollPanel } from './screen-player.mjs';
import { ASKS_HOOK, getHomebrewAsks } from './homebrew-asks.mjs';
import { TRACKERS_CHANGED_HOOK } from './trackers-relay.mjs';
import { RIBBON_HOOK, getPins } from './tracker-ribbon-pins.mjs';
import { loadBoard } from './trackers-store.mjs';
import { chipModel, selectChips } from './_tracker-ribbon.mjs';
import { ringSvg } from './_tracker-view.mjs';
import { shortOf } from './_rule-cards.mjs';
import { isHurt, mostHurt } from './_screen-shell.mjs';
import { counter, figures, findRules, muted, person, plainRule, rule, word, words } from './_screen-parts.mjs';
import { getSetting, setSetting } from './settings.mjs';
import { escapeHtml as esc } from './_escape-html.mjs';
import { nightPanel } from './screen-night.mjs';

const ACTOR_HOOKS = ['updateActor', 'createActiveEffect', 'updateActiveEffect', 'deleteActiveEffect', 'updateUser', 'canvasReady'];
const FIGHT_HOOKS = ['createCombat', 'updateCombat', 'deleteCombat', 'createCombatant', 'deleteCombatant', 'updateCombatant', 'updateSetting'];
const REFETCH_MS = 300;
/** Fired once this person's Chronicle screen may be shown. */
const CONNECTED = 'chronicleScreenConnected';

const t = (key, data) => (data ? game.i18n.format(`CHRONICLE.Table.Screen.${key}`, data) : game.i18n.localize(`CHRONICLE.Table.Screen.${key}`));

// ---- Who is at the table --------------------------------------------------------

/** An actor's Stamina, or whatever its system calls it: {value, max} or null. */
export function healthOf(actor) {
  const s = actor?.system ?? {};
  const h = s.stamina ?? s.attributes?.hp ?? s.hp ?? s.resources?.hitPoints;
  const max = Number(h?.max);
  return Number.isFinite(max) && max > 0 ? { value: Number(h.value) || 0, max } : null;
}

/** The party: the players' own heroes, or every player-owned one when none is chosen. */
export function partyActors() {
  const users = game.users?.contents ?? [];
  const chosen = users.filter((u) => !u.isGM && u.character).map((u) => u.character);
  const list = chosen.length ? chosen
    : (game.actors?.contents ?? []).filter((a) => a.hasPlayerOwner && ['hero', 'character', 'pc'].includes(a.type));
  return [...new Set(list)].sort((a, b) => a.name.localeCompare(b.name));
}

/** What is on an actor now, by name. */
function conditionsOf(actor) {
  return circlesFor(actor, screenFight()).map((c) => c.name).filter(Boolean);
}

/** An actor as a person row, with their own resource at the right. */
export function personOf(actor, { press = true } = {}) {
  const stamina = healthOf(actor);
  const sheet = heroSheet(actor);
  const on = conditionsOf(actor);
  return {
    id: actor.id, name: actor.name, img: actor.img || 'icons/svg/mystery-man.svg', stamina, press,
    tag: on.length ? on.join(', ') : (isHurt(stamina) && game.system?.id === 'draw-steel' ? t('Winded') : ''),
    right: sheet ? `${sheet.resLabel} ${sheet.res}` : '',
  };
}

/** The one hurt most: a hero first, else anyone on the Director's side of the scene. */
function hurtNow() {
  return mostHurt(partyActors().map((a) => ({ actor: a, ...personOf(a) })));
}

const glossary = () => { const g = getSetting('rulesGlossary'); return Array.isArray(g) ? g : []; };
const ruleNamed = (name) => glossary().find((e) => e.name.toLowerCase() === String(name).toLowerCase());
const ruleView = (e, open = new Set()) => rule({
  slug: e.slug, name: e.name, short: plainRule(shortOf(e)), full: plainRule(e.description), open: open.has(e.slug),
});

/** Names of what is on anyone in the party or the running fight, each once. */
function inPlay() {
  const combat = screenFight();
  const actors = [...partyActors(), ...(combat?.combatants?.contents ?? []).map((c) => c.actor).filter(Boolean)];
  const names = new Set(actors.flatMap(conditionsOf));
  return [...names].map(ruleNamed).filter(Boolean);
}

// ---- Mounting --------------------------------------------------------------------

/** Draw now and whenever one of `hooks` fires; the answer is the panel's tidy-up. */
function live(hooks, draw) {
  const soon = foundry.utils.debounce(draw, 60);
  const on = hooks.map((h) => [h, Hooks.on(h, soon)]);
  let gone = false;
  const run = () => { if (!gone) draw(); };
  run();
  return () => { gone = true; for (const [h, id] of on) Hooks.off(h, id); };
}

/** One of Table tools' panes, in the markup its styles look for. */
function pane(make) {
  return (el) => {
    el.classList.add('chronicle-dm-screen');
    el.innerHTML = '<div class="dms"><div class="dms-blk"></div></div>';
    const p = make();
    p.mount(el.querySelector('.dms-blk'));
    return () => p.destroy();
  };
}

/** One card of Chronicle's own DM Screen. */
function framePanel(id, icon) {
  return {
    id, who: 'gm', name: `CHRONICLE.Table.Screen.Panel.${id}`, icon, width: 460, hooks: [], tall: true,
    has: () => notebookAvailable(),
    chip: () => `<span>${esc(t(`Panel.${id}`))}</span>`,
    line: () => t('Line.chronicle'),
    mount(el) {
      let host = null;
      const show = () => {
        if (host) return;
        if (!storedGrant(chronicle())) {
          el.innerHTML = muted(t('Connect.why')) + words(word(t('Connect.go'), { connect: '1' }));
          return;
        }
        el.classList.add('scr-frame');
        el.innerHTML = `<div class="chronicle-notes-host"></div>${words(word(t('OwnWindow'), { own: id }))}`;
        host = new FrameHost('screen', el.firstElementChild);
        host.start();
        host.home = id;
        host.openSection(id);
      };
      const click = async (ev) => {
        if (ev.target.closest('[data-own]')) openScreenWindow({ section: id });
        // One Allow connects every card at once.
        else if (ev.target.closest('[data-connect]') && await connect(chronicle())) Hooks.callAll(CONNECTED);
      };
      el.addEventListener('click', click);
      const on = Hooks.on(CONNECTED, show);
      show();
      return () => { Hooks.off(CONNECTED, on); el.removeEventListener('click', click); host?.destroy(); el.classList.remove('scr-frame'); };
    },
  };
}

// ---- The panels ------------------------------------------------------------------

/** "9 Frostfall, 18:10", or its parts. */
export function dateParts() {
  const v = calendarView();
  if (!v) return null;
  return {
    time: formatTime(v.calendar, v.date),
    date: `${v.date.day} ${monthName(v.calendar, v.date.month)}`,
    weather: v.weather?.label || v.season?.name || '',
    canStep: v.gm && !v.readOnly,
  };
}

/** +1 hour, +8 hours and Next day, for whoever runs the calendar. */
export const stepWords = () => (dateParts()?.canStep
  ? words(word(t('World.Hour'), { step: 'hour:1' }), word(t('World.Hours'), { step: 'hour:8' }), word(t('World.Day'), { step: 'day:1' })) : '');

/** A press on one of them. */
export async function onStep(ev) {
  const b = ev.target.closest?.('[data-step]');
  if (!b || b.disabled) return false;
  const [unit, n] = b.dataset.step.split(':');
  b.disabled = true;
  try { await stepCalendar(unit, Number(n)); } finally { b.disabled = false; }
  return true;
}

const world = {
  id: 'world', who: 'gm', name: 'CHRONICLE.Table.Screen.Panel.world', icon: 'fa-sun', width: 300,
  hooks: [CALENDAR_HOOK],
  has: () => !!calendarView(),
  chip: () => { const d = dateParts(); return d ? `<span class="scr-sky"></span><span><b>${esc(d.time)}</b> ${esc(d.date)}</span>` : ''; },
  line: () => { const d = dateParts(); return d ? [`${d.date}, ${d.time}`, d.weather].filter(Boolean).join(', ') : ''; },
  mount(el) {
    const click = (ev) => { if (ev.target.closest('[data-cal]')) openCalendarWindow(); else onStep(ev); };
    el.addEventListener('click', click);
    const off = live(world.hooks, () => {
      const d = dateParts();
      if (!d) { el.innerHTML = muted(t('World.None')); return; }
      const moons = (calendarView()?.moons ?? []).map((m) => `${m.name}: ${m.phase_name}`).join(', ');
      el.innerHTML = `<div class="scr-big">${esc(d.date)}, ${esc(d.time)}</div>${d.weather ? `<div class="scr-mut">${esc(d.weather)}</div>` : ''}`
        + `${moons ? `<div class="scr-mut">${esc(moons)}</div>` : ''}${stepWords()}${notebookAvailable() ? words(word(t('World.Open'), { cal: '1' })) : ''}`;
    });
    return () => { off(); el.removeEventListener('click', click); };
  },
};

const party = {
  id: 'party', who: 'gm', name: 'CHRONICLE.Table.Screen.Panel.party', icon: 'fa-users', width: 320, hooks: ACTOR_HOOKS,
  has: () => partyActors().length > 0,
  chip: () => `<span class="scr-heads">${partyActors().slice(0, 6).map((a) => `<img src="${esc(a.img)}" alt="">`).join('')}</span>`,
  line: () => {
    const on = partyActors().map((a) => [a.name, conditionsOf(a)[0]]).find(([, c]) => c);
    if (on) return t('Line.on', { name: on[0], what: on[1] });
    const h = hurtNow();
    return h ? `${h.name} ${h.stamina.value}/${h.stamina.max}` : t('Line.party', { n: partyActors().length });
  },
  mount(el, ctx) {
    const click = (ev) => {
      const p = ev.target.closest('[data-person]');
      if (p) ctx.open(`person:${p.dataset.person}`);
      else if (ev.target.closest('[data-grow]')) openScreenWindow({ section: 'party' });
      else if (ev.target.closest('[data-respite]')) openRespite();
    };
    el.addEventListener('click', click);
    const off = live([...ACTOR_HOOKS, ...FIGHT_HOOKS], () => {
      el.innerHTML = partyActors().map((a) => person(personOf(a))).join('')
        + (!screenFight() && notebookAvailable() ? words(word(t('Party.Grow'), { grow: '1' }), word(t('Party.Respite'), { respite: '1' })) : '');
    });
    return () => { off(); el.removeEventListener('click', click); };
  },
};

const hurt = {
  id: 'hurt', who: 'gm', name: 'CHRONICLE.Table.Screen.Panel.hurt', icon: 'fa-heart-crack', width: 320, hooks: ACTOR_HOOKS, barOnly: true,
  has: () => true,
  chip: () => { const h = hurtNow(); return h ? `<img src="${esc(h.img)}" alt=""><span>${esc(h.name)} <b class="is-low">${esc(h.stamina.value)}/${esc(h.stamina.max)}</b></span>` : `<span>${esc(t('Hurt.None'))}</span>`; },
  line: () => { const h = hurtNow(); return h ? `${h.name} ${h.stamina.value}/${h.stamina.max}` : t('Hurt.None'); },
  mount(el, ctx) {
    const h = hurtNow();
    if (!h) { el.innerHTML = muted(t('Hurt.None')); return undefined; }
    return personPanel(h.actor.id).mount(el, ctx);
  },
};

/** One creature: their figures, what is on them with its rule, their sheet and where they stand. */
export function personPanel(actorId) {
  const actor = () => game.actors?.get(actorId);
  return {
    id: `person:${actorId}`, who: 'gm', title: () => actor()?.name ?? '', width: 320, hooks: [],
    has: () => !!actor(),
    chip: () => '', line: () => '',
    mount(el) {
      const open = new Set();
      const draw = () => {
        const a = actor();
        if (!a) { el.innerHTML = ''; return; }
        const s = heroSheet(a);
        const rules = conditionsOf(a).map(ruleNamed).filter(Boolean);
        el.innerHTML = person(personOf(a, { press: false }))
          + (s ? figures([[s.res, s.resLabel], [s.surges, t('Person.Surges')], [`${s.rec}/${s.recMax}`, t('Person.Recoveries')], [s.vic, t('Person.Victories')]]) : '')
          + rules.map((e) => ruleView(e, open)).join('')
          + words(word(t('Person.Sheet'), { do: 'sheet' }), tokenOf(a) ? word(t('Person.Find'), { do: 'find' }) : '');
      };
      const click = (ev) => {
        const b = ev.target.closest('[data-do]');
        if (b?.dataset.do === 'sheet') actor()?.sheet?.render({ force: true });
        else if (b) findToken(tokenOf(actor()));
        else if (unfold(ev, open)) draw();
      };
      el.addEventListener('click', click);
      const off = live([...ACTOR_HOOKS, 'updateCombat'], draw);
      return () => { off(); el.removeEventListener('click', click); };
    },
  };
}

const tokenOf = (actor) => canvas?.tokens?.placeables?.find((k) => k.document?.actorId === actor?.id) ?? null;

function findToken(token) {
  if (!token) return;
  token.control?.({ releaseOthers: true });
  canvas.animatePan?.({ x: token.center.x, y: token.center.y, duration: 500 });
}

function unfold(ev, open) {
  const r = ev.target.closest('[data-rule]');
  if (!r) return false;
  if (open.has(r.dataset.rule)) open.delete(r.dataset.rule); else open.add(r.dataset.rule);
  return true;
}

/** Hero tokens and Malice, the Director's to change. */
function pools(model) {
  const { v } = model;
  const pm = (pool, less, more) => ({ less: { pool, d: -1, label: t(`Fight.${less}`) }, more: { pool, d: 1, label: t(`Fight.${more}`) } });
  return (v.tokens != null ? counter(t('Fight.Tokens'), v.tokens, pm('tokens', 'TokenLess', 'TokenMore')) : '')
    + (v.malice != null ? counter(t('Fight.Malice'), v.malice, pm('malice', 'MaliceLess', 'MaliceMore')) : '');
}

export const fightPanel = (getApi) => ({
  id: 'fight', who: 'both', name: 'CHRONICLE.Table.Screen.Panel.fight', icon: 'fa-swords', width: 340, hooks: FIGHT_HOOKS,
  // A player has nothing to set up, so theirs is there only while a fight runs.
  has: () => game.user.isGM || !!turnOrder(),
  chip: () => { const m = turnOrder(); return `<i class="fa-solid fa-khanda" aria-hidden="true"></i><span>${m ? t('Fight.Round', { n: `<b>${esc(m.v.round)}</b>` }) : esc(t('Panel.fight'))}</span>`; },
  line: () => { const m = turnOrder(); return m ? `${t('Fight.Round', { n: m.v.round })}, ${m.pick}` : t(game.combats?.active ? 'Line.fightReady' : 'Line.fight'); },
  mount(el, ctx) {
    let setup = null;
    let hosted = false;
    const close = () => {
      setup?.destroy(); setup = null;
      if (hosted) hostTurnOrder(null);
      hosted = false;
    };
    // The bar and the full screen show the faces themselves.
    const faces = ctx.size === 'side' || ctx.size === 'loose';
    const draw = () => {
      const model = turnOrder();
      if (model) {
        if (!el.querySelector('[data-live]')) {
          close();
          el.innerHTML = `<div data-live>${faces ? '<div class="scr-turns is-wrap" data-strip></div><div class="scr-drops" data-drop></div>' : ''}${game.user.isGM ? `<div data-pools></div>${words(word(t('Fight.End'), { end: '1' }, 'is-off'))}` : ''}</div>`;
          if (faces) { hosted = true; hostTurnOrder({ strip: el.querySelector('[data-strip]'), drop: el.querySelector('[data-drop]') }); }
        }
        const box = el.querySelector('[data-pools]');
        if (box) box.innerHTML = pools(model);
        return;
      }
      if (!game.user.isGM) { close(); el.innerHTML = ''; return; }
      if (fightTabOn()) {
        if (setup) { setup.draw(); return; }
        close();
        el.innerHTML = '<div class="scr-setup"></div>';
        setup = mountFightSetup(el.firstElementChild, getApi);
        return;
      }
      close();
      // Without Chronicle's Combat tab, Foundry's own tracker runs the fight.
      el.innerHTML = game.system?.id === 'draw-steel'
        ? `<p>${esc(t('Fight.Off'))}</p>${words(word(t('Fight.TurnOn'), { turnon: '1' }))}` : muted(t('Fight.Foundry'));
    };
    const click = async (ev) => {
      const b = ev.target.closest('[data-pool], [data-end], [data-turnon]');
      if (!b) return;
      if (b.dataset.pool) await adjustPool(b.dataset.pool, Number(b.dataset.d));
      else if (b.dataset.end) { const c = screenFight(); if (c) await endFight(c); }
      else { await setSetting('fightTab', true); foundry.applications.settings?.SettingsConfig?.reloadConfirm?.({ world: true }); }
    };
    el.addEventListener('click', click);
    const off = live(FIGHT_HOOKS, draw);
    return () => { off(); close(); el.removeEventListener('click', click); if (faces) renderTurnRibbon(); };
  },
});

/** Whoever is acting, on the full screen: who they are and what is on them. */
export const actingPanel = {
  id: 'acting', who: 'both', name: 'CHRONICLE.Table.Screen.Panel.acting', icon: 'fa-hourglass', width: 320, hooks: FIGHT_HOOKS, fullOnly: true,
  has: () => !!turnOrder(),
  chip: () => '', line: () => '',
  mount(el) {
    const open = new Set();
    const who = () => {
      const m = turnOrder();
      const face = m?.faces.find((f) => f.when === 'now') ?? m?.faces.find((f) => f.when === 'next');
      return { m, face, actor: face?.name && face.img ? m.units.find((u) => u.id === face.id)?.lead?.actor ?? null : null };
    };
    const draw = () => {
      const { m, face, actor } = who();
      if (!m) { el.innerHTML = ''; return; }
      if (!face) { el.innerHTML = muted(m.pick); return; }
      const mine = actor?.testUserPermission?.(game.user, 'OWNER');
      const p = actor ? personOf(actor, { press: false }) : { id: '', name: face.name, img: 'icons/svg/mystery-man.svg' };
      el.innerHTML = person(mine ? { ...p, name: face.name } : { ...p, name: face.name, stamina: null, right: '' })
        + (actor ? conditionsOf(actor).map(ruleNamed).filter(Boolean).map((e) => ruleView(e, open)).join('') : '')
        + (mine ? words(word(t('Person.Sheet'), { do: 'sheet' }), tokenOf(actor) ? word(t('Person.Find'), { do: 'find' }) : '') : '');
    };
    const click = (ev) => {
      const b = ev.target.closest('[data-do]');
      if (b?.dataset.do === 'sheet') who().actor?.sheet?.render({ force: true });
      else if (b) findToken(tokenOf(who().actor));
      else if (unfold(ev, open)) draw();
    };
    el.addEventListener('click', click);
    const off = live([...FIGHT_HOOKS, ...ACTOR_HOOKS], draw);
    return () => { off(); el.removeEventListener('click', click); };
  },
};

const rules = {
  id: 'rules', who: 'gm', name: 'CHRONICLE.Table.Screen.Panel.rules', icon: 'fa-book', width: 340, hooks: ACTOR_HOOKS,
  has: () => glossary().length > 0 || notebookAvailable(),
  chip: () => `<i class="fa-solid fa-book" aria-hidden="true"></i><span>${esc(t('Panel.rules'))}</span>`,
  line: () => { const n = inPlay().map((e) => e.name); return n.length ? t('Line.rules', { names: n.slice(0, 2).join(', ') }) : t('Line.find'); },
  mount(el) {
    if (!glossary().length) return framePanel('rules', 'fa-book').mount(el);
    const open = new Set();
    let q = '';
    el.innerHTML = `<input type="search" class="scr-in" data-q placeholder="${esc(t('Rules.Find'))}" aria-label="${esc(t('Rules.Find'))}"><div data-list aria-live="polite"></div>`;
    const draw = () => {
      const list = q ? findRules(glossary(), q) : inPlay();
      el.querySelector('[data-list]').innerHTML = list.map((e) => ruleView(e, open)).join('') || muted(t(q ? 'Rules.NoMatch' : 'Rules.Start'));
    };
    const input = (ev) => { if (ev.target.matches('[data-q]')) { q = ev.target.value; draw(); } };
    const click = (ev) => { if (unfold(ev, open)) draw(); };
    el.addEventListener('input', input);
    el.addEventListener('click', click);
    const off = live([...ACTOR_HOOKS, 'updateCombat'], draw);
    return () => { off(); el.removeEventListener('input', input); el.removeEventListener('click', click); };
  },
};

const waiting = {
  id: 'waiting', who: 'gm', name: 'CHRONICLE.Table.Screen.Panel.waiting', icon: 'fa-inbox', width: 360, hooks: [ASKS_HOOK],
  has: () => notebookAvailable(),
  chip: () => { const n = getHomebrewAsks()?.asks.length ?? 0; return `<i class="fa-solid fa-inbox" aria-hidden="true"></i><span>${esc(t('Waiting.Chip'))} <b>${n}</b></span>`; },
  line: () => { const n = getHomebrewAsks()?.asks.length ?? 0; return n ? t('Line.waiting', { n }) : t('Line.nothing'); },
  mount: pane(() => new WaitingPane()),
};

/** How many things wait for an answer. */
export const waitingCount = () => getHomebrewAsks()?.asks.length ?? 0;

const cast = {
  id: 'cast', who: 'gm', name: 'CHRONICLE.Table.Screen.Panel.cast', icon: 'fa-masks-theater', width: 360,
  hooks: ['createToken', 'updateToken', 'deleteToken', 'canvasReady'],
  has: () => true,
  chip: () => `<i class="fa-solid fa-masks-theater" aria-hidden="true"></i><span>${esc(t('Panel.cast'))}</span>`,
  line: () => { const c = sceneCast(); return !c.length ? t('Line.nobody') : c.length === 1 ? c[0].name : t('Line.cast', { name: c[0].name, n: c.length - 1 }); },
  mount: pane(() => new CastPane()),
};

const quests = {
  id: 'quests', who: 'gm', name: 'CHRONICLE.Table.Screen.Panel.quests', icon: 'fa-thumbtack', width: 560, hooks: [], tall: true,
  has: () => notebookAvailable(),
  chip: () => `<i class="fa-solid fa-thumbtack" aria-hidden="true"></i><span>${esc(t('Panel.quests'))}</span>`,
  line: () => t('Line.quests'),
  mount(el) { const b = mountQuestBoard(el); return () => b.destroy(); },
};

const plain = (id, icon, width, lineKey, mount, has = () => true) => ({
  id, who: 'gm', name: `CHRONICLE.Table.Screen.Panel.${id}`, icon, width, hooks: [], has,
  chip: () => `<i class="fa-solid ${icon}" aria-hidden="true"></i><span>${esc(t(`Panel.${id}`))}</span>`,
  line: () => t(`Line.${lineKey}`), mount,
});

/**
 * The trackers: one piece with the pinned or first two, and a piece for each
 * one on its own. Read from Chronicle once and again when one changes.
 */
function trackerPanels(getApi, redraw, life) {
  let board = null;
  let timer = null;
  let seq = 0;
  const load = async () => {
    const mine = ++seq;
    const got = await loadBoard(getApi, 'gm');
    if (mine !== seq) return;
    board = got.ok ? got : (board ?? got);
    redraw();
  };
  const soon = () => { clearTimeout(timer); timer = setTimeout(load, REFETCH_MS); };
  life.hook(TRACKERS_CHANGED_HOOK, soon);
  // The API key is not ready at ready; the asks loading is the first sign it is.
  life.hook(ASKS_HOOK, () => { if (!board?.ok) soon(); });
  life.atEnd(() => { seq += 1; clearTimeout(timer); });
  load();
  const all = () => (board?.ok ? board.groups.flatMap((g) => g.trackers) : []);
  const chipOf = (c) => `${c.ring ? ringSvg(c.ring) : ''}<span>${esc(c.name)} <b>${esc(c.short)}</b></span>`;
  const main = {
    id: 'trackers', who: 'gm', name: 'CHRONICLE.Table.Screen.Panel.trackers', icon: 'fa-bars-progress', width: 380, hooks: [RIBBON_HOOK],
    has: () => notebookAvailable(),
    chip: () => {
      const { chips, more } = selectChips(board?.groups, { pins: getPins(), limit: 2 });
      return chips.length ? chips.map(chipOf).join('') + (more ? `<small>+${more}</small>` : '')
        : `<i class="fa-solid fa-bars-progress" aria-hidden="true"></i><span>${esc(t('Panel.trackers'))}</span>`;
    },
    line: () => selectChips(board?.groups, { pins: getPins(), limit: 3 }).chips.map((c) => `${c.name} ${c.short}`).join(', ') || t('Line.trackers'),
    mount: pane(() => new TrackersPane(getApi)),
  };
  const one = (id) => {
    const m = all().find((x) => x.id === id);
    return m ? {
      ...main, id: `tracker:${id}`, title: () => m.name, barOnly: true, hooks: [],
      has: () => all().some((x) => x.id === id),
      chip: () => { const now = all().find((x) => x.id === id); return now ? chipOf(chipModel(now)) : ''; },
      line: () => chipModel(m).short,
    } : null;
  };
  return { main, extra: () => all().map((m) => one(m.id)) };
}

/**
 * Every panel the Director can have, in the order they are offered.
 * @param {{getApi: () => import('./api-client.mjs').ChronicleAPI|null, redraw: (id?: string) => void, life: import('./_screen-life.mjs').Life}} api
 * @returns {{panels: object[], extra: () => object[]}} the fixed ones, and a piece for each tracker
 */
export function directorPanels({ getApi, redraw, life }) {
  const trackers = trackerPanels(getApi, redraw, life);
  return {
    panels: [
      world, party, hurt, fightPanel(getApi), trackers.main, rules,
      framePanel('reveal', 'fa-eye'), framePanel('notes', 'fa-note-sticky'),
      plain('tables', 'fa-table-list', 360, 'tables', pane(() => new TablesPane(getApi)), () => notebookAvailable()),
      cast, nightPanel(getApi, life), plain('stashes', 'fa-box-open', 340, 'stashes', pane(() => new PartyPane()), () => notebookAvailable()), waiting, quests,
      framePanel('adventures', 'fa-scroll'), framePanel('worldturn', 'fa-hourglass-half'), framePanel('mysteries', 'fa-magnifying-glass'),
      framePanel('homebrew', 'fa-flask'), askRollPanel, actingPanel,
    ],
    extra: trackers.extra,
  };
}
