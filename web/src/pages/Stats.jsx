import { useState } from 'react';
import { api, svc, tmdbImage, relTime, formatBytes, arrPoster } from '../api.js';
import { useTmdbTitle, titleLink } from '../components/media.jsx';
import Icon from '../components/icons.jsx';
import { Link, navigate, useQueryParam } from '../router.jsx';
import { Card, Empty, ErrorBox, NotConfigured, PageHeader, Poster, Spinner, Tabs, useAction, useApp, useAsync } from '../components/ui.jsx';

// What's been watched (from Tautulli), and for admins, what nobody has watched lately.
const RANGES = [
  { id: '7', label: 'Week' },
  { id: '30', label: 'Month' },
  { id: '90', label: '3 months' },
  { id: '365', label: 'Year' },
];
const hours = (s) => (s >= 36000 ? `${Math.round(s / 3600)}` : (s / 3600).toFixed(1).replace(/\.0$/, ''));

function TopTitle({ t, rank }) {
  const d = useTmdbTitle({ mediaType: t.mediaType, tmdbId: t.tmdbId });
  return (
    <li className="top-title">
      <span className="top-rank">{rank}</span>
      <Poster src={tmdbImage(d?.poster, 'w185')} alt={d?.title || t.name || ''} onClick={() => navigate(titleLink({ mediaType: t.mediaType, id: t.tmdbId }))} />
      <Link className="row-title plain" to={titleLink({ mediaType: t.mediaType, id: t.tmdbId })} title={d?.title || t.name}>
        {d?.title || t.name || 'Unknown title'}
      </Link>
      <span className="muted small">
        {t.plays} play{t.plays === 1 ? '' : 's'}
        {t.people > 1 ? ` · ${t.people} people` : ''}
      </span>
    </li>
  );
}

function TopList({ title, items }) {
  return (
    <Card title={title}>
      {items.length ? (
        <ol className="top-list">
          {items.map((t, i) => (
            <TopTitle key={`${t.mediaType}:${t.tmdbId}`} t={t} rank={i + 1} />
          ))}
        </ol>
      ) : (
        <Empty>Nothing watched in this period.</Empty>
      )}
    </Card>
  );
}

