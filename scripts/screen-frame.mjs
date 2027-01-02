/**
 * Chronicle Sync - a card of Chronicle's own screen page, as a panel
 *
 * What Chronicle already draws is its own page, opened at one card, so it
 * never falls behind the site: the Director's page for the Director, the
 * players' page for a player, and Chronicle decides which. One Allow connects
 * every such panel at once.
 */

import { FrameHost, chronicle, connect, notebookAvailable, storedGrant } from './player-notebook.mjs';
import { openScreenWindow } from './chronicle-screen.mjs';
import { muted, word, words } from './_screen-parts.mjs';
import { escapeHtml as esc } from './_escape-html.mjs';

/** Fired once this person's Chronicle screen may be shown. */
const CONNECTED = 'chronicleScreenConnected';

const t = (key) => game.i18n.localize(`CHRONICLE.Table.Screen.${key}`);

/**
 * @param {string} id - the panel's id
 * @param {string} icon
 * @param {{who?: 'gm'|'player', card?: string}} [opts] - `card` is Chronicle's own name for it, where that differs
 */
export function framePanel(id, icon, { who = 'gm', card = id } = {}) {
  return {
    id, who, name: `CHRONICLE.Table.Screen.Panel.${id}`, icon, width: 460, hooks: [], tall: true,
    has: () => notebookAvailable(),
    chip: () => `<span>${esc(t(`Panel.${id}`))}</span>`,
    line: () => t('Line.chronicle'),
    mount(el) {
      let host = null;
      const show = () => {
        if (host) return;
        if (!storedGrant(chronicle())) {
          el.innerHTML = muted(t('Connect.why')) + words(word(t('Connect.go'), { connect: '1' }));
          return;
        }
        el.classList.add('scr-frame');
        el.innerHTML = `<div class="chronicle-notes-host"></div>${words(word(t('OwnWindow'), { own: id }))}`;
        host = new FrameHost('screen', el.firstElementChild);
        host.start();
        host.home = card;
        host.openSection(card);
      };
      const click = async (ev) => {
        if (ev.target.closest('[data-own]')) openScreenWindow({ section: card });
        else if (ev.target.closest('[data-connect]') && await connect(chronicle())) Hooks.callAll(CONNECTED);
      };
      el.addEventListener('click', click);
      const on = Hooks.on(CONNECTED, show);
      show();
      return () => { Hooks.off(CONNECTED, on); el.removeEventListener('click', click); host?.destroy(); el.classList.remove('scr-frame'); };
    },
  };
}
