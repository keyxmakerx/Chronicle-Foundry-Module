/**
 * Chronicle Sync - Draw Steel montages on the table
 *
 * The Director starts a montage on a scene from a Chronicle test. Each hero's
 * turn shows on every screen with a "their turn" ring; the hero says what they
 * try (or the Director asks, or everyone goes at once, per montage), the
 * Director sets how hard, and the player rolls in Draw Steel's own window. The
 * roll's tier counts as a success or failure by the book, on the map (a road
 * the party walks and a sandstorm closing in, a bar, or a side panel) and in
 * Chronicle, where the test's tally and roll list move with it.
 *
 * The running montage is a scene flag only the active GM's client writes, as
 * one JSON string so a removed key really goes. Players ask over the module
 * socket; their rolls are chat messages carrying the turn's key, which the
 * GM's client counts once. The rules are in _montage.mjs.
 */

import { MODULE_ID } from './constants.mjs';
import { isAnsweringGM } from './_stash-relay.mjs';
import * as M from './_montage.mjs';

const CHANNEL = `module.${MODULE_ID}`;

const t = (key, data) => (data
  ? game.i18n.format(`CHRONICLE.Montage.${key}`, data)
  : game.i18n.localize(`CHRONICLE.Montage.${key}`));

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/** @type {() => import('./api-client.mjs').ChronicleAPI|null} */
let getApi = () => null;

/** Test versions the GM's client last saw, by test id, for versioned writes. */
const versions = new Map();

/** GM writes go one at a time, so two rolls landing together both count. */
let queue = Promise.resolve();
// Chronicle writes, one at a time, so each carries the version the last one left.
let chronicleQueue = Promise.resolve();

/** Local, unsaved choices in an open prompt: picked chips and typed words. */
const draft = { chr: '', diff: '', idea: '', asking: '' };

const isActiveGM = () => isAnsweringGM(game.user, game.users?.activeGM);

export const isDrawSteel = () => game.system?.id === 'draw-steel';

/** The running montage on a scene, or null. */
export function stateOf(scene) {
  const raw = scene?.getFlag?.(MODULE_ID, M.MONTAGE_FLAG);
  if (typeof raw !== 'string' || !raw) return null;
  try {
    const s = JSON.parse(raw);
    return s && s.v === 1 && Array.isArray(s.heroes) ? s : null;
  } catch {
    return null;
  }
}

async function save(scene, next) {
  await scene.update({ [`flags.${MODULE_ID}.${M.MONTAGE_FLAG}`]: next ? JSON.stringify(next) : '' });
}

/**
 * Runs a change to a scene's montage on the GM's client, in order. Work the
 * change hands to `later` runs only once the new state is saved, so a failed
 * save never leaves Chronicle or chat counting a turn Foundry did not keep.
 */
function change(sceneId, fn) {
  queue = queue.then(async () => {
    const scene = game.scenes.get(sceneId);
    const s = stateOf(scene);
    if (!scene || !s) return;
    const after = [];
    const next = await fn(s, scene, (job) => after.push(job));
    if (!next) return;
    await save(scene, next);
    for (const job of after) job();
  }).catch((err) => {
    console.warn('Chronicle Sync | Montage change failed', err);
    ui.notifications?.warn(t('Errors.Change'));
  });
  return queue;
}

const outcomeWords = (o) => t(`Outcome.${o}`);
const diffWords = (d) => t(`Diff.${d}`);
const chrWords = (c) => game.i18n.localize(globalThis.ds?.CONFIG?.characteristics?.[c]?.label ?? '') || t(`Chr.${c}`);
const heroOf = (s, id) => s.heroes.find((h) => h.actorId === id);
const owns = (user, actorId) => {
  const actor = game.actors?.get(actorId);
  return !!actor && (user?.isGM || actor.testUserPermission?.(user, 'OWNER') === true);
};

// ---------------------------------------------------------------- Chronicle

async function readTest(testId) {
  const api = getApi();
  if (!api) throw new Error('not connected');
  const test = await api.get(`/tests/${encodeURIComponent(testId)}`);
  if (Number.isInteger(test?.version)) versions.set(testId, test.version);
  return test;
}

/**
 * Moves the Chronicle tally by one with the roll behind it. A conflict means
 * the page moved it too: read again and try once more. A failure leaves the
 * montage counted in Foundry and says so; the Director can fix the page.
 */
function countInChronicle(s, side, roll) {
  const run = chronicleQueue.then(() => tallyOnce(s, side, roll));
  chronicleQueue = run.catch(() => {});
  return run;
}

async function tallyOnce(s, side, roll) {
  const api = getApi();
  if (!api) return;
  const path = `/tests/${encodeURIComponent(s.testId)}/tally`;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      if (!versions.has(s.testId)) await readTest(s.testId);
      // Chronicle refuses a tally with no version, so a retry can never count twice.
      const version = versions.get(s.testId);
      if (!Number.isInteger(version)) throw new Error('no version');
      const out = await api.post(path, { side, step: 1, version, roll });
      if (Number.isInteger(out?.version)) versions.set(s.testId, out.version);
      return;
    } catch (err) {
      if (err?.status === 409 && attempt === 0) { versions.delete(s.testId); continue; }
      console.warn('Chronicle Sync | Montage tally not saved in Chronicle', err?.message);
      ui.notifications?.warn(t('Errors.Tally'));
      return;
    }
  }
}

function recordInChronicle(s, resultId) {
  const run = chronicleQueue.then(() => recordOnce(s, resultId));
  chronicleQueue = run.catch(() => {});
  return run;
}

