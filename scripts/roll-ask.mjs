/**
 * Chronicle Sync - the Director asks the table to roll a test
 *
 * The Director's panel writes the ask and lists the rolls as they land; the
 * player's side reads the asks that wait for them and rolls one in Draw Steel's
 * own window, where they pick their skill, edges and banes. Both live in the chat log and nowhere
 * else (_roll-ask.mjs has the rules).
 */

import { escapeHtml as esc } from './_escape-html.mjs';
import { MODULE_ID } from './constants.mjs';
import { log } from './logger.mjs';
import { QUESTION_MAX, TESTS, answersIn, asksIn, heroesToRoll, waits } from './_roll-ask.mjs';

const t = (key, data) => (data
  ? game.i18n.format(`CHRONICLE.Table.Player.RollAsk.${key}`, data)
  : game.i18n.localize(`CHRONICLE.Table.Player.RollAsk.${key}`));

/** Fired when an ask or a roll for one is made, changed or deleted. */
export const ROLL_ASK_HOOK = 'chronicleRollAskChanged';

/** How far back the log is read; an ask older than this many messages is over. */
const LOOK_BACK = 400;

export const testName = (key) => game.i18n.localize(globalThis.ds?.CONFIG?.characteristics?.[key]?.label ?? key);
const skillName = (key) => {
  const label = globalThis.ds?.CONFIG?.skills?.list?.[key]?.label;
  return label ? game.i18n.localize(label) : '';
};

function recent() {
  const all = game.messages?.contents ?? [];
  return all.slice(-LOOK_BACK).filter((m) => m.flags?.[MODULE_ID]?.rollAsk || m.flags?.[MODULE_ID]?.rollAnswer).map((m) => {
    const roll = m.rolls?.[0];
    return {
      id: m.id, flags: m.flags[MODULE_ID], at: Number(m.timestamp) || 0, fromGM: m.author?.isGM === true,
      actorId: m.speaker?.actor ?? '', total: Number(roll?.total ?? NaN), tier: Number(roll?.product) || 0, seen: m.isContentVisible !== false,
      mayRoll: (id) => !!m.author && game.actors?.get(id)?.testUserPermission(m.author, 'OWNER') === true,
    };
  });
}

const isHero = (a) => a?.type === 'hero';

/** The rolls waiting for this player: one per hero they answer for. */
export function waitingRolls() {
  if (game.user.isGM || game.system?.id !== 'draw-steel') return [];
  const messages = recent();
  const asks = asksIn(messages).filter((a) => !a.closed);
  if (!asks.length) return [];
  const owned = (game.actors?.contents ?? [...(game.actors ?? [])]).filter((a) => isHero(a) && a.isOwner).map((a) => a.id);
  // Somebody away leaves their hero to whoever else owns it.
  const taken = [...game.users].filter((u) => u !== game.user && u.active && !u.isGM && u.character).map((u) => u.character.id);
  const who = { mine: game.user.character?.id ?? null, owned, taken };
  const now = Date.now();
  return asks.flatMap((ask) => {
    const answers = answersIn(ask, messages);
    return heroesToRoll(ask, who).filter((id) => waits(ask, id, answers, now)).map((actorId) => ({
      key: `${ask.key}:${actorId}`, askKey: ask.key, actorId, test: ask.test, skill: ask.skill, question: ask.question,
      hero: game.actors.get(actorId)?.name ?? '', own: actorId === who.mine,
    }));
  });
}

/** What an ask wants rolled, in words. */
export function askWords({ test, skill, question }, actor = null) {
  const withSkill = skillName(skill);
  const has = withSkill && (!actor || [...(actor.system?.skills?.value ?? [])].includes(skill));
  const what = has ? t('WithSkill', { test: testName(test), skill: withSkill }) : testName(test);
  return question ? `${what}: ${question}` : what;
}

/** Roll what was asked of one hero, tagged so it counts as the answer. */
export async function answerRoll({ askKey, actorId, test }) {
  const actor = game.actors?.get(actorId);
  if (!actor) return null;
  // The system's own roll: the actor's wrapper drops the message options that tag the roll.
  return actor.system?.rollCharacteristic?.(test, {}, {}, { data: { flags: { [MODULE_ID]: { rollAnswer: { key: askKey, actorId } } } } });
}

// ---- The Director's panel -------------------------------------------------------------

/** The heroes played at this table: each player's character first, then any other hero a player owns. */
function table() {
  const players = [...(game.users ?? [])].filter((u) => !u.isGM);
  const mains = new Set(players.map((u) => u.character).filter(isHero));
  const rest = (game.actors?.contents ?? [...(game.actors ?? [])])
    .filter((a) => isHero(a) && !mains.has(a) && players.some((u) => a.testUserPermission(u, 'OWNER')));
  const byName = (a, b) => a.name.localeCompare(b.name);
  return { mains: [...mains].sort(byName), rest: rest.sort(byName) };
}

const closeAsk = (messageId) => game.messages?.get(messageId)?.update({ [`flags.${MODULE_ID}.rollAsk.closed`]: true });

async function sendAsk({ test, skill, question, heroes }) {
  const to = game.users.filter((u) => u.isGM || heroes.some((id) => game.actors.get(id)?.testUserPermission(u, 'OWNER'))).map((u) => u.id);
  const ask = { key: foundry.utils.randomID(), test, skill, question, heroes };
  // One ask at a time: the one before stops hanging from the players' screens.
  for (const old of asksIn(recent())) if (!old.closed) await closeAsk(old.messageId);
  await ChatMessage.create({
    content: `<p><strong>${esc(t('ChatTitle'))}</strong> ${esc(askWords(ask))}</p>`,
    whisper: to, flags: { [MODULE_ID]: { rollAsk: ask } },
  });
}

