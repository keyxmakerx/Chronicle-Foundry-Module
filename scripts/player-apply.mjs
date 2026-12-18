/**
 * Chronicle Sync - players apply their own hits (Draw Steel)
 *
 * On a power roll's chat card the system greys out Apply (damage, an effect,
 * a resource gain) for anyone who does not own the target, so a hero's
 * player waits for the Director to press it. While Chronicle runs the Combat
 * tab, the hero's own player gets those buttons back: a press asks the
 * answering GM over the module socket, and the GM's client presses it the
 * way the system's own button does, after checking that the asker owns the
 * hero who rolled and that the button belongs to that roll.
 *
 * A player can edit their own messages, so the GM's client trusts only what
 * it saw when the message was made: it keeps each new player message's
 * targets, tiers and roll totals, and applies only a card that still matches,
 * once (its own record, not the message's flag, which only shows "Applied").
 * A card made before the GM's page loaded is refused. The Director gets a
 * line for each hit a player applies.
 */

import { FLAG_SCOPE } from './constants.mjs';
import { SOCKET_CHANNEL } from './stash-sync.mjs';
import { isAnsweringGM } from './_stash-relay.mjs';
import { log } from './logger.mjs';
import { noticeText } from './_escape-html.mjs';
import { APPLY_ACTIONS, alreadyApplied, applyKey, cardMatches, cardPrint, validApplyAsk } from './_player-apply.mjs';

const MSG_APPLY = 'fight:apply';
const MSG_NO = 'fight:apply:no';

/** GM side: what each player message held when it was made, and what has been applied. */
const seen = new Map();
const applied = new Set();
const RECORD = 'applied';

const t = (key) => game.i18n.localize(`CHRONICLE.Fight.Apply.${key}`);

function partOf(message, partId) {
  const part = message?.system?.parts?.get?.(partId);
  return part?.constructor?.TYPE === 'targetResult' ? part : null;
}

// ---- The player's card -----------------------------------------------------------

/**
 * Give the roller back the Apply buttons the system greyed out. The button is
 * renamed before the system binds its own click (which would fail for want of
 * rights) and gets ours instead; one already applied says so.
 */
function onRender(message, html) {
  if (game.user?.isGM || !message?.isContentVisible) return;
  if (!message.speakerActor?.isOwner || message.author?.id !== game.user.id) return;
  const record = message.getFlag?.(FLAG_SCOPE, RECORD);
  for (const section of html.querySelectorAll?.('section[data-message-part]') ?? []) {
    const part = partOf(message, section.dataset.messagePart);
    if (!part || part.actorTarget?.isOwner) continue;
    for (const button of section.querySelectorAll('[data-action]')) {
      const action = button.dataset.action;
      if (!APPLY_ACTIONS.has(action)) continue;
      const ask = {
        messageId: message.id, partId: part.id, action,
        index: Number(button.dataset.index ?? 0), uuid: button.dataset.uuid, effectId: button.dataset.effectId,
      };
      // A copy carries none of the system's listeners, which would fail for want of rights.
      const mine = button.cloneNode(true);
      delete mine.dataset.action;
      mine.dataset.csApply = action;
      mine.dataset.csKey = applyKey(ask);
      button.replaceWith(mine);
      const done = alreadyApplied(record, applyKey(ask));
      mine.disabled = done;
      mine.classList.toggle('disabled', done);
      if (done) { mine.title = t('Done'); continue; }
      mine.title = t('Ask');
      mine.addEventListener('click', (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        sendApply(ask, mine);
      });
    }
  }
}

function sendApply(ask, button) {
  if (!game.users?.activeGM) { ui.notifications?.warn(game.i18n.localize('CHRONICLE.Fight.NoGM')); return; }
  button.disabled = true;
  game.socket.emit(SOCKET_CHANNEL, { type: MSG_APPLY, ...ask });
  // No answer in time (the Director's connection busy or gone): the button comes back.
  setTimeout(() => { if (button.isConnected && !button.classList.contains('disabled')) button.disabled = false; }, 10000);
}

/** The GM's client could not apply it: say so and give the button back. */
function onRefused(data) {
  if (data?.to !== game.user?.id) return;
  ui.notifications?.warn(t('Refused'));
  for (const b of document.querySelectorAll(`[data-cs-key="${CSS.escape(String(data.key ?? ''))}"]`)) {
    if (!b.classList.contains('disabled')) b.disabled = false;
  }
}

/** GM side: note what a player's new message holds, before anyone can edit it. */
function remember(message) {
  if (!message?.id || message.author?.isGM) return;
  const parts = [];
  for (const part of message.system?.parts ?? []) {
    if (part?.constructor?.TYPE === 'targetResult') parts.push([part.id, cardPrint(part)]);
  }
  if (parts.length) seen.set(message.id, new Map(parts));
}

