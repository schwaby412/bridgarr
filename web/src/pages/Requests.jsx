import { useState } from 'react';
import { api, svc, tmdbImage, relTime } from '../api.js';
import { MEDIA_STATUS, REQUEST_STATUS } from '../data.js';
import { useTmdbTitle, titleLink } from '../components/media.jsx';
import { Link, useQueryParam } from '../router.jsx';
import Icon from '../components/icons.jsx';
import { Badge, Empty, ErrorBox, Modal, NotConfigured, PageHeader, Poster, Spinner, Tabs, useAction, useApp, useAsync } from '../components/ui.jsx';

function DeclineModal({ title, onClose, onDecline }) {
  const [reason, setReason] = useState('');
  const [busy, run] = useAction();
  return (
    <Modal
      title={`Decline ${title}`}
      onClose={onClose}
      footer={
        <>
          <button className="btn ghost" onClick={onClose}>
            Cancel
          </button>
          <button className="btn danger" disabled={!!busy} onClick={() => run('d', () => onDecline(reason), 'Request declined').then((r) => r !== undefined && onClose())}>
            Decline
          </button>
        </>
      }
    >
      <div className="form-col">
        <label>
          Reason (optional, sent to the person who asked)
          <textarea rows={3} value={reason} placeholder="e.g. Already on Netflix" onChange={(e) => setReason(e.target.value)} />
        </label>
      </div>
    </Modal>
  );
}

function PartialApproveModal({ r, title, onClose, onDone }) {
  const [picked, setPicked] = useState(new Set((r.seasons || []).map((s) => s.seasonNumber)));
  const [busy, run] = useAction();
  const all = (r.seasons || []).map((s) => s.seasonNumber);
  const submit = () =>
    run(
      'a',
      async () => {
        if (picked.size < all.length) await svc('overseerr', `/request/${r.id}`, { method: 'PUT', body: { mediaType: 'tv', seasons: [...picked].sort((a, b) => a - b), is4k: r.is4k } });
        return svc('overseerr', `/request/${r.id}/approve`, { method: 'POST' });
      },
      picked.size < all.length ? `Approved ${picked.size} of ${all.length} seasons` : 'Request approved',
    ).then((x) => x && (onDone(), onClose()));
  return (
    <Modal
      title={`Approve ${title}`}
      onClose={onClose}
      footer={
        <>
          <button className="btn ghost" onClick={onClose}>
            Cancel
          </button>
          <button className="btn primary" disabled={!picked.size || !!busy} onClick={submit}>
            Approve {picked.size} season{picked.size === 1 ? '' : 's'}
          </button>
        </>
      }
    >
      <p className="muted">Untick seasons you don't want to approve.</p>
      <ul className="list">
        {all.map((n) => (
          <li key={n} className="list-row">
            <label className="check grow">
              <input
                type="checkbox"
                checked={picked.has(n)}
                onChange={() => {
                  const next = new Set(picked);
                  next.has(n) ? next.delete(n) : next.add(n);
                  setPicked(next);
                }}
              />
              Season {n}
            </label>
          </li>
        ))}
      </ul>
    </Modal>
  );
}

function RequestRow({ r, isAdmin, note, onChanged }) {
  const d = useTmdbTitle(r.media);
  const [busy, run] = useAction();
  const [modal, setModal] = useState(null);
  const [rs, rk] = REQUEST_STATUS[r.status] || ['Unknown', 'neutral'];
  const [ms, mk] = MEDIA_STATUS[r.is4k ? r.media?.status4k : r.media?.status] || [];
  const seasons = r.seasons?.length ? `Seasons ${r.seasons.map((s) => s.seasonNumber).join(', ')}` : '';
  const title = d?.title || `TMDB ${r.media?.tmdbId}`;
  const call = (fn, msg) => run(r.id, fn, msg).then(() => onChanged());
  return (
    <li className="request-row">
      <Poster src={tmdbImage(d?.poster, 'w92')} alt={d?.title || '…'} />
      <div className="grow">
        <div className="row-title">
          <Link className="plain" to={titleLink({ mediaType: r.media?.mediaType || r.type, id: r.media?.tmdbId })}>
            {title}
          </Link>{' '}
          {d?.year && <span className="muted">({d.year})</span>}
        </div>
        <div className="muted small">
          {r.type === 'tv' ? 'TV' : 'Movie'}
          {seasons && ` · ${seasons}`} · requested by {r.requestedBy?.displayName || r.requestedBy?.plexUsername || 'unknown'} {relTime(r.createdAt)}
        </div>
        <div className="row gap wrap">
          {r.is4k && <Badge kind="info">4K</Badge>}
          <Badge kind={rk}>{rs}</Badge>
          {ms && r.status !== 1 && <Badge kind={mk}>{ms}</Badge>}
        </div>
        {r.status === 3 && note?.reason && <div className="small warn-text">Reason: {note.reason}</div>}
      </div>
      {isAdmin && (
        <div className="row gap">
          {r.status === 1 && (
            <>
              <button
                className="btn primary small"
                disabled={!!busy}
                onClick={() => (r.type === 'tv' && r.seasons?.length > 1 ? setModal('approve') : call(() => svc('overseerr', `/request/${r.id}/approve`, { method: 'POST' }), 'Request approved'))}
              >
                Approve
              </button>
              <button className="btn danger small" disabled={!!busy} onClick={() => setModal('decline')}>
                Decline
              </button>
            </>
          )}
          {r.status === 4 && (
            <button className="btn small" disabled={!!busy} onClick={() => call(() => svc('overseerr', `/request/${r.id}/retry`, { method: 'POST' }), 'Retrying')}>
              Retry
            </button>
          )}
          <button className="btn ghost small" disabled={!!busy} title="Delete request" onClick={() => call(() => svc('overseerr', `/request/${r.id}`, { method: 'DELETE' }), 'Request deleted')}>
            <Icon name="trash" size={15} />
          </button>
        </div>
      )}
      {modal === 'decline' && <DeclineModal title={title} onClose={() => setModal(null)} onDecline={(reason) => api(`/requests/${r.id}/decline`, { method: 'POST', body: { reason } }).then(onChanged)} />}
      {modal === 'approve' && <PartialApproveModal r={r} title={title} onClose={() => setModal(null)} onDone={onChanged} />}
    </li>
  );
}

