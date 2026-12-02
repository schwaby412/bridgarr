import { recentLogs } from './logbuf.js';
import http from 'node:http';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import { loadConfig, derivePlexClientId, applyServices } from './config.js';
import { createSetup } from './setup.js';
import { createStore } from './store.js';
import { createUsers, HttpError } from './users.js';
import { createPin, pinToken, plexUserFor } from './plex.js';
import { createInvites } from './invites.js';
import { createWatch, tautulliCall } from './watch.js';
import { isAllowedForUser } from './policy.js';
import { createRouter } from './router.js';
import { sendJson, readBody, createSessions, serveStatic, inlineScriptHashes } from './http.js';
import { hostAllowed, sameOriginWrite, isHttps, securityHeaders, createLimiter, securityReport } from './security.js';
import { clientIp, inAny } from './ip.js';
import { createContentFilter, LIMITS } from './content.js';
import { createMusic } from './music.js';
import { buildBackup } from './backup.js';
import { createNotifier } from './notify/notifier.js';
import { createMonitor } from './notify/monitor.js';
import { parseHook, HOOK_SOURCES } from './notify/hooks.js';
import { EVENTS, CHANNEL_TYPES, PERSONAL_EVENTS } from './notify/catalog.js';

const cfg = loadConfig();
const store = createStore(cfg.dataFile);
// No sessionSecret in config.json? Generate one once and keep it, so sign-ins survive restarts.
if (!cfg.sessionSecret) {
  store.data.sessionSecret ||= crypto.randomBytes(32).toString('hex');
  store.save();
  cfg.sessionSecret = store.data.sessionSecret;
}
if (!cfg.plex.clientId) cfg.plex.clientId = derivePlexClientId(cfg.sessionSecret);
const PKG = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const VERSION = PKG.version;
// Project home page, for links to docs and releases (unset until you publish).
const REPO = /github\.com\/(?!your-github-name)[\w.-]+\/[\w.-]+/.test(PKG.repository?.url || '') ? PKG.repository.url.replace(/\.git$/, '') : null;
const users = createUsers(cfg, store);
const setup = createSetup({ cfg, store, users });
console.log(`[config] apps: ${Object.keys(cfg.services).join(', ') || '(none yet)'}`);
const notifier = createNotifier(store, users);
const sessions = createSessions({ secret: cfg.sessionSecret, secure: cfg.secureCookies });
const here = path.dirname(fileURLToPath(import.meta.url));
const distDir = path.resolve(here, '../web/dist');
const staticHandler = serveStatic(distDir);
const HEADERS = securityHeaders({ inlineScriptHashes: inlineScriptHashes(distDir) });
const loginLimiter = createLimiter({ max: 5, windowMs: 15 * 60 * 1000 });
const joinLimiter = createLimiter({ max: 20, windowMs: 15 * 60 * 1000 }); // wrong invite codes per IP

// ---------- upstream helpers ----------
async function callService(svc, subPath, { method = 'GET', body, query = '', headers = {} } = {}) {
  const init = {
    method,
    headers: { [svc.keyHeader]: svc.apiKey, Accept: 'application/json', ...headers },
    signal: AbortSignal.timeout(30000),
  };
  if (body !== undefined && method !== 'GET' && method !== 'HEAD') {
    init.headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(body);
  }
  return fetch(`${svc.url}${svc.apiBase}${subPath}${query}`, init);
}

/** JSON call to a configured service; throws HttpError on failure. */
async function request(serviceId, subPath, opts = {}) {
  const svc = cfg.services[serviceId];
  if (!svc) throw new HttpError(404, `${serviceId} is not configured`);
  let r;
  try {
    r = await callService(svc, subPath, opts);
  } catch (e) {
    throw new HttpError(502, `${svc.label} unreachable: ${e.message}`);
  }
  const text = await r.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  if (!r.ok) {
    const msg = Array.isArray(data) ? data.map((x) => x.errorMessage || x.message).join('; ') : data?.message || data?.error || `HTTP ${r.status}`;
    throw new HttpError(r.status >= 500 ? 502 : r.status, `${svc.label}: ${msg}`);
  }
  return data;
}
const callJson = (id, p) => request(id, p);

let ovUserCache = { at: 0, users: [] };

/** Settings → Users → "Pre-approve Overseerr users": pull Overseerr's user list into Bridgarr. */
async function syncSeerUsers() {
  const at = new Date().toISOString();
  try {
    const all = [];
    for (let skip = 0; skip < 10000; skip += 500) {
      const page = await request('overseerr', `/user?take=500&skip=${skip}`);
      all.push(...(page.results || []));
      if (!page.results?.length || all.length >= (page.pageInfo?.results ?? all.length)) break;
    }
    const r = users.syncSeer(all);
    store.data.seerSyncLast = { at, ...r, error: null };
    if (r.added || r.approved || r.removed) console.log(`[users] Overseerr sync: ${r.added} added, ${r.approved} approved, ${r.removed} removed`);
  } catch (e) {
    store.data.seerSyncLast = { ...(store.data.seerSyncLast || {}), at, error: e.message };
    console.warn(`[users] Overseerr sync failed: ${e.message}`);
  }
  store.save();
  return store.data.seerSyncLast;
}
async function overseerrUserId(user) {
  if (!cfg.services.overseerr || !user) return null;
  if (Date.now() - ovUserCache.at > 10 * 60 * 1000) {
    try {
      ovUserCache = { at: Date.now(), users: (await request('overseerr', '/user?take=1000')).results || [] };
    } catch {
      /* keep stale cache */
    }
  }
  const u = ovUserCache.users.find(
    (x) =>
      (user.plexId && String(x.plexId) === String(user.plexId)) ||
      (user.email && x.email && x.email.toLowerCase() === user.email.toLowerCase()),
  );
  return u?.id ?? null;
}

async function serviceStatus(s) {
  const started = Date.now();
  if (s.id === 'tautulli') {
    try {
      const info = await tautulliCall(s, 'get_tautulli_info');
      return { id: s.id, label: s.label, up: true, latencyMs: Date.now() - started, version: info?.tautulli_version || null };
    } catch (e) {
      return { id: s.id, label: s.label, up: false, latencyMs: Date.now() - started, error: e.message.replace(/^Tautulli: /, '') };
    }
  }
  try {
    const r = await fetch(`${s.url}${s.apiBase}${s.statusPath}`, {
      headers: { [s.keyHeader]: s.apiKey, Accept: 'application/json' },
      signal: AbortSignal.timeout(5000),
    });
    const latencyMs = Date.now() - started;
    if (!r.ok) return { id: s.id, label: s.label, up: false, latencyMs, error: `HTTP ${r.status}` };
    const j = await r.json().catch(() => ({}));
    return { id: s.id, label: s.label, up: true, latencyMs, version: j.version || j.data?.bazarr_version || j.data?.version || null };
  } catch (e) {
    return { id: s.id, label: s.label, up: false, error: e.name === 'TimeoutError' ? 'Timed out' : e.message };
  }
}
const allStatuses = () => Promise.all(Object.values(cfg.services).map(serviceStatus));

