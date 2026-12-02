import { useState } from 'react';
import { api } from '../api.js';
import Apps from '../components/Apps.jsx';
import Icon from '../components/icons.jsx';
import Logo from '../components/Logo.jsx';
import { plexPopup } from '../components/plexAuth.js';
import { Link, navigate } from '../router.jsx';
import { Spinner, useAction, useApp, useAsync } from '../components/ui.jsx';

// First-run setup. Before sign-in: setup code, then Plex (that account becomes the owner).
// After sign-in: connect apps, connect the Plex server, done.
const STEPS = [
  { id: 'code', label: 'Setup code' },
  { id: 'plex', label: 'Your Plex account' },
  { id: 'apps', label: 'Your apps' },
  { id: 'server', label: 'Plex server' },
  { id: 'done', label: 'Ready' },
];
let claimResult = null; // what the Plex step learned about the owner's servers, for the next screen

function Steps({ at, onPick }) {
  return (
    <ol className="welcome-steps" aria-label="Setup steps">
      {STEPS.map((s, n) => (
        <li key={s.id} className={n === at ? 'on' : n < at ? 'done' : ''} aria-current={n === at ? 'step' : undefined}>
          <button onClick={() => onPick?.(n)} disabled={!onPick || n > at || n < 2}>
            <span className="welcome-num">{n < at ? <Icon name="check" size={13} strokeWidth={2.4} /> : n + 1}</span>
            <span className="welcome-label">{s.label}</span>
          </button>
        </li>
      ))}
    </ol>
  );
}

function Frame({ at, onPick, children, footer }) {
  return (
    <div className="welcome setup">
      <div className="login-glow" aria-hidden="true" />
      <header className="welcome-top">
        <Logo size={32} />
        <span className="welcome-server">Bridgarr setup</span>
      </header>
      <main className="welcome-card">
        <Steps at={at} onPick={onPick} />
        <section className="welcome-body" key={at}>
          {children}
        </section>
        {footer && <footer className="welcome-nav">{footer}</footer>}
      </main>
    </div>
  );
}

/** Steps 1–2, shown to a signed-out visitor while Bridgarr has no owner. */
export function SetupClaim({ onSignedIn }) {
  const [at, setAt] = useState(0);
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [waiting, setWaiting] = useState(false);

  const verify = async (e) => {
    e.preventDefault();
    setError('');
    try {
      await api('/setup/verify', { method: 'POST', body: { code } });
      setAt(1);
    } catch (err) {
      setError(err.message);
    }
  };
  const signIn = async () => {
    setError('');
    setWaiting(true);
    try {
      const r = await plexPopup({
        start: () => api('/setup/plex/pin', { method: 'POST', body: { code } }),
        check: (id) => api('/setup/plex/check', { method: 'POST', body: { id, code } }),
        timeoutMs: 10 * 60 * 1000,
      });
      claimResult = r.plexServer;
      navigate('/setup', { replace: true });
      onSignedIn();
    } catch (err) {
      setError(err.message);
      setWaiting(false);
    }
  };

  if (at === 0)
    return (
      <Frame at={0}>
        <h1 className="welcome-title">Set up Bridgarr</h1>
        <p className="welcome-lede">First, prove this is your server. Bridgarr printed a setup code when it started.</p>
        <ul className="setup-where">
          <li>
            In a terminal: <code>docker logs bridgarr</code>
          </li>
          <li>
            Or open <code>setup-code.txt</code> in Bridgarr's config folder
          </li>
        </ul>
        <form className="setup-code-form" onSubmit={verify}>
          <label className="field">
            <span>Setup code</span>
            <input className="setup-code" value={code} maxLength={12} autoFocus autoComplete="off" spellCheck="false" placeholder="ABCD2345" onChange={(e) => setCode(e.target.value.toUpperCase())} />
          </label>
          <button className="btn primary" disabled={code.trim().length < 8}>
            Continue
          </button>
        </form>
        {error && (
          <div className="error-box" role="alert">
            {error}
          </div>
        )}
      </Frame>
    );

  return (
    <Frame at={1}>
      <h1 className="welcome-title">Sign in with Plex</h1>
      <p className="welcome-lede">This Plex account becomes Bridgarr's owner. Use the account that owns your Plex server, so invite links can share it.</p>
      <div>
        <button className="btn plex setup-plex" onClick={signIn} disabled={waiting}>
          {waiting ? 'Waiting for Plex…' : 'Sign in with Plex'}
        </button>
      </div>
      {error && (
        <div className="error-box" role="alert">
          {error}
        </div>
      )}
      <button className="btn ghost small setup-back" onClick={() => setAt(0)}>
        Back
      </button>
    </Frame>
  );
}

