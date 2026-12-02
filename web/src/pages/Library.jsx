import { useMemo, useState } from 'react';
import { api, svc, arrPoster, formatBytes, relTime } from '../api.js';
import { useQueryParam } from '../router.jsx';
import InteractiveSearch from '../components/InteractiveSearch.jsx';
import Icon from '../components/icons.jsx';
import { useAmbient } from '../ambient.js';
import {
  Badge,
  Card,
  Empty,
  ErrorBox,
  Modal,
  NotConfigured,
  OpenNative,
  PageHeader,
  Poster,
  Progress,
  Spinner,
  SkeletonCards,
  Tabs,
  Toggle,
  settle,
  useAction,
  useApp,
  useAsync,
} from '../components/ui.jsx';

const PAGE = 120;
const KINDS = {
  movies: { service: 'radarr', path: '/movie', idKey: 'movieIds', label: 'Movies', noun: 'movie' },
  series: { service: 'sonarr', path: '/series', idKey: 'seriesIds', label: 'Series', noun: 'series' },
  music: { service: 'lidarr', path: '/artist', idKey: 'artistIds', label: 'Music', noun: 'artist' },
};
const nameOf = (x) => x.title || x.artistName || '';
const sizeOf = (x) => x.sizeOnDisk ?? x.statistics?.sizeOnDisk ?? 0;
const posterOf = (x) => arrPoster(x) || x.images?.find((i) => i.coverType === 'cover')?.remoteUrl || null;

function itemState(kind, x) {
  if (kind === 'movies') {
    if (x.hasFile) return ['Downloaded', 'ok'];
    if (!x.monitored) return ['Unmonitored', 'neutral'];
    return x.isAvailable ? ['Missing', 'err'] : ['Not released', 'info'];
  }
  const s = x.statistics || {};
  const have = kind === 'music' ? s.trackFileCount : s.episodeFileCount;
  const total = kind === 'music' ? s.trackCount : s.episodeCount;
  if (!x.monitored) return ['Unmonitored', 'neutral'];
  if (total && have >= total) return ['Complete', 'ok'];
  if (have > 0) return [`${have}/${total}`, 'info'];
  return total ? ['Missing', 'err'] : ['Upcoming', 'info'];
}