const content = createContentFilter((p) => request('overseerr', p));
const music = createMusic({ store, users, notifier, lidarr: (p, o) => request('lidarr', p, o) });
const invites = createInvites({ cfg, store, users, notifier });
const watch = createWatch({ cfg, request, content });
const monitor = createMonitor({ cfg, store, notifier, users, getStatus: allStatuses, callJson, request, content });

// ---------- who is calling ----------
// 1) a Bridgarr session cookie, 2) single sign-on header from a trusted reverse proxy,
// 3) a trusted home network. (2) and (3) are checked on every request and never set a cookie.
function resolveUser(req) {
  const fromSession = users.resolve(sessions.read(req));
  if (fromSession) return { user: fromSession, method: fromSession.method };
  const a = cfg.auth;
  const peer = req.socket.remoteAddress || '';
  if (a.trustedHeader && a.trustedProxies.length && inAny(peer, a.trustedProxies)) {
    const name = String(req.headers[a.trustedHeader] || '').trim();
    const email = a.trustedEmailHeader ? String(req.headers[a.trustedEmailHeader] || '').trim() : '';
    if (name || email) {
      const u = users.loginHeader({ username: name || email, email });
      if (u) return { user: u, method: 'sso' };
    }
  }
  if (a.trustedNetworks.length && a.trustedNetworkUser && inAny(clientIp(req, a.trustedProxies), a.trustedNetworks)) {
    const u = users.findByKey(a.trustedNetworkUser);
    if (u && users.isActive(u)) return { user: u, method: 'network' };
  }
  return { user: null };
}

// ---------- routes ----------
const r = createRouter();
const startSession = (req, res, u) => sessions.write(res, { uid: u.id, sv: u.sv || 0 }, { secure: isHttps(req, cfg) });

// The Plex PIN is bound to the browser that asked for it, so a sign-in link someone else
// completes can't be redeemed from a different browser (stops "log in for me" phishing).
const PIN_COOKIE = 'bridge_pin';
const pinSig = (id) => crypto.createHmac('sha256', cfg.sessionSecret).update(`pin:${id}`).digest('base64url');
function pinFromCookie(req) {
  const c = (req.headers.cookie || '').split(/;\s*/).find((x) => x.startsWith(`${PIN_COOKIE}=`));
  if (!c) return null;
  const [id, sig] = decodeURIComponent(c.slice(PIN_COOKIE.length + 1)).split('.');
  const want = pinSig(id);
  return sig && sig.length === want.length && crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(want)) ? id : null;
}

// auth
r.get('/api/auth/methods', () => ({ plex: true, local: Boolean(cfg.auth.localAdminPassword), needsSetup: setup.needsSetup(), version: VERSION, repo: REPO }), { auth: 'none' });
r.get('/api/auth/me', ({ user, method }) => ({ ...users.selfView(user, method), setupPending: user.role === 'admin' && setup.setupPending() }));
r.post('/api/auth/plex/pin', async ({ req, res }) => {
  let pin;
  try {
    pin = await createPin(cfg);
  } catch (e) {
    throw new HttpError(502, `Could not reach plex.tv: ${e.message}`);
  }
  const attrs = ['Path=/api/auth/plex', 'HttpOnly', 'SameSite=Lax', 'Max-Age=600'];
  if (isHttps(req, cfg)) attrs.push('Secure');
  res.setHeader('Set-Cookie', `${PIN_COOKIE}=${encodeURIComponent(`${pin.id}.${pinSig(pin.id)}`)}; ${attrs.join('; ')}`);
  return pin;
}, { auth: 'none' });
r.post('/api/auth/plex/check', async ({ req, body, res }) => {
  if (setup.needsSetup()) throw new HttpError(409, "Bridgarr isn't set up yet. Reload the page to start setup.");
  if (String(body?.id ?? '') === '' || pinFromCookie(req) !== String(body.id)) throw new HttpError(400, 'This sign-in was started in another browser. Click “Sign in with Plex” again.');
  let plexUser;
  try {
    const token = await pinToken(cfg, body.id);
    if (!token) return { pending: true };
    // "Anyone with access to my server" also works once Plex is connected under Settings → Invites.
    plexUser = await plexUserFor(cfg, token, cfg.plex.serverId || store.data.plexServer?.machineId);
  } catch (e) {
    throw new HttpError(502, e.message);
  }
  // With "Pre-approve Overseerr users" on, someone just added to Overseerr shouldn't wait for the hourly sync.
  const known = users.findForPlex(plexUser);
  if (store.data.settings.seerSync && cfg.services.overseerr && (!known || known.role === 'pending')) {
    const last = Date.parse(store.data.seerSyncLast?.at || 0);
    if (!(Date.now() - last < 60 * 1000)) await syncSeerUsers();
  }
  const u = users.loginPlex(plexUser);
  startSession(req, res, u);
  return { user: users.view(u) };
}, { auth: 'none' });
r.post('/api/auth/local', async ({ req, body, res }) => {
  const key = clientIp(req, cfg.auth.trustedProxies);
  if (loginLimiter.blocked(key)) {
    res.setHeader('Retry-After', String(loginLimiter.retryAfterSec(key)));
    throw new HttpError(429, `Too many wrong passwords. Try again in ${Math.ceil(loginLimiter.retryAfterSec(key) / 60)} minutes.`);
  }
  const expected = cfg.auth.localAdminPassword;
  const a = crypto.createHash('sha256').update(String(body?.password || '')).digest();
  const b = crypto.createHash('sha256').update(expected).digest();
  if (!expected || !crypto.timingSafeEqual(a, b)) {
    loginLimiter.fail(key);
    await new Promise((x) => setTimeout(x, 1000));
    throw new HttpError(401, 'Wrong password');
  }
  loginLimiter.reset(key);
  const u = users.loginLocal();
  startSession(req, res, u);
  return { user: users.view(u) };
}, { auth: 'none' });
r.post('/api/auth/logout', ({ res }) => {
  sessions.write(res, null);
  return { ok: true };
}, { auth: 'none' });
r.post('/api/auth/logout-everywhere', ({ user, res }) => {
  users.revokeSelf(user);
  sessions.write(res, null);
  return { ok: true };
});

