/**
 * Chronicle Sync - Journal/Entity Sync
 *
 * Bidirectional sync between Chronicle entities and Foundry JournalEntries.
 * Supports standard text pages and Monk's Enhanced Journal pages.
 *
 * Sync flow:
 * - Chronicle → Foundry: Entity changes arrive via WebSocket, create/update JournalEntry.
 * - Foundry → Chronicle: JournalEntry changes detected via Hooks, push to Chronicle API.
 */

import { flagRemoval, keyRemoval } from './_flag-removal.mjs';
import { noticeText, escapeHtml } from './_escape-html.mjs';
import { getSetting, setSetting, getSyncExclusions, getUserMappings } from './settings.mjs';
import { ConflictError } from './api-client.mjs';
import { conflictEvent } from './_history-report.mjs';
import { FLAG_SCOPE, KEEP_LOCAL_FLAG, syncOptions } from './constants.mjs';
import { TYPE_SLUG_FLAG } from './_shop-journal.mjs';
import { _sanitizeIncomingHTML } from './_html-sanitizer.mjs';
import {
  toFoundrySecrets, toChronicleSecrets, secretBlockRanges, PART_ATTR,
  hideSecrets, withoutSecrets, letterWords, restoreSecrets, secretKeyer, hasClearSecrets, DEFAULT_PLACEHOLDER_TEXT,
  applyReveals, carryReveals, revealableSecrets, hasSecretBlock, piecesOwnedBy,
  hideWhole, wholePlaceholder,
} from './_gm-secrets.mjs';
import { retireOrTell } from './_kept-pictures.mjs';
import { keptParts, keepsUnknown, sameParts, readKeptPages } from './_kept-parts.mjs';
import { watchGMSecrets } from './gm-secret-view.mjs';
import { newJournalSheetFlags } from './chronicle-sheet.mjs';
import { playerSafeFacts } from './_chronicle-sheet-model.mjs';
import { defaultLevelForVisibility } from './_ownership.mjs';
import { inDmOnlyCategory } from './_dm-only-category.mjs';
import { hideUnviewableMentions, restoreHiddenMentions } from './_mention-hiding.mjs';
import { pageAccessOf, playersCanOpenPage, pageHiddenInJournal } from './_page-visibility.mjs';
import { isCalendarNoteJournal } from './calendar-sync.mjs';
import { _isAllowedImageHost, _describeRejection } from './_url-validation.mjs';
import { walkEntityPages, unwrapEntityList } from './_entity-page-walk.mjs';
import { pageFromLostCreate } from './_lost-create.mjs';
import { seenByPlayers } from './_inventory-plan.mjs';
import { folderChain, layoutFingerprint } from './_folder-tree.mjs';
import { KeyedQueue } from './_keyed-queue.mjs';
import { isMapJournal } from './_journal-ownership.mjs';
import { pickJournalCreateType, buildEntityCreateBody } from './_journal-create.mjs';
import { JournalPushDebouncer } from './_journal-push-debounce.mjs';
import { refusedForGood } from './_held-changes.mjs';
import { mergeJournalChange, changedJournalFields, mergeHeldJournal, sameSharing } from './_journal-push-fields.mjs';
import { setAside, LINK_FLAGS, LINK_ID_FLAGS, touchesLinkFlags } from './_set-aside.mjs';
import { isOldNotesJournal } from './_notes-folder.mjs';
import { queueRemoteDelete } from './_remote-deletes.mjs';
import { collapseChanges } from './_change-feed.mjs';
import { copyablePictureIds, toFoundryPictures, toChroniclePictures, uncopyPictures, copyIdOf, PICTURE_DIR_NAME } from './_inline-pictures.mjs';
import { sweepPlan } from './_picture-sweep.mjs';
import { PictureStore, watchGMPictures } from './picture-store.mjs';
import { mediaId } from './_creature-pictures.mjs';
import { sendsChangeHere, undoesLinkChangeHere, memberOf, mayEditPage } from './_change-author.mjs';
import { memberKey } from './_member-mapping.mjs';
import { keptOnPush, membersAtLeast, roleRank, scribeGrant } from './_role-grants.mjs';
import { ASK, askModel, sameName } from './_player-asks.mjs';
import { getPlayerAsks, playerName } from './player-asks.mjs';
import { linkFence, findLinked } from './_link-fence.mjs';


/** The facts flag write for a journal update; nothing when facts are unknown. */
function factsUpdate(facts) {
  return facts ? { [`flags.${FLAG_SCOPE}.facts`]: facts } : {};
}

/** Page flag marking the Image page sync keeps in step with the page's picture. */
const IMAGE_PAGE_FLAG = 'entityImage';

/**
 * Validate and resolve a Chronicle entity's `image_path` to a safe src
 * string. Mirrors map-sync._mapImageSrc's host allowlist: a full http(s)
 * URL is allowed only if scheme+hostname match apiUrl (any mismatch drops
 * to "" and is logged); a relative path is prefixed with the apiUrl base.
 *
 * @param {string|null|undefined} imagePath
 * @returns {string} Safe image src, or "" if absent/rejected.
 */
function _resolveEntityImageSrc(imagePath) {
  if (!imagePath || typeof imagePath !== 'string') return '';
  const apiUrl = getSetting('apiUrl');
  if (/^https?:/i.test(imagePath)) {
    if (_isAllowedImageHost(imagePath, apiUrl)) return imagePath;
    console.warn(_describeRejection('entity_image', imagePath, apiUrl));
    return '';
  }
  if (imagePath.startsWith('/')) {
    const baseUrl = apiUrl?.replace(/\/+$/, '');
    return baseUrl ? `${baseUrl}${imagePath}` : imagePath;
  }
  return '';
}

/**
 * JournalSync handles entity ↔ JournalEntry synchronization.
 */
/**
 * Where a page that breaks at heading match `m` starts: at the heading, or
 * earlier at the GM-only start of that same heading, which pull split into
 * a secret block just before it.
 * @param {string} html
 * @param {RegExpMatchArray} m
 * @param {Array<[number, number]>} secret - secretBlockRanges(html)
 * @returns {number}
 */
function headingStart(html, m, secret) {
  const part = getPart(m[0]);
  let start = m.index;
  if (!part) return start;
  for (;;) {
    const before = secret.find(([, end]) => end <= start && !html.slice(end, start).trim());
    if (!before || getPart(html.slice(before[0], before[1])) !== part) return start;
    start = before[0];
  }
}

function getPart(html) {
  const tag = /^<[^>]*>/.exec(html);
  const m = tag && new RegExp(`\\s${PART_ATTR}=(["'])([^"']*)\\1`, 'i').exec(tag[0]);
  return m ? m[2] : null;
}

/** True when page text begins with an h1/h2, after any GM-only start of it. */
function startsWithHeading(content) {
  const text = content.trim();
  if (/^<h[12][^>]*>/i.test(text)) return true;
  const at = secretBlockRanges(text);
  let pos = 0;
  for (const [start, end] of at) {
    if (start !== pos) break;
    pos = end;
    while (/\s/.test(text[pos] || '')) pos++;
  }
  return pos > 0 && /^<h[12][^>]*>/i.test(text.slice(pos));
}

/**
 * Text a saved page shows where GM-only content was. Owners of a page see
 * it; the GM's client shows the content over it.
 * @returns {string}
 */
/** Journals re-pulled per connect to hide GM-only text an older version stored. */
const STORED_SECRET_PULLS_PER_CONNECT = 20;

/** Page names sync gives text that has no heading of its own. */
/** On a journal: ids of the pages that hold its Chronicle page's text. */
const SYNCED_PAGES_FLAG = 'syncedPages';
/** How long another GM's sharing change gets to reach Chronicle before a pull may set sharing again. */
const OTHERS_OWNERSHIP_MS = 15000;
/** Journal flag: the parts its page kept from players when last written. */
const KEPT_FLAG = 'keptParts';

const LEAD_CONTENT = 'Content';
const LEAD_OVERVIEW = 'Overview';
const LEAD_PAGE_NAMES = new Set([LEAD_CONTENT, LEAD_OVERVIEW]);

function hiddenMentionText() {
  const key = 'CHRONICLE.Mentions.Hidden';
  const text = globalThis.game?.i18n?.localize?.(key);
  return text && text !== key ? text : 'a hidden page';
}

function secretPlaceholderText() {
  const key = 'CHRONICLE.Secrets.Placeholder';
  const text = globalThis.game?.i18n?.localize?.(key);
  return text && text !== key ? text : DEFAULT_PLACEHOLDER_TEXT;
}

export class JournalSync {
  constructor() {
    /** @type {import('./api-client.mjs').ChronicleAPI|null} */
    this._api = null;

    /** @type {import('./sync-manager.mjs').SyncManager|null} */
    this._syncManager = null;

    // Incoming Chronicle changes apply per entity, in arrival order. Writes
    // sync makes carry syncOptions(), which the Foundry hooks use to ignore
    // only sync's own echoes (a GM edit made meanwhile still pushes).
    /** @type {KeyedQueue} */
    this._queue = new KeyedQueue();

    // Chronicle's categories, sidebar folders and the parents of pages seen,
    // for placing journals in matching Foundry folders (_folder-tree.mjs).
    this._tree = { types: new Map(), folders: new Map(), parents: new Map(), access: new Map() };
    /** Folder creates in flight by level key, so a burst makes one folder. */
    this._folderMaking = new Map();

    /**
     * Journals whose create POST is in flight (journal id -> name). The
     * `entity.created` broadcast can arrive before the POST returns and the
     * journal is flagged; without this it would spawn a second journal.
     * @type {Map<string, string>}
     */
    this._inFlightCreates = new Map();

    /** Entity ids seen / completeness of the last full walk, for reconcile. */
    this._lastWalk = null;

    /**
     * GM-only content behind each placeholder in a journal page (placeholder
     * id -> Chronicle HTML). Memory only, on the GM's client: a saved page
     * never holds it (scripts/_gm-secrets.mjs).
     * @type {Map<string, string>}
     */
    this._secretPieces = new Map();
    /**
     * The Chronicle page each placeholder id came from. A page is only ever
     * filled or restored from its own pieces: a player who owns one journal
     * could otherwise paste another journal's placeholder id into it and
     * have the GM's client fill that GM-only text in.
     * @type {Map<string, string>}
     */
    this._secretOwners = new Map();
    /** @type {Map<string, Promise<void>>} entity id -> read in flight */
    this._secretLoads = new Map();
    /** Journals already warned about this session, by id. */
    this._warnedUnrestored = new Set();
    /** Journals the GM was told keep parts back this session, by what was said. */
    this._toldKept = new Set();
    /** Entities whose GM-only content the view has read this session. */
    this._secretViewLoaded = new Set();
    this._stopGMSecrets = null;

    // Bound hook handlers for cleanup.
    /** Whether the full journal hooks are on (journals synced at init). */
    this._hooked = false;
    this._fence = linkFence;
    // The link guard alone, for while the full hooks are off.
    const guardFailed = (err) => console.warn('Chronicle: could not undo a player\'s link change', err);
    this._onGuardCreate = (journal, _options, userId) => { if (!this._hooked) this._guardCreate(journal, userId)?.catch(guardFailed); };
    this._onGuardUpdate = (journal, change, _options, userId) => { if (!this._hooked) this._guardUpdate(journal, change, userId)?.catch(guardFailed); };
    this._onCreateJournal = this._handleCreateJournal.bind(this);
    this._onUpdateJournal = this._handleUpdateJournal.bind(this);
    this._onDeleteJournal = this._handleDeleteJournal.bind(this);
    this._onPageChange = this._handlePageChange.bind(this);
    this._onPageUpdate = (page, change, options, userId) => this._handlePageChange(page, options, userId);
    this._onPreUpdatePage = this._fillReveals.bind(this);
    this._onCloseJournalSheet = this._handleCloseJournalSheet.bind(this);
    this._onBeforeUnload = () => this._journalPushDebouncer.flushAll();

    // Debounce Foundry -> Chronicle pushes per journal: a GM typing fires
    // updateJournalEntry repeatedly, and a PUT per edit would run into the
    // API key's requests-per-minute limit (API-CONTRACT.md). A pending push
    // is flushed on journal close and world unload, so the last edit is
    // never left behind a timer that doesn't get to fire.
    /** Name/ownership changes seen since a journal's last push, by journal id. */
    this._pendingJournalChanges = new Map();
    /** Who made the last change of a pending burst, by journal id. */
    this._pendingJournalAuthors = new Map();
    /** When the last change of a pending burst was made (ms), for "Newest wins". */
    this._pendingJournalEditAt = new Map();
    /** Players with a change in a pending burst, by journal id. */
    this._pendingPlayerEdits = new Map();
    /** Journals the GM was already told hold a player's unsent text. */
    this._warnedPlayerText = new Set();
    /** Journals already told of a page that stays in Foundry, this session. */
    this._warnedPagesKept = new Set();
    /** Journals whose sharing is being sent now. */
    this._pushingOwnership = new Set();
    /** Journal id -> the ownership it is about to have, while its text is sent ahead of it. */
    this._openingAs = new Map();
    /** Journal id -> when another GM changed its sharing. */
    this._othersOwnershipAt = new Map();
    this._journalPushDebouncer = new JournalPushDebouncer(
      (journal, entityId) => { this._pushJournalUpdate(journal, entityId); }
    );
  }

  /**
   * Initialize the journal sync module.
   * @param {import('./api-client.mjs').ChronicleAPI} api
   */
  async init(api) {
    this._api = api;

    // A player's link change is undone whether or not journals sync now:
    // switching them on mid-session starts pulls at once, through whatever
    // links stand. While the full hooks are on, they undo it themselves.
    Hooks.on('createJournalEntry', this._onGuardCreate);
    Hooks.on('updateJournalEntry', this._onGuardUpdate);
    if (!getSetting('syncJournals')) return;
    this._hooked = true;

    this._pictures = new PictureStore({ api });
    if (game.user?.isGM) this._stopGMPictures = watchGMPictures(this._pictures);

    // Register Foundry hooks for JournalEntry changes.
    Hooks.on('createJournalEntry', this._onCreateJournal);
    Hooks.on('updateJournalEntry', this._onUpdateJournal);
    Hooks.on('deleteJournalEntry', this._onDeleteJournal);
    // Page text lives in embedded pages, whose edits fire their own hooks
    // and never updateJournalEntry.
    Hooks.on('createJournalEntryPage', this._onPageChange);
    Hooks.on('updateJournalEntryPage', this._onPageUpdate);
    Hooks.on('deleteJournalEntryPage', this._onPageChange);
    if (game.user?.isGM) Hooks.on('preUpdateJournalEntryPage', this._onPreUpdatePage);
    // v12's sheet fires closeJournalSheet; v13+ (ApplicationV2) fires
    // closeJournalEntrySheet.
    Hooks.on('closeJournalSheet', this._onCloseJournalSheet);
    Hooks.on('closeJournalEntrySheet', this._onCloseJournalSheet);
    globalThis.window?.addEventListener?.('beforeunload', this._onBeforeUnload);
    if (game.user?.isGM) this._stopGMSecrets = watchGMSecrets((id) => this._secretFor(id));

    console.debug('Chronicle: Journal sync initialized');
  }

  /**
   * Handle incoming WebSocket messages for entity events.
   * @param {object} msg
   */
  async onMessage(msg) {
    if (!getSetting('syncJournals')) return;

    switch (msg.type) {
      case 'entity.created':
        await this._onEntityCreated(msg.payload);
        break;
      case 'entity.updated':
        await this._onEntityUpdated(msg.payload);
        break;
      case 'entity.deleted':
        await this._onEntityDeleted(msg.payload);
        break;
      case 'entity_type.created':
      case 'entity_type.updated':
        await this._onEntityTypeChanged(msg.payload);
        if (msg.type === 'entity_type.updated') await this._refreshKept();
        break;
      case 'entity_type.deleted':
        // Folders remain but lose their Chronicle link. The category may have
        // been merged into another, which Chronicle announces only as this
        // delete, so its pages can now be the DM team's.
        await this._hideMovedPages();
        break;
    }
  }

  /**
   * Handle a sync mapping received during initial sync.
   * @param {object} mapping
   */
  async onSyncMapping(mapping) {
    if (mapping.chronicle_type !== 'entity') return;
    if (!getSetting('syncJournals')) return;

    // 1. Happy path: the mapping's stored external_id matches a current
    //    Foundry journal.
    let journal = game.journal.get(mapping.external_id);

    // 2. Fallback: find by `entityId` flag. Catches the case where the
    //    journal was previously synced but the mapping's external_id is
    //    stale (e.g., world re-import / migration). Without this the
    //    handler would create a duplicate journal and trigger a 400
    //    mapping conflict.
    if (!journal) {
      journal = game.journal.find(
        (j) => j.getFlag(FLAG_SCOPE, 'entityId') === mapping.chronicle_id
      );
    }

    // No journal: a mapping is only ever written by this module after it
    // made the journal, so the journal was deleted here. Recreating it would
    // undo the GM's delete on every connect; the dashboard Resync is the
    // way to bring it back on purpose.
    if (!journal) {
      console.debug(`Chronicle: mapping for entity ${mapping.chronicle_id} has no journal here; not recreating`);
    }
  }

  /**
   * Catch up on connect: apply what changed in Chronicle while Foundry was
   * closed or disconnected. Chronicle does not touch a sync mapping when a
   * page changes, so the mapping pull misses page edits, deletions and new
   * pages; this walks the entity list instead, with the dashboard Resync's
   * logic (update changed pages, create missing ones), then sets aside
   * journals whose page is gone. Runs on every connect and reconnect.
   */
  /** Change-feed area this module reads at connect (see SyncManager). */
  get feedArea() { return 'journals'; }

  /** The settings part whose direction and live switch govern this module. */
  get syncPart() { return 'journals'; }

  /** Waiting changes this module sends on "Sync now". */
  get heldKinds() { return ['journal.create', 'journal.update', 'journal.delete']; }

  /** @returns {'send'|'hold'|'drop'} what to do with a Foundry journal change. @private */
  _pushGate() { return this._syncManager?.pushGate?.('journals') ?? 'send'; }

  /**
   * Send one waiting change. A journal that has gone, or whose link has
   * changed since, has nothing to send.
   * @param {{key: string, kind: string, label: string, data: object}} change
   */
  async sendHeld(change) {
    const journal = game.journal.get(change.key.slice('journal:'.length));
    if (change.kind === 'journal.delete') {
      const entityId = change.data.entityId;
      if (!entityId) return;
      if (change.data.player) {
        const gone = { id: change.key.slice('journal:'.length), name: change.label };
        await this._handlePlayerDelete(gone, entityId, change.data.player);
        return;
      }
      queueRemoteDelete({
        label: change.label,
        run: () => this._api.delete(`/entities/${entityId}`),
        kept: () => this._syncOffAfterDelete(entityId, change.label),
      });
      return;
    }
    if (!journal) return;
    const entityId = journal.getFlag(FLAG_SCOPE, 'entityId');
    if (change.kind === 'journal.create') {
      if (!entityId) {
        await this._pushNewJournal(journal, game.user.id, {
          rethrow: true,
          ...(change.data.unsent ? { lost: { name: change.label, at: change.at } } : {}),
        });
      }
      return;
    }
    if (!entityId || entityId !== change.data.entityId) return;
    this._pendingJournalChanges.set(journal.id, { name: !!change.data.name, ownership: !!change.data.ownership });
    this._pendingJournalEditAt.set(journal.id, Number(change.data.editedAt) || 0);
    if (change.data.players?.length) this._pendingPlayerEdits.set(journal.id, new Set(change.data.players));
    await this._pushJournalUpdate(journal, entityId, { rethrow: true });
  }

  /** A newer edit is waiting in the debounce; its push sends what is kept after it. */
  isSending(key) { return this._journalPushDebouncer.has(key.slice('journal:'.length)); }

