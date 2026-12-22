/**
 * Chronicle Sync - Cards (the Cards tab of Table tools)
 *
 * The Director's card decks: each deck's pile, Draw to look at a card first,
 * then deal it to a hero, lay it on the table, or put it back, as Chronicle's
 * own Card decks section does. Decks picked for that section come first.
 * Everything else about decks (making them, their rules, who draws) stays in
 * Chronicle, one quiet link away. GM only; it refetches when Chronicle says
 * the decks changed, and copies nothing into Foundry documents.
 */

import { getSetting } from './settings.mjs';
import { escapeHtml } from './_escape-html.mjs';
import { cardHtml, cleanScreen } from './_deck-view.mjs';
import { deckErrorFrom } from './_decks-relay.mjs';
import { DECKS_CHANGED_HOOK } from './decks-relay.mjs';

const REFETCH_DELAY_MS = 300;

const t = (key, data) => (data
  ? game.i18n.format(`CHRONICLE.Decks.${key}`, data)
  : game.i18n.localize(`CHRONICLE.Decks.${key}`));

/** Chronicle's deck workshop, or '' when the address is not a web address. */
function workshopUrl() {
  const base = String(getSetting('apiUrl') ?? '').replace(/\/+$/, '');
  const camp = String(getSetting('campaignId') ?? '');
  if (!/^https?:\/\//i.test(base) || !/^[A-Za-z0-9_-]+$/.test(camp)) return '';
  return `${base}/campaigns/${camp}/decks/workshop`;
}

export class CardsPane {
  /** @param {() => import('./api-client.mjs').ChronicleAPI|null} getApi */
  constructor(getApi) {
    this._getApi = getApi;
    this._root = null;
    /** @type {{loading: boolean, error: string, screen: object|null}} */
    this._state = { loading: false, error: '', screen: null };
    this._hook = null;
    this._timer = null;
    this._seq = 0;
    this._busy = false;
    this._onClick = (ev) => this._click(ev);
  }

  /** Attach to the tab's element (a fresh one after each window render). */
  mount(root) {
    this._root?.removeEventListener('click', this._onClick);
    this._root = root;
    root.addEventListener('click', this._onClick);
    this._hook ??= Hooks.on(DECKS_CHANGED_HOOK, () => this._soon());
    this._draw();
    this._load({ quiet: !!this._state.screen });
  }

  destroy() {
    clearTimeout(this._timer);
    this._root?.removeEventListener('click', this._onClick);
    if (this._hook !== null) Hooks.off(DECKS_CHANGED_HOOK, this._hook);
    this._hook = null;
    this._seq++;
    this._root = null;
  }

  _soon() {
    clearTimeout(this._timer);
    this._timer = setTimeout(() => this._load({ quiet: true }), REFETCH_DELAY_MS);
  }

  async _load({ quiet = false } = {}) {
    const mine = ++this._seq;
    const api = this._getApi?.();
    if (!quiet) {
      this._state = { ...this._state, loading: true, error: '' };
      this._draw();
    }
    let next;
    if (!api) next = { loading: false, error: 'off', screen: null };
    else {
      try {
        next = { loading: false, error: '', screen: cleanScreen(await api.get('/decks/screen')) };
      } catch (err) {
        if (err?.status === 404) api.dropLastErrorLogEntry?.({ path: '/decks/screen', status: 404 });
        next = { loading: false, error: deckErrorFrom(err).code, screen: null };
      }
    }
    if (!this._root || mine !== this._seq) return;
    this._state = next;
    this._draw();
  }

  async _move(btn, path, body) {
    const api = this._getApi?.();
    if (!api || this._busy) return;
    this._busy = true;
    btn.disabled = true;
    try {
      await api.post(path, body);
      this._say(btn, '');
      this._load({ quiet: true });
    } catch (err) {
      btn.disabled = false;
      const e = deckErrorFrom(err);
      this._say(btn, e.message || t('MoveFailed'));
    } finally {
      this._busy = false;
    }
  }

  _say(near, text) {
    this._root?.querySelector('.cs-deck-err')?.remove();
    if (!text) return;
    const p = document.createElement('p');
    p.className = 'cs-deck-err';
    p.setAttribute('role', 'alert');
    p.textContent = text;
    (near.closest('.cs-deck-card, .cs-deck-head') ?? near).after(p);
  }

  _click(ev) {
    const draw = ev.target.closest?.('[data-deck-draw]');
    if (draw) { this._move(draw, `/decks/${draw.dataset.deckDraw}/draw`, { count: 1 }); return; }
    const btn = ev.target.closest?.('[data-deck-move]');
    if (!btn) return;
    const { deck, copy, deckMove } = btn.dataset;
    const path = `/decks/${deck}/copies/${copy}`;
    if (deckMove === 'deal-hero') {
      const hero = this._root.querySelector(`[data-deck-hero="${CSS.escape(copy)}"]`)?.value;
      if (hero) this._move(btn, `${path}/deal`, { to: 'hand', heroId: hero });
    } else if (deckMove === 'deal-table') this._move(btn, `${path}/deal`, { to: 'table' });
    else if (deckMove === 'put-back') this._move(btn, `${path}/put-back`, {});
  }

  _draw() {
    const root = this._root;
    if (!root) return;
    const s = this._state;
    if (s.loading && !s.screen) {
      root.innerHTML = '<div class="cs-loading" role="status"><div class="cs-skel"></div><div class="cs-skel"></div></div>';
      return;
    }
    if (s.error) {
      const off = s.error === 'missing' || s.error === 'off';
      root.innerHTML = `<div class="cs-state${off ? '' : ' is-error'}" ${off ? '' : 'role="alert"'}><i class="fa-solid fa-${off ? 'layer-group' : 'cloud-bolt'}" aria-hidden="true"></i>
        <p>${escapeHtml(t(off ? 'GMOff' : 'Failed'))}</p>${off ? '' : `<button type="button" data-deck-reload>${escapeHtml(t('TryAgain'))}</button>`}</div>`;
      root.querySelector('[data-deck-reload]')?.addEventListener('click', () => this._load());
      return;
    }
    const { decks, heroes } = s.screen ?? { decks: [], heroes: [] };
    const link = workshopUrl();
    const foot = link ? `<p class="dms-small"><a class="cs-quiet" href="${escapeHtml(link)}" target="_blank" rel="noopener">${escapeHtml(t('OpenWorkshop'))}</a></p>` : '';
    if (!decks.length) {
      root.innerHTML = `<p class="dms-small">${escapeHtml(t('GMEmpty'))}</p>${foot}`;
      return;
    }
    const heroPick = (copyId) => `<select data-deck-hero="${escapeHtml(copyId)}" aria-label="${escapeHtml(t('DealTo'))}">`
      + heroes.map((h) => `<option value="${escapeHtml(h.id)}">${escapeHtml(h.name)}</option>`).join('') + '</select>';
    root.innerHTML = `<div class="cs-deck-list">${decks.map((d) => `<section class="cs-deck-sec">`
      + `<div class="cs-deck-head"><h4>${escapeHtml(d.name)}</h4><span class="cs-deck-sub">${escapeHtml(t('Pile', { n: d.pile }))}</span>`
      + `<button type="button" class="cs-deck-btn" data-deck-draw="${escapeHtml(d.id)}" ${d.pile ? '' : 'disabled'}>${escapeHtml(t('Draw'))}</button></div>`
      + (d.drawn.length ? `<div class="cs-deck-row">${d.drawn.map((c) => {
        const copy = { ...c, deckId: d.id };
        const html = cardHtml(copy, { kinds: d.kinds });
        const acts = `<div class="cs-deck-acts">${heroes.length ? `${heroPick(c.id)}<button type="button" class="cs-deck-btn" data-deck-move="deal-hero" data-deck="${escapeHtml(d.id)}" data-copy="${escapeHtml(c.id)}">${escapeHtml(t('Deal'))}</button>` : ''}`
          + `<button type="button" class="cs-deck-btn" data-deck-move="deal-table" data-deck="${escapeHtml(d.id)}" data-copy="${escapeHtml(c.id)}">${escapeHtml(t('ToTable'))}</button>`
          + `<button type="button" class="cs-deck-btn" data-deck-move="put-back" data-deck="${escapeHtml(d.id)}" data-copy="${escapeHtml(c.id)}">${escapeHtml(t('PutBack'))}</button></div>`;
        return html.replace(/<\/div>$/, `${acts}</div>`);
      }).join('')}</div>` : '')
      + '</section>').join('')}</div>${foot}`;
  }
}
