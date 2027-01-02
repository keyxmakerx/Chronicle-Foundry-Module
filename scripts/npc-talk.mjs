/**
 * Chronicle Sync - a talk with an NPC on the Foundry table
 *
 * Chronicle runs the talk and draws both sides of it; its drawing is vendored
 * unchanged (vendor/chronicle/npc_talk_view.js). This puts it over the map:
 * the Director's side on a client that holds the key, and on a player's the
 * side Chronicle shows that player, read through the active GM's client
 * (_npc-talk-relay.mjs). Nothing of a talk is written to a setting, a flag or
 * the chat.
 *
 * It follows Chronicle's own page script: the Director or a player can step
 * away, a pill leads back, and being asked to roll brings the talk back.
 */

import { MODULE_ID } from './constants.mjs';
import { getSetting, getUserMappings } from './settings.mjs';
import { log } from './logger.mjs';
import { currentMotion } from './motion.mjs';
import { loadVendored, loadVendoredStyles } from './vendor-chronicle.mjs';
import { PendingRequests, isAnsweringGM } from './_stash-relay.mjs';
import { decryptReply, encryptReply, generateRequestKeys } from './_stash-crypto.mjs';
import { makeAskLimiter } from './_quest-relay.mjs';
import { isRequestId } from './_trackers-relay.mjs';
import { TALKS_HOOK, talks } from './_npc-talk-open.mjs';
import {
  TALK_MSG, TALK_WS, directorPath, isTalkMessage, keepPicture, pictureURL, planTalkAsk, readTalkReply, refusal, talkReply,
} from './_npc-talk-relay.mjs';

const { ApplicationV2 } = foundry.applications.api;
const CHANNEL = `module.${MODULE_ID}`;
const AWAY_KEY = 'chronicle-sync.talk-away';

const t = (key, data) => (data ? game.i18n.format(`CHRONICLE.Talk.${key}`, data) : game.i18n.localize(`CHRONICLE.Talk.${key}`));
const isActiveGM = () => isAnsweringGM(game.user, game.users?.activeGM);

/** @type {import('./api-client.mjs').ChronicleAPI|null} */
let api = null;
/** Whether Chronicle has talks here: a system with negotiation rules, on a Chronicle new enough. */
let known = false;

const askLimit = makeAskLimiter();
// Chronicle throws a roll's dice once, so its answer is waited for a good while.
const pending = new PendingRequests({ timeoutMs: 20000 });
/** Each waiting request's private key, by request id. */
const keys = new Map();

// ---- Asking Chronicle ----------------------------------------------------------------

/** A player's ask, through the active GM's client. @returns {Promise<{status: number, body: object}>} */
async function askGM(what, body) {
  if (!game.users.activeGM) return { status: 503, body: { message: t('NoGM') } };
  const pair = await generateRequestKeys();
  const { id, promise } = pending.create();
  keys.set(id, pair.privateKey);
  try {
    // No user id goes along: the GM's client takes the asker from the socket layer.
    game.socket.emit(CHANNEL, { type: TALK_MSG.ASK, requestId: id, publicKey: pair.publicJwk, do: what, body });
    const res = readTalkReply(what === 'roll', await promise);
    const view = what === 'roll' ? res.body.talk : res.body;
    if (view?.picture !== undefined) view.picture = drawn('player', view.picture);
    return res;
  } finally {
    keys.delete(id);
  }
}

function settleSealed(data) {
  const key = isRequestId(data.requestId) ? keys.get(data.requestId) : null;
  if (!key) return;
  decryptReply(key, data.envelope).then(
    (reply) => pending.settle(data.requestId, reply),
    () => pending.settle(data.requestId, null),
  );
}

/** The GM's side: do what a player asked, as that player's own member. */
async function answerPlayer(data, senderId) {
  if (!isActiveGM() || !askLimit(senderId)) return;
  const plan = planTalkAsk(data, { senderId, senderIsGM: game.users.get(senderId)?.isGM === true, mappings: getUserMappings() });
  if (!plan.ok && plan.code === 'bad_request') return;
  let reply;
  if (!plan.ok) reply = { ok: false, status: 404 };
  else if (!api) reply = { ok: false, status: 503 };
  else {
    try {
      reply = talkReply(plan, { body: await (plan.method === 'POST' ? api.post(plan.path, plan.body) : api.get(plan.path)) });
    } catch (err) {
      expected(plan.path, err);
      reply = talkReply(plan, { error: err });
    }
  }
  try {
    const envelope = await encryptReply(data.publicKey, reply);
    game.socket.emit(CHANNEL, { type: TALK_MSG.REPLY, requestId: data.requestId, toUserId: senderId, envelope }, { recipients: [senderId] });
  } catch (err) {
    console.warn('Chronicle: could not seal a talk for a player', err?.message);
  }
}

/** A refusal is an ordinary answer here, not a fault for the sync log. */
function expected(path, err) {
  if (err?.status >= 400 && err.status < 500) api?.dropLastErrorLogEntry?.({ path, status: err.status });
}

