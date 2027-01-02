/**
 * Chronicle Sync - what is asked of a player, on their own screen
 *
 * What hangs from the screen until it is answered: the Director asking this
 * player to draw a card (Chronicle's own asks, which the hand of cards
 * already reads) or to roll a test (roll-ask.mjs), and, in a fight, a triggered ability that may answer
 * a hero being hurt. The last is offered only when the ability's own
 * trigger speaks of it and it reaches; its words are shown, and the player
 * judges. An offer goes when it is used, waved away, or the turn moves on.
 */

import { escapeHtml as esc } from './_escape-html.mjs';
import { FLAG_SCOPE } from './constants.mjs';
import { log } from './logger.mjs';
import { damageFromUpdate } from './_hit-feel.mjs';
import { inPracticeFight, isPractice } from './_fight-practice.mjs';
import { reaches } from './aim.mjs';
import { DECK_ASKS_HOOK, askCardBack, drawForAsk, openDeckAsks } from './card-hand.mjs';
import { answersTo } from './_screen-player.mjs';
import { fightTabOn, unitsOf } from './fight-tab.mjs';
import { ROLL_ASK_HOOK, answerRoll, askWords, registerRollAsks, waitingRolls } from './roll-ask.mjs';
import { once, resourceOf, triggerUsed, useAbility } from './screen-player-turn.mjs';

const t = (key, data) => (data
  ? game.i18n.format(`CHRONICLE.Table.Player.${key}`, data)
  : game.i18n.localize(`CHRONICLE.Table.Player.${key}`));

/** Fired when something is asked, answered or waved away. */
export const ASKS_HOOK = 'chroniclePlayerAsksChanged';

/** @type {{key: string, actorId: string, itemId: string, name: string, trigger: string, cost: number, who: string, img: string, self: boolean}|null} */
let hurt = null;
/** An asked roll put off comes back after this long; it has no other place to be made. */
const LATER_MS = 2 * 60 * 1000;
/** Asks waved away here. A deck's pile itself stays lit in the hand. */
const later = new Set();

const changed = () => Hooks.callAll(ASKS_HOOK);

function list() {
  const out = openDeckAsks().filter((a) => !later.has(a.key)).map((a) => ({ kind: 'draw', ...a }));
  out.unshift(...waitingRolls().filter((a) => !later.has(a.key)).map((a) => ({ kind: 'roll', ...a })));
  if (hurt) out.unshift({ kind: 'hurt', ...hurt });
  return out;
}

function askHtml(a) {
  if (a.kind === 'roll') {
    return `<div class="cs-sp-ask" role="status"><span aria-hidden="true"><i class="fa-solid fa-dice"></i></span><div><b>${esc(a.own ? t('AskedToRoll') : t('AskedToRollFor', { hero: a.hero }))}</b>`
      + `<span>${esc(askWords(a, game.actors?.get(a.actorId)))}</span></div>`
      + `<div class="cs-sp-words"><button type="button" class="cs-sp-go" data-ask="roll" data-key="${esc(a.key)}">${esc(t('Roll'))}</button>`
      + `<button type="button" class="cs-sp-word" data-ask="later" data-key="${esc(a.key)}">${esc(t('Later'))}</button></div></div>`;
  }
  if (a.kind === 'draw') {
    return `<div class="cs-sp-ask" role="status"><span class="cs-sp-back dark" aria-hidden="true">${askCardBack(a.key)}</span>`
      + `<div><b>${esc(t('AskedToDraw'))}</b><span>${esc(a.hero ? t('FromDeckFor', { deck: a.deck, hero: a.hero }) : a.deck)}</span></div>`
      + `<div class="cs-sp-words"><button type="button" class="cs-sp-go" data-ask="draw" data-key="${esc(a.key)}">${esc(t('Draw'))}</button>`
      + `<button type="button" class="cs-sp-word" data-ask="later" data-key="${esc(a.key)}">${esc(t('Later'))}</button></div></div>`;
  }
  const res = resourceOf(game.actors?.get(a.actorId));
  return `<div class="cs-sp-ask" role="status">${a.img ? `<img src="${esc(a.img)}" alt="">` : '<span aria-hidden="true"></span>'}<div><b>${esc(t(a.self ? 'YouHurt' : 'AllyHurt', { name: a.who }))}</b>`
    + `<span><strong>${esc(a.name)}</strong>${a.cost ? ` (${esc(a.cost)} ${esc(res?.label ?? '')})` : ''}: ${esc(a.trigger)}</span></div>`
    + `<div class="cs-sp-words"><button type="button" class="cs-sp-go" data-ask="use">${esc(t('UseIt'))}</button>`
    + `<button type="button" class="cs-sp-word" data-ask="let">${esc(t('LetIt'))}</button></div></div>`;
}

