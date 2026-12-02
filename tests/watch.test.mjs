// Tautulli: watched status on titles and in the library, did requesters watch it, stats, cleanup.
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
const login = async (id) => (await call('/api/auth/plex/check', { method: 'POST', body: { id }, cookie: pinCookie(id) })).cookie;
const A = await login('steve');
const J = await login('jamie');
const day = 864e5;

// --- title page ---
let t = (await call('/api/watch/title/movie/693134', { cookie: A })).body;
ok(t.inPlex && t.mine.watched && t.mine.plays === 2 && Date.now() - Date.parse(t.mine.lastWatched) < 3 * day, 'you watched it: twice, last 2 days ago', JSON.stringify(t.mine));
ok(t.people?.length === 2 && t.people.find((p) => p.name === 'steve').watched && !t.people.find((p) => p.name === 'jamie').watched, 'admin sees who in the house watched it', JSON.stringify(t.people));
t = (await call('/api/watch/title/movie/693134', { cookie: J })).body;
ok(!t.mine.watched && t.mine.percent === 30 && t.people === undefined, "someone else sees only their own progress, not other people's", JSON.stringify(t));
t = (await call('/api/watch/title/tv/95396', { cookie: A })).body;
ok(t.mine.episodesWatched === 3 && t.mine.lastEpisode.season === 1 && t.mine.lastEpisode.episode === 4 && t.totalEpisodes === 32, 'TV: 3 episodes watched, last one S1E4, 32 in total', JSON.stringify(t));
ok((await call('/api/watch/title/movie/945961', { cookie: A })).body.inPlex === false, 'titles not in Plex say so');
ok((await call('/api/watch/title/book/1', { cookie: A })).status === 400, 'bad type refused');

// --- library marks ---
const lib = (await call('/api/watch/library', { cookie: A })).body;
ok(lib.movies[1001]?.p === 45 && !lib.movies[1001]?.w && lib.movies[693134]?.w === 1, 'library: watched and in-progress movies by TMDB id', JSON.stringify(lib.movies));
ok(lib.shows['tvdb:5001']?.eps === 1 && lib.shows['tmdb:8001']?.eps === 1 && lib.shows['tvdb:95396']?.eps === 3, 'library: episodes watched per show (TVDB and TMDB keys)', JSON.stringify(lib.shows));
ok(Object.keys((await call('/api/watch/library', { cookie: J })).body.movies).join() === '1004,693134', "another person's library marks are their own", JSON.stringify((await call('/api/watch/library', { cookie: J })).body.movies));

// --- did the requester watch it ---
let rq = (await call('/api/watch/requests', { cookie: A, method: 'POST', body: { items: [{ id: 3, type: 'movie', ratingKey: '9002', plexId: 333 }, { id: 9, type: 'movie', ratingKey: '5005', plexId: 111 }] } })).body;
ok(rq[3]?.watched === true && rq[9]?.watched === false && rq[9].plays === 0, 'admin sees whether each requester watched it', JSON.stringify(rq));
rq = (await call('/api/watch/requests', { cookie: J, method: 'POST', body: { items: [{ id: 3, type: 'movie', ratingKey: '9002', plexId: 333 }, { id: 8, type: 'movie', ratingKey: '5005', plexId: 222 }] } })).body;
ok(!rq[3] && rq[8]?.watched === true, "regular users only get their own requests' status", JSON.stringify(rq));
ok((await call('/api/watch/requests', { cookie: A, method: 'POST', body: { items: 'x' } })).status === 400, 'bad request list refused');

// --- stats ---
let st = (await call('/api/watch/stats?days=30', { cookie: A })).body;
ok(st.days === 30 && st.movies[0].tmdbId === 693134 && st.movies[0].plays === 4 && !st.movies.some((m) => m.plays === 9), 'most-watched movies (titles Overseerr doesn’t know are skipped)', JSON.stringify(st.movies));
ok(st.shows[0].tmdbId === 95396 && st.mine.plays === 9 && st.mine.seconds === 36000, 'most-watched shows and your own totals');
ok(st.people.length === 2 && st.people[0].name === 'steve', 'admin sees the most active people');
st = (await call('/api/watch/stats?days=7', { cookie: J })).body;
ok(st.people === undefined && st.mine.plays === 2, "regular users don't see other people's activity");
const jid = (await call('/api/users', { cookie: A })).body.users.find((u) => u.username === 'jamie').id;
await call(`/api/users/${jid}`, { cookie: A, method: 'PATCH', body: { contentLimit: 1 } });
st = (await call('/api/watch/stats?days=30', { cookie: J })).body;
ok(!st.movies.some((m) => m.tmdbId === 693134), 'content limits apply to stats (PG-13 hidden from a Kids account)', JSON.stringify(st.movies));
await call(`/api/users/${jid}`, { cookie: A, method: 'PATCH', body: { contentLimit: null } });

