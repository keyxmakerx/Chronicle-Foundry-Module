/**
 * Chronicle Sync - the Dice mat
 *
 * Chronicle's shared dice mat in a Foundry panel: the public rolls of the
 * table, each under its roller's name tag, whether made in Chronicle or in
 * Foundry. The drawing is Chronicle's own tray script, vendored unchanged
 * under vendor/chronicle/, with Chronicle's 3D dice engine
 * (chronicle-dice.mjs), so the detailed level throws the same 3D dice
 * Chronicle's mat does; the simple and flat levels, or a browser without
 * WebGL, draw flat dice on the mat's art.
 *
 * Only the GM's client holds the Chronicle socket. It judges each roll
 * (_dice-mat.mjs: public only, never a stub, gm, blind or self roll) and
 * relays a rebuilt copy over the module socket; a player's client takes it
 * only from a GM and judges it again.
 */

import { MODULE_ID } from './constants.mjs';
import { log } from './logger.mjs';
import { loadVendored } from './vendor-chronicle.mjs';
import { DICE_MODE_HOOK, diceMode, readyTrayStage } from './chronicle-dice.mjs';
import {
  MAT_FILES, MAT_FINISHES, MAT_LEVELS, MAT_POOL_SIDES, MAT_SHAPES, cleanChoices, cleanShape, createSeats, finishChoices,
  groupChoices, matLevel, matMessage, matView, readMatMessage, seatColor, seatSpot, surfaceChoices,
} from './_dice-mat.mjs';
import { addDie, createPool, formulaOf, poolIsEmpty, setModifier } from './_dice-tray.mjs';

const SOCKET_CHANNEL = `module.${MODULE_ID}`;
// Chronicle's 3D stage for the mat's dice; without it the mat draws flat dice.
const STAGE_FILE = 'dice_tray_stage.js';
const SETTINGS = {
  level: 'diceMatLevel', finish: 'diceMatFinish', surface: 'diceMatSurface', others: 'diceMatOthers', shape: 'diceMatShape',
};
// Configure Settings reads these when it opens, so the art's names are added once it has loaded.
const finishOptions = Object.fromEntries(MAT_FINISHES.map((v) => [v, `CHRONICLE.DiceMat.Finish.${v}`]));
const surfaceOptions = { paper: 'CHRONICLE.DiceMat.Surface.paper' };
/** Chronicle.diceTrayArt, once loaded: the finishes and mats on offer. */
let art = null;
// Everyone's own tower or bowl, on their Foundry user so every client draws it.
const SHAPE_FLAG = 'diceShape';
const KEEP = 10;
const t = (key) => game.i18n.localize(`CHRONICLE.DiceMat.${key}`);

/** The latest rolls, each with its roller's Foundry user, so a panel opened after a roll still shows it. */
const recent = [];
let panel = null;
/** Every mat drawn now: the window's, and the one in the player's or Director's own screen. */
const mats = new Set();
const eachMat = (fn) => { for (const m of mats) fn(m); };
let loading = null;
/** The pool survives closing the window, as the chat box tray's does. */
let pool = createPool();

