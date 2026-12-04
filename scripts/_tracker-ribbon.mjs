/**
 * The tracker ribbon's rules, as pure functions: which trackers show as
 * chips, what a chip says, pins, and the quick-roll box's keys and the "/"
 * shortcut's guard. tools/test-tracker-ribbon.mjs pins them.
 */

/** Chips shown before the rest fold into a "+N" chip, on a wide screen. */
export const CHIP_LIMIT = 5;

/** Space the ribbon's fixed parts (grip, pill, asks, die) take, and one chip's share. */
const FIXED_PX = 260;
const CHIP_PX = 170;

/**
 * How many chips fit a viewport: at least one, never more than CHIP_LIMIT.
 * @param {number} width
 */
export function chipLimit(width) {
  const w = Number.isFinite(width) ? width : 0;
  return Math.max(1, Math.min(CHIP_LIMIT, Math.floor((w - FIXED_PX) / CHIP_PX)));
}

/**
 * What one chip draws. A clock reads "4/6" beside its ring, a count its
 * value, steps the name of the step it is on. Resting on it shows the name
 * and what the value means now.
 * @param {object} m - from trackerModel
 */
export function chipModel(m) {
  let short = m.value;
  if (m.shape === 'clock') short = String(m.value).replace(' of ', '/');
  else if (m.shape === 'steps') short = m.steps.find((s) => s.current)?.name ?? m.value;
  return {
    id: m.id,
    name: m.name,
    dm: m.dm === true,
    shape: m.shape,
    short: String(short ?? ''),
    now: m.now ?? '',
    ring: m.ring ?? null,
    title: [m.name, m.now].filter(Boolean).join(' — '),
  };
}

/** The ids a person pinned, as a clean list. */
export function cleanPins(raw) {
  if (!Array.isArray(raw)) return [];
  return [...new Set(raw.filter((id) => typeof id === 'string' && id))].slice(0, 100);
}

/** Add a pin, or take it off when it is there. */
export function togglePin(pins, id) {
  const list = cleanPins(pins);
  if (!id) return list;
  return list.includes(id) ? list.filter((p) => p !== id) : [...list, id];
}

/**
 * The chips to draw and how many more there are. With pins, only pinned
 * trackers show; pins that match nothing on the board (the tracker is gone
 * or no longer visible to this person) are ignored so the ribbon never goes
 * quietly empty.
 * @param {Array<{trackers: object[]}>} groups - from boardModel
 * @param {{pins?: string[], limit?: number}} [opts]
 * @returns {{chips: object[], more: number, total: number}}
 */
export function selectChips(groups, { pins = [], limit = CHIP_LIMIT } = {}) {
  const all = (Array.isArray(groups) ? groups : []).flatMap((g) => g?.trackers ?? []);
  const want = new Set(cleanPins(pins));
  const pinned = want.size ? all.filter((m) => want.has(m.id)) : [];
  const list = pinned.length ? pinned : all;
  const cap = Math.max(1, Math.trunc(limit) || CHIP_LIMIT);
  return { chips: list.slice(0, cap).map(chipModel), more: Math.max(0, list.length - cap), total: list.length };
}

/**
 * Whether a keystroke's target is somewhere the person is typing.
 * @param {{tagName?: string, isContentEditable?: boolean, closest?: Function}|null} el
 */
export function isTypingTarget(el) {
  if (!el) return false;
  const tag = String(el.tagName ?? '').toUpperCase();
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  return el.isContentEditable === true;
}

/**
 * Whether "/" should open quick roll: only a GM with the ribbon shown, the
 * box not already open, a bare key and focus outside any text field.
 * @param {{key: string, ctrlKey?: boolean, metaKey?: boolean, altKey?: boolean, isComposing?: boolean}} ev
 * @param {{shown: boolean, gm: boolean, open: boolean, target: object|null}} ctx
 */
export function shouldOpenQuickRoll(ev, { shown, gm, open, target }) {
  if (!shown || !gm || open) return false;
  if (ev?.key !== '/' || ev.ctrlKey || ev.metaKey || ev.altKey || ev.isComposing) return false;
  return !isTypingTarget(target);
}

/** The next selected row for an arrow key, wrapping at both ends. */
export function moveSelection(index, key, count) {
  if (!(count > 0)) return 0;
  const step = key === 'ArrowDown' ? 1 : -1;
  return (((Number(index) || 0) + step) % count + count) % count;
}

/**
 * What a key does in the quick-roll box.
 * @param {{key: string, shiftKey?: boolean, isComposing?: boolean}} ev
 * @param {{count: number, index: number}} box - rows shown, selected row
 * @returns {{type: 'move', index: number}|{type: 'roll', forMe: boolean}|{type: 'close'}|null}
 */
export function quickRollKey(ev, { count, index }) {
  if (ev?.isComposing) return null;
  if (ev?.key === 'Escape') return { type: 'close' };
  if (ev?.key === 'ArrowDown' || ev?.key === 'ArrowUp') {
    return count > 0 ? { type: 'move', index: moveSelection(index, ev.key, count) } : null;
  }
  if (ev?.key === 'Enter') return count > 0 ? { type: 'roll', forMe: ev.shiftKey === true } : null;
  return null;
}

/**
 * The quick-roll rows for what was typed: names containing every typed word,
 * those that start with the first word first. Capped so a long list stays a
 * short box.
 * @param {Array<{id: string, name: string}>} rows - from tableRows
 * @param {string} query
 * @param {number} [cap]
 */
export function quickRollRows(rows, query, cap = 8) {
  const words = String(query ?? '').toLowerCase().split(/\s+/).filter(Boolean);
  const list = (Array.isArray(rows) ? rows : []).filter((r) => {
    const name = String(r.name).toLowerCase();
    return words.every((w) => name.includes(w));
  });
  if (words.length) {
    const first = words[0];
    list.sort((a, b) => Number(!String(a.name).toLowerCase().startsWith(first)) - Number(!String(b.name).toLowerCase().startsWith(first)));
  }
  return list.slice(0, cap);
}

/**
 * A name with the typed words marked, as parts to build with text nodes.
 * @param {string} name
 * @param {string} query
 * @returns {Array<{text: string, hit: boolean}>}
 */
export function highlightParts(name, query) {
  const s = String(name ?? '');
  const words = String(query ?? '').toLowerCase().split(/\s+/).filter(Boolean);
  const marks = new Array(s.length).fill(false);
  const low = s.toLowerCase();
  for (const w of words) {
    let at = low.indexOf(w);
    while (at !== -1) {
      for (let i = at; i < at + w.length; i++) marks[i] = true;
      at = low.indexOf(w, at + w.length);
    }
  }
  const parts = [];
  for (let i = 0; i < s.length; i++) {
    const last = parts[parts.length - 1];
    if (last && last.hit === marks[i]) last.text += s[i];
    else parts.push({ text: s[i], hit: marks[i] });
  }
  return parts;
}

/** Where the ribbon sits before anyone moves it: centred above the hotbar. */
export function defaultSpot(box, viewport, hotbarTop = null) {
  const bottomEdge = Number.isFinite(hotbarTop) ? hotbarTop : viewport.height - 70;
  return { x: (viewport.width - box.width) / 2, y: bottomEdge - box.height - 8 };
}
