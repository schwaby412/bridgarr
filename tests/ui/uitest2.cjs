const { chromium } = require('playwright');
const pinCookie=(id)=>'bridge_pin='+encodeURIComponent(id+'.'+require('crypto').createHmac('sha256','test-secret-123').update('pin:'+id).digest('base64url'));

(async () => {
  const browser = await chromium.launch();
  const B = 'http://localhost:5056';
  const errors = [];
  const watch = (page) => {
    page.on('pageerror', e => errors.push('PAGEERROR ' + e.message));
    page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource|Permissions policy violation/.test(m.text())) errors.push(m.text()); });
    page.on('response', r => { if (r.url().includes('/api/') && r.status() >= 400 && !/auth\/me|\/test$/.test(r.url())) errors.push(`HTTP ${r.status()} ${r.url()}`); });
  };
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
  watch(page);
  await page.goto(B); await page.fill('input[type=password]', 'letmein'); await page.click('form button[type=submit]'); await page.waitForSelector('.rail');
  for (const [n, p] of [['40-users', '/settings?tab=users'], ['41-notifications', '/settings?tab=notify'], ['42-account-admin', '/account']]) {
    await page.goto(B + p); await page.waitForTimeout(1000);
    await page.screenshot({ path: `shots/${n}.png`, fullPage: true });
  }
  // channel editor modal
  await page.goto(B + '/settings?tab=notify'); await page.waitForTimeout(800);
  await page.locator('button', { hasText: '+ Add channel' }).first().click();
  await page.selectOption('.modal select', 'pushover'); await page.waitForTimeout(200);
  await page.screenshot({ path: 'shots/43-channel-editor.png' });
  await page.locator('.modal button', { hasText: 'Cancel' }).click();
  // add a rule through the UI
  await page.locator('button', { hasText: '+ Add rule' }).click();
  const rule = page.locator('.rule').last();
  await rule.locator('.rule-name').fill('Failures to phone');
  await rule.locator('label.check', { hasText: 'Request failed' }).click();
  await rule.locator('label.chip', { hasText: 'ntfy' }).click();
  await rule.locator('button', { hasText: 'Save' }).click();
  await page.waitForTimeout(700);
  const ruleNames = await page.locator('.rule-name, .rule-title').evaluateAll(els => els.map(e => e.value || e.textContent));
  console.log('rules after UI add:', ruleNames);
  // users page actions: invite via UI
  await page.goto(B + '/settings?tab=users'); await page.waitForTimeout(800);
  await page.fill('input[placeholder="Plex username or email"]', 'cousin@example.com');
  await page.click('form button:has-text("Invite")'); await page.waitForTimeout(700);
  console.log('invite row present:', await page.locator('tr', { hasText: 'cousin@example.com' }).count() === 1);

  // regular user view
  const r = await fetch(B + '/api/auth/plex/check', { method: 'POST', headers: { 'content-type': 'application/json', cookie: pinCookie('jamie') }, body: JSON.stringify({ id: 'jamie' }) });
  const [name, value] = r.headers.get('set-cookie').split(';')[0].split('=');
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  await ctx.addCookies([{ name, value, url: B }]);
  const up = await ctx.newPage(); watch(up);
  await up.goto(B + '/account'); await up.waitForTimeout(1000);
  await up.screenshot({ path: 'shots/44-account-user.png', fullPage: true });
  const nav = await up.locator('nav .rail-link').allInnerTexts();
  console.log('user nav:', nav.map(s => s.replace(/^\W+/, '').trim()).join(', '));
  await up.goto(B + '/settings'); await up.waitForTimeout(500);
  console.log('user /settings blocked:', (await up.locator('.content').innerText()).includes("doesn't exist"));
  console.log('unexpected errors:', errors.length ? errors : 'none');
  await browser.close();
})();