// ---------- first-run setup ----------
const setupLimiter = createLimiter({ max: 10, windowMs: 15 * 60 * 1000 });
const SETUP_COOKIE = 'bridge_setup';
function setupGuard(req, res, body) {
  const key = clientIp(req, cfg.auth.trustedProxies);
  if (setupLimiter.blocked(key)) {
    res.setHeader('Retry-After', String(setupLimiter.retryAfterSec(key)));
    throw new HttpError(429, 'Too many wrong codes. Wait 15 minutes and try again.');
  }
  try {
    setup.checkCode(body?.code);
  } catch (e) {
    if (e.status === 401) setupLimiter.fail(key);
    throw e;
  }
}
const setupSig = (id) => crypto.createHmac('sha256', cfg.sessionSecret).update(`setup:${id}`).digest('base64url');
r.post('/api/setup/verify', ({ req, res, body }) => (setupGuard(req, res, body), { ok: true }), { auth: 'none' });
r.post('/api/setup/plex/pin', async ({ req, res, body }) => {
  setupGuard(req, res, body);
  let pin;
  try {
    pin = await createPin(cfg);
  } catch (e) {
    throw new HttpError(502, `Could not reach plex.tv: ${e.message}`);
  }
  const attrs = ['Path=/api/setup', 'HttpOnly', 'SameSite=Lax', 'Max-Age=900'];
  if (isHttps(req, cfg)) attrs.push('Secure');
  res.setHeader('Set-Cookie', `${SETUP_COOKIE}=${encodeURIComponent(`${pin.id}.${setupSig(pin.id)}`)}; ${attrs.join('; ')}`);
  return pin;
}, { auth: 'none' });
r.post('/api/setup/plex/check', async ({ req, res, body }) => {
  setupGuard(req, res, body);
  const c = (req.headers.cookie || '').split(/;\s*/).find((x) => x.startsWith(`${SETUP_COOKIE}=`));
  const [pid, sig] = c ? decodeURIComponent(c.slice(SETUP_COOKIE.length + 1)).split('.') : [];
  const want = pid ? setupSig(pid) : '';
  if (!pid || pid !== String(body?.id ?? '') || !sig || sig.length !== want.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(want)))
    throw new HttpError(400, 'This sign-in was started in another browser. Start again.');
  let token;
  let plexUser;
  try {
    token = await pinToken(cfg, pid);
    if (!token) return { pending: true };
    plexUser = await plexUserFor(cfg, token, null);
  } catch (e) {
    throw new HttpError(502, e.message);
  }
  const u = setup.claim(plexUser);
  startSession(req, res, u);
  res.setHeader('Set-Cookie', [].concat(res.getHeader('Set-Cookie') || [], `${SETUP_COOKIE}=; Path=/api/setup; Max-Age=0`));
  const plexServer = await invites.adoptToken(u, token, plexUser);
  return { user: users.view(u), plexServer };
}, { auth: 'none' });
r.post('/api/setup/finish', () => setup.finish(), { auth: 'admin' });

// app connections (admin)
r.get('/api/apps', () => ({ apps: setup.apps() }), { auth: 'admin' });
r.put('/api/apps/:id', ({ params, body }) => setup.save(params.id, body || {}), { auth: 'admin' });
r.delete('/api/apps/:id', ({ params }) => setup.remove(params.id), { auth: 'admin' });
r.post('/api/apps/:id/test', ({ params, body }) => setup.test(params.id, body || {}), { auth: 'admin' });

// the signed-in user's own settings
r.put('/api/me/prefs', ({ user, body }) => users.setPrefs(user, body || {}));
r.post('/api/me/hidden', ({ user, body }) => users.hide(user, body || {}));
r.delete('/api/me/hidden/:type/:id', ({ user, params }) => users.unhide(user, params.type, params.id));
r.post('/api/me/follows', ({ user, body }) => users.follow(user, body || {}));
r.delete('/api/me/follows/:id', ({ user, params }) => users.unfollow(user, params.id));

// services
r.get('/api/services', ({ user }) =>
  Object.values(cfg.services).map((s) => ({ id: s.id, label: s.label, publicUrl: user.role === 'admin' ? s.publicUrl : undefined })),
);
r.get('/api/status', () => allStatuses());

// users (admin)
r.get('/api/users', () => ({ users: users.all(), settings: { newUserRole: store.data.settings.newUserRole, seerSync: !!store.data.settings.seerSync }, seerSync: store.data.seerSyncLast || null, seerConnected: !!cfg.services.overseerr, limits: LIMITS, plexConnected: invites.isConnected() }), { auth: 'admin' });
r.put('/api/users/seer-sync', async ({ body }) => {
  const on = body?.enabled === true;
  if (on && !cfg.services.overseerr) throw new HttpError(400, 'Connect Overseerr first (Settings → Apps).');
  store.data.settings.seerSync = on;
  store.save();
  return on ? syncSeerUsers() : { enabled: false };
}, { auth: 'admin' });
r.post('/api/users/seer-sync', () => {
  if (!store.data.settings.seerSync) throw new HttpError(400, 'Turn on “Pre-approve Overseerr users” first.');
  return syncSeerUsers();
}, { auth: 'admin' });
r.post('/api/users', ({ body }) => users.invite(body || {}), { auth: 'admin' });
r.put('/api/users/settings', ({ body }) => {
  if (!['user', 'pending'].includes(body?.newUserRole)) throw new HttpError(400, 'newUserRole must be user or pending');
  store.data.settings.newUserRole = body.newUserRole;
  store.save();
  return { newUserRole: body.newUserRole };
}, { auth: 'admin' });
r.patch('/api/users/:id', ({ params, body, user }) => users.update(params.id, body || {}, user), { auth: 'admin' });
r.post('/api/users/:id/revoke', ({ params, user }) => users.revoke(params.id, user), { auth: 'admin' });
r.put('/api/users/:id/access', ({ params, body }) => invites.setAccess(params.id, body?.until || null), { auth: 'admin' });
r.delete('/api/users/:id', ({ params, user, url }) => invites.removeUser(params.id, user, url.searchParams.get('plex') === '1'), { auth: 'admin' });

