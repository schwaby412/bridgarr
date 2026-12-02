// Invite links: Plex sharing, join flow, welcome, timed access. Run after reset.sh.
import { createHmac } from 'node:crypto';
const B = 'http://localhost:5056';
const TT = 'http://localhost:6098';
let fails = 0;
const ok = (cond, name, extra = '') => { if (!cond) fails++; console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${extra ? ' — ' + extra : ''}`); };
const hmac = (s) => createHmac('sha256', 'test-secret-123').update(s).digest('base64url');
const pinCookie = (id) => 'bridge_pin=' + encodeURIComponent(id + '.' + hmac('pin:' + id));
const joinCookie = (id, code) => 'bridge_join=' + encodeURIComponent(`${id}.${code}.${hmac(`join:${id}:${code}`)}`);
async function call(path, { cookie, method = 'GET', body } = {}) {
  const r = await fetch(B + path, { method, headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const t = await r.text(); let j; try { j = JSON.parse(t); } catch { j = t; }
  const cookies = r.headers.getSetCookie?.() || [];
  return { status: r.status, body: j, cookies, cookie: cookies.find((c) => c.startsWith('bridge_session') || c.startsWith('bridge='))?.split(';')[0] || cookies[0]?.split(';')[0] };
}
const tt = (p) => fetch(TT + p).then((r) => r.text());
const pstate = async () => JSON.parse(await tt('/plexstate'));
const login = async (id) => (await call('/api/auth/plex/check', { method: 'POST', body: { id }, cookie: pinCookie(id) })).cookie;
const join = (code, id) => call(`/api/join/${code}/check`, { method: 'POST', body: { id }, cookie: joinCookie(id, code.toUpperCase()) });

const A = await login('steve');
const J = await login('jamie');

// --- admin-only ---
ok((await call('/api/invites', { cookie: J })).status === 403, 'regular user cannot list invites');
ok((await call('/api/invites', { cookie: J, method: 'POST', body: {} })).status === 403, 'regular user cannot create invites');
let v = await call('/api/invites', { cookie: A });
ok(v.status === 200 && v.body.connected === null, 'not connected yet', JSON.stringify(v.body.connected));
ok((await call('/api/invites', { cookie: A, method: 'POST', body: {} })).status === 400, 'creating a link needs a Plex connection');

// --- connect Plex ---
await tt('/plexpin?id=jamie');
await call('/api/invites/plex/connect', { cookie: A, method: 'POST' });
let c = await call('/api/invites/plex/check', { cookie: A, method: 'POST' });
ok(c.status === 400 && /doesn't own a Plex server/.test(c.body.error), 'non-owner Plex account refused', c.body.error);
await tt('/plexpin?id=steve');
const st = await call('/api/invites/plex/connect', { cookie: A, method: 'POST' });
ok(st.body.authUrl?.startsWith('https://app.plex.tv/auth'), 'connect returns a Plex auth URL');
c = await call('/api/invites/plex/check', { cookie: A, method: 'POST' });
ok(c.body.connected?.name === 'Schwaby Plex', 'connected to the owned server (players ignored)', JSON.stringify(c.body));
await tt('/plexpin?id=x');
v = await call('/api/invites', { cookie: A });
ok(v.body.libraries.length === 3 && v.body.libraries[0].id === 9001, 'libraries listed with plex.tv ids');
ok(!JSON.stringify(v.body).includes('tok-steve'), 'owner token never sent to the browser');

// --- create links ---
const mk = (body) => call('/api/invites', { cookie: A, method: 'POST', body });
ok((await mk({ libraries: [1234] })).status === 400, 'unknown library rejected');
ok((await mk({ maxUses: -1 })).status === 400, 'negative uses rejected');
ok((await mk({ contentLimit: 9 })).status === 400, 'bad content limit rejected');
ok((await mk({ accessDays: 1.5 })).status === 400, 'fractional access days rejected');
const fam = (await mk({ label: 'Family', libraries: [9001, 9002], allowSync: true, maxUses: 2 })).body;
ok(/^[A-HJ-NP-Z2-9]{10}$/.test(fam.code) && fam.status === 'active', 'link created with a readable code', fam.code);

// --- public info ---
let p = await call(`/api/join/${fam.code}`);
ok(p.status === 200 && p.body.serverName === 'Schwaby Plex', 'invite info is public');
ok((await call(`/api/join/${fam.code.toLowerCase()}`)).status === 200, 'codes are case-insensitive');
ok((await call('/api/join/ZZZZZZZZZZ')).status === 404, 'unknown code 404');
const pinR = await call(`/api/join/${fam.code}/pin`, { method: 'POST' });
ok(pinR.body.authUrl && pinR.cookies.some((x) => x.startsWith('bridge_join=') && x.includes('Path=/api/join')), 'join PIN sets a browser-bound cookie');

// --- join ---
ok((await call(`/api/join/${fam.code}/check`, { method: 'POST', body: { id: 'newfriend' } })).status === 400, 'join check without cookie refused');
ok((await call(`/api/join/${fam.code}/check`, { method: 'POST', body: { id: 'newfriend' }, cookie: joinCookie('newfriend', 'OTHERCODE1') })).status === 400, "cookie for another code doesn't work");
ok((await join(fam.code, 'notyet')).body.pending === true, 'pending until Plex approves');
let jr = await join(fam.code, 'newfriend');
ok(jr.status === 200 && jr.body.user?.username === 'newfriend', 'newfriend joined', JSON.stringify(jr.body));
const NF = jr.cookie;
ok(jr.cookies.some((x) => x.startsWith('bridge_join=;')), 'join cookie cleared');
let s = await pstate();
const share = s.shares.at(-1);
ok(share.shared_server.invited_email === 'nf@example.com' && JSON.stringify(share.shared_server.library_section_ids) === '[9001,9002]', 'shared the chosen libraries with their Plex email');
ok(share.sharing_settings.allowSync === '1' && share.sharing_settings.allowChannels === '0' && share.sharing_settings.filterMovies === '', 'sharing settings from the link');
ok(s.accepted.includes('newfriend'), 'Plex invite auto-accepted with their token');
let me = await call('/api/auth/me', { cookie: NF });
ok(me.status === 200 && me.body.role === 'user' && me.body.welcomePending === true, 'signed in as a user with the welcome pending');
let w = await call('/api/welcome', { cookie: NF });
ok(w.body.serverName === 'Schwaby Plex' && w.body.libraries.map((l) => l.title).join() === 'Movies,TV Shows' && !w.body.allLibraries && w.body.allowSync, 'welcome lists their libraries', JSON.stringify(w.body));
await call('/api/me/welcome-done', { cookie: NF, method: 'POST' });
ok((await call('/api/auth/me', { cookie: NF })).body.welcomePending === false, 'welcome can be finished');
ok((await login('newfriend')) && (await call('/api/auth/me', { cookie: await login('newfriend') })).status === 200, 'they can sign in normally afterwards');
v = await call('/api/invites', { cookie: A });
ok(v.body.links.find((l) => l.id === fam.id).uses === 1 && v.body.links.find((l) => l.id === fam.id).usedBy[0].username === 'newfriend', 'use counted and recorded');

// --- content limit + live TV ---
const kids = (await mk({ label: 'Kids', contentLimit: 1, allowLiveTv: true, maxUses: 1 })).body;
jr = await join(kids.code, 'kiddo');
s = await pstate();
const ks = s.shares.at(-1);
ok(ks.sharing_settings.filterMovies === 'contentRating=G' && ks.sharing_settings.filterTelevision === 'contentRating=TV-Y%2CTV-Y7%2CTV-G', 'kids rating filter sent to Plex', JSON.stringify(ks.sharing_settings));
ok(ks.sharing_settings.allowChannels === '1' && ks.shared_server.library_section_ids.length === 0, 'live TV on, all libraries');
const users = (await call('/api/users', { cookie: A })).body.users;
ok(users.find((u) => u.username === 'kiddo')?.contentLimit === 1, 'Bridgarr content limit set from the link');
ok((await call('/api/welcome', { cookie: jr.cookie })).body.allLibraries === true, 'welcome says all libraries');

// --- uses run out ---
ok((await call(`/api/join/${kids.code}`)).status === 410, 'used-up link refused');
ok((await join(kids.code, 'stranger')).status === 410, 'used-up link cannot be redeemed');

// --- Plex refuses ---
const shaky = (await mk({ label: 'Shaky' })).body;
await tt('/plexfail?on=1');
jr = await join(shaky.code, 'stranger');
ok(jr.status === 502 && /Invalid email/.test(jr.body.error), 'Plex error shown to the person', jr.body.error);
await tt('/plexfail?on=0');
v = await call('/api/invites', { cookie: A });
ok(v.body.links.find((l) => l.id === shaky.id).uses === 0, 'failed join gives the use back');
ok(!(await call('/api/users', { cookie: A })).body.users.some((u) => u.username === 'stranger'), 'no account made when Plex refuses');

// --- already on the server ---
const sharesBefore = (await pstate()).shares.length;
jr = await join(shaky.code, 'jamie');
ok(jr.status === 200 && (await pstate()).shares.length === sharesBefore, 'someone already on the server is not re-shared');

const famBefore = (await call('/api/invites', { cookie: A })).body.links.find((l) => l.id === fam.id).uses;
await join(fam.code, 'newfriend');
ok((await call('/api/invites', { cookie: A })).body.links.find((l) => l.id === fam.id).uses === famBefore, 'same person using a link twice counts once');

// --- invite not accepted automatically ---
jr = await join(shaky.code, 'noaccept');
ok(jr.status === 200 && (await call('/api/welcome', { cookie: jr.cookie })).body.plexInvitePending === true, 'welcome tells them to accept the Plex email if auto-accept failed');

// --- disable / delete links ---
await call(`/api/invites/${shaky.id}`, { cookie: A, method: 'PATCH', body: { disabled: true } });
ok((await call(`/api/join/${shaky.code}`)).status === 410, 'turned-off link refused');
await call(`/api/invites/${shaky.id}`, { cookie: A, method: 'DELETE' });
ok((await call(`/api/join/${shaky.code}`)).status === 404, 'deleted link gone');

// --- settings ---
const set = await call('/api/invites/settings', { cookie: A, method: 'PUT', body: { houseRules: 'Be nice.\nNo sharing passwords.', welcomeEnabled: true } });
ok(set.body.houseRules.startsWith('Be nice'), 'house rules saved');
ok((await call('/api/welcome', { cookie: NF })).body.houseRules.includes('No sharing'), 'house rules shown in welcome');

// --- timed access ---
const temp = (await mk({ label: 'Trial', accessDays: 5 })).body;
const short = (await mk({ label: 'Short link', expiresInDays: 1 })).body;
jr = await join(temp.code, 'temp');
const T = jr.cookie;
let tu = (await call('/api/users', { cookie: A })).body.users.find((u) => u.username === 'tempguest');
ok(tu.accessExpiresAt && Math.abs(Date.parse(tu.accessExpiresAt) - Date.now() - 5 * 864e5) < 3 * 864e5, 'access end date set', tu.accessExpiresAt);
await tt('/advance?min=' + 60 * 24 * 2.5);
ok((await call(`/api/join/${short.code}`)).status === 410, 'expired link refused');
await call('/api/invites/sweep', { cookie: A, method: 'POST' });
const alerts = (await call('/api/alerts', { cookie: T })).body;
ok(JSON.stringify(alerts).includes('ending soon'), 'person warned 3 days before', JSON.stringify(alerts).slice(0, 200));
await tt('/advance?min=' + 60 * 24 * 3);
await call('/api/invites/sweep', { cookie: A, method: 'POST' });
s = await pstate();
ok(s.removed.includes('tempguest'), 'Plex share removed when access ends');
ok((await call('/api/auth/me', { cookie: T })).status === 401, 'their Bridgarr session ends');
tu = (await call('/api/users', { cookie: A })).body.users.find((u) => u.username === 'tempguest');
ok(tu.role === 'disabled' && tu.accessExpired, 'account marked as ended');
ok(JSON.stringify((await call('/api/alerts', { cookie: A })).body).includes("tempguest's access ended"), 'admin notified');
const lr = await call('/api/auth/plex/check', { method: 'POST', body: { id: 'temp' }, cookie: pinCookie('temp') });
ok(lr.status === 403 && /access has ended/.test(lr.body.error), 'normal sign-in explains access ended', lr.body.error);
ok((await call(`/api/users/${tu.id}`, { cookie: A, method: 'PATCH', body: { role: 'user' } })).status === 400, 'role change points to the end date instead');
ok((await call(`/api/users/${tu.id}/access`, { cookie: A, method: 'PUT', body: { until: '2001-01-01' } })).status === 400, 'past end date refused');
const before = (await pstate()).shares.length;
const until = new Date(Date.now() + 30 * 864e5).toISOString();
const ra = await call(`/api/users/${tu.id}/access`, { cookie: A, method: 'PUT', body: { until } });
ok(ra.status === 200 && ra.body.user.role === 'user' && /email/.test(ra.body.note), 'extending restores access', JSON.stringify(ra.body));
ok((await pstate()).shares.length === before + 1, 'Plex share re-created');
// expire again, then try to reuse the trial link
await call(`/api/users/${tu.id}/access`, { cookie: A, method: 'PUT', body: { until: new Date(Date.now() + 864e5 * 7).toISOString() } });
await tt('/advance?min=' + 60 * 24 * 2); await call('/api/invites/sweep', { cookie: A, method: 'POST' });
const reuse = await join(temp.code, 'temp');
ok(reuse.status === 403 && /ended/.test(reuse.body.error), "the link that gave timed access can't restart it", reuse.body.error);
const rejoin = (await mk({ label: 'Rejoin', maxUses: 1 })).body;
ok((await join(rejoin.code, 'temp')).status === 200, 'a new invite works for someone whose access ended earlier');

// --- delete with Plex removal ---
const nfId = (await call('/api/users', { cookie: A })).body.users.find((u) => u.username === 'newfriend').id;
const steveId = (await call('/api/users', { cookie: A })).body.users.find((u) => u.username === 'steve').id;
const removedBefore = (await pstate()).removed.length;
ok((await call(`/api/users/${steveId}?plex=1`, { cookie: A, method: 'DELETE' })).status === 400 && (await pstate()).removed.length === removedBefore, "config admin can't be deleted (and Plex untouched)");
const del = await call(`/api/users/${nfId}?plex=1`, { cookie: A, method: 'DELETE' });
ok(del.status === 200 && del.body.plexRemoved && (await pstate()).removed.includes('newfriend'), 'delete can also remove Plex access');
ok((await call('/api/auth/me', { cookie: NF })).status === 401, 'deleted user signed out');

// --- disconnect ---
await call('/api/invites/plex', { cookie: A, method: 'DELETE' });
ok((await call('/api/invites', { cookie: A })).body.connected === null, 'disconnect works');

// --- brute force (last: blocks this IP for join lookups) ---
let last;
for (let i = 0; i < 22; i++) last = await call(`/api/join/BADCODE${String(i).padStart(3, '0')}`);
ok(last.status === 429, 'guessing codes gets rate-limited', String(last.status));

await tt('/advance?min=-' + 60 * 24 * 7.5);
console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED');
process.exit(fails ? 1 : 0);
