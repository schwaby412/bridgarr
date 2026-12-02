import { useCallback, useEffect, useState } from 'react';
import { api } from './api.js';
import { Link, navigate, useLocation } from './router.jsx';
import { AppCtx, Spinner } from './components/ui.jsx';
import AlertsBell from './components/AlertsBell.jsx';
import Icon from './components/icons.jsx';
import Logo from './components/Logo.jsx';
import { applyTheme, initialTheme } from './theme.js';
import Login from './pages/Login.jsx';
import Dashboard from './pages/Dashboard.jsx';
import Explore from './pages/Explore.jsx';
import Search from './pages/Search.jsx';
import Requests from './pages/Requests.jsx';
import Reports from './pages/Reports.jsx';
import Library from './pages/Library.jsx';
import Activity from './pages/Activity.jsx';
import Calendar from './pages/Calendar.jsx';
import Health from './pages/Health.jsx';
import Settings from './pages/Settings.jsx';
import Account from './pages/Account.jsx';
import Title from './pages/Title.jsx';
import Person from './pages/Person.jsx';
import Join from './pages/Join.jsx';
import Welcome from './pages/Welcome.jsx';
import Setup from './pages/Setup.jsx';
import Stats from './pages/Stats.jsx';

const ROUTES = [
  { path: '/', label: 'Dashboard', icon: 'home', el: Dashboard },
  { path: '/explore', label: 'Explore', icon: 'compass', el: Explore, needs: 'overseerr' },
  { path: '/search', label: 'Search', icon: 'search', el: Search },
  { path: '/requests', label: 'Requests', icon: 'inbox', el: Requests },
  { path: '/reports', label: 'Reports', icon: 'flag', el: Reports, needs: 'overseerr' },
  { path: '/library', label: 'Library', icon: 'library', el: Library },
  { path: '/activity', label: 'Activity', icon: 'download', el: Activity },
  { path: '/calendar', label: 'Calendar', icon: 'calendar', el: Calendar },
  { path: '/stats', label: 'Stats', icon: 'chart', el: Stats, needs: 'tautulli' },
  { path: '/health', label: 'Health', icon: 'pulse', el: Health, admin: true },
  { path: '/settings', label: 'Settings', icon: 'settings', el: Settings, admin: true },
  { path: '/account', label: 'Account', icon: 'user', el: Account, hidden: true },
  { path: '/title/', label: 'Title', el: Title, hidden: true },
  { path: '/person/', label: 'Person', el: Person, hidden: true },
];

export default function App() {
  const [user, setUser] = useState(undefined);
  const [services, setServices] = useState([]);
  const [navOpen, setNavOpen] = useState(false);
  const { pathname } = useLocation();

  const loadSession = useCallback(async () => {
    try {
      const me = await api('/auth/me');
      setServices(await api('/services'));
      setUser(me);
    } catch {
      setUser(null);
    }
  }, []);

  useEffect(() => {
    applyTheme(user?.prefs || initialTheme());
  }, [user?.prefs?.theme, user?.prefs?.accent]);

  useEffect(() => {
    loadSession();
    const on = () => setUser(null);
    const svcs = () => api('/services').then(setServices).catch(() => {});
    window.addEventListener('bridge:unauthorized', on);
    window.addEventListener('bridge:services', svcs);
    return () => {
      window.removeEventListener('bridge:unauthorized', on);
      window.removeEventListener('bridge:services', svcs);
    };
  }, [loadSession]);

  useEffect(() => {
    setNavOpen(false);
    window.scrollTo(0, 0);
  }, [pathname]);

  // Someone who just joined with an invite link sees the welcome walkthrough first.
  const welcomeDue = user?.welcomePending && pathname !== '/welcome' && !pathname.startsWith('/join/');
  const setupDue = user?.setupPending && pathname !== '/setup';
  useEffect(() => {
    if (setupDue) navigate('/setup', { replace: true });
    else if (welcomeDue) navigate('/welcome', { replace: true });
  }, [welcomeDue, setupDue]);

  if (user === undefined) return <Spinner label="Loading…" />;
  if (pathname.startsWith('/join/')) return <Join code={decodeURIComponent(pathname.slice(6).split('/')[0])} user={user} onJoined={loadSession} />;
  if (!user) return <Login onSignedIn={loadSession} />;

  const has = (id) => services.some((s) => s.id === id);
  const visible = ROUTES.filter((r) => (!r.admin || user.isAdmin) && (!r.needs || has(r.needs)));
  const navItems = visible.filter((r) => !r.hidden);
  const route = visible.find((r) => r.path !== '/' && pathname.startsWith(r.path)) || (pathname === '/' ? visible[0] : null);
  const Page = route?.el;
  const cookieless = user.method === 'sso' || user.method === 'network';

  const logout = async () => {
    await api('/auth/logout', { method: 'POST' });
    setUser(null);
  };

  if (pathname === '/setup' && user.isAdmin)
    return (
      <AppCtx.Provider value={{ user, me: user, setMe: setUser, services, has }}>
        <Setup />
      </AppCtx.Provider>
    );
  if (pathname === '/welcome')
    return (
      <AppCtx.Provider value={{ user, me: user, setMe: setUser, services, has }}>
        <Welcome />
      </AppCtx.Provider>
    );

  return (
    <AppCtx.Provider value={{ user, me: user, setMe: setUser, services, has }}>
      <div className={`shell${navOpen ? ' nav-open' : ''}`}>
        <aside className="rail" aria-label="Main">
          <Link to="/" className="rail-logo" aria-label="Bridgarr home">
            <Logo size={34} />
          </Link>
          <nav>
            {navItems.map((r) => (
              <Link key={r.path} to={r.path} className="rail-link">
                <Icon name={r.icon} size={22} strokeWidth={1.7} className="rail-icon" />
                <span className="rail-label">{r.label}</span>
              </Link>
            ))}
          </nav>
          <div className="rail-foot">
            <AlertsBell />
            <Link to="/account" className="rail-me" title={`${user.username} · account & notifications`} aria-label="Your account">
              {user.thumb ? <img src={user.thumb} alt="" /> : <span className="avatar">{user.username?.[0]}</span>}
            </Link>
            {!cookieless && (
              <button className="rail-out" onClick={logout} title="Sign out" aria-label="Sign out">
                <Icon name="logout" size={18} />
              </button>
            )}
          </div>
        </aside>
        <div className="main">
          <div className="topbar">
            <button className="icon-btn" onClick={() => setNavOpen((v) => !v)} aria-label="Menu">
              <Icon name="menu" />
            </button>
            <Logo size={26} />
            <span className="brand-small grow">Bridgarr</span>
            <AlertsBell />
          </div>
          <main className="content" id="content">
            {Page ? <Page /> : <div className="empty">That page doesn't exist. Pick a section from the menu.</div>}
          </main>
        </div>
        <div className="scrim" onClick={() => setNavOpen(false)} />
      </div>
    </AppCtx.Provider>
  );
}