// invite links (admin)
r.get('/api/invites', () => invites.adminView(), { auth: 'admin' });
r.post('/api/invites/plex/connect', ({ user }) => invites.connectStart(user), { auth: 'admin' });
r.post('/api/invites/plex/check', ({ user }) => invites.connectCheck(user), { auth: 'admin' });
r.post('/api/invites/plex/server', ({ user, body }) => invites.connectChoose(user, String(body?.machineId || '')), { auth: 'admin' });
r.delete('/api/invites/plex', () => invites.disconnect(), { auth: 'admin' });
r.post('/api/invites/sweep', async () => (await invites.sweep(), { ok: true }), { auth: 'admin' });
r.put('/api/invites/settings', ({ body }) => invites.saveSettings(body || {}), { auth: 'admin' });
r.post('/api/invites', ({ user, body }) => invites.createLink(user, body || {}), { auth: 'admin' });
r.patch('/api/invites/:id', ({ params, body }) => invites.setLinkDisabled(params.id, !!body?.disabled), { auth: 'admin' });
r.delete('/api/invites/:id', ({ params }) => (invites.deleteLink(params.id), { ok: true }), { auth: 'admin' });

// joining with an invite link (no account yet)
const JOIN_COOKIE = 'bridge_join';
const joinSig = (pinId, code) => crypto.createHmac('sha256', cfg.sessionSecret).update(`join:${pinId}:${code}`).digest('base64url');
function joinPinFromCookie(req, code) {
  const c = (req.headers.cookie || '').split(/;\s*/).find((x) => x.startsWith(`${JOIN_COOKIE}=`));
  if (!c) return null;
  const [id, cc, sig] = decodeURIComponent(c.slice(JOIN_COOKIE.length + 1)).split('.');
  if (cc !== code) return null;
  const want = joinSig(id, code);
  return sig && sig.length === want.length && crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(want)) ? id : null;
}
function joinGuard(req, res, params) {
  const key = clientIp(req, cfg.auth.trustedProxies);
  if (joinLimiter.blocked(key)) {
    res.setHeader('Retry-After', String(joinLimiter.retryAfterSec(key)));
    throw new HttpError(429, 'Too many tries. Wait a few minutes and open the link again.');
  }
  const code = String(params.code || '').toUpperCase();
  try {
    if (!/^[A-Z0-9]{6,16}$/.test(code)) throw new HttpError(404, "This invite link isn't valid. Check you copied all of it, or ask for a new one.");
    invites.publicInfo(code);
  } catch (e) {
    if (e.status === 404) joinLimiter.fail(key);
    throw e;
  }
  return code;
}
r.get('/api/join/:code', ({ req, res, params }) => invites.publicInfo(joinGuard(req, res, params)), { auth: 'none' });
r.post('/api/join/:code/pin', async ({ req, res, params }) => {
  const code = joinGuard(req, res, params);
  let pin;
  try {
    pin = await createPin(cfg);
  } catch (e) {
    throw new HttpError(502, `Could not reach plex.tv: ${e.message}`);
  }
  const attrs = ['Path=/api/join', 'HttpOnly', 'SameSite=Lax', 'Max-Age=900'];
  if (isHttps(req, cfg)) attrs.push('Secure');
  res.setHeader('Set-Cookie', `${JOIN_COOKIE}=${encodeURIComponent(`${pin.id}.${code}.${joinSig(pin.id, code)}`)}; ${attrs.join('; ')}`);
  return pin;
}, { auth: 'none' });
r.post('/api/join/:code/check', async ({ req, res, params, body }) => {
  const code = joinGuard(req, res, params);
  if (String(body?.id ?? '') === '' || joinPinFromCookie(req, code) !== String(body.id)) throw new HttpError(400, 'This sign-in was started in another browser. Open the invite link again.');
  let token;
  let plexUser;
  try {
    token = await pinToken(cfg, body.id);
    if (!token) return { pending: true };
    plexUser = await plexUserFor(cfg, token, store.data.plexServer?.machineId || cfg.plex.serverId);
  } catch (e) {
    throw new HttpError(502, e.message);
  }
  const u = await invites.redeem(code, plexUser, token);
  startSession(req, res, u);
  res.setHeader('Set-Cookie', [].concat(res.getHeader('Set-Cookie') || [], `${JOIN_COOKIE}=; Path=/api/join; Max-Age=0`));
  return { user: users.view(u) };
}, { auth: 'none' });

// welcome walkthrough
r.get('/api/welcome', ({ user }) => invites.welcome(user));
r.post('/api/me/welcome-done', ({ user }) => (users.finishWelcome(user), { ok: true }));

// requests: 4K availability, quota, decline reasons
let ovSettingsCache = { at: 0, movie4k: false, tv4k: false };
r.get('/api/requests/options', async ({ user }) => {
  if (!cfg.services.overseerr) return { movie4k: false, tv4k: false, quota: null };
  if (Date.now() - ovSettingsCache.at > 5 * 60 * 1000) {
    const [rad, son] = await Promise.all([request('overseerr', '/settings/radarr').catch(() => []), request('overseerr', '/settings/sonarr').catch(() => [])]);
    ovSettingsCache = { at: Date.now(), movie4k: rad.some((s) => s.is4k), tv4k: son.some((s) => s.is4k) };
  }
  const ovId = await overseerrUserId(user);
  const quota = ovId != null ? await request('overseerr', `/user/${ovId}/quota`).catch(() => null) : null;
  return { movie4k: ovSettingsCache.movie4k, tv4k: ovSettingsCache.tv4k, quota, linked: ovId != null };
});
r.get('/api/requests/notes', async ({ user }) => {
  const notes = store.data.requestNotes || {};
  if (user.role === 'admin') return notes;
  // Users only see reasons for their own requests.
  const ovId = await overseerrUserId(user);
  return Object.fromEntries(Object.entries(notes).filter(([, n]) => ovId != null && n.requesterOvId === ovId));
});
r.post('/api/requests/:id/decline', async ({ params, body, user }) => {
  const reason = String(body?.reason || '').trim().slice(0, 500);
  if (!/^\d+$/.test(params.id)) throw new HttpError(400, 'Invalid request id');
  if (reason) {
    const existing = await request('overseerr', `/request/${params.id}`).catch(() => null);
    store.data.requestNotes ||= {};
    store.data.requestNotes[params.id] = { reason, by: user.username, at: new Date().toISOString(), requesterOvId: existing?.requestedBy?.id ?? null };
    store.save();
  }
  return request('overseerr', `/request/${encodeURIComponent(params.id)}/decline`, { method: 'POST' });
}, { auth: 'admin' });

