// IPv4/IPv6 CIDR matching and client IP resolution (no dependencies).
import net from 'node:net';

function toBigInt(ip) {
  if (ip.startsWith('::ffff:') && net.isIPv4(ip.slice(7))) ip = ip.slice(7);
  if (net.isIPv4(ip)) return { v: 4, n: ip.split('.').reduce((a, o) => (a << 8n) + BigInt(Number(o)), 0n) };
  if (!net.isIPv6(ip)) return null;
  let [head, tail = ''] = ip.split('::');
  const h = head ? head.split(':') : [];
  const t = tail ? tail.split(':') : [];
  // embedded IPv4 at the end
  const last = (t.length ? t : h)[(t.length ? t : h).length - 1];
  if (last && net.isIPv4(last)) {
    const arr = t.length ? t : h;
    const v4 = last.split('.').map(Number);
    arr.splice(arr.length - 1, 1, ((v4[0] << 8) | v4[1]).toString(16), ((v4[2] << 8) | v4[3]).toString(16));
  }
  const fill = ip.includes('::') ? Array(8 - h.length - t.length).fill('0') : [];
  const parts = [...h, ...fill, ...t];
  return { v: 6, n: parts.reduce((a, p) => (a << 16n) + BigInt(parseInt(p || '0', 16)), 0n) };
}

export function inCidr(ip, cidr) {
  const [range, bitsStr] = cidr.split('/');
  const a = toBigInt(ip);
  const b = toBigInt(range);
  if (!a || !b || a.v !== b.v) return false;
  const total = a.v === 4 ? 32 : 128;
  const bits = bitsStr === undefined ? total : Number(bitsStr);
  if (!(bits >= 0 && bits <= total)) return false;
  const shift = BigInt(total - bits);
  return a.n >> shift === b.n >> shift;
}

export const inAny = (ip, cidrs) => !!ip && cidrs.some((c) => inCidr(ip, c));

/** The real client IP: X-Forwarded-For is only believed when the direct peer is a trusted proxy. */
export function clientIp(req, trustedProxies) {
  const peer = req.socket.remoteAddress || '';
  if (trustedProxies.length && inAny(peer, trustedProxies)) {
    const xff = String(req.headers['x-forwarded-for'] || '').split(',').map((s) => s.trim()).filter(Boolean);
    // Walk from the right, skipping our own proxies.
    for (let i = xff.length - 1; i >= 0; i--) if (!inAny(xff[i], trustedProxies)) return xff[i];
    return xff[0] || peer;
  }
  return peer;
}
