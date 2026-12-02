import fs from 'node:fs';
// Security regression tests.
import { createHmac } from 'node:crypto';
const B = 'http://localhost:5056';
let fails = 0;
const ok = (cond, name, extra = '') => { if (!cond) fails++; console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${extra ? ' — ' + extra : ''}`); };
const pinCookie = (id) => 'bridge_pin=' + encodeURIComponent(id + '.' + createHmac('sha256', 'test-secret-123').update('pin:' + id).digest('base64url'));
async function call(path, { cookie, method = 'GET', body, headers = {}, raw, base = B } = {}) {
  const r = await fetch(base + path, { method, headers: { 'content-type': raw ? 'text/plain' : 'application/json', ...(cookie ? { cookie } : {}), ...headers }, body: raw ?? (body ? JSON.stringify(body) : undefined) });
  const t = await r.text(); let j; try { j = JSON.parse(t); } catch { j = t; }
  return { status: r.status, body: j, headers: r.headers, cookie: r.headers.get('set-cookie')?.split(';')[0] };
}
const login = async (id) => (await call('/api/auth/plex/check', { method: 'POST', body: { id }, cookie: pinCookie(id) })).cookie;
await call('/api/users/settings', { cookie: await login('steve'), method: 'PUT', body: { newUserRole: 'user' } });
const A = await login('steve');
await call('/api/auth/plex/check', { method: 'POST', body: { id: 'steve' }, cookie: pinCookie('steve'), base: 'http://localhost:5057' }); // the trusted-network account must exist on instance 2
const J = await login('jamie');

// --- CSRF ---
ok((await call('/api/users', { cookie: A, method: 'POST', body: { key: 'evil', role: 'admin' }, headers: { origin: 'https://evil.example' } })).status === 403, 'cross-origin POST blocked');
ok((await call('/api/users', { cookie: A, method: 'POST', raw: '{"key":"evil2","role":"admin"}', headers: { origin: 'https://evil.example' } })).status === 403, 'text/plain form-style CSRF blocked');
ok((await call('/api/notify/settings/rotate-token', { cookie: A, method: 'POST', headers: { origin: 'http://localhost:7878', 'sec-fetch-site': 'same-site' } })).status === 403, 'other app on same host (different port) blocked');
ok((await call('/api/users', { cookie: A, method: 'POST', body: { key: 'x' }, headers: { origin: 'null' } })).status === 403, '"null" origin blocked');
ok((await call('/api/users', { cookie: A, method: 'POST', body: { key: 'friend1', role: 'user' }, headers: { origin: 'http://localhost:5056', 'sec-fetch-site': 'same-origin' } })).status === 200, 'same-origin POST allowed');
ok((await call('/api/users', { cookie: A })).status === 200, 'GET unaffected');

// --- Plex PIN binding ---
ok((await call('/api/auth/plex/check', { method: 'POST', body: { id: 'jamie' } })).status === 400, 'PIN check without the browser cookie refused');
ok((await call('/api/auth/plex/check', { method: 'POST', body: { id: 'jamie' }, cookie: pinCookie('steve') })).status === 400, "can't redeem someone else's PIN");

// --- headers ---
const h = (await call('/')).headers;
ok(/frame-ancestors 'none'/.test(h.get('content-security-policy')) && /script-src 'self' 'sha256-/.test(h.get('content-security-policy')), 'CSP with inline-script hash');
ok(h.get('x-frame-options') === 'DENY' && h.get('x-content-type-options') === 'nosniff', 'anti-clickjacking + nosniff');
ok((await call('/api/auth/methods')).headers.get('cache-control') === 'no-store', 'API responses not cached');

// --- non-admin request body ---
await call('/api/svc/overseerr/request', { cookie: J, method: 'POST', body: { mediaType: 'movie', mediaId: 558449, rootFolder: '/evil', profileId: 99, serverId: 3, tags: [1], userId: 1 } });
const log = await (await fetch('http://localhost:6099')).text();
const last = log.split('\n').filter((l) => l.includes('POST /request ')).pop();
ok(last && !/rootFolder|profileId|serverId|tags/.test(last) && /"userId":2/.test(last), 'advanced request options stripped for users', last);

// --- SSRF guard on personal channels ---
for (const [n, cfg] of [
  ['loopback', { url: 'http://127.0.0.1:7878/api/v3/command' }],
  ['LAN', { url: 'http://192.168.1.1/' }],
  ['localhost name', { url: 'http://localhost:6010/x' }],
  ['IPv6 loopback', { url: 'http://[::1]:6010/x' }],
  ['metadata IP', { url: 'http://169.254.169.254/latest' }],
  ['non-http scheme', { url: 'file:///etc/passwd' }],
]) ok((await call('/api/notify/me/channels', { cookie: J, method: 'POST', body: { name: n, type: 'webhook', config: cfg } })).status === 400, `personal webhook to ${n} refused`);
ok((await call('/api/notify/me/channels', { cookie: J, method: 'POST', body: { name: 'a', type: 'apprise', config: { urls: 'json://10.0.0.1' } } })).status === 400, 'personal Apprise channel refused');
ok((await call('/api/notify/me/channels', { cookie: J, method: 'POST', body: { name: 'ntfy', type: 'ntfy', config: { server: 'http://10.0.0.5', topic: 't' } } })).status === 400, 'personal ntfy on LAN refused');
ok((await call('/api/notify/me/channels', { cookie: J, method: 'POST', body: { name: 'ok', type: 'webhook', config: { url: 'http://receiver.test:6010/fail' } } })).status === 200, 'public personal webhook allowed');
const mine = (await call('/api/notify/me', { cookie: J })).body.channels.find((c) => c.name === 'ok');
const t = await call(`/api/notify/me/channels/${mine.id}/test`, { cookie: J, method: 'POST' });
ok(t.status === 502 && !/boom/.test(t.body.error), 'remote response body not echoed to users', t.body.error);
ok((await call('/api/notify/channels', { cookie: A, method: 'POST', body: { name: 'lan', type: 'webhook', config: { url: 'http://localhost:6010/hook' } } })).status === 200, 'admins can still use LAN targets');

// --- local admin password rate limit ---
const S = 'http://localhost:5056';
let last429 = 0;
for (let i = 0; i < 6; i++) last429 = (await call('/api/auth/local', { method: 'POST', body: { password: 'nope' + i }, base: S })).status;
ok(last429 === 429, 'local login locked after 5 wrong passwords', String(last429));

// --- content limit covers season pages ---
const jid = (await call('/api/users', { cookie: A })).body.users.find((u) => u.username === 'jamie').id;
await call(`/api/users/${jid}`, { cookie: A, method: 'PATCH', body: { contentLimit: 2 } });
ok((await call('/api/svc/overseerr/tv/76479/season/1', { cookie: J })).status === 403, 'season pages respect content limit');
ok((await call('/api/svc/sonarr/episode?seriesId=1', { cookie: J })).status === 403, 'raw episode list is admin-only');
await call(`/api/users/${jid}`, { cookie: A, method: 'PATCH', body: { contentLimit: null } });

// --- decline notes are private ---
await call('/api/requests/2/decline', { cookie: A, method: 'POST', body: { reason: 'for someone else' } });
const notes = (await call('/api/requests/notes', { cookie: J })).body;
ok(!Object.values(notes).some((n) => n.reason === 'for someone else'), "users don't see reasons for other people's requests");

// --- music: client can't inject name/image ---
const mr = await call('/api/music/requests', { cookie: J, method: 'POST', body: { foreignArtistId: '11111111-2222-3333-4444-555555555555', artistName: '<img src=x onerror=alert(1)>', image: 'http://tracker.evil/pixel.gif' } });
ok(mr.status === 200 && mr.body.artistName === 'Wet Leg (band)' && !/evil/.test(mr.body.image || ''), 'music request uses Lidarr data, not client data');
ok((await call('/api/music/requests', { cookie: J, method: 'POST', body: { foreignArtistId: '../../x' } })).status === 400, 'bad artist id rejected');

// --- DNS rebinding / Host allowlist (instance 3 has allowedHosts) ---
const http = await import('node:http');
const rebind = await new Promise((res) => http.get({ host: '127.0.0.1', port: 5057, path: '/api/auth/me', headers: { Host: 'attacker.example:5057' } }, (r) => res(r.statusCode)));
ok(rebind === 421, 'unknown Host refused when allowedHosts is set (DNS rebinding)', String(rebind));
ok((await call('/api/auth/me', { base: 'http://localhost:5057' })).status === 200, 'allowed Host works (trusted network)');

// --- static path traversal & malformed URLs ---
ok((await call('/%2e%2e/%2e%2e/server/config.js')).status !== 500, 'encoded traversal handled');
ok((await call('/%E0%A4%A')).status === 400, 'malformed URL encoding → 400');

// --- security check, logs, about ---
const getWith = (p, headers) => new Promise((res) => http.get({ host: '127.0.0.1', port: 5056, path: p, headers: { cookie: A, ...headers } }, (r) => { let b = ''; r.on('data', (d) => (b += d)); r.on('end', () => res(JSON.parse(b))); }));
let sc = await getWith('/api/security/check', { Host: 'localhost:5056' });
ok(sc.local && !sc.items.some((i) => i.level === 'bad'), 'security check: home network is fine', JSON.stringify(sc.items.map((i) => i.level + ':' + i.title)));
sc = await getWith('/api/security/check', { Host: 'bridge.example.com' });
ok(sc.items[0].level === 'bad' && /isn't encrypted/.test(sc.items[0].title), 'security check: public address over HTTP flagged');
ok(sc.items.some((i) => /any host name/.test(i.title) && i.fix.includes('"allowedHosts": ["bridge.example.com"]')), 'security check: suggests allowedHosts with the real host');
sc = await getWith('/api/security/check', { Host: 'bridge.example.com', 'X-Forwarded-For': '203.0.113.9', 'X-Forwarded-Proto': 'https' });
ok(sc.items.some((i) => /doesn't trust your reverse proxy/.test(i.title) && /"trustedProxies": \["127\.0\.0\.1"\]/.test(i.fix)), 'security check: untrusted proxy explained with the exact fix');
ok((await call('/api/security/check', { cookie: J })).status === 403, 'security check is admin-only');
const logs = await call('/api/logs', { cookie: A });
ok(logs.body.lines.some((l) => /listening on :5056/.test(l.msg)), 'server messages visible to admins');
ok(!JSON.stringify(logs.body).includes('OVERSEERRKEY'), 'server messages contain no API keys');
ok((await call('/api/logs', { cookie: J })).status === 403, 'server messages are admin-only');
const about = await call('/api/about', { cookie: A });
const pkg = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
ok(about.body.version === pkg.version && about.body.dataVersion === 2, 'about shows the version', JSON.stringify(about.body));
ok(about.body.repo === null || /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+$/.test(about.body.repo), 'repo link is a GitHub address (or none before publishing)', String(about.body.repo));

// Front-end files: new versions reach browsers (and Cloudflare) straight after an update.
{
  const page = await fetch(B + '/settings');
  const html = await page.text();
  const js = html.match(/\/assets\/app\.js\?v=([0-9a-f]{10})/);
  const css = html.match(/\/assets\/app\.css\?v=([0-9a-f]{10})/);
  ok(js && css, 'index.html points at versioned app.js and app.css');
  ok(page.headers.get('cache-control') === 'no-cache', 'index.html is never kept stale');
  const vjs = await fetch(B + js[0]);
  ok(vjs.status === 200 && /immutable/.test(vjs.headers.get('cache-control')), 'versioned app.js can be kept forever');
  const plain = await fetch(B + '/assets/app.js');
  ok(plain.headers.get('cache-control') === 'no-cache', 'unversioned app.js (old cached pages) is not kept stale');
  const hash = (await import('node:crypto')).createHash('sha256').update(Buffer.from(await (await fetch(B + '/assets/app.js')).arrayBuffer())).digest('hex').slice(0, 10);
  ok(hash === js[1], 'the version is the file’s content hash');
}

console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED');
process.exitCode = fails ? 1 : 0;
