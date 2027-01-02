/**
 * Chronicle Sync - Satchel
 *
 * The player's own things in one window: the notebook (Chronicle's Journal
 * in a frame), the quest board, their character's stash, the letters their
 * hero holds, their hero's crafting, the cut scenes they may watch again and
 * the trackers they may see. Each tab is the module's existing window drawn inside the
 * Satchel rather than a copy of it, so the board's live refresh, the stash's
 * moves and the notebook's Connect step all keep working unchanged. Tabs
 * load the first time they are shown; Crafting, Cut scenes and Trackers
 * reload each time, so the spoils tray, the watch-again list and the
 * trackers are never stale. Every user gets one; the GM's Stash tab points
 * at Table tools, the GM's Crafting tab shows the hero whose sheet
 * button opened it, and the Trackers and Cards tabs are for players (the GM
 * has them in Table tools).
 */

import { FLAG_SCOPE } from './constants.mjs';
import { stateBlock } from './_state-block.mjs';
import { FrameHost } from './player-notebook.mjs';
import { QuestBoardWindow, QuestSheetWindow } from './quest-board.mjs';
import { StashesWindow } from './stash-window.mjs';
import { canOpenStashes, stashesAvailable } from './stash-client.mjs';
import { satchelTab, SATCHEL_TABS, showCutscenesTab, showTrackersTab, stashActor } from './_satchel.mjs';
import { craftingAvailable } from './crafting-relay.mjs';
import { mountCraftingTab } from './crafting-tab.mjs';
import { mountCutscenesTab } from './cutscene-tab.mjs';
import { mountTrackersTab } from './trackers-tab.mjs';
import { mountCardsTab } from './cards-tab.mjs';
import { LETTERS_HOOK, mountLettersTab, myLetters } from './letters.mjs';
import { CHANGED_HOOK, cutscenesAvailable, rememberedShowings } from './cutscenes.mjs';

const { ApplicationV2 } = foundry.applications.api;

const t = (key, data) => (data
  ? game.i18n.format(`CHRONICLE.Satchel.${key}`, data)
  : game.i18n.localize(`CHRONICLE.Satchel.${key}`));

/**
 * A window class drawn into an element of the Satchel instead of its own
 * frame: no title bar, no position of its own, and its element goes into
 * `pane`. Its actions, renders and closing are its own as before.
 */
function hosted(Base) {
  return class extends Base {
    static DEFAULT_OPTIONS = { window: { frame: false, positioned: false } };

    /** @type {HTMLElement|null} where this window draws */
    pane = null;

    /** @type {SatchelWindow|null} */
    satchel = null;

    /** @override */
    _insertElement(element) {
      this.pane?.replaceChildren(element);
    }
  };
}

/** Make a hosted window that draws into `pane`. */
function inPane(HostedClass, args, pane, satchelWin) {
  const win = new HostedClass(...args);
  win.pane = pane;
  win.satchel = satchelWin;
  return win;
}

const HostedBoard = class extends hosted(QuestBoardWindow) {
  /** @override A notice opens in the Satchel, with a way back to the board. */
  openQuest(id) {
    this.satchel?.showQuest(id);
  }
};
const HostedQuests = hosted(QuestBoardWindow);
const HostedSheet = hosted(QuestSheetWindow);
const HostedStash = hosted(StashesWindow);

/** The notice board drawn into `pane`, for the one screen; a notice opens in its own window. */
export function mountQuestBoard(pane) {
  const win = inPane(HostedQuests, [{ id: 'chronicle-screen-quests' }], pane, null);
  win.render({ force: true }).catch((err) => console.warn('Chronicle: the notice board could not be drawn', err));
  return { destroy: () => { win.close({ animate: false }).catch(() => {}); } };
}

/** The last tab shown, so reopening the Satchel lands where the player left. */
let lastTab = 'notebook';

/** @type {SatchelWindow|null} */
let satchel = null;

class SatchelWindow extends ApplicationV2 {
  static DEFAULT_OPTIONS = {
    id: 'chronicle-satchel',
    classes: ['chronicle-satchel'],
    window: { title: 'CHRONICLE.Satchel.Title', icon: 'fa-solid fa-briefcase', resizable: true },
    // The notebook is a whole Chronicle page; smaller cuts it off.
    position: { width: 920, height: 760 },
  };

