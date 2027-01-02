/**
 * A game system with just enough negotiation rules for a talk, uploaded to a
 * campaign as its own. A fresh Chronicle has no system installed, and a talk
 * needs one. The words and numbers are the bench's, not any game's.
 */
import { crc32 } from 'node:zlib';
import { CHRONICLE_URL } from './chronicle.mjs';

const d = (interest, patience) => ({ interest, patience });
const entry = (slug, kind, properties = {}, name = slug) => ({ slug, name, source: 'custom', description: `${name} on the bench.`, properties: { kind, ...properties } });
const ROWS = { t1: d(0, -1), t2: d(1, -1), t3: d(1, 0) };
const STATS = [{ key: 'wit', label: 'Wit' }, { key: 'nerve', label: 'Nerve' }];

const MANIFEST = {
  id: 'bench-talks',
  name: 'Bench talks',
  version: '1.0.0',
  api_version: '1',
  status: 'available',
  rules: {
    roll: { dice: '2d10', tiers: [{ tier: 1, max: 11 }, { tier: 2, min: 12, max: 16 }, { tier: 3, min: 17 }] },
    characteristics: STATS,
  },
  crafting: { dice: '2d10', characteristics: STATS, edge: 2, bane: -2, tiers: [11, 16], tests: { skill: 2, critical: [19, 20] } },
  categories: [{ slug: 'negotiation', name: 'Negotiation', fields: [{ key: 'kind', label: 'Kind', type: 'string' }] }],
};

const NEGOTIATION = [
  entry('interest', 'meter', { minimum: 0, maximum: 5 }),
  entry('attitude-neutral', 'attitude', d(2, 3), 'Neutral'),
  entry('motivation-rivers', 'motivation', {}, 'Rivers'),
  entry('motivation-iron', 'motivation', {}, 'Iron'),
  entry('argument-appeal-to-motivation', 'argument', { roll: '2d10 + Wit or Nerve', tiers: ROWS }),
  entry('argument-no-motivation', 'argument', { roll: '2d10 + Wit or Nerve', tiers: { t1: d(-1, -1), t2: d(0, -1), t3: d(1, -1) } }),
  entry('argument-motivation-reused', 'argument', d(0, -1)),
  entry('argument-pitfall-used', 'argument', d(-1, -1)),
  entry('argument-caught-in-lie', 'argument', d(-1, 0)),
  entry('uncovering-motivations', 'test', { roll: '2d10 + Wit or Nerve', tiers: { t1: d(0, -1), t2: d(0, 0), t3: d(0, 0) } }),
  ...[0, 1, 2, 3, 4, 5].map((n) => entry(`offer-interest-${n}`, 'offer', { interest: n, response: n > 2 ? 'Yes' : 'No' })),
];

/** A zip of stored files; the bench has no zip library. */
function zip(files) {
  const parts = [];
  const central = [];
  let at = 0;
  for (const [name, value] of Object.entries(files)) {
    const body = Buffer.from(JSON.stringify(value));
    const label = Buffer.from(name);
    const fixed = Buffer.alloc(26);
    fixed.writeUInt16LE(20, 0);
    fixed.writeUInt16LE(33, 8); // a valid date: 1 January 1980
    fixed.writeUInt32LE(crc32(body), 10);
    fixed.writeUInt32LE(body.length, 14);
    fixed.writeUInt32LE(body.length, 18);
    fixed.writeUInt16LE(label.length, 22);
    const tail = Buffer.alloc(14);
    tail.writeUInt32LE(at, 10);
    central.push(Buffer.from([0x50, 0x4b, 1, 2, 20, 0]), fixed, tail, label);
    parts.push(Buffer.from([0x50, 0x4b, 3, 4]), fixed, label, body);
    at += 30 + label.length + body.length;
  }
  const dir = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(files).length, 8);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(dir.length, 12);
  end.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, dir, end]);
}

/** Install it through the owner's own upload, before the world opens. */
export async function installTalkSystem(seed) {
  const form = new FormData();
  form.append('file', new Blob([zip({ 'manifest.json': MANIFEST, 'data/negotiation.json': NEGOTIATION })], { type: 'application/zip' }), 'bench-talks.zip');
  const r = await fetch(`${CHRONICLE_URL}/campaigns/${seed.campaignId}/systems/upload`, {
    method: 'POST', redirect: 'manual', headers: { cookie: seed.web.cookie(), 'x-csrf-token': seed.web.csrf() }, body: form,
  });
  if (r.status !== 200) throw new Error(`the bench's talk system was not installed: HTTP ${r.status} ${(await r.text()).slice(0, 300)}`);
}
