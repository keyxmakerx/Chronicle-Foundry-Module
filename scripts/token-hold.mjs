/**
 * A monster's token on the pointer: each press on the map puts one down, Esc
 * (or closing the builder) puts it away. GM only, like the window it comes from.
 */
import { syncOptions } from './constants.mjs';
import { cellToPoint, pointToCell } from './_encounter-roster.mjs';
import { gridOf } from './encounters.mjs';

const t = (key, data) => game.i18n.format(`CHRONICLE.Build.${key}`, data ?? {});

let holding = null;

/** The map itself, not a window or a button over it. */
export function overMap(x, y) {
  return document.elementFromPoint(x, y)?.tagName === 'CANVAS';
}

/** A still for the pointer: a token's picture can be a film, which a plain image can't show. */
function stillOf(actor) {
  const src = actor.prototypeToken?.texture?.src ?? '';
  return /\.(webm|mp4|m4v|ogv)$/i.test(src.split('?')[0]) || !src ? actor.img : src;
}

/** The picture that follows the pointer. */
export function pointerPicture(src, { round = false } = {}) {
  const ghost = document.createElement('div');
  ghost.className = `chronicle-build-ghost${round ? ' is-round' : ''}`;
  const pic = document.createElement(src ? 'img' : 'span');
  if (src) { pic.src = src; pic.alt = ''; }
  ghost.append(pic);
  document.body.append(ghost);
  return ghost;
}

export function moveTo(ghost, x, y) {
  ghost.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
}

async function putDown(actor, x, y) {
  const scene = canvas.scene;
  const at = canvas.canvasCoordinatesFromClient?.({ x, y });
  if (!at || !scene) return;
  const grid = gridOf(scene);
  const c = pointToCell(at.x, at.y, grid);
  const same = scene.tokens.filter((d) => d.actorId === actor.id).length;
  const doc = await actor.getTokenDocument({
    ...cellToPoint(c.i, c.j, grid),
    name: same ? `${actor.name} ${same + 1}` : actor.name,
    actorLink: false,
  });
  await scene.createEmbeddedDocuments('Token', [doc.toObject()], syncOptions());
}

/** Put the token away. */
export function letGo() {
  const was = holding;
  holding = null;
  was?.end();
}

/**
 * @param {Actor} actor
 * @param {{x: number, y: number}} at - where the pointer is now
 * @param {() => void} [done] - told once, when it is put away
 */
export function holdToken(actor, at, done = () => {}) {
  letGo();
  const ghost = pointerPicture(stillOf(actor), { round: true });
  moveTo(ghost, at.x, at.y);
  const note = document.createElement('div');
  note.className = 'chronicle-build-note';
  note.setAttribute('role', 'status');
  note.textContent = t('HoldHint', { name: actor.name });
  document.body.append(note);
  let busy = Promise.resolve();

  const move = (ev) => moveTo(ghost, ev.clientX, ev.clientY);
  const press = (ev) => {
    if (ev.button !== 0 || !overMap(ev.clientX, ev.clientY)) return;
    // The press is ours; the map would select or drag with it.
    ev.preventDefault();
    ev.stopImmediatePropagation();
    const { clientX, clientY } = ev;
    busy = busy.then(() => putDown(actor, clientX, clientY)).catch((err) => {
      console.warn('Chronicle Sync | Could not put the monster on the map', err);
      ui.notifications.warn(t('NotPlaced'));
    });
  };
  const key = (ev) => {
    if (ev.key !== 'Escape') return;
    ev.preventDefault();
    ev.stopImmediatePropagation();
    letGo();
  };
  window.addEventListener('pointermove', move, true);
  window.addEventListener('pointerdown', press, true);
  window.addEventListener('keydown', key, true);
  const scene = Hooks.on('canvasTearDown', letGo);
  holding = {
    end() {
      window.removeEventListener('pointermove', move, true);
      window.removeEventListener('pointerdown', press, true);
      window.removeEventListener('keydown', key, true);
      Hooks.off('canvasTearDown', scene);
      ghost.remove();
      note.remove();
      done();
    },
  };
}
