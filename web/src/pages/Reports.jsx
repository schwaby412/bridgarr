import { useState } from 'react';
import { svc, tmdbImage, relTime } from '../api.js';
import { useTmdbTitle, titleLink } from '../components/media.jsx';
import { ISSUE_TYPES } from '../components/report.jsx';
import { Link, useQueryParam } from '../router.jsx';
import { Badge, Empty, ErrorBox, Modal, PageHeader, Poster, Spinner, Tabs, useAction, useApp, useAsync } from '../components/ui.jsx';

const where = (i) => (i.problemSeason ? `Season ${i.problemSeason}${i.problemEpisode ? `, episode ${i.problemEpisode}` : ''}` : '');

function IssueModal({ id, onClose, onChanged }) {
  const { user } = useApp();
  const [busy, run] = useAction();
  const [msg, setMsg] = useState('');
  const { data, error, loading, reload } = useAsync(() => svc('overseerr', `/issue/${id}`), [id]);
  const d = useTmdbTitle(data?.media);
  const act = (path, okMsg) => run(path, () => svc('overseerr', `/issue/${id}/${path}`, { method: 'POST' }), okMsg).then(() => (reload(true), onChanged()));
  return (
    <Modal title={d ? `${ISSUE_TYPES[data?.issueType] || 'Problem'} report: ${d.title}` : 'Report'} onClose={onClose} wide>
      {loading && <Spinner />}
      <ErrorBox error={error} />
      {data && (
        <>
          <div className="row gap wrap">
            <Badge kind={data.status === 1 ? 'warn' : 'ok'}>{data.status === 1 ? 'Open' : 'Resolved'}</Badge>
            <Badge kind="neutral">{ISSUE_TYPES[data.issueType]}</Badge>
            {where(data) && <span className="muted small">{where(data)}</span>}
            <span className="grow" />
            {data.media && (
              <Link to={titleLink({ mediaType: data.media.mediaType, id: data.media.tmdbId })} className="small">
                Open title →
              </Link>
            )}
          </div>
          <ul className="comments">
            {(data.comments || []).map((c) => (
              <li key={c.id}>
                <div className="row gap">
                  <strong>{c.user?.displayName || 'Someone'}</strong>
                  <span className="muted small">{relTime(c.createdAt)}</span>
                </div>
                <div className="comment-body">{c.message}</div>
              </li>
            ))}
          </ul>
          <form
            className="form-col"
            onSubmit={(e) => {
              e.preventDefault();
              run('c', () => svc('overseerr', `/issue/${id}/comment`, { method: 'POST', body: { message: msg.trim() } }), 'Reply posted').then((r) => r && (setMsg(''), reload(true)));
            }}
          >
            <textarea rows={3} placeholder="Write a reply…" value={msg} onChange={(e) => setMsg(e.target.value)} />
            <div className="row gap">
              <button className="btn primary small" disabled={!msg.trim() || !!busy}>
                Reply
              </button>
              <span className="grow" />
              {user.isAdmin &&
                (data.status === 1 ? (
                  <button type="button" className="btn small" disabled={!!busy} onClick={() => act('resolved', 'Marked resolved')}>
                    ✓ Mark resolved
                  </button>
                ) : (
                  <button type="button" className="btn small" disabled={!!busy} onClick={() => act('open', 'Reopened')}>
                    Reopen
                  </button>
                ))}
              {user.isAdmin && (
                <button
                  type="button"
                  className="btn danger small"
                  disabled={!!busy}
                  onClick={() =>
                    window.confirm('Delete this report?') && run('d', () => svc('overseerr', `/issue/${id}`, { method: 'DELETE' }), 'Report deleted').then(() => (onChanged(), onClose()))
                  }
                >
                  Delete
                </button>
              )}
            </div>
          </form>
        </>
      )}
    </Modal>
  );
}

function IssueRow({ i, onOpen }) {
  const d = useTmdbTitle(i.media);
  return (
    <li className="request-row clickable" onClick={onOpen}>
      <Poster src={tmdbImage(d?.poster, 'w92')} alt={d?.title || '…'} />
      <div className="grow">
        <div className="row-title">
          {d?.title || '…'} {d?.year && <span className="muted">({d.year})</span>}
        </div>
        <div className="muted small">
          {ISSUE_TYPES[i.issueType]} problem{where(i) && ` · ${where(i)}`} · reported by {i.createdBy?.displayName || 'someone'} {relTime(i.createdAt)}
          {i.comments?.length ? ` · ${i.comments.length} message${i.comments.length === 1 ? '' : 's'}` : ''}
        </div>
        {i.comments?.[0]?.message && <div className="small clamp">{i.comments[0].message}</div>}
      </div>
      <Badge kind={i.status === 1 ? 'warn' : 'ok'}>{i.status === 1 ? 'Open' : 'Resolved'}</Badge>
    </li>
  );
}

export default function Reports() {
  const { user } = useApp();
  const [filter, setFilter] = useQueryParam('filter', 'open');
  const [openId, setOpenId] = useState(null);
  const { data, error, loading, reload } = useAsync(() => svc('overseerr', '/issue', { query: { take: 50, skip: 0, sort: 'added', filter } }), [filter]);
  return (
    <>
      <PageHeader
        title="Reports"
        subtitle={user.isAdmin ? 'Problems people found with files: bad audio, missing subtitles, wrong episode…' : 'Problems you reported. Use "Report a problem" on any title page to add one.'}
      />
      <Tabs
        tabs={[
          { id: 'open', label: 'Open' },
          { id: 'resolved', label: 'Fixed' },
          { id: 'all', label: 'All' },
        ]}
        value={filter}
        onChange={setFilter}
      />
      <ErrorBox error={error} />
      {loading && !data ? (
        <Spinner />
      ) : data?.results?.length ? (
        <ul className="request-list">
          {data.results.map((i) => (
            <IssueRow key={i.id} i={i} onOpen={() => setOpenId(i.id)} />
          ))}
        </ul>
      ) : (
        <Empty>{filter === 'open' ? 'No open reports. Everything’s working.' : 'Nothing here.'}</Empty>
      )}
      {openId && <IssueModal id={openId} onClose={() => setOpenId(null)} onChanged={() => reload(true)} />}
    </>
  );
}
