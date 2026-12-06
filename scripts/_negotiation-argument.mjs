/**
 * Pure rules for recording a negotiation argument from Foundry (the Talk
 * tab and a test roll in chat) onto Chronicle's Draw Steel negotiation
 * tracker. Chronicle keeps the tracker as a `gm` half and a `public` half
 * the tracker widget derives from it; Foundry writes both, so it applies the
 * same rules as the Draw Steel package's `widgets/negotiation-tracker.js`
 * (`ChronicleDrawSteelNegotiation`). tools/test-negotiation-argument.mjs runs
 * both side by side when DRAW_STEEL_DIR is set, so the two cannot drift.
 *
 * Only the fields an argument moves are changed: anything else in the GM
 * half (attitude, Impression, who speaks the language, fields a newer
 * package adds) is kept as Chronicle stored it.
 */

/** Interest and Patience run from 0 to 5. */
const METER_MAX = 5;

/** The tracker keeps its last 30 log lines. */
const LOG_CAP = 30;

/**
 * The Heroes book's argument outcomes, as the Draw Steel package's
 * data/negotiation.json holds them (`argument-*` entries).
 */
export const ARGUMENT_RULES = Object.freeze({
  appeal: { t1: { interest: 0, patience: -1 }, t2: { interest: 1, patience: -1 }, t3: { interest: 1, patience: 0 } },
  none: { t1: { interest: -1, patience: -1 }, t2: { interest: 0, patience: -1 }, t3: { interest: 1, patience: -1 } },
  noneNatural: { rolls: [19, 20], patience: 0 },
  noneRepeatTier: 1,
  reused: { interest: 0, patience: -1 },
  pitfall: { interest: -1, patience: -1 },
  lie: { interest: -1, patience: 0 },
});

/** The twelve motivations and pitfalls, by the tracker's slugs. */
export const MOTIVE_NAMES = Object.freeze({
  benevolence: 'Benevolence', discovery: 'Discovery', freedom: 'Freedom', greed: 'Greed',
  'higher-authority': 'Higher Authority', justice: 'Justice', legacy: 'Legacy', peace: 'Peace',
  power: 'Power', protection: 'Protection', revelry: 'Revelry', vengeance: 'Vengeance',
});

/** What the NPC would answer at each Interest (the package's `offer-interest-*` responses). */
export const OFFER_RESPONSES = Object.freeze(['No, and...', 'No.', 'No, but...', 'Yes, but...', 'Yes.', 'Yes, and...']);

const clamp = (n, lo, hi) => {
  const v = Number(n);
  return Math.max(lo, Math.min(hi, Math.round(Number.isNaN(v) ? lo : v)));
};
const list = (v) => {
  const out = [];
  for (const s of Array.isArray(v) ? v : []) if (typeof s === 'string' && s && !out.includes(s)) out.push(s);
  return out;
};
const known = (s) => Object.hasOwn(MOTIVE_NAMES, s);

/**
 * Whether a stored GM half is a tracker that has been set up in Chronicle.
 * @param {unknown} gm
 * @returns {boolean}
 */
export function isTracker(gm) {
  return !!gm && typeof gm === 'object' && !Array.isArray(gm) && Object.keys(gm).length > 0;
}

/**
 * The tracker's ending rule: interest 5 or patience 0 is a final offer,
 * interest 0 is no deal.
 * @param {{interest: number, patience: number}} gm
 * @returns {string}
 */
export function endReason(gm) {
  if (gm.interest <= 0) return 'Interest dropped to 0: no deal.';
  if (gm.interest >= METER_MAX) return 'Interest reached 5: final offer.';
  if (gm.patience <= 0) return 'Patience ran out: final offer.';
  return '';
}

/** The fields an argument reads, coerced as the package's normalizeGm does. */
function playState(gm) {
  const found = gm.found && typeof gm.found === 'object' ? gm.found : {};
  return {
    interest: clamp(gm.interest ?? 0, 0, METER_MAX),
    patience: clamp(gm.patience ?? 0, 0, METER_MAX),
    motivations: list(gm.motivations).filter(known),
    pitfalls: list(gm.pitfalls).filter(known),
    found: { motivations: list(found.motivations).filter(known), pitfalls: list(found.pitfalls).filter(known) },
    used: list(gm.used).filter(known),
    over: gm.over === true,
    log: (Array.isArray(gm.log) ? gm.log : []).filter((l) => l && typeof l.text === 'string')
      .map((l) => ({ at: String(l.at || ''), text: l.text })).slice(-LOG_CAP),
  };
}

