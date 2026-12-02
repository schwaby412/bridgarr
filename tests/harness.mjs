// Runs Bridgarr in-process with plex.tv, TMDB images and DNS faked, so everything can be tested offline.
// Started by tests/run.mjs; not used in production.
const realFetch = globalThis.fetch;
const PLEX = {
  steve: { id: 111, username: 'steve', email: 'steve@example.com', access: true },
  jamie: { id: 222, username: 'jamie', email: 'j@example.com', access: true },
  newbie: { id: 333, username: 'newbie', email: 'n@example.com', access: true },
  friend: { id: 444, username: 'friendly', email: 'friend@x.com', access: false },
  stranger: { id: 555, username: 'stranger', email: 's@example.com', access: false },
  newfriend: { id: 666, username: 'newfriend', email: 'nf@example.com', access: false },
  kiddo: { id: 777, username: 'kiddo', email: 'kid@example.com', access: false },
  temp: { id: 888, username: 'tempguest', email: 'temp@example.com', access: false },
  noaccept: { id: 999, username: 'noaccept', email: 'na@example.com', access: false },
};
// Fake plex.tv sharing state, inspectable at GET :<TT_PORT>/plexstate
const PSTATE = { shares: [], accepted: [], removed: [], pending: {}, failShare: false };
globalThis.__PSTATE = PSTATE;
const LIBS = [{ id: 9001, key: '1', title: 'Movies', type: 'movie' }, { id: 9002, key: '2', title: 'TV Shows', type: 'show' }, { id: 9003, key: '3', title: 'Kids Movies', type: 'movie' }];
// Test-only TMDB images: small generated PNGs (no image library needed).
import zlib from 'node:zlib';
const hue = (s) => [...s].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 360, 7);
const PALETTES = { 'b-693134': [36, 28], 'p-693134': [36, 28], 'b-945961': [150, 190], 'b-1184918': [100, 70], 'b-76479': [355, 20], 'b-95396': [200, 220] };
function hsl(h, s, l) {
  s /= 100; l /= 100;
  const k = (n) => (n + h / 30) % 12, a = s * Math.min(l, 1 - l);
  const f = (n) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return [f(0) * 255, f(8) * 255, f(4) * 255].map(Math.round);
}
const CRC = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc32 = (b) => { let c = 0xffffffff; for (const x of b) c = CRC[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function artPng(name) {
  // Abstract "poster" art: sky gradient, a soft sun and two hill layers, varied per title.
  const key = name.replace(/\.\w+$/, '');
  const [h, h2] = PALETTES[key] || [hue(name), (hue(name) + 50) % 360];
  const seed = hue(name + 'x');
  const wide = name.startsWith('b-');
  const [w, ht] = wide ? [1280, 720] : [300, 450];
  const top = hsl(h, wide ? 45 : 55, wide ? 16 : 30), bot = hsl(h2, wide ? 62 : 68, wide ? 46 : 44), sun = hsl((h + 15) % 360, 90, 74);
  const far = hsl(h, 38, 14), near = hsl(h, 32, 7);
  const sx = w * (0.25 + (seed % 50) / 100), sy = ht * (0.28 + (seed % 17) / 100), r = Math.min(w, ht) * (0.14 + (seed % 9) / 100);
  const ph = (seed % 31) / 5;
  const raw = Buffer.alloc((w * 3 + 1) * ht);
  for (let y = 0; y < ht; y++) {
    raw[y * (w * 3 + 1)] = 0;
    const t = y / ht;
    for (let x = 0; x < w; x++) {
      let px = top.map((c, i) => c + (bot[i] - c) * t);
      const d = Math.hypot(x - sx, y - sy);
      const glow = Math.max(0, 1 - d / (r * 3.2)) ** 2 * 0.45;
      px = px.map((c, i) => c + (sun[i] - c) * glow);
      const edge = Math.min(1, Math.max(0, r + 1 - d));
      px = px.map((c, i) => c + (sun[i] - c) * edge);
      const u = x / w;
      const hill1 = ht * (0.66 + 0.07 * Math.sin(u * 5.2 + ph) + 0.03 * Math.sin(u * 13 + ph * 2));
      const hill2 = ht * (0.8 + 0.05 * Math.sin(u * 7.3 + ph * 1.7) + 0.02 * Math.sin(u * 19));
      if (y > hill1) px = far.map((c, i) => c + (px[i] - c) * 0.15);
      if (y > hill2) px = near;
      const vig = 1 - 0.35 * ((x / w - 0.5) ** 2 + (t - 0.5) ** 2);
      raw.set(px.map((c) => Math.max(0, Math.min(255, Math.round(c * vig)))), y * (w * 3 + 1) + 1 + x * 3);
    }
  }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(ht, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
const imgCacheT = new Map();
globalThis.fetch = async (url, init = {}) => {
  const u = String(url);
  if (u.startsWith('https://image.tmdb.org/t/p/')) {
    const name = u.split('/').pop();
    if (!imgCacheT.has(name)) imgCacheT.set(name, artPng(name));
    return new Response(imgCacheT.get(name), { status: 200, headers: { 'content-type': 'image/png' } });
  }
  if (u.startsWith('https://plex.tv/') || u.startsWith('https://clients.plex.tv/')) {
    const ok = (j, status = 200) => new Response(JSON.stringify(j), { status, headers: { 'content-type': 'application/json' } });
    const method = init.method || 'GET';
    let m;
    if (u.includes('/pins?strong')) return ok({ id: PSTATE.nextPin || 'x', code: 'c' });
    if ((m = u.match(/\/pins\/(\w+)/))) return ok({ id: m[1], authToken: m[1] === 'notyet' ? null : 'tok-' + m[1] });
    const key = init.headers['X-Plex-Token'].slice(4);
    const who = PLEX[key];
    if (u.endsWith('/api/v2/user')) return ok({ id: who.id, username: who.username, email: who.email });
    if (u.includes('/api/v2/resources')) {
      if (key === 'steve') return ok([{ clientIdentifier: 'SRV1', name: 'Movie Night', owned: true, provides: 'server' }, { clientIdentifier: 'PLAYER', name: 'iPhone', owned: true, provides: 'player' }]);
      return ok(who.access ? [{ clientIdentifier: 'SRV1', name: 'Movie Night', owned: false, provides: 'server' }] : []);
    }
    if (u.endsWith('/api/v2/servers/SRV1')) return key === 'steve' ? ok({ name: 'Movie Night', librarySections: LIBS }) : ok({ errors: [{ message: 'Forbidden' }] }, 403);
    if (u.endsWith('/api/servers/SRV1/shared_servers') && method === 'POST') {
      if (key !== 'steve') return new Response('<Response code="401" status="Unauthorized"/>', { status: 401 });
      if (PSTATE.failShare) return new Response('<Response code="400" status="Invalid email address"/>', { status: 400 });
      const b = JSON.parse(init.body);
      const target = Object.entries(PLEX).find(([, p]) => [p.email, p.username].includes(b.shared_server.invited_email));
      if (target && target[1].access) return new Response('<Response code="400" status="Already sharing this server with this user"/>', { status: 400 });
      PSTATE.shares.push(b);
      if (target) PSTATE.pending[target[0]] = { id: 5000 + PSTATE.shares.length, machineIdentifier: 'SRV1' };
      return new Response('<MediaContainer/>', { status: 200, headers: { 'content-type': 'application/xml' } });
    }
    if (u.endsWith('/api/v2/shared_servers/invites/received/pending')) {
      const p = PSTATE.pending[key];
      return ok(p && key !== 'noaccept' ? [{ owner: { id: 111, username: 'steve', title: 'steve' }, sharedServers: [p] }] : []);
    }
    if ((m = u.match(/\/api\/v2\/shared_servers\/(\d+)\/accept$/)) && method === 'POST') {
      if (!PSTATE.pending[key] || String(PSTATE.pending[key].id) !== m[1]) return ok({ errors: [{ message: 'Not found' }] }, 404);
      delete PSTATE.pending[key];
      PSTATE.accepted.push(key);
      who.access = true;
      return ok({});
    }
    if ((m = u.match(/\/api\/v2\/sharings\/(\d+)$/)) && method === 'DELETE') {
      if (key !== 'steve') return ok({ errors: [{ message: 'Forbidden' }] }, 403);
      const t = Object.values(PLEX).find((p) => String(p.id) === m[1]);
      if (!t || (!t.access && !Object.keys(PSTATE.pending).length)) return ok({ errors: [{ message: 'Not found' }] }, 404);
      t.access = false;
      PSTATE.removed.push(t.username);
      return ok({});
    }
    return ok({ errors: [{ message: 'fake plex.tv: unhandled ' + method + ' ' + u }] }, 500);
  }
  return realFetch(url, init);
};
// time travel for stall tests: GET :6098/advance?min=N
const realNow = Date.now.bind(Date);
let offset = 0;
Date.now = () => realNow() + offset;
(await import('node:http')).createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  if (u.pathname === '/plexstate') return res.end(JSON.stringify(PSTATE));
  if (u.pathname === '/plexpin') { PSTATE.nextPin = u.searchParams.get('id'); return res.end('ok'); }
  if (u.pathname === '/plexfail') { PSTATE.failShare = u.searchParams.get('on') === '1'; return res.end('ok'); }
  offset += Number(u.searchParams.get('min') || 0) * 60000;
  res.end(String(offset));
}).listen(Number(process.env.TT_PORT || 6098)).on('error', () => {});
// Test-only DNS: "receiver.test" looks public to Bridgarr's SSRF check but actually connects to the local mock.
const dnsP = (await import('node:dns/promises')).default;
const dnsCb = (await import('node:dns')).default;
const realP = dnsP.lookup.bind(dnsP), realCb = dnsCb.lookup.bind(dnsCb);
dnsP.lookup = (host, opts) => (host === 'receiver.test' ? Promise.resolve(opts?.all ? [{ address: '203.0.113.10', family: 4 }] : { address: '203.0.113.10', family: 4 }) : realP(host, opts));
dnsCb.lookup = (host, opts, cb) => {
  if (typeof opts === 'function') (cb = opts), (opts = {});
  if (host === 'receiver.test') return opts?.all ? cb(null, [{ address: '127.0.0.1', family: 4 }]) : cb(null, '127.0.0.1', 4);
  return realCb(host, opts, cb);
};
const here = new URL('.', import.meta.url);
process.env.BRIDGE_CONFIG = process.env.BRIDGE_CONFIG || new URL('config-main.json', here).pathname;
await import(new URL('../server/index.js', here).href);
