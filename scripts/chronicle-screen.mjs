/**
 * Chronicle Sync - the Chronicle screen
 *
 * Chronicle's own screen page, shown in Foundry: the GM gets Chronicle's DM
 * Screen and players get the players' screen, and Chronicle decides which
 * from the user the notes grant belongs to. Nothing is redrawn here, so the
 * Foundry screen and the site's never drift apart.
 *
 * It lives in a "Chronicle" tab of Foundry's right-hand sidebar (v13+), and
 * pops out to a window where the page fills the window edge to edge, with
 * its size and place kept per player. v12 has no sidebar tab API, so there
 * only the window is offered. The frame, grant and Allow flow are the
 * notebook's (FrameHost in player-notebook.mjs), never a second copy.
 */

import { setSetting, getSetting } from './settings.mjs';
import { chronicle, connect, FrameHost, storedGrant } from './player-notebook.mjs';
import { calendarWindowSize, windowPlace } from './_calendar-window.mjs';
import { tabsWithScreen } from './_screen-tab.mjs';

const { ApplicationV2 } = foundry.applications.api;

const t = (key) => game.i18n.localize(`CHRONICLE.Screen.${key}`);

/** The sidebar tab's name: the Sidebar.TABS key, the CONFIG.ui key and ui[name]. */
export const SCREEN_TAB = 'chronicleScreen';

/** @type {ScreenWindow|null} */
let screenWindow = null;

/**
 * A card asked for before the screen's frame existed (the tab or window is
 * still being made); the next frame to start takes it.
 * @type {{section: string, focus: string}|null}
 */
let pendingCard = null;

/** Start a screen frame, handing it any card that was asked for. */
function startHost(host) {
  host.start();
  if (pendingCard) {
    host.openSection(pendingCard.section, pendingCard.focus);
    pendingCard = null;
  }
}

/**
 * The screen in its own window. Only Foundry's slim title bar sits above the
 * page: no padding, inner border or second header.
 */
class ScreenWindow extends ApplicationV2 {
  static DEFAULT_OPTIONS = {
    id: 'chronicle-screen-window',
    classes: ['chronicle-notebook', 'chronicle-screen-window', 'cs-borderless'],
    window: { title: 'CHRONICLE.Screen.Title', icon: 'fa-solid fa-dice-d20', resizable: true },
    position: { width: 760, height: 640 },
  };

  constructor(options = {}) {
    // Chronicle's screen is laid out for a browser tab, so a first window
    // gets the calendar's large size; after that the player's own.
    const first = calendarWindowSize(window.innerWidth, window.innerHeight);
    super({ ...options, position: { ...first, ...windowPlace(getSetting('screenWindowPlace')) } });
  }

  /** @override */
  async _renderHTML() {
    return null;
  }

  /** @override Make the frame once; a re-render must not reload the page. */
  _replaceHTML(_result, content) {
    if (this.host) return;
    const box = document.createElement('div');
    box.className = 'chronicle-notes-host';
    content.replaceChildren(box);
    this.host = new FrameHost('screen', box);
    startHost(this.host);
  }

  /** @override */
  _onClose(options) {
    const { left, top, width, height } = this.position ?? {};
    setSetting('screenWindowPlace', { left, top, width, height }).catch(() => {});
    this.host?.destroy();
    this.host = null;
    super._onClose?.(options);
  }
}

/**
 * Open the screen window, connecting first if needed. Called from a click
 * or a key, which the Allow window needs. Resolves true when it is showing.
 * @returns {Promise<boolean>}
 */
export async function openScreenWindow(card = null) {
  if (!(await readyToShow())) return false;
  if (screenWindow?.rendered) {
    screenWindow.bringToFront?.();
    if (card?.section) screenWindow.host?.openSection(card.section, card.focus ?? '');
  } else {
    if (card?.section) pendingCard = { section: card.section, focus: card.focus ?? '' };
    screenWindow = new ScreenWindow();
    await screenWindow.render({ force: true });
  }
  return true;
}

/** True once this player can see the screen, connecting first if needed. */
async function readyToShow() {
  const ctx = chronicle();
  if (!ctx) {
    ui.notifications.warn(game.i18n.localize('CHRONICLE.Notebook.NotSetUp'));
    return false;
  }
  return Boolean(storedGrant(ctx) || (await connect(ctx)));
}

/**
 * Open the screen where the signed layout puts it: the Chronicle tab of the
 * right-hand sidebar, expanding the sidebar if it is folded away. Where
 * there is no such tab (v12, or the tab failed to register) the window opens
 * instead. Called from a click or a key, which the Allow window needs.
 *
 * @param {{section?: string, focus?: string}} [card] - a card to open on the
 *   screen (the Fight or Rules card), and 'search' to put the cursor in its search
 * @returns {Promise<boolean>} whether the screen is showing
 */
