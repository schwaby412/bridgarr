// Tautulli watch status: title page, library marks/filter, requests badges, stats + cleanup.
const { chromium } = require('playwright');
const crypto = require('crypto');
const B = 'http://localhost:5056';
const pinCookie = (id) => 'bridge_pin=' + encodeURIComponent(id + '.' + crypto.createHmac('sha256', 'test-secret-123').update('pin:' + id).digest('base64url'));
const check = (label, ok) => console.log(`${ok ? 'PASS' : 'FAIL'} ${label}`);
async function login(browser, who) {
  const r = await fetch(B + '/api/auth/plex/check', { method: 'POST', headers: { 'content-type': 'application/json', cookie: pinCookie(who) }, body: JSON.stringify({ id: who }) });
  const cookie = r.headers.get('set-cookie').split(';')[0];
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark' });
  const [name, value] = cookie.split('=');
  await ctx.addCookies([{ name, value, url: B }]);
  return ctx;
}
(async () => {
  const browser = await chromium.launch();
  const errors = [];
  const watchErrors = (p) => {
    p.on('pageerror', (e) => errors.push('PAGEERROR ' + e.message));
    p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|Permissions policy violation/.test(m.text())) errors.push(m.text()); });
  };
  const ctx = await login(browser, 'steve');
  const p = await ctx.newPage(); watchErrors(p);

  // Nav shows Stats when Tautulli is connected
  await p.goto(B + '/'); await p.waitForTimeout(1200);
  check('Stats in nav', (await p.locator('a[href="/stats"]').count()) > 0);

  // Title page watch line
  await p.goto(B + '/title/movie/693134'); await p.waitForTimeout(1800);
  const line = await p.locator('.watch-line').innerText().catch(() => '');
  console.log('title watch line:', JSON.stringify(line));
  check('title page says watched', /watched/i.test(line));
  await p.screenshot({ path: 'shots/w-title.png' });

  // Library marks + filter
  await p.goto(B + '/library'); await p.waitForTimeout(1800);
  const marks = await p.locator('.watch-mark').count();
  console.log('library watch marks:', marks);
  check('library shows watched marks', marks > 0);
  await p.screenshot({ path: 'shots/w-library.png' });

  // Requests badges
  await p.goto(B + '/requests'); await p.waitForTimeout(1800);
  const badges = await p.locator('.request-row').filter({ hasText: /watched|not watched|episodes|in progress/i }).count();
  console.log('request rows with watch info:', badges);
  check('requests show watch status', badges > 0);
  await p.screenshot({ path: 'shots/w-requests.png' });

  // Stats page
  await p.goto(B + '/stats'); await p.waitForTimeout(2200);
  check('stats: top titles', (await p.locator('.top-title').count()) > 0);
  check('stats: people (admin)', (await p.locator('.people-list li').count()) > 0);
  check('stats: my numbers', (await p.locator('.my-num').count()) > 0);
  await p.screenshot({ path: 'shots/w-stats.png', fullPage: true });

  // Cleanup
  const find = p.locator('button', { hasText: 'Find titles' });
  check('cleanup visible for admin', (await find.count()) === 1);
  if (await find.count()) {
    await find.click(); await p.waitForTimeout(1500);
    const rows = await p.locator('.cleanup tbody tr, table tbody tr').count();
    console.log('cleanup rows:', rows);
    check('cleanup finds titles', rows > 0);
    await p.locator('.cleanup, table').first().scrollIntoViewIfNeeded().catch(() => {});
    await p.screenshot({ path: 'shots/w-cleanup.png' });
  }

  // Health: Tautulli version + update
  await p.goto(B + '/health'); await p.waitForTimeout(2200);
  const upd = await p.locator('.card', { hasText: 'Updates' }).locator('.list-row', { hasText: 'Tautulli' }).innerText().catch(() => '');
  console.log('health updates row:', JSON.stringify(upd));
  check('health shows Tautulli update', /v2\.15\.1/.test(upd) && /Update/.test(upd));
  const baz = await p.locator('.card', { hasText: 'Updates' }).locator('.list-row', { hasText: 'Bazarr' }).innerText().catch(() => '');
  console.log('health bazarr row:', JSON.stringify(baz));
  check('health shows Bazarr update (skipping betas)', /v1\.5\.1/.test(baz) && /Update: 1\.5\.2/.test(baz));
  await p.locator('.card', { hasText: 'Updates' }).scrollIntoViewIfNeeded();
  await p.screenshot({ path: 'shots/w-health.png' });

  // Regular user: no people list, no cleanup
  const ctx2 = await login(browser, 'jamie');
  const q = await ctx2.newPage(); watchErrors(q);
  await q.goto(B + '/stats'); await q.waitForTimeout(2000);
  check('user: no people list', (await q.locator('.people-list').count()) === 0);
  check('user: no cleanup', (await q.locator('button', { hasText: 'Find titles' }).count()) === 0);
  check('user: sees own numbers', (await q.locator('.my-num').count()) > 0);
  await q.screenshot({ path: 'shots/w-stats-user.png', fullPage: true });

  console.log(errors.length ? 'unexpected errors: [' + errors.join(' | ') + ']' : 'unexpected errors: none');
  await browser.close();
})();
