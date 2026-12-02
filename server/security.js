// Request hardening: CSRF/origin checks, Host allowlist (DNS-rebinding), security headers,
// login rate limiting and an SSRF guard for user-supplied notification URLs.
import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import net from 'node:net';
import { inAny } from './ip.js';

// ---------- origin / host ----------
const hostOf = (req, cfg) => {
  // Behind a trusted reverse proxy, the public host may arrive as X-Forwarded-Host.
  const fwd = req.headers['x-forwarded-host'];
  if (fwd && cfg.auth.trustedProxies.length && inAny(req.socket.remoteAddress || '', cfg.auth.trustedProxies)) return String(fwd).split(',')[0].trim().toLowerCase();
  return String(req.headers.host || '').toLowerCase();
};

/** Requests whose Host isn't allowed are rejected (stops DNS-rebinding attacks). Empty list = allow any. */
export function hostAllowed(req, cfg) {
  if (!cfg.allowedHosts.length) return true;
  const host = hostOf(req, cfg);
  const bare = host.replace(/:\d+$/, '');
  return cfg.allowedHosts.some((h) => h === host || h === bare);
}

/**
 * Cross-site request forgery guard for state-changing API calls. Browsers always send Origin
 * (and usually Sec-Fetch-Site) on cross-origin POST/PUT/PATCH/DELETE; non-browser clients
 * (webhooks, curl) don't, and can't ride on a user's cookie anyway.
 */
export function sameOriginWrite(req, cfg) {
  const site = req.headers['sec-fetch-site'];
  if (site && site !== 'same-origin' && site !== 'none') {
    // 'same-site' is rejected too: other apps on the same host/IP but a different port count as same-site.
    const origin = req.headers.origin;
    if (!(origin && cfg.allowedOrigins.includes(origin.toLowerCase()))) return false;
  }
  const origin = req.headers.origin;
  if (!origin || origin === 'null') return !origin; // literal "null" origin (sandboxed iframes, file://) is refused
  let o;
  try {
    o = new URL(origin);
  } catch {
    return false;
  }
  if (cfg.allowedOrigins.includes(o.origin.toLowerCase())) return true;
  return o.host.toLowerCase() === hostOf(req, cfg);
}

/** Should the session cookie get the Secure flag for this request? */
export function isHttps(req, cfg) {
  if (cfg.secureCookies || req.socket.encrypted) return true;
  const proto = req.headers['x-forwarded-proto'];
  return Boolean(proto && cfg.auth.trustedProxies.length && inAny(req.socket.remoteAddress || '', cfg.auth.trustedProxies) && String(proto).split(',')[0].trim() === 'https');
}

