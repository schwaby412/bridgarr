// Polls the services and raises events when something changes:
// service down/up, new or resolved health issues, and disks dropping below the threshold.
// State is kept in the store so a restart doesn't re-announce existing problems.
import { tautulliCall } from '../watch.js';

const fmtGb = (b) => `${(b / 1024 ** 3).toFixed(1)} GB`;

const ARR = ['radarr', 'sonarr', 'lidarr'];
const pad = (n) => String(n).padStart(2, '0');

export function createMonitor({ cfg, store, notifier, users, getStatus, callJson, request, content }) {
  const failCount = {};
  const progress = new Map(); // queue item key -> { sizeleft, since }
  const swaps = new Map(); // title key -> [timestamps]
  let timer = null;
  let running = false;

  const state = () => (store.data.monitor ||= { initialized: false, down: [], health: {}, lowDisks: [] });

  async function collectHealth() {
    const out = {}; // service -> { key: {message, level} } ; missing service = unknown this round
    const jobs = ['radarr', 'sonarr', 'lidarr', 'prowlarr']
      .filter((s) => cfg.services[s])
      .map(async (s) => {
        const list = await callJson(s, '/health');
        out[s] = Object.fromEntries(
          list.filter((i) => i.type === 'error' || i.type === 'warning').map((i) => [`${i.source}|${i.message}`, { message: i.message, level: i.type, wikiUrl: i.wikiUrl }]),
        );
      });
    if (cfg.services.bazarr)
      jobs.push(
        callJson('bazarr', '/system/health').then((r) => {
          out.bazarr = Object.fromEntries((r?.data || []).map((i) => [`${i.object}|${i.issue}`, { message: `${i.object}: ${i.issue}`, level: 'warning' }]));
        }),
      );
    if (cfg.services.tautulli)
      jobs.push(
        tautulliCall(cfg.services.tautulli, 'server_status').then((r) => {
          out.tautulli = r?.connected === false ? { 'plex|disconnected': { message: 'Tautulli can’t reach your Plex server, so watch history isn’t being recorded.', level: 'error' } } : {};
        }),
      );
    await Promise.allSettled(jobs);
    return out;
  }

  async function collectDisks() {
    const disks = new Map();
    await Promise.allSettled(
      ARR.filter((s) => cfg.services[s])
        .map(async (s) => {
          for (const d of await callJson(s, '/diskspace')) disks.set(d.path, d);
        }),
    );
    return [...disks.values()];
  }

  // ---------- stalled downloads ----------
  const queueTitle = (svc, q) =>
    svc === 'radarr'
      ? q.movie?.title || q.title
      : svc === 'sonarr'
        ? q.series
          ? `${q.series.title}${q.episode ? ` S${pad(q.episode.seasonNumber)}E${pad(q.episode.episodeNumber)}` : ''}`
          : q.title
        : [q.artist?.artistName, q.album?.title].filter(Boolean).join(' – ') || q.title;

  async function checkStalls() {
    const s = store.data.settings;
    if (!s.stallEnabled) return [];
    const limitMs = Math.max(10, Number(s.stallMinutes) || 60) * 60 * 1000;
    const events = [];
    const seen = new Set();
    const include = { radarr: 'includeMovie=true', sonarr: 'includeSeries=true&includeEpisode=true', lidarr: 'includeArtist=true&includeAlbum=true' };
    for (const svc of ARR.filter((x) => cfg.services[x])) {
      let records;
      try {
        records = (await callJson(svc, `/queue?page=1&pageSize=200&${include[svc]}`)).records || [];
      } catch {
        continue;
      }
      for (const q of records) {
        const key = `${svc}:${q.downloadId || q.id}`;
        seen.add(key);
        const active = ['downloading', 'warning', 'stalled'].includes(String(q.status).toLowerCase()) && !['importPending', 'importBlocked', 'importing', 'imported', 'failedPending'].includes(q.trackedDownloadState);
        if (!active || !(q.sizeleft > 0)) {
          progress.delete(key);
          continue;
        }
        const prev = progress.get(key);
        if (!prev || q.sizeleft < prev.sizeleft) {
          progress.set(key, { sizeleft: q.sizeleft, since: Date.now() });
          continue;
        }
        if (Date.now() - prev.since < limitMs) continue;

        const title = queueTitle(svc, q);
        const label = cfg.services[svc].label;
        const tkey = `${svc}:${q.movieId || q.episodeId || q.albumId || title}`;
        const recent = (swaps.get(tkey) || []).filter((t) => Date.now() - t < 24 * 3600 * 1000);
        const mins = Math.round((Date.now() - prev.since) / 60000);
        progress.delete(key);
        if (s.stallAction === 'notify' || recent.length >= 3) {
          events.push({ type: 'download.stalled', title: `Stalled: ${title}`, body: `No progress for ${mins} minutes in ${q.downloadClient || label}.${recent.length >= 3 ? ' Already replaced 3 times today, so leaving it for you to check.' : ''}\n${q.title}`, level: 'warning' });
          progress.set(key, { sizeleft: q.sizeleft, since: Date.now() }); // don't repeat every tick
          continue;
        }
        try {
          await request(svc, `/queue/${q.id}?removeFromClient=true&blocklist=true&skipRedownload=false`, { method: 'DELETE' });
          recent.push(Date.now());
          swaps.set(tkey, recent);
          events.push({ type: 'download.stalled', title: `Replaced stalled download: ${title}`, body: `No progress for ${mins} minutes. Removed and blocklisted ${q.title}; ${label} is searching for another release.`, level: 'warning' });
        } catch (e) {
          events.push({ type: 'download.stalled', title: `Stalled: ${title}`, body: `Couldn't remove it automatically: ${e.message}`, level: 'failure' });
        }
      }
    }
    for (const k of progress.keys()) if (!seen.has(k)) progress.delete(k);
    return events;
  }

  // ---------- follows: new titles from people users follow ----------
  async function checkFollows() {
    if (!cfg.services.overseerr) return;
    const st = state();
    if (st.lastFollowCheck && Date.now() - Date.parse(st.lastFollowCheck) < 6 * 3600 * 1000) return;
    st.lastFollowCheck = new Date().toISOString();
    st.follows ||= {};
    const followers = new Map(); // personId -> [user]
    for (const u of users.list()) for (const f of u.follows || []) if (users.isActive(u)) followers.set(f.personId, [...(followers.get(f.personId) || []), { u, f }]);
    for (const [personId, list] of followers) {
      let credits;
      try {
        credits = await callJson('overseerr', `/person/${personId}/combined_credits`);
      } catch {
        continue;
      }
      const items = [...(credits.cast || []), ...(credits.crew || []).filter((c) => ['Director', 'Writer', 'Screenplay', 'Creator'].includes(c.job))];
      const ids = new Map(items.map((c) => [`${c.mediaType}:${c.id}`, c]));
      const known = st.follows[personId];
      st.follows[personId] = [...ids.keys()];
      if (!known) continue; // first look = baseline
      const knownSet = new Set(known);
      const fresh = [...ids.entries()].filter(([k]) => !knownSet.has(k)).map(([, c]) => c);
      for (const { u, f } of list) {
        let mine = fresh;
        if (u.contentLimit && content) {
          const ok = [];
          for (const c of fresh) if (await content.allowedFor(c.mediaType, c.id, u.contentLimit)) ok.push(c);
          mine = ok;
        }
        for (const c of mine.slice(0, 5)) {
          const name = c.title || c.name;
          const year = (c.releaseDate || c.firstAirDate || '').slice(0, 4);
          await notifier.dispatch({
            type: 'follow.new',
            title: `New from ${f.name}: ${name}${year ? ` (${year})` : ''}`,
            body: c.character ? `as ${c.character}` : c.job || '',
            image: c.posterPath ? `https://image.tmdb.org/t/p/w300${c.posterPath}` : undefined,
            link: `/title/${c.mediaType}/${c.id}`,
            userId: u.id,
            source: 'Bridgarr',
          });
        }
        if (mine.length > 5) await notifier.dispatch({ type: 'follow.new', title: `${mine.length - 5} more new titles from ${f.name}`, link: `/person/${personId}`, userId: u.id, source: 'Bridgarr' });
      }
    }
    store.save();
  }

  async function tick() {
    if (running) return;
    running = true;
    try {
      const st = state();
      const first = !st.initialized;
      const events = [];
      const label = (id) => cfg.services[id]?.label || id;

      // --- service up/down (needs 2 failed checks in a row to count as down) ---
      const statuses = await getStatus();
      for (const s of statuses) {
        if (s.up) {
          failCount[s.id] = 0;
          if (st.down.includes(s.id)) {
            st.down = st.down.filter((x) => x !== s.id);
            events.push({ type: 'service.up', title: `${s.label} is back online`, body: s.version ? `Version ${s.version}` : '', level: 'success' });
          }
        } else {
          failCount[s.id] = (failCount[s.id] || 0) + 1;
          if (failCount[s.id] >= 2 && !st.down.includes(s.id)) {
            st.down.push(s.id);
            events.push({ type: 'service.down', title: `${s.label} is unreachable`, body: s.error || 'No response', level: 'failure' });
          }
        }
      }

      // --- health checks ---
      const health = await collectHealth();
      for (const [svc, issues] of Object.entries(health)) {
        const prev = st.health[svc] || {};
        for (const [key, i] of Object.entries(issues))
          if (!prev[key]) events.push({ type: 'health.issue', title: `${label(svc)}: ${i.level === 'error' ? 'error' : 'warning'}`, body: i.message, level: i.level === 'error' ? 'failure' : 'warning', url: i.wikiUrl });
        for (const [key, i] of Object.entries(prev))
          if (!issues[key]) events.push({ type: 'health.resolved', title: `${label(svc)}: resolved`, body: i.message, level: 'success' });
        st.health[svc] = issues;
      }

      // --- disk space ---
      const thresholdBytes = Number(store.data.settings.diskLowGb || 0) * 1024 ** 3;
      if (thresholdBytes > 0) {
        const disks = await collectDisks();
        const low = disks.filter((d) => d.freeSpace < thresholdBytes);
        for (const d of low)
          if (!st.lowDisks.includes(d.path))
            events.push({ type: 'disk.low', title: `Low disk space: ${d.label || d.path}`, body: `${fmtGb(d.freeSpace)} free of ${fmtGb(d.totalSpace)} on ${d.path}`, level: 'warning' });
        if (disks.length) st.lowDisks = low.map((d) => d.path);
      }

      // --- stalled downloads (active from the first run; there is no backlog to skip) ---
      const stallEvents = await checkStalls();

      st.initialized = true;
      store.save();
      for (const e of stallEvents) await notifier.dispatch({ ...e, source: 'Bridgarr monitor' });
      await checkFollows().catch((e) => console.error('[follows]', e.message));
      // First run after install only records a baseline, so you aren't flooded with existing issues.
      if (!first) for (const e of events) await notifier.dispatch({ ...e, source: 'Bridgarr monitor' });
      else if (events.length) console.log(`[monitor] baseline recorded (${events.length} existing conditions not announced)`);
    } catch (e) {
      console.error('[monitor]', e.message);
    } finally {
      running = false;
    }
  }

  function schedule() {
    clearInterval(timer);
    const secs = Math.max(30, Number(store.data.settings.pollSeconds) || 60);
    timer = setInterval(tick, secs * 1000);
    timer.unref?.();
  }

  return {
    start() {
      schedule();
      setTimeout(tick, 3000).unref?.();
    },
    reschedule: schedule,
    tick,
  };
}