  /** Journals use the feed only while journal sync is on. */
  feedActive() { return !!getSetting('syncJournals'); }

  /**
   * Connect-time catch-up. With the change feed, only the pages Chronicle
   * says changed are refetched; without it (first connect, an older server,
   * a feed gap) every page is walked.
   *
   * @param {{feed?: {mode: 'delta', changes: object[]}|{mode: 'full'}}} [opts]
   */
  async onInitialSync({ feed } = {}) {
    if (!game.user.isGM || !this._api || !getSetting('syncJournals')) return;
    // lastSyncTime is still the previous sync's here (SyncManager writes the
    // new one after every module's onInitialSync). None yet → no creates:
    // a first connect leaves importing to the import wizard.
    const createdAfter = getSetting('lastSyncTime') || null;
    let relayout = false;
    try {
      relayout = await this._loadTree();
    } catch (err) {
      console.warn('Chronicle: could not read categories and folders; journals stay where they are', err);
    }
    if (feed?.mode === 'delta') {
      await this._catchUpFromFeed(feed.changes, feed.createdAfter ?? createdAfter);
      if (relayout) {
        const walked = await this._walkPages();
        await this._hideDmOnlyPages(walked.entities);
        if (!walked.truncated) await this._placeAll(walked.entities);
      }
      await this._refreshKept();
      await this._hideStoredSecrets();
      return;
    }
    const summary = await this.resyncAll({ verbose: false, onlyChanged: true, createdAfter });
    // A failed or partial walk proves nothing about deletions.
    if (summary.errors > 0 && !this._lastWalk) throw new Error('journal reconcile: entity list failed');
    if (relayout && this._lastWalk) await this._hideDmOnlyPages(this._lastWalkEntities);
    if (relayout && this._lastWalk && !this._lastWalk.truncated) await this._placeAll(this._lastWalkEntities);
    await this._setAsideMissing();
    await this._refreshKept();
    await this._hideStoredSecrets();
  }

  /**
   * Apply the pages the change feed lists. Same rules as the full walk: a
   * journal already at the page's version is left alone, a new journal is
   * made only for a page created since the cursor (an older page with no
   * journal is one the GM deleted here), and a removed page sets its journal
   * aside only on a definite 404. "Created since" is the page's own
   * `created_at` against the cursor's `createdAfter`, not the feed's
   * `created` entry: the feed replays entries a previous connect already
   * applied. Throws when any page failed, so the cursor is not advanced past
   * it.
   *
   * @param {object[]} changes
   * @param {string|null} createdAfter - Saved with the cursor.
   * @private
   */
  async _catchUpFromFeed(changes, createdAfter) {
    const outcomes = collapseChanges(changes, 'entity');
    let errors = 0;
    for (const [entityId, op] of outcomes) {
      const journal = this._findJournal(entityId);
      try {
        if (op === 'deleted') {
          if (journal) await this._setAsideIfGone(journal, entityId);
          continue;
        }
        let entity;
        try {
          entity = await this._api.get(`/entities/${entityId}`);
        } catch (err) {
          // Removed after this change was recorded: its own delete entry may
          // be later in the feed, but check rather than rely on it.
          if ((err?.status ?? err?.statusCode) === 404) {
            this._expectedGone(entityId);
            if (journal) await this._setAsideIfGone(journal, entityId, { knownGone: true });
            continue;
          }
          throw err;
        }
        if (!entity?.id || this._isExcluded(entity) || this._isHandledByActorSync(entity)) continue;
        if (journal) {
          if (entity.updated_at && journal.getFlag(FLAG_SCOPE, 'chronicleUpdatedAt') === entity.updated_at) continue;
          await this._onEntityUpdated(entity);
        } else if (this._syncManager?.removedLinks?.find(entity.id) || (op === 'created' && createdAfter && entity.created_at
            && Date.parse(entity.created_at) > Date.parse(createdAfter))) {
          await this._createJournalFromEntity(entity);
        }
      } catch (err) {
        errors++;
        console.warn(`Chronicle: catch-up failed for entity ${entityId}:`, err);
      }
    }
    if (errors > 0) throw new Error(`journal catch-up: ${errors} page(s) failed`);
  }

  /**
   * Pull again each linked journal whose page now keeps other parts from
   * players than when it was last written. A layout change leaves a page's
   * version alone, so neither the change feed nor a walk shows it. A failed
   * page keeps its old mark and is tried again on the next connect.
   * @private
   */
  async _refreshKept() {
    if (!this._api) return;
    const kept = await readKeptPages(this._api);
    if (!kept) return;
    for (const journal of [...(game.journal?.contents ?? [])]) {
      const entityId = journal.getFlag(FLAG_SCOPE, 'entityId');
      if (!entityId || this._ownedElsewhere(journal)) continue;
      if (sameParts(journal.getFlag(FLAG_SCOPE, KEPT_FLAG), kept.get(entityId))) continue;
      try {
        const entity = await this._api.get(`/entities/${entityId}`);
        if (entity?.id) await this._onEntityUpdated(entity);
      } catch (err) {
        console.warn(`Chronicle: could not refresh "${journal.name}" after its layout changed`, err);
      }
    }
  }

  /**
   * What a page keeps from players: as this copy says, else as its journal
   * last heard.
   * @private
   */
  _keptOf(entity, journal = this._findJournal(entity?.id)) {
    return keptParts(entity, journal?.getFlag(FLAG_SCOPE, KEPT_FLAG));
  }

  /**
   * Set aside journals linked to a page Chronicle no longer has. Only after
   * a complete walk, and only on a definite 404 for that page, so a flaky
   * request or a page the key cannot see never unlinks a healthy journal.
   * @private
   */
  async _setAsideMissing() {
    const walk = this._lastWalk;
    if (!walk || walk.truncated) return;
    for (const journal of [...game.journal.contents]) {
      const eid = journal.getFlag(FLAG_SCOPE, 'entityId');
      if (!eid || walk.ids.has(eid)) continue;
      await this._setAsideIfGone(journal, eid);
    }
  }

  /**
   * Set a linked journal aside when its Chronicle page is definitely gone
   * (a 404, or `knownGone` from a 404 the caller just saw). Journals owned by
   * another area (calendar notes, notes, maps, actor-linked) are left alone.
   * @private
   */
  async _setAsideIfGone(journal, eid, { knownGone = false } = {}) {
    if (isCalendarNoteJournal(journal) || isOldNotesJournal(journal, FLAG_SCOPE) || isMapJournal(journal, FLAG_SCOPE)) return;
    if (this._isActorLinked(eid)) return;
    let gone = knownGone;
    if (!gone) {
      try {
        await this._api.get(`/entities/${eid}`);
      } catch (err) {
        gone = (err?.status ?? err?.statusCode) === 404;
        if (gone) this._expectedGone(eid);
      }
    }
    if (!gone) return;
    await this._queue.run(eid, async () => {
      this._journalPushDebouncer.cancel(journal.id);
      this._pendingJournalChanges.delete(journal.id);
      await setAside(journal, FLAG_SCOPE, syncOptions());
      this._syncManager?.removedLinks?.note(eid, journal.id);
      ui.notifications?.info?.(game.i18n.format('CHRONICLE.Removed.Entity', { name: noticeText(journal.name) }));
      this._syncManager?.logActivity?.('unlink', `"${journal.name}" is gone from Chronicle; its journal was set aside`);
    });
  }

  /**
   * A 404 that answered "is this page still there?" is the answer, not a
   * failure, so it leaves the error log; the outcome goes in the activity log.
   * @private
   */
  _expectedGone(entityId) {
    this._api?.dropLastErrorLogEntry?.({ path: `/entities/${entityId}`, status: 404 });
  }

  /** True when a synced actor already carries this entity id. @private */
  _isActorLinked(entityId) {
    return game.actors?.contents?.some((a) => a.getFlag(FLAG_SCOPE, 'entityId') === entityId) ?? false;
  }

  /**
   * Run after all modules complete `onInitialSync`. Sets aside journals of
   * characters that sync as actors, and blanks stored pictures from pages
   * hidden from players.
   */
  async onPostInitialSync() {
    await this.cleanupActorJournalDuplicates();
    await this.sweepHiddenPictures();
  }

  /**
   * Blank the world copies that only pages players can't open show. Sync no
   * longer copies those pages' pictures, but copies made earlier, or before
   * a page was hidden, are still world files anyone with the address or the
   * file browser can load. Each hidden page is pointed back at the
   * Chronicle path, which the GM's screen shows through a signed link, and
   * then the copy is overwritten with a blank picture (Foundry gives modules
   * no way to delete a file). Runs on every connect and does nothing once
   * nothing is left; a page any player can open in Foundry, or whose
   * visibility sync can't confirm, keeps its copies.
   * @returns {Promise<{blanked: string[], failed: string[]}>}
   */
  async sweepHiddenPictures() {
    const result = { blanked: [], failed: [] };
    if (!game.user?.isGM || !this._pictures) return result;
    try {
      const files = await this._pictures.listCopies();
      if (files.length === 0) return result;
      const blanked = this._pictures.retiredIds?.() ?? [];
      let sources = this._pictureSources();
      if (!sources) return result;
      let plan = sweepPlan(files, sources, blanked);
      // A catch-up connect lists only changed pages; read the rest only
      // when a copy's fate depends on one of them.
      if (plan.unsure && await this._learnAllPageAccess()) {
        sources = this._pictureSources();
        if (!sources) return result;
        plan = sweepPlan(files, sources, blanked);
      }
      for (const { id, path, refs } of plan.sweep) {
        for (const page of refs) await this._unpointPage(page, id);
        const done = await this._pictures.retire(path);
        (done ? result.blanked : result.failed).push(path);
      }
    } catch (err) {
      console.warn('Chronicle: could not check the stored pictures of hidden pages', err);
      return result;
    }
    this._reportPictureSweep(result);
    return result;
  }

  /**
   * Read every page's visibility in one walk. A page the walk misses, or a
   * walk that fails, leaves that page unknown, and unknown keeps copies.
   * @returns {Promise<boolean>} whether anything was read
   * @private
   */
  async _learnAllPageAccess() {
    try {
      const walked = await walkEntityPages(
        (page, perPage) => this._api.get(`/entities?per_page=${perPage}&page=${page}`),
        unwrapEntityList,
      );
      for (const e of walked.entities) this._rememberEntity(e);
      if (walked.truncated) {
        console.warn(`Chronicle: the page list stopped at ${walked.entities.length}; stored pictures of pages past that are left as they are.`);
      }
      return walked.entities.length > 0;
    } catch (err) {
      console.warn('Chronicle: could not list pages to check their stored pictures', err);
      return false;
    }
  }

  /**
   * Whether any player can open a document in Foundry, whatever Chronicle
   * says: a page shared with one player, or opened by the GM's own
   * ownership settings, keeps its pictures. A document that can't answer
   * counts as open.
   * @private
   */
  _anyPlayerCanOpen(doc) {
    if (typeof doc?.testUserPermission !== 'function') return true;
    for (const user of game.users?.contents ?? []) {
      if (!user.isGM && doc.testUserPermission(user, 'LIMITED')) return true;
    }
    return false;
  }

  /**
   * Every document in the world that could name a picture copy, for
   * `sweepPlan`. Only the text and picture of a sync page that no player can
   * open in Foundry and that Chronicle says players can't open count as
   * hidden; one whose Chronicle visibility sync hasn't read is unknown.
   * Flags, a player notes page, a map, an actor, a scene or anything else
   * keeps a copy. Null when any document can't be read, so a partial scan
   * never blanks a copy that is still shown.
   * @returns {import('./_picture-sweep.mjs').PictureSource[]|null}
   * @private
   */
  _pictureSources() {
    const out = [];
    const all = (doc) => JSON.stringify(doc?.toObject?.() ?? doc ?? null);
    try {
      for (const j of game.journal?.contents ?? []) {
        const eid = j.getFlag(FLAG_SCOPE, 'entityId');
        const syncPage = !!eid && !this._ownedElsewhere(j);
        // Flags feed other windows (shop room, maps), so a copy named there stays.
        out.push({ text: JSON.stringify(j.flags ?? {}), state: 'open' });
        for (const p of j.pages ?? []) {
          let state = 'open';
          if (syncPage && !p.getFlag(FLAG_SCOPE, 'isPlayerNotes') && !this._anyPlayerCanOpen(p)) {
            if (!this._tree.access.has(String(eid))) state = 'unknown';
            else if (!this.playersCanOpenPage(eid)) state = 'hidden';
          }
          if (state === 'open') {
            out.push({ text: all(p), state });
            continue;
          }
          out.push({ text: JSON.stringify({ src: p.src ?? '', html: p.text?.content ?? '' }), state, ref: state === 'hidden' ? p : undefined });
          out.push({ text: JSON.stringify(p.flags ?? {}), state: 'open' });
        }
      }
      const others = ['actors', 'items', 'scenes', 'macros', 'tables', 'cards', 'playlists', 'messages', 'users', 'combats'];
      for (const key of others) {
        for (const doc of game[key]?.contents ?? []) out.push({ text: all(doc), state: 'open' });
      }
    } catch (err) {
      console.warn('Chronicle: could not read every document; stored pictures left as they are', err);
      return null;
    }
    return out;
  }

  /**
   * Whether any document in the world names a picture copy, whoever can open
   * it. True when the world can't be read whole.
   * @param {string} mediaId
   * @returns {boolean}
   */
  pictureInUse(mediaId) {
    const id = String(mediaId || '').toLowerCase();
    const sources = this._pictureSources();
    return !id || !sources || sources.some((s) => String(s.text || '').toLowerCase().includes(id));
  }

  /**
   * Point a hidden page's pictures that show one copy back at Chronicle.
   * A failure leaves the page showing a blank picture on the GM's screen,
   * never the picture to players.
   * @private
   */
  async _unpointPage(page, id) {
    try {
      const updates = {};
      if (copyIdOf(page.src) === id) updates.src = `/media/${id}`;
      const html = page.text?.content;
      if (html) {
        const next = uncopyPictures(html, [id]);
        if (next !== html) updates['text.content'] = next;
      }
      if (Object.keys(updates).length) await page.update(updates, syncOptions());
    } catch (err) {
      console.warn(`Chronicle: could not point "${page?.name}" back at Chronicle's picture`, err);
    }
  }

  /**
   * Tell the GM what the sweep did. The blanked files stay in the folder
   * and show nothing; a file that could not be blanked still shows the
   * picture, so its path is given for deleting by hand.
   * @private
   */
  _reportPictureSweep({ blanked, failed }) {
    if (blanked.length) {
      console.info('Chronicle: blanked these copies of pictures from hidden pages:', blanked);
      this._syncManager?.logActivity?.('update', `Blanked ${blanked.length} stored picture(s) from pages players can't open`);
      ui.notifications.info(
        `Chronicle: ${blanked.length} picture(s) from pages players can't open were blanked in this world's files. The empty files stay; the list is in the browser console (F12).`
      );
    }
    if (failed.length) {
      console.warn('Chronicle: could not blank these copies of pictures from hidden pages; delete them from the server:', failed);
      this._syncManager?.logActivity?.('error', `Could not blank ${failed.length} stored picture(s) from hidden pages: ${failed.join(', ')}`);
      ui.notifications.warn(
        `Chronicle: ${failed.length} picture(s) from pages players can't open are still in this world's files. Delete them from the server's Data folder: ${noticeText(failed.slice(0, 5).join(', ') + (failed.length > 5 ? ' (full list in the browser console, F12)' : ''))}.`,
        { permanent: true }
      );
    }
  }

  /**
   * Re-fetch every Chronicle entity and apply it to Foundry. Unlike
   * `_onPullAll` (which only creates journals for chronicle-only entities),
   * this also updates existing journals (content, name, ownership), so it
   * repairs journals that synced before a permission change.
   *
   * Paginated fetch of all entities; for each, update if a journal exists
   * (re-running `_buildOwnership`) or create it otherwise. Sequential, not
   * parallelized, so a large campaign doesn't hammer the API.
   *
   * `onlyChanged` skips journals already at the entity's `updated_at` (the
   * connect-time catch-up); the dashboard button refreshes everything.
   *
   * @param {{verbose?: boolean, onlyChanged?: boolean}} [opts]
   * @returns {Promise<{updated: number, created: number, skipped: number, errors: number}>}
   */
  async resyncAll({ verbose = true, onlyChanged = false, createdAfter } = {}) {
    if (!game.user.isGM || !this._api) {
      return { updated: 0, created: 0, skipped: 0, errors: 0 };
    }
    if (!getSetting('syncJournals')) {
      return { updated: 0, created: 0, skipped: 0, errors: 0 };
    }

    if (verbose) ui.notifications.info('Chronicle: fetching pages to sync again…');

    // A resync started from the dashboard runs before any connect has read
    // the folder layout; without it every new journal would land loose.
    let relayout = false;
    if (!this._treeLoaded) {
      try {
        relayout = await this._loadTree();
      } catch (err) {
        console.warn('Chronicle: could not read categories and folders; journals stay where they are', err);
      }
    }

    // Shares the walk with the dashboard's _buildEntityGroups
    // (_entity-page-walk.mjs). A walk cut short must report `truncated`, not
    // a clean finish.
    let allEntities = [];
    let truncated = false;
    this._lastWalk = null;
    try {
      const walked = await walkEntityPages(
        (page, perPage) => this._api.get(`/entities?per_page=${perPage}&page=${page}`),
        unwrapEntityList,
      );
      allEntities = walked.entities;
      truncated = walked.truncated;
      this._lastWalkEntities = walked.entities;
      for (const e of walked.entities) this._rememberEntity(e);
      this._lastWalk = { ids: new Set(walked.entities.map((e) => e?.id).filter(Boolean)), truncated };
    } catch (err) {
      const status = err?.status || null;
      console.warn(`Chronicle JournalSync.resyncAll: GET /entities failed (${status || 'network'})`, err);
      ui.notifications.error(
        `Chronicle: could not fetch pages from Chronicle${status ? ` (HTTP ${status})` : ''}. Check the connection in Chronicle settings.`
      );
      return { updated: 0, created: 0, skipped: 0, errors: 1 };
    }

    console.debug(`Chronicle: resyncAll fetched ${allEntities.length} entity(ies).`);

    // A truncated walk means entities exist that this pass never saw. Say so
    // — a resync that quietly covers part of the campaign and reports success
    // is worse than one that refuses.
    if (truncated) {
      console.warn(`Chronicle: resyncAll stopped at ${allEntities.length} entities; the campaign has more.`);
      ui.notifications.warn(
        `Chronicle: sync again covered only the first ${allEntities.length} pages — the campaign has more. Run it again or narrow your sync exclusions.`
      );
    }

    // Build a fast lookup of already-linked journals by chronicle entity id.
    const journalByEntityId = new Map();
    for (const j of game.journal.contents) {
      const eid = j.getFlag(FLAG_SCOPE, 'entityId');
      if (eid) journalByEntityId.set(eid, j);
    }

    let updated = 0;
    let created = 0;
    let skipped = 0;
    let errors = 0;

    for (const entity of allEntities) {
      if (!entity?.id) { skipped++; continue; }

      // Skip: excluded by dashboard settings.
      if (this._isExcluded(entity)) { skipped++; continue; }

      // Skip: character entities are handled by ActorSync.
      if (this._isHandledByActorSync(entity)) { skipped++; continue; }

      const journal = journalByEntityId.get(entity.id);

      try {
        if (journal && onlyChanged && entity.updated_at
            && journal.getFlag(FLAG_SCOPE, 'chronicleUpdatedAt') === entity.updated_at) {
          skipped++;
          continue;
        }
        if (journal) {
          // Journal exists → fetch full entity data and update (refreshes
          // content + re-runs _buildOwnership so permissions are current).
          let fullEntity = entity;
          try {
            fullEntity = (await this._api.get(`/entities/${entity.id}`)) || entity;
          } catch (fetchErr) {
            console.warn(`Chronicle: resyncAll — failed to fetch full entity ${entity.id}, updating with summary`, fetchErr);
          }
          // _onEntityUpdated skips character entities again via _isHandledByActorSync,
          // but the check above already guards against that; calling it handles the
          // update path (name, content pages, ownership) cleanly.
          await this._onEntityUpdated(fullEntity);
          updated++;
        } else {
          // Connect-time pass: only pages made in Chronicle since the last
          // sync get a new journal. An older page with no journal is one the
          // GM deleted here (and chose to keep in Chronicle) or never
          // imported, and must not keep coming back on every reconnect.
          // One restored in Chronicle is as old, but is owed its journal back.
          if (createdAfter !== undefined && !this._syncManager?.removedLinks?.find(entity.id)
              && !(createdAfter && entity.created_at && Date.parse(entity.created_at) > Date.parse(createdAfter))) {
            skipped++;
            continue;
          }
          // No journal yet → fetch full entity and create.
          let fullEntity = entity;
          try {
            fullEntity = (await this._api.get(`/entities/${entity.id}`)) || entity;
          } catch (fetchErr) {
            console.warn(`Chronicle: resyncAll — failed to fetch full entity ${entity.id}, creating with summary`, fetchErr);
          }
          // Double-check actor routing on the full payload.
          if (this._isHandledByActorSync(fullEntity)) { skipped++; continue; }
          await this._createJournalFromEntity(fullEntity);
          created++;
        }
      } catch (err) {
        errors++;
        console.warn(`Chronicle: resyncAll failed for entity "${entity.name || entity.id}":`, err);
        this._syncManager?.recordWorldOutcome?.(false);
      }
    }

    if (relayout && !truncated) await this._placeAll(allEntities);

    console.debug(`Chronicle: resyncAll complete — updated=${updated} created=${created} skipped=${skipped} errors=${errors}`);

    if (verbose) {
      if (errors > 0) {
        ui.notifications.warn(
          `Chronicle: ${errors} failed. Pages synced again: ${updated + created} of ${allEntities.length - skipped}. See the sync dashboard for details.`
        );
      } else {
        ui.notifications.info(
          `Chronicle: pages synced again: ${updated + created} (${updated} updated, ${created} created).`
        );
      }
    }

    return { updated, created, skipped, errors };
  }

