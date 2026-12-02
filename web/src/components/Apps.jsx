import { useState } from 'react';
import { api } from '../api.js';
import Icon from './icons.jsx';
import { Badge, ErrorBox, Spinner, useAction, useAsync } from './ui.jsx';

const WHAT = {
  overseerr: 'Explore, search and requests',
  radarr: 'Movies',
  sonarr: 'TV shows',
  prowlarr: 'Indexers',
  bazarr: 'Subtitles',
  lidarr: 'Music requests (optional)',
  tautulli: 'Watch history and stats (optional)',
};

function AppForm({ app, onSaved, onCancel }) {
  const [busy, run] = useAction();
  const [f, setF] = useState({ url: app.url, apiKey: '', publicUrl: app.publicUrl });
  const [result, setResult] = useState(null);
  const set = (k, v) => (setF((x) => ({ ...x, [k]: v })), setResult(null));
  const test = () => run('test', () => api(`/apps/${app.id}/test`, { method: 'POST', body: f })).then((r) => r && setResult(r));
  const save = (e) => {
    e.preventDefault();
    run('save', async () => {
      const t = await api(`/apps/${app.id}/test`, { method: 'POST', body: f });
      setResult(t);
      if (!t.ok && !window.confirm(`${t.error}\n\nSave anyway?`)) return null;
      return api(`/apps/${app.id}`, { method: 'PUT', body: f });
    }).then((r) => r && onSaved(r));
  };
  return (
    <form className="app-form" onSubmit={save}>
      <div className="field-grid">
        <label className="field">
          <span>Address</span>
          <input value={f.url} placeholder={`http://192.168.1.20:${app.portHint}`} onChange={(e) => set('url', e.target.value)} autoComplete="off" spellCheck="false" />
        </label>
        <label className="field">
          <span>API key</span>
          <input type="password" value={f.apiKey} placeholder={app.hasKey ? 'Saved (leave empty to keep)' : 'Paste the API key'} onChange={(e) => set('apiKey', e.target.value)} autoComplete="off" spellCheck="false" />
        </label>
      </div>
      <p className="muted small">Find the key in {app.keyHelp}. Use the address Bridgarr's container can reach; inside Docker, "localhost" means the Bridgarr container itself.</p>
      <details className="app-more">
        <summary>Address people open in their browser (optional)</summary>
        <label className="field">
          <span>Public address</span>
          <input value={f.publicUrl} placeholder="https://radarr.example.com" onChange={(e) => set('publicUrl', e.target.value)} autoComplete="off" spellCheck="false" />
        </label>
        <p className="muted small">Used for "Open in {app.label}" links. Leave empty to use the address above.</p>
      </details>
      {result && (
        <div className={`test-result ${result.ok ? 'ok' : 'bad'}`} role="status">
          <Icon name={result.ok ? 'check' : 'x'} size={16} />
          {result.ok ? `Connected to ${app.label}${result.version ? ` ${result.version}` : ''} (${result.latencyMs} ms)` : result.error}
        </div>
      )}
      <div className="row gap wrap">
        <button className="btn primary" disabled={!!busy || !f.url.trim()}>
          {busy === 'save' ? 'Saving…' : 'Save'}
        </button>
        <button type="button" className="btn" disabled={!!busy || !f.url.trim()} onClick={test}>
          {busy === 'test' ? 'Testing…' : 'Test'}
        </button>
        {onCancel && (
          <button type="button" className="btn ghost" onClick={onCancel}>
            Cancel
          </button>
        )}
      </div>
    </form>
  );
}

/** Connect Overseerr, Radarr, Sonarr and the rest. Used on the setup screen and in Settings → Apps. */
export default function Apps({ onChange, startOpen }) {
  const { data, error, loading, reload } = useAsync(() => api('/apps'), []);
  const [open, setOpen] = useState(startOpen ?? null);
  const [busy, run] = useAction();
  if (loading && !data) return <Spinner />;
  if (!data) return <ErrorBox error={error} />;
  const apps = data.apps;
  const done = () => {
    setOpen(null);
    reload(true);
    onChange?.();
  };
  return (
    <ul className="app-list">
      {apps.map((a) => (
        <li key={a.id} className={`app-row${open === a.id ? ' open' : ''}`}>
          <div className="app-head">
            <span className={`app-dot${a.configured ? ' on' : ''}`} aria-hidden="true" />
            <div className="grow">
              <div className="row-title">{a.label}</div>
              <div className="muted small">{a.configured ? a.url : WHAT[a.id]}</div>
            </div>
            {a.locked ? (
              <Badge kind="neutral" title="Change it in config.json or the environment variables">
                Set in config.json
              </Badge>
            ) : open === a.id ? null : a.configured ? (
              <div className="row gap">
                <button className="btn ghost small" onClick={() => setOpen(a.id)}>
                  Edit
                </button>
                <button
                  className="icon-btn danger"
                  aria-label={`Disconnect ${a.label}`}
                  title="Disconnect"
                  disabled={!!busy}
                  onClick={() => window.confirm(`Disconnect ${a.label}? Bridgarr stops showing its data. Nothing changes in ${a.label} itself.`) && run(a.id, () => api(`/apps/${a.id}`, { method: 'DELETE' }), `${a.label} disconnected`).then(done)}
                >
                  <Icon name="trash" size={16} />
                </button>
              </div>
            ) : (
              <button className="btn small" onClick={() => setOpen(a.id)}>
                <Icon name="plus" size={14} /> Connect
              </button>
            )}
          </div>
          {open === a.id && <AppForm app={a} onSaved={done} onCancel={() => setOpen(null)} />}
        </li>
      ))}
    </ul>
  );
}