// ---------- stats ----------
function Stats({ kind, items, profiles }) {
  const total = items.reduce((a, x) => a + sizeOf(x), 0);
  const counts = { have: 0, missing: 0, unmonitored: 0 };
  for (const x of items) {
    const [l] = itemState(kind, x);
    if (l === 'Downloaded' || l === 'Complete') counts.have++;
    else if (l === 'Unmonitored') counts.unmonitored++;
    else if (l === 'Missing' || /\//.test(l)) counts.missing++;
  }
  const by = (fn) => {
    const m = new Map();
    for (const x of items) {
      const k = fn(x);
      if (!k) continue;
      const v = m.get(k) || { n: 0, size: 0 };
      v.n++;
      v.size += sizeOf(x);
      m.set(k, v);
    }
    return [...m.entries()].sort((a, b) => b[1].size - a[1].size).slice(0, 6);
  };
  const profileName = (id) => profiles?.find((p) => p.id === id)?.name;
  const breakdown =
    kind === 'movies' ? ['By file quality', by((x) => x.movieFile?.quality?.quality?.name)] : ['By quality profile', by((x) => profileName(x.qualityProfileId))];
  const folders = by((x) => x.rootFolderPath || (x.path || '').split('/').slice(0, -1).join('/'));
  const max = Math.max(1, ...breakdown[1].map(([, v]) => v.size), ...folders.map(([, v]) => v.size));
  const Bars = ({ rows }) => (
    <ul className="list dense">
      {rows.map(([k, v]) => (
        <li key={k}>
          <div className="row gap">
            <span className="grow ellipsis">{k}</span>
            <span className="muted small">
              {v.n} · {formatBytes(v.size)}
            </span>
          </div>
          <Progress value={(v.size / max) * 100} />
        </li>
      ))}
    </ul>
  );
  return (
    <Card>
      <div className="stat-row compact">
        <div className="stat">
          <span className="stat-num">{items.length}</span>
          <span className="muted">{KINDS[kind].label}</span>
        </div>
        <div className="stat">
          <span className="stat-num ok">{counts.have}</span>
          <span className="muted">Complete</span>
        </div>
        <div className="stat">
          <span className="stat-num err">{counts.missing}</span>
          <span className="muted">Missing something</span>
        </div>
        <div className="stat">
          <span className="stat-num">{formatBytes(total)}</span>
          <span className="muted">On disk</span>
        </div>
      </div>
      <div className="grid-2 tight">
        <div>
          <div className="label">{breakdown[0]}</div>
          <Bars rows={breakdown[1]} />
        </div>
        <div>
          <div className="label">By folder</div>
          <Bars rows={folders} />
        </div>
      </div>
    </Card>
  );
}

// ---------- rename ----------
function RenameModal({ kind, item, onClose }) {
  const service = KINDS[kind].service;
  const [busy, run] = useAction();
  const { data, error, loading } = useAsync(() => svc(service, '/rename', { query: kind === 'movies' ? { movieId: item.id } : { seriesId: item.id } }), [item.id]);
  const files = data || [];
  const apply = () =>
    run(
      'r',
      () =>
        svc(service, '/command', {
          method: 'POST',
          body:
            kind === 'movies'
              ? { name: 'RenameFiles', movieId: item.id, files: files.map((f) => f.movieFileId) }
              : { name: 'RenameFiles', seriesId: item.id, files: files.map((f) => f.episodeFileId) },
        }),
      `Renaming ${files.length} file${files.length === 1 ? '' : 's'}`,
    ).then((r) => r && onClose());
  return (
    <Modal
      title={`Rename files: ${item.title}`}
      onClose={onClose}
      wide
      footer={
        <>
          <button className="btn ghost" onClick={onClose}>
            Cancel
          </button>
          <button className="btn primary" disabled={!files.length || !!busy} onClick={apply}>
            Rename {files.length} file{files.length === 1 ? '' : 's'}
          </button>
        </>
      }
    >
      {loading && <Spinner />}
      <ErrorBox error={error} />
      {data && !files.length && <Empty>Every file already matches your naming settings.</Empty>}
      <ul className="list">
        {files.map((f, i) => (
          <li key={i} className="rename">
            <div className="muted small strike">{f.existingPath}</div>
            <div className="small">→ {f.newPath}</div>
          </li>
        ))}
      </ul>
    </Modal>
  );
}

// ---------- detail ----------
function Subtitles({ kind, item }) {
  const { has } = useApp();
  const [busy, run] = useAction();
  const { data, error, loading } = useAsync(async () => {
    if (!has('bazarr') || kind === 'music') return null;
    if (kind === 'movies') {
      const r = await svc('bazarr', '/movies', { query: { 'radarrid[]': item.id } });
      return { missing: r.data?.[0]?.missing_subtitles || [], have: r.data?.[0]?.subtitles || [] };
    }
    const r = await svc('bazarr', '/episodes', { query: { 'seriesid[]': item.id } });
    const eps = r.data || [];
    return { missingEpisodes: eps.filter((e) => e.missing_subtitles?.length).length, totalEpisodes: eps.length };
  }, [kind, item.id]);
  if (!has('bazarr') || kind === 'music') return null;
  const search = () =>
    run(
      'subs',
      () =>
        kind === 'movies'
          ? svc('bazarr', '/movies', { method: 'PATCH', query: { radarrid: item.id, action: 'search-missing' } })
          : svc('bazarr', '/series', { method: 'PATCH', query: { seriesid: item.id, action: 'search-missing' } }),
      'Subtitle search started',
    );
  return (
    <div className="detail-block">
      <div className="label">Subtitles (Bazarr)</div>
      {loading ? (
        <Spinner />
      ) : error ? (
        <ErrorBox error={error} />
      ) : kind === 'movies' ? (
        <div className="row gap wrap">
          {data.have.map((s) => (
            <Badge key={`h${s.code2}${s.forced}${s.hi}`} kind="ok">
              {s.name}
            </Badge>
          ))}
          {data.missing.map((s) => (
            <Badge key={`m${s.code2}`} kind="err">
              Missing {s.name}
            </Badge>
          ))}
          {!data.have.length && !data.missing.length && <span className="muted">No subtitle profile</span>}
        </div>
      ) : (
        <div className="muted">{data.missingEpisodes ? `${data.missingEpisodes} of ${data.totalEpisodes} episodes missing subtitles` : 'No missing subtitles'}</div>
      )}
      <button className="btn small" onClick={search} disabled={!!busy}>
        Search missing subtitles
      </button>
    </div>
  );
}

function DetailModal({ kind, item, profiles, onClose, onChanged }) {
  const { user } = useApp();
  useAmbient(posterOf(item));
  const [busy, run] = useAction();
  const [sub, setSub] = useState(null);
  const { service, idKey } = KINDS[kind];
  const s = item.statistics || {};
  const edit = (patch, msg) => run('edit', () => svc(service, `${KINDS[kind].path}/editor`, { method: 'PUT', body: { [idKey]: [item.id], ...patch } }), msg).then((r) => r && onChanged());
  const command = (body, msg) => run('cmd', () => svc(service, '/command', { method: 'POST', body }), msg);
  const searchCmd = { movies: { name: 'MoviesSearch', movieIds: [item.id] }, series: { name: 'SeriesSearch', seriesId: item.id }, music: { name: 'ArtistSearch', artistId: item.id } }[kind];
  const refreshCmd = { movies: { name: 'RefreshMovie', movieIds: [item.id] }, series: { name: 'RefreshSeries', seriesId: item.id }, music: { name: 'RefreshArtist', artistId: item.id } }[kind];
  const nativePath = { movies: `/movie/${item.tmdbId}`, series: `/series/${item.titleSlug}`, music: `/artist/${item.foreignArtistId}` }[kind];

  return (
    <Modal title={`${nameOf(item)}${item.year ? ` (${item.year})` : ''}`} onClose={onClose} wide>
      <div className="detail">
        <Poster src={posterOf(item)} alt={nameOf(item)} />
        <div className="grow">
          <p className="overview">{item.overview || 'No overview.'}</p>
          <div className="detail-grid">
            <div>
              <div className="label">Status</div>
              <Badge kind={itemState(kind, item)[1]}>{itemState(kind, item)[0]}</Badge>
            </div>
            <div>
              <div className="label">Size on disk</div>
              {formatBytes(sizeOf(item))}
            </div>
            {kind === 'movies' && item.movieFile && (
              <div>
                <div className="label">File quality</div>
                {item.movieFile.quality?.quality?.name}
              </div>
            )}
            {kind !== 'movies' && (
              <div>
                <div className="label">{kind === 'music' ? 'Tracks' : 'Episodes'}</div>
                {kind === 'music' ? `${s.trackFileCount ?? 0} / ${s.trackCount ?? 0}` : `${s.episodeFileCount ?? 0} / ${s.episodeCount ?? 0}`}
                <Progress value={kind === 'music' ? s.percentOfTracks : s.percentOfEpisodes} />
              </div>
            )}
            {kind === 'series' && (
              <div>
                <div className="label">Network</div>
                {item.network || '—'} · {item.status}
              </div>
            )}
            <div>
              <div className="label">Path</div>
              <code className="small">{item.path}</code>
            </div>
          </div>

          {user.isAdmin && (
            <div className="detail-block">
              <div className="label">Manage</div>
              <div className="row gap wrap">
                <Toggle checked={item.monitored} disabled={!!busy} label="Monitored" onChange={(v) => edit({ monitored: v }, v ? 'Now monitored' : 'Unmonitored')} />
                <select value={item.qualityProfileId} disabled={!!busy} onChange={(e) => edit({ qualityProfileId: Number(e.target.value) }, 'Quality profile updated')}>
                  {(profiles || []).map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="row gap wrap">
                <button className="btn primary small" disabled={!!busy} onClick={() => command(searchCmd, 'Search started')}>
                  Search now
                </button>
                {kind !== 'music' && (
                  <button className="btn small" onClick={() => setSub('search')}>
                    Interactive search
                  </button>
                )}
                {kind !== 'music' && (
                  <button className="btn small" onClick={() => setSub('rename')}>
                    Rename files…
                  </button>
                )}
                <button className="btn small" disabled={!!busy} onClick={() => command(refreshCmd, 'Refresh started')}>
                  Refresh & scan
                </button>
                <OpenNative service={service} path={nativePath} />
              </div>
            </div>
          )}
          {user.isAdmin && <Subtitles kind={kind} item={item} />}
        </div>
      </div>
      {sub === 'search' && <InteractiveSearch service={service} item={item} onClose={() => setSub(null)} />}
      {sub === 'rename' && <RenameModal kind={kind} item={item} onClose={() => setSub(null)} />}
    </Modal>
  );
}

// ---------- bulk ----------
function BulkBar({ kind, ids, profiles, onDone, onClear }) {
  const [busy, run] = useAction();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleteFiles, setDeleteFiles] = useState(false);
  const { service, path, idKey, noun } = KINDS[kind];
  const n = ids.length;
  const editor = (patch, msg) => run('e', () => svc(service, `${path}/editor`, { method: 'PUT', body: { [idKey]: ids, ...patch } }), msg).then((r) => r && onDone());
  const search = () =>
    run(
      's',
      async () => {
        if (kind === 'movies') return svc(service, '/command', { method: 'POST', body: { name: 'MoviesSearch', movieIds: ids } });
        for (const id of ids)
          await svc(service, '/command', { method: 'POST', body: kind === 'series' ? { name: 'SeriesSearch', seriesId: id } : { name: 'ArtistSearch', artistId: id } });
        return true;
      },
      `Searching ${n} ${noun}${n === 1 || noun === 'series' ? '' : 's'}`,
    );
  const remove = () =>
    run('d', () => svc(service, `${path}/editor`, { method: 'DELETE', body: { [idKey]: ids, deleteFiles, addImportExclusion: false } }), `Deleted ${n}`).then((r) => {
      setConfirmDelete(false);
      if (r !== undefined) onDone(true);
    });
  return (
    <div className="bulk-bar">
      <strong>{n} selected</strong>
      <button className="btn small" disabled={!n || !!busy} onClick={() => editor({ monitored: true }, 'Monitored')}>
        Monitor
      </button>
      <button className="btn small" disabled={!n || !!busy} onClick={() => editor({ monitored: false }, 'Unmonitored')}>
        Unmonitor
      </button>
      <select disabled={!n || !!busy} value="" onChange={(e) => e.target.value && editor({ qualityProfileId: Number(e.target.value) }, 'Quality profile changed')}>
        <option value="">Set quality profile…</option>
        {(profiles || []).map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
          </option>
        ))}
      </select>
      <button className="btn small" disabled={!n || !!busy} onClick={search}>
        Search
      </button>
      <button className="btn danger small" disabled={!n || !!busy} onClick={() => setConfirmDelete(true)}>
        Delete…
      </button>
      <span className="grow" />
      <button className="btn ghost small" onClick={onClear}>
        Done
      </button>
      {confirmDelete && (
        <Modal
          title={`Delete ${n} ${noun}${n === 1 || noun === 'series' ? '' : 's'}?`}
          onClose={() => setConfirmDelete(false)}
          footer={
            <>
              <button className="btn ghost" onClick={() => setConfirmDelete(false)}>
                Cancel
              </button>
              <button className="btn danger" disabled={!!busy} onClick={remove}>
                Delete
              </button>
            </>
          }
        >
          <p>They'll be removed from {service[0].toUpperCase() + service.slice(1)}.</p>
          <Toggle checked={deleteFiles} onChange={setDeleteFiles} label="Also delete the files from disk (can't be undone)" />
        </Modal>
      )}
    </div>
  );
}

