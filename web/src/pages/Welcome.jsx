import { useState } from 'react';
import { api, svc, tmdbImage } from '../api.js';
import Logo from '../components/Logo.jsx';
import Icon from '../components/icons.jsx';
import { shortDate } from '../components/plexAuth.js';
import { Link, navigate, useQueryParam } from '../router.jsx';
import { Spinner, useApp, useAsync } from '../components/ui.jsx';

// The walkthrough new people see after joining with an invite link.
const LINKS = {
  web: 'https://app.plex.tv/desktop',
  ios: 'https://apps.apple.com/app/plex-watch-live-tv-and-movies/id383457673',
  android: 'https://play.google.com/store/apps/details?id=com.plexapp.android',
  all: 'https://www.plex.tv/apps-devices/',
};
const ext = { target: '_blank', rel: 'noopener noreferrer' };

function PosterWall() {
  const { data } = useAsync(() => svc('overseerr', '/discover/trending', { query: { page: 1 } }).catch(() => null), []);
  const posters = [...new Set((data?.results || []).map((r) => tmdbImage(r.posterPath, 'w185')).filter(Boolean))].slice(0, 20);
  if (posters.length < 6) return null;
  // Repeat the set so the wall fills big screens.
  const tiles = Array.from({ length: 60 }, (_, n) => posters[(n * 7) % posters.length]);
  return (
    <div className="welcome-wall" aria-hidden="true">
      {tiles.map((p, n) => (
        <img key={n} src={p} alt="" loading="lazy" />
      ))}
    </div>
  );
}