async function recordOnce(s, resultId) {
  const api = getApi();
  if (!api) throw new Error('not connected');
  for (let attempt = 0; ; attempt++) {
    try {
      if (!versions.has(s.testId)) await readTest(s.testId);
      const out = await api.post(`/tests/${encodeURIComponent(s.testId)}/record`, { result: resultId, version: versions.get(s.testId) });
      if (Number.isInteger(out?.version)) versions.set(s.testId, out.version);
      return;
    } catch (err) {
      if (err?.status === 409 && attempt === 0) { versions.delete(s.testId); continue; }
      throw err;
    }
  }
}

// ---------------------------------------------------------------- GM side

async function postLine(s, entry) {
  const hero = heroOf(s, entry.actorId)?.name ?? '';
  const words = entry.kind === 'auto'
    ? t('Chat.JustWorks', { hero, idea: entry.idea || '' })
    : entry.kind === 'skip'
      ? t(entry.why === 'help' ? 'Chat.Helps' : 'Chat.Nothing', { hero })
      : t(entry.ok ? 'Chat.Success' : 'Chat.Failure', { hero, outcome: outcomeWords(entry.outcome) });
  const tally = t('Chat.Tally', { succ: s.succ, needed: s.needed, fail: s.fail, limit: s.limit });
  try {
    await ChatMessage.create({ content: `<div class="cs-montage-chat"><b>${esc(s.name)}</b><p>${esc(words)}</p><p class="cs-montage-chat-tally">${esc(tally)}</p></div>`, speaker: { alias: s.name } });
  } catch { /* the line in chat is a courtesy; the count is already saved */ }
}

/** After a turn ends: count it in Chronicle, say it in chat, announce the end. */
async function afterTurn(prev, next, entry) {
  if (entry.kind !== 'skip') {
    const hero = heroOf(next, entry.actorId)?.name ?? '';
    const roll = entry.kind === 'roll'
      ? M.chronicleRoll(hero, entry, { diff: diffWords(entry.diff), chr: chrWords(entry.chr), outcome: outcomeWords(entry.outcome) })
      : M.chronicleRoll(hero, { idea: entry.idea, total: 0 }, { diff: '', chr: t('JustWorks'), outcome: outcomeWords('success') });
    await countInChronicle(next, entry.ok ? 'success' : 'failure', roll);
  }
  await postLine(next, entry);
  if (next.round !== prev.round && !next.ended) {
    ChatMessage.create({ content: `<p>${esc(t('Chat.Round', { round: next.round, rounds: next.rounds }))}</p>`, speaker: { alias: next.name } }).catch(() => {});
  }
}

function onChatMessage(message) {
  if (!isActiveGM()) return;
  const tag = message?.flags?.[MODULE_ID]?.montage;
  if (!tag || typeof tag !== 'object') return;
  const { sceneId, actorId, key } = tag;
  if (typeof sceneId !== 'string' || typeof actorId !== 'string' || typeof key !== 'string') return;
  // The roll counts for the hero only when its author may roll for them.
  const author = message.author ?? (typeof message.user === 'string' ? game.users.get(message.user) : message.user);
  if (!owns(author, actorId)) return;
  // A roll counts for the hero it was rolled as, not just one its author owns.
  const speaker = message.speaker?.actor;
  if (speaker && speaker !== actorId) return;
  const roll = message.rolls?.[0];
  if (!roll || roll.product === undefined) return;
  change(sceneId, async (s, _scene, later) => {
    const landed = M.landRoll(s, actorId, { key, product: roll.product, critical: roll.isCritical === true, total: roll.total });
    if (!landed) return null;
    const entry = landed.state.log[landed.state.log.length - 1];
    later(() => afterTurn(s, landed.state, entry));
    return landed.state;
  });
}

function onSocket(data, senderId) {
  if (!M.isMontageMessage(data) || !isActiveGM()) return;
  const user = game.users.get(senderId);
  if (!owns(user, data.actorId)) return;
  if (data.type === M.MONTAGE_MSG.PROPOSE) {
    change(data.sceneId, (s) => M.propose(s, data.actorId, { idea: String(data.idea ?? ''), chr: String(data.chr ?? '') }));
  } else if (data.type === M.MONTAGE_MSG.SKIP) {
    change(data.sceneId, (s, _scene, later) => {
      // A player passes only on their hero's own turn.
      if (!M.turnIds(s).includes(data.actorId)) return null;
      const next = M.skipTurn(s, data.actorId, data.why);
      if (next) later(() => afterTurn(s, next, next.log[next.log.length - 1]));
      return next;
    });
  }
}

/** A player's ask: straight to the change when this client is the GM. */
function ask(type, payload) {
  const scene = canvas.scene;
  if (!scene) return;
  const data = { type, sceneId: scene.id, ...payload };
  if (isActiveGM()) onSocket(data, game.user.id);
  else if (!game.users.activeGM) ui.notifications?.warn(t('Errors.NoGM'));
  else game.socket.emit(CHANNEL, data);
}

/** The Director's own moves, on their own client. */
function direct(fn) {
  const scene = canvas.scene;
  if (!scene || !game.user.isGM) return;
  if (!isActiveGM()) { ui.notifications?.warn(t('Errors.NotActiveGM')); return; }
  change(scene.id, fn);
}

/** Rolls a hero's set test in Draw Steel's window, tagged with the turn's key. */
async function rollFor(actorId) {
  const scene = canvas.scene;
  const s = stateOf(scene);
  const p = s?.pend?.[actorId];
  const actor = game.actors.get(actorId);
  if (!p || p.stage !== 'set' || !actor) return;
  // The system's own roll: the actor's wrapper drops the message options that tag the roll.
  if (typeof actor.system?.rollCharacteristic !== 'function') { ui.notifications?.warn(t('Errors.Roll')); return; }
  try {
    await actor.system.rollCharacteristic(p.chr, { difficulty: p.diff }, {}, {
      data: { flags: { [MODULE_ID]: { montage: { sceneId: scene.id, actorId, key: p.key } } } },
    });
  } catch (err) {
    console.warn('Chronicle Sync | Montage roll failed', err);
    ui.notifications?.warn(t('Errors.Roll'));
  }
}

