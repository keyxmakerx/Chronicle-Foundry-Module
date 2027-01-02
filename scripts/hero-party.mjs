/**
 * The strip across the top while heroes are being made: a seat for each
 * player with their builder open, its picks as they are made, and how many
 * are left. Everyone in the world sees it; it goes when the last hero is
 * made. Rules and trust: _hero-party.mjs.
 */
import { PARTY_MSG, PartySeats, seatFromDraft, sharedSkills } from './_hero-party.mjs';
import { escapeHtml } from './_escape-html.mjs';
import { CHANNEL } from './moments.mjs';

const t = (key, data) => (data ? game.i18n.format(`CHRONICLE.Build.Party.${key}`, data) : game.i18n.localize(`CHRONICLE.Build.Party.${key}`));
const seats = new PartySeats();
/** At most one message this often, so quick picks don't flood the table. */
const SEND_MS = 500;
let mine = null;
let timer = null;
let openSeat = '';

function send() {
  clearTimeout(timer);
  timer = null;
  if (mine) game.socket.emit(CHANNEL, { type: PARTY_MSG.SEAT, seat: mine });
}

function keepMine(seat) {
  mine = seat;
  seats.heard({ type: PARTY_MSG.SEAT, seat }, game.user);
  draw();
}

/** My builder said what my hero is so far. */
export function tellMySeat(draft) {
  const first = !mine;
  keepMine(seatFromDraft(draft, (label) => t('Homebrew', { label: label || t('Pick') })));
  if (first) {
    // Those who are already making one say so again for me.
    game.socket.emit(CHANNEL, { type: PARTY_MSG.HELLO });
    send();
  } else timer ??= setTimeout(send, SEND_MS);
}

/** My builder closed. A made hero keeps its seat, saying Ready, until the others are done. */
export function closeMySeat({ made = false } = {}) {
  if (!mine || mine.made) return;
  if (made) {
    keepMine({ ...mine, made: true, left: 0 });
    send();
    return;
  }
  clearTimeout(timer);
  timer = null;
  mine = null;
  seats.leave(game.user.id);
  game.socket.emit(CHANNEL, { type: PARTY_MSG.GONE });
  draw();
}

const userName = (id) => game.users.get(id)?.name ?? '';

function seatHtml(s) {
  const what = [s.ancestry, s.cls].filter(Boolean).join(' ') || t('Starting');
  const state = s.made ? t('Ready') : s.left ? t('Left', { n: s.left }) : t('Done');
  const face = s.picture ? `<img src="${escapeHtml(s.picture)}" alt="">` : '<span><i class="fa-solid fa-user" aria-hidden="true"></i></span>';
  return `<button type="button" class="chronicle-party-seat${s.me ? ' is-me' : ''}" data-seat="${escapeHtml(s.userId)}" aria-expanded="${openSeat === s.userId}">
    ${face}<span><b>${escapeHtml(s.name || (s.me ? t('Yours') : userName(s.userId)))}</b><small>${escapeHtml(what)}</small>
    <small class="${s.made || !s.left ? 'is-ready' : 'is-left'}">${escapeHtml(state)}${s.me || !s.name ? '' : ` · ${escapeHtml(userName(s.userId))}`}</small></span></button>`;
}

function moreHtml(s, all) {
  const skills = sharedSkills(s, all).map(({ skill, also }) => escapeHtml(skill)
    + (also.length ? ` <em>${escapeHtml(t('Too', { names: also.map((o) => (o.me ? t('You') : userName(o.userId))).join(', ') }))}</em>` : ''));
  return `<div class="chronicle-party-more"><div><small>${escapeHtml(t('Kit'))}</small>${escapeHtml(s.kit.join(', ') || t(s.left ? 'NotYet' : 'NoKit'))}</div>
    <div><small>${escapeHtml(t('Skills'))}</small>${skills.join(', ') || escapeHtml(t('NotYet'))}</div></div>`;
}

function draw() {
  const all = seats.shown(game.user.id);
  let strip = document.getElementById('chronicle-hero-party');
  if (!all.length) {
    strip?.remove();
    openSeat = '';
    // The table is done; a seat left saying Ready would start the next one.
    if (mine?.made) mine = null;
    if (![...seats.seats.values()].some((s) => !s.made)) seats.seats.clear();
    return;
  }
  if (!strip) {
    strip = document.createElement('section');
    strip.id = 'chronicle-hero-party';
    strip.setAttribute('aria-label', t('Title'));
    strip.addEventListener('click', (ev) => {
      const id = ev.target.closest('[data-seat]')?.dataset.seat;
      if (!id) return;
      openSeat = openSeat === id ? '' : id;
      draw();
      strip.querySelector(`[data-seat="${CSS.escape(id)}"]`)?.focus();
    });
    document.body.append(strip);
  }
  const more = all.find((s) => s.userId === openSeat);
  const held = strip.contains(document.activeElement) ? document.activeElement.dataset.seat : '';
  strip.innerHTML = `<div class="chronicle-party-seats">${all.map(seatHtml).join('')}</div>${more ? moreHtml(more, all) : ''}`;
  if (held) strip.querySelector(`[data-seat="${CSS.escape(held)}"]`)?.focus();
  const right = document.getElementById('ui-right') ?? document.getElementById('sidebar');
  const edge = right?.getBoundingClientRect?.().left || window.innerWidth;
  strip.style.right = `${Math.max(8, window.innerWidth - edge + 8)}px`;
}

export function registerHeroParty() {
  game.socket.on(CHANNEL, (data, senderId) => {
    if (typeof data?.type !== 'string' || !data.type.startsWith('heroparty:')) return;
    const sender = game.users.get(senderId);
    if (!sender) return;
    if (data.type === PARTY_MSG.HELLO) { timer ??= mine ? setTimeout(send, SEND_MS) : null; return; }
    if (seats.heard(data, sender)) draw();
  });
  Hooks.on('userConnected', (user, connected) => { if (!connected && seats.leave(user.id)) draw(); });
}
