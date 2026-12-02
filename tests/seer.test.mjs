// Settings → Users → "Pre-approve Overseerr users": Overseerr's user list lets people straight in.
import { createHmac } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
const B = 'http://localhost:5056';
const F = 'http://localhost:5058';
let fails = 0;
const ok = (cond, name, extra = '') => { if (!cond) fails++; console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${extra ? ' — ' + extra : ''}`); };
const hmac = (s) => createHmac('sha256', 'test-secret-123').update(s).digest('base64url');
const pinCookie = (id) => 'bridge_pin=' + encodeURIComponent(id + '.' + hmac('pin:' + id));
async function call(p, { cookie, method = 'GET', body, base = B } = {}) {
  const r = await fetch(base + p, { method, headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const t = await r.text(); let j; try { j = JSON.parse(t); } catch { j = t; }
  return { status: r.status, body: j, cookie: (r.headers.getSetCookie?.() || []).find((c) => c.startsWith('bridge='))?.split(';')[0] };
}
const signIn = (id) => call('/api/auth/plex/check', { method: 'POST', body: { id }, cookie: pinCookie(id) });
const ctl = (q) => fetch(`http://localhost:6099/ctl?${q}`);
const A = (await signIn('steve')).cookie;
const J = (await signIn('jamie')).cookie;
const list = async () => (await call('/api/users', { cookie: A })).body;
const find = async (name) => (await list()).users.find((u) => u.username === name);

// Before: a stranger can't get in, and new accounts wait for approval.
ok((await signIn('stranger')).status === 403, 'without the switch, someone not on the Plex server is refused');
await call('/api/users/settings', { cookie: A, method: 'PUT', body: { newUserRole: 'pending' } });
ok((await signIn('newbie')).status === 403 && (await find('newbie'))?.role === 'pending', 'newbie is waiting for approval');

let l = await list();
ok(l.settings.seerSync === false && l.seerConnected === true && l.seerSync === null, 'off by default; Overseerr is connected');
ok((await call('/api/users/seer-sync', { cookie: J, method: 'PUT', body: { enabled: true } })).status === 403, 'only admins can turn it on');
ok((await call('/api/users/seer-sync', { cookie: A, method: 'POST' })).status === 400, 'Sync now needs the switch on');

// Turn on
await ctl('seerExtra=1');
let r = (await call('/api/users/seer-sync', { cookie: A, method: 'PUT', body: { enabled: true } })).body;
ok(r.total === 5 && r.added === 2 && r.approved === 1 && r.removed === 0 && !r.error, 'turning it on syncs straight away (2 added, 1 approved)', JSON.stringify(r));
l = await list();
const stranger = l.users.find((u) => u.username === 'stranger');
const local = l.users.find((u) => u.username === 'localuser');
ok(stranger?.fromSeer && stranger.invited && stranger.role === 'user', 'Overseerr user shows as pre-approved', JSON.stringify(stranger));
ok(local?.fromSeer && local.email === 'local@example.com', 'Overseerr-only (email) user is pre-approved by email');
ok((await find('newbie')).role === 'user', 'pending account that is in Overseerr is approved');
ok((await find('steve')).role === 'admin' && (await find('jamie')).role === 'user', 'existing accounts unchanged');
ok(l.users.filter((u) => u.username === 'steve' || u.username === 'jamie').length === 2, 'no duplicates for people already in Bridgarr');

// Sign-ins
const s = await signIn('stranger');
ok(s.status === 200 && s.cookie, 'pre-approved person goes straight in with Plex, even with approval on and no server access', JSON.stringify(s.body));
const me = (await call('/api/auth/me', { cookie: s.cookie })).body;
ok(me.role === 'user' && me.isAdmin === false, 'they are a regular user, not an admin', JSON.stringify(me).slice(0, 200));
ok((await signIn('newbie')).status === 200, 'approved newbie can sign in now');

// Idempotent
r = (await call('/api/users/seer-sync', { cookie: A, method: 'POST' })).body;
ok(r.added === 0 && r.approved === 0 && r.removed === 0, 'syncing again changes nothing', JSON.stringify(r));

// Disabled stays disabled
const jid = (await find('jamie')).id;
await call(`/api/users/${jid}`, { cookie: A, method: 'PATCH', body: { role: 'disabled' } });
await call('/api/users/seer-sync', { cookie: A, method: 'POST' });
ok((await find('jamie')).role === 'disabled', 'a disabled account is never re-enabled by the sync');
await call(`/api/users/${jid}`, { cookie: A, method: 'PATCH', body: { role: 'user' } });

// Removed from Overseerr
await ctl('seerExtra=0');
r = (await call('/api/users/seer-sync', { cookie: A, method: 'POST' })).body;
ok(r.removed === 1, 'someone removed from Overseerr before signing in loses the pre-approval', JSON.stringify(r));
ok(!(await find('localuser')) && (await find('stranger'))?.role === 'user', 'people who already signed in keep their account');

const last = (await list()).seerSync;
ok(last && !last.error && Date.now() - Date.parse(last.at) < 60e3, 'last sync is recorded for the Users page', JSON.stringify(last));

ok((await signIn('kiddo')).status === 403, 'someone in neither your Plex server nor Overseerr is still refused');

// Off
await call('/api/users/seer-sync', { cookie: A, method: 'PUT', body: { enabled: false } });
ok((await list()).settings.seerSync === false, 'can be turned off');
await call('/api/users/settings', { cookie: A, method: 'PUT', body: { newUserRole: 'user' } });

// Without Overseerr
const code = fs.readFileSync(path.join(process.env.BRIDGE_TEST_TMP, 'fresh/setup-code.txt'), 'utf8').match(/code: (\w+)/)[1];
const O = (await call('/api/setup/plex/check', { method: 'POST', base: F, body: { id: 'steve', code }, cookie: 'bridge_setup=' + encodeURIComponent('steve.' + hmac('setup:steve')) })).cookie;
const fr = await call('/api/users/seer-sync', { cookie: O, base: F, method: 'PUT', body: { enabled: true } });
ok(fr.status === 400 && /Connect Overseerr/.test(fr.body.error), 'explains Overseerr must be connected first', JSON.stringify(fr.body));

console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED');
process.exitCode = fails ? 1 : 0;
