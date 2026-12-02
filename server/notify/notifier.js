// Routes events to channels.
//  - Rules (admin-managed) send matching events to shared "system" channels.
//  - Each user can add their own channels and subscribe to events about their own requests.
import { CHANNEL_TYPES, EVENT_IDS, PERSONAL_EVENTS, maskChannel, mergeChannelConfig } from './catalog.js';
import { SENDERS } from './senders.js';
import { HttpError } from '../users.js';
import { assertPublicUrl } from '../security.js';

// URL-valued fields per channel type (pushover/telegram post to fixed public endpoints).
const URL_FIELDS = { discord: ['webhookUrl'], ntfy: ['server'], gotify: ['server'], webhook: ['url'] };
const MAX_PERSONAL_CHANNELS = 10;
const guardUserUrls = async (type, config) => {
  for (const f of URL_FIELDS[type] || []) if (config[f]) await assertPublicUrl(config[f]);
};

const LOG_SIZE = 100;
const FEED_SIZE = 300;

export function createNotifier(store, users) {
  const d = () => store.data;
  const log = [];
  const feed = []; // in-app alerts (the bell)
  let feedSeq = 0;

  // ---------- channels ----------
  const channelsFor = (ownerId) => d().channels.filter((c) => (c.ownerId || null) === (ownerId || null));

  function getChannel(id, ownerId) {
    const ch = d().channels.find((c) => c.id === id);
    if (!ch || (ch.ownerId || null) !== (ownerId || null)) throw new HttpError(404, 'Channel not found');
    return ch;
  }

  async function saveChannel({ id, name, type, config, enabled = true }, ownerId) {
    if (!CHANNEL_TYPES[type]) throw new HttpError(400, 'Unknown channel type');
    const prev = id ? getChannel(id, ownerId) : null;
    if (prev && prev.type !== type) throw new HttpError(400, "A channel's type can't be changed; create a new one");
    const merged = mergeChannelConfig(type, config, prev?.config);
    if (ownerId) {
      // Personal channels are created by regular users: keep Bridgarr from being used to reach your LAN.
      if (type === 'apprise') throw new HttpError(400, 'Apprise channels can only be added by an admin (Settings → Notifications).');
      if (!prev && channelsFor(ownerId).length >= MAX_PERSONAL_CHANNELS) throw new HttpError(400, `You can have up to ${MAX_PERSONAL_CHANNELS} channels.`);
      await guardUserUrls(type, merged);
    }
    const ch = prev || { id: store.newId(), ownerId: ownerId || null, createdAt: new Date().toISOString() };
    Object.assign(ch, { name: (name || CHANNEL_TYPES[type].label).trim().slice(0, 60), type, config: merged, enabled: !!enabled });
    if (!prev) d().channels.push(ch);
    store.save();
    return maskChannel(ch);
  }

  function deleteChannel(id, ownerId) {
    getChannel(id, ownerId);
    d().channels = d().channels.filter((c) => c.id !== id);
    for (const r of d().rules) r.channelIds = r.channelIds.filter((x) => x !== id);
    for (const u of d().users) if (u.notify) u.notify.channelIds = (u.notify.channelIds || []).filter((x) => x !== id);
    store.save();
  }

  // ---------- rules ----------
  function saveRule({ id, name, events = [], channelIds = [], enabled = true }) {
    const systemIds = new Set(channelsFor(null).map((c) => c.id));
    const rule = id ? d().rules.find((r) => r.id === id) : { id: store.newId() };
    if (!rule) throw new HttpError(404, 'Rule not found');
    Object.assign(rule, {
      name: (name || 'Untitled rule').trim().slice(0, 60),
      events: events.filter((e) => EVENT_IDS.has(e)),
      channelIds: channelIds.filter((c) => systemIds.has(c)),
      enabled: !!enabled,
    });
    if (!id) d().rules.push(rule);
    store.save();
    return rule;
  }

  function deleteRule(id) {
    d().rules = d().rules.filter((r) => r.id !== id);
    store.save();
  }

  // ---------- personal preferences ----------
  function getPrefs(user) {
    return { events: user.notify?.events || [], channelIds: user.notify?.channelIds || [] };
  }
  function setPrefs(user, { events = [], channelIds = [] }) {
    const own = new Set(channelsFor(user.id).map((c) => c.id));
    user.notify = { events: events.filter((e) => PERSONAL_EVENTS.has(e)), channelIds: channelIds.filter((c) => own.has(c)) };
    store.save();
    return getPrefs(user);
  }

  // ---------- delivery ----------
  async function deliver(ch, event) {
    const started = Date.now();
    try {
      if (ch.ownerId) await guardUserUrls(ch.type, ch.config); // re-checked at send time (DNS can change)
      await SENDERS[ch.type](ch.config, event, d().settings);
      return { channel: ch.name, type: ch.type, ok: true, ms: Date.now() - started };
    } catch (e) {
      return { channel: ch.name, type: ch.type, ok: false, error: e.name === 'TimeoutError' ? 'Timed out' : e.message };
    }
  }

  function record(event, deliveries) {
    log.unshift({ at: event.at, type: event.type, title: event.title, body: event.body, level: event.level, source: event.source, user: event.userName, deliveries });
    log.length = Math.min(log.length, LOG_SIZE);
  }

  /** event: { type, title, body?, level?, image?, url?, source?, userId? } */
  async function dispatch(input) {
    const event = { level: 'info', at: new Date().toISOString(), ...input };
    const targets = new Map();

    for (const r of d().rules) {
      if (!r.enabled || !r.events.includes(event.type)) continue;
      for (const cid of r.channelIds) {
        const ch = d().channels.find((c) => c.id === cid && !c.ownerId && c.enabled);
        if (ch) targets.set(ch.id, ch);
      }
    }

    if (event.userId && PERSONAL_EVENTS.has(event.type)) {
      const u = users.byId(event.userId);
      event.userName = u?.username;
      if (u && users.isActive(u) && u.notify?.events?.includes(event.type)) {
        for (const cid of u.notify.channelIds || []) {
          const ch = d().channels.find((c) => c.id === cid && c.ownerId === u.id && c.enabled);
          if (ch) targets.set(ch.id, ch);
        }
      }
    }

    if (event.type !== 'test') {
      feed.unshift({ id: ++feedSeq, at: event.at, type: event.type, title: event.title, body: event.body, level: event.level, image: event.image, link: event.link, userId: event.userId || null });
      feed.length = Math.min(feed.length, FEED_SIZE);
    }
    const deliveries = await Promise.all([...targets.values()].map((ch) => deliver(ch, event)));
    record(event, deliveries);
    const failed = deliveries.filter((x) => !x.ok);
    if (failed.length) console.warn(`[notify] ${event.type}: ${failed.map((f) => `${f.channel}: ${f.error}`).join('; ')}`);
    return deliveries;
  }

  async function test(id, ownerId, who) {
    const ch = getChannel(id, ownerId);
    const event = {
      type: 'test',
      title: 'Bridgarr test notification',
      body: `If you can read this, “${ch.name}” is set up correctly.`,
      level: 'success',
      source: 'Bridgarr',
      at: new Date().toISOString(),
      userName: who,
    };
    const result = await deliver(ch, event);
    record(event, [result]);
    // Personal channels only get the status back, never the remote server's response body.
    if (!result.ok) throw new HttpError(502, `${ch.name}: ${ownerId ? result.error.replace(/:.*$/s, '') : result.error}`);
    return result;
  }

  // ---------- in-app alerts ----------
  const visible = (u, item) => item.userId === u.id || (u.role === 'admin' && item.type !== 'follow.new');
  function alertsFor(u) {
    const lastRead = d().alertsRead?.[u.id] || '';
    const items = feed.filter((x) => visible(u, x)).slice(0, 50);
    return { items, unread: items.filter((x) => x.at > lastRead).length, lastRead };
  }
  function markRead(u) {
    d().alertsRead ||= {};
    d().alertsRead[u.id] = new Date().toISOString();
    store.save();
    return alertsFor(u);
  }

  return {
    alertsFor,
    markRead,
    listChannels: (ownerId) => channelsFor(ownerId).map(maskChannel),
    saveChannel,
    deleteChannel,
    listRules: () => d().rules,
    saveRule,
    deleteRule,
    getPrefs,
    setPrefs,
    dispatch,
    test,
    log: () => log,
  };
}
