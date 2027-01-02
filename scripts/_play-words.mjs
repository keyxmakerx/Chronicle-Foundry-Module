/**
 * Chronicle Sync - the words an ability's play is told in (pure)
 *
 * Turns a play (`ability-play.mjs`) into the lines the strip, the bar on the
 * map and the held card show. `t` looks a key up under
 * `CHRONICLE.Fight.Play`. Everything returned is plain text; whoever draws it
 * escapes it. Nothing is added here that the play left out.
 */

const WHY_SLOT = Object.freeze({ main: 'Main', maneuver: 'Maneuver', move: 'Move' });

/** What stands in the way, as one sentence. */
export function barWords(bar, t) {
  if (!bar || bar.ok) return '';
  const d = bar.data ?? {};
  if (bar.why === 'ActionGone') return t(`Bar.ActionGone.${WHY_SLOT[d.slot] ?? 'Main'}`);
  if (bar.why === 'CantPay') return t('Bar.CantPay', { have: d.have, cost: d.cost, label: d.label });
  if (bar.why === 'StateForbids') {
    const names = (d.states ?? []).filter((s) => s !== 'other').map((s) => t(`State.${s}`));
    return names.length ? t('Bar.StateForbids', { states: names.join(', ') }) : t('Bar.Forbidden');
  }
  return t(`Bar.${bar.why}`);
}

/** The same, short, for the Director's ask: "1 Piety short". */
export function shortWords(bar, t) {
  const d = bar?.data ?? {};
  return bar?.why === 'CantPay' ? t('Short', { n: d.short, label: d.label }) : t(`Ask.${bar?.why}`);
}

/** What using it spends and leaves: "Your main action. Leaves you 1 Piety." */
export function spendWords(play, type, t, { own = true } = {}) {
  const out = [];
  const key = ['main', 'maneuver', 'move', 'freeManeuver', 'triggered', 'freeTriggered', 'villain'].includes(type) ? type : '';
  if (key) out.push(t(`${own ? 'Yours' : 'Its'}.${key}`));
  const pay = play.checks.find((c) => c.k === 'cost')?.data;
  if (pay && pay.have !== null && pay.left >= 0) out.push(t(own ? 'Leaves' : 'LeavesDirector', { n: pay.left, label: pay.label }));
  return out.join(' ');
}

/** One edge or bane with its reason: "Edge: you're above it". */
function reasonLine(r, t) {
  const size = Math.abs(r.edge) >= 2 ? 'Double' : '';
  return t(`${r.edge > 0 ? 'Edge' : 'Bane'}${size}`, { why: t(`Reason.${r.k}`) });
}

/** Why a roll has the edges and banes it has; what no reason covers is a plain count. */
export function reasonLines(roll, t) {
  const out = (roll?.reasons ?? []).map((r) => reasonLine(r, t));
  const more = roll?.more ?? {};
  if (more.edges > 0) out.push(t(more.edges === 1 ? 'MoreEdge' : 'MoreEdges', { n: more.edges }));
  if (more.banes > 0) out.push(t(more.banes === 1 ? 'MoreBane' : 'MoreBanes', { n: more.banes }));
  return out;
}

/** The chance of the middle result or better. */
export function hitChance(roll) {
  return roll?.odds ? roll.odds[1] + roll.odds[2] : null;
}

/** The dice, with a shifted tier said in words. */
export function diceWords(roll, t) {
  if (!roll?.dice) return '';
  return roll.shift ? t(roll.shift === 'up' ? 'TierUp' : 'TierDown', { dice: roll.dice }) : roll.dice;
}

/**
 * The held card's face.
 * @param {object} p
 * @param {string} p.name  the ability
 * @param {string} p.at  the creature under it as this person may read it, '' for nobody
 * @param {boolean} [p.over]  whether it is over somebody
 * @param {{look: string, roll?: object}|null} p.row  that creature's line of the play
 * @param {object} p.play
 * @param {number|null} p.hit  the middle result's damage, where it is a plain number
 * @param {string} p.stop  what stands in the way, in words
 * @param {(key: string, data?: object) => string} t
 * @returns {{title: string, at: string, big: string, hits: string, odds: number[]|null, lines: string[], no: string}}
 */
export function cardFace({ name, at, over = false, row, play, hit, stop }, t) {
  const face = { title: name, at: over ? t('At', { name: at || t('Someone') }) : '', big: '', hits: '', odds: null, lines: [], no: stop };
  if (over && row && row.look !== 'pick') {
    face.no = t(row.look === 'blocked' ? 'NoLine' : 'TooFar');
    return face;
  }
  const roll = over ? row?.roll : play.roll;
  if (!roll) {
    if (!stop) face.lines = [t(over ? 'LetGoUse' : play.shape === 'pick' ? 'DropOn' : play.shape === 'area' ? 'LetGoArea' : 'LetGoUse')];
    return face;
  }
  const chance = hitChance(roll);
  if (chance !== null && over) {
    face.big = `${chance}%`;
    face.hits = hit === null ? t('Better') : t('HitsFor', { n: hit });
    face.odds = roll.odds;
  }
  face.lines = [diceWords(roll, t), ...reasonLines(roll, t)].filter(Boolean);
  return face;
}

/** The test its targets make, one line for each creature this person may read. */
export function testLines(test, nameOf, t, most = 6) {
  if (!test) return [];
  const rows = test.rows.filter((r) => r.roll?.odds);
  const out = rows.slice(0, most).map((r) => t('TestRow', { name: nameOf(r.id) || t('Someone'), pct: r.roll.odds[0], dice: diceWords(r.roll, t) }));
  if (rows.length > most) out.push(t('TestMore', { n: rows.length - most }));
  return out;
}
