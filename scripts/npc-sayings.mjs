/**
 * Chronicle Sync - things a character says in passing
 *
 * A Chronicle page may hold lines its character may say. The GM's client reads
 * them, picks one, and shows it as Foundry's own speech bubble over the token:
 * when a hero walks past, now and then by themselves, or when the GM presses
 * one. The list stays in this client's memory: it is never put in a setting, a
 * flag or the chat, and a player's client is sent only the words being said.
 *
 * An overheard character is sent to each player apart: this client works out
 * which words that player's heroes are close enough to catch and sends those
 * alone, sealed to that player's window, since the module channel may reach
 * every client. A player's browser can't read a word its player should not hear.
 *
 * `npcSay` on the module's api is how another module lets a character speak;
 * `chronicleNpcSaid` is the hook every client hears when one does.
 */

import { FLAG_SCOPE, MODULE_ID } from './constants.mjs';
import { noticeText } from './_escape-html.mjs';
import { isAnsweringGM } from './_stash-relay.mjs';
import { chooseSpotlightToken, isTalkLive } from './_npc-presence.mjs';
import { TALK_FLAG, onNpcLinked, syncedPages, tokenPageId } from './npc-presence.mjs';
import { decryptReply, encryptReply, generateRequestKeys, isPublicJwk } from './_stash-crypto.mjs';
import {
  CLOSE, WALL, caught, clarity, gapOf, listeners, maySpeakAlone, pickLine, pickMurmur, readPage, wordOrder, wordsHeard,
} from './_npc-sayings.mjs';
import { currentMotion } from './motion.mjs';

const CHANNEL = `module.${MODULE_ID}`;
const MSG_TYPE = 'npc-said';
/** A window tells the GMs the public key its overheard words are sealed to. */
const EAR_TYPE = 'npc-ear';
/** A GM's window asks everyone for theirs. */
const EAR_ASK_TYPE = 'npc-ear-ask';
/** Called on every client with `{sceneId, tokenId}`, never the words. */
export const SAID_HOOK = 'chronicleNpcSaid';
/** World setting: characters speak by themselves. */
export const CHATTER_SETTING = 'npcChatter';
/** The lines held here changed. */
export const LINES_HOOK = 'chronicleSayingsRead';
const PAGES_A_READ = 100;
/** A hero's moves settle for this long before anyone remarks on them. */
const SETTLE_MS = 400;
const MURMUR_TICK_MS = 10 * 1000;
/** Between two murmurs: this long, and up to as long again and more. */
const MURMUR_MIN_MS = 45 * 1000;
const MURMUR_SPREAD_MS = 60 * 1000;
/** How long an overheard line is still being said, so walking closer adds words. */
const SPOKEN_MS = 8 * 1000;
/** Foundry keeps a bubble up by its count of words; a short line gets this many. */
const BUBBLE_WORDS = 20;

let api = null;
/** False once Chronicle says it has no such route: an older one. */
let available = true;
/** Lines by page id; null for a page that has none. */
const pages = new Map();
const rounds = new Map();
const spokeAt = new Map();
let lastVoiceAt = -Infinity;
/** True while a line is on its way out, so two can't start together. */
let busy = false;

/** The overheard line being said now. */
let live = null;
/** NPC tokens that already have a hero beside them. */
let beside = new Set();
let nextMurmurAt = Infinity;
let settle = 0;
let heroMoved = false;
/** This window's own key pair, and on a GM's client everyone's public keys. */
let ear = null;
const ears = new Map();

const isActiveGM = () => isAnsweringGM(game.user, game.users?.activeGM);

/** Every client listens; only the GM's ever reads or sends. */
export function registerNpcSayings() {
  game.socket.on(CHANNEL, onSocket);
  Hooks.on('canvasReady', () => { onScene(); });
  tellEar();
  if (!game.user.isGM) return;
  game.socket.emit(CHANNEL, { type: EAR_ASK_TYPE });
  Hooks.on('updateToken', onTokenMoved);
  Hooks.on('createToken', (td) => {
    if (td.parent?.id === canvas?.scene?.id) load([tokenPageId(td)]);
  });
  onNpcLinked((entityId) => { load([entityId]); });
  setInterval(murmur, MURMUR_TICK_MS);
}

