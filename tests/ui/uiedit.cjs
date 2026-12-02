// Edit a pending request from the Requests page.
const { chromium } = require('playwright');
const crypto = require('crypto');
const B = 'http://localhost:5056';
const pinCookie = (id) => 'bridge_pin=' + encodeURIComponent(id + '.' + crypto.createHmac('sha256', 'test-secret-123').update('pin:' + id).digest('base64url'));
(async () => {
  const browser = await chromium.launch();
  const errors = [];
  const r = await fetch(B + '/api/auth/plex/check', { method: 'POST', headers: { 'content-type': 'application/json', cookie: pinCookie('steve') }, body: JSON.stringify({ id: 'steve' }) });
  const cookie = r.headers.get('set-cookie').split(';')[0];
  await fetch(B + '/api/svc/overseerr/request', { method: 'POST', headers: { 'content-type': 'application/json', cookie, origin: B }, body: JSON.stringify({ mediaType: 'tv', mediaId: 95396, seasons: [1, 2] }) });
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark' });
  const [name, value] = cookie.split('=');
  await ctx.addCookies([{ name, value, url: B }]);
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errors.push('PAGEERROR ' + e.message));
  p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|Permissions policy violation/.test(m.text())) errors.push(m.text()); });
  await p.goto(B + '/requests?filter=pending'); await p.waitForTimeout(1500);
  const rows = p.locator('.request-row', { has: p.locator('button', { hasText: 'Edit' }) });
  console.log('pending rows with Edit:', await rows.count());
  // movie: change profile and requester
  await rows.last().locator('button', { hasText: 'Edit' }).click(); await p.waitForTimeout(800);
  await p.screenshot({ path: 'shots/e-movie.png' });
  await p.locator('.modal select').first().selectOption({ label: 'steve' });
  await p.locator('.modal .chip', { hasText: '4K' }).click(); await p.waitForTimeout(200);
  console.log('4K note shown:', await p.locator('.modal', { hasText: 'makes a new 4K request' }).count() === 1);
  await p.screenshot({ path: 'shots/e-movie-4k.png' });
  await p.locator('.modal .chip', { hasText: 'Standard' }).click();
  await p.locator('.modal label', { hasText: 'Quality profile' }).locator('select').selectOption({ label: 'Any' });
  await p.click('.modal button:has-text("Save changes")'); await p.waitForTimeout(900);
  console.log('toast:', await p.locator('.toast').last().innerText().catch(() => ''));
  // TV: seasons
  await p.goto(B + '/requests?filter=pending'); await p.waitForTimeout(1200);
  await p.locator('.request-row', { hasText: 'Seasons 1, 2' }).locator('button', { hasText: 'Edit' }).click(); await p.waitForTimeout(800);
  await p.locator('.modal .chip', { hasText: 'Season 3' }).click();
  await p.screenshot({ path: 'shots/e-tv.png' });
  await p.click('.modal button:has-text("Save changes")'); await p.waitForTimeout(1000);
  console.log('tv row now:', await p.locator('.request-row', { hasText: 'Seasons 1, 2, 3' }).count() === 1);
  console.log(errors.length ? 'unexpected errors: [' + errors.join(' | ') + ']' : 'unexpected errors: none');
  await browser.close();
})();
