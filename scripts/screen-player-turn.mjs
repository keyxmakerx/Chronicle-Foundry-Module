/**
 * Chronicle Sync - what a player can still do on their turn
 *
 * A strip with the turn's three parts (main action, maneuver, move), each
 * dimmed once used. Resting on an ability lights up who it reaches on the
 * map; pressing it starts the same use and the same picking of targets as
 * the sheet does (hero-abilities.mjs, aim.mjs), and dragging it onto a creature
 * does both at once (play-card.mjs). The chat card that comes of it is shown
 * in the strip, buttons and all. Between turns the strip says
 * who is acting and lets the player raise a hand or start.
 *
 * What was used is this client's own note, kept for the length of the turn.
 * A dimmed action can still be pressed: the strip then says why it is dimmed
 * and offers to ask the Director, and "Put it back" undims it.
 */

import { escapeHtml as esc } from './_escape-html.mjs';
import { FLAG_SCOPE, MODULE_ID } from './constants.mjs';
import { log } from './logger.mjs';
import { actingUnit, ask, buildView, fightOf, fightTabOn, turnEntries, unitsOf } from './fight-tab.mjs';
import { isPractice } from './_fight-practice.mjs';
import { ribbonOrder } from './_fight-turns.mjs';
import { rollFromList } from './hero-abilities.mjs';
import { heroOf } from './screen-hands.mjs';
import { aimAt, aimBeside, aimNow, answerAim, beginPlay, hostAim, peekReach, readFightWith, watchAim } from './aim.mjs';
import { ACTIONS, abilityRow, afterUse, toggleUsed, turnGroups, turnStamp, turnsAway, usedIn } from './_screen-player.mjs';

const t = (key, data) => (data
  ? game.i18n.format(`CHRONICLE.Table.Player.${key}`, data)
  : game.i18n.localize(`CHRONICLE.Table.Player.${key}`));
const r = (key, data) => (data
  ? game.i18n.format(`CHRONICLE.Fight.Ribbon.${key}`, data)
  : game.i18n.localize(`CHRONICLE.Fight.Ribbon.${key}`));

/** Fired when this player's own notes on the turn change. */
export const TURN_HOOK = 'chroniclePlayerTurnChanged';

const STORE = `${MODULE_ID}.turnUsed`;
/** What is used this turn, which triggered action went this round, and the last card. */
let notes = { stamp: '', used: [], trigger: '', card: '' };

function keep(next) {
  notes = { ...notes, ...next };
  try {
    globalThis.sessionStorage?.setItem(STORE, JSON.stringify(notes));
  } catch { /* storage full or off: the notes last until a reload */ }
  Hooks.callAll(TURN_HOOK);
}

function recall() {
  try {
    const raw = JSON.parse(globalThis.sessionStorage?.getItem(STORE) ?? 'null');
    if (raw && Array.isArray(raw.used)) {
      notes = {
        stamp: String(raw.stamp ?? ''), used: raw.used.filter((u) => ACTIONS.includes(u)),
        trigger: String(raw.trigger ?? ''), card: String(raw.card ?? ''),
      };
    }
  } catch { /* a broken note starts again */ }
}

/** This hero's place in the fight: their unit, whether it is acting, and the turn's name. */
export function turnOf(combat, actor) {
  const units = combat ? unitsOf(combat) : [];
  const unit = actor ? units.find((u) => u.members.some((m) => m.actor === actor)) ?? null : null;
  const acting = combat ? actingUnit(combat, units) : null;
  const mine = !!unit && acting?.id === unit.id;
  const stamp = mine ? turnStamp({ combatId: combat.id, round: combat.round, unitId: unit.id, left: unit.left }) : '';
  return { units, unit, acting, mine, stamp };
}

const triggerStamp = (combat, actor) => (combat && actor ? `${combat.id}:${combat.round}:${actor.id}` : '');

/** Whether this hero's one triggered action of the round is gone, as far as this client saw. */
export function triggerUsed(combat, actor) {
  return !!combat && notes.trigger === triggerStamp(combat, actor);
}

