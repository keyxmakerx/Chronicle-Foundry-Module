/**
 * Chronicle Sync - the Satchel's Trackers tab
 *
 * Every tracker this player may see, from every page, in one read-only list,
 * asked through the GM's client (trackers-relay.mjs). It refetches when the
 * GM's client says something changed and when a GM comes back. Built from
 * the shared tracker card, which escapes every word from Chronicle.
 */

import { escapeHtml } from './_escape-html.mjs';
import { stateBlock } from './_state-block.mjs';
import { trackerCount, trackerHtml } from './_tracker-view.mjs';
import { TRACKERS_CHANGED_HOOK } from './trackers-relay.mjs';
import { loadBoard } from './trackers-store.mjs';
import { getPins, wirePinButtons } from './tracker-ribbon-pins.mjs';

const REFETCH_DELAY_MS = 300;

const t = (key, data) => (data
  ? game.i18n.format(`CHRONICLE.Trackers.${key}`, data)
  : game.i18n.localize(`CHRONICLE.Trackers.${key}`));

/** The block for each state with nothing to list: icon, title key, text key. */
const STATES = {
  loading: ['hourglass-half', 'LoadingTitle', 'Loading'],
  no_gm: ['hourglass-half', 'NoGMTitle', 'NoGM'],
  no_mapping: ['user', 'NoLinkTitle', 'NoLink'],
  missing: ['circle-info', 'MissingTitle', 'Missing'],
  off: ['circle-info', 'MissingTitle', 'Missing'],
};

/**
 * Draw the tab into `pane` and keep it current until destroyed.
 * @param {HTMLElement} pane
 * @returns {{destroy: () => void}}
 */
export function mountTrackersTab(pane) {
  let alive = true;
  let seq = 0;
  let timer = null;

  const show = (...nodes) => { if (alive) pane.replaceChildren(...nodes); };

  const failed = () => {
    const block = stateBlock('triangle-exclamation', t('FailedTitle'), t('Failed'), true);
    const retry = document.createElement('button');
    retry.type = 'button';
    retry.textContent = t('TryAgain');
    retry.addEventListener('click', () => load());
    block.append(retry);
    return block;
  };

  const list = (groups) => {
    const root = document.createElement('div');
    root.className = 'cs-trk-list cs-settle';
    const who = (m) => t(`Who.${m.who.key}`, m.who.data);
    const pins = new Set(getPins());
    root.innerHTML = groups.map((g) => `<section class="cs-trk-group">`
      + `${g.pageName ? `<h4 class="cs-trk-page">${escapeHtml(g.pageName)}</h4>` : ''}`
      + `${g.trackers.map((m) => trackerHtml(m, { who: who(m), pin: t('PinToRibbon'), pinned: pins.has(m.id) })).join('')}</section>`).join('');
    return root;
  };

  const load = async ({ quiet = false } = {}) => {
    const mine = ++seq;
    if (!quiet) show(stateBlock(STATES.loading[0], t(STATES.loading[1]), t(STATES.loading[2])));
    const got = await loadBoard(null, 'player');
    if (!alive || mine !== seq) return;
    if (got.ok) {
      const { groups } = got;
      if (trackerCount(groups)) show(list(groups));
      else show(stateBlock('hourglass-half', t('EmptyTitle'), t('Empty')));
      return;
    }
    const s = STATES[got.code];
    if (s) show(stateBlock(s[0], t(s[1]), t(s[2])));
    else show(failed());
  };

  // An open tab refetches without flashing its list away.
  const onChanged = () => {
    clearTimeout(timer);
    timer = setTimeout(() => load({ quiet: true }), REFETCH_DELAY_MS);
  };
  // A GM who comes back fills the tab in.
  const onUser = (user, connected) => { if (connected && user?.isGM) load({ quiet: true }); };
  const unpin = wirePinButtons(pane);
  Hooks.on(TRACKERS_CHANGED_HOOK, onChanged);
  Hooks.on('userConnected', onUser);
  load();

  return {
    destroy() {
      alive = false;
      clearTimeout(timer);
      unpin();
      Hooks.off(TRACKERS_CHANGED_HOOK, onChanged);
      Hooks.off('userConnected', onUser);
    },
  };
}
