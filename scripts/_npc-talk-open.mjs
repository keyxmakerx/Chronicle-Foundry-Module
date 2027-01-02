/**
 * The way into a talk with an NPC for the screens that offer one (the NPC
 * sheet, the Cast panel). npc-talk.mjs fills it in; until then, and on a
 * client or a Chronicle without talks, there is nothing to open. Kept apart so
 * those screens don't load the talk's own code.
 */

/** Fired when this client learns whether the campaign can hold talks. */
export const TALKS_HOOK = 'chronicleTalksKnown';

export const talks = {
  /** Whether this client can open an NPC's talk. */
  can: () => false,
  /** `open(entityId, name)`: the NPC's page, and a name for the window's title. */
  open: async () => {},
};
