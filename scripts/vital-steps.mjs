/**
 * The hero sheet's quick minus and plus beside Stamina, Recoveries, the heroic
 * resource and Surges, as on Chronicle's hero sheet. Resting the pointer on a
 * number shows them; a run of presses shows at once and saves as one actor
 * update after a short pause, then the sheet shows "Recoveries 6 → 3" with an
 * Undo. The update is an ordinary edit (no syncOptions), so actor sync sends
 * it to Chronicle and Chronicle's sheet history records it, as when the
 * number is typed. The keyboard keeps the number field itself, so the buttons
 * stay out of the tab order.
 */
import { STEP_FIELDS, STEP_NOTE_MS, STEP_PAUSE_MS, currentOf, pressStep, runUpdate, stepLimits } from './_vital-steps.mjs';

/** Per sheet: the run being pressed, saves on their way, and the timers. */
const STATE = new WeakMap();

function stateOf(app) {
  let s = STATE.get(app);
  if (!s) {
    s = { run: null, timer: null, want: {}, chain: Promise.resolve(), note: null, noteTimer: null, root: null, closed: false };
    STATE.set(app, s);
  }
  return s;
}

const t = (key, data) => (data ? game.i18n.format(`CHRONICLE.HeroSheet.Steps.${key}`, data) : game.i18n.localize(`CHRONICLE.HeroSheet.Steps.${key}`));

/** A number as the line shows it: a true minus sign for negatives. */
const shown = (v) => String(v).replace('-', '−');

/** The number's own name, from the label the look's template gives its field. */
function labelFor(input, path) {
  const text = input.closest('label')?.querySelector('.cs-hidden-label, .cs-lab')?.textContent?.trim();
  return text || path.split('.').at(-2);
}

function inputFor(app, path) {
  return app.element?.querySelector?.(`section.stats input[name="${path}"]`) ?? null;
}

/** Whether this sheet gets the buttons now: a hero, in play, that the viewer may edit. */
function stepsWanted(app) {
  return app.document?.type === 'hero' && app.isEditable && app.isPlayMode !== false && !app.folded && !app.document?.limited;
}

function stepButton(by, path, label) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'cs-step';
  b.tabIndex = -1;
  b.dataset.csStep = String(by);
  b.dataset.csStepPath = path;
  b.setAttribute('aria-label', t(by > 0 ? 'More' : 'Less', { name: label }));
  b.textContent = by > 0 ? '+' : '−';
  return b;
}

/**
 * Puts the buttons round each number after a draw, and shows a run or a save
 * still on its way, since the redraw put the stored number back.
 * @param {foundry.applications.api.ApplicationV2} app  the Chronicle hero sheet
 */
export function wireVitalSteps(app) {
  const root = app.element;
  if (!root) return;
  const s = stateOf(app);
  // Closing and reopening a sheet draws a new window element, so the
  // listener goes on whichever element is the window now.
  if (s.root !== root) {
    s.root = root;
    root.addEventListener('click', (event) => onClick(app, event));
  }
  s.closed = false;
  if (s.note && !root.contains(s.note)) root.append(s.note);
  if (!stepsWanted(app)) return;
  for (const path of STEP_FIELDS) {
    const input = inputFor(app, path);
    if (!input || input.disabled || input.readOnly || input.closest('.cs-step-cell')) continue;
    const label = labelFor(input, path);
    // A label with no `for` labels its first button-or-field, which would now
    // be the minus: clicking the label's words would take one off. Pointing it
    // at the field keeps it labelling the number.
    const own = input.closest('label');
    if (own && !own.htmlFor) {
      if (!input.id) input.id = `${app.id ?? 'cs-hero'}-step-${path.replaceAll('.', '-')}`;
      own.htmlFor = input.id;
    }
    const cell = document.createElement('span');
    cell.className = 'cs-step-cell';
    // A "/8" after the number stays with it, so the plus sits past the maximum.
    const max = input.nextElementSibling?.tagName === 'SMALL' ? input.nextElementSibling : null;
    input.before(cell);
    cell.append(stepButton(-1, path, label), input, ...(max ? [max] : []), stepButton(1, path, label));
    const held = s.run?.path === path ? s.run.to : s.want[path];
    if (held != null) input.value = String(held);
    clearMax(cell, own);
  }
}

/**
 * The "/ 18" a look prints just after the field, outside its label: the plus
 * moves past it rather than covering it. Only one on the same line counts;
 * "of 18 Stamina" set under the number leaves the plus where it is.
 */
