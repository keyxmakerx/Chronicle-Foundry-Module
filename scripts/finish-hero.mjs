/**
 * Chronicle Sync - "Finish your hero"
 *
 * A hero built in Chronicle reaches Foundry without its class: the system
 * builds a class through its own level-up steps, which sync must not skip.
 * The GM's sync notes Chronicle's pick on the actor (actor-sync.mjs,
 * `classPick`). Here, on the client of the player who owns the actor:
 *
 * - one card per session offers to run those steps with Chronicle's class
 *   chosen (dnd5e's advancement window, or the class handed to the sheet as
 *   a drop on other systems, which then runs whatever a dragged class runs);
 * - the sheet carries a line naming the pick until a class item is on it, so
 *   a player who said "Later", or a GM, still sees what is left to do and
 *   can run the steps from there.
 */

import { FLAG_SCOPE } from './constants.mjs';
import { escapeHtml, noticeText } from './_escape-html.mjs';
import { choiceDialog } from './_dialogs.mjs';
import { takeHold } from './level-up-hold.mjs';
import { findIdentityItem } from './_identity-item-apply.mjs';
import { ITEM_PREFER_FLAG, cleanPrefer } from './_item-declared.mjs';
import { CLASS_PICK_FLAG, pickToFinish, offersCard, SUBCLASS_PICK_FLAG, subclassesToFinish, CLASS_CHANGE_FLAG, classChangeToFinish, classItemLevel, readClassPickFlag, readClassChangeFlag, readSubclassPickFlag } from './_finish-hero.mjs';

const LINE_CLASS = 'chronicle-finish-hero';

/** Actors already offered the card this session, so it is asked once. */
const shown = new Set();
/** Cards wait for each other: two at once would stack on the screen. */
let queue = Promise.resolve();

const t = (key, data) => (data
  ? game.i18n.format(`CHRONICLE.FinishHero.${key}`, data)
  : game.i18n.localize(`CHRONICLE.FinishHero.${key}`));

/** Which edition's class or subclass to hand over, as sync noted it. */
const preferOf = (actor) => cleanPrefer(actor.getFlag?.(FLAG_SCOPE, ITEM_PREFER_FLAG));

/** What the actor still needs, from its flag and its items. */
function pendingPick(actor) {
  if (!actor?.getFlag?.(FLAG_SCOPE, 'entityId')) return null;
  const items = actor.items?.contents ?? Array.from(actor.items ?? []);
  return pickToFinish(items, readClassPickFlag(actor.getFlag(FLAG_SCOPE, CLASS_PICK_FLAG)));
}

/**
 * The class or level change Chronicle asked for that the sheet still lacks.
 * Re-judged against the items, so a note goes quiet once the sheet matches.
 */
function pendingChange(actor) {
  if (!actor?.getFlag?.(FLAG_SCOPE, 'entityId')) return null;
  const flag = readClassChangeFlag(actor.getFlag(FLAG_SCOPE, CLASS_CHANGE_FLAG));
  if (!flag) return null;
  const items = actor.items?.contents ?? Array.from(actor.items ?? []);
  const cls = items.find((it) => it?.type === 'class');
  if (!cls) return null;
  const same = String(cls.name ?? '').trim().toLowerCase() === String(flag.name ?? '').trim().toLowerCase();
  const level = classItemLevel(cls, null);
  return same && (level == null || level === flag.level) ? null : flag;
}

/** The subclasses Chronicle picked that the sheet still lacks, or null. */
function pendingSubclasses(actor) {
  if (!actor?.getFlag?.(FLAG_SCOPE, 'entityId')) return null;
  const names = readSubclassPickFlag(actor.getFlag(FLAG_SCOPE, SUBCLASS_PICK_FLAG));
  if (!names) return null;
  const items = actor.items?.contents ?? Array.from(actor.items ?? []);
  return subclassesToFinish(items, names);
}

