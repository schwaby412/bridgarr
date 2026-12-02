// Loaders that combine Radarr + Sonarr data into one shape.
import { svc, arrPoster, episodeCode } from './api.js';
import { settle } from './components/ui.jsx';

const iso = (d) => d.toISOString();

export async function loadCalendar(start, end, has) {
  const jobs = {};
  if (has('radarr')) jobs.Radarr = svc('radarr', '/calendar', { query: { start: iso(start), end: iso(end), unmonitored: 'false' } });
  if (has('sonarr'))
    jobs.Sonarr = svc('sonarr', '/calendar', {
      query: { start: iso(start), end: iso(end), unmonitored: 'false', includeSeries: 'true' },
    });
  if (has('lidarr')) jobs.Lidarr = svc('lidarr', '/calendar', { query: { start: iso(start), end: iso(end), unmonitored: 'false', includeArtist: 'true' } });
  const { data, errors } = await settle(jobs);
  const events = [];
  for (const a of data.Lidarr || []) {
    const d = new Date(a.releaseDate);
    if (!(d >= start && d <= end)) continue;
    events.push({
      key: `a${a.id}`,
      date: d,
      kind: 'album',
      title: a.artist?.artistName || 'Unknown artist',
      subtitle: `${a.title}${a.albumType ? ` · ${a.albumType}` : ''}`,
      hasFile: (a.statistics?.trackFileCount || 0) > 0 && a.statistics?.trackFileCount >= a.statistics?.trackCount,
      poster: a.images?.find((i) => i.coverType === 'cover')?.remoteUrl || arrPoster(a.artist),
      allDay: true,
    });
  }
  for (const m of data.Radarr || []) {
    for (const [field, label] of [
      ['inCinemas', 'In cinemas'],
      ['digitalRelease', 'Digital'],
      ['physicalRelease', 'Physical'],
    ]) {
      const d = m[field] && new Date(m[field]);
      if (d && d >= start && d <= end)
        events.push({
          key: `m${m.id}${field}`,
          date: d,
          kind: 'movie',
          title: m.title,
          subtitle: `${label} release`,
          hasFile: m.hasFile,
          poster: arrPoster(m),
          allDay: true,
        });
    }
  }
  for (const e of data.Sonarr || []) {
    const d = new Date(e.airDateUtc || e.airDate);
    events.push({
      key: `e${e.id}`,
      date: d,
      kind: 'episode',
      title: e.series?.title || 'Unknown series',
      subtitle: `${episodeCode(e)}${e.title ? ` · ${e.title}` : ''}`,
      hasFile: e.hasFile,
      poster: arrPoster(e.series),
      allDay: false,
    });
  }
  events.sort((a, b) => a.date - b.date);
  return { events, errors };
}

export async function loadQueue(has) {
  const jobs = {};
  if (has('radarr')) jobs.Radarr = svc('radarr', '/queue', { query: { page: 1, pageSize: 200, includeMovie: 'true' } });
  if (has('sonarr'))
    jobs.Sonarr = svc('sonarr', '/queue', {
      query: { page: 1, pageSize: 200, includeSeries: 'true', includeEpisode: 'true' },
    });
  if (has('lidarr')) jobs.Lidarr = svc('lidarr', '/queue', { query: { page: 1, pageSize: 200, includeArtist: 'true', includeAlbum: 'true' } });
  const { data, errors } = await settle(jobs);
  const items = [];
  for (const [source, service] of [
    ['Radarr', 'radarr'],
    ['Sonarr', 'sonarr'],
    ['Lidarr', 'lidarr'],
  ]) {
    for (const q of data[source]?.records || []) {
      const title =
        service === 'radarr'
          ? q.movie?.title || q.title
          : service === 'lidarr'
            ? [q.artist?.artistName, q.album?.title].filter(Boolean).join(' – ') || q.title
            : q.series
              ? `${q.series.title} ${episodeCode(q.episode)}`
              : q.title;
      const warnings = (q.statusMessages || []).flatMap((s) => s.messages || []);
      if (q.errorMessage) warnings.unshift(q.errorMessage);
      items.push({
        key: `${service}-${q.id}`,
        id: q.id,
        service,
        source,
        title,
        release: q.title,
        status: q.status,
        state: q.trackedDownloadState,
        health: q.trackedDownloadStatus,
        quality: q.quality?.quality?.name,
        size: q.size,
        sizeleft: q.sizeleft,
        progress: q.size ? ((q.size - q.sizeleft) / q.size) * 100 : 0,
        timeleft: q.timeleft,
        eta: q.estimatedCompletionTime,
        client: q.downloadClient,
        indexer: q.indexer,
        protocol: q.protocol,
        warnings,
      });
    }
  }
  return { items, errors };
}

export const MEDIA_STATUS = {
  1: ['Unknown', 'neutral'],
  2: ['Pending', 'warn'],
  3: ['Processing', 'info'],
  4: ['Partially available', 'info'],
  5: ['Available', 'ok'],
  6: ['Deleted', 'neutral'],
};

export const REQUEST_STATUS = {
  1: ['Pending approval', 'warn'],
  2: ['Approved', 'info'],
  3: ['Declined', 'err'],
  4: ['Failed', 'err'],
  5: ['Completed', 'ok'],
};
