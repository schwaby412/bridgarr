const { chromium } = require('playwright');
(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
  const errors = [];
  page.on('console', m => { if (m.type() === 'error' && !/image\.tmdb|ERR_|Failed to load resource|Permissions policy violation/.test(m.text())) errors.push(m.text()); });
  page.on('pageerror', e => errors.push('PAGEERROR ' + e.message));
  page.on('response', r => { if (r.url().includes('/api/') && r.status() >= 400 && !r.url().includes('/auth/me')) errors.push(`HTTP ${r.status()} ${r.url()}`); });
  const B = 'http://localhost:5056';
  await page.goto(B);
  await page.screenshot({ path: 'shots/00-login.png' });
  await page.fill('input[type=password]', 'letmein');
  await page.click('form button[type=submit]');
  await page.waitForSelector('.rail');
  const pages = ['/', '/search', '/requests', '/library', '/library?type=series', '/activity', '/activity?tab=history', '/calendar', '/health',
    '/settings', '/settings?tab=profiles', '/settings?tab=clients', '/settings?tab=roots', '/settings?tab=subs', '/settings?tab=more'];
  for (const [i, p] of pages.entries()) {
    await page.goto(B + p); await page.waitForTimeout(900);
    const name = `${String(i + 1).padStart(2, '0')}-${p.replace(/[/?=]/g, '_') || 'home'}.png`;
    await page.screenshot({ path: 'shots/' + name, fullPage: true });
  }
  // --- interactions ---
  const toastText = async () => { await page.waitForSelector('.toast', { timeout: 4000 }); const t = await page.locator('.toast').last().innerText(); await page.waitForTimeout(200); return t; };
  await page.goto(B + '/search'); await page.waitForTimeout(600);
  await page.locator('.media-card', { hasText: 'Alien: Romulus' }).getByRole('button', { name: 'Request', exact: true }).click();
  console.log('movie request toast:', await toastText());
  await page.locator('.media-card', { hasText: 'House of the Dragon' }).getByRole('button', { name: 'Request', exact: true }).click();
  await page.waitForSelector('.modal'); await page.waitForTimeout(400);
  await page.screenshot({ path: 'shots/20-tv-request-modal.png' });
  await page.locator('.modal footer .btn.primary').click();
  console.log('tv request toast:', await toastText());
  await page.fill('.search-bar input', 'boys'); await page.press('.search-bar input', 'Enter'); await page.waitForTimeout(600);
  console.log('search results:', await page.locator('.media-card .row-title').allInnerTexts());

  await page.goto(B + '/requests?filter=pending'); await page.waitForTimeout(800);
  await page.locator('.request-row').first().locator('button', { hasText: 'Approve' }).click();
  await page.waitForTimeout(400);
  if (await page.locator('.modal').count()) { await page.locator('.modal li label').first().click(); await page.locator('.modal footer .btn.primary').click(); }
  console.log('approve toast:', await toastText());

  await page.goto(B + '/library'); await page.waitForTimeout(800);
  await page.locator('.media-card', { hasText: 'Past Lives' }).locator('.poster').click();
  await page.waitForSelector('.modal'); await page.waitForTimeout(600);
  await page.screenshot({ path: 'shots/21-library-detail.png' });
  await page.locator('.modal .toggle').first().click();
  console.log('monitor toast:', await toastText());
  await page.locator('.modal button', { hasText: 'Search now' }).click();
  console.log('search cmd toast:', await toastText());
  await page.keyboard.press('Escape');

  await page.goto(B + '/settings?tab=indexers'); await page.waitForTimeout(800);
  await page.locator('tr', { hasText: 'Public Tracker A' }).locator('.toggle').click();
  console.log('indexer toggle toast:', await toastText());
  await page.locator('tr', { hasText: 'Flaky Indexer' }).locator('button', { hasText: 'Test' }).click();
  console.log('indexer test (expected fail) toast:', await toastText());

  await page.goto(B + '/settings?tab=profiles'); await page.waitForTimeout(800);
  await page.locator('.profile-row', { hasText: 'HD-1080p' }).locator('button', { hasText: 'Edit' }).click();
  await page.waitForTimeout(300);
  await page.locator('.editor li', { hasText: 'WEBDL-2160p' }).locator('.toggle').click();
  await page.screenshot({ path: 'shots/22-profile-editor.png', fullPage: true });
  await page.locator('.editor button', { hasText: 'Save profile' }).click();
  console.log('profile save toast:', await toastText());

  await page.goto(B + '/settings?tab=clients'); await page.waitForTimeout(800);
  await page.locator('tr', { hasText: 'SABnzbd' }).locator('button', { hasText: 'Test' }).click();
  console.log('dl client test toast:', await toastText());

  await page.goto(B + '/activity'); await page.waitForTimeout(800);
  await page.locator('tr', { hasText: 'Anora' }).locator('button', { hasText: 'Remove' }).click();
  console.log('queue remove toast:', await toastText());

  // mobile
  const m = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 });
  await m.context().addCookies(await page.context().cookies());
  await m.goto(B + '/'); await m.waitForTimeout(900);
  await m.screenshot({ path: 'shots/30-mobile-home.png', fullPage: true });
  await m.click('.topbar .icon-btn'); await m.waitForTimeout(300);
  await m.screenshot({ path: 'shots/31-mobile-nav.png' });

  const expected = errors.filter(e => !/indexer\/test|downloadclient\/test/.test(e));
  console.log('unexpected errors:', expected.length ? expected : 'none');
  await browser.close();
})();
