import { useState } from 'react';
import { api, relTime } from '../../api.js';
import { plexPopup, shortDate } from '../../components/plexAuth.js';
import Icon from '../../components/icons.jsx';
import { Badge, Card, ErrorBox, Modal, Spinner, Toggle, useAction, useAsync, useToast } from '../../components/ui.jsx';

const LIMITS = [
  { level: '', label: 'No limit' },
  { level: 1, label: 'Kids (G, TV-Y, TV-G)' },
  { level: 2, label: 'Family (up to PG, TV-PG)' },
  { level: 3, label: 'Teens (up to PG-13, TV-14)' },
  { level: 4, label: 'Adults (Bridgarr only)' },
];
const STATUS = { active: ['ok', 'Active'], expired: ['neutral', 'Expired'], used: ['neutral', 'Used up'], disabled: ['warn', 'Turned off'] };
const blank = { label: '', libraries: [], maxUses: '1', expiresInDays: '7', accessDays: '', contentLimit: '', allowSync: false, allowLiveTv: false };

export const linkFor = (base, code) => `${(base || window.location.origin).replace(/\/+$/, '')}/join/${code}`;
const prettyCode = (c) => c.replace(/(.{4})(.{4})(.*)/, '$1 $2 $3');
const days = (n) => (n === 1 ? '1 day' : n % 365 === 0 ? `${n / 365} year${n > 365 ? 's' : ''}` : `${n} days`);

function useCopy() {
  const toast = useToast();
  return async (text) => {
    try {
      await navigator.clipboard.writeText(text);
      toast('Link copied', 'ok');
    } catch {
      window.prompt('Copy this link:', text);
    }
  };
}

function LinkAddress({ data, reload }) {
  const [busy, run] = useAction();
  const [v, setV] = useState(data.settings.inviteBaseUrl);
  return (
    <form
      className="link-address"
      onSubmit={(e) => {
        e.preventDefault();
        run('addr', () => api('/invites/settings', { method: 'PUT', body: { inviteBaseUrl: v } }), 'Saved').then(() => reload(true));
      }}
    >
      <label className="field">
        <span>Invite links start with</span>
        <div className="row gap">
          <input className="grow" value={v} placeholder={window.location.origin} onChange={(e) => setV(e.target.value)} />
          <button className="btn small" disabled={!!busy || v === data.settings.inviteBaseUrl}>
            Save
          </button>
        </div>
      </label>
      <p className="muted small">Use the address friends open Bridgarr at, for example https://bridgarr.example.com. Leave it empty to use the address you're on now.</p>
    </form>
  );
}

function PlexConnection({ data, reload }) {
  const [busy, run] = useAction();
  const [servers, setServers] = useState(null);
  const [error, setError] = useState('');
  const c = data.connected;

  const connect = async () => {
    setError('');
    try {
      const r = await plexPopup({
        start: () => api('/invites/plex/connect', { method: 'POST' }),
        check: () => api('/invites/plex/check', { method: 'POST' }),
      });
      if (r.servers) setServers(r.servers);
      else reload(true);
    } catch (e) {
      setError(e.message);
    }
  };

  if (c)
    return (
      <Card
        title="Plex server"
        actions={
          !c.fromConfig && (
            <button
              className="btn ghost small"
              disabled={!!busy}
              onClick={() => {
                if (window.confirm('Disconnect Plex? Invite links stop working until you connect again. People who already joined keep their access.'))
                  run('dc', () => api('/invites/plex', { method: 'DELETE' }), 'Plex disconnected').then(() => reload(true));
              }}
            >
              Disconnect
            </button>
          )
        }
      >
        <div className="row gap">
          <span className="plex-dot" aria-hidden="true" />
          <div>
            <div className="row-title">{c.name}</div>
            <div className="muted small">
              {c.fromConfig ? 'Connected with the token in config.json' : `Connected as ${c.owner}${c.connectedAt ? `, ${relTime(c.connectedAt)}` : ''}`}
            </div>
          </div>
        </div>
        {data.libError && <ErrorBox error={{ message: data.libError }} title="Couldn't read your libraries" />}
        <LinkAddress data={data} reload={reload} />
      </Card>
    );

  return (
    <Card title="Plex server">
      <p className="muted measure">
        Invite links add people to your Plex server for you. Sign in with the Plex account that owns the server. Bridgarr keeps its token on this
        machine and only uses it to share and unshare libraries.
      </p>
      <button className="btn plex" onClick={connect}>
        Connect Plex
      </button>
      {error && (
        <div className="error-box" role="alert">
          {error}
        </div>
      )}
      {servers && (
        <Modal title="Which server?" onClose={() => setServers(null)}>
          <p className="muted">This Plex account owns more than one server. Pick the one to share.</p>
          <div className="stack">
            {servers.map((s) => (
              <button
                key={s.id}
                className="btn"
                disabled={!!busy}
                onClick={() =>
                  run(s.id, () => api('/invites/plex/server', { method: 'POST', body: { machineId: s.id } }), `Connected to ${s.name}`).then((r) => {
                    if (r) {
                      setServers(null);
                      reload(true);
                    }
                  })
                }
              >
                {s.name}
              </button>
            ))}
          </div>
        </Modal>
      )}
    </Card>
  );
}

