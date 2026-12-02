// Content limits ("per-child age limits"): hides titles above a user's maximum rating.
// Ratings are US certifications, grouped into levels so movies and TV share one setting.
// Titles with no known rating are hidden for restricted users (safer default).
export const LIMITS = [
  { level: 1, label: 'Kids (G, TV-Y, TV-Y7, TV-G)' },
  { level: 2, label: 'Family (PG, TV-PG)' },
  { level: 3, label: 'Teens (PG-13, TV-14)' },
  { level: 4, label: 'Adults (R, TV-MA)' },
];
const LEVEL = {
  G: 1, 'TV-Y': 1, 'TV-Y7': 1, 'TV-Y7-FV': 1, 'TV-G': 1,
  PG: 2, 'TV-PG': 2,
  'PG-13': 3, 'TV-14': 3,
  R: 4, 'TV-MA': 4,
  'NC-17': 5, X: 5,
};
export const levelOf = (cert) => (cert ? (LEVEL[String(cert).trim().toUpperCase()] ?? null) : null);
const allowed = (cert, max) => {
  const l = levelOf(cert);
  return l != null && l <= max;
};

export function createContentFilter(overseerrGet) {
  const cache = new Map(); // "movie:123" -> { cert, at }
  const TTL = 7 * 24 * 3600 * 1000;

  async function certFor(mediaType, id) {
    const key = `${mediaType}:${id}`;
    const hit = cache.get(key);
    if (hit && Date.now() - hit.at < TTL) return hit.cert;
    let cert = null;
    try {
      const d = await overseerrGet(`/${mediaType}/${id}`);
      cert = certFromDetails(mediaType, d);
    } catch {
      /* unknown */
    }
    cache.set(key, { cert, at: Date.now() });
    return cert;
  }

  function certFromDetails(mediaType, d) {
    if (mediaType === 'movie') {
      const us = d?.releases?.results?.find((r) => r.iso_3166_1 === 'US');
      return us?.release_dates?.map((x) => x.certification).find(Boolean) || null;
    }
    return d?.contentRatings?.results?.find((r) => r.iso_3166_1 === 'US')?.rating || null;
  }

  async function filterTmdbList(list, max, fallbackType) {
    const out = [];
    const queue = [...(list || [])];
    const workers = Array.from({ length: 8 }, async () => {
      while (queue.length) {
        const item = queue.shift();
        const type = item.mediaType || fallbackType;
        if (type === 'person') {
          out.push(item);
          continue;
        }
        if (type !== 'movie' && type !== 'tv') continue;
        if (allowed(await certFor(type, item.id), max)) out.push(item);
      }
    });
    await Promise.all(workers);
    const order = new Map((list || []).map((x, i) => [x, i]));
    return out.sort((a, b) => order.get(a) - order.get(b));
  }

  /** Returns the filtered JSON, or throws { status: 403 } when a single title is over the limit. */
  async function apply(service, subPath, json, max) {
    const keepArr = (arr, get) => (arr || []).filter((x) => allowed(get(x), max));
    if (service === 'radarr') {
      if (subPath === '/movie' || subPath === '/calendar') return keepArr(json, (m) => m.certification);
      if (subPath === '/queue') return { ...json, records: keepArr(json.records, (q) => q.movie?.certification) };
    }
    if (service === 'sonarr') {
      if (subPath === '/series') return keepArr(json, (s) => s.certification);
      if (subPath === '/calendar') return keepArr(json, (e) => e.series?.certification);
      if (subPath === '/queue') return { ...json, records: keepArr(json.records, (q) => q.series?.certification) };
    }
    if (service === 'overseerr') {
      let m;
      if (!Array.isArray(json?.results) && (subPath === '/search' || subPath.startsWith('/discover/'))) return json;
      if (subPath === '/search' || subPath.startsWith('/discover/') || /^\/(movie|tv)\/\d+\/(recommendations|similar)$/.test(subPath)) {
        const fallback = /\/(movies|movie)\b/.test(subPath) ? 'movie' : /\/tv\b/.test(subPath) ? 'tv' : undefined;
        return { ...json, results: await filterTmdbList(json.results, max, fallback) };
      }
      if ((m = subPath.match(/^\/(movie|tv)\/(\d+)$/))) {
        const cert = certFromDetails(m[1], json);
        cache.set(`${m[1]}:${m[2]}`, { cert, at: Date.now() });
        if (!allowed(cert, max)) throw Object.assign(new Error('This title is above your content limit.'), { status: 403 });
        return json;
      }
      if ((m = subPath.match(/^\/tv\/(\d+)\/season\/\d+$/))) {
        if (!allowed(await certFor('tv', m[1]), max)) throw Object.assign(new Error('This title is above your content limit.'), { status: 403 });
        return json;
      }
      if (/^\/person\/\d+\/combined_credits$/.test(subPath))
        return { ...json, cast: await filterTmdbList(json.cast, max), crew: await filterTmdbList(json.crew, max) };
      if (/^\/collection\/\d+$/.test(subPath)) return { ...json, parts: await filterTmdbList(json.parts, max, 'movie') };
    }
    return json;
  }

  async function checkRequest(body, max) {
    const type = body?.mediaType;
    if (!allowed(await certFor(type, body?.mediaId), max))
      throw Object.assign(new Error('This title is above your content limit.'), { status: 403 });
  }

  const allowedFor = async (mediaType, id, max) => allowed(await certFor(mediaType, id), max);

  return { apply, checkRequest, allowedFor, filterTmdbList };
}
