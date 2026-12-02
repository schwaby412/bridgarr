const { chromium } = require('playwright');
const pinCookie=(id)=>'bridge_pin='+encodeURIComponent(id+'.'+require('crypto').createHmac('sha256','test-secret-123').update('pin:'+id).digest('base64url'));
const B = 'http://localhost:5056';
const hue = (s) => [...s].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 360, 7);
function art(url) {
  const name = url.split('/').pop(); const h = hue(name), h2 = (h + 50) % 360;
  if (name.startsWith('b-')) return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1280 720"><defs><linearGradient id="s" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="hsl(${h},55%,22%)"/><stop offset="1" stop-color="hsl(${h2},60%,45%)"/></linearGradient></defs><rect width="1280" height="720" fill="url(#s)"/><circle cx="${900 + (h % 200)}" cy="260" r="140" fill="hsl(${(h + 20) % 360},90%,75%)" opacity=".85"/><path d="M0 560 Q320 420 640 520 T1280 470 V720 H0Z" fill="hsl(${h},40%,12%)"/></svg>`;
  if (name.startsWith('p-person')) return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 300"><rect width="200" height="300" fill="hsl(${h},25%,30%)"/><circle cx="100" cy="115" r="48" fill="hsl(${h},20%,60%)"/></svg>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 300"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="hsl(${h},65%,45%)"/><stop offset="1" stop-color="hsl(${h2},70%,18%)"/></linearGradient></defs><rect width="200" height="300" fill="url(#g)"/><circle cx="140" cy="90" r="46" fill="hsl(${(h + 30) % 360},90%,70%)" opacity=".7"/></svg>`;
}
// Fake YouTube player: a moving "video" that reports playerState=1 when asked to listen.
const FAKE_YT = (url) => {
  const muted = /mute=1/.test(url), bg = /controls=0/.test(url);
  return `<!doctype html><html><body style="margin:0;overflow:hidden;background:#000">
<div id="v" style="position:absolute;inset:0;background:linear-gradient(120deg,#1a2a6c,#b21f1f,#fdbb2d);background-size:300% 300%;animation:m 6s ease infinite"></div>
<div style="position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);color:#fff;font:700 40px sans-serif;opacity:.35">TRAILER ${bg ? '(background, ' + (muted ? 'muted' : 'sound') + ')' : 'PLAYER'}</div>
<style>@keyframes m{0%{background-position:0% 50%}50%{background-position:100% 50%}100%{background-position:0% 50%}}</style>
<script>
window.cmds=[];
addEventListener('message',e=>{try{const d=JSON.parse(e.data);if(d.event==='listening')parent.postMessage(JSON.stringify({event:'infoDelivery',info:{playerState:1}}),'*');if(d.func){window.cmds.push(d.func);parent.postMessage(JSON.stringify({event:'bridge-test',func:d.func}),'*');}}catch(_){}});
</script></body></html>`;
};
(async () => {
  const browser = await chromium.launch();
  const errors = [];
  const r = await fetch(B + '/api/auth/plex/check', { method: 'POST', headers: { 'content-type': 'application/json', cookie: pinCookie('steve') }, body: JSON.stringify({ id: 'steve' }) });
  const cookie = r.headers.get('set-cookie').split(';')[0];
  await fetch(B + '/api/me/prefs', { method: 'PUT', headers: { 'content-type': 'application/json', cookie, origin: B }, body: JSON.stringify({ theme: 'dark', accent: 'blue' }) });
  const mk = async (vp) => {
    const ctx = await browser.newContext({ viewport: vp });
    const [name, value] = cookie.split('=');
    await ctx.addCookies([{ name, value, url: B }]);
    await ctx.route(/image\.tmdb\.org/, (rt) => rt.fulfill({ status: 200, contentType: 'image/svg+xml', body: art(rt.request().url()) }));
    await ctx.route(/youtube-nocookie\.com/, (rt) => rt.fulfill({ status: 200, contentType: 'text/html', body: FAKE_YT(rt.request().url()) }));
    const p = await ctx.newPage();
    p.on('pageerror', (e) => errors.push('PAGEERROR ' + e.message));
    p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|Permissions policy violation/.test(m.text())) errors.push(m.text()); });
    return p;
  };
  const p = await mk({ width: 1440, height: 900 });
  await p.goto(B + '/explore'); await p.waitForTimeout(700);
  await p.screenshot({ path: 'shots/t-explore-art.png' });
  await p.waitForSelector('.trailer-bg.on', { timeout: 8000 }); await p.waitForTimeout(1600);
  console.log('background trailer playing:', await p.locator('.billboard.video-on').count() === 1);
  console.log('embed is muted + nocookie:', /youtube-nocookie\.com\/embed\/.+mute=1/.test(await p.locator('.trailer-bg iframe').getAttribute('src')));
  await p.screenshot({ path: 'shots/t-explore-video.png' });
  await p.screenshot({ path: 'shots/t-explore-full.png', fullPage: true });
  await p.locator('.round-btn').click(); await p.waitForTimeout(400);
  console.log('sound toggle label now:', await p.locator('.round-btn').getAttribute('aria-label'));
  await p.locator('.billboard .btn.play').click(); await p.waitForSelector('.trailer-modal iframe');
  console.log('full player has sound + controls:', /mute=0/.test(await p.locator('.trailer-modal iframe').getAttribute('src')) && /controls=1/.test(await p.locator('.trailer-modal iframe').getAttribute('src')));
  console.log('background video stopped while player open:', await p.locator('.trailer-bg').count() === 0);
  await p.waitForTimeout(500); await p.screenshot({ path: 'shots/t-player.png' });
  await p.keyboard.press('Escape'); await p.waitForTimeout(300);
  // poster hover play
  const card = p.locator('.explore-body .media-card').nth(1);
  await card.locator('.poster-wrap').hover({ position: { x: 20, y: 20 } }); await p.waitForTimeout(300);
  await p.screenshot({ path: 'shots/t-card-hover.png', clip: { x: 220, y: 560, width: 900, height: 340 } });
  await card.locator('.poster-play').click(); await p.waitForSelector('.trailer-modal iframe');
  console.log('card play opens player:', true);
  await p.keyboard.press('Escape');
  await p.goto(B + '/title/movie/693134'); await p.waitForSelector('.trailer-bg.on', { timeout: 8000 }); await p.waitForTimeout(1600);
  await p.screenshot({ path: 'shots/t-title-video.png' });
  // autoplay off
  await fetch(B + '/api/me/prefs', { method: 'PUT', headers: { 'content-type': 'application/json', cookie, origin: B }, body: JSON.stringify({ autoplayTrailers: false }) });
  const q = await mk({ width: 1440, height: 900 });
  await q.goto(B + '/explore'); await q.waitForTimeout(3500);
  console.log('autoplay off → no background video:', await q.locator('.trailer-bg').count() === 0, '· play button still there:', await q.locator('.billboard .btn.play').count() === 1);
  await fetch(B + '/api/me/prefs', { method: 'PUT', headers: { 'content-type': 'application/json', cookie, origin: B }, body: JSON.stringify({ autoplayTrailers: true }) });
  const m = await mk({ width: 390, height: 844 });
  await m.goto(B + '/explore'); await m.waitForSelector('.trailer-bg.on', { timeout: 8000 }); await m.waitForTimeout(1500);
  await m.screenshot({ path: 'shots/t-mobile-explore.png' });
  await m.goto(B + '/title/tv/95396'); await m.waitForTimeout(2500);
  await m.screenshot({ path: 'shots/t-mobile-title.png', fullPage: true });
  // light theme
  await fetch(B + '/api/me/prefs', { method: 'PUT', headers: { 'content-type': 'application/json', cookie, origin: B }, body: JSON.stringify({ theme: 'light' }) });
  const l = await mk({ width: 1440, height: 900 });
  await l.goto(B + '/explore'); await l.waitForSelector('.trailer-bg.on', { timeout: 8000 }); await l.waitForTimeout(1500);
  await l.screenshot({ path: 'shots/t-light-explore.png' });
  await fetch(B + '/api/me/prefs', { method: 'PUT', headers: { 'content-type': 'application/json', cookie, origin: B }, body: JSON.stringify({ theme: 'dark' }) });
  console.log('errors:', errors.length ? errors : 'none');
  await browser.close();
})();
