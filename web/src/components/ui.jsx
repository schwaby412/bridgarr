import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Icon from './icons.jsx';

// ---------- app-wide context ----------
export const AppCtx = createContext(null);
export const useApp = () => useContext(AppCtx);

// ---------- data hook ----------
export function useAsync(fn, deps = [], { interval } = {}) {
  const [state, setState] = useState({ data: undefined, error: null, loading: true });
  const fnRef = useRef(fn);
  fnRef.current = fn;
  const run = useCallback(async (silent = false) => {
    if (!silent) setState((s) => ({ ...s, loading: true }));
    try {
      const data = await fnRef.current();
      setState({ data, error: null, loading: false });
    } catch (error) {
      setState((s) => ({ ...s, error, loading: false }));
    }
  }, []);
  useEffect(() => {
    run();
    if (!interval) return undefined;
    const t = setInterval(() => run(true), interval);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return { ...state, reload: run };
}

/** Run every promise, keeping successes and errors separately so one dead service doesn't blank a page. */
export async function settle(entries) {
  const keys = Object.keys(entries);
  const results = await Promise.allSettled(Object.values(entries));
  const data = {};
  const errors = {};
  results.forEach((r, i) => {
    if (r.status === 'fulfilled') data[keys[i]] = r.value;
    else errors[keys[i]] = r.reason?.message || String(r.reason);
  });
  return { data, errors };
}

// ---------- toasts ----------
const ToastCtx = createContext(() => {});
export const useToast = () => useContext(ToastCtx);
export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([]);
  const push = useCallback((message, kind = 'ok') => {
    const id = Math.random().toString(36).slice(2);
    setToasts((t) => [...t, { id, message, kind }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 4500);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="toasts">
        {toasts.map((t) => (
          <div key={t.id} className={`toast ${t.kind}`}>
            <span className="toast-icon">
              <Icon name={t.kind === 'err' ? 'x' : 'check'} size={14} strokeWidth={2.4} />
            </span>
            <span>{t.message}</span>
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}

/** Wraps an async action with busy state and toast on success/failure. */
export function useAction() {
  const toast = useToast();
  const [busy, setBusy] = useState(null);
  const run = async (key, fn, okMsg) => {
    setBusy(key);
    try {
      const r = await fn();
      if (okMsg) toast(okMsg, 'ok');
      return r;
    } catch (e) {
      toast(e.message, 'err');
      return undefined;
    } finally {
      setBusy(null);
    }
  };
  return [busy, run];
}

// ---------- primitives ----------
export const Spinner = ({ label }) => (
  <div className="spinner-wrap">
    <span className="spinner" />
    {label && <span className="muted">{label}</span>}
  </div>
);

export const SkeletonCards = ({ count = 8, grid = true }) => (
  <div className={grid ? 'media-grid' : 'scroller'}>
    {Array.from({ length: count }, (_, i) => (
      <div key={i} className="media-card skeleton-card" style={{ animationDelay: `${i * 60}ms` }}>
        <div className="poster skeleton" />
        <div className="skeleton line" />
        <div className="skeleton line short" />
      </div>
    ))}
  </div>
);

export const ErrorBox = ({ error, title = 'Something went wrong' }) =>
  error ? (
    <div className="error-box">
      <strong>{title}</strong>
      <div>{typeof error === 'string' ? error : error.message}</div>
    </div>
  ) : null;

export function ServiceErrors({ errors }) {
  const entries = Object.entries(errors || {});
  if (!entries.length) return null;
  return (
    <div className="error-box">
      {entries.map(([k, v]) => (
        <div key={k}>
          <strong>{k}:</strong> {v}
        </div>
      ))}
    </div>
  );
}

export const Badge = ({ kind = 'neutral', children, title }) => (
  <span className={`badge ${kind}`} title={title}>
    {children}
  </span>
);

export const Card = ({ title, actions, children, className = '' }) => (
  <section className={`card ${className}`}>
    {(title || actions) && (
      <header className="card-head">
        {title && <h3>{title}</h3>}
        {actions && <div className="card-actions">{actions}</div>}
      </header>
    )}
    {children}
  </section>
);

export const Empty = ({ children }) => <div className="empty">{children}</div>;

export function Poster({ src, alt, onClick }) {
  const [failed, setFailed] = useState(false);
  return (
    <div className={`poster${onClick ? ' clickable' : ''}`} onClick={onClick}>
      {src && !failed ? (
        <img src={src} alt={alt} loading="lazy" onError={() => setFailed(true)} />
      ) : (
        <div className="poster-fallback">{alt}</div>
      )}
    </div>
  );
}

export function Progress({ value }) {
  const pct = Math.max(0, Math.min(100, value || 0));
  return (
    <div className="progress" title={`${pct.toFixed(1)}%`}>
      <div style={{ width: `${pct}%` }} />
    </div>
  );
}

export function Toggle({ checked, onChange, disabled, label }) {
  return (
    <label className={`toggle${disabled ? ' disabled' : ''}`}>
      <input type="checkbox" checked={!!checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <span className="track" />
      {label && <span>{label}</span>}
    </label>
  );
}

export function Tabs({ tabs, value, onChange }) {
  return (
    <div className="tabs">
      {tabs.map((t) => (
        <button key={t.id} className={value === t.id ? 'active' : ''} onClick={() => onChange(t.id)}>
          {t.label}
          {t.count != null && <span className="tab-count">{t.count}</span>}
        </button>
      ))}
    </div>
  );
}

export function Modal({ title, onClose, children, footer, wide }) {
  useEffect(() => {
    const on = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', on);
    return () => window.removeEventListener('keydown', on);
  }, [onClose]);
  // Portal to <body>: glass cards use backdrop-filter, which would otherwise trap a fixed-position dialog inside them.
  return createPortal(
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal${wide ? ' wide' : ''}`} role="dialog" aria-label={title}>
        <header>
          <h3>{title}</h3>
          <button className="icon-btn" onClick={onClose} aria-label="Close">
            <Icon name="x" />
          </button>
        </header>
        <div className="modal-body">{children}</div>
        {footer && <footer>{footer}</footer>}
      </div>
    </div>,
    document.body,
  );
}

export function PageHeader({ title, subtitle, children }) {
  return (
    <div className="page-head">
      <div>
        <h1>{title}</h1>
        {subtitle && <p className="muted">{subtitle}</p>}
      </div>
      {children && <div className="page-actions">{children}</div>}
    </div>
  );
}

export function OpenNative({ service, path = '' }) {
  const { services } = useApp();
  const s = services.find((x) => x.id === service);
  if (!s?.publicUrl) return null;
  return (
    <a className="btn ghost small" href={`${s.publicUrl}${path}`} target="_blank" rel="noreferrer">
      Open {s.label} <Icon name="external" size={13} />
    </a>
  );
}

export const NotConfigured = ({ name }) => (
  <Empty>{name} isn't configured. Add its URL and API key to Bridgarr's config to enable this.</Empty>
);