/** Register the hooks. Called once at ready, on every client. */
export function registerFinishHero() {
  Hooks.on('renderActorSheet', onRenderSheet);
  Hooks.on('renderActorSheetV2', onRenderSheet);
  // A new pick from the GM's sync, or a hero handed to this player later.
  Hooks.on('updateActor', (actor, change) => {
    const picked = foundry.utils.hasProperty(change ?? {}, `flags.${FLAG_SCOPE}.${CLASS_PICK_FLAG}`)
      || foundry.utils.hasProperty(change ?? {}, `flags.${FLAG_SCOPE}.${SUBCLASS_PICK_FLAG}`)
      || foundry.utils.hasProperty(change ?? {}, `flags.${FLAG_SCOPE}.${CLASS_CHANGE_FLAG}`);
    if (picked || change?.ownership) maybeOffer(actor);
  });
  for (const actor of game.actors ?? []) maybeOffer(actor);
}

function maybeOffer(actor) {
  const pick = pendingPick(actor);
  const key = actor?.id;
  if (offersCard({ isGM: !!game.user?.isGM, isOwner: !!actor?.isOwner, pick, shown: shown.has(key) })) {
    shown.add(key);
    queue = queue.then(() => offer(actor)).catch((err) => console.warn('Chronicle: finish-hero card failed', err));
    return;
  }
  const want = pendingChange(actor);
  const changeKey = `${key}:change:${want?.name}:${want?.level}`;
  if (offersCard({ isGM: !!game.user?.isGM, isOwner: !!actor?.isOwner, pick: want, shown: shown.has(changeKey) })) {
    shown.add(changeKey);
    queue = queue.then(() => offerChange(actor)).catch((err) => console.warn('Chronicle: finish-hero card failed', err));
    return;
  }
  const subs = pendingSubclasses(actor);
  const subKey = `${key}:sub:${(subs ?? []).join('|')}`;
  if (!offersCard({ isGM: !!game.user?.isGM, isOwner: !!actor?.isOwner, pick: subs ? { name: subs[0] } : null, shown: shown.has(subKey) })) return;
  shown.add(subKey);
  queue = queue.then(() => offerSubclass(actor)).catch((err) => console.warn('Chronicle: finish-hero card failed', err));
}

async function offerChange(actor) {
  const want = pendingChange(actor);
  if (!want) return;
  const data = { actor: escapeHtml(actor.name), cls: escapeHtml(want.name), level: escapeHtml(want.level), fromCls: escapeHtml(want.fromName), fromLevel: escapeHtml(want.fromLevel ?? '?') };
  const res = await choiceDialog({
    title: t('ChangeTitle', { actor: actor.name }),
    content: `<p>${t('ChangeBody', data)}</p>`,
    buttons: [
      { action: 'finish', label: t('ChangeRun'), default: true },
      { action: 'later', label: t('Later') },
    ],
  });
  if (res?.action === 'finish') await runChange(actor);
}

/**
 * Run the system's own level change for what Chronicle asked. Only a level
 * change within the same class on dnd5e is run here (its advancement window);
 * a different class, or any other system, opens the sheet with a notice, so
 * the system's own flow removes and adds class items.
 * @param {Actor} actor
 */
