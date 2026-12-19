/**
 * Chronicle Sync - the fight record, the Foundry side. On the active GM's
 * client only (so there is one copy): while a real fight is played it keeps a
 * compact record (turns, abilities, Stamina changes, conditions, Malice) and
 * sends the whole of it to Chronicle with `PUT /fights/:fightKey`, where the
 * campaign AI reads it. The rules are in _fight-record.mjs.
 *
 * Practice fights are never recorded. Nothing is shown to players, and a
 * failure is logged and retried at the next send. The in-progress record is
 * also kept in this GM's own client setting, so a reload mid-fight continues
 * it instead of starting over.
 */

import { log } from './logger.mjs';
import { FLAG_SCOPE, MODULE_ID } from './constants.mjs';
import { isPractice, practiceMessage } from './_fight-practice.mjs';
import { creatureSync } from './creature-forms.mjs';
import { CREATURE_FLAG } from './creature-sync.mjs';
import { HP_PATHS, firstHp, isDefeated } from './_spoils-prompt.mjs';
import { ENCOUNTER_TOKEN_FLAG, parseEncounter, tokenRef } from './_encounter-roster.mjs';
import { encounterPath } from './_encounter-list.mjs';
import { abilityUuidOf } from './_spell-fx.mjs';
import {
  FightRecord, FightSender, plain, sideFor, tierOf, staminaChange, trimDrafts, validFightKey,
} from './_fight-record.mjs';

const DRAFTS = 'fightRecordDrafts';
const MALICE_KEY = 'draw-steel.malice';
const MAX_TARGETS = 10;
const SEND_DELAY = 1000;
const DRAFT_DELAY = 1500;

const t = (key) => game.i18n.localize(`CHRONICLE.FightRecord.${key}`);

/** True on the one client that should record: the active GM. */
function isActiveGM() {
  return !!game.user?.isGM && !!game.users?.activeGM?.isSelf;
}

/** An actor's current Stamina, or null when it has none. */
function staminaOf(actor) {
  if (!actor) return null;
  const get = foundry.utils.getProperty;
  const paths = [creatureSync()?.staminaPaths?.()?.value, ...HP_PATHS].filter(Boolean);
  return firstHp(paths.map((p) => get(actor, p)));
}

const sameActor = (a, b) => !!a && !!b && (a === b || (!!a.uuid && a.uuid === b.uuid));

function combatantName(c) {
  return c?.name || c?.token?.name || c?.actor?.name || '';
}

/** A combatant as the record holds it. */
function describe(c) {
  const actor = c.actor ?? c.token?.actor ?? null;
  return {
    key: c.id,
    name: combatantName(c),
    side: sideFor({
      type: actor?.type,
      playerOwned: !!actor?.hasPlayerOwner,
      disposition: c.token?.disposition ?? actor?.prototypeToken?.disposition ?? null,
    }),
    hidden: !!(c.hidden || c.token?.hidden),
    pageId: String(actor?.getFlag?.(FLAG_SCOPE, CREATURE_FLAG) || actor?.getFlag?.(FLAG_SCOPE, 'entityId') || ''),
    down: isDefeated({ marked: c.isDefeated ?? c.defeated, hp: staminaOf(actor) }),
  };
}

/** The planned encounters a combat's tokens came from. */
function encounterIds(combat) {
  const ids = new Set();
  for (const c of combat.combatants) {
    const ref = tokenRef(c.token?.getFlag?.(FLAG_SCOPE, ENCOUNTER_TOKEN_FLAG));
    if (ref) ids.add(ref.encounterId);
  }
  return [...ids];
}

