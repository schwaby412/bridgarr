// Turns each app's webhook payload into Bridgarr events.
// Health events from the apps are ignored here; the monitor polls health instead, so
// it works even for apps without a webhook and never double-notifies.
const pad = (n) => String(n).padStart(2, '0');
const poster = (images) => images?.find((i) => i.coverType === 'poster')?.remoteUrl;
const movieName = (m) => (m ? `${m.title}${m.year ? ` (${m.year})` : ''}` : 'Unknown movie');
const episodesLabel = (eps = []) => {
  if (!eps.length) return '';
  const codes = eps.map((e) => `S${pad(e.seasonNumber)}E${pad(e.episodeNumber)}`);
  const label = codes.length > 3 ? `${codes[0]}–${codes[codes.length - 1]} (${codes.length} episodes)` : codes.join(', ');
  return eps.length === 1 && eps[0].title ? `${label} · ${eps[0].title}` : label;
};
const releaseLine = (r) => (r ? [r.quality, r.indexer && `from ${r.indexer}`].filter(Boolean).join(' ') : '');

function radarr(p) {
  const name = movieName(p.movie);
  const image = poster(p.movie?.images) || p.remoteMovie?.images?.[0]?.url;
  switch (p.eventType) {
    case 'Test':
      return [{ type: 'test', title: 'Radarr webhook test', body: 'Radarr can reach Bridgarr.', level: 'success' }];
    case 'Grab':
      return [{ type: 'download.grabbed', title: `Grabbed: ${name}`, body: [releaseLine(p.release), p.release?.releaseTitle].filter(Boolean).join('\n'), image }];
    case 'Download':
      return [
        {
          type: p.isUpgrade ? 'download.upgraded' : 'download.imported',
          title: `${p.isUpgrade ? 'Upgraded' : 'Ready'}: ${name}`,
          body: [p.movieFile?.quality, p.movieFile?.relativePath].filter(Boolean).join(' · '),
          level: 'success',
          image,
        },
      ];
    case 'ManualInteractionRequired':
      return [{ type: 'download.attention', title: `Needs attention: ${name}`, body: p.downloadStatusMessages?.flatMap((m) => m.messages).join('\n') || p.downloadInfo?.title || 'Radarr needs manual import.', level: 'warning', image }];
    case 'MovieAdded':
      return [{ type: 'media.added', title: `Added: ${name}`, body: 'New movie in Radarr', image }];
    default:
      return [];
  }
}

function sonarr(p) {
  const show = p.series?.title || 'Unknown series';
  const eps = episodesLabel(p.episodes);
  const image = poster(p.series?.images);
  switch (p.eventType) {
    case 'Test':
      return [{ type: 'test', title: 'Sonarr webhook test', body: 'Sonarr can reach Bridgarr.', level: 'success' }];
    case 'Grab':
      return [{ type: 'download.grabbed', title: `Grabbed: ${show} ${eps}`.trim(), body: [releaseLine(p.release), p.release?.releaseTitle].filter(Boolean).join('\n'), image }];
    case 'Download':
      return [
        {
          type: p.isUpgrade ? 'download.upgraded' : 'download.imported',
          title: `${p.isUpgrade ? 'Upgraded' : 'Ready'}: ${show} ${eps}`.trim(),
          body: p.episodeFile?.quality || '',
          level: 'success',
          image,
        },
      ];
    case 'ManualInteractionRequired':
      return [{ type: 'download.attention', title: `Needs attention: ${show}`, body: p.downloadStatusMessages?.flatMap((m) => m.messages).join('\n') || 'Sonarr needs manual import.', level: 'warning', image }];
    case 'SeriesAdd':
      return [{ type: 'media.added', title: `Added: ${show}`, body: 'New series in Sonarr', image }];
    default:
      return [];
  }
}

function prowlarr(p) {
  return p.eventType === 'Test' ? [{ type: 'test', title: 'Prowlarr webhook test', body: 'Prowlarr can reach Bridgarr.', level: 'success' }] : [];
}

const OVERSEERR = {
  MEDIA_PENDING: ['request.pending', 'New request', 'info'],
  MEDIA_APPROVED: ['request.approved', 'Request approved', 'info'],
  MEDIA_AUTO_APPROVED: ['request.approved', 'Request approved', 'info'],
  MEDIA_AVAILABLE: ['request.available', 'Now available', 'success'],
  MEDIA_DECLINED: ['request.declined', 'Request declined', 'warning'],
  MEDIA_FAILED: ['request.failed', 'Request failed', 'failure'],
};

