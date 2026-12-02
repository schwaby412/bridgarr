// Makes the README banner and screenshots in docs/images from the demo setup.
// Run with: npm run screenshots   (needs Playwright)
const { chromium } = require('playwright');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const B = 'http://localhost:5056';
const FRESH = 'http://localhost:5058';
const TT = 'http://localhost:6098';
const OUT = path.join(__dirname, '../../docs/images');
const ROOT = path.join(__dirname, '../..');
const hmac = (s) => crypto.createHmac('sha256', 'test-secret-123').update(s).digest('base64url');
const pinCookie = (id) => 'bridge_pin=' + encodeURIComponent(id + '.' + hmac('pin:' + id));
const SCALE = 1.5;

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch();
  const errors = [];
  const login = async (id) => {
    const r = await fetch(B + '/api/auth/plex/check', { method: 'POST', headers: { 'content-type': 'application/json', cookie: pinCookie(id) }, body: JSON.stringify({ id }) });
    return r.headers.get('set-cookie').split(';')[0];
  };
  const cookie = await login('steve');
  const api = (p, method = 'GET', body) => fetch(B + '/api' + p, { method, headers: { 'content-type': 'application/json', cookie, origin: B }, body: body ? JSON.stringify(body) : undefined }).then((x) => x.json());
  await api('/me/prefs', 'PUT', { theme: 'dark', accent: 'amber', autoplayTrailers: false });

  const ctxFor = async (vp, { withCookie = true, scheme = 'dark', mobile = false } = {}) => {
    const ctx = await browser.newContext({ viewport: vp, colorScheme: scheme, deviceScaleFactor: mobile ? 3 : SCALE, isMobile: mobile, hasTouch: mobile });
    if (withCookie) {
      const [name, value] = cookie.split('=');
      await ctx.addCookies([{ name, value, url: B }]);
    }
    await ctx.route(/youtube(-nocookie)?\.com/, (r) => r.abort()); // keep the backdrop art instead of a trailer
    return ctx;
  };
  const page = async (ctx) => {
    const p = await ctx.newPage();
    p.on('pageerror', (e) => errors.push('PAGEERROR ' + e.message));
    return p;
  };
  const shot = (p, name, opts = {}) => p.screenshot({ path: path.join(OUT, `${name}.jpg`), type: 'jpeg', quality: 86, ...opts });

  // ---- desktop, dark ----
  const ctx = await ctxFor({ width: 1440, height: 900 });
  const p = await page(ctx);
  await p.goto(B + '/explore'); await p.waitForTimeout(4500);
  await shot(p, 'explore');
  await p.goto(B + '/title/movie/693134'); await p.waitForTimeout(4000);
  await shot(p, 'title');
  await p.goto(B + '/library'); await p.waitForTimeout(2500);
  await shot(p, 'library');
  await p.goto(B + '/'); await p.waitForTimeout(2500);
  await shot(p, 'dashboard');
  await p.goto(B + '/requests'); await p.waitForTimeout(2000);
  await shot(p, 'requests');

  // invites: connect the demo Plex server, then create a link through the form
  await fetch(TT + '/plexpin?id=steve');
  await api('/invites/plex/connect', 'POST');
  await api('/invites/plex/check', 'POST');
  await fetch(TT + '/plexpin?id=x');
  await api('/invites', 'POST', { label: 'The Johnsons', maxUses: 5, accessDays: 30, contentLimit: 2 });
  await api('/invites/settings', 'PUT', { inviteBaseUrl: 'https://bridgarr.example.com' });
  await api('/invites/settings', 'PUT', { houseRules: 'Please don’t share your account outside the family.\nAsk before requesting whole box sets.\nIf something won’t play, use Report a problem on the title.' });
  await p.goto(B + '/settings?tab=invites'); await p.waitForTimeout(1200);
  await p.fill('.invite-form input', 'Mom and Dad');
  await p.locator('.invite-form .chip', { hasText: 'Movies' }).first().click();
  await p.locator('.invite-form .chip', { hasText: 'TV Shows' }).click();
  await p.locator('.invite-form select').nth(0).selectOption('2');
  await p.locator('.invite-form select').nth(2).selectOption('90');
  await p.locator('.invite-form .toggle', { hasText: 'Allow downloads' }).click();
  await p.click('text=Create invite link'); await p.waitForTimeout(1000);
  const code = (await p.locator('.ticket-code').innerText()).replace(/\s/g, '');
  await p.evaluate(() => window.scrollTo(0, 0)); await p.waitForTimeout(500);
  await shot(p, 'invite-link');

  // the friend's side: join page and welcome
  const fctx = await ctxFor({ width: 1440, height: 900 }, { withCookie: false });
  const f = await page(fctx);
  await f.goto(B + '/join/' + code); await f.waitForTimeout(1500);
  await shot(f, 'join');
  await fctx.addCookies([{ name: 'bridge_join', value: encodeURIComponent(`newfriend.${code}.${hmac(`join:newfriend:${code}`)}`), url: B + '/api/join' }]);
  await f.evaluate(async (c) => fetch(`/api/join/${c}/check`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: 'newfriend' }) }), code);
  await f.goto(B + '/welcome'); await f.waitForTimeout(2500);
  await shot(f, 'welcome');
  await f.click('text=Next'); await f.waitForTimeout(700);
  await shot(f, 'welcome-devices');

  // health with the security check
  await p.goto(B + '/health'); await p.waitForTimeout(2500);
  await shot(p, 'health');

  // ---- light theme ----
  await api('/me/prefs', 'PUT', { theme: 'light', accent: 'cyan' });
  const lctx = await ctxFor({ width: 1440, height: 900 }, { scheme: 'light' });
  const l = await page(lctx);
  await l.goto(B + '/title/tv/95396'); await l.waitForTimeout(4000);
  await shot(l, 'title-light');
  await api('/me/prefs', 'PUT', { theme: 'dark', accent: 'amber' });

  // ---- first-run setup on the fresh instance ----
  const code2 = fs.readFileSync(path.join(process.env.BRIDGE_TEST_TMP, 'fresh/setup-code.txt'), 'utf8').match(/code: (\w+)/)[1];
  const sctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark', deviceScaleFactor: SCALE });
  const s = await sctx.newPage();
  await s.goto(FRESH + '/'); await s.waitForTimeout(1000);
  await s.fill('.setup-code', code2.slice(0, 5));
  await shot(s, 'setup-code');
  await sctx.addCookies([{ name: 'bridge_setup', value: encodeURIComponent(`steve.${hmac('setup:steve')}`), url: FRESH + '/api/setup' }]);
  await s.evaluate(async (c) => fetch('/api/setup/plex/check', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: 'steve', code: c }) }), code2);
  await s.goto(FRESH + '/'); await s.waitForTimeout(1500);
  await s.fill('.app-form input >> nth=0', 'http://192.168.1.20:5055');
  await s.fill('.app-form input >> nth=1', 'OVERSEERRKEY');
  await s.evaluate(() => {
    // Show a passing test result without a real Overseerr at that address.
    const form = document.querySelector('.app-form');
    const ok = document.createElement('div');
    ok.className = 'test-result ok';
    ok.textContent = '✓  Connected to Overseerr 1.33.2 (12 ms)';
    form.insertBefore(ok, form.querySelector('.row.gap.wrap'));
  });
  await s.waitForTimeout(300);
  await shot(s, 'setup-apps');

  // ---- phones ----
  const mctx = await ctxFor({ width: 390, height: 844 }, { mobile: true });
  const m = await page(mctx);
  await m.goto(B + '/explore'); await m.waitForTimeout(4500);
  await m.screenshot({ path: path.join(OUT, 'm-explore.png') });
  await m.goto(B + '/title/movie/693134'); await m.waitForTimeout(3500);
  await m.screenshot({ path: path.join(OUT, 'm-title.png') });
  const mf = await page(await ctxFor({ width: 390, height: 844 }, { withCookie: false, mobile: true }));
  await mf.context().addCookies(await fctx.cookies());
  await mf.goto(B + '/welcome'); await mf.waitForTimeout(2500);
  await mf.screenshot({ path: path.join(OUT, 'm-welcome.png') });

  // ---- banner and phone collage (rendered from local HTML) ----
  const b64 = (file) => fs.readFileSync(file).toString('base64');
  const anton = b64(path.join(ROOT, 'web/fonts/anton.woff'));
  const dmsans = b64(path.join(ROOT, 'web/fonts/dmsans.woff'));
  const fonts = `@font-face{font-family:Anton;src:url(data:font/woff;base64,${anton})}@font-face{font-family:DM Sans;src:url(data:font/woff;base64,${dmsans});font-weight:100 1000}`;
  const trending = (await api('/svc/overseerr/discover/trending')).results.slice(0, 12);
  const posters = [];
  for (const t of trending) {
    const r = await fetch(`${B}/api/img/t/p/w342${t.posterPath}`, { headers: { cookie } });
    posters.push(`data:image/png;base64,${Buffer.from(await r.arrayBuffer()).toString('base64')}`);
  }
  const logo = `<svg width="84" height="84" viewBox="0 0 32 32"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#f2b450"/><stop offset="1" stop-color="#9a6a1f"/></linearGradient></defs><rect width="32" height="32" rx="9" fill="url(#g)"/><path d="M6 21h20M9 21v-5.5a7 7 0 0 1 14 0V21M16 8.5V21" stroke="#fff" stroke-width="2.4" fill="none" stroke-linecap="round"/></svg>`;
  const bp = await browser.newPage({ viewport: { width: 1280, height: 400 }, deviceScaleFactor: 2 });
  await bp.setContent(`<!doctype html><html><head><style>${fonts}
    *{margin:0;box-sizing:border-box} body{width:1280px;height:400px;overflow:hidden;background:#16171b;font-family:'DM Sans';color:#eceae6;position:relative}
    .glow{position:absolute;inset:0;background:radial-gradient(60% 90% at 18% 40%,rgba(242,180,80,.34),transparent 70%),radial-gradient(50% 80% at 62% 85%,rgba(92,200,224,.16),transparent 70%)}
    .wall{position:absolute;right:-60px;top:-90px;width:640px;display:grid;grid-template-columns:repeat(4,1fr);gap:14px;transform:rotate(-8deg);opacity:.9;
      -webkit-mask:linear-gradient(90deg,transparent 0,#000 38%);}
    .wall img{width:100%;aspect-ratio:2/3;object-fit:cover;border-radius:8px;box-shadow:0 10px 30px rgba(0,0,0,.45)}
    .shade{position:absolute;inset:0;background:linear-gradient(90deg,#16171b 0,#16171b 34%,rgba(22,23,27,.55) 62%,rgba(22,23,27,.15) 100%)}
    .txt{position:absolute;left:72px;top:0;bottom:0;display:flex;flex-direction:column;justify-content:center;gap:14px}
    .mark{display:flex;align-items:center;gap:22px}
    h1{font-family:Anton;font-weight:400;font-size:132px;line-height:.86;letter-spacing:.01em;text-transform:uppercase}
    p{font-size:26px;color:#c9c6c0;max-width:560px;line-height:1.35}
  </style></head><body><div class="glow"></div><div class="wall">${[...posters, ...posters].slice(0, 16).map((src) => `<img src="${src}">`).join('')}</div><div class="shade"></div>
  <div class="txt"><div class="mark">${logo}<h1>Bridgarr</h1></div><p>One app for your Plex server. Request, manage the *arr apps and invite friends.</p></div></body></html>`);
  await bp.waitForTimeout(500);
  await bp.screenshot({ path: path.join(OUT, 'banner.png') });

  const phones = ['m-explore', 'm-title', 'm-welcome'].map((n) => `data:image/png;base64,${b64(path.join(OUT, `${n}.png`))}`);
  const cp = await browser.newPage({ viewport: { width: 1400, height: 940 }, deviceScaleFactor: 1 });
  await cp.setContent(`<!doctype html><html><head><style>*{margin:0} body{width:1400px;height:940px;background:#16171b;display:flex;gap:56px;align-items:center;justify-content:center;
    background-image:radial-gradient(60% 70% at 50% 40%,rgba(242,180,80,.18),transparent 70%)}
    img{width:360px;border-radius:44px;border:10px solid #2b2c32;box-shadow:0 30px 60px rgba(0,0,0,.5)}</style></head>
    <body>${phones.map((src) => `<img src="${src}">`).join('')}</body></html>`);
  await cp.waitForTimeout(300);
  await cp.screenshot({ path: path.join(OUT, 'phones.jpg'), type: 'jpeg', quality: 88 });
  for (const n of ['m-explore', 'm-title', 'm-welcome']) fs.rmSync(path.join(OUT, `${n}.png`));

  console.log('written:', fs.readdirSync(OUT).join(', '));
  console.log(errors.length ? 'unexpected errors: [' + errors.join(' | ') + ']' : 'unexpected errors: none');
  await browser.close();
})();
