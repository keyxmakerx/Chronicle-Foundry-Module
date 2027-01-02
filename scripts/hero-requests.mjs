/**
 * Hero picks waiting on the Director ("Ask first" in Chronicle), for Table
 * tools' Waiting tab. GM client only; nothing is written in Foundry. An
 * allowed pick reaches the hero in Chronicle and comes back by actor sync.
 * Rules in _hero-requests.mjs.
 */
import { cleanRequests, noteBody } from './_hero-requests.mjs';
import { ASKS_HOOK, codeOf, getHomebrewAsks } from './homebrew-asks.mjs';

/** A hero being made arrives as several messages, and its request after them. */
const SOON_MS = 2000;

/** @type {HeroRequests|null} */
let instance = null;

export function getHeroRequests() {
  return instance;
}

/** Everything waiting for the Director: Homebrew asks and hero picks. */
export function waitingCount() {
  return (getHomebrewAsks()?.asks.length ?? 0) + (instance?.requests.length ?? 0);
}

export class HeroRequests {
  constructor() {
    /** @type {import('./api-client.mjs').ChronicleAPI|null} */
    this._api = null;
    this.requests = [];
    /** Error code of the last read; '' when it worked or the site has no such list. */
    this.error = '';
    this._seq = 0;
    this._timer = null;
    instance = this;
  }

  /** @param {import('./api-client.mjs').ChronicleAPI} api */
  async init(api) {
    this._api = api;
  }

  async onInitialSync() {
    await this.refresh();
  }

  destroy() {
    clearTimeout(this._timer);
    if (instance === this) instance = null;
  }

  /** Chronicle has no message for a new request, but one comes with a hero made or changed. */
  async onMessage(msg) {
    if (msg?.type !== 'entity.created' && !(msg?.type === 'entity.updated' && msg.payload?.owner_user_id)) return;
    clearTimeout(this._timer);
    this._timer = setTimeout(() => this.refresh(), SOON_MS);
  }

  async refresh() {
    if (!this._api) return;
    const mine = ++this._seq;
    try {
      const requests = cleanRequests(await this._api.get('/hero-requests'));
      if (mine !== this._seq) return;
      this.requests = requests;
      this.error = '';
    } catch (err) {
      if (mine !== this._seq) return;
      const code = codeOf(err);
      // An older Chronicle, or a key that may not answer, has nothing to show here.
      this.error = code === 'missing' || code === 'off' ? '' : code;
      if (!this.error) this.requests = [];
    }
    Hooks.callAll(ASKS_HOOK);
  }

  /**
   * @param {string} id
   * @param {boolean} allow - false asks for another pick, with the note
   * @param {string} [note]
   * @returns {Promise<{ok: true, heroUpdated?: boolean}|{ok: false, code: string}>}
   */
  async answer(id, allow, note = '') {
    if (!this._api) return { ok: false, code: 'unreachable' };
    let out;
    try {
      out = await this._api.post(`/hero-requests/${encodeURIComponent(id)}/${allow ? 'allow' : 'suggest'}`, allow ? {} : noteBody(note));
    } catch (err) {
      const code = codeOf(err);
      if (code === 'answered' || code === 'missing') await this.refresh();
      return { ok: false, code };
    }
    this._seq++;
    this.requests = this.requests.filter((r) => r.id !== id);
    Hooks.callAll(ASKS_HOOK);
    return { ok: true, heroUpdated: out?.heroUpdated === true };
  }
}