  /**
   * Clean up hooks on destroy.
   */
  destroy() {
    Hooks.off('createJournalEntry', this._onGuardCreate);
    Hooks.off('updateJournalEntry', this._onGuardUpdate);
    this._hooked = false;
    Hooks.off('createJournalEntry', this._onCreateJournal);
    Hooks.off('updateJournalEntry', this._onUpdateJournal);
    Hooks.off('deleteJournalEntry', this._onDeleteJournal);
    Hooks.off('createJournalEntryPage', this._onPageChange);
    Hooks.off('updateJournalEntryPage', this._onPageUpdate);
    Hooks.off('deleteJournalEntryPage', this._onPageChange);
    Hooks.off('preUpdateJournalEntryPage', this._onPreUpdatePage);
    Hooks.off('closeJournalSheet', this._onCloseJournalSheet);
    Hooks.off('closeJournalEntrySheet', this._onCloseJournalSheet);
    globalThis.window?.removeEventListener?.('beforeunload', this._onBeforeUnload);
    this._stopGMPictures?.();
    this._stopGMPictures = null;
    this._stopGMSecrets?.();
    this._stopGMSecrets = null;
    // Module stop is itself a form of "unload" — never drop the last edit.
    this._journalPushDebouncer.flushAll();
  }

  // --- Chronicle → Foundry ---

  /**
   * Create a new JournalEntry from a Chronicle entity.
   * Fetches full entity data from the API since WebSocket payloads may
   * not include content fields (entry_html, fields_data, tags). Queued per
   * entity so it cannot interleave with an update for the same entity.
   * @param {object} entity - Chronicle entity data (possibly partial).
   * @private
   */
  _onEntityCreated(entity) {
    if (!entity?.id) return Promise.resolve();
    return this._queue.run(entity.id, () => this._applyEntityCreated(entity));
  }

  /** @private */
  async _applyEntityCreated(entity) {
    // Skip if entity or its type is excluded from sync.
    if (this._isExcluded(entity)) return;
    if (this._findJournal(entity.id)) return;
    if (this._isOwnCreateInFlight(entity)) return;
    await this._syncManager?.letActiveGMGoFirst?.();
    if (this._findJournal(entity.id)) return;

    // Fetch full entity data (WS payload may be partial).
    let fullEntity = entity;
    try {
      fullEntity = (await this._api.get(`/entities/${entity.id}`)) || entity;
    } catch (err) {
      console.warn('Chronicle: Failed to fetch full entity, using WS payload', err);
    }

    // Defer character entities to ActorSync so we don't create a duplicate
    // JournalEntry alongside the Foundry Actor sheet.
    if (this._isHandledByActorSync(fullEntity)) {
      console.debug(`Chronicle: Skipping journal for character entity ${fullEntity.id} (handled by ActorSync)`);
      return;
    }

    // Re-checked inside _createJournalLocked: nothing else can have created
    // it, because every creator for this entity runs through the same queue.
    await this._createJournalLocked(fullEntity);
  }

  /**
   * A page restored in Chronicle goes back to the journal that was set aside
   * when it was deleted, unless the GM has since linked that one elsewhere.
   * @returns {Promise<JournalEntry|null>}
   * @private
   */
  async _relinkRestored(entity) {
    const links = this._syncManager?.removedLinks;
    const journal = game.journal.get(links?.find(entity.id));
    if (!journal || journal.getFlag(FLAG_SCOPE, 'entityId')) return null;
    // Only its place and link: the pull that follows brings the page's text,
    // and the GM's own pages in it stay.
    const folder = await this._getOrCreateEntityFolder(entity);
    await journal.update({ folder: folder?.id || null, [`flags.${FLAG_SCOPE}.entityId`]: entity.id }, syncOptions());
    links.note(entity.id, null);
    await this._applyEntityUpdated(entity);
    return journal;
  }

  /** @private */
  _findJournal(entityId) {
    return findLinked(game.journal, entityId, FLAG_SCOPE);
  }

  /**
   * True when this entity is the page our own in-flight journal POST is
   * creating (same name), so the broadcast must not create a second journal.
   * @private
   */
  _isOwnCreateInFlight(entity) {
    for (const name of this._inFlightCreates.values()) {
      if (name === entity.name) return true;
    }
    return this._syncManager?.isKeptCreate?.('journal.create', entity.name) === true;
  }

  /**
   * Update an existing JournalEntry from a Chronicle entity change.
   * @param {object} entity
   * @private
   */
  _onEntityUpdated(entity) {
    if (!entity?.id) return Promise.resolve();
    return this._queue.run(entity.id, () => this._applyEntityUpdated(entity));
  }

  /** @private */
  async _applyEntityUpdated(entity) {
    // Skip if entity or its type is excluded from sync.
    if (this._isExcluded(entity)) return;

    const journal = this._findJournal(entity.id);
    if (!journal) {
      // Entity was updated but we don't have a journal for it yet — create
      // one, unless it's a character handled by ActorSync or our own POST.
      if (this._isHandledByActorSync(entity)) return;
      if (this._isOwnCreateInFlight(entity)) return;
      await this._createJournalLocked(entity);
      return;
    }

    // A copy older than the version this journal already has is stale (an
    // echo built before a later save), and applying it would roll the
    // journal and its recorded version back. Equal versions still apply:
    // versions have one-second precision, so equal is not proof of same.
    if (this._olderThanRecorded(journal, entity.updated_at)) {
      console.debug(`Chronicle: ignored a stale copy of "${journal.name}"`);
      return;
    }

    const kept = this._keptOf(entity, journal);
    const before = keptParts({ kept_from_players: journal.getFlag(FLAG_SCOPE, KEPT_FLAG) ?? [] });
    const newlyKept = kept.filter((p) => !before.includes(p));
    const wanted = this._followsVisibility() || keepsUnknown(entity) ? await this._buildOwnership(entity) : null;
    const ownership = wanted && !this._sendingOwnership(journal) ? this._ownershipUpdate(journal, wanted) : undefined;
    // An edit Chronicle could not be reached for waits longer. It keeps the
    // version it was made against, so sending it meets the conflict setting.
    if (this._pushGate() !== 'drop' && this._syncManager?.heldFor?.(`journal:${journal.id}`)?.kind === 'journal.update') {
      if (ownership && this._holdsLink(journal, entity.id)) await journal.update(ownership, syncOptions());
      if (newlyKept.length) await this._takeOutKeptSides(journal, entity, kept);
      return;
    }

    // A local edit still waiting to be sent wins over this incoming change:
    // applying it would silently erase what the GM just typed. The edit is
    // pushed shortly (Chronicle updates are partial), so move the expected
    // version forward to this change's, otherwise that push would be
    // rejected as a conflict, and tell the GM.
    if (this._journalPushDebouncer.has(journal.id)) {
      // Who may read it never waits for the words.
      if (ownership && this._holdsLink(journal, entity.id)) await journal.update(ownership, syncOptions());
      if (entity.updated_at && !this._olderThanRecorded(journal, entity.updated_at)) {
        await journal.update(
          { [`flags.${FLAG_SCOPE}.chronicleUpdatedAt`]: entity.updated_at },
          syncOptions(),
        );
      }
      if (newlyKept.length) await this._takeOutKeptSides(journal, entity, kept);
      console.warn(`Chronicle: kept unsent Foundry edit of "${journal.name}" over an incoming Chronicle change`);
      this._syncManager?.logActivity?.('update', `Kept your Foundry edit of "${journal.name}" over a Chronicle change`);
      return;
    }

    // One write for name, ownership and link flags; pages follow.
    // With "Follow Chronicle's visibility" off, ownership stays as the GM set it.
    if (!this._holdsLink(journal, entity.id)) return;
    await journal.update({
      name: entity.name,
      ...ownership,
      [`flags.${FLAG_SCOPE}.entityType`]: entity.type_name || '',
      [`flags.${FLAG_SCOPE}.${TYPE_SLUG_FLAG}`]: entity.type_slug || '',
      // Field values are not kept on the journal: every client receives its
      // flags, and the Owner key's copy includes GM-only fields. Removes the
      // copy older versions stored.
      ...flagRemoval(FLAG_SCOPE, 'fields'),
      [`flags.${FLAG_SCOPE}.tags`]: entity.tags || [],
      ...factsUpdate(this._factsFor(entity)),
      [`flags.${FLAG_SCOPE}.lastSync`]: new Date().toISOString(),
      [`flags.${FLAG_SCOPE}.chronicleUpdatedAt`]: entity.updated_at || '',
    }, syncOptions());

    // A page moved in Chronicle's sidebar moves here too.
    try {
      await this._placeJournal(journal, entity);
    } catch (err) {
      console.warn(`Chronicle: could not move "${journal.name}" to its folder`, err);
    }

    // A failed picture write must not stop the text sync below.
    try {
      await this._syncImagePage(journal, entity);
    } catch (err) {
      console.warn(`Chronicle: could not sync the Image page of "${journal.name}"`, err);
    }

    const copies = newlyKept.length ? this._copiesInText(journal) : [];
    const ours = new Set(copies.length ? this._ourCopiesInText(journal, entity) : []);

    // Split entity content into pages and sync them.
    await this._syncPagesToJournal(journal, await this._pullHtml(entity.id, entity.entry_html, kept.includes('words')), entity.id);

    // Sync player notes page.
    await this._syncPlayerNotesPage(journal, await this._pullHtml(entity.id, entity.player_notes_html, kept.includes('notes')), entity.id);

    // Marked last: a write that failed above is then made again.
    if (!sameParts(before, kept) && this._holdsLink(journal, entity.id)) {
      await journal.update({ [`flags.${FLAG_SCOPE}.${KEPT_FLAG}`]: kept }, syncOptions());
    }
    if (newlyKept.length) {
      await this._retireTextCopies(journal, copies, ours);
      this._tellKept(journal, 'TakenOut');
    }

    console.debug(`Chronicle: Updated journal "${journal.name}" from entity`);
  }

  /**
   * What can leave a journal whose text waits for an unsent edit: the facts
   * and the picture. The text follows with that edit's own pull.
   * @private
   */
  async _takeOutKeptSides(journal, entity, kept) {
    if (!this._holdsLink(journal, entity.id)) return;
    if (kept.includes('fields')) await journal.update(factsUpdate([]), syncOptions());
    if (kept.includes('picture')) await this._syncImagePage(journal, entity);
  }

  /**
   * The copies in the journal's text that sync wrote: in a page its own note
   * lists, or the player notes page, and of a picture Chronicle's text names.
   * @private
   */
  _ourCopiesInText(journal, entity) {
    const noted = journal.getFlag(FLAG_SCOPE, SYNCED_PAGES_FLAG) || [];
    const pages = [...journal.pages].filter((p) => noted.includes(p.id) || p.getFlag(FLAG_SCOPE, 'isPlayerNotes'));
    const named = _sanitizeIncomingHTML([entity.entry_html, entity.player_notes_html].join('')).toLowerCase();
    return this._copiesInText({ pages }).filter((src) => named.includes(copyIdOf(src)));
  }

  /** World copies of Chronicle pictures the journal's text shows. @private */
  _copiesInText(journal) {
    const out = new Set();
    for (const p of journal.pages) {
      if (p.type !== 'text') continue;
      for (const [, src] of String(p.text?.content || '').matchAll(/\ssrc=["']([^"']+)["']/gi)) if (copyIdOf(src)) out.add(src);
    }
    return [...out];
  }

  /** Blank the copies text shown to players no longer names; one sync has no note of is left. @private */
  async _retireTextCopies(journal, copies, ours) {
    const gone = copies.filter((src) => !this._copiesInText(journal).includes(src));
    await retireOrTell(async () => {
      let all = true;
      for (const src of gone) if (!ours.has(src) || !(await this._retireKeptCopy({ src }))) all = false;
      return all;
    }, () => this._tellKept(journal, 'CopyStays'));
  }

  /** Blank a copy of a kept picture, unless anything at all in the world still names it. @private */
  async _retireKeptCopy(gone) {
    const id = copyIdOf(gone.src);
    return !id || (!this.pictureInUse(id) && await this._retireImageCopy(gone));
  }

  /**
   * Tell the GM once a session per journal what keeping a part back did.
   * @param {JournalEntry} journal
   * @param {'TakenOut'|'CopyStays'|'NoReveal'|'TextGone'} what - key under CHRONICLE.Kept
   * @private
   */
  _tellKept(journal, what) {
    const key = `${what}:${journal.id}`;
    if (this._toldKept.has(key)) return;
    this._toldKept.add(key);
    const text = game.i18n.format(`CHRONICLE.Kept.${what}`, { name: noticeText(journal.name) });
    (what === 'TakenOut' ? ui.notifications?.info : ui.notifications?.warn)?.call(ui.notifications, text);
    this._syncManager?.logActivity?.('update', text);
  }

  /**
   * Set aside the JournalEntry of an entity deleted in Chronicle: unlinked,
   * in the "Chronicle: removed" folder, never deleted (_set-aside.mjs).
   * @param {object} data - { id: entityId }
   * @private
   */
  _onEntityDeleted(data) {
    if (!data?.id) return Promise.resolve();
    return this._queue.run(data.id, () => this._applyEntityDeleted(data));
  }

  /** @private */
  async _applyEntityDeleted(data) {
    const journal = this._findJournal(data.id);
    if (!journal) return;

    // The journal is going away from sync; an edit still pending for it
    // would only push at a page that no longer exists.
    this._journalPushDebouncer.cancel(journal.id);
    this._pendingJournalChanges.delete(journal.id);
    await setAside(journal, FLAG_SCOPE, syncOptions());
    this._syncManager?.removedLinks?.note(data.id, journal.id);
    ui.notifications?.info?.(game.i18n.format('CHRONICLE.Removed.Entity', { name: noticeText(journal.name) }));
    console.debug(`Chronicle: Set aside journal for deleted entity ${data.id}`);
  }

  /**
   * Handle entity type create/update — update the matching Foundry folder.
   * Uses entity type color and name for folder customization.
   * @param {object} entityType - Entity type data with id, name, color, icon.
   * @private
   */
  async _onEntityTypeChanged(entityType) {
    if (!entityType?.name) return;

    // Find the Foundry folder that corresponds to this entity type.
    const folder = game.folders.find(
      (f) => f.type === 'JournalEntry' && f.getFlag(FLAG_SCOPE, 'entityTypeId') === entityType.id
    );
    if (!folder) return;

    const updates = {};
    if (folder.name !== entityType.name) updates.name = entityType.name;
    if (entityType.color && folder.color !== entityType.color) updates.color = entityType.color;
    if (Object.keys(updates).length > 0) {
      await folder.update(updates, syncOptions());
      console.debug(`Chronicle: Updated folder "${entityType.name}" from entity type`);
    }
  }

  /**
   * The Foundry folder a page's journal belongs in: its category inside any
   * parent category, then its Chronicle folders. Made as needed.
   * @param {object} entity
   * @returns {Promise<Folder|null>}
   * @private
   */
  async _getOrCreateEntityFolder(entity) {
    this._rememberEntity(entity);
    // Without Chronicle's categories the page lands by its own category
    // only; forget the recorded layout so the next connect that reads them
    // nests it properly.
    if (!this._treeLoaded && !this._layoutForgotten) {
      this._layoutForgotten = true;
      await setSetting('folderLayout', '');
    }
    const depth = globalThis.CONST?.FOLDER_MAX_DEPTH ?? 4;
    let parent = null;
    for (const level of folderChain(entity, this._tree, depth)) {
      parent = await this._folderForLevel(level, parent);
      if (!parent) break;
    }
    return parent;
  }

  /** Whether sync made this folder, so it may move or rename it. @private */
  _isSyncFolder(folder) {
    return !!(folder?.getFlag(FLAG_SCOPE, 'entityTypeId') || folder?.getFlag(FLAG_SCOPE, 'folderNodeId'));
  }

  /**
   * One level of the chain: found by its flag (a category folder from older
   * versions also by name), else made. A folder sync made follows Chronicle's
   * nesting and names unless the GM filed it inside a folder of their own.
   * Categories that share a name and a place share one folder: its own
   * category is `entityTypeId`, the others are listed in `entityTypeIds`.
   * @private
   */
  async _folderForLevel(level, parent) {
    const flag = level.kind === 'type' ? 'entityTypeId' : 'folderNodeId';
    const parentId = parent?.id ?? null;
    let folder = game.folders.find((f) => f.type === 'JournalEntry' && f.getFlag(FLAG_SCOPE, flag) === level.id);
    if (!folder && level.kind === 'type') {
      folder = this._typeTwin(level, parentId);
      if (folder) {
        await this._addTwinType(folder, level.id);
        return folder;
      }
      folder = game.folders.find((f) => f.type === 'JournalEntry' && f.name === level.name
        && !this._isSyncFolder(f) && (f.folder?.id ?? null) === parentId);
      if (folder) await folder.setFlag(FLAG_SCOPE, 'entityTypeId', level.id);
    }
    if (folder) {
      const updates = {};
      const current = folder.folder ?? null;
      if ((current?.id ?? null) !== (parent?.id ?? null) && (!current || this._isSyncFolder(current))) {
        updates.folder = parent?.id ?? null;
      }
      if (level.kind === 'node' && folder.name !== level.name) updates.name = level.name;
      if (level.color && !folder.color) updates.color = level.color;
      if (Object.keys(updates).length) await folder.update(updates, syncOptions());
      return folder;
    }
    // Same-named categories in one place wait on one create.
    const makingKey = level.kind === 'type' ? `type:${parentId}:${level.name}` : level.key;
    const making = this._folderMaking.get(makingKey);
    if (making) {
      const made = await making;
      if (level.kind === 'type' && made && made.getFlag(FLAG_SCOPE, 'entityTypeId') !== level.id) await this._addTwinType(made, level.id);
      return made;
    }
    const data = {
      name: level.name,
      type: 'JournalEntry',
      folder: parent?.id ?? null,
      flags: { [FLAG_SCOPE]: { [flag]: level.id } },
    };
    if (level.color) data.color = level.color;
    const run = Folder.create(data, syncOptions()).finally(() => this._folderMaking.delete(makingKey));
    this._folderMaking.set(makingKey, run);
    return run;
  }

