/**
 * Chronicle Sync - players apply their own hits (Draw Steel)
 *
 * On a power roll's chat card the system greys out Apply (damage, an effect,
 * a resource gain) for anyone who does not own the target, so a hero's
 * player waits for the Director to press it. While Chronicle runs the Combat
 * tab, the hero's own player gets those buttons back: a press asks the
 * answering GM over the module socket, and the GM's client presses it the
 * way the system's own button does, after checking that the asker owns the
 * hero who rolled and that the button belongs to that roll. Each button is
 * applied once; the record is a flag on the message, which shows it as done.
 */

import { FLAG_SCOPE } from './constants.mjs';
import { SOCKET_CHANNEL } from './stash-sync.mjs';
import { isAnsweringGM } from './_stash-relay.mjs';
import { log } from './logger.mjs';
import { APPLY_ACTIONS, alreadyApplied, applyKey, validApplyAsk } from './_player-apply.mjs';

const MSG_APPLY = 'fight:apply';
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
      delete button.dataset.action;
      button.dataset.csApply = action;
      const done = alreadyApplied(record, applyKey(ask));
      button.disabled = done;
      button.classList.toggle('disabled', done);
      if (done) { button.title = t('Done'); continue; }
      button.title = t('Ask');
      button.addEventListener('click', (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        sendApply(ask, button);
      });
    }
  }
}

function sendApply(ask, button) {
  if (!game.users?.activeGM) { ui.notifications?.warn(game.i18n.localize('CHRONICLE.Fight.NoGM')); return; }
  button.disabled = true;
  game.socket.emit(SOCKET_CHANNEL, { type: MSG_APPLY, ...ask });
}

// ---- The answering GM ----------------------------------------------------------------

let answering = Promise.resolve();

/** Press a player's Apply, once, after checking it is theirs to press. */
async function answer(ask, user) {
  if (!user || user.isGM || !validApplyAsk(ask)) return;
  const message = game.messages?.get(ask.messageId);
  const part = partOf(message, ask.partId);
  const roller = message?.speakerActor;
  // Their own message, spoken by a hero they own, about an ability that hero has.
  if (!part || !roller || message.author?.id !== user.id || !roller.testUserPermission?.(user, 'OWNER')) return;
  const ability = part.ability;
  if (!ability || ability.actor?.uuid !== roller.uuid || !part.actorTarget) return;
  const key = applyKey(ask);
  const record = message.getFlag(FLAG_SCOPE, RECORD) ?? [];
  if (alreadyApplied(record, key)) return;
  const targets = [part.actorTarget];

  if (ask.action === 'applyDamage') {
    const roll = part.rolls?.[ask.index];
    if (!roll?.applyDamage) return;
    const context = { targets, roll, halfDamage: false };
    if (Hooks.call('ds.preApplyTargetResult', part, 'applyDamage', context) === false) return;
    const DamageRoll = roll.constructor;
    context.applied = await roll.applyDamage(context.targets, { halfDamage: false, origin: DamageRoll.getOrigin?.(message, part) });
    Hooks.callAll('ds.applyTargetResult', part, 'applyDamage', context);
  } else {
    const pre = await fromUuid(ask.uuid);
    // The effect must be one of this ability's own.
    if (!pre || pre.item?.uuid !== ability.uuid || !ability.system?.power?.effects?.get?.(pre.id)) return;
    if (ask.action === 'applyEffect') {
      if (!pre.applied?.[part.tierKey]?.effects?.[ask.effectId]) return;
      const context = { targets, effect: pre, effectId: ask.effectId };
      if (Hooks.call('ds.preApplyTargetResult', part, 'applyEffect', context) === false) return;
      await pre.applyEffect(part.tierKey, context.effectId, { targets: context.targets });
      Hooks.callAll('ds.applyTargetResult', part, 'applyEffect', context);
    } else {
      if (typeof pre.applyGain !== 'function') return;
      const context = { targets, effect: pre };
      if (Hooks.call('ds.preApplyTargetResult', part, 'gainResource', context) === false) return;
      await pre.applyGain(part.tierKey, { targets: context.targets });
      Hooks.callAll('ds.applyTargetResult', part, 'gainResource', context);
    }
  }
  await message.setFlag(FLAG_SCOPE, RECORD, [...record, key]);
}

/** Wire the card and, on the GM, the answer. `on` says whether Chronicle runs the Combat tab. */
export function registerPlayerApply(on) {
  if (!on || game.system?.id !== 'draw-steel') return;
  Hooks.on('renderChatMessageHTML', (message, html) => {
    try { onRender(message, html); } catch (err) { log.warn('Apply: could not offer a roll\'s Apply buttons', err); }
  });
  game.socket.on(SOCKET_CHANNEL, (data, senderId) => {
    if (data?.type !== MSG_APPLY || !isAnsweringGM(game.user, game.users?.activeGM)) return;
    const user = game.users.get(senderId);
    const run = answering.then(() => answer(data, user));
    answering = run.catch(() => {});
    run.catch((err) => log.warn('Apply: could not apply a player\'s hit', err));
  });
}
