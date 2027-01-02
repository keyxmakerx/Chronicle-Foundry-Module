/**
 * The Director's cards on the one screen, as pure decisions: what Chronicle's
 * replies are kept to, what the one button says for the deck, hero and card
 * that are picked, and which calls it makes.
 * tools/test-cards-director.mjs pins it.
 */

import { cleanFace, cleanScreen, isDeckId } from './_deck-view.mjs';

const LIST_CAP = 200;
const list = (v) => (Array.isArray(v) ? v.slice(0, LIST_CAP) : []);
const str = (v, max = 120) => (typeof v === 'string' ? v.slice(0, max).trim() : '');
const id = (v) => (isDeckId(v) ? v : '');

/** How many cards "pick one of three" offers. */
export const OFFER = 3;

/**
 * The decks, heroes, open asks and every card that is out.
 * `held` are the cards the Director drew and nobody else sees.
 */
export function cleanBoard(body) {
  const { decks, heroes } = cleanScreen(body);
  const raw = new Map(list(body?.heroes).map((h) => [h?.id, h]));
  const askable = new Set(decks.flatMap((d) => d.askable.map((a) => a.heroId)));
  const out = list(body?.out).map((o) => ({
    heroId: id(o?.heroId), name: str(o?.name),
    cards: list(o?.cards).map((c) => {
      const face = cleanFace(c?.face);
      return face && id(c?.copyId) && id(c?.deckId)
        ? { id: c.copyId, deckId: c.deckId, face, status: str(c.status), canReveal: c.canReveal === true } : null;
    }).filter(Boolean),
  })).filter((o) => o.cards.length);
  return {
    decks,
    // A Chronicle from before `player` still says who can be asked per deck.
    heroes: heroes.map((h) => ({ ...h, player: typeof raw.get(h.id)?.player === 'boolean' ? raw.get(h.id).player : askable.has(h.id) })),
    held: decks.flatMap((d) => d.drawn.map((c) => ({ id: c.id, deckId: d.id, face: c.face }))),
    asks: list(body?.asks).map((a) => ({
      deckId: id(a?.deckId), userId: id(a?.userId), heroId: id(a?.heroId), words: str(a?.words, 300),
      cards: list(a?.cards).slice(0, OFFER).map(cleanFace).filter(Boolean),
    })).filter((a) => a.deckId && a.userId && a.words),
    out,
    // `peeks` is whether any deck lets players peek, so the room matters.
    peeks: body?.peeks === true,
    sameRoom: body?.sameRoom === true,
  };
}

/** A whole deck face up, for choosing a card from. */
export function cleanChooser(body) {
  return list(body?.cards).map((c) => {
    const face = cleanFace(c?.face);
    return face && id(c?.cardId) ? { id: c.cardId, face, left: Number.isInteger(c.left) && c.left > 0 ? c.left : 0, where: str(c.where) } : null;
  }).filter(Boolean);
}

/**
 * A pick made possible again: a deck, hero or card that is gone falls back to
 * the first deck, the Director, and any card.
 * @param {{deck: string, who: string, how: string, card: string, cardName: string}} pick - `who` is 'me', 'all' or a hero
 */
export function settle(board, pick) {
  const deck = board.decks.some((d) => d.id === pick.deck) ? pick.deck : board.decks[0]?.id ?? '';
  const who = pick.who === 'me' || (pick.who === 'all' && board.heroes.length > 1) || board.heroes.some((h) => h.id === pick.who) ? pick.who : 'me';
  const played = playable(board, who);
  const how = (pick.how === 'three' && !played.length) || (pick.how === 'one' && who === 'all') ? 'any' : pick.how;
  const keep = how === 'one' && deck === pick.deck && pick.card;
  return { deck, who, how, card: keep ? pick.card : '', cardName: keep ? pick.cardName : '' };
}

/** The heroes a pick reaches whose player can be asked. */
export function playable(board, who) {
  return board.heroes.filter((h) => h.player && (who === 'all' || h.id === who));
}

/** The ways of choosing a card that make sense for who draws. */
export function ways(board, pick) {
  return ['any', ...(pick.who === 'all' ? [] : ['one']), ...(playable(board, pick.who).length ? ['three'] : [])];
}

/**
 * What the button, the quiet word beside it and the line under them say, as
 * language keys under CHRONICLE.Decks.Dir; `ask` is a button that asks
 * players rather than giving. `ready` is false while a card
 * still has to be chosen.
 */
export function wording(board, pick) {
  const { who, how, card, cardName } = pick;
  const hero = board.heroes.find((h) => h.id === who)?.name ?? '';
  const ready = how !== 'one' || !!card;
  const data = { hero, card: cardName };
  const one = how === 'one' && card;
  const line = !ready ? 'PressACard' : null;
  if (who === 'me') return { ready, data, go: one ? 'Take' : 'Draw', give: '', line: line ?? (how === 'one' ? 'ComesToYou' : 'OnlyYou') };
  const all = who === 'all';
  const giveKey = all ? 'GiveAll' : one ? 'GiveCard' : 'GiveOne';
  if (!playable(board, who).length) return { ready, data, go: giveKey, give: '', line: line ?? (all ? 'NobodyPlaysAny' : 'NobodyPlays') };
  if (how === 'three') return { ready, data, ask: true, go: all ? 'AskAllPick' : 'AskPick', give: '', line: all ? 'EachPicks' : 'Picks' };
  return { ready, data, ask: true, go: all ? 'AskAll' : 'Ask', give: giveKey, line: line ?? (one ? 'NotTold' : all ? 'EachDraws' : 'Draws') };
}

/**
 * The calls a press makes, in order. Giving any card is a draw and then a
 * deal of that copy, so its second step names the copy the first one took:
 * `deal` is the hero it goes to.
 * @param {boolean} asking - ask the players, rather than give
 * @returns {{path: string, body: object, hero?: string, deal?: string}[]}
 */
export function calls(board, pick, asking) {
  const at = `/decks/${pick.deck}`;
  const card = pick.how === 'one' ? pick.card : '';
  if (pick.who === 'me') {
    return [card ? { path: `${at}/deal-card`, body: { cardId: card, to: 'me' } } : { path: `${at}/draw`, body: { count: 1 } }];
  }
  if (asking) {
    return playable(board, pick.who).map((h) => ({
      path: `${at}/ask`, hero: h.name,
      body: { heroId: h.id, ...(card ? { cardId: card } : {}), ...(pick.how === 'three' ? { offer: OFFER } : {}) },
    }));
  }
  return board.heroes.filter((h) => pick.who === 'all' || h.id === pick.who).map((h) => (card
    ? { path: `${at}/deal-card`, hero: h.name, body: { cardId: card, to: 'hand', heroId: h.id } }
    : { path: `${at}/draw`, hero: h.name, body: { count: 1 }, deal: h.id }));
}
