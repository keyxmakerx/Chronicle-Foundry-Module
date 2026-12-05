/**
 * Chronicle Sync - the Satchel's Cards tab
 *
 * A player's cards from Chronicle's card decks: their heroes' hands and the
 * cards in front of them, the party's hand, the cards on the table, what the
 * decks let them see of other hands, and the decks they may draw from. They
 * can turn a card over, play it (or ask to), show it to the table and draw,
 * all through the GM's client (decks-relay.mjs), which acts as their own
 * member, so Chronicle's rules for them decide. A card's effect on a hero is
 * applied by Chronicle and reaches the sheet through the normal sync.
 */

import { escapeHtml } from './_escape-html.mjs';
import { stateBlock } from './_state-block.mjs';
import { cardHtml, handSize, playerMoves } from './_deck-view.mjs';
import { DECKS_CHANGED_HOOK, askDecks } from './decks-relay.mjs';

const REFETCH_DELAY_MS = 300;

const t = (key, data) => (data
  ? game.i18n.format(`CHRONICLE.Decks.${key}`, data)
  : game.i18n.localize(`CHRONICLE.Decks.${key}`));

/** The block for each state with nothing to list: icon, title key, text key. */
const STATES = {
  loading: ['hourglass-half', 'LoadingTitle', 'Loading'],
  no_gm: ['hourglass-half', 'NoGMTitle', 'NoGM'],
  no_mapping: ['user', 'NoLinkTitle', 'NoLink'],
  missing: ['circle-info', 'OffTitle', 'Off'],
};

const VERB_LABEL = { turn: 'TurnOver', play: 'Play', show: 'Show' };

/**
 * The tab's markup for a hand view. Pure apart from `t`, so the layout can be
 * read in one place.
 * @param {ReturnType<import('./_deck-view.mjs').cleanHand>} h
 */
function handHtml(h) {
  const deck = (id) => h.decks[id] ?? { name: '…', kinds: [] };
  const words = (copy, moves) => ({
    deckName: deck(copy.deckId).name, kinds: deck(copy.deckId).kinds, back: t('FaceDown'), waiting: t('Waiting'),
    buttons: moves.map((v) => [v, v === 'play' && copy.askFirst ? t('AskToPlay') : t(VERB_LABEL[v])]),
  });
  const row = (list, opts) => (list.length
    ? `<div class="cs-deck-row">${list.map((c) => cardHtml(c, words(c, playerMoves(c, opts)))).join('')}</div>` : '');
  const out = [];
  for (const s of h.mine) {
    if (!s.hand.length && !s.play.length) continue;
    out.push(`<section class="cs-deck-sec"><h4>${escapeHtml(s.name)}</h4>`
      + `${row(s.hand, { acts: s.acts, inHand: true })}`
      + `${s.play.length ? `<h5>${escapeHtml(t('InPlay'))}</h5>${row(s.play, { acts: s.acts, inHand: false })}` : ''}</section>`);
  }
  for (const p of h.party) {
    if (!p.hand.length && !p.used.length) continue;
    out.push(`<section class="cs-deck-sec"><h4>${escapeHtml(t('PartyHand', { deck: deck(p.deckId).name }))}</h4>`
      + `${row(p.hand, { acts: true, inHand: true, party: true })}`
      + `${p.used.length ? `<h5>${escapeHtml(t('Used'))}</h5>${row(p.used, { acts: false })}` : ''}</section>`);
  }
  if (h.table.length) {
    out.push(`<section class="cs-deck-sec"><h4>${escapeHtml(t('OnTable'))}</h4>`
      + h.table.map((tb) => `<div class="cs-deck-row">${tb.cards.map((c) => cardHtml({ ...c, deckId: tb.deckId }, words({ deckId: tb.deckId }, []))).join('')}</div>`).join('')
      + '</section>');
  }
  if (h.others.length) {
    out.push(`<section class="cs-deck-sec"><h4>${escapeHtml(t('Others'))}</h4><ul class="cs-deck-others">`
      + h.others.map((o) => `<li><b>${escapeHtml(o.heroName)}</b> · ${escapeHtml(t('Holds', { n: o.count, deck: deck(o.deckId).name }))}`
        + `${o.faces.length ? `<div class="cs-deck-row">${o.faces.map((f, i) => cardHtml({ id: `o${i}`, face: f }, { kinds: deck(o.deckId).kinds })).join('')}</div>` : ''}</li>`).join('')
      + '</ul></section>');
  }
  const draws = h.draws.filter((d) => d.canDraw && d.heroes.length);
  if (draws.length) {
    out.push(`<section class="cs-deck-sec"><h4>${escapeHtml(t('DrawFrom'))}</h4>`
      + draws.map((d) => {
        const left = d.invited ? t('Invited') : d.drawsLeft !== null ? t('DrawsLeft', { n: d.drawsLeft }) : '';
        const pick = d.heroes.length > 1
          ? `<select data-deck-hero="${escapeHtml(d.deckId)}" aria-label="${escapeHtml(t('DrawFor'))}">${d.heroes.map((x) => `<option value="${escapeHtml(x.id)}">${escapeHtml(x.name)}</option>`).join('')}</select>`
          : '';
        return `<div class="cs-deck-draw"><b>${escapeHtml(deck(d.deckId).name)}</b>`
          + `${d.pile !== null ? `<span class="cs-deck-sub">${escapeHtml(t('Pile', { n: d.pile }))}</span>` : ''}`
          + `${left ? `<span class="cs-deck-sub">${escapeHtml(left)}</span>` : ''}${pick}`
          + `<button type="button" class="cs-deck-btn" data-deck-draw="${escapeHtml(d.deckId)}" data-hero="${escapeHtml(d.heroes[0].id)}">${escapeHtml(t('Draw'))}</button></div>`;
      }).join('') + '</section>');
  }
  return out.join('');
}

