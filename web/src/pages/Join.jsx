import { useEffect, useState } from 'react';
import { api } from '../api.js';
import Logo from '../components/Logo.jsx';
import { plexPopup, shortDate } from '../components/plexAuth.js';
import { navigate } from '../router.jsx';

// Public page behind an invite link: /join/<code>
export default function Join({ code, user, onJoined }) {
  const [info, setInfo] = useState(null);
  const [problem, setProblem] = useState('');
  const [error, setError] = useState('');
  const [waiting, setWaiting] = useState(false);

  useEffect(() => {
    api(`/join/${encodeURIComponent(code)}`)
      .then(setInfo)
      .catch((e) => setProblem(e.message));
  }, [code]);

  const join = async () => {
    setError('');
    setWaiting(true);
    try {
      await plexPopup({
        start: () => api(`/join/${encodeURIComponent(code)}/pin`, { method: 'POST' }),
        check: (id) => api(`/join/${encodeURIComponent(code)}/check`, { method: 'POST', body: { id } }),
        timeoutMs: 10 * 60 * 1000, // making a new Plex account takes a few minutes
      });
      const me = await api('/auth/me');
      navigate(me.welcomePending ? '/welcome' : '/', { replace: true });
      onJoined();
    } catch (e) {
      setError(e.message);
      setWaiting(false);
    }
  };

  return (
    <div className="login join">
      <div className="login-glow" aria-hidden="true" />
      <div className="login-mark">
        <Logo size={48} />
        {info ? (
          <>
            <h1 className="login-word join-word">{info.serverName}</h1>
            <p>You've been invited to watch movies and shows on {info.serverName}. Sign in with Plex and you're in.</p>
          </>
        ) : problem ? (
          <>
            <h1 className="login-word join-word">Invite</h1>
            <p>{problem}</p>
          </>
        ) : (
          <h1 className="login-word join-word" aria-busy="true">
            &nbsp;
          </h1>
        )}
      </div>

      {info && (
        <div className="login-card">
          <h2>Join with Plex</h2>
          <p className="muted">Use your Plex account, or create a free one on the next screen. Bridgarr adds you to the server and sets up your account.</p>
          <button className="btn plex" onClick={join} disabled={waiting}>
            {waiting ? 'Waiting for Plex…' : 'Join with Plex'}
          </button>
          <ul className="join-facts">
            {info.accessDays && <li>Your access lasts {info.accessDays} days from today.</li>}
            {info.expiresAt && <li>This link works until {shortDate(info.expiresAt)}.</li>}
            {user && <li>You're signed in as {user.username}. Joining switches to the Plex account you use next.</li>}
          </ul>
          {error && (
            <div className="error-box" role="alert">
              {error}
            </div>
          )}
        </div>
      )}
      {problem && (
        <div className="login-card">
          <h2>Already a member?</h2>
          <p className="muted">If you've used Bridgarr before, sign in with the same Plex account.</p>
          <a className="btn" href="/">
            Go to sign in
          </a>
        </div>
      )}
    </div>
  );
}