export async function runChange(actor) {
  const want = pendingChange(actor);
  if (!want) return;
  try {
    const cls = (actor.items?.contents ?? Array.from(actor.items ?? [])).find((it) => it?.type === 'class');
    const sameClass = String(cls?.name ?? '').trim().toLowerCase() === String(want.name).trim().toLowerCase();
    const Manager = globalThis.dnd5e?.applications?.advancement?.AdvancementManager;
    const from = classItemLevel(cls, null);
    const identifier = cls?.identifier ?? cls?.system?.identifier;
    if (sameClass && from != null && identifier && typeof Manager?.forLevelChange === 'function') {
      const manager = Manager.forLevelChange(actor, identifier, want.level - from);
      const hold = await holdFor(actor, manager);
      if (!hold.ok) return;
      let windowOpened = false;
      try {
        if (manager?.steps?.length) {
          manager.render({ force: true });
          windowOpened = true;
          if (hold.outcome !== 'absent') {
            // Only this window's close lets the hold go, not another actor's.
            const onClose = (app) => {
              if (app !== manager) return;
              Hooks.off('closeAdvancementManager', onClose);
              hold.stop();
            };
            Hooks.on('closeAdvancementManager', onClose);
          }
          return;
        }
        await cls.update({ 'system.levels': want.level });
      } finally {
        // No window to guard: let the hold go now rather than at the next beat.
        if (!windowOpened) await hold.stop();
      }
      return;
    }
    // No window of ours to guard here (Draw Steel and others): the hold lasts
    // while the actor's sheet is open, and ends when the class matches.
    const sheet = actor.sheet;
    const events = ['updateItem', 'createItem', 'deleteItem'];
    const onItem = (item) => {
      if (item?.parent !== actor || item.type !== 'class' || pendingChange(actor)) return;
      hold.stop();
    };
    const unhook = () => events.forEach((ev) => Hooks.off(ev, onItem));
    const hold = await holdFor(actor, sheet, false, unhook);
    if (!hold.ok) return;
    if (hold.outcome !== 'absent') events.forEach((ev) => Hooks.on(ev, onItem));
    await sheet?.render({ force: true });
    ui.notifications?.info(t(sameClass ? 'ChangeLevelIt' : 'ChangeClassIt', { cls: escapeHtml(want.name), level: noticeText(want.level) }));
  } catch (err) {
    console.error(`Chronicle: could not change the class of "${actor.name}"`, err);
    ui.notifications?.warn(t('ChangeFailed', { actor: escapeHtml(actor.name), cls: escapeHtml(want.name), level: noticeText(want.level) }));
  }
}

/**
 * Take Chronicle's hold on this hero's level-up, so Chronicle's own level-up
 * cannot be open at the same time. A GM facing someone else's hold is asked
 * whether to take over. The hold is kept while the window is open and let go
 * when it closes; one lost mid-way closes the window with nothing saved.
 */
async function holdFor(actor, manager, closeOnLost = true, onStop = null) {
  const characterId = actor.getFlag(FLAG_SCOPE, 'entityId');
  const opts = (takeover) => ({
    takeover,
    onStop,
    isOpen: () => manager?.rendered === true,
    onLost: () => {
      ui.notifications?.warn(game.i18n.format('CHRONICLE.LevelUpHold.Lost', { actor: noticeText(actor.name) }));
      if (closeOnLost) manager?.close?.({ force: true });
    },
  });
  let hold = await takeHold(characterId, opts(false));
  if (!hold.ok && hold.outcome === 'other' && game.user?.isGM) {
    const res = await choiceDialog({
      title: game.i18n.format('CHRONICLE.LevelUpHold.TakeOverTitle', { actor: actor.name }),
      content: `<p>${game.i18n.format('CHRONICLE.LevelUpHold.TakeOverBody', { actor: escapeHtml(actor.name) })}</p>`,
      buttons: [
        { action: 'take', label: game.i18n.localize('CHRONICLE.LevelUpHold.TakeOver'), default: true },
        { action: 'wait', label: game.i18n.localize('CHRONICLE.LevelUpHold.Wait') },
      ],
    });
    if (res?.action === 'take') {
      hold = await takeHold(characterId, opts(true));
      if (!hold.ok && hold.outcome === 'other') ui.notifications?.warn(game.i18n.localize('CHRONICLE.LevelUpHold.TakeOverFailed'));
    }
  }
  return hold;
}