  /**
   * A category folder sync made for another category with this one's name,
   * in the same place: the folder this category shares.
   * @private
   */
  _typeTwin(level, parentId) {
    return game.folders.find((f) => f.type === 'JournalEntry' && f.name === level.name
      && f.getFlag(FLAG_SCOPE, 'entityTypeId') != null
      && (f.folder?.id ?? null) === parentId) ?? null;
  }

  /** Record that a category shares this folder. @private */
  async _addTwinType(folder, typeId) {
    const ids = folder.getFlag(FLAG_SCOPE, 'entityTypeIds') ?? [];
    if (folder.getFlag(FLAG_SCOPE, 'entityTypeId') === typeId || ids.includes(typeId)) return;
    await folder.update({ [`flags.${FLAG_SCOPE}.entityTypeIds`]: [...ids, typeId] }, syncOptions());
  }

  /** Journal folders sync made (a category's or a Chronicle folder's). @private */
  _syncFolders() {
    return game.folders.filter((f) => f.type === 'JournalEntry' && this._isSyncFolder(f));
  }

  /**
   * Fold category folders that share a name and a place into one, so two
   * Chronicle categories with one name show as one folder. What a twin
   * held moves into the folder kept; no journal is deleted.
   * @private
   */
  async _mergeTwinFolders() {
    const groups = new Map();
    for (const f of this._syncFolders()) {
      if (f.getFlag(FLAG_SCOPE, 'entityTypeId') == null) continue;
      const key = `${f.folder?.id ?? ''}|${f.name}`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(f);
    }
    for (const [keep, ...twins] of groups.values()) {
      for (const twin of twins) {
        for (const j of game.journal.filter((x) => x.folder?.id === twin.id)) {
          await j.update({ folder: keep.id }, syncOptions());
        }
        for (const child of game.folders.filter((x) => x.folder?.id === twin.id)) {
          await child.update({ folder: keep.id }, syncOptions());
        }
        await this._addTwinType(keep, twin.getFlag(FLAG_SCOPE, 'entityTypeId'));
        for (const id of twin.getFlag(FLAG_SCOPE, 'entityTypeIds') ?? []) await this._addTwinType(keep, id);
        await twin.delete(syncOptions());
      }
    }
  }

  /**
   * Remove folders sync made that hold nothing, innermost first: a category
   * or Chronicle folder with no journal here. A folder the GM made is never
   * touched, nor one holding anything.
   * @private
   */
  async _removeEmptySyncFolders() {
    for (;;) {
      const empty = this._syncFolders().filter((f) => !game.journal.some((j) => j.folder?.id === f.id)
        && !game.folders.some((c) => c.folder?.id === f.id));
      if (!empty.length) return;
      for (const f of empty) await f.delete(syncOptions());
    }
  }

  /** Note where a page sits, for its own place and its sub-pages'. @private */
  _rememberEntity(entity) {
    if (!entity?.id) return;
    this._tree.parents.set(entity.id, { parent_id: entity.parent_id ?? null, parent_node_id: entity.parent_node_id ?? null });
    this._tree.access.set(entity.id, pageAccessOf(entity, this._tree.types));
  }

  /**
   * Whether players can open a page, for text and flags every player reads.
   * A page sync has not seen counts as hidden.
   * @param {string} entityId
   * @returns {boolean}
   */
  playersCanOpenPage(entityId) {
    const id = String(entityId ?? '');
    return playersCanOpenPage(
      this._tree.access.get(id),
      this._findJournal(id)?.ownership?.default,
      CONST.DOCUMENT_OWNERSHIP_LEVELS.OBSERVER,
    );
  }

  /**
   * Move a journal to its page's folder. A journal the GM filed in a folder
   * of their own stays there.
   * @private
   */
  async _placeJournal(journal, entity) {
    const current = journal.folder ?? null;
    if (current && !this._isSyncFolder(current)) return;
    const target = await this._getOrCreateEntityFolder(entity);
    if (target && current?.id !== target.id && this._holdsLink(journal, entity.id)) await journal.update({ folder: target.id }, syncOptions());
  }

  /**
   * Read Chronicle's categories and folders. An older Chronicle without the
   * folder list files pages by category only.
   * @returns {Promise<boolean>} whether the layout changed since journals
   *   were last placed
   * @private
   */
  async _loadTree() {
    const types = unwrapEntityList(await this._api.get('/entity-types'), 'entity_types');
    let folders = [];
    try {
      folders = unwrapEntityList(await this._api.get('/folders'), 'folders');
    } catch (err) {
      if ((err?.status ?? err?.statusCode) !== 404) throw err;
      this._api.dropLastErrorLogEntry?.({ path: '/folders', status: 404 });
    }
    this._tree.types = new Map(types.filter((t) => t?.id != null).map((t) => [t.id, t]));
    this._tree.folders = new Map(folders.filter((f) => f?.id).map((f) => [f.id, f]));
    this._treeLoaded = true;
    const print = layoutFingerprint(this._tree);
    if (getSetting('folderLayout') === print) return false;
    this._pendingLayout = print;
    return true;
  }

  /** Read the categories and pages again, and hide what became the DM team's. @private */
  async _hideMovedPages() {
    await this._loadTree();
    await this._hideDmOnlyPages((await this._walkPages()).entities);
  }

  /**
   * Take the players off every journal whose page is in a DM-only category.
   * Merging a category into one changes no page by itself, so nothing else
   * tells this world to.
   * @param {object[]} entities - pages, as listed
   * @private
   */
  async _hideDmOnlyPages(entities) {
    if (!this._followsVisibility()) return;
    const L = CONST.DOCUMENT_OWNERSHIP_LEVELS;
    let failed = 0;
    for (const entity of entities) {
      if (!inDmOnlyCategory(entity, this._tree.types)) continue;
      this._rememberEntity(entity);
      const journal = this._findJournal(entity.id);
      if (!journal || !seenByPlayers(journal.ownership, (id) => game.users?.get?.(id)?.isGM === true, L.LIMITED)) continue;
      try {
        await this._queue.run(entity.id, async () => {
          const wanted = await this._buildOwnership(entity);
          if (this._holdsLink(journal, entity.id)) await journal.update(this._ownershipUpdate(journal, wanted), syncOptions());
        });
      } catch (err) {
        failed++;
        console.warn(`Chronicle: could not hide "${journal.name}", now in a DM-only category`, err);
      }
    }
    if (failed) throw new Error(`${failed} journal(s) in a DM-only category could not be hidden`);
  }

  /**
   * Put every linked journal in its page's folder, then record the layout.
   * @param {object[]} entities - every page, as listed
   * @private
   */
  async _placeAll(entities) {
    for (const e of entities) this._rememberEntity(e);
    let failed = 0;
    try {
      await this._mergeTwinFolders();
    } catch (err) {
      failed++;
      console.warn('Chronicle: could not merge same-named category folders', err);
    }
    for (const entity of entities) {
      const journal = this._findJournal(entity?.id);
      if (!journal || this._isHandledByActorSync(entity)) continue;
      try {
        await this._placeJournal(journal, entity);
      } catch (err) {
        failed++;
        console.warn(`Chronicle: could not move "${journal.name}" to its folder`, err);
      }
    }
    if (failed) return;
    // Every journal is where its page is, so a folder sync made that holds
    // nothing now has no page here to hold.
    try {
      await this._removeEmptySyncFolders();
    } catch (err) {
      console.warn('Chronicle: could not remove empty folders', err);
    }
    if (this._pendingLayout) await setSetting('folderLayout', this._pendingLayout);
  }

  _createJournalFromEntity(entity, forceId) {
    if (!entity?.id) return Promise.resolve(null);
    return this._queue.run(entity.id, () => this._createJournalLocked(entity, forceId));
  }

  /**
   * The create itself. Callers already hold this entity's queue slot, and it
   * re-checks for an existing journal, so two creators for one entity (a
   * created and an updated event, the dashboard, a resync) make one journal.
   * @private
   */
  async _createJournalLocked(entity, forceId) {
    const existing = this._findJournal(entity.id);
    if (existing) return existing;
    const restored = await this._relinkRestored(entity);
    if (restored) return restored;
    const isMonksActive = game.modules.get('monks-enhanced-journal')?.active;

    const kept = this._keptOf(entity, null);

    // Build journal pages.
    const pages = [];

    // Image page (if entity has an image). Route through the same
    // host-allowlist map-sync uses (_mapImageSrc); a rejected host
    // drops to empty src + warn.
    const resolvedImageSrc = await this._entityImageSrc(entity);
    if (resolvedImageSrc) {
      pages.push({
        name: 'Image',
        type: 'image',
        src: resolvedImageSrc,
        sort: 0,
        flags: { [FLAG_SCOPE]: { [IMAGE_PAGE_FLAG]: true } },
      });
    }

    // Split entity content into pages by top-level headings.
    // Sanitize at ingress before splitting (defense-in-depth).
    const sections = this._splitByHeadings(await this._pullHtml(entity.id, entity.entry_html, kept.includes('words')));

    let sortIndex = 1;
    for (const section of sections) {
      const pageData = {
        name: section.title,
        type: 'text',
        text: { content: section.content },
        sort: sortIndex++,
      };

      // Monk's Enhanced Journal uses enhanced page flags.
      if (isMonksActive) {
        pageData.flags = {
          'monks-enhanced-journal': { type: 'base' },
        };
      }

      pages.push(pageData);
    }

    // Add a player notes page if the entity has player-visible content.
    if (entity.player_notes_html) {
      pages.push({
        name: 'Player Notes',
        type: 'text',
        text: { content: await this._pullHtml(entity.id, entity.player_notes_html, kept.includes('notes')) },
        sort: sortIndex++,
        ownership: { default: CONST.DOCUMENT_OWNERSHIP_LEVELS.OBSERVER },
        flags: { [FLAG_SCOPE]: { isPlayerNotes: true } },
      });
    }

    // Determine ownership from Chronicle permissions.
    // Off: a new journal takes Foundry's own default ownership.
    const ownership = this._followsVisibility() || keepsUnknown(entity) ? await this._buildOwnership(entity) : undefined;

    // Find or create a folder for this entity type.
    const folder = await this._getOrCreateEntityFolder(entity);

    const sheetFlags = newJournalSheetFlags();
    const facts = this._factsFor(entity);
    const journalData = {
      name: entity.name,
      pages,
      ...(ownership && { ownership }),
      folder: folder?.id || null,
      flags: {
        ...(sheetFlags.core && { core: sheetFlags.core }),
        [FLAG_SCOPE]: {
          ...sheetFlags[FLAG_SCOPE],
          ...(facts && { facts }),
          ...(kept.length && { [KEPT_FLAG]: kept }),
          entityId: entity.id,
          entityType: entity.type_name || '',
          [TYPE_SLUG_FLAG]: entity.type_slug || '',
          tags: entity.tags || [],
          lastSync: new Date().toISOString(),
          chronicleUpdatedAt: entity.updated_at || '',
        },
      },
    };

    if (forceId) {
      journalData._id = forceId;
    }

    const journal = await JournalEntry.create(journalData, syncOptions());
    if (journal) await this._recordSyncedPages(journal, this._textPages(journal).map((p) => p.id));

    // Create sync mapping on Chronicle server (idempotent — tolerates
    // a pre-existing Chronicle mapping pointing at a stale Foundry id,
    // which is common when the user has re-imported a world).
    if (journal) {
      try {
        await this._syncManager?.ensureMapping({
          chronicle_type: 'entity',
          chronicle_id: entity.id,
          external_system: 'foundry',
          external_id: journal.id,
          sync_direction: 'both',
          sync_metadata: { foundry_type: 'JournalEntry' },
        });
      } catch (err) {
        // Real (non-conflict) errors still surface as a warn — the
        // helper only absorbs the "already exists" conflict and
        // propagates everything else.
        console.warn('Chronicle: Failed to create sync mapping', err);
      }
    }

    console.debug(`Chronicle: Created journal "${entity.name}" from entity`);
    return journal;
  }

  // --- Foundry → Chronicle ---

  /**
   * Whether a write carrying page `entityId` may go to this journal now. Asked
   * right before each write, since a player's link change can land during
   * any await before it (_link-fence.mjs).
   * @private
   */
  _holdsLink(journal, entityId) {
    return this._fence.holds(journal.id, journal.getFlag(FLAG_SCOPE, 'entityId'), entityId);
  }

  /**
   * A journal a player makes never arrives linked: the link is theirs to
   * write and would aim their later pushes at someone else's page.
   * @returns {Promise<void>|null} the unlink, or null (synchronously) when
   *   there is none, so the hook's other work keeps its order
   * @private
   */
  _guardCreate(journal, userId) {
    if (!undoesLinkChangeHere(userId) || !LINK_ID_FLAGS.some((k) => journal.getFlag(FLAG_SCOPE, k) != null)) return null;
    return this._fence.undo(journal.id, () => journal.update(flagRemoval(FLAG_SCOPE, ...LINK_FLAGS, 'pushedPermissions'), syncOptions()));
  }

  /**
   * A player who owns a journal can rewrite its link to Chronicle, which
   * would have this client pull another page's text into it or aim their
   * pushes there. Only sync writes links, so a player's change to one
   * unlinks the journal; the old link is gone, and the GM can link it again
   * from the dashboard.
   * @returns {Promise<void>|null} the unlink, or null (synchronously) when
   *   there is none, so a push is still scheduled before the hook returns
   * @private
   */
  _guardUpdate(journal, change, userId) {
    if (!undoesLinkChangeHere(userId) || !touchesLinkFlags(change, FLAG_SCOPE, LINK_ID_FLAGS)) return null;
    return this._fence.undo(journal.id, () => journal.update(flagRemoval(FLAG_SCOPE, ...LINK_FLAGS, 'pushedPermissions'), syncOptions()).then(() => {
      const notice = game.i18n.format('CHRONICLE.Notifications.PlayerLinkUndone', { name: noticeText(journal.name) });
      ui.notifications?.warn?.(notice, { permanent: true });
    }));
  }

  /**
   * Handle Foundry JournalEntry creation — push to Chronicle if not from sync.
   * @param {JournalEntry} journal
   * @param {object} options
   * @param {string} userId
   * @private
   */
  async _handleCreateJournal(journal, options, userId) {
    // Checked before the sync-write skip, since a player's client can send
    // that option too.
    const unlink = this._guardCreate(journal, userId);
    if (unlink) await unlink;
    if (options?.chronicleSync) return;

    // A copy (Duplicate, an import of an export) carries the original's link.
    // Two journals on one page would overwrite each other's pushes while only
    // one received Chronicle's changes, so the copy starts unlinked.
    const linkedTo = journal.getFlag(FLAG_SCOPE, 'entityId');
    if (linkedTo && userId === game.user.id) {
      if (!game.journal.find((j) => j.id !== journal.id && j.getFlag(FLAG_SCOPE, 'entityId') === linkedTo)) return;
      await journal.update(flagRemoval(FLAG_SCOPE, ...LINK_FLAGS, 'pushedPermissions'), syncOptions());
    }
    // A player's new journal is theirs, so the active GM's client sends it.
    if (!sendsChangeHere(userId)) return;

    // Skip journals owned by another sync domain: a journal already mirrored
    // to a calendar event and maps also persist as JournalEntries, and
    // CalendarSync / MapSync own them. Pushed as pages they would fail (maps)
    // or be filed under an arbitrary type. The old Chronicle Notes folder is
    // set aside and must never become pages either. Mirrors
    // _isHandledByActorSync.
    if (isCalendarNoteJournal(journal)) {
      console.debug(`Chronicle: Skipping journal "${journal.name}" — calendar event link (owned by CalendarSync).`);
      return;
    }
    if (isOldNotesJournal(journal, FLAG_SCOPE)) {
      console.debug(`Chronicle: Skipping journal "${journal.name}" — old Chronicle Notes folder (set aside).`);
      return;
    }
    if (isMapJournal(journal, FLAG_SCOPE)) {
      console.debug(`Chronicle: Skipping journal "${journal.name}" — Chronicle map (owned by MapSync).`);
      return;
    }

    // A copy of a journal the GM turned sync off for carries that choice.
    if (journal.getFlag(FLAG_SCOPE, KEEP_LOCAL_FLAG) === true) return;

    const gate = this._pushGate();
    if (gate === 'drop') return;
    if (gate === 'hold') {
      this._syncManager.holdChange({ key: `journal:${journal.id}`, part: 'journals', kind: 'journal.create', label: journal.name });
      return;
    }
    await this._pushNewJournal(journal, userId);
  }

  /**
   * Send a journal created in Foundry as a new Chronicle page, and say how
   * it went.
   * @param {JournalEntry} journal
   * @param {string} userId - who made it, for the History row.
   * @param {{rethrow?: boolean, lost?: {name: string, at: string}}} [opts] -
   *   rethrow a failure instead of keeping the journal to send later; `lost`
   *   is the earlier try, whose page may exist.
   * @private
   */
  async _pushNewJournal(journal, userId, { rethrow = false, lost } = {}) {
    try {
      const sent = await this._sendJournalAsPage(journal, { lost });
      if (!sent) {
        console.warn(`Chronicle: "${journal.name}" not sent; the campaign has no page types`);
        this._syncManager?.logActivity?.('error', `"${journal.name}" not sent: the campaign has no page types`);
        return;
      }
      console.debug(`Chronicle: Pushed new journal "${journal.name}" to Chronicle`);
      this._syncManager?.recordUserOutcome?.(userId);
    } catch (err) {
      // Surface push failures to the GM instead of failing silently; the
      // REST error itself is already in the dashboard's error log.
      console.error('Chronicle: Failed to push journal to Chronicle', err);
      this._syncManager?.recordUserOutcome?.(userId, err);
      const entityId = journal.getFlag(FLAG_SCOPE, 'entityId');
      if (rethrow && !entityId) throw err;
      // Once the page exists, what is left to send is an edit of it.
      const kept = this._syncManager?.keepUnsent?.({
        key: `journal:${journal.id}`, part: 'journals', label: journal.name,
        ...(entityId
          ? { kind: 'journal.update', data: { entityId, name: false, ownership: true, editedAt: Date.now(), players: [] } }
          : { kind: 'journal.create' }),
      }, err);
      if (rethrow) {
        if (!kept) throw err;
        return;
      }
      ui.notifications?.warn?.(kept
        ? `Chronicle: Failed to send journal "${noticeText(journal.name)}" — queued for retry. See the sync dashboard.`
        : `Chronicle: Failed to send journal "${noticeText(journal.name)}". Check the sync dashboard for details.`);
    }
  }

  /**
   * True when another part of the module owns this journal (a calendar
   * note, a map, the old notes folder), so it is never a page of its own.
   * @param {JournalEntry} journal
   * @returns {boolean}
   */
  _ownedElsewhere(journal) {
    return isCalendarNoteJournal(journal) || isOldNotesJournal(journal, FLAG_SCOPE) || isMapJournal(journal, FLAG_SCOPE);
  }