function VideoRequests() {
  const { user } = useApp();
  const [filter, setFilter] = useQueryParam('filter', 'all');
  const { data, error, loading, reload } = useAsync(async () => {
    const [list, notes] = await Promise.all([svc('overseerr', '/request', { query: { take: 50, skip: 0, sort: 'added', filter } }), api('/requests/notes').catch(() => ({}))]);
    return { list, notes };
  }, [filter]);
  const tabs = ['all', 'pending', 'approved', 'processing', 'available', 'unavailable'].map((id) => ({ id, label: id[0].toUpperCase() + id.slice(1) }));
  return (
    <>
      <Tabs tabs={tabs} value={filter} onChange={setFilter} />
      <ErrorBox error={error} />
      {loading && !data ? (
        <Spinner />
      ) : data?.list?.results?.length ? (
        <ul className="request-list">
          {data.list.results.map((r) => (
            <RequestRow key={r.id} r={r} isAdmin={user.isAdmin} note={data.notes[r.id]} onChanged={() => reload(true)} />
          ))}
        </ul>
      ) : (
        <Empty>No requests here.</Empty>
      )}
    </>
  );
}

const MUSIC_STATUS = { pending: ['Pending approval', 'warn'], approved: ['Added to Lidarr', 'ok'], declined: ['Declined', 'err'] };
function MusicRequests() {
  const { user } = useApp();
  const [busy, run] = useAction();
  const [declining, setDeclining] = useState(null);
  const { data, error, loading, reload } = useAsync(() => api('/music/requests'), []);
  if (loading && !data) return <Spinner />;
  return (
    <>
      <ErrorBox error={error} />
      {!data?.length ? (
        <Empty>No music requests. Search for an artist on the Search page.</Empty>
      ) : (
        <ul className="request-list">
          {data.map((m) => (
            <li key={m.id} className="request-row">
              <Poster src={m.image} alt={m.artistName} />
              <div className="grow">
                <div className="row-title">{m.artistName}</div>
                <div className="muted small">
                  Artist · requested by {m.userName} {relTime(m.createdAt)}
                </div>
                <Badge kind={MUSIC_STATUS[m.status][1]}>{MUSIC_STATUS[m.status][0]}</Badge>
                {m.reason && <div className="small warn-text">Reason: {m.reason}</div>}
              </div>
              <div className="row gap">
                {user.isAdmin && m.status === 'pending' && (
                  <>
                    <button className="btn primary small" disabled={!!busy} onClick={() => run(m.id, () => api(`/music/requests/${m.id}/approve`, { method: 'POST', body: {} }), `Added ${m.artistName} to Lidarr`).then(() => reload(true))}>
                      Approve
                    </button>
                    <button className="btn danger small" disabled={!!busy} onClick={() => setDeclining(m)}>
                      Decline
                    </button>
                  </>
                )}
                {(user.isAdmin || m.status === 'pending') && (
                  <button className="btn ghost small" disabled={!!busy} title={user.isAdmin ? 'Delete' : 'Cancel request'} onClick={() => run(m.id, () => api(`/music/requests/${m.id}`, { method: 'DELETE' }), 'Request removed').then(() => reload(true))}>
                    <Icon name="trash" size={15} />
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      {declining && (
        <DeclineModal title={declining.artistName} onClose={() => setDeclining(null)} onDecline={(reason) => api(`/music/requests/${declining.id}/decline`, { method: 'POST', body: { reason } }).then(() => reload(true))} />
      )}
    </>
  );
}

export default function Requests() {
  const { has, user } = useApp();
  const [kind, setKind] = useQueryParam('kind', has('overseerr') ? 'video' : 'music');
  const tabs = [has('overseerr') && { id: 'video', label: 'Movies & TV' }, has('lidarr') && { id: 'music', label: 'Music' }].filter(Boolean);
  if (!tabs.length) return <NotConfigured name="Overseerr or Lidarr" />;
  return (
    <>
      <PageHeader title="Requests" subtitle={user.isAdmin ? 'Everyone’s requests' : 'Your requests'} />
      {tabs.length > 1 && <Tabs tabs={tabs} value={kind} onChange={setKind} />}
      {kind === 'music' && has('lidarr') ? <MusicRequests /> : <VideoRequests />}
    </>
  );
}