/** The Director's side, as Chronicle's drawing asks for it under `/talk`. */
async function askChronicle(rest, method, body) {
  const path = directorPath(rest);
  if (!path || !api) return { status: 502, body: {} };
  try {
    const view = await (method === 'POST' ? api.post(path, body ?? {}) : api.get(path));
    if (view?.entityId) {
      // Its own link would take Foundry's page to Chronicle.
      delete view.link;
      view.picture = drawn(view.entityId, view.picture);
    }
    return { status: 200, body: view };
  } catch (err) {
    expected(path, err);
    return { status: Number(err?.status) || 502, body: { message: refusal(err) } };
  }
}

/** The picture each open screen shows, so a fresh link to the same one doesn't load it again. */
const pictures = new Map();
function drawn(who, path) {
  const url = keepPicture(pictures.get(who), pictureURL(path, getSetting('apiUrl')));
  pictures.set(who, url);
  return url;
}

// ---- Chronicle's drawing -------------------------------------------------------------

const campaign = () => String(getSetting('campaignId') || '');
let loading = null;

/** Load Chronicle's drawing once and answer its requests. @returns {Promise<object>} its `talkView` */
function loadView() {
  loading ??= (async () => {
    await loadVendoredStyles(['npc_talk.css']);
    const shim = await loadVendored(['hovercard.js', 'npc_talk_view.js']);
    shim.notify = (message, kind) => ui.notifications[kind === 'error' ? 'error' : 'info'](message || t('Failed'));
    shim.reducedMotion = () => currentMotion() !== 'full';
    const prefix = `/campaigns/${encodeURIComponent(campaign())}/talk`;
    shim.setRoute(prefix, (url, method, body) => {
      const rest = url.slice(prefix.length);
      if (game.user.isGM) return askChronicle(rest, method, body);
      if (method === 'POST' && (rest === '/hand' || rest === '/roll')) return askGM(rest.slice(1), body);
      return { status: 404, body: {} };
    });
    return shim.talkView;
  })();
  loading.catch(() => { loading = null; });
  return loading;
}

// ---- The talk over the map -----------------------------------------------------------

let stage = null;
let side = '';
let pill = null;
let now = null;
let asked = 0;

const mark = (m) => `${m.entityId || m.name || ''}|${m.ask?.id ?? ''}`;
function isAway(m) {
  let was = '';
  try { was = sessionStorage.getItem(AWAY_KEY) || ''; } catch { /* private window */ }
  if (!was) return false;
  const cut = was.lastIndexOf('|');
  const ask = m.ask?.id ?? '';
  return was.slice(0, cut) === String(m.entityId || m.name || '') && (!ask || ask === was.slice(cut + 1));
}
function setAway(v) {
  try { if (v) sessionStorage.setItem(AWAY_KEY, v); else sessionStorage.removeItem(AWAY_KEY); } catch { /* private window */ }
}

/** Keep the talk over the map alone: Foundry's sidebar stays in use, and a bar at the top stays clear of the words. */
function fit() {
  const root = stage?.root;
  if (!root) return;
  const wide = window.innerWidth;
  const sidebar = document.querySelector('#ui-right, #sidebar')?.getBoundingClientRect();
  root.style.right = `${sidebar?.width && sidebar.left > wide / 2 ? Math.round(wide - sidebar.left) : 0}px`;
  const bar = document.querySelector('.scr-bar')?.getBoundingClientRect();
  root.style.setProperty('--cs-talk-top', `${bar?.height && bar.top < 60 ? Math.round(bar.bottom) : 0}px`);
}

function dropStage() {
  if (stage) {
    window.removeEventListener('resize', fit);
    stage.watch?.disconnect();
    stage.view.destroy();
  }
  stage = null;
  side = '';
}

function raise(view, m) {
  const sidebar = document.getElementById('sidebar');
  const inert = sidebar?.inert === true;
  pictures.delete(m.director ? m.entityId : 'player');
  const made = m.director ? view.director(campaign(), m.entityId, { away: stepAway }) : view.player(campaign(), stepAway);
  // The drawing closes off what it covers on a Chronicle page, and Foundry's
  // sidebar has the same id as Chronicle's. Here it stands beside the talk.
  if (sidebar) sidebar.inert = inert;
  stage = { view: made, root: document.querySelector('body > .tks-stage'), watch: null };
  fit();
  window.addEventListener('resize', fit);
  const right = document.querySelector('#ui-right, #sidebar');
  if (right && globalThis.ResizeObserver) {
    stage.watch = new ResizeObserver(fit);
    stage.watch.observe(right);
  }
}

function stepAway() {
  if (!now) return;
  setAway(mark(now));
  dropStage();
  showPill();
}

function showPill() {
  pill?.remove();
  pill = document.createElement('button');
  pill.type = 'button';
  pill.className = 'tks-pill';
  pill.textContent = t('Back');
  pill.addEventListener('click', () => { setAway(''); refresh(); });
  document.body.append(pill);
}

