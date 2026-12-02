// Tiny history-API router (no dependency needed for a handful of pages).
import { createContext, useContext, useEffect, useState } from 'react';

const RouterCtx = createContext({ pathname: '/', search: '' });

export function navigate(to, { replace = false } = {}) {
  if (replace) window.history.replaceState(null, '', to);
  else window.history.pushState(null, '', to);
  window.dispatchEvent(new Event('bridge:navigate'));
}

export function RouterProvider({ children }) {
  const read = () => ({ pathname: window.location.pathname, search: window.location.search });
  const [loc, setLoc] = useState(read);
  useEffect(() => {
    const on = () => setLoc(read());
    window.addEventListener('popstate', on);
    window.addEventListener('bridge:navigate', on);
    return () => {
      window.removeEventListener('popstate', on);
      window.removeEventListener('bridge:navigate', on);
    };
  }, []);
  return <RouterCtx.Provider value={loc}>{children}</RouterCtx.Provider>;
}

export const useLocation = () => useContext(RouterCtx);

export function useQueryParam(name, fallback = '') {
  const { search } = useLocation();
  const value = new URLSearchParams(search).get(name) ?? fallback;
  const set = (v) => {
    const qs = new URLSearchParams(window.location.search);
    if (v === '' || v == null) qs.delete(name);
    else qs.set(name, v);
    const s = qs.toString();
    navigate(`${window.location.pathname}${s ? `?${s}` : ''}`, { replace: true });
  };
  return [value, set];
}

export function Link({ to, children, className, ...rest }) {
  const { pathname } = useLocation();
  const active = to === '/' ? pathname === '/' : pathname.startsWith(to);
  return (
    <a
      href={to}
      className={`${className || ''}${active ? ' active' : ''}`}
      onClick={(e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
        e.preventDefault();
        navigate(to);
      }}
      {...rest}
    >
      {children}
    </a>
  );
}