function ServerStep() {
  const [busy, run] = useAction();
  const [error, setError] = useState('');
  const { data, reload } = useAsync(() => api('/invites'), []);
  const [servers, setServers] = useState(claimResult?.servers?.length > 1 ? claimResult.servers : null);
  if (!data) return <Spinner />;
  const connect = async () => {
    setError('');
    try {
      const r = await plexPopup({ start: () => api('/invites/plex/connect', { method: 'POST' }), check: () => api('/invites/plex/check', { method: 'POST' }) });
      if (r.servers) setServers(r.servers);
      else reload(true);
    } catch (e) {
      setError(e.message);
    }
  };
  return (
    <>
      <h1 className="welcome-title">Your Plex server</h1>
      <p className="welcome-lede">Connecting it lets Bridgarr send invite links that share your libraries, and lets anyone already on your server sign in.</p>
      {data.connected ? (
        <p className="setup-ok">
          <Icon name="check" size={18} /> Connected to {data.connected.name}
        </p>
      ) : servers ? (
        <div className="stack setup-servers">
          <p className="muted">You own more than one server. Which one should Bridgarr use?</p>
          {servers.map((s) => (
            <button key={s.id} className="btn" disabled={!!busy} onClick={() => run(s.id, () => api('/invites/plex/server', { method: 'POST', body: { machineId: s.id } })).then((r) => r && (setServers(null), reload(true)))}>
              {s.name}
            </button>
          ))}
        </div>
      ) : (
        <>
          {claimResult && !claimResult.connected && !claimResult.servers?.length && (
            <p className="welcome-callout">The Plex account you signed in with doesn't own a server. To use invite links, connect with the account that owns it.</p>
          )}
          <div>
            <button className="btn plex setup-plex" onClick={connect}>
              Connect Plex
            </button>
          </div>
        </>
      )}
      {error && (
        <div className="error-box" role="alert">
          {error}
        </div>
      )}
    </>
  );
}

/** Steps 3–5, for the new owner. */
export default function Setup() {
  const { me, setMe } = useApp();
  const [at, setAt] = useState(2);
  const [finishing, setFinishing] = useState(false);
  const finish = async (to) => {
    setFinishing(true);
    await api('/setup/finish', { method: 'POST' }).catch(() => {});
    setMe({ ...me, setupPending: false });
    window.location.assign(to); // reload so every page sees the newly connected apps
  };
  const { data: methods } = useAsync(() => api('/auth/methods'), []);
  const next = <button className="btn primary" onClick={() => setAt(at + 1)}>Next</button>;
  const back = <button className="btn ghost" onClick={() => setAt(at - 1)}>Back</button>;

  if (at === 2)
    return (
      <Frame at={2} onPick={setAt} footer={<><span />{next}</>}>
        <h1 className="welcome-title">Connect your apps</h1>
        <p className="welcome-lede">Welcome, {me.username}. Add the apps you run. Start with Overseerr; you can add the rest now or later in Settings → Apps.</p>
        <Apps startOpen="overseerr" />
      </Frame>
    );
  if (at === 3)
    return (
      <Frame at={3} onPick={setAt} footer={<>{back}{next}</>}>
        <ServerStep />
      </Frame>
    );
  return (
    <Frame at={4} onPick={setAt} footer={<>{back}<button className="btn primary" disabled={finishing} onClick={() => finish('/')}>Open Bridgarr</button></>}>
      <h1 className="welcome-title">Ready</h1>
      <p className="welcome-lede">Bridgarr is set up. A few things worth doing next:</p>
      <div className="welcome-devices">
        <Link className="device device-link" to="/settings?tab=invites" onClick={(e) => (e.preventDefault(), finish('/settings?tab=invites'))}>
          <Icon name="ticket" size={26} strokeWidth={1.5} />
          <h3>Invite people</h3>
          <p>Send friends and family a link that adds them to your Plex server.</p>
        </Link>
        <Link className="device device-link" to="/settings?tab=notify" onClick={(e) => (e.preventDefault(), finish('/settings?tab=notify'))}>
          <Icon name="bell" size={26} strokeWidth={1.5} />
          <h3>Get notified</h3>
          <p>Discord, ntfy, Pushover and more, for requests, downloads and outages.</p>
        </Link>
        {methods?.repo && (
          <a className="device device-link" href={`${methods.repo}/blob/main/docs/remote-access.md`} target="_blank" rel="noopener noreferrer">
            <Icon name="compass" size={26} strokeWidth={1.5} />
            <h3>Reach it from anywhere</h3>
            <p>Friends need to reach Bridgarr from outside your home for invite links to work.</p>
          </a>
        )}
      </div>
    </Frame>
  );
}