async function offerSubclass(actor) {
  const subs = pendingSubclasses(actor);
  if (!subs) return;
  const data = { actor: escapeHtml(actor.name), sub: escapeHtml(subs[0]) };
  const res = await choiceDialog({
    title: t('SubTitle', { actor: actor.name }),
    content: `<p>${t('SubBody', data)}</p>`,
    buttons: [
      { action: 'finish', label: t('SubAdd', { sub: escapeHtml(subs[0]) }), default: true },
      { action: 'later', label: t('Later') },
    ],
  });
  if (res?.action === 'finish') await addSubclass(actor);
}

/**
 * Hand the first subclass Chronicle picked to the sheet as a drop, so the
 * system adds it the way a dragged one is added, its own steps included.
 * @param {Actor} actor
 */
export async function addSubclass(actor) {
  const subs = pendingSubclasses(actor);
  if (!subs) return;
  const sub = subs[0];
  try {
    const item = await findIdentityItem(game, 'subclass', sub, preferOf(actor));
    if (!item) {
      ui.notifications?.warn(t('NoSub', { sub: escapeHtml(sub) }));
      await actor.sheet?.render({ force: true });
      return;
    }
    const sheet = actor.sheet;
    await sheet?.render({ force: true });
    const root = await sheetElement(sheet);
    if (!root || !dropOnSheet(root, item.uuid)) ui.notifications?.info(t('SubDragIt', { sub: escapeHtml(sub) }));
  } catch (err) {
    console.error(`Chronicle: could not add "${sub}" to "${actor.name}"`, err);
    ui.notifications?.warn(t('SubFailed', { actor: escapeHtml(actor.name), sub: escapeHtml(sub) }));
  }
}

async function offer(actor) {
  const pick = pendingPick(actor);
  if (!pick) return;
  const data = { actor: escapeHtml(actor.name), cls: escapeHtml(pick.name), level: escapeHtml(pick.level) };
  const content = `<p>${t('Body', data)}</p>${pick.level > 1 ? `<p>${t('BodyLevel', data)}</p>` : ''}`;
  const res = await choiceDialog({
    title: t('Title', { actor: actor.name }),
    content,
    buttons: [
      { action: 'finish', label: t('Finish'), default: true },
      { action: 'later', label: t('Later') },
    ],
  });
  if (res?.action === 'finish') await finishHero(actor);
}

/**
 * Run the system's own steps for Chronicle's class. Falls back to opening
 * the sheet with a notice saying which class to drag on.
 * @param {Actor} actor
 */
export async function finishHero(actor) {
  const pick = pendingPick(actor);
  if (!pick) return;
  try {
    const item = await findIdentityItem(game, 'class', pick.name, preferOf(actor));
    if (!item) {
      ui.notifications?.warn(t('NoClass', { cls: escapeHtml(pick.name) }));
      await actor.sheet?.render({ force: true });
      return;
    }
    const data = item.toObject();
    delete data._id;
    if (item.pack) foundry.utils.setProperty(data, '_stats.compendiumSource', item.uuid);

    const Manager = globalThis.dnd5e?.applications?.advancement?.AdvancementManager;
    if (typeof Manager?.forNewItem === 'function') {
      // dnd5e builds each level's steps up to the class item's levels.
      if (pick.level > 1 && data.system && 'levels' in data.system) data.system.levels = pick.level;
      const manager = Manager.forNewItem(actor, data);
      if (manager?.steps?.length) {
        manager.render({ force: true });
        return;
      }
      await actor.createEmbeddedDocuments('Item', [data]);
      return;
    }

    const sheet = actor.sheet;
    await sheet?.render({ force: true });
    const root = await sheetElement(sheet);
    if (!root || !dropOnSheet(root, item.uuid)) {
      ui.notifications?.info(t('DragIt', { cls: escapeHtml(pick.name) }));
    }
  } catch (err) {
    console.error(`Chronicle: could not finish "${actor.name}"`, err);
    ui.notifications?.warn(t('Failed', { actor: escapeHtml(actor.name), cls: escapeHtml(pick.name) }));
  }
}

