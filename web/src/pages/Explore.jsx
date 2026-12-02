import { svc } from '../api.js';
import { MediaCard, QuotaNote, RequestButton, Row, genresOf, titleLink, titleOf, useMe, yearOf } from '../components/media.jsx';
import Billboard from '../components/billboard.jsx';
import Icon from '../components/icons.jsx';
import { navigate } from '../router.jsx';
import { Tabs, useAsync } from '../components/ui.jsx';
import { useQueryParam } from '../router.jsx';

function DiscoverRow({ title, path, mediaType }) {
  const { isHidden } = useMe();
  const { data, error, loading, reload } = useAsync(() => svc('overseerr', path, { query: { page: 1 } }), [path]);
  const items = (data?.results || [])
    .map((r) => ({ ...r, mediaType: r.mediaType || mediaType }))
    .filter((r) => (r.mediaType === 'movie' || r.mediaType === 'tv') && !isHidden(r));
  if (!loading && !error && !items.length) return null;
  return (
    <Row title={title} loading={loading && !data} error={error}>
      {items.map((r) => (
        <MediaCard key={`${r.mediaType}-${r.id}`} item={r} onChanged={() => reload(true)} />
      ))}
    </Row>
  );
}

function GenreRows({ type }) {
  const { data } = useAsync(() => svc('overseerr', `/discover/genreslider/${type}`), [type]);
  const genres = (Array.isArray(data) ? data : []).slice(0, 6);
  return genres.map((g) => (
    <DiscoverRow key={g.id} title={g.name} path={`/discover/${type === 'movie' ? 'movies' : 'tv'}/genre/${g.id}`} mediaType={type} />
  ));
}

function TrendingBillboard() {
  const { isHidden } = useMe();
  const { data, reload } = useAsync(() => svc('overseerr', '/discover/trending', { query: { page: 1 } }), []);
  const items = (data?.results || []).filter((r) => (r.mediaType === 'movie' || r.mediaType === 'tv') && r.backdropPath && !isHidden(r));
  if (!data) return <div className="billboard skeleton-billboard" />;
  return (
    <Billboard
      items={items}
      renderBody={(it, { trailerKey, openTrailer }) => {
        const rank = (data.results || []).indexOf(it) + 1;
        return (
          <>
            <div className="billboard-rank" aria-label={`Number ${rank} trending this week`}>
              <span className="rank-num">{rank}</span>
              <span>
                Trending {it.mediaType === 'tv' ? 'show' : 'movie'}
                <br />
                this week
              </span>
            </div>
            <h2 className="billboard-title">{titleOf(it)}</h2>
            <div className="billboard-meta">
              {yearOf(it) && <span>{yearOf(it)}</span>}
              {it.voteAverage > 0 && (
                <span className="rating">
                  <Icon name="star" size={13} /> {it.voteAverage.toFixed(1)}
                </span>
              )}
              {genresOf(it).map((g) => (
                <span key={g}>{g}</span>
              ))}
            </div>
            <p className="billboard-overview">{it.overview}</p>
            <div className="billboard-actions">
              {trailerKey && (
                <button className="btn play" onClick={openTrailer}>
                  <Icon name="play" size={16} /> Play trailer
                </button>
              )}
              <RequestButton item={it} size="" onChanged={() => reload(true)} />
              <button className="btn glass" onClick={() => navigate(titleLink(it))}>
                <Icon name="info" size={16} /> More info
              </button>
            </div>
          </>
        );
      }}
    />
  );
}

export default function Explore() {
  const [tab, setTab] = useQueryParam('tab', 'home');
  const tabs = [
    { id: 'home', label: 'For you' },
    { id: 'movies', label: 'Movies' },
    { id: 'tv', label: 'TV shows' },
    { id: 'new', label: 'New & popular' },
  ];
  return (
    <>
      <TrendingBillboard />
      <div className="explore-body">
      <div className="row gap wrap">
        <Tabs tabs={tabs} value={tab} onChange={setTab} />
        <span className="grow" />
        <QuotaNote />
      </div>
      {tab === 'home' && (
        <>
          <DiscoverRow title="Trending this week" path="/discover/trending" />
          <DiscoverRow title="Popular movies" path="/discover/movies" mediaType="movie" />
          <DiscoverRow title="Popular TV" path="/discover/tv" mediaType="tv" />
          <DiscoverRow title="Coming soon to theaters" path="/discover/movies/upcoming" mediaType="movie" />
        </>
      )}
      {tab === 'movies' && (
        <>
          <DiscoverRow title="Popular" path="/discover/movies" mediaType="movie" />
          <GenreRows type="movie" />
        </>
      )}
      {tab === 'tv' && (
        <>
          <DiscoverRow title="Popular" path="/discover/tv" mediaType="tv" />
          <GenreRows type="tv" />
        </>
      )}
      {tab === 'new' && (
        <>
          <DiscoverRow title="Trending now" path="/discover/trending" />
          <DiscoverRow title="Upcoming movies" path="/discover/movies/upcoming" mediaType="movie" />
          <DiscoverRow title="Upcoming TV" path="/discover/tv/upcoming" mediaType="tv" />
        </>
      )}
      </div>
    </>
  );
}
