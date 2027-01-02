/**
 * Everything the one screen starts, so that all of it stops when a part breaks
 * and the older pieces take over. Each part is handed one of these and registers
 * through it; nothing in those parts calls Hooks.on for good by itself.
 *
 * @typedef {object} Life
 * @property {(name: string, fn: Function) => void} hook - Hooks.on, until the end
 * @property {(target: EventTarget, name: string, fn: Function, opts?: any) => void} listen
 * @property {(fn: () => void) => void} atEnd - anything else to undo
 * @property {() => void} end
 */

/** @returns {Life} */
export function makeLife(hooks = globalThis.Hooks) {
  const undo = [];
  return {
    hook(name, fn) {
      const id = hooks.on(name, fn);
      undo.push(() => hooks.off(name, id));
    },
    listen(target, name, fn, opts) {
      target.addEventListener(name, fn, opts);
      undo.push(() => target.removeEventListener(name, fn, opts));
    },
    atEnd(fn) { undo.push(fn); },
    end() {
      // Last in, first out, and one that fails never keeps the rest running.
      for (const fn of undo.splice(0).reverse()) {
        try { fn(); } catch (err) { console.debug('Chronicle Sync | a part of the screen did not stop cleanly', err?.message); }
      }
    },
  };
}
