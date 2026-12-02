// Invite links (the Wizarr idea): one link adds someone to your Plex server with the libraries
// you picked, creates their Bridgarr account, and shows them a short welcome walkthrough.
// Optional timed access removes their Plex share and Bridgarr access when it runs out.
import crypto from 'node:crypto';
import * as plexApi from './plex.js';
import { HttpError } from './users.js';

const DAY = 24 * 3600 * 1000;
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no 0/O, 1/I/L
const norm = (s) => (s || '').trim().toLowerCase();

// Plex filters by content rating. Levels match Bridgarr's content limits; "Adults" adds no Plex filter.
const PLEX_RATINGS = {
  1: { movies: ['G'], tv: ['TV-Y', 'TV-Y7', 'TV-G'] },
  2: { movies: ['G', 'PG'], tv: ['TV-Y', 'TV-Y7', 'TV-G', 'TV-PG'] },
  3: { movies: ['G', 'PG', 'PG-13'], tv: ['TV-Y', 'TV-Y7', 'TV-G', 'TV-PG', 'TV-14'] },
};
export function plexFilters(level) {
  const r = PLEX_RATINGS[level];
  if (!r) return { filterMovies: '', filterTelevision: '' };
  return { filterMovies: `contentRating=${r.movies.join('%2C')}`, filterTelevision: `contentRating=${r.tv.join('%2C')}` };
}

