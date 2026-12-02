import { createHmac as __h } from 'node:crypto';
const pinCookie=(id)=>'bridge_pin='+encodeURIComponent(id+'.'+__h('sha256','test-secret-123').update('pin:'+id).digest('base64url'));
const B = 'http://localhost:5056', R = 'http://localhost:6010';
let fails = 0;
const ok = (cond, name, extra = '') => { if (!cond) fails++; console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${extra ? ' — ' + extra : ''}`); };
async function call(path, { cookie, method = 'GET', body } = {}) {
  const r = await fetch(B + path, { method, headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const t = await r.text(); let j; try { j = JSON.parse(t); } catch { j = t; }
  return { status: r.status, body: j, cookie: r.headers.get('set-cookie')?.split(';')[0] };
}
const plexLogin = (id) => call('/api/auth/plex/check', { method: 'POST', body: { id }, cookie: pinCookie(id) });
const received = async () => (await fetch(R)).json();
const clearRecv = () => fetch(R, { method: 'DELETE' });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- accounts ----------
const steve = await plexLogin('steve');
ok(steve.status === 200 && steve.body.user.role === 'admin', 'config admin signs in as admin');
const A = steve.cookie;
const jamie = await plexLogin('jamie');
ok(jamie.status === 200 && jamie.body.user.role === 'user', 'server user auto-created as user');
let J = jamie.cookie;
ok((await call('/api/users', { cookie: J })).status === 403, 'user cannot list users');
const stranger = await plexLogin('stranger');
ok(stranger.status === 403, 'account without server access is refused', stranger.body.error);

let list = (await call('/api/users', { cookie: A })).body.users;
const jamieId = list.find((u) => u.username === 'jamie').id;
const steveId = list.find((u) => u.username === 'steve').id;
ok((await call(`/api/users/${steveId}`, { cookie: A, method: 'PATCH', body: { role: 'user' } })).status === 400, 'cannot change own/config admin role');

await call(`/api/users/${jamieId}`, { cookie: A, method: 'PATCH', body: { role: 'disabled' } });
ok((await call('/api/auth/me', { cookie: J })).status === 401, 'disabling signs the user out immediately');
ok((await plexLogin('jamie')).status === 403, 'disabled user cannot sign back in');
await call(`/api/users/${jamieId}`, { cookie: A, method: 'PATCH', body: { role: 'user' } });
ok((await call('/api/auth/me', { cookie: J })).status === 401, 'old session stays dead after re-enabling');
J = (await plexLogin('jamie')).cookie;
ok((await call('/api/auth/me', { cookie: J })).status === 200, 're-enabled user can sign in again');
await call(`/api/users/${jamieId}/revoke`, { cookie: A, method: 'POST' });
ok((await call('/api/auth/me', { cookie: J })).status === 401, 'admin "sign out everywhere" kills the session');
J = (await plexLogin('jamie')).cookie;

await call('/api/users/settings', { cookie: A, method: 'PUT', body: { newUserRole: 'pending' } });
const nb = await plexLogin('newbie');
ok(nb.status === 403 && /approve/.test(nb.body.error), 'new account held for approval', nb.body.error);
list = (await call('/api/users', { cookie: A })).body.users;
const newbie = list.find((u) => u.username === 'newbie');
ok(newbie?.role === 'pending', 'pending account visible to admin');
await call(`/api/users/${newbie.id}`, { cookie: A, method: 'PATCH', body: { role: 'user' } });
ok((await plexLogin('newbie')).status === 200, 'approved account can sign in');

const inv = await call('/api/users', { cookie: A, method: 'POST', body: { key: 'friend@x.com', role: 'admin' } });
ok(inv.status === 200 && inv.body.invited, 'invite created');
const fr = await plexLogin('friend');
ok(fr.status === 200 && fr.body.user.role === 'admin' && fr.body.user.username === 'friendly', 'invite matched on first sign-in (no server access needed)');
ok((await call('/api/users', { cookie: A, method: 'POST', body: { key: 'friend@x.com' } })).status === 409, 'duplicate invite rejected');
list = (await call('/api/users', { cookie: A })).body.users;
ok(list.filter((u) => u.email === 'friend@x.com').length === 1, 'invite merged into one account');

// ---------- channels ----------
await call('/api/notify/settings', { cookie: A, method: 'PUT', body: { appriseUrl: 'http://localhost:6010/apprise' } });
const mk = (name, type, config) => call('/api/notify/channels', { cookie: A, method: 'POST', body: { name, type, config } });
const chans = {};
for (const [n, t, c] of [
  ['Discord', 'discord', { webhookUrl: `${R}/discord` }],
  ['ntfy', 'ntfy', { server: `${R}/ntfy`, topic: 'bridge', token: 'tk_secret' }],
  ['Gotify', 'gotify', { server: `${R}/gotify`, appToken: 'gtok' }],
  ['Home Assistant', 'webhook', { url: `${R}/hook` }],
  ['Email via Apprise', 'apprise', { urls: 'mailtos://me:pw@gmail.com\nslack://a/b/c' }],
  ['Broken', 'webhook', { url: `${R}/fail` }],
]) { const r = await mk(n, t, c); chans[n] = r.body; ok(r.status === 200, `create channel ${n}`); }
ok(chans.Discord.config.webhookUrl === '••••••••', 'secrets are masked in API responses');
ok((await mk('Bad', 'discord', {})).status === 400, 'missing required field rejected');
// rename without touching the secret
const ren = await call(`/api/notify/channels/${chans.Discord.id}`, { cookie: A, method: 'PUT', body: { ...chans.Discord, name: 'Discord #media' } });
ok(ren.status === 200 && ren.body.name === 'Discord #media', 'rename keeps masked secret');
await clearRecv();
for (const n of ['Discord', 'ntfy', 'Gotify', 'Home Assistant', 'Email via Apprise']) {
  const t = await call(`/api/notify/channels/${chans[n].id}/test`, { cookie: A, method: 'POST' });
  ok(t.status === 200, `test ${n}`);
}
const bt = await call(`/api/notify/channels/${chans.Broken.id}/test`, { cookie: A, method: 'POST' });
ok(bt.status === 502, 'broken channel test reports failure', bt.body.error);
let rec = await received();
ok(rec.some((x) => x.path === '/discord' && x.body.embeds?.[0]?.title === 'Bridgarr test notification'), 'discord received embed (secret kept after rename)');
ok(rec.some((x) => x.path === '/ntfy' && x.body.topic === 'bridge' && x.headers.auth === 'Bearer tk_secret'), 'ntfy received with token');
ok(rec.some((x) => x.path === '/gotify/message' && x.headers.gotify === 'gtok'), 'gotify received with app token');
ok(rec.some((x) => x.path === '/apprise/notify/' && x.body.urls === 'mailtos://me:pw@gmail.com,slack://a/b/c'), 'apprise received both URLs');

// ---------- rules + webhooks ----------
const good = ['Discord', 'ntfy', 'Home Assistant'].map((n) => chans[n].id);
await call('/api/notify/rules', { cookie: A, method: 'POST', body: { name: 'Everything', events: ['download.imported', 'download.grabbed', 'request.pending', 'request.available', 'subtitles.downloaded', 'service.down', 'service.up', 'health.issue', 'health.resolved', 'disk.low'], channelIds: good } });
await call('/api/notify/rules', { cookie: A, method: 'POST', body: { name: 'Overlap', events: ['download.imported'], channelIds: [chans.Discord.id, chans.Broken.id] } });

// jamie's personal channel + prefs
const jc = await call('/api/notify/me/channels', { cookie: J, method: 'POST', body: { name: 'My phone', type: 'webhook', config: { url: `http://receiver.test:6010/jamie` } } });
ok(jc.status === 200, 'user creates personal channel');
const pr = await call('/api/notify/me/prefs', { cookie: J, method: 'PUT', body: { events: ['request.available', 'service.down'], channelIds: [jc.body.id, chans.Discord.id] } });
ok(JSON.stringify(pr.body) === JSON.stringify({ events: ['request.available'], channelIds: [jc.body.id] }), 'user prefs limited to personal events and own channels');
ok((await call('/api/notify/channels', { cookie: J, method: 'POST', body: { type: 'discord', config: { webhookUrl: 'x' } } })).status === 403, 'user cannot create shared channels');

const token = (await call('/api/notify/admin', { cookie: A })).body.settings.webhookToken;
const hook = (src, payload, tok = token) => call(`/api/hooks/${src}/${tok}`, { method: 'POST', body: payload });
ok((await hook('radarr', { eventType: 'Test' }, 'wrong')).status === 401, 'webhook with bad token rejected');
ok((await hook('plex', {})).status === 404, 'unknown webhook source rejected');
await clearRecv();
let h = await hook('radarr', { eventType: 'Download', isUpgrade: false, movie: { title: 'Conclave', year: 2024 }, movieFile: { quality: 'Bluray-1080p', relativePath: 'Conclave (2024).mkv' } });
ok(JSON.stringify(h.body.events) === '["download.imported"]', 'radarr import parsed');
h = await hook('sonarr', { eventType: 'Grab', series: { title: 'The Bear' }, episodes: [{ seasonNumber: 4, episodeNumber: 3, title: 'Doors' }], release: { quality: 'WEBDL-1080p', indexer: 'Example', releaseTitle: 'The.Bear.S04E03.1080p' } });
ok(JSON.stringify(h.body.events) === '["download.grabbed"]', 'sonarr grab parsed');
h = await hook('sonarr', { eventType: 'Health', level: 'warning', message: 'x' });
ok(h.body.events.length === 0, 'app health webhooks ignored (monitor handles health)');
h = await hook('overseerr', { notification_type: 'MEDIA_AVAILABLE', subject: 'The Wild Robot (2024)', image: 'https://image.tmdb.org/x.jpg', request: { requestedBy_email: 'j@example.com', requestedBy_username: 'jamie' } });
ok(JSON.stringify(h.body.events) === '["request.available"]', 'overseerr available parsed');
await hook('overseerr', { notification_type: 'MEDIA_PENDING', subject: 'Alien: Romulus (2024)', request: { requestedBy_username: 'newbie' } });
h = await hook('bazarr', { version: '1.0', title: 'Bazarr notification', message: 'Conclave (2024) : English subtitles downloaded from opensubtitles with a score of 92%.', type: 'info' });
ok(JSON.stringify(h.body.events) === '["subtitles.downloaded"]', 'bazarr apprise-json parsed');
await wait(400);
rec = await received();
const count = (path, pred) => rec.filter((x) => x.path === path && pred(x)).length;
const title = (x) => x.body.embeds?.[0]?.title || x.body.title;
ok(count('/discord', (x) => title(x) === 'Ready: Conclave (2024)') === 1, 'overlapping rules deliver once per channel');
ok(count('/fail', () => true) === 1, 'broken channel attempted (and failure logged)');
ok(count('/ntfy', (x) => x.body.title === 'Grabbed: The Bear S04E03 · Doors') === 1, 'grab delivered to ntfy');
ok(count('/jamie', (x) => x.body.type === 'request.available' && x.body.title === 'Now available: The Wild Robot (2024)') === 1, 'requester gets personal "available" notification');
ok(count('/jamie', (x) => x.body.type === 'request.pending') === 0, 'requester does not get other events');
ok(count('/hook', (x) => x.body.type === 'subtitles.downloaded') === 1, 'subtitles delivered to webhook channel');

// ---------- monitor ----------
await clearRecv();
await fetch('http://localhost:6099/ctl?radarrDown=1&extraHealth=1');
await call('/api/notify/monitor/run', { cookie: A, method: 'POST' });
await call('/api/notify/monitor/run', { cookie: A, method: 'POST' });
await fetch('http://localhost:6099/ctl?radarrDown=0&extraHealth=0');
await call('/api/notify/monitor/run', { cookie: A, method: 'POST' });
await call('/api/notify/settings', { cookie: A, method: 'PUT', body: { diskLowGb: 5 } });
await call('/api/notify/monitor/run', { cookie: A, method: 'POST' });
await call('/api/notify/settings', { cookie: A, method: 'PUT', body: { diskLowGb: 20 } });
await call('/api/notify/monitor/run', { cookie: A, method: 'POST' });
await wait(300);
rec = (await received()).filter((x) => x.path === '/hook').map((x) => `${x.body.type}: ${x.body.title}`);
console.log('   monitor events:', rec);
ok(rec.filter((x) => x.startsWith('service.down: Radarr')).length === 1, 'service down announced once after 2 failed checks');
ok(rec.some((x) => x.startsWith('service.up: Radarr')), 'service recovery announced');
ok(rec.some((x) => x === 'health.issue: Sonarr: error'), 'new health issue announced');
ok(rec.some((x) => x === 'health.resolved: Sonarr: resolved'), 'health resolution announced');
ok(rec.filter((x) => x.startsWith('disk.low')).length === 1, 'low disk announced once on crossing threshold');
ok(!rec.some((x) => x.includes('Indexers unavailable')), 'pre-existing issues not re-announced');

const logRes = await call('/api/notify/log', { cookie: A });
ok(logRes.body.some((l) => l.deliveries.some((d) => !d.ok && d.channel === 'Broken')), 'delivery failures recorded in log');

// self sign-out everywhere
await call('/api/auth/logout-everywhere', { cookie: J, method: 'POST' });
ok((await call('/api/auth/me', { cookie: J })).status === 401, 'user "sign out everywhere" works');
const dj = await call(`/api/users/${jamieId}`, { cookie: A, method: 'DELETE' });
const after = (await call('/api/notify/admin', { cookie: A })).body;
ok(dj.status === 200, 'admin deletes user');
console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED');
process.exitCode = fails ? 1 : 0;
