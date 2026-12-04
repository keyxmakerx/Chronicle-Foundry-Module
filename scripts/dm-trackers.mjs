/**
 * Chronicle Sync - Trackers (the DM Screen's Trackers tab)
 *
 * Every page tracker as the Director sees it, grouped by page: who sees it,
 * its value, and what that value means now. Read-only: changing a tracker
 * stays in Chronicle, one quiet link away. It refetches when Chronicle says
 * a tracker changed. GM only; nothing is copied into Foundry documents.
 */

import { getSetting } from './settings.mjs';
import { escapeHtml } from './_escape-html.mjs';
import { chroniclePageUrl } from './_hero-looks.mjs';
import { boardModel, trackerCount, trackerHtml } from './_tracker-view.mjs';
import { boardErrorFrom } from './_trackers-relay.mjs';
import { TRACKERS_CHANGED_HOOK } from './trackers-relay.mjs';

const REFETCH_DELAY_MS = 300;

const t = (key, data) => (data
  ? game.i18n.format(`CHRONICLE.Trackers.${key}`, data)
  : game.i18n.localize(`CHRONICLE.Trackers.${key}`));

export class TrackersPane {
  /** @param {() => import('./api-client.mjs').ChronicleAPI|null} getApi */
  constructor(getApi) {
    this._getApi = getApi;
    this._root = null;
    /** @type {{loading: boolean, error: string, groups: object[]|null}} */
    this._state = { loading: false, error: '', groups: null };
    this._hook = null;
    this._timer = null;
    this._seq = 0;
  }

  /** Attach to the tab's element (a fresh one after each window render). */
  mount(root) {
    this._root = root;
    this._hook ??= Hooks.on(TRACKERS_CHANGED_HOOK, () => this._soon());
    this._draw();
    this._load({ quiet: !!this._state.groups });
  }

  destroy() {
    clearTimeout(this._timer);
    if (this._hook !== null) Hooks.off(TRACKERS_CHANGED_HOOK, this._hook);
    this._hook = null;
    this._seq++;
    this._root = null;
  }

  _soon() {
    clearTimeout(this._timer);
    this._timer = setTimeout(() => this._load({ quiet: true }), REFETCH_DELAY_MS);
  }

  async _load({ quiet = false } = {}) {
    const api = this._getApi?.();
    if (!api) {
      this._state = { loading: false, error: 'off', groups: null };
      return this._draw();
    }
    const mine = ++this._seq;
    if (!quiet) {
      this._state = { ...this._state, loading: true, error: '' };
      this._draw();
    }
    let state;
    try {
      state = { loading: false, error: '', groups: boardModel(await api.get('/trackers/board'), { viewer: 'gm' }) };
    } catch (err) {
      state = { loading: false, error: boardErrorFrom(err).code, groups: null };
    }
    if (!this._root || mine !== this._seq) return;
    this._state = state;
    this._draw();
  }

  _draw() {
    const root = this._root;
    if (!root) return;
    const s = this._state;
    if (s.loading && !s.groups) {
      root.innerHTML = '<div class="cs-loading" role="status"><div class="cs-skel"></div><div class="cs-skel"></div></div>';
      return;
    }
    if (s.error) {
      const key = s.error === 'missing' ? 'Missing' : 'Failed';
      root.innerHTML = `<div class="cs-state is-error" role="alert"><i class="fa-solid fa-cloud-bolt" aria-hidden="true"></i>
        <p>${escapeHtml(t(key))}</p><button type="button" data-trk="reload">${escapeHtml(t('TryAgain'))}</button></div>`;
      root.querySelector('[data-trk="reload"]')?.addEventListener('click', () => this._load());
      return;
    }
    const groups = s.groups ?? [];
    if (!trackerCount(groups)) {
      root.innerHTML = `<p class="dms-small">${escapeHtml(t('GMEmpty'))}</p>`;
      return;
    }
    const where = { apiUrl: getSetting('apiUrl'), campaignId: getSetting('campaignId') };
    root.innerHTML = `<div class="cs-trk-list">${groups.map((g) => `<section class="cs-trk-group">`
      + `${g.pageName ? `<h4 class="cs-trk-page">${escapeHtml(g.pageName)}</h4>` : ''}`
      + g.trackers.map((m) => trackerHtml(
        m,
        { who: t(`Who.${m.who.key}`, m.who.data), change: t('ChangeInChronicle') },
        g.pageId ? (chroniclePageUrl({ ...where, entityId: g.pageId }) ?? '') : '',
      )).join('')
      + '</section>').join('')}</div>`;
  }
}
