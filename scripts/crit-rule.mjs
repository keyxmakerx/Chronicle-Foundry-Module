/**
 * Chronicle Sync - Draw Steel's critical hit, read from the world.
 *
 * The rule is _crit-rule.mjs. This file finds the ability a power roll came
 * from (Draw Steel names it in the roll's options as an item uuid), its
 * action type and whether the actor is strained, and answers "not critical"
 * when any of that can't be read. It also adds the short note under a
 * critical roll in chat.
 */

import { FLAG_SCOPE } from './constants.mjs';
import { log } from './logger.mjs';
import {
  abilityOf, critNote, critVerdict, dieVerdicts, naturalOf,
} from './_crit-rule.mjs';

/** The ability item behind a power roll, or null. */
function abilityItem(roll) {
  const uuid = abilityOf(roll);
  if (!uuid) return null;
  try {
    return globalThis.fromUuidSync?.(uuid) ?? null;
  } catch {
    return null;
  }
}

/** The ability's action type ("main", "maneuver", ...), or undefined. */
export function abilityActionType(uuid) {
  try {
    return globalThis.fromUuidSync?.(uuid)?.system?.type;
  } catch {
    return undefined;
  }
}

/** The ability's name, or undefined. */
export function abilityName(uuid) {
  try {
    return globalThis.fromUuidSync?.(uuid)?.name;
  } catch {
    return undefined;
  }
}

/** The text of an ability that can name a lower crit number. */
function textOf(item) {
  const s = item?.system ?? {};
  return [s.effect?.before, s.effect?.after, s.description?.value, s.story].filter(Boolean).join(' ');
}

/** A talent is strained while their clarity (the hero's primary resource) is below 0. */
function isStrained(actor) {
  return Number(actor?.system?.hero?.primary?.value) < 0;
}

/**
 * Whether a Draw Steel power roll (a Roll or its JSON) is a critical hit, and
 * the number it needed. Anything unreadable is not a critical.
 */
export function rollVerdict(roll) {
  try {
    const item = abilityItem(roll);
    return critVerdict({
      natural: naturalOf(roll),
      rollType: roll?.options?.type,
      criticalThreshold: roll?.options?.criticalThreshold,
      actionType: item?.system?.type,
      abilityText: textOf(item),
      strained: isStrained(item?.parent),
    });
  } catch (err) {
    log.warn('Could not judge a critical hit; treating it as none', err);
    return { critical: false, threshold: 19 };
  }
}

/** Whether a power roll is a critical hit under the main-action rule. */
export function isCriticalRoll(roll) {
  return rollVerdict(roll).critical;
}

/** The 3D dice verdicts for a message's rolls (plain JSON). */
export function messageDieVerdicts(rolls) {
  return dieVerdicts(rolls, isCriticalRoll);
}

const t = (key, data) => (data ? (game.i18n.format?.(key, data) ?? key) : game.i18n.localize(key));

/** Practice rolls are the Director's alone, so a player is shown no note on one. */
function hiddenPractice(message) {
  return !game.user?.isGM && !!message?.flags?.[FLAG_SCOPE]?.practice;
}

function onRender(message, html) {
  if (message?.isContentVisible === false || message?.isRoll === false || hiddenPractice(message)) return;
  const root = html instanceof HTMLElement ? html : html?.[0];
  if (!root || root.querySelector('.cs-crit-note')) return;
  const rolls = message.rolls ?? [];
  const hit = rolls.map((r) => ({ r, v: rollVerdict(r) })).find((x) => x.v.critical);
  if (!hit) return;
  const name = message.speaker?.alias || message.author?.name || '';
  const host = root.querySelector('.message-content') ?? root;
  const note = document.createElement('p');
  note.className = 'cs-crit-note';
  note.textContent = critNote(hit.v, name, t);
  host.appendChild(note);
}

/** Add the note under a critical roll in chat (Draw Steel only). */
export function registerCritNote() {
  if (game.system?.id !== 'draw-steel') return;
  Hooks.on('renderChatMessageHTML', (message, html) => {
    try { onRender(message, html); } catch (err) { log.warn('Could not add the critical hit note', err); }
  });
}
