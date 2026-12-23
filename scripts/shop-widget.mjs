/**
 * Chronicle Sync - Shop Widget
 *
 * Opens Chronicle shops in Foundry as the shop room (`shop-room-window.mjs`)
 * and keeps open rooms current from Chronicle's WebSocket events. GM only:
 * players see a shop when the GM shows it, or open it from its journal entry
 * through this client.
 */

import { getSetting } from './settings.mjs';
import { FLAG_SCOPE } from './constants.mjs';
import { isShopJournal, journalFromRow } from './_shop-journal.mjs';
import { bindContextEntry } from './context-entries.mjs';
import { outsideForPlayers } from './_shop-street-data.mjs';
import { fetchStreet } from './shop-outside.mjs';
import { ShopRoomWindow, chronicleUserFor, setShopBuyRelay } from './shop-room-window.mjs';

/**
 * ShopWidget manages the shop window UI and drag-and-drop.
 */
export class ShopWidget {
  constructor() {
    /** @type {import('./api-client.mjs').ChronicleAPI|null} */
    this._api = null;

    /** @type {Map<string, ShopRoomWindow>} Open shop rooms keyed by entity ID. */
    this._openWindows = new Map();

    /**
     * Rooms served to players who opened a shop from its journal, for shops
     * the GM has no window open on. Never rendered here.
     * @type {Map<string, ShopRoomWindow>}
     */
    this._served = new Map();
  }

  /**
   * Initialize the shop widget module.
   * @param {import('./api-client.mjs').ChronicleAPI} api
   */
  async init(api) {
    this._api = api;

    // "Open shop" on a shop's row in the journal directory.
    bindContextEntry('openShop', {
      visible: (row) => game.user.isGM && isShopJournal(journalFromRow(row), FLAG_SCOPE),
      run: async (row) => {
        const journal = journalFromRow(row);
        const entityId = journal?.getFlag(FLAG_SCOPE, 'entityId');
        if (entityId) await this.openShop(entityId, journal.name);
      },
    });

    // Players' baskets reach Chronicle through this client, for a shop the
    // GM is showing, as the Chronicle member the player is matched to.
    setShopBuyRelay((user, req) => this._relayBuy(user, req));

    console.debug('Chronicle: Shop widget initialized');
  }

  /**
   * Handle incoming WebSocket messages for shop inventory changes.
   * @param {object} msg
   */
  onMessage(msg) {
    // Refresh on entity updates.
    if (msg.type === 'entity.updated') {
      const entityId = msg.payload?.id;
      if (entityId && this._openWindows.has(entityId)) {
        this._openWindows.get(entityId).refresh();
      }
    }

    // Chronicle names the shop whose wares changed, a new listing included.
    if (msg.type === 'shop.changed') {
      this._openWindows.get(msg.resourceId)?.refresh();
      return;
    }

    // Refresh on relation changes (stock depleted after purchase).
    if (msg.type === 'relation.metadata_updated' || msg.type === 'relation.deleted') {
      for (const window of this._openWindows.values()) {
        window.refresh();
      }
    }
  }

  /**
   * Open a shop window for a Chronicle shop entity.
   * @param {string} entityId
   * @param {string} shopName
   * @param {{enter?: boolean}} [opts] - enter: walk straight into the room, as the journal's door does.
   */
  async openShop(entityId, shopName, { enter = false } = {}) {
    // Don't open duplicate windows.
    if (this._openWindows.has(entityId)) {
      const open = this._openWindows.get(entityId);
      open.bringToFront?.() ?? open.bringToTop?.();
      if (enter) open.enter();
      return;
    }

    const window = new ShopRoomWindow({
      api: this._api,
      campaignId: getSetting('campaignId'),
      shopId: entityId,
      name: shopName,
      enter,
      openShop: (id, name) => this.openShop(id, name),
      onClose: () => this._openWindows.delete(entityId),
    });

    this._openWindows.set(entityId, window);
    await window.render({ force: true });
  }

  /**
   * Answer a player's shop request, as the Chronicle member the GM matched
   * the player to. A player may use a shop the GM is showing, or one whose
   * journal entry they can see here in Foundry (Observer, but not Owner).
   * @param {User} user - The Foundry user who sent the request.
   * @param {{action: string, shopId: string, body?: object}} req - Checked request.
   */
  async _relayBuy(user, req) {
    if (req.action === 'street') return this._relayStreet();
    const win = this._openWindows.get(req.shopId);
    // A player who owns an entry could have written its shop link
    // themselves, so only an entry they can see but not edit counts.
    const journal = game.journal.find((j) => isShopJournal(j, FLAG_SCOPE)
      && j.getFlag(FLAG_SCOPE, 'entityId') === req.shopId
      && j.testUserPermission(user, 'OBSERVER') && !j.testUserPermission(user, 'OWNER'));
    const canSee = !!journal;
    if (req.action === 'open' ? !canSee : !(win?.shown || canSee)) {
      const key = req.action === 'open' ? 'NoAccess' : 'NotShown';
      return { status: req.action === 'open' ? 403 : 404, body: { message: game.i18n.localize(`CHRONICLE.ShopRoom.${key}`) } };
    }
    const chronicleUserId = chronicleUserFor(user.id);
    if (!chronicleUserId) return { status: 403, body: { message: game.i18n.localize('CHRONICLE.ShopRoom.NotMatched') } };

    const room = win || this._serve(req.shopId, journal?.name);
    if (req.action === 'open') {
      try {
        room._room = await room._fetchRoom();
      } catch (err) {
        return { status: err.status || 502, body: { message: err.serverMessage || game.i18n.localize('CHRONICLE.ShopRoom.LoadFailed') } };
      }
      const { layout, goods, image, picture } = room._room;
      const body = { campaignId: getSetting('campaignId'), name: room._name, image, layout, goods };
      if (picture) body.picture = picture;
      const outside = outsideForPlayers(room._room.outside, req.shopId);
      if (outside) body.outside = outside;
      return { status: 200, body };
    }
    return room.runAction(req.action, req.body, chronicleUserId, user.name);
  }

  /** The street as every player may see it; Chronicle leaves the rest out. */
  async _relayStreet() {
    try {
      const view = await fetchStreet(this._api, { players: true });
      return view ? { status: 200, body: view } : { status: 404, body: {} };
    } catch (err) {
      return { status: err.status || 502, body: {} };
    }
  }

  /** The unrendered room that answers players for a shop the GM hasn't opened. */
  _serve(shopId, name) {
    let room = this._served.get(shopId);
    if (!room) {
      room = new ShopRoomWindow({ api: this._api, campaignId: getSetting('campaignId'), shopId, name: name || '' });
      this._served.set(shopId, room);
    }
    return room;
  }

  /**
   * Clean up on destroy.
   */
  destroy() {
    setShopBuyRelay(null);
    for (const window of this._openWindows.values()) {
      window.close();
    }
    this._openWindows.clear();
    this._served.clear();
  }
}