// ---------------------------------------------------------------- Starting

/** Heroes a montage can include: player-owned heroes, those on this scene first. */
function heroChoices(scene) {
  const onScene = new Set((scene?.tokens ?? []).map((tk) => tk.actorId));
  return (game.actors ?? [])
    .filter((a) => a.type === 'hero' && game.users.some((u) => !u.isGM && a.testUserPermission(u, 'OWNER')))
    .map((a) => ({ actorId: a.id, name: a.name, img: a.img, here: onScene.has(a.id) }))
    .sort((a, b) => Number(b.here) - Number(a.here) || a.name.localeCompare(b.name));
}

/** Waits for one click on the map and gives its scene position, or null on Escape. */
function pickPoint() {
  return new Promise((resolve) => {
    const stage = canvas.stage;
    const done = (pt) => {
      stage.off('pointerdown', onDown);
      window.removeEventListener('keydown', onKey, true);
      resolve(pt);
    };
    const onDown = (ev) => {
      const p = ev.getLocalPosition ? ev.getLocalPosition(stage) : ev.data?.getLocalPosition?.(stage);
      done(p ? { x: Math.round(p.x), y: Math.round(p.y) } : null);
    };
    const onKey = (ev) => { if (ev.key === 'Escape') done(null); };
    stage.on('pointerdown', onDown);
    window.addEventListener('keydown', onKey, true);
  });
}

function partyCentre(scene, heroes) {
  const ids = new Set(heroes.map((h) => h.actorId));
  const toks = (scene.tokens ?? []).filter((tk) => ids.has(tk.actorId));
  if (!toks.length) return { x: Math.round(scene.dimensions.sceneX + scene.dimensions.sceneWidth * 0.2), y: Math.round(scene.dimensions.sceneY + scene.dimensions.sceneHeight * 0.7) };
  const g = scene.dimensions.size;
  const x = toks.reduce((n, tk) => n + tk.x + (tk.width * g) / 2, 0) / toks.length;
  const y = toks.reduce((n, tk) => n + tk.y + (tk.height * g) / 2, 0) / toks.length;
  return { x: Math.round(x), y: Math.round(y) };
}

/** The Director's start: pick the Chronicle test, the heroes and how it runs. */
export async function openMontage() {
  if (!game.user.isGM) return;
  const scene = canvas.scene;
  if (!scene) { ui.notifications.warn(t('Errors.NoScene')); return; }
  if (stateOf(scene)) { focusPrompt(); return; }
  if (!isActiveGM()) { ui.notifications.warn(t('Errors.NotActiveGM')); return; }
  if (!isDrawSteel()) { ui.notifications.warn(t('Errors.NotDrawSteel')); return; }
  const api = getApi();
  if (!api) { ui.notifications.warn(t('Errors.NotConnected')); return; }
  let tests;
  try {
    const out = await api.get('/tests');
    tests = (Array.isArray(out) ? out : out?.data ?? []).filter((x) => x?.kind === 'montage' && !x.recorded);
    if (out?.truncated) ui.notifications.info(t('Errors.Truncated'));
  } catch (err) {
    console.warn('Chronicle Sync | Montage tests unavailable', err);
    ui.notifications.warn(err?.status === 404 ? t('Errors.NeedsChronicle') : t('Errors.Tests'));
    return;
  }
  if (!tests.length) { ui.notifications.info(t('Errors.NoTests')); return; }
  const heroes = heroChoices(scene);
  if (!heroes.length) { ui.notifications.info(t('Errors.NoHeroes')); return; }
  const anyHere = heroes.some((h) => h.here);
  const opt = (v, label, sel) => `<option value="${esc(v)}"${sel ? ' selected' : ''}>${esc(label)}</option>`;
  const content = `<div class="cs-montage-start">
    <label>${esc(t('Form.Test'))}<select name="test">${tests.map((x) => opt(x.id, x.page?.name ? `${x.name} · ${x.page.name}` : x.name, false)).join('')}</select></label>
    <label>${esc(t('Form.Level'))}<select name="level">${M.LEVELS.map((l) => opt(l, t(`Level.${l}`), l === 'moderate')).join('')}</select></label>
    <fieldset><legend>${esc(t('Form.Heroes'))}</legend>${heroes.map((h) => `<label class="cs-montage-hero"><input type="checkbox" name="hero" value="${esc(h.actorId)}"${h.here || !anyHere ? ' checked' : ''}><img src="${esc(h.img)}" alt="">${esc(h.name)}</label>`).join('')}</fieldset>
    <label>${esc(t('Form.Start'))}<select name="start">${M.STARTS.map((v) => opt(v, t(`Start.${v}`), v === 'say')).join('')}</select></label>
    <label>${esc(t('Form.Look'))}<select name="look">${M.LOOKS.map((v) => opt(v, t(`Look.${v}`), v === 'road')).join('')}</select></label>
    <label>${esc(t('Form.Rounds'))}<input type="number" name="rounds" value="2" min="1" max="${M.MAX_ROUNDS}"></label>
    <p class="hint">${esc(t('Form.Hint'))}</p></div>`;
  const DialogV2 = foundry.applications?.api?.DialogV2;
  if (!DialogV2) { ui.notifications.warn(t('Errors.Change')); return; }
  const form = await DialogV2.prompt({
    window: { title: t('Form.Title'), icon: 'fa-solid fa-person-hiking' },
    content,
    ok: { label: t('Form.Go'), callback: (_ev, button) => {
      const f = button.form;
      return {
        testId: f.elements.test.value, level: f.elements.level.value, start: f.elements.start.value,
        look: f.elements.look.value, rounds: Number(f.elements.rounds.value),
        heroIds: [...f.querySelectorAll('input[name="hero"]:checked')].map((i) => i.value),
      };
    } },
    rejectClose: false,
  }).catch(() => null);
  if (!form) return;
  const chosen = heroes.filter((h) => form.heroIds.includes(h.actorId));
  if (!chosen.length) { ui.notifications.warn(t('Errors.NoHeroes')); return; }
  let road = null;
  if (form.look === 'road') {
    ui.notifications.info(t('Form.PickRoad'));
    const to = await pickPoint();
    if (to) road = { from: partyCentre(scene, chosen), to };
  }
  try {
    const test = await readTest(form.testId);
    const s = M.newMontage({ ...form, heroes: chosen, road }, test);
    let started = false;
    const run = queue.then(async () => {
      if (stateOf(scene)) return;
      await save(scene, s);
      started = true;
    });
    queue = run.catch(() => {});
    await run;
    if (!started) return;
    ChatMessage.create({ content: `<p>${esc(t('Chat.Begins', { name: s.name, needed: s.needed, limit: s.limit, rounds: s.rounds }))}</p>`, speaker: { alias: s.name } }).catch(() => {});
  } catch (err) {
    console.warn('Chronicle Sync | Montage start failed', err);
    ui.notifications.warn(t('Errors.Tests'));
  }
}

