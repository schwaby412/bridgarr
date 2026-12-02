// Shared pieces for TMDB-backed titles (Overseerr): cards, rows, request buttons, hide/follow.
import { useEffect, useState } from 'react';
import { api, svc, tmdbImage } from '../api.js';
import { MEDIA_STATUS } from '../data.js';
import { Link, navigate } from '../router.jsx';
import { Badge, ErrorBox, Modal, Poster, SkeletonCards, Spinner, Toggle, useAction, useApp, useAsync } from './ui.jsx';
import Icon from './icons.jsx';
import { PlayTrailerButton } from './trailer.jsx';
import { useAmbient } from '../ambient.js';

export const titleOf = (r) => r?.title || r?.name || '';
export const yearOf = (r) => (r?.releaseDate || r?.firstAirDate || '').slice(0, 4);
export const titleLink = (r) => `/title/${r.mediaType}/${r.id}`;

// TMDB's standard genre ids (discover results only carry the ids).
const GENRES = {
  28: 'Action', 12: 'Adventure', 16: 'Animation', 35: 'Comedy', 80: 'Crime', 99: 'Documentary', 18: 'Drama', 10751: 'Family',
  14: 'Fantasy', 36: 'History', 27: 'Horror', 10402: 'Music', 9648: 'Mystery', 10749: 'Romance', 878: 'Science Fiction',
  10770: 'TV Movie', 53: 'Thriller', 10752: 'War', 37: 'Western', 10759: 'Action & Adventure', 10762: 'Kids', 10763: 'News',
  10764: 'Reality', 10765: 'Sci-Fi & Fantasy', 10766: 'Soap', 10767: 'Talk', 10768: 'War & Politics',
};
export const genresOf = (r, n = 3) =>
  (r?.genres?.map((g) => g.name) || (r?.genreIds || []).map((id) => GENRES[id]).filter(Boolean)).slice(0, n);

// ---------- request options (4K + quota), cached for the session ----------
let optionsPromise = null;
export function useRequestOptions() {
  const [opts, setOpts] = useState(null);
  useEffect(() => {
    optionsPromise ||= api('/requests/options').catch(() => ({ movie4k: false, tv4k: false, quota: null }));
    optionsPromise.then(setOpts);
  }, []);
  return opts;
}
export const refreshRequestOptions = () => {
  optionsPromise = null;
};

export function QuotaNote() {
  const o = useRequestOptions();
  const q = o?.quota;
  if (!q) return null;
  const part = (k, label) =>
    q[k]?.limit ? `${label}: ${q[k].remaining} of ${q[k].limit} left (every ${q[k].days} day${q[k].days === 1 ? '' : 's'})` : null;
  const text = [part('movie', 'Movies'), part('tv', 'TV seasons')].filter(Boolean).join(' · ');
  return text ? <span className="muted small">{text}</span> : null;
}

// ---------- requesting ----------
export function TvRequestModal({ item, onClose, onDone, allow4k }) {
  const [busy, run] = useAction();
  const { data, error, loading } = useAsync(() => svc('overseerr', `/tv/${item.id}`), [item.id]);
  const [picked, setPicked] = useState(null);
  const [is4k, setIs4k] = useState(false);
  const seasons = (data?.seasons || []).filter((s) => s.seasonNumber > 0);
  const statusOf = (n) => data?.mediaInfo?.seasons?.find((s) => s.seasonNumber === n)?.[is4k ? 'status4k' : 'status'];
  const requestable = seasons.filter((s) => !(statusOf(s.seasonNumber) >= 2));
  const selected = picked ?? new Set(requestable.map((s) => s.seasonNumber));
  const toggle = (n) => {
    const next = new Set(selected);
    next.has(n) ? next.delete(n) : next.add(n);
    setPicked(next);
  };
  const submit = () =>
    run(
      'req',
      () => svc('overseerr', '/request', { method: 'POST', body: { mediaType: 'tv', mediaId: item.id, is4k, seasons: [...selected].sort((a, b) => a - b) } }),
      `Requested ${titleOf(item)}${is4k ? ' in 4K' : ''}`,
    ).then((r) => r && (refreshRequestOptions(), onDone()));

  return (
    <Modal
      title={`Request ${titleOf(item)}`}
      onClose={onClose}
      footer={
        <>
          <button className="btn ghost" onClick={onClose}>
            Cancel
          </button>
          <button className="btn primary" disabled={!selected.size || busy} onClick={submit}>
            {busy ? 'Requesting…' : `Request ${selected.size} season${selected.size === 1 ? '' : 's'}`}
          </button>
        </>
      }
    >
      {loading && <Spinner />}
      <ErrorBox error={error} />
      {allow4k && <Toggle checked={is4k} onChange={(v) => (setIs4k(v), setPicked(null))} label="Request the 4K version" />}
      {!!seasons.length && (
        <>
          <div className="row gap">
            <button className="btn ghost small" onClick={() => setPicked(new Set(requestable.map((s) => s.seasonNumber)))}>
              Select all
            </button>
            <button className="btn ghost small" onClick={() => setPicked(new Set())}>
              Select none
            </button>
          </div>
          <ul className="list">
            {seasons.map((s) => {
              const st = statusOf(s.seasonNumber);
              const disabled = st >= 2;
              return (
                <li key={s.seasonNumber} className="list-row">
                  <input type="checkbox" disabled={disabled} checked={disabled || selected.has(s.seasonNumber)} onChange={() => toggle(s.seasonNumber)} />
                  <div className="grow">
                    {s.name || `Season ${s.seasonNumber}`}
                    <span className="muted small"> · {s.episodeCount} episodes</span>
                  </div>
                  {st && <Badge kind={MEDIA_STATUS[st]?.[1]}>{MEDIA_STATUS[st]?.[0]}</Badge>}
                </li>
              );
            })}
          </ul>
        </>
      )}
    </Modal>
  );
}

