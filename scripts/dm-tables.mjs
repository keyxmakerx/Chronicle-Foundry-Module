/**
 * Chronicle Sync - Tables (the Tables tab of Table tools)
 *
 * Chronicle's rolling tables: a find box and one row per table. Roll shows
 * the result to everyone; the eye button rolls it for the GMs only, and a
 * Director-only table always does. Every roll goes through Chronicle, so
 * there is one copy of each table. The result shows in the Last roll panel
 * and posts a Foundry chat message saying it was rolled in Chronicle.
 * GM only.
 */

import { escapeHtml, noticeText } from './_escape-html.mjs';
import { cleanRoll, rollAudience, rollChatHtml, rollPath, tableRows } from './_roll-table-view.mjs';
import { boardErrorFrom } from './_trackers-relay.mjs';

const t = (key, data) => (data
  ? game.i18n.format(`CHRONICLE.Tables.${key}`, data)
  : game.i18n.localize(`CHRONICLE.Tables.${key}`));

/** The "line 7 of 12" words, or empty when Chronicle didn't say which. */
function positionWords(roll) {
  return roll.index ? t('Position', { n: roll.index, of: roll.of }) : '';
}

/**
 * Roll one table in Chronicle and post the result to chat: to everyone, or
 * whispered to the GMs when asked for or when the table is the Director's.
 * Shared by the Tables tab and the ribbon's quick roll. Throws when Chronicle
 * gave no result; a chat message that fails is only logged.
 * @param {import('./api-client.mjs').ChronicleAPI} api
 * @param {string} id
 * @param {{forMe?: boolean, dmOnly?: boolean}} [opts] - `dmOnly` is what the
 *   caller's list says; Chronicle's own word on the table wins over it
 * @returns {Promise<{roll: object, audience: 'gm'|'everyone'}>}
 */
export async function rollTable(api, id, { forMe = false, dmOnly = false } = {}) {
  const roll = cleanRoll(await api.post(rollPath(id), {}));
  if (!roll) throw new Error('empty roll');
  const audience = rollAudience({ dmOnly: dmOnly || roll.dmOnly }, { forMe });
  try {
    await ChatMessage.create({
      content: rollChatHtml(roll, { rolledIn: t('RolledIn'), position: positionWords(roll) }),
      speaker: { alias: game.user.name },
      ...(audience === 'gm' ? { whisper: ChatMessage.getWhisperRecipients('GM').map((u) => u.id) } : {}),
    });
  } catch (err) {
    console.warn('Chronicle: could not post a table roll to chat', err?.message);
  }
  return { roll, audience };
}

/** Tell the person a roll gave no result, in Chronicle's words when it sent any. */
export function warnRollFailed(err) {
  ui.notifications.warn(err?.serverMessage ? noticeText(err.serverMessage) : t('RollFailed'));
}

export class TablesPane {
  /** @param {() => import('./api-client.mjs').ChronicleAPI|null} getApi */
  constructor(getApi) {
    this._getApi = getApi;
    this._root = null;
    /** @type {{loading: boolean, error: string, body: any}} */
    this._state = { loading: false, error: '', body: null };
    this._query = '';
    /** @type {{roll: object, audience: 'gm'|'everyone', forMe: boolean}|null} */
    this._last = null;
    this._rolling = '';
    this._onClick = this._click.bind(this);
    this._onInput = (e) => {
      if (!e.target.matches?.('[data-tbl-find]')) return;
      this._query = e.target.value;
      this._drawList();
    };
  }

  /** Attach to the tab's element (a fresh one after each window render). */
  mount(root) {
    this._root = root;
    root.innerHTML = `<div class="dms-tbl-wrap">
      <div class="dms-tbl-main">
        <input type="search" class="dms-search" data-tbl-find placeholder="${escapeHtml(t('Find'))}" aria-label="${escapeHtml(t('Find'))}">
        <div data-tbl-list></div>
      </div>
      <aside class="dms-tbl-last" aria-live="polite"><span class="dms-lbl">${escapeHtml(t('LastRoll'))}</span><div data-tbl-last></div></aside>
    </div>`;
    root.querySelector('[data-tbl-find]').value = this._query;
    root.addEventListener('click', this._onClick);
    root.addEventListener('input', this._onInput);
    this._drawList();
    this._drawLast(false);
    if (this._state.body === null && !this._state.loading) this._load();
  }

  destroy() {
    this._root?.removeEventListener('click', this._onClick);
    this._root?.removeEventListener('input', this._onInput);
    this._root = null;
  }

