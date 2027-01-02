/**
 * Chronicle Sync - "Waiting for you" on the Director's screen
 *
 * What somebody has to fix or answer, as Chronicle's bell lists it: a hero or
 * creature with something missing, a sheet a sync emptied, a player's request.
 * Chronicle decides what is a line and who may see it; this reads the list and
 * sends its buttons back. Homebrew questions keep their own pane under it,
 * because they are answered here. A Chronicle without the list leaves only
 * those. Director only: the list names every hero, so it is never shown to,
 * sent to or stored where a player can read it.
 */

import { ASKS_HOOK, getHomebrewAsks } from './homebrew-asks.mjs';
import { getHeroRequests } from './hero-requests.mjs';
import { WaitingPane } from './dm-waiting.mjs';
import { notebookAvailable } from './player-notebook.mjs';
import { cleanLines, cleanPreview, lineHtml, pageOf, putBackOf } from './_screen-waiting.mjs';
import { muted } from './_screen-parts.mjs';
import { escapeHtml as esc, noticeText } from './_escape-html.mjs';
import { FLAG_SCOPE } from './constants.mjs';
import { getSetting } from './settings.mjs';

/** Fired when the list, or what it could say, changed. */
export const WAITING_HOOK = 'chronicleWaitingChanged';

const SOON_MS = 300;
/** Long enough for a changed sheet to have reached Chronicle. */
const SHEET_MS = 4000;
/** Sheets change all through a fight; the list is read for them at most this often. */
const QUIET_MS = 60000;

const t = (key, data) => (data ? game.i18n.format(`CHRONICLE.Table.Screen.${key}`, data) : game.i18n.localize(`CHRONICLE.Table.Screen.${key}`));

/** `state`: 'new' until the first answer, then 'ok', 'none' (an older Chronicle) or 'failed'. */
let list = { state: 'new', lines: [] };

/** Questions answered in their own pane; hero picks too, where this Chronicle has no list that names them. */
const asksCount = () => (getHomebrewAsks()?.asks.length ?? 0) + (list.state === 'none' ? getHeroRequests()?.requests.length ?? 0 : 0);

/** How many things wait for the Director. */
export const waitingCount = () => list.lines.reduce((n, l) => n + l.count, 0) + asksCount();

const actorOf = (entityId) => (entityId
  ? (game.actors?.contents ?? []).find((a) => a.getFlag?.(FLAG_SCOPE, 'entityId') === entityId) ?? null : null);

/**
 * The panel.
 * @param {() => import('./api-client.mjs').ChronicleAPI|null} getApi
 * @param {import('./_screen-life.mjs').Life} life - takes the panel's standing
 *   listeners and its timer, so they stop with the screen
 */
export function waitingPanel(getApi, life) {
  let seq = 0;
  let read = 0;
  let due = 0;
  let timer = null;

  const load = async () => {
    const api = getApi?.();
    if (!api) return;
    const mine = ++seq;
    read = Date.now();
    let next;
    try {
      const lines = cleanLines(await api.get('/waiting'));
      // Answered in this window, in their own pane.
      next = { state: 'ok', lines: lines.filter((l) => l.key !== 'request:asks') };
    } catch (err) {
      next = err?.status === 404 || err?.status === 403 ? { state: 'none', lines: [] } : { state: 'failed', lines: list.lines };
    }
    if (mine !== seq) return;
    list = next;
    Hooks.callAll(WAITING_HOOK);
  };
  /** Read again in `ms`, unless it is already going to sooner. */
  const again = (ms) => {
    const at = Date.now() + ms;
    if (timer !== null && due <= at) return;
    clearTimeout(timer);
    due = at;
    timer = setTimeout(() => { timer = null; load(); }, ms);
  };

  // The API key is not ready at ready; the asks loading is the first sign it is.
  life.hook(ASKS_HOOK, () => again(SOON_MS));
  life.hook('updateActor', (actor) => {
    const id = actor?.getFlag?.(FLAG_SCOPE, 'entityId');
    if (!id || list.state === 'none') return;
    const listed = list.lines.some((l) => pageOf(l) === id);
    again(listed ? SHEET_MS : Math.max(SHEET_MS, QUIET_MS - (Date.now() - read)));
  });
  life.atEnd(() => { seq += 1; clearTimeout(timer); list = { state: 'new', lines: [] }; });
  load();

  return {
    id: 'waiting', who: 'gm', name: 'CHRONICLE.Table.Screen.Panel.waiting', icon: 'fa-inbox', width: 380, hooks: [ASKS_HOOK, WAITING_HOOK],
    has: () => notebookAvailable(),
    chip: () => `<i class="fa-solid fa-inbox" aria-hidden="true"></i><span>${esc(t('Waiting.Chip'))} <b>${waitingCount()}</b></span>`,
    line: () => { const n = waitingCount(); return n ? t('Line.waiting', { n }) : t('Line.nothing'); },
    mount: (el) => mount(el, getApi, { load, stale: () => Date.now() - read > SHEET_MS }),
  };
}