// edit a pending request (admin) — the same options Overseerr's own edit dialog has
async function arrServers(kind) {
  const list = await request('overseerr', `/service/${kind}`).catch(() => []);
  return Promise.all(
    (Array.isArray(list) ? list : []).map(async (s) => {
      const d = await request('overseerr', `/service/${kind}/${s.id}`).catch(() => null);
      return {
        id: s.id,
        name: s.name || `${kind === 'sonarr' ? 'Sonarr' : 'Radarr'} ${s.id}`,
        is4k: !!s.is4k,
        isDefault: !!s.isDefault,
        activeProfileId: s.activeProfileId ?? null,
        activeDirectory: s.activeDirectory ?? null,
        activeLanguageProfileId: s.activeLanguageProfileId ?? null,
        profiles: (d?.profiles || []).map((p) => ({ id: p.id, name: p.name })),
        rootFolders: (d?.rootFolders || []).map((f) => ({ path: f.path, freeSpace: f.freeSpace ?? null })),
        languageProfiles: (d?.languageProfiles || []).map((p) => ({ id: p.id, name: p.name })),
      };
    }),
  );
}
const requestIdOk = (id) => {
  if (!/^\d+$/.test(id)) throw new HttpError(400, 'Invalid request id');
};
r.get('/api/requests/:id/edit', async ({ params }) => {
  requestIdOk(params.id);
  const cur = await request('overseerr', `/request/${params.id}`);
  const type = cur.type === 'tv' ? 'tv' : 'movie';
  const [servers, users, tv] = await Promise.all([
    arrServers(type === 'tv' ? 'sonarr' : 'radarr'),
    request('overseerr', '/user?take=1000').then((x) => x.results || []).catch(() => []),
    type === 'tv' ? request('overseerr', `/tv/${cur.media?.tmdbId}`).catch(() => null) : null,
  ]);
  return {
    request: {
      id: cur.id,
      type,
      status: cur.status,
      is4k: !!cur.is4k,
      seasons: (cur.seasons || []).map((x) => x.seasonNumber),
      serverId: cur.serverId ?? null,
      profileId: cur.profileId ?? null,
      rootFolder: cur.rootFolder ?? null,
      languageProfileId: cur.languageProfileId ?? null,
      userId: cur.requestedBy?.id ?? null,
    },
    servers,
    users: users.map((u) => ({ id: u.id, name: u.displayName || u.plexUsername || u.username || u.email || `User ${u.id}` })),
    seasons: tv ? (tv.seasons || []).filter((x) => x.seasonNumber > 0).map((x) => ({ seasonNumber: x.seasonNumber, name: x.name })) : [],
  };
}, { auth: 'admin' });
r.post('/api/requests/:id/edit', async ({ params, body = {} }) => {
  requestIdOk(params.id);
  const cur = await request('overseerr', `/request/${params.id}`);
  if (cur.status !== 1) throw new HttpError(400, 'Only pending requests can be edited. Overseerr locks a request once it has been approved or declined.');
  const type = cur.type === 'tv' ? 'tv' : 'movie';
  const num = (v) => (v === undefined || v === null || v === '' ? undefined : Number(v));
  const want4k = typeof body.is4k === 'boolean' ? body.is4k : !!cur.is4k;
  const switching = want4k !== !!cur.is4k;
  // When moving between 4K and standard, the old server/profile/folder belong to the other setup, so only use what was picked.
  const keep = (v, old) => (v !== undefined ? v : switching ? undefined : old ?? undefined);
  const next = {
    mediaType: type,
    serverId: keep(num(body.serverId), cur.serverId),
    profileId: keep(num(body.profileId), cur.profileId),
    rootFolder: keep(body.rootFolder ? String(body.rootFolder) : undefined, cur.rootFolder),
    tags: Array.isArray(cur.tags) ? cur.tags.map((t) => (typeof t === 'object' ? t.id : t)) : undefined,
    userId: num(body.userId) ?? cur.requestedBy?.id,
  };
  if (type === 'tv') {
    next.languageProfileId = keep(num(body.languageProfileId), cur.languageProfileId);
    const seasons = Array.isArray(body.seasons)
      ? [...new Set(body.seasons.map(Number))].filter((n) => Number.isInteger(n) && n > 0).sort((a, b) => a - b)
      : (cur.seasons || []).map((x) => x.seasonNumber);
    if (!seasons.length) throw new HttpError(400, 'Pick at least one season. To drop the whole request, delete it instead.');
    next.seasons = seasons;
  }
  if (!switching) return { request: await request('overseerr', `/request/${params.id}`, { method: 'PUT', body: next }), replaced: false };
  // Overseerr can't flip 4K on an existing request: make the new one first, then remove the old one.
  const created = await request('overseerr', '/request', { method: 'POST', body: { ...next, mediaId: cur.media?.tmdbId, tvdbId: cur.media?.tvdbId ?? undefined, is4k: want4k } });
  try {
    await request('overseerr', `/request/${params.id}`, { method: 'DELETE' });
  } catch (e) {
    throw new HttpError(502, `Made the new ${want4k ? '4K' : 'standard'} request, but couldn't remove the old one (${e.message}). Delete the old one by hand.`);
  }
  return { request: created, replaced: true };
}, { auth: 'admin' });

// watch history (Tautulli)
r.get('/api/watch/title/:type/:id', ({ user, params }) => (watch.enabled() ? watch.title(user, params.type, params.id) : { enabled: false }));
r.get('/api/watch/library', ({ user }) => (watch.enabled() ? watch.library(user) : { movies: {}, shows: {} }));
r.post('/api/watch/requests', ({ user, body }) => (watch.enabled() ? watch.requests(user, body?.items) : {}));
r.get('/api/watch/stats', ({ user, url }) => watch.stats(user, url.searchParams.get('days')));
r.get('/api/watch/health', () => (watch.enabled() ? watch.health() : { enabled: false }), { auth: 'admin' });
r.get('/api/watch/cleanup', ({ url }) => watch.cleanup(url.searchParams.get('type'), url.searchParams.get('months')), { auth: 'admin' });

// music requests (Lidarr)
r.get('/api/music/search', ({ url }) => music.search(url.searchParams.get('term')));
r.get('/api/music/requests', ({ user }) => music.list(user));
r.post('/api/music/requests', ({ user, body }) => music.request(user, body || {}));
r.post('/api/music/requests/:id/approve', ({ params, user, body }) => music.approve(params.id, user, body || {}), { auth: 'admin' });
r.post('/api/music/requests/:id/decline', ({ params, user, body }) => music.decline(params.id, user, body?.reason), { auth: 'admin' });
r.delete('/api/music/requests/:id', ({ params, user }) => (music.remove(params.id, user), { ok: true }));