/** @type {import('./screen-player.mjs').Panel} */
export const asksPanel = {
  id: 'asks',
  who: 'player',
  hang: true,
  name: 'CHRONICLE.Table.Player.Asks',
  icon: 'fa-solid fa-bell',
  width: 640,
  hooks: [ASKS_HOOK, DECK_ASKS_HOOK, ROLL_ASK_HOOK],
  has: () => list().length > 0,
  chip: () => '',
  line: () => '',
  mount(el) {
    const root = document.createElement('div');
    root.className = 'cs-sp cs-sp-asks';
    el.append(root);
    const draw = () => { root.innerHTML = list().map(askHtml).join(''); };
    const onClick = (ev) => {
      const b = ev.target.closest('[data-ask]');
      if (!b) return;
      if (b.dataset.ask === 'draw') drawForAsk(b.dataset.key);
      else if (b.dataset.ask === 'roll') {
        const a = waitingRolls().find((x) => x.key === b.dataset.key);
        if (a) once(`roll:${a.key}`, () => answerRoll(a)).catch((err) => log.warn('A roll that was asked for failed', err));
      }
      else if (b.dataset.ask === 'later') {
        const { key } = b.dataset;
        later.add(key);
        if (waitingRolls().some((a) => a.key === key)) setTimeout(() => { later.delete(key); changed(); }, LATER_MS);
        changed();
      }
      else {
        const was = hurt;
        hurt = null;
        changed();
        if (b.dataset.ask === 'use' && was) {
          useAbility(game.actors?.get(was.actorId), was.itemId, ev).catch((err) => log.warn('A triggered ability could not be used', err));
        }
      }
    };
    root.addEventListener('click', onClick);
    const ids = asksPanel.hooks.map((h) => [h, Hooks.on(h, draw)]);
    draw();
    return () => {
      for (const [h, id] of ids) Hooks.off(h, id);
      root.remove();
    };
  },
};

/** Offer a triggered ability when somebody on the heroes' side is hurt. */
function onHurt(actor, change, options) {
  if (!damageFromUpdate(change, options)) return;
  const me = game.user.character;
  if (me?.type !== 'hero' || (Number(me.system?.stamina?.value) || 0) <= 0 || me.statuses?.has('dazed')) return;
  const combat = game.combats?.find((c) => c.started && !isPractice(c, FLAG_SCOPE) && c.combatants.some((x) => x.actor === me));
  if (!combat || inPracticeFight(actor, game.combats ?? [], FLAG_SCOPE)) return;
  const unit = unitsOf(combat).find((u) => u.members.some((m) => m.actor === actor && !m.hidden));
  if (unit?.side !== 'heroes') return;
  // The fight's own name and face: the actor behind them may be somebody the players don't know.
  const shown = unit.members.find((m) => m.actor === actor);
  const self = actor === me;
  const offer = answersTo([...me.items], { self })
    .find((a) => (a.free || !triggerUsed(combat, me)) && (self || reaches(me.items.get(a.id), actor) !== false));
  if (!offer) return;
  hurt = {
    key: `${combat.id}:${offer.id}`, actorId: me.id, itemId: offer.id, name: offer.name, trigger: offer.trigger,
    cost: offer.cost, who: shown.name, img: shown.img || '', self, free: offer.free,
  };
  changed();
}

/** Wire the offers, for as long as the new screen is on. */
export function registerPlayerAskStrip(life) {
  registerRollAsks(life);
  if (game.user.isGM || !fightTabOn()) return;
  life.hook('updateActor', (actor, change, options) => {
    try { onHurt(actor, change, options); } catch (err) { log.debug('A triggered ability could not be offered', err); }
  });
  const drop = () => { if (hurt) { hurt = null; changed(); } };
  life.hook('updateCombat', (_combat, change) => { if ('turn' in change || 'round' in change) drop(); });
  life.hook('deleteCombat', drop);
  // Used from the sheet, or the round's one triggered action went on something else.
  life.hook('ds.useAbility', (item) => {
    if (hurt && item?.actor?.id === hurt.actorId && (item.id === hurt.itemId || (!hurt.free && item.system?.type === 'triggered'))) drop();
  });
}
