import { useState } from 'react';
import { api, relTime, svc, tmdbImage } from '../api.js';
import { MediaCard, PersonCard, RequestButton, Row, genresOf, titleOf, useMe, useRequestOptions, yearOf } from '../components/media.jsx';
import Billboard from '../components/billboard.jsx';
import { ReportModal } from '../components/report.jsx';
import InteractiveSearch from '../components/InteractiveSearch.jsx';
import Icon from '../components/icons.jsx';
import { useLocation, Link } from '../router.jsx';
import { Badge, Card, ErrorBox, OpenNative, Spinner, settle, useAction, useApp, useAsync } from '../components/ui.jsx';

function CollectionCard({ collectionId, onChanged }) {
  const [busy, run] = useAction();
  const opts = useRequestOptions();
  const { data, reload } = useAsync(() => svc('overseerr', `/collection/${collectionId}`), [collectionId]);
  if (!data) return null;
  const parts = [...(data.parts || [])].sort((a, b) => (a.releaseDate || '9').localeCompare(b.releaseDate || '9'));
  const missing = parts.filter((p) => !p.mediaInfo || [1, 6].includes(p.mediaInfo.status));
  const requestAll = (is4k) =>
    run('all', async () => {
      for (const p of missing) await svc('overseerr', '/request', { method: 'POST', body: { mediaType: 'movie', mediaId: p.id, is4k } });
    }, `Requested ${missing.length} movie${missing.length === 1 ? '' : 's'} from ${data.name}`).then(() => (reload(true), onChanged?.()));
  return (
    <Row
      title={data.name}
      more={
        missing.length > 0 && (
          <div className="row gap">
            <button className="btn primary small" disabled={!!busy} onClick={() => requestAll(false)}>
              {busy ? 'Requesting…' : `Request the ${missing.length} missing`}
            </button>
            {opts?.movie4k && (
              <button className="btn small" disabled={!!busy} onClick={() => requestAll(true)}>
                …in 4K
              </button>
            )}
          </div>
        )
      }
    >
      {parts.map((p) => (
        <MediaCard key={p.id} item={{ ...p, mediaType: 'movie' }} onChanged={() => reload(true)} />
      ))}
    </Row>
  );
}

function AdminTools({ type, d }) {
  const [search, setSearch] = useState(null);
  const { has } = useApp();
  const service = type === 'movie' ? 'radarr' : 'sonarr';
  const { data } = useAsync(async () => {
    if (!has(service)) return null;
    if (type === 'movie') return (await svc('radarr', '/movie', { query: { tmdbId: d.id } }))?.[0] || null;
    const tvdbId = d.externalIds?.tvdbId;
    return tvdbId ? (await svc('sonarr', '/series', { query: { tvdbId } }))?.[0] || null : null;
  }, [d.id]);
  if (!data) return null;
  return (
    <div className="row gap wrap">
      <button className="btn glass small" onClick={() => setSearch(data)}>
        <Icon name="search" size={14} /> Interactive search
      </button>
      <OpenNative service={service} path={type === 'movie' ? `/movie/${data.tmdbId}` : `/series/${data.titleSlug}`} />
      {search && <InteractiveSearch service={service} item={search} onClose={() => setSearch(null)} />}
    </div>
  );
}

/** "You've watched this", episodes watched, and for admins who in the house has (from Tautulli). */
function WatchLine({ type, id }) {
  const { has } = useApp();
  const { data } = useAsync(() => (has('tautulli') ? api(`/watch/title/${type}/${id}`).catch(() => null) : Promise.resolve(null)), [type, id]);
  if (!data?.inPlex) return null;
  const m = data.mine;
  const ago = (iso) => (iso ? relTime(iso) : '');
  let mine = null;
  if (m && type === 'movie') {
    if (m.watched) mine = <>You've watched this{m.plays > 1 ? ` ${m.plays} times` : ''}, last {ago(m.lastWatched)}</>;
    else if (m.percent > 0) mine = <>You're {Math.round(m.percent)}% in, last watched {ago(m.lastWatched)}</>;
  } else if (m && type === 'tv' && m.plays > 0) {
    const ep = m.lastEpisode?.season ? ` · last S${m.lastEpisode.season} E${m.lastEpisode.episode}, ${ago(m.lastWatched)}` : '';
    mine = <>You've watched {m.episodesWatched}{data.totalEpisodes ? ` of ${data.totalEpisodes}` : ''} episodes{ep}</>;
  }
  const people = data.people || [];
  if (!mine && !people.length) return null;
  return (
    <div className="watch-line">
      {mine && (
        <p className={m?.watched || m?.episodesWatched ? 'watched' : ''}>
          <Icon name={m?.watched ? 'check' : 'play'} size={14} /> {mine}
        </p>
      )}
      {people.length > 0 && (
        <p className="watch-people muted small">
          <span>Watched by: </span>
          {people.map((p, i) => (
            <span key={p.name} title={p.lastWatched ? `Last watched ${relTime(p.lastWatched)}` : ''}>
              {i > 0 && ', '}
              {p.name} {type === 'movie' ? (p.watched ? `✓${p.plays > 1 ? ` ${p.plays}×` : ''}` : 'started') : `${p.episodesWatched} ep${p.episodesWatched === 1 ? '' : 's'}`}
            </span>
          ))}
        </p>
      )}
    </div>
  );
}