// in-app alerts (the bell)
r.get('/api/alerts', ({ user }) => notifier.alertsFor(user));
r.post('/api/alerts/read', ({ user }) => notifier.markRead(user));

// backup everything (admin)
r.post('/api/backup', async ({ res }) => {
  const { zip } = await buildBackup({ cfg, configFile: cfg.configFile });
  const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
  res.writeHead(200, {
    'Content-Type': 'application/zip',
    'Content-Length': zip.length,
    'Content-Disposition': `attachment; filename="bridgarr-backup-${stamp}.zip"`,
  });
  res.end(zip);
  return undefined;
}, { auth: 'admin', raw: true });

// ---------- about + update check ----------
// Asks GitHub for the newest release at most twice a day (only once the project is published,
// and only if the admin leaves "check for updates" on). Nothing else is sent.
const newer = (a, b) => {
  const pa = String(a).replace(/^v/, '').split(/[.-]/).map(Number);
  const pb = String(b).replace(/^v/, '').split(/[.-]/).map(Number);
  for (let i = 0; i < 3; i++) if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0);
  return false;
};
let latest = { checkedAt: null, version: null, url: null, error: null };
async function checkForUpdate() {
  if (!REPO || store.data.settings.updateCheck === false) return latest;
  const slug = REPO.replace(/^https:\/\/github\.com\//, '');
  try {
    const r = await fetch(`https://api.github.com/repos/${slug}/releases/latest`, { headers: { Accept: 'application/vnd.github+json', 'User-Agent': `Bridgarr/${VERSION}` }, signal: AbortSignal.timeout(10000) });
    if (r.status === 404) latest = { checkedAt: new Date().toISOString(), version: null, url: null, error: null };
    else if (!r.ok) throw new Error(`GitHub answered ${r.status}`);
    else {
      const j = await r.json();
      latest = { checkedAt: new Date().toISOString(), version: String(j.tag_name || '').replace(/^v/, ''), url: j.html_url, error: null };
      if (latest.version && newer(latest.version, VERSION) && store.data.settings.updateNotified !== latest.version) {
        store.data.settings.updateNotified = latest.version;
        store.save();
        notifier.dispatch({ type: 'update.available', title: `Bridgarr ${latest.version} is available`, body: `You're on ${VERSION}. See what's new and how to update.`, link: '/settings?tab=more', source: 'Bridgarr' }).catch(() => {});
      }
    }
  } catch (e) {
    latest = { ...latest, checkedAt: new Date().toISOString(), error: e.message };
  }
  return latest;
}
const aboutView = () => ({
  version: VERSION,
  repo: REPO,
  updateCheck: store.data.settings.updateCheck !== false,
  latest,
  updateAvailable: !!(latest.version && newer(latest.version, VERSION)),
  dataVersion: store.data.version,
  node: process.version,
});
r.get('/api/about', () => aboutView(), { auth: 'admin' });
r.post('/api/about/check', async () => (await checkForUpdate(), aboutView()), { auth: 'admin' });
r.put('/api/about/settings', ({ body }) => {
  store.data.settings.updateCheck = body?.updateCheck !== false;
  store.save();
  return aboutView();
}, { auth: 'admin' });

r.get('/api/logs', () => ({ lines: recentLogs() }), { auth: 'admin' });
r.get('/api/security/check', ({ req }) => securityReport(req, cfg, { inviteBaseUrl: store.data.settings.inviteBaseUrl || '' }), { auth: 'admin' });

// restore (admin): the browser unpacks the backup zip and sends the data file (and config.json if chosen)
r.post('/api/restore', ({ body }) => {
  const data = body?.data;
  if (!data || typeof data !== 'object' || !Array.isArray(data.users) || typeof data.settings !== 'object')
    throw new HttpError(400, "That isn't a Bridgarr data file. Pick the backup zip Bridgarr made, or a bridge-data.json.");
  let configText = null;
  if (typeof body.config === 'string') {
    try {
      const c = JSON.parse(body.config);
      if (!c || typeof c !== 'object' || Array.isArray(c)) throw new Error();
    } catch {
      throw new HttpError(400, "The config.json in that backup isn't valid JSON, so nothing was restored.");
    }
    configText = body.config;
  }
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const kept = `${cfg.dataFile}.before-restore-${stamp}`;
  fs.copyFileSync(cfg.dataFile, kept);
  store.replace(data); // throws (and changes nothing) for data from a newer Bridgarr
  applyServices(cfg, store.data.services);
  monitor.reschedule();
  let configNote = '';
  if (configText) {
    try {
      if (fs.existsSync(cfg.configFile)) fs.copyFileSync(cfg.configFile, `${cfg.configFile}.before-restore-${stamp}`);
      fs.writeFileSync(cfg.configFile, configText, { mode: 0o600 });
      configNote = 'config.json was restored too. Restart Bridgarr to use it.';
    } catch (e) {
      configNote = `Couldn't write config.json (${e.code || e.message}). Copy it out of the backup yourself, then restart Bridgarr.`;
    }
  }
  console.log(`[restore] data restored (${store.data.users.length} accounts); previous data kept as ${path.basename(kept)}`);
  return { ok: true, accounts: store.data.users.length, kept: path.basename(kept), configNote };
}, { auth: 'admin', limit: 25 * 1024 * 1024 });

// notifications: catalog + personal
r.get('/api/notify/meta', () => ({ events: EVENTS, channelTypes: CHANNEL_TYPES, personalEvents: [...PERSONAL_EVENTS] }));
r.get('/api/notify/me', ({ user }) => ({ channels: notifier.listChannels(user.id), prefs: notifier.getPrefs(user) }));
r.put('/api/notify/me/prefs', ({ user, body }) => notifier.setPrefs(user, body || {}));
r.post('/api/notify/me/channels', ({ user, body }) => notifier.saveChannel({ ...body, id: undefined }, user.id));
r.put('/api/notify/me/channels/:id', ({ user, body, params }) => notifier.saveChannel({ ...body, id: params.id }, user.id));
r.delete('/api/notify/me/channels/:id', ({ user, params }) => (notifier.deleteChannel(params.id, user.id), { ok: true }));
r.post('/api/notify/me/channels/:id/test', ({ user, params }) => notifier.test(params.id, user.id, user.username));

// notifications: admin
const notifySettings = () => {
  const s = store.data.settings;
  return {
    appriseUrl: s.appriseUrl,
    publicBaseUrl: s.publicBaseUrl,
    diskLowGb: s.diskLowGb,
    pollSeconds: s.pollSeconds,
    webhookToken: s.webhookToken,
    stallEnabled: !!s.stallEnabled,
    stallMinutes: s.stallMinutes,
    stallAction: s.stallAction,
  };
};
r.get('/api/notify/admin', () => ({ channels: notifier.listChannels(null), rules: notifier.listRules(), settings: notifySettings(), hookSources: HOOK_SOURCES, configured: Object.keys(cfg.services) }), { auth: 'admin' });
r.post('/api/notify/channels', ({ body }) => notifier.saveChannel({ ...body, id: undefined }, null), { auth: 'admin' });
r.put('/api/notify/channels/:id', ({ body, params }) => notifier.saveChannel({ ...body, id: params.id }, null), { auth: 'admin' });
r.delete('/api/notify/channels/:id', ({ params }) => (notifier.deleteChannel(params.id, null), { ok: true }), { auth: 'admin' });
r.post('/api/notify/channels/:id/test', ({ params, user }) => notifier.test(params.id, null, user.username), { auth: 'admin' });
r.post('/api/notify/rules', ({ body }) => notifier.saveRule({ ...body, id: undefined }), { auth: 'admin' });
r.put('/api/notify/rules/:id', ({ body, params }) => notifier.saveRule({ ...body, id: params.id }), { auth: 'admin' });
r.delete('/api/notify/rules/:id', ({ params }) => (notifier.deleteRule(params.id), { ok: true }), { auth: 'admin' });
r.put('/api/notify/settings', ({ body = {} }) => {
  const s = store.data.settings;
  const url = (v) => {
    v = String(v || '').trim().replace(/\/+$/, '');
    if (v && !/^https?:\/\//i.test(v)) throw new HttpError(400, `“${v}” must start with http:// or https://`);
    return v;
  };
  if ('appriseUrl' in body) s.appriseUrl = url(body.appriseUrl);
  if ('publicBaseUrl' in body) s.publicBaseUrl = url(body.publicBaseUrl);
  if ('diskLowGb' in body) s.diskLowGb = Math.max(0, Number(body.diskLowGb) || 0);
  if ('pollSeconds' in body) s.pollSeconds = Math.max(30, Number(body.pollSeconds) || 60);
  if ('stallEnabled' in body) s.stallEnabled = !!body.stallEnabled;
  if ('stallMinutes' in body) s.stallMinutes = Math.max(10, Number(body.stallMinutes) || 60);
  if ('stallAction' in body) s.stallAction = body.stallAction === 'notify' ? 'notify' : 'swap';
  store.save();
  monitor.reschedule();
  return notifySettings();
}, { auth: 'admin' });
r.post('/api/notify/settings/rotate-token', () => {
  store.data.settings.webhookToken = crypto.randomBytes(24).toString('base64url');
  store.save();
  return notifySettings();
}, { auth: 'admin' });
r.get('/api/notify/log', () => notifier.log(), { auth: 'admin' });
r.post('/api/notify/monitor/run', async () => (await monitor.tick(), { ok: true }), { auth: 'admin' });

// incoming webhooks from the apps: /api/hooks/<source>/<token>
r.post('/api/hooks/:source/:token', ({ params, body }) => {
  const expected = Buffer.from(store.data.settings.webhookToken);
  const given = Buffer.from(params.token);
  if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) throw new HttpError(401, 'Bad token');
  if (!HOOK_SOURCES.includes(params.source)) throw new HttpError(404, 'Unknown source');
  const events = parseHook(params.source, body, { users, notes: store.data.requestNotes || {} });
  for (const e of events) notifier.dispatch(e).catch((err) => console.error('[notify]', err.message));
  return { ok: true, events: events.map((e) => e.type) };
}, { auth: 'none' });

// ---------- proxy: /api/svc/<service>/<path under that service's API base> ----------
async function proxy(req, res, url, user, service, subPath) {
  if (service === 'tautulli') return sendJson(res, 404, { error: 'Tautulli is used through Bridgarr’s own pages' });
  const svc = cfg.services[service];
  if (!svc) return sendJson(res, 404, { error: `${service} is not configured` });
  const method = req.method.toUpperCase();
  const isAdmin = user.role === 'admin';
  if (!isAdmin && !isAllowedForUser(svc.id, method, subPath)) return sendJson(res, 403, { error: 'Admins only' });

  const qs = new URLSearchParams(url.search);
  let body = method === 'GET' || method === 'HEAD' ? undefined : await readBody(req);
  const headers = {};
  const limit = !isAdmin && user.contentLimit ? user.contentLimit : null;

  if (svc.id === 'overseerr') {
    const ovId = await overseerrUserId(user);
    const empty = { pageInfo: { pages: 0, results: 0, page: 1 }, results: [] };
    // Non-admins only see their own requests and reports.
    if (!isAdmin && method === 'GET' && (subPath === '/request' || subPath === '/issue')) {
      if (ovId == null) return sendJson(res, 200, empty);
      qs.set('requestedBy', String(ovId));
    }
    // Act as the signed-in person for reports and comments, so Overseerr records who wrote them.
    if (method === 'POST' && (subPath === '/issue' || /^\/issue\/\d+\/comment$/.test(subPath))) {
      if (ovId != null) headers['X-API-User'] = String(ovId);
      else if (!isAdmin) return sendJson(res, 403, { error: 'Your Plex account has no Overseerr user yet. Ask an admin to import it in Overseerr.' });
    }
    if (!isAdmin && (/^\/issue\/\d+$/.test(subPath) || /^\/issue\/\d+\/comment$/.test(subPath))) {
      const issueId = subPath.split('/')[2];
      const issue = await request('overseerr', `/issue/${issueId}`);
      if (issue?.createdBy?.id !== ovId) return sendJson(res, 403, { error: 'That report belongs to someone else' });
      if (method === 'GET') return sendJson(res, 200, issue);
    }
    // Attribute new requests to the signed-in Plex user instead of the API key owner.
    if (method === 'POST' && subPath === '/request') {
      body = { ...(body || {}) };
      delete body.userId;
      // Bridgarr calls Overseerr as admin, so Overseerr would accept "advanced" options (server, quality
      // profile, root folder, tags) from anyone. Regular users only get the basic fields.
      if (!isAdmin) body = Object.fromEntries(Object.entries(body).filter(([k]) => ['mediaType', 'mediaId', 'tvdbId', 'seasons', 'is4k'].includes(k)));
      if (limit) await content.checkRequest(body, limit);
      if (ovId != null) body.userId = ovId;
      else if (!isAdmin) return sendJson(res, 403, { error: 'Your Plex account has no Overseerr user yet. Ask an admin to import it in Overseerr.' });
    }
  }

  let upstream;
  try {
    const query = [...qs.keys()].length ? `?${qs.toString()}` : '';
    upstream = await callService(svc, subPath, { method, body, query, headers });
  } catch (e) {
    return sendJson(res, 502, { error: `${svc.label} unreachable: ${e.message}` });
  }
  let buf = Buffer.from(await upstream.arrayBuffer());
  const ct = upstream.headers.get('content-type') || '';

  if (limit && method === 'GET' && upstream.ok && ct.includes('json')) {
    const filtered = await content.apply(svc.id, subPath, JSON.parse(buf.toString('utf8')), limit);
    return sendJson(res, 200, filtered);
  }
  const out = { 'Content-Length': buf.length };
  if (ct) out['Content-Type'] = ct;
  res.writeHead(upstream.status, out);
  return res.end(buf);
}

// ---------- TMDB image proxy ----------
// Browsers load artwork from Bridgarr instead of TMDB: keeps your users' IPs off TMDB, caches
// the images, and lets the page read their colors (the "ambient" tint needs same-origin pixels).
const IMG_RE = /^\/api\/img\/t\/p\/(w\d{2,4}|h\d{2,4}|original)\/([A-Za-z0-9_-]{1,80}\.(?:jpg|jpeg|png|webp))$/;
const imgCache = new Map(); // key -> { buf, type, at }
let imgCacheBytes = 0;
const IMG_CACHE_MAX = 150 * 1024 * 1024;
async function serveImage(req, res, m) {
  const key = `${m[1]}/${m[2]}`;
  let hit = imgCache.get(key);
  if (hit) {
    imgCache.delete(key); // refresh LRU position
    imgCache.set(key, hit);
  } else {
    let r;
    try {
      r = await fetch(`https://image.tmdb.org/t/p/${key}`, { signal: AbortSignal.timeout(15000) });
    } catch (e) {
      return sendJson(res, 502, { error: 'Could not reach TMDB images' });
    }
    const type = r.headers.get('content-type') || '';
    if (!r.ok || !/^image\/(jpeg|png|webp)$/.test(type)) return sendJson(res, r.status === 404 ? 404 : 502, { error: 'Image unavailable' });
    hit = { buf: Buffer.from(await r.arrayBuffer()), type };
    imgCache.set(key, hit);
    imgCacheBytes += hit.buf.length;
    for (const [k, v] of imgCache) {
      if (imgCacheBytes <= IMG_CACHE_MAX) break;
      imgCache.delete(k);
      imgCacheBytes -= v.buf.length;
    }
  }
  res.writeHead(200, { 'Content-Type': hit.type, 'Content-Length': hit.buf.length, 'Cache-Control': 'private, max-age=604800, immutable' });
  return res.end(hit.buf);
}

// ---------- server ----------
async function handleApi(req, res, url) {
  const method = req.method.toUpperCase();
  res.setHeader('Cache-Control', 'no-store');
  // Cross-site request forgery: state-changing calls must come from Bridgarr's own pages.
  // (Webhooks from the apps don't send an Origin header, so they pass.)
  if (!['GET', 'HEAD', 'OPTIONS'].includes(method) && !sameOriginWrite(req, cfg))
    return sendJson(res, 403, { error: 'Cross-site request blocked' });
  const { user, method: authMethod } = resolveUser(req);

  const im = method === 'GET' && url.pathname.match(IMG_RE);
  if (im) {
    if (!user) return sendJson(res, 401, { error: 'Not signed in' });
    res.removeHeader('Cache-Control');
    return serveImage(req, res, im);
  }
  if (url.pathname.startsWith('/api/img/')) return sendJson(res, 404, { error: 'Not found' });

  const pm = url.pathname.match(/^\/api\/svc\/([a-z]+)(\/.*)$/);
  if (pm) {
    if (!user) return sendJson(res, 401, { error: 'Not signed in' });
    return proxy(req, res, url, user, pm[1], pm[2]);
  }

  const route = r.match(method, url.pathname);
  if (!route) return sendJson(res, 404, { error: 'Not found' });
  if (route.auth !== 'none' && !user) return sendJson(res, 401, { error: 'Not signed in' });
  if (route.auth === 'admin' && user.role !== 'admin') return sendJson(res, 403, { error: 'Admins only' });

  const body = method === 'GET' ? undefined : await readBody(req, route.limit);
  const result = await route.handler({ req, res, url, params: route.params, user, method: authMethod, body });
  if (res.headersSent) return undefined;
  return sendJson(res, 200, result ?? { ok: true });
}

const server = http.createServer(async (req, res) => {
  for (const [k, v] of Object.entries(HEADERS)) res.setHeader(k, v);
  if (!hostAllowed(req, cfg)) {
    res.writeHead(421, { 'Content-Type': 'text/plain' });
    return res.end('Unknown host. Add it to allowedHosts in config.json.');
  }
  let url;
  try {
    url = new URL(req.url, 'http://localhost');
  } catch {
    return sendJson(res, 400, { error: 'Bad request' });
  }
  try {
    if (url.pathname.startsWith('/api/')) return await handleApi(req, res, url);
    if (req.method !== 'GET' && req.method !== 'HEAD') return sendJson(res, 405, { error: 'Method not allowed' });
    return staticHandler(req, res);
  } catch (e) {
    const internal = !e.status || (e.status >= 500 && !(e instanceof HttpError));
    if (internal) console.error('[bridgarr]', e);
    // Don't leak internal error details; HttpErrors carry messages written for the user.
    if (!res.headersSent) sendJson(res, e.status || 500, { error: internal ? 'Something went wrong on the server. Check the Bridgarr logs.' : e.message });
    else res.end();
  }
});

server.listen(cfg.port, () => {
  console.log(`[bridgarr] ${VERSION} listening on :${cfg.port}`);
  setup.announce();
  setTimeout(() => checkForUpdate().catch(() => {}), 60 * 1000).unref();
  setInterval(() => checkForUpdate().catch(() => {}), 12 * 3600 * 1000).unref();
  const seerTick = () => store.data.settings.seerSync && cfg.services.overseerr && syncSeerUsers();
  setTimeout(seerTick, 15 * 1000).unref();
  setInterval(seerTick, 3600 * 1000).unref();
  monitor.start();
  invites.start();
});