  constructor(options = {}) {
    super(options);
    this.tab = lastTab;
    /** @type {Record<string, HTMLElement>} */
    this._panes = {};
    this._notebook = null;
    this._board = null;
    this._sheet = null;
    this._stash = null;
    this._crafting = null;
    /** @type {Actor|null} the hero a sheet's Crafting button asked for */
    this.craftActor = null;
    this._craftSeq = 0;
    this._gmHook = null;
    this._cutscenes = null;
    this._trackers = null;
    this._cards = null;
    this._scenesHook = null;
    this._letters = null;
    this._lettersHook = null;
  }

  /** @override */
  async _renderHTML() {
    return null;
  }

  /** @override Build the tabs once; a re-render must not reload the frame. */
  _replaceHTML(_result, content) {
    if (this._root) return;
    const root = document.createElement('div');
    root.className = 'cs-satchel';
    const bar = document.createElement('div');
    bar.className = 'cs-seg cs-satchel-tabs';
    bar.setAttribute('role', 'tablist');
    bar.setAttribute('aria-label', t('Title'));
    root.append(bar);
    for (const tab of SATCHEL_TABS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.setAttribute('role', 'tab');
      btn.id = `${this.id}-tab-${tab}`;
      btn.dataset.satchelTab = tab;
      btn.textContent = t(`Tab.${tab}`);
      btn.addEventListener('click', () => this.show(tab));
      bar.append(btn);
      const pane = document.createElement('div');
      pane.className = `cs-satchel-pane cs-satchel-${tab}`;
      pane.setAttribute('role', 'tabpanel');
      pane.setAttribute('aria-labelledby', btn.id);
      pane.hidden = true;
      root.append(pane);
      this._panes[tab] = pane;
    }
    content.replaceChildren(root);
    this._root = root;
    // The Cut scenes tab appears once Chronicle has them on or a scene arrives.
    this._scenesHook = Hooks.on(CHANGED_HOOK, () => this._offerCutscenes());
    this._offerCutscenes();
    // The Letters tab is there while there is a letter to keep in it.
    this._lettersHook = Hooks.on(LETTERS_HOOK, () => this._offerLetters());
    this._offerLetters();
    // The GM's trackers are in Table tools; the tab is for players.
    const trackers = this._root.querySelector('[data-satchel-tab="trackers"]');
    if (trackers) trackers.hidden = !showTrackersTab(game.user);
    // Cards come the same way: the GM's are in Table tools.
    const cards = this._root.querySelector('[data-satchel-tab="cards"]');
    if (cards) cards.hidden = !showTrackersTab(game.user);
    this.show(this.tab);
  }

  _offerCutscenes() {
    const btn = this._root?.querySelector('[data-satchel-tab="cutscenes"]');
    if (btn) btn.hidden = !showCutscenesTab({ available: cutscenesAvailable(), remembered: rememberedShowings().length });
  }

  _offerLetters() {
    const btn = this._root?.querySelector('[data-satchel-tab="letters"]');
    if (btn) btn.hidden = !myLetters().length && this.tab !== 'letters';
  }

  _closeLetters() {
    this._letters?.destroy();
    this._letters = null;
  }

  /** Show one tab, loading it the first time. */
  show(tab, { noteId = '' } = {}) {
    this.tab = satchelTab(tab);
    if (!this._root) { lastTab = this.tab; return; }
    if (this._root.querySelector(`[data-satchel-tab="${this.tab}"]`)?.hidden) this.tab = 'notebook';
    lastTab = this.tab;
    for (const btn of this._root.querySelectorAll('[data-satchel-tab]')) {
      const on = btn.dataset.satchelTab === this.tab;
      btn.classList.toggle('active', on);
      btn.setAttribute('aria-selected', String(on));
      btn.tabIndex = on ? 0 : -1;
    }
    for (const [name, pane] of Object.entries(this._panes)) pane.hidden = name !== this.tab;
    if (this.tab === 'notebook') this._showNotebook(noteId);
    else if (this.tab === 'quests' && !this._board && !this._sheet) this._showBoard();
    else if (this.tab === 'stash' && !this._stash) this._showStash();
    else if (this.tab === 'letters') {
      this._closeLetters();
      this._letters = mountLettersTab(this._panes.letters);
    } else if (this.tab === 'crafting') this._showCrafting();
    else if (this.tab === 'cutscenes') this._showCutscenes();
    else if (this.tab === 'trackers') this._showTrackers();
    else if (this.tab === 'cards') this._showCards();
  }

