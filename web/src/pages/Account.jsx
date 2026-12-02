import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { Badge, Card, ErrorBox, PageHeader, Spinner, Toggle, useAction, useApp, useAsync } from '../components/ui.jsx';
import { ChannelList, ChannelPicker, EventPicker } from '../components/notify.jsx';
import { useMe } from '../components/media.jsx';
import { Link } from '../router.jsx';
import Icon from '../components/icons.jsx';
import { ACCENTS } from '../theme.js';

function Prefs({ meta, channels, prefs, reload }) {
  const [draft, setDraft] = useState(prefs);
  const [busy, run] = useAction();
  useEffect(() => setDraft(prefs), [prefs]);
  const personal = meta.events.filter((e) => e.personal);
  const dirty = JSON.stringify(draft) !== JSON.stringify(prefs);
  return (
    <Card title="What to tell me about">
      <p className="muted">Updates on requests you made.</p>
      <EventPicker events={personal} value={draft.events} onChange={(events) => setDraft({ ...draft, events })} />
      <div className="label">Send them to</div>
      <ChannelPicker channels={channels} value={draft.channelIds} onChange={(channelIds) => setDraft({ ...draft, channelIds })} />
      <div>
        <button
          className="btn primary small"
          disabled={!dirty || !!busy}
          onClick={() => run('save', () => api('/notify/me/prefs', { method: 'PUT', body: draft }), 'Preferences saved').then(() => reload(true))}
        >
          Save
        </button>
      </div>
    </Card>
  );
}

function Appearance() {
  const { me, setMe } = useApp();
  const theme = me?.prefs?.theme || 'system';
  const accent = me?.prefs?.accent || 'blue';
  const save = async (p) => setMe({ ...me, prefs: await api('/me/prefs', { method: 'PUT', body: p }) });
  return (
    <Card title="Appearance">
      <div className="label">Theme</div>
      <div className="seg big">
        {[
          ['system', 'monitor', 'System'],
          ['dark', 'moon', 'Dark'],
          ['light', 'sun', 'Light'],
        ].map(([v, icon, label]) => (
          <button key={v} className={theme === v ? 'active' : ''} onClick={() => save({ theme: v })}>
            <Icon name={icon} size={16} /> {label}
          </button>
        ))}
      </div>
      <div className="label">House lights</div>
      <p className="muted small">Bridgarr takes its color from the artwork on screen. This is the color it uses when there isn’t any.</p>
      <div className="swatches">
        {Object.entries(ACCENTS).map(([id, [a, b]]) => (
          <button
            key={id}
            className={`swatch${accent === id ? ' on' : ''}`}
            style={{ background: `linear-gradient(135deg, ${a}, ${b})` }}
            title={id[0].toUpperCase() + id.slice(1)}
            aria-label={`${id} accent`}
            onClick={() => save({ accent: id })}
          >
            {accent === id && <Icon name="check" size={16} strokeWidth={3} />}
          </button>
        ))}
      </div>
      <div className="label">Trailers</div>
      <Toggle
        checked={me?.prefs?.autoplayTrailers !== false}
        onChange={(v) => save({ autoplayTrailers: v })}
        label="Play trailers silently behind Explore and title pages"
      />
      <p className="muted small">Saved to your account, so it follows you to every device. Trailers never autoplay if your device asks for reduced motion or data saving.</p>
    </Card>
  );
}

function FollowsAndHidden() {
  const { me, unhide, unfollow } = useMe();
  const follows = me?.follows || [];
  const hidden = me?.hidden || [];
  return (
    <div className="grid-2">
      <Card title="Following">
        <p className="muted">You get an alert when someone you follow has a new movie or show announced. Follow people from their page.</p>
        {!follows.length ? (
          <div className="muted small">Not following anyone yet.</div>
        ) : (
          <ul className="list">
            {follows.map((f) => (
              <li key={f.personId} className="list-row">
                <Link to={`/person/${f.personId}`} className="grow">
                  {f.name}
                </Link>
                <button className="btn ghost small" onClick={() => unfollow(f.personId)}>
                  Unfollow
                </button>
              </li>
            ))}
          </ul>
        )}
      </Card>
      <Card title="Hidden titles">
        <p className="muted">Titles you hid from Explore and search.</p>
        {!hidden.length ? (
          <div className="muted small">Nothing hidden.</div>
        ) : (
          <ul className="list">
            {hidden.map((h) => (
              <li key={`${h.mediaType}${h.tmdbId}`} className="list-row">
                <Link to={`/title/${h.mediaType}/${h.tmdbId}`} className="grow">
                  {h.title || `${h.mediaType} ${h.tmdbId}`}
                </Link>
                <button className="btn ghost small" onClick={() => unhide(h.mediaType, h.tmdbId)}>
                  Unhide
                </button>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}

export default function Account() {
  const { user } = useApp();
  const [busy, run] = useAction();
  const { data, error, loading, reload } = useAsync(async () => {
    const [meta, me] = await Promise.all([api('/notify/meta'), api('/notify/me')]);
    return { meta, ...me };
  }, []);

  return (
    <>
      <PageHeader title="Account" />
      <div className="sections">
      <div className="grid-2">
      <Card title="Profile">
        <div className="row gap">
          {user.thumb ? <img className="avatar-lg" src={user.thumb} alt="" /> : <span className="avatar-lg">{user.username?.[0]}</span>}
          <div className="grow">
            <div className="row-title">{user.username}</div>
            <div className="muted small">{user.email || (user.method === 'local' ? 'Local admin password' : 'Plex account')}</div>
          </div>
          <Badge kind="info">{user.isAdmin ? 'Admin' : 'User'}</Badge>
        </div>
        {user.contentLimit && <div className="muted small">Some titles are hidden for this account by an admin’s content limit.</div>}
        {user.accessExpiresAt && (
          <div className="muted small">Your access lasts until {new Date(user.accessExpiresAt).toLocaleDateString(undefined, { month: 'long', day: 'numeric', year: 'numeric' })}.</div>
        )}
        {user.viaInvite && (
          <div className="small">
            <Link to="/welcome">See the welcome guide again</Link>
          </div>
        )}
        {user.method === 'sso' || user.method === 'network' ? (
          <div className="muted small">You’re signed in by {user.method === 'sso' ? 'single sign-on' : 'your home network'}, so there’s no Bridgarr session to end.</div>
        ) : (
          <div>
            <button
              className="btn ghost small"
              disabled={!!busy}
              onClick={() => {
                if (window.confirm('Sign out of Bridgarr on every device, including this one?'))
                  run('out', () => api('/auth/logout-everywhere', { method: 'POST' })).then(() => window.location.assign('/'));
              }}
            >
              Sign out everywhere
            </button>
          </div>
        )}
      </Card>
      <Appearance />
      </div>
      <FollowsAndHidden />
      <ErrorBox error={error} />
      {loading && !data ? (
        <Spinner />
      ) : data ? (
        <div className="grid-2">
          <Card title="My channels">
            <p className="muted">Only you get notifications sent to these.</p>
            <ChannelList meta={data.meta} channels={data.channels} base="/notify/me/channels" reload={reload} />
          </Card>
          <Prefs meta={data.meta} channels={data.channels} prefs={data.prefs} reload={reload} />
        </div>
      ) : null}
      </div>
    </>
  );
}