export function registerDiceMatSettings() {
  const common = { scope: 'client', config: true, onChange: () => eachMat((m) => m.applyChoices()) };
  game.settings.register(MODULE_ID, SETTINGS.level, {
    ...common, name: 'CHRONICLE.DiceMat.Level.Name', hint: 'CHRONICLE.DiceMat.Level.Hint', type: String, default: 'detailed',
    choices: { simple: 'CHRONICLE.DiceMat.Level.simple', flat: 'CHRONICLE.DiceMat.Level.flat', detailed: 'CHRONICLE.DiceMat.Level.detailed' },
  });
  game.settings.register(MODULE_ID, SETTINGS.finish, {
    ...common, name: 'CHRONICLE.DiceMat.Finish.Name', hint: 'CHRONICLE.DiceMat.Finish.Hint', type: String, default: 'paper',
    choices: finishOptions,
  });
  game.settings.register(MODULE_ID, SETTINGS.surface, {
    ...common, name: 'CHRONICLE.DiceMat.Surface.Name', hint: 'CHRONICLE.DiceMat.Surface.Hint', type: String, default: 'paper',
    choices: surfaceOptions,
  });
  game.settings.register(MODULE_ID, SETTINGS.others, {
    ...common, name: 'CHRONICLE.DiceMat.Others.Name', hint: 'CHRONICLE.DiceMat.Others.Hint', type: Boolean, default: true,
  });
  game.settings.register(MODULE_ID, SETTINGS.shape, {
    ...common, name: 'CHRONICLE.DiceMat.Shape.Name', hint: 'CHRONICLE.DiceMat.Shape.Hint', type: String, default: 'tower',
    choices: { tower: 'CHRONICLE.DiceMat.Shape.tower', bowl: 'CHRONICLE.DiceMat.Shape.bowl' },
    onChange: () => { shareShape(); eachMat((m) => m.applyChoices()); },
  });
}

/** Takes the finishes and mats from the loaded art, for the panel and Configure Settings. */
function useArt(shim) {
  art = shim.diceTrayArt ?? art;
  for (const c of finishChoices(art)) if (c.label) finishOptions[c.value] = c.label;
  for (const c of surfaceChoices(art)) if (c.label) surfaceOptions[c.value] = c.label;
}

/** Seats redraw when anyone's tower or bowl changes. */
export function registerDiceMatHooks() {
  loadVendored([MAT_FILES[0]]).then(useArt).catch((err) => log.warn('Dice mat: could not load its looks', err));
  Hooks.on('updateUser', (user, change) => {
    if (change?.flags?.[MODULE_ID] && SHAPE_FLAG in change.flags[MODULE_ID]) eachMat((m) => m.paintSeats());
  });
  Hooks.on(DICE_MODE_HOOK, () => eachMat((m) => m.applyChoices()));
}

function setting(k) {
  try { return game.settings.get(MODULE_ID, k); } catch { return undefined; }
}

function choices() {
  return {
    ...cleanChoices({
      level: setting(SETTINGS.level), finish: setting(SETTINGS.finish), surface: setting(SETTINGS.surface), others: setting(SETTINGS.others),
    }, art),
    shape: cleanShape(setting(SETTINGS.shape)),
  };
}

/** The level the tray draws at, after the Thrown dice choice. */
function drawnLevel(c) {
  return matLevel(c.level, diceMode());
}

/** Puts this person's shape on their user, only when it differs, so others draw it. */
function shareShape() {
  const shape = cleanShape(setting(SETTINGS.shape));
  if (game.user?.getFlag?.(MODULE_ID, SHAPE_FLAG) === shape) return;
  game.user?.setFlag?.(MODULE_ID, SHAPE_FLAG, shape)?.catch?.((err) => log.warn('Could not share the dice mat tray shape', err));
}

/** Another roller's shape, read from their Foundry user; a roller with none has a tower. */
function shapeOf(foundryId) {
  if (!foundryId) return 'tower';
  return cleanShape(game.users?.get(foundryId)?.getFlag?.(MODULE_ID, SHAPE_FLAG));
}

function remember(view, foundryId) {
  const entry = { view, fid: typeof foundryId === 'string' ? foundryId : null };
  recent.push(entry);
  while (recent.length > KEEP) recent.shift();
  eachMat((m) => m.show(entry));
}

/** Whose characteristics and token a roll speaks for: the user's own hero, else the token they control. */
function rollingActor() {
  return game.user?.character ?? canvas?.tokens?.controlled?.[0]?.actor ?? null;
}

