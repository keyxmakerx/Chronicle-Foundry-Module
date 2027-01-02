/**
 * The Chronicle side of the bench: seeds a campaign through Chronicle's own
 * web forms (register, log in, create a campaign, create API keys) and gives
 * scenarios a second client for "someone edited this in Chronicle".
 *
 * The module gets one key; Chronicle-side edits use another, so they look
 * like a different writer and are never mistaken for the module's echo.
 */

export const CHRONICLE_URL = (process.env.CHRONICLE_URL || 'http://127.0.0.1:18080').replace(/\/+$/, '');

/** Minimal cookie-jar fetch for the web forms (double-submit CSRF). */
function webSession() {
  const jar = new Map();
  const store = (res) => {
    for (const line of res.headers.getSetCookie?.() || []) {
      const [pair] = line.split(';');
      const i = pair.indexOf('=');
      jar.set(pair.slice(0, i).trim(), pair.slice(i + 1).trim());
    }
  };
  const cookie = () => [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
  const csrf = () => jar.get('chronicle_csrf') || '';
  return {
    cookie,
    csrf,
    async get(path, headers = {}) {
      const res = await fetch(CHRONICLE_URL + path, { headers: { ...headers, cookie: cookie() }, redirect: 'manual' });
      store(res);
      return res;
    },
    async post(path, form) {
      const res = await fetch(CHRONICLE_URL + path, {
        method: 'POST',
        redirect: 'manual',
        headers: {
          cookie: cookie(),
          'content-type': 'application/x-www-form-urlencoded',
          'x-csrf-token': csrf(),
        },
        body: new URLSearchParams(form).toString(),
      });
      store(res);
      return res;
    },
    async postJSON(path, body) {
      const res = await fetch(CHRONICLE_URL + path, {
        method: 'POST',
        redirect: 'manual',
        headers: { cookie: cookie(), 'content-type': 'application/json', 'x-csrf-token': csrf() },
        body: JSON.stringify(body),
      });
      store(res);
      return res;
    },
    async putJSON(path, body) {
      const res = await fetch(CHRONICLE_URL + path, {
        method: 'PUT',
        redirect: 'manual',
        headers: { cookie: cookie(), 'content-type': 'application/json', 'x-csrf-token': csrf() },
        body: JSON.stringify(body),
      });
      store(res);
      return res;
    },
  };
}

let seq = 0;
let owner = null;

/**
 * One owner per run (Chronicle rate-limits sign-ups), logged in once; each
 * scenario gets its own campaign under it.
 */
async function ownerSession() {
  if (owner) return owner;
  // The pid keeps two files started in the same millisecond apart.
  const tag = `${Date.now().toString(36)}-${process.pid}`;
  const web = webSession();
  await web.get('/register');
  const displayName = `Bench GM ${tag}`;
  const password = 'bench-password-1';
  // Chronicle allows 5 sign-ups a minute per address and each file signs up
  // once, so a short file finishing early can be refused; wait it out.
  let res;
  for (let attempt = 0; attempt < 8; attempt++) {
    res = await web.post('/register', { email: `gm-${tag}@bench.test`, display_name: displayName, password, confirm: password });
    if (res.status !== 429) break;
    await new Promise((r) => setTimeout(r, (Number(res.headers.get('retry-after')) || 10) * 1000));
  }
  if (res.status !== 303) throw new Error(`register failed: HTTP ${res.status}`);
  owner = { web, displayName };
  return owner;
}

/**
 * A fresh campaign and two API keys. Each scenario gets its own campaign so
 * counts ("exactly one page") are never polluted by another.
 */
export async function seedCampaign(label = 'bench') {
  seq += 1;
  const { web, displayName } = await ownerSession();
  const res = await web.post('/campaigns', { name: `${label} ${seq}`, description: 'sync bench', genre: 'fantasy' });
  const loc = res.headers.get('location') || '';
  const campaignId = loc.match(/\/campaigns\/([0-9a-f-]{36})/)?.[1];
  if (!campaignId) throw new Error(`campaign create failed: HTTP ${res.status} ${loc}`);

  // Retried because an older Chronicle's key prefix has only 256 values and a
  // clash fails the create.
  const makeKey = async (name) => {
    let status = 0;
    for (let attempt = 0; attempt < 8; attempt++) {
      const r = await web.post(`/campaigns/${campaignId}/api-keys`, {
        name, vtt_tag: 'foundry', perm_read: 'on', perm_write: 'on', perm_sync: 'on',
      });
      status = r.status;
      const key = (await r.text()).match(/chron_[a-f0-9]{64}/)?.[0];
      if (key) return key;
    }
    throw new Error(`api key create failed: HTTP ${status}`);
  };
  const moduleKey = await makeKey('bench foundry module');
  const otherKey = await makeKey('bench chronicle editor');
  // Maps are made only through the owner's web routes, with the campaign's
  // maps add-on switched on first; the sync API reads them.
  let mapsOn = false;
  const createMap = async (name) => {
    if (!mapsOn) {
      const list = await (await web.get(`/campaigns/${campaignId}/addons`)).json();
      const maps = list.find((a) => a.addon_slug === 'maps');
      if (!maps) throw new Error('no maps add-on');
      if (!maps.enabled) {
        const r = await fetch(`${CHRONICLE_URL}/campaigns/${campaignId}/addons/${maps.addon_id}/toggle`, {
          method: 'PUT', redirect: 'manual',
          headers: { cookie: web.cookie(), 'content-type': 'application/x-www-form-urlencoded', 'x-csrf-token': web.csrf() },
          body: 'action=enable',
        });
        if (r.status >= 400) throw new Error(`maps add-on not enabled: HTTP ${r.status}`);
      }
      mapsOn = true;
    }
    const r = await web.postJSON(`/campaigns/${campaignId}/maps`, { name });
    const text = await r.text();
    if (r.status >= 300) throw new Error(`map create failed: HTTP ${r.status} ${text.slice(0, 200)}`);
    return JSON.parse(text);
  };
  // Owner reassignment is a web route (Scribe and up) and needs the claiming
  // add-on on; null clears it. Switch the add-on on before the world opens,
  // since the module reads add-on state when it connects.
  const enableClaiming = async () => {
    const list = await (await web.get(`/campaigns/${campaignId}/addons`)).json();
    const claim = list.find((a) => a.addon_slug === 'player-character-claiming');
    if (!claim) throw new Error('no claiming add-on');
    if (!claim.enabled) {
      const r = await fetch(`${CHRONICLE_URL}/campaigns/${campaignId}/addons/${claim.addon_id}/toggle`, {
        method: 'PUT', redirect: 'manual',
        headers: { cookie: web.cookie(), 'content-type': 'application/x-www-form-urlencoded', 'x-csrf-token': web.csrf() },
        body: 'action=enable',
      });
      if (r.status >= 400) throw new Error(`claiming add-on not enabled: HTTP ${r.status}`);
    }
  };
  const assignOwner = async (entityId, ownerUserId) => {
    const r = await fetch(`${CHRONICLE_URL}/campaigns/${campaignId}/entities/${entityId}/owner`, {
      method: 'PUT', redirect: 'manual',
      headers: { cookie: web.cookie(), 'content-type': 'application/json', 'x-csrf-token': web.csrf() },
      body: JSON.stringify({ owner_user_id: ownerUserId }),
    });
    if (r.status >= 300) throw new Error(`owner assign failed: HTTP ${r.status} ${(await r.text()).slice(0, 200)}`);
  };
  // What a character may say is written on their page, a web route.
  const sayings = async (entityId, path = '', method = 'GET', body = undefined) => {
    const r = await fetch(`${CHRONICLE_URL}/campaigns/${campaignId}/entities/${entityId}/sayings${path}`, {
      method, redirect: 'manual',
      headers: { cookie: web.cookie(), 'content-type': 'application/json', 'x-csrf-token': web.csrf() },
      body: body && JSON.stringify(body),
    });
    if (r.status >= 300) throw new Error(`sayings ${method} failed: HTTP ${r.status} ${(await r.text()).slice(0, 200)}`);
    return r.status === 204 ? null : r.json();
  };
  // Tie a page to a hero as their companion; Chronicle then gives it the
  // hero's owner, as the "Give to a hero as a pet" panel does.
  const tieCompanion = async (entityId, heroId) => {
    const r = await fetch(`${CHRONICLE_URL}/campaigns/${campaignId}/entities/${entityId}/companion-of`, {
      method: 'PUT', redirect: 'manual',
      headers: { cookie: web.cookie(), 'content-type': 'application/json', 'x-csrf-token': web.csrf() },
      body: JSON.stringify({ hero_id: heroId }),
    });
    if (r.status >= 300) throw new Error(`companion tie failed: HTTP ${r.status} ${(await r.text()).slice(0, 200)}`);
  };
  // Sidebar folders are web routes too: make one in a category, nest it
  // under another, and file a page into it.
  /** Change categories as the Customizer's Save does; `items` is its draft, by category key. */
  const customizeCategories = async (items) => {
    const at = `/campaigns/${campaignId}/customize`;
    const saved = await web.putJSON(`${at}/draft`, { version: 0, draft: { categories: { items } } });
    if (saved.status >= 300) throw new Error(`category draft failed: HTTP ${saved.status} ${(await saved.text()).slice(0, 200)}`);
    const r = await web.postJSON(`${at}/publish`, { version: (await saved.json()).version });
    const out = await r.json();
    if (r.status >= 300 || out.failed?.length) throw new Error(`category save failed: HTTP ${r.status} ${JSON.stringify(out).slice(0, 300)}`);
  };
  const createFolder = async (name, entityTypeId, parentId = null) => {
    const r = await web.postJSON(`/campaigns/${campaignId}/sidebar-nodes`, { name, entity_type_id: entityTypeId });
    const text = await r.text();
    if (r.status >= 300) throw new Error(`folder create failed: HTTP ${r.status} ${text.slice(0, 200)}`);
    const node = JSON.parse(text);
    if (parentId) {
      const m = await web.putJSON(`/campaigns/${campaignId}/sidebar-nodes/${node.id}/reorder`, { parent_id: parentId });
      if (m.status >= 300) throw new Error(`folder nest failed: HTTP ${m.status} ${(await m.text()).slice(0, 200)}`);
    }
    return node;
  };
  const fileInFolder = async (entityId, nodeId) => {
    const r = await web.putJSON(`/campaigns/${campaignId}/entities/${entityId}/reorder`, { parent_node_id: nodeId });
    if (r.status >= 300) throw new Error(`file in folder failed: HTTP ${r.status} ${(await r.text()).slice(0, 200)}`);
  };
  // Chronicle refuses a sheet value whose key the category does not declare,
  // so a scenario declares the keys it writes. Adds only missing keys; the
  // entity-type editor is a web route (owner only).
  const declareFields = async (entityTypeId, defs) => {
    const type = await apiClient(campaignId, otherKey).get(`/entity-types/${entityTypeId}`);
    const fields = Array.isArray(type?.fields) ? [...type.fields] : [];
    const have = new Set(fields.map((f) => f.key));
    const missing = defs.filter((d) => !have.has(d.key));
    if (!missing.length) return;
    fields.push(...missing.map((d) => ({ section: 'Bench', options: [], ...d, label: d.label || d.key })));
    const r = await web.putJSON(`/campaigns/${campaignId}/entity-types/${entityTypeId}`, { fields });
    if (r.status >= 300) throw new Error(`declare fields failed: HTTP ${r.status} ${(await r.text()).slice(0, 200)}`);
  };
  // Arranges a category's page: each block is a type, or a type kept for the
  // Director's team as `{ type, kept: true }`. The layout editor is a web route.
  const setLayout = async (entityTypeId, blocks) => {
    const layout = { rows: [{ id: 'r1', columns: [{ id: 'c1', width: 12, blocks: blocks.map((b, i) => ({
      id: `b${i}`, type: b.type ?? b, ...(b.kept && { config: { visibility: 'dm_only' } }),
    })) }] }] };
    const r = await web.putJSON(`/campaigns/${campaignId}/entity-types/${entityTypeId}/layout`, { layout });
    if (r.status >= 300) throw new Error(`set layout failed: HTTP ${r.status} ${(await r.text()).slice(0, 200)}`);
  };
  // Transformation layers are the Director's, through the sheet's web
  // routes, with the campaign's transformations add-on on; the sync API
  // only reads them.
  const enableTransformations = async () => {
    const list = await (await web.get(`/campaigns/${campaignId}/addons`)).json();
    const t = list.find((a) => a.addon_slug === 'transformations');
    if (!t) throw new Error('no transformations add-on');
    if (!t.enabled) {
      const r = await fetch(`${CHRONICLE_URL}/campaigns/${campaignId}/addons/${t.addon_id}/toggle`, {
        method: 'PUT', redirect: 'manual',
        headers: { cookie: web.cookie(), 'content-type': 'application/x-www-form-urlencoded', 'x-csrf-token': web.csrf() },
        body: 'action=enable',
      });
      if (r.status >= 400) throw new Error(`transformations add-on not enabled: HTTP ${r.status}`);
    }
  };
  const putOnLayer = async (entityId, layer) => {
    const r = await web.postJSON(`/campaigns/${campaignId}/pages/${entityId}/layers`, layer);
    const text = await r.text();
    if (r.status >= 300) throw new Error(`layer put on failed: HTTP ${r.status} ${text.slice(0, 200)}`);
    return JSON.parse(text);
  };
  const takeOffLayer = async (layerId) => {
    const r = await fetch(`${CHRONICLE_URL}/campaigns/${campaignId}/layers/${layerId}`, {
      method: 'DELETE', redirect: 'manual',
      headers: { cookie: web.cookie(), 'x-csrf-token': web.csrf() },
    });
    if (r.status >= 300) throw new Error(`layer take off failed: HTTP ${r.status} ${(await r.text()).slice(0, 200)}`);
  };
  // Any add-on by slug, through the owner's toggle; before the world opens,
  // since the module reads add-on state when it connects.
  const enableAddon = async (slug) => {
    const list = await (await web.get(`/campaigns/${campaignId}/addons`)).json();
    const row = list.find((a) => a.addon_slug === slug);
    if (!row) throw new Error(`no ${slug} add-on`);
    if (!row.enabled) {
      const r = await fetch(`${CHRONICLE_URL}/campaigns/${campaignId}/addons/${row.addon_id}/toggle`, {
        method: 'PUT', redirect: 'manual',
        headers: { cookie: web.cookie(), 'content-type': 'application/x-www-form-urlencoded', 'x-csrf-token': web.csrf() },
        body: 'action=enable',
      });
      if (r.status >= 400) throw new Error(`${slug} add-on not enabled: HTTP ${r.status}`);
    }
  };
  // A creature page's "Add to Foundry" button (a web route, DM team).
  const addToFoundry = async (entityId) => {
    const r = await fetch(`${CHRONICLE_URL}/campaigns/${campaignId}/foundry-vtt/creature-add/${entityId}`, {
      method: 'POST', redirect: 'manual',
      headers: { cookie: web.cookie(), 'content-type': 'application/x-www-form-urlencoded', 'x-csrf-token': web.csrf() },
      body: `csrf_token=${encodeURIComponent(web.csrf())}`,
    });
    if (r.status >= 300) throw new Error(`add to Foundry failed: HTTP ${r.status} ${(await r.text()).slice(0, 200)}`);
  };
  // A second person, signed up and joined as a player through the owner's
  // invite, so a change they make can ring the owner's bell. Email isn't set
  // up on the bench, so the invite's link comes back on the members page.
  const addPlayer = async (name = 'Bench Player') => {
    const tag = `${Date.now().toString(36)}-${process.pid}-${seq}`;
    const player = webSession();
    await player.get('/register');
    const email = `player-${tag}@bench.test`;
    const password = 'bench-password-1';
    const displayName = `${name} ${tag}`;
    let res;
    for (let attempt = 0; attempt < 8; attempt++) {
      res = await player.post('/register', { email, display_name: displayName, password, confirm: password });
      if (res.status !== 429) break;
      await new Promise((r) => setTimeout(r, (Number(res.headers.get('retry-after')) || 10) * 1000));
    }
    if (res.status !== 303) throw new Error(`player register failed: HTTP ${res.status}`);
    const invite = await web.post(`/campaigns/${campaignId}/members`, { email, role: 'player' });
    const token = (await invite.text()).match(/invites\/accept\?token=([A-Za-z0-9_-]+)/)?.[1];
    if (!token) throw new Error(`player invite failed: HTTP ${invite.status}`);
    const accept = await player.get(`/invites/accept?token=${token}`);
    if (accept.status >= 300) throw new Error(`invite accept failed: HTTP ${accept.status}`);
    const members = await apiClient(campaignId, otherKey).get('/members');
    const member = (Array.isArray(members) ? members : members.data).find((m) => m.display_name === displayName);
    if (!member) throw new Error('the invited player is not a member');
    return { userId: String(member.user_id ?? member.id), displayName, web: player };
  };
  // The owner's bell, newest first, as the topbar reads it.
  const ownerNotifications = async () => {
    const r = await web.get('/notifications');
    if (r.status >= 300) throw new Error(`notifications failed: HTTP ${r.status}`);
    return r.json();
  };
  return { campaignId, moduleKey, displayName, web, enableAddon, addPlayer, ownerNotifications, addToFoundry, createMap, enableClaiming, assignOwner, tieCompanion, sayings, createFolder, customizeCategories, fileInFolder, declareFields, setLayout, enableTransformations, putOnLayer, takeOffLayer, chronicle: apiClient(campaignId, otherKey), module: apiClient(campaignId, moduleKey) };
}

/** A REST client scoped to one campaign, for scenario setup and assertions. */
export function apiClient(campaignId, key) {
  const base = `${CHRONICLE_URL}/api/v1/campaigns/${campaignId}`;
  const call = async (method, path, body) => {
    const res = await fetch(base + path, {
      method,
      headers: { authorization: `Bearer ${key}`, ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = text; }
    if (!res.ok) {
      const err = new Error(`${method} ${path} → HTTP ${res.status}: ${text.slice(0, 200)}`);
      err.status = res.status;
      throw err;
    }
    return data;
  };
  const client = {
    get: (p) => call('GET', p),
    post: (p, b) => call('POST', p, b || {}),
    put: (p, b) => call('PUT', p, b || {}),
    patch: (p, b) => call('PATCH', p, b || {}),
    del: (p) => call('DELETE', p),
    /** Every entity in the campaign, all pages. */
    async allEntities() {
      const out = [];
      for (let page = 1; page < 200; page++) {
        const r = await client.get(`/entities?page=${page}&per_page=100`);
        const rows = r?.data || r || [];
        out.push(...rows);
        if (rows.length < 100) break;
      }
      return out;
    },
    async entityTypes() {
      const r = await client.get('/entity-types');
      return r?.data || r || [];
    },
  };
  return client;
}
