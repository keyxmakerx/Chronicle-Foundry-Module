/**
 * Chronicle Sync - The Director's cards, on the one screen
 *
 * The same form as Chronicle's Card decks section: pick a deck, who draws and
 * which card, and one button does it. Above it the cards only the Director
 * sees, below it every card that is out, to turn over for everyone or take
 * back. The older Table tools keeps its own plainer pane (dm-cards.mjs). Chronicle
 * decides every move; nothing is kept in a Foundry document.
 */

import { FLAG_SCOPE } from './constants.mjs';
import { escapeHtml as esc } from './_escape-html.mjs';
import { calls, cleanBoard, cleanChooser, settle, ways, wording } from './_cards-director.mjs';
import { deckErrorFrom } from './_decks-relay.mjs';
import { DECKS_CHANGED_HOOK } from './decks-relay.mjs';
import { ensureCards } from './card-hand.mjs';
import { getSetting } from './settings.mjs';

const REFETCH_DELAY_MS = 300;
const t = (key, data) => (data ? game.i18n.format(`CHRONICLE.Decks.Dir.${key}`, data) : game.i18n.localize(`CHRONICLE.Decks.Dir.${key}`));
const td = (key) => game.i18n.localize(`CHRONICLE.Decks.${key}`);

/** Chronicle's deck workshop, or '' when the address is not a web address. */
export function workshopUrl() {
  const base = String(getSetting('apiUrl') ?? '').replace(/\/+$/, '');
  const camp = String(getSetting('campaignId') ?? '');
  if (!/^https?:\/\//i.test(base) || !/^[A-Za-z0-9_-]+$/.test(camp)) return '';
  return `${base}/campaigns/${camp}/decks/workshop`;
}

/** The picture of the hero's actor here, or ''. */
function heroPicture(heroId) {
  return game.actors?.find?.((a) => a.getFlag(FLAG_SCOPE, 'entityId') === heroId)?.img ?? '';
}

export class DirectorCards {
  /** @param {() => import('./api-client.mjs').ChronicleAPI|null} getApi */
  constructor(getApi) {
    this._getApi = getApi;
    this._pick = { deck: '', who: 'me', how: 'any', card: '', cardName: '' };
    this._board = null;
    this._deckCards = new Map();
    this._sel = '';
    this._held = '';
    this._sure = false;
    this._news = '';
    this._error = '';
    this._off = '';
    this._busy = false;
    this._seq = 0;
    this._markup = null;
    this._root = null;
    this._onClick = (ev) => this._click(ev);
    this._onKey = (ev) => this._key(ev);
  }

  mount(root) {
    this._root = root;
    root.classList.add('cs-dc');
    root.addEventListener('click', this._onClick);
    root.addEventListener('keydown', this._onKey);
    this._hook = Hooks.on(DECKS_CHANGED_HOOK, () => {
      clearTimeout(this._timer);
      this._timer = setTimeout(() => this._load(), REFETCH_DELAY_MS);
    });
    root.innerHTML = '<div class="cs-loading" role="status"><div class="cs-skel"></div><div class="cs-skel"></div></div>';
    this._load();
  }

  destroy() {
    clearTimeout(this._timer);
    this._seq++;
    if (this._hook !== undefined) Hooks.off(DECKS_CHANGED_HOOK, this._hook);
    this._hook = undefined;
    this._root?.removeEventListener('click', this._onClick);
    this._root?.removeEventListener('keydown', this._onKey);
    this._root = null;
  }

  // ---- Reading ----

  async _load() {
    const mine = ++this._seq;
    const api = this._getApi?.();
    let board = null;
    let off = '';
    if (!api) off = 'GMOff';
    else {
      try {
        this._markup ??= await ensureCards();
        board = cleanBoard(await api.get('/decks/screen'));
      } catch (err) {
        if (err?.status === 404) api.dropLastErrorLogEntry?.({ path: '/decks/screen', status: 404 });
        off = err?.status === 404 ? 'GMOff' : 'Failed';
      }
    }
    if (!this._root || mine !== this._seq) return;
    // A failed re-read keeps what is on screen; a deck switched off does not.
    if (board || off === 'GMOff' || !this._board) { this._board = board; this._off = off; }
    this._deckCards.clear();
    this._draw();
  }

  async _openDeck(deckId) {
    if (this._deckCards.has(deckId)) return;
    this._deckCards.set(deckId, null);
    try {
      this._deckCards.set(deckId, cleanChooser(await this._getApi().get(`/decks/${deckId}/chooser`)));
    } catch (err) {
      this._deckCards.delete(deckId);
      this._pick = { ...this._pick, how: 'any', card: '', cardName: '' };
      this._error = this._words(err);
    }
    if (this._root) this._draw();
  }

  // ---- Moving ----

  _words(err) { return deckErrorFrom(err).message || td('MoveFailed'); }

  /** One move at a time: `fn` does it and answers what to say, then the decks are read again. */
  async _run(fn) {
    const api = this._getApi?.();
    if (!api || this._busy) return;
    this._busy = true;
    this._sure = false;
    this._news = '';
    this._error = '';
    this._draw();
    try {
      this._news = (await fn(api)) || '';
    } catch (err) {
      this._error = err.__words ?? this._words(err);
    }
    this._busy = false;
    if (this._root) await this._load();
  }

  _go(asking) {
    const pick = this._pick;
    const steps = calls(this._board, pick, asking);
    this._run(async (api) => {
      const reached = [];
      const names = () => new Intl.ListFormat(game.i18n.lang).format(reached);
      const said = () => (asking ? t('Asked', { names: names() }) : t('Given', { names: names() }));
      try {
        for (const s of steps) {
          const got = await api.post(s.path, s.body);
          const copy = got?.copyIds?.[0] ?? '';
          if (s.deal) await api.post(`/decks/${pick.deck}/copies/${encodeURIComponent(copy)}/deal`, { to: 'hand', heroId: s.deal });
          if (!s.hero) this._sel = copy;
          else reached.push(s.hero);
        }
      } catch (err) {
        // Say who was reached before it stopped, so nobody is asked twice.
        if (reached.length) err.__words = `${said()} ${this._words(err)}`;
        throw err;
      }
      this._pick = { ...pick, how: 'any', card: '', cardName: '' };
      return reached.length ? said() : '';
    });
  }

  _copy(card, verb, body, news) {
    this._run(async (api) => {
      await api.post(`/decks/${card.deckId}/copies/${card.id}/${verb}`, body ?? {});
      return news;
    });
  }

  _outCard(id) { return this._board.out.flatMap((o) => o.cards).find((c) => c.id === id); }

  // ---- Pressing ----

  _click(ev) {
    const b = ev.target.closest?.('[data-dc]');
    if (!b || b.disabled || !this._root?.contains(b)) return;
    if (b.dataset.dc === 'retry') { this._load(); return; }
    if (!this._board || this._busy) return;
    const v = b.dataset.v ?? '';
    const held = this._board.held.find((c) => c.id === this._sel);
    const everyone = (c) => t('EveryoneSees', { card: c.face.name });
    this._error = '';
    this._news = '';
    switch (b.dataset.dc) {
      case 'deck': this._pick = { ...this._pick, deck: v, card: '', cardName: '' }; this._sure = false; break;
      case 'who': this._pick = { ...this._pick, who: v }; break;
      case 'how': this._pick = { ...this._pick, how: v, card: '', cardName: '' }; break;
      case 'card': this._pick = { ...this._pick, card: v, cardName: b.dataset.name }; break;
      case 'go': this._go(this._pick.who !== 'me' && !!wording(this._board, this._pick).ask); return;
      case 'give': this._go(false); return;
      case 'held': this._sel = v; break;
      case 'deal': if (held) this._copy(held, 'deal', { to: 'hand', heroId: v }, t('HasNow', { hero: b.dataset.name, card: held.face.name })); return;
      case 'show': if (held) this._copy(held, 'deal', { to: 'table' }, everyone(held)); return;
      case 'back': if (held) this._copy(held, 'put-back', {}, t('BackInDeck', { card: held.face.name })); return;
      case 'out': this._held = this._held === v ? '' : v; break;
      case 'reveal': { const c = this._outCard(v); if (c) this._copy(c, 'reveal', {}, everyone(c)); return; }
      case 'take': { const c = this._outCard(v); if (c) this._copy(c, 'take-back', {}, t('BackInDeck', { card: c.face.name })); return; }
      case 'revealall': this._revealAll(); return;
      case 'unask': this._run(async (api) => { await api.delete(`/decks/${b.dataset.deck}/ask/${v}`); return ''; }); return;
      case 'gather': this._sure = !this._sure; break;
      case 'room': this._run(async (api) => { await api.put('/decks/room', { sameRoom: !this._board.sameRoom }); return ''; }); return;
      case 'gathergo': this._gather(); return;
      default: return;
    }
    this._draw();
  }

  _gather() {
    const d = this._board.decks.find((x) => x.id === this._pick.deck);
    if (d) this._run(async (api) => { await api.post(`/decks/${d.id}/gather`, {}); return t('Whole', { deck: d.name }); });
  }

  _revealAll() {
    const hidden = this._board.out.flatMap((o) => o.cards).filter((c) => c.canReveal);
    this._run(async (api) => {
      const got = await Promise.allSettled(hidden.map((c) => api.post(`/decks/${c.deckId}/copies/${c.id}/reveal`, {})));
      const bad = got.find((r) => r.status === 'rejected');
      if (bad) throw bad.reason;
      return t('TurnedOver', { n: hidden.length });
    });
  }

  _key(ev) {
    const g = ev.target.closest?.('[role="radiogroup"]');
    const d = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[ev.key];
    if (!g || !d) return;
    const all = [...g.querySelectorAll('[role="radio"]:not(:disabled)')];
    const i = all.indexOf(ev.target);
    if (i < 0) return;
    ev.preventDefault();
    // Foundry pans the map with the arrow keys.
    ev.stopPropagation();
    all[(i + d + all.length) % all.length].click();
  }

  // ---- Drawing ----

  _draw() {
    const root = this._root;
    if (!root) return;
    if (!this._board) {
      root.innerHTML = `<p class="cs-dc-dim">${esc(td(this._off || 'Failed'))}</p>${this._off === 'Failed' ? `<button type="button" class="cs-dc-word" data-dc="retry">${esc(td('TryAgain'))}</button>` : ''}`;
      return;
    }
    if (!this._board.decks.length) { root.innerHTML = `<p class="cs-dc-dim">${esc(td('GMEmpty'))}</p>${this._workshopHtml()}`; return; }
    this._pick = settle(this._board, this._pick);
    if (this._pick.how === 'one') this._openDeck(this._pick.deck);
    const a = document.activeElement;
    const key = root.contains(a) && a.dataset.dc ? [a.dataset.dc, a.dataset.v ?? ''] : null;
    const top = root.querySelector('.cs-dc-grid')?.scrollTop ?? 0;
    root.innerHTML = this._decksHtml() + this._heldHtml() + this._formHtml() + this._outHtml() + this._workshopHtml();
    root.toggleAttribute('data-busy', this._busy);
    const grid = root.querySelector('.cs-dc-grid');
    if (grid) grid.scrollTop = top;
    if (key) {
      const same = [...root.querySelectorAll(`[data-dc="${key[0]}"]`)].find((n) => (n.dataset.v ?? '') === key[1] && !n.disabled);
      (same ?? root.querySelector('[data-dc="go"]'))?.focus({ preventScroll: true });
    }
  }

  /** Making decks and their rules stays in Chronicle, one link away. */
  _workshopHtml() {
    const link = workshopUrl();
    return link ? `<p class="cs-dc-dim"><a href="${esc(link)}" target="_blank" rel="noopener">${esc(td('OpenWorkshop'))}</a></p>` : '';
  }

  _card(deckId, face, size = 'hand') {
    const d = this._board.decks.find((x) => x.id === deckId);
    return this._markup.card(d?.look ?? null, face ? { up: true, face } : { up: false }, { size, deckName: d?.name ?? '' });
  }

  _face(hero) {
    const img = heroPicture(hero.id);
    return `<span class="cs-dc-face" aria-hidden="true">${img ? `<img src="${esc(img)}" alt="">` : esc([...(hero.name || '?')][0])}</span>`;
  }

  _who(hero, act, on) {
    const radio = act === 'who' ? ` role="radio" aria-checked="${on}" tabindex="${on ? 0 : -1}"` : ` aria-label="${esc(t('GiveTo', { hero: hero.name }))}"`;
    return `<button type="button" class="cs-dc-who" data-dc="${act}" data-v="${esc(hero.id)}" data-name="${esc(hero.name)}"${radio}>`
      + `${hero.icon ? `<span class="cs-dc-face" aria-hidden="true"><i class="fa-solid ${hero.icon}"></i></span>` : this._face(hero)}<span>${esc(hero.name)}</span></button>`;
  }

  _decksHtml() {
    const { deck } = this._pick;
    const out = this._board.out.some((o) => o.cards.some((c) => c.deckId === deck)) || this._board.held.some((c) => c.deckId === deck) || this._board.asks.some((a) => a.deckId === deck);
    return `<div class="cs-dc-decks" role="group" aria-label="${esc(t('Deck'))}">${this._board.decks.map((d) => `<button type="button" class="cs-dc-deck" data-dc="deck" data-v="${esc(d.id)}" aria-pressed="${d.id === deck}">`
      + `<span class="cs-dc-back" aria-hidden="true">${this._card(d.id, null)}</span><span><b>${esc(d.name)}</b><small>${esc(t('Left', { n: d.pile }))}</small></span></button>`).join('')}</div>`
      + `<div class="cs-dc-words"><button type="button" class="cs-dc-word" data-dc="gather" aria-expanded="${this._sure}" ${out ? '' : 'disabled'}>${esc(t('Gather'))}</button></div>`
      + (this._sure ? `<div class="cs-dc-sure"><p>${esc(t('GatherSure'))}</p><button type="button" class="cs-dc-go" data-dc="gathergo">${esc(t('GatherYes'))}</button>`
        + `<button type="button" class="cs-dc-word" data-dc="gather">${esc(t('GatherNo'))}</button></div>` : '')
      + (this._board.peeks ? `<div class="cs-dc-words"><button type="button" class="cs-dc-room" role="switch" data-dc="room" aria-checked="${this._board.sameRoom}"><i class="fa-regular ${this._board.sameRoom ? 'fa-square-check' : 'fa-square'}" aria-hidden="true"></i> ${esc(t('SameRoom'))}</button>`
        + `<small>${esc(t(this._board.sameRoom ? 'SameRoomOn' : 'SameRoomOff'))}</small></div>` : '')
      + `<p class="cs-dc-news" role="status">${esc(this._news)}</p>${this._error ? `<p class="cs-dc-err" role="alert">${esc(this._error)}</p>` : ''}`;
  }

  _heldHtml() {
    const { held, heroes } = this._board;
    if (!held.length) return '';
    if (!held.some((c) => c.id === this._sel)) this._sel = held.at(-1).id;
    const on = held.find((c) => c.id === this._sel);
    return `<section class="cs-dc-sec"><h4>${esc(t('WithYou'))}</h4><div class="cs-dc-held"><div class="cs-dc-row">${held.map((c) => `<button type="button" class="cs-dc-mine" data-dc="held" data-v="${esc(c.id)}" aria-pressed="${c === on}" aria-label="${esc(c.face.name)}">${this._card(c.deckId, c.face)}</button>`).join('')}</div>`
      + `<div class="cs-dc-text"><b>${esc(on.face.name)}</b>${on.face.words ? `<p>${esc(on.face.words)}</p>` : ''}</div></div>`
      + (heroes.length ? `<div class="cs-dc-line"><span class="cs-dc-lab">${esc(t('GiveLabel'))}</span><span class="cs-dc-faces">${heroes.map((h) => this._who(h, 'deal')).join('')}</span></div>` : '')
      + `<div class="cs-dc-words"><button type="button" class="cs-dc-word" data-dc="show">${esc(t('ShowAll'))}</button><button type="button" class="cs-dc-word" data-dc="back">${esc(t('PutBack'))}</button></div></section>`;
  }

  _formHtml() {
    const pick = this._pick;
    const w = wording(this._board, pick);
    const people = [{ id: 'me', name: t('Me'), icon: 'fa-user' }, ...this._board.heroes, ...(this._board.heroes.length > 1 ? [{ id: 'all', name: t('All'), icon: 'fa-users' }] : [])];
    const cards = pick.how === 'one' ? this._deckCards.get(pick.deck) : undefined;
    const grid = pick.how !== 'one' ? '' : !cards ? `<p class="cs-dc-dim">${esc(t('OpeningDeck'))}</p>`
      : `<div class="cs-dc-grid" role="radiogroup" aria-label="${esc(t('Cards'))}">${cards.map((c, i) => `<button type="button" class="cs-dc-pick" role="radio" data-dc="card" data-v="${esc(c.id)}" data-name="${esc(c.face.name)}" aria-checked="${c.id === pick.card}"`
        + ` tabindex="${c.id === pick.card || (!pick.card && !i) ? 0 : -1}" ${c.left ? '' : 'disabled'}>${this._card(pick.deck, c.face)}<span>${esc(c.face.name)}</span>${c.where || c.left > 1 ? `<small>${esc(c.where || t('Left', { n: c.left }))}</small>` : ''}</button>`).join('')}</div>`;
    return `<section class="cs-dc-sec"><div class="cs-dc-line"><span class="cs-dc-lab">${esc(t('WhoDraws'))}</span><span class="cs-dc-faces" role="radiogroup" aria-label="${esc(t('WhoDraws'))}">${people.map((h) => this._who(h, 'who', h.id === pick.who)).join('')}</span></div>`
      + `<div class="cs-dc-line"><span class="cs-dc-lab">${esc(t('WhichCard'))}</span><span class="cs-dc-hows" role="radiogroup" aria-label="${esc(t('WhichCard'))}">${ways(this._board, pick).map((h) => `<button type="button" class="cs-dc-how" role="radio" data-dc="how" data-v="${h}" aria-checked="${h === pick.how}" tabindex="${h === pick.how ? 0 : -1}">${esc(t(`How.${h}`))}</button>`).join('')}</span></div>`
      + grid
      + `<div class="cs-dc-words"><button type="button" class="cs-dc-go" data-dc="go" ${w.ready && !this._busy ? '' : 'disabled'}>${esc(t(`Go.${w.go}`, w.data))}</button>`
      + (w.give ? `<button type="button" class="cs-dc-word" data-dc="give" ${w.ready && !this._busy ? '' : 'disabled'}>${esc(t(`Just.${w.give}`, w.data))}</button>` : '')
      + `</div><p class="cs-dc-dim">${esc(t(`Line.${w.line}`, w.data))}</p></section>`;
  }

  _outHtml() {
    const { asks, out, heroes } = this._board;
    if (!asks.length && !out.length) return '';
    const hero = (id, name) => heroes.find((h) => h.id === id) ?? { id, name };
    const mini = (deckId, face) => `<span class="cs-dc-mini" aria-hidden="true">${this._card(deckId, face)}</span>`;
    const hidden = out.flatMap((o) => o.cards).filter((c) => c.canReveal).length;
    return `<section class="cs-dc-sec"><h4>${esc(t('OutNow'))}${hidden > 1 ? `<button type="button" class="cs-dc-word" data-dc="revealall">${esc(t('RevealAll'))}</button>` : ''}</h4>`
      + asks.map((a) => `<div class="cs-dc-out">${this._face(hero(a.heroId, ''))}<span class="cs-dc-what">${esc(a.words)}</span><span class="cs-dc-minis">${a.cards.map((f) => mini(a.deckId, f)).join('')}</span>`
        + `<button type="button" class="cs-dc-word" data-dc="unask" data-v="${esc(a.userId)}" data-deck="${esc(a.deckId)}">${esc(t('TakeBack'))}</button></div>`).join('')
      + out.map((o) => `<div class="cs-dc-out">${o.heroId ? this._face(hero(o.heroId, o.name)) : ''}<ul>${o.cards.map((c) => `<li><button type="button" class="cs-dc-copy" data-dc="out" data-v="${esc(c.id)}" aria-expanded="${c.id === this._held}">`
        + `${mini(c.deckId, c.face)}<span>${esc(c.face.name)}<small>${esc(c.status)}</small></span></button>`
        + (c.id !== this._held ? '' : `<div class="cs-dc-words">${c.face.words ? `<p>${esc(c.face.words)}</p>` : ''}${c.canReveal ? `<button type="button" class="cs-dc-word" data-dc="reveal" data-v="${esc(c.id)}">${esc(t('Reveal'))}</button>` : ''}`
          + `<button type="button" class="cs-dc-word" data-dc="take" data-v="${esc(c.id)}">${esc(t('TakeBack'))}</button>${c.canReveal ? `<small>${esc(t('RevealWho'))}</small>` : ''}</div>`)
        + '</li>').join('')}</ul></div>`).join('') + '</section>';
  }
}
