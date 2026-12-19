/**
 * Chronicle Sync - the fight record, the pure rules.
 *
 * A fight leaves nothing behind once its Combat is deleted, so the active GM's
 * client keeps a compact record while it is played and sends the whole of it
 * to Chronicle (`PUT /fights/:fightKey`), where the campaign AI reads it.
 * Everything that touches Foundry lives in fight-record.mjs; this file is
 * plain data in, plain data out, pinned by tools/test-fight-record.mjs.
 *
 * Nothing here decides what a player may see: Chronicle's server drops
 * Malice, hidden creatures and non-hero Stamina for players. The record
 * only has to say truthfully which combatants are hidden.
 */

export const KINDS = ['turn', 'ability', 'damage', 'heal', 'condition', 'condition_end', 'down', 'up', 'malice', 'note'];
export const SIDES = ['heroes', 'enemies', 'others'];

export const MAX_COMBATANTS = 200;
export const MAX_EVENTS = 3000;
const MAX_NAME = 120;
const MAX_COMBATANT_NAME = 100;
const MAX_LABEL = 120;
const MAX_OUTCOME = 200;
const KEY_PATTERN = /^[A-Za-z0-9]{1,40}$/;

/** Whether an id may be a fight key (Chronicle's own pattern). */
export function validFightKey(id) {
  return typeof id === 'string' && KEY_PATTERN.test(id);
}

