/**
 * Chronicle Sync - ask card wiring
 *
 * The card's HTML is built in _homebrew-ask.mjs; this attaches its buttons
 * when Foundry renders the message. Foundry 13+ renders with
 * `renderChatMessageHTML` (a raw element), 12 with `renderChatMessage`
 * (jQuery); only one is registered so a card never gets two sets of
 * listeners.
 */

import { askFlagOf, errorText, getHomebrewAsks } from './homebrew-asks.mjs';
import { noticeText } from './_escape-html.mjs';
import { isGmAuthored } from './_stash-cards.mjs';
import { CARD_STATE } from './_homebrew-ask.mjs';

function onRenderChatMessage(message, html) {
  const root = html instanceof HTMLElement ? html : html?.[0];
  const card = root?.querySelector?.('.chronicle-hb-card');
  if (!card) return;
  const controls = card.querySelectorAll('.chronicle-hb-actions, .chronicle-hb-reply');
  // Any player can post a message with card markup, so only a GM-authored
  // message is a card, and its run comes from the flag, never the markup.
  const model = isGmAuthored(message) ? askFlagOf(message) : null;
  if (!game.user.isGM || !model || model.state !== CARD_STATE.WAITING) {
    controls.forEach((c) => c.remove());
    return;
  }
  const buttons = card.querySelectorAll('button[data-hb-action]');
  const replyRow = card.querySelector('.chronicle-hb-reply');
  const input = card.querySelector('input[data-hb-reply]');
  buttons.forEach((button) => {
    button.addEventListener('click', async (event) => {
      event.preventDefault();
      const action = button.dataset.hbAction;
      if (action === 'other') {
        // Other takes an optional written reply, so it opens the box first.
        if (!replyRow) return;
        replyRow.hidden = !replyRow.hidden;
        button.setAttribute('aria-expanded', String(!replyRow.hidden));
        if (!replyRow.hidden) input?.focus();
        return;
      }
      const answer = action === 'send-other' ? 'other' : action;
      const asks = getHomebrewAsks();
      if (!asks) {
        ui.notifications.warn(game.i18n.localize('CHRONICLE.HomebrewAsk.NotReady'));
        return;
      }
      buttons.forEach((b) => { b.disabled = true; });
      const res = await asks.answer(model.runId, answer, input?.value ?? '');
      if (!res.ok) {
        buttons.forEach((b) => { b.disabled = false; });
        ui.notifications.warn(noticeText(errorText(res.code)));
      }
    });
  });
}

/** Register the render hook for this Foundry version. */
export function registerHomebrewAsksChat() {
  const generation = game.release?.generation ?? 12;
  if (generation >= 13) Hooks.on('renderChatMessageHTML', onRenderChatMessage);
  else Hooks.on('renderChatMessage', onRenderChatMessage);
}
