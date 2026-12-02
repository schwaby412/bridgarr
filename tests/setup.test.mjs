// First-run setup on a brand-new install (no config.json), app connections, owner protection.
import { createHmac } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
const B = 'http://localhost:5058';
let fails = 0;
const ok = (cond, name, extra = '') => { if (!cond) fails++; console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${extra ? ' — ' + extra : ''}`); };
const hmac = (s) => createHmac('sha256', 'test-secret-123').update(s).digest('base64url');
const pinCookie = (id) => 'bridge_pin=' + encodeURIComponent(id + '.' + hmac('pin:' + id));
const setupCookie = (id) => 'bridge_setup=' + encodeURIComponent(id + '.' + hmac('setup:' + id));
async function call(p, { cookie, method = 'GET', body } = {}) {
  const r = await fetch(B + p, { method, headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const t = await r.text(); let j; try { j = JSON.parse(t); } catch { j = t; }
  const cookies = r.headers.getSetCookie?.() || [];
  return { status: r.status, body: j, cookies, cookie: cookies.find((c) => c.startsWith('bridge='))?.split(';')[0] };
}
const codeFile = path.join(process.env.BRIDGE_TEST_TMP, 'fresh/setup-code.txt');

let m = await call('/api/auth/methods');
const pkgVersion = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
ok(m.body.needsSetup === true && m.body.version === pkgVersion, 'fresh install needs setup', JSON.stringify(m.body));
ok(fs.existsSync(codeFile), 'setup code written next to the data file');
const code = fs.readFileSync(codeFile, 'utf8').match(/code: (\w+)/)[1];
ok(/^[A-HJ-NP-Z2-9]{8}$/.test(code), 'setup code is 8 readable characters', code);
ok((await call('/api/auth/plex/check', { method: 'POST', body: { id: 'steve' }, cookie: pinCookie('steve') })).status === 409, 'normal sign-in blocked until setup is done');
ok((await call('/api/setup/verify', { method: 'POST', body: { code: 'WRONG234' } })).status === 401, 'wrong code refused');
ok((await call('/api/setup/verify', { method: 'POST', body: { code: code.toLowerCase().slice(0, 4) + '-' + code.slice(4) } })).status === 200, 'right code accepted (any case, dashes ignored)');
const pin = await call('/api/setup/plex/pin', { method: 'POST', body: { code } });
ok(pin.body.authUrl && pin.cookies.some((c) => c.startsWith('bridge_setup=') && c.includes('Path=/api/setup')), 'setup PIN bound to this browser');
ok((await call('/api/setup/plex/pin', { method: 'POST', body: { code: 'NOPE2345' } })).status === 401, "can't start the Plex step without the code");
ok((await call('/api/setup/plex/check', { method: 'POST', body: { id: 'steve', code } })).status === 400, 'Plex step needs the browser cookie');
ok((await call('/api/setup/plex/check', { method: 'POST', body: { id: 'jamie', code }, cookie: setupCookie('steve') })).status === 400, "can't redeem someone else's PIN");
const claim = await call('/api/setup/plex/check', { method: 'POST', body: { id: 'steve', code }, cookie: setupCookie('steve') });
ok(claim.status === 200 && claim.body.user.role === 'admin' && claim.body.user.owner, 'Plex account becomes the owner', JSON.stringify(claim.body).slice(0, 160));
ok(claim.body.plexServer?.connected?.name === 'Movie Night', "owner's Plex server connected automatically");
const A = claim.cookie;
ok(!fs.existsSync(codeFile), 'setup code file removed');
ok((await call('/api/auth/methods')).body.needsSetup === false, 'setup mode over');
ok((await call('/api/setup/verify', { method: 'POST', body: { code } })).status === 409, 'old code no longer works');
const steve2 = await call('/api/setup/plex/check', { method: 'POST', body: { id: 'jamie', code }, cookie: setupCookie('jamie') });
ok(steve2.status === 409, 'nobody else can claim it now');
let me = await call('/api/auth/me', { cookie: A });
ok(me.body.setupPending === true && me.body.owner, 'owner sees the rest of setup');

// --- apps ---
let apps = (await call('/api/apps', { cookie: A })).body.apps;
ok(apps.length === 7 && apps.every((a) => !a.configured && !a.locked), 'no apps yet');
ok(!JSON.stringify(apps).includes('apiKey"'), 'API keys never sent to the browser');
let t = await call('/api/apps/radarr/test', { cookie: A, method: 'POST', body: { url: 'http://localhost:6002', apiKey: 'RADARRKEY' } });
ok(t.body.ok === true && t.body.version, 'test connection works', JSON.stringify(t.body));
t = await call('/api/apps/radarr/test', { cookie: A, method: 'POST', body: { url: 'http://localhost:6002', apiKey: 'WRONGKEY99' } });
ok(t.body.ok === false && /rejected the API key/.test(t.body.error), 'wrong key explained', t.body.error);
t = await call('/api/apps/radarr/test', { cookie: A, method: 'POST', body: { url: 'http://localhost:6999', apiKey: 'RADARRKEY' } });
ok(t.body.ok === false && /nothing is listening/.test(t.body.error), 'wrong port explained', t.body.error);
ok((await call('/api/apps/radarr', { cookie: A, method: 'PUT', body: { url: 'ftp://x', apiKey: 'RADARRKEY' } })).status === 400, 'bad address refused');
const saved = await call('/api/apps/radarr', { cookie: A, method: 'PUT', body: { url: 'http://localhost:6002/api/v3/', apiKey: 'RADARRKEY' } });
ok(saved.body.configured && saved.body.url === 'http://localhost:6002', 'saved, pasted /api/v3 trimmed', JSON.stringify(saved.body));
ok((await call('/api/services', { cookie: A })).body.some((s) => s.id === 'radarr'), 'app available right away');
ok(Array.isArray((await call('/api/svc/radarr/movie', { cookie: A })).body), 'proxy uses the saved app');
const keep = await call('/api/apps/radarr', { cookie: A, method: 'PUT', body: { url: 'http://localhost:6002', publicUrl: 'https://radarr.example.com' } });
ok(keep.status === 200 && keep.body.hasKey, 'saving without a key keeps the old one');
const b64 = await call('/api/apps/prowlarr', { cookie: A, method: 'PUT', body: { url: 'http://localhost:6004', apiKey: 'MTc2NDM2+Tg0NTk3/ZmQ0NjM=' } });
ok(b64.status === 200, 'base64-style keys (Overseerr) are accepted', JSON.stringify(b64.body));
ok((await call('/api/apps/prowlarr', { cookie: A, method: 'PUT', body: { url: 'http://localhost:6004', apiKey: 'has a space' } })).status === 400, 'keys with spaces refused');
await call('/api/apps/prowlarr', { cookie: A, method: 'DELETE' });
await call('/api/apps/overseerr', { cookie: A, method: 'PUT', body: { url: 'http://localhost:6001', apiKey: 'OVERSEERRKEY' } });
ok((await call('/api/svc/overseerr/discover/trending', { cookie: A })).status === 200, 'Overseerr connected through setup');

// --- people ---
const J = (await call('/api/auth/plex/check', { method: 'POST', body: { id: 'jamie' }, cookie: pinCookie('jamie') })).cookie;
ok(!!J, 'someone on the connected Plex server can sign in');
ok((await call('/api/apps', { cookie: J })).status === 403, 'regular users cannot see app settings');
ok((await call('/api/apps/radarr', { cookie: J, method: 'PUT', body: { url: 'http://evil', apiKey: 'xxxxxxxxxx' } })).status === 403, 'regular users cannot change apps');
const users = (await call('/api/users', { cookie: A })).body.users;
const owner = users.find((u) => u.owner);
const jamie = users.find((u) => u.username === 'jamie');
await call(`/api/users/${jamie.id}`, { cookie: A, method: 'PATCH', body: { role: 'admin' } });
const J2 = (await call('/api/auth/plex/check', { method: 'POST', body: { id: 'jamie' }, cookie: pinCookie('jamie') })).cookie;
ok((await call(`/api/users/${owner.id}`, { cookie: J2, method: 'PATCH', body: { role: 'disabled' } })).status === 400, 'another admin cannot demote the owner');
ok((await call(`/api/users/${owner.id}`, { cookie: J2, method: 'DELETE' })).status === 400, 'another admin cannot delete the owner');

// --- finish ---
await call('/api/setup/finish', { cookie: A, method: 'POST' });
ok((await call('/api/auth/me', { cookie: A })).body.setupPending === false, 'setup finished');
await call('/api/apps/radarr', { cookie: A, method: 'DELETE' });
ok(!(await call('/api/services', { cookie: A })).body.some((s) => s.id === 'radarr'), 'disconnecting an app takes effect immediately');

console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED');
process.exitCode = fails ? 1 : 0;
