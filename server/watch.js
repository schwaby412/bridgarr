// Watch history from Tautulli: what each person has watched, whether requests got watched,
// most-watched stats, and titles nobody has watched lately.
//
// Tautulli knows titles by their Plex rating key; Bridgarr knows them by TMDB/TVDB id. Overseerr
// stores the rating key for everything it has seen in Plex, so that's the bridge between the two.
// Tautulli's user_id is the Plex account id, which Bridgarr already keeps for each person.
// People only ever see their own history; admins can also see everyone's.
import { HttpError } from './users.js';

const MIN = 60 * 1000;
const DAY = 24 * 60 * MIN;

/** Calls Tautulli's API. Works with any service entry that has url + apiKey. */
export async function tautulliCall(svc, cmd, params = {}) {
  const qs = new URLSearchParams({ apikey: svc.apiKey, cmd });
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '') qs.set(k, String(v));
  let r;
  try {
    r = await fetch(`${svc.url}/api/v2?${qs}`, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(20000) });
  } catch (e) {
    const err = new HttpError(502, `Tautulli unreachable: ${e.cause?.code || e.message}`);
    err.cause = e;
    throw err;
  }
  const j = await r.json().catch(() => null);
  if (!r.ok || j?.response?.result !== 'success') {
    const err = new HttpError(r.status === 401 ? 401 : 502, `Tautulli: ${j?.response?.message || `HTTP ${r.status}`}`);
    err.upstreamStatus = r.status;
    throw err;
  }
  return j.response.data;
}

