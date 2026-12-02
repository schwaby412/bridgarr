// Backup → change things → restore; version checks; migration of old data; config.json restore.
import { createHmac } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { readZip } from '../web/src/zip.js';
const B = 'http://localhost:5056';
const F = 'http://localhost:5058';
let fails = 0;
const ok = (cond, name, extra = '') => { if (!cond) fails++; console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${extra ? ' — ' + extra : ''}`); };
const hmac = (s) => createHmac('sha256', 'test-secret-123').update(s).digest('base64url');
const pinCookie = (id) => 'bridge_pin=' + encodeURIComponent(id + '.' + hmac('pin:' + id));
async function call(p, { cookie, method = 'GET', body, base = B, raw } = {}) {
  const r = await fetch(base + p, { method, headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
  if (raw) return r;
  const t = await r.text(); let j; try { j = JSON.parse(t); } catch { j = t; }
  return { status: r.status, body: j, cookie: (r.headers.getSetCookie?.() || []).find((c) => c.startsWith('bridge='))?.split(';')[0] };
}
const login = async (id) => (await call('/api/auth/plex/check', { method: 'POST', body: { id }, cookie: pinCookie(id) })).cookie;
const A = await login('steve');
const J = await login('jamie');
const tmp = process.env.BRIDGE_TEST_TMP;

await call('/api/notify/settings', { cookie: A, method: 'PUT', body: { diskLowGb: 77 } });
await call('/api/users', { cookie: A, method: 'POST', body: { key: 'cousin@example.com', role: 'user' } });
const zipRes = await call('/api/backup', { cookie: A, method: 'POST', raw: true });
ok(zipRes.status === 200 && /zip/.test(zipRes.headers.get('content-type')), 'backup downloads');
const zip = await readZip(new Blob([await zipRes.arrayBuffer()]));
ok(zip.names.includes('bridgarr/bridgarr-data.json') && zip.names.includes('README.txt'), 'backup has Bridgarr data', zip.names.join(', '));
const data = JSON.parse(await zip.text('bridgarr/bridgarr-data.json'));
ok(data.version === 2 && data.users.some((u) => u.inviteKey === 'cousin@example.com'), 'data in the zip reads back');

// change things
await call('/api/notify/settings', { cookie: A, method: 'PUT', body: { diskLowGb: 10 } });
const cousin = (await call('/api/users', { cookie: A })).body.users.find((u) => u.username === 'cousin@example.com');
await call(`/api/users/${cousin.id}`, { cookie: A, method: 'DELETE' });

ok((await call('/api/restore', { cookie: J, method: 'POST', body: { data } })).status === 403, 'regular users cannot restore');
ok((await call('/api/restore', { cookie: A, method: 'POST', body: { data: { hello: 1 } } })).status === 400, 'non-Bridgarr data refused');
ok((await call('/api/restore', { cookie: A, method: 'POST', body: { data: { ...data, version: 99 } } })).status === 400, 'data from a newer Bridgarr refused');
ok((await call('/api/notify/admin', { cookie: A })).body.settings.diskLowGb === 10, '…and nothing changed');
ok((await call('/api/restore', { cookie: A, method: 'POST', body: { data, config: '{nope' } })).status === 400, 'broken config.json refused before touching anything');

const r = await call('/api/restore', { cookie: A, method: 'POST', body: { data } });
ok(r.status === 200 && r.body.kept.startsWith('bridge-data.json.before-restore-'), 'restored, previous data kept', JSON.stringify(r.body));
ok(fs.existsSync(path.join(tmp, 'main', r.body.kept)), 'copy of the previous data is on disk');
ok((await call('/api/notify/admin', { cookie: A })).body.settings.diskLowGb === 77, 'settings back');
ok((await call('/api/users', { cookie: A })).body.users.some((u) => u.username === 'cousin@example.com'), 'deleted account back');
ok((await call('/api/auth/me', { cookie: A })).status === 200, 'still signed in after restore');

// old (version 1) data is upgraded on restore
const v1 = { version: 1, users: [{ id: 'old1', plexId: 123, username: 'oldie', inviteKey: 'oldie', role: 'user', sv: 0 }, ...data.users], settings: data.settings, channels: [], rules: [] };
await call('/api/restore', { cookie: A, method: 'POST', body: { data: v1 } });
const oldie = (await call('/api/users', { cookie: A })).body.users.find((u) => u.username === 'oldie');
ok(oldie && !oldie.invited, 'version 1 data upgraded (leftover invite key dropped)');
const onDisk = JSON.parse(fs.readFileSync(path.join(tmp, 'main/bridge-data.json'), 'utf8'));
ok(onDisk.version === 2 && Array.isArray(onDisk.invites), 'saved in the current format');

// config.json restore, on the fresh instance (its config file lives in the temp folder)
const code = fs.readFileSync(path.join(tmp, 'fresh/setup-code.txt'), 'utf8').match(/code: (\w+)/)[1];
const sc = 'bridge_setup=' + encodeURIComponent('steve.' + hmac('setup:steve'));
const own = await call('/api/setup/plex/check', { method: 'POST', body: { id: 'steve', code }, cookie: sc, base: F });
const O = own.cookie;
const fresh = (await call('/api/backup', { cookie: O, method: 'POST', base: F, raw: true }));
const fz = await readZip(new Blob([await fresh.arrayBuffer()]));
const fdata = JSON.parse(await fz.text('bridgarr/bridgarr-data.json'));
const cr = await call('/api/restore', { cookie: O, method: 'POST', base: F, body: { data: fdata, config: JSON.stringify({ auth: { admins: ['steve'] } }, null, 2) } });
ok(cr.status === 200 && /Restart Bridgarr/.test(cr.body.configNote), 'config.json restored with a restart note', cr.body.configNote);
ok(JSON.parse(fs.readFileSync(path.join(tmp, 'fresh/missing-config.json'), 'utf8')).auth.admins[0] === 'steve', 'config.json written');

console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED');
process.exitCode = fails ? 1 : 0;
