// Sign-in page at desktop and phone widths (checks the wordmark fits).
const { chromium } = require('playwright');
(async () => {
  const browser = await chromium.launch();
  const errors = [];
  for (const [name, vp] of [['desktop', { width: 1440, height: 900 }], ['laptop', { width: 1024, height: 700 }], ['phone', { width: 360, height: 740 }]]) {
    const p = await browser.newPage({ viewport: vp });
    p.on('pageerror', (e) => errors.push('PAGEERROR ' + e.message));
    await p.goto('http://localhost:5056/'); await p.waitForTimeout(900);
    const fits = await p.evaluate(() => { const w = document.querySelector('.login-word'); return w.scrollWidth <= w.clientWidth + 1 && w.getBoundingClientRect().right <= window.innerWidth; });
    console.log(`${name}: wordmark fits ${fits}`);
    if (!fits) errors.push(`wordmark overflows at ${name}`);
    await p.screenshot({ path: `shots/l-${name}.png` });
  }
  console.log(errors.length ? 'unexpected errors: [' + errors.join(' | ') + ']' : 'unexpected errors: none');
  await browser.close();
})();
