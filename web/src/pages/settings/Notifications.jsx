import { useEffect, useState } from 'react';
import { api, relTime } from '../../api.js';
import { Badge, Card, Empty, ErrorBox, Spinner, Toggle, useAction, useAsync, useToast } from '../../components/ui.jsx';
import { ChannelList, ChannelPicker, EventPicker } from '../../components/notify.jsx';

function copy(text, toast) {
  const done = () => toast('Copied');
  if (navigator.clipboard?.writeText) navigator.clipboard.writeText(text).then(done, () => fallback());
  else fallback();
  function fallback() {
    const ta = document.createElement('textarea');
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
    done();
  }
}

const HOOK_HELP = {
  radarr: {
    label: 'Radarr',
    steps: 'Settings → Connect → + → Webhook. Method POST. Turn on: On Grab, On File Import, On File Upgrade, On Movie Added, On Manual Interaction Required.',
  },
  sonarr: {
    label: 'Sonarr',
    steps: 'Settings → Connect → + → Webhook. Method POST. Turn on: On Grab, On File Import, On File Upgrade, On Series Add, On Manual Interaction Required.',
  },
  lidarr: {
    label: 'Lidarr',
    steps: 'Settings → Connect → + → Webhook. Method POST. Turn on: On Release Grab, On Release Import, On Upgrade, On Artist Add, On Import Failure.',
  },
  overseerr: {
    label: 'Overseerr',
    steps: 'Settings → Notifications → Webhook. Enable it, paste the URL, keep the default JSON payload, and tick the request and issue types you want.',
  },
  bazarr: {
    label: 'Bazarr',
    steps: 'Settings → Notifications → Add, and paste this as the provider URL (Bazarr sends through Apprise; json:// is Apprise’s JSON format).',
    apprise: true,
  },
};

