/**
 * Chronicle Sync - the level-up hold (every client)
 *
 * Chronicle lets one side at a time level a hero up. On the GM's client a
 * call goes to Chronicle directly, as the GM; on a player's it goes to the
 * active GM over the module socket, and the GM's client calls Chronicle as
 * that player's own member (_level-up-hold.mjs holds who may ask what).
 * Answers carry no secrets, so they are not encrypted; the asking client
 * takes one only from a GM, addressed to it.
 */

import { APPLY_OPTION, FLAG_SCOPE } from './constants.mjs';
import { findLinked } from './_link-fence.mjs';
import { getUserMappings } from './settings.mjs';
import { SOCKET_CHANNEL } from './stash-sync.mjs';
import { PendingRequests, chronicleUserFor, isAnsweringGM } from './_stash-relay.mjs';
import { makeAskLimiter } from './_quest-relay.mjs';
import { HOLD_MESSAGE, HEARTBEAT_MS, guardsClassWrite, holdBar, holdOutcome, planHoldCall, sanitizeHoldRequest } from './_level-up-hold.mjs';

const askLimit = makeAskLimiter();
const pending = new PendingRequests({ timeoutMs: 10000 });
const t = (key, data) => (data ? game.i18n.format(`CHRONICLE.LevelUpHold.${key}`, data) : game.i18n.localize(`CHRONICLE.LevelUpHold.${key}`));

/** @type {LevelUpHoldSync|null} */
let instance = null;

/**
 * One call: GM direct, player through the active GM. Resolves with
 * `{status, body}`; no answer is status 504.
 */
export async function holdRequest(req) {
  if (game.user.isGM) {
    if (!instance?._api) return { status: 503, body: null };
    return instance.run(req, null, true);
  }
  if (!game.users.activeGM) return { status: 503, body: null };
  const { id, promise } = pending.create();
  game.socket.emit(SOCKET_CHANNEL, { type: HOLD_MESSAGE, requestId: id, action: req.action, characterId: req.characterId });
  const reply = await promise;
  return reply?.error ? { status: 504, body: null } : reply;
}

/** Listen on the module socket. Called once at ready, on every client. */
export function registerLevelUpHoldSocket() {
  game.socket.on(SOCKET_CHANNEL, (data, senderId) => {
    if (data?.type !== HOLD_MESSAGE) return;
    if (data.action === 'reply') {
      if (game.users.get(senderId)?.isGM === true && data.toUserId === game.user.id && typeof data.requestId === 'string') {
        pending.settle(data.requestId, { status: Number(data.status) || 502, body: data.body ?? null });
      }
      return;
    }
    if (isAnsweringGM(game.user, game.users.activeGM)) instance?.handleRequest(data, senderId);
  });
}

export class LevelUpHoldSync {
  constructor() {
    this._api = null;
    instance = this;
  }

  async init(api) { this._api = api; }

  destroy() { if (instance === this) instance = null; }

  /** Answer one player's request as the member matched to the socket's sender, who must own the hero. */
  async handleRequest(data, senderId) {
    const req = sanitizeHoldRequest(data);
    if (!req) return;
    const reply = (status, body) => game.socket.emit(SOCKET_CHANNEL,
      { type: HOLD_MESSAGE, action: 'reply', requestId: req.requestId, toUserId: senderId, status, body },
      { recipients: [senderId] });
    const user = game.users.get(senderId);
    if (!user || user.isGM) return reply(403, null);
    if (!askLimit(senderId)) return;
    if (!this._api) return reply(503, null);
    const acting = chronicleUserFor(getUserMappings(), senderId);
    const actor = findLinked(game.actors, req.characterId, FLAG_SCOPE);
    if (!acting || !actor || !actor.testUserPermission(user, 'OWNER')) return reply(403, null);
    const res = await this.run(req, acting, false);
    return reply(res.status, res.body);
  }

  /** One call to Chronicle; a failure is its status, never a throw. */
  async run(req, actingUserId, isGM) {
    const call = planHoldCall(req, actingUserId, isGM);
    try {
      let data;
      if (call.method === 'GET') data = await this._api.get(call.path);
      else if (call.method === 'DELETE') data = await this._api.fetch(call.path, { method: 'DELETE', body: JSON.stringify(call.body) });
      else if (call.method === 'PUT') data = await this._api.put(call.path, call.body);
      else data = await this._api.post(call.path, call.body);
      return { status: call.method === 'DELETE' ? 204 : 200, body: data ?? null };
    } catch (err) {
      // A status read that 404s means "no hold here", not a failure.
      if (err?.status === 404 && call.method === 'GET') this._api.dropLastErrorLogEntry?.({ path: call.path, status: 404 });
      return { status: err?.status || 502, body: null };
    }
  }
}

/**
 * Take the hero's hold for a level-up this client is about to open, and keep
 * it while `isOpen()` says the level-up window is. Returns `{ok, stop}`: not
 * ok means the level-up must not start (the other side holds it, Chronicle
 * cannot be reached, or this person may not). A hold lost mid-way (taken over
 * or lapsed) calls `onLost`. An older Chronicle without the hold is ok, with
 * nothing to keep.
 * @param {string} characterId
 * @param {{takeover?: boolean, isOpen: () => boolean, onLost: () => void}} opts
 */