/** The sheet's element once drawn (v1 sheets draw after render returns). */
async function sheetElement(sheet) {
  for (let i = 0; i < 20; i += 1) {
    const el = sheet?.element instanceof HTMLElement ? sheet.element : sheet?.element?.[0];
    if (el?.isConnected) return el;
    await new Promise((r) => setTimeout(r, 100));
  }
  return null;
}

/**
 * Hand the class to the sheet as if dragged from the sidebar. Dispatched on
 * the deepest common body so it bubbles past whichever element the sheet
 * listens on.
 */
function dropOnSheet(root, uuid) {
  if (typeof DataTransfer !== 'function' || typeof DragEvent !== 'function') return false;
  const target = root.querySelector('.tab.active') ?? root.querySelector('.sheet-body')
    ?? root.querySelector('.window-content') ?? root;
  const dataTransfer = new DataTransfer();
  dataTransfer.setData('text/plain', JSON.stringify({ type: 'Item', uuid }));
  target.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer }));
  return true;
}

/** The line on the sheet, for its owners, while a class is still to come. */
function onRenderSheet(app, html) {
  const actor = app?.actor ?? app?.document;
  const root = html instanceof HTMLElement ? html : html?.[0];
  if (!actor || !root) return;
  // The level-up hold bar borrows this class for its look; only our own line goes.
  root.querySelector(`.${LINE_CLASS}:not(.chronicle-hold-bar)`)?.remove();
  const pick = pendingPick(actor);
  if (!pick) {
    if (!changeLine(actor, root)) subclassLine(actor, root);
    return;
  }
  if (!actor.isOwner) return;

  const line = document.createElement('div');
  line.className = LINE_CLASS;
  const icon = document.createElement('i');
  icon.className = 'fa-solid fa-scroll';
  icon.setAttribute('aria-hidden', 'true');
  const text = document.createElement('span');
  text.textContent = t('SheetLine', { cls: pick.name, level: pick.level });
  line.append(icon, text);
  // The GM gets the button too: the card is the player's, but a GM building
  // a hero for a player who is not on yet must not be left at level 0.
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = t('Finish');
  button.addEventListener('click', (event) => {
    event.preventDefault();
    finishHero(actor);
  });
  line.append(button);
  const host = root.querySelector('.window-content') ?? root;
  host.prepend(line);
}

/**
 * The line for a subclass Chronicle picked that the sheet lacks. The GM gets
 * the button too: dropping a subclass runs no level-up the player must own.
 */
function subclassLine(actor, root) {
  const subs = pendingSubclasses(actor);
  if (!subs || !actor.isOwner) return;
  const line = document.createElement('div');
  line.className = LINE_CLASS;
  const icon = document.createElement('i');
  icon.className = 'fa-solid fa-scroll';
  icon.setAttribute('aria-hidden', 'true');
  const text = document.createElement('span');
  text.textContent = t('SubSheetLine', { sub: subs.join(', ') });
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = t('SubAdd', { sub: subs[0] });
  button.addEventListener('click', (event) => {
    event.preventDefault();
    addSubclass(actor);
  });
  line.append(icon, text, button);
  (root.querySelector('.window-content') ?? root).prepend(line);
}

/** The line for a class or level Chronicle changed; the player and the GM both have the button. Returns whether drawn. */
function changeLine(actor, root) {
  const want = pendingChange(actor);
  if (!want || !actor.isOwner) return false;
  const line = document.createElement('div');
  line.className = LINE_CLASS;
  const icon = document.createElement('i');
  icon.className = 'fa-solid fa-scroll';
  icon.setAttribute('aria-hidden', 'true');
  const text = document.createElement('span');
  text.textContent = t('ChangeSheetLine', { cls: want.name, level: want.level });
  line.append(icon, text);
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = t('ChangeRun');
  button.addEventListener('click', (event) => {
    event.preventDefault();
    runChange(actor);
  });
  line.append(button);
  (root.querySelector('.window-content') ?? root).prepend(line);
  return true;
}
