// Minimal HTTP plumbing so the server has zero runtime dependencies.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(body) });
  res.end(body);
}

export async function readBody(req, limit = 2 * 1024 * 1024) {
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > limit) throw Object.assign(new Error('Body too large'), { status: 413 });
    chunks.push(c);
  }
  const raw = Buffer.concat(chunks).toString('utf8');
  if (!raw) return undefined;
  try {
    return JSON.parse(raw);
  } catch {
    throw Object.assign(new Error('Invalid JSON'), { status: 400 });
  }
}

// ---- signed cookie session (stateless) ----
export function createSessions({ secret, name = 'bridge', maxAgeSec = 30 * 24 * 3600, secure = false }) {
  const sign = (data) => crypto.createHmac('sha256', secret).update(data).digest('base64url');

  function read(req) {
    const header = req.headers.cookie || '';
    const match = header.split(/;\s*/).find((c) => c.startsWith(`${name}=`));
    if (!match) return null;
    const [data, sig] = match.slice(name.length + 1).split('.');
    if (!data || !sig) return null;
    const expected = sign(data);
    if (sig.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null;
    try {
      const obj = JSON.parse(Buffer.from(data, 'base64url').toString('utf8'));
      if (obj.exp && obj.exp < Date.now()) return null;
      return obj.user || null;
    } catch {
      return null;
    }
  }

  function write(res, user, opts = {}) {
    const attrs = ['Path=/', 'HttpOnly', 'SameSite=Lax'];
    if (secure || opts.secure) attrs.push('Secure');
    if (!user) {
      res.setHeader('Set-Cookie', `${name}=; ${attrs.join('; ')}; Max-Age=0`);
      return;
    }
    const data = Buffer.from(JSON.stringify({ user, exp: Date.now() + maxAgeSec * 1000 })).toString('base64url');
    res.setHeader('Set-Cookie', `${name}=${data}.${sign(data)}; ${attrs.join('; ')}; Max-Age=${maxAgeSec}`);
  }

  return { read, write };
}

// ---- static files with SPA fallback ----
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json',
  '.map': 'application/json',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.txt': 'text/plain; charset=utf-8',
};

/** Base64 SHA-256 hashes of inline <script> blocks in index.html, for the Content-Security-Policy. */
export function inlineScriptHashes(root) {
  const index = path.join(root, 'index.html');
  if (!fs.existsSync(index)) return [];
  const html = fs.readFileSync(index, 'utf8');
  return [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => crypto.createHash('sha256').update(m[1]).digest('base64'));
}

// app.js and app.css keep the same names from build to build, so index.html points at them with a
// ?v=<content hash>. Browsers and proxies (Cloudflare) can then keep each version forever and still
// pick up a new one straight after an update.
const ASSETS = ['/assets/app.js', '/assets/app.css'];

export function serveStatic(root) {
  const index = path.join(root, 'index.html');
  let indexCache = { key: '', html: null };
  const stamp = (f) => {
    try {
      const st = fs.statSync(path.join(root, f));
      return `${st.mtimeMs}:${st.size}`;
    } catch {
      return 'missing';
    }
  };
  function versionedIndex() {
    const key = [index, ...ASSETS].map((f) => stamp(f === index ? 'index.html' : f)).join('|');
    if (indexCache.key !== key) {
      let html = fs.readFileSync(index, 'utf8');
      for (const a of ASSETS) {
        const file = path.join(root, a);
        if (!fs.existsSync(file)) continue;
        const v = crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex').slice(0, 10);
        html = html.split(`"${a}"`).join(`"${a}?v=${v}"`);
      }
      indexCache = { key, html: Buffer.from(html) };
    }
    return indexCache.html;
  }

  return (req, res) => {
    if (!fs.existsSync(index)) {
      res.writeHead(503, { 'Content-Type': 'text/plain' });
      return res.end('Front end not built. Run: npm run build');
    }
    let url;
    let urlPath;
    try {
      url = new URL(req.url, 'http://x');
      urlPath = decodeURIComponent(url.pathname);
    } catch {
      res.writeHead(400, { 'Content-Type': 'text/plain' });
      return res.end('Bad request');
    }
    const file = path.normalize(path.join(root, urlPath));
    const inside = file.startsWith(root + path.sep);
    const target = inside && fs.existsSync(file) && fs.statSync(file).isFile() ? file : index;
    const ext = path.extname(target);
    if (target === index) {
      const body = versionedIndex();
      res.writeHead(200, { 'Content-Type': MIME['.html'], 'Content-Length': body.length, 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' });
      return res.end(body);
    }
    const versioned = ASSETS.includes(urlPath) && url.searchParams.has('v');
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      // Unversioned app.js/app.css (an old cached index.html asking) must never be kept stale.
      'Cache-Control': versioned ? 'public, max-age=31536000, immutable' : ASSETS.includes(urlPath) ? 'no-cache' : 'public, max-age=3600',
      'X-Content-Type-Options': 'nosniff',
    });
    fs.createReadStream(target).pipe(res);
  };
}