// --- cleanup ---
const cm = (await call('/api/watch/cleanup?type=movie&months=6', { cookie: A })).body;
const names = cm.rows.map((r) => `${r.title}:${r.lastWatched ? 'old' : 'never'}`);
ok(cm.rows.length > 0 && cm.rows.every((r) => !r.lastWatched || Date.now() - Date.parse(r.lastWatched) > 180 * day), 'cleanup lists only titles not watched in 6 months', names.join(', '));
ok(cm.rows.every((r) => Date.now() - Date.parse(r.added) > 180 * day), 'recently added titles are left out');
ok(!cm.rows[0].lastWatched && cm.totalSize === cm.rows.reduce((a, r) => a + r.size, 0), 'never-watched first, total size adds up');
const ct = (await call('/api/watch/cleanup?type=tv&months=12', { cookie: A })).body;
ok(Array.isArray(ct.rows) && ct.type === 'tv' && ct.months === 12, 'TV cleanup works', JSON.stringify(ct).slice(0, 160));
ok((await call('/api/watch/cleanup', { cookie: J })).status === 403, 'cleanup is admin-only');

// --- apps / proxy / not configured ---
ok((await call('/api/svc/tautulli/whatever', { cookie: A })).status === 404, 'Tautulli is not reachable through the raw proxy');
ok((await call('/api/status', { cookie: A })).body.some((s) => s.id === 'tautulli' && s.up && s.version === 'v2.15.1'), 'Tautulli shows up on the status list');
// --- health ---
let h = (await call('/api/watch/health', { cookie: A })).body;
ok(h.version === '2.15.1' && h.update?.available === true && h.installType === 'docker', 'health reports version and an available update', JSON.stringify(h));
ok(h.plexConnected === true && h.issues.length === 0, 'no issues while Tautulli can see Plex');
ok((await call('/api/watch/health', { cookie: J })).status === 403, 'Tautulli health is admin-only');
await call('/api/notify/monitor/run', { cookie: A, method: 'POST' });
await fetch('http://localhost:6007/api/v2?apikey=TAUTULLIKEY&cmd=__plex_down&v=1');
h = (await call('/api/watch/health', { cookie: A })).body;
ok(h.plexConnected === false && h.issues[0]?.type === 'error', 'losing Plex shows up as a health issue', JSON.stringify(h.issues));
await call('/api/notify/monitor/run', { cookie: A, method: 'POST' });
const alerts = (await call('/api/alerts', { cookie: A })).body;
ok(JSON.stringify(alerts).includes('Tautulli can’t reach your Plex server'), 'admins are alerted when Tautulli loses Plex', JSON.stringify(alerts).slice(0, 300));
await fetch('http://localhost:6007/api/v2?apikey=TAUTULLIKEY&cmd=__plex_down&v=0');

const code = fs.readFileSync(path.join(process.env.BRIDGE_TEST_TMP, 'fresh/setup-code.txt'), 'utf8').match(/code: (\w+)/)[1];
const O = (await call('/api/setup/plex/check', { method: 'POST', base: F, body: { id: 'steve', code }, cookie: 'bridge_setup=' + encodeURIComponent('steve.' + hmac('setup:steve')) })).cookie;
ok((await call('/api/watch/title/movie/693134', { cookie: O, base: F })).body.enabled === false, 'without Tautulli, title pages just skip it');
ok((await call('/api/watch/stats', { cookie: O, base: F })).status === 404, 'stats explain Tautulli is not connected');
let tt = (await call('/api/apps/tautulli/test', { cookie: O, base: F, method: 'POST', body: { url: 'http://localhost:6007', apiKey: 'TAUTULLIKEY' } })).body;
ok(tt.ok && tt.version === 'v2.15.1', 'Test button works for Tautulli', JSON.stringify(tt));
tt = (await call('/api/apps/tautulli/test', { cookie: O, base: F, method: 'POST', body: { url: 'http://localhost:6007', apiKey: 'WRONGKEY99' } })).body;
ok(!tt.ok && /rejected the API key/.test(tt.error), 'wrong Tautulli key explained', tt.error);

console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED');
process.exitCode = fails ? 1 : 0;