/** A hex colour the tray's art can mix, from any computed CSS colour. */
function hexOf(css, fallback) {
  const probe = document.createElement('canvas').getContext('2d');
  probe.fillStyle = '#000000';
  probe.fillStyle = css || fallback;
  const v = probe.fillStyle;
  if (/^#[0-9a-f]{6}$/i.test(v)) return v;
  const m = /rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(v);
  return m ? `#${[m[1], m[2], m[3]].map((n) => Number(n).toString(16).padStart(2, '0')).join('')}` : fallback;
}

function load() {
  // The 3D stage sits between the art it draws on and the core that makes trays.
  loading = loading || loadVendored([MAT_FILES[0], STAGE_FILE, ...MAT_FILES.slice(1)]).then((shim) => {
    if (!shim.diceTray?.mount) throw new Error('dice tray did not register');
    useArt(shim);
    // Without the stage's engine the core draws flat dice, as it does without WebGL.
    if (shim.diceTrayStage?.ready) readyTrayStage(shim.diceTrayStage).catch((err) => log.warn('Dice mat: 3D dice unavailable, flat dice instead', err));
    return shim.diceTray;
  });
  loading.catch(() => { loading = null; });
  return loading;
}

const { ApplicationV2 } = foundry.applications.api;

/** The mat itself, drawn into any element: the dice, the roll row and this person's choices. */
class MatView {
  _tray = null;
  _seats = null;
  _seatsEl = null;

  /**
   * @param {HTMLElement} host
   * @param {{folded?: boolean}} [opts] folded: the looks wait behind a quiet word
   */
  constructor(host, { folded = false } = {}) {
    this._host = host;
    this._folded = folded;
    mats.add(this);
  }

  async start() {
    try {
      await this._mountTray();
    } catch (err) {
      log.warn('Could not start the dice mat', err);
      if (this._host) this._host.textContent = t('LoadFailed');
    }
  }

  async _mountTray() {
    const tray = await load();
    if (!this._host?.isConnected) return;
    const body = document.createElement('div');
    const c = choices();
    this._host.replaceChildren(body, this._rollRow(), this._choicesRow(c));
    if (this._folded) this._foldChoices();
    this._host.addEventListener('keydown', (ev) => this._onKey(ev));
    shareShape();
    const style = () => getComputedStyle(this._host);
    this._tray = tray.mount(body, {
      own: false, level: drawnLevel(c), finish: c.finish, surface: c.surface, others: c.others,
      tokens: () => {
        const s = style();
        const g = (n, f) => hexOf(s.getPropertyValue(n).trim(), f);
        return { surface: g('--cs-surface', '#f7f4ee'), alt: g('--cs-surface-2', '#e8e3d8'), border: g('--cs-line', '#c3bcae'), accent: g('--cs-accent', '#4f52d6'), text: g('--cs-text', '#1f1c17') };
      },
      kit: () => 'material',
      dark: () => !!this._host.closest('.theme-dark') || (!this._host.closest('.theme-light') && !!document.body.classList.contains('theme-dark')),
      look: (v) => ({ set: v.rollerDice?.set || '', colour: v.rollerDice?.colour || '' }),
    });
    // The seats sit between the mat's picture and its dice (styles/dice-mat.css).
    this._seatsEl = document.createElement('div');
    this._seatsEl.className = 'cs-mat-seats';
    this._seatsEl.setAttribute('aria-hidden', 'true');
    body.querySelector('[data-dtr-mat]')?.append(this._seatsEl);
    this._seats = createSeats();
    for (const entry of recent) this._take(entry, false);
    this.paintSeats();
  }

  /** One roll to the seats and the mat, in the same order, so the seats keep the core's sides. */
  _take(entry, fresh) {
    const seat = this._seats.take(entry.view, { fid: entry.fid });
    this._tray.roll(entry.view);
    if (fresh && seat) {
      this.paintSeats();
      this._seatsEl?.querySelector(`[data-seat-key="${CSS.escape(seat.key)}"]`)?.classList.add('is-rolling');
    }
  }

  /** Your seat at the near edge, and the latest roller on each other side while others' dice show. */
  paintSeats() {
    if (!this._seatsEl || !this._seats) return;
    const c = choices();
    this._seatsEl.dataset.look = drawnLevel(c) === 'simple' ? 'simple' : 'paper';
    const mine = { key: 'me', side: Math.PI / 2, color: seatColor('me'), shape: c.shape };
    const others = c.others ? this._seats.others().map((s) => ({ ...s, shape: shapeOf(s.fid) })) : [];
    this._seatsEl.replaceChildren(...[mine, ...others].map((s) => seatEl(s)));
  }

  /** The roll row: dice, a bonus and Roll, as on Chronicle's card; the roll is an ordinary Foundry roll. */
  _rollRow() {
    const row = document.createElement('div');
    row.className = 'cs-mat-roll';
    const lbl = document.createElement('span');
    lbl.className = 'cs-mat-lbl';
    lbl.textContent = t('Choice.Roll');
    const dice = document.createElement('div');
    dice.className = 'cs-mat-dice';
    for (const s of MAT_POOL_SIDES) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'cs-mat-die';
      b.dataset.sides = String(s);
      b.setAttribute('aria-label', game.i18n.format('CHRONICLE.DiceTray.AddDie', { die: `d${s}` }));
      b.title = game.i18n.localize('CHRONICLE.DiceTray.RemoveHint');
      b.append(`d${s}`);
      const n = document.createElement('span');
      n.className = 'cs-mat-n';
      n.hidden = true;
      b.append(n);
      b.addEventListener('click', (e) => this._setPool(addDie(pool, s, e.shiftKey ? -1 : 1)));
      b.addEventListener('contextmenu', (e) => { e.preventDefault(); this._setPool(addDie(pool, s, -1)); });
      dice.append(b);
    }
    const clear = document.createElement('button');
    clear.type = 'button';
    clear.className = 'cs-mat-quiet';
    clear.dataset.matClear = '';
    clear.textContent = game.i18n.localize('CHRONICLE.DiceTray.Clear');
    clear.addEventListener('click', () => this._setPool(createPool()));
    dice.append(clear);

    const line = document.createElement('div');
    line.className = 'cs-mat-pool';
    const expr = document.createElement('output');
    expr.className = 'cs-mat-expr';
    expr.setAttribute('aria-live', 'polite');
    const step = document.createElement('span');
    step.className = 'cs-mat-step';
    const less = document.createElement('button');
    less.type = 'button';
    less.textContent = '\u2212';
    less.setAttribute('aria-label', game.i18n.localize('CHRONICLE.DiceTray.Less'));
    less.addEventListener('click', () => this._setPool(setModifier(pool, pool.modifier - 1)));
    const mv = document.createElement('input');
    mv.type = 'number';
    mv.className = 'cs-mat-mv';
    mv.setAttribute('aria-label', game.i18n.localize('CHRONICLE.DiceTray.Modifier'));
    mv.addEventListener('change', () => this._setPool(setModifier(pool, mv.value)));
    mv.addEventListener('keydown', (ev) => {
      if (ev.key !== 'Enter') return;
      ev.preventDefault();
      this._setPool(setModifier(pool, mv.value));
      this._roll();
    });
    const more = document.createElement('button');
    more.type = 'button';
    more.textContent = '+';
    more.setAttribute('aria-label', game.i18n.localize('CHRONICLE.DiceTray.More'));
    more.addEventListener('click', () => this._setPool(setModifier(pool, pool.modifier + 1)));
    step.append(less, mv, more);
    const go = document.createElement('button');
    go.type = 'button';
    go.className = 'cs-mat-go';
    go.textContent = game.i18n.localize('CHRONICLE.DiceTray.Roll');
    go.addEventListener('click', () => this._roll());
    line.append(expr, step, go);

    const hint = document.createElement('p');
    hint.className = 'cs-mat-hint';
    hint.textContent = t('RollHint');
    row.append(lbl, dice, line, hint);
    this._rollEl = row;
    this._paintPool();
    return row;
  }

  _setPool(next) {
    pool = next;
    eachMat((m) => m._paintPool());
  }

  _paintPool() {
    const row = this._rollEl;
    if (!row) return;
    const f = formulaOf(pool);
    row.querySelector('.cs-mat-expr').textContent = f || game.i18n.localize('CHRONICLE.DiceTray.Empty');
    row.querySelector('.cs-mat-mv').value = String(pool.modifier);
    row.querySelector('.cs-mat-go').disabled = !f || this._busy;
    row.querySelector('[data-mat-clear]').hidden = poolIsEmpty(pool) && !pool.modifier;
    for (const b of row.querySelectorAll('.cs-mat-die')) {
      const n = pool.counts[b.dataset.sides] ?? 0;
      const badge = b.querySelector('.cs-mat-n');
      badge.hidden = !n;
      badge.textContent = String(n);
      b.classList.toggle('is-picked', !!n);
    }
  }

  /**
   * A chat roll in the chat's roll mode, like a typed /roll: the dice throw,
   * whispers and the Chronicle relay treat it as theirs, and a public one
   * comes back from Chronicle onto the mat at your seat.
   */
  async _roll() {
    const f = formulaOf(pool);
    if (!f || this._busy) return;
    this._busy = true;
    this._paintPool();
    try {
      const roll = new Roll(f);
      await roll.toMessage({ speaker: ChatMessage.getSpeaker({ actor: rollingActor() ?? undefined }) });
    } catch (err) {
      log.warn('Dice mat roll failed', err);
      ui.notifications?.error(game.i18n.localize('CHRONICLE.DiceTray.Failed'));
    } finally {
      this._busy = false;
      this._paintPool();
    }
  }

  /** R rolls and C clears, only while focus is in this window and never while typing. */
  _onKey(ev) {
    const el = ev.target;
    if (el?.isContentEditable || /^(input|textarea|select)$/i.test(el?.tagName || '')) return;
    // A held key would roll again on every repeat.
    if (ev.ctrlKey || ev.metaKey || ev.altKey || ev.repeat) return;
    if (ev.key === 'r' || ev.key === 'R') { ev.preventDefault(); ev.stopPropagation(); this._roll(); }
    else if (ev.key === 'c' || ev.key === 'C') { ev.preventDefault(); ev.stopPropagation(); this._setPool(createPool()); }
  }

  /**
   * The person's choices on the window itself, as Chronicle's Dice tray card
   * shows them. Each press saves the same client setting Configure Settings
   * shows, whose onChange redraws the mat, so the two places never disagree.
   */
  _choicesRow(c) {
    const row = document.createElement('div');
    row.className = 'cs-mat-set';
    const groups = [
      ['level', SETTINGS.level, 'Level', MAT_LEVELS.map((v) => [v, t(`Level.${v}`)])],
      ['finish', SETTINGS.finish, 'Finish', null],
      ['surface', SETTINGS.surface, 'Mat', null],
      ['shape', SETTINGS.shape, 'Shape', MAT_SHAPES.map((v) => [v, t(`Shape.${v}`)])],
      ['others', SETTINGS.others, 'OthersShort', [[true, t('On')], [false, t('Off')]]],
    ];
    for (const [key, setting, label, opts] of groups) {
      const line = document.createElement('div');
      line.className = 'cs-mat-set-row';
      line.dataset.matRow = key;
      const name = document.createElement(opts ? 'span' : 'label');
      name.className = 'cs-mat-lbl';
      name.id = `cs-mat-l-${key}`;
      name.textContent = t(`Choice.${label}`);
      const save = (value) => {
        game.settings.set(MODULE_ID, setting, value).catch((err) => log.warn('Could not save a dice mat choice', err));
      };
      // A long list of values is a picker, as on Chronicle's card, not a strip of buttons.
      if (!opts) {
        const pick = this._picker(key);
        pick.id = `cs-mat-p-${key}`;
        name.htmlFor = pick.id;
        pick.addEventListener('change', () => save(pick.value));
        line.append(name, pick);
        row.append(line);
        continue;
      }
      const seg = document.createElement('span');
      seg.className = 'cs-mat-seg';
      seg.setAttribute('role', 'group');
      seg.setAttribute('aria-labelledby', name.id);
      for (const [value, text] of opts) {
        const b = document.createElement('button');
        b.type = 'button';
        b.textContent = text;
        b.dataset.matKey = key;
        b.dataset.matValue = String(value);
        b.addEventListener('click', () => save(value));
        seg.append(b);
      }
      line.append(name, seg);
      row.append(line);
    }
    this._paintChoices(row, c);
    return row;
  }

  /** Inside another window the looks wait behind one quiet word, so the mat and the roll come first. */
  _foldChoices() {
    const row = this._host.querySelector('.cs-mat-set');
    const word = document.createElement('button');
    word.type = 'button';
    word.className = 'cs-mat-quiet';
    word.textContent = t('Looks');
    row.hidden = true;
    word.setAttribute('aria-expanded', 'false');
    word.addEventListener('click', () => {
      row.hidden = !row.hidden;
      word.setAttribute('aria-expanded', String(!row.hidden));
    });
    row.before(word);
  }

  /** The finish or mat picker, its mats grouped as Chronicle groups them. */
  _picker(key) {
    const pick = document.createElement('select');
    pick.className = 'cs-mat-pick';
    pick.dataset.matPick = key;
    const option = (c) => new Option(c.label ?? t(`${key === 'finish' ? 'Finish' : 'Surface'}.${c.value}`), c.value);
    const groups = key === 'finish' ? [{ set: null, items: finishChoices(art) }] : groupChoices(surfaceChoices(art));
    for (const g of groups) {
      let into = pick;
      if (g.set) {
        into = document.createElement('optgroup');
        into.label = t(`Set.${g.set}`);
        pick.append(into);
      }
      into.append(...g.items.map(option));
    }
    return pick;
  }

  _paintChoices(row, c) {
    if (!row) return;
    for (const b of row.querySelectorAll('[data-mat-key]')) {
      b.setAttribute('aria-pressed', String(String(c[b.dataset.matKey]) === b.dataset.matValue));
    }
    for (const p of row.querySelectorAll('[data-mat-pick]')) p.value = c[p.dataset.matPick];
    // The finish and the mat are drawn only at Detailed, as on Chronicle's card.
    for (const k of ['finish', 'surface']) {
      const line = row.querySelector(`[data-mat-row="${k}"]`);
      if (line) line.hidden = drawnLevel(c) !== 'detailed';
    }
  }

  show(entry) { if (this._tray) this._take(entry, true); }

  applyChoices() {
    if (!this._tray) return;
    const c = choices();
    this._tray.setLevel(drawnLevel(c));
    this._tray.setFinish(c.finish);
    this._tray.setSurface(c.surface);
    this._tray.setOthers(c.others);
    this._paintChoices(this._host?.querySelector('.cs-mat-set'), c);
    this.paintSeats();
  }

  destroy() {
    mats.delete(this);
    this._tray?.destroy();
    this._tray = null;
    this._host = null;
    this._seats = null;
    this._seatsEl = null;
  }
}