/** Request / status control for a TMDB item. */
export function RequestButton({ item, onChanged, size = 'small' }) {
  const opts = useRequestOptions();
  const [busy, run] = useAction();
  const [tvOpen, setTvOpen] = useState(false);
  const status = item.mediaInfo?.status;
  const status4k = item.mediaInfo?.status4k;
  const allow4k = item.mediaType === 'movie' ? opts?.movie4k : opts?.tv4k;
  const can = (st) => !st || st === 1 || st === 6 || (item.mediaType === 'tv' && st === 4);
  const [label, kind] = MEDIA_STATUS[status] || [];

  const requestMovie = (is4k) =>
    run(is4k ? '4k' : 'hd', () => svc('overseerr', '/request', { method: 'POST', body: { mediaType: 'movie', mediaId: item.id, is4k } }), `Requested ${titleOf(item)}${is4k ? ' in 4K' : ''}`).then(
      (r) => r && (refreshRequestOptions(), onChanged?.()),
    );

  return (
    <div className="media-actions">
      {label && status !== 1 && <Badge kind={kind}>{label}</Badge>}
      {allow4k && status4k && status4k !== 1 && <Badge kind={MEDIA_STATUS[status4k]?.[1]}>4K {MEDIA_STATUS[status4k]?.[0].toLowerCase()}</Badge>}
      {item.mediaType === 'movie' ? (
        <>
          {can(status) && (
            <button className={`btn primary ${size}`} disabled={!!busy} onClick={() => requestMovie(false)}>
              {busy === 'hd' ? '…' : 'Request'}
            </button>
          )}
          {allow4k && can(status4k) && (
            <button className={`btn ${size}`} disabled={!!busy} onClick={() => requestMovie(true)}>
              {busy === '4k' ? '…' : '4K'}
            </button>
          )}
        </>
      ) : (
        (can(status) || (allow4k && can(status4k))) && (
          <button className={`btn primary ${size}`} onClick={() => setTvOpen(true)}>
            {status === 4 ? 'Request more' : 'Request'}
          </button>
        )
      )}
      {tvOpen && <TvRequestModal item={item} allow4k={allow4k} onClose={() => setTvOpen(false)} onDone={() => (setTvOpen(false), onChanged?.())} />}
    </div>
  );
}

// ---------- hide & follow ----------
export function useMe() {
  const { me, setMe } = useApp();
  const hidden = new Set((me?.hidden || []).map((h) => `${h.mediaType}:${h.tmdbId}`));
  return {
    me,
    isHidden: (r) => hidden.has(`${r.mediaType}:${r.id}`),
    hide: async (r) => setMe({ ...me, hidden: await api('/me/hidden', { method: 'POST', body: { mediaType: r.mediaType, tmdbId: r.id, title: titleOf(r) } }) }),
    unhide: async (type, id) => setMe({ ...me, hidden: await api(`/me/hidden/${type}/${id}`, { method: 'DELETE' }) }),
    isFollowing: (personId) => (me?.follows || []).some((f) => f.personId === Number(personId)),
    follow: async (p) => setMe({ ...me, follows: await api('/me/follows', { method: 'POST', body: { personId: p.id, name: p.name, profilePath: p.profilePath } }) }),
    unfollow: async (personId) => setMe({ ...me, follows: await api(`/me/follows/${personId}`, { method: 'DELETE' }) }),
  };
}