async function endMontage() {
  const scene = canvas.scene;
  const DialogV2 = foundry.applications?.api?.DialogV2;
  const sure = DialogV2 ? await DialogV2.confirm({ window: { title: t('End.Confirm') }, content: `<p>${esc(t('End.ConfirmText'))}</p>`, rejectClose: false }).catch(() => false) : true;
  if (!sure || !scene) return;
  if (!isActiveGM()) { ui.notifications?.warn(t('Errors.NotActiveGM')); return; }
  queue = queue.then(() => save(scene, null)).catch(() => {});
}

async function record(resultId) {
  const s = stateOf(canvas.scene);
  if (!s?.ended || !resultId) return;
  try {
    await recordInChronicle(s, resultId);
    direct((cur) => ({ ...cur, recorded: true }));
    ui.notifications.info(t('End.Recorded'));
  } catch (err) {
    console.warn('Chronicle Sync | Montage record failed', err);
    ui.notifications.warn(t('Errors.Record'));
  }
}

// ---------------------------------------------------------------- Drawing

let root = null;
let lastPopKey = '';
let endResults = null;

const pips = (n, on, cls) => Array.from({ length: n }, (_, i) => `<i class="cs-mg-pip ${cls}${i < on ? ' on' : ''}"></i>`).join('');

function titleLine(s) {
  return t('Title', { name: s.name, round: Math.min(s.round, s.rounds), rounds: s.rounds });
}

function barHtml(s) {
  return `<div class="cs-mg-bar" role="group" aria-label="${esc(t('Progress'))}">
    <div class="cs-mg-bar-t"><b>${esc(s.name)}</b><span>${esc(t('BarMeta', { level: t(`Level.${s.level}`), round: Math.min(s.round, s.rounds), rounds: s.rounds }))}</span></div>
    <div class="cs-mg-pips"><span class="cs-mg-dot ok"></span><span class="cs-mg-lab">${esc(t('OfN', { n: s.succ, of: s.needed }))}</span>${pips(s.needed, s.succ, 'ok')}
      <span class="cs-mg-gap"></span>${pips(s.limit, s.fail, 'bad')}<span class="cs-mg-lab">${esc(t('OfN', { n: s.fail, of: s.limit }))}</span><span class="cs-mg-dot bad"></span></div></div>`;
}

function lastThisRound(s, id) {
  return [...s.log].reverse().find((l) => l.actorId === id && l.round === s.round);
}

function panelHtml(s) {
  const turn = M.turnIds(s);
  const rows = s.heroes.map((h) => {
    const l = lastThisRound(s, h.actorId);
    const p = s.pend[h.actorId];
    const said = l ? (l.kind === 'roll' ? `${l.total} · ${outcomeWords(l.outcome)}` : l.kind === 'auto' ? t('JustWorks') : t(l.why === 'help' ? 'Helps' : 'Nothing'))
      : p ? (p.stage === 'propose' ? t('WaitingHow') : t('Rolling', { diff: diffWords(p.diff), chr: chrWords(p.chr) }))
        : turn.includes(h.actorId) ? t('TheirTurn') : '';
    return `<tr class="${turn.includes(h.actorId) ? 'turn' : ''}"><td><img src="${esc(h.img)}" alt="">${esc(h.name)}</td><td>${esc(said)}</td></tr>`;
  }).join('');
  return `<section class="cs-mg-panel" aria-label="${esc(t('Progress'))}"><h3>${esc(s.name)}</h3>
    <p class="cs-mg-meta">${esc(t('BarMeta', { level: t(`Level.${s.level}`), round: Math.min(s.round, s.rounds), rounds: s.rounds }))}</p>
    <p class="cs-mg-tally"><span><span class="cs-mg-dot ok"></span>${esc(t('Successes'))} <b>${s.succ}</b> / ${s.needed}</span><span><span class="cs-mg-dot bad"></span>${esc(t('Failures'))} <b>${s.fail}</b> / ${s.limit}</span></p>
    <table><thead><tr><th>${esc(t('Hero'))}</th><th>${esc(t('ThisRound'))}</th></tr></thead><tbody>${rows}</tbody></table></section>`;
}