function mount(el, getApi, { load, stale }) {
  /** The line whose put-back is being shown, and what it would write. */
  let back = null;
  let busy = false;
  let gone = false;
  let asks = null;
  el.innerHTML = '<div data-lines aria-live="polite"></div><div data-asks class="chronicle-dm-screen" hidden><div class="dms"><div class="dms-blk"></div></div></div>';
  const [linesEl, asksEl] = el.children;

  const draw = () => {
    if (gone) return;
    const n = asksCount();
    // Questions that could not be read keep their own word for it and Try again.
    const shown = n > 0 || !!(getHomebrewAsks()?.error && getHomebrewAsks().error !== 'missing');
    if (shown && !asks) { asks = new WaitingPane(); asks.mount(asksEl.querySelector('.dms-blk')); }
    asksEl.hidden = !shown;
    if (back && !list.lines.some((l) => l.key === back.key)) back = null;
    const note = list.state === 'failed' ? muted(t('Waiting.Failed')) : '';
    const none = !shown && !list.lines.length && !note ? muted(t(list.state === 'new' ? 'Waiting.Reading' : 'Waiting.Empty')) : '';
    const focus = linesEl.contains(document.activeElement) ? document.activeElement : null;
    const at = focus && [focus.closest('[data-line]')?.dataset.line, focus.dataset.wait];
    linesEl.innerHTML = note + none + list.lines.map((l) => lineHtml(l, {
      t, here: !!actorOf(pageOf(l)), preview: back?.key === l.key ? back.values : null,
    })).join('');
    if (at) {
      const row = [...linesEl.querySelectorAll('[data-line]')].find((r) => r.dataset.line === at[0]);
      (row?.querySelector(`[data-wait="${at[1]}"]`) ?? row?.querySelector('[data-wait]'))?.focus();
    }
  };

  const api = () => getApi?.();
  const act = async (line, kind, action) => {
    const put = putBackOf(line);
    if (kind === 'sheet') actorOf(pageOf(line))?.sheet?.render({ force: true });
    else if (kind === 'link') window.open(`${String(getSetting('apiUrl')).replace(/\/+$/, '')}${action.url}`, 'chronicle-page', 'popup,noopener,width=1100,height=850');
    else if (kind === 'putback-no') { back = null; draw(); }
    // Shows what would be written; nothing is written yet.
    else if (kind === 'putback') { back = { key: line.key, values: cleanPreview(await api().get(`/waiting/put-back/${put.entity}/${put.row}`)) }; draw(); }
    else if (kind === 'putback-yes') { await api().post(`/waiting/put-back/${put.entity}/${put.row}`, {}); back = null; ui.notifications.info(t('Waiting.Done')); await load(); }
    else if (kind === 'remind') { await api().post('/waiting/remind', { key: line.key }); ui.notifications.info(t('Waiting.Asked')); await load(); }
    else if (kind === 'hide') { await api().post('/waiting/hide', { key: line.key }); await load(); }
  };
  const click = async (ev) => {
    const b = ev.target.closest('[data-wait]');
    const line = b && list.lines.find((l) => l.key === b.closest('[data-line]')?.dataset.line);
    if (!line || busy) return;
    busy = true;
    try { await act(line, b.dataset.wait, line.actions[Number(b.dataset.at)]); } catch (err) {
      console.warn('Chronicle Sync | a waiting line could not be answered', err);
      ui.notifications.warn(noticeText(err?.serverMessage || t('Waiting.Error')));
      // Most refusals mean the line is out of date.
      await load();
    } finally { busy = false; }
  };
  // Back from a page in Chronicle, where a line may have been answered.
  const focus = () => { if (stale()) load(); };

  linesEl.addEventListener('click', click);
  window.addEventListener('focus', focus);
  const on = [ASKS_HOOK, WAITING_HOOK].map((h) => [h, Hooks.on(h, draw)]);
  draw();
  if (stale()) load();
  return () => {
    gone = true;
    for (const [h, id] of on) Hooks.off(h, id);
    window.removeEventListener('focus', focus);
    linesEl.removeEventListener('click', click);
    asks?.destroy();
  };
}
