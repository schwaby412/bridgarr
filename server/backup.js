// "Back up everything": asks each *arr app for a fresh backup, downloads it, and bundles
// those with Bridgarr's own config and data into one zip (stored, no compression — the
// app backups are already zips).
import fs from 'node:fs';
import zlib from 'node:zlib';

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(buf) {
  if (typeof zlib.crc32 === 'function') return zlib.crc32(buf) >>> 0;
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** files: [{ name, data: Buffer }] -> Buffer (ZIP, store method) */
export function makeZip(files) {
  const parts = [];
  const central = [];
  let offset = 0;
  const now = new Date();
  const dosTime = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
  const dosDate = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  for (const f of files) {
    const name = Buffer.from(f.name, 'utf8');
    const crc = crc32(f.data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6); // UTF-8 names
    local.writeUInt16LE(0, 8);
    local.writeUInt16LE(dosTime, 10);
    local.writeUInt16LE(dosDate, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(f.data.length, 18);
    local.writeUInt32LE(f.data.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    parts.push(local, name, f.data);

    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(0x0800, 8);
    cd.writeUInt16LE(0, 10);
    cd.writeUInt16LE(dosTime, 12);
    cd.writeUInt16LE(dosDate, 14);
    cd.writeUInt32LE(crc, 16);
    cd.writeUInt32LE(f.data.length, 20);
    cd.writeUInt32LE(f.data.length, 24);
    cd.writeUInt16LE(name.length, 28);
    cd.writeUInt32LE(0, 30); // extra + comment length
    cd.writeUInt16LE(0, 34);
    cd.writeUInt16LE(0, 36);
    cd.writeUInt32LE(0, 38);
    cd.writeUInt32LE(offset, 42);
    central.push(cd, name);
    offset += 30 + name.length + f.data.length;
  }
  const cdBuf = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(cdBuf.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, cdBuf, end]);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function buildBackup({ cfg, configFile }) {
  const files = [];
  const report = [`Bridgarr backup — ${new Date().toISOString()}`, ''];

  for (const id of ['radarr', 'sonarr', 'lidarr', 'prowlarr']) {
    const svc = cfg.services[id];
    if (!svc) continue;
    const h = { [svc.keyHeader]: svc.apiKey, Accept: 'application/json' };
    const api = (p, init = {}) => fetch(`${svc.url}${svc.apiBase}${p}`, { ...init, headers: { ...h, ...(init.headers || {}) }, signal: AbortSignal.timeout(30000) });
    try {
      const started = Date.now();
      const cmd = await (await api('/command', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Backup' }) })).json();
      for (let i = 0; i < 60; i++) {
        const st = await (await api(`/command/${cmd.id}`)).json();
        if (st.status === 'completed') break;
        if (st.status === 'failed' || st.status === 'aborted') throw new Error(`backup command ${st.status}`);
        await sleep(1000);
      }
      const backups = await (await api('/system/backup')).json();
      const newest = backups.filter((b) => b.type === 'manual').sort((a, b) => new Date(b.time) - new Date(a.time))[0] || backups[0];
      if (!newest) throw new Error('no backup listed');
      const res = await fetch(`${svc.url}${newest.path}`, { headers: h, signal: AbortSignal.timeout(120000) });
      if (!res.ok) throw new Error(`download failed: HTTP ${res.status}`);
      const data = Buffer.from(await res.arrayBuffer());
      files.push({ name: `${id}/${newest.name}`, data });
      report.push(`${svc.label}: OK — ${newest.name} (${(data.length / 1024 / 1024).toFixed(1)} MB, ${((Date.now() - started) / 1000).toFixed(0)}s)`);
    } catch (e) {
      report.push(`${svc.label}: FAILED — ${e.message}`);
    }
  }
  if (cfg.services.overseerr) report.push('Overseerr: not included — it has no backup API. Copy its config folder (settings.json and db/).');
  if (cfg.services.bazarr) report.push('Bazarr: not included — use Bazarr → System → Backups, or copy its config folder.');

  for (const [name, path] of [['bridgarr/config.json', configFile], ['bridgarr/bridgarr-data.json', cfg.dataFile]]) {
    if (path && fs.existsSync(path)) files.push({ name, data: fs.readFileSync(path) });
  }
  report.push('Bridgarr: config.json and bridgarr-data.json included.', '', 'This archive contains API keys and passwords. Store it somewhere safe.');
  files.unshift({ name: 'README.txt', data: Buffer.from(report.join('\n') + '\n') });
  return { zip: makeZip(files), report };
}
