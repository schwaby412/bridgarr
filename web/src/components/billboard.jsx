// Full-bleed "billboard" hero: backdrop art that cross-fades into a muted, looping trailer,
// with a sound toggle, a full trailer player, and (on Explore) rotation between titles.
import { useEffect, useState } from 'react';
import { tmdbImage } from '../api.js';
import Icon from './icons.jsx';
import { TrailerBackdrop, TrailerModal, useAutoplayTrailers, useTrailerKey } from './trailer.jsx';
import { useAmbient } from '../ambient.js';

export default function Billboard({ items, renderBody, className = '' }) {
  const autoplay = useAutoplayTrailers();
  const list = (items || []).filter(Boolean).slice(0, 6);
  const [i, setI] = useState(0);
  const it = list[i % Math.max(1, list.length)];
  const trailerKey = useTrailerKey(it);
  const [ready, setReady] = useState(false); // small delay so the art shows first
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(true);
  const [fullPlayer, setFullPlayer] = useState(false);
  useAmbient(it ? tmdbImage(it.backdropPath, 'w300') || tmdbImage(it.posterPath, 'w185') : null);

  useEffect(() => {
    setPlaying(false);
    setReady(false);
    setMuted(true);
    const t = setTimeout(() => setReady(true), 1600);
    return () => clearTimeout(t);
  }, [it?.mediaType, it?.id]);

  // Rotate between titles only while no trailer is playing.
  useEffect(() => {
    if (list.length < 2 || playing || fullPlayer) return undefined;
    const t = setInterval(() => setI((n) => (n + 1) % list.length), 10000);
    return () => clearInterval(t);
  }, [list.length, playing, fullPlayer]);

  // Pause the background video while the tab is hidden.
  const [visible, setVisible] = useState(!document.hidden);
  useEffect(() => {
    const on = () => setVisible(!document.hidden);
    document.addEventListener('visibilitychange', on);
    return () => document.removeEventListener('visibilitychange', on);
  }, []);

  if (!it) return null;
  const showVideo = autoplay && ready && trailerKey && !fullPlayer && visible;

  return (
    <section className={`billboard${playing && showVideo ? ' video-on' : ''} ${className}`}>
      <div className="billboard-media">
        {list.map((x, n) => (
          <div
            key={`${x.mediaType}-${x.id}`}
            className={`billboard-img${n === i % list.length ? ' on' : ''}`}
            style={x.backdropPath ? { backgroundImage: `url(${tmdbImage(x.backdropPath, 'w1280')})` } : undefined}
          />
        ))}
        {showVideo && (
          <TrailerBackdrop
            key={trailerKey}
            videoKey={trailerKey}
            muted={muted}
            onPlaying={() => setPlaying(true)}
            onEnded={() => {
              setPlaying(false);
              if (list.length > 1) setI((n) => (n + 1) % list.length);
            }}
          />
        )}
      </div>
      <div className="billboard-shade" />
      <div className="billboard-body" key={`${it.mediaType}-${it.id}`}>
        {renderBody(it, { trailerKey, openTrailer: () => setFullPlayer(true) })}
      </div>
      <div className="billboard-controls">
        {playing && showVideo && (
          <button className="round-btn" onClick={() => setMuted(!muted)} aria-label={muted ? 'Turn sound on' : 'Mute'} title={muted ? 'Turn sound on' : 'Mute'}>
            <Icon name={muted ? 'volumeX' : 'volume'} size={18} />
          </button>
        )}
        {list.length > 1 && (
          <div className="dots">
            {list.map((x, n) => (
              <button key={x.id} className={n === i % list.length ? 'on' : ''} aria-label={`Show ${x.title || x.name}`} onClick={() => setI(n)} />
            ))}
          </div>
        )}
      </div>
      {fullPlayer && trailerKey && <TrailerModal videoKey={trailerKey} title={it.title || it.name} onClose={() => setFullPlayer(false)} />}
    </section>
  );
}