export async function openScreenTab(card = null) {
  const tab = globalThis.ui?.[SCREEN_TAB];
  const sidebar = globalThis.ui?.sidebar;
  if (!tab || typeof sidebar?.changeTab !== 'function') return openScreenWindow(card);
  if (!(await readyToShow())) return false;
  try {
    if (sidebar.expanded === false) sidebar.expand?.();
    if (card?.section) pendingCard = { section: card.section, focus: card.focus ?? '' };
    sidebar.changeTab(SCREEN_TAB, 'primary');
    tab._start?.();
    return true;
  } catch (err) {
    console.warn('Chronicle Sync | The Chronicle tab could not be opened; using the window', err);
    return openScreenWindow(card);
  }
}

/**
 * The sidebar tab's class, made only where Foundry has the sidebar tab base
 * class (v13+), since extending an undefined base would break loading on v12.
 */
function makeScreenTab(Base) {
  return class ChronicleScreenTab extends Base {
    static tabName = SCREEN_TAB;

    static DEFAULT_OPTIONS = {
      classes: ['chronicle-screen-tab'],
    };

    /** @override */
    async _renderHTML() {
      return null;
    }

    /** @override The frame is made once; Foundry re-renders tabs freely. */
    _replaceHTML(_result, content) {
      if (this._box) return;
      // A slim title row: whose screen this is, and a pop-out to the window.
      const head = document.createElement('header');
      head.className = 'chronicle-screen-tab-head';
      const title = document.createElement('h2');
      title.textContent = t(game.user?.isGM ? 'TabTitleGM' : 'TabTitlePlayer');
      const pop = document.createElement('button');
      pop.type = 'button';
      pop.className = 'chronicle-screen-tab-popout';
      pop.dataset.tooltip = t('PopOut');
      pop.setAttribute('aria-label', t('PopOut'));
      pop.innerHTML = '<i class="fa-solid fa-arrow-up-right-from-square" inert></i>';
      pop.addEventListener('click', () => { openScreenWindow(); });
      head.append(title, pop);
      const box = document.createElement('div');
      box.className = 'chronicle-notes-host';
      content.replaceChildren(head, box);
      this._box = box;
    }

    /** @override */
    _onRender(context, options) {
      super._onRender?.(context, options);
      if (this.active) this._start();
    }

    /** @override The page loads when the tab is first opened, not for every user at start-up. */
    _onActivate() {
      super._onActivate?.();
      this._start();
    }

    _start() {
      if (!this._box) return;
      if (this.host?.frame) {
        // Already showing: a card asked for now goes straight to it.
        if (pendingCard) {
          this.host.openSection(pendingCard.section, pendingCard.focus);
          pendingCard = null;
        }
        return;
      }
      if (!this.host) this.host = new FrameHost('screen', this._box);
      startHost(this.host);
    }

    /**
     * @override Foundry's own pop-out would put the page inside a second
     * framed box; the screen window draws it edge to edge and remembers its
     * place instead.
     */
    async renderPopout() {
      await openScreenWindow();
      return this;
    }

    /** @override */
    _onClose(options) {
      this.host?.destroy();
      this.host = null;
      this._box = null;
      super._onClose?.(options);
    }
  };
}

/**
 * Add the Chronicle tab to Foundry's sidebar. Must run at init: Foundry makes
 * ui[name] from CONFIG.ui for each Sidebar.TABS entry when it builds the UI,
 * after init. Every user gets the tab; until the world is connected it says
 * so, and until this player has pressed Allow it offers Connect.
 * @returns {boolean} whether this Foundry has a sidebar tab API
 */
export function registerScreenTab() {
  const sidebar = foundry.applications?.sidebar;
  if (!sidebar?.Sidebar?.TABS || !sidebar.AbstractSidebarTab || !globalThis.CONFIG?.ui) return false;
  try {
    CONFIG.ui[SCREEN_TAB] = makeScreenTab(sidebar.AbstractSidebarTab);
    const entry = { icon: 'fa-solid fa-book-open', tooltip: 'CHRONICLE.Screen.TabTooltip' };
    try {
      sidebar.Sidebar.TABS = tabsWithScreen(sidebar.Sidebar.TABS, SCREEN_TAB, entry);
    } catch {
      // A Foundry whose TABS can't be replaced still gets the tab, at the end.
      sidebar.Sidebar.TABS[SCREEN_TAB] = entry;
    }
    return true;
  } catch (err) {
    // A missing tab must never stop the module loading; the window still works.
    delete CONFIG.ui[SCREEN_TAB];
    delete sidebar.Sidebar.TABS[SCREEN_TAB];
    console.warn('Chronicle Sync | The Chronicle sidebar tab could not be added', err);
    return false;
  }
}