/**
 * Draw the tab into `pane` and keep it current until destroyed.
 * @param {HTMLElement} pane
 * @returns {{destroy: () => void}}
 */
export function mountCardsTab(pane) {
  let alive = true;
  let seq = 0;
  let timer = null;
  let busy = false;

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

  // One alert line, put under the card or deck that was touched.
  const say = (near, text) => {
    pane.querySelector('.cs-deck-err')?.remove();
    if (!text) return;
    const p = document.createElement('p');
    p.className = 'cs-deck-err';
    p.setAttribute('role', 'alert');
    p.textContent = text;
    (near?.closest('.cs-deck-card, .cs-deck-draw') ?? pane.firstElementChild ?? pane).after(p);
  };

  const load = async ({ quiet = false } = {}) => {
    const mine = ++seq;
    if (!quiet) show(stateBlock(STATES.loading[0], t(STATES.loading[1]), t(STATES.loading[2])));
    const got = await askDecks({ op: 'hand' });
    if (!alive || mine !== seq) return;
    if (got.ok && got.hand) {
      if (!handSize(got.hand)) { show(stateBlock('layer-group', t('EmptyTitle'), t('Empty'))); return; }
      const root = document.createElement('div');
      root.className = `cs-deck-list${quiet ? '' : ' cs-settle'}`;
      root.innerHTML = handHtml(got.hand);
      show(root);
      return;
    }
    const s = STATES[got.error?.code];
    show(s ? stateBlock(s[0], t(s[1]), t(s[2])) : failed());
  };

  const act = async (btn, ask) => {
    if (busy) return;
    busy = true;
    btn.disabled = true;
    const got = await askDecks(ask);
    busy = false;
    if (!alive) return;
    if (!got.ok) {
      btn.disabled = false;
      say(btn, got.error?.message || t(got.error?.code === 'refused' ? 'Refused' : 'MoveFailed'));
      return;
    }
    load({ quiet: true });
  };

  const onClick = (ev) => {
    const move = ev.target.closest?.('[data-deck-move]');
    if (move && pane.contains(move)) {
      act(move, { op: 'move', verb: move.dataset.deckMove, deckId: move.dataset.deck, copyId: move.dataset.copy });
      return;
    }
    const draw = ev.target.closest?.('[data-deck-draw]');
    if (draw && pane.contains(draw)) {
      const pick = pane.querySelector(`[data-deck-hero="${CSS.escape(draw.dataset.deckDraw)}"]`);
      act(draw, { op: 'draw', deckId: draw.dataset.deckDraw, heroId: pick?.value || draw.dataset.hero });
    }
  };

  // An open tab refetches without flashing its list away.
  const onChanged = () => {
    clearTimeout(timer);
    timer = setTimeout(() => load({ quiet: true }), REFETCH_DELAY_MS);
  };
  const onUser = (user, connected) => { if (connected && user?.isGM) load({ quiet: true }); };
  pane.addEventListener('click', onClick);
  Hooks.on(DECKS_CHANGED_HOOK, onChanged);
  Hooks.on('userConnected', onUser);
  load();

  return {
    destroy() {
      alive = false;
      clearTimeout(timer);
      pane.removeEventListener('click', onClick);
      Hooks.off(DECKS_CHANGED_HOOK, onChanged);
      Hooks.off('userConnected', onUser);
    },
  };
}