  _showNotebook(noteId) {
    if (!this._notebook) {
      const box = document.createElement('div');
      box.className = 'chronicle-notes-host';
      this._panes.notebook.replaceChildren(box);
      this._notebook = new FrameHost('journal', box);
      this._notebook.start();
    }
    if (noteId) this._notebook.openNote(noteId);
  }

  _showBoard() {
    this._closeSheet();
    this._board = inPane(HostedBoard, [{ id: `${this.id}-board` }], this._panes.quests, this);
    this._board.render({ force: true });
  }

  /** Open one quest in place of the board, with a Back button above it. */
  showQuest(questId) {
    const pane = this._panes.quests;
    this._board?.close();
    this._board = null;
    this._closeSheet();
    const back = document.createElement('button');
    back.type = 'button';
    back.className = 'cs-satchel-back';
    back.textContent = t('BackToBoard');
    back.addEventListener('click', () => this._showBoard());
    const holder = document.createElement('div');
    pane.replaceChildren(back, holder);
    this._sheet = inPane(HostedSheet, [questId, { id: `${this.id}-quest` }], holder, this);
    this._sheet.render({ force: true });
    this.show('quests');
  }

  _closeSheet() {
    this._sheet?.close();
    this._sheet = null;
  }

  async _showStash() {
    const pane = this._panes.stash;
    const message = (icon, key) => pane.replaceChildren(stateBlock(icon, t(`${key}Title`), t(key)));
    if (game.user.isGM) return message('box-open', 'StashGM');
    if (!stashesAvailable()) return message('box-open', 'StashOff');
    const actor = stashActor(game.user, game.actors?.contents ?? [], {
      linked: (a) => !!a.getFlag(FLAG_SCOPE, 'entityId'),
      allowed: canOpenStashes,
    });
    if (!actor) return message('user', 'StashNoCharacter');
    this._stash = inPane(HostedStash, [actor, { id: `${this.id}-stash` }], pane, this);
    await this._stash.render({ force: true });
    this._stash.load();
  }

  async _showCrafting() {
    const pane = this._panes.crafting;
    const seq = ++this._craftSeq;
    this._closeCrafting();
    const message = (icon, key) => pane.replaceChildren(stateBlock(icon, t(`${key}Title`), t(key)));
    if (!craftingAvailable()) return message('flask', 'CraftingOff');
    const actor = this.craftActor ?? (game.user.isGM ? null : stashActor(game.user, game.actors?.contents ?? [], {
      linked: (a) => !!a.getFlag(FLAG_SCOPE, 'entityId'),
      allowed: (a) => a.testUserPermission(game.user, 'OWNER'),
    }));
    if (!actor) return game.user.isGM ? message('flask', 'CraftingGM') : message('user', 'CraftingNoCharacter');
    if (!game.user.isGM && !game.users.activeGM) {
      message('hourglass-half', 'CraftingNoGM');
      // Opens by itself once a GM connects.
      this._gmHook ??= Hooks.on('userConnected', (user, connected) => {
        if (connected && user?.isGM && this.tab === 'crafting') this._showCrafting();
      });
      return;
    }
    try {
      const tab = await mountCraftingTab(pane, actor.getFlag(FLAG_SCOPE, 'entityId'));
      // Another show or a close came first; this one is no longer wanted.
      if (seq !== this._craftSeq || !this._root) return tab.destroy();
      this._crafting = tab;
    } catch (err) {
      console.warn('Chronicle: the Crafting tab could not load', err);
      if (seq === this._craftSeq) pane.replaceChildren(stateBlock('triangle-exclamation', t('CraftingFailedTitle'), t('CraftingFailed'), true));
    }
  }

  _showCutscenes() {
    this._closeCutscenes();
    this._offerCutscenes();
    this._cutscenes = mountCutscenesTab(this._panes.cutscenes);
  }