class DiceMatWindow extends ApplicationV2 {
  static DEFAULT_OPTIONS = {
    id: 'chronicle-dice-mat',
    classes: ['chronicle-dice-mat-window'],
    window: { title: 'CHRONICLE.DiceMat.Title', icon: 'fa-solid fa-dice-d20', resizable: true },
    position: { width: 520, height: 'auto' },
  };

  _view = null;

  async _renderHTML() {
    const el = document.createElement('div');
    el.className = 'chronicle-dice-mat';
    return el;
  }

  _replaceHTML(result, content) {
    if (this._view) return;
    content.replaceChildren(result);
    this._view = new MatView(result);
  }

  async _onFirstRender(context, options) {
    await super._onFirstRender?.(context, options);
    this._view?.start();
  }

  async close(options) {
    this._view?.destroy();
    this._view = null;
    if (panel === this) panel = null;
    return super.close(options);
  }
}

/**
 * Draw the mat into an element of another window.
 * @param {HTMLElement} el
 * @returns {{destroy: () => void}}
 */
export function mountDiceMat(el) {
  const host = document.createElement('div');
  host.className = 'chronicle-dice-mat is-hosted';
  el.append(host);
  const view = new MatView(host, { folded: true });
  view.start();
  return { destroy: () => { view.destroy(); host.remove(); } };
}

