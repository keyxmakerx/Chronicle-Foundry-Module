/**
 * Chronicle Sync - the evening, on the one screen
 *
 * How the Director ends the night. Chronicle keeps the evening: what
 * happened, how each thing ended, and that the night is over. Foundry shows
 * it, and lets everyone's map stop as a picture (night.mjs). Nothing of the
 * evening is written to a Foundry document but the words everyone is meant
 * to see on that picture.
 */

import { dateLine, isActiveGM } from './moments.mjs';
import { NIGHT_RESUMED, nightShowing, nightUp, openNight, opensNext, resumeNight, showNight } from './night.mjs';
import { isRouteMissing } from './_roll-relay.mjs';
import { ROOMY_FROM, WIDE_FROM, askedNext, askedNow, asks, layAcross, openCount, unanswered } from './_screen-night.mjs';
import { getSetting } from './settings.mjs';
import { escapeHtml as esc } from './_escape-html.mjs';

const CHANGED = 'chronicleEveningChanged';
/** How long what we know of tonight may stand before it is asked for again. */
const FRESH_MS = 60_000;
const SAVE_MS = 600;
const MAX = Object.freeze({ where: 100, forNextTime: 240 });

const t = (key, data) => (data ? game.i18n.format(`CHRONICLE.Evening.${key}`, data) : game.i18n.localize(`CHRONICLE.Evening.${key}`));
const clock = (iso) => new Date(iso).toLocaleTimeString(game.i18n.lang, { hour: 'numeric', minute: '2-digit' });
const nameOf = (m) => (m.kind === 'lines' ? t(m.count === 1 ? 'OneLine' : 'Lines', { n: m.count }) : m.name);

/**
 * @param {() => import('./api-client.mjs').ChronicleAPI|null} getApi
 * @param {import('./_screen-life.mjs').Life} life
 */
