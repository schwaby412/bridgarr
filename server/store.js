// Tiny JSON-file store for users, notification channels/rules and settings.
// Writes are atomic (temp file + rename) so a crash never leaves a half-written file.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

// Bump DATA_VERSION and add a step to MIGRATIONS whenever the shape of the data file changes.
// Before migrating, the old file is copied next to it as <name>.v<old>.bak.
export const DATA_VERSION = 2;
const MIGRATIONS = {
  // 1 → 2 (Bridgarr 1.0): containers for invite links and app connections; drop leftover invite keys.
  2: (d) => {
    d.invites ||= [];
    d.services ||= {};
    for (const u of d.users || []) if (u.plexId && u.inviteKey) delete u.inviteKey;
  },
};

/** Brings an older data file up to date. Throws for a file written by a newer Bridgarr. */
export function migrate(data, file) {
  const from = Number(data.version) || 1;
  if (from > DATA_VERSION) {
    const err = new Error(`This data was written by a newer version of Bridgarr (data version ${from}). Update Bridgarr first.`);
    err.status = 400;
    throw err;
  }
  if (from === DATA_VERSION) return false;
  if (file && fs.existsSync(file)) {
    const bak = `${file}.v${from}.bak`;
    if (!fs.existsSync(bak)) fs.copyFileSync(file, bak);
  }
  for (let v = from + 1; v <= DATA_VERSION; v++) {
    MIGRATIONS[v]?.(data);
    data.version = v;
  }
  console.log(`[store] upgraded data from version ${from} to ${DATA_VERSION}`);
  return true;
}

const defaults = () => ({
  version: DATA_VERSION,
  users: [],
  channels: [],
  rules: [],
  settings: {
    newUserRole: 'user', // 'user' = let allowed Plex accounts straight in; 'pending' = admin must approve
    seerSync: false, // pre-approve everyone with an Overseerr account (synced hourly)
    appriseUrl: '',
    publicBaseUrl: '',
    diskLowGb: 50,
    pollSeconds: 60,
    stallEnabled: false,
    stallMinutes: 60,
    stallAction: 'swap', // 'swap' = remove, blocklist and search again; 'notify' = just tell me
    webhookToken: crypto.randomBytes(24).toString('base64url'),
  },
  monitor: null,
  musicRequests: [],
  requestNotes: {},
  alertsRead: {},
});

export function createStore(file) {
  let data = defaults();
  const merge = (loaded) => ({ ...defaults(), ...loaded, settings: { ...defaults().settings, ...(loaded.settings || {}) } });
  if (fs.existsSync(file)) {
    const loaded = JSON.parse(fs.readFileSync(file, 'utf8'));
    loaded.version ||= 1;
    migrate(loaded, file);
    data = merge(loaded);
    console.log(`[store] loaded ${file} (${data.users.length} users, ${data.channels.length} channels)`);
  } else {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    console.log(`[store] creating ${file}`);
  }

  function save() {
    const tmp = `${file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2), { mode: 0o600 });
    fs.renameSync(tmp, file);
  }
  save();

  /** Swap in restored data. Updates the same object in place, so every module keeps a live reference. */
  function replace(loaded) {
    loaded = JSON.parse(JSON.stringify(loaded));
    loaded.version ||= 1;
    migrate(loaded, null);
    const next = merge(loaded);
    for (const k of Object.keys(data)) delete data[k];
    Object.assign(data, next);
    save();
  }

  return {
    get data() {
      return data;
    },
    save,
    replace,
    newId: () => crypto.randomUUID(),
  };
}
