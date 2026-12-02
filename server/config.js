import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

// Each service: where its API lives and which header carries the key.
export const SERVICE_DEFS = {
  overseerr: { label: 'Overseerr', apiBase: '/api/v1', keyHeader: 'X-Api-Key', statusPath: '/status' },
  radarr: { label: 'Radarr', apiBase: '/api/v3', keyHeader: 'X-Api-Key', statusPath: '/system/status' },
  sonarr: { label: 'Sonarr', apiBase: '/api/v3', keyHeader: 'X-Api-Key', statusPath: '/system/status' },
  prowlarr: { label: 'Prowlarr', apiBase: '/api/v1', keyHeader: 'X-Api-Key', statusPath: '/system/status' },
  bazarr: { label: 'Bazarr', apiBase: '/api', keyHeader: 'X-API-KEY', statusPath: '/system/status' },
  lidarr: { label: 'Lidarr', apiBase: '/api/v1', keyHeader: 'X-Api-Key', statusPath: '/system/status' },
  // Tautulli takes its key as ?apikey= and is only called through server/watch.js.
  tautulli: { label: 'Tautulli', apiBase: '/api/v2', keyHeader: null, statusPath: null },
};

// Installs from before the rename keep their bridge-data.json.
const defaultDataFile = (dir) => (fs.existsSync(path.join(dir, 'bridge-data.json')) ? path.join(dir, 'bridge-data.json') : path.join(dir, 'bridgarr-data.json'));
const trimSlash = (s) => (s || '').replace(/\/+$/, '');
const list = (v) =>
  Array.isArray(v) ? v : typeof v === 'string' && v.trim() ? v.split(',').map((s) => s.trim()) : [];

export function loadConfig() {
  const file = process.env.BRIDGARR_CONFIG || process.env.BRIDGE_CONFIG || path.resolve('config/config.json');
  let fileCfg = {};
  if (fs.existsSync(file)) {
    fileCfg = JSON.parse(fs.readFileSync(file, 'utf8'));
    console.log(`[config] loaded ${file}`);
  } else {
    console.log(`[config] no config file at ${file}; using environment variables only`);
  }
  const env = process.env;

  // Apps set in config.json or environment variables are "locked": the Settings page shows them but
  // can't change them. Apps added on the setup screen or under Settings → Apps live in bridgarr-data.json.
  const lockedServices = {};
  for (const [id, def] of Object.entries(SERVICE_DEFS)) {
    const f = fileCfg.services?.[id] || {};
    const up = id.toUpperCase();
    const url = trimSlash(env[`${up}_URL`] || f.url);
    const apiKey = env[`${up}_API_KEY`] || f.apiKey;
    if (!url || !apiKey) continue;
    lockedServices[id] = {
      id,
      ...def,
      url,
      apiKey,
      // Link users click to open the native app (may differ from the internal URL)
      publicUrl: trimSlash(env[`${up}_PUBLIC_URL`] || f.publicUrl || url),
      locked: true,
    };
  }
  const services = { ...lockedServices };

  // Without one, Bridgarr generates a secret and keeps it in bridge-data.json (see index.js).
  const sessionSecret = env.SESSION_SECRET || fileCfg.sessionSecret || '';

  const plex = fileCfg.plex || {};
  const auth = fileCfg.auth || {};
  const cfg = {
    configFile: file,
    // Users, notification channels/rules and settings live here (must be writable).
    dataFile: env.BRIDGARR_DATA || env.BRIDGE_DATA || fileCfg.dataFile || defaultDataFile(path.dirname(file)),
    port: Number(env.PORT || fileCfg.port || 5150),
    // Host names Bridgarr answers to (e.g. ["bridgarr.lan", "bridgarr.example.com", "10.0.0.10:5150"]).
    // Empty = any. Required for trustedNetworks (protects against DNS-rebinding).
    allowedHosts: list(env.ALLOWED_HOSTS || fileCfg.allowedHosts).map((s) => s.toLowerCase()),
    // Extra origins allowed to make changes (rarely needed; same-origin always works).
    allowedOrigins: list(env.ALLOWED_ORIGINS || fileCfg.allowedOrigins).map((s) => s.toLowerCase().replace(/\/+$/, '')),
    sessionSecret,
    secureCookies: String(env.SECURE_COOKIES ?? fileCfg.secureCookies ?? 'false') === 'true',
    services,
    lockedServices,
    plex: {
      // Filled in from the session secret in index.js when not set.
      clientId: env.PLEX_CLIENT_ID || plex.clientId || '',
      // machineIdentifier of your Plex server; lets anyone with access to it sign in
      serverId: env.PLEX_SERVER_ID || plex.serverId || '',
      // Optional: the server owner's Plex token for invite links. Easier: Settings → Invites → Connect Plex.
      token: env.PLEX_TOKEN || plex.token || '',
      serverName: plex.serverName || '',
    },
    auth: {
      // Plex usernames or emails (case-insensitive)
      admins: list(env.BRIDGARR_ADMINS || env.BRIDGE_ADMINS || auth.admins).map((s) => s.toLowerCase()),
      users: list(env.BRIDGARR_USERS || env.BRIDGE_USERS || auth.users).map((s) => s.toLowerCase()),
      allowServerUsers: String(env.ALLOW_SERVER_USERS ?? auth.allowServerUsers ?? 'true') === 'true',
      // Optional break-glass local admin login (works when plex.tv is unreachable)
      localAdminPassword: env.LOCAL_ADMIN_PASSWORD || auth.localAdminPassword || '',
      // Single sign-on via a reverse proxy (Authentik, Authelia, …): trust this header from these proxy IPs.
      trustedHeader: (env.TRUSTED_HEADER || auth.trustedHeader || '').toLowerCase(),
      trustedEmailHeader: (env.TRUSTED_EMAIL_HEADER || auth.trustedEmailHeader || '').toLowerCase(),
      trustedProxies: list(env.TRUSTED_PROXIES || auth.trustedProxies),
      // Skip sign-in from these networks (CIDRs), signing in as this existing account.
      trustedNetworks: list(env.TRUSTED_NETWORKS || auth.trustedNetworks),
      trustedNetworkUser: (env.TRUSTED_NETWORK_USER || auth.trustedNetworkUser || '').toLowerCase(),
    },
  };

  if (cfg.auth.trustedNetworks.length && !cfg.allowedHosts.length) {
    console.warn('[config] trustedNetworks is ignored until allowedHosts is set (protects against DNS-rebinding attacks).');
    cfg.auth.trustedNetworks = [];
  }
  if (cfg.auth.trustedHeader && !cfg.auth.trustedProxies.length) console.warn('[config] trustedHeader is ignored until trustedProxies is set.');
  return cfg;
}

/** Fills cfg.services (in place, so every module sees changes) from config.json plus apps saved in Bridgarr. */
export function applyServices(cfg, stored = {}) {
  for (const k of Object.keys(cfg.services)) delete cfg.services[k];
  for (const [id, def] of Object.entries(SERVICE_DEFS)) {
    if (cfg.lockedServices[id]) {
      cfg.services[id] = cfg.lockedServices[id];
      continue;
    }
    const s = stored[id];
    if (s?.url && s?.apiKey) cfg.services[id] = { id, ...def, url: trimSlash(s.url), apiKey: s.apiKey, publicUrl: trimSlash(s.publicUrl || s.url), locked: false };
  }
  return cfg.services;
}

export const derivePlexClientId = (secret) => crypto.createHash('sha256').update(`bridge:${secret}`).digest('hex').slice(0, 32);