export async function takeHold(characterId, { takeover = false, isOpen, onLost, onStop = null }) {
  const first = holdOutcome(await holdRequest({ action: 'take', characterId, takeover }));
  if (first === 'other') {
    // The GM is asked whether to take over; a player is told to wait.
    if (!game.user.isGM) ui.notifications?.warn(t('Held'));
    return { ok: false, outcome: first, stop: async () => {} };
  }
  if (first === 'refused') {
    ui.notifications?.warn(t('Refused'));
    return { ok: false, outcome: first, stop: async () => {} };
  }
  if (first === 'unreachable') {
    ui.notifications?.warn(t('Unreachable'));
    return { ok: false, outcome: first, stop: async () => {} };
  }
  if (first === 'absent') return { ok: true, outcome: first, stop: async () => {} };

  let done = false;
  let idle = 0;
  const stop = async () => {
    if (done) return;
    done = true;
    clearInterval(timer);
    onStop?.();
    await holdRequest({ action: 'release', characterId });
  };
  const timer = setInterval(async () => {
    if (done) return;
    // A window slow to draw is not a closed one: give it a few beats.
    if (!isOpen() && ++idle >= 3) { await stop(); return; }
    if (isOpen()) idle = 0;
    const out = holdOutcome(await holdRequest({ action: 'renew', characterId }));
    // A hold lost to someone else must stop this level-up; a blip is retried.
    if (out === 'other' || out === 'refused') {
      done = true;
      clearInterval(timer);
      onStop?.();
      onLost();
    }
  }, HEARTBEAT_MS);
  return { ok: true, outcome: first, stop };
}

/** The last answer about each hero, by Chronicle page id: `{state, at}`. */
const seen = new Map();

/**
 * Heroes Chronicle answered 404 for: an older Chronicle without holds, or a
 * page that is gone. Neither changes within a session, so asking again on
 * every sheet draw would only fill the error log.
 */
const absent = new Set();

const LINE = 'chronicle-hold-bar';

/** Ask whether Chronicle holds this hero and remember the answer. Returns whether the bar changed. */
async function refreshHold(actor) {
  const id = actor?.getFlag?.(FLAG_SCOPE, 'entityId');
  if (!id || absent.has(id)) return false;
  const before = !!holdBar(seen.get(id), Date.now());
  const res = await holdRequest({ action: 'status', characterId: id });
  if (holdOutcome(res) === 'absent') absent.add(id);
  if (holdOutcome(res) === 'absent' || holdOutcome(res) === 'unreachable') seen.delete(id);
  else seen.set(id, { state: res.body, at: Date.now() });
  return before !== !!holdBar(seen.get(id), Date.now());
}

/**
 * While Chronicle holds a hero's level-up, a class's name or level cannot be
 * changed here, and the sheet says why (GM: with a Take over button). The
 * answer is read when a sheet draws, so one older than a minute guards nothing.
 * Called once at ready, on every client.
 */
export function registerHoldGuard() {
  Hooks.on('preUpdateItem', (item, changes, options, userId) => {
    if (userId !== game.user.id || options?.[APPLY_OPTION]) return true;
    const actor = item?.parent;
    const id = actor?.getFlag?.(FLAG_SCOPE, 'entityId');
    if (!id || !holdBar(seen.get(id), Date.now())) return true;
    if (!guardsClassWrite(item, changes, [])) return true;
    ui.notifications?.warn(t('Locked'));
    return false;
  });
  const onRender = (app, html) => {
    const actor = app?.actor ?? app?.document;
    const root = html instanceof HTMLElement ? html : html?.[0];
    if (!actor || !root || !actor.isOwner) return;
    const id = actor.getFlag?.(FLAG_SCOPE, 'entityId');
    if (!id) return;
    root.querySelector(`.${LINE}`)?.remove();
    const bar = holdBar(seen.get(id), Date.now());
    if (!bar) {
      // Ask again; a sheet draws once more only if the answer changed.
      refreshHold(actor).then((changed) => { if (changed) app.render?.({ force: true }); }).catch(() => {});
      return;
    }
    const line = document.createElement('div');
    line.className = `${LINE} chronicle-finish-hero`;
    const text = document.createElement('span');
    text.textContent = game.i18n.format('CHRONICLE.LevelUpHold.Bar', { name: actor.name });
    line.append(text);
    if (game.user.isGM) {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = t('TakeOver');
      button.addEventListener('click', async (event) => {
        event.preventDefault();
        const res = await holdRequest({ action: 'release', characterId: id });
        seen.delete(id);
        if (holdOutcome(res) === 'unreachable') ui.notifications?.warn(t('Unreachable'));
        app.render?.({ force: true });
      });
      line.append(button);
    }
    (root.querySelector('.window-content') ?? root).prepend(line);
  };
  Hooks.on('renderActorSheet', onRender);
  Hooks.on('renderActorSheetV2', onRender);
}
