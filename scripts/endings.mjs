/**
 * How does it end? When a hero's ability drops an enemy, that hero's player
 * gets a few seconds to choose how it goes: breaks like stone, dragged under,
 * or burns to ash. Nobody choosing plays the hero's usual one.
 *
 * It only changes what is seen. The enemy is already at 0 before this starts,
 * nothing waits for the choice, and the token comes back as it was with
 * whatever mark Draw Steel gave it. Every screen works out for itself who
 * dropped whom from the damage Draw Steel announces; the only message sent is
 * the choice, and it is believed only from the player who landed that blow.
 * Players are shown nothing in a practice fight.
 */

import { FLAG_SCOPE, MODULE_ID } from './constants.mjs';
import { escapeHtml as esc } from './_escape-html.mjs';
import { inPracticeFight } from './_fight-practice.mjs';
import { ENDINGS } from './_move-fx.mjs';
import { CHOOSE_MS, ENDING_MSG, WAIT_MS, dropped, readEnding, usualEnding } from './_endings.mjs';
import { currentMotion } from './motion.mjs';
import { queueShown } from './spell-fx.mjs';
import { SOCKET_CHANNEL } from './stash-sync.mjs';
import { log } from './logger.mjs';

const SETTING = 'heroEndings';
const USUAL_FLAG = 'usualEnding';
const t = (key) => game.i18n.localize(`CHRONICLE.Endings.${key}`);

/** Enemies down and not yet shown going, by actor uuid. */
const waiting = new Map();
/** The choice on this player's screen: {hero, uuids, bar, timer}. */
let asking = null;

export function registerEndingsSetting() {
  if (globalThis.game?.system?.id !== 'draw-steel') return;
  game.settings.register(MODULE_ID, SETTING, { name: 'CHRONICLE.Endings.Name', hint: 'CHRONICLE.Endings.SettingHint', scope: 'world', config: true, type: Boolean, default: true });
}

function onDamage(actor, changed, options) {
  if (!game.settings.get(MODULE_ID, SETTING) || !canvas?.ready) return;
  if (actor.type === 'hero' || !dropped(options?.ds?.previousStamina?.value, changed?.system?.stamina?.value ?? NaN)) return;
  if (!game.user.isGM && inPracticeFight(actor, game.combats ?? [], FLAG_SCOPE)) return;
  const origin = options.ds.origin, message = origin?.messageId ? game.messages.get(origin.messageId) : null;
  const source = origin?.tokenUuid ? fromUuidSync(origin.tokenUuid, { strict: false }) : null;
  const hero = source?.actor ?? message?.speakerActor ?? null;
  if (hero?.type !== 'hero' || !actor.getActiveTokens().some((tk) => tk.visible)) return;
  const player = message?.author;
  const usual = usualEnding(hero.getFlag(FLAG_SCOPE, USUAL_FLAG), actor.uuid);
  // Nobody to ask: a hero the Director rolled for, or a player who has gone.
  if (!player?.active || player.isGM) return play(actor.uuid, usual, actor);
  const mine = player === game.user;
  clearTimeout(waiting.get(actor.uuid)?.timer);
  waiting.set(actor.uuid, { actor, by: player.id, timer: setTimeout(() => play(actor.uuid, usual, actor), mine ? WAIT_MS * 2 : WAIT_MS) });
  if (mine) ask(hero, actor, usual);
}

function play(uuid, ending, actor = waiting.get(uuid)?.actor) {
  clearTimeout(waiting.get(uuid)?.timer);
  waiting.delete(uuid);
  // Back on its feet meanwhile: nothing to show.
  if (!actor || Number(actor.system?.stamina?.value) > 0) return;
  for (const token of actor.getActiveTokens()) queueShown({ move: ending, caster: token, targets: [] });
}

function ask(hero, actor, usual) {
  // Several down at once go the same way.
  if (asking) { asking.uuids.push(actor.uuid); return; }
  // Below Full motion this screen would show nothing, so there is nothing to ask about.
  if (currentMotion() !== 'full') { asking = { hero, uuids: [actor.uuid] }; return choose(usual, false); }
  const bar = document.createElement('div');
  bar.id = 'chronicle-ending-bar';
  bar.className = 'cs-askbar';
  bar.setAttribute('role', 'group');
  bar.setAttribute('aria-label', t('Ask'));
  bar.innerHTML = `<div class="cs-aimtext"><b>${esc(t('Ask'))}</b><span>${esc(actor.getActiveTokens()[0]?.document?.name ?? '')}</span></div><span class="cs-aimacts">`
    + `${ENDINGS.map((e) => `<button type="button" class="cs-fbtn${e === usual ? ' go' : ''}" data-ending="${e}">${esc(t(e))}</button>`).join('')}</span><i class="cs-askleft" style="animation-duration:${CHOOSE_MS}ms"></i>`;
  bar.addEventListener('click', (ev) => { const b = ev.target.closest('[data-ending]'); if (b) choose(b.dataset.ending, true); });
  document.body.append(bar);
  asking = { hero, uuids: [actor.uuid], bar, timer: setTimeout(() => choose(usual, false), CHOOSE_MS) };
}

function choose(ending, kept) {
  const { hero, uuids, bar, timer } = asking;
  asking = null;
  clearTimeout(timer);
  bar?.remove();
  for (const actorUuid of uuids) {
    game.socket.emit(SOCKET_CHANNEL, { type: ENDING_MSG, ending, actorUuid });
    play(actorUuid, ending);
  }
  if (kept && hero.isOwner && hero.getFlag(FLAG_SCOPE, USUAL_FLAG) !== ending) hero.setFlag(FLAG_SCOPE, USUAL_FLAG, ending).catch((err) => log.debug('Endings: the usual one was not kept', err));
}

/** Wire it; call once at ready. */
export function registerEndings() {
  if (game.system?.id !== 'draw-steel') return;
  Hooks.on('updateActor', (actor, changed, options) => {
    try { onDamage(actor, changed, options); } catch (err) { log.warn('Endings: could not show one', err); }
  });
  game.socket.on(SOCKET_CHANNEL, (data, senderId) => {
    const msg = readEnding(data);
    if (msg && waiting.get(msg.actorUuid)?.by === senderId) play(msg.actorUuid, msg.ending);
  });
}
