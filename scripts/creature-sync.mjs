/**
 * Chronicle Sync - Creature sync (Chronicle creature pages to Foundry NPC actors)
 *
 * Every creature page becomes an NPC actor in the "Chronicle: Creatures"
 * folder, as characters do: on connect and as soon as a page is written, and
 * then follows every change to its stat block. A big first batch is asked
 * about first, and a GM can choose to have actors only for pages a fight
 * places (`ensureActor`) or the DM sends with "Add to Foundry" (`creature_add`
 * in the change feed, _creature-add.mjs); _creature-bring-in.mjs decides.
 * Deleting an actor asks whether to stop bringing that page in; a stopped page
 * stays out until it is used again. Chronicle owns the stat block;
 * Foundry owns only the fields the system's preset lists in
 * `foundry_pull_fields` (current Stamina and conditions for Draw Steel), and
 * sends those back only for a page whose director turned it on (the page's
 * `foundry` system state). A page removed from Chronicle only unlinks its
 * actor; nothing is deleted. Active GM only, behind the `syncCreatures`
 * setting. Conversions live in _creature-fields.mjs. Under the Draw Steel
 * system the page's abilities become the actor's ability items
 * (_creature-abilities.mjs), so the system rolls and applies them. A page
 * with other forms (_creature-forms.mjs) puts its actor in one form at a time;
 * the GM changes it from the token (creature-forms.mjs). A page Chronicle
 * matched to a monster Foundry already has, set to play with Foundry's
 * numbers (_creature-matches.mjs), makes no actor: Foundry's own monster is
 * that creature, so nothing is made twice.
 */

import { flagRemoval } from './_flag-removal.mjs';
import { EFFECT_LOOKS_FLAG, pageLooks, pageLooksChange } from './_condition-variants.mjs';
import { RIDEABLE_FLAG, rideableChange } from './_riding.mjs';
import { getSetting, setSetting, getUserMappings, getSyncExclusions } from './settings.mjs';
import { asksFirst, bringsAll, creatureTypeId, pagesToBringIn, withExclusion, BRING_ALL, BRING_USED } from './_creature-bring-in.mjs';
import { choiceDialog } from './_dialogs.mjs';
import { escapeHtml } from './_escape-html.mjs';
import { ADD_TYPE, addRequests, isNewAdd, recordAdd } from './_creature-add.mjs';
import { FLAG_SCOPE, syncOptions, APPLY_OPTION } from './constants.mjs';
import { LINK_FLAG } from './npc-presence.mjs';
import { walkEntityPages, unwrapEntityList } from './_entity-page-walk.mjs';
import {
  creatureUpdate, planCreatureApply, creaturePull, sendBackOn, changedPull, seedPull,
} from './_creature-fields.mjs';
import { isAnsweringGM } from './_stash-relay.mjs';
import { playsFoundry, unwrapMatches } from './_creature-matches.mjs';
import { sameValue } from './_actor-apply-plan.mjs';
import { pageGmOnlyKeys } from './_gm-field-clear.mjs';
import { grantClaim } from './_claim-grant.mjs';
import { companionTurnPlan } from './_companion-turns.mjs';
import { noticeText } from './_escape-html.mjs';
import { log } from './logger.mjs';
import { inPracticeFight } from './_fight-practice.mjs';
import { creatureFence } from './_link-fence.mjs';
import { undoesLinkChangeHere } from './_change-author.mjs';
import { touchesLinkFlags } from './_set-aside.mjs';
import { PictureStore } from './picture-store.mjs';
import { repaintPlacedTokens } from './placed-tokens.mjs';
import { keepsPicture, keptPicturePlan, shownAgain, retireWorn, retireOrTell } from './_kept-pictures.mjs';
import { readKeptPages } from './_kept-parts.mjs';
import { GENERIC_TOKEN, figurePath, pictureChoice, pictureIds, loopIds, pictureUpToDate, picturePlan, PICTURES_FLAG } from './_creature-pictures.mjs';
import {
  ABILITY_FLAG, abilitiesFingerprint, desiredAbilities, hasAbilityFields, knownAbilityTerms, planAbilityItems,
} from './_creature-abilities.mjs';
import { planCreatureResist } from './_creature-resist.mjs';
import {
  FORM_FLAG, FORMS_KEY, appliedVersion, cleanForm, formEntity, formIndex, formKey, isFormId, isFormsKey,
  publicAfterChange, staminaAfter,
} from './_creature-forms.mjs';

/** Actor flag holding the creature page this actor follows. */
export const CREATURE_FLAG = 'creatureEntityId';
const VERSION_FLAG = 'creatureUpdatedAt';
/** Folder flag marking the "Chronicle: Creatures" folder. */
export const FOLDER_FLAG = 'creatureFolder';
const ABILITIES_FLAG = 'creatureAbilities';
const RESIST_FLAG = 'creatureResist';
/** The Chronicle owner this client last applied to the actor, to tell a hand-over. */
const OWNER_FLAG = 'creatureOwnerUserId';
const STATE_KEY = 'foundry';
/** Actor flag: brought in on its own while the world was open, not yet opened by a GM. */
export const NEW_FLAG = 'creatureNew';
/** Creature actors deleted within this long of each other are asked about together. */
const DELETE_BATCH_MS = 300;
const PULL_DELAY_MS = 750;
/** Combatants arrive one hook per token; group once the batch has landed. */
const TURN_DELAY_MS = 300;

/**
 * A waiting change to what a creature sends back, as `SyncManager.holdChange`
 * takes it. `keys` names the fields that failed, so sending them later writes
 * only those over Chronicle's; without it, all of them go.
 */
const heldFields = (actor, keys) => ({
  key: `creature:${actor.id}`, part: 'creatures', kind: 'creature.fields', label: actor.name,
  data: { actorId: actor.id, ...(keys ? { keys } : {}) },
});

/** A change waiting for every field stays one for every field. */
const mergeHeldFields = (before, next) => {
  if (!before.data.keys || !next.data.keys) {
    const { keys: _some, ...data } = next.data;
    return data;
  }
  return { ...next.data, keys: [...new Set([...before.data.keys, ...next.data.keys])] };
};

/** Every dot path in Foundry's nested update diff. */
function changedPaths(change, prefix = '', out = []) {
  for (const [k, v] of Object.entries(change || {})) {
    const path = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object' && !Array.isArray(v)) changedPaths(v, path, out);
    else out.push(path);
  }
  return out;
}

/**
 * Whether every player may read the page: not private and not shown only to
 * chosen people. Owner is granted only then, so a page hidden from players
 * never reaches one through its actor. The connect pass only replays owners
 * from pages that passed this when they were read.
 * @param {object} page
 * @returns {boolean}
 */
export function playersMayRead(page) {
  return page?.is_private !== true && page?.visibility !== 'custom';
}

/**
 * Stops an actor following a creature page. Its stat block and its page for
 * the token tools stay.
 * @param {Actor} actor
 * @returns {Promise<unknown>}
 */
export function unlinkCreature(actor) {
  return actor.update(flagRemoval(FLAG_SCOPE, CREATURE_FLAG, VERSION_FLAG), syncOptions({ [APPLY_OPTION]: true }));
}