export function nightPanel(getApi, life) {
  /** Tonight as Chronicle has it; null with none. */
  let ev = null;
  /** '', 'none' (no game night today), 'old' (this Chronicle can't) or 'error'. */
  let why = '';
  let askedAt = 0;
  let loading = null;
  /** What is being typed, until Chronicle has it. */
  const typed = {};
  let timer = null;
  /** Whether the last end made a picture, for the words after it. */
  let pictured = false;
  /** The Director's choice to open next time from the picture; null until they change it here. */
  let opens = null;
  let queue = Promise.resolve();

  const url = (rest = '') => `/game-nights/${encodeURIComponent(ev.sessionId)}/evening${rest}`;
  const take = (next) => { ev = next ?? null; why = ev ? '' : 'none'; Hooks.callAll(CHANGED); };

  function load() {
    const api = getApi();
    if (!api) return Promise.resolve();
    askedAt = Date.now();
    loading ??= api.get('/evening').then((got) => take(got?.evening)).catch((err) => {
      why = isRouteMissing(err) ? 'old' : 'error';
      if (why === 'error') console.warn('Chronicle Sync | The evening could not be read', err);
      Hooks.callAll(CHANGED);
    }).finally(() => { loading = null; });
    return loading;
  }
  const freshen = () => { if (!loading && Date.now() - askedAt > FRESH_MS) load(); };

  /** One change at a time; what came back is what is shown. */
  function change(work) {
    queue = queue.then(work).catch(async (err) => {
      console.warn('Chronicle Sync | The evening could not be changed', err);
      ui.notifications.warn(err?.data?.message || err?.serverMessage || t('Failed'));
      await load();
    });
    return queue;
  }

  /** Send what is typed, if anything is. */
  async function saveTyped() {
    clearTimeout(timer);
    timer = null;
    if (!ev || !Object.keys(typed).length) return;
    const sent = { ...typed };
    const got = await getApi().put(url(), { date: ev.date, ...sent });
    for (const [k, v] of Object.entries(sent)) if (typed[k] === v) delete typed[k];
    take(got.evening);
  }

  const end = (withPicture) => change(async () => {
    const where = (typed.where ?? ev.where).trim();
    if (withPicture && !isActiveGM()) { ui.notifications.warn(game.i18n.localize('CHRONICLE.Night.Errors.NotActiveGM')); return; }
    if (withPicture && !where) { ui.notifications.warn(t('NeedWhere')); return; }
    await saveTyped();
    const night = { n: ev.number, when: dateLine(), title: where, line: ev.forNextTime, opens: opens ?? opensNext(), night: `${ev.sessionId}:${ev.date}` };
    const got = await getApi().post(url('/end'), { date: ev.date });
    pictured = withPicture && await showNight(night);
    take(got.evening);
  });

  const keepPlaying = () => change(async () => {
    const got = await getApi().post(url('/keep-playing'), { date: ev.date });
    pictured = false;
    take(got.evening);
    resumeNight(`${ev.sessionId}:${ev.date}`);
  });

  // The picture's own button: the same change of mind, made from the other side.
  life.hook(NIGHT_RESUMED, async (night) => {
    if (!isActiveGM() || !night) return;
    if (!ev) await load();
    if (ev?.endedAt && night === `${ev.sessionId}:${ev.date}`) keepPlaying();
  });

  function line() {
    freshen();
    if (!ev) return t(why === 'none' ? 'NoneShort' : 'Line');
    if (ev.endedAt) return t('Played', { n: ev.number });
    const from = ev.moments[0]?.at;
    if (!from) return t('Quiet');
    return ev.open ? t('SinceOpen', { time: clock(from), n: ev.open }) : t('SinceReady', { time: clock(from) });
  }

  // ---- Drawing

  function ask(m, where) {
    const q = t(m.kind === 'fight' ? 'AskFight' : 'AskTest', { name: m.name });
    return `<div class="cs-ev-ask ${where}" role="group" aria-label="${esc(q)}"><span>${esc(q)}</span><div class="cs-ev-ws">${m.choices.map((c, i) => `<button type="button" class="cs-ev-w" data-answer="${i}" data-key="${esc(m.key)}" aria-pressed="${m.answer === c}">${esc(c)}</button>`).join('')}</div></div>`;
  }

  function moment(m, chosen, at) {
    const q = asks(m);
    const open = unanswered(m);
    const on = q && m.key === chosen;
    const cls = ['cs-ev-m', q && 'is-q', open && 'is-open', on && 'is-on', m.leftOut && 'is-out', at?.down && 'is-down'].filter(Boolean).join(' ');
    const sub = q ? (open ? t('HowGo') : m.answer) : '';
    const out = m.leftOut ? t('LeftOut') : '';
    return `<li class="${cls}"${at ? ` style="left:${at.x}px"` : ''}>
      <button type="button" class="cs-ev-b" ${q ? `data-pick="${esc(m.key)}" aria-expanded="${on}"` : `data-out="${esc(m.key)}" aria-pressed="${!m.leftOut}" title="${esc(t(m.leftOut ? 'PutBack' : 'LeaveOut'))}"`}>
        <i></i><time datetime="${esc(m.at)}">${esc(clock(m.at))}</time><span><b>${esc(nameOf(m))}</b>${sub || out ? `<em>${esc([sub, out].filter(Boolean).join(', '))}</em>` : ''}</span></button>
      ${on && !at ? ask(m, 'is-in') + outWord(m) : ''}</li>`;
  }
  const outWord = (m) => `<button type="button" class="cs-ev-w cs-ev-o" data-out="${esc(m.key)}">${esc(t(m.leftOut ? 'PutBack' : 'LeaveOut'))}</button>`;

  const field = (key, name, hint) => `<label><span>${esc(t(name))}</span><input type="text" data-field="${key}" maxlength="${MAX[key]}" value="${esc(typed[key] ?? ev[key] ?? '')}" placeholder="${esc(t(hint))}"></label>`;

  /** Back to a picture the Director closed on their own screen. */
  const seeWord = () => (nightUp() ? `<button type="button" class="cs-ev-w" data-act="picture">${esc(t('SeePicture'))}</button>` : '');

  function html(width, chosen) {
    if (!ev) {
      const say = why === 'none' ? 'None' : why === 'old' ? 'Old' : why === 'error' ? 'Error' : 'Loading';
      const words = [why === 'error' ? `<button type="button" class="cs-ev-w" data-act="again">${esc(t('Again'))}</button>` : '',
        why ? `<button type="button" class="cs-ev-w" data-act="picture">${esc(t('OnlyPicture'))}</button>` : ''].join('');
      return `<p class="cs-ev-mut">${esc(t(say))}</p><div class="cs-ev-ws">${words}</div>`;
    }
    if (ev.endedAt) {
      return `<div class="cs-ev-big">${esc(t('Played', { n: ev.number }))}</div>
        <p class="cs-ev-mut">${esc(pictured || nightShowing(`${ev.sessionId}:${ev.date}`) ? t('AfterPicture') : t('After'))}</p>
        <div class="cs-ev-ws"><button type="button" class="cs-ev-w" data-act="page">${esc(t('OpenPage'))}</button><button type="button" class="cs-ev-w" data-act="keep">${esc(game.i18n.localize('CHRONICLE.Night.KeepPlaying'))}</button>${seeWord()}</div>`;
    }
    const ms = ev.moments;
    const across = layAcross(ms, width);
    const now = ms.find((m) => m.key === chosen);
    const facts = [ms.length ? t('From', { from: clock(ms[0].at), to: clock(new Date()) }) : '', ev.rolls ? t('Rolls', { n: ev.rolls }) : ''].filter(Boolean).join(', ');
    return `<div class="cs-ev-h"><span class="cs-ev-big">${esc(t('Night', { n: ev.number }))}</span><span class="cs-ev-mut">${esc(facts)}</span>${ms.some((m) => !asks(m)) ? `<span class="cs-ev-mut cs-ev-hint">${esc(t('Hint'))}</span>` : ''}</div>
      ${ms.length ? `<ol class="cs-ev-line"${across ? ` style="--w:${across.size}px"` : ''}>${ms.map((m, i) => moment(m, chosen, across?.places[i])).join('')}</ol>` : `<p class="cs-ev-mut cs-ev-empty">${esc(t('NoMoments'))}</p>`}
      ${across && ms.some(asks) ? `<div class="cs-ev-under">${now ? ask(now, 'is-under') + outWord(now) : ''}</div>` : ''}
      <div class="cs-ev-f">${field('where', 'Where', 'WhereHint')}${field('forNextTime', 'Next', 'NextHint')}</div>
      <div class="cs-ev-go-row"><span class="cs-ev-mut">${esc(openCount(ms) ? t('LeftOpen', { n: openCount(ms) }) : ms.some(asks) ? t('AllAnswered') : '')}</span>
        <label class="cs-ev-c"><input type="checkbox" data-opens${opens ?? opensNext() ? ' checked' : ''}>${esc(t('Opens'))}</label>
        <button type="button" class="cs-ev-go" data-act="end">${esc(game.i18n.localize('CHRONICLE.Night.End.Go'))}</button>
        <button type="button" class="cs-ev-w" data-act="skip">${esc(t('Skip'))}</button>${seeWord()}</div>`;
  }

  /** What had focus, so a redraw gives it back; an answer that moved on to the next question goes to its first choice. */
  const focusKey = (el) => {
    const d = el?.dataset ?? {};
    return d.field ? `[data-field="${d.field}"]` : d.act ? `[data-act="${d.act}"]` : d.answer ? `[data-answer="${d.answer}"][data-key="${CSS.escape(d.key)}"]`
      : d.pick ? `[data-pick="${CSS.escape(d.pick)}"]` : d.out ? `[data-out="${CSS.escape(d.out)}"]` : 'opens' in d ? '[data-opens]' : '';
  };

  function mount(el) {
    let chosen = '';
    let gone = false;
    const box = document.createElement('div');
    box.className = 'cs-ev';
    el.replaceChildren(box);
    let width = 0;

    const draw = () => {
      if (gone) return;
      const had = box.contains(document.activeElement) ? document.activeElement : null;
      const back = focusKey(had);
      const sel = had?.matches?.('[data-field]') ? [had.selectionStart, had.selectionEnd] : null;
      if (chosen !== 'none') chosen = askedNow(ev?.moments, chosen);
      box.classList.toggle('is-wide', !!layAcross(ev?.moments, width));
      box.classList.toggle('is-broad', width >= WIDE_FROM);
      box.classList.toggle('is-roomy', width >= ROOMY_FROM);
      box.innerHTML = html(width, chosen);
      if (!back) return;
      const to = box.querySelector(back) ?? box.querySelector('.cs-ev-ask [data-answer]') ?? box.querySelector('.cs-ev-go, [data-act]');
      to?.focus({ preventScroll: true });
      if (sel) to?.setSelectionRange?.(...sel);
    };
    const size = new ResizeObserver(([e]) => {
      const was = width;
      width = Math.round(e.contentRect.width);
      if (was !== width && Math.max(was, width) >= WIDE_FROM) draw();
    });

    const click = async (e) => {
      const b = e.target.closest('button');
      if (!b || !box.contains(b)) return;
      const { pick, out, answer, key, act } = b.dataset;
      if (pick) { chosen = chosen === pick ? 'none' : pick; draw(); return; }
      if (out) {
        await change(async () => {
          const keys = new Set(ev.moments.filter((m) => m.leftOut).map((m) => m.key));
          if (!keys.delete(out)) keys.add(out);
          take((await getApi().put(url(), { date: ev.date, leftOut: [...keys] })).evening);
        });
      } else if (answer) {
        await change(async () => {
          const m = ev.moments.find((x) => x.key === key);
          const next = m?.choices[Number(answer)];
          if (!next) return;
          const clearing = m.answer === next;
          const got = (await getApi().post(url('/answer'), { date: ev.date, key, answer: clearing ? '' : next })).evening;
          if (!clearing) chosen = askedNext(got.moments, key);
          take(got);
        });
      } else if (act === 'end') {
        if (!(typed.where ?? ev.where).trim()) box.querySelector('[data-field="where"]')?.focus();
        await end(true);
      } else if (act === 'skip') await end(false);
      else if (act === 'keep') await keepPlaying();
      else if (act === 'again') await load();
      else if (act === 'picture') openNight();
      else if (act === 'page') window.open(`${getSetting('apiUrl').replace(/\/+$/, '')}/campaigns/${encodeURIComponent(getSetting('campaignId'))}/sessions/${encodeURIComponent(ev.sessionId)}?date=${encodeURIComponent(ev.date)}`, '_blank', 'noopener');
    };
    const input = (e) => {
      const key = e.target.dataset?.field;
      if (!key) return;
      typed[key] = e.target.value;
      clearTimeout(timer);
      timer = setTimeout(() => saveTyped().catch((err) => console.warn('Chronicle Sync | The evening is not saved yet', err)), SAVE_MS);
    };
    const changed = (e) => { if (e.target.matches('[data-opens]')) opens = e.target.checked; };
    box.addEventListener('click', click);
    box.addEventListener('input', input);
    box.addEventListener('change', changed);
    const hook = Hooks.on(CHANGED, draw);
    size.observe(box);
    draw();
    load();
    return () => {
      gone = true;
      size.disconnect();
      Hooks.off(CHANGED, hook);
      if (timer) saveTyped().catch((err) => console.warn('Chronicle Sync | The evening could not be saved', err));
    };
  }

  return {
    id: 'night', who: 'gm', name: 'CHRONICLE.Evening.Name', icon: 'fa-moon', width: 620,
    hooks: [CHANGED, 'deleteCombat'],
    has: () => !!getSetting('apiUrl') && !!getSetting('campaignId'),
    chip: () => { freshen(); return `<i class="fa-solid fa-moon" aria-hidden="true"></i><span>${esc(ev?.endedAt ? t('Played', { n: ev.number }) : game.i18n.localize('CHRONICLE.Night.End.Title'))}</span>`; },
    line,
    mount,
  };
}
