// User accounts: who can sign in, their role, and session revocation.
//
// Roles: admin | user | pending (signed in once, waiting for approval) | disabled.
// The session cookie only holds { uid, sv }. Role is read from the store on every request,
// so role changes take effect immediately, and bumping `sv` signs a user out everywhere.
export const ROLES = ['admin', 'user', 'pending', 'disabled'];
const ACTIVE = new Set(['admin', 'user']);
const norm = (s) => (s || '').trim().toLowerCase();

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function createUsers(cfg, store) {
  const list = () => store.data.users;
  const byId = (id) => list().find((u) => u.id === id);

  const isConfigAdmin = (u) =>
    u.id === 'local' ||
    u.owner === true || [u.username, u.email, u.inviteKey].filter(Boolean).map(norm).some((k) => cfg.auth.admins.includes(k));

  function view(u) {
    return {
      id: u.id,
      username: u.username,
      email: u.email,
      thumb: u.thumb,
      role: u.role,
      isAdmin: u.role === 'admin',
      method: u.method,
      configAdmin: isConfigAdmin(u),
      owner: u.owner === true,
      invited: !u.plexId && u.method !== 'local',
      fromSeer: !!u.fromSeer,
      createdAt: u.createdAt,
      lastSeen: u.lastSeen,
      contentLimit: u.contentLimit || null,
      accessExpiresAt: u.accessExpiresAt || null,
      accessExpired: !!u.accessExpired,
      viaInvite: !!u.inviteId,
      plexShared: !!u.plexShare?.viaBridge,
      plexInvitePending: !!u.plexInvitePending,
    };
  }

  /** Everything the signed-in user's own browser needs about them. */
  function selfView(u, method) {
    return {
      ...view(u),
      method: method || u.method,
      prefs: u.prefs || {},
      welcomePending: !!u.welcomePending,
      hidden: u.hidden || [],
      follows: (u.follows || []).map(({ personId, name, profilePath }) => ({ personId, name, profilePath })),
    };
  }

  const findByKey = (key) => {
    key = norm(key);
    if (!key) return null;
    return list().find((u) => [u.username, u.email, u.inviteKey].filter(Boolean).map(norm).includes(key)) || null;
  };

  /** Single sign-on: the reverse proxy vouches for this username/email. No cookie is issued. */
  function loginHeader({ username, email }) {
    let u = findByKey(email) || findByKey(username);
    const configAdmin = [username, email].filter(Boolean).map(norm).some((k) => cfg.auth.admins.includes(k));
    if (!u) {
      u = { id: store.newId(), username, email, method: 'sso', sv: 0, createdAt: new Date().toISOString(), role: configAdmin ? 'admin' : store.data.settings.newUserRole, notify: { events: [], channelIds: [] } };
      list().push(u);
      store.save();
    } else if (!u.plexId && u.method === 'invite') {
      Object.assign(u, { username: username || u.username, email: email || u.email, method: 'sso' });
      store.save();
    }
    if (configAdmin && u.role !== 'admin') {
      u.role = 'admin';
      store.save();
    }
    return ACTIVE.has(u.role) ? u : null;
  }

  function findForPlex(p) {
    const keys = [p.username, p.email].filter(Boolean).map(norm);
    return (
      list().find((u) => u.plexId && String(u.plexId) === String(p.plexId)) ||
      // Pre-approved from Overseerr: matched by Plex account id.
      list().find((u) => !u.plexId && u.seerPlexId && String(u.seerPlexId) === String(p.plexId)) ||
      // Invites are matched by Plex username or email the first time that person signs in.
      list().find((u) => !u.plexId && u.method !== 'local' && keys.includes(norm(u.inviteKey)))
    );
  }

  function loginPlex(p) {
    const now = new Date().toISOString();
    let u = findForPlex(p);
    const configAdmin = [p.username, p.email].filter(Boolean).map(norm).some((k) => cfg.auth.admins.includes(k));

    if (!u) {
      const listed = [p.username, p.email].filter(Boolean).map(norm).some((k) => cfg.auth.users.includes(k));
      const allowed = configAdmin || listed || (cfg.auth.allowServerUsers && p.hasServerAccess);
      if (!allowed) throw new HttpError(403, `${p.username} isn't allowed to use Bridgarr`);
      u = { id: store.newId(), createdAt: now, sv: 0, role: configAdmin ? 'admin' : store.data.settings.newUserRole, notify: { events: [], channelIds: [] } };
      list().push(u);
    }
    Object.assign(u, {
      plexId: p.plexId,
      username: p.username,
      email: p.email,
      thumb: p.thumb,
      method: 'plex',
      lastSeen: now,
    });
    if (configAdmin) u.role = 'admin'; // config admins can never be locked out
    store.save();
    if (u.role === 'pending') throw new HttpError(403, 'Your account is waiting for an admin to approve it.');
    if (u.role === 'disabled' && u.accessExpired) throw new HttpError(403, 'Your access has ended. Ask the person who invited you for a new invite link.');
    if (u.role === 'disabled') throw new HttpError(403, 'Your access to Bridgarr has been disabled.');
    return u;
  }

  /** Someone redeemed an invite link: create their account, or update the one they had. */
  function upsertFromInvite(p, existing, extra) {
    const now = new Date().toISOString();
    const configAdmin = [p.username, p.email].filter(Boolean).map(norm).some((k) => cfg.auth.admins.includes(k));
    let u = existing;
    if (!u) {
      u = { id: store.newId(), createdAt: now, sv: 0, notify: { events: [], channelIds: [] } };
      list().push(u);
    }
    const wasAdmin = u.role === 'admin' || configAdmin;
    Object.assign(u, { plexId: p.plexId, username: p.username, email: p.email, thumb: p.thumb, method: 'plex', lastSeen: now });
    delete u.inviteKey;
    u.role = wasAdmin ? 'admin' : 'user'; // an invite link counts as approval
    u.inviteId = extra.inviteId;
    u.welcomePending = extra.welcomePending;
    u.plexInvitePending = extra.plexInvitePending;
    if (!wasAdmin) {
      u.contentLimit = extra.contentLimit || null;
      u.accessExpiresAt = extra.accessExpiresAt;
      u.accessExpired = false;
      u.plexRemovePending = false;
      u.expiryWarned = false;
      if (extra.plexShare) u.plexShare = extra.plexShare;
    }
    store.save();
    return u;
  }

  /** First-run setup: the person with the setup code becomes the owner (can't be demoted from the UI). */
  function createOwner(p) {
    const now = new Date().toISOString();
    let u = findForPlex(p);
    if (!u) {
      u = { id: store.newId(), createdAt: now, sv: 0, notify: { events: [], channelIds: [] } };
      list().push(u);
    }
    Object.assign(u, { plexId: p.plexId, username: p.username, email: p.email, thumb: p.thumb, method: 'plex', lastSeen: now, role: 'admin', owner: true });
    store.save();
    return u;
  }

  function finishWelcome(u) {
    u.welcomePending = false;
    store.save();
  }

  function assertRemovable(id, actor) {
    guardEditable(byId(id), actor);
  }

  function loginLocal() {
    let u = byId('local');
    if (!u) {
      u = { id: 'local', username: 'admin (local)', role: 'admin', method: 'local', sv: 0, createdAt: new Date().toISOString(), notify: { events: [], channelIds: [] } };
      list().push(u);
    }
    u.role = 'admin';
    u.lastSeen = new Date().toISOString();
    store.save();
    return u;
  }

  /** Turns a cookie payload into a live user, or null if the session is no longer valid. */
  function resolve(session) {
    if (!session?.uid) return null;
    const u = byId(session.uid);
    if (!u || !ACTIVE.has(u.role) || (u.sv || 0) !== session.sv) return null;
    // Record activity at most every 5 minutes to avoid constant writes.
    if (!u.lastSeen || Date.now() - Date.parse(u.lastSeen) > 5 * 60 * 1000) {
      u.lastSeen = new Date().toISOString();
      store.save();
    }
    return u;
  }

  function guardEditable(target, actor) {
    if (!target) throw new HttpError(404, 'User not found');
    if (target.owner) throw new HttpError(400, "The owner can't be changed or deleted.");
    if (isConfigAdmin(target)) throw new HttpError(400, 'This admin is defined in config.json; change it there.');
    if (target.id === actor.id) throw new HttpError(400, "You can't change your own account here.");
  }

  function update(id, patch, actor) {
    const u = byId(id);
    if (!u) throw new HttpError(404, 'User not found');
    if ('role' in patch) {
      if (!ROLES.includes(patch.role)) throw new HttpError(400, 'Invalid role');
      guardEditable(u, actor);
      if (u.accessExpired && ACTIVE.has(patch.role)) throw new HttpError(400, 'Their timed access ended. Use “Change end date” to give them more time.');
      u.role = patch.role;
      if (!ACTIVE.has(patch.role)) u.sv = (u.sv || 0) + 1;
    }
    if ('contentLimit' in patch) {
      const l = patch.contentLimit == null || patch.contentLimit === '' ? null : Number(patch.contentLimit);
      if (l != null && ![1, 2, 3, 4].includes(l)) throw new HttpError(400, 'Invalid content limit');
      if (l != null && u.role === 'admin') throw new HttpError(400, "Admins can't have a content limit");
      u.contentLimit = l;
    }
    store.save();
    return view(u);
  }

  function setPrefs(u, prefs) {
    const allowedViews = ['posters', 'rows', 'overview'];
    u.prefs = { ...(u.prefs || {}) };
    if (prefs.libraryView && allowedViews.includes(prefs.libraryView)) u.prefs.libraryView = prefs.libraryView;
    if (typeof prefs.libraryStats === 'boolean') u.prefs.libraryStats = prefs.libraryStats;
    if (['system', 'dark', 'light'].includes(prefs.theme)) u.prefs.theme = prefs.theme;
    if (typeof prefs.autoplayTrailers === 'boolean') u.prefs.autoplayTrailers = prefs.autoplayTrailers;
    if (['blue', 'violet', 'rose', 'amber', 'emerald', 'cyan'].includes(prefs.accent)) u.prefs.accent = prefs.accent;
    store.save();
    return u.prefs;
  }

  function hide(u, { mediaType, tmdbId, title }) {
    if (!['movie', 'tv'].includes(mediaType) || !Number(tmdbId)) throw new HttpError(400, 'Invalid title');
    if ((u.hidden || []).length >= 500) throw new HttpError(400, 'You can hide up to 500 titles');
    u.hidden = (u.hidden || []).filter((h) => !(h.mediaType === mediaType && h.tmdbId === Number(tmdbId)));
    u.hidden.push({ mediaType, tmdbId: Number(tmdbId), title: String(title || '').slice(0, 200) });
    store.save();
    return u.hidden;
  }
  function unhide(u, mediaType, tmdbId) {
    u.hidden = (u.hidden || []).filter((h) => !(h.mediaType === mediaType && h.tmdbId === Number(tmdbId)));
    store.save();
    return u.hidden;
  }
  function follow(u, { personId, name, profilePath }) {
    if (!Number(personId)) throw new HttpError(400, 'Invalid person');
    if ((u.follows || []).length >= 200) throw new HttpError(400, 'You can follow up to 200 people');
    u.follows = (u.follows || []).filter((f) => f.personId !== Number(personId));
    u.follows.push({ personId: Number(personId), name: String(name || '').slice(0, 120), profilePath: profilePath || null, since: new Date().toISOString() });
    store.save();
    return selfView(u).follows;
  }
  function unfollow(u, personId) {
    u.follows = (u.follows || []).filter((f) => f.personId !== Number(personId));
    store.save();
    return selfView(u).follows;
  }

  function revoke(id, actor) {
    const u = byId(id);
    if (!u) throw new HttpError(404, 'User not found');
    if (u.id === actor.id) throw new HttpError(400, 'Use “Sign out everywhere” on your account page instead.');
    u.sv = (u.sv || 0) + 1;
    store.save();
    return view(u);
  }

  function revokeSelf(u) {
    u.sv = (u.sv || 0) + 1;
    store.save();
  }

  function remove(id, actor) {
    const u = byId(id);
    guardEditable(u, actor);
    store.data.users = list().filter((x) => x.id !== id);
    store.data.channels = store.data.channels.filter((c) => c.ownerId !== id);
    store.save();
  }

  function invite({ key, role = 'user' }) {
    key = norm(key);
    if (!key) throw new HttpError(400, 'Enter a Plex username or email');
    if (!['admin', 'user'].includes(role)) throw new HttpError(400, 'Invalid role');
    const exists = list().some((u) => [u.username, u.email, u.inviteKey].map(norm).includes(key));
    if (exists) throw new HttpError(409, 'That person already has an account or invite');
    const u = { id: store.newId(), inviteKey: key, username: key, role, sv: 0, method: 'invite', createdAt: new Date().toISOString(), notify: { events: [], channelIds: [] } };
    list().push(u);
    store.save();
    return view(u);
  }

  /**
   * Pre-approve everyone with an Overseerr account. New people get an account that lets them in
   * the first time they sign in with Plex; anyone waiting for approval is approved. Admins and
   * disabled accounts are never changed, and nobody is made an admin. Pre-approvals for people
   * who left Overseerr before ever signing in are removed.
   */
  function syncSeer(seerUsers) {
    const now = new Date().toISOString();
    const seen = new Set();
    let added = 0;
    let approved = 0;
    for (const su of seerUsers || []) {
      const plexId = su.plexId != null && su.plexId !== '' ? String(su.plexId) : null;
      const email = norm(su.email);
      const name = (su.plexUsername || su.username || su.displayName || '').trim();
      if (!plexId && !email) continue;
      seen.add(String(su.id));
      const existing =
        (plexId && list().find((u) => String(u.plexId || u.seerPlexId || '') === plexId)) || findByKey(email) || findByKey(name);
      if (existing) {
        if (existing.role === 'pending' && !existing.accessExpired) {
          existing.role = 'user';
          existing.approvedBySeer = true;
          approved++;
        }
        continue;
      }
      list().push({
        id: store.newId(),
        createdAt: now,
        sv: 0,
        method: 'invite',
        role: 'user',
        fromSeer: true,
        seerId: su.id,
        seerPlexId: plexId,
        inviteKey: email || norm(name),
        username: name || email,
        email: email || undefined,
        thumb: typeof su.avatar === 'string' && /^https:\/\//.test(su.avatar) ? su.avatar : undefined,
        notify: { events: [], channelIds: [] },
      });
      added++;
    }
    const before = list().length;
    store.data.users = list().filter((u) => !(u.fromSeer && !u.plexId && u.method === 'invite' && !seen.has(String(u.seerId))));
    const removed = before - list().length;
    store.save();
    return { added, approved, removed, total: seen.size };
  }

  /** Match an Overseerr requester (from a webhook) to a Bridgarr user. */
  function matchRequester({ email, username }) {
    const e = norm(email);
    const n = norm(username);
    return list().find((u) => (e && norm(u.email) === e) || (n && norm(u.username) === n)) || null;
  }

  return { createOwner, upsertFromInvite, finishWelcome, assertRemovable, byId, view, selfView, findByKey, loginHeader, setPrefs, hide, unhide, follow, unfollow, all: () => list().map(view), list, loginPlex, loginLocal, resolve, update, revoke, revokeSelf, remove, invite, syncSeer, findForPlex, matchRequester, isActive: (u) => ACTIVE.has(u?.role) };
}