  /**
   * Make a Chronicle page for a journal that has none, and link the two.
   * The one way a journal becomes a page, for a journal just made and for
   * one the Chronicle Sync window sends. Throws when Chronicle refuses, so
   * each caller tells the GM in its own way.
   * @param {JournalEntry} journal
   * @param {{lost?: {name: string, at: string}}} [opts] - an earlier try whose page may exist.
   * @returns {Promise<{entityId: string}|null>} null when the campaign has no page types
   * @private
   */
  async _sendJournalAsPage(journal, { lost } = {}) {
    if (journal.getFlag(FLAG_SCOPE, 'entityId') || this._ownedElsewhere(journal)) {
      throw new Error(`"${journal.name}" is already linked or is not a page`);
    }
    // Two senders for one journal would make two pages.
    if (this._inFlightCreates.has(journal.id)) throw new Error(`"${journal.name}" is already being sent`);
    // Marked before the first await so the entity.created broadcast, which
    // can beat our POST response, finds it and does not make a second journal.
    this._inFlightCreates.set(journal.id, journal.name);
    try {
      const entityTypeId = await this._resolveCreateTypeId();
      if (!entityTypeId) return null;

      const isPrivate =
        (journal.ownership?.default ?? 0) < CONST.DOCUMENT_OWNERSHIP_LEVELS.OBSERVER;

      // Chronicle's create request has no text field, so the text follows in
      // an update (see _journal-create.mjs).
      const entity = (lost && await this._pageFromLostCreate(journal, lost)) || await this._api.post('/entities', buildEntityCreateBody({
        name: journal.name,
        entityTypeId,
        isPrivate,
      }));
      if (!entity?.id) throw new Error('Chronicle did not return the new page');

      // Linked before the text goes up, so a failed text push leaves a
      // linked journal whose next edit retries it, not an orphan page.
      await journal.update({
        [`flags.${FLAG_SCOPE}.entityId`]: entity.id,
        [`flags.${FLAG_SCOPE}.lastSync`]: new Date().toISOString(),
        [`flags.${FLAG_SCOPE}.chronicleUpdatedAt`]: entity.updated_at || '',
      }, syncOptions());

      // Create sync mapping (idempotent — tolerates server-side
      // mapping created concurrently or pre-existing for this entity).
      await this._syncManager?.ensureMapping({
        chronicle_type: 'entity',
        chronicle_id: entity.id,
        external_system: 'foundry',
        external_id: journal.id,
        sync_direction: 'both',
      });

      const pageIds = this._sendablePages(journal).map((p) => p.id);
      const entryHtml = await this._entryForPush(journal, entity.id);
      this._tellPagesKept(journal);
      await this._recordSyncedPages(journal, pageIds);
      if (entryHtml) {
        const updated = await this._api.put(`/entities/${entity.id}`, { entry: entryHtml });
        await this._recordPush(journal, updated);
        await this._hidePushedSecrets(journal, updated);
      }

      // Push initial permissions from Foundry ownership.
      await this._pushPermissions(entity.id, journal.ownership, isPrivate, journal.name, journal);
      return { entityId: entity.id };
    } finally {
      this._inFlightCreates.delete(journal.id);
    }
  }

  /**
   * The page an earlier try made before its answer was lost, or null. Throws
   * when the pages cannot all be read: a second page is worse than waiting.
   * @private
   */
  async _pageFromLostCreate(journal, lost) {
    const walked = await this._walkPages();
    if (walked.truncated) throw new Error('could not read every page to look for one already sent');
    // The create carries no text, so a page that has some is someone else's.
    return pageFromLostCreate(walked.entities.filter((e) => !e?.entry_html), {
      names: [journal.name, lost.name], since: lost.at, linked: (id) => !!this._findJournal(id) || this._isActorLinked(id),
    });
  }

  /** Every page of the campaign. @private */
  _walkPages() {
    return walkEntityPages((page, perPage) => this._api.get(`/entities?per_page=${perPage}&page=${page}`), unwrapEntityList);
  }

  /**
   * Link a journal that has no page to a Chronicle page that has no journal,
   * keeping one side's text. Runs in the page's queue slot and checks again
   * there, so a live change for the page cannot make a second journal
   * meanwhile. Keeping Foundry's text sends only the text: the page's name
   * and who may see it stay as Chronicle has them.
   * @param {JournalEntry} journal
   * @param {object} entity - the page, from GET /entities/:id
   * @param {'chronicle'|'foundry'} keep
   * @returns {Promise<void>}
   * @private
   */
  async _linkJournalToPage(journal, entity, keep) {
    await this._queue.run(entity.id, async () => {
      if (this._findJournal(entity.id)) throw new Error(`"${entity.name}" already has a journal`);
      if (journal.getFlag(FLAG_SCOPE, 'entityId') || this._ownedElsewhere(journal)) {
        throw new Error(`"${journal.name}" is already linked or is not a page`);
      }
      // Foundry's text goes up against the version just read, so a Chronicle
      // edit made meanwhile is a conflict, not silently overwritten.
      await journal.update({
        [`flags.${FLAG_SCOPE}.entityId`]: entity.id,
        [`flags.${FLAG_SCOPE}.entityType`]: entity.type_name || '',
        [`flags.${FLAG_SCOPE}.${TYPE_SLUG_FLAG}`]: entity.type_slug || '',
        [`flags.${FLAG_SCOPE}.lastSync`]: new Date().toISOString(),
        [`flags.${FLAG_SCOPE}.chronicleUpdatedAt`]: keep === 'foundry' ? (entity.updated_at || '') : '',
      }, syncOptions());
      try {
        await this._syncManager?.ensureMapping({
          chronicle_type: 'entity',
          chronicle_id: entity.id,
          external_system: 'foundry',
          external_id: journal.id,
          sync_direction: 'both',
          sync_metadata: { foundry_type: 'JournalEntry' },
        });
      } catch (err) {
        console.warn('Chronicle: Failed to create sync mapping', err);
      }
      if (keep !== 'foundry') await this._applyEntityUpdated(entity);
    });
    // Outside the slot: a conflict on this push takes the slot itself.
    if (keep === 'foundry') await this._pushJournalUpdate(journal, entity.id);
  }

  /**
   * Page type for a journal made in Foundry: the dashboard's setting, else
   * the campaign's first enabled type that isn't characters (GET /entity-types).
   * @returns {Promise<number|null>}
   * @private
   */
  async _resolveCreateTypeId() {
    const configured = Number(getSetting('journalCreateTypeId')) || 0;
    const types = await this._api.get('/entity-types');
    return pickJournalCreateType(types, configured);
  }

  /**
   * Handle Foundry JournalEntry update — push changes to Chronicle.
   * Detects name, content, and ownership changes and pushes all to Chronicle.
   * @param {JournalEntry} journal
   * @param {object} change
   * @param {object} options
   * @param {string} userId
   * @private
   */
  async _handleUpdateJournal(journal, change, options, userId) {
    // Checked before the sync-write option, which a player's client can send too.
    const unlink = this._guardUpdate(journal, change, userId);
    if (unlink) { await unlink; return; }
    if (options?.chronicleSync) return;
    if (!sendsChangeHere(userId)) {
      if (change?.ownership) this._othersOwnershipAt.set(journal.id, Date.now());
      return;
    }

    const entityId = journal.getFlag(FLAG_SCOPE, 'entityId');
    if (!entityId) return;

    // Defensive: a calendar note / old Chronicle Note may carry a stale entityId
    // from before the create-time guard existed. Don't keep pushing edits to
    // that bogus entity — the cleanup pass unlinks it.
    if (isCalendarNoteJournal(journal) || isOldNotesJournal(journal, FLAG_SCOPE)
        || isMapJournal(journal, FLAG_SCOPE)) return;

    // Debounced: collapse a typing burst into one push, ~2s after
    // the last edit. `journal` reflects the live document state by the
    // time the timer fires, so re-reading it at push time (not now)
    // captures whatever the GM last typed.
    const gate = this._pushGate();
    if (gate === 'drop') return;

    // A player's change is sent by this GM's client under the GM's key, so
    // it carries text and name only: never sharing, which is the GM's.
    const byPlayer = userId !== game.user.id;
    const sent = byPlayer && change && Object.hasOwn(change, 'ownership')
      ? Object.fromEntries(Object.entries(change).filter(([key]) => key !== 'ownership'))
      : change;
    if (gate === 'hold') {
      this._syncManager.holdChange({
        key: `journal:${journal.id}`, part: 'journals', kind: 'journal.update', label: journal.name,
        data: { entityId, ...mergeJournalChange(undefined, sent), editedAt: Date.now(), players: byPlayer ? [userId] : [] },
      }, mergeHeldJournal);
      return;
    }
    this._pendingJournalChanges.set(
      journal.id, mergeJournalChange(this._pendingJournalChanges.get(journal.id), sent)
    );
    if (byPlayer) {
      this._pendingPlayerEdits.set(journal.id, (this._pendingPlayerEdits.get(journal.id) ?? new Set()).add(userId));
    }
    this._pendingJournalAuthors.set(journal.id, userId);
    this._pendingJournalEditAt.set(journal.id, Date.now());
    this._journalPushDebouncer.schedule(journal.id, journal, entityId);
  }

  /**
   * Foundry's Reveal only flips a class on the block, which on a synced page
   * holds a placeholder. Before that save, put the GM-only content in a
   * revealed block (players then see it) and the label back in one hidden
   * again. Revealing stays in Foundry: Chronicle has no per-secret reveal,
   * and the text stays GM-only there.
   * @private
   */
  _fillReveals(page, change) {
    const content = change?.text?.content;
    if (typeof content !== 'string' || !page?.parent?.getFlag(FLAG_SCOPE, 'entityId')) return;
    if (wholePlaceholder(content).revealed && !wholePlaceholder(page.text?.content).revealed) this._tellKept(page.parent, 'NoReveal');
    const next = applyReveals(content, this._piecesOf(page.parent.getFlag(FLAG_SCOPE, 'entityId')), secretPlaceholderText(), _sanitizeIncomingHTML);
    if (next !== null) change.text.content = next;
  }

  /**
   * A page was created, edited or deleted in Foundry: push its journal like
   * any other journal edit (same guards, same debounce). Page writes made by
   * sync itself carry syncOptions() and are skipped.
   * @param {JournalEntryPage} page
   * @param {object} options
   * @param {string} userId
   * @private
   */
  _handlePageChange(page, options, userId) {
    const journal = page?.parent;
    if (!journal) return;
    return this._handleUpdateJournal(journal, {}, options, userId);
  }

  /**
   * Flush a debounced journal push on journal-sheet close, so the last
   * edit is never stranded behind a timer the GM won't wait out.
   * @param {Application} sheet
   * @private
   */
  _handleCloseJournalSheet(sheet) {
    const journalId = sheet?.document?.id;
    if (journalId) this._journalPushDebouncer.flush(journalId);
  }

  /**
   * Push a journal's current state to Chronicle. Called by the debouncer
   * after its window elapses, or immediately on flush (journal close /
   * world unload).
   * @param {JournalEntry} journal
   * @param {string} entityId
   * @param {{rethrow?: boolean}} [opts] - rethrow a failure instead of
   *   keeping the change, for a caller that already keeps it.
   * @returns {Promise<boolean|undefined>} true when Chronicle's text is now
   *   the journal's.
   * @private
   */
  async _pushJournalUpdate(journal, entityId, { rethrow = false } = {}) {
    const changed = this._pendingJournalChanges.get(journal.id);
    if (changed?.ownership) this._pushingOwnership.add(journal.id);
    this._pendingJournalChanges.delete(journal.id);
    const author = this._pendingJournalAuthors.get(journal.id) ?? game.user.id;
    this._pendingJournalAuthors.delete(journal.id);
    const editedAt = this._pendingJournalEditAt.get(journal.id) ?? Date.now();
    this._pendingJournalEditAt.delete(journal.id);
    const players = this._pendingPlayerEdits.get(journal.id);
    this._pendingPlayerEdits.delete(journal.id);
    let sendText = true;
    let pagesBefore;
    try {
      if (players?.size) {
        if (!(await this._playersMayEdit(journal, entityId, players))) return;
        sendText = await this._playerMaySendText(journal, entityId);
      }
      // Concatenate all text pages into a single entry for Chronicle.
      const pageIds = this._sendablePages(journal).map((p) => p.id);
      const entryHtml = sendText ? await this._entryForPush(journal, entityId) : undefined;
      const playerNotesHtml = sendText ? await this._playerNotesForPush(journal, entityId) : undefined;
      const isPrivate =
        (journal.ownership?.default ?? 0) < CONST.DOCUMENT_OWNERSHIP_LEVELS.OBSERVER;

      // Build the update body with optimistic concurrency. Text whose GM-only
      // content can't be put back (undefined) is left out, never sent
      // without it.
      const body = changedJournalFields({ name: journal.name, isPrivate }, changed);
      // Chronicle keeps its text on an empty string and clears it on null.
      // Null only when the journal has text pages and they are all empty (the
      // GM cleared them), never for a journal that simply has no text pages.
      if (entryHtml !== undefined) body.entry = entryHtml === '' && this._hasTextPages(journal) ? null : entryHtml;
      if (sendText) this._tellPagesKept(journal);
      const held = this._syncManager?.heldFor?.(`journal:${journal.id}`)?.data;
      // A change kept from before says which pages Chronicle's text was in then.
      pagesBefore = held?.pagesBefore ?? journal.getFlag(FLAG_SCOPE, SYNCED_PAGES_FLAG);
      let sentPages = body.entry !== undefined && pageIds.length ? pageIds : null;
      if (sendText && !pageIds.length && this._textPages(journal).length) {
        // Every page is hidden from players: none of the text is Chronicle's
        // any more, so what was sent before goes too.
        sentPages = [];
        if (pagesBefore?.length !== 0 && entryHtml !== undefined) body.entry = null;
        else delete body.entry;
      }

      // Include player notes if present.
      if (playerNotesHtml !== null && playerNotesHtml !== undefined) {
        body.player_notes = playerNotesHtml;
      }

      // Include expected_updated_at for conflict detection.
      const chronicleUpdatedAt = journal.getFlag(FLAG_SCOPE, 'chronicleUpdatedAt');
      if (chronicleUpdatedAt) {
        body.expected_updated_at = chronicleUpdatedAt;
      }

      // The text was gathered across awaits; a player's link change in that
      // time would aim it at the page they chose.
      if (!this._holdsLink(journal, entityId)) return;
      // Noted before the text leaves: Chronicle's announcement of this save
      // can arrive before its answer, and would pair the pages wrongly.
      if (sentPages) await this._recordSyncedPages(journal, sentPages);
      let result;
      try {
        result = await this._api.put(`/entities/${entityId}`, body);
      } catch (err) {
        if (err instanceof ConflictError) {
          // What is still kept for this page is settled by the same answer.
          const all = { name: !!changed?.name || !!held?.name, ownership: !!changed?.ownership || !!held?.ownership };
          Object.assign(body, changedJournalFields({ name: journal.name, isPrivate }, all));
          const kept = await this._handleConflict(journal, entityId, body, editedAt, { sentPages, pagesBefore });
          // The body carries only public or private; who else may read goes on its own.
          if (kept === 'foundry' && all.ownership && this._holdsLink(journal, entityId)) {
            const failed = await this._pushPermissions(entityId, journal.ownership, isPrivate, journal.name, journal);
            if (failed) throw failed;
          }
          return kept === 'foundry' && !!sentPages;
        }
        throw err;
      }

      // Push ownership changes as Chronicle permission updates.
      let sharingFailed = null;
      if (changed?.ownership && this._holdsLink(journal, entityId)) {
        sharingFailed = await this._pushPermissions(entityId, journal.ownership, isPrivate, journal.name, journal);
      }

      await this._recordPush(journal, result);
      await this._hidePushedSecrets(journal, result);

      if (sharingFailed) throw sharingFailed;

      console.debug(`Chronicle: Pushed journal update "${journal.name}" to Chronicle`);
      this._syncManager?.recordUserOutcome?.(author);
      if (!rethrow) this._syncManager?.sendKept?.();
      return !!sentPages;
    } catch (err) {
      // Surface the failure and keep the change until Chronicle takes it.
      console.error('Chronicle: Failed to push journal update', err);
      this._syncManager?.recordUserOutcome?.(author, err);
      // Text that will never go up leaves the page list as Chronicle has it.
      if (refusedForGood(err) && Array.isArray(pagesBefore)) await this._recordSyncedPages(journal, pagesBefore).catch(() => {});
      if (rethrow) throw err;
      // Only what kind of change it was is kept, never the text: the list is
      // a world setting, which players' clients receive. The words are read
      // from the journal again when it is sent, with the version check, so a
      // Chronicle edit made meanwhile meets the conflict setting.
      const kept = this._syncManager?.keepUnsent?.({
        key: `journal:${journal.id}`, part: 'journals', kind: 'journal.update', label: journal.name,
        data: { entityId, name: !!changed?.name, ownership: !!changed?.ownership, editedAt, players: [...(players ?? [])], ...(Array.isArray(pagesBefore) && { pagesBefore }) },
      }, err, { merge: mergeHeldJournal, call: { method: 'PUT', path: `/entities/${entityId}` } });
      if (kept) ui.notifications?.warn?.(`Chronicle: Failed to send update for "${noticeText(journal.name)}" — queued for retry. See the sync dashboard.`);
      else ui.notifications?.warn?.(`Chronicle: Failed to send update for "${noticeText(journal.name)}". See the sync dashboard.`);
    } finally {
      this._pushingOwnership.delete(journal.id);
    }
  }

  /**
   * True when `ts` is older than the Chronicle version this journal has
   * recorded. A journal's recorded version only ever moves forward.
   * @private
   */
  _olderThanRecorded(journal, ts) {
    const seen = Date.parse(journal?.getFlag?.(FLAG_SCOPE, 'chronicleUpdatedAt') || '');
    const t = Date.parse(ts || '');
    return Number.isFinite(seen) && Number.isFinite(t) && t < seen;
  }

  /**
   * Record a successful push on the journal: when it synced and the version
   * the next push must expect. One marked write, so no hook echo.
   * @param {JournalEntry} journal
   * @param {{updated_at?: string}|null} result - The PUT response.
   * @private
   */
  async _recordPush(journal, result) {
    const update = { [`flags.${FLAG_SCOPE}.lastSync`]: new Date().toISOString() };
    if (result?.updated_at && !this._olderThanRecorded(journal, result.updated_at)) {
      update[`flags.${FLAG_SCOPE}.chronicleUpdatedAt`] = result.updated_at;
    }
    await journal.update(update, syncOptions());
  }

  /**
   * Handle Foundry JournalEntry deletion: the GM is asked before its
   * Chronicle page is deleted too (_remote-deletes.mjs).
   * @param {JournalEntry} journal
   * @param {object} options
   * @param {string} userId
   * @private
   */
  async _handleDeleteJournal(journal, options, userId) {
    if (options?.chronicleSync) return;

    // Drop any push still pending for this journal before deleting.
    // Otherwise it fires after the delete, and the queueForRetry in its
    // catch block can resurrect the deleted entity's data on Chronicle.
    this._journalPushDebouncer.cancel(journal.id);
    this._pendingJournalChanges.delete(journal.id);
    this._pendingJournalAuthors.delete(journal.id);
    this._pendingJournalEditAt.delete(journal.id);
    this._pendingPlayerEdits.delete(journal.id);

    if (!sendsChangeHere(userId)) return;

    // Whatever was waiting for this journal no longer has a journal to send.
    const key = `journal:${journal.id}`;
    this._syncManager?.dropHeld?.(key);
    const gate = this._pushGate();
    if (gate === 'drop') return;

    const entityId = journal.getFlag(FLAG_SCOPE, 'entityId');
    if (!entityId) return;

    if (gate === 'hold') {
      // A player's delete waits with its author, so "Sync now" checks it the
      // way a live one is checked instead of asking about a page they named.
      const player = userId !== game.user.id ? { player: userId } : {};
      this._syncManager.holdChange({ key, part: 'journals', kind: 'journal.delete', label: journal.name, data: { entityId, ...player } });
      return;
    }
    if (userId !== game.user.id) {
      await this._handlePlayerDelete(journal, entityId, userId);
      return;
    }
    queueRemoteDelete({
      label: journal.name,
      run: () => this._api.delete(`/entities/${entityId}`),
      kept: () => this._syncOffAfterDelete(entityId, journal.name),
    });
  }

