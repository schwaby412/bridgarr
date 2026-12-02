// Thin fetch wrapper around Bridgarr's backend.
function errorMessage(data, status) {
  if (!data) return `HTTP ${status}`;
  if (typeof data === 'string') return data.slice(0, 300) || `HTTP ${status}`;
  if (Array.isArray(data)) return data.map((d) => d.errorMessage || d.message || JSON.stringify(d)).join('; ');
  return data.error || data.message || data.errorMessage || `HTTP ${status}`;
}

export async function api(path, { method = 'GET', body, query } = {}) {
  let url = `/api${path}`;
  if (query) {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(query)) {
      if (v === undefined || v === null || v === '') continue;
      if (Array.isArray(v)) v.forEach((x) => qs.append(k, x));
      else qs.set(k, v);
    }
    const s = qs.toString();
    if (s) url += `?${s}`;
  }
  const res = await fetch(url, {
    method,
    credentials: 'same-origin',
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data = text;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    /* non-JSON */
  }
  if (!res.ok) {
    const err = new Error(errorMessage(data, res.status));
    err.status = res.status;
    err.data = data;
    if (res.status === 401 && !path.startsWith('/auth')) window.dispatchEvent(new Event('bridge:unauthorized'));
    throw err;
  }
  return data;
}

/** Call a service through the proxy: svc('radarr', '/movie') -> Radarr /api/v3/movie */
export const svc = (service, path, opts) => api(`/svc/${service}${path}`, opts);

/** Only http(s) links, so data from other apps can't smuggle in javascript: URLs. */
export const safeUrl = (u) => (/^https?:\/\//i.test(String(u || '')) ? u : undefined);

// Artwork is served through Bridgarr's own image proxy (see server: /api/img).
export const tmdbImage = (p, size = 'w300') => (p && /^\/[A-Za-z0-9_-]+\.(jpe?g|png|webp)$/.test(p) ? `/api/img/t/p/${size}${p}` : null);
const TMDB_URL = /^https?:\/\/image\.tmdb\.org\/t\/p\/[a-z0-9]+(\/[A-Za-z0-9_-]+\.(?:jpe?g|png|webp))$/;
/** Radarr/Sonarr artwork that lives on TMDB goes through the proxy too (smaller size, same-origin). */
export const proxied = (url, size = 'w342') => {
  const m = url && TMDB_URL.exec(url);
  return m ? `/api/img/t/p/${size}${m[1]}` : url || null;
};

export function arrPoster(item) {
  const img = item?.images?.find((i) => i.coverType === 'poster');
  return proxied(img?.remoteUrl);
}

export function formatBytes(n) {
  if (!n && n !== 0) return '—';
  const u = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
  let i = 0;
  while (n >= 1024 && i < u.length - 1) {
    n /= 1024;
    i++;
  }
  return `${n.toFixed(i >= 3 ? 1 : 0)} ${u[i]}`;
}

export const pad = (n) => String(n).padStart(2, '0');
export const episodeCode = (e) => (e ? `S${pad(e.seasonNumber)}E${pad(e.episodeNumber)}` : '');

export function relTime(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  const diff = (d - Date.now()) / 1000;
  const abs = Math.abs(diff);
  const fmt = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' });
  if (abs < 60) return fmt.format(Math.round(diff), 'second');
  if (abs < 3600) return fmt.format(Math.round(diff / 60), 'minute');
  if (abs < 86400) return fmt.format(Math.round(diff / 3600), 'hour');
  return fmt.format(Math.round(diff / 86400), 'day');
}
