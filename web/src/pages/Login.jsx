import { useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import Logo from '../components/Logo.jsx';
import { SetupClaim } from './Setup.jsx';

export default function Login({ onSignedIn }) {
  const [methods, setMethods] = useState(null);
  const [error, setError] = useState('');
  const [waiting, setWaiting] = useState(false);
  const [password, setPassword] = useState('');
  const timer = useRef();

  useEffect(() => {
    api('/auth/methods').then(setMethods).catch(() => setMethods({ plex: true, local: false }));
    return () => clearInterval(timer.current);
  }, []);

  const plexLogin = async () => {
    setError('');
    // Open the popup synchronously so browsers don't block it.
    const popup = window.open('', 'plexauth', 'width=600,height=700');
    try {
      const { id, authUrl } = await api('/auth/plex/pin', { method: 'POST' });
      if (popup) popup.location.href = authUrl;
      else window.open(authUrl, '_blank');
      setWaiting(true);
      const started = Date.now();
      timer.current = setInterval(async () => {
        try {
          const r = await api('/auth/plex/check', { method: 'POST', body: { id } });
          if (r.user) {
            clearInterval(timer.current);
            popup?.close();
            onSignedIn();
          } else if (Date.now() - started > 3 * 60 * 1000) {
            clearInterval(timer.current);
            setWaiting(false);
            setError('Timed out waiting for Plex. Try again.');
          }
        } catch (e) {
          clearInterval(timer.current);
          popup?.close();
          setWaiting(false);
          setError(e.message);
        }
      }, 1500);
    } catch (e) {
      popup?.close();
      setError(e.message);
    }
  };

  if (!methods) return null;
  if (methods.needsSetup) return <SetupClaim onSignedIn={onSignedIn} />;

  const localLogin = async (e) => {
    e.preventDefault();
    setError('');
    try {
      await api('/auth/local', { method: 'POST', body: { password } });
      onSignedIn();
    } catch (err) {
      setError(err.message);
    }
  };

  return (
    <div className="login">
      <div className="login-glow" aria-hidden="true" />
      <div className="login-mark">
        <Logo size={56} />
        <h1 className="login-word">Bridgarr</h1>
        <p>Browse what’s on your server, request what isn’t, and see what’s coming next.</p>
      </div>
      <div className="login-card">
        <h2>Sign in</h2>
        <p className="muted">Use the Plex account you watch with.</p>
        <button className="btn plex" onClick={plexLogin} disabled={waiting}>
          {waiting ? 'Waiting for Plex…' : 'Sign in with Plex'}
        </button>
        {methods.local && (
          <form onSubmit={localLogin} className="local-login">
            <div className="divider">
              <span>or use the admin password</span>
            </div>
            <input type="password" placeholder="Admin password" aria-label="Admin password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" />
            <button className="btn" type="submit">
              Sign in
            </button>
          </form>
        )}
        {error && (
          <div className="error-box" role="alert">
            {error}
          </div>
        )}
      </div>
    </div>
  );
}
