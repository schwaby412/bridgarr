import { svc, episodeCode, formatBytes, relTime } from '../api.js';
import { loadQueue } from '../data.js';
import { useQueryParam } from '../router.jsx';
import {
  Badge,
  Empty,
  PageHeader,
  Progress,
  ServiceErrors,
  Spinner,
  Tabs,
  settle,
  useAction,
  useApp,
  useAsync,
} from '../components/ui.jsx';

const STATE_KIND = { ok: 'ok', warning: 'warn', error: 'err' };

function Queue() {
  const { has, user } = useApp();
  const [busy, run] = useAction();
  const { data, loading, reload } = useAsync(() => loadQueue(has), [], { interval: 10000 });

  const remove = (q, blocklist) =>
    run(
      q.key,
      () =>
        svc(q.service, `/queue/${q.id}`, {
          method: 'DELETE',
          query: { removeFromClient: 'true', blocklist: String(blocklist) },
        }),
      blocklist ? 'Removed and blocklisted' : 'Removed from queue',
    ).then(() => reload(true));

  if (loading && !data) return <Spinner />;
  const items = data?.items || [];
  return (
    <>
      <ServiceErrors errors={data?.errors} />
      {!items.length ? (
        <Empty>Nothing in the queue.</Empty>
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Title</th>
                <th>Quality</th>
                <th style={{ width: '22%' }}>Progress</th>
                <th>Size</th>
                <th>Time left</th>
                <th>Client</th>
                {user.isAdmin && <th />}
              </tr>
            </thead>
            <tbody>
              {items.map((q) => (
                <tr key={q.key}>
                  <td>
                    <div className="row gap">
                      <Badge kind={q.service === 'radarr' ? 'info' : 'neutral'}>{{ radarr: 'Movie', sonarr: 'TV', lidarr: 'Music' }[q.service]}</Badge>
                      <div>
                        <div className="row-title">{q.title}</div>
                        <div className="muted small ellipsis" title={q.release}>
                          {q.release}
                        </div>
                        {q.warnings.length > 0 && (
                          <div className={`small ${STATE_KIND[q.health] || 'warn'}-text`}>{q.warnings.join(' · ')}</div>
                        )}
                      </div>
                    </div>
                  </td>
                  <td>{q.quality || '—'}</td>
                  <td>
                    <Progress value={q.progress} />
                    <div className="muted small">
                      {q.progress.toFixed(1)}% · {q.state || q.status}
                    </div>
                  </td>
                  <td>{formatBytes(q.size)}</td>
                  <td>{q.timeleft || (q.eta ? relTime(q.eta) : '—')}</td>
                  <td className="muted small">
                    {q.client || '—'}
                    <br />
                    {q.indexer}
                  </td>
                  {user.isAdmin && (
                    <td className="nowrap">
                      <button className="btn ghost small" disabled={busy === q.key} onClick={() => remove(q, false)}>
                        Remove
                      </button>
                      <button
                        className="btn danger small"
                        disabled={busy === q.key}
                        onClick={() => remove(q, true)}
                        title="Remove and blocklist this release so it won't be grabbed again"
                      >
                        Blocklist
                      </button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

const EVENT_LABEL = {
  grabbed: ['Grabbed', 'info'],
  downloadFolderImported: ['Imported', 'ok'],
  movieFileImported: ['Imported', 'ok'],
  episodeFileImported: ['Imported', 'ok'],
  downloadFailed: ['Failed', 'err'],
  downloadIgnored: ['Ignored', 'neutral'],
  movieFileDeleted: ['Deleted', 'neutral'],
  episodeFileDeleted: ['Deleted', 'neutral'],
  movieFileRenamed: ['Renamed', 'neutral'],
  episodeFileRenamed: ['Renamed', 'neutral'],
};

function History() {
  const { has } = useApp();
  const { data, loading } = useAsync(async () => {
    const q = { page: 1, pageSize: 50, sortKey: 'date', sortDirection: 'descending' };
    const { data: d, errors } = await settle({
      ...(has('radarr') && { Radarr: svc('radarr', '/history', { query: { ...q, includeMovie: 'true' } }) }),
      ...(has('sonarr') && {
        Sonarr: svc('sonarr', '/history', { query: { ...q, includeSeries: 'true', includeEpisode: 'true' } }),
      }),
    });
    const rows = [
      ...(d.Radarr?.records || []).map((h) => ({ ...h, kind: 'movie', name: h.movie?.title })),
      ...(d.Sonarr?.records || []).map((h) => ({
        ...h,
        kind: 'tv',
        name: h.series ? `${h.series.title} ${episodeCode(h.episode)}` : h.sourceTitle,
      })),
    ].sort((a, b) => new Date(b.date) - new Date(a.date));
    return { rows, errors };
  }, []);

  if (loading && !data) return <Spinner />;
  return (
    <>
      <ServiceErrors errors={data?.errors} />
      {!data?.rows.length ? (
        <Empty>No history.</Empty>
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Event</th>
                <th>Title</th>
                <th>Quality</th>
                <th>When</th>
              </tr>
            </thead>
            <tbody>
              {data.rows.slice(0, 80).map((h) => {
                const [label, kind] = EVENT_LABEL[h.eventType] || [h.eventType, 'neutral'];
                return (
                  <tr key={`${h.kind}-${h.id}`}>
                    <td>
                      <Badge kind={kind}>{label}</Badge>
                    </td>
                    <td>
                      <div className="row-title">{h.name || h.sourceTitle}</div>
                      <div className="muted small ellipsis" title={h.sourceTitle}>
                        {h.sourceTitle}
                      </div>
                    </td>
                    <td>{h.quality?.quality?.name || '—'}</td>
                    <td className="muted small nowrap" title={new Date(h.date).toLocaleString()}>
                      {relTime(h.date)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

export default function Activity() {
  const { user } = useApp();
  const [tab, setTab] = useQueryParam('tab', 'queue');
  const tabs = [{ id: 'queue', label: 'Queue' }, user.isAdmin && { id: 'history', label: 'History' }].filter(Boolean);
  return (
    <>
      <PageHeader title="Activity" subtitle="Everything downloading, refreshed every 10 seconds" />
      <Tabs tabs={tabs} value={tab} onChange={setTab} />
      {tab === 'history' && user.isAdmin ? <History /> : <Queue />}
    </>
  );
}
