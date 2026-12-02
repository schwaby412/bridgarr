// Trailers: background (muted, looping) video for billboards, a full player modal, and a hook
// that finds a title's YouTube trailer through Overseerr. Uses youtube-nocookie.com.
// YouTube refuses embeds that don't say which site they're on (error 153), so the player frames send
// our origin (just the address, never the page path), even though the rest of Bridgarr sends no referrer.
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { svc } from '../api.js';
import Icon from './icons.jsx';
import { useApp } from './ui.jsx';

const cache = new Map(); // "movie:123" -> key | null
const inflight = new Map();

export const trailerKeyFrom = (d) => {
  const vids = (d?.relatedVideos || []).filter((v) => v.site === 'YouTube' && v.key);
  return (vids.find((v) => v.type === 'Trailer') || vids.find((v) => v.type === 'Teaser') || vids[0])?.key || null;
};

export async function fetchTrailerKey(mediaType, id) {
  const k = `${mediaType}:${id}`;
  if (cache.has(k)) return cache.get(k);
  if (!inflight.has(k))
    inflight.set(
      k,
      svc('overseerr', `/${mediaType}/${id}`)
        .then((d) => trailerKeyFrom(d))
        .catch(() => null)
        .then((key) => (cache.set(k, key), inflight.delete(k), key)),
    );
  return inflight.get(k);
}

export function useTrailerKey(item) {
  const known = item?.relatedVideos ? trailerKeyFrom(item) : undefined;
  const [key, setKey] = useState(known ?? cache.get(`${item?.mediaType}:${item?.id}`));
  useEffect(() => {
    if (!item?.id || known !== undefined) return undefined;
    let alive = true;
    fetchTrailerKey(item.mediaType, item.id).then((k) => alive && setKey(k));
    return () => {
      alive = false;
    };
  }, [item?.mediaType, item?.id, known]);
  return known !== undefined ? known : key;
}

/** Should background trailers play? Respects the user's setting, reduced motion and data saver. */
export function useAutoplayTrailers() {
  const { me } = useApp();
  const reduced = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const saveData = typeof navigator !== 'undefined' && navigator.connection?.saveData;
  return me?.prefs?.autoplayTrailers !== false && !reduced && !saveData;
}

const embed = (key, { background }) => {
  const p = new URLSearchParams({
    autoplay: '1',
    mute: background ? '1' : '0',
    controls: background ? '0' : '1',
    loop: background ? '1' : '0',
    playlist: background ? key : '',
    modestbranding: '1',
    playsinline: '1',
    rel: '0',
    iv_load_policy: '3',
    disablekb: background ? '1' : '0',
    enablejsapi: '1',
    origin: window.location.origin,
  });
  for (const [k, v] of [...p.entries()]) if (v === '') p.delete(k);
  return `https://www.youtube-nocookie.com/embed/${encodeURIComponent(key)}?${p.toString()}`;
};

/**
 * Muted, looping trailer behind a billboard. Stays invisible until YouTube reports it is actually
 * playing, so a blocked or unavailable video never covers the backdrop art.
 */
export function TrailerBackdrop({ videoKey, muted, onPlaying, onEnded }) {
  const ref = useRef(null);
  const [playing, setPlaying] = useState(false);

  useEffect(() => {
    setPlaying(false);
    const onMsg = (e) => {
      if (!/youtube(-nocookie)?\.com$/.test(new URL(e.origin).hostname) || e.source !== ref.current?.contentWindow) return;
      let data;
      try {
        data = typeof e.data === 'string' ? JSON.parse(e.data) : e.data;
      } catch {
        return;
      }
      const state = data?.info?.playerState ?? (data?.event === 'onStateChange' ? data.info : undefined);
      if (state === 1) {
        setPlaying(true);
        onPlaying?.(true);
      } else if (state === 0) onEnded?.();
    };
    window.addEventListener('message', onMsg);
    return () => window.removeEventListener('message', onMsg);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [videoKey]);

  useEffect(() => {
    ref.current?.contentWindow?.postMessage(JSON.stringify({ event: 'command', func: muted ? 'mute' : 'unMute', args: [] }), '*');
  }, [muted, playing]);

  const listen = () => {
    // Ask the player to send us state updates.
    ref.current?.contentWindow?.postMessage(JSON.stringify({ event: 'listening', id: 'bridge' }), '*');
  };

  return (
    <div className={`trailer-bg${playing ? ' on' : ''}`} aria-hidden="true">
      <iframe
        ref={ref}
        title="Trailer"
        src={embed(videoKey, { background: true })}
        referrerPolicy="strict-origin-when-cross-origin"
        allow="autoplay; encrypted-media; picture-in-picture"
        tabIndex={-1}
        onLoad={() => {
          listen();
          setTimeout(listen, 800);
        }}
      />
    </div>
  );
}

export function TrailerModal({ videoKey, title, onClose }) {
  useEffect(() => {
    const on = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', on);
    return () => window.removeEventListener('keydown', on);
  }, [onClose]);
  return createPortal(
    <div className="trailer-modal" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="trailer-frame">
        <button className="trailer-close" onClick={onClose} aria-label="Close trailer">
          <Icon name="x" size={20} />
        </button>
        <iframe title={`${title} trailer`} src={embed(videoKey, { background: false })} referrerPolicy="strict-origin-when-cross-origin" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowFullScreen />
      </div>
    </div>,
    document.body,
  );
}

/** Small "▶" button that finds the trailer on demand and opens the player. */
export function PlayTrailerButton({ item, className = 'btn glass small', label = 'Trailer', iconSize = 13 }) {
  const [key, setKey] = useState(null);
  const [state, setState] = useState('idle'); // idle | loading | none
  const open = async (e) => {
    e.stopPropagation();
    setState('loading');
    const k = await fetchTrailerKey(item.mediaType, item.id);
    if (k) {
      setKey(k);
      setState('idle');
    } else setState('none');
  };
  return (
    <>
      <button className={className} onClick={open} disabled={state === 'loading' || state === 'none'} title={state === 'none' ? 'No trailer available' : 'Play trailer'}>
        <Icon name="play" size={iconSize} />
        {label && <span>{state === 'none' ? 'No trailer' : label}</span>}
      </button>
      {key && <TrailerModal videoKey={key} title={item.title || item.name} onClose={() => setKey(null)} />}
    </>
  );
}