// ---------- cards & rows ----------
export function MediaCard({ item, onChanged, showRequest = true }) {
  const { isHidden, hide } = useMe();
  if (isHidden(item)) return null;
  return (
    <div className="media-card">
      <div className="poster-wrap">
        <Poster src={tmdbImage(item.posterPath)} alt={titleOf(item)} onClick={() => navigate(titleLink(item))} />
        <button className="hide-btn" title="Hide this title" onClick={() => hide(item)}>
          <Icon name="eyeOff" size={14} />
        </button>
        <PlayTrailerButton item={item} className="poster-play" label="" iconSize={16} />
      </div>
      <div className="media-meta">
        <Link to={titleLink(item)} className="row-title plain" title={titleOf(item)}>
          {titleOf(item)}
        </Link>
        <div className="muted small">
          {yearOf(item) || '—'} · {item.mediaType === 'movie' ? 'Movie' : 'TV'}
        </div>
        {showRequest && <RequestButton item={item} onChanged={onChanged} />}
      </div>
    </div>
  );
}

export function PersonCard({ p }) {
  return (
    <div className="media-card">
      <Poster src={tmdbImage(p.profilePath)} alt={p.name} onClick={() => navigate(`/person/${p.id}`)} />
      <div className="media-meta">
        <Link to={`/person/${p.id}`} className="row-title plain">
          {p.name}
        </Link>
        <div className="muted small">{p.character || p.job || p.knownForDepartment || 'Person'}</div>
      </div>
    </div>
  );
}

export function Row({ title, items, loading, error, more, children }) {
  return (
    <section className="row-section">
      <div className="row-head">
        <h3>{title}</h3>
        {more}
      </div>
      {error ? <ErrorBox error={error} /> : loading ? <SkeletonCards count={8} grid={false} /> : <div className="scroller">{children || items}</div>}
    </section>
  );
}

// ---------- title lookups (requests / reports carry only TMDB ids) ----------
const detailCache = new Map();
export function useTmdbTitle(media) {
  const key = media ? `${media.mediaType}/${media.tmdbId}` : null;
  const [d, setD] = useState(() => (key ? detailCache.get(key) : null));
  useEffect(() => {
    if (!key || detailCache.has(key)) return undefined;
    let alive = true;
    svc('overseerr', `/${key}`)
      .then((r) => {
        const v = { title: titleOf(r), poster: r.posterPath, year: yearOf(r) };
        detailCache.set(key, v);
        if (alive) setD(v);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [key]);
  return d || (key && detailCache.get(key));
}

function AmbientFrom({ url }) {
  useAmbient(url);
  return null;
}

// ---------- spotlight hero (Explore / Dashboard) ----------
export function Spotlight({ items, compact, children }) {
  const [i, setI] = useState(0);
  const list = (items || []).filter((x) => x.backdropPath).slice(0, 6);
  useEffect(() => {
    if (list.length < 2) return undefined;
    const t = setInterval(() => setI((n) => (n + 1) % list.length), 9000);
    return () => clearInterval(t);
  }, [list.length]);
  if (!list.length)
    return children ? (
      <section className="spotlight empty">
        <div className="spotlight-body">{children}</div>
      </section>
    ) : null;
  const it = list[i % list.length];
  return (
    <section className={`spotlight${compact ? ' compact' : ''}`}>
      <AmbientFrom url={tmdbImage(it.backdropPath, 'w300')} />
      {list.map((x, n) => (
        <div key={x.id} className={`spotlight-bg${n === i % list.length ? ' on' : ''}`} style={{ backgroundImage: `url(${tmdbImage(x.backdropPath, 'w1280')})` }} />
      ))}
      <div className="spotlight-body">
        {children || (
          <>
            <span className="eyebrow">
              <Icon name="sparkle" size={14} /> Trending {it.mediaType === 'tv' ? 'show' : 'movie'}
            </span>
            <h2>{titleOf(it)}</h2>
            <div className="muted small">
              {yearOf(it)}
              {it.voteAverage ? ` · ★ ${it.voteAverage.toFixed(1)}` : ''}
            </div>
            <p className="clamp-3">{it.overview}</p>
            <div className="row gap wrap">
              <RequestButton item={it} size="" />
              <button className="btn glass" onClick={() => navigate(titleLink(it))}>
                More info
              </button>
            </div>
          </>
        )}
      </div>
      {!children && list.length > 1 && (
        <div className="dots">
          {list.map((x, n) => (
            <button key={x.id} className={n === i % list.length ? 'on' : ''} aria-label={`Show ${titleOf(x)}`} onClick={() => setI(n)} />
          ))}
        </div>
      )}
    </section>
  );
}