export class CreatureSync {
  constructor() {
    this._api = null;
    this._syncManager = null;
    this._defs = null;
    this._typeId = null;
    this._folderId = null;
    this._sendBack = new Map();
    this._pullTimers = new Map();
    this._known = new Map();
    this._inFlight = new Map();
    this._folderPromise = null;
    this._onGuardCreate = this._guardCreate.bind(this);
    this._onGuardUpdate = this._guardUpdate.bind(this);
    this._guarding = false;
    this._onUpdateActor = this._handleUpdateActor.bind(this);
    this._onEffect = this._handleEffect.bind(this);
    this._onCreateActor = this._handleCreateActor.bind(this);
    this._onDeleteActor = this._handleDeleteActor.bind(this);
    this._onDirectory = this._markNewInDirectory.bind(this);
    this._onSheet = this._handleSheetOpened.bind(this);
    /** The open "bring them all in?" question, so live pages wait for its answer. */
    this._asking = null;
    /** Pages whose actor was just deleted, kept out while the GM is asked. */
    this._stopping = new Set();
    /** Creature actors deleted in one go, asked about together. */
    this._deleted = [];
    this._deleteTimer = null;
    this._onCombatant = this._handleCombatant.bind(this);
    this._turnTimers = new Map();
    /** Combatants this client already put on their hero's turn, so one the GM takes out stays out. */
    this._turnGrouped = new Set();
    /** One grouping run per combat at a time, so two runs never make two groups. */
    this._turnRuns = new Map();
    this._onCombatEnd = (combat) => { for (const c of combat?.combatants ?? []) this._turnGrouped.delete(c.id); };
    this._hooked = false;
    this._pictures = null;
    this._formsCache = new Map();
    /** @type {Map<string, object>} Chronicle's match per page, from the last read. */
    this._matches = new Map();
    /** Claimants already reported as having no Foundry user, so the GM hears once a session. */
    this._unmappedNoticed = new Set();
    /** @type {Map<string, string>} Chronicle's owner per page, as last read from Chronicle itself. */
    this._owners = new Map();
    /** @type {((entityId: string) => Promise<void>)|null} Told when a creature page changes. */
    this.onPageChanged = null;
  }

  get _active() {
    // Every GM client runs sync; only the active one may create actors.
    return !!(this._defs && getSetting('syncCreatures') && isAnsweringGM(game.user, game.users?.activeGM));
  }

  /** The change-feed area: "Add to Foundry" requests made while the world was closed. */
  get feedArea() { return 'creatures'; }

  /** A delta needs a cursor saved while Chronicle recorded these requests. */
  get feedType() { return ADD_TYPE; }

  feedActive() { return this._active; }

  /** Chronicle's creature category, or null while creature pages don't come in. */
  get pageTypeId() { return this._defs && getSetting('syncCreatures') ? this._typeId : null; }

  /** True when this client makes creature actors, so a fight can ask for one. */
  get canMakeActors() {
    return this._active;
  }

  get _pullKeys() { return this._defs?.foundry_pull_fields || []; }

  /** @param {import('./api-client.mjs').ChronicleAPI} api */
  async init(api) {
    this._api = api;
    this._defs = null;
    // On with creatures off too, so switching them on finds only sync's links.
    if (!this._guarding) {
      this._guarding = true;
      Hooks.on('createActor', this._onGuardCreate);
      Hooks.on('updateActor', this._onGuardUpdate);
    }
    if (!getSetting('syncCreatures')) return;

    const defs = await this._loadDefs(api);
    if (!defs?.fields?.some((f) => f.foundry_path) || !defs.foundry_actor_type) {
      log.debug('Creature sync: this system has no creature fields for Foundry');
      // Said in the GM's sync log, since the Encounters tab can only say "Not in Foundry yet".
      this._syncManager?.logActivity?.('warning', !defs
        ? `Creatures: Chronicle sent no creature fields for system "${getSetting('detectedSystem') || 'none'}", so creatures are not brought in`
        : 'Creatures: the system\'s creature fields map nothing to Foundry, so creatures are not brought in');
      return;
    }
    this._defs = defs;

    try {
      const result = await api.get('/entity-types');
      const types = result?.data || result || [];
      this._typeId = creatureTypeId(types, this._defs.preset_slug);
      this._typeSlug = types.find((t) => t?.id === this._typeId)?.slug ?? null;
    } catch (err) {
      log.warn('Creature sync: could not read page types', err);
    }
    if (!this._typeId) {
      this._defs = null;
      this._syncManager?.logActivity?.('warning', `Creatures: the campaign has no enabled creature category ("${defs.preset_slug}", one made from a creature preset, "creature" or "…-monster"), so creatures are not brought in`);
      return;
    }
    if (!isAnsweringGM(game.user, game.users?.activeGM)) {
      this._syncManager?.logActivity?.('warning', `Creatures: ${game.users?.activeGM?.name ?? 'another GM'} is the active GM, so their browser brings creatures in, not this one`);
    } else {
      this._syncManager?.logActivity?.('connect', 'Creatures: creature sync is on');
    }

    if (!this._hooked) {
      this._hooked = true;
      Hooks.on('updateActor', this._onUpdateActor);
      Hooks.on('createActor', this._onCreateActor);
      Hooks.on('deleteActor', this._onDeleteActor);
      Hooks.on('renderActorDirectory', this._onDirectory);
      Hooks.on('renderActorSheet', this._onSheet);
      Hooks.on('renderActorSheetV2', this._onSheet);
      Hooks.on('createActiveEffect', this._onEffect);
      Hooks.on('deleteActiveEffect', this._onEffect);
      Hooks.on('createCombatant', this._onCombatant);
      Hooks.on('deleteCombat', this._onCombatEnd);
    }
  }

  /** The matched system's creature fields, or null when it has none. */
  async _loadDefs(api) {
    const system = getSetting('detectedSystem');
    if (!system) return null;
    try {
      return await api.get(`/systems/${system}/creature-fields`);
    } catch (err) {
      // An older Chronicle has no creature-fields route.
      if (err?.status !== 404) log.warn('Creature sync: could not read creature fields', err);
      return null;
    }
  }

  destroy() {
    if (this._guarding) {
      Hooks.off('createActor', this._onGuardCreate);
      Hooks.off('updateActor', this._onGuardUpdate);
      this._guarding = false;
    }
    if (this._hooked) {
      Hooks.off('updateActor', this._onUpdateActor);
      Hooks.off('createActor', this._onCreateActor);
      Hooks.off('deleteActor', this._onDeleteActor);
      Hooks.off('renderActorDirectory', this._onDirectory);
      Hooks.off('renderActorSheet', this._onSheet);
      Hooks.off('renderActorSheetV2', this._onSheet);
      Hooks.off('createActiveEffect', this._onEffect);
      Hooks.off('deleteActiveEffect', this._onEffect);
      Hooks.off('createCombatant', this._onCombatant);
      Hooks.off('deleteCombat', this._onCombatEnd);
      this._hooked = false;
    }
    for (const t of this._pullTimers.values()) clearTimeout(t);
    this._pullTimers.clear();
    for (const t of this._turnTimers.values()) clearTimeout(t);
    this._turnTimers.clear();
    this._turnGrouped.clear();
    this._turnRuns.clear();
    this._sendBack.clear();
    this._known.clear();
    this._inFlight.clear();
    this._formsCache.clear();
    this._matches.clear();
    this._folderPromise = null;
    this._defs = null;
  }

  /**
   * Every page's match, read again on connect. An older Chronicle has no
   * matching (404) and every page makes its own actor; a failed read
   * keeps the last answer rather than making copies of matched monsters.
   */
  async _loadMatches() {
    try {
      this._matches = unwrapMatches(await this._api.get('/foundry-matches'));
    } catch (err) {
      if (err?.status === 404) this._matches = new Map();
      else log.warn('Creature sync: could not read which pages are Foundry monsters', err);
    }
  }

  /** One page's match, read again before its actor follows an edit. */
  async _refreshMatch(entityId) {
    try {
      const body = await this._api.get(`/entities/${entityId}/foundry-match`);
      if (body?.match) this._matches.set(entityId, body.match);
    } catch (err) {
      if (err?.status === 404) this._matches.delete(entityId);
      else log.debug(`Creature sync: could not read the match for ${entityId}`, err);
    }
  }

  /**
   * The actor a fight places for a creature page: the one creature sync
   * made, made now if it is missing. Null when creature sync is off here,
   * the page plays Foundry's own monster, the page is not a creature page
   * (a fight row can name a character page, whose actor is character
   * sync's), or making it failed.
   * @param {string} entityId
   * @returns {Promise<Actor|null>}
   */
  async ensureActor(entityId) {
    if (!this._active || !entityId) return null;
    await this._refreshMatch(entityId);
    if (playsFoundry(this._matches.get(entityId))) return null;
    if (!this._findActor(entityId)) {
      await this._stopBringing(entityId, false);
      let entity = null;
      try {
        entity = await this._api.get(`/entities/${entityId}`);
      } catch (err) {
        log.warn(`Creature sync: could not read the page for ${entityId}`, err);
      }
      if (!entity || entity.entity_type_id !== this._typeId) return null;
      await this._upsert(entity);
    }
    return this._findActor(entityId);
  }