function resultsHtml(ask, answers) {
  const rows = ask.heroes.map((id) => {
    const got = answers.get(id);
    const say = !got ? t('Waiting') : !got.seen ? t('Hidden') : got.tier ? t('Result', { total: got.total, tier: got.tier }) : String(got.total);
    return `<div class="cs-sp-row"><span>${esc(game.actors?.get(id)?.name ?? '')}</span><span class="${got ? 'cs-sp-num' : 'cs-sp-mut'}">${esc(say)}</span></div>`;
  }).join('');
  return `<section class="cs-sp-results" aria-live="polite"><b>${esc(askWords(ask))}</b>${rows}`
    + (ask.closed ? '' : `<div class="cs-sp-words"><button type="button" class="cs-sp-word" data-ra="close" data-id="${esc(ask.messageId)}">${esc(t('Close'))}</button></div>`) + `</section>`;
}

/** @type {import('./screen-player.mjs').Panel} */
export const askRollPanel = {
  id: 'askroll', who: 'gm', name: 'CHRONICLE.Table.Player.RollAsk.Name', icon: 'fa-solid fa-dice', width: 380, full: 'left',
  hooks: [ROLL_ASK_HOOK],
  has: () => game.user.isGM && game.system?.id === 'draw-steel',
  chip: () => `<span>${esc(t('Name'))}</span>`,
  line() {
    const messages = recent();
    const ask = asksIn(messages).find((a) => !a.closed);
    return ask ? t('Landed', { n: answersIn(ask, messages).size, count: ask.heroes.length }) : '';
  },
  mount(el) {
    const { mains, rest } = table();
    const state = { test: 'intuition', heroes: new Set((mains.length ? mains : rest).map((a) => a.id)) };
    const skills = Object.entries(globalThis.ds?.CONFIG?.skills?.list ?? {})
      .map(([key, v]) => [key, game.i18n.localize(v?.label ?? key)]).sort((a, b) => a[1].localeCompare(b[1]));
    const pick = (name, id, label, on) => `<button type="button" class="cs-sp-pick" data-ra="${name}" data-id="${esc(id)}" aria-pressed="${on}">${esc(label)}</button>`;
    const root = document.createElement('div');
    root.className = 'cs-sp cs-sp-askroll';
    root.innerHTML = `<div class="cs-sp-picks" role="group" aria-label="${esc(t('Test'))}">${TESTS.map((k) => pick('test', k, testName(k), k === state.test)).join('')}</div>`
      + `<label><span>${esc(t('Skill'))}</span><select data-ra-skill><option value="">${esc(t('NoSkill'))}</option>${skills.map(([k, l]) => `<option value="${esc(k)}">${esc(l)}</option>`).join('')}</select></label>`
      + `<label><span>${esc(t('Question'))}</span><input type="text" maxlength="${QUESTION_MAX}" data-ra-question placeholder="${esc(t('QuestionHint'))}"></label><p class="cs-sp-mut">${esc(t('QuestionNote'))} ${esc(t('OldScreen'))}</p>`
      + `<div class="cs-sp-picks" role="group" aria-label="${esc(t('Who'))}">${[...mains, ...rest].map((a) => pick('hero', a.id, a.name, state.heroes.has(a.id))).join('') || `<span class="cs-sp-mut">${esc(t('Nobody'))}</span>`}</div>`
      + `<div class="cs-sp-words"><button type="button" class="cs-sp-go" data-ra="send">${esc(t('Send'))}</button></div><div data-ra-results></div>`;
    el.append(root);
    const send = root.querySelector('[data-ra="send"]');
    const question = root.querySelector('[data-ra-question]');
    const draw = () => {
      const messages = recent();
      const ask = asksIn(messages)[0];
      root.querySelector('[data-ra-results]').innerHTML = ask ? resultsHtml(ask, answersIn(ask, messages)) : '';
      send.disabled = !state.heroes.size;
    };
    const press = async (b) => {
      const { ra, id } = b.dataset;
      if (ra === 'test') {
        state.test = id;
        for (const x of root.querySelectorAll('[data-ra="test"]')) x.setAttribute('aria-pressed', String(x === b));
      } else if (ra === 'hero') {
        if (!state.heroes.delete(id)) state.heroes.add(id);
        b.setAttribute('aria-pressed', String(state.heroes.has(id)));
        draw();
      } else if (ra === 'close') await closeAsk(id);
      else if (ra === 'send') {
        send.disabled = true;
        try {
          await sendAsk({ test: state.test, skill: root.querySelector('[data-ra-skill]').value, question: question.value.trim(), heroes: [...state.heroes] });
          question.value = '';
        } finally { send.disabled = !state.heroes.size; }
      }
    };
    root.addEventListener('click', (ev) => {
      const b = ev.target.closest('[data-ra]');
      if (!b) return;
      press(b).catch((err) => {
        log.warn('The ask for a roll failed', err);
        ui.notifications?.error(game.i18n.localize('CHRONICLE.Fight.Failed'));
      });
    });
    const hook = Hooks.on(ROLL_ASK_HOOK, draw);
    draw();
    return () => { Hooks.off(ROLL_ASK_HOOK, hook); root.remove(); };
  },
};

/** Tell this client's screens when an ask or an answer lands. Runs while the new screen is on. */
export function registerRollAsks(life) {
  const tell = (message) => {
    const f = message?.flags?.[MODULE_ID];
    if (f?.rollAsk || f?.rollAnswer) Hooks.callAll(ROLL_ASK_HOOK);
  };
  for (const h of ['createChatMessage', 'updateChatMessage', 'deleteChatMessage']) life.hook(h, tell);
}
