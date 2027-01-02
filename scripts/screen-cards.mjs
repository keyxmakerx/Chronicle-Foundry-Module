/**
 * Chronicle Sync - Cards on the one screen
 *
 * The Director's piles and drawn cards, from the same pane as Table tools;
 * for a player, the piles and hand the Satchel shows. Both panes read and act
 * for themselves, so nothing about a card is kept here.
 */

import { CardsPane } from './dm-cards.mjs';
import { mountCardsTab } from './cards-tab.mjs';
import { DECKS_CHANGED_HOOK } from './decks-relay.mjs';
import { DECK_ASKS_HOOK, openDeckAsks } from './card-hand.mjs';
import { escapeHtml as esc } from './_escape-html.mjs';

const NAME = 'CHRONICLE.Table.Screen.Panel.cards';

/** @param {() => import('./api-client.mjs').ChronicleAPI|null} getApi */
export const cardsPanel = (getApi) => ({
  id: 'cards',
  who: 'both',
  name: NAME,
  icon: 'fa-clone',
  width: 480,
  hooks: [DECKS_CHANGED_HOOK, DECK_ASKS_HOOK],
  has: () => true,
  // A bar that fills itself brings the cards up while the Director waits on this player's draw.
  busy: () => !game.user.isGM && openDeckAsks().length > 0,
  chip: () => `<span>${esc(game.i18n.localize(NAME))}</span>`,
  // Only the Director deals and asks.
  line: () => (game.user.isGM ? game.i18n.localize('CHRONICLE.Table.Screen.Line.cards') : ''),
  mount(el) {
    if (!game.user.isGM) {
      const tab = mountCardsTab(el);
      return () => tab.destroy();
    }
    el.classList.add('chronicle-dm-screen');
    el.innerHTML = '<div class="dms"><div class="dms-blk"></div></div>';
    const pane = new CardsPane(getApi);
    pane.mount(el.querySelector('.dms-blk'));
    return () => pane.destroy();
  },
});
