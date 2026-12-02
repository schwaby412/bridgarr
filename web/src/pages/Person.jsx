import { useMemo, useState } from 'react';
import { svc, tmdbImage } from '../api.js';
import { MediaCard, useMe } from '../components/media.jsx';
import { useAmbient } from '../ambient.js';
import { useLocation } from '../router.jsx';
import { Empty, ErrorBox, SkeletonCards, Tabs, useAction, useAsync } from '../components/ui.jsx';

const isMissing = (c) => !c.mediaInfo || [1, 6].includes(c.mediaInfo.status);

export default function Person() {
  const { pathname } = useLocation();
  const id = pathname.split('/')[2];
  const { isFollowing, follow, unfollow } = useMe();
  const [busy, run] = useAction();
  const [role, setRole] = useState('cast');
  const [show, setShow] = useState('all');
  const [bioOpen, setBioOpen] = useState(false);

  const { data, error, loading } = useAsync(async () => {
    const [p, credits] = await Promise.all([svc('overseerr', `/person/${id}`), svc('overseerr', `/person/${id}/combined_credits`)]);
    return { p, credits };
  }, [id]);

  useAmbient(data?.p?.profilePath ? tmdbImage(data.p.profilePath, 'w185') : null);
  const lists = useMemo(() => {
    if (!data) return { cast: [], crew: [] };
    const dedupe = (arr) => {
      const m = new Map();
      for (const c of arr) {
        if (c.mediaType !== 'movie' && c.mediaType !== 'tv') continue;
        const k = `${c.mediaType}:${c.id}`;
        if (!m.has(k)) m.set(k, { ...c });
        else if (c.job && !m.get(k).job?.includes(c.job)) m.get(k).job = `${m.get(k).job}, ${c.job}`;
      }
      return [...m.values()].sort((a, b) => (b.releaseDate || b.firstAirDate || '9999').localeCompare(a.releaseDate || a.firstAirDate || '9999'));
    };
    return { cast: dedupe(data.credits.cast || []), crew: dedupe(data.credits.crew || []) };
  }, [data]);

  if (loading && !data) return <SkeletonCards count={12} />;
  if (error) return <ErrorBox error={error} />;
  const { p } = data;
  const base = lists[role] || [];
  const items = base.filter((c) => (show === 'missing' ? isMissing(c) : show === 'have' ? !isMissing(c) : true));
  const following = isFollowing(p.id);
  const missingCount = base.filter(isMissing).length;

  return (
    <>
      <div className="hero person">
        <img className="hero-poster round" src={tmdbImage(p.profilePath, 'w342')} alt="" onError={(e) => (e.target.style.visibility = 'hidden')} />
        <div className="hero-body">
          <h1>{p.name}</h1>
          <div className="muted small">
            {[p.knownForDepartment, p.birthday && `Born ${p.birthday}`, p.placeOfBirth].filter(Boolean).join(' · ')}
          </div>
          {p.biography && (
            <p className={`overview${bioOpen ? '' : ' clamp-4'}`} onClick={() => setBioOpen(!bioOpen)}>
              {p.biography}
            </p>
          )}
          <div className="row gap">
            <button
              className={`btn small ${following ? '' : 'primary'}`}
              disabled={!!busy}
              onClick={() => run('f', () => (following ? unfollow(p.id) : follow(p)), following ? `Unfollowed ${p.name}` : `Following ${p.name}. You'll get an alert when something new is announced.`)}
            >
              {following ? '✓ Following' : '+ Follow'}
            </button>
            <span className="muted small">
              {missingCount} of {base.length} {role === 'cast' ? 'acting' : 'crew'} credits aren't in your library
            </span>
          </div>
        </div>
      </div>
      <div className="row gap wrap">
        <Tabs
          tabs={[
            { id: 'cast', label: 'Acting', count: lists.cast.length },
            { id: 'crew', label: 'Directing, writing & crew', count: lists.crew.length },
          ]}
          value={role}
          onChange={setRole}
        />
        <span className="grow" />
        <select value={show} onChange={(e) => setShow(e.target.value)}>
          <option value="all">Everything</option>
          <option value="missing">Not in my library</option>
          <option value="have">In my library</option>
        </select>
      </div>
      {items.length ? (
        <div className="media-grid">
          {items.map((c) => (
            <MediaCard key={`${c.mediaType}-${c.id}`} item={c} />
          ))}
        </div>
      ) : (
        <Empty>Nothing here.</Empty>
      )}
    </>
  );
}
