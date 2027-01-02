/**
 * The Chronicle hero sheet's Abilities tab: an ability opens in place with
 * Draw Steel's own text, "Edges and odds" fills its three results with their
 * chances, and Roll rolls from the list. Draw Steel's own window opens only
 * when the ability has a real choice to make (melee or ranged, extra resource
 * to spend, a damage type); otherwise Draw Steel's window is drawn hidden and
 * sent as it stands, so the roll, the chat card and every rule Draw Steel
 * applies are still Draw Steel's own.
 */

import { extraFor, flatBonus, netEdges, rollLabel, rollNet, tierOdds } from './_ability-odds.mjs';

const t = (key, data) => (data ? game.i18n.format(`CHRONICLE.HeroSheet.Abilities.${key}`, data) : game.i18n.localize(`CHRONICLE.HeroSheet.Abilities.${key}`));

/**
 * The figures an ability row needs: whether it rolls, and, when its formula
 * is plain 2d10 plus numbers, the bonus and Draw Steel's own edges and banes
 * (the ability's and the hero's conditions) so the odds match the real roll.
 * @param {object} item  a Draw Steel ability item
 * @returns {{rolls: boolean, odds: boolean, bonus?: number, edges?: number, banes?: number, crit?: number, label?: string}}
 */
export function abilityFigures(item) {
  const sys = item?.system ?? {};
  const roll = sys.power?.roll;
  if (!roll?.enabled) return { rolls: false, odds: false };
  try {
    const PowerRoll = globalThis.ds?.rolls?.PowerRoll;
    const base = PowerRoll?.baseDiceFormula?.(roll.dice) ?? '2d10';
    const formula = roll.formula ? `${base} + ${roll.formula}` : base;
    const replace = PowerRoll?.replaceFormulaData ?? globalThis.Roll?.replaceFormulaData;
    const resolved = replace ? replace.call(PowerRoll ?? globalThis.Roll, formula, item.getRollData(), { missing: '0' }) : formula;
    const bonus = flatBonus(resolved);
    if (bonus === null) return { rolls: true, odds: false };
    const { edges, banes } = baseModifiers(item);
    const crit = Number(roll.criticalThreshold) || 19;
    return { rolls: true, odds: true, bonus, edges, banes, crit, label: labelFor(bonus, rollNet(edges, banes)) };
  } catch (err) {
    console.warn('Chronicle Sync | ability odds unavailable', err);
    return { rolls: true, odds: false };
  }
}

/** Draw Steel's own edges and banes on this ability before the sheet's pick. */
function baseModifiers(item) {
  const sys = item?.system ?? {};
  const mods = typeof sys.getActorModifiers === 'function' ? sys.getActorModifiers() : { edges: sys.power?.roll?.edges, banes: sys.power?.roll?.banes };
  return { edges: Number(mods?.edges) || 0, banes: Number(mods?.banes) || 0 };
}

export function labelFor(bonus, net) {
  const { dice, shift } = rollLabel(bonus, net);
  return shift ? `${dice}, ${t(shift === 'up' ? 'TierUp' : 'TierDown')}` : dice;
}

/** The net the hero picked on the sheet for this row, -2..2. */
function pickedNet(li) {
  return netEdges(Number(li?.dataset?.csNet) || 0, 0);
}

/**
 * Redraw one row's odds after a pick: the nudge's word, the Roll button's
 * dice, and the fill and percentage on each of Draw Steel's three results.
 * A row whose text has no result lines just shows no fills.
 * @param {HTMLElement} li
 */
export function refreshOdds(li) {
  if (!li?.dataset || li.dataset.csBonus === undefined) return;
  const picked = pickedNet(li);
  const base = { edges: Number(li.dataset.csEdges) || 0, banes: Number(li.dataset.csBanes) || 0 };
  const add = extraFor(picked, base);
  const bonus = Number(li.dataset.csBonus) || 0;
  const net = rollNet(base.edges + add.edges, base.banes + add.banes);
  const odds = tierOdds(bonus, net, Number(li.dataset.csCrit) || 19);
  const top = Math.max(...odds);
  const word = li.querySelector('[data-cs-net-label]');
  if (word) word.textContent = t(`Net.${picked}`);
  const label = li.querySelector('[data-cs-roll-label]');
  if (label) label.textContent = labelFor(bonus, net);
  for (let i = 0; i < 3; i++) {
    const dd = li.querySelector(`.power-roll-display dd.tier${i + 1}`);
    if (!dd) continue;
    dd.classList.add('cs-fill');
    dd.style.setProperty('--cs-pct', `${odds[i]}%`);
    dd.dataset.csPct = `${odds[i]}%`;
    dd.classList.toggle('cs-likely', odds[i] === top);
    dd.setAttribute('aria-description', t('Chance', { pct: odds[i] }));
  }
}

/**
 * Whether Draw Steel's ability window holds a real choice, read from the
 * window itself so it follows whatever Draw Steel version draws it: the
 * melee-or-ranged switch, a resource spend, a damage type or any other
 * picker. Edges, banes and bonuses (number boxes or their drop-downs) and the
 * per-target modifiers are not choices; they are already set. An area with
 * nobody targeted yet is a choice: sending the window then would roll before
 * the area could be placed.
 * @param {ParentNode} root  the window's element
 * @param {{settled?: string[]}} [opts]  pickers the sheet already set, such as the skill
 * @returns {boolean}
 */
