// Fake Overseerr/Radarr/Sonarr/Prowlarr/Bazarr APIs for testing Bridgarr.
import http from 'node:http';

const log = [];
const ctl = { radarrDown: false, extraHealth: false };
const now = Date.now();
const day = 86400000;
const iso = (offsetDays, h = 20) => new Date(Math.floor(now / day) * day + offsetDays * day + h * 3600000).toISOString();
const COLORS = ['#3b5b92', '#7a3b92', '#2f7a5c', '#925c3b', '#92413b', '#3b8692', '#5c6f2f'];
const poster = (port, title) => `http://localhost:${port}/poster/${encodeURIComponent(title)}.svg`;

function svgPoster(title) {
  const c = COLORS[[...title].reduce((a, ch) => a + ch.charCodeAt(0), 0) % COLORS.length];
  const words = title.split(' ');
  const lines = [];
  let cur = '';
  for (const w of words) {
    if ((cur + ' ' + w).trim().length > 12) { lines.push(cur.trim()); cur = w; } else cur += ' ' + w;
  }
  lines.push(cur.trim());
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 300"><defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${c}"/><stop offset="1" stop-color="#111"/></linearGradient></defs><rect width="200" height="300" fill="url(#g)"/>${lines
    .map((l, i) => `<text x="100" y="${130 + i * 26}" font-family="sans-serif" font-size="20" font-weight="700" fill="#fff" text-anchor="middle">${l.replace(/&/g, '&amp;')}</text>`)
    .join('')}</svg>`;
}

const qualities = [
  ['SDTV', 1], ['DVD', 2], ['HDTV-720p', 4], ['WEBDL-720p', 5], ['Bluray-720p', 6], ['HDTV-1080p', 9], ['WEBDL-1080p', 3], ['Bluray-1080p', 7], ['WEBDL-2160p', 18], ['Bluray-2160p', 19],
];
const profile = (id, name, allowedNames, cutoffName) => ({
  id, name, upgradeAllowed: true, cutoff: qualities.find((q) => q[0] === cutoffName)[1],
  items: qualities.map(([n, qid]) => ({ quality: { id: qid, name: n }, items: [], allowed: allowedNames.includes(n) })),
  minFormatScore: 0, cutoffFormatScore: 0,
  formatItems: [{ format: 1, name: 'HDR', score: 50 }, { format: 2, name: 'x265', score: 10 }, { format: 3, name: 'BR-DISK', score: -10000 }],
});

// ---------- Radarr ----------
const movieTitles = [
  ['Dune: Part Two', 2024, true], ['Oppenheimer', 2023, true], ['The Wild Robot', 2024, true], ['Past Lives', 2023, false],
  ['Furiosa', 2024, true], ['Civil War', 2024, false], ['Inside Out 2', 2024, true], ['Conclave', 2024, true],
  ['Nosferatu', 2024, false], ['Anora', 2024, true], ['The Brutalist', 2024, false], ['Wicked', 2024, true],
  ['Flow', 2024, true], ['Sinners', 2025, false], ['Mickey 17', 2025, true], ['The Running Man', 2025, false],
];
const movies = movieTitles.map(([title, year, hasFile], i) => ({
  id: i + 1, title, sortTitle: title.toLowerCase(), year, hasFile, monitored: i !== 3, isAvailable: i !== 15,
  tmdbId: 1000 + i, qualityProfileId: 1, sizeOnDisk: hasFile ? (8 + i) * 1.1e9 : 0, path: `/data/movies/${title} (${year})`,
  added: i >= 9 ? iso(-400 - i) : iso(-i * 3), overview: `${title} is a film used as sample data for Bridgarr.`,
  images: [{ coverType: 'poster', remoteUrl: poster(6002, title) }],
  movieFile: hasFile ? { quality: { quality: { name: 'Bluray-1080p' } } } : undefined,
  digitalRelease: i === 15 ? iso(3, 0) : i === 13 ? iso(-1, 0) : undefined,
  inCinemas: i === 15 ? iso(-20, 0) : undefined,
}));
const radarrProfiles = [profile(1, 'HD-1080p', ['HDTV-1080p', 'WEBDL-1080p', 'Bluray-1080p'], 'Bluray-1080p'), profile(2, 'Ultra-HD', ['WEBDL-2160p', 'Bluray-2160p'], 'Bluray-2160p')];
let radarrQueue = [
  { id: 11, movieId: 10, title: 'Anora.2024.1080p.BluRay.x264-GROUP', status: 'downloading', trackedDownloadStatus: 'ok', trackedDownloadState: 'downloading', size: 12e9, sizeleft: 4.1e9, timeleft: '00:12:40', downloadClient: 'qBittorrent', indexer: 'Example Indexer', protocol: 'torrent', quality: { quality: { name: 'Bluray-1080p' } }, statusMessages: [] },
  { id: 12, movieId: 14, title: 'Sinners.2025.2160p.WEB-DL.DDP5.1-GROUP', status: 'downloading', trackedDownloadStatus: 'warning', trackedDownloadState: 'importPending', size: 22e9, sizeleft: 0, timeleft: null, downloadClient: 'SABnzbd', indexer: 'Usenet Example', protocol: 'usenet', quality: { quality: { name: 'WEBDL-2160p' } }, statusMessages: [{ title: 'x', messages: ['Not an upgrade for existing movie file'] }] },
];
let rootFolders = { radarr: [{ id: 1, path: '/data/movies', accessible: true, freeSpace: 1.8e12, unmappedFolders: [] }], sonarr: [{ id: 1, path: '/data/tv', accessible: true, freeSpace: 1.8e12, unmappedFolders: [{ name: 'x' }] }] };
let downloadClients = {
  radarr: [{ id: 1, name: 'qBittorrent', implementationName: 'qBittorrent', protocol: 'torrent', enable: true, priority: 1, fields: [{ name: 'password', value: '********' }] }, { id: 2, name: 'SABnzbd', implementationName: 'SABnzbd', protocol: 'usenet', enable: true, priority: 1, fields: [] }],
  sonarr: [{ id: 1, name: 'qBittorrent', implementationName: 'qBittorrent', protocol: 'torrent', enable: true, priority: 1, fields: [] }],
  prowlarr: [],
};

// ---------- Sonarr ----------
const seriesTitles = [['Severance', 2022, 19, 19], ['The Bear', 2022, 38, 28], ['Slow Horses', 2022, 30, 30], ['Shogun', 2024, 10, 10], ['Andor', 2022, 24, 12], ['The Last of Us', 2023, 16, 9], ['Fallout', 2024, 8, 0], ['Silo', 2023, 20, 20], ['Reacher', 2022, 24, 24]];
const series = seriesTitles.map(([title, year, eps, files], i) => ({
  id: i + 1, tvdbId: 7000 + i, tmdbId: 8000 + i, title, sortTitle: title.toLowerCase(), year, monitored: i !== 8, titleSlug: title.toLowerCase().replace(/\W+/g, '-'),
  qualityProfileId: 1, network: ['Apple TV+', 'FX', 'Apple TV+', 'FX', 'Disney+', 'HBO', 'Prime Video', 'Apple TV+', 'Prime Video'][i], status: i % 3 ? 'continuing' : 'ended',
  path: `/data/tv/${title}`, added: iso(-i * 5), overview: `${title} is a series used as sample data.`,
  statistics: { episodeCount: eps, episodeFileCount: files, percentOfEpisodes: (files / eps) * 100, sizeOnDisk: files * 2.2e9 },
  images: [{ coverType: 'poster', remoteUrl: poster(6003, title) }],
}));
const episodes = [
  { id: 101, seriesId: 2, seasonNumber: 4, episodeNumber: 3, title: 'Doors', airDateUtc: iso(-1, 2), hasFile: false },
  { id: 102, seriesId: 5, seasonNumber: 2, episodeNumber: 4, title: 'Sagrona Teema', airDateUtc: iso(0, 1), hasFile: true },
  { id: 103, seriesId: 6, seasonNumber: 2, episodeNumber: 2, title: 'Through the Valley', airDateUtc: iso(2, 1), hasFile: false },
  { id: 104, seriesId: 7, seasonNumber: 2, episodeNumber: 1, title: 'The Innovator', airDateUtc: iso(4, 3), hasFile: false },
  { id: 105, seriesId: 2, seasonNumber: 4, episodeNumber: 4, title: 'Worms', airDateUtc: iso(6, 2), hasFile: false },
  { id: 106, seriesId: 6, seasonNumber: 2, episodeNumber: 3, title: 'The Path', airDateUtc: iso(9, 1), hasFile: false },
].map((e) => ({ ...e, series: series.find((s) => s.id === e.seriesId) }));
let sonarrQueue = [
  { id: 21, title: 'The.Bear.S04E03.1080p.WEB.h264-GROUP', status: 'downloading', trackedDownloadStatus: 'ok', trackedDownloadState: 'downloading', size: 2.4e9, sizeleft: 0.6e9, timeleft: '00:03:10', downloadClient: 'qBittorrent', indexer: 'Example Indexer', protocol: 'torrent', quality: { quality: { name: 'WEBDL-1080p' } }, series: series[1], episode: episodes[0], statusMessages: [] },
];
const sonarrProfiles = [profile(1, 'HD-1080p', ['HDTV-1080p', 'WEBDL-1080p', 'Bluray-1080p'], 'WEBDL-1080p'), profile(2, 'Any', qualities.map((q) => q[0]), 'Bluray-1080p')];

// ---------- Prowlarr ----------
let indexers = [
  { id: 1, name: 'Example Indexer', protocol: 'torrent', privacy: 'private', enable: true, priority: 25 },
  { id: 2, name: 'Usenet Example', protocol: 'usenet', privacy: 'private', enable: true, priority: 10 },
  { id: 3, name: 'Public Tracker A', protocol: 'torrent', privacy: 'public', enable: false, priority: 40 },
  { id: 4, name: 'Flaky Indexer', protocol: 'torrent', privacy: 'semiPrivate', enable: true, priority: 30 },
];

// ---------- Overseerr ----------
const ovMedia = [
  { id: 693134, mediaType: 'movie', title: 'Dune: Part Two', releaseDate: '2024-02-27', mediaInfo: { status: 5 } },
  { id: 945961, mediaType: 'movie', title: 'Alien: Romulus', releaseDate: '2024-08-13' },
  { id: 1184918, mediaType: 'movie', title: 'The Wild Robot', releaseDate: '2024-09-12', mediaInfo: { status: 5 } },
  { id: 76479, mediaType: 'tv', name: 'The Boys', firstAirDate: '2019-07-25', mediaInfo: { status: 4, seasons: [{ seasonNumber: 1, status: 5 }, { seasonNumber: 2, status: 5 }] } },
  { id: 95396, mediaType: 'tv', name: 'Severance', firstAirDate: '2022-02-17', mediaInfo: { status: 5 } },
  { id: 1022789, mediaType: 'movie', title: 'Inside Out 2', releaseDate: '2024-06-11', mediaInfo: { status: 3 } },
  { id: 94997, mediaType: 'tv', name: 'House of the Dragon', firstAirDate: '2022-08-21' },
  { id: 558449, mediaType: 'movie', title: 'Gladiator II', releaseDate: '2024-11-05', mediaInfo: { status: 2 } },
  { id: 1, mediaType: 'person', name: 'Some Actor' },
];
let ovRequests = [
  { id: 1, status: 1, type: 'movie', media: { tmdbId: 945961, mediaType: 'movie', status: 2 }, requestedBy: { id: 2, displayName: 'jamie' }, createdAt: iso(-0.2) },
  { id: 2, status: 2, type: 'tv', media: { tmdbId: 76479, mediaType: 'tv', status: 3 }, seasons: [{ seasonNumber: 3 }, { seasonNumber: 4 }], requestedBy: { id: 1, displayName: 'steve' }, createdAt: iso(-2) },
  { id: 3, status: 2, type: 'movie', media: { tmdbId: 1184918, mediaType: 'movie', status: 5, ratingKey: '9002' }, requestedBy: { displayName: 'alex' }, createdAt: iso(-6) },
  { id: 4, status: 3, type: 'movie', media: { tmdbId: 558449, mediaType: 'movie', status: 1 }, requestedBy: { displayName: 'jamie' }, createdAt: iso(-9) },
];
const ovUsers = [{ id: 1, plexId: 111, plexUsername: 'steve', email: 'steve@example.com' }, { id: 2, plexId: 222, plexUsername: 'jamie', email: 'j@example.com' }];

// ---------- server factory ----------
const EXTRA = {};
function serve(port, name, base, key, keyHeader, routes) {
  http
    .createServer(async (req, res) => {
      const url = new URL(req.url, 'http://x');
      const send = (status, body) => {
        res.writeHead(status, { 'Content-Type': 'application/json' });
        res.end(body === undefined ? '' : JSON.stringify(body));
      };
      if (url.pathname.startsWith('/poster/')) {
        res.writeHead(200, { 'Content-Type': 'image/svg+xml' });
        return res.end(svgPoster(decodeURIComponent(url.pathname.slice(8, -4))));
      }
      if (req.headers[keyHeader.toLowerCase()] !== key) return send(401, { error: 'Unauthorized' });
      if (url.pathname.startsWith('/backup/')) { res.writeHead(200, { 'Content-Type': 'application/zip' }); return res.end(Buffer.from(`PK-fake-${name}-backup`)); }
      if (name === 'radarr' && ctl.radarrDown) return send(503, { error: 'down' });
      let body = '';
      for await (const c of req) body += c;
      const json = body ? JSON.parse(body) : undefined;
      const p = url.pathname.slice(base.length);
      log.push(`${name} ${req.method} ${p}${url.search}${json ? ' ' + JSON.stringify(json).slice(0, 160) : ''}`);
      for (const [m, re, fn] of [...(EXTRA[name] || []), ...routes]) {
        const match = req.method === m && p.match(re);
        if (match) return send(...fn({ match, q: url.searchParams, body: json, headers: req.headers }));
      }
      send(404, { message: `mock: no route ${req.method} ${p}` });
    })
    .listen(port, () => console.log(`${name} mock on :${port}`));
}

const arrCommon = (svcName, items, itemPath, profiles, queueRef, version) => [
  ['GET', /^\/system\/status$/, () => [200, { version }]],
  ['GET', new RegExp(`^/${itemPath}$`), () => [200, items]],
  ['GET', new RegExp(`^/${itemPath}/(\\d+)$`), ({ match }) => [200, items.find((x) => x.id === Number(match[1]))]],
  ['PUT', new RegExp(`^/${itemPath}/editor$`), ({ body }) => {
    const ids = body.movieIds || body.seriesIds;
    for (const x of items) if (ids.includes(x.id)) {
      if ('monitored' in body) x.monitored = body.monitored;
      if ('qualityProfileId' in body) x.qualityProfileId = body.qualityProfileId;
    }
    return [202, items.filter((x) => ids.includes(x.id))];
  }],
  ['GET', /^\/qualityprofile$/, () => [200, profiles]],
  ['PUT', /^\/qualityprofile\/(\d+)$/, ({ match, body }) => {
    const i = profiles.findIndex((p) => p.id === Number(match[1]));
    if (!body.items.filter((x) => x.allowed).some((x) => (x.quality?.id ?? x.id) === body.cutoff)) return [400, [{ errorMessage: 'Cutoff must be an allowed quality' }]];
    profiles[i] = body;
    return [202, body];
  }],
  ['GET', /^\/queue$/, () => [200, { page: 1, totalRecords: queueRef().length, records: queueRef() }]],
  ['DELETE', /^\/queue\/(\d+)$/, ({ match }) => {
    if (svcName === 'radarr') radarrQueue = radarrQueue.filter((x) => x.id !== Number(match[1]));
    else sonarrQueue = sonarrQueue.filter((x) => x.id !== Number(match[1]));
    return [200, {}];
  }],
  ['GET', /^\/diskspace$/, () => [200, [{ path: '/data', label: 'media', freeSpace: 1.8e12, totalSpace: 12e12 }, { path: '/config', label: 'config', freeSpace: 9e9, totalSpace: 120e9 }]]],
  ['POST', /^\/command$/, ({ body }) => [201, { id: 99, name: body.name, status: 'queued' }]],
  ['GET', /^\/downloadclient$/, () => [200, downloadClients[svcName]]],
  ['PUT', /^\/downloadclient\/(\d+)$/, ({ match, body }) => {
    const list = downloadClients[svcName];
    const i = list.findIndex((x) => x.id === Number(match[1]));
    list[i] = body;
    return [202, body];
  }],
  ['POST', /^\/downloadclient\/test$/, ({ body }) => (body.name === 'SABnzbd' ? [400, [{ errorMessage: 'Unable to connect to SABnzbd: connection refused' }]] : [200, {}])],
  ['GET', /^\/rootfolder$/, () => [200, rootFolders[svcName]]],
  ['POST', /^\/rootfolder$/, ({ body }) => {
    const f = { id: Date.now() % 100000, path: body.path, accessible: true, freeSpace: 1e12, unmappedFolders: [] };
    rootFolders[svcName].push(f);
    return [201, f];
  }],
  ['DELETE', /^\/rootfolder\/(\d+)$/, ({ match }) => {
    rootFolders[svcName] = rootFolders[svcName].filter((f) => f.id !== Number(match[1]));
    return [200, {}];
  }],
];

serve(6002, 'radarr', '/api/v3', 'RADARRKEY', 'X-Api-Key', [
  ...arrCommon('radarr', movies, 'movie', radarrProfiles, () => radarrQueue.map((q) => ({ ...q, movie: movies.find((m) => m.id === q.movieId) })), '5.14.0.9383'),
  ['GET', /^\/calendar$/, ({ q }) => {
    const s = new Date(q.get('start')), e = new Date(q.get('end'));
    return [200, movies.filter((m) => ['inCinemas', 'digitalRelease', 'physicalRelease'].some((f) => m[f] && new Date(m[f]) >= s && new Date(m[f]) <= e))];
  }],
  ['GET', /^\/health$/, () => [200, [{ source: 'IndexerStatusCheck', type: 'warning', message: 'Indexers unavailable due to failures: Flaky Indexer', wikiUrl: 'https://wiki.servarr.com/radarr/system#indexers-are-unavailable-due-to-failures' }]]],
  ['GET', /^\/history$/, () => [200, { records: [
    { id: 1, eventType: 'downloadFolderImported', sourceTitle: 'Conclave.2024.1080p.BluRay.x264-GROUP', date: iso(-0.1), quality: { quality: { name: 'Bluray-1080p' } }, movie: movies[7] },
    { id: 2, eventType: 'grabbed', sourceTitle: 'Anora.2024.1080p.BluRay.x264-GROUP', date: iso(-0.3), quality: { quality: { name: 'Bluray-1080p' } }, movie: movies[9] },
    { id: 3, eventType: 'downloadFailed', sourceTitle: 'Nosferatu.2024.2160p.WEB-DL-BAD', date: iso(-1), quality: { quality: { name: 'WEBDL-2160p' } }, movie: movies[8] },
  ] }]],
]);

serve(6003, 'sonarr', '/api/v3', 'SONARRKEY', 'X-Api-Key', [
  ...arrCommon('sonarr', series, 'series', sonarrProfiles, () => sonarrQueue, '4.0.11.2680'),
  ['GET', /^\/calendar$/, ({ q }) => {
    const s = new Date(q.get('start')), e = new Date(q.get('end'));
    return [200, episodes.filter((x) => new Date(x.airDateUtc) >= s && new Date(x.airDateUtc) <= e)];
  }],
  ['GET', /^\/health$/, () => [200, [...(ctl.extraHealth ? [{ source: 'RootFolderCheck', type: 'error', message: 'Missing root folder: /data/tv2' }] : []), { source: 'DownloadClientCheck', type: 'error', message: 'Unable to communicate with SABnzbd. Connection refused', wikiUrl: 'https://wiki.servarr.com/sonarr/system' }, { source: 'UpdateCheck', type: 'notice', message: 'New update is available' }]]],
  ['GET', /^\/history$/, () => [200, { records: [{ id: 1, eventType: 'downloadFolderImported', sourceTitle: 'Andor.S02E04.1080p.WEB.h264-GROUP', date: iso(-0.05), quality: { quality: { name: 'WEBDL-1080p' } }, series: series[4], episode: episodes[1] }] }]],
]);

serve(6004, 'prowlarr', '/api/v1', 'PROWLARRKEY', 'X-Api-Key', [
  ['GET', /^\/system\/status$/, () => [200, { version: '1.28.2.4885' }]],
  ['GET', /^\/health$/, () => [200, [{ source: 'IndexerStatusCheck', type: 'warning', message: 'Indexers unavailable due to failures for more than 6 hours: Flaky Indexer' }]]],
  ['GET', /^\/indexer$/, () => [200, indexers]],
  ['PUT', /^\/indexer\/(\d+)$/, ({ match, body }) => {
    const i = indexers.findIndex((x) => x.id === Number(match[1]));
    indexers[i] = body;
    return [202, body];
  }],
  ['GET', /^\/indexerstatus$/, () => [200, [{ indexerId: 4, disabledTill: iso(0.1), mostRecentFailure: iso(-0.2) }]]],
  ['POST', /^\/indexer\/test$/, ({ body }) => (body.id === 4 ? [400, [{ errorMessage: 'Unable to connect to indexer: 503 Service Unavailable' }]] : [200, {}])],
  ['POST', /^\/indexer\/testall$/, () => [200, indexers.map((x) => ({ id: x.id, isValid: x.id !== 4, validationFailures: [] }))]],
  ['GET', /^\/applications$/, () => [200, [{ id: 1, name: 'Radarr', implementationName: 'Radarr', syncLevel: 'fullSync' }, { id: 2, name: 'Sonarr', implementationName: 'Sonarr', syncLevel: 'fullSync' }]]],
  ['POST', /^\/command$/, ({ body }) => [201, { id: 5, name: body.name }]],
  ['GET', /^\/downloadclient$/, () => [200, []]],
]);

serve(6005, 'bazarr', '/api', 'BAZARRKEY', 'X-API-KEY', [
  ['GET', /^\/system\/status$/, () => [200, { data: { bazarr_version: '1.5.1' } }]],
  ['GET', /^\/system\/releases$/, () => [200, { data: [
    { name: 'v1.5.3-beta.2', date: '2026-11-28', prerelease: true, current: false, body: ['Beta'] },
    { name: 'v1.5.2', date: '2026-11-20', prerelease: false, current: false, body: ['Fixed subtitle sync'] },
    { name: 'v1.5.1', date: '2026-10-02', prerelease: false, current: true, body: [] },
  ] }]],
  ['GET', /^\/system\/health$/, () => [200, { data: [{ object: 'Opensubtitles.com', issue: 'Throttled until tomorrow (download limit reached)' }] }]],
  ['GET', /^\/badges$/, () => [200, { movies: 4, episodes: 23, providers: 1, status: 0 }]],
  ['GET', /^\/providers$/, () => [200, { data: [{ name: 'opensubtitlescom', status: 'DownloadLimitExceeded', retry: 'in 14 hours' }, { name: 'podnapisi', status: 'Good', retry: '-' }] }]],
  ['GET', /^\/movies\/wanted$/, () => [200, { total: 4, data: [{ radarrId: 4, title: 'Past Lives', missing_subtitles: [{ name: 'English', code2: 'en' }] }, { radarrId: 7, title: 'Inside Out 2', missing_subtitles: [{ name: 'Spanish', code2: 'es' }] }] }]],
  ['GET', /^\/episodes\/wanted$/, () => [200, { total: 23, data: [{ sonarrEpisodeId: 102, seriesTitle: 'Andor', episode_number: '2x04', missing_subtitles: [{ name: 'English', code2: 'en' }] }] }]],
  ['GET', /^\/movies$/, () => [200, { data: [{ radarrId: 1, subtitles: [{ name: 'English', code2: 'en' }], missing_subtitles: [{ name: 'Spanish', code2: 'es' }] }] }]],
  ['GET', /^\/episodes$/, () => [200, { data: [{ missing_subtitles: [] }, { missing_subtitles: [{ name: 'English' }] }] }]],
  ['PATCH', /^\/(movies|series)$/, () => [204]],
  ['POST', /^\/system\/tasks$/, () => [204]],
  ['GET', /^\/system\/languages$/, () => [200, [{ code2: 'en', name: 'English', enabled: true }, { code2: 'es', name: 'Spanish', enabled: true }, { code2: 'fr', name: 'French', enabled: false }]]],
  ['GET', /^\/system\/languages\/profiles$/, () => [200, [{ profileId: 1, name: 'English + Spanish', items: [{ language: 'en', hi: 'False', forced: 'False' }, { language: 'es', hi: 'False', forced: 'False' }] }]]],
]);

serve(6001, 'overseerr', '/api/v1', 'OVERSEERRKEY', 'X-Api-Key', [
  ['GET', /^\/status$/, () => [200, { version: '1.33.2' }]],
  ['GET', /^\/search$/, ({ q }) => [200, { page: 1, results: ovMedia.filter((m) => (m.title || m.name).toLowerCase().includes(q.get('query').toLowerCase())) }]],
  ['GET', /^\/discover\/trending$/, () => [200, { page: 1, results: ovMedia }]],
  ['GET', /^\/(movie|tv)\/(\d+)$/, ({ match }) => {
    const m = ovMedia.find((x) => x.id === Number(match[2]));
    if (!m) return [404, { message: 'not found' }];
    return [200, { ...m, seasons: m.mediaType === 'tv' ? [0, 1, 2, 3, 4].map((n) => ({ seasonNumber: n, name: n ? `Season ${n}` : 'Specials', episodeCount: 8 })) : undefined }];
  }],
  ['GET', /^\/request\/count$/, () => [200, { total: ovRequests.length, pending: ovRequests.filter((r) => r.status === 1).length, approved: 2 }]],
  ['GET', /^\/request$/, ({ q }) => {
    const f = q.get('filter');
    let list = ovRequests;
    if (f === 'pending') list = list.filter((r) => r.status === 1);
    if (f === 'approved') list = list.filter((r) => r.status === 2);
    if (f === 'available') list = list.filter((r) => r.media.status === 5);
    if (q.get('requestedBy')) list = list.filter((r) => r.requestedBy.displayName === ovUsers.find((u) => u.id === Number(q.get('requestedBy')))?.plexUsername);
    return [200, { pageInfo: { results: list.length }, results: list }];
  }],
  ['POST', /^\/request$/, ({ body }) => {
    const u = body.userId ? ovUsers.find((x) => x.id === body.userId) : null;
    const r = { id: Math.max(0, ...ovRequests.map((x) => x.id)) + 1, status: 1, type: body.mediaType, is4k: !!body.is4k, serverId: body.serverId, profileId: body.profileId, rootFolder: body.rootFolder, languageProfileId: body.languageProfileId, media: { tmdbId: body.mediaId, mediaType: body.mediaType, status: 2 }, seasons: (body.seasons || []).map((n) => ({ seasonNumber: n })), requestedBy: u ? { id: u.id, displayName: u.plexUsername } : { displayName: 'admin' }, createdAt: new Date().toISOString() };
    ovRequests.unshift(r);
    const m = ovMedia.find((x) => x.id === body.mediaId);
    if (m) m.mediaInfo = { ...(m.mediaInfo || {}), status: 2 };
    return [201, r];
  }],
  ['POST', /^\/request\/(\d+)\/(approve|decline)$/, ({ match }) => {
    const r = ovRequests.find((x) => x.id === Number(match[1]));
    r.status = match[2] === 'approve' ? 2 : 3;
    return [200, r];
  }],
  ['DELETE', /^\/request\/(\d+)$/, ({ match }) => {
    ovRequests = ovRequests.filter((x) => x.id !== Number(match[1]));
    return [204];
  }],
  ['GET', /^\/user$/, ({ q }) => {
    // seerExtra: people who are in Overseerr but not (yet) in Bridgarr, for the pre-approve sync
    const all = [...ovUsers, ...(ctl.seerExtra ? [{ id: 5, plexId: 555, plexUsername: 'stranger', email: 's@example.com', userType: 1 }, { id: 6, plexId: null, username: 'localuser', email: 'local@example.com', userType: 2 }, { id: 7, plexId: 333, plexUsername: 'newbie', email: 'n@example.com', userType: 1 }] : [])];
    const take = Number(q?.get('take')) || 20; const skip = Number(q?.get('skip')) || 0;
    return [200, { pageInfo: { results: all.length, page: Math.floor(skip / take) + 1, pages: Math.ceil(all.length / take) }, results: all.slice(skip, skip + take) }];
  }],
  ['GET', /^\/media$/, ({ q }) => {
    const all = [
      ...movies.filter((m) => m.hasFile).map((m, i) => ({ id: 500 + i, mediaType: 'movie', tmdbId: m.tmdbId, ratingKey: String(5000 + m.id) })),
      ...series.map((x) => ({ id: 600 + x.id, mediaType: 'tv', tmdbId: x.tmdbId, tvdbId: x.tvdbId, ratingKey: String(6000 + x.id) })),
      { id: 700, mediaType: 'movie', tmdbId: 693134, ratingKey: '9001' },
      { id: 701, mediaType: 'tv', tmdbId: 95396, tvdbId: 95396, ratingKey: '9100' },
      { id: 702, mediaType: 'movie', tmdbId: 1184918, ratingKey: '9002' },
    ];
    const skip = Number(q.get('skip') || 0), take = Number(q.get('take') || 20);
    return [200, { pageInfo: { results: all.length }, results: all.slice(skip, skip + take) }];
  }],
]);

// Debug endpoint to read the call log
http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  if (u.pathname === '/ctl') { for (const [k, v] of u.searchParams) ctl[k] = v === '1'; return res.end(JSON.stringify(ctl)); }
  res.end(log.join('\n'));
}).listen(6099);

// Fake notification targets: records every POST it receives.
const received = [];
http.createServer(async (req, res) => {
  if (req.method === 'GET') { res.setHeader('Content-Type', 'application/json'); return res.end(JSON.stringify(received)); }
  if (req.method === 'DELETE') { received.length = 0; return res.end('[]'); }
  let body = ''; for await (const c of req) body += c;
  received.push({ path: req.url, headers: { auth: req.headers.authorization, gotify: req.headers['x-gotify-key'] }, body: (() => { try { return JSON.parse(body); } catch { return body; } })() });
  if (req.url.startsWith('/fail')) { res.writeHead(500); return res.end('boom'); }
  res.end('{}');
}).listen(6010);

// ======================= extra endpoints for the new features =======================
const MCERTS = ['PG-13', 'R', 'PG', 'PG-13', 'R', 'R', 'PG', 'PG', 'R', 'R', 'R', 'PG', 'PG', 'R', 'R', null];
movies.forEach((m, i) => { m.certification = MCERTS[i] || undefined; m.rootFolderPath = '/data/movies'; m.studio = 'Sample Studio'; });
movies[0].tmdbId = 693134; movies[2].tmdbId = 1184918; movies[6].tmdbId = 1022789;
const SCERTS = ['TV-MA', 'TV-MA', 'TV-MA', 'TV-MA', 'TV-14', 'TV-MA', 'TV-MA', 'TV-14', 'TV-MA'];
series.forEach((s, i) => { s.certification = SCERTS[i]; s.tvdbId = 5000 + i; s.rootFolderPath = '/data/tv'; s.seasons = [1, 2, 3].map((n) => ({ seasonNumber: n, monitored: true })); });
series[4].tvdbId = 95396; // Severance-ish link for title page tests

const releases = (prefix) => [
  { guid: `${prefix}-1`, indexerId: 1, title: `${prefix}.2160p.UHD.BluRay.REMUX.HDR-GROUP`, indexer: 'Example Indexer', protocol: 'torrent', size: 58e9, ageHours: 300, seeders: 41, leechers: 3, quality: { quality: { name: 'Remux-2160p' } }, customFormatScore: 60, customFormats: [{ name: 'HDR' }], languages: [{ name: 'English' }], rejected: true, rejections: ['Quality profile does not allow Remux-2160p'] },
  { guid: `${prefix}-2`, indexerId: 2, title: `${prefix}.1080p.BluRay.x264-GOOD`, indexer: 'Usenet Example', protocol: 'usenet', size: 12e9, ageHours: 900, quality: { quality: { name: 'Bluray-1080p' } }, customFormatScore: 10, customFormats: [{ name: 'x264' }], languages: [{ name: 'English' }], rejected: false, rejections: [] },
  { guid: `${prefix}-3`, indexerId: 1, title: `${prefix}.1080p.WEB-DL.DDP5.1-OKAY`, indexer: 'Example Indexer', protocol: 'torrent', size: 7e9, ageHours: 40, seeders: 120, leechers: 10, quality: { quality: { name: 'WEBDL-1080p' } }, customFormatScore: 0, languages: [{ name: 'English' }], rejected: false, rejections: [] },
  { guid: `${prefix}-4`, indexerId: 4, title: `${prefix}.1080p.CAM-BAD`, indexer: 'Flaky Indexer', protocol: 'torrent', size: 2e9, ageHours: 5, seeders: 2, leechers: 50, quality: { quality: { name: 'CAM' } }, customFormatScore: -10000, customFormats: [{ name: 'BR-DISK' }], rejected: true, rejections: [{ reason: 'Custom format score -10000 is below minimum 0' }, { reason: 'Not enough seeders: 2. Minimum seeders: 5' }] },
];
const grabs = [];
const arrExtras = (svcName, version) => [
  ['GET', /^\/release$/, ({ q }) => [200, releases(svcName === 'radarr' ? movies.find((m) => m.id === Number(q.get('movieId')))?.title.replace(/\W+/g, '.') : `${series.find((x) => x.id === Number(q.get('seriesId')))?.title.replace(/\W+/g, '.')}.S0${q.get('seasonNumber')}`)]],
  ['POST', /^\/release$/, ({ body }) => (grabs.push({ svcName, ...body }), body.guid.endsWith('-4') ? [400, [{ errorMessage: 'Release rejected: not enough seeders' }]] : [200, { guid: body.guid }])],
  ['GET', /^\/rename$/, ({ q }) => [200, q.get('movieId') ? [{ movieFileId: 77, existingPath: 'Conclave.2024.1080p.mkv', newPath: 'Conclave (2024) {tmdb-974576} [Bluray-1080p].mkv' }] : [{ episodeFileId: 5, seasonNumber: 1, episodeNumbers: [1], existingPath: 'Season 1/sev.s01e01.mkv', newPath: 'Season 1/Severance - S01E01 - Good News About Hell [WEBDL-1080p].mkv' }]]],
  ['GET', /^\/command$/, () => [200, [{ id: 1, commandName: 'RSS Sync', status: 'started', started: iso(-0.001) }, { id: 2, commandName: 'Refresh Monitored Downloads', status: 'completed', started: iso(-0.01) }]]],
  ['GET', /^\/command\/(\d+)$/, ({ match }) => [200, { id: Number(match[1]), status: 'completed' }]],
  ['GET', /^\/system\/task$/, () => [200, [{ name: 'RSS Sync', nextExecution: iso(0.01), lastExecution: iso(-0.01) }, { name: 'Backup', nextExecution: iso(5), lastExecution: iso(-2) }]]],
  ['GET', /^\/update$/, () => [200, svcName === 'sonarr' ? [{ version: '4.0.12.2800', installed: false, installable: true }, { version: version, installed: true }] : [{ version, installed: true, installable: false }]]],
  ['GET', /^\/system\/backup$/, () => [200, [{ id: 1, name: `${svcName}_backup_manual.zip`, path: `/backup/manual/${svcName}_backup_manual.zip`, type: 'manual', time: iso(0) }]]],
];
EXTRA.radarr = [
  ['GET', /^\/movie$/, ({ q }) => [200, q.get('tmdbId') ? movies.filter((m) => m.tmdbId === Number(q.get('tmdbId'))) : movies]],
  ['DELETE', /^\/movie\/editor$/, ({ body }) => { for (const id of body.movieIds) { const i = movies.findIndex((m) => m.id === id); if (i >= 0) movies.splice(i, 1); } return [200, {}]; }],
  ...arrExtras('radarr', '5.14.0.9383'),
];
EXTRA.sonarr = [
  ['GET', /^\/series$/, ({ q }) => [200, q.get('tvdbId') ? series.filter((x) => x.tvdbId === Number(q.get('tvdbId'))) : series]],
  ['DELETE', /^\/series\/editor$/, ({ body }) => { for (const id of body.seriesIds) { const i = series.findIndex((m) => m.id === id); if (i >= 0) series.splice(i, 1); } return [200, {}]; }],
  ...arrExtras('sonarr', '4.0.11.2680'),
];
EXTRA.prowlarr = arrExtras('prowlarr', '1.28.2.4885').filter(([, re]) => !/release|rename/.test(String(re)));

// ---------- Overseerr ----------
const tmdbDetail = {
  693134: { title: 'Dune: Part Two', releaseDate: '2024-02-27', cert: 'PG-13', collection: { id: 726871, name: 'Dune Collection' }, director: { id: 137427, name: 'Denis Villeneuve' } },
  945961: { title: 'Alien: Romulus', releaseDate: '2024-08-13', cert: 'R', director: { id: 2, name: 'Fede Álvarez' } },
  1184918: { title: 'The Wild Robot', releaseDate: '2024-09-12', cert: 'PG', director: { id: 3, name: 'Chris Sanders' } },
  1022789: { title: 'Inside Out 2', releaseDate: '2024-06-11', cert: 'PG', director: { id: 4, name: 'Kelsey Mann' } },
  558449: { title: 'Gladiator II', releaseDate: '2024-11-05', cert: 'R', director: { id: 5, name: 'Ridley Scott' } },
  438631: { title: 'Dune', releaseDate: '2021-09-15', cert: 'PG-13', collection: { id: 726871, name: 'Dune Collection' }, director: { id: 137427, name: 'Denis Villeneuve' } },
  1170608: { title: 'Dune: Part Three', releaseDate: '2026-12-16', cert: null, collection: { id: 726871, name: 'Dune Collection' }, director: { id: 137427, name: 'Denis Villeneuve' } },
};
const tvDetail = {
  76479: { name: 'The Boys', cert: 'TV-MA', tvdbId: 355567 },
  95396: { name: 'Severance', cert: 'TV-MA', tvdbId: 95396 },
  94997: { name: 'House of the Dragon', cert: 'TV-MA', tvdbId: 371572 },
};
// Plex rating keys Overseerr knows about (used to match Tautulli history to titles)
const RK = { 'movie:693134': '9001', 'tv:95396': '9100', 'movie:1184918': '9002' };
const mediaInfoFor = (type, id) => { const mi = ovMedia.find((x) => x.id === id && x.mediaType === type)?.mediaInfo; return mi && RK[`${type}:${id}`] ? { ...mi, ratingKey: RK[`${type}:${id}`] } : mi; };
const ovMediaIds = {}; let nextMediaId = 100;
const withMediaId = (type, id, mi) => (mi ? { ...mi, id: (ovMediaIds[`${type}:${id}`] ||= nextMediaId++) } : undefined);
const movieCard = (id) => ({ id, mediaType: 'movie', title: tmdbDetail[id].title, releaseDate: tmdbDetail[id].releaseDate, mediaInfo: withMediaId('movie', id, mediaInfoFor('movie', id)) });
const tvCard = (id) => ({ id, mediaType: 'tv', name: tvDetail[id].name, firstAirDate: '2022-01-01', mediaInfo: withMediaId('tv', id, mediaInfoFor('tv', id)) });
const issues = [
  { id: 1, issueType: 2, status: 1, problemSeason: 0, problemEpisode: 0, media: { tmdbId: 1184918, mediaType: 'movie' }, createdBy: { id: 2, displayName: 'jamie' }, createdAt: iso(-1), comments: [{ id: 1, message: 'Audio drifts out of sync after ~20 minutes.', user: { displayName: 'jamie' }, createdAt: iso(-1) }] },
  { id: 2, issueType: 3, status: 2, problemSeason: 1, problemEpisode: 3, media: { tmdbId: 95396, mediaType: 'tv' }, createdBy: { id: 1, displayName: 'steve' }, createdAt: iso(-8), comments: [{ id: 2, message: 'English subs missing on E03', user: { displayName: 'steve' }, createdAt: iso(-8) }, { id: 3, message: 'Grabbed new subs via Bazarr', user: { displayName: 'steve' }, createdAt: iso(-7) }] },
];
const issueLog = [];
EXTRA.overseerr = [
  ['GET', /^\/discover\/movies$/, () => [200, { results: [693134, 945961, 1184918, 1022789, 558449].map(movieCard) }]],
  ['GET', /^\/discover\/movies\/upcoming$/, () => [200, { results: [1170608, 558449].map(movieCard) }]],
  ['GET', /^\/discover\/tv(\/upcoming)?$/, () => [200, { results: [76479, 95396, 94997].map(tvCard) }]],
  ['GET', /^\/discover\/genreslider\/(movie|tv)$/, ({ match }) => [200, match[1] === 'movie' ? [{ id: 878, name: 'Science Fiction' }, { id: 16, name: 'Animation' }] : [{ id: 18, name: 'Drama' }]]],
  ['GET', /^\/discover\/movies\/genre\/(\d+)$/, ({ match }) => [200, { results: (match[1] === '16' ? [1184918, 1022789] : [693134, 438631, 945961]).map(movieCard) }]],
  ['GET', /^\/discover\/tv\/genre\/(\d+)$/, () => [200, { results: [95396, 76479].map(tvCard) }]],
  ['GET', /^\/movie\/(\d+)$/, ({ match }) => {
    const id = Number(match[1]); const t = tmdbDetail[id];
    if (!t) return [404, { message: 'not found' }];
    return [200, { id, title: t.title, releaseDate: t.releaseDate, overview: `Placeholder art and text for this demo. With your own server connected, Bridgarr shows the real poster, synopsis, cast and trailer for ${t.title}.`, tagline: '', runtime: 166, voteAverage: 8.2, genres: [{ name: 'Science Fiction' }, { name: 'Adventure' }],
      releases: { results: t.cert ? [{ iso_3166_1: 'US', release_dates: [{ certification: '' }, { certification: t.cert }] }] : [] },
      credits: { cast: [{ id: 1190668, name: 'Timothée Chalamet', character: 'Paul Atreides' }, { id: 505710, name: 'Zendaya', character: 'Chani' }], crew: [{ ...t.director, job: 'Director' }] },
      relatedVideos: [{ type: 'Trailer', site: 'YouTube', key: 'Way9Dexny3w' }], collection: t.collection, mediaInfo: withMediaId('movie', id, mediaInfoFor('movie', id)) }];
  }],
  ['GET', /^\/tv\/(\d+)$/, ({ match }) => {
    const id = Number(match[1]); const t = tvDetail[id];
    if (!t) return [404, { message: 'not found' }];
    return [200, { id, name: t.name, firstAirDate: '2022-02-17', overview: `Placeholder art and text for this demo. With your own server connected, Bridgarr shows the real details for ${t.name}.`, numberOfSeasons: 4, networks: [{ name: 'Demo Network' }], genres: [{ name: 'Drama' }], voteAverage: 8.4, episodeRunTime: [55],
      contentRatings: { results: [{ iso_3166_1: 'US', rating: t.cert }] }, externalIds: { tvdbId: t.tvdbId }, createdBy: [{ id: 9, name: 'Sample Creator' }],
      credits: { cast: [{ id: 11, name: 'Lead Actor', character: 'Lead' }] }, seasons: [0, 1, 2, 3, 4].map((n) => ({ seasonNumber: n, name: n ? `Season ${n}` : 'Specials', episodeCount: 8 })), mediaInfo: withMediaId('tv', id, mediaInfoFor('tv', id)) }];
  }],
  ['GET', /^\/tv\/(\d+)\/season\/(\d+)$/, ({ match }) => [200, { seasonNumber: Number(match[2]), episodes: [{ episodeNumber: 1, name: 'Pilot' }] }]],
  ['GET', /^\/(movie|tv)\/(\d+)\/recommendations$/, ({ match }) => [200, { results: match[1] === 'movie' ? [945961, 1184918].map(movieCard) : [94997].map(tvCard) }]],
  ['GET', /^\/collection\/(\d+)$/, () => [200, { id: 726871, name: 'Dune Collection', parts: [438631, 693134, 1170608].map((id) => ({ ...movieCard(id), mediaType: undefined })) }]],
  ['GET', /^\/person\/(\d+)$/, ({ match }) => [200, { id: Number(match[1]), name: Number(match[1]) === 137427 ? 'Denis Villeneuve' : 'Some Person', knownForDepartment: 'Directing', birthday: '1967-10-03', placeOfBirth: 'Quebec, Canada', biography: 'A sample biography that is long enough to be clamped to four lines on the person page so we can check the layout works properly when expanded or collapsed. '.repeat(3) }]],
  ['GET', /^\/person\/(\d+)\/combined_credits$/, () => [200, { cast: [], crew: [...[438631, 693134, 1170608].map((id) => ({ ...movieCard(id), job: 'Director' })), ...(ctl.newCredit ? [{ ...movieCard(945961), job: 'Director' }] : []), { ...movieCard(693134), job: 'Screenplay' }] }]],
  ['GET', /^\/settings\/radarr$/, () => [200, [{ id: 0, is4k: false }, { id: 1, is4k: true }]]],
  ['GET', /^\/settings\/sonarr$/, () => [200, [{ id: 0, is4k: false }]]],
  ['GET', /^\/user\/(\d+)\/quota$/, () => [200, { movie: { limit: 5, days: 7, used: 2, remaining: 3, restricted: false }, tv: { limit: 0, days: 0, used: 0, remaining: 0, restricted: false } }]],
  ['PUT', /^\/request\/(\d+)$/, ({ match, body }) => {
    // Mirrors Overseerr: needs mediaType, overwrites server/profile/folder/tags, TV needs at least one season, can't change is4k.
    const r = ovRequests.find((x) => x.id === Number(match[1]));
    if (!r) return [404, { message: 'Request not found' }];
    if (!['movie', 'tv'].includes(body.mediaType)) return [500, { message: 'Invalid media type' }];
    Object.assign(r, { serverId: body.serverId, profileId: body.profileId, rootFolder: body.rootFolder, tags: body.tags });
    if (body.userId) { const u = ovUsers.find((x) => x.id === body.userId); if (u) r.requestedBy = { id: u.id, displayName: u.plexUsername }; }
    if (body.mediaType === 'tv') {
      if (!body.seasons?.length) return [500, { message: 'Missing seasons. If you want to cancel a series request, use the DELETE method.' }];
      r.languageProfileId = body.languageProfileId;
      r.seasons = body.seasons.map((n) => ({ seasonNumber: n }));
    }
    return [200, r];
  }],
  ['GET', /^\/service\/radarr$/, () => [200, [{ id: 0, name: 'Radarr', is4k: false, isDefault: true, activeDirectory: '/movies', activeProfileId: 1 }, { id: 1, name: 'Radarr 4K', is4k: true, isDefault: true, activeDirectory: '/movies-4k', activeProfileId: 3 }]]],
  ['GET', /^\/service\/radarr\/(\d+)$/, ({ match }) => [200, { server: { id: Number(match[1]) }, profiles: [{ id: 1, name: 'HD-1080p' }, { id: 2, name: 'Any' }, { id: 3, name: 'Ultra-HD' }], rootFolders: Number(match[1]) ? [{ id: 2, path: '/movies-4k', freeSpace: 4e12 }] : [{ id: 1, path: '/movies', freeSpace: 2e12 }, { id: 3, path: '/movies-kids', freeSpace: 2e12 }], tags: [] }]],
  ['GET', /^\/service\/sonarr$/, () => [200, [{ id: 0, name: 'Sonarr', is4k: false, isDefault: true, activeDirectory: '/tv', activeProfileId: 1, activeLanguageProfileId: 1 }]]],
  ['GET', /^\/service\/sonarr\/(\d+)$/, () => [200, { server: { id: 0 }, profiles: [{ id: 1, name: 'HD-1080p' }, { id: 4, name: 'WEB-720p' }], rootFolders: [{ id: 1, path: '/tv', freeSpace: 2e12 }, { id: 2, path: '/tv-anime', freeSpace: 1e12 }], languageProfiles: [{ id: 1, name: 'English' }, { id: 2, name: 'Any' }], tags: [] }]],
  ['GET', /^\/issue$/, ({ q }) => {
    let list = issues;
    if (q.get('filter') === 'open') list = list.filter((i) => i.status === 1);
    if (q.get('filter') === 'resolved') list = list.filter((i) => i.status === 2);
    if (q.get('requestedBy')) list = list.filter((i) => i.createdBy.id === Number(q.get('requestedBy')));
    return [200, { pageInfo: { results: list.length }, results: list }];
  }],
  ['GET', /^\/issue\/(\d+)$/, ({ match }) => { const i = issues.find((x) => x.id === Number(match[1])); return i ? [200, i] : [404, { message: 'nope' }]; }],
  ['POST', /^\/issue$/, ({ body, headers }) => {
    const uid = Number(headers['x-api-user'] || 1);
    const tm = Object.entries(ovMediaIds).find(([, v]) => v === body.mediaId)?.[0]?.split(':');
    const i = { id: issues.length + 1, issueType: body.issueType, status: 1, problemSeason: body.problemSeason, problemEpisode: body.problemEpisode, media: { tmdbId: Number(tm?.[1]), mediaType: tm?.[0] }, createdBy: { id: uid, displayName: ovUsers.find((u) => u.id === uid)?.plexUsername || 'admin' }, createdAt: new Date().toISOString(), comments: [{ id: Date.now(), message: body.message, user: { displayName: 'x' }, createdAt: new Date().toISOString() }] };
    issues.unshift(i); issueLog.push({ op: 'create', apiUser: headers['x-api-user'] || null, body });
    return [200, i];
  }],
  ['POST', /^\/issue\/(\d+)\/comment$/, ({ match, body, headers }) => { const i = issues.find((x) => x.id === Number(match[1])); i.comments.push({ id: Date.now(), message: body.message, user: { displayName: ovUsers.find((u) => u.id === Number(headers['x-api-user']))?.plexUsername || 'admin' }, createdAt: new Date().toISOString() }); issueLog.push({ op: 'comment', apiUser: headers['x-api-user'] || null }); return [200, i]; }],
  ['POST', /^\/issue\/(\d+)\/(resolved|open)$/, ({ match }) => { const i = issues.find((x) => x.id === Number(match[1])); i.status = match[2] === 'resolved' ? 2 : 1; return [200, i]; }],
  ['DELETE', /^\/issue\/(\d+)$/, ({ match }) => { const k = issues.findIndex((x) => x.id === Number(match[1])); issues.splice(k, 1); return [204]; }],
];
for (const r of ovRequests) {
  const u = ovUsers.find((x) => x.plexUsername === r.requestedBy.displayName);
  r.requestedBy.id = u?.id ?? 1;
  if (u) r.requestedBy.plexId = u.plexId;
}
// 'alex' has no Bridgarr account but watches on Plex (Tautulli user 333)
ovRequests.find((r) => r.id === 3).requestedBy.plexId = 333;
EXTRA.overseerr.push(['GET', /^\/request\/(\d+)$/, ({ match }) => { const r = ovRequests.find((x) => x.id === Number(match[1])); return r ? [200, r] : [404, {}]; }]);
ovMedia.push({ id: 438631, mediaType: 'movie', title: 'Dune', releaseDate: '2021-09-15', mediaInfo: { status: 5 } });

// ---------- Lidarr ----------
const artists = [
  ['Radiohead', 'a74b1b7f-71a5-4011-9441-d0b5e4122711', 120, 120], ['Phoebe Bridgers', 'p1', 40, 22], ['Daft Punk', 'd1', 80, 80], ['Fontaines D.C.', 'f1', 44, 0],
].map(([artistName, foreignArtistId, tracks, files], i) => ({ id: i + 1, artistName, sortName: artistName.toLowerCase(), foreignArtistId, monitored: true, qualityProfileId: 1, metadataProfileId: 1, path: `/data/music/${artistName}`, rootFolderPath: '/data/music', added: iso(-i * 4), overview: `${artistName} sample bio.`, statistics: { albumCount: 5, trackCount: tracks, trackFileCount: files, percentOfTracks: (files / tracks) * 100, sizeOnDisk: files * 40e6 }, images: [{ coverType: 'poster', remoteUrl: poster(6006, artistName) }] }));
let lidarrQueue = [{ id: 31, downloadId: 'STALL1', artistId: 2, albumId: 9, title: 'Phoebe.Bridgers-Punisher-2020-FLAC', status: 'warning', trackedDownloadStatus: 'warning', trackedDownloadState: 'downloading', size: 400e6, sizeleft: 300e6, timeleft: null, downloadClient: 'qBittorrent', indexer: 'Example Indexer', protocol: 'torrent', quality: { quality: { name: 'FLAC' } }, statusMessages: [{ title: 'x', messages: ['The download is stalled with no connections'] }], artist: { artistName: 'Phoebe Bridgers' }, album: { title: 'Punisher' } }];
const lidarrDeletes = [];
serve(6006, 'lidarr', '/api/v1', 'LIDARRKEY', 'X-Api-Key', [
  ['GET', /^\/system\/status$/, () => [200, { version: '2.8.2.4493' }]],
  ['GET', /^\/artist$/, () => [200, artists]],
  ['GET', /^\/artist\/(\d+)$/, ({ match }) => [200, artists.find((a) => a.id === Number(match[1]))]],
  ['GET', /^\/artist\/lookup$/, ({ q }) => [200, [
    { artistName: 'Radiohead', foreignArtistId: 'a74b1b7f-71a5-4011-9441-d0b5e4122711', genres: ['Alternative'], images: [{ coverType: 'poster', url: poster(6006, 'Radiohead') }] },
    { artistName: q.get('term').startsWith('lidarr:') ? 'Wet Leg (band)' : `${q.get('term')} (band)`, foreignArtistId: '11111111-2222-3333-4444-555555555555', disambiguation: 'UK indie band', genres: ['Indie'], images: [{ coverType: 'poster', url: poster(6006, 'Wet Leg') }] },
  ]]],
  ['POST', /^\/artist$/, ({ body }) => { const a = { id: artists.length + 1, ...body, statistics: { trackCount: 0, trackFileCount: 0, sizeOnDisk: 0 }, images: [] }; artists.push(a); return [201, a]; }],
  ['PUT', /^\/artist\/editor$/, ({ body }) => { for (const a of artists) if (body.artistIds.includes(a.id)) { if ('monitored' in body) a.monitored = body.monitored; if ('qualityProfileId' in body) a.qualityProfileId = body.qualityProfileId; } return [202, {}]; }],
  ['DELETE', /^\/artist\/editor$/, ({ body }) => { for (const id of body.artistIds) { const i = artists.findIndex((a) => a.id === id); if (i >= 0) artists.splice(i, 1); } return [200, {}]; }],
  ['GET', /^\/qualityprofile$/, () => [200, [profile(1, 'Lossless', ['WEBDL-1080p'], 'WEBDL-1080p')]]],
  ['GET', /^\/metadataprofile$/, () => [200, [{ id: 1, name: 'Standard' }]]],
  ['GET', /^\/rootfolder$/, () => [200, [{ id: 1, path: '/data/music', freeSpace: 1.8e12 }]]],
  ['GET', /^\/calendar$/, () => [200, [{ id: 9, title: 'New Album', albumType: 'Album', releaseDate: iso(3, 0), artist: artists[3], statistics: { trackCount: 10, trackFileCount: 0 } }]]],
  ['GET', /^\/queue$/, () => [200, { totalRecords: lidarrQueue.length, records: lidarrQueue }]],
  ['DELETE', /^\/queue\/(\d+)$/, ({ match, q }) => { lidarrDeletes.push({ id: Number(match[1]), query: Object.fromEntries(q) }); lidarrQueue = lidarrQueue.filter((x) => x.id !== Number(match[1])); return [200, {}]; }],
  ['GET', /^\/health$/, () => [200, []]],
  ['GET', /^\/diskspace$/, () => [200, [{ path: '/data', label: 'media', freeSpace: 1.8e12, totalSpace: 12e12 }]]],
  ['POST', /^\/command$/, ({ body }) => [201, { id: 7, name: body.name, status: 'queued' }]],
  ['GET', /^\/downloadclient$/, () => [200, []]],
  ...arrExtras('lidarr', '2.8.2.4493').filter(([, re]) => !/release|rename/.test(String(re))),
]);

// test-only inspection endpoint
http.createServer((req, res) => {
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify({ grabs, issueLog, lidarrDeletes, lidarrQueue: lidarrQueue.length }));
}).listen(6097);

// ---- artwork paths so the UI has images (served by the Playwright route in tests) ----
const art = (o) => o && o.id ? Object.assign(o, { posterPath: o.posterPath || `/p-${o.id}.jpg`, backdropPath: o.backdropPath || `/b-${o.id}.jpg`, overview: o.overview || 'Placeholder art and text for this demo. With your own server connected, Bridgarr shows the real backdrop, synopsis and trailer here, and the glow takes its color from the artwork.', voteAverage: o.voteAverage || 7.9 }) : o;
ovMedia.forEach(art);
const _mc = movieCard, _tc = tvCard;
EXTRA.overseerr = EXTRA.overseerr.map(([m, re, fn]) => [m, re, (ctx) => {
  const [st, body] = fn(ctx);
  if (body && typeof body === 'object') {
    if (Array.isArray(body.results)) body.results.forEach(art);
    if (Array.isArray(body.parts)) body.parts.forEach(art);
    if (Array.isArray(body.crew)) body.crew.forEach(art);
    if (body.id && (body.title || body.name) && !body.biography) art(body);
    if (body.credits?.cast) body.credits.cast.forEach((c) => (c.profilePath = `/p-person-${c.id}.jpg`));
    if (body.biography) body.profilePath = `/p-person-${body.id}.jpg`;
  }
  return [st, body];
}]);
// genres + trailers for the billboard
const GENRE_IDS = { movie: [878, 12, 28], tv: [18, 10765] };
const _art2 = art;
EXTRA.overseerr = EXTRA.overseerr.map(([m, re, fn]) => [m, re, (ctx) => {
  const [st, body] = fn(ctx);
  const tag = (o) => { if (o && o.id && !o.genreIds) o.genreIds = GENRE_IDS[o.mediaType] || GENRE_IDS.movie; };
  if (body?.results) body.results.forEach(tag);
  if (body && /^\/tv\/\d+$/.test(ctx.match?.[0] || '') && !body.relatedVideos) body.relatedVideos = [{ type: 'Trailer', site: 'YouTube', key: `tv${body.id}` }];
  return [st, body];
}]);
ovMedia.forEach((o) => { o.genreIds = GENRE_IDS[o.mediaType]; });

// ---------- Tautulli (port 6007; key goes in ?apikey=) ----------
{
  const T = (daysAgo) => Math.floor((Date.now() - daysAgo * 86400000) / 1000);
  const users = { 111: 'steve', 222: 'jamie', 333: 'alex' };
  const H = [];
  const mv = (user, rk, title, daysAgo, watched, pct) => H.push({ user_id: user, user: users[user], friendly_name: users[user], media_type: 'movie', rating_key: rk, title, full_title: title, date: T(daysAgo), started: T(daysAgo), stopped: T(daysAgo) + 7200, watched_status: watched, percent_complete: pct });
  const ep = (user, show, rk, season, episode, daysAgo, watched) => H.push({ user_id: user, user: users[user], friendly_name: users[user], media_type: 'episode', rating_key: rk, grandparent_rating_key: show, parent_media_index: season, media_index: episode, title: `Episode ${episode}`, grandparent_title: 'Show', date: T(daysAgo), started: T(daysAgo), stopped: T(daysAgo) + 3000, watched_status: watched, percent_complete: watched ? 98 : 40 });
  mv(111, '9001', 'Dune: Part Two', 20, 1, 99); mv(111, '9001', 'Dune: Part Two', 2, 1, 97);
  mv(111, '5001', 'Dune: Part Two', 3, 1, 100); mv(111, '5002', 'Oppenheimer', 1, 0.5, 45);
  ep(111, '9100', '9101', 1, 1, 6, 1); ep(111, '9100', '9102', 1, 2, 5, 1); ep(111, '9100', '9103', 1, 3, 4, 1); ep(111, '9100', '9104', 1, 4, 1, 0);
  ep(111, '6002', '6201', 1, 1, 9, 1);
  mv(222, '5005', 'Furiosa', 7, 1, 100); mv(222, '9001', 'Dune: Part Two', 30, 0.5, 30);
  mv(333, '9002', 'Requested movie', 2, 1, 100);
  const radarrRk = movies.filter((m) => m.hasFile).map((m) => ({ rk: String(5000 + m.id), m }));
  // last played per Plex item (all users): a few recent, some long ago, some never
  const lastPlayed = (i) => (i % 4 === 0 ? null : i % 4 === 1 ? T(500) : i % 4 === 2 ? T(10) : T(200));
  const libMovies = radarrRk.map(({ rk, m }, i) => ({ rating_key: rk, title: m.title, year: m.year, last_played: lastPlayed(i), play_count: lastPlayed(i) ? 3 : 0 }));
  const libShows = series.map((x, i) => ({ rating_key: String(6000 + x.id), title: x.title, year: x.year, last_played: lastPlayed(i), play_count: lastPlayed(i) ? 9 : 0 }));
  const ok = (data) => ({ response: { result: 'success', message: null, data } });
  http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    const send = (status, body) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
    log.push({ svc: 'tautulli', method: req.method, path: u.pathname + u.search.replace(/apikey=[^&]*/, 'apikey=***') });
    if (u.pathname !== '/api/v2') return send(404, {});
    if (u.searchParams.get('apikey') !== 'TAUTULLIKEY') return send(401, { response: { result: 'error', message: 'Invalid apikey', data: {} } });
    const q = u.searchParams; const cmd = q.get('cmd');
    if (cmd === 'get_tautulli_info') return send(200, ok({ tautulli_version: 'v2.15.1', tautulli_install_type: 'docker' }));
    if (cmd === 'update_check') return send(200, ok({ result: 'success', update: true, message: 'An update for Tautulli is available.' }));
    if (cmd === 'server_status') return send(200, ok({ result: 'success', connected: globalThis.__tautulliPlexDown ? false : true }));
    if (cmd === '__plex_down') { globalThis.__tautulliPlexDown = q.get('v') === '1'; return send(200, ok({})); }
    if (cmd === 'get_history') {
      let rows = H.slice().sort((a, b) => b.date - a.date);
      if (q.get('user_id')) rows = rows.filter((h) => String(h.user_id) === q.get('user_id'));
      if (q.get('rating_key')) rows = rows.filter((h) => h.rating_key === q.get('rating_key'));
      if (q.get('grandparent_rating_key')) rows = rows.filter((h) => h.grandparent_rating_key === q.get('grandparent_rating_key'));
      return send(200, ok({ recordsFiltered: rows.length, recordsTotal: H.length, data: rows.slice(0, Number(q.get('length') || 25)) }));
    }
    if (cmd === 'get_home_stats') return send(200, ok([
      { stat_id: 'top_movies', rows: [{ rating_key: '9001', title: 'Dune: Part Two', total_plays: 4 }, { rating_key: '5005', title: 'Furiosa', total_plays: 1 }, { rating_key: '777777', title: 'Not in Overseerr', total_plays: 9 }] },
      { stat_id: 'top_tv', rows: [{ rating_key: '9100', title: 'Severance', total_plays: 5 }] },
      { stat_id: 'top_users', rows: [{ user: 'steve', friendly_name: 'steve', user_id: 111, total_plays: 9, total_duration: 36000 }, { user: 'jamie', friendly_name: 'jamie', user_id: 222, total_plays: 2, total_duration: 7200 }] },
    ]));
    if (cmd === 'get_user_watch_time_stats') return send(200, ok([{ query_days: Number(q.get('query_days')), total_plays: q.get('user_id') === '111' ? 9 : 2, total_time: q.get('user_id') === '111' ? 36000 : 7200 }]));
    if (cmd === 'get_libraries') return send(200, ok([{ section_id: '1', section_name: 'Movies', section_type: 'movie' }, { section_id: '2', section_name: 'TV Shows', section_type: 'show' }, { section_id: '3', section_name: 'Music', section_type: 'artist' }]));
    if (cmd === 'get_library_media_info') return send(200, ok({ recordsFiltered: 0, data: q.get('section_id') === '1' ? libMovies : q.get('section_id') === '2' ? libShows : [] }));
    return send(200, { response: { result: 'error', message: `Unknown cmd ${cmd}`, data: {} } });
  }).listen(6007, () => console.log('tautulli mock on :6007'));
}