// ---- The answering GM ----------------------------------------------------------------

let answering = Promise.resolve();

/** Press a player's Apply, once, after checking it is theirs to press. */
async function answer(ask, user) {
  if (!user || user.isGM || !validApplyAsk(ask)) return;
  const refuse = () => game.socket.emit(SOCKET_CHANNEL, { type: MSG_NO, to: user.id, key: applyKey(ask) });
  let done = false;
  try {
    done = await applyFor(ask, user);
  } catch (err) {
    log.warn('Apply: could not apply a player\'s hit', err);
  }
  if (!done) refuse();
}

async function applyFor(ask, user) {
  const message = game.messages?.get(ask.messageId);
  const part = partOf(message, ask.partId);
  const roller = message?.speakerActor;
  // Their own message, spoken by a hero they own, about an ability that hero has.
  if (!part || !roller || message.author?.id !== user.id || !roller.testUserPermission?.(user, 'OWNER')) return false;
  // Only a card as it was made: not one edited since, nor one made before this page loaded.
  if (!cardMatches(seen.get(message.id)?.get(part.id), cardPrint(part), ask)) return false;
  const ability = part.ability;
  if (!ability || ability.actor?.uuid !== roller.uuid || !part.actorTarget) return false;
  const key = applyKey(ask);
  const record = message.getFlag(FLAG_SCOPE, RECORD) ?? [];
  if (applied.has(`${message.id}:${key}`)) return false;
  const targets = [part.actorTarget];

  if (ask.action === 'applyDamage') {
    const roll = part.rolls?.[ask.index];
    if (!roll?.applyDamage) return false;
    const context = { targets, roll, halfDamage: false };
    if (Hooks.call('ds.preApplyTargetResult', part, 'applyDamage', context) === false) return false;
    const DamageRoll = roll.constructor;
    context.applied = await roll.applyDamage(context.targets, { halfDamage: false, origin: DamageRoll.getOrigin?.(message, part) });
    Hooks.callAll('ds.applyTargetResult', part, 'applyDamage', context);
  } else {
    const pre = await fromUuid(ask.uuid);
    // The effect must be one of this ability's own.
    if (!pre || pre.item?.uuid !== ability.uuid || !ability.system?.power?.effects?.get?.(pre.id)) return false;
    if (ask.action === 'applyEffect') {
      if (!pre.applied?.[part.tierKey]?.effects?.[ask.effectId]) return false;
      const context = { targets, effect: pre, effectId: ask.effectId };
      if (Hooks.call('ds.preApplyTargetResult', part, 'applyEffect', context) === false) return false;
      await pre.applyEffect(part.tierKey, context.effectId, { targets: context.targets });
      Hooks.callAll('ds.applyTargetResult', part, 'applyEffect', context);
    } else {
      if (typeof pre.applyGain !== 'function') return false;
      const context = { targets, effect: pre };
      if (Hooks.call('ds.preApplyTargetResult', part, 'gainResource', context) === false) return false;
      await pre.applyGain(part.tierKey, { targets: context.targets });
      Hooks.callAll('ds.applyTargetResult', part, 'gainResource', context);
    }
  }
  applied.add(`${message.id}:${key}`);
  await message.setFlag(FLAG_SCOPE, RECORD, [...record, key]);
  const whatKey = `What.${ask.action}`;
  ui.notifications?.info(game.i18n.format('CHRONICLE.Fight.Apply.Told', {
    player: noticeText(user.name), what: noticeText(t(whatKey)),
    target: noticeText(part.actorTarget.name), ability: noticeText(ability.name),
  }));
  return true;
}

/** Wire the card and, on the GM, the answer. `on` says whether Chronicle runs the Combat tab. */
export function registerPlayerApply(on) {
  if (!on || game.system?.id !== 'draw-steel') return;
  Hooks.on('renderChatMessageHTML', (message, html) => {
    try { onRender(message, html); } catch (err) { log.warn('Apply: could not offer a roll\'s Apply buttons', err); }
  });
  if (game.user?.isGM) Hooks.on('createChatMessage', (message) => { try { remember(message); } catch (err) { log.warn('Apply: could not note a new card', err); } });
  game.socket.on(SOCKET_CHANNEL, (data, senderId) => {
    if (data?.type === MSG_NO && game.users.get(senderId)?.isGM) { onRefused(data); return; }
    if (data?.type !== MSG_APPLY || !isAnsweringGM(game.user, game.users?.activeGM)) return;
    const user = game.users.get(senderId);
    const run = answering.then(() => answer(data, user));
    answering = run.catch(() => {});
    run.catch((err) => log.warn('Apply: could not apply a player\'s hit', err));
  });
}