/** SyncManager module: the GM's side. */
export const npcSayings = {
  async init(client) {
    api = client;
    available = true;
    pages.clear();
    await onScene();
  },
  /** Also after a lost connection, when a change to the lines may have been missed. */
  async onInitialSync() {
    pages.clear();
    await loadScene();
  },
  destroy() {
    api = null;
    pages.clear();
  },
  async onMessage(msg) {
    if (msg?.type === 'sayings.changed') {
      pages.delete(msg.resourceId);
      await load([msg.resourceId]);
    } else if (msg?.type === 'npc.say' && isActiveGM()) {
      await sayFromChronicle(msg.resourceId, msg.payload?.sayingId);
    }
  },
};

// ---- Reading the lines ------------------------------------------------------

async function loadScene() {
  if (!game.user.isGM || !api || !canvas?.ready) return;
  const all = syncedPages();
  await load((canvas.scene?.tokens?.contents ?? []).map((td) => tokenPageId(td, all)));
}

/** A scene was opened: whoever stands beside someone already isn't walking past. */
async function onScene() {
  live = null;
  beside = new Set();
  nextMurmurAt = Date.now() + MURMUR_MIN_MS + Math.random() * MURMUR_SPREAD_MS;
  await loadScene();
  if (isActiveGM() && canvas?.ready) beside = new Set(besideNow().map((n) => n.td.id));
}

/** Read the lines of pages not read yet. */
async function load(ids) {
  const want = [...new Set(ids)].filter((id) => id && !pages.has(id));
  for (let i = 0; i < want.length && api && available; i += PAGES_A_READ) {
    const some = want.slice(i, i + PAGES_A_READ);
    const path = `/sayings?pages=${some.map(encodeURIComponent).join(',')}`;
    try {
      const got = await api.get(path);
      const read = (Array.isArray(got?.pages) ? got.pages : []).map(readPage).filter(Boolean);
      for (const id of some) pages.set(id, read.find((p) => p.entityId === id) ?? null);
    } catch (err) {
      // An older Chronicle, or a key that isn't a Director's, has no lines to give.
      if (err?.status === 404 || err?.status === 403) {
        available = false;
        api?.dropLastErrorLogEntry?.({ path, status: err.status });
      } else console.warn('Chronicle: could not read what characters may say', err?.message);
      return;
    }
  }
  if (want.length) Hooks.callAll(LINES_HOOK);
}

/** A token's lines, read now if they weren't yet. @returns {Promise<object|null>} */
export async function linesFor(tokenDoc) {
  const id = tokenPageId(tokenDoc);
  if (!id) return null;
  if (!pages.has(id)) await load([id]);
  return pages.get(id) ?? null;
}

/** The lines already read for a token, for a menu that can't wait. */
export function heldLines(tokenDoc, all = undefined) {
  if (!pages.size) return null;
  const page = pages.get(tokenPageId(tokenDoc, all));
  return page?.sayings.length ? page : null;
}

// ---- Who is close -----------------------------------------------------------

const isHero = (td) => !!td.actor?.hasPlayerOwner;

/** Squares between two tokens as a voice travels: a wall makes it further. */
function voiceGap(from, to) {
  const scene = from.parent;
  const gap = gapOf(from, to, scene.grid?.size || 100);
  if (!Number.isFinite(gap) || canvas?.scene?.id !== scene.id) return gap;
  const mid = (td) => ({ x: td.x + (td.width * scene.grid.size) / 2, y: td.y + (td.height * scene.grid.size) / 2 });
  let wall = false;
  try {
    wall = !!CONFIG.Canvas.polygonBackends.sound.testCollision(mid(from), mid(to), { type: 'sound', mode: 'any' });
  } catch { /* without walls to ask about, a voice carries */ }
  return wall ? Math.max(gap, 1) * WALL : gap;
}

/** The nearest of some heroes to a character, in squares. */
function nearest(td, heroes) {
  return heroes.reduce((least, h) => Math.min(least, voiceGap(td, h)), Infinity);
}

const heroesOn = (scene) => (scene.tokens?.contents ?? []).filter((td) => isHero(td) && !td.hidden);

