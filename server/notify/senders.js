// One function per channel type. Each takes (config, event, settings) and throws on failure.
export const ENDPOINTS = {
  pushover: 'https://api.pushover.net/1/messages.json',
  telegram: 'https://api.telegram.org',
};

const COLORS = { success: 0x3fb97a, info: 0x4f8cff, warning: 0xe0a83a, failure: 0xe5534b };
const NTFY_TAGS = { success: 'white_check_mark', info: 'information_source', warning: 'warning', failure: 'rotating_light' };
const trim = (s) => (s || '').replace(/\/+$/, '');
const esc = (s) => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

async function post(url, { json, form, headers = {} }) {
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      ...(json ? { 'Content-Type': 'application/json' } : {}),
      ...(form ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}),
      ...headers,
    },
    body: json ? JSON.stringify(json) : form ? new URLSearchParams(form).toString() : undefined,
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) {
    const text = (await res.text().catch(() => '')).slice(0, 200);
    throw new Error(`HTTP ${res.status}${text ? `: ${text}` : ''}`);
  }
}

export const SENDERS = {
  discord: (c, e) =>
    post(c.webhookUrl, {
      json: {
        username: 'Bridgarr',
        allowed_mentions: { parse: [] },
        embeds: [
          {
            title: e.title.slice(0, 256),
            description: (e.body || '').slice(0, 4000),
            color: COLORS[e.level] ?? COLORS.info,
            ...(e.url ? { url: e.url } : {}),
            ...(e.image ? { thumbnail: { url: e.image } } : {}),
            footer: { text: e.source ? `via ${e.source}` : 'Bridgarr' },
            timestamp: e.at,
          },
        ],
      },
    }),

  ntfy: (c, e) =>
    post(trim(c.server), {
      json: {
        topic: c.topic,
        title: e.title,
        message: e.body || e.title,
        priority: e.level === 'failure' ? 5 : e.level === 'warning' ? 4 : 3,
        tags: [NTFY_TAGS[e.level] || NTFY_TAGS.info],
        ...(e.url ? { click: e.url } : {}),
        ...(e.image ? { attach: e.image } : {}),
      },
      headers: c.token ? { Authorization: `Bearer ${c.token}` } : {},
    }),

  pushover: (c, e) =>
    post(ENDPOINTS.pushover, {
      form: {
        token: c.appToken,
        user: c.userKey,
        title: e.title,
        message: e.body || e.title,
        priority: e.level === 'failure' ? '1' : '0',
        ...(c.device ? { device: c.device } : {}),
        ...(e.url ? { url: e.url } : {}),
      },
    }),

  telegram: (c, e) =>
    post(`${ENDPOINTS.telegram}/bot${c.botToken}/sendMessage`, {
      json: {
        chat_id: c.chatId,
        parse_mode: 'HTML',
        disable_web_page_preview: true,
        text: `<b>${esc(e.title)}</b>${e.body ? `\n${esc(e.body)}` : ''}`,
      },
    }),

  gotify: (c, e) =>
    post(`${trim(c.server)}/message`, {
      json: { title: e.title, message: e.body || e.title, priority: e.level === 'failure' ? 8 : e.level === 'warning' ? 6 : 4 },
      headers: { 'X-Gotify-Key': c.appToken },
    }),

  webhook: (c, e) =>
    post(c.url, {
      json: { type: e.type, title: e.title, body: e.body, level: e.level, image: e.image, url: e.url, source: e.source, at: e.at },
    }),

  apprise: (c, e, settings) => {
    if (!settings.appriseUrl) throw new Error('Set the Apprise API URL under Notifications → Monitoring & delivery first');
    return post(`${trim(settings.appriseUrl)}/notify/`, {
      json: {
        urls: c.urls.split(/\s+/).filter(Boolean).join(','),
        title: e.title,
        body: e.body || e.title,
        type: ['success', 'warning', 'failure'].includes(e.level) ? e.level : 'info',
      },
    });
  },
};