  /**
   * The GM deleted a journal here and kept its page in Chronicle. Sync is
   * turned off for that page, so the Chronicle Sync window, which brings in
   * pages that have no journal, does not undo the delete.
   * @param {string} entityId
   * @param {string} name
   * @private
   */
  async _syncOffAfterDelete(entityId, name) {
    const exclusions = getSyncExclusions();
    const excludedEntities = exclusions.excludedEntities || [];
    if (excludedEntities.includes(entityId)) return;
    await setSetting('syncExclusions', JSON.stringify({
      excludedTypes: exclusions.excludedTypes || [],
      excludedEntities: [...excludedEntities, entityId],
    }));
    this._syncManager?.logActivity?.('unlink', `"${name}" was deleted here and kept in Chronicle; sync is now off for that page`);
  }

  /**
   * A player deleted a journal. The link is a flag they can rewrite, so the
   * page it names must be one they may edit and carry the journal's own name;
   * then Chronicle moves it to its Trash. Anything else becomes a GM card.
   * @private
   */
  async _handlePlayerDelete(journal, entityId, userId) {
    try {
      const [page, perms] = await Promise.all([
        this._api.get(`/entities/${entityId}`),
        this._api.get(`/entities/${entityId}/permissions`),
      ]);
      const member = memberOf(getUserMappings(), userId);
      const own = mayEditPage(perms, member, this._memberRank(member)) && sameName(page?.name, journal.name);
      if (own) {
        await this._api.delete(`/entities/${entityId}`);
        this._syncManager?.recordUserOutcome?.(userId);
        return;
      }
      await getPlayerAsks()?.ask(askModel({
        kind: ASK.JOURNAL_REMOVE, docId: journal.id, who: playerName(userId), name: journal.name,
        link: { entityId },
      }));
    } catch (err) {
      console.warn(`Chronicle: Could not handle a player's delete of "${journal.name}"`, err);
      this._syncManager?.recordUserOutcome?.(userId, err);
    }
  }

  /**
   * Check if an entity is excluded from auto-sync via dashboard settings.
   * @param {object} entity - Chronicle entity with id and optionally entity_type_id.
   * @returns {boolean}
   * @private
   */
  _isExcluded(entity) {
    const exclusions = getSyncExclusions();
    if (exclusions.excludedEntities.includes(entity.id)) return true;
    if (entity.entity_type_id && exclusions.excludedTypes.includes(entity.entity_type_id)) return true;
    return false;
  }

  /**
   * Whether this entity is a character that ActorSync is actively
   * handling. Character entities should not get a JournalEntry — they
   * surface as Foundry Actors with their dedicated sheets. The check is
   * conservative: only true if ActorSync has loaded a system adapter
   * (i.e. character sync is enabled and the system matches).
   * @param {object} entity
   * @returns {boolean}
   * @private
   */
  _isHandledByActorSync(entity) {
    if (!entity) return false;
    const actorSync = this._syncManager?._modules?.find(
      (m) => m.constructor?.name === 'ActorSync'
    );
    if (!actorSync?._adapter) return false;
    return typeof actorSync._isCharacterEntity === 'function'
      ? actorSync._isCharacterEntity(entity)
      : false;
  }

  /**
   * Set aside any JournalEntries that duplicate a synced Foundry Actor
   * (same `entityId` flag on both). Called after the initial sync pass
   * completes — by that point ActorSync has materialized its actors, so
   * this overlaps cleanly. They are unlinked and moved to the removed
   * folder, never deleted: a GM may have written in them.
   */
  async cleanupActorJournalDuplicates() {
    if (!getSetting('syncJournals')) return;

    // Index actor entityIds.
    const actorEntityIds = new Set();
    for (const actor of game.actors.contents) {
      const eid = actor.getFlag(FLAG_SCOPE, 'entityId');
      if (eid) actorEntityIds.add(eid);
    }
    if (actorEntityIds.size === 0) return;

    let moved = 0;
    for (const journal of [...game.journal.contents]) {
      const eid = journal.getFlag(FLAG_SCOPE, 'entityId');
      if (!eid || !actorEntityIds.has(eid)) continue;
      try {
        await setAside(journal, FLAG_SCOPE, syncOptions());
        moved++;
      } catch (err) {
        console.warn(`Chronicle: Failed to set aside duplicate journal ${journal.id}`, err);
      }
    }

    if (moved > 0) {
      console.debug(`Chronicle: Set aside ${moved} duplicate character journal(s)`);
      ui.notifications.info(game.i18n.format('CHRONICLE.Removed.Duplicates', { count: moved }));
    }
  }

  // --- Permission Mapping Helpers ---

  /**
   * Whether the "Follow Chronicle's visibility" setting is on (the default):
   * ownership is then pulled from and pushed to Chronicle permissions.
   * @returns {boolean}
   * @private
   */
  _followsVisibility() {
    return getSetting('syncPermissions') !== false;
  }

  /**
   * Build a Foundry ownership object from Chronicle entity permissions.
   *
   * Mapping: visibility "default" → `defaultLevelForVisibility(is_private)`,
   * honoring the operator's `dmOnlyHidden` + `defaultOwnership` settings.
   * Visibility "custom" → explicit Chronicle grants take precedence; role
   * "1" (Player) sets the `default` level, role "2" (Scribe) goes on each
   * matched Scribe or Co-DM, and per-user grants map to specific Foundry
   * users via the user-mapping table when known.
   *
   * Security: the custom-visibility error path fails closed to NONE — a
   * transient permissions-API error must never widen a GM-restricted
   * entity to player-visible.
   *
   * @param {object} entity - Chronicle entity with id, is_private, visibility fields.
   * @returns {object} Foundry ownership object.
   * @private
   */
  async _buildOwnership(entity) {
    const L = CONST.DOCUMENT_OWNERSHIP_LEVELS;

    // A part this module can't name could be anywhere in the journal.
    if (keepsUnknown(entity)) return { default: L.NONE };

    // A page in a DM-only category is private whatever its own visibility
    // says, a player grant included: Chronicle never shows it to players.
    if (inDmOnlyCategory(entity, this._tree?.types)) {
      const level = defaultLevelForVisibility(true);
      if (level <= L.NONE) this._syncManager?.noteDmOnlyHidden?.();
      return { default: level };
    }

    // Simple / legacy visibility — honor the operator's dmOnlyHidden +
    // defaultOwnership dashboard controls.
    if (!entity.visibility || entity.visibility === 'default') {
      const level = defaultLevelForVisibility(entity.is_private);
      // A private entity that correctly lands hidden-from-players is not
      // "didn't sync" — count it so the dashboard can say so explicitly.
      if (entity.is_private && level <= L.NONE) {
        this._syncManager?.noteDmOnlyHidden?.();
      }
      return { default: level };
    }

    // Custom visibility — fetch explicit permission grants from the API.
    let permsData;
    try {
      permsData = await this._api.get(`/entities/${entity.id}/permissions`);
    } catch (err) {
      // Fail closed: never fall open to OBSERVER on a transient error — a
      // GM-restricted custom entity stays GM-only (NONE). Surface it so the
      // operator knows why, instead of console-only.
      console.warn(
        'Chronicle: Failed to fetch entity permissions — failing closed (GM-only)',
        err
      );
      this._syncManager?.logActivity?.(
        'warning',
        `Permissions fetch failed for "${entity.name || entity.id}" — locked to GM-only (fail-closed) until it succeeds.`
      );
      ui.notifications?.warn?.(
        `Chronicle: Could not read permissions for "${noticeText(entity.name || entity.id)}" — kept GM-only. See the sync dashboard.`
      );
      return { default: L.NONE };
    }

    if (!permsData?.permissions) {
      // No grant data — fail closed (GM-only) rather than guessing.
      return { default: L.NONE };
    }

    const ownership = { default: L.NONE };
    const droppedUsers = [];
    // Raise only: a page can carry a user grant and a Scribe grant for the same person.
    const raise = (fid, level) => { if (!(ownership[fid] >= level)) ownership[fid] = level; };

    for (const grant of permsData.permissions) {
      if (grant.subject_type === 'role') {
        // Role "1" = Player. A player grant sets the default level.
        if (String(grant.subject_id) === '1') {
          ownership.default =
            grant.permission === 'edit' ? L.OWNER : L.OBSERVER;
        }
      } else if (grant.subject_type === 'public') {
        // A `public` grant means everyone can see it → raise the default to
        // at least OBSERVER (edit → OWNER). Only ever widens toward the
        // explicitly-public intent, never below an existing higher grant.
        const publicLevel = grant.permission === 'edit' ? L.OWNER : L.OBSERVER;
        if (publicLevel > ownership.default) ownership.default = publicLevel;
      } else if (grant.subject_type === 'user') {
        // Per-user grant → map to a specific Foundry user when known.
        // Unmapped users are dropped and surfaced to the operator: the
        // entity under-shares rather than leaking to the wrong player.
        const foundryUserId = this._syncManager?.getFoundryUserId?.(
          String(grant.subject_id)
        );
        if (foundryUserId) {
          raise(foundryUserId, grant.permission === 'edit' ? L.OWNER : L.OBSERVER);
        } else {
          droppedUsers.push(String(grant.subject_id));
        }
      }
    }

    // A Scribe grant (role "2") covers Scribes and Co-DMs, never Players, so
    // it goes on each matched member at that role. Members not yet read means
    // nobody gets it: under-share, never a guess.
    const scribe = scribeGrant(permsData.permissions);
    if (scribe) {
      const level = scribe === 'edit' ? L.OWNER : L.OBSERVER;
      const members = this._syncManager?.getMembers?.() ?? [];
      for (const cid of membersAtLeast(members, memberKey)) {
        const fid = this._syncManager?.getFoundryUserId?.(cid);
        if (fid) raise(fid, level);
      }
    }

    // `tag_grants` apply a grant to whoever holds a Chronicle tag. Foundry
    // has no tag-membership concept, so keep the fail-closed posture: don't
    // widen the default off a tag grant, just note it can't be honored.
    if (Array.isArray(permsData.tag_grants) && permsData.tag_grants.length > 0) {
      this._syncManager?.logActivity?.(
        'warning',
        `"${entity.name || entity.id}" has ${permsData.tag_grants.length} tag-based permission grant(s) Foundry can't map to users — those players may not see it.`
      );
    }

    if (droppedUsers.length > 0) {
      this._syncManager?.logActivity?.(
        'warning',
        `"${entity.name || entity.id}": ${droppedUsers.length} per-user grant(s) dropped — no Foundry mapping for those Chronicle members. Link them in Chronicle Sync, under Settings, Players.`
      );
    }

    return ownership;
  }

  /**
   * The update that gives a journal Chronicle's ownership. Foundry merges an
   * ownership write into what is there, so a player Chronicle no longer
   * shares the page with keeps reading it unless their entry is removed.
   * Only a player linked to a Chronicle member is removed: Chronicle says
   * nothing about anyone else, so a share with them is the GM's own.
   * @param {JournalEntry} journal
   * @param {object} ownership - from `_buildOwnership`.
   * @returns {object} entries to spread into a journal update.
   * @private
   */
  _ownershipUpdate(journal, ownership) {
    const gone = Object.keys(journal.ownership ?? {}).filter((id) => id !== 'default'
      && !(id in ownership)
      && game.users?.get?.(id)?.isGM !== true
      && this._syncManager?.getChronicleUserId?.(id));
    // Dotted keys throughout: an `ownership` object beside `ownership.x`
    // would leave which one wins to the order they are expanded in.
    const set = Object.fromEntries(Object.entries(ownership).map(([id, level]) => [`ownership.${id}`, level]));
    return { ...set, ...keyRemoval('ownership', ...gone) };
  }

  /**
   * Make a page GM-only, or open to every player, on both sides.
   * @param {string} entityId
   * @param {boolean} makePrivate
   * @returns {Promise<void>} throws when Chronicle refuses.
   */
  async setPagePrivacy(entityId, makePrivate) {
    const L = CONST.DOCUMENT_OWNERSHIP_LEVELS;
    const journal = this._findJournal(entityId);
    if (journal && !makePrivate) await this._takeOutHiddenPages(journal, entityId);
    const answer = await this._api.post(`/entities/${entityId}/reveal`, { is_private: makePrivate });
    // Every journal write here is Chronicle's own state, so the hook must not send it back.
    if (makePrivate) {
      if (journal) {
        // The GM asked for GM-only, so players matched to nobody lose it too.
        const readers = Object.keys(journal.ownership ?? {}).filter((id) => id !== 'default' && game.users?.get?.(id)?.isGM !== true);
        await journal.update({ 'ownership.default': L.NONE, ...keyRemoval('ownership', ...readers) }, syncOptions());
      }
      // A Chronicle whose answer doesn't say how the page is shared leaves
      // the list in place, so it is cleared here.
      const now = answer?.visibility ?? (await this._api.get(`/entities/${entityId}/permissions`))?.visibility;
      if (now === 'custom') {
        await this._api.put(`/entities/${entityId}/permissions`, { visibility: 'default', is_private: true, permissions: [] });
      }
      return;
    }
    if (!journal) return;
    // Shown again, a page can go back to the people it was shared with and no
    // one else, so its journal opens only as far as the page now says. When
    // that can't be read it stays closed.
    let entity;
    try {
      entity = await this._api.get(`/entities/${entityId}`);
    } catch (err) {
      ui.notifications?.warn?.(game.i18n.format('CHRONICLE.Secrets.ShownNotRead', { name: noticeText(journal.name) }));
      throw err;
    }
    const everyone = !entity?.is_private && !keepsUnknown(entity) && entity?.visibility === 'default' && !inDmOnlyCategory(entity, this._tree?.types);
    const ownership = everyone ? { default: L.OBSERVER } : await this._buildOwnership({ ...entity, visibility: entity?.visibility ?? 'custom' });
    await journal.update(this._ownershipUpdate(journal, ownership), syncOptions());
  }

  /**
   * Before a GM-only page is opened to players: a journal that is GM-only
   * sends every page, the ones hidden on their own included, so Chronicle's
   * text is sent again without those first. The journal itself stays closed.
   * @returns {Promise<void>} throws, so the page is not opened, when that fails.
   * @private
   */
  async _takeOutHiddenPages(journal, entityId) {
    const open = { ...journal.ownership, default: CONST.DOCUMENT_OWNERSHIP_LEVELS.OBSERVER };
    if (this._sendablePages(journal, open).length === this._textPages(journal).length) return;
    this._openingAs.set(journal.id, open);
    try {
      if (!(await this._pushJournalUpdate(journal, entityId, { rethrow: true }))) {
        throw new Error(`the hidden pages of "${journal.name}" could not be kept out of Chronicle`);
      }
    } finally {
      this._openingAs.delete(journal.id);
    }
  }

  /**
   * Whether a sharing change made in Foundry is still on its way. A copy of
   * the page read meanwhile has the sharing from before it, which must not
   * undo it. Another GM's change is sent by that GM's client, so here it is
   * only given time to arrive.
   * @private
   */
  _sendingOwnership(journal) {
    return this._inFlightCreates.has(journal.id)
      || this._pushingOwnership.has(journal.id)
      || !!this._pendingJournalChanges.get(journal.id)?.ownership
      || !!this._syncManager?.heldFor?.(`journal:${journal.id}`)?.data?.ownership
      || Date.now() - (this._othersOwnershipAt.get(journal.id) ?? -Infinity) < OTHERS_OWNERSHIP_MS;
  }

  /**
   * Build the Chronicle permission grants for a Foundry ownership object.
   *
   * Pure / side-effect-free (apart from the injected reverse-map fn) so it
   * can be unit-tested. Translates each Foundry per-user ownership entry
   * into a Chronicle `{subject_type:'user', subject_id, permission}` grant
   * via `reverseMap`. Level ≥ OWNER → `'edit'`, otherwise `'view'`.
   *
   * Fails closed on the share axis: a Foundry user that cannot be
   * reverse-mapped is not pushed (dropped and reported in `unmapped`), so
   * an unknown user never silently widens Chronicle access.
   *
   * @param {object} ownership - Foundry ownership object.
   * @param {boolean} isPrivate - Whether the entity is private (default ≤ NONE).
   * GMs are skipped: a GM sees every journal anyway, so their entry is never
   * a share (Foundry can list the GM who made a journal as its owner). Sent
   * on, it would turn the page into custom visibility in Chronicle, or warn
   * about the GM as an unlinked player on every new journal.
   *
   * @param {(foundryUserId: string) => (string|null)} reverseMap - Foundry→Chronicle user id.
   * @param {(foundryUserId: string) => boolean} [isGM] - Whether that Foundry user is a GM.
   * @param {object} [opts]
   * @param {Array<object>} [opts.kept] - Chronicle's grants Foundry cannot hold
   *   (`keptOnPush`): sent back unchanged, since the save replaces every grant.
   * @param {Set<string>} [opts.scribes] - Chronicle ids of Scribes and above. A
   *   Scribe's Foundry level that a kept Scribe grant already explains is that
   *   grant, not a share of their own, so it sends no user grant.
   * @returns {{permissions: Array<object>, unmapped: string[], hasUserGrants: boolean, custom: boolean}}
   */
  _buildPermissionGrants(ownership, isPrivate, reverseMap, isGM = () => false, { kept = [], scribes = new Set() } = {}) {
    const L = CONST.DOCUMENT_OWNERSHIP_LEVELS;
    const permissions = [];
    const unmapped = [];
    let hasUserGrants = false;
    const scribeLevel = { edit: L.OWNER, view: L.OBSERVER }[scribeGrant(kept)] ?? L.NONE;

    if (!isPrivate) {
      // Broad case: the entity is player-visible → grant the Player role view.
      permissions.push({ subject_type: 'role', subject_id: '1', permission: 'view' });
    }

    for (const [key, level] of Object.entries(ownership || {})) {
      if (key === 'default') continue;
      if (!(level > L.NONE)) continue; // No access → no grant to emit.
      if (isGM(key)) continue;
      const chronicleId = reverseMap?.(key);
      if (!chronicleId) {
        // Unmapped Foundry user — skip (don't over-share) and report.
        unmapped.push(key);
        continue;
      }
      if (scribes.has(String(chronicleId)) && level <= scribeLevel) continue;
      permissions.push({
        subject_type: 'user',
        subject_id: chronicleId,
        permission: level >= L.OWNER ? 'edit' : 'view',
      });
      hasUserGrants = true;
    }

    for (const g of kept) {
      permissions.push({ subject_type: g.subject_type, subject_id: String(g.subject_id), permission: g.permission });
    }

    return { permissions, unmapped, hasUserGrants, custom: hasUserGrants || kept.length > 0 };
  }