function overseerr(p, { users, notes }) {
  if (p.notification_type === 'TEST_NOTIFICATION')
    return [{ type: 'test', title: 'Overseerr webhook test', body: 'Overseerr can reach Bridgarr.', level: 'success' }];
  if (p.notification_type?.startsWith('ISSUE_')) return overseerrIssue(p, users);
  const m = OVERSEERR[p.notification_type];
  if (!m) return [];
  const [type, verb, level] = m;
  const req = p.request || {};
  const requester = req.requestedBy_username || req.requestedBy_email;
  const user = users.matchRequester({ email: req.requestedBy_email, username: req.requestedBy_username });
  const seasons = (p.extra || []).find((x) => /season/i.test(x.name))?.value;
  const reason = type === 'request.declined' ? notes?.[req.request_id]?.reason : null;
  return [
    {
      type,
      title: `${verb}: ${p.subject || 'Unknown title'}`,
      body: [seasons && `Seasons: ${seasons}`, reason && `Reason: ${reason}`, requester && `Requested by ${requester}`].filter(Boolean).join('\n'),
      level,
      image: p.image || undefined,
      userId: user?.id,
    },
  ];
}

const ISSUE_TYPES = { 1: 'Video', 2: 'Audio', 3: 'Subtitles', 4: 'Other' };
function overseerrIssue(p, users) {
  const issue = p.issue || {};
  const comment = p.comment || {};
  const kind = ISSUE_TYPES[issue.issue_type] || issue.issue_type || 'Problem';
  const reporter = users.matchRequester({ email: issue.reportedBy_email, username: issue.reportedBy_username });
  const base = { image: p.image || undefined };
  switch (p.notification_type) {
    case 'ISSUE_CREATED':
    case 'ISSUE_REOPENED':
      return [{ ...base, type: 'issue.reported', title: `${p.notification_type === 'ISSUE_REOPENED' ? 'Report reopened' : `${kind} problem reported`}: ${p.subject || ''}`.trim(), body: [p.message, issue.reportedBy_username && `Reported by ${issue.reportedBy_username}`].filter(Boolean).join('\n'), level: 'warning' }];
    case 'ISSUE_COMMENT': {
      const commenter = users.matchRequester({ email: comment.commentedBy_email, username: comment.commentedBy_username });
      if (reporter && commenter && reporter.id === commenter.id) return [];
      return [{ ...base, type: 'issue.commented', title: `Reply on your report: ${p.subject || ''}`.trim(), body: [comment.commentedBy_username && `${comment.commentedBy_username}:`, comment.comment_message].filter(Boolean).join(' '), userId: reporter?.id }];
    }
    case 'ISSUE_RESOLVED':
      return [{ ...base, type: 'issue.resolved', title: `Fixed: ${p.subject || ''}`.trim(), body: `Your ${kind.toLowerCase()} report was marked resolved.`, level: 'success', userId: reporter?.id }];
    default:
      return [];
  }
}

function lidarr(p) {
  const artist = p.artist?.name || 'Unknown artist';
  const album = p.albums?.[0]?.title;
  const name = album ? `${artist} – ${album}` : artist;
  const image = p.artist?.images?.find((i) => i.coverType === 'poster')?.remoteUrl || p.albums?.[0]?.images?.find((i) => i.coverType === 'cover')?.remoteUrl;
  switch (p.eventType) {
    case 'Test':
      return [{ type: 'test', title: 'Lidarr webhook test', body: 'Lidarr can reach Bridgarr.', level: 'success' }];
    case 'Grab':
      return [{ type: 'download.grabbed', title: `Grabbed: ${name}`, body: [releaseLine(p.release), p.release?.releaseTitle].filter(Boolean).join('\n'), image }];
    case 'Download':
    case 'AlbumDownload':
      return [{ type: p.isUpgrade ? 'download.upgraded' : 'download.imported', title: `${p.isUpgrade ? 'Upgraded' : 'Ready'}: ${name}`, body: p.trackFiles?.length ? `${p.trackFiles.length} tracks` : '', level: 'success', image }];
    case 'ImportFailure':
    case 'DownloadFailure':
    case 'ManualInteractionRequired':
      return [{ type: 'download.attention', title: `Needs attention: ${name}`, body: p.message || 'Lidarr could not finish this download.', level: 'warning', image }];
    case 'ArtistAdd':
    case 'ArtistAdded':
      return [{ type: 'media.added', title: `Added: ${artist}`, body: 'New artist in Lidarr', image }];
    default:
      return [];
  }
}

// Bazarr notifies through Apprise; point a json:// or jsons:// Apprise URL at Bridgarr.
function bazarr(p) {
  const message = p.message || p.body || '';
  if (!message) return [];
  return [{ type: 'subtitles.downloaded', title: p.title && p.title !== 'Bazarr notification' ? p.title : 'Subtitles downloaded', body: message, level: 'success' }];
}

const PARSERS = { radarr, sonarr, lidarr, prowlarr, overseerr, bazarr };
export const HOOK_SOURCES = Object.keys(PARSERS);

/** ctx: { users, notes } — notes are admin decline reasons keyed by Overseerr request id. */
export function parseHook(source, payload, ctx) {
  const fn = PARSERS[source];
  if (!fn || !payload || typeof payload !== 'object') return [];
  const label = source[0].toUpperCase() + source.slice(1);
  return fn(payload, ctx).map((e) => ({ ...e, source: label }));
}
