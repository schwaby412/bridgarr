// First-run setup and app connections.
//
// A fresh install has no admin. Bridgarr prints a one-time setup code to its log (and writes it to
// setup-code.txt next to the data file). Whoever enters that code and signs in with Plex becomes
// the owner, so a stranger who finds the page before you can't claim it.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { SERVICE_DEFS, applyServices } from './config.js';
import { HttpError } from './users.js';
import { tautulliCall } from './watch.js';

const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

// Where people find each app's API key.
const KEY_HELP = {
  overseerr: 'Overseerr → Settings → General → API Key',
  radarr: 'Radarr → Settings → General → API Key',
  sonarr: 'Sonarr → Settings → General → API Key',
  prowlarr: 'Prowlarr → Settings → General → API Key',
  bazarr: 'Bazarr → Settings → General → Security → API Key',
  lidarr: 'Lidarr → Settings → General → API Key',
  tautulli: 'Tautulli → Settings → Web Interface → API (tick Enable API, then copy the key)',
};
const PORT_HINT = { overseerr: 5055, radarr: 7878, sonarr: 8989, prowlarr: 9696, bazarr: 6767, lidarr: 8686, tautulli: 8181 };

export function createSetup({ cfg, store, users }) {
  const d = store.data;
  d.services ||= {};
  applyServices(cfg, d.services);

  const codeFile = path.join(path.dirname(cfg.dataFile), 'setup-code.txt');
  let code = null;

  const needsSetup = () =>
    !cfg.auth.admins.length && !cfg.auth.localAdminPassword && !d.users.some((u) => u.role === 'admin');

  function announce() {
    if (!needsSetup()) {
      try {
        fs.rmSync(codeFile, { force: true });
      } catch {
        /* read-only config folder */
      }
      return;
    }
    code = [...crypto.randomBytes(8)].map((b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join('');
    try {
      fs.writeFileSync(codeFile, `Bridgarr setup code: ${code}\n\nEnter it on the Bridgarr setup page. It changes every time Bridgarr restarts until setup is done.\n`, { mode: 0o600 });
    } catch {
      /* the log line is enough */
    }
    const line = '='.repeat(60);
    console.log(`\n${line}\n  Bridgarr isn't set up yet. Open it in your browser and enter\n  this setup code:  ${code}\n  (also saved in ${codeFile})\n${line}\n`);
  }

  function checkCode(given) {
    if (!needsSetup()) throw new HttpError(409, 'Bridgarr is already set up. Sign in instead.');
    const a = Buffer.from(String(given || '').trim().toUpperCase().replace(/[\s-]/g, ''));
    const b = Buffer.from(code || '');
    if (!code || a.length !== b.length || !crypto.timingSafeEqual(a, b)) throw new HttpError(401, "That code doesn't match. Copy it again from the Bridgarr log or setup-code.txt; it changes when Bridgarr restarts.");
  }

  /** The person with the code has signed in with Plex: make them the owner. */
  function claim(plexUser) {
    if (!needsSetup()) throw new HttpError(409, 'Bridgarr is already set up. Sign in instead.');
    const u = users.createOwner(plexUser);
    d.settings.setupComplete = false; // the owner still walks through connecting apps
    store.save();
    code = null;
    try {
      fs.rmSync(codeFile, { force: true });
    } catch {
      /* ignore */
    }
    console.log(`[setup] ${u.username} is now the owner of this Bridgarr`);
    return u;
  }

  function finish() {
    d.settings.setupComplete = true;
    store.save();
    return { ok: true };
  }

  // ---------- app connections ----------
  function appView(id) {
    const def = SERVICE_DEFS[id];
    const live = cfg.services[id];
    const stored = d.services[id];
    const locked = !!cfg.lockedServices[id];
    return {
      id,
      label: def.label,
      configured: !!live,
      locked,
      url: live?.url || stored?.url || '',
      publicUrl: live && live.publicUrl !== live.url ? live.publicUrl : stored?.publicUrl || '',
      hasKey: !!(live?.apiKey || stored?.apiKey),
      keyHelp: KEY_HELP[id],
      portHint: PORT_HINT[id],
    };
  }
  const apps = () => Object.keys(SERVICE_DEFS).map(appView);

  const cleanUrl = (v, what) => {
    v = String(v || '').trim().replace(/\/+$/, '');
    if (!v) return '';
    if (!/^https?:\/\/[^\s/]+(\/[^\s]*)?$/i.test(v)) throw new HttpError(400, `${what} must look like http://192.168.1.20:7878`);
    // Bridgarr adds /api/v3 itself; people often paste it.
    return v.replace(/\/api(\/v\d+)?$/i, '');
  };

  function guard(id) {
    if (!SERVICE_DEFS[id]) throw new HttpError(404, 'Unknown app');
    if (cfg.lockedServices[id]) throw new HttpError(400, `${SERVICE_DEFS[id].label} is set in config.json or environment variables. Change it there.`);
  }

  async function test(id, body = {}) {
    if (!SERVICE_DEFS[id]) throw new HttpError(404, 'Unknown app');
    const def = SERVICE_DEFS[id];
    const url = body.url !== undefined ? cleanUrl(body.url, 'The address') : cfg.services[id]?.url;
    const apiKey = String(body.apiKey || '').trim() || cfg.services[id]?.apiKey || d.services[id]?.apiKey;
    if (!url) throw new HttpError(400, 'Enter the address first');
    if (!apiKey) throw new HttpError(400, 'Enter the API key first');
    const started = Date.now();
    if (id === 'tautulli') {
      try {
        const info = await tautulliCall({ url, apiKey }, 'get_tautulli_info');
        return { ok: true, version: info?.tautulli_version || null, latencyMs: Date.now() - started };
      } catch (e) {
        if (e.upstreamStatus === 401 || /invalid apikey/i.test(e.message)) return { ok: false, error: 'Tautulli answered, but rejected the API key. Check that Enable API is ticked in Tautulli.' };
        if (e.upstreamStatus) return { ok: false, error: `Tautulli answered with HTTP ${e.upstreamStatus}. Is this the right app and port?` };
        return { ok: false, error: `Couldn't reach Tautulli. Check the address, and that Bridgarr's container can reach that machine.` };
      }
    }
    let r;
    try {
      r = await fetch(`${url}${def.apiBase}${def.statusPath}`, { headers: { [def.keyHeader]: apiKey, Accept: 'application/json' }, signal: AbortSignal.timeout(8000) });
    } catch (e) {
      const why = e.name === 'TimeoutError' ? 'it took too long to answer' : e.cause?.code === 'ECONNREFUSED' ? 'nothing is listening at that address' : e.cause?.code === 'ENOTFOUND' ? "that host name doesn't resolve" : e.message;
      return { ok: false, error: `Couldn't reach ${def.label}: ${why}. Check the address, and that Bridgarr's container can reach that machine.` };
    }
    if (r.status === 401 || r.status === 403) return { ok: false, error: `${def.label} answered, but rejected the API key.` };
    if (!r.ok) return { ok: false, error: `${def.label} answered with HTTP ${r.status}. Is this the right app and port?` };
    const j = await r.json().catch(() => null);
    if (!j) return { ok: false, error: `Something answered at that address, but it isn't ${def.label}.` };
    return { ok: true, version: j.version || j.data?.bazarr_version || j.data?.version || null, latencyMs: Date.now() - started };
  }

  function save(id, body = {}) {
    guard(id);
    const prev = d.services[id] || {};
    const url = cleanUrl(body.url, 'The address');
    if (!url) throw new HttpError(400, 'Enter the address');
    const apiKey = String(body.apiKey || '').trim() || prev.apiKey;
    if (!apiKey) throw new HttpError(400, 'Enter the API key');
    // Keys differ by app (Overseerr's are base64 with = + /), so only reject spaces and odd lengths.
    if (!/^[\x21-\x7e]{8,500}$/.test(apiKey)) throw new HttpError(400, "That API key doesn't look right. Copy it again from the app, without spaces.");
    d.services[id] = { url, apiKey, publicUrl: cleanUrl(body.publicUrl, 'The public address') };
    store.save();
    applyServices(cfg, d.services);
    return appView(id);
  }

  function remove(id) {
    guard(id);
    delete d.services[id];
    store.save();
    applyServices(cfg, d.services);
    return appView(id);
  }

  return { needsSetup, announce, checkCode, claim, finish, apps, test, save, remove, setupPending: () => d.settings.setupComplete === false };
}