/** Open the panel, or bring the open one forward. */
export function openDiceMat() {
  if (!panel) panel = new DiceMatWindow();
  panel.render({ force: true });
  panel.bringToFront?.() ?? panel.bringToTop?.();
}

/**
 * The GM client's Chronicle roll.made: draw it here and hand it to players.
 * @param {object} payload - the WebSocket payload
 * @param {{rollerFoundryId: string|null, relay: boolean}} opts - the Foundry user the roller is matched to; whether this client relays (the active GM)
 */
export function feedDiceMat(payload, { rollerFoundryId, relay }) {
  const msg = matMessage(payload, rollerFoundryId);
  if (!msg) return;
  const view = matView(payload);
  view.mine = !!rollerFoundryId && rollerFoundryId === game.user.id;
  remember(view, msg.rollerFoundryId);
  if (relay) game.socket.emit(SOCKET_CHANNEL, msg);
}

/** Every client: take a relayed roll, only from a GM. */
export function registerDiceMatSocket() {
  game.socket.on(SOCKET_CHANNEL, (data, senderId) => {
    if (data?.type !== 'dice-mat' || game.user.isGM) return;
    const view = readMatMessage(data, { senderIsGM: !!game.users.get(senderId)?.isGM, selfId: game.user.id });
    if (view && typeof data.rollerFoundryId === 'string' && game.users.get(data.rollerFoundryId)) remember(view, data.rollerFoundryId);
    else if (view) remember(view, null);
  });
}

