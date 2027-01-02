/**
 * The hand of cards on the table, as pure view models: which cards sit in the
 * fan, which decks are piles to draw from, where each card sits in the fan,
 * what the quiet words under an opened card are, and which cards are new
 * since the last look (those travel in from their pile).
 *
 * Reads only what _deck-view.mjs has already cleaned. tools/test-card-hand.mjs
 * pins it.
 */

import { playerMoves } from './_deck-view.mjs';

/** Spacing of the fan, in pixels and degrees, as the signed mockup has it. */
export const FAN = Object.freeze({ gap: 66, tilt: 6, drop: 5, most: 9 });

/** The open view's size in Chronicle's card markup, and the fan's. */
export const SIZES = Object.freeze({ fan: 'hand', open: 'open' });

/**
 * A player's fan: the cards in their heroes' hands and the party's hands.
 * Cards already in play stay where Chronicle puts them (the table), not here.
 * @param {ReturnType<import('./_deck-view.mjs').cleanHand>} h
 * @returns {{copy: object, deckId: string, who: string, acts: boolean, party: boolean}[]}
 */
export function playerFan(h) {
  if (!h) return [];
  const out = [];
  for (const s of h.mine) {
    for (const copy of s.hand) out.push({ copy, deckId: copy.deckId, who: s.name, acts: s.acts, party: false });
  }
  for (const p of h.party) {
    for (const copy of p.hand) out.push({ copy: { ...copy, deckId: copy.deckId || p.deckId }, deckId: copy.deckId || p.deckId, who: '', acts: true, party: true });
  }
  return out;
}

/**
 * The decks a player may draw from now, as piles.
 * @returns {{deckId: string, name: string, pile: number|null, heroes: {id: string, name: string}[], look: object}[]}
 */
export function playerPiles(h) {
  if (!h) return [];
  return h.draws.filter((d) => d.canDraw && d.heroes.length).map((d) => {
    const ask = (h.asks ?? []).find((a) => a.deckId === d.deckId) ?? null;
    return {
      deckId: d.deckId, name: h.decks[d.deckId]?.name ?? '…', pile: d.pile, heroes: d.heroes, look: h.decks[d.deckId]?.look ?? null,
      askedFor: ask && d.heroes.some((x) => x.id === ask.heroId) ? ask.heroId : '',
    };
  });
}

/** At most this many of the Director's decks lie on the table as piles. */
export const MOST_PILES = 6;

/**
 * The Director's piles and the cards they have drawn and not yet dealt. The
 * decks picked for Chronicle's Card decks section are the piles when there
 * are any; a drawn card shows whichever deck it came from.
 * @param {ReturnType<import('./_deck-view.mjs').cleanScreen>} s
 */
export function directorView(s) {
  if (!s) return { piles: [], fan: [], heroes: [] };
  const picked = s.decks.filter((d) => d.picked);
  const piles = (picked.length ? picked : s.decks).slice(0, MOST_PILES).map((d) => ({
    deckId: d.id, name: d.name, pile: d.pile, heroes: [], look: d.look, askable: d.askable ?? [], asked: d.asked ?? [],
  }));
  const fan = s.decks.flatMap((d) => d.drawn.map((c) => ({
    copy: { id: c.id, deckId: d.id, faceUp: true, waiting: false, open: false, askFirst: false, face: c.face },
    deckId: d.id, who: '', acts: true, party: false,
  })));
  return { piles, fan, heroes: s.heroes };
}

/**
 * Where each of `n` cards sits in the fan, from the middle out: a sideways
 * step, a little drop toward the ends and a tilt. Past `FAN.most` cards the
 * step shrinks so the fan keeps its width.
 * @returns {{x: number, y: number, r: number}[]}
 */
export function fanSpots(n) {
  const count = Math.max(0, Math.trunc(n) || 0);
  const mid = (count - 1) / 2;
  const squeeze = count > FAN.most ? (FAN.most - 1) / (count - 1) : 1;
  return Array.from({ length: count }, (_, i) => {
    const off = (i - mid) * squeeze;
    return { x: Math.round(off * FAN.gap), y: Math.round(off * off * FAN.drop), r: Math.round(off * FAN.tilt * 10) / 10 };
  });
}

/** How wide the fan is, card to card, for a card `cardW` wide. */
export function fanWidth(n, cardW) {
  const spots = fanSpots(n);
  if (!spots.length) return 0;
  return spots[spots.length - 1].x - spots[0].x + cardW;
}