/** The scene's characters with something to say and a hero in earshot. */
function talkers() {
  const heroes = heroesOn(canvas.scene);
  if (!heroes.length || !pages.size) return [];
  const all = syncedPages();
  return (canvas.scene.tokens?.contents ?? [])
    .filter((td) => !isHero(td) && !td.hidden)
    .map((td) => ({ td, way: heldLines(td, all)?.way }))
    .filter((n) => n.way && n.way !== 'press')
    .map((n) => ({ ...n, gap: nearest(n.td, heroes) }))
    .filter((n) => clarity(n.gap) > 0);
}

const besideNow = () => talkers().filter((n) => n.gap <= CLOSE);

function onTokenMoved(td, change) {
  if (!isActiveGM() || !canvas?.ready || td.parent?.id !== canvas.scene?.id) return;
  if (change?.x === undefined && change?.y === undefined) return;
  // A hero's step still counts when something else moves right after it.
  heroMoved ||= isHero(td);
  clearTimeout(settle);
  settle = setTimeout(() => { afterMove(td).catch((err) => console.warn('Chronicle: a character could not notice a hero', err)); }, SETTLE_MS);
}

async function afterMove(td) {
  // The token is still gliding on screen; a remark waits until it is there.
  await canvas.tokens?.get(td.id)?.movementAnimationPromise;
  if (!canvas?.ready || td.parent?.id !== canvas.scene?.id) return;
  const walkedUp = heroMoved;
  heroMoved = false;
  hearMore();
  const now = besideNow();
  const came = now.filter((n) => !beside.has(n.td.id)).sort((a, b) => a.gap - b.gap);
  beside = new Set(now.map((n) => n.td.id));
  // Only a hero walking up counts. A character moved by the GM or by another
  // module says something only when asked.
  if (walkedUp && came.length) await npcSay(came[0].td, { moment: 'near' });
}

/** Now and then, someone in earshot says something nobody asked for. */
function murmur() {
  const now = Date.now();
  if (now < nextMurmurAt || !isActiveGM() || !canvas?.ready || document.hidden) return;
  nextMurmurAt = now + MURMUR_MIN_MS + Math.random() * MURMUR_SPREAD_MS;
  const pick = pickMurmur(talkers());
  if (pick) npcSay(pick.td);
}

// ---- Speaking ---------------------------------------------------------------

/**
 * Let a character speak by themselves, if this is a good time for it.
 * @param {TokenDocument} tokenDoc
 * @param {{moment?: 'any'|'near'}} [when]
 * @returns {Promise<boolean>} whether they spoke. Never throws.
 */
export async function npcSay(tokenDoc, { moment = 'any' } = {}) {
  // Outside the try: only whoever holds the lock may let it go.
  if (busy) return false;
  busy = true;
  try {
    if (!isActiveGM() || !tokenDoc?.parent) return false;
    const page = await linesFor(tokenDoc);
    // Judged after the read: a token can be hidden while it was under way.
    if (!page || !maySpeakAlone({
      now: Date.now(),
      lastVoiceAt,
      lastSpokeAt: spokeAt.get(page.entityId),
      way: page.way,
      hidden: !!tokenDoc.hidden,
      playerOwned: !!tokenDoc.actor?.hasPlayerOwner,
      paused: !!game.paused,
      quiet: game.settings.get(MODULE_ID, CHATTER_SETTING) === false,
      talkOn: (tokenDoc.parent.tokens?.contents ?? []).some((td) => isTalkLive(td.getFlag(FLAG_SCOPE, TALK_FLAG), Date.now())),
    })) return false;
    const fight = (game.combats?.contents ?? []).some((c) => c.started && c.scene?.id === tokenDoc.parent.id);
    const picked = pickLine(page.sayings, { moment, fight, round: rounds.get(page.entityId) });
    const reached = picked ? speak(tokenDoc, picked.saying.line, { way: page.way }) : null;
    if (!reached) return false;
    rounds.set(page.entityId, picked.round);
    if (reached.heard) await said(page, picked.saying);
    return true;
  } catch (err) {
    console.warn('Chronicle: a character could not speak', err);
    return false;
  } finally {
    busy = false;
  }
}