/** Plain text of at most `max` characters: tags removed, spaces collapsed. */
export function plain(text, max) {
  return String(text ?? '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}

const wholeOrNull = (n) => (typeof n === 'number' && Number.isFinite(n) ? Math.trunc(n) : null);

/**
 * Which side a combatant fights on: heroes are a Draw Steel hero or anything a
 * player owns; of the rest, hostile and unknown dispositions are enemies and
 * friendly or neutral ones are others.
 * @param {{type?: string, playerOwned?: boolean, disposition?: number|null}} a
 *   `disposition` is Foundry's token disposition (1 friendly, 0 neutral,
 *   -1 hostile, -2 secret).
 * @returns {'heroes'|'enemies'|'others'}
 */
export function sideFor(a) {
  if (a?.type === 'hero' || a?.playerOwned) return 'heroes';
  const d = a?.disposition;
  return typeof d === 'number' && d >= 0 ? 'others' : 'enemies';
}

/** A combatant as the record holds it, or null when it has no usable key. */
export function cleanCombatant(c) {
  const key = typeof c?.key === 'string' ? c.key : '';
  if (!key || key.length > 64) return null;
  return {
    key,
    name: plain(c.name, MAX_COMBATANT_NAME) || 'Unnamed',
    side: SIDES.includes(c.side) ? c.side : 'enemies',
    hidden: !!c.hidden,
    pageId: typeof c.pageId === 'string' ? c.pageId.slice(0, 64) : '',
    down: !!c.down,
  };
}

/** A Draw Steel power roll's tier from its total: 11 or less 1, 12 to 16 2, 17 or more 3. */
export function tierFromTotal(total) {
  if (typeof total !== 'number' || !Number.isFinite(total)) return null;
  return total <= 11 ? 1 : total <= 16 ? 2 : 3;
}

/**
 * The tier of an ability roll: a number 1 to 3 the roll itself carries, else
 * the one its total gives. A roll that is not two d10 has no tier, and a
 * natural 19 or 20 is tier 3 whatever the total.
 * @param {{tier?: number, total?: number, dice?: {faces?: number, results?: {result: number, active?: boolean}[]}[]}} roll
 */
export function tierOf(roll) {
  const own = roll?.tier;
  if (Number.isInteger(own) && own >= 1 && own <= 3) return own;
  const dice = (roll?.dice ?? []).filter((d) => d?.faces === 10);
  const results = dice.flatMap((d) => (d.results ?? []).filter((r) => r.active !== false).map((r) => r.result));
  if (dice.length !== (roll?.dice ?? []).length || results.length !== 2) return null;
  if (results[0] + results[1] >= 19) return 3;
  return tierFromTotal(roll.total);
}

/**
 * The events a Stamina change makes: damage or healing by the size of the
 * change, then `down` on reaching 0 or below and `up` on coming back above 0.
 * Which of down and up is wanted is for the record to say (a defeated mark
 * may have said it first), so the change is returned and `down` is left out.
 * @returns {{kind: 'damage'|'heal', amount: number, left: number}|null}
 */
export function staminaChange(before, after) {
  if (typeof before !== 'number' || typeof after !== 'number' || !Number.isFinite(before) || !Number.isFinite(after)) return null;
  if (after === before) return null;
  return { kind: after < before ? 'damage' : 'heal', amount: Math.abs(after - before), left: after };
}

/** "The heroes won" when there are enemies and every one is down, else nothing. */
export function outcomeOf(combatants) {
  const enemies = (combatants ?? []).filter((c) => c.side === 'enemies');
  return enemies.length && enemies.every((c) => c.down) ? 'The heroes won' : '';
}

/**
 * One fight, as it is played. `add` fills the round and whose turn it was
 * from what the record knows, and keeps the first MAX_EVENTS - 1 events; the
 * body closes a cut record with one note saying so.
 */
export class FightRecord {
  /**
   * @param {{id: string, name?: string, scene?: string, encounterId?: string, startedAt?: string}} meta
   */
  constructor(meta) {
    this.id = String(meta.id);
    this.name = plain(meta.name, MAX_NAME);
    this.scene = plain(meta.scene, MAX_NAME);
    this.encounterId = typeof meta.encounterId === 'string' ? meta.encounterId.slice(0, 64) : '';
    this.startedAt = meta.startedAt || new Date().toISOString();
    this.endedAt = typeof meta.endedAt === 'string' ? meta.endedAt : '';
    this.status = 'running';
    this.round = 0;
    this.turn = '';
    this.combatants = [];
    this.events = [];
    this.cut = false;
  }

  /** Rebuild a running record saved with toJSON; null when it is not one. */
  static from(raw) {
    return raw?.status === 'ended' ? null : FightRecord._rebuild(raw);
  }

  /** Rebuild a finished record that was never delivered; null when it is not one. */
  static fromEnded(raw) {
    return raw?.status === 'ended' && raw.endedAt ? FightRecord._rebuild(raw) : null;
  }

  static _rebuild(raw) {
    if (!raw || typeof raw !== 'object' || !validFightKey(raw.id)) return null;
    const rec = new FightRecord(raw);
    if (raw.status === 'ended') rec.status = 'ended';
    rec.round = Number.isInteger(raw.round) && raw.round > 0 ? raw.round : 0;
    rec.turn = typeof raw.turn === 'string' ? raw.turn : '';
    rec.combatants = (Array.isArray(raw.combatants) ? raw.combatants : []).map(cleanCombatant).filter(Boolean).slice(0, MAX_COMBATANTS);
    rec.events = (Array.isArray(raw.events) ? raw.events : []).map(cleanEvent).filter(Boolean).slice(0, MAX_EVENTS - 1);
    rec.cut = !!raw.cut;
    return rec;
  }

  toJSON() {
    return {
      id: this.id, name: this.name, scene: this.scene, encounterId: this.encounterId, startedAt: this.startedAt,
      endedAt: this.endedAt, status: this.status, round: this.round, turn: this.turn, combatants: this.combatants, events: this.events, cut: this.cut,
    };
  }

  /**
   * Replace the combatants with what the table has now, keeping the `down`
   * the record already knows (a combatant that went down stays down until an
   * `up` says otherwise). Hidden is always the fresh answer. A combatant that
   * has left the table stays with its last state, after the current ones, so
   * Chronicle keeps the events that name it; the cap drops those first.
   */
  setCombatants(list) {
    const was = new Map(this.combatants.map((c) => [c.key, c]));
    const now = (list ?? []).map(cleanCombatant).filter(Boolean)
      .map((c) => ({ ...c, down: was.get(c.key)?.down ?? c.down }));
    const here = new Set(now.map((c) => c.key));
    const gone = this.combatants.filter((c) => !here.has(c.key));
    this.combatants = [...now, ...gone].slice(0, MAX_COMBATANTS);
  }

  combatant(key) {
    return this.combatants.find((c) => c.key === key) ?? null;
  }

  /**
   * Set a combatant's down state; true when that changed it, so the caller
   * writes one `down` or `up` event however many things said so.
   */
  setDown(key, down) {
    const c = this.combatant(key);
    if (!c || c.down === !!down) return false;
    c.down = !!down;
    return true;
  }

  /** Move to a round and name whose turn it is ('' for nobody). */
  setTurn(round, turn) {
    if (Number.isInteger(round) && round >= this.round) this.round = round;
    this.turn = typeof turn === 'string' ? turn : '';
  }

  /** Add one event; false when the record is closed or the cap has been reached. */
  add(event) {
    if (this.status !== 'running') return false;
    const ev = cleanEvent({ round: this.round, turn: this.turn, ...event });
    if (!ev) return false;
    if (this.events.length >= MAX_EVENTS - 1) {
      this.cut = true;
      return false;
    }
    this.events.push(ev);
    return true;
  }

  /** Close the record; nothing more is added after this. */
  end(endedAt = new Date().toISOString()) {
    this.status = 'ended';
    this.endedAt = endedAt;
  }

  /** The `PUT /fights/:fightKey` body. */
  body() {
    const events = this.cut
      ? [...this.events, cleanEvent({ round: this.round, kind: 'note', label: 'The rest of this fight was cut: too many events to keep.' })]
      : this.events;
    const body = {
      name: this.name || 'A fight',
      status: this.status,
      startedAt: this.startedAt,
      round: this.round,
      combatants: this.combatants,
      events,
    };
    if (this.scene) body.scene = this.scene;
    if (this.encounterId) body.encounterId = this.encounterId;
    if (this.status === 'ended') {
      body.endedAt = this.endedAt;
      body.outcome = plain(outcomeOf(this.combatants), MAX_OUTCOME);
    }
    return body;
  }
}

/** One event as sent, or null when its kind is not one Chronicle knows. */
export function cleanEvent(e) {
  if (!e || !KINDS.includes(e.kind)) return null;
  const round = wholeOrNull(e.round);
  return {
    round: round !== null && round >= 0 ? round : 0,
    turn: typeof e.turn === 'string' ? e.turn : '',
    kind: e.kind,
    who: typeof e.who === 'string' ? e.who : '',
    target: typeof e.target === 'string' ? e.target : '',
    label: plain(e.label, MAX_LABEL),
    amount: wholeOrNull(e.amount),
    left: wholeOrNull(e.left),
    tier: Number.isInteger(e.tier) && e.tier >= 1 && e.tier <= 3 ? e.tier : null,
    total: wholeOrNull(e.total),
  };
}

/** Whether a failed PUT means this Chronicle has no fight records route. */
export function isRouteMissing(err) {
  return err?.status === 404;
}

/**
 * Sends one record at a time. A send asked for while one is in flight is
 * remembered and made when that one settles, with the newest body. A failure
 * is reported and leaves the record dirty for the next send; a closed record
 * is tried a second time and then let go. A 404 stops it for good.
 */
export class FightSender {
  /**
   * @param {object} o
   * @param {(body: object) => Promise<unknown>} o.put - sends the body
   * @param {(err: Error, final: boolean) => void} [o.onError]
   * @param {() => void} [o.onMissing] - called once, on the first 404
   * @param {() => boolean} [o.ready] - false while a send cannot be made (not connected)
   * @param {number} [o.retryMs] - wait before a closed record's second try
   * @param {(ms: number) => Promise<void>} [o.sleep]
   */
  constructor({ put, onError = () => {}, onMissing = () => {}, ready = () => true, retryMs = 3000, sleep }) {
    this._put = put;
    this._onError = onError;
    this._onMissing = onMissing;
    this._ready = ready;
    this._retryMs = retryMs;
    this._sleep = sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    this._chain = null;
    this._again = false;
    this.stopped = false;
    this.dirty = true;
  }

  /**
   * Send the record's current body. Resolves true when Chronicle has it.
   * @param {FightRecord} record
   */
  async send(record) {
    if (this.stopped) return false;
    if (this._chain) {
      // The newest body goes out once the one in flight has settled.
      this._again = true;
      return this._chain;
    }
    // The chain is cleared in the same synchronous step that sees no send
    // waiting, so a send asked for can never land on a chain already finished.
    this._chain = (async () => {
      try {
        let ok = false;
        do {
          this._again = false;
          ok = await this._attempt(record);
        } while (this._again && !this.stopped);
        return ok;
      } finally {
        this._chain = null;
      }
    })();
    return this._chain;
  }

  async _attempt(record) {
    const tries = record.status === 'ended' ? 2 : 1;
    for (let attempt = 0; attempt < tries && !this.stopped; attempt += 1) {
      if (attempt) await this._sleep(this._retryMs);
      if (await this._once(record)) return true;
    }
    return false;
  }

  async _once(record) {
    if (!this._ready()) {
      this._onError(new Error('not connected'), record.status === 'ended');
      return false;
    }
    try {
      await this._put(record.body());
      this.dirty = false;
      return true;
    } catch (err) {
      if (isRouteMissing(err)) {
        this.stopped = true;
        this._onMissing();
        return false;
      }
      this.dirty = true;
      this._onError(err, record.status === 'ended');
      return false;
    }
  }
}

/** Most finished records kept for a later retry. */
export const MAX_KEPT_ENDED = 5;

/**
 * The setting's drafts: every running record, and at most `max` finished but
 * undelivered ones, the newest by end time.
 * @param {Record<string, object>} drafts
 */
export function trimDrafts(drafts, max = MAX_KEPT_ENDED) {
  const out = {};
  const ended = [];
  for (const [id, d] of Object.entries(drafts ?? {})) {
    if (d?.status === 'ended') ended.push([id, d]);
    else out[id] = d;
  }
  ended.sort((a, b) => String(b[1].endedAt ?? '').localeCompare(String(a[1].endedAt ?? '')));
  for (const [id, d] of ended.slice(0, max)) out[id] = d;
  return out;
}