/** The fresh link, shown as a ticket stub. */
function Ticket({ link, base, libraries, onClose }) {
  const copy = useCopy();
  const url = linkFor(base, link.code);
  return (
    <div className="ticket" role="status">
      <div className="ticket-main">
        <div className="ticket-for">{link.label ? `For ${link.label}` : 'New invite link'}</div>
        <div className="ticket-code" aria-label={`Code ${link.code.split('').join(' ')}`}>
          {prettyCode(link.code)}
        </div>
        <div className="ticket-url">{url}</div>
        <div className="row gap wrap">
          <button className="btn primary" onClick={() => copy(url)}>
            <Icon name="copy" size={16} /> Copy link
          </button>
          <button className="btn ghost" onClick={onClose}>
            Done
          </button>
        </div>
      </div>
      <div className="ticket-stub" aria-hidden="true" />
      <ul className="ticket-terms">
        <li>{summaryLibs(link, libraries)}</li>
        <li>{link.maxUses ? `${link.maxUses === 1 ? 'One person' : `${link.maxUses} people`}` : 'Any number of people'}</li>
        <li>{link.expiresAt ? `Link works until ${shortDate(link.expiresAt)}` : "Link doesn't expire"}</li>
        <li>{link.accessDays ? `Access lasts ${days(link.accessDays)}` : 'Access has no end date'}</li>
      </ul>
    </div>
  );
}

const summaryLibs = (link, libraries) => {
  if (!link.libraries?.length) return 'Every library';
  const names = link.libraries.map((id) => libraries.find((l) => l.id === id)?.title).filter(Boolean);
  return names.length ? names.join(', ') : `${link.libraries.length} libraries`;
};