  async _load() {
    const api = this._getApi?.();
    if (!api) {
      this._state = { loading: false, error: 'off', body: null };
      return this._drawList();
    }
    this._state = { loading: true, error: '', body: null };
    this._drawList();
    try {
      this._state = { loading: false, error: '', body: await api.get('/roll-tables') };
    } catch (err) {
      this._state = { loading: false, error: boardErrorFrom(err).code, body: null };
    }
    this._drawList();
  }

  _drawList() {
    const box = this._root?.querySelector('[data-tbl-list]');
    if (!box) return;
    const s = this._state;
    if (s.loading) {
      box.innerHTML = '<div class="cs-loading" role="status"><div class="cs-skel"></div><div class="cs-skel"></div></div>';
      return;
    }
    if (s.error) {
      const key = s.error === 'missing' ? 'Missing' : 'Failed';
      box.innerHTML = `<div class="cs-state is-error" role="alert"><i class="fa-solid fa-cloud-bolt" aria-hidden="true"></i>
        <p>${escapeHtml(t(key))}</p><button type="button" data-tbl="reload">${escapeHtml(t('TryAgain'))}</button></div>`;
      return;
    }
    const rows = tableRows(s.body, this._query);
    if (!rows.length) {
      box.innerHTML = `<p class="dms-small">${escapeHtml(t(this._query.trim() ? 'NoMatch' : 'None'))}</p>`;
      return;
    }
    box.innerHTML = rows.map((r) => `<div class="dms-tbl-row">
      <span class="dms-tbl-name"><b>${escapeHtml(r.name)}</b>
        <small>${escapeHtml(t('Lines', { n: r.lines }))}${r.dmOnly
    ? ` · <span class="dms-tbl-dm"><i class="fa-solid fa-eye-slash" aria-hidden="true"></i> ${escapeHtml(t('DirectorOnly'))}</span>` : ''}</small></span>
      <button type="button" class="dms-tbl-roll" data-tbl="roll" data-id="${escapeHtml(r.id)}" ${this._rolling ? 'disabled' : ''}><i class="fa-solid fa-dice-d20" aria-hidden="true"></i> ${escapeHtml(t('Roll'))}</button>
      <button type="button" class="dms-tbl-me" data-tbl="me" data-id="${escapeHtml(r.id)}" ${this._rolling ? 'disabled' : ''}
        aria-label="${escapeHtml(t('RollForMeNamed', { name: r.name }))}" title="${escapeHtml(t('RollForMe'))}"><i class="fa-solid fa-eye-slash" aria-hidden="true"></i></button>
    </div>`).join('');
  }

  _drawLast(fresh = true) {
    const box = this._root?.querySelector('[data-tbl-last]');
    if (!box) return;
    const last = this._last;
    if (!last) {
      box.innerHTML = `<p class="dms-small">${escapeHtml(t('NoRollYet'))}</p>`;
      return;
    }
    const { roll } = last;
    const shown = escapeHtml(t(last.audience === 'gm' ? 'ShownToYou' : 'ShownToPlayers'));
    const foot = [positionWords(roll), shown].filter((x) => x).join(' · ');
    box.innerHTML = `<div class="dms-tbl-result${fresh ? ' cs-settle' : ''}"><b>${escapeHtml(roll.name)}</b>
      <p class="dms-tbl-entry">${escapeHtml(roll.entry)}</p>${roll.brief ? `<p class="dms-small">${escapeHtml(roll.brief)}</p>` : ''}
      <small>${foot}</small></div>
      <button type="button" class="dms-tbl-again" data-tbl="again">${escapeHtml(t('RollAgain'))}</button>`;
  }

  async _click(ev) {
    const btn = ev.target.closest('[data-tbl]');
    if (!btn || !this._root?.contains(btn)) return;
    const act = btn.dataset.tbl;
    if (act === 'reload') return this._load();
    if (act === 'again') {
      if (this._last) await this._roll(this._last.roll.id, this._last.forMe);
      return;
    }
    if (act === 'roll' || act === 'me') await this._roll(btn.dataset.id, act === 'me');
  }

  async _roll(id, forMe) {
    const api = this._getApi?.();
    if (!api || !id || this._rolling) return;
    const table = tableRows(this._state.body).find((r) => r.id === id) ?? { dmOnly: false };
    this._rolling = id;
    this._drawList();
    let fresh = false;
    try {
      const done = await rollTable(api, id, { forMe, dmOnly: table.dmOnly });
      this._last = { roll: done.roll, audience: done.audience, forMe };
      fresh = true;
    } catch (err) {
      warnRollFailed(err);
    } finally {
      this._rolling = '';
      this._drawList();
      this._drawLast(fresh);
    }
  }
}
