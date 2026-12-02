import { useState } from 'react';
import { api, svc } from '../api.js';
import { MediaCard, PersonCard, QuotaNote, useMe } from '../components/media.jsx';
import { useQueryParam } from '../router.jsx';
import { Badge, Empty, ErrorBox, NotConfigured, PageHeader, Poster, SkeletonCards, Tabs, useAction, useApp, useAsync } from '../components/ui.jsx';

function VideoResults({ q }) {
  const { isHidden } = useMe();
  const { data, error, loading, reload } = useAsync(
    () => (q ? svc('overseerr', '/search', { query: { query: q, page: 1 } }) : svc('overseerr', '/discover/trending', { query: { page: 1 } })),
    [q],
  );
  const results = data?.results || [];
  const titles = results.filter((r) => (r.mediaType === 'movie' || r.mediaType === 'tv') && !isHidden(r));
  const people = q ? results.filter((r) => r.mediaType === 'person') : [];
  if (loading && !data) return <SkeletonCards count={12} />;
  return (
    <>
      <ErrorBox error={error} />
      {people.length > 0 && (
        <>
          <h3>People</h3>
          <div className="media-grid">
            {people.slice(0, 6).map((p) => (
              <PersonCard key={p.id} p={p} />
            ))}
          </div>
          <h3>Titles</h3>
        </>
      )}
      {titles.length ? (
        <div className="media-grid">
          {titles.map((r) => (
            <MediaCard key={`${r.mediaType}-${r.id}`} item={r} onChanged={() => reload(true)} />
          ))}
        </div>
      ) : (
        !loading && <Empty>No results.</Empty>
      )}
    </>
  );
}

function MusicResults({ q }) {
  const [busy, run] = useAction();
  const { user } = useApp();
  const { data, error, loading, reload } = useAsync(() => (q ? api('/music/search', { query: { term: q } }) : null), [q]);
  if (!q) return <Empty>Search for an artist to request their music.</Empty>;
  if (loading && !data) return <SkeletonCards count={8} />;
  return (
    <>
      <ErrorBox error={error} />
      {data?.length ? (
        <div className="media-grid">
          {data.map((a) => (
            <div key={a.foreignArtistId} className="media-card">
              <Poster src={a.image} alt={a.artistName} />
              <div className="media-meta">
                <div className="row-title" title={a.artistName}>
                  {a.artistName}
                </div>
                <div className="muted small ellipsis">{a.disambiguation || a.genres.slice(0, 2).join(', ') || 'Artist'}</div>
                <div className="media-actions">
                  {a.inLibrary ? (
                    <Badge kind="ok">In library</Badge>
                  ) : a.requestStatus === 'pending' ? (
                    <Badge kind="warn">Requested</Badge>
                  ) : (
                    <button
                      className="btn primary small"
                      disabled={busy === a.foreignArtistId}
                      onClick={() =>
                        run(a.foreignArtistId, () => api('/music/requests', { method: 'POST', body: a }), user.isAdmin ? `Added ${a.artistName} to Lidarr` : `Requested ${a.artistName}`).then(
                          (r) => r && reload(true),
                        )
                      }
                    >
                      {busy === a.foreignArtistId ? '…' : user.isAdmin ? 'Add' : 'Request'}
                    </button>
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>
      ) : (
        <Empty>No artists found.</Empty>
      )}
    </>
  );
}

export default function Search() {
  const { has } = useApp();
  const [q, setQ] = useQueryParam('q');
  const [kind, setKind] = useQueryParam('kind', has('overseerr') ? 'video' : 'music');
  const [draft, setDraft] = useState(q);
  const tabs = [has('overseerr') && { id: 'video', label: 'Movies, TV & people' }, has('lidarr') && { id: 'music', label: 'Music' }].filter(Boolean);
  if (!tabs.length) return <NotConfigured name="Overseerr or Lidarr" />;

  return (
    <>
      <PageHeader title="Search & request" subtitle={q ? `Results for “${q}”` : kind === 'video' ? 'Trending right now' : ''}>
        <QuotaNote />
      </PageHeader>
      <form
        className="search-bar"
        onSubmit={(e) => {
          e.preventDefault();
          setQ(draft.trim());
        }}
      >
        <input autoFocus value={draft} placeholder={kind === 'music' ? 'Search artists…' : 'Search movies, TV and people…'} onChange={(e) => setDraft(e.target.value)} />
        <button className="btn primary" type="submit">
          Search
        </button>
        {q && (
          <button type="button" className="btn ghost" onClick={() => (setDraft(''), setQ(''))}>
            Clear
          </button>
        )}
      </form>
      {tabs.length > 1 && <Tabs tabs={tabs} value={kind} onChange={setKind} />}
      {kind === 'music' && has('lidarr') ? <MusicResults q={q} /> : <VideoResults q={q} />}
    </>
  );
}