  /**
   * On connect, brings each creature actor up to date, makes the actors
   * asked for with "Add to Foundry" while the world was closed (feed delta
   * only: a full rescan cannot see them), then brings in every page that
   * has no actor yet, unless the GM chose "only when used".
   * @param {{feed?: {mode: 'delta'|'full', changes?: object[]}}} [opts]
   */
  async onInitialSync(opts) {
    if (!this._active) return;
    // A missed system_state message must not leave an old answer in place.
    this._sendBack.clear();
    await this._loadMatches();
    const walked = await walkEntityPages(
      (page, perPage) => this._api.get(`/entities?type_id=${this._typeId}&per_page=${perPage}&page=${page}`),
      unwrapEntityList,
    );
    if (walked.truncated) log.warn(`Creature sync stopped at ${walked.entities.length} creatures; there are more.`);
    let errors = 0;
    for (const entity of walked.entities) {
      if (!(await this._upsert(entity, { create: false }))) errors++;
    }
    // Pages removed while Foundry was closed; a cut-short walk proves nothing.
    if (!walked.truncated) {
      const seen = new Set(walked.entities.map((e) => e.id));
      for (const actor of game.actors.filter((a) => a.getFlag(FLAG_SCOPE, CREATURE_FLAG))) {
        if (!seen.has(actor.getFlag(FLAG_SCOPE, CREATURE_FLAG))) await this._unlink(actor.getFlag(FLAG_SCOPE, CREATURE_FLAG));
      }
    }
    if (opts?.feed?.mode === 'delta') {
      for (const [entityId, seq] of addRequests(opts.feed.changes)) {
        if (!(await this._addRequested(entityId, seq))) errors++;
      }
    }
    errors += await this._bringInAll(walked.entities);
    await this._refreshKeptPictures();
    if (errors) throw new Error(`creature catch-up: ${errors} creature(s) failed`);
  }

  /**
   * Make an actor for every listed page that should have one. A batch over
   * the limit asks the GM once; whatever comes in is announced, so a world
   * never fills without a word.
   * @param {object[]} entities - the creature pages Chronicle listed.
   * @returns {Promise<number>} how many failed.
   */
  async _bringInAll(entities) {
    if (!bringsAll(getSetting('creatureBringIn')) || this._asking) return 0;
    const missing = this._missing(entities);
    if (!missing.length) return 0;
    if (asksFirst(missing.length, getSetting('creatureBringInAsked'))) {
      // Not awaited: the rest of the connect pass carries on while the GM
      // decides, and nothing comes in until they do.
      this._asking = this._askAboutBatch(entities, missing.length)
        .catch((err) => log.warn('Creature sync: could not ask about bringing creatures in', err))
        .finally(() => { this._asking = null; });
      return 0;
    }
    return this._makeAll(missing);
  }

  /** The listed pages that should have an actor and don't, read now. */
  _missing(entities) {
    return pagesToBringIn({
      entities,
      hasActor: (id) => !!this._findActor(id),
      excluded: [...(getSyncExclusions().excludedEntities ?? []), ...this._stopping],
      playsFoundry: (id) => playsFoundry(this._matches.get(id)),
    });
  }

  async _askAboutBatch(entities, n) {
    const answer = await choiceDialog({
      title: game.i18n.format('CHRONICLE.Creatures.ManyTitle', { n }),
      content: `<p>${escapeHtml(game.i18n.format('CHRONICLE.Creatures.ManyAsk', { n }))}</p>`,
      buttons: [
        { action: BRING_ALL, label: game.i18n.localize('CHRONICLE.Creatures.ManyAll'), default: true },
        { action: BRING_USED, label: game.i18n.localize('CHRONICLE.Creatures.ManyUsed') },
      ],
    });
    // Closing the dialog decides nothing; it asks again next connect.
    if (!answer) return;
    await setSetting('creatureBringIn', answer.action);
    await setSetting('creatureBringInAsked', true);
    // Pages may have come or gone while the box was open, so the list is read again.
    if (answer.action === BRING_ALL && this._active) await this._makeAll(this._missing(entities));
  }

  /**
   * @param {object[]} missing
   * @returns {Promise<number>} how many failed.
   */
  async _makeAll(missing) {
    let errors = 0;
    const made = [];
    for (const e of missing) {
      if (!(await this._upsert(e))) errors++;
      else if (this._findActor(e.id)) made.push(e);
    }
    this._announce(made);
    return errors;
  }

  /** One notice for what came in, named when it is one creature. */
  _announce(made) {
    if (!made.length) return;
    const text = made.length === 1
      ? game.i18n.format('CHRONICLE.Creatures.BroughtInOne', { name: made[0].name ?? this._findActor(made[0].id)?.name ?? '' })
      : game.i18n.format('CHRONICLE.Creatures.BroughtIn', { n: made.length });
    ui.notifications?.info(text);
  }

  /**
   * Add a page to the stop list or take it out. Using a stopped page (a
   * fight, "Add to Foundry") takes it out, so it follows again.
   * @param {string} entityId
   * @param {boolean} stop
   */
  async _stopBringing(entityId, stop) {
    const next = withExclusion(getSyncExclusions(), entityId, stop);
    if (next) await setSetting('syncExclusions', JSON.stringify(next));
  }

  /**
   * "Add to Foundry" on a page: make its actor once per request. A page
   * playing Foundry's own monster makes none, as a fight would.
   * @param {string} entityId
   * @param {number} [seq] - the request's change-feed seq.
   * @returns {Promise<boolean>} false when making it failed.
   */
  async _addRequested(entityId, seq) {
    const handled = getSetting('creatureAddsHandled') ?? {};
    if (!isNewAdd(handled, entityId, seq)) return true;
    await this._refreshMatch(entityId);
    if (!playsFoundry(this._matches.get(entityId)) && !this._findActor(entityId)) {
      await this._stopBringing(entityId, false);
      if (!(await this._upsert({ id: entityId }))) return false;
    }
    const next = recordAdd(handled, entityId, seq);
    if (next[entityId] !== handled[entityId]) await setSetting('creatureAddsHandled', next);
    return true;
  }

  async onMessage(msg) {
    if (!this._active) return;
    if (msg?.type === 'system_state.updated' && msg.payload?.key === STATE_KEY) {
      this._sendBack.delete(msg.resourceId);
      return;
    }
    if (msg?.type === 'system_state.updated' && isFormsKey(msg.payload?.key)) {
      // An edited form reaches an actor already in it.
      this._formsCache.delete(msg.resourceId);
      const actor = msg.resourceId && this._findActor(msg.resourceId);
      if (actor && msg.payload.key === formKey(actor.getFlag(FLAG_SCOPE, FORM_FLAG))) await this._upsert({ id: msg.resourceId });
      return;
    }
    if (msg?.type === 'creature_add.requested') {
      if (msg.resourceId) await this._addRequested(msg.resourceId, msg.seq);
      return;
    }
    if (msg?.type === 'entity_type.updated') {
      await this._refreshKeptPictures();
      return;
    }
    if (!msg?.type?.startsWith('entity.')) return;
    const entity = msg.payload;
    if (!entity?.id) return;
    if (msg.type === 'entity.deleted') {
      await this._unlink(entity.id);
      return;
    }
    if (entity.entity_type_id && entity.entity_type_id !== this._typeId) return;
    if (!entity.entity_type_id && entity.type_slug !== this._typeSlug) return;
    // NPCs fighting as this creature follow it, whether or not it has an actor here.
    if (msg.type === 'entity.updated') await this.onPageChanged?.(entity.id);
    // A page with no actor comes in now, unless the GM stopped it or chose
    // "only when used"; it is marked new until a GM opens it.
    const bring = !this._findActor(entity.id);
    if (bring && (this._asking || this._stopping.has(entity.id) || !bringsAll(getSetting('creatureBringIn'))
      || getSyncExclusions().excludedEntities?.includes(entity.id))) return;
    await this._refreshMatch(entity.id);
    await this._upsert(entity, { create: bring, markNew: bring });
    // A page given another layout keeps its version, which the upsert goes by.
    const actor = this._findActor(entity.id);
    if (actor && Array.isArray(entity.kept_from_players)
      && keepsPicture(entity) !== !!actor.getFlag(FLAG_SCOPE, PICTURES_FLAG)?.kept) {
      await this._applyPicturesOnly(actor, formEntity(entity, await this._formFor(entity.id, actor)));
    }
  }