function heroesHtml(s) {
  const turn = M.turnIds(s);
  const canAsk = game.user.isGM && s.start === 'ask' && !s.ended;
  return `<div class="cs-mg-heroes" role="list" aria-label="${esc(t('Heroes'))}">${s.heroes.map((h) => {
    const a = s.acted[h.actorId];
    const p = s.pend[h.actorId];
    const mark = a === 'ok' ? `<span class="cs-mg-mark ok" aria-label="${esc(t('Mark.ok'))}">✓</span>`
      : a === 'bad' ? `<span class="cs-mg-mark bad" aria-label="${esc(t('Mark.bad'))}">✕</span>`
        : a === 'skip' ? `<span class="cs-mg-mark wait" aria-label="${esc(t('Mark.skip'))}">–</span>`
          : p ? `<span class="cs-mg-mark wait" aria-label="${esc(t('Mark.wait'))}">…</span>` : '';
    const img = `<img src="${esc(h.img)}" alt="">`;
    const pic = canAsk && !a && !p
      ? `<button type="button" class="cs-mg-pic" data-mg="askpop" data-id="${esc(h.actorId)}" aria-label="${esc(t('AskHero', { hero: h.name }))}">${img}</button>`
      : `<span class="cs-mg-pic">${img}</span>`;
    return `<div role="listitem" class="cs-mg-hero${turn.includes(h.actorId) ? ' turn' : ''}${a ? ' done' : ''}">${pic}${mark}<span class="cs-mg-nm">${esc(h.name)}</span></div>`;
  }).join('')}</div>`;
}

const chips = (group, list, sel, label, words) => `<div class="cs-mg-grp">${esc(label)}</div><div class="cs-mg-chips" role="group" aria-label="${esc(label)}">${
  list.map((v) => `<button type="button" class="cs-mg-chip" data-mg="pick" data-g="${group}" data-v="${v}" aria-pressed="${sel === v}">${esc(words(v))}</button>`).join('')}</div>`;

function directorPop(s) {
  if (s.start === 'ask' && draft.asking && !s.acted[draft.asking] && !s.pend[draft.asking]) {
    const h = heroOf(s, draft.asking);
    if (h) {
      return `<div class="cs-mg-pop" role="dialog" aria-label="${esc(t('AskHero', { hero: h.name }))}">
        <button type="button" class="cs-mg-q cs-mg-x" data-mg="close">${esc(t('Close'))}</button>
        <h4>${esc(t('AskHero', { hero: h.name }))}</h4><p class="cs-mg-sub">${esc(t('AskSub'))}</p>
        <div class="cs-mg-grp">${esc(t('WhatHappens'))}</div><input type="text" data-mg-k="idea" maxlength="${M.MAX_IDEA}" value="${esc(draft.idea)}">
        ${chips('chr', M.CHARACTERISTICS, draft.chr, t('Characteristic'), chrWords)}${chips('diff', M.DIFFICULTIES, draft.diff || 'medium', t('HowHard'), diffWords)}
        <div class="cs-mg-acts"><button type="button" class="cs-mg-btn go" data-mg="ask" data-id="${esc(h.actorId)}"${draft.chr ? '' : ' disabled'}>${esc(t('Ask', { hero: h.name }))}</button>
        <button type="button" class="cs-mg-q" data-mg="gmskip" data-id="${esc(h.actorId)}">${esc(t('DoesNothing', { hero: h.name }))}</button></div></div>`;
    }
  }
  const props = Object.entries(s.pend).filter(([, p]) => p.stage === 'propose');
  const waits = Object.entries(s.pend).filter(([, p]) => p.stage === 'set');
  if (!props.length && !waits.length) return '';
  const propRows = props.map(([id, p]) => `<div class="cs-mg-row"><div class="cs-mg-who"><img src="${esc(heroOf(s, id)?.img)}" alt=""><div><b>${esc(heroOf(s, id)?.name)}</b> · ${esc(chrWords(p.chr))}<div>${esc(p.idea)}</div></div></div>
    <div class="cs-mg-chips" role="group" aria-label="${esc(t('HowHardFor', { hero: heroOf(s, id)?.name ?? '' }))}">${M.DIFFICULTIES.map((d) => `<button type="button" class="cs-mg-chip" data-mg="setdiff" data-id="${esc(id)}" data-v="${d}">${esc(diffWords(d))}</button>`).join('')}
    <button type="button" class="cs-mg-chip" data-mg="auto" data-id="${esc(id)}" title="${esc(t('JustWorksHint'))}">${esc(t('JustWorks'))}</button></div>
    <button type="button" class="cs-mg-q" data-mg="redo" data-id="${esc(id)}">${esc(t('SomethingElse'))}</button></div>`).join('');
  const waitRows = waits.map(([id, p]) => `<div class="cs-mg-row cs-mg-wait">${esc(t('WaitingRoll', { hero: heroOf(s, id)?.name ?? '', diff: diffWords(p.diff), chr: chrWords(p.chr) }))}
    <button type="button" class="cs-mg-q" data-mg="rollfor" data-id="${esc(id)}">${esc(t('RollForThem'))}</button></div>`).join('');
  return `<div class="cs-mg-pop cs-mg-stack" role="dialog" aria-label="${esc(t('WantToTry'))}">
    ${props.length ? `<h4>${esc(props.length === 1 ? t('OneWants', { hero: heroOf(s, props[0][0])?.name ?? '' }) : t('ManyWant', { n: props.length }))}</h4><p class="cs-mg-sub">${esc(t('SayHowHard'))}</p>` : ''}
    ${propRows}${waitRows}</div>`;
}