  /**
   * Push Foundry ownership changes to Chronicle as permission updates.
   *
   * The default level drives `is_private` plus the broad Player-role grant.
   * Each per-user Foundry ownership entry reverse-maps to a Chronicle user
   * grant (`subject_type:'user'`). Chronicle's Scribe-role and group grants,
   * which Foundry cannot hold, are read first and sent back as they were.
   * `visibility:'custom'` is sent only when user grants or those kept grants
   * exist, else `'default'`. Foundry users that can't be
   * reverse-mapped are skipped and surfaced (notification + dashboard
   * warning), never silently dropped.
   *
   * Best-effort: a transport error is surfaced but never fails the journal
   * sync, mirroring the journal-content push posture.
   *
   * Sharing Chronicle already has is not sent again: Chronicle stamps a new version on every permissions save, so a repeat
   * would leave the journal's recorded version stale and make the next
   * catch-up re-apply the module's own push.
   *
   * @param {string} entityId - Chronicle entity ID.
   * @param {object} ownership - Foundry ownership object.
   * @param {boolean} isPrivate - Derived privacy flag from default ownership.
   * @param {string} [label] - Human-readable entity name for notifications.
   * @param {JournalEntry} [journal] - Records the version the save made.
   * @returns {Promise<Error|null>} the failure, already reported, or null.
   * @private
   */
  async _pushPermissions(entityId, ownership, isPrivate, label, journal) {
    if (!this._followsVisibility()) return null;
    // The save replaces every grant, so read the ones Foundry cannot hold
    // first. Unreadable means the push waits: sending without them would
    // take a Scribe's access away in Chronicle.
    let kept;
    let current;
    try {
      current = await this._api.get(`/entities/${entityId}/permissions`);
      kept = current?.visibility === 'custom' && Array.isArray(current.permissions)
        ? current.permissions.filter(keptOnPush) : [];
    } catch (err) {
      console.warn('Chronicle: could not read a page\'s sharing before sending Foundry\'s', err);
      this._syncManager?.logActivity?.(
        'error',
        `Sharing${label ? ` for "${label}"` : ''} not sent: Chronicle's current sharing could not be read, and sending without it would drop Scribe or group access.`
      );
      ui.notifications?.warn?.(
        `Chronicle: Failed to send permissions${label ? ` for "${noticeText(label)}"` : ''}. See the sync dashboard for details.`
      );
      return err;
    }
    const { permissions, unmapped, custom } = this._buildPermissionGrants(
      ownership,
      isPrivate,
      (fid) => this._syncManager?.getChronicleUserId?.(fid) ?? null,
      (fid) => game.users?.get?.(fid)?.isGM === true,
      { kept, scribes: membersAtLeast(this._syncManager?.getMembers?.() ?? [], memberKey) }
    );

    // Surface dropped per-user grants — a player whose access didn't propagate
    // because we have no Chronicle mapping for their Foundry user.
    if (unmapped.length > 0) {
      const named = unmapped
        .map((fid) => game.users?.get?.(fid)?.name || fid)
        .slice(0, 8)
        .join(', ');
      const who = label ? ` on "${label}"` : '';
      this._syncManager?.logActivity?.(
        'warning',
        `Permission push${who}: ${unmapped.length} player grants not sent — no Chronicle mapping for ${named}. Link them in Chronicle Sync, under Settings, Players.`
      );
      ui.notifications?.warn?.(
        `Chronicle: ${unmapped.length} player permission grant(s)${label ? ` on "${noticeText(label)}"` : ''} were not sent — unmapped Foundry user(s): ${noticeText(named)}. Link them in Chronicle Sync, under Settings, Players.`
      );
    }

    try {
      // Only push when there is something meaningful to say.
      // An emptied list matters too when Chronicle still has the page shared.
      if (custom || permissions.length > 0 || current?.visibility === 'custom') {
        const body = { visibility: custom ? 'custom' : 'default', is_private: isPrivate, permissions };
        if (sameSharing(current, body)) return null;
        await this._api.put(`/entities/${entityId}/permissions`, body);
        if (journal) {
          // The save stamps a new page version but does not return it (and
          // its broadcast can carry an older one), so read it back.
          const fresh = await this._api.get(`/entities/${entityId}`).catch(() => null);
          if (fresh?.updated_at && !this._olderThanRecorded(journal, fresh.updated_at)) {
            await journal.update({ [`flags.${FLAG_SCOPE}.chronicleUpdatedAt`]: fresh.updated_at }, syncOptions());
          }
        }
      }
      return null;
    } catch (err) {
      // Best-effort — don't fail the sync, but don't fail silently either.
      console.warn('Chronicle: Failed to push permissions update', err);
      this._syncManager?.logActivity?.(
        'error',
        `Failed to push permissions${label ? ` for "${label}"` : ''} — ${err?.message || 'unknown error'}`
      );
      ui.notifications?.warn?.(
        `Chronicle: Failed to send permissions${label ? ` for "${noticeText(label)}"` : ''}. See the sync dashboard for details.`
      );
      return err;
    }
  }

  // --- Multi-Page Helpers ---

  /**
   * Split HTML content by top-level headings (h1/h2) into named sections.
   * Each section becomes a separate Foundry journal page.
   * If no headings are found, returns a single section with the entity name.
   * @param {string} html - The entity entry_html content.
   * @returns {Array<{title: string, content: string}>}
   * @private
   */
  _splitByHeadings(html) {
    if (!html) return [{ title: LEAD_CONTENT, content: '' }];

    // Match h1 or h2 tags to use as page break points.
    // A heading inside a GM secret block is not a break: its text would
    // become a page name players can read.
    const headingRegex = /<h[12][^>]*>(.*?)<\/h[12]>/gi;
    const secret = secretBlockRanges(html);
    const matches = [...html.matchAll(headingRegex)]
      .filter((m) => !secret.some(([start, end]) => m.index >= start && m.index < end))
      .map((m) => ({ m, start: headingStart(html, m, secret) }));

    // No headings found — return as single page.
    if (matches.length === 0) {
      return [{ title: LEAD_CONTENT, content: html }];
    }

    const sections = [];

    // Content before the first heading (if any).
    const preContent = html.substring(0, matches[0].start).trim();
    if (preContent) {
      sections.push({ title: LEAD_OVERVIEW, content: preContent });
    }

    // Each heading starts a new section, ending at the next heading or end of string.
    for (let i = 0; i < matches.length; i++) {
      const { m: match, start } = matches[i];
      const endIndex = i + 1 < matches.length ? matches[i + 1].start : html.length;

      // Strip HTML tags from heading text for the page title.
      const title = match[1].replace(/<[^>]*>/g, '').trim() || `Section ${i + 1}`;

      // Include the heading in the page content for context.
      sections.push({
        title,
        content: html.substring(start, endIndex).trim(),
      });
    }

    return sections;
  }

  /**
   * The journal's own text pages in reading order (not Player Notes).
   * @param {JournalEntry} journal
   * @returns {JournalEntryPage[]}
   * @private
   */
  _textPages(journal) {
    return journal.pages
      .filter((p) => p.type === 'text' && !p.getFlag(FLAG_SCOPE, 'isPlayerNotes'))
      .sort((a, b) => a.sort - b.sort);
  }

  /**
   * The text pages that make up the Chronicle page. One the GM hid from
   * players who can open the journal stays in Foundry: Chronicle shows a
   * page's whole text to everyone who may open it.
   * @param {JournalEntry} journal
   * @param {object} [ownership] - the journal's, or one it is about to have.
   * @private
   */
  _sendablePages(journal, ownership = this._openingAs?.get(journal.id) ?? journal.ownership) {
    const players = (game.users?.contents ?? []).filter((u) => !u.isGM).map((u) => u.id);
    // A page holding the whole Chronicle text as a placeholder shows players
    // nothing, so hiding it never means taking the text out of Chronicle.
    return this._textPages(journal).filter((p) => !pageHiddenInJournal(p.ownership, ownership, players)
      || wholePlaceholder(p.text?.content).present);
  }

  /**
   * Concatenate a journal's text pages, in sort order, into one HTML string
   * as Foundry holds it (placeholders and all).
   * @param {JournalEntry} journal
   * @returns {string}
   * @private
   */
  _joinTextPages(journal) {
    const textPages = this._sendablePages(journal);

    if (textPages.length === 0) return '';
    if (textPages.length === 1) return textPages[0].text?.content || '';

    // Multiple pages: concatenate with the page name as a heading separator.
    return textPages
      .map((page, i) => {
        const content = page.text?.content || '';
        // If the page content already starts with a heading, use it as-is
        // (a GM-only start of that heading may come first).
        if (startsWithHeading(content) || wholePlaceholder(content).present) return content;
        // A first page sync named for the text before any heading goes back
        // as that lead text; a heading here would add a section to Chronicle.
        if (i === 0 && LEAD_PAGE_NAMES.has(page.name)) return content;
        // Otherwise, wrap the page name as an h2 heading.
        return `<h2>${escapeHtml(page.name)}</h2>\n${content}`;
      })
      .join('\n');
  }

  /**
   * A matched member's Chronicle role (1 player, 2 scribe, 3 owner), or 1 when
   * the member list doesn't name them: never more than Chronicle said.
   * @param {string|null} memberId
   * @returns {number}
   * @private
   */
  _memberRank(memberId) {
    if (!memberId) return 1;
    const m = (this._syncManager?.getMembers?.() ?? []).find((x) => memberKey(x) === String(memberId));
    return Math.max(1, roleRank(m?.role));
  }

  /**
   * Whether Chronicle lets every player whose edit is waiting edit this
   * page. A player can rewrite their journal's link, so the link alone never
   * sends a player's edit under the GM's key. When it does not, the edit
   * stays in Foundry and the GM is told once per journal.
   * @param {JournalEntry} journal
   * @param {string} entityId
   * @param {Set<string>} players - Foundry user ids.
   * @returns {Promise<boolean>}
   * @private
   */
  async _playersMayEdit(journal, entityId, players) {
    const perms = await this._api.get(`/entities/${entityId}/permissions`);
    const mappings = getUserMappings();
    const allowed = [...players].every((id) => {
      const member = memberOf(mappings, id);
      return mayEditPage(perms, member, this._memberRank(member));
    });
    if (!allowed && !this._warnedPlayerText.has(journal.id)) {
      this._warnedPlayerText.add(journal.id);
      ui.notifications?.warn?.(game.i18n.format('CHRONICLE.Secrets.PlayerEditNotAllowed', { name: noticeText(journal.name) }));
    }
    return allowed;
  }

  /**
   * Whether a player's edit of this journal may send its text. A page with
   * GM-only text, here or in Chronicle, never does: this client would put
   * that text back around markup the player wrote, and a player could use
   * that to remove it or have it shown. The edit stays in Foundry and the GM
   * is told once. An unreadable page counts as having GM-only text.
   * @param {JournalEntry} journal
   * @param {string} entityId
   * @returns {Promise<boolean>}
   * @private
   */
  async _playerMaySendText(journal, entityId) {
    const local = `${this._joinTextPages(journal)}${this._playerNotesPageHtml(journal) ?? ''}`;
    let safe = !hasSecretBlock(local);
    if (safe) {
      try {
        const entity = await this._api.get(`/entities/${entityId}`);
        safe = !keptParts(entity).some((p) => p === 'words' || p === 'notes') && ![entity?.entry_html, entity?.player_notes_html]
          .some((html) => html && hasSecretBlock(toFoundryPictures(toFoundrySecrets(html), () => undefined)));
      } catch (err) {
        console.warn('Chronicle: could not check a page for GM-only text before sending a player\'s edit', err);
        safe = false;
      }
    }
    if (!safe && !this._warnedPlayerText.has(journal.id)) {
      this._warnedPlayerText.add(journal.id);
      ui.notifications?.warn?.(game.i18n.format('CHRONICLE.Secrets.PlayerEditNotSent', { name: noticeText(journal.name) }));
    }
    return safe;
  }

  /** Whether the journal has a text page to send. @private */
  _hasTextPages(journal) {
    return this._sendablePages(journal).length > 0;
  }

  /**
   * Tell the GM, once a session per journal, that a page stays in Foundry.
   * @private
   */
  _tellPagesKept(journal) {
    const sent = new Set(this._sendablePages(journal));
    const kept = this._textPages(journal).filter((p) => !sent.has(p));
    if (!kept.length || this._warnedPagesKept.has(journal.id)) return;
    this._warnedPagesKept.add(journal.id);
    const text = game.i18n.format('CHRONICLE.Secrets.PageKept', {
      pages: noticeText(kept.map((p) => p.name).join(', ')), name: noticeText(journal.name),
    });
    ui.notifications?.info?.(text);
    this._syncManager?.logActivity?.('update', text);
  }

  /**
   * The Player Notes page's HTML as Foundry holds it, or null when the
   * journal has none.
   * @param {JournalEntry} journal
   * @returns {string|null}
   * @private
   */
  _playerNotesPageHtml(journal) {
    const playerNotesPage = journal.pages.find(
      (p) => p.getFlag(FLAG_SCOPE, 'isPlayerNotes')
    );
    if (!playerNotesPage) return null;
    return playerNotesPage.text?.content || '';
  }

  /**
   * The journal's page text for Chronicle: placeholders get their GM-only
   * content back and secret blocks become GM-only text. Undefined when a
   * placeholder's content can't be found, so the caller leaves the text out
   * rather than sending it without that content.
   * @param {JournalEntry} journal
   * @param {string} entityId
   * @param {{fetch?: boolean}} [opts] - false: never ask Chronicle
   * @returns {Promise<string|undefined>}
   * @private
   */
  async _entryForPush(journal, entityId, opts) {
    return this._forPush(journal, this._joinTextPages(journal), entityId, { ...opts, part: 'words' });
  }

  /**
   * As _entryForPush, for the Player Notes page; null when there is none.
   * @returns {Promise<string|null|undefined>}
   * @private
   */
  async _playerNotesForPush(journal, entityId, opts) {
    const html = this._playerNotesPageHtml(journal);
    return html === null ? null : this._forPush(journal, html, entityId, { ...opts, part: 'notes' });
  }

  /** @private */
  async _forPush(journal, html, entityId, { fetch = true, part } = {}) {
    if (!(await this._keptTextInPlace(journal, html, entityId, part, fetch))) return undefined;
    const label = secretPlaceholderText();
    const restore = () => {
      const secrets = restoreSecrets(html, this._piecesOf(entityId), label, _sanitizeIncomingHTML);
      const mentions = restoreHiddenMentions(secrets.html, this._piecesOf(entityId));
      return { html: mentions.html, missing: [...secrets.missing, ...mentions.missing] };
    };
    let r = restore();
    if (r.missing.length && fetch && entityId) {
      await this._loadSecretPieces(entityId);
      r = restore();
    }
    if (r.missing.length) {
      if (!this._warnedUnrestored.has(journal.id)) {
        this._warnedUnrestored.add(journal.id);
        ui.notifications?.warn?.(game.i18n.format('CHRONICLE.Secrets.NotSent', { name: noticeText(journal.name) }));
      }
      console.warn(`Chronicle: did not send the text of "${journal.name}": its GM-only parts changed in Chronicle`);
      return undefined;
    }
    // Pictures after the restore, so a GM-only one in restored content or
    // in a block the GM typed leaves marked GM-only.
    return toChronicleSecrets(toChroniclePictures(r.html, getSetting('apiUrl')));
  }

  /**
   * Whether a kept text may be sent: its placeholder is still there, or
   * Chronicle has no such text. Without this, clearing what looks like a
   * leftover line in the editor would empty the Chronicle page.
   * @private
   */
  async _keptTextInPlace(journal, html, entityId, part, fetch) {
    if (!entityId || !keptParts(null, journal.getFlag(FLAG_SCOPE, KEPT_FLAG)).includes(part)) return true;
    if (wholePlaceholder(html).present) return true;
    if (fetch) {
      const entity = await this._api.get(`/entities/${entityId}`);
      if (!String((part === 'notes' ? entity?.player_notes_html : entity?.entry_html) || '').trim()) return true;
    }
    this._tellKept(journal, 'TextGone');
    return false;
  }

  /**
   * The page's facts for the Chronicle sheet: only field values every reader
   * of the journal may see (playerSafeFacts). Null when they can't be worked
   * out (no field values in this copy, or the category's fields not loaded),
   * so the journal keeps what it has.
   * @param {object} entity
   * @returns {Array<{label: string, value: string}>|null}
   * @private
   */
  _factsFor(entity) {
    if (this._keptOf(entity).includes('fields')) return [];
    if (!entity?.fields_data || typeof entity.fields_data !== 'object') return null;
    const defs = this._tree.types.get(entity.entity_type_id)?.fields;
    if (!Array.isArray(defs)) return null;
    return playerSafeFacts(entity.fields_data, defs, {
      overrides: entity.field_overrides, canOpen: (id) => this.playersCanOpenPage(id),
    });
  }

  /**
   * Chronicle HTML -> what a journal page stores: GM-only content as
   * placeholders (scripts/_gm-secrets.mjs), the content itself kept in
   * memory for the GM's view and the next push.
   * @param {string} entityId
   * @param {string|null|undefined} html
   * @param {boolean} [whole] - the page's layout keeps this text from players
   * @returns {Promise<string>}
   * @private
   */
  async _pullHtml(entityId, html, whole = false) {
    if (!html) return '';
    if (whole) {
      const hidden = await hideWhole(_sanitizeIncomingHTML(html), secretPlaceholderText(), secretKeyer(getSetting('apiKey'), entityId));
      this._keepPieces(entityId, hidden.pieces);
      return hidden.html;
    }
    // Pictures before hiding: shared ones point at their local copy, and
    // GM-only ones go in a secret block, so they are hidden like GM text.
    const { html: hidden, pieces } = await hideSecrets(
      await this._withPictures(toFoundrySecrets(html), entityId), secretPlaceholderText(), secretKeyer(getSetting('apiKey'), entityId),
    );
    this._keepPieces(entityId, pieces);
    // Mentions of pages players can't open, after the secrets so one inside
    // a secret block is already gone.
    const mentions = await hideUnviewableMentions(
      hidden, (id) => this.playersCanOpenPage(id), hiddenMentionText(), secretKeyer(getSetting('apiKey'), entityId),
    );
    this._keepPieces(entityId, mentions.pieces);
    return _sanitizeIncomingHTML(mentions.html);
  }

  /**
   * A page's words as a player may read them, read fresh from Chronicle for
   * a letter handed to one hero: GM-only text and pictures are taken out
   * whole, with no stand-in that would say something is missing, and pages
   * players can't open lose their names. Nothing is saved or copied.
   * @param {string} entityId
   * @returns {Promise<string>}
   */
  async playerWords(entityId) {
    if (!this._api) throw new Error('not connected');
    const entity = await this._api.get(`/entities/${encodeURIComponent(entityId)}`);
    if (this._keptOf(entity).includes('words')) return '';
    const key = secretKeyer(getSetting('apiKey'), entityId);
    const { html } = await hideUnviewableMentions(
      withoutSecrets(entity?.entry_html), (id) => this.playersCanOpenPage(id), hiddenMentionText(), key,
    );
    return _sanitizeIncomingHTML(letterWords(html));
  }

  /** Remember a page's GM-only pieces, each under the page it came from. */
  _keepPieces(entityId, pieces) {
    for (const [id, content] of pieces) {
      this._secretPieces.set(id, content);
      this._secretOwners.set(id, entityId);
    }
  }

  /**
   * The GM-only pieces of one Chronicle page only.
   * @param {string|undefined} entityId
   * @returns {Map<string, string>}
   */
  _piecesOf(entityId) {
    return piecesOwnedBy(this._secretPieces, this._secretOwners, entityId);
  }

  /**
   * Read an entity's GM-only content from Chronicle into memory. One read
   * per entity at a time.
   * @param {string} entityId
   * @returns {Promise<void>}
   * @private
   */
  _loadSecretPieces(entityId) {
    if (!this._api) return Promise.resolve();
    const pending = this._secretLoads.get(entityId);
    if (pending) return pending;
    const load = (async () => {
      const entity = await this._api.get(`/entities/${entityId}`);
      for (const html of [entity?.entry_html, entity?.player_notes_html]) {
        if (!html) continue;
        // Same blocks as the pull, so the placeholder ids match; no copies.
        const { pieces } = await hideSecrets(
          toFoundryPictures(toFoundrySecrets(html), () => undefined), secretPlaceholderText(), secretKeyer(getSetting('apiKey'), entityId),
        );
        this._keepPieces(entityId, pieces);
        // Whichever the layout says now, the saved page may still hold the other.
        this._keepPieces(entityId, (await hideWhole(
          _sanitizeIncomingHTML(html), secretPlaceholderText(), secretKeyer(getSetting('apiKey'), entityId),
        )).pieces);
        // Every mention's original, so a placeholder left in a saved page
        // can be put back whether or not it is hidden now.
        const mentions = await hideUnviewableMentions(
          html, () => false, hiddenMentionText(), secretKeyer(getSetting('apiKey'), entityId),
        );
        this._keepPieces(entityId, mentions.pieces);
      }
    })().finally(() => this._secretLoads.delete(entityId));
    this._secretLoads.set(entityId, load);
    return load;
  }