function newCode() {
  const bytes = crypto.randomBytes(10);
  return [...bytes].map((b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join('');
}

export function createInvites({ cfg, store, users, notifier, plex = plexApi }) {
  const d = store.data;
  d.invites ||= [];
  d.settings.welcomeEnabled ??= true;
  d.settings.houseRules ??= '';

  // ---------- Plex server connection ----------
  // The owner's token comes from "Connect Plex" in Settings (saved in the data file, never sent
  // to browsers) or from plex.token + plex.serverId in config.json.
  const conn = () => {
    const s = d.plexServer;
    if (s?.token && s?.machineId) return s;
    if (cfg.plex.token && cfg.plex.serverId) return { token: cfg.plex.token, machineId: cfg.plex.serverId, name: cfg.plex.serverName || 'Plex', fromConfig: true };
    return null;
  };
  const connView = () => {
    const c = conn();
    return c ? { name: c.name, machineId: c.machineId, owner: c.ownerName || null, fromConfig: !!c.fromConfig, connectedAt: c.connectedAt || null } : null;
  };
  const requireConn = () => {
    const c = conn();
    if (!c) throw new HttpError(400, 'Connect your Plex server first (Settings → Invites).');
    return c;
  };

  let libCache = { at: 0, key: '', data: null };
  async function libraries(force = false) {
    const c = requireConn();
    if (!force && libCache.data && libCache.key === c.machineId && Date.now() - libCache.at < 5 * 60 * 1000) return libCache.data;
    let data;
    try {
      data = await plex.serverLibraries(cfg, c.token, c.machineId);
    } catch (e) {
      throw new HttpError(502, `Couldn't load your Plex libraries: ${e.message}`);
    }
    libCache = { at: Date.now(), key: c.machineId, data };
    if (data.name && d.plexServer && d.plexServer.machineId === c.machineId && d.plexServer.name !== data.name) {
      d.plexServer.name = data.name;
      store.save();
    }
    return data;
  }

  // Admin "Connect Plex": a PIN sign-in whose token is kept server-side.
  const adminPins = new Map(); // adminUserId -> { pinId, token?, servers?, owner? , at }
  async function connectStart(admin) {
    let pin;
    try {
      pin = await plex.createPin(cfg);
    } catch (e) {
      throw new HttpError(502, `Could not reach plex.tv: ${e.message}`);
    }
    adminPins.set(admin.id, { pinId: String(pin.id), at: Date.now() });
    return { authUrl: pin.authUrl };
  }
  function saveConnection(p, server) {
    d.plexServer = { token: p.token, machineId: server.id, name: server.name, ownerId: p.owner.plexId, ownerName: p.owner.username, connectedAt: new Date().toISOString() };
    libCache = { at: 0, key: '', data: null };
    store.save();
  }
  async function connectCheck(admin) {
    const p = adminPins.get(admin.id);
    if (!p || Date.now() - p.at > 10 * 60 * 1000) throw new HttpError(400, 'Start again with “Connect Plex”.');
    if (!p.token) {
      let token;
      try {
        token = await plex.pinToken(cfg, p.pinId);
      } catch (e) {
        throw new HttpError(502, e.message);
      }
      if (!token) return { pending: true };
      try {
        p.owner = await plex.plexUserFor(cfg, token, null);
        p.servers = await plex.ownedServers(cfg, token);
      } catch (e) {
        throw new HttpError(502, `plex.tv: ${e.message}`);
      }
      p.token = token;
    }
    if (!p.servers.length) {
      adminPins.delete(admin.id);
      throw new HttpError(400, `${p.owner.username} doesn't own a Plex server. Sign in with the account that owns your server.`);
    }
    if (p.servers.length === 1) {
      saveConnection(p, p.servers[0]);
      adminPins.delete(admin.id);
      return { connected: connView() };
    }
    return { servers: p.servers };
  }
  /** Setup: reuse the owner's sign-in so they don't have to connect Plex separately. Never throws. */
  async function adoptToken(admin, token, owner) {
    if (conn()) return { connected: connView() };
    let servers = [];
    try {
      servers = await plex.ownedServers(cfg, token);
    } catch (e) {
      return { connected: null, servers: [], error: e.message };
    }
    const p = { token, owner, servers, at: Date.now() };
    if (servers.length === 1) {
      saveConnection(p, servers[0]);
      return { connected: connView() };
    }
    if (servers.length > 1) adminPins.set(admin.id, p);
    return { connected: null, servers };
  }

  function connectChoose(admin, machineId) {
    const p = adminPins.get(admin.id);
    const server = p?.token && p.servers?.find((s) => s.id === machineId);
    if (!server) throw new HttpError(400, 'Start again with “Connect Plex”.');
    saveConnection(p, server);
    adminPins.delete(admin.id);
    return { connected: connView() };
  }
  function disconnect() {
    d.plexServer = null;
    libCache = { at: 0, key: '', data: null };
    store.save();
    return { connected: connView() };
  }

  // ---------- invite links ----------
  const status = (inv, now = Date.now()) => {
    if (inv.disabled) return 'disabled';
    if (inv.expiresAt && Date.parse(inv.expiresAt) <= now) return 'expired';
    if (inv.maxUses && inv.uses >= inv.maxUses) return 'used';
    return 'active';
  };
  const linkView = (inv) => ({
    id: inv.id,
    code: inv.code,
    label: inv.label,
    createdAt: inv.createdAt,
    createdBy: inv.createdBy,
    expiresAt: inv.expiresAt,
    maxUses: inv.maxUses,
    uses: inv.uses,
    usedBy: inv.usedBy,
    libraries: inv.libraries,
    allowSync: inv.allowSync,
    allowLiveTv: inv.allowLiveTv,
    contentLimit: inv.contentLimit,
    accessDays: inv.accessDays,
    status: status(inv),
  });

  const posInt = (v, max, what) => {
    if (v === null || v === undefined || v === '' || v === 0 || v === '0') return null;
    const n = Number(v);
    if (!Number.isInteger(n) || n < 1 || n > max) throw new HttpError(400, `${what} must be a whole number from 1 to ${max}`);
    return n;
  };

  async function createLink(admin, body = {}) {
    requireConn();
    const lib = await libraries();
    const valid = new Set(lib.libraries.map((l) => l.id));
    const chosen = Array.isArray(body.libraries) ? [...new Set(body.libraries.map(Number))] : [];
    if (chosen.some((id) => !valid.has(id))) throw new HttpError(400, 'One of those libraries no longer exists on your server. Reload and try again.');
    const contentLimit = body.contentLimit == null || body.contentLimit === '' ? null : Number(body.contentLimit);
    if (contentLimit != null && ![1, 2, 3, 4].includes(contentLimit)) throw new HttpError(400, 'Invalid content limit');
    if (d.invites.length >= 500) throw new HttpError(400, 'Delete some old invite links first (limit 500).');
    const expiresInDays = posInt(body.expiresInDays, 365, 'Link expiry');
    const inv = {
      id: store.newId(),
      code: newCode(),
      label: String(body.label || '').trim().slice(0, 80),
      createdAt: new Date().toISOString(),
      createdBy: admin.username,
      expiresAt: expiresInDays ? new Date(Date.now() + expiresInDays * DAY).toISOString() : null,
      maxUses: posInt(body.maxUses, 1000, 'Number of uses'),
      uses: 0,
      usedBy: [],
      libraries: chosen, // empty = every library
      allowSync: !!body.allowSync,
      allowLiveTv: !!body.allowLiveTv,
      contentLimit,
      accessDays: posInt(body.accessDays, 3650, 'Access length'),
    };
    d.invites.unshift(inv);
    store.save();
    return linkView(inv);
  }

  function deleteLink(id) {
    const before = d.invites.length;
    d.invites = d.invites.filter((i) => i.id !== id);
    if (d.invites.length === before) throw new HttpError(404, 'Invite link not found');
    store.save();
  }

  function setLinkDisabled(id, disabled) {
    const inv = d.invites.find((i) => i.id === id);
    if (!inv) throw new HttpError(404, 'Invite link not found');
    inv.disabled = !!disabled;
    store.save();
    return linkView(inv);
  }

  function saveSettings(body = {}) {
    if ('welcomeEnabled' in body) d.settings.welcomeEnabled = !!body.welcomeEnabled;
    if ('houseRules' in body) d.settings.houseRules = String(body.houseRules || '').slice(0, 4000);
    if ('inviteBaseUrl' in body) {
      const v = String(body.inviteBaseUrl || '').trim().replace(/\/+$/, '');
      if (v && !/^https?:\/\/[^\s/]+(\/[^\s]*)?$/i.test(v)) throw new HttpError(400, 'The address must start with http:// or https://');
      d.settings.inviteBaseUrl = v;
    }
    store.save();
    return settingsView();
  }

  const settingsView = () => ({ welcomeEnabled: d.settings.welcomeEnabled, houseRules: d.settings.houseRules, inviteBaseUrl: d.settings.inviteBaseUrl || '' });

  async function adminView() {
    let lib = null;
    let libError = null;
    if (conn()) {
      try {
        lib = await libraries();
      } catch (e) {
        libError = e.message;
      }
    }
    return {
      connected: connView(),
      libraries: lib?.libraries || [],
      libError,
      links: d.invites.map(linkView),
      settings: settingsView(),
    };
  }

  // ---------- the public join flow ----------
  const findActive = (code) => {
    const inv = d.invites.find((i) => i.code === String(code || '').toUpperCase());
    if (!inv) throw new HttpError(404, "This invite link isn't valid. Check you copied all of it, or ask for a new one.");
    const s = status(inv);
    if (s === 'expired') throw new HttpError(410, 'This invite link has expired. Ask for a new one.');
    if (s === 'used') throw new HttpError(410, 'This invite link has already been used. Ask for a new one.');
    if (s === 'disabled') throw new HttpError(410, 'This invite link was turned off. Ask for a new one.');
    return inv;
  };

  function publicInfo(code) {
    const inv = findActive(code);
    const c = conn();
    if (!c) throw new HttpError(503, "Invites aren't set up on this server yet. Let the person who sent the link know.");
    return { serverName: c.name || 'Plex', accessDays: inv.accessDays, expiresAt: inv.expiresAt };
  }

  /** Called once the person has signed in to Plex. Shares the server, then creates their account. */
  async function redeem(code, plexUser, userToken) {
    const inv = findActive(code);
    const c = requireConn();
    const existing =
      users.list().find((u) => u.plexId && String(u.plexId) === String(plexUser.plexId)) ||
      users.list().find((u) => !u.plexId && u.method !== 'local' && [plexUser.username, plexUser.email].filter(Boolean).map(norm).includes(norm(u.inviteKey)));
    if (existing?.role === 'disabled' && !existing.accessExpired) throw new HttpError(403, 'Your access to Bridgarr has been turned off. Ask the person who invited you.');
    // Timed access means something: the link that gave it can't be reused to start the clock again.
    if (existing?.accessExpired && existing.inviteId === inv.id) throw new HttpError(403, 'Your access from this invite has ended. Ask the person who invited you for a new link.');
    const isOwner = c.ownerId && String(c.ownerId) === String(plexUser.plexId);
    const repeat = !!existing && inv.usedBy.some((x) => x.userId === existing.id);

    // Reserve a use before any await, so two people can't both take the last one.
    if (!repeat) inv.uses += 1;
    store.save();
    let accepted = true;
    try {
      if (!plexUser.hasServerAccess && !isOwner) {
        try {
          await plex.shareServer(cfg, c.token, c.machineId, {
            invitee: plexUser.email || plexUser.username,
            sectionIds: inv.libraries,
            allowSync: inv.allowSync,
            allowChannels: inv.allowLiveTv,
            ...plexFilters(inv.contentLimit),
          });
        } catch (e) {
          // Someone who's already a friend with a pending share: carry on and accept it.
          if (!/already/i.test(e.message)) throw new HttpError(502, `Plex wouldn't add you to the server: ${e.message}`);
        }
        try {
          accepted = await plex.acceptShare(cfg, userToken, { id: c.ownerId, username: c.ownerName, machineId: c.machineId });
        } catch (e) {
          console.warn('[invites] could not auto-accept the Plex invite:', e.message);
          accepted = false;
        }
      }
    } catch (e) {
      if (!repeat) inv.uses -= 1;
      store.save();
      throw e;
    }

    const now = new Date();
    const u = users.upsertFromInvite(plexUser, existing, {
      inviteId: inv.id,
      contentLimit: inv.contentLimit,
      accessExpiresAt: inv.accessDays ? new Date(now.getTime() + inv.accessDays * DAY).toISOString() : null,
      plexShare: isOwner ? null : { libraries: inv.libraries, allowSync: inv.allowSync, allowLiveTv: inv.allowLiveTv, contentLimit: inv.contentLimit, viaBridge: !plexUser.hasServerAccess },
      welcomePending: !!d.settings.welcomeEnabled,
      plexInvitePending: !accepted,
    });
    if (!repeat) inv.usedBy.push({ userId: u.id, username: u.username, at: now.toISOString() });
    if (inv.usedBy.length > 200) inv.usedBy = inv.usedBy.slice(-200);
    store.save();
    notifier
      .dispatch({
        type: 'user.joined',
        title: `${u.username} joined with an invite`,
        body: [inv.label && `Link: ${inv.label}`, u.accessExpiresAt && `Access until ${u.accessExpiresAt.slice(0, 10)}`].filter(Boolean).join('\n'),
        image: u.thumb,
        link: '/settings?tab=users',
        source: 'Bridgarr',
      })
      .catch(() => {});
    return u;
  }

  // ---------- welcome walkthrough ----------
  async function welcome(u) {
    const c = conn();
    let libs = [];
    const chosen = u.plexShare?.libraries;
    if (c) {
      try {
        const all = (await libraries()).libraries;
        libs = (chosen?.length ? all.filter((l) => chosen.includes(l.id)) : all).map((l) => ({ title: l.title, type: l.type }));
      } catch {
        /* show the walkthrough without the library list */
      }
    }
    return {
      serverName: c?.name || 'Plex',
      libraries: libs,
      allLibraries: !chosen?.length,
      accessExpiresAt: u.accessExpiresAt || null,
      plexInvitePending: !!u.plexInvitePending,
      allowSync: !!u.plexShare?.allowSync,
      houseRules: d.settings.houseRules || '',
    };
  }

  // ---------- timed access ----------
  async function removePlexAccess(u) {
    const c = conn();
    if (!c || !u.plexId || !u.plexShare?.viaBridge) return true;
    try {
      await plex.removeShare(cfg, c.token, u.plexId);
      return true;
    } catch (e) {
      console.warn(`[invites] couldn't remove ${u.username}'s Plex access:`, e.message);
      return false;
    }
  }

  let sweeping = false;
  async function sweep() {
    if (sweeping) return;
    sweeping = true;
    try {
      const now = Date.now();
      for (const u of users.list()) {
        if (!u.accessExpiresAt || u.role === 'admin') continue;
        const ends = Date.parse(u.accessExpiresAt);
        if (u.accessExpired) {
          // Retry a Plex removal that failed last time.
          if (u.plexRemovePending && (await removePlexAccess(u))) {
            u.plexRemovePending = false;
            store.save();
          }
          continue;
        }
        if (ends <= now) {
          const removed = await removePlexAccess(u);
          u.accessExpired = true;
          u.plexRemovePending = !removed;
          u.role = 'disabled';
          u.sv = (u.sv || 0) + 1;
          store.save();
          await notifier.dispatch({
            type: 'user.expired',
            title: `${u.username}'s access ended`,
            body: removed ? 'Their Plex share and Bridgarr access were removed.' : "Bridgarr access was removed. Removing their Plex share failed; Bridgarr will keep trying.",
            level: removed ? 'info' : 'warning',
            link: '/settings?tab=users',
            source: 'Bridgarr',
          });
        } else if (ends - now <= 3 * DAY && !u.expiryWarned) {
          u.expiryWarned = true;
          store.save();
          await notifier.dispatch({
            type: 'access.expiring',
            title: 'Your access is ending soon',
            body: `Your access to ${conn()?.name || 'the server'} ends on ${new Date(ends).toDateString()}. Ask the person who invited you if you'd like more time.`,
            level: 'warning',
            userId: u.id,
            source: 'Bridgarr',
          });
        }
      }
    } finally {
      sweeping = false;
    }
  }

  /** Admin: change or remove someone's end date. Restores access if it had already ended. */
  async function setAccess(id, until) {
    const u = users.byId(id);
    if (!u) throw new HttpError(404, 'User not found');
    if (u.role === 'admin') throw new HttpError(400, "Admins don't have an end date");
    let when = null;
    if (until) {
      when = Date.parse(until);
      if (Number.isNaN(when)) throw new HttpError(400, 'Invalid date');
      if (when <= Date.now()) throw new HttpError(400, 'Pick a date in the future');
    }
    u.accessExpiresAt = when ? new Date(when).toISOString() : null;
    u.expiryWarned = false;
    let note = '';
    if (u.accessExpired) {
      u.accessExpired = false;
      u.role = 'user';
      if (u.plexRemovePending) {
        u.plexRemovePending = false; // the share was never removed, so nothing to restore
      } else if (u.plexShare?.viaBridge && conn()) {
        const c = conn();
        try {
          await plex.shareServer(cfg, c.token, c.machineId, {
            invitee: u.email || u.username,
            sectionIds: u.plexShare.libraries || [],
            allowSync: u.plexShare.allowSync,
            allowChannels: u.plexShare.allowLiveTv,
            ...plexFilters(u.plexShare.contentLimit),
          });
          u.plexInvitePending = true;
          note = 'Plex will email them an invite to accept.';
        } catch (e) {
          note = `Bridgarr access is back, but Plex wouldn't re-share the server: ${e.message}`;
        }
      }
    }
    store.save();
    return { user: users.view(u), note };
  }

  /** Admin deleting an account can also take away the Plex share Bridgarr created. */
  async function removeUser(id, actor, alsoPlex) {
    users.assertRemovable(id, actor);
    const u = users.byId(id);
    let plexRemoved = null;
    if (u && alsoPlex && u.plexId && conn()) {
      const c = conn();
      try {
        await plex.removeShare(cfg, c.token, u.plexId);
        plexRemoved = true;
      } catch (e) {
        throw new HttpError(502, `Couldn't remove their Plex access, so the account wasn't deleted: ${e.message}`);
      }
    }
    users.remove(id, actor);
    return { ok: true, plexRemoved };
  }

  let timer = null;
  return {
    adminView,
    libraries,
    connectStart,
    connectCheck,
    connectChoose,
    adoptToken,
    connView,
    disconnect,
    createLink,
    deleteLink,
    setLinkDisabled,
    saveSettings,
    publicInfo,
    redeem,
    welcome,
    sweep,
    setAccess,
    removeUser,
    isConnected: () => !!conn(),
    start() {
      setTimeout(() => sweep().catch((e) => console.error('[invites]', e.message)), 20 * 1000).unref?.();
      timer = setInterval(() => sweep().catch((e) => console.error('[invites]', e.message)), 10 * 60 * 1000);
      timer.unref?.();
    },
  };
}
