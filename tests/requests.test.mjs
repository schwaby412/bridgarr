// Editing pending requests (admin): requester, seasons, profile/folder, and moving between standard and 4K.
import { createHmac } from 'node:crypto';
const B = 'http://localhost:5056';
let fails = 0;
const ok = (cond, name, extra = '') => { if (!cond) fails++; console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${extra ? ' — ' + extra : ''}`); };
const pinCookie = (id) => 'bridge_pin=' + encodeURIComponent(id + '.' + createHmac('sha256', 'test-secret-123').update('pin:' + id).digest('base64url'));
async function call(p, { cookie, method = 'GET', body } = {}) {
  const r = await fetch(B + p, { method, headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const t = await r.text(); let j; try { j = JSON.parse(t); } catch { j = t; }
  return { status: r.status, body: j, cookie: (r.headers.getSetCookie?.() || []).find((c) => c.startsWith('bridge='))?.split(';')[0] };
}
const login = async (id) => (await call('/api/auth/plex/check', { method: 'POST', body: { id }, cookie: pinCookie(id) })).cookie;
const A = await login('steve');
const J = await login('jamie');

let e = await call('/api/requests/1/edit', { cookie: A });
ok(e.status === 200 && e.body.request.type === 'movie' && e.body.request.userId === 2, 'edit options for a pending movie', JSON.stringify(e.body.request));
ok(e.body.servers.length === 2 && e.body.servers.some((s) => s.is4k) && e.body.servers[0].profiles.length === 3 && e.body.servers[0].rootFolders.length === 2, 'servers with their profiles and folders');
ok(e.body.users.map((u) => u.name).join() === 'steve,jamie', 'people to reassign to');
ok((await call('/api/requests/1/edit', { cookie: J })).status === 403, 'regular users cannot open the edit options');
ok((await call('/api/requests/1/edit', { cookie: J, method: 'POST', body: { profileId: 2 } })).status === 403, 'regular users cannot edit');
ok((await call('/api/svc/overseerr/request/1', { cookie: J, method: 'PUT', body: { mediaType: 'movie', userId: 2 } })).status === 403, 'regular users cannot edit through the proxy either');
ok((await call('/api/requests/abc/edit', { cookie: A })).status === 400, 'bad id refused');
ok((await call('/api/requests/2/edit', { cookie: A, method: 'POST', body: { profileId: 2 } })).status === 400, 'approved requests are locked');

let r = await call('/api/requests/1/edit', { cookie: A, method: 'POST', body: { profileId: 2, rootFolder: '/movies-kids', userId: 1 } });
ok(r.status === 200 && r.body.replaced === false, 'movie request updated in place', JSON.stringify(r.body));
let cur = (await call('/api/svc/overseerr/request/1', { cookie: A })).body;
ok(cur.profileId === 2 && cur.rootFolder === '/movies-kids' && cur.requestedBy.displayName === 'steve', 'profile, folder and requester changed', JSON.stringify(cur));

// TV: make a pending request, then change seasons and language profile
const tv = (await call('/api/svc/overseerr/request', { cookie: A, method: 'POST', body: { mediaType: 'tv', mediaId: 95396, seasons: [1] } })).body;
e = await call(`/api/requests/${tv.id}/edit`, { cookie: A });
ok(e.body.seasons.map((x) => x.seasonNumber).join() === '1,2,3,4' && e.body.servers[0].languageProfiles.length === 2, 'TV edit lists seasons (no specials) and language profiles', JSON.stringify(e.body.seasons));
r = await call(`/api/requests/${tv.id}/edit`, { cookie: A, method: 'POST', body: { seasons: [3, 1, 2, 2], languageProfileId: 2, rootFolder: '/tv-anime' } });
cur = (await call(`/api/svc/overseerr/request/${tv.id}`, { cookie: A })).body;
ok(r.status === 200 && cur.seasons.map((x) => x.seasonNumber).join() === '1,2,3' && cur.languageProfileId === 2 && cur.rootFolder === '/tv-anime', 'seasons, language and folder changed', JSON.stringify(cur));
ok((await call(`/api/requests/${tv.id}/edit`, { cookie: A, method: 'POST', body: { seasons: [] } })).status === 400, 'a TV request needs at least one season');
ok((await call(`/api/requests/${tv.id}/edit`, { cookie: A, method: 'POST', body: { seasons: [0] } })).status === 400, 'specials-only is refused too');

// Standard → 4K: a new request replaces the old one
r = await call('/api/requests/1/edit', { cookie: A, method: 'POST', body: { is4k: true, serverId: 1, profileId: 3, rootFolder: '/movies-4k' } });
ok(r.status === 200 && r.body.replaced === true && r.body.request.is4k === true, 'moved to 4K with a new request', JSON.stringify(r.body));
ok(r.body.request.requestedBy.displayName === 'steve' && r.body.request.rootFolder === '/movies-4k' && r.body.request.serverId === 1, 'new request keeps the requester and uses the 4K server');
ok((await call('/api/svc/overseerr/request/1', { cookie: A })).status === 404, 'old standard request removed');

console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED');
process.exitCode = fails ? 1 : 0;