  /**
   * GM-only content for one placeholder, for the GM's view: from memory,
   * else read from Chronicle for the journal that holds the placeholder.
   * @param {string} id - placeholder id
   * @returns {Promise<string|null>}
   * @private
   */
  async _secretFor(id) {
    if (this._secretPieces.has(id)) return this._secretPieces.get(id);
    const journal = game.journal?.find?.((j) => j.pages?.some?.((p) => (p.text?.content || '').includes(id)));
    const entityId = journal?.getFlag(FLAG_SCOPE, 'entityId');
    // Read each page at most once a session for the view; a placeholder
    // still unknown after that stays a placeholder until the next pull.
    if (!entityId || this._secretViewLoaded.has(entityId)) return null;
    this._secretViewLoaded.add(entityId);
    try {
      await this._loadSecretPieces(entityId);
    } catch (err) {
      console.warn('Chronicle: could not read GM-only text from Chronicle', err);
      return null;
    }
    return this._secretPieces.get(id) ?? null;
  }

  /**
   * After a push, replace secret blocks the GM typed in Foundry with
   * placeholders, from the copy Chronicle answered with, so their text
   * leaves the saved page.
   * @param {JournalEntry} journal
   * @param {object} result - Chronicle's answer to the PUT
   * @private
   */
  async _hidePushedSecrets(journal, result) {
    if (!result?.id) return;
    // A newer edit still waiting to be sent is never overwritten with this
    // older answer; its own push hides it.
    if (this._journalPushDebouncer.has(journal.id)) return;
    const placeholderText = secretPlaceholderText();
    const kept = this._keptOf(result, journal);
    if (!sameParts(journal.getFlag(FLAG_SCOPE, KEPT_FLAG), kept)) {
      // The layout changed while this edit waited: everything follows it now.
      await this._onEntityUpdated(result);
      return;
    }
    const clear = (p) => (kept.includes(p.getFlag(FLAG_SCOPE, 'isPlayerNotes') ? 'notes' : 'words')
      ? true : hasClearSecrets(p.text?.content || '', { placeholderText }));
    const textPages = journal.pages.filter((p) => p.type === 'text');
    if (typeof result.entry_html === 'string'
      && textPages.some((p) => !p.getFlag(FLAG_SCOPE, 'isPlayerNotes') && clear(p))) {
      await this._syncPagesToJournal(journal, await this._pullHtml(result.id, result.entry_html, kept.includes('words')), result.id);
    }
    if (typeof result.player_notes_html === 'string'
      && textPages.some((p) => p.getFlag(FLAG_SCOPE, 'isPlayerNotes') && clear(p))) {
      await this._syncPlayerNotesPage(journal, await this._pullHtml(result.id, result.player_notes_html, kept.includes('notes')), result.id);
    }
  }

  /**
   * Clean up what an older module version left in saved journals: field
   * values in flags are removed in place, and journals holding GM-only text
   * in the clear (Chronicle secret spans, or sync's own secret blocks without
   * placeholders) are pulled again, a few per connect so other sync requests
   * stay inside the API key's rate limit. Idempotent: a clean journal is
   * skipped.
   * @private
   */
  async _hideStoredSecrets() {
    let pulls = 0;
    for (const journal of game.journal?.contents ?? []) {
      const entityId = journal.getFlag(FLAG_SCOPE, 'entityId');
      if (!entityId) continue;
      try {
        if (journal.flags?.[FLAG_SCOPE]?.fields !== undefined) {
          await journal.update(flagRemoval(FLAG_SCOPE, 'fields'), syncOptions());
        }
        for (const p of journal.pages) {
          const fixed = p.type === 'text' ? revealableSecrets(p.text?.content) : null;
          if (fixed !== null) await p.update({ 'text.content': fixed }, syncOptions());
        }
        const clear = journal.pages.some((p) => p.type === 'text'
          && hasClearSecrets(p.text?.content || '', { chronicleOnly: true }));
        if (!clear || pulls >= STORED_SECRET_PULLS_PER_CONNECT) continue;
        pulls++;
        const entity = await this._api.get(`/entities/${entityId}`);
        if (entity?.id) await this._onEntityUpdated(entity);
      } catch (err) {
        console.warn(`Chronicle: could not refresh "${journal.name}" to hide its GM-only text`, err);
      }
    }
  }

  /**
   * Whether a page's picture must stay out of world files: the copy is
   * readable by every player, so any page not plainly public keeps it home.
   * @private
   */
  _keepsPictureHome(entity) {
    return !!entity.is_private
      || this._keptOf(entity).includes('picture')
      || (!!entity.visibility && entity.visibility !== 'default')
      || inDmOnlyCategory(entity, this._tree?.types);
  }

  /**
   * The src for a page's Image page. Chronicle stores the picture as a media
   * id, shown from the world's own copy; a URL or path keeps the host check.
   * A private page's picture is never copied: the copy is a file any player
   * can load, the same rule as GM-only inline pictures.
   * @param {object} entity
   * @returns {Promise<string>} "" when there is nothing safe to show
   * @private
   */
  async _entityImageSrc(entity) {
    if (this._keptOf(entity).includes('picture')) return '';
    const direct = _resolveEntityImageSrc(entity?.image_path);
    if (direct) return direct;
    const id = mediaId(entity?.image_path);
    if (!id || !this._pictures) return '';
    if (this._keepsPictureHome(entity)) return '';
    const local = await this._pictures.ensure([id]);
    return local.get(id) || '';
  }

  /**
   * Make the Image page follow the page's picture: made when one appears,
   * rewritten when it changes, removed when it goes or the page turns
   * private. A copy that fails leaves the page as it is for the next pull.
   * @param {JournalEntry} journal
   * @param {object} entity
   * @private
   */
  async _syncImagePage(journal, entity) {
    if (!this._holdsLink(journal, entity.id)) return;
    const flagged = journal.pages.find((p) => p.type === 'image' && p.getFlag(FLAG_SCOPE, IMAGE_PAGE_FLAG));
    // An unflagged "Image" page may be the GM's own: adopt it to show the
    // picture, but never delete it.
    const existing = flagged
      ?? journal.pages.find((p) => p.type === 'image' && p.name === 'Image' && p.sort === 0);
    const src = await this._entityImageSrc(entity);
    if (src) {
      if (!existing) {
        await journal.createEmbeddedDocuments('JournalEntryPage', [{
          name: 'Image', type: 'image', src, sort: 0,
          flags: { [FLAG_SCOPE]: { [IMAGE_PAGE_FLAG]: true } },
        }], syncOptions());
      } else if (!flagged) {
        await existing.update({ src, [`flags.${FLAG_SCOPE}.${IMAGE_PAGE_FLAG}`]: true }, syncOptions());
      } else if (existing.src !== src) {
        await existing.update({ src }, syncOptions());
      }
      return;
    }
    // No src because the copy failed (a picture is wanted and allowed) keeps the page.
    const wanted = mediaId(entity.image_path) && !this._keepsPictureHome(entity);
    const kept = this._keptOf(entity, journal).includes('picture');
    // A page from before sync marked its own is ours when it shows our copy.
    const ours = flagged ?? (kept && existing && copyIdOf(existing.src) === mediaId(entity.image_path) ? existing : null);
    if (ours && !wanted) {
      await journal.deleteEmbeddedDocuments('JournalEntryPage', [ours.id], syncOptions());
      if (!kept) { await this._retireImageCopy(ours); return; }
      // Without the mark there is no note that sync wrote the file.
      const noted = !!flagged && copyIdOf(ours.src) === mediaId(entity.image_path);
      await retireOrTell(async () => !copyIdOf(ours.src) || (noted && this._retireKeptCopy(ours)), () => this._tellKept(journal, 'CopyStays'));
    }
  }

  /**
   * Blank the world copy a deleted Image page showed: world files are served
   * to anyone with the address, so the file would outlive the page's
   * privacy. A copy anything else in the world still shows is left alone;
   * retiring it would break that page, and a failure only leaves the file.
   * @param {{src: string}} gone the Image page just deleted
   * @returns {Promise<boolean>} false when our copy is still in the world
   * @private
   */
  async _retireImageCopy(gone) {
    try {
      const src = String(gone?.src || '');
      const m = new RegExp(`(?:^|/)${PICTURE_DIR_NAME}/([0-9a-f-]{36})\\.[a-z0-9]+(?:[?#].*)?$`, 'i').exec(src);
      if (!m || !this._pictures?.retire) return true;
      if (this._copyStillShown(m[1], gone)) return false;
      return !!(await this._pictures.retire(src));
    } catch (err) {
      console.warn('Chronicle: could not retire the stored picture', err);
      return false;
    }
  }

  /**
   * Whether any journal page, actor, item or scene in the world still names
   * the copy of this media id. The path is the only reference a copy has, so
   * a search of these documents is complete.
   * @param {string} id media id
   * @param {JournalEntryPage} gone page being removed, not counted
   * @returns {boolean}
   * @private
   */
  _copyStillShown(id, gone) {
    const needle = id.toLowerCase();
    const has = (v) => typeof v === 'string' && v.toLowerCase().includes(needle);
    const flagsHave = (o) => { try { return has(JSON.stringify(o?.flags ?? {})); } catch { return true; } };
    for (const j of game.journal?.contents ?? []) {
      for (const pg of j.pages ?? []) {
        if (pg === gone) continue;
        if (has(pg.src) || has(pg.text?.content) || flagsHave(pg)) return true;
      }
    }
    for (const a of game.actors?.contents ?? []) {
      if (has(a.img) || has(a.prototypeToken?.texture?.src)) return true;
      for (const it of a.items?.contents ?? []) if (has(it.img)) return true;
    }
    for (const it of game.items?.contents ?? []) if (has(it.img)) return true;
    for (const sc of game.scenes?.contents ?? []) {
      if (has(sc.background?.src) || has(sc.thumb)) return true;
    }
    return false;
  }

  /**
   * Sync the player notes page on a journal. Creates, updates, or deletes
   * the page based on whether the entity has player_notes_html.
   * @param {JournalEntry} journal
   * @param {string} playerNotesHtml
   * @private
   */
  async _syncPlayerNotesPage(journal, playerNotesHtml, entityId) {
    if (!this._holdsLink(journal, entityId)) return;
    const existingPage = journal.pages.find(
      (p) => p.getFlag(FLAG_SCOPE, 'isPlayerNotes')
    );

    if (playerNotesHtml) {
      if (existingPage) {
        // Update existing player notes page.
        await existingPage.update({ 'text.content': playerNotesHtml }, syncOptions());
      } else {
        // Create new player notes page.
        const maxSort = Math.max(0, ...journal.pages.map((p) => p.sort || 0));
        await journal.createEmbeddedDocuments('JournalEntryPage', [
          {
            name: 'Player Notes',
            type: 'text',
            text: { content: playerNotesHtml },
            sort: maxSort + 100,
            ownership: { default: CONST.DOCUMENT_OWNERSHIP_LEVELS.OBSERVER },
            flags: { [FLAG_SCOPE]: { isPlayerNotes: true } },
          },
        ], syncOptions());
      }
    } else if (existingPage) {
      // Remove player notes page if entity no longer has player notes.
      await journal.deleteEmbeddedDocuments('JournalEntryPage', [existingPage.id], syncOptions());
    }
  }

  /**
   * Handle a 409 Conflict error during entity push.
   * Applies the configured conflict resolution strategy.
   * @param {JournalEntry} journal
   * @param {string} entityId
   * @param {object} body - The PUT body that was rejected.
   * @param {number} [editedAt] - When the rejected Foundry edit was made (ms).
   * @param {{sentPages?: string[]|null, pagesBefore?: string[]}} [pages] - the
   *   pages the rejected text came from, and the ones Chronicle's text was in
   *   before: a page the GM had just added outlives Chronicle's version.
   * @returns {Promise<'chronicle'|'foundry'>} whose version was kept.
   * @private
   */
  async _handleConflict(journal, entityId, body, editedAt, { sentPages = null, pagesBefore } = {}) {
    // A kept change is settled with this one, but only once a side is in
    // place: a failure before that must leave it kept.
    const settleKept = () => this._syncManager?.dropHeld?.(`journal:${journal.id}`);
    // A part set to "From Foundry" takes nothing from Chronicle, a conflict included.
    const forced = this._syncManager?.pullGate?.('journals') === 'drop';
    const strategy = forced ? 'foundry' : getSetting('conflictResolution');
    console.warn(`Chronicle: Conflict on entity ${entityId}, strategy="${strategy}"`);
    const takeChronicles = async (entity) => {
      this._pushingOwnership.delete(journal.id);
      // Kept, it would stop Chronicle's version applying.
      settleKept();
      if (sentPages && Array.isArray(pagesBefore)) await this._recordSyncedPages(journal, pagesBefore);
      await this._onEntityUpdated(entity);
    };
    // Field names only: the history never carries the values themselves.
    const fields = Object.keys(body ?? {});
    const settled = (kept, reason) => conflictEvent({ kind: 'page', resourceId: entityId, name: journal.name, kept, reason, fields });

    switch (strategy) {
      case 'chronicle': {
        // Discard local changes, re-pull Chronicle version.
        const entity = await this._api.get(`/entities/${entityId}`);
        if (entity) {
          await takeChronicles(entity);
        }
        ui.notifications.warn(game.i18n.format('CHRONICLE.Notifications.ConflictKeptChronicle', { name: noticeText(journal.name) }));
        this._syncManager?.logActivity?.('update', `Conflict on "${journal.name}": kept the Chronicle version`, settled('chronicle', 'setting'));
        return 'chronicle';
      }
      case 'foundry': {
        // Force push without expected_updated_at.
        delete body.expected_updated_at;
        const result = await this._api.put(`/entities/${entityId}`, body);
        settleKept();
        await this._recordPush(journal, result);
        await this._hidePushedSecrets(journal, result);
        ui.notifications.warn(game.i18n.format('CHRONICLE.Notifications.ConflictKeptFoundry', { name: noticeText(journal.name) }));
        this._syncManager?.logActivity?.('update', `Conflict on "${journal.name}": kept the Foundry version`, settled('foundry', forced ? 'part' : 'setting'));
        return 'foundry';
      }
      case 'newest':
      default: {
        // Compare timestamps, keep newest. This is the rule doing what the
        // GM picked, so it is written to History rather than a toast.
        // The Foundry side's time is when the rejected edit was made. The
        // last sync time would always be older than Chronicle's change (that
        // is what a conflict means), so Chronicle would always win.
        const remote = await this._api.get(`/entities/${entityId}`);
        const localEditAt = Number.isFinite(editedAt) ? editedAt : 0;
        if (remote && localEditAt > Date.parse(remote.updated_at || '')) {
          // Local is newer — force push.
          delete body.expected_updated_at;
          const result = await this._api.put(`/entities/${entityId}`, body);
          settleKept();
          await this._recordPush(journal, result);
          await this._hidePushedSecrets(journal, result);
          this._syncManager?.logActivity?.('update', `Conflict on "${journal.name}": the Foundry version was newer and was kept`, settled('foundry', 'newer'));
          return 'foundry';
        } else if (remote) {
          // Remote is newer — re-pull.
          await takeChronicles(remote);
          this._syncManager?.logActivity?.('update', `Conflict on "${journal.name}": the Chronicle version was newer and was kept`, settled('chronicle', 'newer'));
        }
        return 'chronicle';
      }
    }
  }

  /**
   * Chronicle HTML with its pictures made showable in Foundry: shared ones
   * copied into the world's files, GM-only ones inside a secret block
   * (scripts/_inline-pictures.mjs). A picture that can't be copied, or is on
   * a page players can't open, keeps its Chronicle path; a failed copy is
   * retried on the next pull.
   * @param {string} html
   * @param {string} entityId the page the text belongs to
   * @returns {Promise<string>}
   * @private
   */
  async _withPictures(html, entityId) {
    if (!html) return html;
    const ids = copyablePictureIds(html, this.playersCanOpenPage(entityId));
    const local = ids.length && this._pictures ? await this._pictures.ensure(ids) : new Map();
    return toFoundryPictures(html, (id) => local.get(id));
  }

  /**
   * Sync entity HTML content to journal pages. Splits by headings and
   * updates existing pages or creates/removes pages as needed.
   * @param {JournalEntry} journal
   * @param {string} html - Entity entry_html content.
   * @private
   */
  async _syncPagesToJournal(journal, html, entityId) {
    const sections = this._splitByHeadings(html);
    // Pages that were never part of the Chronicle page are the GM's own:
    // pairing them with its sections would overwrite or delete them.
    const known = journal.getFlag(FLAG_SCOPE, SYNCED_PAGES_FLAG);
    const existingTextPages = this._textPages(journal)
      .filter((p) => !Array.isArray(known) || known.includes(p.id));
    // An emptied Chronicle page adds no blank page beside the GM's own.
    if (!html && !existingTextPages.length && this._textPages(journal).length) return;
    const lastSort = Math.max(0, ...journal.pages.map((p) => p.sort || 0));
    const synced = existingTextPages.slice(0, sections.length).map((p) => p.id);

    // Update existing pages and create new ones as needed.
    for (let i = 0; i < sections.length; i++) {
      const section = sections[i];

      if (i < existingTextPages.length) {
        // Update existing page.
        const page = existingTextPages[i];
        // A pull keeps what the GM revealed at the table.
        const own = this._piecesOf(journal.getFlag(FLAG_SCOPE, 'entityId'));
        const kept = carryReveals(page.text?.content, section.content, own, _sanitizeIncomingHTML);
        const updates = { 'text.content': applyReveals(kept, own, secretPlaceholderText(), _sanitizeIncomingHTML) ?? kept };
        if (page.name !== section.title) {
          updates.name = section.title;
        }
        if (!this._holdsLink(journal, entityId)) return;
        await page.update(updates, syncOptions());
      } else {
        // Create new page.
        if (!this._holdsLink(journal, entityId)) return;
        const [made] = await journal.createEmbeddedDocuments('JournalEntryPage', [
          {
            name: section.title,
            type: 'text',
            text: { content: section.content },
            sort: lastSort + (i + 1) * 100,
          },
        ], syncOptions()) ?? [];
        if (made?.id) synced.push(made.id);
      }
    }

    // Remove excess pages if entity has fewer sections than journal has pages.
    if (sections.length < existingTextPages.length) {
      const pagesToDelete = existingTextPages
        .slice(sections.length)
        .map((p) => p.id);
      // A journal from before pages were recorded, that only takes from
      // Chronicle, may hold the GM's own: they stay rather than be guessed at.
      const unsure = !Array.isArray(known) && this._pushGate() === 'drop';
      if (!unsure && pagesToDelete.length > 0 && this._holdsLink(journal, entityId)) {
        await journal.deleteEmbeddedDocuments('JournalEntryPage', pagesToDelete, syncOptions());
      }
    }
    if (this._holdsLink(journal, entityId)) await this._recordSyncedPages(journal, synced);
  }

  /**
   * Remember which pages hold the Chronicle page's text.
   * @param {JournalEntry} journal
   * @param {string[]} ids
   * @private
   */
  async _recordSyncedPages(journal, ids) {
    const known = journal.getFlag(FLAG_SCOPE, SYNCED_PAGES_FLAG);
    if (Array.isArray(known) && known.length === ids.length && known.every((id) => ids.includes(id))) return;
    await journal.update({ [`flags.${FLAG_SCOPE}.${SYNCED_PAGES_FLAG}`]: ids }, syncOptions());
  }
}
