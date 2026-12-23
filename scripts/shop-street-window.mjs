/**
 * Chronicle Sync - Shop street window
 *
 * Chronicle's street of painted shops, one street per town. Pressing a
 * building opens that shop's window. The GM's client reads the street from
 * Chronicle; a player's asks the GM's client, which answers with what every
 * player may see.
 */

import { getSetting } from './settings.mjs';
import { stateBlock } from './_state-block.mjs';
import { sanitizeStreet, MAX_STREET_CHARS } from './_shop-street-data.mjs';
import { fetchStreet, keepOnScreen, mountStreet } from './shop-outside.mjs';
import { openShopFromJournal, requestFromGM } from './shop-room-window.mjs';

const { ApplicationV2 } = foundry.applications.api;
const t = (key) => game.i18n.localize(`CHRONICLE.ShopRoom.${key}`);

let open = null;

class ShopStreetWindow extends ApplicationV2 {
  static DEFAULT_OPTIONS = {
    id: 'chronicle-shop-street',
    classes: ['chronicle-shop-street-window', 'cs-borderless'],
    window: { title: 'CHRONICLE.ShopRoom.StreetTitle', icon: 'fa-solid fa-shop', resizable: true },
    position: { width: 1040, height: 'auto' },
  };

  constructor({ api, openAsGM }) {
    super({ position: { width: Math.min(1040, Math.max(360, window.innerWidth - 60)) } });
    this._api = api;
    this._openAsGM = openAsGM;
    this._unmount = null;
  }

  async _renderHTML() {
    const el = document.createElement('div');
    el.className = 'chronicle-shop-outside';
    return el;
  }

  _replaceHTML(result, content) {
    if (this._host) return; // The widget owns its own redraws.
    content.replaceChildren(result);
    this._host = result;
  }

  async _onFirstRender(context, options) {
    await super._onFirstRender?.(context, options);
    await this.refresh();
  }

  async refresh() {
    let view = null;
    const campaignId = getSetting('campaignId') || '';
    try {
      if (game.user.isGM) {
        if (!this._api) return this._say('cloud-bolt', 'StreetFailedTitle', 'StreetFailed', true);
        view = await fetchStreet(this._api);
        if (!view) return this._say('store-slash', 'StreetOldTitle', 'StreetOld');
      } else {
        const reply = await requestFromGM('', 'street', undefined, MAX_STREET_CHARS);
        if (reply.status === 503) return this._say('door-closed', 'ClosedTitle', 'ClosedNoGM');
        view = reply.status < 400 ? sanitizeStreet(reply.body, { allowEmpty: true }) : null;
        if (!view) return this._say('cloud-bolt', 'StreetFailedTitle', 'StreetFailed', true);
      }
      if (!this._host?.isConnected) return undefined;
      this._unmount?.();
      this._unmount = await mountStreet(this._host, { campaignId, view, onShop: (id, name) => this._openShop(id, name) });
      keepOnScreen(this);
    } catch (err) {
      console.error('Chronicle: could not show the shop street', err);
      this._say('cloud-bolt', 'StreetFailedTitle', 'StreetFailed', true);
    }
    return undefined;
  }

  _openShop(id, name) {
    if (game.user.isGM) this._openAsGM(id, name);
    else openShopFromJournal(id, name);
  }

  _say(icon, title, text, error = false) {
    this._host?.replaceChildren(stateBlock(icon, t(title), t(text), error));
  }

  async close(options) {
    this._unmount?.();
    this._unmount = null;
    if (open === this) open = null;
    return super.close(options);
  }
}

/**
 * Open the street, or bring it to the front read again.
 * @param {{api: import('./api-client.mjs').ChronicleAPI|null, openAsGM: (id: string, name: string) => void}} opts
 */
export function openShopStreet({ api, openAsGM }) {
  if (open) {
    open.bringToFront?.() ?? open.bringToTop?.();
    open.refresh();
    return;
  }
  open = new ShopStreetWindow({ api, openAsGM });
  open.render({ force: true });
}