  _findActor(entityId) {
    return game.actors.find((a) => this._follows(a, entityId)) ?? null;
  }

  /**
   * Whether the actor follows this page now. Asked right before each write in
   * either direction, since a player's link change can land during any await
   * before it (_link-fence.mjs).
   */
  _follows(actor, entityId) {
    return creatureFence.holds(actor.id, actor.getFlag(FLAG_SCOPE, CREATURE_FLAG), entityId);
  }

  /** An actor a player makes never arrives following a creature page. */
  _guardCreate(actor, _options, userId) {
    if (undoesLinkChangeHere(userId) && actor.getFlag(FLAG_SCOPE, CREATURE_FLAG)) this._undoLink(actor);
  }

  /**
   * Only sync says which creature page an actor follows, so a player's change
   * to it unlinks the actor. Sync's write options are not looked at: a
   * player's client can send those too.
   */
  _guardUpdate(actor, change, _options, userId) {
    if (undoesLinkChangeHere(userId) && touchesLinkFlags(change, FLAG_SCOPE, [CREATURE_FLAG])) this._undoLink(actor);
  }

  /** Fenced before this returns, so no later hook or pull uses the link. */
  _undoLink(actor) {
    return creatureFence.undo(actor.id, () => unlinkCreature(actor)).then(() => {
      const notice = game.i18n.format('CHRONICLE.Notifications.PlayerLinkUndone', { name: noticeText(actor.name) });
      ui.notifications?.warn?.(notice, { permanent: true });
    }).catch((err) => log.warn(`Creature sync: could not undo a link on "${actor.name}"`, err));
  }

  /** One folder even when two creatures arrive at once. */
  _folder() {
    const existing = this._folderId && game.folders.get(this._folderId);
    if (existing) return Promise.resolve(existing);
    this._folderPromise ??= this._findOrCreateFolder().finally(() => { this._folderPromise = null; });
    return this._folderPromise;
  }

  async _findOrCreateFolder() {
    let folder = game.folders.find((f) => f.type === 'Actor' && f.getFlag(FLAG_SCOPE, FOLDER_FLAG));
    if (!folder) {
      folder = await Folder.create({
        name: game.i18n.localize('CHRONICLE.Creatures.Folder'),
        type: 'Actor',
        flags: { [FLAG_SCOPE]: { [FOLDER_FLAG]: true } },
      }, syncOptions());
    }
    this._folderId = folder?.id ?? null;
    return folder;
  }

  /**
   * Create or update the actor for one creature page.
   * @param {object} entity
   * @param {{create?: boolean, markNew?: boolean}} [opts] - create false only updates an actor
   *   that exists; a page without one is left alone.
   * @returns {Promise<boolean>} false when it failed.
   */
  _upsert(entity, { create = true, markNew = false } = {}) {
    // Overlapping events for one page (created then updated) run in turn, so
    // the second sees the first's actor instead of making another.
    const prev = this._inFlight.get(entity.id) ?? Promise.resolve();
    const run = prev.then(() => this._upsertNow(entity, create, markNew));
    this._inFlight.set(entity.id, run);
    run.finally(() => { if (this._inFlight.get(entity.id) === run) this._inFlight.delete(entity.id); });
    return run;
  }

  async _upsertNow(entity, create = true, markNew = false) {
    // Foundry's own monster is this creature; an actor made earlier, before
    // the DM chose, is left as it is.
    if (playsFoundry(this._matches.get(entity.id))) return true;
    if (!create && !this._findActor(entity.id)) return true;
    try {
      if (!entity.fields_data) entity = await this._api.get(`/entities/${entity.id}`);
      const before = this._known.get(entity.id);
      this._remember(entity.id, entity.fields_data);
      const actor = this._findActor(entity.id);
      // An actor in another form shows the page as that form.
      const form = actor ? await this._formFor(entity.id, actor) : null;
      const page = entity;
      const lost = () => !!actor && !this._follows(actor, page.id);
      if (lost()) return true;
      // Before the version check: a hand-over may not move the page's version.
      if (actor) await this._applyOwner(actor, page);
      entity = formEntity(page, form);
      const version = appliedVersion(page.updated_at, form);
      const abilities = this._abilitiesFor(entity);
      if (actor && entity.updated_at && actor.getFlag(FLAG_SCOPE, VERSION_FLAG) === version
        && (!abilities || actor.getFlag(FLAG_SCOPE, ABILITIES_FLAG) === abilities)) return true;

      const choicesFor = (path) => foundry.utils.getProperty(globalThis.CONFIG, path) ?? null;
      const { update, unknown } = creatureUpdate({
        entity,
        fields: this._defs.fields,
        pullKeys: this._pullKeys,
        choicesFor,
      });
      if (unknown.length) log.debug(`Creature "${entity.name}": no Foundry match for ${unknown.join(', ')}`);

      if (!actor) {
        const folder = await this._folder();
        const data = { name: entity.name, type: this._defs.foundry_actor_type, folder: folder?.id ?? null };
        const seed = seedPull({ entity, fields: this._defs.fields, pullKeys: this._pullKeys, choicesFor });
        for (const [path, value] of Object.entries({ ...seed, ...update })) {
          if (path !== 'name') foundry.utils.setProperty(data, path, value);
        }
        data.flags = {
          [FLAG_SCOPE]: {
            [CREATURE_FLAG]: entity.id,
            [LINK_FLAG]: entity.id,
            [VERSION_FLAG]: entity.updated_at ?? null,
            ...(markNew ? { [NEW_FLAG]: true } : {}),
          },
        };
        if (page.owner_user_id) data.flags[FLAG_SCOPE][OWNER_FLAG] = String(page.owner_user_id);
        const looks = pageLooks(page.fields_data);
        if (looks) data.flags[FLAG_SCOPE][EFFECT_LOOKS_FLAG] = looks;
        if (page.fields_data?.rideable === true) data.flags[FLAG_SCOPE][RIDEABLE_FLAG] = true;
        for (const [path, value] of Object.entries(await this._picturePlan(entity, null))) {
          foundry.utils.setProperty(data, path, value);
        }
        const created = await Actor.create(data, syncOptions({ [APPLY_OPTION]: true }));
        if (created) await this._applyOwner(created, page, { previous: null });
        if (abilities && created) await this._applyAbilities(created, entity, abilities);
        // One live arrival is named; a connect batch is counted by its caller.
        if (created && markNew) this._announce([entity]);
        return true;
      }

      // A Foundry-owned value someone changed in Chronicle since this client
      // last saw the page follows that edit; with nothing seen yet (a reload),
      // Foundry's own value stands.
      let edited = {};
      if (before) {
        const keys = this._pullKeys.filter((k) => !sameValue(before[k], entity.fields_data?.[k]));
        if (keys.length) edited = seedPull({ entity, fields: this._defs.fields, pullKeys: this._pullKeys, choicesFor, onlyKeys: keys });
      }
      const changes = planCreatureApply({ update: { ...edited, ...update }, actor });
      Object.assign(changes, await this._picturePlan(entity, actor));
      // The looks it gives the conditions it causes (Chronicle's token_effects).
      Object.assign(changes, pageLooksChange(page.fields_data, actor.getFlag(FLAG_SCOPE, EFFECT_LOOKS_FLAG), FLAG_SCOPE));
      // The mount mark lives on the page; the Director's saddle button saves it there.
      Object.assign(changes, rideableChange(page.fields_data, actor.getFlag(FLAG_SCOPE, RIDEABLE_FLAG), FLAG_SCOPE));
      if (entity.updated_at) changes[`flags.${FLAG_SCOPE}.${VERSION_FLAG}`] = version;
      const worn = this._wornPictures(actor);
      if (lost()) return true;
      if (Object.keys(changes).length) await actor.update(changes, syncOptions({ [APPLY_OPTION]: true }));
      if (lost()) return true;
      await repaintPlacedTokens(actor, worn.before?.tokenPath, changes);
      await this._retireKeptPicture(actor, worn);
      if (abilities && actor.getFlag(FLAG_SCOPE, ABILITIES_FLAG) !== abilities) await this._applyAbilities(actor, entity, abilities);
      return true;
    } catch (err) {
      log.warn(`Creature sync: could not bring in "${entity?.name ?? entity?.id}"`, err);
      return false;
    }
  }

