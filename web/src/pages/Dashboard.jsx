import { api, svc, formatBytes, relTime } from '../api.js';
import { loadCalendar, loadQueue } from '../data.js';
import { Link } from '../router.jsx';
import { Spotlight } from '../components/media.jsx';
import { Badge, Card, Empty, PageHeader, Progress, Spinner, settle, useApp, useAsync } from '../components/ui.jsx';

function StatusTiles() {
  const { data, loading } = useAsync(() => api('/status'), [], { interval: 30000 });
  if (loading && !data) return <Spinner />;
  if (!data?.length) return <Empty>No services configured yet.</Empty>;
  return (
    <div className="tiles">
      {data.map((s) => (
        <div key={s.id} className={`tile ${s.up ? 'up' : 'down'}`}>
          <div className="tile-top">
            <span className={`dot ${s.up ? 'ok' : 'err'}`} />
            <strong>{s.label}</strong>
          </div>
          <div className="muted small">
            {s.up ? `v${s.version || '?'} · ${s.latencyMs} ms` : s.error || 'Down'}
          </div>
        </div>
      ))}
    </div>
  );
}

function AdminSummary() {
  const { has } = useApp();
  const { data } = useAsync(
    async () =>
      settle({
        radarrHealth: has('radarr') ? svc('radarr', '/health') : Promise.resolve([]),
        sonarrHealth: has('sonarr') ? svc('sonarr', '/health') : Promise.resolve([]),
        prowlarrHealth: has('prowlarr') ? svc('prowlarr', '/health') : Promise.resolve([]),
        requests: has('overseerr') ? svc('overseerr', '/request/count') : Promise.resolve(null),
        radarrDisk: has('radarr') ? svc('radarr', '/diskspace') : Promise.resolve([]),
        sonarrDisk: has('sonarr') ? svc('sonarr', '/diskspace') : Promise.resolve([]),
        bazarr: has('bazarr') ? svc('bazarr', '/badges') : Promise.resolve(null),
      }),
    [],
    { interval: 60000 },
  );
  if (!data) return null;
  const d = data.data;
  const issues = [...(d.radarrHealth || []), ...(d.sonarrHealth || []), ...(d.prowlarrHealth || [])];
  const errors = issues.filter((i) => i.type === 'error').length;
  const disks = new Map();
  for (const x of [...(d.radarrDisk || []), ...(d.sonarrDisk || [])]) disks.set(x.path, x);
  const lowest = [...disks.values()].sort((a, b) => a.freeSpace / a.totalSpace - b.freeSpace / b.totalSpace)[0];

  return (
    <div className="stat-row">
      <Link to="/requests?filter=pending" className="stat">
        <span className="stat-num">{d.requests?.pending ?? '—'}</span>
        <span className="muted">Pending requests</span>
      </Link>
      <Link to="/health" className="stat">
        <span className={`stat-num ${errors ? 'err' : issues.length ? 'warn' : 'ok'}`}>{issues.length}</span>
        <span className="muted">Health issues{errors ? ` (${errors} error${errors === 1 ? '' : 's'})` : ''}</span>
      </Link>
      <Link to="/health" className="stat">
        <span className="stat-num">{d.bazarr ? (d.bazarr.movies || 0) + (d.bazarr.episodes || 0) : '—'}</span>
        <span className="muted">Missing subtitles</span>
      </Link>
      <Link to="/health" className="stat">
        <span className="stat-num">{lowest ? formatBytes(lowest.freeSpace) : '—'}</span>
        <span className="muted">Lowest free disk{lowest ? ` (${lowest.label || lowest.path})` : ''}</span>
      </Link>
    </div>
  );
}

function QueuePreview() {
  const { has } = useApp();
  const { data, loading } = useAsync(() => loadQueue(has), [], { interval: 10000 });
  if (loading && !data) return <Spinner />;
  const items = data?.items || [];
  if (!items.length) return <Empty>Nothing downloading.</Empty>;
  return (
    <ul className="list">
      {items.slice(0, 6).map((q) => (
        <li key={q.key} className="list-row">
          <div className="grow">
            <div className="row-title">{q.title}</div>
            <Progress value={q.progress} />
          </div>
          <div className="muted small right">
            {q.progress.toFixed(0)}%<br />
            {q.timeleft || q.status}
          </div>
        </li>
      ))}
      {items.length > 6 && (
        <li className="muted small">
          <Link to="/activity">+{items.length - 6} more</Link>
        </li>
      )}
    </ul>
  );
}

function UpcomingPreview() {
  const { has } = useApp();
  const { data, loading } = useAsync(() => {
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    const end = new Date(start.getTime() + 7 * 86400000);
    return loadCalendar(start, end, has);
  }, []);
  if (loading && !data) return <Spinner />;
  const events = data?.events || [];
  if (!events.length) return <Empty>Nothing scheduled this week.</Empty>;
  return (
    <ul className="list">
      {events.slice(0, 8).map((e) => (
        <li key={e.key} className="list-row">
          <Badge kind={e.kind === 'movie' ? 'info' : 'neutral'}>{{ movie: 'Movie', episode: 'TV', album: 'Music' }[e.kind]}</Badge>
          <div className="grow">
            <div className="row-title">{e.title}</div>
            <div className="muted small">{e.subtitle}</div>
          </div>
          <div className="muted small right">
            {e.date.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })}
            <br />
            {e.hasFile ? <Badge kind="ok">Downloaded</Badge> : relTime(e.date)}
          </div>
        </li>
      ))}
    </ul>
  );
}

function Greeting() {
  const { user, has } = useApp();
  const { data } = useAsync(() => (has('overseerr') ? svc('overseerr', '/discover/trending', { query: { page: 1 } }).catch(() => null) : null), []);
  const h = new Date().getHours();
  const hello = h < 5 ? 'Up late' : h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
  return (
    <Spotlight items={data?.results} compact>
      <span className="eyebrow">{new Date().toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })}</span>
      <h2>
        {hello}, {user.username}
      </h2>
      <p className="muted">Here’s what’s happening across your apps.</p>
    </Spotlight>
  );
}

export default function Dashboard() {
  const { user } = useApp();
  return (
    <>
      <Greeting />
      <StatusTiles />
      {user.isAdmin && <AdminSummary />}
      <div className="grid-2">
        <Card title="Downloading" actions={<Link to="/activity" className="btn ghost small">View all</Link>}>
          <QueuePreview />
        </Card>
        <Card title="Coming up this week" actions={<Link to="/calendar" className="btn ghost small">Calendar</Link>}>
          <UpcomingPreview />
        </Card>
      </div>
    </>
  );
}