/** The hero's own resource, as the abilities' costs are paid from it. */
export function resourceOf(actor) {
  const p = actor?.system?.hero?.primary;
  return p ? { value: Number(p.value) || 0, min: Number(p.min) || 0, label: p.label || t('Resource') } : null;
}

// ---- Markup ------------------------------------------------------------------------

/** An ability as a press: its name and what it costs. */
export function abilityButton(row, label) {
  const cost = row.cost ? `<em>${esc(label ? `${row.cost} ${label}` : row.cost)}</em>` : row.free ? `<em>${esc(t('Free'))}</em>` : '';
  return `<button type="button" class="cs-sp-ab${row.short ? ' is-short' : ''}" data-sp="use" data-id="${esc(row.id)}"`
    + `${row.short ? ` title="${esc(t('Short'))}"` : ''}><span>${esc(row.name)}</span>${cost}</button>`;
}

/** The moves everyone has, left out where the hero holds an ability of that name. */
const PLAIN = Object.freeze({ maneuver: ['catch'], move: ['advance', 'disengage'] });

function groupHtml(action, rows, used, label, actor) {
  const gone = used.includes(action);
  const names = new Set(rows.map((x) => x.name.toLowerCase()));
  const plain = (PLAIN[action] ?? []).filter((k) => !names.has(t(`Plain.${k}`).toLowerCase())
    && (k !== 'catch' || (Number(actor.system?.recoveries?.value) || 0) > 0));
  return `<section class="cs-sp-grp${gone ? ' is-used' : ''}"><h4><span>${esc(t(`Action.${action}`))}</span>`
    + `<button type="button" class="cs-sp-word" data-sp="mark" data-action="${action}" aria-pressed="${gone}" title="${esc(t(gone ? 'PutBack' : 'MarkUsed'))}">${esc(t(gone ? 'Used' : 'Ready'))}</button></h4>`
    + rows.map((x) => abilityButton(x, label)).join('')
    + plain.map((k) => `<button type="button" class="cs-sp-ab" data-sp="plain" data-k="${k}" title="${esc(t(`PlainSay.${k}`))}"><span>${esc(t(`Plain.${k}`))}</span></button>`).join('')
    + `</section>`;
}

function leftHtml(actor) {
  const res = resourceOf(actor);
  const rec = actor.system?.recoveries;
  const surges = actor.system?.hero?.surges;
  const tokens = game.actors?.heroTokens?.value;
  const bits = [
    res && [res.value, res.label], surges != null && [surges, t(Number(surges) === 1 ? 'Surge' : 'Surges')],
    rec && [`${rec.value}/${rec.max}`, t('Recoveries')], tokens != null && [tokens, t('HeroTokens')],
  ].filter(Boolean);
  return `<div class="cs-sp-left">${bits.map(([n, w]) => `<span><b>${esc(n)}</b> ${esc(w)}</span>`).join('')}</div>`;
}

/** What the ability reaches and costs: "Ranged 10, 3 Piety". */
function metaOf(item) {
  const cost = Number(item.system?.resource) || 0;
  const label = item.actor?.system?.coreResource?.name ?? '';
  return [String(item.system?.formattedLabels?.distance ?? '').replace(/<[^>]*>/g, ''), cost ? `${cost} ${label}`.trim() : ''].filter(Boolean).join(', ');
}

