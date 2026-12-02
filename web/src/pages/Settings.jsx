import { useState } from 'react';
import UsersTab from './settings/Users.jsx';
import NotificationsTab from './settings/Notifications.jsx';
import InvitesTab from './settings/Invites.jsx';
import AppsList from '../components/Apps.jsx';
import { api, svc, formatBytes } from '../api.js';
import { readZip } from '../zip.js';
import { useQueryParam } from '../router.jsx';
import {
  Badge,
  Card,
  Empty,
  ErrorBox,
  NotConfigured,
  OpenNative,
  PageHeader,
  ServiceErrors,
  Spinner,
  Tabs,
  Toggle,
  settle,
  useAction,
  useApp,
  useAsync,
  useToast,
} from '../components/ui.jsx';

const LABEL = { radarr: 'Radarr', sonarr: 'Sonarr', lidarr: 'Lidarr', prowlarr: 'Prowlarr', bazarr: 'Bazarr', overseerr: 'Overseerr' };

// ---------------- Indexers (Prowlarr) ----------------
function Indexers() {
  const { has } = useApp();
  const [busy, run] = useAction();
  const toast = useToast();
  const { data, error, loading, reload } = useAsync(async () => {
    if (!has('prowlarr')) return null;
    const [indexers, apps, status] = await Promise.all([
      svc('prowlarr', '/indexer'),
      svc('prowlarr', '/applications'),
      svc('prowlarr', '/indexerstatus'),
    ]);
    return { indexers: indexers.sort((a, b) => a.name.localeCompare(b.name)), apps, status };
  }, []);
  if (!has('prowlarr')) return <NotConfigured name="Prowlarr" />;
  if (loading && !data) return <Spinner />;

  const statusById = new Map((data?.status || []).map((s) => [s.indexerId, s]));
  const setEnabled = (ix, enable) =>
    run(ix.id, () => svc('prowlarr', `/indexer/${ix.id}`, { method: 'PUT', body: { ...ix, enable } }), `${ix.name} ${enable ? 'enabled' : 'disabled'}`).then(
      () => reload(true),
    );
  const test = (ix) => run(ix.id, () => svc('prowlarr', '/indexer/test', { method: 'POST', body: ix }), `${ix.name}: test passed`);
  const testAll = async () => {
    const r = await run('all', () => svc('prowlarr', '/indexer/testall', { method: 'POST' }));
    if (!r) return;
    const failed = r.filter((x) => !x.isValid);
    toast(failed.length ? `${failed.length} indexer(s) failed the test` : 'All indexers passed', failed.length ? 'err' : 'ok');
    reload(true);
  };

  return (
    <>
      <Card
        title="Indexers"
        actions={
          <>
            <button className="btn small" disabled={!!busy} onClick={testAll}>
              Test all
            </button>
            <button
              className="btn small"
              disabled={!!busy}
              onClick={() =>
                run('sync', () => svc('prowlarr', '/command', { method: 'POST', body: { name: 'ApplicationIndexerSync' } }), 'Syncing indexers to apps')
              }
            >
              Sync to apps
            </button>
            <OpenNative service="prowlarr" path="/" />
          </>
        }
      >
        <ErrorBox error={error} />
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Enabled</th>
                <th>Name</th>
                <th>Protocol</th>
                <th>Privacy</th>
                <th>Priority</th>
                <th>Status</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {(data?.indexers || []).map((ix) => {
                const st = statusById.get(ix.id);
                return (
                  <tr key={ix.id}>
                    <td>
                      <Toggle checked={ix.enable} disabled={busy === ix.id} onChange={(v) => setEnabled(ix, v)} />
                    </td>
                    <td>{ix.name}</td>
                    <td>
                      <Badge kind={ix.protocol === 'torrent' ? 'info' : 'neutral'}>{ix.protocol}</Badge>
                    </td>
                    <td className="muted">{ix.privacy}</td>
                    <td>{ix.priority}</td>
                    <td>{st?.disabledTill ? <Badge kind="warn">Backing off</Badge> : <Badge kind="ok">OK</Badge>}</td>
                    <td className="right">
                      <button className="btn ghost small" disabled={busy === ix.id} onClick={() => test(ix)}>
                        Test
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>
      <Card title="Connected apps">
        {!data?.apps?.length ? (
          <Empty>No apps connected in Prowlarr.</Empty>
        ) : (
          <ul className="list">
            {data.apps.map((a) => (
              <li key={a.id} className="list-row">
                <strong>{a.name}</strong>
                <span className="muted grow">{a.implementationName}</span>
                <Badge kind={a.syncLevel === 'disabled' ? 'neutral' : 'ok'}>{a.syncLevel}</Badge>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}

// ---------------- Quality profiles (Radarr / Sonarr) ----------------
const itemId = (it) => (it.quality ? it.quality.id : it.id);
const itemName = (it) => (it.quality ? it.quality.name : it.name);

function ProfileEditor({ service, profile, onSaved, onCancel }) {
  const [p, setP] = useState(() => structuredClone(profile));
  const [busy, run] = useAction();
  const allowed = p.items.filter((it) => it.allowed);
  const cutoffValid = allowed.some((it) => itemId(it) === p.cutoff);

  const setAllowed = (idx, v) =>
    setP((cur) => {
      const items = cur.items.map((it, i) =>
        i === idx ? { ...it, allowed: v, items: (it.items || []).map((c) => ({ ...c, allowed: v })) } : it,
      );
      return { ...cur, items };
    });

  const save = () => {
    let body = p;
    if (!cutoffValid && allowed.length) body = { ...p, cutoff: itemId(allowed[allowed.length - 1]) };
    return run('save', () => svc(service, `/qualityprofile/${p.id}`, { method: 'PUT', body }), 'Profile saved').then(
      (r) => r && onSaved(),
    );
  };

  const scoreFields = ['minFormatScore', 'cutoffFormatScore', 'minUpgradeFormatScore'].filter((k) => k in p);

  return (
    <div className="editor">
      <div className="form-grid">
        <label>
          Name
          <input value={p.name} onChange={(e) => setP({ ...p, name: e.target.value })} />
        </label>
        <label>
          Upgrade until (cutoff)
          <select value={p.cutoff} onChange={(e) => setP({ ...p, cutoff: Number(e.target.value) })}>
            {!cutoffValid && <option value={p.cutoff}>— pick an allowed quality —</option>}
            {[...allowed].reverse().map((it) => (
              <option key={itemId(it)} value={itemId(it)}>
                {itemName(it)}
              </option>
            ))}
          </select>
        </label>
        <div className="toggle-cell">
          <Toggle checked={p.upgradeAllowed} onChange={(v) => setP({ ...p, upgradeAllowed: v })} label="Upgrades allowed" />
        </div>
        {scoreFields.map((k) => (
          <label key={k}>
            {k.replace(/([A-Z])/g, ' $1').replace(/^./, (c) => c.toUpperCase())}
            <input type="number" value={p[k]} onChange={(e) => setP({ ...p, [k]: Number(e.target.value) })} />
          </label>
        ))}
      </div>

      <div className="grid-2 tight">
        <div>
          <div className="label">Qualities (highest first)</div>
          <ul className="list dense">
            {p.items
              .map((it, idx) => ({ it, idx }))
              .reverse()
              .map(({ it, idx }) => (
                <li key={itemId(it)} className="list-row">
                  <Toggle checked={it.allowed} onChange={(v) => setAllowed(idx, v)} />
                  <span className="grow">
                    {itemName(it)}
                    {!it.quality && it.items?.length > 0 && (
                      <span className="muted small"> ({it.items.map(itemName).join(', ')})</span>
                    )}
                  </span>
                  {itemId(it) === p.cutoff && <Badge kind="info">Cutoff</Badge>}
                </li>
              ))}
          </ul>
        </div>
        {p.formatItems?.length > 0 && (
          <div>
            <div className="label">Custom format scores</div>
            <ul className="list dense">
              {p.formatItems.map((f, i) => (
                <li key={f.format} className="list-row">
                  <span className="grow">{f.name}</span>
                  <input
                    className="score"
                    type="number"
                    value={f.score}
                    onChange={(e) => {
                      const formatItems = p.formatItems.map((x, j) => (j === i ? { ...x, score: Number(e.target.value) } : x));
                      setP({ ...p, formatItems });
                    }}
                  />
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
      {!cutoffValid && <div className="warn-text small">The cutoff isn't an allowed quality; saving will use the highest allowed one.</div>}
      <div className="row gap">
        <button className="btn primary" disabled={!!busy || !allowed.length} onClick={save}>
          {busy ? 'Saving…' : 'Save profile'}
        </button>
        <button className="btn ghost" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </div>
  );
}

function QualityProfiles() {
  const { has } = useApp();
  const options = ['radarr', 'sonarr', 'lidarr'].filter(has);
  const [service, setService] = useState(options[0]);
  const [editing, setEditing] = useState(null);
  const { data, error, loading, reload } = useAsync(
    () => (service ? svc(service, '/qualityprofile') : null),
    [service],
  );
  if (!options.length) return <NotConfigured name="Radarr or Sonarr" />;

  return (
    <Card
      title="Quality profiles"
      actions={
        <>
          <select
            value={service}
            onChange={(e) => {
              setService(e.target.value);
              setEditing(null);
            }}
          >
            {options.map((o) => (
              <option key={o} value={o}>
                {LABEL[o]}
              </option>
            ))}
          </select>
          <OpenNative service={service} path="/settings/profiles" />
        </>
      }
    >
      <ErrorBox error={error} />
      {loading && !data ? (
        <Spinner />
      ) : (
        <ul className="list">
          {(data || []).map((p) => (
            <li key={p.id} className="profile-row">
              <div className="list-row">
                <strong className="grow">{p.name}</strong>
                <span className="muted small">
                  {p.items.filter((i) => i.allowed).length} qualities · cutoff{' '}
                  {itemName(p.items.find((i) => itemId(i) === p.cutoff) || { name: '?' })}
                  {p.upgradeAllowed ? '' : ' · no upgrades'}
                </span>
                {editing !== p.id && (
                  <button className="btn ghost small" onClick={() => setEditing(p.id)}>
                    Edit
                  </button>
                )}
              </div>
              {editing === p.id && (
                <ProfileEditor
                  key={`${service}-${p.id}`}
                  service={service}
                  profile={p}
                  onCancel={() => setEditing(null)}
                  onSaved={() => {
                    setEditing(null);
                    reload(true);
                  }}
                />
              )}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

// ---------------- Download clients ----------------
function DownloadClients() {
  const { has } = useApp();
  const [busy, run] = useAction();
  const list = ['radarr', 'sonarr', 'lidarr', 'prowlarr'].filter(has);
  const { data, loading, reload } = useAsync(
    () => settle(Object.fromEntries(list.map((s) => [s, svc(s, '/downloadclient')]))),
    [],
  );
  if (!list.length) return <NotConfigured name="Radarr, Sonarr or Prowlarr" />;
  if (loading && !data) return <Spinner />;

  // Secrets come back masked; *arr keeps the stored value when the mask is sent back unchanged.
  const setEnabled = (s, dc, enable) =>
    run(`${s}${dc.id}`, () => svc(s, `/downloadclient/${dc.id}`, { method: 'PUT', body: { ...dc, enable } }), `${dc.name} ${enable ? 'enabled' : 'disabled'} in ${LABEL[s]}`).then(
      () => reload(true),
    );
  const test = (s, dc) =>
    run(`${s}${dc.id}`, () => svc(s, '/downloadclient/test', { method: 'POST', body: dc }), `${dc.name}: connection OK`);

  return (
    <Card title="Download clients">
      <ServiceErrors errors={data?.errors} />
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>Enabled</th>
              <th>App</th>
              <th>Name</th>
              <th>Type</th>
              <th>Priority</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {list.flatMap((s) =>
              (data?.data?.[s] || []).map((dc) => (
                <tr key={`${s}${dc.id}`}>
                  <td>
                    <Toggle checked={dc.enable} disabled={busy === `${s}${dc.id}`} onChange={(v) => setEnabled(s, dc, v)} />
                  </td>
                  <td>{LABEL[s]}</td>
                  <td>{dc.name}</td>
                  <td className="muted">
                    {dc.implementationName} <Badge kind="neutral">{dc.protocol}</Badge>
                  </td>
                  <td>{dc.priority}</td>
                  <td className="right">
                    <button className="btn ghost small" disabled={busy === `${s}${dc.id}`} onClick={() => test(s, dc)}>
                      Test
                    </button>
                  </td>
                </tr>
              )),
            )}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

// ---------------- Root folders ----------------
function RootFolders() {
  const { has } = useApp();
  const [busy, run] = useAction();
  const [newPath, setNewPath] = useState({});
  const list = ['radarr', 'sonarr'].filter(has);
  const { data, loading, reload } = useAsync(
    () => settle(Object.fromEntries(list.map((s) => [s, svc(s, '/rootfolder')]))),
    [],
  );
  if (!list.length) return <NotConfigured name="Radarr or Sonarr" />;
  if (loading && !data) return <Spinner />;

  const add = (s) =>
    run(`add${s}`, () => svc(s, '/rootfolder', { method: 'POST', body: { path: newPath[s] } }), 'Root folder added').then((r) => {
      if (r) {
        setNewPath({ ...newPath, [s]: '' });
        reload(true);
      }
    });
  const remove = (s, f) => {
    if (!window.confirm(`Remove root folder ${f.path} from ${LABEL[s]}? Files on disk are not deleted.`)) return;
    run(`${s}${f.id}`, () => svc(s, `/rootfolder/${f.id}`, { method: 'DELETE' }), 'Root folder removed').then(() => reload(true));
  };

  return (
    <>
      <ServiceErrors errors={data?.errors} />
      <div className="grid-2">
        {list.map((s) => (
          <Card key={s} title={`${LABEL[s]} root folders`}>
            <ul className="list">
              {(data?.data?.[s] || []).map((f) => (
                <li key={f.id} className="list-row">
                  <div className="grow">
                    <code>{f.path}</code>
                    <div className="muted small">
                      {f.accessible === false ? <span className="err-text">Not accessible</span> : `${formatBytes(f.freeSpace)} free`}
                      {f.unmappedFolders?.length ? ` · ${f.unmappedFolders.length} unmapped folders` : ''}
                    </div>
                  </div>
                  <button className="btn ghost small" disabled={!!busy} onClick={() => remove(s, f)}>
                    Remove
                  </button>
                </li>
              ))}
            </ul>
            <form
              className="row gap"
              onSubmit={(e) => {
                e.preventDefault();
                add(s);
              }}
            >
              <input
                className="grow"
                placeholder="/data/media/…"
                value={newPath[s] || ''}
                onChange={(e) => setNewPath({ ...newPath, [s]: e.target.value })}
              />
              <button className="btn small" disabled={!newPath[s] || !!busy}>
                Add
              </button>
            </form>
          </Card>
        ))}
      </div>
    </>
  );
}

// ---------------- Subtitles (Bazarr, read-only) ----------------
function SubtitleLanguages() {
  const { has } = useApp();
  const { data, error, loading } = useAsync(async () => {
    if (!has('bazarr')) return null;
    const [profiles, languages] = await Promise.all([
      svc('bazarr', '/system/languages/profiles'),
      svc('bazarr', '/system/languages'),
    ]);
    return { profiles, languages };
  }, []);
  if (!has('bazarr')) return <NotConfigured name="Bazarr" />;
  if (loading && !data) return <Spinner />;
  const enabled = (data?.languages || []).filter((l) => l.enabled);
  return (
    <Card title="Subtitle languages" actions={<OpenNative service="bazarr" path="/settings/languages" />}>
      <ErrorBox error={error} />
      <div className="label">Enabled languages</div>
      <div className="row gap wrap">
        {enabled.map((l) => (
          <Badge key={l.code2} kind="info">
            {l.name}
          </Badge>
        ))}
        {!enabled.length && <span className="muted">None</span>}
      </div>
      <div className="label">Language profiles</div>
      <ul className="list">
        {(data?.profiles || []).map((p) => (
          <li key={p.profileId} className="list-row">
            <strong>{p.name}</strong>
            <span className="muted grow">
              {(p.items || [])
                .map((i) => `${i.language}${i.hi === 'True' || i.hi === true ? ' (HI)' : ''}${i.forced === 'True' || i.forced === true ? ' (forced)' : ''}`)
                .join(', ')}
            </span>
          </li>
        ))}
      </ul>
      <p className="muted small">Edit these in Bazarr; its settings API isn't stable enough to write to safely.</p>
    </Card>
  );
}

// ---------------- Backup + everything else ----------------
function Backup() {
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const run = async () => {
    setBusy(true);
    try {
      const res = await fetch('/api/backup', { method: 'POST', credentials: 'same-origin' });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || `HTTP ${res.status}`);
      const blob = await res.blob();
      const name = /filename="([^"]+)"/.exec(res.headers.get('content-disposition') || '')?.[1] || 'bridgarr-backup.zip';
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 10000);
      toast('Backup downloaded. README.txt inside lists what was included.');
    } catch (e) {
      toast(e.message, 'err');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card title="Back up everything">
      <p className="muted">
        Asks Radarr, Sonarr, Lidarr and Prowlarr to make fresh backups, then downloads them together with Bridgarr’s own config and data as one zip.
        Overseerr and Bazarr have no backup API, so back up their config folders separately. The zip contains API keys, so keep it somewhere safe.
      </p>
      <div>
        <button className="btn primary" disabled={busy} onClick={run}>
          {busy ? 'Preparing backup… (up to a minute)' : 'Download backup'}
        </button>
      </div>
    </Card>
  );
}

function About() {
  const { data, reload } = useAsync(() => api('/about'), []);
  const [busy, run] = useAction();
  if (!data) return null;
  const l = data.latest;
  return (
    <Card title="About Bridgarr">
      <div className="about-version">
        <span className="about-num">{data.version}</span>
        {data.updateAvailable ? (
          <Badge kind="warn">Version {l.version} is available</Badge>
        ) : l.version ? (
          <Badge kind="ok">Up to date</Badge>
        ) : null}
      </div>
      {data.updateAvailable && (
        <p className="measure">
          To update, run <code>docker compose pull</code> and then <code>docker compose up -d</code> in Bridgarr's folder. Your accounts and settings are kept.{' '}
          <a href={l.url} target="_blank" rel="noopener noreferrer">
            What's new in {l.version}
          </a>
        </p>
      )}
      {data.repo ? (
        <>
          <Toggle
            checked={data.updateCheck}
            disabled={!!busy}
            onChange={(v) => run('uc', () => api('/about/settings', { method: 'PUT', body: { updateCheck: v } }), v ? 'Update checks on' : 'Update checks off').then(() => reload(true))}
            label="Check GitHub for new versions twice a day"
          />
          <div className="row gap wrap">
            <button className="btn small" disabled={!!busy || !data.updateCheck} onClick={() => run('chk', () => api('/about/check', { method: 'POST' })).then(() => reload(true))}>
              {busy === 'chk' ? 'Checking…' : 'Check now'}
            </button>
            <a className="btn ghost small" href={`${data.repo}/releases`} target="_blank" rel="noopener noreferrer">
              Releases
            </a>
            <a className="btn ghost small" href={`${data.repo}/issues`} target="_blank" rel="noopener noreferrer">
              Report a bug
            </a>
            {l.checkedAt && <span className="muted small">{l.error ? `Last check failed: ${l.error}` : `Checked ${new Date(l.checkedAt).toLocaleString()}`}</span>}
          </div>
        </>
      ) : (
        <p className="muted small">Update checks start once Bridgarr's GitHub address is set in package.json.</p>
      )}
    </Card>
  );
}

function Logs() {
  const { data, reload } = useAsync(() => api('/logs'), []);
  const { services } = useApp();
  const [onlyProblems, setOnlyProblems] = useState(false);
  const toast = useToast();
  if (!data) return null;
  const lines = data.lines.filter((l) => !onlyProblems || l.level !== 'info').slice(-150);
  const copy = async () => {
    const about = await api('/about').catch(() => ({}));
    const text = [
      `Bridgarr ${about.version} (data v${about.dataVersion}, Node ${about.node})`,
      `Apps: ${services.map((s) => s.id).join(', ') || 'none'}`,
      `Browser: ${navigator.userAgent}`,
      '',
      ...data.lines.slice(-150).map((l) => `${l.at} ${l.level.toUpperCase()} ${l.msg}`),
    ].join('\n');
    try {
      await navigator.clipboard.writeText(text);
      toast('Copied. Paste it into your bug report.', 'ok');
    } catch {
      window.prompt('Copy this:', text.slice(0, 5000));
    }
  };
  return (
    <Card
      title="Recent server messages"
      actions={
        <>
          <Toggle checked={onlyProblems} onChange={setOnlyProblems} label="Only problems" />
          <button className="btn ghost small" onClick={() => reload(true)}>
            Refresh
          </button>
          <button className="btn small" onClick={copy}>
            Copy for a bug report
          </button>
        </>
      }
    >
      <p className="muted small">The same messages as docker logs bridgarr, since Bridgarr last started. They don't include API keys or tokens.</p>
      <div className="log-view" role="log">
        {lines.length ? (
          lines.map((l, n) => (
            <div key={n} className={`log-line log-${l.level}`}>
              <time>{new Date(l.at).toLocaleTimeString()}</time> <span>{l.msg}</span>
            </div>
          ))
        ) : (
          <div className="muted">Nothing yet.</div>
        )}
      </div>
    </Card>
  );
}

const n = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;

function Restore() {
  const toast = useToast();
  const [picked, setPicked] = useState(null);
  const [withConfig, setWithConfig] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(null);

  const pick = async (file) => {
    setError('');
    setPicked(null);
    setDone(null);
    if (!file) return;
    try {
      let dataText;
      let configText = null;
      let made = null;
      let arr = [];
      if (/\.json$/i.test(file.name)) dataText = await file.text();
      else {
        const z = await readZip(file);
        const dataName = z.names.find((n) => /(^|\/)bridg(e|arr)-data\.json$/.test(n));
        if (!dataName) throw new Error("There's no Bridgarr data file in that zip. Pick a backup made with Download backup.");
        dataText = await z.text(dataName);
        const cfgName = z.names.find((n) => /(^|\/)bridg(e|arr)\/config\.json$/.test(n)) || z.names.find((n) => /(^|\/)config\.json$/.test(n));
        if (cfgName) configText = await z.text(cfgName);
        made = (await z.text('README.txt'))?.match(/(\d{4}-\d\d-\d\dT[\d:.]+Z)/)?.[1] || null;
        arr = z.names.filter((n) => /^(radarr|sonarr|lidarr|prowlarr)\//.test(n)).map((n) => n.split('/')[0]);
      }
      const data = JSON.parse(dataText);
      if (!Array.isArray(data.users)) throw new Error("That file isn't Bridgarr data.");
      setPicked({ name: file.name, data, configText, made, arr });
      setWithConfig(false);
    } catch (e) {
      setError(e instanceof SyntaxError ? "That file isn't valid JSON." : e.message);
    }
  };
  const restore = async () => {
    if (!window.confirm('Replace Bridgarr’s current accounts, settings, invite links and notification setup with this backup? Bridgarr keeps a copy of the current data in its config folder.')) return;
    setBusy(true);
    setError('');
    try {
      const r = await api('/restore', { method: 'POST', body: { data: picked.data, ...(withConfig && picked.configText ? { config: picked.configText } : {}) } });
      setDone(r);
      toast('Backup restored', 'ok');
      setPicked(null);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card title="Restore from a backup">
      <p className="muted measure">
        Pick a zip made with Download backup, or a bridgarr-data.json. Bridgarr saves a copy of its current data in the config folder first, so a restore can be undone.
      </p>
      <label className="file-pick">
        <input type="file" accept=".zip,.json,application/zip,application/json" onChange={(e) => pick(e.target.files?.[0])} />
        <span className="btn">Choose a backup…</span>
        <span className="muted small">{picked?.name || 'No file chosen'}</span>
      </label>
      {picked && (
        <div className="restore-summary">
          <div className="row-title">{picked.made ? `Backup from ${new Date(picked.made).toLocaleString()}` : 'Bridgarr data'}</div>
          <ul className="muted small">
            <li>{[n(picked.data.users.length, 'account'), n((picked.data.invites || []).length, 'invite link'), n((picked.data.channels || []).length, 'notification channel')].join(', ')}</li>
            {picked.arr.length > 0 && <li>Also has backups for {picked.arr.map((a) => LABEL[a] || a).join(', ')}. Restore those inside each app: System → Backup → Restore.</li>}
          </ul>
          {picked.configText && (
            <label className="check">
              <input type="checkbox" checked={withConfig} onChange={(e) => setWithConfig(e.target.checked)} />
              <span>Also restore config.json (takes effect after restarting Bridgarr)</span>
            </label>
          )}
          <div>
            <button className="btn danger" disabled={busy} onClick={restore}>
              {busy ? 'Restoring…' : 'Restore this backup'}
            </button>
          </div>
        </div>
      )}
      {done && (
        <div className="test-result ok" role="status">
          Restored {n(done.accounts, 'account')}. The previous data is saved as {done.kept}. {done.configNote}{' '}
          <button className="btn small" onClick={() => window.location.reload()}>
            Reload Bridgarr
          </button>
        </div>
      )}
      {error && (
        <div className="error-box" role="alert">
          {error}
        </div>
      )}
    </Card>
  );
}

function NativeLinks() {
  const { services } = useApp();
  const paths = { overseerr: '/settings', radarr: '/settings', sonarr: '/settings', lidarr: '/settings', prowlarr: '/settings', bazarr: '/settings/general' };
  return (
    <>
      <About />
      <Backup />
      <Restore />
      <Logs />
      <Card title="Everything else">
        <p className="muted">Less common settings stay in each app. These open in a new tab.</p>
        <div className="row gap wrap">
          {services.map((s) => (
            <OpenNative key={s.id} service={s.id} path={paths[s.id] || '/'} />
          ))}
        </div>
      </Card>
    </>
  );
}

// Searchable settings: every section, with the words people are likely to type.
function AppsTab() {
  return (
    <Card title="Apps">
      <p className="muted measure">The apps Bridgarr talks to. Apps set in config.json or environment variables are shown here but can only be changed there.</p>
      <AppsList onChange={() => window.dispatchEvent(new Event('bridge:services'))} />
    </Card>
  );
}

const SETTINGS_INDEX = [
  ['apps', 'Apps', 'connect Overseerr Radarr Sonarr Prowlarr Bazarr Lidarr address URL API key test connection'],
  ['users', 'Users', 'Accounts, roles, admins, approval, invite, sign out, content limit, age limit, kids, parental'],
  ['invites', 'Invites · Invite links', 'Wizarr invite link code share Plex server libraries friends family join onboarding expire timed access downloads live TV'],
  ['invites', 'Invites · Welcome walkthrough', 'welcome onboarding house rules guide new users'],
  ['notify', 'Notifications · Shared channels', 'Discord ntfy Pushover Telegram Gotify webhook Apprise email Slack channel alert'],
  ['notify', 'Notifications · Rules', 'rules routing events alerts'],
  ['notify', 'Notifications · Connect your apps', 'webhook URL token Radarr Sonarr Lidarr Overseerr Bazarr'],
  ['notify', 'Notifications · Monitoring & delivery', 'poll interval disk space low threshold Apprise URL stalled downloads stall swap'],
  ['notify', 'Notifications · Recent notifications', 'log delivery history failed'],
  ['indexers', 'Indexers', 'Prowlarr indexer trackers usenet test sync apps'],
  ['profiles', 'Quality profiles', 'quality profile cutoff upgrade custom format score 4K 1080p'],
  ['clients', 'Download clients', 'qBittorrent SABnzbd NZBGet Transmission Deluge download client test'],
  ['roots', 'Root folders', 'root folder path library location disk'],
  ['subs', 'Subtitles', 'Bazarr subtitle languages profiles'],
  ['more', 'About Bridgarr', 'version update upgrade release changelog bug report'],
  ['more', 'Back up everything', 'backup export zip download'],
  ['more', 'Recent server messages', 'logs log errors debug diagnostics bug report'],
  ['more', 'Restore from a backup', 'restore import undo zip upload'],
  ['more', 'Open native settings', 'Radarr Sonarr Lidarr Prowlarr Bazarr Overseerr settings native'],
];

function SettingsSearch({ onPick }) {
  const [q, setQ] = useState('');
  const terms = q.toLowerCase().split(/\s+/).filter(Boolean);
  const hits = terms.length ? SETTINGS_INDEX.filter(([, label, kw]) => terms.every((t) => `${label} ${kw}`.toLowerCase().includes(t))) : [];
  return (
    <div className="settings-search">
      <input placeholder="Search settings…" value={q} onChange={(e) => setQ(e.target.value)} />
      {terms.length > 0 && (
        <ul className="settings-hits">
          {hits.length ? (
            hits.map(([tab, label]) => (
              <li key={label}>
                <button
                  onClick={() => {
                    onPick(tab);
                    setQ('');
                  }}
                >
                  {label}
                </button>
              </li>
            ))
          ) : (
            <li className="muted small">No matching settings</li>
          )}
        </ul>
      )}
    </div>
  );
}

export default function Settings() {
  const [tab, setTab] = useQueryParam('tab', 'users');
  const tabs = [
    { id: 'users', label: 'Users' },
    { id: 'invites', label: 'Invites' },
    { id: 'apps', label: 'Apps' },
    { id: 'notify', label: 'Notifications' },
    { id: 'indexers', label: 'Indexers' },
    { id: 'profiles', label: 'Quality profiles' },
    { id: 'clients', label: 'Download clients' },
    { id: 'roots', label: 'Root folders' },
    { id: 'subs', label: 'Subtitles' },
    { id: 'more', label: 'About & backup' },
  ];
  const Page = { users: UsersTab, invites: InvitesTab, apps: AppsTab, notify: NotificationsTab, indexers: Indexers, profiles: QualityProfiles, clients: DownloadClients, roots: RootFolders, subs: SubtitleLanguages, more: NativeLinks }[tab] || UsersTab;
  return (
    <>
      <PageHeader title="Settings" subtitle="The settings you change most, across all apps">
        <SettingsSearch onPick={setTab} />
      </PageHeader>
      <Tabs tabs={tabs} value={tab} onChange={setTab} />
      <div className="sections">
        <Page />
      </div>
    </>
  );
}