  _closeCutscenes() {
    this._cutscenes?.destroy();
    this._cutscenes = null;
  }

  _showTrackers() {
    this._closeTrackers();
    this._trackers = mountTrackersTab(this._panes.trackers);
  }

  _closeTrackers() {
    this._trackers?.destroy();
    this._trackers = null;
  }

  _showCards() {
    this._closeCards();
    this._cards = mountCardsTab(this._panes.cards);
  }

  _closeCards() {
    this._cards?.destroy();
    this._cards = null;
  }

  _closeCrafting() {
    this._crafting?.destroy();
    this._crafting = null;
    if (this._gmHook !== null) {
      Hooks.off('userConnected', this._gmHook);
      this._gmHook = null;
    }
  }

  /** @override */
  _onClose(options) {
    this._craftSeq++;
    this._closeCrafting();
    this._closeCutscenes();
    this._closeTrackers();
    this._closeLetters();
    if (this._lettersHook !== null) Hooks.off(LETTERS_HOOK, this._lettersHook);
    this._lettersHook = null;
    this._closeCards();
    if (this._scenesHook !== null) Hooks.off(CHANGED_HOOK, this._scenesHook);
    this._scenesHook = null;
    this._notebook?.destroy();
    this._notebook = null;
    for (const child of [this._board, this._sheet, this._stash]) child?.close();
    this._board = null;
    this._sheet = null;
    this._stash = null;
    this._root = null;
    if (satchel === this) satchel = null;
    super._onClose?.(options);
  }
}

/** One Satchel tab drawn by itself in another window, with no tabs and no frame of its own. */
class SatchelPart extends SatchelWindow {
  constructor(tab, pane, actor) {
    super({ id: `chronicle-satchel-part-${tab}` });
    this.tab = tab;
    // A hero Chronicle does not know has no projects; the Satchel then finds one it does.
    this.craftActor = actor?.getFlag?.(FLAG_SCOPE, 'entityId') ? actor : null;
    this._root = pane;
    this._panes = { [tab]: pane };
  }

  /** @override The only tab is this one, and the Satchel's own last tab is left alone. */
  show() {
    if (this.tab === 'notebook') this._showNotebook('');
    else if (this.tab === 'quests' && !this._board && !this._sheet) this._showBoard();
    else if (this.tab === 'stash') this._showStash();
    else if (this.tab === 'crafting') this._showCrafting();
    else if (this.tab === 'cutscenes') this._showCutscenes();
    else if (this.tab === 'trackers') this._showTrackers();
    else if (this.tab === 'letters') this._letters ??= mountLettersTab(this._panes.letters);
  }
}

/**
 * Draw one Satchel tab into an element of another window.
 * @param {string} tab - notebook, quests, stash, letters, crafting, cutscenes or trackers
 * @param {HTMLElement} el
 * @param {{actor?: Actor|null}} [opts] - the hero whose crafting to show
 * @returns {{destroy: () => void}}
 */
export function mountSatchelTab(tab, el, { actor = null } = {}) {
  const pane = document.createElement('div');
  pane.className = `cs-satchel cs-satchel-pane cs-satchel-${tab}`;
  el.append(pane);
  const part = new SatchelPart(tab, pane, actor);
  part.show();
  return { destroy: () => { part._onClose({}); pane.remove(); } };
}

/**
 * Open the Satchel, or bring it forward, on a tab.
 * @param {string} [tab] - notebook, quests, stash, letters, crafting, cutscenes, trackers or cards; the last one shown when left out
 * @param {{noteId?: string, actor?: Actor}} [opts] - a note to show in the
 *   notebook; the hero whose crafting to show (a sheet's Crafting button)
 */
export async function openSatchel(tab, { noteId = '', actor = null } = {}) {
  if (satchel?.rendered) {
    if (actor) satchel.craftActor = actor;
    satchel.bringToFront?.();
    satchel.show(tab ?? satchel.tab, { noteId });
    return satchel;
  }
  if (tab) lastTab = satchelTab(tab);
  satchel = new SatchelWindow();
  if (actor) satchel.craftActor = actor;
  await satchel.render({ force: true });
  if (noteId) satchel.show('notebook', { noteId });
  return satchel;
}