/**
 * How far the fan's lowest card reaches below a straight row, for a card
 * `cardW` wide: its drop plus the outer corner its tilt swings down. The hand
 * grows by this much so its spot over the hotbar counts the lowest card.
 */
export function fanDepth(n, cardW) {
  return fanSpots(n).reduce((most, s) =>
    Math.max(most, s.y + Math.ceil(Math.abs(Math.sin((s.r * Math.PI) / 180)) * cardW / 2)), 0);
}

/**
 * The quiet words under an opened card, as [verb, label key] pairs. A
 * player's come from what Chronicle lets them do; the Director deals.
 * @param {{copy: object, acts: boolean, party: boolean}} card
 * On a deck whose Show reaches the whole campaign (`showAll`) the word says so.
 * @param {{director: boolean, discard?: boolean, showAll?: boolean, heroes?: {id: string, name: string}[]}} o
 * @returns {{verb: string, key: string, heroId?: string, name?: string}[]}
 */
export function openWords(card, { director, discard = false, showAll = false, heroes = [] }) {
  if (!card?.copy) return [];
  if (director) {
    return [
      ...heroes.map((h) => ({ verb: 'deal-hero', key: 'DealTo', heroId: h.id, name: h.name })),
      { verb: 'deal-table', key: 'OnTable' },
      { verb: 'put-back', key: 'PutBack' },
    ];
  }
  const label = { turn: 'TurnOver', play: card.copy.askFirst ? 'AskToPlay' : 'Play', show: showAll ? 'ToTable' : 'Show', discard: 'PutBack' };
  return playerMoves(card.copy, { acts: card.acts, inHand: true, party: card.party, discard })
    .map((verb) => ({ verb, key: label[verb] }));
}

/** The ids in `cards` that were not in `before` (a Set), in fan order. */
export function arrivals(before, cards) {
  if (!before) return [];
  return cards.map((c) => c.copy.id).filter((cid) => !before.has(cid));
}

/**
 * Where the hand goes when the person has not put it anywhere: centred over
 * the hotbar, its fan clear of it.
 */
export function handSpot(box, viewport, hotbarTop = null) {
  const bottom = Number.isFinite(hotbarTop) ? hotbarTop : viewport.height - 70;
  return { x: Math.round((viewport.width - box.width) / 2), y: Math.round(bottom - box.height - 12) };
}

/**
 * How the decks to draw from lie: one deck is a plain pile; several are
 * fanned to choose from, and the chosen one is then a plain pile with a way
 * back to the others. A chosen deck that is no longer offered is forgotten.
 * @param {{deckId: string}[]} piles
 * @param {string|null} chosen
 * @returns {{mode: 'none'}|{mode: 'pile', pile: object, others: boolean}|{mode: 'fan', piles: object[]}}
 */
export function deckLayout(piles, chosen) {
  if (!piles?.length) return { mode: 'none' };
  if (piles.length === 1) return { mode: 'pile', pile: piles[0], others: false };
  const pick = chosen ? piles.find((p) => p.deckId === chosen) : null;
  return pick ? { mode: 'pile', pile: pick, others: true } : { mode: 'fan', piles };
}

/**
 * The first ask to draw this client has not popped up yet, or null. Only an
 * ask on a deck the player may draw from now pops up.
 * @param {{deckId: string, heroId: string, key: string}[]} asks
 * @param {Set<string>} seen
 * @param {{deckId: string}[]} piles
 */
export function freshAsk(asks, seen, piles) {
  return (asks ?? []).find((a) => !seen.has(a.key) && piles.some((p) => p.deckId === a.deckId)) ?? null;
}

/**
 * The Director's words on a pile: draw a card to look at first, ask a hero's
 * player to draw, or take an open ask back.
 * @returns {{verb: 'draw'|'ask'|'take-back', heroId?: string, userId?: string, hero?: string, player?: string}[]}
 */
export function pileWords(pile) {
  // Match an open ask to its player by id; a Chronicle that sends no id on
  // askable entries leaves only the name, which two players may share.
  const ids = new Set((pile?.asked ?? []).map((a) => a.userId));
  const names = new Set((pile?.asked ?? []).map((a) => a.player));
  const isAsked = (a) => (a.userId ? ids.has(a.userId) : Boolean(a.player) && names.has(a.player));
  return [
    { verb: 'draw' },
    ...(pile?.askable ?? []).filter((a) => !isAsked(a)).map((a) => ({ verb: 'ask', heroId: a.heroId, hero: a.hero, player: a.player })),
    ...(pile?.asked ?? []).map((a) => ({ verb: 'take-back', userId: a.userId, player: a.player })),
  ];
}