function NewLink({ data, onCreated }) {
  const [form, setForm] = useState(blank);
  const [busy, run] = useAction();
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));
  const libs = data.libraries;
  const toggleLib = (id) => set('libraries', form.libraries.includes(id) ? form.libraries.filter((x) => x !== id) : [...form.libraries, id]);

  const submit = (e) => {
    e.preventDefault();
    run('create', () =>
      api('/invites', {
        method: 'POST',
        body: {
          ...form,
          maxUses: form.maxUses ? Number(form.maxUses) : null,
          expiresInDays: form.expiresInDays ? Number(form.expiresInDays) : null,
          accessDays: form.accessDays ? Number(form.accessDays) : null,
          contentLimit: form.contentLimit || null,
        },
      }),
    ).then((r) => {
      if (r) {
        setForm(blank);
        onCreated(r);
      }
    });
  };

  return (
    <Card title="Create an invite link">
      <form className="invite-form" onSubmit={submit}>
        <label className="field">
          <span>Who's it for?</span>
          <input value={form.label} maxLength={80} placeholder="Optional, for example Mom or the Johnsons" onChange={(e) => set('label', e.target.value)} />
        </label>

        <fieldset className="field">
          <legend>Libraries they get</legend>
          <div className="chips">
            <button type="button" className={`chip${form.libraries.length === 0 ? ' on' : ''}`} aria-pressed={form.libraries.length === 0} onClick={() => set('libraries', [])}>
              Every library
            </button>
            {libs.map((l) => (
              <button type="button" key={l.id} className={`chip${form.libraries.includes(l.id) ? ' on' : ''}`} aria-pressed={form.libraries.includes(l.id)} onClick={() => toggleLib(l.id)}>
                <Icon name={l.type === 'show' ? 'tv' : l.type === 'artist' ? 'music' : 'film'} size={14} /> {l.title}
              </button>
            ))}
          </div>
        </fieldset>

        <div className="field-grid">
          <label className="field">
            <span>How many people can use it</span>
            <select value={form.maxUses} onChange={(e) => set('maxUses', e.target.value)}>
              <option value="1">One person</option>
              <option value="2">2 people</option>
              <option value="5">5 people</option>
              <option value="10">10 people</option>
              <option value="">No limit</option>
            </select>
          </label>
          <label className="field">
            <span>Link stops working</span>
            <select value={form.expiresInDays} onChange={(e) => set('expiresInDays', e.target.value)}>
              <option value="1">After 1 day</option>
              <option value="7">After 7 days</option>
              <option value="30">After 30 days</option>
              <option value="">Never</option>
            </select>
          </label>
          <label className="field">
            <span>Their access lasts</span>
            <select value={form.accessDays} onChange={(e) => set('accessDays', e.target.value)}>
              <option value="">No end date</option>
              <option value="7">7 days</option>
              <option value="30">30 days</option>
              <option value="90">90 days</option>
              <option value="365">1 year</option>
            </select>
          </label>
          <label className="field">
            <span>Content limit</span>
            <select value={form.contentLimit} onChange={(e) => set('contentLimit', e.target.value)}>
              {LIMITS.map((l) => (
                <option key={l.level} value={l.level}>
                  {l.label}
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className="row gap-lg wrap">
          <Toggle checked={form.allowSync} onChange={(v) => set('allowSync', v)} label="Allow downloads" />
          <Toggle checked={form.allowLiveTv} onChange={(v) => set('allowLiveTv', v)} label="Allow Live TV" />
        </div>
        <p className="muted small measure">
          Kids, Family and Teens limits apply in Plex and in Bridgarr. Adults only hides NC-17 and unrated titles in Bridgarr. When access ends, Bridgarr removes
          their Plex share and signs them out.
        </p>
        <div>
          <button className="btn primary" disabled={!!busy}>
            <Icon name="ticket" size={16} /> {busy ? 'Creating…' : 'Create invite link'}
          </button>
        </div>
      </form>
    </Card>
  );
}

function LinkList({ data, reload }) {
  const [busy, run] = useAction();
  const copy = useCopy();
  const links = data.links;
  if (!links.length) return null;
  return (
    <Card title={`Invite links (${links.length})`}>
      <ul className="invite-list">
        {links.map((l) => {
          const [kind, label] = STATUS[l.status];
          return (
            <li key={l.id} className={`invite-row is-${l.status}`}>
              <div className="invite-who">
                <div className="row-title">{l.label || 'Untitled link'}</div>
                <div className="muted small">
                  <span className="code-inline">{prettyCode(l.code)}</span>
                  <span className="invite-made">made {relTime(l.createdAt)}</span>
                </div>
              </div>
              <div className="invite-terms small">
                <div>{summaryLibs(l, data.libraries)}</div>
                <div className="muted">
                  {[l.accessDays ? `${days(l.accessDays)} access` : null, l.allowSync && 'downloads', l.allowLiveTv && 'Live TV', l.contentLimit && LIMITS.find((x) => x.level === l.contentLimit)?.label.split(' ')[0]]
                    .filter(Boolean)
                    .join(', ') || 'No end date'}
                </div>
              </div>
              <div className="invite-uses small">
                <div>
                  {l.maxUses ? `${l.uses} of ${l.maxUses} used` : `${l.uses} used, no limit`}
                </div>
                <div className="muted" title={l.usedBy.map((u) => u.username).join(', ')}>
                  {l.usedBy.length ? l.usedBy.map((u) => u.username).slice(-3).join(', ') : l.expiresAt ? `${l.status === 'expired' ? 'Expired' : 'Expires'} ${shortDate(l.expiresAt)}` : 'Never expires'}
                </div>
              </div>
              <Badge kind={kind}>{label}</Badge>
              <div className="invite-actions">
                {l.status === 'active' && (
                  <button className="btn small" onClick={() => copy(linkFor(data.settings.inviteBaseUrl, l.code))}>
                    <Icon name="copy" size={14} /> Copy link
                  </button>
                )}
                {(l.status === 'active' || l.status === 'disabled') && (
                  <button
                    className="btn ghost small"
                    disabled={!!busy}
                    onClick={() => run(l.id, () => api(`/invites/${l.id}`, { method: 'PATCH', body: { disabled: l.status !== 'disabled' } }), l.status === 'disabled' ? 'Link turned on' : 'Link turned off').then(() => reload(true))}
                  >
                    {l.status === 'disabled' ? 'Turn on' : 'Turn off'}
                  </button>
                )}
                <button
                  className="icon-btn danger"
                  disabled={!!busy}
                  aria-label={`Delete ${l.label || l.code}`}
                  title="Delete link"
                  onClick={() => {
                    if (window.confirm('Delete this invite link? People who already joined keep their access.')) run(l.id, () => api(`/invites/${l.id}`, { method: 'DELETE' }), 'Link deleted').then(() => reload(true));
                  }}
                >
                  <Icon name="trash" size={16} />
                </button>
              </div>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}

function Welcome({ data, reload }) {
  const [busy, run] = useAction();
  const [rules, setRules] = useState(data.settings.houseRules);
  const dirty = rules !== data.settings.houseRules;
  return (
    <Card title="Welcome walkthrough" actions={<a className="btn ghost small" href="/welcome?preview=1">Preview</a>}>
      <Toggle
        checked={data.settings.welcomeEnabled}
        disabled={!!busy}
        onChange={(v) => run('wel', () => api('/invites/settings', { method: 'PUT', body: { welcomeEnabled: v } }), v ? 'Welcome turned on' : 'Welcome turned off').then(() => reload(true))}
        label="Show people a short walkthrough after they join"
      />
      <p className="muted small measure">It covers which libraries they got, how to get Plex on their TV or phone, and how to ask for new things in Bridgarr.</p>
      <label className="field">
        <span>House rules (optional, shown as the last step)</span>
        <textarea rows={4} maxLength={4000} value={rules} placeholder={'For example:\nPlease don’t share your account.\nAsk before requesting whole box sets.'} onChange={(e) => setRules(e.target.value)} />
      </label>
      <div>
        <button className="btn primary small" disabled={!dirty || !!busy} onClick={() => run('rules', () => api('/invites/settings', { method: 'PUT', body: { houseRules: rules } }), 'House rules saved').then(() => reload(true))}>
          Save house rules
        </button>
      </div>
    </Card>
  );
}

export default function Invites() {
  const { data, error, loading, reload } = useAsync(() => api('/invites'), []);
  const [fresh, setFresh] = useState(null);
  if (loading && !data) return <Spinner />;
  if (!data) return <ErrorBox error={error} />;
  return (
    <>
      <ErrorBox error={error} />
      <PlexConnection data={data} reload={reload} />
      {data.connected && (
        <>
          {fresh && <Ticket link={fresh} base={data.settings.inviteBaseUrl} libraries={data.libraries} onClose={() => setFresh(null)} />}
          <NewLink
            data={data}
            onCreated={(l) => {
              setFresh(l);
              reload(true);
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
          />
          <LinkList data={data} reload={reload} />
        </>
      )}
      <Welcome data={data} reload={reload} />
    </>
  );
}