/** What is on for this client: `{on}` or the Director's `{entityId}`; null keeps what is on screen. */
async function read() {
  if (!game.user.isGM) {
    const { status, body } = await askGM('look');
    if (status === 200) return body;
    return status === 403 || status === 404 ? { on: false } : null;
  }
  if (!api) return null;
  try {
    const { entityId } = await api.get('/talk') ?? {};
    setKnown(true);
    return entityId ? { on: true, director: true, entityId } : { on: false };
  } catch (err) {
    expected('/talk', err);
    if (err?.status !== 404 && err?.status !== 403) return null;
    setKnown(false);
    return { on: false };
  }
}

function setKnown(v) {
  if (v === known) return;
  known = v;
  Hooks.callAll(TALKS_HOOK);
}

/** Read again and put the screen right. */
async function refresh() {
  if (!campaign()) return;
  const mine = ++asked;
  try {
    const m = await read();
    if (!m || mine !== asked) return;
    if (!m.on) {
      now = null;
      setAway('');
      pill?.remove();
      // A roll still on show stays until its player closes it.
      if (stage?.view.ended) stage.view.ended(dropStage); else dropStage();
      return;
    }
    const view = await loadView();
    if (mine !== asked) return;
    now = m;
    if (isAway(m)) { dropStage(); showPill(); return; }
    setAway('');
    pill?.remove();
    const want = m.director ? m.entityId : 'player';
    if (side !== want) {
      dropStage();
      raise(view, m);
      side = want;
    }
    stage.view.show(m);
  } catch (err) {
    // The next change tries again.
    log.debug('The talk could not be shown', err);
  }
}

/** A talk, or the state one is kept in, changed: this client's screens read again. */
function changed() {
  refresh();
  window.dispatchEvent(new CustomEvent('chronicle:talk-changed'));
}

const knock = () => { if (isActiveGM()) game.socket.emit(CHANNEL, { type: TALK_MSG.CHANGED }); };

/** The GM side, a SyncManager module: follows Chronicle and tells the players' clients. */
export class TalkRelay {
  async init(client) {
    api = client;
  }

  destroy() {
    api = null;
    dropStage();
    pill?.remove();
  }

  /** On connecting and after a lost connection. */
  async onInitialSync() {
    changed();
    knock();
  }

  /** @param {object} msg - a Chronicle WebSocket message */
  onMessage(msg) {
    if (msg?.type === 'system_state.changed') {
      // The same negotiation can be changed on the NPC's page. Only open screens read it again.
      stage?.view.show(now);
      window.dispatchEvent(new CustomEvent('chronicle:talk-changed'));
      return;
    }
    if (msg?.type !== TALK_WS) return;
    changed();
    // Only Directors' screens differ: telling players would tell them that much.
    if (msg.requiresDm !== true) knock();
  }
}

/** Listen on every client, and show a talk that is already on. Called once at ready. */
export function registerTalks() {
  talks.can = () => known && !!api && game.user.isGM;
  talks.open = openTalk;
  game.socket.on(CHANNEL, (data, senderId) => {
    if (!isTalkMessage(data)) return;
    if (data.type === TALK_MSG.ASK) { answerPlayer(data, senderId); return; }
    // Notices and answers count only from a GM, so a player cannot forge one.
    if (game.users.get(senderId)?.isGM !== true) return;
    if (data.type === TALK_MSG.CHANGED) { if (!game.user.isGM) changed(); }
    else if (data.toUserId === game.user.id) settleSealed(data);
  });
  // The drawing says so when something it did may have changed the talk.
  window.addEventListener('chronicle:talk-did', () => refresh());
  if (game.user.isGM) return;
  Hooks.on('userConnected', (user, connected) => { if (connected && user?.isGM) refresh(); });
  refresh();
}

// ---- One NPC's box, before and during its talk ------------------------------------------

class TalkWindow extends ApplicationV2 {
  static DEFAULT_OPTIONS = {
    classes: ['chronicle-talk-window'],
    window: { resizable: true, minimizable: true, icon: 'fa-solid fa-comments' },
    position: { width: 1000, height: 700 },
  };

  #view = null;

  constructor(entityId, name) {
    super({ id: `chronicle-talk-${entityId}`, window: { title: name ? t('WindowTitle', { name }) : t('Open') } });
    this.entityId = entityId;
  }

  /** @override */
  async _renderHTML() {
    return loadView();
  }

  /** @override Drawn once; the box follows the talk by itself after that. */
  _replaceHTML(view, content) {
    if (this.#view) return;
    const box = document.createElement('div');
    box.className = 'tks tks-box tks-dir';
    content.replaceChildren(box);
    pictures.delete(this.entityId);
    this.#view = view.director(campaign(), this.entityId, { host: box });
  }

  /** @override */
  _onClose(options) {
    this.#view?.destroy();
    this.#view = null;
    super._onClose?.(options);
  }
}

/** Open the talk of one NPC's page. Director only. */
async function openTalk(entityId, name = '') {
  if (!talks.can() || !/^[A-Za-z0-9-]{1,64}$/.test(String(entityId ?? ''))) return;
  const open = foundry.applications.instances?.get(`chronicle-talk-${entityId}`);
  try {
    if (open) open.bringToFront();
    else await new TalkWindow(entityId, name).render({ force: true });
  } catch (err) {
    console.warn('Chronicle: the talk could not be opened', err);
    ui.notifications.error(t('Failed'));
  }
}