/** A Director pressed a line: say it now, whatever was said before it. */
export async function sayLine(tokenDoc, sayingId) {
  const page = await linesFor(tokenDoc);
  const saying = page?.sayings.find((s) => s.id === sayingId);
  if (!saying) return false;
  if (tokenDoc.hidden) {
    ui.notifications.info(game.i18n.format('CHRONICLE.Sayings.Hidden', { name: noticeText(tokenDoc.name) }));
    return false;
  }
  const { heard } = speak(tokenDoc, saying.line, { pressed: true, way: page.way });
  if (!heard && page.way === 'overheard') ui.notifications.info(game.i18n.localize('CHRONICLE.Sayings.NobodyNear'));
  rounds.set(page.entityId, [...(rounds.get(page.entityId) ?? []).filter((id) => id !== saying.id), saying.id]);
  if (heard) await said(page, saying);
  return true;
}

/** "Say it" on the Chronicle page. */
async function sayFromChronicle(entityId, sayingId) {
  const tokens = canvas?.ready ? (canvas.scene?.tokens?.contents ?? []) : [];
  const pick = chooseSpotlightToken(tokens.map((td) => ({ id: td.id, hidden: !!td.hidden, entityId: tokenPageId(td) })), entityId);
  if (!pick) {
    ui.notifications.info(game.i18n.localize('CHRONICLE.Sayings.NotHere'));
    return;
  }
  await sayLine(canvas.scene.tokens.get(pick.id), sayingId);
}

/**
 * Show the bubble to everyone who may hear it. Alone, a character speaks only
 * when somebody is there.
 * @returns {{heard: boolean}|null} null when nothing was said; `heard` when a
 *   player caught it, so a line tried out with nobody there isn't used up.
 */
function speak(tokenDoc, line, { pressed = false, way = 'near' } = {}) {
  const at = { type: MSG_TYPE, sceneId: tokenDoc.parent.id, tokenId: tokenDoc.id };
  const { words, rest } = listeners(
    game.users.map((u) => ({ id: u.id, active: u.active, viewedScene: u.viewedScene })), at.sceneId, game.user.id,
  );
  const here = canvas?.scene?.id === at.sceneId;
  if (!pressed && !here && !words.length) return null;
  if (!pressed && way === 'overheard' && !clarity(nearest(tokenDoc, heroesOn(tokenDoc.parent)))) return null;
  lastVoiceAt = Date.now();
  const id = tokenPageId(tokenDoc);
  if (id) spokeAt.set(id, lastVoiceAt);
  const players = words.filter((u) => !game.users.get(u)?.isGM);
  let heard = players.length > 0;
  live = null;
  if (way === 'overheard') {
    live = { at, td: tokenDoc, line, order: wordOrder(line), until: lastVoiceAt + SPOKEN_MS, given: new Map(), told: false, out: Promise.resolve() };
    for (const u of words) if (!players.includes(u)) sendSealed(u, { line });
    const caughtBy = players.filter((u) => giveWords(u));
    rest.push(...players.filter((u) => !caughtBy.includes(u)));
    heard = caughtBy.length > 0;
    live.told = true;
  } else if (words.length) game.socket.emit(CHANNEL, { ...at, line }, { recipients: words });
  if (rest.length) game.socket.emit(CHANNEL, at, { recipients: rest });
  hear({ ...at, line });
  return { heard };
}

/**
 * Send one player the words their heroes can catch of the overheard line, if
 * that is more than they have. Nothing else about the line goes to them.
 */
function giveWords(userId) {
  const user = game.users.get(userId);
  const own = heroesOn(live.td.parent).filter((td) => td.actor?.testUserPermission?.(user, 'OWNER'));
  const count = wordsHeard(live.order.length, clarity(nearest(live.td, own)));
  if (count <= (live.given.get(userId) ?? 0) || !ears.has(userId)) return false;
  live.given.set(userId, count);
  sendSealed(userId, { line: caught(live.line, live.order, count), more: live.told });
  return true;
}

/**
 * Words only one person's window can open. Without its key nothing is sent.
 * One after another, so the fuller version never arrives before the first.
 */