  /**
   * Give the Foundry user mapped to the page's Chronicle owner (a player's
   * companion) OWNER on the creature's actor. Active GM only; only ever adds
   * access, so a cleared or handed-over owner keeps theirs and the GM is told
   * of the hand-over. A page that names no owner says nothing here: Chronicle
   * leaves the key out when none is set. Never throws.
   * @param {Actor} actor
   * @param {object} page - the creature page as Chronicle sent it.
   * @param {{previous?: string|null}} [opts] - the owner already applied, when known.
   * @private
   */
  async _applyOwner(actor, page, opts = {}) {
    const owner = page?.owner_user_id ? String(page.owner_user_id) : null;
    // Chronicle leaves the key out when no one owns the page, so an untied
    // companion must leave the connect pass too, or it would be handed back.
    if (!owner && page?.id) this._owners.delete(page.id);
    if (!owner || !this._active) return;
    if (!playersMayRead(page)) {
      if (page.id) this._owners.delete(page.id);
      return;
    }
    if (page.id) this._owners.set(page.id, owner);
    try {
      const previous = 'previous' in opts ? opts.previous : (actor.getFlag(FLAG_SCOPE, OWNER_FLAG) ?? null);
      const write = syncOptions({ [APPLY_OPTION]: true });
      const plan = await grantClaim(actor, owner, previous, {
        mappings: getUserMappings(),
        users: game.users?.contents ?? Array.from(game.users ?? []),
        ownerLevel: CONST.DOCUMENT_OWNERSHIP_LEVELS?.OWNER ?? 3,
        options: write,
      });
      for (const staleId of plan.staleOwnerUserIds) {
        ui.notifications?.warn(game.i18n.format('CHRONICLE.ActorSync.PreviousOwnerKept', {
          actor: noticeText(actor.name),
          player: noticeText(game.users?.get?.(staleId)?.name ?? staleId),
        }));
      }
      if (plan.unmapped) {
        this._syncManager?.refreshMembersForClaim?.()?.catch?.((err) => log.warn('Creature sync: could not read members again', err));
        if (!this._unmappedNoticed.has(owner)) {
          this._unmappedNoticed.add(owner);
          ui.notifications?.warn(game.i18n.format('CHRONICLE.ActorSync.ClaimantUnmapped', { actor: noticeText(actor.name) }));
        }
      }
      if (actor.getFlag(FLAG_SCOPE, OWNER_FLAG) !== owner) {
        await actor.update({ [`flags.${FLAG_SCOPE}.${OWNER_FLAG}`]: owner }, write);
      }
    } catch (err) {
      log.warn(`Creature sync: could not apply the owner of "${actor?.name}"`, err);
    }
  }

  /**
   * A member was linked to a Foundry user: apply the owners Chronicle named
   * this session, so a player's companion is theirs at once. The actor flag
   * is not read for this: a player who owns the actor could write it.
   */
  async reconcileOwnership() {
    if (!this._active) return;
    for (const actor of game.actors.filter((a) => a.getFlag(FLAG_SCOPE, CREATURE_FLAG))) {
      const entityId = actor.getFlag(FLAG_SCOPE, CREATURE_FLAG);
      const owner = this._owners.get(entityId);
      if (owner && this._follows(actor, entityId)) await this._applyOwner(actor, { id: entityId, owner_user_id: owner }, { previous: owner });
    }
  }

  /** The page's abilities fingerprint when they become items here, else null. */
  _abilitiesFor(entity) {
    if (game.system?.id !== 'draw-steel' || !hasAbilityFields(entity.fields_data)) return null;
    return abilitiesFingerprint(entity.fields_data, this._hiddenFields(entity));
  }

  /** The page's fields players never see: the system's GM-only ones and those the page hides. */
  _hiddenFields(entity) {
    const defs = Array.isArray(this._defs?.fields) ? this._defs.fields : [];
    return new Set([...pageGmOnlyKeys(entity), ...defs.filter((f) => f.gm_only).map((f) => f.key)]);
  }

  /** The same rule for a page read outside a sync pass (a piece dropped on a token). */
  hiddenFieldsOf(page) { return this._hiddenFields(page); }

  /**
   * Brings the actor's Chronicle-made ability items in line with the page.
   * Never throws: the stat block still lands, and the next change retries.
   */
  async _applyAbilities(actor, entity, fingerprint) {
    try {
      // Fields Chronicle keeps from players are not copied onto an actor they can read.
      const hidden = this._hiddenFields(entity);
      const known = knownAbilityTerms();
      const desired = desiredAbilities(entity.fields_data, { known, flagScope: FLAG_SCOPE, hidden });
      const items = (actor.items?.contents ?? [...(actor.items ?? [])]).map((i) => ({
        id: i.id,
        name: i.name ?? '',
        type: i.type,
        key: i.getFlag?.(FLAG_SCOPE, ABILITY_FLAG) ?? null,
        hash: i.getFlag?.(FLAG_SCOPE, `${ABILITY_FLAG}Hash`) ?? null,
      }));
      const { create, remove } = planAbilityItems(desired, items);
      const options = syncOptions({ [APPLY_OPTION]: true });
      if (!this._follows(actor, entity.id)) return;
      if (remove.length) await actor.deleteEmbeddedDocuments('Item', remove, options);
      if (!this._follows(actor, entity.id)) return;
      if (create.length) await actor.createEmbeddedDocuments('Item', create, options);
      if (!this._follows(actor, entity.id)) return;
      const resist = this._resistChanges(actor, entity, known, hidden);
      await actor.update({ ...resist, [`flags.${FLAG_SCOPE}.${ABILITIES_FLAG}`]: fingerprint }, options);
    } catch (err) {
      log.warn(`Creature sync: could not bring in the abilities for "${entity?.name ?? entity?.id}"`, err);
    }
  }

  /**
   * The damage immunities, weaknesses and movement the page names, as actor
   * changes plus the record of what sync wrote (see `_creature-resist.mjs`).
   * Never throws: a failure leaves these values as they are.
   */
  _resistChanges(actor, entity, known, hidden) {
    try {
      if (actor.type !== 'npc') return {};
      const sys = actor.system ?? {};
      const { changes, record } = planCreatureResist({
        page: entity.fields_data ?? {},
        current: {
          immunities: sys.damage?.immunities, weaknesses: sys.damage?.weaknesses,
          types: sys.movement?.types ? Array.from(sys.movement.types) : [], hover: !!sys.movement?.hover,
        },
        record: actor.getFlag(FLAG_SCOPE, RESIST_FLAG),
        known,
        hidden,
      });
      if (record !== (actor.getFlag(FLAG_SCOPE, RESIST_FLAG) ?? '{}')) changes[`flags.${FLAG_SCOPE}.${RESIST_FLAG}`] = record;
      return changes;
    } catch (err) {
      log.warn(`Creature sync: could not read the immunities and movement of "${entity?.name ?? entity?.id}"`, err);
      return {};
    }
  }

