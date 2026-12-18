/**
 * Chronicle Sync - Malice features for the Combat tab (pure)
 *
 * Chronicle serves the Director's Malice features (the basic ones every
 * monster has, and each monster group's own). This works out which of them a
 * fight can spend: the groups present, each group's features, who is
 * affordable. Director knowledge: the callers show it to the GM only.
 */

// The system's keyword keys are camel case (voicelessTalker), group names are words.
const slug = (v) => String(v ?? '').trim().replace(/([a-z])([A-Z])/g, '$1-$2').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

/** The spellings a keyword can take in a group's plural name: Goblin, Goblins, Dwarf, Dwarves. */
export function keywordForms(keyword) {
  const w = slug(keyword);
  if (!w) return [];
  const out = [w, `${w}s`, `${w}es`];
  if (/y$/.test(w)) out.push(`${w.slice(0, -1)}ies`);
  if (/fe?$/.test(w)) out.push(w.replace(/fe?$/, 'ves'));
  return out;
}

/** The group names the features file has, by slug. */
function groupIndex(items) {
  const groups = new Map();
  for (const x of items) {
    const n = x?.properties?.group;
    if (n && !groups.has(slug(n))) groups.set(slug(n), String(n));
  }
  return groups;
}

/**
 * The group a creature belongs to: the first keyword that spells a group the
 * features have. '' when none.
 * @param {Iterable<string>} keywords
 * @param {Array<object>} items - the features
 */
export function groupOf(keywords, items) {
  const groups = groupIndex(items ?? []);
  for (const k of keywords ?? []) {
    for (const form of keywordForms(k)) if (groups.has(form)) return groups.get(form);
  }
  return '';
}

/** Can the Director pay for it now? A feature with no readable cost is never dimmed. */
export function affordable(item, malice) {
  const cost = Number(item?.properties?.cost);
  if (!Number.isFinite(cost) || malice == null) return true;
  return cost <= Number(malice);
}

/** The feature's own cost text, else "N Malice" through `words(n)`. */
export function costWords(item, words) {
  const p = item?.properties ?? {};
  if (p.cost_text) return plainRules(p.cost_text);
  return Number.isFinite(Number(p.cost)) ? words(Number(p.cost)) : '';
}

/** Drop `{@category term|shown}` markup to the words a reader sees. */
export function plainRules(text) {
  return String(text ?? '').replace(/\{@\w+\s+([^}|]+)(?:\|([^}]*))?\}/g, (_m, term, shown) => (shown || term).trim());
}

/**
 * What a fight can spend, grouped: each group present (in the order first
 * met), then Basic. A feature with `min_level` shows only when some creature
 * of its group (any creature, for a basic one) has at least that level.
 * @param {Array<object>} items - the features file
 * @param {Array<{keywords: Iterable<string>, level: number}>} creatures - the foes in the fight
 * @param {number|null} malice - the Director's Malice now
 * @returns {Array<{group: string, items: Array<{item: object, affordable: boolean}>}>}
 */
export function featuresForFight(items, creatures, malice) {
  const list = Array.isArray(items) ? items.filter((x) => x?.properties) : [];
  const levels = new Map();
  let top = -Infinity;
  for (const c of creatures ?? []) {
    const group = groupOf(c.keywords, list);
    const level = Number(c.level);
    const lv = Number.isFinite(level) ? level : 0;
    top = Math.max(top, lv);
    if (group) levels.set(group, Math.max(levels.get(group) ?? -Infinity, lv));
  }
  const keep = (x, best) => {
    const min = Number(x.properties.min_level);
    return !Number.isFinite(min) || min <= 0 || best >= min;
  };
  const pack = (xs) => xs.map((item) => ({ item, affordable: affordable(item, malice) }));
  const sections = [];
  for (const [group, best] of levels) {
    const own = list.filter((x) => String(x.properties.group ?? '') === group && keep(x, best));
    if (own.length) sections.push({ group, items: pack(own) });
  }
  if ((creatures ?? []).length) {
    const basic = list.filter((x) => !x.properties.group && keep(x, top));
    if (basic.length) sections.push({ group: '', items: pack(basic) });
  }
  return sections;
}

/**
 * The drawer's plain view: per section a title, and per feature its name,
 * cost, whether it is out of reach, and its lines (the effect or description,
 * then each tier). Rules markup is already reduced to words.
 * @param {ReturnType<typeof featuresForFight>} sections
 * @param {{basic: string, cost: (n: number) => string}} words
 */
export function drawerView(sections, words) {
  return sections.map((s) => ({
    title: s.group || words.basic,
    items: s.items.map(({ item, affordable: ok }) => {
      const p = item.properties;
      const lines = [p.effect || item.description, p.tier1, p.tier2, p.tier3]
        .map((l) => plainRules(l).trim()).filter(Boolean);
      return { name: String(item.name ?? ''), cost: costWords(item, words.cost), dim: !ok, lines };
    }),
  }));
}
