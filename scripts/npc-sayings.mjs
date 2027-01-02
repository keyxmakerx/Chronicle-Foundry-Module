/**
 * Chronicle Sync - things a character says in passing
 *
 * A Chronicle page may hold lines its character may say. The GM's client reads
 * them, picks one, and shows it as Foundry's own speech bubble over the token.
 * The list stays in this client's memory: it is never put in a setting, a flag
 * or the chat, and a player's client is sent only the words being said.
 *
 * `npcSay` on the module's api is how another module lets a character speak;
 * `chronicleNpcSaid` is the hook every client hears when one does.
 */

import { FLAG_SCOPE, MODULE_ID } from './constants.mjs';
import { noticeText } from './_escape-html.mjs';
import { isAnsweringGM } from './_stash-relay.mjs';
import { chooseSpotlightToken, isTalkLive } from './_npc-presence.mjs';
import { TALK_FLAG, tokenPageId } from './npc-presence.mjs';
import { listeners, maySpeakAlone, pickLine, readPage } from './_npc-sayings.mjs';

const CHANNEL = `module.${MODULE_ID}`;
const MSG_TYPE = 'npc-said';
/** Called on every client with `{sceneId, tokenId}`, never the words. */
export const SAID_HOOK = 'chronicleNpcSaid';
const PAGES_A_READ = 100;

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

const isActiveGM = () => isAnsweringGM(game.user, game.users?.activeGM);

/** Every client listens; only the GM's ever reads or sends. */
export function registerNpcSayings() {
  game.socket.on(CHANNEL, onSocket);
  Hooks.on('canvasReady', () => { loadScene(); });
}

/** SyncManager module: the GM's side. */
export const npcSayings = {
  async init(client) {
    api = client;
    available = true;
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
  await load((canvas.scene?.tokens?.contents ?? []).map((td) => tokenPageId(td)));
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
}

/** A token's lines, read now if they weren't yet. @returns {Promise<object|null>} */
export async function linesFor(tokenDoc) {
  const id = tokenPageId(tokenDoc);
  if (!id) return null;
  if (!pages.has(id)) await load([id]);
  return pages.get(id) ?? null;
}

// ---- Speaking ---------------------------------------------------------------

/**
 * Let a character speak by themselves, if this is a good time for it.
 * @param {TokenDocument} tokenDoc
 * @param {{moment?: 'any'|'near'}} [when]
 * @returns {Promise<boolean>} whether they spoke. Never throws.
 */
export async function npcSay(tokenDoc, { moment = 'any' } = {}) {
  try {
    if (!isActiveGM() || !tokenDoc?.parent || busy) return false;
    busy = true;
    const page = await linesFor(tokenDoc);
    // Judged after the read: a token can be hidden while it was under way.
    if (!page || !maySpeakAlone({
      now: Date.now(),
      lastVoiceAt,
      lastSpokeAt: spokeAt.get(page.entityId),
      byHand: page.byHand,
      hidden: !!tokenDoc.hidden,
      playerOwned: !!tokenDoc.actor?.hasPlayerOwner,
      paused: !!game.paused,
      talkOn: (tokenDoc.parent.tokens?.contents ?? []).some((td) => isTalkLive(td.getFlag(FLAG_SCOPE, TALK_FLAG), Date.now())),
    })) return false;
    const fight = (game.combats?.contents ?? []).some((c) => c.started && c.scene?.id === tokenDoc.parent.id);
    const picked = pickLine(page.sayings, { moment, fight, round: rounds.get(page.entityId) });
    if (!picked || !speak(tokenDoc, picked.saying.line)) return false;
    rounds.set(page.entityId, picked.round);
    await said(page, picked.saying);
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
  speak(tokenDoc, saying.line, { pressed: true });
  rounds.set(page.entityId, [...(rounds.get(page.entityId) ?? []).filter((id) => id !== saying.id), saying.id]);
  await said(page, saying);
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
 * Show the bubble to everyone looking at the scene. Alone, a character speaks
 * only when somebody is there to hear it.
 */
function speak(tokenDoc, line, { pressed = false } = {}) {
  const at = { type: MSG_TYPE, sceneId: tokenDoc.parent.id, tokenId: tokenDoc.id };
  const { words, rest } = listeners(
    game.users.map((u) => ({ id: u.id, active: u.active, viewedScene: u.viewedScene })), at.sceneId, game.user.id,
  );
  const here = canvas?.scene?.id === at.sceneId;
  if (!pressed && !here && !words.length) return false;
  lastVoiceAt = Date.now();
  const id = tokenPageId(tokenDoc);
  if (id) spokeAt.set(id, lastVoiceAt);
  if (words.length) game.socket.emit(CHANNEL, { ...at, line }, { recipients: words });
  if (rest.length) game.socket.emit(CHANNEL, at, { recipients: rest });
  hear({ ...at, line });
  return true;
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

function onSocket(data, senderId) {
  // senderId comes from Foundry's server, so a player can't put words in an
  // NPC's mouth.
  if (data?.type !== MSG_TYPE || !game.users?.get(senderId)?.isGM) return;
  hear(data);
}

function hear({ sceneId, tokenId, line }) {
  if (typeof line === 'string') bubble(sceneId, tokenId, line);
  Hooks.callAll(SAID_HOOK, { sceneId, tokenId });
}

function bubble(sceneId, tokenId, line) {
  const token = canvas?.ready && canvas.scene?.id === sceneId ? canvas.tokens?.get(tokenId) : null;
  if (!token?.visible || token.document?.hidden) return;
  // Foundry writes the message into the bubble as HTML.
  const safe = line.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  Promise.resolve(canvas.hud?.bubbles?.say(token, safe, { cssClasses: ['chronicle-saying'], pan: false, requireVisible: true }))
    .catch((err) => console.warn('Chronicle: a speech bubble could not be drawn', err));
}