  /**
   * The portrait and token changes for a page, copying its pictures into the
   * world first. Never throws: a picture that can't be copied is retried on
   * the page's next change.
   */
  async _picturePlan(entity, actor) {
    try {
      const applied = actor?.getFlag(FLAG_SCOPE, PICTURES_FLAG) || null;
      if (keepsPicture(entity, applied)) {
        return keptPicturePlan({ applied, current: actor && { img: actor.img, token: actor.prototypeToken?.texture?.src }, stock: GENERIC_TOKEN, none: 'generic', flag: PICTURES_FLAG });
      }
      const choice = pictureChoice(entity);
      if (pictureUpToDate(applied, choice)) return {};
      const current = actor ? { img: actor.img, token: actor.prototypeToken?.texture?.src } : null;
      this._pictures ??= new PictureStore({ api: this._api });
      const local = await this._pictures.ensure(pictureIds(choice), { loops: loopIds(choice) });
      return shownAgain(picturePlan({ choice, local, applied, current }), applied, PICTURES_FLAG);
    } catch (err) {
      log.warn(`Creature sync: could not bring in the pictures for "${entity?.name ?? entity?.id}"`, err);
      return {};
    }
  }

  /**
   * Bring each actor whose page began or stopped keeping its picture from
   * players in step. The page's version says nothing of a layout change.
   * @private
   */
  async _refreshKeptPictures() {
    const kept = await readKeptPages(this._api);
    if (!kept) return;
    for (const actor of [...(game.actors?.contents ?? [])]) {
      const entityId = actor.getFlag(FLAG_SCOPE, CREATURE_FLAG);
      if (!entityId || !this._follows(actor, entityId)) continue;
      if (!!kept.get(entityId)?.includes('picture') === !!actor.getFlag(FLAG_SCOPE, PICTURES_FLAG)?.kept) continue;
      try {
        const entity = await this._api.get(`/entities/${entityId}`);
        if (entity?.id) await this._applyPicturesOnly(actor, formEntity(entity, await this._formFor(entityId, actor)));
      } catch (err) {
        console.warn(`Chronicle: could not follow the layout of "${actor.name}"'s page`, err);
      }
    }
  }

  /** Apply only the page's pictures to an actor. @private */
  async _applyPicturesOnly(actor, entity) {
    const worn = this._wornPictures(actor);
    const changes = await this._picturePlan(entity, actor);
    if (!Object.keys(changes).length || !this._follows(actor, entity.id)) return;
    await actor.update(changes, syncOptions({ [APPLY_OPTION]: true }));
    await repaintPlacedTokens(actor, worn.before?.tokenPath || worn.wore[1], changes);
    await this._retireKeptPicture(actor, worn);
  }

  /** What an actor shows now, read before an update that may take it off. @private */
  _wornPictures(actor) {
    // Copied: an update may merge into the very object the flag hands out.
    return { before: structuredClone(actor.getFlag(FLAG_SCOPE, PICTURES_FLAG) ?? null), wore: [actor.img, actor.prototypeToken?.texture?.src] };
  }

  /** Blank the files of a picture just taken off an actor, and say so when one stays. @private */
  async _retireKeptPicture(actor, { before, wore }) {
    if (before?.kept || !actor.getFlag(FLAG_SCOPE, PICTURES_FLAG)?.kept) return;
    this._pictures ??= new PictureStore({ api: this._api });
    await retireOrTell(
      // Shown again meanwhile: the file is wanted.
      async () => !actor.getFlag(FLAG_SCOPE, PICTURES_FLAG)?.kept
        || retireWorn({ before, wore, pictures: this._pictures, inUse: (id) => this._syncManager?.pictureInUse?.(id) !== false }),
      () => ui.notifications?.warn?.(game.i18n.format('CHRONICLE.Kept.CopyStays', { name: noticeText(actor.name) })),
    );
  }

  _statePath(entityId, key) {
    return `/entities/${entityId}/system-state/${this._defs.system_id}/${key}`;
  }

  /** A state document, or null when the page has none (or the system is off). */
  async _readState(entityId, key) {
    try {
      return await this._api.get(this._statePath(entityId, key));
    } catch (err) {
      if ([400, 404, 422].includes(err?.status)) return null;
      throw err;
    }
  }

  /**
   * The form an actor is in, or null for the first form. A form that has
   * since been removed puts the actor back in the first form; a failed read
   * throws, so a passing outage never strips a form.
   */
  async _formFor(entityId, actor) {
    const id = actor.getFlag(FLAG_SCOPE, FORM_FLAG);
    if (!isFormId(id)) return null;
    const form = cleanForm((await this._readState(entityId, formKey(id)))?.gm);
    return form?.id === id ? form : null;
  }

  /** The Chronicle creature page behind a token, or null. */
  creatureFor(tokenDoc) {
    const actor = tokenDoc?.baseActor ?? game.actors?.get(tokenDoc?.actorId) ?? null;
    const entityId = actor?.getFlag(FLAG_SCOPE, CREATURE_FLAG);
    return this._active && entityId && this._follows(actor, entityId) ? { actor, entityId } : null;
  }

  /**
   * A page's forms in the director's order, with the `forms` index. Read
   * once and kept until Chronicle says they changed.
   * @returns {Promise<{index: object, forms: object[]}>}
   */
  formsFor(entityId) {
    const hit = this._formsCache.get(entityId);
    if (hit) return hit;
    const run = (async () => {
      const index = formIndex(await this._readState(entityId, FORMS_KEY));
      const forms = [];
      for (const id of index.order) {
        const form = cleanForm((await this._readState(entityId, formKey(id)))?.gm);
        if (form?.id === id) forms.push(form);
      }
      return { index, forms };
    })();
    this._formsCache.set(entityId, run);
    run.catch(() => this._formsCache.delete(entityId));
    return run;
  }

  /** The creature preset's Stamina paths, when the system has them. */
  staminaPaths() {
    const path = (key) => this._defs?.fields?.find((f) => f.key === key)?.foundry_path || null;
    const max = path('stamina');
    const value = path('stamina_current');
    return max && value ? { max, value } : null;
  }

  /**
   * Puts a creature in another form ('' for the first): the actor's sheet,
   * abilities, portrait and token change in place, so position, conditions
   * and initiative stay. Each of its tokens on this scene takes the new token
   * picture and its Stamina follows the form's rule. `before(art)` runs once
   * the new art is in the world, for the reveal. Chronicle then records the
   * current form, and that players have seen it when a token was visible.
   * @returns {Promise<{formName: string, stamina: Array<{name: string, value: number, max: number}>, recorded: boolean}>}
   */
  async changeForm(tokenDoc, formId, { before } = {}) {
    const found = this.creatureFor(tokenDoc);
    if (!found) throw new Error('This token is not a Chronicle creature.');
    const { actor, entityId } = found;
    const { forms } = await this.formsFor(entityId);
    const form = formId ? forms.find((f) => f.id === formId) : null;
    if (formId && !form) throw new Error('That form is no longer on the page.');
    const page = await this._api.get(`/entities/${entityId}`);
    const formName = form ? form.name : page.name;

    if (before) {
      const choice = pictureChoice(formEntity(page, form));
      this._pictures ??= new PictureStore({ api: this._api });
      const local = await this._pictures.ensure(pictureIds(choice));
      await before({ img: choice.img === 'generic' ? GENERIC_TOKEN : figurePath(choice.img) || local.get(choice.img) || '', name: formName });
    }

    const paths = this.staminaPaths();
    const get = foundry.utils.getProperty;
    const tokens = (canvas?.scene?.tokens?.contents ?? []).filter((t) => t.actorId === actor.id);
    if (!tokens.some((t) => t.id === tokenDoc.id) && tokenDoc.parent === canvas?.scene) tokens.push(tokenDoc);
    const was = tokens.map((t) => ({ t, max: paths ? get(t.actor, paths.max) : null, value: paths ? get(t.actor, paths.value) : null }));

    if (!this._follows(actor, entityId)) throw new Error('This token is not a Chronicle creature.');
    const flag = formId ? { [`flags.${FLAG_SCOPE}.${FORM_FLAG}`]: formId } : flagRemoval(FLAG_SCOPE, FORM_FLAG);
    await actor.update(flag, syncOptions({ [APPLY_OPTION]: true }));
    if (!(await this._upsert(page))) throw new Error('The new form could not be applied.');

    const src = actor.prototypeToken?.texture?.src;
    const stamina = [];
    const doneActors = new Set();
    for (const w of was) {
      if (src && w.t.texture?.src !== src) await w.t.update({ 'texture.src': src }, syncOptions());
      const a = w.t.actor;
      if (!paths || !a || doneActors.has(a)) continue;
      doneActors.add(a);
      const max = get(a, paths.max);
      const value = staminaAfter({ oldMax: w.max, oldValue: w.value, newMax: max, mode: form?.stamina });
      if (value === null) continue;
      // Not an apply: current Stamina goes back to Chronicle like any other hit.
      if (value !== get(a, paths.value)) await a.update({ [paths.value]: value });
      stamina.push({ name: w.t.name, value, max });
    }

    const recorded = await this._recordForm(entityId, form, tokens.some((t) => !t.hidden));
    return { formName, stamina, recorded };
  }