function Webhooks({ settings, configured, onRotate }) {
  const toast = useToast();
  const base = (settings.publicBaseUrl || window.location.origin).replace(/\/+$/, '');
  const sources = Object.keys(HOOK_HELP).filter((s) => configured.includes(s));
  return (
    <Card
      title="Connect your apps"
      actions={
        <button
          className="btn ghost small"
          onClick={() => window.confirm('Generate a new webhook token? Every app will need its URL updated.') && onRotate()}
        >
          New token
        </button>
      }
    >
      <p className="muted">
        Add one webhook in each app so Bridgarr hears about requests, downloads and subtitles. Health checks, outages and disk space
        don't need a webhook; Bridgarr checks those itself (Prowlarr needs nothing).
        {!settings.publicBaseUrl && ' URLs use this browser’s address; set a Bridgarr URL below if your apps reach it by a different one.'}
      </p>
      <ul className="list">
        {sources.map((s) => {
          let url = `${base}/api/hooks/${s}/${settings.webhookToken}`;
          if (HOOK_HELP[s].apprise) url = url.replace(/^http(s?):\/\//, 'json$1://');
          return (
            <li key={s} className="hook-row">
              <div className="row gap">
                <strong className="hook-name">{HOOK_HELP[s].label}</strong>
                <code className="grow hook-url">{url}</code>
                <button className="btn small" onClick={() => copy(url, toast)}>
                  Copy
                </button>
              </div>
              <div className="muted small">{HOOK_HELP[s].steps}</div>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}

function RuleCard({ rule, meta, channels, onSaved, onDelete }) {
  const [draft, setDraft] = useState(rule);
  const [open, setOpen] = useState(!rule.id);
  const [busy, run] = useAction();
  useEffect(() => setDraft(rule), [rule]);
  const dirty = JSON.stringify(draft) !== JSON.stringify(rule);
  const save = () =>
    run('save', () => (rule.id ? api(`/notify/rules/${rule.id}`, { method: 'PUT', body: draft }) : api('/notify/rules', { method: 'POST', body: draft })), 'Rule saved').then(
      (r) => {
        if (r) {
          setOpen(false);
          onSaved();
        }
      },
    );
  const names = draft.channelIds.map((id) => channels.find((c) => c.id === id)?.name).filter(Boolean);
  return (
    <div className="rule">
      <div className="row gap">
        <Toggle checked={draft.enabled} onChange={(v) => setDraft({ ...draft, enabled: v })} />
        {open ? (
          <input className="rule-name" value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
        ) : (
          <strong className="rule-title">{draft.name}</strong>
        )}
        {!open && (
          <span className="muted small grow ellipsis">
            {draft.events.length} event{draft.events.length === 1 ? '' : 's'} → {names.length ? names.join(', ') : 'no channels'}
          </span>
        )}
        {open && <span className="grow" />}
        {(dirty || !rule.id) && (
          <button className="btn primary small" disabled={!!busy} onClick={save}>
            Save
          </button>
        )}
        {rule.id && (
          <button className="btn ghost small" onClick={() => setOpen(!open)}>
            {open ? 'Close' : 'Edit'}
          </button>
        )}
        <button className="btn ghost small" disabled={!!busy} onClick={onDelete}>
          Delete
        </button>
      </div>
      {open && (
        <>
          <div className="label">When any of these happen</div>
          <EventPicker events={meta.events} value={draft.events} onChange={(events) => setDraft({ ...draft, events })} />
          <div className="label">Send to</div>
          <ChannelPicker channels={channels} value={draft.channelIds} onChange={(channelIds) => setDraft({ ...draft, channelIds })} />
        </>
      )}
    </div>
  );
}

function Rules({ meta, rules, channels, reload }) {
  const [drafts, setDrafts] = useState([]);
  const [busy, run] = useAction();
  const all = channels.map((c) => c.id);

  const starter = () =>
    run(
      'starter',
      async () => {
        await api('/notify/rules', {
          method: 'POST',
          body: { name: 'Problems', enabled: true, channelIds: all, events: ['service.down', 'service.up', 'health.issue', 'disk.low', 'download.attention', 'download.stalled', 'request.failed', 'issue.reported'] },
        });
        await api('/notify/rules', {
          method: 'POST',
          body: { name: 'Activity', enabled: true, channelIds: all, events: ['request.pending', 'download.imported', 'download.upgraded'] },
        });
      },
      'Starter rules created',
    ).then(() => reload(true));

  return (
    <Card
      title="Rules"
      actions={
        <button className="btn small" onClick={() => setDrafts([...drafts, { key: Math.random(), name: 'New rule', events: [], channelIds: [], enabled: true }])}>
          + Add rule
        </button>
      }
    >
      <p className="muted">Each rule sends the events you tick to the shared channels you pick. One event can match several rules; each channel still only gets it once.</p>
      {!rules.length && !drafts.length && (
        <Empty>
          No rules yet.{' '}
          {channels.length > 0 && (
            <button className="btn small" disabled={!!busy} onClick={starter}>
              Create starter rules
            </button>
          )}
        </Empty>
      )}
      {rules.map((r) => (
        <RuleCard
          key={r.id}
          rule={r}
          meta={meta}
          channels={channels}
          onSaved={() => reload(true)}
          onDelete={() => window.confirm(`Delete rule “${r.name}”?`) && api(`/notify/rules/${r.id}`, { method: 'DELETE' }).then(() => reload(true))}
        />
      ))}
      {drafts.map((d) => (
        <RuleCard
          key={d.key}
          rule={d}
          meta={meta}
          channels={channels}
          onSaved={() => {
            setDrafts(drafts.filter((x) => x.key !== d.key));
            reload(true);
          }}
          onDelete={() => setDrafts(drafts.filter((x) => x.key !== d.key))}
        />
      ))}
    </Card>
  );
}

function Delivery({ settings, reload }) {
  const [draft, setDraft] = useState(settings);
  const [busy, run] = useAction();
  useEffect(() => setDraft(settings), [settings]);
  return (
    <Card title="Monitoring & delivery">
      <div className="form-grid">
        <label>
          Check services every (seconds)
          <input type="number" min="30" value={draft.pollSeconds} onChange={(e) => setDraft({ ...draft, pollSeconds: e.target.value })} />
        </label>
        <label>
          Warn when a disk has less than (GB)
          <input type="number" min="0" value={draft.diskLowGb} onChange={(e) => setDraft({ ...draft, diskLowGb: e.target.value })} />
        </label>
        <label>
          Apprise API URL (only for Apprise channels)
          <input placeholder="http://apprise:8000" value={draft.appriseUrl} onChange={(e) => setDraft({ ...draft, appriseUrl: e.target.value })} />
        </label>
        <label>
          Bridgarr URL as your apps see it (optional)
          <input placeholder="http://10.0.0.10:5150" value={draft.publicBaseUrl} onChange={(e) => setDraft({ ...draft, publicBaseUrl: e.target.value })} />
        </label>
      </div>
      <div className="label">Stalled downloads</div>
      <div className="row gap wrap">
        <Toggle checked={draft.stallEnabled} onChange={(v) => setDraft({ ...draft, stallEnabled: v })} label="Watch for downloads that stop making progress" />
      </div>
      {draft.stallEnabled && (
        <div className="form-grid">
          <label>
            Counts as stalled after (minutes without progress)
            <input type="number" min="10" value={draft.stallMinutes} onChange={(e) => setDraft({ ...draft, stallMinutes: e.target.value })} />
          </label>
          <label>
            Then
            <select value={draft.stallAction} onChange={(e) => setDraft({ ...draft, stallAction: e.target.value })}>
              <option value="swap">Remove it, blocklist that release, and search for another</option>
              <option value="notify">Just tell me</option>
            </select>
          </label>
        </div>
      )}
      <p className="muted small">
        Covers Radarr, Sonarr and Lidarr. A title is only swapped 3 times in 24 hours; after that you get an alert instead. Add “Stalled download replaced” to a rule to hear about it.
      </p>
      <div className="row gap">
        <button
          className="btn primary small"
          disabled={!!busy}
          onClick={() => run('save', () => api('/notify/settings', { method: 'PUT', body: draft }), 'Settings saved').then(() => reload(true))}
        >
          Save
        </button>
        <button className="btn ghost small" disabled={!!busy} onClick={() => run('run', () => api('/notify/monitor/run', { method: 'POST' }), 'Checked all services').then(() => reload(true))}>
          Check now
        </button>
      </div>
    </Card>
  );
}

function Log() {
  const { data, loading, reload } = useAsync(() => api('/notify/log'), [], { interval: 15000 });
  if (loading && !data) return <Spinner />;
  return (
    <Card title="Recent notifications" actions={<button className="btn ghost small" onClick={() => reload()}>Refresh</button>}>
      {!data?.length ? (
        <Empty>Nothing sent since Bridgarr started.</Empty>
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>When</th>
                <th>Event</th>
                <th>Message</th>
                <th>Delivered to</th>
              </tr>
            </thead>
            <tbody>
              {data.map((n, i) => (
                <tr key={i}>
                  <td className="muted small nowrap" title={new Date(n.at).toLocaleString()}>
                    {relTime(n.at)}
                  </td>
                  <td className="nowrap">
                    <code>{n.type}</code>
                  </td>
                  <td>
                    <div className="row-title">{n.title}</div>
                    {n.body && <div className="muted small ellipsis">{n.body}</div>}
                  </td>
                  <td>
                    <div className="row gap wrap">
                      {n.deliveries.length ? (
                        n.deliveries.map((d, j) => (
                          <Badge key={j} kind={d.ok ? 'ok' : 'err'} title={d.error || `${d.ms} ms`}>
                            {d.ok ? '✓' : '✕'} {d.channel}
                          </Badge>
                        ))
                      ) : (
                        <span className="muted small">no matching rule</span>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

export default function Notifications() {
  const toast = useToast();
  const { data, error, loading, reload } = useAsync(async () => {
    const [meta, admin] = await Promise.all([api('/notify/meta'), api('/notify/admin')]);
    return { meta, ...admin };
  }, []);
  if (loading && !data) return <Spinner />;
  if (error) return <ErrorBox error={error} />;

  return (
    <>
      <Card title="Shared channels">
        <p className="muted">Where admin alerts go. Everyone can also add their own channels for their requests on their Account page.</p>
        <ChannelList meta={data.meta} channels={data.channels} base="/notify/channels" reload={reload} />
      </Card>
      <Rules meta={data.meta} rules={data.rules} channels={data.channels} reload={reload} />
      <Webhooks
        settings={data.settings}
        configured={data.configured}
        onRotate={() => api('/notify/settings/rotate-token', { method: 'POST' }).then(() => (toast('New token generated'), reload(true)))}
      />
      <Delivery settings={data.settings} reload={reload} />
      <Log />
    </>
  );
}
