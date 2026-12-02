// Runs Bridgarr's test suites against fake services. Usage:
//   npm test            API and security suites (needs only Node)
//   npm run test:ui     browser tests too (needs Playwright: npm i -D playwright && npx playwright install chromium)
//   node tests/run.mjs invites core      just these suites (add --verbose to see their output)
//   npm run screenshots                  regenerate docs/images (needs Playwright)
// Every suite gets fresh fake services and an empty Bridgarr data folder.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const API_SUITES = ['core', 'api', 'features', 'security', 'invites', 'setup', 'restore', 'requests', 'watch', 'seer'];
const UI_SUITES = ['ui/uitest.cjs', 'ui/uitest2.cjs|core,api', 'ui/uitest3.cjs', 'ui/uitrailer.cjs', 'ui/uiinvite.cjs', 'ui/uisetup.cjs', 'ui/uiabout.cjs', 'ui/uilogin.cjs', 'ui/uiedit.cjs', 'ui/uiwatch.cjs', 'ui/uiseer.cjs'];
const args = process.argv.slice(2);
const wantUi = args.includes('--ui');
const verbose = args.includes('--verbose');
const scripts = args.filter((a) => a.endsWith('.cjs')); // e.g. ui/readme.cjs: just that browser script
const only = args.filter((a) => !a.startsWith('--') && !a.endsWith('.cjs'));
const PORTS = [5056, 5057, 5058, 6095, 6007, 6001, 6002, 6003, 6004, 6005, 6006, 6010, 6097, 6099, 6098, 6096];

const portOpen = (port) =>
  new Promise((res) => {
    const s = net.connect(port, '127.0.0.1');
    s.on('connect', () => (s.destroy(), res(true)));
    s.on('error', () => res(false));
  });
async function waitPorts(ports, ms = 15000) {
  const until = Date.now() + ms;
  for (const p of ports) {
    while (!(await portOpen(p))) {
      if (Date.now() > until) throw new Error(`port ${p} never opened (see ${path.join(here, '.logs')})`);
      await new Promise((r) => setTimeout(r, 100));
    }
  }
}

async function withServices(fn) {
  const busy = [];
  for (const p of PORTS) if (await portOpen(p)) busy.push(p);
  if (busy.length) throw new Error(`ports already in use: ${busy.join(', ')}. Stop whatever is using them and try again.`);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bridge-test-'));
  const logs = path.join(here, '.logs');
  fs.mkdirSync(logs, { recursive: true });
  const start = (name, file, env = {}) => {
    const out = fs.openSync(path.join(logs, `${name}.log`), 'w');
    return spawn(process.execPath, [path.join(here, file)], { cwd: here, env: { ...process.env, ...env }, stdio: ['ignore', out, out] });
  };
  const procs = [start('mock', 'mock.mjs')];
  try {
    await waitPorts([6001, 6002, 6003, 6004, 6005, 6006, 6007, 6010, 6097, 6099]);
    procs.push(start('bridge-main', 'harness.mjs', { BRIDGE_CONFIG: path.join(here, 'config-main.json'), BRIDGE_DATA: path.join(tmp, 'main/bridge-data.json'), TT_PORT: '6098' }));
    procs.push(start('bridge-network', 'harness.mjs', { BRIDGE_CONFIG: path.join(here, 'config-network.json'), BRIDGE_DATA: path.join(tmp, 'network/bridge-data.json'), TT_PORT: '6096' }));
    // A brand-new install: no config.json at all.
    procs.push(start('bridge-fresh', 'harness.mjs', { BRIDGE_CONFIG: path.join(tmp, 'fresh/missing-config.json'), BRIDGE_DATA: path.join(tmp, 'fresh/bridge-data.json'), PORT: '5058', SESSION_SECRET: 'test-secret-123', TT_PORT: '6095' }));
    await waitPorts([5056, 5057, 5058, 6098, 6096, 6095]);
    process.env.BRIDGE_TEST_TMP = tmp;
    await new Promise((r) => setTimeout(r, 3500)); // let the monitor take its first (baseline) look
    return await fn();
  } finally {
    for (const p of procs) p.kill();
    await new Promise((r) => setTimeout(r, 300));
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

function runFile(file) {
  return new Promise((res) => {
    const p = spawn(process.execPath, [path.join(here, file)], { cwd: here, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (out += d));
    const timer = setTimeout(() => p.kill(), 4 * 60 * 1000);
    p.on('exit', (code) => (clearTimeout(timer), res({ code, out })));
  });
}

const plan = [];
for (const s of API_SUITES) if ((!only.length && !scripts.length) || only.includes(s)) plan.push({ name: s, files: [`${s}.test.mjs`] });
if (wantUi || scripts.length) {
  try {
    await import('playwright');
  } catch {
    console.error('UI tests need Playwright: npm i -D playwright && npx playwright install chromium');
    process.exit(1);
  }
  fs.mkdirSync(path.join(here, 'shots'), { recursive: true });
  for (const s of scripts.length ? scripts : UI_SUITES) {
    const [file, before] = s.split('|');
    // Some UI scripts expect data the API suites create first.
    plan.push({ name: file, files: [...(before ? before.split(',').map((b) => `${b}.test.mjs`) : []), file], ui: true });
  }
}

let failed = 0;
for (const step of plan) {
  process.stdout.write(`▸ ${step.name} … `);
  const t0 = Date.now();
  const results = await withServices(async () => {
    const rs = [];
    for (const f of step.files) rs.push({ f, ...(await runFile(f)) });
    return rs;
  });
  const last = results.at(-1);
  const fails = results.flatMap((r) => r.out.split('\n').filter((l) => /^FAIL\b/.test(l) || /PAGEERROR|unexpected errors: \[/.test(l)));
  const bad = results.some((r) => r.code !== 0) || fails.length;
  const passes = results.reduce((n, r) => n + (r.out.match(/^PASS\b/gm) || []).length, 0);
  console.log(`${bad ? 'FAILED' : 'ok'} (${step.ui ? 'ui' : `${passes} checks`}, ${((Date.now() - t0) / 1000).toFixed(1)}s)`);
  if (verbose && !bad) console.log(results.map((r) => r.out.split('\n').filter((l) => l && !/^PASS\b/.test(l)).map((l) => `    ${l}`).join('\n')).join('\n'));
  if (bad) {
    failed++;
    console.log((fails.length ? fails : last.out.split('\n').slice(-25)).map((l) => `    ${l}`).join('\n'));
  }
}
console.log(failed ? `\n${failed} suite(s) failed` : '\nAll suites passed');
process.exit(failed ? 1 : 0);