export function dialogNeedsChoice(root, { settled = [] } = {}) {
  if (!root?.querySelector) return true;
  if (!root.querySelector('button[type="submit"]')) return true;
  if (root.querySelector('[data-action="swapMeleeRanged"], range-picker, input[type="checkbox"], input[type="radio"]')) return true;
  // How many of a squad join in is the Director's to say.
  if (root.querySelector('input[name$=".minions"]:not([max="1"])')) return true;
  if (root.querySelector('[data-action="placeTemplate"]') && !root.querySelector('.target[data-token-uuid]')) return true;
  for (const select of root.querySelectorAll('select')) {
    const name = select.getAttribute('name') ?? '';
    if (!/^(modifiers|targets)\./.test(name) && !settled.includes(name)) return true;
  }
  return false;
}

/**
 * Whether what Draw Steel put in the window needs the player's eyes even
 * though nothing is left to pick: edges or banes above what its pickers hold
 * (the drop-down would quietly send 0), or a cost the hero can't pay.
 * @param {object} context  the window's options.context
 * @param {number} [cost]   the ability's resource cost
 */
export function contextNeedsChoice(context, cost) {
  const mods = context?.modifiers;
  if (mods && ((Number(mods.edges) || 0) > 2 || (Number(mods.banes) || 0) > 2)) return true;
  const current = Number(context?.resource?.current);
  if (cost > 0 && Number.isFinite(current) && current < cost) return true;
  return false;
}

const DIALOG_HOOKS = ['renderAbilityConfigurationDialog', 'renderPowerRollDialog'];

/** How long a hidden window may stay open after being sent before it is shown again. */
const QUIET_TIMEOUT_MS = 1500;

/** Abilities with a roll under way, so a double click rolls once. */
const rolling = new Set();

/** Show a hidden window again so the player can finish the roll in it. */
function showWindow(el, err) {
  el?.classList?.remove('cs-quiet-roll');
  if (err) console.warn('Chronicle Sync | quiet roll fell back to the window', err);
}

/**
 * Use an ability from the list with the edges or banes picked on the sheet.
 * Draw Steel's window is drawn as always; when it holds no choice it stays
 * hidden and is sent at once, so the hero sees only the chat card. Anything
 * unexpected leaves the window showing, which is Draw Steel's normal flow.
 * @param {object} item  the ability
 * @param {number} picked  the net picked on the sheet, -2..2
 * @param {Event} [event]
 */
export async function rollFromList(item, picked, event) {
  return quietUse(item, { event, modifiers: extraFor(picked, baseModifiers(item)) });
}

/** Use an ability, showing Draw Steel's window only when it holds a real choice. */
export async function quietUse(item, config, messageOptions = {}) {
  return quietRoll({
    key: item?.uuid ?? item,
    hooks: DIALOG_HOOKS,
    // Only this ability's window; a test or another roll's window is left alone.
    claims: (app) => app?.options?.ability === item,
    needsChoice: (app) => dialogNeedsChoice(app.element)
      || contextNeedsChoice(app.options.context, Number(app.options.context?.resource?.value ?? item.system?.resource) || 0),
    run: () => item.system.use(config, {}, messageOptions),
  });
}

/**
 * Run a Draw Steel roll while watching for its window: the first window
 * `claims` accepts is drawn hidden and sent when `needsChoice` says it asks
 * nothing, and left showing otherwise. A refused send, or a window still
 * open after the wait, is shown again. One roll per key at a time.
 * @param {{key: unknown, hooks: string[], claims: Function, needsChoice: Function, run: Function}} spec
 */
export async function quietRoll({ key, hooks, claims, needsChoice, run }) {
  if (rolling.has(key)) return null;
  rolling.add(key);
  let claimed = false;
  const onRender = (app) => {
    if (claimed || !claims(app)) return;
    claimed = true;
    const el = app?.element;
    try {
      if (needsChoice(app)) return;
      el.classList.add('cs-quiet-roll');
      // After the render settles, so the window's own submit and close run as after a click.
      requestAnimationFrame(() => {
        try {
          const sent = typeof app.submit === 'function' ? app.submit() : el.querySelector('button[type="submit"]')?.click();
          Promise.resolve(sent).catch((err) => showWindow(el, err));
        } catch (err) {
          showWindow(el, err);
        }
        // A window still open after being sent was stopped by Draw Steel; show it.
        setTimeout(() => {
          if (el.isConnected && el.classList.contains('cs-quiet-roll')) showWindow(el, new Error('window stayed open'));
        }, QUIET_TIMEOUT_MS);
      });
    } catch (err) {
      showWindow(el, err);
    }
  };
  const ids = hooks.map((hook) => [hook, Hooks.on(hook, onRender)]);
  try {
    return await run();
  } catch (err) {
    console.error('Chronicle Sync | roll failed', err);
    ui.notifications?.warn?.(t('RollFailed'));
    return null;
  } finally {
    for (const [hook, id] of ids) Hooks.off(hook, id);
    rolling.delete(key);
  }
}

/** The row's picked net, for the sheet's Roll handler. */
export function pickedNetOf(target) {
  return pickedNet(target?.closest?.('li.cs-ab'));
}

/** Nudge a row's pick one step toward edge (+1) or bane (-1) and redraw its odds. */
export function nudge(li, step) {
  if (!li?.dataset) return;
  li.dataset.csNet = String(netEdges(pickedNet(li) + step, 0));
  refreshOdds(li);
}

/** A closed row's bar is clipped out of sight, so it is taken out of the tab order too. */
export function syncInert(li) {
  const inner = li?.querySelector?.('.cs-ab-inner');
  if (!inner) return;
  const open = !!li.querySelector('.document-description.expanded');
  if (open) inner.removeAttribute('inert');
  else inner.setAttribute('inert', '');
}