export default function Title() {
  const { pathname } = useLocation();
  const [, , type, id] = pathname.split('/');
  const { user } = useApp();
  const { isHidden, hide, unhide } = useMe();
  const [report, setReport] = useState(false);
  const { data, error, loading, reload } = useAsync(async () => {
    const { data: x, errors } = await settle({
      d: svc('overseerr', `/${type}/${id}`),
      recs: svc('overseerr', `/${type}/${id}/recommendations`, { query: { page: 1 } }),
    });
    if (errors.d) throw new Error(errors.d);
    return x;
  }, [type, id]);

  if (loading && !data) return <div className="billboard skeleton-billboard" />;
  if (error) return <ErrorBox error={error} />;
  const d = { ...data.d, mediaType: type };
  const directors = type === 'movie' ? (d.credits?.crew || []).filter((c) => c.job === 'Director') : d.createdBy || [];
  const cast = (d.credits?.cast || []).slice(0, 20);
  const hidden = isHidden(d);
  const runtime = d.runtime ? `${Math.floor(d.runtime / 60)}h ${d.runtime % 60}m` : d.episodeRunTime?.[0] ? `${d.episodeRunTime[0]} min episodes` : null;
  const cert =
    type === 'movie'
      ? d.releases?.results?.find((r) => r.iso_3166_1 === 'US')?.release_dates?.map((x) => x.certification).find(Boolean)
      : d.contentRatings?.results?.find((r) => r.iso_3166_1 === 'US')?.rating;

  return (
    <>
      <Billboard
        className="title-billboard"
        items={[d]}
        renderBody={(it, { trailerKey, openTrailer }) => (
          <div className="title-hero">
            <img className="hero-poster" src={tmdbImage(d.posterPath, 'w342')} alt="" onError={(e) => (e.target.style.visibility = 'hidden')} />
            <div className="hero-body">
              <h1 className="billboard-title">{titleOf(d)}</h1>
              <div className="billboard-meta">
                {yearOf(d) && <span>{yearOf(d)}</span>}
                {cert && <span className="cert">{cert}</span>}
                {runtime && <span>{runtime}</span>}
                {d.voteAverage > 0 && (
                  <span className="rating">
                    <Icon name="star" size={13} /> {d.voteAverage.toFixed(1)}
                  </span>
                )}
                {type === 'tv' && d.numberOfSeasons && <span>{d.numberOfSeasons} seasons</span>}
                {type === 'tv' && d.networks?.[0] && <span>{d.networks[0].name}</span>}
                {genresOf(d).map((g) => (
                  <span key={g}>{g}</span>
                ))}
              </div>
              {d.tagline && <p className="tagline">{d.tagline}</p>}
              <p className="billboard-overview">{d.overview || 'No overview.'}</p>
              {directors.length > 0 && (
                <p className="small credits-line">
                  <span>{type === 'movie' ? 'Directed by ' : 'Created by '}</span>
                  {directors.map((p, i) => (
                    <span key={p.id}>
                      {i > 0 && ', '}
                      <Link to={`/person/${p.id}`}>{p.name}</Link>
                    </span>
                  ))}
                </p>
              )}
              <WatchLine type={type} id={d.id} />
              <div className="billboard-actions">
                {trailerKey && (
                  <button className="btn play" onClick={openTrailer}>
                    <Icon name="play" size={16} /> Play trailer
                  </button>
                )}
                <RequestButton item={d} size="" onChanged={() => reload(true)} />
              </div>
              <div className="row gap wrap">
                {d.mediaInfo?.id && (
                  <button className="btn glass small" onClick={() => setReport(true)}>
                    <Icon name="flag" size={14} /> Report a problem
                  </button>
                )}
                <button className="btn glass small" onClick={() => (hidden ? unhide(type, d.id) : hide(d))}>
                  <Icon name={hidden ? 'eye' : 'eyeOff'} size={14} /> {hidden ? 'Unhide' : 'Hide from Explore'}
                </button>
              </div>
              {user.isAdmin && <AdminTools type={type} d={d} />}
            </div>
          </div>
        )}
      />

      {cast.length > 0 && (
        <Row title="Cast">
          {cast.map((p) => (
            <PersonCard key={`${p.id}-${p.character}`} p={p} />
          ))}
        </Row>
      )}
      {type === 'movie' && d.collection?.id && <CollectionCard collectionId={d.collection.id} onChanged={() => reload(true)} />}
      {data.recs?.results?.length > 0 && (
        <Row title="You might also like">
          {data.recs.results.map((r) => (
            <MediaCard key={r.id} item={{ ...r, mediaType: r.mediaType || type }} />
          ))}
        </Row>
      )}
      {type === 'tv' && d.seasons?.length > 0 && (
        <Card title="Seasons">
          <ul className="list">
            {d.seasons
              .filter((s) => s.seasonNumber > 0)
              .map((s) => {
                const st = d.mediaInfo?.seasons?.find((x) => x.seasonNumber === s.seasonNumber)?.status;
                return (
                  <li key={s.seasonNumber} className="list-row">
                    <span className="grow">{s.name || `Season ${s.seasonNumber}`}</span>
                    <span className="muted small">{s.episodeCount} episodes</span>
                    {st === 5 ? <Badge kind="ok">Available</Badge> : st >= 2 ? <Badge kind="info">Requested</Badge> : <Badge kind="neutral">Not requested</Badge>}
                  </li>
                );
              })}
          </ul>
        </Card>
      )}
      {report && (
        <ReportModal title={titleOf(d)} mediaId={d.mediaInfo.id} seasons={type === 'tv' ? (d.seasons || []).filter((s) => s.seasonNumber > 0) : null} onClose={() => setReport(false)} />
      )}
    </>
  );
}