const tierKey = (tier) => (tier === 1 ? 't1' : tier === 3 ? 't3' : 't2');
const tierText = (tier) => (tier === 1 ? ' (11 or less)' : tier === 3 ? ' (17 or more)' : ' (12 to 16)');

/**
 * Apply one argument to the GM half, by the package's rules.
 * @param {object} gm  the stored GM half (isTracker)
 * @param {{type: 'appeal'|'none'|'pitfall'|'lie', slug?: string, tier?: number, natural?: number|boolean, repeat?: boolean}} arg
 * @param {string} [now]  ISO time for the log line
 * @returns {object} the new GM half; unchanged when the negotiation is over
 */
export function applyArgument(gm, arg, now = new Date().toISOString()) {
  const s = playState(gm);
  if (s.over) return gm;
  const R = ARGUMENT_RULES;
  const name = MOTIVE_NAMES[arg.slug] ?? '';
  let tier = clamp(arg.tier || 2, 1, 3);
  let d;
  let label;
  if (arg.type === 'appeal' && s.used.includes(arg.slug)) {
    d = R.reused;
    label = `Appealed to ${name} again`;
  } else if (arg.type === 'appeal') {
    d = R.appeal[tierKey(tier)];
    label = `Appealed to ${name}${tierText(tier)}`;
  } else if (arg.type === 'pitfall') {
    d = R.pitfall;
    label = `Touched a pitfall, ${name}`;
  } else if (arg.type === 'lie') {
    d = R.lie;
    label = 'Caught in a lie';
  } else {
    if (arg.repeat === true) {
      tier = R.noneRepeatTier;
      label = `Same argument again, no motivation (automatic tier ${tier})`;
    } else {
      label = `Argument with no motivation${tierText(tier)}`;
    }
    d = R.none[tierKey(tier)];
    const nat = R.noneNatural;
    const natHit = arg.natural === true || nat.rolls.includes(Number(arg.natural));
    if (arg.repeat !== true && natHit) {
      d = { interest: d.interest, patience: nat.patience };
      label += `, natural ${arg.natural === true ? nat.rolls.join(' or ') : Number(arg.natural)}`;
    }
  }
  const di = Number(d.interest) || 0;
  const dp = Number(d.patience) || 0;
  s.interest = clamp(s.interest + di, 0, METER_MAX);
  s.patience = clamp(s.patience + dp, 0, METER_MAX);
  // Any appeal with no pitfall and no lie is a successful one, whatever the roll.
  if (arg.type === 'appeal' && !s.used.includes(arg.slug)) {
    s.used.push(arg.slug);
    if (!s.found.motivations.includes(arg.slug)) s.found.motivations.push(arg.slug);
  }
  if (arg.type === 'pitfall' && !s.found.pitfalls.includes(arg.slug)) s.found.pitfalls.push(arg.slug);
  const parts = [];
  if (di) parts.push(`interest ${di > 0 ? '+' : ''}${di}`);
  if (dp) parts.push(`patience ${dp > 0 ? '+' : ''}${dp}`);
  s.log.push({ at: now, text: `${label}: ${parts.length ? parts.join(', ') : 'no change'} (now ${s.interest}/${s.patience}).` });
  const reason = endReason(s);
  if (reason && !s.over) s.log.push({ at: now, text: reason });
  s.over = !!reason;
  if (s.log.length > LOG_CAP) s.log = s.log.slice(s.log.length - LOG_CAP);
  return { ...gm, ...s };
}

/**
 * The half players may read, as the package's derivePublic builds it: the
 * found motivations and pitfalls by name, and the meters only once shown.
 * @param {object} gm
 * @returns {object}
 */
