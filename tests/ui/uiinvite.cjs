// Invites UI walkthrough + screenshots. Run after reset.sh.
const { chromium } = require('playwright');
const crypto = require('crypto');
const hmac = (s) => crypto.createHmac('sha256', 'test-secret-123').update(s).digest('base64url');
const pinCookie = (id) => 'bridge_pin=' + encodeURIComponent(id + '.' + hmac('pin:' + id));
const B = 'http://localhost:5056';
const TT = 'http://localhost:6098';
(async () => {
  const browser = await chromium.launch();
  const errors = [];
  const r = await fetch(B + '/api/auth/plex/check', { method: 'POST', headers: { 'content-type': 'application/json', cookie: pinCookie('steve') }, body: JSON.stringify({ id: 'steve' }) });
  const cookie = r.headers.get('set-cookie').split(';')[0];
  const api = (path, method = 'GET', body) => fetch(B + '/api' + path, { method, headers: { 'content-type': 'application/json', cookie, origin: B }, body: body ? JSON.stringify(body) : undefined }).then((x) => x.json());
  await api('/me/prefs', 'PUT', { theme: 'dark', accent: 'blue' });
  const mk = async (vp, withCookie = true, scheme = 'dark') => {
    const ctx = await browser.newContext({ viewport: vp, colorScheme: scheme });
    if (withCookie) {
      const [name, value] = cookie.split('=');
      await ctx.addCookies([{ name, value, url: B }]);
    }
    const p = await ctx.newPage();
    p.on('pageerror', (e) => errors.push('PAGEERROR ' + e.message));
    p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|Permissions policy violation/.test(m.text())) errors.push(m.text()); });
    return p;
  };
  const shot = (p, name, full = false) => p.screenshot({ path: `shots/i-${name}.png`, fullPage: full });

  // 1) not connected
  const p = await mk({ width: 1440, height: 900 });
  await p.goto(B + '/settings?tab=invites'); await p.waitForTimeout(1200);
  await shot(p, 'not-connected');
  // connect (popup flow is real; drive the API the same way)
  await fetch(TT + '/plexpin?id=steve');
  await api('/invites/plex/connect', 'POST'); await api('/invites/plex/check', 'POST');
  await fetch(TT + '/plexpin?id=x');
  await p.reload(); await p.waitForTimeout(1200);
  await shot(p, 'connected', true);

  // 2) create a link through the form
  await p.fill('.invite-form input', 'Mom and Dad');
  await p.locator('.invite-form .chip', { hasText: 'Movies' }).first().click();
  await p.locator('.invite-form .chip', { hasText: 'TV Shows' }).click();
  const selects = p.locator('.invite-form select');
  await selects.nth(0).selectOption('2');
  await selects.nth(2).selectOption('90');
  await p.locator('.invite-form .toggle', { hasText: 'Allow downloads' }).click();
  await p.click('text=Create invite link'); await p.waitForTimeout(900);
  const code = (await p.locator('.ticket-code').innerText()).replace(/\s/g, '');
  console.log('code', code);
  await shot(p, 'ticket');
  // more links for the list
  await api('/invites', 'POST', { label: 'The Johnsons', maxUses: 5, accessDays: 30, contentLimit: 2 });
  const k = await api('/invites', 'POST', { label: 'Kids tablet', contentLimit: 1, maxUses: 1 });
  const old = await api('/invites', 'POST', { label: 'Old link' });
  await api('/invites/' + old.id, 'PATCH', { disabled: true });
  await api('/invites/settings', 'PUT', { houseRules: 'Please don’t share your account with anyone outside the family.\nAsk before requesting whole box sets.\nIf something won’t play, use Report a problem on the title.' });
  await p.reload(); await p.waitForTimeout(1200);
  await shot(p, 'list', true);

  // 3) join page as a stranger
  const j = await mk({ width: 1440, height: 900 }, false);
  await j.goto(B + '/join/' + code); await j.waitForTimeout(1200);
  await shot(j, 'join');
  await j.goto(B + '/join/NOPE123456'); await j.waitForTimeout(900);
  await shot(j, 'join-bad');
  // finish the join in this browser: forge the browser-bound join cookie and call check from the page
  await j.context().addCookies([{ name: 'bridge_join', value: encodeURIComponent(`newfriend.${code}.${hmac(`join:newfriend:${code}`)}`), url: B + '/api/join' }]);
  await j.goto(B + '/join/' + code); await j.waitForTimeout(600);
  const res = await j.evaluate(async (c) => (await fetch(`/api/join/${c}/check`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: 'newfriend' }) })).status, code);
  console.log('join status', res);
  await j.goto(B + '/'); await j.waitForTimeout(2200); // should redirect to /welcome
  console.log('after join url', j.url());
  await shot(j, 'welcome-1');
  await j.click('text=Next'); await j.waitForTimeout(500); await shot(j, 'welcome-2');
  await j.click('text=Next'); await j.waitForTimeout(500); await shot(j, 'welcome-3');
  await j.click('text=Next'); await j.waitForTimeout(500); await shot(j, 'welcome-4');
  await j.click('text=Start watching'); await j.waitForTimeout(1500);
  console.log('after finish url', j.url());
  await j.goto(B + '/'); await j.waitForTimeout(1200);
  console.log('welcome not repeated', !j.url().includes('/welcome'));

  // 4) mobile join + welcome (kids link)
  const m = await mk({ width: 390, height: 844 }, false);
  await m.goto(B + '/join/' + k.code); await m.waitForTimeout(1200);
  await shot(m, 'm-join');
  await m.context().addCookies([{ name: 'bridge_join', value: encodeURIComponent(`kiddo.${k.code}.${hmac(`join:kiddo:${k.code}`)}`), url: B + '/api/join' }]);
  await m.evaluate(async (c) => fetch(`/api/join/${c}/check`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: 'kiddo' }) }), k.code);
  await m.goto(B + '/welcome'); await m.waitForTimeout(1800);
  await shot(m, 'm-welcome-1', true);
  await m.click('text=Next'); await m.waitForTimeout(400); await shot(m, 'm-welcome-2', true);

  // 5) users list with access badges + modal
  const t = await api('/invites', 'POST', { label: 'Trial', accessDays: 7 });
  const tc = await mk({ width: 800, height: 600 }, false);
  await tc.context().addCookies([{ name: 'bridge_join', value: encodeURIComponent(`noaccept.${t.code}.${hmac(`join:noaccept:${t.code}`)}`), url: B + '/api/join' }]);
  await tc.goto(B + '/join/' + t.code); await tc.waitForTimeout(500);
  await tc.evaluate(async (c) => fetch(`/api/join/${c}/check`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: 'noaccept' }) }), t.code);
  await p.goto(B + '/settings?tab=users'); await p.waitForTimeout(1200);
  await shot(p, 'users', true);
  await p.locator('button', { hasText: 'Change end date' }).first().click(); await p.waitForTimeout(400);
  await shot(p, 'access-modal');
  await p.keyboard.press('Escape');
  await p.locator('tr', { hasText: 'newfriend' }).locator('button', { hasText: 'Delete' }).click(); await p.waitForTimeout(400);
  await shot(p, 'delete-modal');
  await p.keyboard.press('Escape');

  // 6) light theme ticket + preview
  await api('/me/prefs', 'PUT', { theme: 'light' });
  const l = await mk({ width: 1440, height: 900 }, true, 'light');
  await l.goto(B + '/settings?tab=invites'); await l.waitForTimeout(1200);
  await l.click('text=Create invite link'); await l.waitForTimeout(900);
  await shot(l, 'light-ticket');
  await l.goto(B + '/welcome?preview=1'); await l.waitForTimeout(1800);
  await shot(l, 'light-preview');
  await api('/me/prefs', 'PUT', { theme: 'dark' });

  console.log(errors.length ? 'ERRORS:\n' + errors.join('\n') : 'no page errors');
  await browser.close();
})();