export function createWatch({ cfg, request, content }) {
  const svc = () => cfg.services.tautulli;
  const tautulli = (cmd, params) => {
    if (!svc()) throw new HttpError(404, 'Tautulli is not connected. Add it under Settings → Apps.');
    return tautulliCall(svc(), cmd, params);
  };

  // ---------- rating key <-> TMDB/TVDB, from Overseerr ----------
  let map = null;
  let mapAt = 0;
  async function mediaMap() {
    if (map && Date.now() - mapAt < 10 * MIN) return map;
    const m = { byRk: new Map() };
    for (let skip = 0; skip < 50000; skip += 500) {
      const page = await request('overseerr', `/media?take=500&skip=${skip}&filter=allavailable`).catch(() => null);
      const rows = page?.results || [];
      for (const x of rows) {
        for (const rk of [x.ratingKey, x.ratingKey4k].filter(Boolean)) m.byRk.set(String(rk), { type: x.mediaType, tmdbId: x.tmdbId ?? null, tvdbId: x.tvdbId ?? null });
      }
      if (rows.length < 500) break;
    }
    map = m;
    mapAt = Date.now();
    return m;
  }

  // ---------- one person's history, indexed ----------
  const histCache = new Map(); // plexId -> { at, idx }
  async function historyFor(plexId) {
    const key = String(plexId);
    const hit = histCache.get(key);
    if (hit && Date.now() - hit.at < 5 * MIN) return hit.idx;
    const data = await tautulli('get_history', { user_id: plexId, length: 5000, order_column: 'date', order_dir: 'desc' });
    const movies = new Map(); // rating key -> { plays, watched, last, percent }
    const shows = new Map(); // show rating key -> { episodes:Set, plays, last, lastEp }
    for (const h of data?.data || []) {
      const when = Number(h.stopped || h.date || h.started || 0) * 1000;
      if (h.media_type === 'movie') {
        const rk = String(h.rating_key);
        const e = movies.get(rk) || { plays: 0, watched: false, last: 0, percent: 0 };
        e.plays += 1;
        if (Number(h.watched_status) === 1) e.watched = true;
        if (when > e.last) {
          e.last = when;
          e.percent = Number(h.percent_complete) || 0;
        }
        movies.set(rk, e);
      } else if (h.media_type === 'episode') {
        const rk = String(h.grandparent_rating_key);
        const e = shows.get(rk) || { episodes: new Set(), plays: 0, last: 0, lastEp: null };
        e.plays += 1;
        if (Number(h.watched_status) === 1) e.episodes.add(String(h.rating_key));
        if (when > e.last) {
          e.last = when;
          e.lastEp = { season: Number(h.parent_media_index) || null, episode: Number(h.media_index) || null };
        }
        shows.set(rk, e);
      }
    }
    const idx = { movies, shows };
    histCache.set(key, { at: Date.now(), idx });
    if (histCache.size > 200) histCache.delete(histCache.keys().next().value);
    return idx;
  }

  const movieState = (idx, rks) => {
    const out = { watched: false, plays: 0, lastWatched: null, percent: 0 };
    for (const rk of rks) {
      const e = idx.movies.get(rk);
      if (!e) continue;
      out.plays += e.plays;
      out.watched ||= e.watched;
      if (!out.lastWatched || e.last > out.lastWatched) {
        out.lastWatched = e.last || null;
        out.percent = e.percent;
      }
    }
    if (out.watched) out.percent = 100;
    return out;
  };
  const showState = (idx, rks) => {
    const eps = new Set();
    const out = { episodesWatched: 0, plays: 0, lastWatched: null, lastEpisode: null };
    for (const rk of rks) {
      const e = idx.shows.get(rk);
      if (!e) continue;
      e.episodes.forEach((x) => eps.add(x));
      out.plays += e.plays;
      if (!out.lastWatched || e.last > out.lastWatched) {
        out.lastWatched = e.last || null;
        out.lastEpisode = e.lastEp;
      }
    }
    out.episodesWatched = eps.size;
    return out;
  };
  const iso = (ms) => (ms ? new Date(ms).toISOString() : null);
  const toIso = (s) => ({ ...s, lastWatched: iso(s.lastWatched) });

  // ---------- title page ----------
  async function title(user, type, tmdbId) {
    if (!['movie', 'tv'].includes(type) || !/^\d+$/.test(String(tmdbId))) throw new HttpError(400, 'Invalid title');
    const d = await request('overseerr', `/${type}/${tmdbId}`);
    const rks = [d?.mediaInfo?.ratingKey, d?.mediaInfo?.ratingKey4k].filter(Boolean).map(String);
    if (!rks.length) return { inPlex: false };
    const out = { inPlex: true, type };
    if (type === 'tv') out.totalEpisodes = (d.seasons || []).filter((s) => s.seasonNumber > 0).reduce((a, s) => a + (s.episodeCount || 0), 0);
    if (user.plexId) {
      const idx = await historyFor(user.plexId);
      out.mine = toIso(type === 'movie' ? movieState(idx, rks) : showState(idx, rks));
    }
    if (user.role === 'admin') {
      const people = new Map();
      for (const rk of rks) {
        const data = await tautulli('get_history', type === 'movie' ? { rating_key: rk, length: 2000 } : { grandparent_rating_key: rk, length: 5000 });
        for (const h of data?.data || []) {
          const p = people.get(h.user_id) || { name: h.friendly_name || h.user || `User ${h.user_id}`, plays: 0, last: 0, watched: false, episodes: new Set() };
          p.plays += 1;
          p.last = Math.max(p.last, Number(h.stopped || h.date || 0) * 1000);
          if (Number(h.watched_status) === 1) {
            p.watched = true;
            if (type === 'tv') p.episodes.add(String(h.rating_key));
          }
          people.set(h.user_id, p);
        }
      }
      out.people = [...people.values()]
        .sort((a, b) => b.last - a.last)
        .map((p) => ({ name: p.name, plays: p.plays, lastWatched: iso(p.last), ...(type === 'movie' ? { watched: p.watched } : { episodesWatched: p.episodes.size }) }));
    }
    return out;
  }

  // ---------- library marks (your own) ----------
  async function library(user) {
    if (!user.plexId) return { movies: {}, shows: {} };
    const [m, idx] = await Promise.all([mediaMap(), historyFor(user.plexId)]);
    const movies = {};
    for (const [rk, e] of idx.movies) {
      const x = m.byRk.get(rk);
      if (x?.type !== 'movie' || !x.tmdbId) continue;
      const cur = movies[x.tmdbId] || { w: 0, p: 0 };
      if (e.watched) cur.w = 1;
      cur.p = Math.max(cur.p, e.watched ? 100 : Math.round(e.percent));
      movies[x.tmdbId] = cur;
    }
    const shows = {};
    for (const [rk, e] of idx.shows) {
      const x = m.byRk.get(rk);
      if (x?.type !== 'tv') continue;
      for (const k of [x.tvdbId && `tvdb:${x.tvdbId}`, x.tmdbId && `tmdb:${x.tmdbId}`].filter(Boolean)) shows[k] = { eps: (shows[k]?.eps || 0) + e.episodes.size };
    }
    return { movies, shows };
  }

  // ---------- did the requester watch it? ----------
  async function requests(user, items) {
    if (!Array.isArray(items)) throw new HttpError(400, 'items must be a list');
    const out = {};
    const isAdmin = user.role === 'admin';
    for (const it of items.slice(0, 100)) {
      const plexId = isAdmin ? it.plexId : user.plexId;
      if (!plexId || (!isAdmin && String(it.plexId) !== String(user.plexId))) continue;
      const rks = [it.ratingKey, it.ratingKey4k].filter(Boolean).map(String);
      if (!rks.length) continue;
      const idx = await historyFor(plexId);
      out[it.id] = toIso(it.type === 'tv' ? showState(idx, rks) : movieState(idx, rks));
    }
    return out;
  }

  // ---------- stats ----------
  async function stats(user, days) {
    days = [7, 30, 90, 365].includes(Number(days)) ? Number(days) : 30;
    const [data, m] = await Promise.all([tautulli('get_home_stats', { time_range: days, stats_type: 'plays', stats_count: 15 }), mediaMap()]);
    const rows = (id) => (Array.isArray(data) ? data : []).find((s) => s.stat_id === id)?.rows || [];
    const titles = (list, type) =>
      list
        .map((r) => {
          const x = m.byRk.get(String(r.rating_key));
          return x?.tmdbId ? { mediaType: type, tmdbId: x.tmdbId, name: r.title || r.grandparent_title || null, year: r.year ? Number(r.year) : null, plays: Number(r.total_plays) || 0, people: r.users_watched != null ? Number(r.users_watched) : null } : null;
        })
        .filter(Boolean);
    let movies = titles(rows('top_movies'), 'movie');
    let shows = titles(rows('top_tv'), 'tv');
    const limit = user.role !== 'admin' && user.contentLimit ? user.contentLimit : null;
    if (limit && content) {
      const keep = async (list) => {
        const ok = await content.filterTmdbList(list.map((t) => ({ id: t.tmdbId, mediaType: t.mediaType })), limit);
        const ids = new Set(ok.map((x) => `${x.mediaType}:${x.id}`));
        return list.filter((t) => ids.has(`${t.mediaType}:${t.tmdbId}`));
      };
      [movies, shows] = await Promise.all([keep(movies), keep(shows)]);
    }
    const out = { days, movies: movies.slice(0, 12), shows: shows.slice(0, 12) };
    if (user.plexId) {
      const mine = await tautulli('get_user_watch_time_stats', { user_id: user.plexId, query_days: days }).catch(() => null);
      const row = (Array.isArray(mine) ? mine : []).find((x) => Number(x.query_days) === days) || (Array.isArray(mine) ? mine[0] : null);
      out.mine = row ? { plays: Number(row.total_plays) || 0, seconds: Number(row.total_time) || 0 } : null;
    }
    if (user.role === 'admin') {
      out.people = rows('top_users').map((r) => ({ name: r.friendly_name || r.user, plays: Number(r.total_plays) || 0, seconds: Number(r.total_duration) || 0, thumb: r.user_thumb || null }));
    }
    return out;
  }

  // ---------- nobody watched it lately (admin) ----------
  async function cleanup(type, months) {
    type = type === 'tv' ? 'tv' : 'movie';
    months = [3, 6, 12, 24].includes(Number(months)) ? Number(months) : 6;
    const libs = await tautulli('get_libraries');
    const sections = (Array.isArray(libs) ? libs : []).filter((l) => l.section_type === (type === 'movie' ? 'movie' : 'show'));
    const plexRows = [];
    for (const s of sections) {
      const d = await tautulli('get_library_media_info', { section_id: s.section_id, length: 50000 });
      plexRows.push(...(d?.data || []));
    }
    const m = await mediaMap();
    const seen = new Map(); // "tmdb:1" / "tvdb:2" -> { last, plays }
    for (const row of plexRows) {
      const x = m.byRk.get(String(row.rating_key));
      if (!x) continue;
      const last = row.last_played ? Number(row.last_played) * 1000 : null;
      for (const k of [x.tmdbId && `tmdb:${x.tmdbId}`, type === 'tv' && x.tvdbId && `tvdb:${x.tvdbId}`].filter(Boolean)) {
        const cur = seen.get(k) || { last: null, plays: 0 };
        cur.plays += Number(row.play_count) || 0;
        if (last && (!cur.last || last > cur.last)) cur.last = last;
        seen.set(k, cur);
      }
    }
    const cutoff = Date.now() - months * 30 * DAY;
    const arr =
      type === 'movie'
        ? (await request('radarr', '/movie')).filter((i) => i.hasFile && i.sizeOnDisk > 0).map((i) => ({ i, keys: [`tmdb:${i.tmdbId}`], size: i.sizeOnDisk }))
        : (await request('sonarr', '/series')).filter((i) => i.statistics?.sizeOnDisk > 0).map((i) => ({ i, keys: [i.tvdbId && `tvdb:${i.tvdbId}`, i.tmdbId && `tmdb:${i.tmdbId}`].filter(Boolean), size: i.statistics.sizeOnDisk }));
    let notInPlex = 0;
    const rows = [];
    for (const { i, keys, size } of arr) {
      const w = keys.map((k) => seen.get(k)).find(Boolean);
      if (!w) {
        notInPlex++;
        continue;
      }
      const added = Date.parse(i.added || 0) || 0;
      if (added > cutoff) continue; // too new to judge
      if (w.last && w.last > cutoff) continue;
      rows.push({ id: i.id, title: i.title, year: i.year, tmdbId: i.tmdbId ?? null, tvdbId: i.tvdbId ?? null, added: i.added, size, images: i.images || [], lastWatched: iso(w.last), plays: w.plays });
    }
    rows.sort((a, b) => (Date.parse(a.lastWatched || 0) || 0) - (Date.parse(b.lastWatched || 0) || 0) || b.size - a.size);
    return { type, months, rows, totalSize: rows.reduce((a, r) => a + r.size, 0), notInPlex };
  }

  // ---------- health ----------
  // Version, whether Tautulli says an update is out, and whether it can still see the Plex server.
  async function health() {
    const [info, upd, plex] = await Promise.allSettled([tautulli('get_tautulli_info'), tautulli('update_check'), tautulli('server_status')]);
    const i = info.status === 'fulfilled' ? info.value || {} : null;
    const u = upd.status === 'fulfilled' ? upd.value || {} : null;
    const p = plex.status === 'fulfilled' ? plex.value || {} : null;
    if (!i && !u && !p) throw info.reason;
    const issues = [];
    if (p && p.connected === false) issues.push({ type: 'error', message: 'Tautulli can’t reach your Plex server, so watch history isn’t being recorded. Check the Plex settings in Tautulli.' });
    return {
      version: i?.tautulli_version ? String(i.tautulli_version).replace(/^v/, '') : null,
      installType: i?.tautulli_install_type || null,
      update: u ? { available: u.update === true, latest: u.latest_version || u.latest_release || null } : null,
      plexConnected: p ? p.connected !== false : null,
      issues,
    };
  }

  return { enabled: () => !!svc(), title, library, requests, stats, cleanup, health, forget: () => histCache.clear() };
}