/** SyncManager module: no WebSocket messages, only Foundry hooks. */
export const fightRecorder = {
  _api: null,
  _hooks: [],
  _entries: new Map(),
  // Finished records Chronicle has not accepted yet, retried when the recorder starts again.
  _unsent: new Map(),
  _retrying: new Set(),
  // Fights this client joined past round 1: the record before it is not here, so none is made.
  _skipped: new Set(),
  _routeMissing: false,
  _draftTimer: null,

  init(api) {
    this.destroy();
    this._api = api;
    this._routeMissing = false;
    const on = (name, fn) => this._hooks.push([name, Hooks.on(name, fn)]);
    on('updateCombat', (combat, changed) => this._onUpdateCombat(combat, changed));
    on('deleteCombat', (combat) => this._onDeleteCombat(combat));
    on('createCombatant', (c) => this._onRoster(c.parent));
    on('deleteCombatant', (c) => this._onRoster(c.parent));
    on('updateCombatant', (c, changed) => this._onUpdateCombatant(c, changed));
    on('updateToken', (token, changed) => this._onUpdateToken(token, changed));
    on('createChatMessage', (message) => this._onChat(message));
    on('updateActor', (actor) => this._onUpdateActor(actor));
    on('createActiveEffect', (effect) => this._onEffect(effect, 'condition'));
    on('deleteActiveEffect', (effect) => this._onEffect(effect, 'condition_end'));
    on('updateSetting', (setting) => this._onSetting(setting));
    this._resume();
  },

  destroy() {
    for (const [name, id] of this._hooks) Hooks.off(name, id);
    this._hooks = [];
    // Written now, not after the delay, so a restart finds the latest record.
    if (this._entries.size || this._unsent.size) this._writeDrafts();
    for (const e of this._entries.values()) clearTimeout(e.timer);
    this._entries.clear();
    this._unsent.clear();
    this._retrying.clear();
    this._skipped.clear();
    clearTimeout(this._draftTimer);
    this._draftTimer = null;
    this._api = null;
  },

  onMessage() {},

  _enabled() {
    if (!this._api || this._routeMissing || !isActiveGM()) return false;
    try { return !!game.settings.get(MODULE_ID, 'fightRecords'); } catch { return false; }
  },

  /** Pick up fights already under way (a reload, or Chronicle connecting mid-fight). */
  _resume() {
    try {
      for (const raw of Object.values(game.settings.get(MODULE_ID, DRAFTS) ?? {})) {
        const rec = FightRecord.fromEnded(raw);
        if (rec) this._unsent.set(rec.id, rec);
      }
    } catch { /* no drafts to read */ }
    for (const combat of game.combats ?? []) this._ensure(combat);
    this._retryUnsent();
  },

  /** Send again the finished records an earlier run could not deliver. */
  async _retryUnsent() {
    for (const [id, rec] of [...this._unsent]) {
      if (!this._enabled() || this._api.state !== 'connected' || this._retrying.has(id)) continue;
      this._retrying.add(id);
      const api = this._api;
      try {
        const sender = new FightSender({
          put: (body) => api.put(`/fights/${encodeURIComponent(id)}`, body),
          ready: () => api.state === 'connected',
          onError: (err) => log.warn('Could not send a finished fight record to Chronicle; will try again later', err),
          onMissing: () => this._missing(),
        });
        if (await sender.send(rec) && this._unsent.get(id) === rec) {
          this._unsent.delete(id);
          this._saveDrafts();
        }
      } catch (err) {
        log.warn('Could not send a finished fight record', err);
      } finally {
        this._retrying.delete(id);
      }
    }
  },

  /** The entry for a combat that is being played for real, made when it first is; else null. */
  _ensure(combat) {
    if (!combat?.id) return null;
    const have = this._entries.get(combat.id);
    if (isPractice(combat, FLAG_SCOPE)) {
      if (have) this._drop(combat.id);
      return null;
    }
    if (have) return this._enabled() ? have : null;
    if (!this._enabled() || !validFightKey(combat.id) || !(combat.round >= 1) || this._skipped.has(combat.id)) return null;

    const scene = combat.scene ?? game.scenes?.get(combat._source?.scene) ?? null;
    let rec = null;
    try { rec = FightRecord.from(game.settings.get(MODULE_ID, DRAFTS)?.[combat.id]); } catch { rec = null; }
    const fresh = !rec;
    if (fresh && combat.round > 1) {
      // Sending a record that starts here would replace the real one Chronicle may hold.
      this._skipped.add(combat.id);
      log.info('A fight was already past round 1 when this client began recording; it is not recorded.');
      return null;
    }
    rec ??= new FightRecord({ id: combat.id, name: scene?.name || t('AFight'), scene: scene?.name });
    const api = this._api;
    const entry = {
      rec, timer: null, named: false, stamina: new Map(), malice: null,
      sender: new FightSender({
        put: (body) => api.put(`/fights/${encodeURIComponent(combat.id)}`, body),
        ready: () => api.state === 'connected',
        onError: (err, final) => log.warn(final ? 'Could not send a finished fight record to Chronicle' : 'Could not send a fight record to Chronicle; will try again', err),
        onMissing: () => this._missing(),
      }),
    };
    this._entries.set(combat.id, entry);
    this._refresh(entry, combat);
    entry.malice = game.actors?.malice?.value ?? null;
    if (fresh) {
      rec.setTurn(combat.round, '');
      rec.add({ kind: 'turn', label: `Round ${combat.round} begins` });
      this._turn(entry, combat);
    }
    this._touch(entry, SEND_DELAY);
    this._nameFromEncounter(entry, combat);
    return entry;
  },

  /** Combatants, hidden state and the planned encounter, as the table has them now. */
  _refresh(entry, combat) {
    const rec = entry.rec;
    rec.setCombatants(combat.combatants.map(describe));
    for (const c of combat.combatants) {
      const actor = c.actor ?? c.token?.actor;
      if (actor?.uuid && !entry.stamina.has(actor.uuid)) entry.stamina.set(actor.uuid, staminaOf(actor));
    }
    if (!rec.encounterId) {
      const ids = encounterIds(combat);
      if (ids.length === 1) rec.encounterId = ids[0];
    }
  },

  /** A single planned encounter names the fight; its name comes from Chronicle once. */
  async _nameFromEncounter(entry, combat) {
    const id = entry.rec.encounterId || (encounterIds(combat).length === 1 ? encounterIds(combat)[0] : '');
    if (!id || entry.named || !this._api) return;
    entry.named = true;
    try {
      const enc = parseEncounter(await this._api.get(encounterPath(id)));
      if (enc?.name && this._entries.get(entry.rec.id) === entry) entry.rec.name = plain(enc.name, 120);
    } catch (err) {
      log.debug('A fight record could not read its planned encounter', err?.message);
    }
  },

  /** Note whose turn it is when that changed. */
  _turn(entry, combat) {
    const rec = entry.rec;
    const cur = combat.combatant?.id ?? '';
    if (!cur || cur === rec.turn) return;
    rec.setTurn(combat.round, cur);
    rec.add({ kind: 'turn', who: cur, label: `${combatantName(combat.combatant)}'s turn` });
  },

  _onUpdateCombat(combat, changed) {
    const entry = this._ensure(combat);
    if (!entry) return;
    this._refresh(entry, combat);
    const rec = entry.rec;
    if ('round' in changed && combat.round > rec.round) {
      rec.setTurn(combat.round, '');
      rec.add({ kind: 'turn', label: `Round ${combat.round} begins` });
      this._turn(entry, combat);
      // A round ending is when the AI gets the record so far.
      this._touch(entry, SEND_DELAY);
      return;
    }
    if ('turn' in changed || 'round' in changed) this._turn(entry, combat);
    this._touch(entry);
  },

  _onRoster(combat) {
    const entry = combat && this._entries.get(combat.id);
    if (!entry || !this._enabled()) return;
    this._refresh(entry, combat);
    this._touch(entry);
  },

  _onUpdateCombatant(c, changed) {
    const entry = this._entries.get(c.parent?.id);
    if (!entry || !this._enabled()) return;
    if ('hidden' in changed) {
      this._refresh(entry, c.parent);
      this._touch(entry, SEND_DELAY);
    }
    if (!('defeated' in changed)) return;
    this._setDown(entry, c, !!changed.defeated);
    this._touch(entry);
  },

  /** A token hidden or shown in a recorded fight changes its combatant's `hidden`. */
  _onUpdateToken(token, changed) {
    if (!('hidden' in changed) || !this._entries.size || !this._enabled()) return;
    for (const entry of this._entries.values()) {
      const combat = game.combats?.get(entry.rec.id);
      if (!combat?.combatants.some((c) => c.tokenId === token.id)) continue;
      this._refresh(entry, combat);
      this._touch(entry, SEND_DELAY);
    }
  },

  /** One `down` or `up` event, however many things said so. */
  _setDown(entry, c, down) {
    if (!entry.rec.setDown(c.id, down)) return;
    entry.rec.add({ kind: down ? 'down' : 'up', who: c.id, label: `${combatantName(c)} is ${down ? 'down' : 'back up'}` });
  },

  async _onDeleteCombat(combat) {
    const entry = this._entries.get(combat?.id);
    if (!entry) return;
    clearTimeout(entry.timer);
    if (isPractice(combat, FLAG_SCOPE) || !this._enabled()) return this._drop(combat.id);
    try {
      this._refresh(entry, combat);
      entry.rec.end();
      const sent = await entry.sender.send(entry.rec);
      // A record that could not be delivered is kept to try again at the next start.
      if (!sent && !this._routeMissing) this._unsent.set(entry.rec.id, entry.rec);
    } catch (err) {
      log.warn('Could not finish a fight record', err);
    } finally {
      // Held in memory until the final send settled; it is let go either way.
      this._drop(combat.id);
    }
  },

  _drop(id) {
    const entry = this._entries.get(id);
    if (entry) clearTimeout(entry.timer);
    this._entries.delete(id);
    this._saveDrafts();
  },

  _missing() {
    this._routeMissing = true;
    this._api?.dropLastErrorLogEntry?.({ status: 404, path: /\/fights\// });
    log.info('This Chronicle keeps no fight records yet; fights stay in Foundry.');
    this._dropAll();
  },

  _dropAll() {
    for (const e of this._entries.values()) clearTimeout(e.timer);
    this._entries.clear();
    this._saveDrafts();
  },

  /** Keep the draft, and send after `sendIn` ms when given. */
  _touch(entry, sendIn) {
    this._saveDrafts();
    if (sendIn == null) return;
    clearTimeout(entry.timer);
    entry.timer = setTimeout(() => this._sendNow(entry), sendIn);
  },

  /**
   * The send, with the roster and hidden state as they are at this moment.
   * A client that is no longer the active GM sends nothing and lets go of its
   * records; the one that is now active has its own.
   */
  _sendNow(entry) {
    if (this._entries.get(entry.rec.id) !== entry) return;
    if (!this._enabled()) {
      if (!isActiveGM()) this._dropAll();
      return;
    }
    const combat = game.combats?.get(entry.rec.id);
    if (combat) this._refresh(entry, combat);
    entry.sender.send(entry.rec).catch((err) => log.warn('Could not send a fight record', err));
  },

  /** The running records, kept in this GM's own client setting so a reload continues them. */
  _saveDrafts() {
    clearTimeout(this._draftTimer);
    this._draftTimer = setTimeout(() => this._writeDrafts(), DRAFT_DELAY);
  },

  _writeDrafts() {
    const drafts = {};
    for (const [id, rec] of this._unsent) drafts[id] = rec.toJSON();
    for (const [id, e] of this._entries) drafts[id] = e.rec.toJSON();
    try {
      game.settings.set(MODULE_ID, DRAFTS, trimDrafts(drafts)).catch((err) => log.debug('Could not keep fight drafts', err?.message));
    } catch (err) {
      log.debug('Could not keep fight drafts', err?.message);
    }
  },

  /** The entry and combatants for an actor (and token, when known) in a fight being recorded. */
  _find(match) {
    const out = [];
    for (const entry of this._entries.values()) {
      const combat = game.combats?.get(entry.rec.id);
      if (!combat) continue;
      const hits = combat.combatants.filter((c) => match(c, c.actor ?? c.token?.actor ?? null));
      if (hits.length) out.push({ entry, combat, hits });
    }
    return out;
  },

  /** The key of the combatant a card's target part names, or ''. */
  _targetKey(combat, part) {
    const tokenId = part.token?.id ?? globalThis.fromUuidSync?.(part.targetUuid ?? part.target ?? '', { strict: false })?.id;
    const actor = part.actorTarget ?? null;
    const hit = combat.combatants.find((c) => (tokenId && c.tokenId === tokenId) || (actor && sameActor(c.actor, actor)));
    return hit?.id ?? '';
  },

  _onChat(message) {
    if (!this._entries.size || !this._enabled()) return;
    // A whisper or blind roll is the GM's own business.
    if (message?.blind || message?.whisper?.length || practiceMessage(message, FLAG_SCOPE)) return;
    const speaker = message?.speaker ?? {};
    const found = this._find((c, actor) => (speaker.token && c.tokenId === speaker.token) || (!speaker.token && speaker.actor && actor?.id === speaker.actor))[0];
    if (!found) return;
    const uuid = abilityUuidOf(message);
    // A plain roll is already in Chronicle's roll log; only an ability's card is a fight event.
    if (!uuid) return;
    let name = '';
    try { name = globalThis.fromUuidSync?.(uuid)?.name ?? ''; } catch { name = ''; }
    const label = name || plain(message.flavor, 120) || t('ARoll');
    const roll = message.rolls?.[0] ?? null;
    const { entry, combat, hits } = found;
    const targets = [];
    for (const part of message.system?.parts ?? []) {
      if (part?.type !== 'targetResult') continue;
      const key = this._targetKey(combat, part);
      if (key && !targets.includes(key)) targets.push(key);
      if (targets.length >= MAX_TARGETS) break;
    }
    const base = {
      kind: 'ability', who: hits[0].id, label,
      total: roll ? roll.total : null, tier: roll ? tierOf(roll) : null,
    };
    for (const target of targets.length ? targets : ['']) entry.rec.add({ ...base, target });
    this._touch(entry);
  },

  _onUpdateActor(actor) {
    if (!this._entries.size || !this._enabled()) return;
    const now = staminaOf(actor);
    for (const { entry, hits } of this._find((c, a) => sameActor(a, actor))) {
      const was = entry.stamina.get(actor.uuid);
      entry.stamina.set(actor.uuid, now);
      const change = staminaChange(was, now);
      if (!change) continue;
      // One Stamina change per actor, however many tokens share it.
      entry.rec.add({
        kind: change.kind, who: hits[0].id, amount: change.amount, left: change.left,
        label: `${combatantName(hits[0])}: Stamina ${was} to ${now}`,
      });
      for (const c of hits) this._setDown(entry, c, isDefeated({ marked: c.isDefeated ?? c.defeated, hp: now }));
      this._touch(entry);
    }
  },

  _onEffect(effect, kind) {
    if (!this._entries.size || !this._enabled()) return;
    const actor = effect?.parent;
    const statuses = [...(effect?.statuses ?? [])].filter((s) => s !== 'dead');
    if (!actor || !statuses.length) return;
    for (const { entry, hits } of this._find((c, a) => sameActor(a, actor))) {
      // Once per actor, on its first combatant, however many tokens share it.
      for (const id of statuses) {
        const label = statuses.length === 1 ? (effect.name || id) : (game.i18n.localize(CONFIG.statusEffects?.find?.((s) => s.id === id)?.name ?? '') || id);
        entry.rec.add({ kind, who: hits[0].id, label });
      }
      this._touch(entry);
    }
  },

  _onSetting(setting) {
    if (setting?.key !== MALICE_KEY || !this._entries.size || !this._enabled()) return;
    let value = setting.value;
    if (typeof value === 'string') { try { value = JSON.parse(value); } catch { value = null; } }
    const n = Number(typeof value === 'object' && value ? value.value : value);
    if (!Number.isFinite(n)) return;
    // Malice belongs to the active Combat; with a practice fight active it is nobody's here.
    const entry = this._entries.get(game.combats?.active?.id);
    if (!entry || entry.malice === n) return;
    entry.malice = n;
    entry.rec.add({ kind: 'malice', amount: n, label: `Malice ${n}` });
    this._touch(entry);
  },
};
