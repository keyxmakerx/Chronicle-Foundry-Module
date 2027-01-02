/**
 * Chronicle's card decks as the Satchel's Cards tab and Table tools' Cards
 * tab draw them, as pure view models.
 *
 * `GET /decks/hand` and `GET /decks/screen` (API-CONTRACT.md) are read
 * defensively and kept to what is drawn. A face-down card keeps only its id,
 * its deck and that it is face down, so nothing about it can be shown even if
 * a reply carried more. tools/test-decks-relay.mjs pins it.
 */

import { escapeHtml } from './_escape-html.mjs';

const ID = /^[A-Za-z0-9_-]{1,64}$/;
const NAME_MAX = 120;
const WORDS_MAX = 2000;
const LIST_CAP = 200;

const str = (v, max = NAME_MAX) => (typeof v === 'string' ? v.slice(0, max) : '');
const id = (v) => (typeof v === 'string' && ID.test(v) ? v : '');
const list = (v) => (Array.isArray(v) ? v.slice(0, LIST_CAP) : []);
const count = (v) => (Number.isFinite(v) && v >= 0 ? Math.trunc(v) : null);

/** Whether a string can be a deck, copy or hero id. */
export function isDeckId(v) {
  return id(v) !== '';
}

/** A card's face, or null when it has no name. */
export function cleanFace(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const name = str(raw.name).trim();
  if (!name) return null;
  return {
    name,
    kindKey: str(raw.kindKey, 32),
    words: str(raw.words, WORDS_MAX).trim(),
    corner: str(raw.corner, 16),
    sign: str(raw.sign, 32),
    rare: raw.rare === true,
    when: str(raw.when, 300).trim(),
  };
}

/**
 * One copy a player may know about. Face-down copies carry nothing else.
 * @returns {{id: string, deckId: string, faceUp: boolean, waiting: boolean, open: boolean, askFirst: boolean, face: object|null}|null}
 */
export function cleanCopy(raw, deckId = '') {
  const cid = id(raw?.id ?? raw?.copyId);
  if (!cid) return null;
  const did = id(raw?.deckId) || id(deckId);
  const face = raw?.faceUp === true ? cleanFace(raw.face) : null;
  if (!face) return { id: cid, deckId: did, faceUp: false, waiting: false, open: false, askFirst: false, face: null };
  return { id: cid, deckId: did, faceUp: true, waiting: raw.waiting === true, open: raw.open === true, askFirst: raw.askFirst === true, face };
}

const cards = (v) => list(v).map((c) => cleanCopy(c?.copy ?? c, c?.deckId)).filter(Boolean);

function cleanKinds(v) {
  return list(v).slice(0, 12).map((k) => ({ key: str(k?.key, 32), name: str(k?.name, 24) })).filter((k) => k.key && k.name);
}

/**
 * A deck's look, as Chronicle's card markup reads it: short strings only.
 * Chronicle's own markup turns each key into a class through its lookup
 * tables, so an unknown value draws as the list's first, never as itself.
 */
export function cleanLook(raw) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const b = r.back && typeof r.back === 'object' ? r.back : {};
  const k = (v) => str(v, 24);
  return {
    shape: k(r.shape), border: k(r.border), turn: k(r.turn), window: k(r.window), name: k(r.name),
    lettering: k(r.lettering), corner: k(r.corner), marker: k(r.marker), finish: k(r.finish),
    back: { pattern: k(b.pattern), colour: k(b.colour), words: str(b.words, 60), sign: k(b.sign) },
    kinds: list(r.kinds).slice(0, 12).map((x) => ({ key: str(x?.key, 32), name: str(x?.name, 24), colour: k(x?.colour), sign: k(x?.sign) }))
      .filter((x) => x.key && x.name),
  };
}

/**
 * The hand view, for the player it was read as.
 * @param {any} body
 */
export function cleanHand(body) {
  const decks = {};
  const raw = body?.decks && typeof body.decks === 'object' ? body.decks : {};
  for (const [k, d] of Object.entries(raw).slice(0, LIST_CAP)) {
    if (!id(k)) continue;
    decks[k] = { name: str(d?.name).trim() || '…', kinds: cleanKinds(d?.kinds), look: cleanLook(d?.look), discard: d?.discard === true,
      canPeek: d?.canPeek === true, showAll: d?.showAll === true };
  }
  const heroes = (v) => list(v).map((h) => ({ id: id(h?.id), name: str(h?.name).trim() })).filter((h) => h.id && h.name);
  return {
    decks,
    mine: list(body?.mine).map((s) => ({
      heroId: id(s?.heroId), name: str(s?.name).trim(), acts: s?.acts === true, hand: cards(s?.hand), play: cards(s?.play),
    })).filter((s) => s.name),
    party: list(body?.party).filter((p) => id(p?.deckId)).map((p) => ({
      deckId: p.deckId, pile: count(p.pile), hand: cards(p.hand), used: cards(p.used),
    })),
    table: list(body?.table).filter((t) => id(t?.deckId)).map((t) => ({
      deckId: t.deckId,
      cards: list(t.cards).map((c) => {
        const face = cleanFace(c?.face);
        return face && id(c?.copyId) ? { id: c.copyId, face } : null;
      }).filter(Boolean),
    })).filter((t) => t.cards.length),
    others: list(body?.others).filter((o) => id(o?.deckId)).map((o) => ({
      heroName: str(o.heroName).trim(), deckId: o.deckId, count: count(o.count) ?? 0,
      faces: list(o.faces).map(cleanFace).filter(Boolean),
    })).filter((o) => o.heroName),
    draws: list(body?.draws).filter((d) => id(d?.deckId)).map((d) => ({
      deckId: d.deckId, pile: count(d.pile), drawsLeft: count(d.drawsLeft), canDraw: d.canDraw === true,
      invited: d.invited === true, heroes: heroes(d.heroes),
    })),
    // The Director's asks to draw waiting for this player; `key` is the ask's
    // own id, new for each ask, so a client pops each one up once. `cards` are
    // the few an ask lets them pick from, by place; empty for a blind draw.
    asks: list(body?.asks).map((a) => ({ deckId: id(a?.deckId), deckName: str(a?.deckName).trim(), heroId: id(a?.heroId), key: id(a?.key),
      cards: list(a?.cards).slice(0, 5).filter((c) => Number.isInteger(c?.place) && c.place > 0)
        .map((c) => ({ place: c.place, face: c.gone === true ? null : cleanFace(c.face) })) }))
      .filter((a) => a.deckId && a.heroId && a.key),
  };
}