  /**
   * Tells Chronicle the current form, and that players have seen it. The
   * form's public copy is written before the index lists it. An older
   * Chronicle has no write route: the change still happened here.
   */
  async _recordForm(entityId, form, seen) {
    try {
      const index = formIndex(await this._readState(entityId, FORMS_KEY));
      if (form && seen && !index.shown.includes(form.id)) {
        await this._api.put(this._statePath(entityId, formKey(form.id)), { public: form });
      }
      await this._api.put(this._statePath(entityId, FORMS_KEY), { public: publicAfterChange(index, form?.id ?? '', seen) });
      return true;
    } catch (err) {
      log.warn('Creature sync: Chronicle did not record the change of form', err);
      return false;
    } finally {
      this._formsCache.delete(entityId);
    }
  }

  /** The page's Foundry-owned values as Chronicle last had them. */
  _remember(entityId, fieldsData) {
    const known = {};
    for (const key of this._pullKeys) {
      if (fieldsData && key in fieldsData) known[key] = fieldsData[key];
    }
    this._known.set(entityId, known);
  }

  /** A creature page that left Chronicle: the actor stays, only unlinked. */
  async _unlink(entityId) {
    const actor = this._findActor(entityId);
    if (!actor) return;
    const change = flagRemoval(FLAG_SCOPE, CREATURE_FLAG, VERSION_FLAG);
    if (actor.getFlag(FLAG_SCOPE, LINK_FLAG) === entityId) Object.assign(change, flagRemoval(FLAG_SCOPE, LINK_FLAG));
    await actor.update(change, syncOptions({ [APPLY_OPTION]: true }));
    this._known.delete(entityId);
  }

  async _sendBackAllowed(entityId) {
    // The state is kept, not the answer: whether a player owns the page can
    // change between reads of it.
    if (!this._sendBack.has(entityId)) {
      let state = null;
      try {
        state = await this._api.get(`/entities/${entityId}/system-state/${this._defs.system_id}/${STATE_KEY}`);
      } catch (err) {
        // No state (404) or the system not enabled here (400/422) means
        // nothing was set; anything else is off this time and asked again.
        if (![400, 404, 422].includes(err?.status)) throw err;
      }
      this._sendBack.set(entityId, state);
    }
    return sendBackOn(this._sendBack.get(entityId), { companion: this._owners.has(entityId) });
  }

  /**
   * A copied creature actor (Duplicate, an import) carries the page's link,
   * but only the first actor found follows the page and both would send
   * Stamina back. The copy keeps its numbers and its page for the token
   * tools, and stops following.
   */
  async _handleCreateActor(actor, options) {
    if (!this._active || options?.[APPLY_OPTION]) return;
    const entityId = actor.getFlag(FLAG_SCOPE, CREATURE_FLAG);
    if (!entityId) return;
    if (!game.actors.find((a) => a.id !== actor.id && this._follows(a, entityId))) return;
    await unlinkCreature(actor);
  }

  /**
   * The GM deleted a creature's actor here. The page stays in Chronicle; the
   * GM says whether it comes back on the next connect or stays out until a
   * fight or "Add to Foundry" uses it. Only the client that deleted it asks.
   */
  _handleDeleteActor(actor, options, userId) {
    // Any GM who deletes one is asked, not only the GM whose client syncs.
    if (!this._defs || !game.user?.isGM || options?.[APPLY_OPTION] || userId !== game.user.id) return;
    if (!getSetting('syncCreatures')) return;
    const entityId = actor.getFlag(FLAG_SCOPE, CREATURE_FLAG);
    if (!entityId || this._findActor(entityId) || !bringsAll(getSetting('creatureBringIn'))) return;
    this._known.delete(entityId);
    // Kept out at once, so a live edit cannot bring it back before the answer.
    this._stopping.add(entityId);
    this._deleted.push({ entityId, name: actor.name ?? '' });
    // A folder deleted with its contents is one question, not one per creature.
    clearTimeout(this._deleteTimer);
    this._deleteTimer = setTimeout(() => {
      const batch = this._deleted.splice(0);
      this._askAboutDeletes(batch).catch((err) => log.warn('Creature sync: could not ask about deleted creatures', err));
    }, DELETE_BATCH_MS);
  }

  async _askAboutDeletes(batch) {
    if (!batch.length) return;
    const name = batch.length === 1 ? batch[0].name : game.i18n.format('CHRONICLE.Creatures.DeletedMany', { n: batch.length });
    let answer = null;
    try {
      answer = await choiceDialog({
        title: game.i18n.format('CHRONICLE.Creatures.DeletedTitle', { name }),
        content: `<p>${escapeHtml(game.i18n.format(batch.length === 1 ? 'CHRONICLE.Creatures.DeletedAsk' : 'CHRONICLE.Creatures.DeletedAskMany', { name, n: batch.length }))}</p>`,
        buttons: [
          { action: 'stop', label: game.i18n.localize('CHRONICLE.Creatures.DeletedStop'), default: true },
          { action: 'keep', label: game.i18n.localize(batch.length === 1 ? 'CHRONICLE.Creatures.DeletedKeep' : 'CHRONICLE.Creatures.DeletedKeepMany') },
        ],
      });
    } finally {
      // Closing the dialog stops them too: sync never brings back what the
      // GM deleted without being told to.
      const stop = answer?.action !== 'keep';
      for (const { entityId } of batch) {
        if (stop) await this._stopBringing(entityId, true);
        this._stopping.delete(entityId);
      }
    }
  }

  /** A "new" mark beside each creature brought in since a GM last opened it. */
  _markNewInDirectory(_app, html) {
    try {
      const root = html instanceof HTMLElement ? html : html?.[0];
      if (!root?.querySelectorAll || !game.user?.isGM) return;
      for (const actor of game.actors.filter((a) => a.getFlag(FLAG_SCOPE, NEW_FLAG))) {
        const row = root.querySelector(`[data-entry-id="${actor.id}"], [data-document-id="${actor.id}"]`);
        if (!row || row.querySelector('.cs-creature-new')) continue;
        const mark = document.createElement('span');
        mark.className = 'cs-creature-new';
        mark.textContent = game.i18n.localize('CHRONICLE.Creatures.New');
        mark.title = game.i18n.localize('CHRONICLE.Creatures.NewTitle');
        (row.querySelector('.entry-name, .document-name') ?? row).append(mark);
      }
    } catch (err) {
      log.debug('Creature sync: could not mark new creatures in the Actors tab', err);
    }
  }