function sendSealed(userId, words) {
  const key = ears.get(userId);
  if (!key) return;
  const { at } = live;
  live.out = live.out.then(async () => {
    const envelope = await encryptReply(key, words);
    game.socket.emit(CHANNEL, { ...at, toUserId: userId, envelope }, { recipients: [userId] });
  }).catch((err) => console.warn('Chronicle: overheard words could not be sent', err));
}

/** Tell the GMs which key this window opens. Needs a secure (https) Foundry. */
async function tellEar() {
  try {
    ear ??= generateRequestKeys();
    const { publicJwk } = await ear;
    game.socket.emit(CHANNEL, { type: EAR_TYPE, publicKey: publicJwk });
  } catch {
    // Browsers seal nothing on plain http. This window then sees that somebody
    // spoke, without the words.
    ear = null;
  }
}

/** A hero moved while an overheard line is being said: closer means clearer. */
function hearMore() {
  if (!live || Date.now() > live.until || live.td.hidden) { live = null; return; }
  for (const u of game.users) {
    if (u.active && !u.isGM && u.viewedScene === live.at.sceneId) giveWords(u.id);
  }
}

/** Count the line here and in Chronicle. A failed report changes nothing at the table. */
async function said(page, saying) {
  saying.said += 1;
  const path = `/sayings/${encodeURIComponent(saying.id)}/said`;
  try {
    await api?.post(path, {});
  } catch (err) {
    // The line was removed in Chronicle while its bubble was up.
    if (err?.status === 404) {
      page.sayings = page.sayings.filter((s) => s !== saying);
      api?.dropLastErrorLogEntry?.({ path, status: 404 });
    } else console.warn('Chronicle: could not note that a line was said', err?.message);
  }
}

// ---- Hearing ----------------------------------------------------------------

async function onSocket(data, senderId) {
  // senderId comes from Foundry's server, so a player can't put words in an
  // NPC's mouth, or have another player's words sealed to their own key.
  const sender = game.users?.get(senderId);
  if (!sender) return;
  if (data?.type === EAR_TYPE) {
    if (game.user.isGM && isPublicJwk(data.publicKey)) ears.set(senderId, data.publicKey);
    return;
  }
  if (!sender.isGM) return;
  if (data?.type === EAR_ASK_TYPE) await tellEar();
  else if (data?.type === MSG_TYPE) {
    if (!data.envelope) { hear(data); return; }
    if (data.toUserId !== game.user.id || !ear) return;
    try {
      const { line, more } = await decryptReply((await ear).privateKey, data.envelope);
      hear({ sceneId: data.sceneId, tokenId: data.tokenId, line, more });
    } catch {
      // Sealed to this person's other window.
    }
  }
}

/** `more` is a line this client already shows, with words it now also caught. */
function hear({ sceneId, tokenId, line, more = false }) {
  if (typeof line === 'string') bubble(sceneId, tokenId, line, more);
  if (!more) Hooks.callAll(SAID_HOOK, { sceneId, tokenId });
}

/** The bubble this client drew last for a token, as a promise of its element. */
const drawn = new Map();

async function bubble(sceneId, tokenId, line, more) {
  const token = canvas?.ready && canvas.scene?.id === sceneId ? canvas.tokens?.get(tokenId) : null;
  if (!token?.visible || token.document?.hidden) return;
  try {
    if (more) {
      const el = await drawn.get(tokenId);
      const words = el?.isConnected ? el.querySelector('.bubble-content') : null;
      if (words) {
        words.textContent = line;
        if (currentMotion() !== 'off') words.animate?.([{ opacity: 0.35 }, { opacity: 1 }], { duration: 400, easing: 'ease-out' });
        return;
      }
    }
    // Foundry writes the message into the bubble as HTML.
    const safe = line.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    // Blank words, which draw nothing, keep a short line up long enough to read.
    const blank = ' \u200b\u200b\u200b'.repeat(Math.max(0, BUBBLE_WORDS - line.split(' ').length));
    const saying = canvas.hud?.bubbles?.say(token, safe + blank, { cssClasses: ['chronicle-saying'], pan: false, requireVisible: true });
    drawn.set(tokenId, Promise.resolve(saying).catch(() => null));
    await saying;
  } catch (err) {
    console.warn('Chronicle: a speech bubble could not be drawn', err);
  }
}
