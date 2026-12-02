// What can be notified about, and where notifications can go.

export const EVENTS = [
  { id: 'request.pending', group: 'Requests', label: 'New request needs approval' },
  { id: 'request.approved', group: 'Requests', label: 'Request approved', personal: true },
  { id: 'request.declined', group: 'Requests', label: 'Request declined', personal: true },
  { id: 'request.available', group: 'Requests', label: 'Requested title is ready to watch', personal: true },
  { id: 'request.failed', group: 'Requests', label: 'Request failed', personal: true },
  { id: 'download.grabbed', group: 'Downloads', label: 'Release grabbed' },
  { id: 'download.imported', group: 'Downloads', label: 'Downloaded and imported' },
  { id: 'download.upgraded', group: 'Downloads', label: 'Upgraded to a better release' },
  { id: 'download.attention', group: 'Downloads', label: 'Download needs manual attention' },
  { id: 'download.stalled', group: 'Downloads', label: 'Stalled download replaced (or gave up)' },
  { id: 'issue.reported', group: 'Reports', label: 'Problem reported or reopened' },
  { id: 'issue.commented', group: 'Reports', label: 'Reply on my report', personal: true },
  { id: 'issue.resolved', group: 'Reports', label: 'My report was resolved', personal: true },
  { id: 'follow.new', group: 'Following', label: 'New title from someone I follow', personal: true },
  { id: 'user.joined', group: 'People', label: 'Someone joined with an invite link' },
  { id: 'user.expired', group: 'People', label: "Someone's timed access ended" },
  { id: 'access.expiring', group: 'People', label: 'My access is ending soon', personal: true },
  { id: 'media.added', group: 'Library', label: 'Movie or series added' },
  { id: 'subtitles.downloaded', group: 'Subtitles', label: 'Subtitles downloaded' },
  { id: 'service.down', group: 'System', label: 'Service unreachable' },
  { id: 'service.up', group: 'System', label: 'Service back online' },
  { id: 'health.issue', group: 'System', label: 'Health check warning or error' },
  { id: 'health.resolved', group: 'System', label: 'Health check resolved' },
  { id: 'disk.low', group: 'System', label: 'Disk space low' },
  { id: 'update.available', group: 'System', label: 'New version of Bridgarr available' },
];
export const EVENT_IDS = new Set(EVENTS.map((e) => e.id));
export const PERSONAL_EVENTS = new Set(EVENTS.filter((e) => e.personal).map((e) => e.id));

export const CHANNEL_TYPES = {
  discord: {
    label: 'Discord',
    help: 'Server Settings → Integrations → Webhooks → New Webhook → Copy URL',
    fields: [{ key: 'webhookUrl', label: 'Webhook URL', secret: true, required: true }],
  },
  ntfy: {
    label: 'ntfy',
    help: 'Use ntfy.sh or your own server. Subscribe to the topic in the ntfy app.',
    fields: [
      { key: 'server', label: 'Server URL', placeholder: 'https://ntfy.sh', required: true },
      { key: 'topic', label: 'Topic', required: true },
      { key: 'token', label: 'Access token (optional)', secret: true },
    ],
  },
  pushover: {
    label: 'Pushover',
    help: 'User key from your Pushover dashboard; create an application for the app token.',
    fields: [
      { key: 'userKey', label: 'User key', secret: true, required: true },
      { key: 'appToken', label: 'App token', secret: true, required: true },
      { key: 'device', label: 'Device (optional)' },
    ],
  },
  telegram: {
    label: 'Telegram',
    help: 'Create a bot with @BotFather; message it, then get your chat ID from @userinfobot.',
    fields: [
      { key: 'botToken', label: 'Bot token', secret: true, required: true },
      { key: 'chatId', label: 'Chat ID', required: true },
    ],
  },
  gotify: {
    label: 'Gotify',
    help: 'Apps → Create Application in your Gotify server, then copy its token.',
    fields: [
      { key: 'server', label: 'Server URL', required: true },
      { key: 'appToken', label: 'App token', secret: true, required: true },
    ],
  },
  webhook: {
    label: 'Webhook (JSON)',
    help: 'Bridgarr POSTs { type, title, body, level, image, url, source, at } as JSON. Good for Home Assistant or n8n.',
    fields: [{ key: 'url', label: 'URL', secret: true, required: true }],
  },
  apprise: {
    label: 'Apprise (email, Slack, Teams, Signal, 100+ more)',
    help: 'Needs the Apprise API container (set its URL under Monitoring & delivery). One Apprise URL per line, e.g. mailtos://user:app-password@gmail.com',
    fields: [{ key: 'urls', label: 'Apprise URLs (one per line)', secret: true, required: true, multiline: true }],
  },
};

export const MASK = '••••••••';

/** Copy of a channel safe to send to the browser: secret values replaced with a mask. */
export function maskChannel(ch) {
  const def = CHANNEL_TYPES[ch.type];
  const config = { ...ch.config };
  for (const f of def?.fields || []) if (f.secret && config[f.key]) config[f.key] = MASK;
  return { ...ch, config };
}

/** Validate and merge incoming channel config; masked values keep the stored secret. */
export function mergeChannelConfig(type, incoming = {}, previous = {}) {
  const def = CHANNEL_TYPES[type];
  if (!def) throw Object.assign(new Error('Unknown channel type'), { status: 400 });
  const out = {};
  for (const f of def.fields) {
    let v = incoming[f.key];
    if (v === MASK) v = previous[f.key];
    v = typeof v === 'string' ? v.trim() : '';
    if (f.required && !v) throw Object.assign(new Error(`${f.label} is required`), { status: 400 });
    if (v) out[f.key] = v;
  }
  return out;
}