export function derivePublic(gm) {
  const s = playState(gm);
  const names = (slugs) => slugs.map((x) => MOTIVE_NAMES[x]).filter(Boolean);
  const pub = { shown: gm.shown === true, motivationsFound: names(s.found.motivations), pitfallsFound: names(s.found.pitfalls) };
  if (pub.shown) {
    pub.interest = s.interest;
    pub.patience = s.patience;
    pub.response = OFFER_RESPONSES[s.interest] ?? '';
  }
  return pub;
}

/**
 * The arguments the Director can record: each motivation not yet appealed
 * to, those already used (an appeal again only costs patience), no
 * motivation, each pitfall, and caught in a lie. `id` round-trips through
 * the sheet and chat as `parseChoice`'s input.
 * @param {object} gm
 * @param {(slug: string) => string} [labelOf]
 * @returns {{id: string, type: string, slug: string, label: string, again: boolean, rolls: boolean}[]}
 */
export function argumentChoices(gm, labelOf = (slug) => MOTIVE_NAMES[slug] ?? slug) {
  if (!isTracker(gm)) return [];
  const s = playState(gm);
  const out = [];
  const fresh = s.motivations.filter((m) => !s.used.includes(m));
  const used = s.motivations.filter((m) => s.used.includes(m));
  for (const m of fresh) out.push({ id: `appeal:${m}`, type: 'appeal', slug: m, label: labelOf(m), again: false, rolls: true });
  out.push({ id: 'none', type: 'none', slug: '', label: '', again: false, rolls: true });
  for (const p of s.pitfalls) out.push({ id: `pitfall:${p}`, type: 'pitfall', slug: p, label: labelOf(p), again: false, rolls: false });
  out.push({ id: 'lie', type: 'lie', slug: '', label: '', again: false, rolls: false });
  for (const m of used) out.push({ id: `appeal:${m}`, type: 'appeal', slug: m, label: labelOf(m), again: true, rolls: false });
  return out;
}

/**
 * An argument choice's id back to its parts, or null for anything the GM
 * half doesn't offer (a stale button after the tracker changed).
 * @param {object} gm
 * @param {unknown} id
 * @returns {{type: string, slug: string, rolls: boolean}|null}
 */
export function parseChoice(gm, id) {
  const hit = argumentChoices(gm).find((c) => c.id === id);
  return hit ? { type: hit.type, slug: hit.slug, rolls: hit.rolls } : null;
}

/**
 * Interest and Patience before and after an argument, for the preview and
 * the confirmation, or null when the negotiation is over.
 * @param {object} gm
 * @param {object} arg  as applyArgument
 * @returns {{interest: [number, number], patience: [number, number], over: boolean}|null}
 */
export function argumentOutcome(gm, arg) {
  if (!isTracker(gm)) return null;
  const before = playState(gm);
  if (before.over) return null;
  const after = applyArgument(gm, arg, '');
  return { interest: [before.interest, after.interest], patience: [before.patience, after.patience], over: after.over === true };
}

/**
 * What a Draw Steel test roll in chat gives an argument: the tier and the
 * natural roll of the message's last test, or null when the message holds
 * no test that could be an argument. A test on Might or Agility is not one;
 * a test whose characteristic isn't recorded is offered all the same.
 * @param {{parts?: Iterable<{type?: string, rolls?: object[]}>}|null} system  message.system
 * @returns {{tier: 1|2|3, natural: number|null}|null}
 */
export function testFromMessage(system) {
  const parts = system?.parts;
  if (!parts) return null;
  const all = typeof parts.contents !== 'undefined' ? [...parts.contents] : [...(parts.values?.() ?? parts)];
  const test = all.filter((p) => p?.type === 'test').at(-1);
  if (!test) return null;
  const roll = (test.rolls ?? []).filter((r) => r && typeof r.product === 'number').at(-1);
  if (!roll) return null;
  const tier = roll.product;
  if (!(tier >= 1 && tier <= 3)) return null;
  const chr = roll.options?.characteristic;
  if (typeof chr === 'string' && chr && !['reason', 'intuition', 'presence'].includes(chr)) return null;
  const natural = Number(roll.naturalResult);
  return { tier, natural: Number.isFinite(natural) ? natural : null };
}