  /** Opening a new creature's sheet takes its "new" mark off. */
  async _handleSheetOpened(sheet) {
    const actor = sheet?.actor ?? sheet?.document;
    // Any GM opening it counts; players never see the mark.
    if (!this._defs || !game.user?.isGM || !actor?.getFlag?.(FLAG_SCOPE, NEW_FLAG)) return;
    try {
      await actor.update(flagRemoval(FLAG_SCOPE, NEW_FLAG), syncOptions({ [APPLY_OPTION]: true }));
      ui.actors?.render?.();
    } catch (err) {
      log.debug('Creature sync: could not clear the new mark', err);
    }
  }

  _handleUpdateActor(actor, change, options) {
    if (!this._active || options?.[APPLY_OPTION] || !this._pullKeys.length) return;
    const entityId = actor.getFlag(FLAG_SCOPE, CREATURE_FLAG);
    if (!this._follows(actor, entityId)) return;
    // A practice fight's damage is put back when it ends; Chronicle never hears it.
    if (inPracticeFight(actor, game.combats ?? [], FLAG_SCOPE)) return;
    const pullPaths = this._defs.fields.filter((f) => this._pullKeys.includes(f.key)).map((f) => f.foundry_path);
    if (!changedPaths(change).some((p) => pullPaths.some((pp) => p === pp || p.startsWith(`${pp}.`)))) return;
    this._schedulePull(actor);
  }

  /** Conditions arrive as active effects, not as an actor update. */
  _handleEffect(effect) {
    if (!this._active || !this._pullKeys.length) return;
    const actor = effect?.parent;
    if (actor?.documentName !== 'Actor' || !actor.getFlag(FLAG_SCOPE, CREATURE_FLAG)) return;
    if (inPracticeFight(actor, game.combats ?? [], FLAG_SCOPE)) return;
    this._schedulePull(actor);
  }

  /**
   * A combatant joined a fight: once the batch settles, put each player's
   * companion in its hero's initiative group, as Draw Steel's rule has a
   * companion act on its hero's turn.
   */
  _handleCombatant(combatant) {
    const combat = combatant?.parent;
    if (!this._active || game.system?.id !== 'draw-steel' || !combat?.groups || !combat.id) return;
    clearTimeout(this._turnTimers.get(combat.id));
    this._turnTimers.set(combat.id, setTimeout(() => {
      this._turnTimers.delete(combat.id);
      const run = (this._turnRuns.get(combat.id) ?? Promise.resolve()).then(() => this._groupCompanions(combat));
      this._turnRuns.set(combat.id, run);
      run.finally(() => { if (this._turnRuns.get(combat.id) === run) this._turnRuns.delete(combat.id); });
    }, TURN_DELAY_MS));
  }

  /**
   * The hero is the companion's Chronicle owner's assigned character here:
   * Chronicle keeps a companion's owner equal to its hero's, and claiming a
   * hero assigns it. Never throws; a failure leaves the fight ungrouped.
   */
  async _groupCompanions(combat) {
    try {
      if (!this._active) return;
      const mappings = getUserMappings();
      const pets = [];
      const userOf = new Map();
      for (const c of combat.combatants) {
        if (this._turnGrouped.has(c.id)) continue;
        const entityId = c.actor?.getFlag?.(FLAG_SCOPE, CREATURE_FLAG);
        const owner = entityId ? this._owners.get(entityId) : null;
        const user = owner ? game.users?.get?.(mappings?.[owner]) : null;
        const heroId = user?.character?.id;
        if (!heroId) continue;
        pets.push({ petActorId: c.actorId, heroActorId: heroId });
        userOf.set(heroId, user.id);
      }
      if (!pets.length) return;
      const plan = companionTurnPlan({
        combatants: combat.combatants.map((c) => ({ id: c.id, actorId: c.actorId ?? null, groupId: c.group?.id ?? null })),
        groups: [...combat.groups].map((g) => ({ id: g.id, type: g.type })),
        pets,
      });
      const write = syncOptions({ [APPLY_OPTION]: true });
      const ownerLevel = CONST.DOCUMENT_OWNERSHIP_LEVELS?.OWNER ?? 3;
      for (const step of plan) {
        let groupId = step.groupId;
        if (!groupId) {
          const hero = game.actors.get(step.heroActorId);
          const names = step.combatantIds.slice(1).map((id) => combat.combatants.get(id)?.name).filter(Boolean);
          const [group] = await combat.createEmbeddedDocuments('CombatantGroup', [{
            type: 'base',
            name: game.i18n.format('CHRONICLE.Creatures.TurnGroup', { hero: hero?.name ?? '', pets: names.join(', ') }),
            img: hero?.img,
            // The player activates the shared turn, as they would their hero's.
            ownership: { [userOf.get(step.heroActorId)]: ownerLevel },
          }], write);
          groupId = group?.id;
        }
        if (!groupId) continue;
        await combat.updateEmbeddedDocuments('Combatant', step.combatantIds.map((id) => ({ _id: id, group: groupId })), write);
        step.combatantIds.forEach((id) => this._turnGrouped.add(id));
      }
    } catch (err) {
      log.warn('Creature sync: could not put a companion on its hero\'s turn', err);
    }
  }

  /** The settings part whose live switch governs this module. */
  get syncPart() { return 'creatures'; }

  /** Waiting changes this module sends on "Sync now". */
  get heldKinds() { return ['creature.fields']; }

  /** Send one waiting change: what the actor's sent-back fields hold now. */
  async sendHeld(change) {
    const { actorId, keys } = change.data;
    if (!this._active) {
      if (!getSetting('syncCreatures')) return;
      throw new Error('creatures are not being synced from here yet');
    }
    const entityId = game.actors.get(actorId)?.getFlag(FLAG_SCOPE, CREATURE_FLAG);
    // Kept over a reload and sent before the connect pass reads who owns the page.
    if (entityId && !this._owners.has(entityId)) {
      const page = await this._api.get(`/entities/${entityId}`);
      if (page?.owner_user_id && playersMayRead(page)) this._owners.set(entityId, String(page.owner_user_id));
    }
    await this._pull(actorId, { rethrow: true, keys });
  }

  _schedulePull(actor) {
    const gate = this._syncManager?.pushGate?.('creatures') ?? 'send';
    if (gate === 'drop') return;
    if (gate === 'hold') {
      this._syncManager.holdChange(heldFields(actor), mergeHeldFields);
      return;
    }
    clearTimeout(this._pullTimers.get(actor.id));
    this._pullTimers.set(actor.id, setTimeout(() => {
      this._pullTimers.delete(actor.id);
      this._pull(actor.id);
    }, PULL_DELAY_MS));
  }

  /**
   * Send what the actor's sent-back fields hold now. A change Chronicle could
   * not be reached for is kept, and sent again on the next connect.
   * @param {string} actorId
   * @param {{rethrow?: boolean, keys?: string[]}} [opts] - rethrow a failure
   *   instead of keeping the change; `keys` sends only those fields.
   * @private
   */
  async _pull(actorId, { rethrow = false, keys = null } = {}) {
    const actor = game.actors.get(actorId);
    const entityId = actor?.getFlag(FLAG_SCOPE, CREATURE_FLAG);
    if (!this._active || !actor || !this._follows(actor, entityId)) return;
    const waiting = () => {
      const changed = changedPull(creaturePull(actor, this._defs.fields, this._pullKeys), this._known.get(entityId));
      return keys ? Object.fromEntries(Object.entries(changed).filter(([key]) => keys.includes(key))) : changed;
    };
    let fields = waiting();
    try {
      if (!(await this._sendBackAllowed(entityId)) || !this._follows(actor, entityId)) return;
      fields = waiting();
      if (!Object.keys(fields).length) return;
      // Only a Chronicle with creature-fields gets here, and it merges this
      // PUT into the page's fields rather than replacing them.
      await this._api.put(`/entities/${entityId}/fields`, { fields_data: fields });
      this._known.set(entityId, { ...this._known.get(entityId), ...fields });
    } catch (err) {
      log.warn(`Creature sync: could not send "${actor.name}" back to Chronicle`, err);
      if (rethrow) throw err;
      if (Object.keys(fields).length) this._syncManager?.keepUnsent?.(heldFields(actor, Object.keys(fields)), err, { merge: mergeHeldFields });
    }
  }
}
