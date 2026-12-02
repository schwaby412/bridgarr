import { createHmac as __h } from 'node:crypto';
const pinCookie=(id)=>'bridge_pin='+encodeURIComponent(id+'.'+__h('sha256','test-secret-123').update('pin:'+id).digest('base64url'));
const B = 'http://localhost:5056', R = 'http://localhost:6010';
let fails = 0;
const ok = (cond, name, extra = '') => { if (!cond) fails++; console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${extra ? ' — ' + extra : ''}`); };
async function call(path, { cookie, method = 'GET', body, base = B, headers = {} } = {}) {
  const r = await fetch(base + path, { method, headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
  const buf = Buffer.from(await r.arrayBuffer()); let j; try { j = JSON.parse(buf.toString()); } catch { j = buf; }
  return { status: r.status, body: j, cookie: r.headers.get('set-cookie')?.split(';')[0], headers: r.headers };
}
const login = async (id, base = B) => (await call('/api/auth/plex/check', { method: 'POST', body: { id }, base, cookie: pinCookie(id) })).cookie;
const received = async () => (await fetch(R)).json();
const clearRecv = () => fetch(R, { method: 'DELETE' });
const inspect = async () => (await fetch('http://localhost:6097')).json();
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const run = (A) => call('/api/notify/monitor/run', { cookie: A, method: 'POST' });

await call('/api/users/settings', { cookie: await login('steve'), method: 'PUT', body: { newUserRole: 'user' } });
const A = await login('steve');
const J = await login('jamie');
const users = (await call('/api/users', { cookie: A })).body.users;
const jamieId = users.find((u) => u.username === 'jamie').id;
const token = (await call('/api/notify/admin', { cookie: A })).body.settings.webhookToken;
const hook = (src, payload) => call(`/api/hooks/${src}/${token}`, { method: 'POST', body: payload });

// ---------- 4K + quota ----------
const opts = (await call('/api/requests/options', { cookie: J })).body;
ok(opts.movie4k === true && opts.tv4k === false, '4K availability read from Overseerr');
ok(opts.quota?.movie?.remaining === 3, 'quota for the signed-in user', JSON.stringify(opts.quota?.movie));

// ---------- personal channel for jamie ----------
const ch = (await call('/api/notify/me/channels', { cookie: J, method: 'POST', body: { name: 'phone', type: 'webhook', config: { url: `http://receiver.test:6010/jamie2` } } })).body;
await call('/api/notify/me/prefs', { cookie: J, method: 'PUT', body: { events: ['request.declined', 'issue.resolved', 'issue.commented', 'request.approved', 'follow.new'], channelIds: [ch.id] } });

// ---------- decline with reason ----------
ok((await call('/api/requests/1/decline', { cookie: J, method: 'POST', body: { reason: 'x' } })).status === 403, 'users cannot decline');
const dec = await call('/api/requests/1/decline', { cookie: A, method: 'POST', body: { reason: 'Already on Netflix' } });
ok(dec.status === 200 && dec.body.status === 3, 'admin declines request via Bridgarr');
ok((await call('/api/requests/notes', { cookie: J })).body['1']?.reason === 'Already on Netflix', 'decline reason stored');
await clearRecv();
await hook('overseerr', { notification_type: 'MEDIA_DECLINED', subject: 'Alien: Romulus (2024)', request: { request_id: '1', requestedBy_email: 'j@example.com', requestedBy_username: 'jamie' } });
await wait(300);
let rec = await received();
ok(rec.some((x) => x.path === '/jamie2' && x.body.type === 'request.declined' && /Reason: Already on Netflix/.test(x.body.body)), 'requester notified with the reason');

// ---------- reports (issues) ----------
const jIssues = (await call('/api/svc/overseerr/issue?filter=all', { cookie: J })).body.results;
ok(jIssues.length >= 1 && jIssues.every((i) => i.createdBy.id === 2), 'users only see their own reports');
ok((await call('/api/svc/overseerr/issue/2', { cookie: J })).status === 403, "users can't open someone else's report");
ok((await call('/api/svc/overseerr/issue/1', { cookie: J })).status === 200, 'users can open their own report');
const robot = (await call('/api/svc/overseerr/movie/1184918', { cookie: J })).body;
const mk = await call('/api/svc/overseerr/issue', { cookie: J, method: 'POST', body: { issueType: 3, message: 'No English subs', mediaId: robot.mediaInfo.id, problemSeason: 0, problemEpisode: 0 } });
ok(mk.status === 200 && mk.body.createdBy.displayName === 'jamie', 'report created as the signed-in user');
ok((await call(`/api/svc/overseerr/issue/${mk.body.id}/comment`, { cookie: J, method: 'POST', body: { message: 'still broken' } })).status === 200, 'user comments on own report');
ok((await call('/api/svc/overseerr/issue/2/comment', { cookie: J, method: 'POST', body: { message: 'hi' } })).status === 403, "user can't comment on others' reports");
await call('/api/svc/overseerr/issue', { cookie: A, method: 'POST', body: { issueType: 1, message: 'admin report', mediaId: robot.mediaInfo.id } });
const log = (await inspect()).issueLog;
ok(log.filter((l) => l.op === 'create').map((l) => l.apiUser).join(',') === '2,1', 'X-API-User set for each reporter', JSON.stringify(log.map((l) => l.apiUser)));
ok((await call('/api/svc/overseerr/issue/1/resolved', { cookie: J, method: 'POST' })).status === 403, 'users cannot resolve reports');
await clearRecv();
await hook('overseerr', { notification_type: 'ISSUE_CREATED', subject: 'The Wild Robot (2024)', message: 'No English subs', issue: { issue_id: '3', issue_type: '3', reportedBy_username: 'jamie', reportedBy_email: 'j@example.com' } });
await hook('overseerr', { notification_type: 'ISSUE_RESOLVED', subject: 'The Wild Robot (2024)', issue: { issue_id: '3', issue_type: '3', reportedBy_username: 'jamie', reportedBy_email: 'j@example.com' } });
await hook('overseerr', { notification_type: 'ISSUE_COMMENT', subject: 'The Wild Robot (2024)', issue: { reportedBy_email: 'j@example.com' }, comment: { comment_message: 'fixed it', commentedBy_username: 'steve', commentedBy_email: 'steve@example.com' } });
await hook('overseerr', { notification_type: 'ISSUE_COMMENT', subject: 'The Wild Robot (2024)', issue: { reportedBy_email: 'j@example.com' }, comment: { comment_message: 'thanks', commentedBy_username: 'jamie', commentedBy_email: 'j@example.com' } });
await wait(300);
rec = (await received()).filter((x) => x.path === '/jamie2').map((x) => x.body.type);
ok(rec.includes('issue.resolved') && rec.filter((t) => t === 'issue.commented').length === 1, "reporter told about resolution and others' replies (not their own)", rec.join(','));

// ---------- in-app alerts ----------
let ja = (await call('/api/alerts', { cookie: J })).body;
ok(ja.items.some((i) => i.type === 'issue.resolved') && ja.items.some((i) => i.type === 'request.declined'), 'user bell shows their personal alerts');
ok(!ja.items.some((i) => i.type === 'issue.reported'), 'user bell hides admin alerts');
const aa = (await call('/api/alerts', { cookie: A })).body;
ok(aa.items.some((i) => i.type === 'issue.reported') && aa.unread > 0, 'admin bell shows reports', `unread ${aa.unread}`);
ok((await call('/api/alerts/read', { cookie: J, method: 'POST' })).body.unread === 0, 'mark read');

// ---------- hide / follow / prefs ----------
ok((await call('/api/me/hidden', { cookie: J, method: 'POST', body: { mediaType: 'movie', tmdbId: 945961, title: 'Alien: Romulus' } })).body.length === 1, 'hide a title');
ok((await call('/api/auth/me', { cookie: J })).body.hidden[0]?.tmdbId === 945961, 'hidden list in profile');
ok((await call('/api/me/hidden/movie/945961', { cookie: J, method: 'DELETE' })).body.length === 0, 'unhide');
ok((await call('/api/me/prefs', { cookie: J, method: 'PUT', body: { libraryView: 'rows', libraryStats: true } })).body.libraryView === 'rows', 'library view preference saved');
ok((await call('/api/me/follows', { cookie: J, method: 'POST', body: { personId: 137427, name: 'Denis Villeneuve' } })).body.length === 1, 'follow a person');

// ---------- content limits ----------
ok((await call(`/api/users/${users.find((u) => u.username === 'steve').id}`, { cookie: A, method: 'PATCH', body: { contentLimit: 2 } })).status === 400, "admins can't be content-limited");
await call(`/api/users/${jamieId}`, { cookie: A, method: 'PATCH', body: { contentLimit: 2 } });
const jm = (await call('/api/svc/radarr/movie', { cookie: J })).body;
ok(jm.length > 0 && jm.every((m) => ['G', 'PG'].includes(m.certification)), 'library filtered to PG and below', jm.map((m) => m.certification).join(','));
const disc = (await call('/api/svc/overseerr/discover/movies', { cookie: J })).body.results.map((r) => r.title);
ok(disc.join('|') === 'The Wild Robot|Inside Out 2', 'Explore filtered by rating', disc.join('|'));
ok((await call('/api/svc/overseerr/movie/945961', { cookie: J })).status === 403, 'R-rated title page blocked');
ok((await call('/api/svc/overseerr/request', { cookie: J, method: 'POST', body: { mediaType: 'movie', mediaId: 945961 } })).status === 403, 'R-rated request blocked');
ok((await call('/api/svc/sonarr/series', { cookie: J })).body.length === 0, 'TV-14/TV-MA hidden at Family level');
await call(`/api/users/${jamieId}`, { cookie: A, method: 'PATCH', body: { contentLimit: 3 } });
ok((await call('/api/svc/sonarr/series', { cookie: J })).body.every((s) => s.certification === 'TV-14'), 'Teens level shows TV-14');
const coll = (await call('/api/svc/overseerr/collection/726871', { cookie: J })).body.parts.map((p) => p.title);
ok(!coll.includes('Dune: Part Three'), 'unrated titles hidden for limited users', coll.join('|'));
ok((await call('/api/svc/radarr/movie', { cookie: A })).body.length === 16, 'admins unaffected');

// ---------- follow alerts ----------
await run(A); // baseline for followed person
await fetch('http://localhost:6099/ctl?newCredit=1');
await fetch('http://localhost:6098/advance?min=420');
await clearRecv();
await run(A);
await wait(300);
ja = (await call('/api/alerts', { cookie: J })).body;
ok(!ja.items.some((i) => i.type === 'follow.new'), 'follow alert suppressed when above content limit (R-rated)');
await call(`/api/users/${jamieId}`, { cookie: A, method: 'PATCH', body: { contentLimit: null } });
await fetch('http://localhost:6099/ctl?newCredit=0'); // remove, then re-add to re-trigger
await fetch('http://localhost:6098/advance?min=420'); await run(A);
await fetch('http://localhost:6099/ctl?newCredit=1');
await fetch('http://localhost:6098/advance?min=420'); await run(A);
await wait(300);
ja = (await call('/api/alerts', { cookie: J })).body;
const fa = ja.items.find((i) => i.type === 'follow.new');
ok(fa?.title === 'New from Denis Villeneuve: Alien: Romulus (2024)' && fa.link === '/title/movie/945961', 'follow alert for new credit', fa?.title);
ok((await received()).some((x) => x.path === '/jamie2' && x.body.type === 'follow.new'), 'follow alert delivered to personal channel');

// ---------- stalled downloads ----------
await call('/api/notify/settings', { cookie: A, method: 'PUT', body: { stallEnabled: true, stallMinutes: 10, stallAction: 'swap' } });
await run(A);
ok((await inspect()).lidarrDeletes.length === 0, 'no action before the stall window');
await fetch('http://localhost:6098/advance?min=15');
await run(A);
const del = (await inspect()).lidarrDeletes[0];
ok(del?.id === 31 && del.query.blocklist === 'true' && del.query.removeFromClient === 'true' && del.query.skipRedownload === 'false', 'stalled download removed + blocklisted + re-searched', JSON.stringify(del));
const sa = (await call('/api/alerts', { cookie: A })).body.items.find((i) => i.type === 'download.stalled');
ok(sa?.title === 'Replaced stalled download: Phoebe Bridgers – Punisher', 'stall alert raised', sa?.title);

// ---------- music requests ----------
const ms = (await call('/api/music/search?term=Wet%20Leg', { cookie: J })).body;
ok(ms.find((a) => a.artistName === 'Radiohead')?.inLibrary === true && ms.some((a) => a.foreignArtistId === '11111111-2222-3333-4444-555555555555'), 'music search marks library artists');
const mr = await call('/api/music/requests', { cookie: J, method: 'POST', body: ms.find((a) => a.foreignArtistId === '11111111-2222-3333-4444-555555555555') });
ok(mr.status === 200 && mr.body.status === 'pending', 'user music request is pending');
ok((await call('/api/music/requests', { cookie: J, method: 'POST', body: ms.find((a) => a.foreignArtistId === '11111111-2222-3333-4444-555555555555') })).status === 409, 'duplicate music request rejected');
ok((await call(`/api/music/requests/${mr.body.id}/approve`, { cookie: J, method: 'POST' })).status === 403, 'user cannot approve');
await clearRecv();
const ap = await call(`/api/music/requests/${mr.body.id}/approve`, { cookie: A, method: 'POST', body: {} });
ok(ap.status === 200 && ap.body.status === 'approved', 'admin approves music request');
ok((await call('/api/svc/lidarr/artist', { cookie: A })).body.some((a) => a.foreignArtistId === '11111111-2222-3333-4444-555555555555' && a.addOptions?.searchForMissingAlbums), 'artist added to Lidarr with search');
await wait(300);
ok((await received()).some((x) => x.path === '/jamie2' && x.body.type === 'request.approved'), 'requester told music request approved');
ok((await call('/api/music/requests', { cookie: J })).body.every((r) => r.userId === jamieId), 'users only see their music requests');

// ---------- interactive search / rename / bulk via proxy ----------
const rel = (await call('/api/svc/radarr/release?movieId=1', { cookie: A })).body;
ok(rel.length === 4 && rel[0].rejections.length === 1, 'release list with rejection reasons');
ok((await call('/api/svc/radarr/release', { cookie: J, method: 'POST', body: { guid: 'x', indexerId: 1 } })).status === 403, 'users cannot grab');
ok((await call('/api/svc/radarr/release', { cookie: A, method: 'POST', body: { guid: rel[1].guid, indexerId: rel[1].indexerId } })).status === 200, 'admin grabs a release');
const bad = await call('/api/svc/radarr/release', { cookie: A, method: 'POST', body: { guid: rel[3].guid, indexerId: 4 } });
ok(bad.status === 400, 'rejected grab passes the app error through');
ok((await call('/api/svc/sonarr/rename?seriesId=1', { cookie: A })).body[0].newPath.includes('S01E01'), 'rename preview');
ok((await call('/api/svc/radarr/movie/editor', { cookie: A, method: 'DELETE', body: { movieIds: [16], deleteFiles: false } })).status === 200, 'bulk delete');
ok((await call('/api/svc/radarr/movie', { cookie: A })).body.length === 15, 'bulk delete removed the movie');

// ---------- backup ----------
const bk = await call('/api/backup', { cookie: A, method: 'POST' });
ok(bk.status === 200 && bk.headers.get('content-type') === 'application/zip', 'backup download');
const fs = await import('node:fs');
fs.writeFileSync('/tmp/bridge-backup.zip', bk.body);
ok((await call('/api/backup', { cookie: J, method: 'POST' })).status === 403, 'users cannot download backups');

// ---------- SSO + trusted network (second instance on :5057 trusting 127.0.0.1) ----------
const S = 'http://localhost:5057';
const ssoNew = await call('/api/auth/me', { base: S, headers: { 'Remote-User': 'kiddo', 'Remote-Email': 'kid@example.com' } });
ok(ssoNew.status === 200 && ssoNew.body.method === 'sso' && ssoNew.body.role === 'user' && !ssoNew.cookie, 'SSO header signs in (no cookie issued)');
const ssoAdmin = await call('/api/auth/me', { base: S, headers: { 'Remote-User': 'steve', 'Remote-Email': 'steve@example.com' } });
ok(ssoAdmin.body.role === 'admin', 'SSO config admin is admin');
const net = await call('/api/auth/me', { base: S });
ok(net.status === 200 && net.body.method === 'network' && net.body.username === 'steve', 'trusted home network signs in as configured user');
const spoof = await call('/api/auth/me', { base: S, headers: { 'X-Forwarded-For': '8.8.8.8' } });
ok(spoof.status === 401, 'outside client behind trusted proxy is not auto-signed-in');
const mainSso = await call('/api/auth/me', { headers: { 'Remote-User': 'steve' } });
ok(mainSso.status === 401, 'SSO header ignored from untrusted proxy');

console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED');
process.exitCode = fails ? 1 : 0;
