// The bell: in-app alerts from the notification hub, with pop-ups for new ones.
import { useEffect, useRef, useState } from 'react';
import { api, relTime } from '../api.js';
import { navigate } from '../router.jsx';
import { useToast } from './ui.jsx';
import Icon from './icons.jsx';

let lastSeenId = null; // shared between the sidebar and top-bar bells so pop-ups show once

export default function AlertsBell() {
  const [data, setData] = useState({ items: [], unread: 0 });
  const [open, setOpen] = useState(false);
  const [readBefore, setReadBefore] = useState('');
  const toast = useToast();
  const ref = useRef();

  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const d = await api('/alerts');
        if (!alive) return;
        const newest = d.items[0]?.id ?? 0;
        if (lastSeenId !== null && newest > lastSeenId)
          d.items.filter((x) => x.id > lastSeenId).slice(0, 3).reverse().forEach((x) => toast(x.title, x.level === 'failure' ? 'err' : 'ok'));
        if (lastSeenId === null || newest > lastSeenId) lastSeenId = newest;
        setData(d);
      } catch {
        /* signed out or offline */
      }
    };
    load();
    const t = setInterval(load, 30000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [toast]);

  useEffect(() => {
    if (!open) return undefined;
    const close = (e) => ref.current && !ref.current.contains(e.target) && setOpen(false);
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open]);

  const toggle = async () => {
    const next = !open;
    setOpen(next);
    if (next) setReadBefore(data.lastRead || '');
    if (next && data.unread) setData(await api('/alerts/read', { method: 'POST' }));
  };

  return (
    <div className="bell" ref={ref}>
      <button className="icon-btn bell-btn" onClick={toggle} aria-label={`Alerts${data.unread ? ` (${data.unread} new)` : ''}`}>
        <Icon name="bell" />
        {data.unread > 0 && <span className="bell-count">{data.unread > 9 ? '9+' : data.unread}</span>}
      </button>
      {open && (
        <div className="bell-panel">
          <div className="bell-head">
            <strong>Alerts</strong>
            <span className="muted small">Last {data.items.length}</span>
          </div>
          {!data.items.length ? (
            <div className="empty">No alerts yet.</div>
          ) : (
            <ul className="bell-list">
              {data.items.map((a) => (
                <li
                  key={a.id}
                  className={`bell-item lvl-${a.level || 'info'}${a.at > readBefore ? ' unread' : ''}${a.link ? ' clickable' : ''}`}
                  onClick={() => a.link && (setOpen(false), navigate(a.link))}
                >
                  <div className="row-title">{a.title}</div>
                  {a.body && <div className="muted small clamp">{a.body}</div>}
                  <div className="muted small">{relTime(a.at)}</div>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