const SVG_NS = 'http://www.w3.org/2000/svg';

/**
 * A tower (opening toward the mat) or a bowl, drawn from fixed shapes only;
 * its roof or rim takes the roller's tag colour, so it matches their dice.
 */
function seatArt(shape) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 40 48');
  const add = (tag, attrs) => {
    const n = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
    svg.append(n);
  };
  if (shape === 'bowl') {
    add('ellipse', { class: 'cs-seat-body cs-seat-rim', cx: 20, cy: 26, rx: 17, ry: 15 });
    add('ellipse', { class: 'cs-seat-hole', cx: 20, cy: 26, rx: 11, ry: 9.5 });
  } else {
    add('path', { class: 'cs-seat-body', d: 'M6 4h28v40H6z' });
    add('path', { class: 'cs-seat-roof', d: 'M4 34h32v10H4z' });
    add('path', { class: 'cs-seat-hole', d: 'M12 4v10a8 8 0 0 0 16 0V4z' });
  }
  return svg;
}

function seatEl(seat) {
  const spot = seatSpot(seat.side);
  const el = document.createElement('div');
  el.className = 'cs-seat';
  el.dataset.seatKey = seat.key;
  el.dataset.shape = seat.shape;
  el.style.left = `${spot.left}%`;
  el.style.top = `${spot.top}%`;
  el.style.setProperty('--seat-turn', `${spot.turn}deg`);
  el.style.setProperty('--tag', seat.color);
  const art = document.createElement('div');
  art.className = 'cs-seat-art';
  art.append(seatArt(seat.shape));
  el.append(art);
  return el;
}

export { MAT_FINISHES, MAT_LEVELS };