function clearMax(cell, label) {
  const next = label?.nextElementSibling;
  if (!next || !next.matches('small, [class$="-of"], .cs-of')) return;
  const a = cell.getBoundingClientRect();
  const b = next.getBoundingClientRect();
  const sameLine = b.top < a.bottom && b.bottom > a.top;
  if (sameLine && b.right > a.right) cell.style.setProperty('--cs-step-past', `${Math.ceil(b.right - a.right)}px`);
}

function onClick(app, event) {
  const btn = event.target?.closest?.('button');
  if (!btn || !app.element?.contains(btn)) return;
  if (btn.dataset.csStep) {
    event.preventDefault();
    press(app, btn.dataset.csStepPath, Number(btn.dataset.csStep));
  } else if (btn.hasAttribute('data-cs-step-undo')) {
    event.preventDefault();
    stateOf(app).undo?.();
  }
}

function press(app, path, by) {
  if (!STEP_FIELDS.includes(path) || !stepsWanted(app)) return;
  const s = stateOf(app);
  const system = app.document.system;
  const current = s.want[path] ?? currentOf(system, path);
  const { run, flush } = pressStep(s.run, path, by, current, stepLimits(system, path));
  if (flush) flushRun(app);
  s.run = run;
  const input = inputFor(app, path);
  if (input) input.value = String(s.run.to);
  clearTimeout(s.timer);
  s.timer = setTimeout(() => flushRun(app), STEP_PAUSE_MS);
}

/** Saves the run being pressed now, if it changed anything. Also on close. */
export function flushRun(app) {
  const s = STATE.get(app);
  if (!s) return;
  clearTimeout(s.timer);
  s.timer = null;
  const run = s.run;
  s.run = null;
  const update = runUpdate(run);
  if (!update) return;
  const input = inputFor(app, run.path);
  const label = input ? labelFor(input, run.path) : run.path.split('.').at(-2);
  save(app, run.path, run.from, run.to, label, true);
}

/**
 * One update at a time, in the order made, so a later change always lands
 * last. `from` is what Undo puts back.
 */
function save(app, path, from, to, label, undoable) {
  const s = stateOf(app);
  const actor = app.document;
  s.want[path] = to;
  const mine = s.chain.then(() => actor.update({ [path]: to }));
  s.chain = mine.catch(() => {});
  mine.then(() => {
    if (s.want[path] === to) delete s.want[path];
    if (undoable) {
      note(app, t('Line', { name: label, from: shown(from), to: shown(to) }), () => save(app, path, to, from, label, false));
    } else {
      note(app, t('PutBack', { name: label, value: shown(to) }));
    }
  }, (err) => {
    if (s.want[path] === to) delete s.want[path];
    console.warn('Chronicle Sync | quick change not saved', err);
    const now = currentOf(actor.system, path);
    const input = inputFor(app, path);
    if (input && s.run?.path !== path) input.value = String(now);
    ui.notifications?.warn?.(t('Failed', { name: label, value: shown(now) }));
  });
}

/** The line under the sheet, with Undo when given one. Replaces any line showing. */
function note(app, text, undo) {
  const s = stateOf(app);
  const root = app.element;
  clearTimeout(s.noteTimer);
  s.note?.remove();
  s.note = null;
  s.undo = null;
  // A save that lands after the sheet closed shows nothing.
  if (!root || s.closed) return;
  const line = document.createElement('div');
  line.className = 'cs-step-note';
  line.setAttribute('role', 'status');
  const words = document.createElement('span');
  words.textContent = text;
  line.append(words);
  if (undo) {
    const b = document.createElement('button');
    b.type = 'button';
    b.dataset.csStepUndo = '';
    b.textContent = t('Undo');
    line.append(b);
    s.undo = () => {
      s.undo = null;
      // Presses still waiting for their pause are dropped: Undo asks for the
      // number from before, and they would land after it.
      clearTimeout(s.timer);
      s.timer = null;
      s.run = null;
      clearTimeout(s.noteTimer);
      s.note?.remove();
      s.note = null;
      undo();
    };
  }
  root.append(line);
  s.note = line;
  s.noteTimer = setTimeout(() => {
    if (s.note === line) { line.remove(); s.note = null; s.undo = null; }
  }, STEP_NOTE_MS);
}

/** On close: save a run still waiting for its pause, and drop the line. */
export function closeVitalSteps(app) {
  flushRun(app);
  const s = STATE.get(app);
  if (!s) return;
  s.closed = true;
  clearTimeout(s.noteTimer);
  s.note?.remove();
  s.note = null;
  s.undo = null;
}
