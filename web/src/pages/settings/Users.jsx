import { useState } from 'react';
import { api, relTime } from '../../api.js';
import { shortDate } from '../../components/plexAuth.js';
import { Link } from '../../router.jsx';
import { Badge, Card, ErrorBox, Modal, Spinner, Toggle, useAction, useApp, useAsync, useToast } from '../../components/ui.jsx';

const toInput = (iso) => (iso ? new Date(iso).toISOString().slice(0, 10) : '');

function AccessModal({ u, onClose, onSaved }) {
  const [busy, run] = useAction();
  const toast = useToast();
  const [date, setDate] = useState(toInput(u.accessExpiresAt) || toInput(new Date(Date.now() + 30 * 864e5).toISOString()));
  const save = (until) =>
    run('acc', () => api(`/users/${u.id}/access`, { method: 'PUT', body: { until } })).then((r) => {
      if (!r) return;
      toast(r.note || (until ? `${u.username}: access until ${shortDate(until)}` : `${u.username}: no end date`), r.note && /wouldn't/.test(r.note) ? 'err' : 'ok');
      onSaved();
    });
  const min = toInput(new Date(Date.now() + 864e5).toISOString());
  return (
    <Modal
      title={u.accessExpired ? `Give ${u.username} access again` : `${u.username}'s access`}
      onClose={onClose}
      footer={
        <>
          <button className="btn ghost" disabled={!!busy} onClick={() => save(null)}>
            No end date
          </button>
          <button className="btn primary" disabled={!!busy || !date} onClick={() => save(new Date(`${date}T23:59:00`).toISOString())}>
            {u.accessExpired ? 'Restore access' : 'Save'}
          </button>
        </>
      }
    >
      {u.accessExpired && (
        <p className="muted">
          Their access ended{u.accessExpiresAt ? ` on ${shortDate(u.accessExpiresAt)}` : ''}. Restoring it signs them back in to Bridgarr
          {u.plexShared ? ' and re-shares your Plex server. Plex emails them an invite to accept.' : '.'}
        </p>
      )}
      <label className="field">
        <span>Access lasts until</span>
        <input type="date" min={min} value={date} onChange={(e) => setDate(e.target.value)} />
      </label>
      <p className="muted small">When the date passes, Bridgarr removes their Plex share and signs them out. They get a heads-up 3 days before.</p>
    </Modal>
  );
}

function DeleteModal({ u, plexConnected, onClose, onDone }) {
  const [busy, run] = useAction();
  const [plex, setPlex] = useState(!!u.plexShared);
  return (
    <Modal
      title={`Delete ${u.username}?`}
      onClose={onClose}
      footer={
        <>
          <button className="btn ghost" onClick={onClose}>
            Cancel
          </button>
          <button className="btn danger" disabled={!!busy} onClick={() => run('del', () => api(`/users/${u.id}${plex ? '?plex=1' : ''}`, { method: 'DELETE' }), plex ? 'Account deleted and Plex access removed' : 'Account deleted').then((r) => r && onDone())}>
            Delete account
          </button>
        </>
      }
    >
      <p className="muted">They're signed out right away, and their personal notification channels are deleted.</p>
      {plexConnected && u.method === 'plex' && (
        <label className="check">
          <input type="checkbox" checked={plex} onChange={(e) => setPlex(e.target.checked)} />
          <span>Also remove their access to your Plex server</span>
        </label>
      )}
    </Modal>
  );
}

function syncSummary(r) {
  if (!r) return '';
  const when = relTime(r.at).replace(/^now$/, 'just now');
  if (r.error) return `Couldn’t reach Overseerr (${when}): ${r.error}`;
  const parts = [r.added && `${r.added} added`, r.approved && `${r.approved} approved`, r.removed && `${r.removed} removed`].filter(Boolean);
  return `${r.total} Overseerr ${r.total === 1 ? 'user' : 'users'}: ${parts.length ? parts.join(', ') : 'nothing new'}. Checked ${when}.`;
}

function SeerSync({ data, reload }) {
  const [busy, run] = useAction();
  const on = !!data?.settings.seerSync;
  return (
    <div className="seer-sync">
      <Toggle
        checked={on}
        disabled={!!busy || (!on && !data?.seerConnected)}
        onChange={(v) => run('seer', () => api('/users/seer-sync', { method: 'PUT', body: { enabled: v } }), v ? null : 'Overseerr pre-approval turned off').then((r) => {
          reload(true);
          return r;
        })}
        label="Pre-approve Overseerr users"
      />
      <p className="muted small">
        {data?.seerConnected
          ? 'Everyone with an Overseerr account gets in the first time they sign in with Plex, without waiting for approval. Bridgarr checks Overseerr every hour and when someone new signs in. It never makes anyone an admin.'
          : 'Connect Overseerr in Settings → Apps to use this.'}
      </p>
      {on && (
        <div className="row gap wrap">
          <span className={`small grow ${data?.seerSync?.error ? 'err-text' : 'muted'}`}>{syncSummary(data?.seerSync)}</span>
          <button className="btn ghost small" disabled={!!busy} onClick={() => run('seer-now', () => api('/users/seer-sync', { method: 'POST' })).then((r) => (reload(true), r))}>
            {busy === 'seer-now' ? 'Syncing…' : 'Sync now'}
          </button>
        </div>
      )}
    </div>
  );
}

const ROLE_LABEL = { admin: 'Admin', user: 'User', pending: 'Pending approval', disabled: 'Disabled' };

export default function Users() {
  const { user: me } = useApp();
  const [busy, run] = useAction();
  const [invite, setInvite] = useState({ key: '', role: 'user' });
  const [accessFor, setAccessFor] = useState(null);
  const [deleting, setDeleting] = useState(null);
  const { data, error, loading, reload } = useAsync(() => api('/users'), []);

  if (loading && !data) return <Spinner />;
  const list = [...(data?.users || [])].sort((a, b) => {
    const order = { pending: 0, admin: 1, user: 2, disabled: 3 };
    return order[a.role] - order[b.role] || (a.username || '').localeCompare(b.username || '');
  });
  const pending = list.filter((u) => u.role === 'pending').length;

  const setRole = (u, role) => run(u.id, () => api(`/users/${u.id}`, { method: 'PATCH', body: { role } }), `${u.username}: ${ROLE_LABEL[role]}`).then(() => reload(true));

  return (
    <>
      <ErrorBox error={error} />
      <div className="grid-2">
        <Card title="New accounts">
          <p className="muted">
            For people on your Plex server signing in for the first time. Anyone you invited or pre-approved always goes straight in.
          </p>
          <select
            value={data?.settings.newUserRole}
            disabled={!!busy}
            onChange={(e) =>
              run('policy', () => api('/users/settings', { method: 'PUT', body: { newUserRole: e.target.value } }), 'Saved').then(() => reload(true))
            }
          >
            <option value="user">Let them in as regular users</option>
            <option value="pending">Hold them for my approval</option>
          </select>
          <SeerSync data={data} reload={reload} />
        </Card>
        <Card title="Pre-approve a Plex account">
          <p className="muted">
            For someone already on your Plex server. They're let in the first time they sign in with that username or email. To bring someone
            new to your server, use an <Link to="/settings?tab=invites">invite link</Link>.
          </p>
          <form
            className="row gap wrap"
            onSubmit={(e) => {
              e.preventDefault();
              run('invite', () => api('/users', { method: 'POST', body: invite }), `Invited ${invite.key}`).then((r) => {
                if (r) {
                  setInvite({ key: '', role: 'user' });
                  reload(true);
                }
              });
            }}
          >
            <input className="grow" placeholder="Plex username or email" value={invite.key} onChange={(e) => setInvite({ ...invite, key: e.target.value })} />
            <select value={invite.role} onChange={(e) => setInvite({ ...invite, role: e.target.value })}>
              <option value="user">User</option>
              <option value="admin">Admin</option>
            </select>
            <button className="btn primary" disabled={!invite.key.trim() || !!busy}>
              Invite
            </button>
          </form>
        </Card>
      </div>

      {accessFor && <AccessModal u={accessFor} onClose={() => setAccessFor(null)} onSaved={() => (setAccessFor(null), reload(true))} />}
      {deleting && <DeleteModal u={deleting} plexConnected={data?.plexConnected} onClose={() => setDeleting(null)} onDone={() => (setDeleting(null), reload(true))} />}
      <Card title={`Accounts (${list.length})`} actions={pending ? <Badge kind="warn">{pending} waiting for approval</Badge> : null}>
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Account</th>
                <th>Role</th>
                <th title="Hide titles above this rating for this person">Content limit</th>
                <th>Last seen</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {list.map((u) => {
                const locked = u.configAdmin || u.id === me.id;
                return (
                  <tr key={u.id} className={u.role === 'pending' ? 'highlight' : ''}>
                    <td>
                      <div className="row gap">
                        {u.thumb ? <img className="avatar-sm" src={u.thumb} alt="" /> : <span className="avatar-sm">{u.username?.[0]}</span>}
                        <div>
                          <div className="row-title">
                            {u.username} {u.id === me.id && <Badge kind="info">you</Badge>}
                          </div>
                          <div className="muted small">
                            {u.invited ? (u.fromSeer ? 'From Overseerr, hasn’t signed in yet' : 'Invited, hasn’t signed in yet') : u.method === 'local' ? 'Local admin password' : u.email || 'Plex account'}
                          </div>
                          {(u.accessExpiresAt || u.accessExpired || u.plexInvitePending) && (
                            <div className="row gap wrap user-access">
                              {u.accessExpired ? (
                                <Badge kind="warn">Access ended {shortDate(u.accessExpiresAt)}</Badge>
                              ) : (
                                u.accessExpiresAt && <Badge kind="info">Until {shortDate(u.accessExpiresAt)}</Badge>
                              )}
                              {u.plexInvitePending && !u.accessExpired && <span className="muted small" title="They need to accept the email from Plex before the server shows up">Plex invite not accepted yet</span>}
                            </div>
                          )}
                        </div>
                      </div>
                    </td>
                    <td>
                      {locked ? (
                        <span className="row gap">
                          <Badge kind="info">{ROLE_LABEL[u.role]}</Badge>
                          {u.owner ? <span className="muted small">owner</span> : u.configAdmin && <span className="muted small">set in config</span>}
                        </span>
                      ) : (
                        <select value={u.role} disabled={busy === u.id || u.accessExpired} title={u.accessExpired ? 'Use Restore to give them access again' : undefined} onChange={(e) => setRole(u, e.target.value)}>
                          {Object.entries(ROLE_LABEL).map(([k, v]) => (
                            <option key={k} value={k}>
                              {v}
                            </option>
                          ))}
                        </select>
                      )}
                    </td>
                    <td>
                      {u.role === 'admin' ? (
                        <span className="muted small">—</span>
                      ) : (
                        <select
                          value={u.contentLimit ?? ''}
                          disabled={busy === u.id}
                          onChange={(e) =>
                            run(u.id, () => api(`/users/${u.id}`, { method: 'PATCH', body: { contentLimit: e.target.value || null } }), e.target.value ? `${u.username}: content limited` : `${u.username}: no limit`).then(() =>
                              reload(true),
                            )
                          }
                        >
                          <option value="">No limit</option>
                          {(data?.limits || []).map((l) => (
                            <option key={l.level} value={l.level}>
                              {l.label}
                            </option>
                          ))}
                        </select>
                      )}
                    </td>
                    <td className="muted small nowrap">{u.lastSeen ? relTime(u.lastSeen) : '—'}</td>
                    <td className="right nowrap">
                      {u.role === 'pending' && (
                        <button className="btn primary small" disabled={!!busy} onClick={() => setRole(u, 'user')}>
                          Approve
                        </button>
                      )}
                      {u.id !== me.id && !u.invited && (
                        <button
                          className="btn ghost small"
                          disabled={!!busy}
                          title="End all of this person's sessions; they'll need to sign in again"
                          onClick={() => run(u.id, () => api(`/users/${u.id}/revoke`, { method: 'POST' }), `Signed ${u.username} out everywhere`)}
                        >
                          Sign out
                        </button>
                      )}
                      {!locked && u.role !== 'admin' && !u.invited && (
                        <button className={`btn small${u.accessExpired ? ' primary' : ' ghost'}`} disabled={!!busy} onClick={() => setAccessFor(u)}>
                          {u.accessExpired ? 'Restore' : u.accessExpiresAt ? 'Change end date' : 'Set end date'}
                        </button>
                      )}
                      {!locked && (
                        <button className="btn danger small" disabled={!!busy} onClick={() => setDeleting(u)}>
                          Delete
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className="muted small">
          Content limits use US ratings and hide anything rated higher, or not rated, everywhere in Bridgarr: Explore, search, library, calendar and
          requests. Changing a limit here doesn't change Plex, but a limit set by an invite link was also applied in Plex when that person joined. Disabling or deleting an account signs that person out immediately. Admins listed in <code>config.json</code> can’t be changed
          here so you can never lock yourself out.
        </p>
      </Card>
    </>
  );
}
