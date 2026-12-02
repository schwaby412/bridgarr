// Shared pieces for notification settings (used by admin Settings and the Account page).
import { useState } from 'react';
import { api } from '../api.js';
import { Badge, Empty, Modal, Toggle, useAction } from './ui.jsx';

export function ChannelEditor({ meta, channel, onSave, onClose }) {
  const types = meta.channelTypes;
  const [type, setType] = useState(channel?.type || 'discord');
  const [name, setName] = useState(channel?.name || '');
  const [config, setConfig] = useState(channel?.config || {});
  const [enabled, setEnabled] = useState(channel ? channel.enabled : true);
  const [busy, run] = useAction();
  const def = types[type];

  const save = () =>
    run('save', () => onSave({ name: name || def.label, type, config, enabled }), channel ? 'Channel updated' : 'Channel added').then(
      (r) => r && onClose(),
    );

  return (
    <Modal
      title={channel ? `Edit ${channel.name}` : 'Add notification channel'}
      onClose={onClose}
      footer={
        <>
          <button className="btn ghost" onClick={onClose}>
            Cancel
          </button>
          <button className="btn primary" disabled={!!busy} onClick={save}>
            {busy ? 'Saving…' : 'Save'}
          </button>
        </>
      }
    >
      <div className="form-col">
        <label>
          Type
          <select value={type} disabled={!!channel} onChange={(e) => (setType(e.target.value), setConfig({}))}>
            {Object.entries(types).map(([id, t]) => (
              <option key={id} value={id}>
                {t.label}
              </option>
            ))}
          </select>
        </label>
        {def.help && <p className="muted small help">{def.help}</p>}
        <label>
          Name
          <input value={name} placeholder={def.label} onChange={(e) => setName(e.target.value)} />
        </label>
        {def.fields.map((f) => (
          <label key={f.key}>
            {f.label}
            {f.multiline ? (
              <textarea
                rows={3}
                value={config[f.key] || ''}
                placeholder={f.placeholder}
                onChange={(e) => setConfig({ ...config, [f.key]: e.target.value })}
              />
            ) : (
              <input
                type={f.secret ? 'password' : 'text'}
                autoComplete="off"
                value={config[f.key] || ''}
                placeholder={f.placeholder}
                onFocus={(e) => f.secret && e.target.value.startsWith('•') && setConfig({ ...config, [f.key]: '' })}
                onChange={(e) => setConfig({ ...config, [f.key]: e.target.value })}
              />
            )}
          </label>
        ))}
        {channel && def.fields.some((f) => f.secret) && (
          <p className="muted small">Saved secrets are hidden. Leave them as they are to keep them.</p>
        )}
        <Toggle checked={enabled} onChange={setEnabled} label="Enabled" />
      </div>
    </Modal>
  );
}

/** base: '/notify/channels' (shared) or '/notify/me/channels' (personal) */
export function ChannelList({ meta, channels, base, reload }) {
  const [editing, setEditing] = useState(null); // null | 'new' | channel
  const [busy, run] = useAction();

  const save = (payload) =>
    editing === 'new' ? api(base, { method: 'POST', body: payload }) : api(`${base}/${editing.id}`, { method: 'PUT', body: payload });

  return (
    <>
      {!channels.length ? (
        <Empty>No channels yet.</Empty>
      ) : (
        <ul className="list">
          {channels.map((c) => (
            <li key={c.id} className="list-row">
              <Toggle
                checked={c.enabled}
                disabled={busy === c.id}
                onChange={(v) => run(c.id, () => api(`${base}/${c.id}`, { method: 'PUT', body: { ...c, enabled: v } })).then(() => reload(true))}
              />
              <div className="grow">
                <div className="row-title">{c.name}</div>
              </div>
              <Badge kind="neutral">{meta.channelTypes[c.type]?.label.split(' (')[0] || c.type}</Badge>
              <button className="btn ghost small" disabled={!!busy} onClick={() => run(c.id, () => api(`${base}/${c.id}/test`, { method: 'POST' }), `Test sent to ${c.name}`)}>
                {busy === c.id ? 'Sending…' : 'Test'}
              </button>
              <button className="btn ghost small" onClick={() => setEditing(c)}>
                Edit
              </button>
              <button
                className="btn ghost small"
                disabled={!!busy}
                onClick={() => {
                  if (window.confirm(`Delete channel “${c.name}”?`))
                    run(c.id, () => api(`${base}/${c.id}`, { method: 'DELETE' }), 'Channel deleted').then(() => reload(true));
                }}
              >
                Delete
              </button>
            </li>
          ))}
        </ul>
      )}
      <div>
        <button className="btn small" onClick={() => setEditing('new')}>
          + Add channel
        </button>
      </div>
      {editing && (
        <ChannelEditor
          meta={meta}
          channel={editing === 'new' ? null : editing}
          onSave={save}
          onClose={() => {
            setEditing(null);
            reload(true);
          }}
        />
      )}
    </>
  );
}

/** Grouped event checkboxes. */
export function EventPicker({ events, value, onChange }) {
  const groups = {};
  for (const e of events) (groups[e.group] ||= []).push(e);
  const set = new Set(value);
  const toggle = (id) => {
    const next = new Set(set);
    next.has(id) ? next.delete(id) : next.add(id);
    onChange([...next]);
  };
  return (
    <div className="event-groups">
      {Object.entries(groups).map(([g, list]) => (
        <div key={g} className="event-group">
          <div className="label">{g}</div>
          {list.map((e) => (
            <label key={e.id} className="check">
              <input type="checkbox" checked={set.has(e.id)} onChange={() => toggle(e.id)} />
              {e.label}
            </label>
          ))}
        </div>
      ))}
    </div>
  );
}

export function ChannelPicker({ channels, value, onChange }) {
  const set = new Set(value);
  if (!channels.length) return <span className="muted small">Add a channel first.</span>;
  return (
    <div className="row gap wrap">
      {channels.map((c) => (
        <label key={c.id} className={`chip${set.has(c.id) ? ' on' : ''}${c.enabled ? '' : ' off'}`}>
          <input
            type="checkbox"
            checked={set.has(c.id)}
            onChange={() => {
              const next = new Set(set);
              next.has(c.id) ? next.delete(c.id) : next.add(c.id);
              onChange([...next]);
            }}
          />
          {c.name}
        </label>
      ))}
    </div>
  );
}