// ---------- page ----------
/** Watched check, or a progress line for something you've started. */
function WatchMark({ w }) {
  if (!w) return null;
  if (w.done)
    return (
      <span className="watch-mark" title="You've watched this">
        <Icon name="check" size={13} strokeWidth={2.6} />
      </span>
    );
  if (w.pct > 0)
    return (
      <span className="watch-progress" title={w.eps ? `${w.eps} episodes watched` : `${w.pct}% watched`}>
        <i style={{ width: `${w.pct}%` }} />
      </span>
    );
  return null;
}

export default function Library() {
  const { has, user, me, setMe } = useApp();
  const available = Object.keys(KINDS).filter((k) => has(KINDS[k].service));
  const [kind, setKind] = useQueryParam('type', available[0] || 'movies');
  const [text, setText] = useState('');
  const [filter, setFilter] = useState('all');
  const [sort, setSort] = useState('title');
  const [limit, setLimit] = useState(PAGE);
  const [selected, setSelected] = useState(null);
  const [picking, setPicking] = useState(null); // Set of ids when in select mode
  const view = me?.prefs?.libraryView || 'posters';
  const showStats = !!me?.prefs?.libraryStats;
  const def = KINDS[kind] || KINDS.movies;

  const savePrefs = async (p) => setMe({ ...me, prefs: await api('/me/prefs', { method: 'PUT', body: p }) });

  // Your own watch status from Tautulli, keyed by TMDB id (movies) and TVDB/TMDB id (shows).
  const { data: watched } = useAsync(() => (has('tautulli') ? api('/watch/library').catch(() => null) : Promise.resolve(null)), []);
  const watchOf = (x) => {
    if (!watched) return null;
    if (kind === 'movies') {
      const w = watched.movies?.[x.tmdbId];
      return w ? { done: !!w.w, pct: w.w ? 100 : w.p } : { done: false, pct: 0 };
    }
    if (kind === 'series') {
      const eps = (watched.shows?.[`tvdb:${x.tvdbId}`] || watched.shows?.[`tmdb:${x.tmdbId}`])?.eps || 0;
      const have = x.statistics?.episodeFileCount || 0;
      return { done: eps > 0 && eps >= have, pct: have ? Math.min(100, Math.round((eps / have) * 100)) : 0, eps };
    }
    return null;
  };

  const { data, error, loading, reload } = useAsync(async () => {
    if (!has(def.service)) return null;
    const { data: d, errors } = await settle({ items: svc(def.service, def.path), profiles: svc(def.service, '/qualityprofile') });
    if (errors.items) throw new Error(errors.items);
    return d;
  }, [kind]);

  const items = useMemo(() => {
    let list = data?.items || [];
    const t = text.trim().toLowerCase();
    if (t) list = list.filter((x) => nameOf(x).toLowerCase().includes(t));
    if (filter !== 'all')
      list = list.filter((x) => {
        const [label] = itemState(kind, x);
        if (filter === 'missing') return label === 'Missing' || /^\d+\/\d+$/.test(label);
        if (filter === 'have') return label === 'Downloaded' || label === 'Complete';
        if (filter === 'monitored') return x.monitored;
        if (filter === 'unmonitored') return !x.monitored;
        if (filter === 'watched') return watchOf(x)?.done;
        if (filter === 'unwatched') return watchOf(x) && !watchOf(x).done && !watchOf(x).pct;
        if (filter === 'inprogress') return watchOf(x) && !watchOf(x).done && watchOf(x).pct > 0;
        return true;
      });
    const by = {
      title: (a, b) => (a.sortTitle || a.sortName || nameOf(a)).localeCompare(b.sortTitle || b.sortName || nameOf(b)),
      added: (a, b) => new Date(b.added) - new Date(a.added),
      year: (a, b) => (b.year || 0) - (a.year || 0),
      size: (a, b) => sizeOf(b) - sizeOf(a),
    };
    return [...list].sort(by[sort]);
  }, [data, text, filter, sort, kind, watched]);

  if (!available.length) return <NotConfigured name="Radarr, Sonarr or Lidarr" />;
  const tabs = available.map((k) => ({ id: k, label: KINDS[k].label, count: kind === k ? data?.items?.length : undefined }));
  const profileName = (id) => data?.profiles?.find((p) => p.id === id)?.name || '—';
  const togglePick = (x) => {
    const next = new Set(picking);
    next.has(x.id) ? next.delete(x.id) : next.add(x.id);
    setPicking(next);
  };
  const open = (x) => (picking ? togglePick(x) : setSelected(x));
  const shown = items.slice(0, limit);

  return (
    <>
      <PageHeader title="Library" />
      <Tabs
        tabs={tabs}
        value={kind}
        onChange={(v) => {
          setKind(v);
          setLimit(PAGE);
          setPicking(null);
        }}
      />
      <div className="toolbar">
        <input placeholder="Filter by name…" value={text} onChange={(e) => setText(e.target.value)} />
        <select value={filter} onChange={(e) => setFilter(e.target.value)}>
          <option value="all">All</option>
          <option value="have">Complete</option>
          <option value="missing">Missing</option>
          <option value="monitored">Monitored</option>
          <option value="unmonitored">Unmonitored</option>
          {watched && kind !== 'music' && (
            <>
              <option value="unwatched">Not watched by me</option>
              <option value="inprogress">Started</option>
              <option value="watched">Watched by me</option>
            </>
          )}
        </select>
        <select value={sort} onChange={(e) => setSort(e.target.value)}>
          <option value="title">Name</option>
          <option value="added">Recently added</option>
          <option value="year">Year</option>
          <option value="size">Size</option>
        </select>
        <div className="seg">
          {[
            ['posters', 'grid', 'Posters'],
            ['rows', 'rows', 'Rows'],
            ['overview', 'overview', 'Overview'],
          ].map(([v, icon, label]) => (
            <button key={v} className={view === v ? 'active' : ''} title={label} onClick={() => savePrefs({ libraryView: v })}>
              <Icon name={icon} size={16} />
            </button>
          ))}
        </div>
        <button className={`btn small ${showStats ? 'primary' : 'ghost'}`} onClick={() => savePrefs({ libraryStats: !showStats })}>
          <Icon name="chart" size={15} /> Stats
        </button>
        {user.isAdmin && (
          <button className={`btn small ${picking ? 'primary' : 'ghost'}`} onClick={() => setPicking(picking ? null : new Set())}>
            <Icon name="select" size={15} /> Select
          </button>
        )}
        <span className="muted small">{items.length} shown</span>
      </div>
      {picking && (
        <div className="row gap small">
          <button className="btn ghost small" onClick={() => setPicking(new Set(items.map((x) => x.id)))}>
            Select all {items.length}
          </button>
          <button className="btn ghost small" onClick={() => setPicking(new Set())}>
            Select none
          </button>
        </div>
      )}
      {showStats && data && <Stats kind={kind} items={data.items} profiles={data.profiles} />}
      <ErrorBox error={error} />
      {loading && !data ? (
        <SkeletonCards count={14} />
      ) : items.length ? (
        <>
          {view === 'rows' ? (
            <div className="table-wrap">
              <table className="table hover">
                <thead>
                  <tr>
                    {picking && <th />}
                    <th>Name</th>
                    <th>Year</th>
                    <th>Status</th>
                    <th>Profile</th>
                    <th>Size</th>
                    <th>Added</th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map((x) => {
                    const [label, k] = itemState(kind, x);
                    return (
                      <tr key={x.id} className={`clickable${picking?.has(x.id) ? ' picked' : ''}`} onClick={() => open(x)}>
                        {picking && (
                          <td>
                            <input type="checkbox" readOnly checked={picking.has(x.id)} />
                          </td>
                        )}
                        <td className="row-title">
                          {nameOf(x)} {watchOf(x)?.done && <Icon name="check" size={13} className="watch-inline" title="Watched" />}
                        </td>
                        <td className="muted">{x.year || '—'}</td>
                        <td>
                          <Badge kind={k}>{label}</Badge>
                        </td>
                        <td className="muted">{profileName(x.qualityProfileId)}</td>
                        <td className="nowrap">{formatBytes(sizeOf(x))}</td>
                        <td className="muted small nowrap">{x.added ? relTime(x.added) : '—'}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : view === 'overview' ? (
            <div className="overview-list">
              {shown.map((x) => {
                const [label, k] = itemState(kind, x);
                return (
                  <div key={x.id} className={`overview-card${picking?.has(x.id) ? ' picked' : ''}`} onClick={() => open(x)}>
                    <Poster src={posterOf(x)} alt={nameOf(x)} />
                    <div className="grow">
                      <div className="row gap">
                        {picking && <input type="checkbox" readOnly checked={picking.has(x.id)} />}
                        <span className="row-title">{nameOf(x)}</span>
                        <span className="muted">{x.year || ''}</span>
                        <Badge kind={k}>{label}</Badge>
                        {watchOf(x)?.done && <Badge kind="ok">Watched</Badge>}
                      </div>
                      <div className="muted small">
                        {profileName(x.qualityProfileId)} · {formatBytes(sizeOf(x))}
                        {x.network ? ` · ${x.network}` : ''}
                        {x.studio ? ` · ${x.studio}` : ''}
                      </div>
                      <p className="small clamp-3">{x.overview}</p>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="media-grid">
              {shown.map((x) => {
                const [label, k] = itemState(kind, x);
                return (
                  <div key={x.id} className={`media-card${picking?.has(x.id) ? ' picked' : ''}`}>
                    <div className="poster-wrap">
                      <Poster src={posterOf(x)} alt={nameOf(x)} onClick={() => open(x)} />
                      <WatchMark w={watchOf(x)} />
                      {picking && <input className="pick-box" type="checkbox" readOnly checked={picking.has(x.id)} onClick={() => togglePick(x)} />}
                    </div>
                    <div className="media-meta">
                      <div className="row-title" title={nameOf(x)}>
                        {nameOf(x)}
                      </div>
                      <div className="row gap">
                        <span className="muted small">{x.year || ''}</span>
                        <Badge kind={k}>{label}</Badge>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
          {items.length > limit && (
            <div className="center">
              <button className="btn" onClick={() => setLimit((l) => l + PAGE)}>
                Show more ({items.length - limit} left)
              </button>
            </div>
          )}
        </>
      ) : (
        <Empty>Nothing matches.</Empty>
      )}
      {picking && (
        <BulkBar
          kind={kind}
          ids={[...picking]}
          profiles={data?.profiles}
          onClear={() => setPicking(null)}
          onDone={(clear) => {
            if (clear) setPicking(new Set());
            reload(true);
          }}
        />
      )}
      {selected && (
        <DetailModal
          kind={kind}
          item={selected}
          profiles={data?.profiles}
          onClose={() => setSelected(null)}
          onChanged={async () => {
            const fresh = await svc(def.service, `${def.path}/${selected.id}`).catch(() => null);
            if (fresh) setSelected(fresh);
            reload(true);
          }}
        />
      )}
    </>
  );
}