function People({ people }) {
  const max = Math.max(1, ...people.map((p) => p.plays));
  return (
    <Card title="Most active people">
      {people.length ? (
        <ul className="people-list">
          {people.map((p) => (
            <li key={p.name}>
              {p.thumb ? <img className="avatar-sm" src={p.thumb} alt="" /> : <span className="avatar-sm">{p.name?.[0]}</span>}
              <div className="grow">
                <div className="row gap">
                  <span className="row-title">{p.name}</span>
                  <span className="muted small">
                    {p.plays} play{p.plays === 1 ? '' : 's'} · {hours(p.seconds)} h
                  </span>
                </div>
                <div className="people-bar">
                  <i style={{ width: `${(p.plays / max) * 100}%` }} />
                </div>
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <Empty>No one has watched anything in this period.</Empty>
      )}
    </Card>
  );
}

function Cleanup() {
  const [type, setType] = useState('movie');
  const [months, setMonths] = useState('6');
  const [result, setResult] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(false);
  const [busy, run] = useAction();
  const find = async (t = type, m = months) => {
    setLoading(true);
    setError(null);
    try {
      setResult(await api('/watch/cleanup', { query: { type: t, months: m } }));
    } catch (e) {
      setError(e);
    } finally {
      setLoading(false);
    }
  };
  const del = (r) => {
    const app = type === 'movie' ? 'Radarr' : 'Sonarr';
    if (!window.confirm(`Delete ${r.title} and its files from ${app}? This frees ${formatBytes(r.size)}. Plex drops it after its next library scan.`)) return;
    run(r.id, () => (type === 'movie' ? svc('radarr', `/movie/${r.id}`, { method: 'DELETE', query: { deleteFiles: true, addImportExclusion: false } }) : svc('sonarr', `/series/${r.id}`, { method: 'DELETE', query: { deleteFiles: true } })), `Deleted ${r.title}`).then(
      (ok) => ok !== undefined && setResult((x) => ({ ...x, rows: x.rows.filter((y) => y.id !== r.id), totalSize: x.totalSize - r.size })),
    );
  };
  return (
    <Card title="Not watched lately">
      <p className="muted measure">Titles on your server that nobody has played in a while, oldest first. Anything added recently is left out. Use it to decide what to delete when space runs low.</p>
      <div className="row gap wrap">
        <div className="seg">
          {[
            ['movie', 'Movies'],
            ['tv', 'Shows'],
          ].map(([v, l]) => (
            <button key={v} className={type === v ? 'active' : ''} onClick={() => (setType(v), result && find(v, months))}>
              {l}
            </button>
          ))}
        </div>
        <label className="row gap small">
          Not played in
          <select value={months} onChange={(e) => (setMonths(e.target.value), result && find(type, e.target.value))}>
            <option value="3">3 months</option>
            <option value="6">6 months</option>
            <option value="12">a year</option>
            <option value="24">2 years</option>
          </select>
        </label>
        <button className="btn primary small" disabled={loading} onClick={() => find()}>
          {loading ? 'Looking…' : result ? 'Refresh' : 'Find titles'}
        </button>
      </div>
      <ErrorBox error={error} />
      {result && (
        <>
          <p className="cleanup-total">
            {result.rows.length ? (
              <>
                <strong>{result.rows.length}</strong> {type === 'movie' ? 'movie' : 'show'}
                {result.rows.length === 1 ? '' : 's'} using <strong>{formatBytes(result.totalSize)}</strong>
              </>
            ) : (
              'Everything has been watched recently.'
            )}
            {result.notInPlex > 0 && <span className="muted small"> · {result.notInPlex} not matched to Plex, so not judged</span>}
          </p>
          {result.rows.length > 0 && (
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Title</th>
                    <th>Last played</th>
                    <th>Plays</th>
                    <th>Added</th>
                    <th>Size</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {result.rows.map((r) => (
                    <tr key={r.id}>
                      <td>
                        <div className="row gap">
                          <Poster src={arrPoster(r)} alt="" />
                          <div>
                            <div className="row-title">{r.title}</div>
                            <div className="muted small">{r.year}</div>
                          </div>
                        </div>
                      </td>
                      <td className="nowrap">{r.lastWatched ? relTime(r.lastWatched) : <span className="muted">Never</span>}</td>
                      <td>{r.plays}</td>
                      <td className="muted small nowrap">{relTime(r.added)}</td>
                      <td className="nowrap">{formatBytes(r.size)}</td>
                      <td className="right nowrap">
                        {r.tmdbId && (
                          <Link className="btn ghost small" to={titleLink({ mediaType: type, id: r.tmdbId })}>
                            Open
                          </Link>
                        )}
                        <button className="btn danger small" disabled={!!busy} onClick={() => del(r)}>
                          Delete
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </Card>
  );
}

export default function Stats() {
  const { has, user } = useApp();
  const [range, setRange] = useQueryParam('range', '30');
  const { data, error, loading } = useAsync(() => (has('tautulli') ? api('/watch/stats', { query: { days: range } }) : Promise.resolve(null)), [range]);
  if (!has('tautulli')) return <NotConfigured name="Tautulli" />;
  return (
    <>
      <PageHeader title="Stats" subtitle="What's been watched on your server" />
      <Tabs tabs={RANGES} value={range} onChange={setRange} />
      <ErrorBox error={error} />
      {loading && !data ? (
        <Spinner />
      ) : (
        data && (
          <div className="sections">
            {data.mine && (
              <div className="my-stats">
                <div>
                  <span className="my-num">{data.mine.plays}</span>
                  <span className="muted">plays by you</span>
                </div>
                <div>
                  <span className="my-num">{hours(data.mine.seconds)}</span>
                  <span className="muted">hours you watched</span>
                </div>
              </div>
            )}
            <div className="grid-2">
              <TopList title="Most watched movies" items={data.movies} />
              <TopList title="Most watched shows" items={data.shows} />
            </div>
            {user.isAdmin && data.people && <People people={data.people} />}
            {user.isAdmin && (has('radarr') || has('sonarr')) && <Cleanup />}
          </div>
        )
      )}
    </>
  );
}