/** How many cards a hand view would draw, to tell an empty tab. */
export function handSize(h) {
  if (!h) return 0;
  const n = (a) => a.reduce((s, x) => s + x, 0);
  return n(h.mine.map((s) => s.hand.length + s.play.length)) + n(h.party.map((p) => p.hand.length + p.used.length))
    + n(h.table.map((t) => t.cards.length)) + n(h.others.map((o) => o.count)) + h.draws.length;
}

/** The Director's decks. */
export function cleanScreen(body) {
  const decks = list(body?.decks).filter((d) => id(d?.id)).map((d) => ({
    id: d.id, name: str(d.name).trim() || '…', kind: str(d.kind, 16), kinds: cleanKinds(d.kinds), look: cleanLook(d.look),
    pile: count(d.pile) ?? 0, picked: d.picked === true,
    askable: list(d.askable).map((a) => ({ heroId: id(a?.heroId), userId: id(a?.userId), hero: str(a?.hero).trim(), player: str(a?.player).trim() }))
      .filter((a) => a.heroId && a.hero),
    asked: list(d.asked).map((a) => ({ userId: id(a?.userId), player: str(a?.player).trim() })).filter((a) => a.userId && a.player),
    drawn: list(d.drawn).map((s) => {
      const face = cleanFace(s?.face);
      return face && id(s?.copyId) ? { id: s.copyId, face } : null;
    }).filter(Boolean),
  }));
  const heroes = list(body?.heroes).map((h) => ({ id: id(h?.id), name: str(h?.name).trim() })).filter((h) => h.id && h.name);
  return { decks, heroes };
}

/**
 * The moves a player is offered on a card. A card in the party's hand cannot
 * be shown, since the whole party holds it. Putting a card back is offered
 * only where the deck allows it (`discard`), and Chronicle checks it again.
 */
export function playerMoves(copy, { acts, inHand, party = false, discard = false }) {
  if (!acts || !copy) return [];
  if (!copy.faceUp) return inHand ? ['turn'] : [];
  if (!inHand || copy.waiting) return [];
  return [...(!copy.open && !party ? ['play', 'show'] : ['play']), ...(discard ? ['discard'] : [])];
}

/**
 * One card, as markup. Every word from Chronicle is escaped. `buttons` are
 * `[verb, label]` pairs drawn as data-deck-move buttons.
 * @param {object} copy - from cleanCopy, or {id, face} for a table card
 * @param {{deckName?: string, kinds?: object[], back?: string, waiting?: string, buttons?: string[][]}} words
 */
export function cardHtml(copy, words = {}) {
  const deck = words.deckName ? `<span class="cs-deck-from">${escapeHtml(words.deckName)}</span>` : '';
  const btns = (words.buttons ?? []).map(([verb, label]) => `<button type="button" class="cs-deck-btn" data-deck-move="${escapeHtml(verb)}"`
    + ` data-deck="${escapeHtml(copy.deckId ?? '')}" data-copy="${escapeHtml(copy.id)}">${escapeHtml(label)}</button>`).join('');
  if (!copy.face) {
    return `<div class="cs-deck-card is-back" data-copy="${escapeHtml(copy.id)}"><i class="fa-solid fa-layer-group" aria-hidden="true"></i>`
      + `<span class="cs-deck-back">${escapeHtml(words.back ?? '')}</span>${deck}${btns ? `<div class="cs-deck-acts">${btns}</div>` : ''}</div>`;
  }
  const f = copy.face;
  const kind = (words.kinds ?? []).find((k) => k.key === f.kindKey);
  return `<div class="cs-deck-card${f.rare ? ' is-rare' : ''}${copy.waiting ? ' is-waiting' : ''}" data-copy="${escapeHtml(copy.id)}">`
    + `<div class="cs-deck-top"><b class="cs-deck-name">${escapeHtml(f.name)}</b>`
    + `${f.corner ? `<span class="cs-deck-corner">${escapeHtml(f.corner)}</span>` : ''}</div>`
    + `${kind ? `<span class="cs-deck-kind">${escapeHtml(kind.name)}</span>` : ''}`
    + `${f.words ? `<p class="cs-deck-words">${escapeHtml(f.words)}</p>` : ''}`
    + `${f.when ? `<p class="cs-deck-when">${escapeHtml(f.when)}</p>` : ''}`
    + `${copy.waiting && words.waiting ? `<p class="cs-deck-wait">${escapeHtml(words.waiting)}</p>` : ''}`
    + `${deck}${btns ? `<div class="cs-deck-acts">${btns}</div>` : ''}</div>`;
}