/** The ability being used: what it comes to, who it can reach, and the ways on. */
function aimHtml(a) {
  const { say } = a;
  const pick = a.stopped ? '' : a.drag ? t(a.picks ? 'DropOn' : 'DropAnywhere')
    : a.picks ? `${t(a.count === 1 ? 'PickOne' : 'PickSome', { n: a.count })}${a.count > 1 ? ` · ${t('Picked', { n: a.picked, count: a.count })}` : ''}` : '';
  const faces = a.drag || a.stopped || !a.picks ? ''
    : a.near.length ? `<div class="cs-sp-tgs">${a.near.map((x) => `<button type="button" data-sp="aim" data-id="${esc(x.id)}" aria-pressed="${x.on}"><img src="${esc(x.img)}" alt=""><span>${esc(x.name || t('Someone'))}</span></button>`).join('')}</div>`
      : `<p class="cs-sp-mut">${esc(t('NobodyNear'))}</p>`;
  const ways = a.drag ? '' : `<div class="cs-sp-words">${a.ways.map(([how, word]) => `<button type="button" class="${how === 'without' || how === 'cancel' ? 'cs-sp-word' : 'cs-sp-go'}" data-sp="way" data-how="${how}">${esc(word)}</button>`).join('')}</div>`;
  return `<div class="cs-sp-aim"><div><b class="cs-sp-ttl">${esc(a.item.name)}${a.at ? ` ${esc(game.i18n.format('CHRONICLE.Fight.Play.At', { name: a.at }))}` : ''} <small>${esc(metaOf(a.item))}</small></b>`
    + [say.spends, pick, ...say.tests].filter(Boolean).map((x) => `<p class="cs-sp-mut">${esc(x)}</p>`).join('')
    + `${say.no ? `<p class="cs-play-no">${esc(say.no)}</p>` : ''}${say.waiting ? `<p class="cs-sp-mut" role="status">${esc(say.waiting)}</p>` : ''}</div>${faces}${ways}</div>`;
}

function waitHtml(combat, at, actor) {
  const v = buildView(combat);
  const own = v.heroes.find((h) => h.id === at.unit?.id);
  const order = ribbonOrder(turnEntries(at.units), fightOf(combat), at.acting?.id ?? null);
  const n = at.unit ? turnsAway(order, at.unit.id) : null;
  const pick = v.acting ? r('Turn', { name: v.acting.name }) : v.roundOver ? r('RoundOver')
    : game.i18n.localize(`CHRONICLE.Fight.${v.pick === 'heroes' ? 'HeroesPick' : 'DirectorsPick'}`);
  const line = !at.unit ? t('NotInFight') : own?.state === 'done' ? t('Went') : own?.state === 'down' ? t('Down')
    : n === 1 ? t('YouAreNext') : n ? t('TurnsAway', { n }) : '';
  const words = [];
  const id = esc(at.unit?.id ?? '');
  if (own?.canGo) words.push(`<button type="button" class="cs-sp-go" data-sp="ask" data-op="start" data-id="${id}">${esc(t('StartMine'))}</button>`);
  if (v.goNext.some((g) => g.id === at.unit?.id)) words.push(`<button type="button" class="cs-sp-go" data-sp="ask" data-op="gonext" data-id="${id}">${esc(r('GoNow'))}</button>`);
  if (own?.state === 'ready') words.push(`<button type="button" class="cs-sp-word" data-sp="ask" data-op="hand" data-id="${id}">${esc(r(own.hand ? 'LowerHand' : 'RaiseHand'))}</button>`);
  const triggers = [...(actor.items ?? [])].filter((i) => i.type === 'ability' && ['triggered', 'freeTriggered'].includes(i.system?.type)).map((i) => abilityRow(i, resourceOf(actor)));
  const spent = triggerUsed(combat, actor);
  return `<div class="cs-sp-wait"><div class="cs-sp-big">${esc(pick)}</div>${line ? `<div class="cs-sp-mut">${esc(line)}</div>` : ''}`
    + triggers.map((x) => `<div class="cs-sp-row"><span>${esc(x.name)}</span><span class="cs-sp-mut">${esc(t(spent && !x.free ? 'UsedRound' : 'Ready'))}</span></div>`).join('')
    + (words.length ? `<div class="cs-sp-words">${words.join('')}</div>` : '') + `</div>`;
}

function turnHtml(actor, at) {
  const res = resourceOf(actor);
  const groups = turnGroups([...(actor.items ?? [])], res);
  const used = usedIn(notes, at.stamp);
  return `<div class="cs-sp-grps">${ACTIONS.map((a) => groupHtml(a, groups[a], used, res?.label, actor)).join('')}</div>${leftHtml(actor)}`;
}

