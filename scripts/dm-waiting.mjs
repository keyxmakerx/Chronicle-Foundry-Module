/**
 * Chronicle Sync - Waiting (the Waiting tab of Table tools)
 *
 * The Homebrew asks waiting for the Director, oldest first, each with Yes,
 * No and Other (with an optional written reply). The list is homebrew-asks.mjs's:
 * the same asks arrive as a whispered GM chat card, and answering in either
 * place, or in Chronicle, clears the other. Hero picks marked "Ask first" in
 * Chronicle (hero-requests.mjs) follow them, in this tab only. GM only.
 */

import { escapeHtml, noticeText } from './_escape-html.mjs';
import { ROW_PREFIX, requestRowHtml } from './_hero-requests.mjs';
import { getHeroRequests } from './hero-requests.mjs';
import { answerButtonsHtml, askLines } from './_homebrew-ask.mjs';
import { ASKS_HOOK, askWords, errorText, getHomebrewAsks } from './homebrew-asks.mjs';

const t = (key, data) => (data
  ? game.i18n.format(`CHRONICLE.HomebrewAsk.${key}`, data)
  : game.i18n.localize(`CHRONICLE.HomebrewAsk.${key}`));

const th = (key, data) => (data ? game.i18n.format(`CHRONICLE.HeroRequest.${key}`, data) : game.i18n.localize(`CHRONICLE.HeroRequest.${key}`));

const pickError = (code) => th(`Error.${['missing', 'off', 'answered'].includes(code) ? code : 'unreachable'}`);

export class WaitingPane {
  constructor() {
    this._root = null;
    this._hook = null;
    this._onClick = this._click.bind(this);
  }

  /** Attach to the tab's element (a fresh one after each window render). */
  mount(root) {
    this._root = root;
    root.addEventListener('click', this._onClick);
    this._hook ??= Hooks.on(ASKS_HOOK, () => this._draw());
    this._draw();
    const asks = getHomebrewAsks();
    if (asks && !asks.loaded) asks.refresh();
    getHeroRequests()?.refresh();
  }

  destroy() {
    this._root?.removeEventListener('click', this._onClick);
    if (this._hook !== null) Hooks.off(ASKS_HOOK, this._hook);
    this._hook = null;
    this._root = null;
  }

  /** What is typed into each open reply box, so a redraw doesn't lose it. */
  _keep() {
    const kept = new Map();
    this._root?.querySelectorAll('[data-hb-ask]').forEach((row) => {
      const reply = row.querySelector('.chronicle-hb-reply');
      kept.set(row.dataset.hbAsk, { open: reply && !reply.hidden, text: row.querySelector('[data-hb-reply]')?.value ?? '' });
    });
    return kept;
  }

  _draw() {
    const root = this._root;
    if (!root) return;
    const asks = getHomebrewAsks();
    if (!asks) {
      root.innerHTML = `<p class="dms-small">${escapeHtml(t('NotReady'))}</p>`;
      return;
    }
    if (!asks.loaded) {
      root.innerHTML = '<div class="cs-loading" role="status"><div class="cs-skel"></div><div class="cs-skel"></div></div>';
      return;
    }
    const picks = getHeroRequests();
    const requests = picks?.requests ?? [];
    const error = asks.error || picks?.error;
    if (error && !asks.asks.length && !requests.length) {
      const key = asks.error === 'missing' ? 'Missing' : 'ListFailed';
      root.innerHTML = `<div class="cs-state is-error" role="alert"><i class="fa-solid fa-cloud-bolt" aria-hidden="true"></i>
        <p>${escapeHtml(t(key))}</p><button type="button" data-hb-pane="reload">${escapeHtml(t('TryAgain'))}</button></div>`;
      return;
    }
    if (!asks.asks.length && !requests.length) {
      root.innerHTML = `<p class="dms-small">${escapeHtml(t('Empty'))}</p>`;
      return;
    }
    const kept = this._keep();
    const words = askWords();
    root.innerHTML = asks.asks.map((a) => {
      const lines = askLines(a, words);
      return `<div class="dms-ask cs-peek" data-hb-ask="${escapeHtml(a.id)}">
        <b class="dms-ask-title"><i class="fa-solid fa-circle-question" aria-hidden="true"></i> ${escapeHtml(lines.title)}</b>
        ${lines.rule ? `<span class="dms-small">${escapeHtml(lines.rule)}</span>` : ''}
        ${answerButtonsHtml('data-hb-pane', a.id, words)}
        ${lines.after ? `<span class="dms-small">${escapeHtml(lines.after)}</span>` : ''}</div>`;
    }).join('') + requests.map((r) => requestRowHtml(r, th)).join('');
    for (const [id, state] of kept) {
      const row = root.querySelector(`[data-hb-ask="${CSS.escape(id)}"]`);
      if (!row) continue;
      // An ask that was already on screen settles in place, not with a new peek.
      row.classList.remove('cs-peek');
      const reply = row.querySelector('.chronicle-hb-reply');
      if (reply && state.open) {
        reply.hidden = false;
        row.querySelector('[data-hb-pane="other"]')?.setAttribute('aria-expanded', 'true');
      }
      const input = row.querySelector('[data-hb-reply]');
      if (input) input.value = state.text;
    }
  }

  async _click(ev) {
    const btn = ev.target.closest('[data-hb-pane]');
    if (!btn || !this._root?.contains(btn)) return;
    const act = btn.dataset.hbPane;
    const asks = getHomebrewAsks();
    if (act === 'reload') return Promise.all([asks?.refresh(), getHeroRequests()?.refresh()]);
    const row = btn.closest('[data-hb-ask]');
    if (!row || !asks) return;
    if (act === 'other') {
      const reply = row.querySelector('.chronicle-hb-reply');
      reply.hidden = !reply.hidden;
      btn.setAttribute('aria-expanded', String(!reply.hidden));
      if (!reply.hidden) reply.querySelector('input')?.focus();
      return;
    }
    if (row.dataset.hbAsk.startsWith(ROW_PREFIX)) return this._answerPick(row, act === 'allow');
    const answer = act === 'send-other' ? 'other' : act;
    const buttons = row.querySelectorAll('button');
    buttons.forEach((b) => { b.disabled = true; });
    const res = await asks.answer(btn.dataset.hbRun, answer, row.querySelector('[data-hb-reply]')?.value ?? '');
    if (!res.ok) {
      buttons.forEach((b) => { b.disabled = false; });
      ui.notifications.warn(noticeText(errorText(res.code)));
    }
  }

  /** Allow a hero pick, or send the note asking for another. */
  async _answerPick(row, allow) {
    const picks = getHeroRequests();
    const id = row.dataset.hbAsk.slice(ROW_PREFIX.length);
    const pick = picks?.requests.find((r) => r.id === id);
    if (!pick) return;
    const buttons = row.querySelectorAll('button');
    buttons.forEach((b) => { b.disabled = true; });
    const res = await picks.answer(id, allow, row.querySelector('[data-hb-reply]')?.value ?? '');
    if (!res.ok) {
      buttons.forEach((b) => { b.disabled = false; });
      ui.notifications.warn(noticeText(pickError(res.code)));
      return;
    }
    const who = pick.player || th('Someone');
    const data = { who, entry: pick.entry, hero: pick.hero };
    ui.notifications.info(noticeText(!allow ? th('NoteSent', data) : th(res.heroUpdated && pick.hero ? 'AllowedOn' : 'Allowed', data)));
  }
}
