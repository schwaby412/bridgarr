import { useState } from 'react';
import { api, svc, tmdbImage, relTime, formatBytes } from '../api.js';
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

/** Whether the requester has watched it (from Tautulli). */
function WatchBadge({ w, type }) {
  const when = w.lastWatched ? `, ${relTime(w.lastWatched)}` : '';
  if (type === 'tv') {
    if (w.episodesWatched > 0)
      return (
        <Badge kind="ok" title={`Last watched${when}`}>
          <Icon name="check" size={12} /> Watched {w.episodesWatched} episode{w.episodesWatched === 1 ? '' : 's'}
        </Badge>
      );
    return w.plays > 0 ? <Badge kind="info">Started watching</Badge> : <Badge kind="neutral">Not watched yet</Badge>;
  }
  if (w.watched)
    return (
      <Badge kind="ok" title={`Last watched${when}`}>
        <Icon name="check" size={12} /> Watched{w.plays > 1 ? ` ${w.plays}×` : ''}
      </Badge>
    );
  if (w.percent > 0) return <Badge kind="info">{Math.round(w.percent)}% watched</Badge>;
  return <Badge kind="neutral">Not watched yet</Badge>;
}

/** Edit a pending request: seasons, 4K or standard, server, quality profile, folder, requester. */
function EditRequestModal({ r, title, onClose, onDone }) {
  const { data, error } = useAsync(() => api(`/requests/${r.id}/edit`), [r.id]);
  const [f, setF] = useState(null);
  const [busy, run] = useAction();
  if (data && !f) {
    const q = data.request;
    setF({ is4k: q.is4k, seasons: q.seasons, serverId: q.serverId, profileId: q.profileId, rootFolder: q.rootFolder, languageProfileId: q.languageProfileId, userId: q.userId });
  }
  const servers = (data?.servers || []).filter((s) => s.is4k === !!f?.is4k);
  const has4k = (data?.servers || []).some((s) => s.is4k) && (data?.servers || []).some((s) => !s.is4k);
  const server = servers.find((s) => s.id === f?.serverId) || servers.find((s) => s.isDefault) || servers[0];
  const set = (patch) => setF((x) => ({ ...x, ...patch }));
  // Picking a different server (or 4K) resets the choices that belong to the old one to that server's defaults.
  const pickServer = (s) => set({ serverId: s?.id ?? null, profileId: s?.activeProfileId ?? s?.profiles[0]?.id ?? null, rootFolder: s?.activeDirectory ?? s?.rootFolders[0]?.path ?? null, languageProfileId: s?.activeLanguageProfileId ?? null });
  const pick4k = (v) => {
    const s = (data.servers || []).filter((x) => x.is4k === v);
    const d = s.find((x) => x.isDefault) || s[0];
    setF((x) => ({ ...x, is4k: v }));
    pickServer(d);
  };
  const toggleSeason = (n) => set({ seasons: f.seasons.includes(n) ? f.seasons.filter((x) => x !== n) : [...f.seasons, n].sort((a, b) => a - b) });
  const original = data?.request;
  const switching = f && original && f.is4k !== original.is4k;
  const save = () =>
    run('save', () => api(`/requests/${r.id}/edit`, { method: 'POST', body: { ...f, serverId: server?.id ?? f.serverId } }), switching ? `Moved to ${f.is4k ? '4K' : 'standard'}` : 'Request updated').then((res) => {
      if (res) {
        onClose();
        onDone();
      }
    });
  return (
    <Modal
      title={`Edit request: ${title}`}
      onClose={onClose}
      footer={
        <>
          <button className="btn ghost" onClick={onClose}>
            Cancel
          </button>
          <button className="btn primary" disabled={!f || !!busy || (data?.request.type === 'tv' && !f.seasons.length)} onClick={save}>
            {busy ? 'Saving…' : 'Save changes'}
          </button>
        </>
      }
    >
      {error && <ErrorBox error={error} />}
      {!data && !error && <Spinner />}
      {data && f && (
        <div className="edit-request">
          <label className="field">
            <span>Requested by</span>
            <select value={f.userId ?? ''} onChange={(e) => set({ userId: Number(e.target.value) })}>
              {f.userId == null && <option value="">Unknown</option>}
              {data.users.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name}
                </option>
              ))}
            </select>
          </label>

          {data.request.type === 'tv' && (
            <fieldset className="field">
              <legend>Seasons</legend>
              <div className="chips">
                {data.seasons.map((s) => (
                  <button type="button" key={s.seasonNumber} className={`chip${f.seasons.includes(s.seasonNumber) ? ' on' : ''}`} aria-pressed={f.seasons.includes(s.seasonNumber)} onClick={() => toggleSeason(s.seasonNumber)}>
                    {s.name || `Season ${s.seasonNumber}`}
                  </button>
                ))}
              </div>
              {!f.seasons.length && <span className="small warn-text">Pick at least one season, or delete the request instead.</span>}
            </fieldset>
          )}

          {has4k && (
            <fieldset className="field">
              <legend>Version</legend>
              <div className="chips">
                <button type="button" className={`chip${!f.is4k ? ' on' : ''}`} aria-pressed={!f.is4k} onClick={() => pick4k(false)}>
                  Standard
                </button>
                <button type="button" className={`chip${f.is4k ? ' on' : ''}`} aria-pressed={f.is4k} onClick={() => pick4k(true)}>
                  4K
                </button>
              </div>
              {switching && <span className="muted small">Overseerr can't switch an existing request, so saving makes a new {f.is4k ? '4K' : 'standard'} request for the same person and removes this one.</span>}
            </fieldset>
          )}

          {servers.length > 0 ? (
            <div className="field-grid">
              {servers.length > 1 && (
                <label className="field">
                  <span>Server</span>
                  <select value={server?.id ?? ''} onChange={(e) => pickServer(servers.find((s) => s.id === Number(e.target.value)))}>
                    {servers.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                        {s.isDefault ? ' (default)' : ''}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <label className="field">
                <span>Quality profile</span>
                <select value={f.profileId ?? server?.activeProfileId ?? ''} onChange={(e) => set({ profileId: Number(e.target.value) })}>
                  {(server?.profiles || []).map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span>Root folder</span>
                <select value={f.rootFolder ?? server?.activeDirectory ?? ''} onChange={(e) => set({ rootFolder: e.target.value })}>
                  {(server?.rootFolders || []).map((rf) => (
                    <option key={rf.path} value={rf.path}>
                      {rf.path}
                      {rf.freeSpace != null ? ` (${formatBytes(rf.freeSpace)} free)` : ''}
                    </option>
                  ))}
                </select>
              </label>
              {data.request.type === 'tv' && server?.languageProfiles?.length > 0 && (
                <label className="field">
                  <span>Language profile</span>
                  <select value={f.languageProfileId ?? server.activeLanguageProfileId ?? ''} onChange={(e) => set({ languageProfileId: Number(e.target.value) })}>
                    {server.languageProfiles.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </div>
          ) : (
            <p className="muted small">Overseerr didn't list any {f.is4k ? '4K ' : ''}{data.request.type === 'tv' ? 'Sonarr' : 'Radarr'} servers, so the server, profile and folder stay as they are.</p>
          )}
        </div>
      )}
    </Modal>
  );
}

function RequestRow({ r, isAdmin, note, watch, onChanged }) {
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
          {watch && <WatchBadge w={watch} type={r.type} />}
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
              <button className="btn ghost small" disabled={!!busy} onClick={() => setModal('edit')}>
                Edit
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
      {modal === 'edit' && <EditRequestModal r={r} title={title} onClose={() => setModal(null)} onDone={onChanged} />}
    </li>
  );
}

function VideoRequests() {
  const { user, has } = useApp();
  const [filter, setFilter] = useQueryParam('filter', 'all');
  const { data, error, loading, reload } = useAsync(async () => {
    const [list, notes] = await Promise.all([svc('overseerr', '/request', { query: { take: 50, skip: 0, sort: 'added', filter } }), api('/requests/notes').catch(() => ({}))]);
    // With Tautulli: has the person who asked for each title watched it since it arrived?
    let watched = {};
    if (has('tautulli')) {
      const items = (list?.results || [])
        .filter((r) => r.media?.ratingKey || r.media?.ratingKey4k)
        .map((r) => ({ id: r.id, type: r.type, ratingKey: r.media.ratingKey, ratingKey4k: r.media.ratingKey4k, plexId: r.requestedBy?.plexId }));
      if (items.length) watched = await api('/watch/requests', { method: 'POST', body: { items } }).catch(() => ({}));
    }
    return { list, notes, watched };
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
            <RequestRow key={r.id} r={r} isAdmin={user.isAdmin} note={data.notes[r.id]} watch={data.watched[r.id]} onChanged={() => reload(true)} />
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