// ---- Doing -------------------------------------------------------------------------

const underWay = new Set();

/** Run something that costs the hero, ignoring another press until it is done. */
export async function once(key, run) {
  if (underWay.has(key)) return null;
  underWay.add(key);
  try { return await run(); } finally { underWay.delete(key); }
}

/** Use one of the hero's abilities, the way the sheet's own Roll does. */
export async function useAbility(actor, id, event) {
  const item = actor?.items?.get(id);
  if (!item) return;
  peekReach(null);
  if (!beginPlay(item, { config: { event } })) await rollFromList(item, 0, event);
}

async function press(b, ev, ctx, seen) {
  const at = turnOf(ctx.combat, ctx.actor);
  switch (b.dataset.sp) {
    case 'use': await useAbility(ctx.actor, b.dataset.id, ev); break;
    case 'mark': keep(toggleUsed(notes, at.stamp, b.dataset.action)); break;
    case 'plain':
      if (b.dataset.k === 'catch') {
        await once(`recovery:${ctx.actor.id}`, () => ctx.actor.system.spendRecovery?.());
        keep(afterUse(notes, at.stamp, 'maneuver'));
      } else keep(afterUse(notes, at.stamp, 'move'));
      break;
    case 'aim': aimAt(b.dataset.id); break;
    case 'way': answerAim(b.dataset.how); break;
    case 'more': seen.card = notes.card; Hooks.callAll(TURN_HOOK); break;
    case 'end': await ask(ctx.combat, 'end'); break;
    case 'ask': await ask(ctx.combat, b.dataset.op, { id: b.dataset.id }); break;
    default:
  }
}

/** The chat card the last ability made, with the system's own buttons working in it. */
async function cardEl(id) {
  const message = game.messages?.get(id);
  if (!message?.visible || typeof message.renderHTML !== 'function') return null;
  const el = await message.renderHTML();
  // The same card is already in the chat, and two elements may not share an id.
  el.removeAttribute('id');
  return el;
}