function playerPop(s) {
  // The heroes this person plays, in the montage's order.
  const mine = s.heroes.filter((h) => owns(game.user, h.actorId));
  if (!mine.length) return '';
  const turn = M.turnIds(s);
  const h = mine.find((x) => s.pend[x.actorId]?.stage === 'set') ?? mine.find((x) => turn.includes(x.actorId)) ?? mine[0];
  const id = h.actorId;
  const p = s.pend[id];
  if (p?.stage === 'set') {
    return `<div class="cs-mg-pop" role="dialog" aria-label="${esc(t('RollYourTest'))}">
      <p class="cs-mg-sub">${esc(s.start === 'ask' ? t('DirectorAsks') : t('DirectorSays'))}</p><h4>${esc(t('TestName', { diff: diffWords(p.diff), chr: chrWords(p.chr) }))}</h4>
      ${p.idea ? `<p class="cs-mg-sub">${esc(p.idea)}</p>` : ''}
      <div class="cs-mg-acts"><button type="button" class="cs-mg-btn go" data-mg="roll" data-id="${esc(id)}"><i class="fa-solid fa-dice-d10"></i> ${esc(t('Roll'))}</button></div></div>`;
  }
  if (s.acted[id]) return `<div class="cs-mg-pop cs-mg-note"><h4>${esc(t('DoneRound'))}</h4><p class="cs-mg-sub">${esc(t('DoneRoundSub'))}</p></div>`;
  if (p?.stage === 'propose') return `<div class="cs-mg-pop cs-mg-note"><h4>${esc(t('Sent'))}</h4><p class="cs-mg-sub">${esc(t('SentSub', { idea: p.idea }))}</p></div>`;
  if (s.start === 'ask') return `<div class="cs-mg-pop cs-mg-note"><h4>${esc(s.name)}</h4><p class="cs-mg-sub">${esc(t('WillAsk'))}</p></div>`;
  if (!turn.includes(id)) return `<div class="cs-mg-pop cs-mg-note"><h4>${esc(t('NotYet'))}</h4><p class="cs-mg-sub">${esc(t('IsUp', { hero: heroOf(s, turn[0])?.name ?? '' }))}</p></div>`;
  return `<div class="cs-mg-pop" role="dialog" aria-label="${esc(t('YourTurn', { hero: h.name }))}">
    <h4>${esc(t('YourTurn', { hero: h.name }))}</h4><p class="cs-mg-sub">${esc(t('WhatTry'))}</p>
    <input type="text" data-mg-k="idea" maxlength="${M.MAX_IDEA}" value="${esc(draft.idea)}" aria-label="${esc(t('WhatTryLabel'))}" placeholder="${esc(t('WhatTryLabel'))}">
    ${chips('chr', M.CHARACTERISTICS, draft.chr, t('Characteristic'), chrWords)}
    <div class="cs-mg-acts"><button type="button" class="cs-mg-btn go" data-mg="propose" data-id="${esc(id)}"${draft.chr ? '' : ' disabled'}>${esc(t('Send'))}</button>
    <button type="button" class="cs-mg-q" data-mg="skip" data-why="help" data-id="${esc(id)}">${esc(t('HelpInstead'))}</button>
    <button type="button" class="cs-mg-q" data-mg="skip" data-why="none" data-id="${esc(id)}">${esc(t('DoNothing'))}</button></div></div>`;
}

function endHtml(s) {
  const e = s.ended;
  let gm = '';
  if (game.user.isGM) {
    if (s.recorded) gm = `<p class="cs-mg-done">${esc(t('End.Recorded'))}</p>`;
    else if (endResults) {
      const match = M.resultFor(endResults, e.kind);
      gm = match
        ? `<button type="button" class="cs-mg-btn go" data-mg="record" data-v="${esc(match)}">${esc(t('End.Record', { label: endResults.find((r) => r.id === match)?.label ?? '' }))}</button>`
        : `<p class="cs-mg-sub">${esc(t('End.Pick'))}</p><div class="cs-mg-chips">${endResults.map((r) => `<button type="button" class="cs-mg-chip" data-mg="record" data-v="${esc(r.id)}">${esc(r.label)}</button>`).join('')}</div>`;
    }
    gm += `<div><button type="button" class="cs-mg-q" data-mg="close-montage">${esc(t('End.Close'))}</button></div>`;
  }
  return `<div class="cs-mg-end" role="status"><div class="cs-mg-k">${esc(t('End.Over', { name: s.name }))}</div>
    <h3>${esc(t(`End.${e.kind}`))}</h3><p>${esc(t('End.Victories', { n: e.victories }))}</p>
    <p>${esc(t('End.Tally', { succ: s.succ, fail: s.fail }))}</p>${gm}</div>`;
}

/**
 * What makes a new question: only the heroes this person answers for, so
 * another player's move never wipes what someone is typing.
 */
function popKey(s) {
  const mine = game.user.isGM
    ? (draft.asking ? [draft.asking] : [])
    : s.heroes.map((h) => h.actorId).filter((id) => owns(game.user, id));
  const pick = (o) => mine.map((id) => o?.[id] ?? null);
  return JSON.stringify([game.user.id, mine, pick(s.pend), pick(s.acted), s.round, !!s.ended, s.recorded, draft.asking]);
}

