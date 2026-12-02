import { api, svc, formatBytes, relTime, safeUrl } from '../api.js';
import Icon from '../components/icons.jsx';
import {
  Badge,
  Card,
  Empty,
  OpenNative,
  PageHeader,
  Progress,
  ServiceErrors,
  Spinner,
  settle,
  useAction,
  useApp,
  useAsync,
} from '../components/ui.jsx';

const TYPE_KIND = { error: 'err', warning: 'warn', notice: 'info', ok: 'ok' };

function Issues() {
  const { has } = useApp();
  const { data, loading, reload } = useAsync(
    () =>
      settle({
        ...(has('radarr') && { Radarr: svc('radarr', '/health') }),
        ...(has('sonarr') && { Sonarr: svc('sonarr', '/health') }),
        ...(has('lidarr') && { Lidarr: svc('lidarr', '/health') }),
        ...(has('prowlarr') && { Prowlarr: svc('prowlarr', '/health') }),
        ...(has('bazarr') && { Bazarr: svc('bazarr', '/system/health') }),
        ...(has('tautulli') && { Tautulli: api('/watch/health') }),
      }),
    [],
  );
  if (loading && !data) return <Spinner />;
  const rows = [];
  for (const [source, list] of Object.entries(data?.data || {})) {
    const items = source === 'Bazarr' ? list?.data || [] : source === 'Tautulli' ? list?.issues || [] : list || [];
    for (const i of items)
      rows.push(
        source === 'Bazarr'
          ? { source, type: 'warning', message: `${i.object}: ${i.issue}` }
          : { source, type: i.type, message: i.message, wikiUrl: i.wikiUrl },
      );
  }
  const order = { error: 0, warning: 1, notice: 2 };
  rows.sort((a, b) => (order[a.type] ?? 3) - (order[b.type] ?? 3));
  return (
    <Card title="Health checks" actions={<button className="btn ghost small" onClick={() => reload()}>Re-check</button>}>
      <ServiceErrors errors={data?.errors} />
      {!rows.length ? (
        <Empty>✓ No health issues reported.</Empty>
      ) : (
        <ul className="list">
          {rows.map((r, i) => (
            <li key={i} className="list-row">
              <Badge kind={TYPE_KIND[r.type] || 'neutral'}>{r.type}</Badge>
              <strong className="nowrap">{r.source}</strong>
              <span className="grow">{r.message}</span>
              {safeUrl(r.wikiUrl) && (
                <a className="small" href={safeUrl(r.wikiUrl)} target="_blank" rel="noreferrer">
                  Help ↗
                </a>
              )}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function Disks() {
  const { has } = useApp();
  const { data, loading } = useAsync(
    () =>
      settle({
        ...(has('radarr') && { Radarr: svc('radarr', '/diskspace') }),
        ...(has('sonarr') && { Sonarr: svc('sonarr', '/diskspace') }),
        ...(has('lidarr') && { Lidarr: svc('lidarr', '/diskspace') }),
      }),
    [],
  );
  if (loading && !data) return <Spinner />;
  const disks = new Map();
  for (const [source, list] of Object.entries(data?.data || {}))
    for (const d of list || []) {
      const prev = disks.get(d.path);
      disks.set(d.path, { ...d, sources: [...(prev?.sources || []), source] });
    }
  return (
    <Card title="Disk space">
      <ServiceErrors errors={data?.errors} />
      {!disks.size ? (
        <Empty>No disks reported.</Empty>
      ) : (
        <ul className="list">
          {[...disks.values()].map((d) => {
            const used = d.totalSpace ? ((d.totalSpace - d.freeSpace) / d.totalSpace) * 100 : 0;
            return (
              <li key={d.path} className="list-row">
                <div className="grow">
                  <div className="row-title">
                    {d.path} {d.label && <span className="muted">({d.label})</span>}
                  </div>
                  <Progress value={used} />
                </div>
                <div className={`small right ${used > 90 ? 'err-text' : 'muted'}`}>
                  {formatBytes(d.freeSpace)} free
                  <br />
                  of {formatBytes(d.totalSpace)}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}

function Indexers() {
  const { has } = useApp();
  const { data, loading } = useAsync(async () => {
    if (!has('prowlarr')) return null;
    const [indexers, status] = await Promise.all([svc('prowlarr', '/indexer'), svc('prowlarr', '/indexerstatus')]);
    return { indexers, status };
  }, []);
  if (!has('prowlarr')) return null;
  if (loading && !data) return <Spinner />;
  const statusById = new Map((data?.status || []).map((s) => [s.indexerId, s]));
  const failing = (data?.indexers || []).filter((i) => statusById.get(i.id)?.disabledTill);
  const enabled = (data?.indexers || []).filter((i) => i.enable).length;
  return (
    <Card title="Indexers (Prowlarr)" actions={<OpenNative service="prowlarr" path="/" />}>
      <p className="muted">
        {enabled} of {data?.indexers?.length || 0} enabled · {failing.length} temporarily disabled after failures
      </p>
      {failing.length > 0 && (
        <ul className="list">
          {failing.map((i) => {
            const s = statusById.get(i.id);
            return (
              <li key={i.id} className="list-row">
                <Badge kind="warn">Backing off</Badge>
                <span className="grow">{i.name}</span>
                <span className="muted small">retries {relTime(s.disabledTill)}</span>
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}

function Subtitles() {
  const { has } = useApp();
  const [busy, run] = useAction();
  const { data, loading } = useAsync(async () => {
    if (!has('bazarr')) return null;
    return settle({
      badges: svc('bazarr', '/badges'),
      providers: svc('bazarr', '/providers'),
      movies: svc('bazarr', '/movies/wanted', { query: { start: 0, length: 10 } }),
      episodes: svc('bazarr', '/episodes/wanted', { query: { start: 0, length: 10 } }),
    });
  }, []);
  if (!has('bazarr')) return null;
  if (loading && !data) return <Spinner />;
  const d = data?.data || {};
  const throttled = (d.providers?.data || []).filter((p) => p.status && p.status !== 'Good');
  const searchAll = (taskid) =>
    run(taskid, () => svc('bazarr', '/system/tasks', { method: 'POST', query: { taskid } }), 'Bazarr task started');

  return (
    <Card title="Subtitles (Bazarr)" actions={<OpenNative service="bazarr" path="/" />}>
      <ServiceErrors errors={data?.errors} />
      <div className="stat-row compact">
        <div className="stat">
          <span className="stat-num">{d.badges?.movies ?? '—'}</span>
          <span className="muted">Movies missing subs</span>
        </div>
        <div className="stat">
          <span className="stat-num">{d.badges?.episodes ?? '—'}</span>
          <span className="muted">Episodes missing subs</span>
        </div>
        <div className="stat">
          <span className={`stat-num ${throttled.length ? 'warn' : 'ok'}`}>{throttled.length}</span>
          <span className="muted">Throttled providers</span>
        </div>
      </div>
      {throttled.length > 0 && (
        <ul className="list">
          {throttled.map((p) => (
            <li key={p.name} className="list-row">
              <Badge kind="warn">{p.status}</Badge>
              <span className="grow">{p.name}</span>
              <span className="muted small">{p.retry}</span>
            </li>
          ))}
        </ul>
      )}
      <div className="grid-2 tight">
        <div>
          <div className="label">Wanted movies</div>
          <ul className="list dense">
            {(d.movies?.data || []).map((m) => (
              <li key={m.radarrId}>
                {m.title} <span className="muted small">— {(m.missing_subtitles || []).map((s) => s.name).join(', ')}</span>
              </li>
            ))}
            {!d.movies?.data?.length && <li className="muted">None</li>}
          </ul>
        </div>
        <div>
          <div className="label">Wanted episodes</div>
          <ul className="list dense">
            {(d.episodes?.data || []).map((e) => (
              <li key={e.sonarrEpisodeId}>
                {e.seriesTitle} {e.episode_number}{' '}
                <span className="muted small">— {(e.missing_subtitles || []).map((s) => s.name).join(', ')}</span>
              </li>
            ))}
            {!d.episodes?.data?.length && <li className="muted">None</li>}
          </ul>
        </div>
      </div>
      <div className="row gap wrap">
        <button className="btn small" disabled={!!busy} onClick={() => searchAll('wanted_search_missing_subtitles_movies')}>
          Search all wanted movies
        </button>
        <button className="btn small" disabled={!!busy} onClick={() => searchAll('wanted_search_missing_subtitles_series')}>
          Search all wanted episodes
        </button>
      </div>
    </Card>
  );
}

// "1.5.2" vs "v1.5.10": numeric parts compared in order; anything after a dash (beta) sorts lower.
function cmpVersion(a, b) {
  const parse = (v) => String(v || '').replace(/^v/, '').split('-');
  const [pa, ta] = parse(a);
  const [pb, tb] = parse(b);
  const na = pa.split('.').map(Number);
  const nb = pb.split('.').map(Number);
  for (let i = 0; i < Math.max(na.length, nb.length); i++) {
    const d = (na[i] || 0) - (nb[i] || 0);
    if (d) return d;
  }
  if (ta && tb) return ta.localeCompare(tb, undefined, { numeric: true });
  return ta && !tb ? -1 : !ta && tb ? 1 : 0;
}

/** Bazarr: /system/releases lists releases for its branch, newest first; `current` marks the running one. */
function bazarrUpdate(status, releases) {
  const current = status?.data?.bazarr_version || null;
  const list = (releases?.data || []).filter((r) => r?.name);
  const onBeta = /-/.test(current || '');
  const latest = list.find((r) => onBeta || !r.prerelease);
  const available = !!(current && latest && !latest.current && cmpVersion(latest.name, current) > 0);
  return { label: 'Bazarr', current, latest: latest?.name?.replace(/^v/, '') || null, available };
}

const ARR_APPS = [
  ['radarr', 'Radarr'],
  ['sonarr', 'Sonarr'],
  ['lidarr', 'Lidarr'],
  ['prowlarr', 'Prowlarr'],
];

function Jobs() {
  const { has } = useApp();
  const apps = ARR_APPS.filter(([id]) => has(id));
  const { data, loading } = useAsync(
    () => settle(Object.fromEntries(apps.flatMap(([id]) => [[`${id}:cmd`, svc(id, '/command')], [`${id}:task`, svc(id, '/system/task')]]))),
    [],
    { interval: 15000 },
  );
  if (loading && !data) return <Spinner />;
  const running = [];
  const upcoming = [];
  for (const [id, label] of apps) {
    for (const c of data?.data?.[`${id}:cmd`] || [])
      if (['started', 'queued'].includes(c.status)) running.push({ app: label, name: c.commandName || c.name, status: c.status, at: c.started || c.queued });
    for (const t of data?.data?.[`${id}:task`] || []) upcoming.push({ app: label, name: t.name, next: t.nextExecution, last: t.lastExecution });
  }
  upcoming.sort((a, b) => new Date(a.next) - new Date(b.next));
  return (
    <Card title="Jobs">
      <div className="label">Running now</div>
      {!running.length ? (
        <div className="muted small">Nothing running.</div>
      ) : (
        <ul className="list dense">
          {running.map((j, i) => (
            <li key={i} className="list-row">
              <Badge kind={j.status === 'started' ? 'info' : 'neutral'}>{j.status}</Badge>
              <strong className="nowrap">{j.app}</strong>
              <span className="grow">{j.name}</span>
              <span className="muted small">{relTime(j.at)}</span>
            </li>
          ))}
        </ul>
      )}
      <div className="label">Coming up</div>
      <ul className="list dense">
        {upcoming.slice(0, 8).map((t, i) => (
          <li key={i} className="list-row">
            <strong className="nowrap">{t.app}</strong>
            <span className="grow">{t.name}</span>
            <span className="muted small" title={t.last ? `Last ran ${relTime(t.last)}` : ''}>
              {relTime(t.next)}
            </span>
          </li>
        ))}
      </ul>
    </Card>
  );
}

function Updates() {
  const { has } = useApp();
  const apps = ARR_APPS.filter(([id]) => has(id));
  const { data, loading } = useAsync(
    () =>
      settle({
        ...Object.fromEntries(apps.map(([id]) => [id, svc(id, '/update')])),
        ...(has('overseerr') && { overseerr: svc('overseerr', '/status') }),
        ...(has('tautulli') && { tautulli: api('/watch/health') }),
        ...(has('bazarr') && { bazarrStatus: svc('bazarr', '/system/status'), bazarrReleases: svc('bazarr', '/system/releases') }),
      }),
    [],
  );
  if (loading && !data) return <Spinner />;
  const rows = apps.map(([id, label]) => {
    const list = data?.data?.[id];
    if (!list) return { label, state: data?.errors?.[id] ? 'unknown' : 'n/a' };
    const installed = list.find((u) => u.installed);
    const latest = list[0];
    const available = latest && !latest.installed && latest.installable !== false && (!installed || latest.version !== installed.version);
    return { label, current: installed?.version, latest: latest?.version, available, changes: latest?.changes };
  });
  if (data?.data?.overseerr) {
    const o = data.data.overseerr;
    rows.push({ label: 'Overseerr', current: o.version, available: !!o.updateAvailable, latest: o.updateAvailable ? `${o.commitsBehind || 'new'} commits ahead` : o.version });
  }
  if (has('bazarr')) {
    const st = data?.data?.bazarrStatus;
    rows.push(st ? bazarrUpdate(st, data?.data?.bazarrReleases) : { label: 'Bazarr', state: 'unknown' });
  }
  if (has('tautulli')) {
    const t = data?.data?.tautulli;
    if (!t) rows.push({ label: 'Tautulli', state: 'unknown' });
    else
      rows.push({
        label: 'Tautulli',
        current: t.version,
        available: !!t.update?.available,
        latest: t.update?.latest || null,
        hint: t.update?.available && t.installType === 'docker' ? 'Pull the new image to update' : null,
      });
  }
  return (
    <Card title="Updates">
      <ul className="list">
        {rows.map((r) => (
          <li key={r.label} className="list-row">
            <strong className="nowrap">{r.label}</strong>
            <span className="muted small grow">
              {r.current ? `v${r.current}` : r.state === 'unknown' ? 'Couldn’t check' : ''}
              {r.hint ? ` · ${r.hint}` : ''}
            </span>
            {r.available ? <Badge kind="warn">{r.latest ? `Update: ${r.latest}` : 'Update available'}</Badge> : r.current ? <Badge kind="ok">Up to date</Badge> : null}
          </li>
        ))}
      </ul>
    </Card>
  );
}

function Services() {
  const { services } = useApp();
  const { data, loading } = useAsync(() => api('/status'), [], { interval: 30000 });
  if (loading && !data) return <Spinner />;
  return (
    <Card title="Services">
      <table className="table">
        <thead>
          <tr>
            <th>Service</th>
            <th>Status</th>
            <th>Version</th>
            <th>Latency</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {(data || []).map((s) => (
            <tr key={s.id}>
              <td>{s.label}</td>
              <td>{s.up ? <Badge kind="ok">Up</Badge> : <Badge kind="err">{s.error || 'Down'}</Badge>}</td>
              <td>{s.version || '—'}</td>
              <td>{s.latencyMs != null ? `${s.latencyMs} ms` : '—'}</td>
              <td className="right">
                {services.find((x) => x.id === s.id)?.publicUrl && <OpenNative service={s.id} path="/" />}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
}

const SEC_ICON = { bad: 'x', warn: 'info', info: 'info', ok: 'check' };
function Security() {
  const { data } = useAsync(() => api('/security/check'), []);
  if (!data) return null;
  const problems = data.items.filter((i) => i.level === 'bad' || i.level === 'warn').length;
  return (
    <Card title="Security check" actions={problems ? <Badge kind="warn">{problems === 1 ? '1 thing to fix' : `${problems} things to fix`}</Badge> : <Badge kind="ok">Looks good</Badge>}>
      <p className="muted small">Judged from how you're reaching Bridgarr right now ({data.host}). Check again from outside your home once friends can reach it.</p>
      <ul className="sec-list">
        {data.items.map((i) => (
          <li key={i.title} className={`sec-${i.level}`}>
            <Icon name={SEC_ICON[i.level]} size={16} strokeWidth={2.2} />
            <div>
              <div className="row-title wrap-text">{i.title}</div>
              <div className="muted small">{i.detail}</div>
              {i.fix && <div className="sec-fix small">{i.fix}</div>}
            </div>
          </li>
        ))}
      </ul>
    </Card>
  );
}

export default function Health() {
  return (
    <>
      <PageHeader title="Health" subtitle="Everything that needs attention across your apps" />
      <div className="sections">
      <Services />
      <Issues />
      <div className="grid-2">
        <Jobs />
        <Updates />
      </div>
      <div className="grid-2">
        <Disks />
        <Indexers />
      </div>
      <Subtitles />
      <Security />
      </div>
    </>
  );
}