export default function Welcome() {
  const { me, setMe, has } = useApp();
  const [preview] = useQueryParam('preview', '');
  const { data, error } = useAsync(() => api('/welcome'), []);
  const [i, setI] = useState(0);
  const [finishing, setFinishing] = useState(false);

  if (error) {
    return (
      <div className="welcome">
        <div className="welcome-card">
          <p>{error.message}</p>
          <Link to="/" className="btn">
            Continue to Bridgarr
          </Link>
        </div>
      </div>
    );
  }
  if (!data) return <Spinner label="Getting things ready…" />;

  const steps = [
    { id: 'in', label: "You're in" },
    { id: 'watch', label: 'Watch anywhere' },
    has('overseerr') && { id: 'ask', label: 'Ask for more' },
    data.houseRules && { id: 'rules', label: 'House rules' },
  ].filter(Boolean);
  const step = steps[i];
  const last = i === steps.length - 1;
  const name = me.username;

  const finish = async () => {
    setFinishing(true);
    if (!preview) {
      await api('/me/welcome-done', { method: 'POST' }).catch(() => {});
      setMe({ ...me, welcomePending: false });
    }
    navigate(preview ? '/settings?tab=invites' : has('overseerr') ? '/explore' : '/');
  };

  return (
    <div className="welcome">
      <div className="login-glow" aria-hidden="true" />
      {has('overseerr') && <PosterWall />}
      <header className="welcome-top">
        <Logo size={32} />
        <span className="welcome-server">{data.serverName}</span>
        {preview && <span className="welcome-preview">Preview: nothing is saved</span>}
        <button className="btn ghost small" onClick={finish} disabled={finishing}>
          {preview ? 'Close preview' : 'Skip'}
        </button>
      </header>

      <main className="welcome-card" aria-live="polite">
        <ol className="welcome-steps" aria-label="Steps">
          {steps.map((s, n) => (
            <li key={s.id} className={n === i ? 'on' : n < i ? 'done' : ''} aria-current={n === i ? 'step' : undefined}>
              <button onClick={() => setI(n)} disabled={n > i}>
                <span className="welcome-num">{n < i ? <Icon name="check" size={13} strokeWidth={2.4} /> : n + 1}</span>
                <span className="welcome-label">{s.label}</span>
              </button>
            </li>
          ))}
        </ol>

        <section key={step.id} className="welcome-body">
          {step.id === 'in' && (
            <>
              <h1 className="welcome-title">You're in, {name}</h1>
              <p className="welcome-lede">
                Welcome to {data.serverName}. {data.allLibraries ? 'You can watch everything on the server.' : 'Here’s what you can watch:'}
              </p>
              {data.libraries.length > 0 && (
                <ul className="welcome-libs">
                  {data.libraries.map((l) => (
                    <li key={l.title}>
                      <Icon name={l.type === 'show' ? 'tv' : l.type === 'artist' ? 'music' : 'film'} size={18} />
                      {l.title}
                    </li>
                  ))}
                </ul>
              )}
              {data.accessExpiresAt && (
                <p className="welcome-note">
                  <Icon name="clock" size={16} />
                  <span>Your access lasts until {shortDate(data.accessExpiresAt)}. You'll get a reminder a few days before.</span>
                </p>
              )}
              {data.plexInvitePending && (
                <p className="welcome-callout">
                  <strong>One more thing:</strong> Plex emailed you an invite to {data.serverName}. Open it and press Accept, and the server shows up in your
                  Plex apps.
                </p>
              )}
            </>
          )}

          {step.id === 'watch' && (
            <>
              <h1 className="welcome-title">Watch anywhere</h1>
              <p className="welcome-lede">Get the Plex app and sign in with the account you just used. {data.serverName} shows up on its own.</p>
              <div className="welcome-devices">
                <div className="device">
                  <Icon name="tv" size={26} strokeWidth={1.5} />
                  <h3>On your TV</h3>
                  <p>Open the app store on your smart TV, Roku, Fire TV, Apple TV or game console, and install Plex.</p>
                  <a href={LINKS.all} {...ext}>
                    Every device Plex runs on <Icon name="external" size={13} />
                  </a>
                </div>
                <div className="device">
                  <Icon name="phone" size={26} strokeWidth={1.5} />
                  <h3>On your phone or tablet</h3>
                  <p>{data.allowSync ? 'Downloads are on, so you can save things to watch offline.' : 'Watch at home or on the go.'}</p>
                  <a href={LINKS.ios} {...ext}>
                    iPhone and iPad <Icon name="external" size={13} />
                  </a>
                  <a href={LINKS.android} {...ext}>
                    Android <Icon name="external" size={13} />
                  </a>
                </div>
                <div className="device">
                  <Icon name="monitor" size={26} strokeWidth={1.5} />
                  <h3>On a computer</h3>
                  <p>No install needed. Plex works in your web browser.</p>
                  <a href={LINKS.web} {...ext}>
                    Watch in your browser <Icon name="external" size={13} />
                  </a>
                </div>
              </div>
              <p className="welcome-note">If Plex only shows its own free movies and TV, open the menu and pick {data.serverName}.</p>
            </>
          )}

          {step.id === 'ask' && (
            <>
              <h1 className="welcome-title">Ask for more</h1>
              <p className="welcome-lede">Can't find something? Bridgarr can get it for you.</p>
              <ol className="welcome-flow">
                <li>
                  <Icon name="search" size={22} />
                  <span>Search for any movie or show in Bridgarr</span>
                </li>
                <li>
                  <Icon name="plus" size={22} />
                  <span>Press Request</span>
                </li>
                <li>
                  <Icon name="play" size={20} />
                  <span>Watch it in Plex once it's ready</span>
                </li>
              </ol>
              <p className="welcome-note">
                <Icon name="bell" size={16} />
                <span>
                  The bell in Bridgarr tells you when something you asked for is ready. For a phone notification, add one on your <Link to="/account">account page</Link>.
                </span>
              </p>
            </>
          )}

          {step.id === 'rules' && (
            <>
              <h1 className="welcome-title">House rules</h1>
              <p className="welcome-lede">A few things from the person who runs {data.serverName}.</p>
              <div className="welcome-rules">{data.houseRules}</div>
            </>
          )}
        </section>

        <footer className="welcome-nav">
          {i > 0 ? (
            <button className="btn ghost" onClick={() => setI(i - 1)}>
              Back
            </button>
          ) : (
            <span />
          )}
          {last ? (
            <button className="btn primary" onClick={finish} disabled={finishing}>
              <Icon name="play" size={14} /> Start watching
            </button>
          ) : (
            <button className="btn primary" onClick={() => setI(i + 1)}>
              Next
            </button>
          )}
        </footer>
      </main>
    </div>
  );
}
