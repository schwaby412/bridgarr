// Plex PIN-based sign-in (the same flow Overseerr and Tautulli use).
const PLEX = 'https://plex.tv/api/v2';

function headers(cfg, token) {
  const h = {
    Accept: 'application/json',
    'X-Plex-Product': 'Bridgarr',
    'X-Plex-Client-Identifier': cfg.plex.clientId,
  };
  if (token) h['X-Plex-Token'] = token;
  return h;
}

async function plexFetch(cfg, path, { method = 'GET', token } = {}) {
  const res = await fetch(`${PLEX}${path}`, {
    method,
    headers: headers(cfg, token),
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) throw new Error(`plex.tv ${path} -> ${res.status}`);
  return res.json();
}

export async function createPin(cfg) {
  const pin = await plexFetch(cfg, '/pins?strong=true', { method: 'POST' });
  const params = new URLSearchParams({
    clientID: cfg.plex.clientId,
    code: pin.code,
    'context[device][product]': 'Bridgarr',
  });
  return { id: pin.id, authUrl: `https://app.plex.tv/auth#?${params.toString()}` };
}

/** Returns null while the user hasn't finished, otherwise the Plex user + whether they have server access. */
export async function checkPin(cfg, id) {
  const token = await pinToken(cfg, id);
  return token ? plexUserFor(cfg, token, cfg.plex.serverId) : null;
}

/** The Plex token once the person has approved the PIN, else null. */
export async function pinToken(cfg, id) {
  const pin = await plexFetch(cfg, `/pins/${encodeURIComponent(id)}`);
  return pin.authToken || null;
}

/** Who owns this token, and whether they can already reach the given server. */
export async function plexUserFor(cfg, token, serverId) {
  const user = await plexFetch(cfg, '/user', { token });

  let hasServerAccess = false;
  if (serverId) {
    try {
      const resources = await plexFetch(cfg, '/resources?includeHttps=1', { token });
      hasServerAccess = resources.some((r) => r.clientIdentifier === serverId);
    } catch {
      /* treat as no access */
    }
  }
  return {
    plexId: user.id,
    username: user.username || user.title,
    email: user.email,
    thumb: user.thumb,
    hasServerAccess,
  };
}

// ---------- server owner calls (invite links) ----------
// These use the server owner's Plex token. Endpoints match what Plex Web and Wizarr use.
const TV = 'https://plex.tv';
const CLIENTS = 'https://clients.plex.tv';

/** Pulls a readable message out of a plex.tv error body (JSON or XML). */
function plexError(text) {
  if (!text) return '';
  try {
    const j = JSON.parse(text);
    const m = j.errors?.[0]?.message || j.error || j.message;
    if (m) return String(m);
  } catch {
    /* not JSON */
  }
  const attr = text.match(/\b(?:message|status)="([^"]+)"/);
  if (attr) return attr[1];
  return text.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 200);
}

async function ownerCall(cfg, url, { method = 'GET', token, body } = {}) {
  const h = headers(cfg, token);
  const init = { method, headers: h, signal: AbortSignal.timeout(15000) };
  if (body !== undefined) {
    h['Content-Type'] = 'application/json';
    init.body = JSON.stringify(body);
  }
  const res = await fetch(url, init);
  const text = await res.text();
  if (!res.ok) {
    const err = new Error(plexError(text) || `plex.tv answered ${res.status}`);
    err.status = res.status;
    throw err;
  }
  try {
    return text ? JSON.parse(text) : null;
  } catch {
    return text;
  }
}

/** Plex servers this account owns: [{ id, name }]. */
export async function ownedServers(cfg, token) {
  const list = await ownerCall(cfg, `${TV}/api/v2/resources?includeHttps=1`, { token });
  return (Array.isArray(list) ? list : [])
    .filter((r) => r.owned && String(r.provides || '').split(',').includes('server'))
    .map((r) => ({ id: r.clientIdentifier, name: r.name }));
}

/** The server's libraries with the plex.tv-wide section ids that sharing needs. */
export async function serverLibraries(cfg, token, machineId) {
  const s = await ownerCall(cfg, `${TV}/api/v2/servers/${encodeURIComponent(machineId)}`, { token });
  return {
    name: s?.name || '',
    libraries: (s?.librarySections || []).map((l) => ({ id: Number(l.id), key: String(l.key ?? ''), title: l.title, type: l.type })).filter((l) => l.id && l.title),
  };
}

/** Invites someone (by Plex email or username) to the server with these libraries and settings. */
export async function shareServer(cfg, token, machineId, { invitee, sectionIds, allowSync, allowChannels, filterMovies = '', filterTelevision = '' }) {
  return ownerCall(cfg, `${TV}/api/servers/${encodeURIComponent(machineId)}/shared_servers`, {
    method: 'POST',
    token,
    body: {
      server_id: machineId,
      shared_server: { library_section_ids: sectionIds, invited_email: invitee },
      sharing_settings: {
        allowSync: allowSync ? '1' : '0',
        allowCameraUpload: '0',
        allowChannels: allowChannels ? '1' : '0',
        filterMovies,
        filterTelevision,
        filterMusic: '',
      },
    },
  });
}

/** Accepts the pending server invite from `owner`, using the invitee's own token. Returns true if one was accepted. */
export async function acceptShare(cfg, userToken, owner) {
  const pending = await ownerCall(cfg, `${CLIENTS}/api/v2/shared_servers/invites/received/pending`, { token: userToken });
  const mine = (Array.isArray(pending) ? pending : []).find((inv) => {
    const o = inv.owner || {};
    return (owner.id && String(o.id) === String(owner.id)) || (owner.username && [o.username, o.title, o.email].includes(owner.username));
  });
  const share = mine?.sharedServers?.find((x) => !owner.machineId || !x.machineIdentifier || x.machineIdentifier === owner.machineId) || mine?.sharedServers?.[0];
  if (!share) return false;
  await ownerCall(cfg, `${CLIENTS}/api/v2/shared_servers/${encodeURIComponent(share.id)}/accept`, { method: 'POST', token: userToken });
  return true;
}

/** Removes a friend's access to your servers (what Wizarr does when access ends). */
export async function removeShare(cfg, token, plexUserId) {
  try {
    await ownerCall(cfg, `${TV}/api/v2/sharings/${encodeURIComponent(plexUserId)}`, { method: 'DELETE', token });
  } catch (e) {
    if (e.status !== 404) throw e; // already gone counts as removed
  }
}