// ---------- headers ----------
export function securityHeaders({ inlineScriptHashes = [] } = {}) {
  const csp = [
    "default-src 'self'",
    `script-src 'self' ${inlineScriptHashes.map((h) => `'sha256-${h}'`).join(' ')}`.trim(),
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: https: http:",
    "connect-src 'self'",
    "frame-src https://www.youtube-nocookie.com https://www.youtube.com",
    "font-src 'self' data:",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; ');
  return {
    'Content-Security-Policy': csp,
    'X-Frame-Options': 'DENY',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'same-origin',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()',
    'Cross-Origin-Opener-Policy': 'same-origin-allow-popups',
  };
}
export const sha256b64 = (s) => crypto.createHash('sha256').update(s).digest('base64');

// ---------- login rate limiting ----------
export function createLimiter({ max = 5, windowMs = 15 * 60 * 1000 } = {}) {
  const hits = new Map(); // key -> [timestamps]
  const prune = (key) => {
    const list = (hits.get(key) || []).filter((t) => Date.now() - t < windowMs);
    if (list.length) hits.set(key, list);
    else hits.delete(key);
    return list;
  };
  setInterval(() => [...hits.keys()].forEach(prune), windowMs).unref?.();
  return {
    blocked: (key) => prune(key).length >= max,
    fail: (key) => hits.set(key, [...prune(key), Date.now()]),
    reset: (key) => hits.delete(key),
    retryAfterSec: (key) => {
      const list = prune(key);
      return list.length ? Math.ceil((windowMs - (Date.now() - list[0])) / 1000) : 0;
    },
  };
}

// ---------- SSRF guard ----------
const PRIVATE = [
  '0.0.0.0/8', '10.0.0.0/8', '100.64.0.0/10', '127.0.0.0/8', '169.254.0.0/16', '172.16.0.0/12', '192.0.0.0/24',
  '192.168.0.0/16', '198.18.0.0/15', '224.0.0.0/4', '240.0.0.0/4', '::/128', '::1/128', 'fc00::/7', 'fe80::/10', 'ff00::/8',
];
export const isPrivateIp = (ip) => inAny(ip, PRIVATE);

/** Throws unless url is http(s) and every address it resolves to is public. */
export async function assertPublicUrl(raw) {
  let u;
  try {
    u = new URL(raw);
  } catch {
    throw Object.assign(new Error('Not a valid URL'), { status: 400 });
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') throw Object.assign(new Error('Only http(s) URLs are allowed'), { status: 400 });
  if (u.username || u.password) throw Object.assign(new Error('URLs with embedded credentials are not allowed'), { status: 400 });
  const host = u.hostname.replace(/^\[|\]$/g, '');
  const addrs = net.isIP(host) ? [host] : (await dns.lookup(host, { all: true }).catch(() => [])).map((a) => a.address);
  if (!addrs.length) throw Object.assign(new Error(`Can't resolve ${host}`), { status: 400 });
  if (addrs.some(isPrivateIp))
    throw Object.assign(new Error(`${host} is a private/local address. Personal channels must point at public services; ask an admin to add a shared channel instead.`), { status: 400 });
}

// ---------- security check (Health page) ----------
const PRIVATE_HOST = /^(localhost|.*\.(local|lan|home|home\.arpa|internal|localdomain))$/i;
function isLocalName(bare) {
  const h = bare.replace(/^\[|\]$/g, '');
  if (net.isIP(h)) return isPrivateIp(h);
  return PRIVATE_HOST.test(h) || !h.includes('.');
}
const cidrBits = (c) => {
  const [range, bits] = c.split('/');
  return bits === undefined ? (net.isIPv6(range) ? 128 : 32) : Number(bits);
};

/** What an admin should fix before people reach Bridgarr from the internet, judged from this very request. */
export function securityReport(req, cfg, { inviteBaseUrl = '' } = {}) {
  const host = hostOf(req, cfg);
  const bare = host.replace(/:\d+$/, '').replace(/^\[(.*)\]$/, '$1');
  const local = isLocalName(bare);
  const https = isHttps(req, cfg);
  const peer = (req.socket.remoteAddress || '').replace(/^::ffff:/, '');
  const viaProxy = Boolean(req.headers['x-forwarded-for'] || req.headers['x-forwarded-proto'] || req.headers['cf-connecting-ip']);
  const trusted = cfg.auth.trustedProxies.length > 0 && inAny(peer, cfg.auth.trustedProxies);
  const items = [];
  const add = (level, title, detail, fix) => items.push({ level, title, detail, fix: fix || null });

  if (viaProxy && !trusted)
    add('warn', "Bridgarr doesn't trust your reverse proxy yet",
      `Requests arrive through a proxy at ${peer}, but it isn't in trustedProxies. Bridgarr sees every visitor as that one address, so one person's wrong passwords lock everyone out, and it can't tell the visitor used HTTPS.`,
      `Add  "trustedProxies": ["${peer}"]  to the "auth" section of config.json, or set TRUSTED_PROXIES=${peer}, then restart Bridgarr.`);
  else if (trusted) add('ok', 'Reverse proxy trusted', `Requests from ${peer} are trusted, so Bridgarr sees each visitor's real address.`);

  if (https) add('ok', 'Encrypted connection (HTTPS)', 'Sign-in cookies are marked Secure and only sent over HTTPS.');
  else if (local) add('info', 'Plain HTTP on your home network', 'Fine at home. Before friends reach Bridgarr from outside, put it behind HTTPS (see the remote access guide).');
  else
    add('bad', "This address isn't private, but the connection isn't encrypted",
      `${host} looks like an internet address, and this page was loaded over plain HTTP. Sign-in cookies and the API keys in Settings could be read on the way.`,
      'Put Bridgarr behind HTTPS: Cloudflare Tunnel, or a reverse proxy such as Caddy or Nginx Proxy Manager.');

  if (!local && !cfg.allowedHosts.length)
    add('warn', 'Bridgarr answers to any host name',
      'Limiting it to your own address blocks DNS-rebinding attacks from malicious websites.',
      `Add  "allowedHosts": ["${bare}"]  to config.json (keep your home addresses too, e.g. "192.168.1.10:5150"), or set ALLOWED_HOSTS, then restart Bridgarr.`);
  else if (cfg.allowedHosts.length) add('ok', 'Host names limited', `Bridgarr only answers to: ${cfg.allowedHosts.join(', ')}.`);

  if (cfg.auth.localAdminPassword && cfg.auth.localAdminPassword.length < 12)
    add('warn', 'The admin password is short', 'Anyone who can reach Bridgarr can try it (5 tries per 15 minutes).', 'Use at least 12 characters for localAdminPassword, or remove it if you always sign in with Plex.');

  if (cfg.sessionSecret.length < 24 || /change|secret|example|password/i.test(cfg.sessionSecret))
    add('warn', 'Weak session secret', 'Anyone who guesses it could forge a sign-in.', 'Delete sessionSecret from config.json (Bridgarr then generates a strong one), or set a long random value.');

  if (cfg.auth.trustedHeader && cfg.auth.trustedProxies.some((c) => cidrBits(c) < 16))
    add('bad', 'Single sign-on trusts a very wide range',
      `trustedProxies includes ${cfg.auth.trustedProxies.filter((c) => cidrBits(c) < 16).join(', ')}. Anything in that range can sign in as anyone by sending the ${cfg.auth.trustedHeader} header.`,
      "Narrow trustedProxies to your proxy's own address.");

  if (cfg.auth.trustedNetworks.length)
    add('info', 'Some networks skip sign-in', `Visitors from ${cfg.auth.trustedNetworks.join(', ')} are signed in automatically as ${cfg.auth.trustedNetworkUser}.`);

  if (inviteBaseUrl) {
    try {
      const u = new URL(inviteBaseUrl);
      if (u.protocol !== 'https:' && !isLocalName(u.hostname)) add('warn', 'Invite links use plain HTTP', `Invite links start with ${inviteBaseUrl}.`, 'Change "Invite links start with" (Settings → Invites) to your https:// address.');
    } catch {
      /* ignore */
    }
  }
  const order = { bad: 0, warn: 1, info: 2, ok: 3 };
  items.sort((a, b) => order[a.level] - order[b.level]);
  return { host, https, local, items };
}
