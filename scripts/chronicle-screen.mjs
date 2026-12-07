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

const { ApplicationV2 } = foundry.applications.api;

const t = (key) => game.i18n.localize(`CHRONICLE.Screen.${key}`);

/** The sidebar tab's name: the Sidebar.TABS key, the CONFIG.ui key and ui[name]. */
export const SCREEN_TAB = 'chronicleScreen';

/** @type {ScreenWindow|null} */
let screenWindow = null;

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
    this.host.start();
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
export async function openScreenWindow() {
  const ctx = chronicle();
  if (!ctx) {
    ui.notifications.warn(game.i18n.localize('CHRONICLE.Notebook.NotSetUp'));
    return false;
  }
  if (!storedGrant(ctx) && !(await connect(ctx))) return false;
  if (screenWindow?.rendered) {
    screenWindow.bringToFront?.();
  } else {
    screenWindow = new ScreenWindow();
    await screenWindow.render({ force: true });
  }
  return true;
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
      const box = document.createElement('div');
      box.className = 'chronicle-notes-host';
      content.replaceChildren(box);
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
      if (!this.host) this.host = new FrameHost('screen', this._box);
      else if (this.host.frame) return;
      this.host.start();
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
    sidebar.Sidebar.TABS[SCREEN_TAB] = { icon: 'fa-solid fa-dice-d20', tooltip: 'CHRONICLE.Screen.TabTooltip' };
    return true;
  } catch (err) {
    // A missing tab must never stop the module loading; the window still works.
    delete CONFIG.ui[SCREEN_TAB];
    delete sidebar.Sidebar.TABS[SCREEN_TAB];
    console.warn('Chronicle Sync | The Chronicle sidebar tab could not be added', err);
    return false;
  }
}