/** @type {import('./screen-player.mjs').Panel} */
export const turnPanel = {
  id: 'turn',
  who: 'player',
  hang: true,
  name: 'CHRONICLE.Table.Player.Turn',
  icon: 'fa-solid fa-burst',
  width: 720,
  full: 'left',
  hooks: [TURN_HOOK, 'updateCombat', 'updateCombatant', 'updateCombatantGroup', 'combatStart', 'updateActor', 'createItem', 'deleteItem', 'updateItem'],
  // A practice fight is the Director's alone, as on the turn ribbon.
  has: (ctx) => fightTabOn() && !!ctx.combat?.started && !isPractice(ctx.combat, FLAG_SCOPE) && !!ctx.actor,
  chip: () => '',
  line(ctx) {
    const at = turnOf(ctx.combat, ctx.actor);
    if (!at.mine) return at.acting ? buildView(ctx.combat).acting?.name ?? '' : '';
    const n = ACTIONS.length - usedIn(notes, at.stamp).length;
    return n ? t(n === 1 ? 'OneLeft' : 'Left', { n }) : t('AllDone');
  },
  mount(el, ctx) {
    const root = document.createElement('div');
    root.className = 'cs-sp cs-sp-turn';
    el.append(root);
    // Aiming keeps its own bar on the map while this strip is out of sight,
    // as in a side panel behind another of Foundry's tabs.
    let unhost = null;
    const inSight = () => {
      const seenNow = root.getClientRects().length > 0;
      if (seenNow && !unhost) unhost = hostAim();
      else if (!seenNow && unhost) { unhost(); unhost = null; }
    };
    const sight = new ResizeObserver(inSight);
    sight.observe(root);
    inSight();
    const seen = { card: '' };
    let alive = true;
    let run = 0;
    const draw = async () => {
      const mine = ++run;
      const at = turnOf(ctx.combat, ctx.actor);
      const aim = aimNow();
      if (aim) { root.innerHTML = aimHtml(aim); return; }
      if (!at.mine) { root.innerHTML = waitHtml(ctx.combat, at, ctx.actor); return; }
      const showCard = notes.card && notes.stamp === at.stamp && notes.card !== seen.card;
      const card = showCard ? await cardEl(notes.card).catch((err) => { log.debug('The turn strip could not show a chat card', err); return null; }) : null;
      if (!alive || mine !== run) return;
      if (!card) { root.innerHTML = turnHtml(ctx.actor, at); return; }
      const left = usedIn(notes, at.stamp).length < ACTIONS.length;
      root.innerHTML = `<div class="cs-sp-got"></div><div class="cs-sp-words">${left ? `<button type="button" class="cs-sp-word" data-sp="more">${esc(t('WhatElse'))}</button>` : ''}`
        + `<button type="button" class="cs-sp-word" data-sp="end">${esc(t('EndMine'))}</button></div>`;
      root.querySelector('.cs-sp-got').append(card);
    };
    const safely = () => draw().catch((err) => log.warn('The turn strip could not be drawn', err));
    const later = foundry.utils.debounce(safely, 40);
    const onClick = (ev) => {
      const b = ev.target.closest('[data-sp]');
      if (!b || !root.contains(b)) return;
      press(b, ev, ctx, seen).catch((err) => {
        log.warn('A press in the turn strip failed', err);
        ui.notifications?.error(game.i18n.localize('CHRONICLE.Fight.Failed'));
      });
    };
    const rest = (ev) => {
      if (aimNow()) {
        // A face in the list says what resting on that creature says.
        if (!aimNow().drag) aimBeside(ev.target.closest?.('[data-sp="aim"]')?.dataset.id ?? null);
        return;
      }
      const b = ev.target.closest?.('[data-sp="use"]');
      peekReach(b ? ctx.actor?.items?.get(b.dataset.id) : null);
    };
    const away = () => peekReach(null);
    root.addEventListener('click', onClick);
    root.addEventListener('pointerover', rest);
    root.addEventListener('focusin', rest);
    root.addEventListener('pointerleave', away);
    root.addEventListener('focusout', away);
    const unwatch = watchAim(later);
    const hooks = this.hooks.map((h) => [h, Hooks.on(h, later)]);
    for (const h of ['updateChatMessage', 'deleteChatMessage']) {
      hooks.push([h, Hooks.on(h, (message) => { if (message?.id === notes.card) later(); })]);
    }
    safely();
    return () => {
      alive = false;
      away();
      unwatch();
      sight.disconnect();
      unhost?.();
      for (const [h, id] of hooks) Hooks.off(h, id);
      root.remove();
    };
  },
};

/** What the fight allows one ability, for the play: whose turn it is and what is used. */
function fightFor(item) {
  const actor = item?.actor;
  const combat = game.combats?.find((c) => c.started && (game.user.isGM || !isPractice(c, FLAG_SCOPE)) && c.combatants.some((x) => x.actor === actor));
  if (!combat) return {};
  const at = turnOf(combat, actor);
  return { inFight: true, mine: at.mine, used: usedIn(notes, at.stamp), triggerUsed: triggerUsed(combat, actor) };
}

/** Note each ability this player's hero uses. Runs while the one screen does. */
export function registerPlayerTurn(life) {
  recall();
  readFightWith(fightFor, () => heroOf(game.user));
  life.hook('ds.useAbility', (item, message) => {
    const actor = item?.actor;
    if (game.user.isGM || actor?.type !== 'hero' || !actor.isOwner) return;
    const combat = game.combats?.find((c) => c.started && !isPractice(c, FLAG_SCOPE) && c.combatants.some((x) => x.actor === actor));
    if (!combat) return;
    const at = turnOf(combat, actor);
    const next = {};
    if (item.system?.type === 'triggered') next.trigger = triggerStamp(combat, actor);
    if (at.mine) Object.assign(next, afterUse(notes, at.stamp, item.system?.type), { card: message?.id ?? '' });
    if (Object.keys(next).length) keep(next);
  });
}