/** Draws the montage of the scene on view, or clears it. */
export function render() {
  const s = stateOf(canvas?.scene);
  drawRoad(s);
  if (!s) {
    root?.remove();
    root = null;
    endResults = null;
    lastPopKey = '';
    return;
  }
  if (!root) {
    root = document.createElement('div');
    root.id = 'cs-montage';
    root.addEventListener('click', onClick);
    root.addEventListener('input', (ev) => {
      const k = ev.target?.dataset?.mgK;
      if (k === 'idea') draft.idea = ev.target.value;
    });
    document.body.appendChild(root);
  }
  const key = popKey(s);
  if (key !== lastPopKey) {
    // A new question starts blank, except a proposal the hero already wrote.
    const p = Object.entries(s.pend).find(([id]) => owns(game.user, id) && !game.user.isGM)?.[1];
    Object.assign(draft, { chr: p?.chr ?? '', diff: '', idea: '' });
  }
  if (s.ended && game.user.isGM && !endResults && !s.recorded) {
    endResults = [];
    readTest(s.testId).then((test) => { endResults = Array.isArray(test?.results) ? test.results : []; render(); }, () => { endResults = []; });
  }
  const pop = s.ended ? endHtml(s) : game.user.isGM ? directorPop(s) : playerPop(s);
  const fresh = key !== lastPopKey;
  lastPopKey = key;
  root.className = `cs-mg-look-${s.look}`;
  const look = s.look === 'bar' ? barHtml(s) : s.look === 'panel' ? panelHtml(s)
    : `<div class="cs-mg-title">${esc(titleLine(s))}</div>${s.fail ? `<div class="cs-mg-sand-l">${esc(t('Sandstorm', { n: s.fail, of: s.limit }))}</div>` : ''}`;
  patch('look', look);
  sand(s.look === 'road' ? (s.fail / s.limit) * 46 : null);
  patch('heroes', heroesHtml(s));
  patch('pop', pop.replace(/class="cs-mg-(pop|end)/, fresh ? 'class="cs-mg-$1' : 'class="cs-mg-still cs-mg-$1'));
  patch('endlink', game.user.isGM && !s.ended ? `<button type="button" class="cs-mg-q cs-mg-endlink" data-mg="close-montage">${esc(t('End.Stop'))}</button>` : '');
}

/**
 * Redraws one part of the montage only when its markup changed, so a chip
 * press leaves the turn ring, the bar and the sandstorm playing once and
 * resting, and keyboard focus comes back to the same control.
 */
function patch(slot, html) {
  let el = root.querySelector(`:scope > [data-mg-slot="${slot}"]`);
  if (!el) {
    el = document.createElement('div');
    el.dataset.mgSlot = slot;
    el.className = 'cs-mg-slot';
    root.appendChild(el);
  }
  if (el.dataset.html === html) return;
  const had = document.activeElement && el.contains(document.activeElement) ? document.activeElement : null;
  const sel = had ? focusSelector(had) : null;
  const caret = had?.dataset?.mgK === 'idea' ? [had.selectionStart, had.selectionEnd] : null;
  el.innerHTML = html;
  el.dataset.html = html;
  if (!sel) return;
  const again = el.querySelector(sel);
  if (!again) return;
  again.focus();
  if (caret) again.setSelectionRange(...caret);
}

function focusSelector(node) {
  const d = node.dataset ?? {};
  if (d.mgK) return `[data-mg-k="${CSS.escape(d.mgK)}"]`;
  if (!d.mg) return null;
  return ['mg', 'id', 'g', 'v'].filter((k) => d[k] !== undefined)
    .map((k) => `[data-${k === 'mg' ? 'mg' : k}="${CSS.escape(d[k])}"]`).join('');
}

/** The sandstorm keeps one node, so its width slides instead of popping in. */
function sand(width) {
  let el = root.querySelector(':scope > .cs-mg-sand');
  if (width === null) { el?.remove(); return; }
  if (!el) {
    el = document.createElement('div');
    el.className = 'cs-mg-sand';
    root.prepend(el);
  }
  el.style.setProperty('--cs-mg-sand', `${width}%`);
}

function focusPrompt() {
  render();
  root?.querySelector('.cs-mg-pop input, .cs-mg-pop button')?.focus();
}

function onClick(ev) {
  const b = ev.target.closest('[data-mg]');
  if (!b || !root?.contains(b)) return;
  const s = stateOf(canvas.scene);
  if (!s) return;
  const id = b.dataset.id;
  switch (b.dataset.mg) {
    case 'pick':
      draft[b.dataset.g] = b.dataset.v;
      return render();
    case 'askpop':
      draft.asking = id;
      draft.chr = ''; draft.diff = ''; draft.idea = '';
      lastPopKey = '';
      return render();
    case 'close':
      draft.asking = '';
      return render();
    case 'ask': {
      const chr = draft.chr; const diff = draft.diff || 'medium'; const idea = draft.idea;
      draft.asking = '';
      return direct((cur) => M.setTest(cur, id, { chr, diff, idea }));
    }
    case 'gmskip':
      draft.asking = '';
      return direct((cur, _scene, later) => {
        const next = M.skipTurn(cur, id, 'none');
        if (next) later(() => afterTurn(cur, next, next.log[next.log.length - 1]));
        return next;
      });
    case 'setdiff':
      return direct((cur) => M.setTest(cur, id, { diff: b.dataset.v }));
    case 'auto':
      return direct((cur, _scene, later) => {
        const next = M.justWorks(cur, id);
        if (next) later(() => afterTurn(cur, next, next.log[next.log.length - 1]));
        return next;
      });
    case 'redo':
      return direct((cur) => M.sendBack(cur, id));
    case 'rollfor':
    case 'roll':
      return rollFor(id);
    case 'propose':
      return ask(M.MONTAGE_MSG.PROPOSE, { actorId: id, idea: draft.idea, chr: draft.chr });
    case 'skip':
      return ask(M.MONTAGE_MSG.SKIP, { actorId: id, why: b.dataset.why });
    case 'record':
      return record(b.dataset.v);
    case 'close-montage':
      return endMontage();
  }
}

// ---------------------------------------------------------------- The road

let road = null;

const loadTex = (src) => (foundry?.canvas?.loadTexture ?? globalThis.loadTexture)?.(src);
const animate = (attrs, opts) => (foundry?.canvas?.animation?.CanvasAnimation ?? globalThis.CanvasAnimation)?.animate(attrs, opts);
const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;

/** Line segments on either drawing API PIXI offers (8's own calls first, then 7's). */
function strokeSegments(g, segs, width, color, alpha) {
  const v8 = typeof g.circle === 'function';
  if (!v8) g.lineStyle(width, color, alpha);
  for (const [a, b] of segs) { g.moveTo(a.x, a.y); g.lineTo(b.x, b.y); }
  if (v8) g.stroke({ width, color, alpha, cap: 'round' });
}

function disc(g, x, y, r, fill, alpha, line) {
  if (typeof g.circle === 'function') {
    g.circle(x, y, r).fill({ color: fill, alpha });
    if (line) g.stroke({ width: 2, color: line, alpha: 0.9 });
  } else {
    if (line) g.lineStyle(2, line, 0.9); else g.lineStyle(0);
    g.beginFill(fill, alpha).drawCircle(x, y, r).endFill();
  }
}

/**
 * The road on the map: a dotted route to where the party is heading, lit
 * gold as far as the successes reach, a waypoint per success needed, and the
 * party's faces walking along it. It lives on the interface layer, so it
 * pans and zooms with the map and is never a saved drawing.
 */
function drawRoad(s) {
  const layer = canvas?.interface;
  const want = s && s.look === 'road' && s.road && layer;
  if (!want) {
    road?.c.destroy({ children: true });
    road = null;
    return;
  }
  const pts = M.roadPoints(s.road, s.needed);
  const sig = JSON.stringify([s.road, s.needed, s.heroes.map((h) => h.img)]);
  if (!road || road.sig !== sig || road.c.destroyed) {
    road?.c.destroy({ children: true });
    const c = new PIXI.Container();
    c.eventMode = 'none';
    const route = new PIXI.Graphics();
    const lit = new PIXI.Graphics();
    const dots = new PIXI.Graphics();
    const party = new PIXI.Container();
    c.addChild(route, lit, dots, party);
    layer.addChild(c);
    road = { c, route, lit, dots, party, sig, pts, at: -1 };
    const g = canvas.dimensions.size;
    const w = Math.max(3, g * 0.05);
    // A dotted route: short dashes along each leg.
    const segs = [];
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1], b = pts[i];
      const len = Math.hypot(b.x - a.x, b.y - a.y);
      const steps = Math.max(1, Math.floor(len / (g * 0.22)));
      for (let k = 0; k < steps; k += 2) {
        const t0 = k / steps, t1 = Math.min(1, (k + 1) / steps);
        segs.push([{ x: a.x + (b.x - a.x) * t0, y: a.y + (b.y - a.y) * t0 }, { x: a.x + (b.x - a.x) * t1, y: a.y + (b.y - a.y) * t1 }]);
      }
    }
    strokeSegments(route, segs, w, 0xfff4d6, 0.75);
    // The faces of the party, in a small cluster.
    const r = g * 0.28;
    s.heroes.slice(0, 4).forEach((h, i) => {
      const holder = new PIXI.Container();
      const spots = s.heroes.length > 2 ? [[-1, -1], [1, -1], [-1, 1], [1, 1]] : [[-1, 0], [1, 0]];
      holder.position.set(spots[i][0] * r * 1.1, spots[i][1] * r * 1.1);
      const ring = new PIXI.Graphics();
      disc(ring, 0, 0, r + 3, 0xf6d77c, 1);
      holder.addChild(ring);
      party.addChild(holder);
      Promise.resolve(loadTex(h.img)).then((tex) => {
        if (!tex || holder.destroyed) return;
        const sp = new PIXI.Sprite(tex);
        sp.anchor.set(0.5);
        sp.width = sp.height = r * 2;
        const mask = new PIXI.Graphics();
        disc(mask, 0, 0, r, 0xffffff, 1);
        holder.addChild(sp, mask);
        sp.mask = mask;
      }).catch(() => {});
    });
  }
  const { lit, dots, party } = road;
  const g = canvas.dimensions.size;
  const reach = Math.min(s.succ, pts.length - 1);
  lit.clear();
  if (reach > 0) strokeSegments(lit, pts.slice(1, reach + 1).map((p, i) => [pts[i], p]), Math.max(5, g * 0.08), 0xf6d77c, 0.95);
  dots.clear();
  pts.slice(1).forEach((p, i) => disc(dots, p.x, p.y, g * 0.1, i < reach ? 0xf6d77c : 0x14100a, i < reach ? 1 : 0.7, 0xfff4d6));
  const target = pts[reach];
  if (road.at === -1 || reducedMotion()) party.position.set(target.x, target.y);
  else if (road.at !== reach) animate([{ parent: party, attribute: 'x', to: target.x }, { parent: party, attribute: 'y', to: target.y }], { duration: 900, easing: 'easeInOutCosine' })?.catch?.(() => {});
  road.at = reach;
}

// ---------------------------------------------------------------- Wiring

/**
 * Listens for montage changes, players' asks and rolls. Called once at ready
 * on every client.
 * @param {() => import('./api-client.mjs').ChronicleAPI|null} apiGetter
 */
export function registerMontage(apiGetter) {
  getApi = apiGetter ?? getApi;
  game.socket.on(CHANNEL, onSocket);
  Hooks.on('createChatMessage', onChatMessage);
  Hooks.on('updateScene', (scene, diff) => {
    if (scene.id !== canvas?.scene?.id) return;
    if (foundry.utils.hasProperty(diff, `flags.${MODULE_ID}.${M.MONTAGE_FLAG}`)) render();
  });
  Hooks.on('canvasReady', () => {
    road = null;
    lastPopKey = '';
    endResults = null;
    render();
  });
  if (canvas?.ready) render();
}
