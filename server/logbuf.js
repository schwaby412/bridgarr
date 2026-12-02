// Keeps the last few hundred log lines in memory so admins can see them in Settings (and copy
// them into a bug report) without docker logs. Imported first by index.js.
import util from 'node:util';

const MAX = 300;
const lines = [];
for (const level of ['log', 'warn', 'error']) {
  const orig = console[level].bind(console);
  console[level] = (...args) => {
    orig(...args);
    const msg = util.format(...args).replace(/\n{2,}/g, '\n').trim();
    if (!msg) return;
    lines.push({ at: new Date().toISOString(), level: level === 'log' ? 'info' : level, msg: msg.slice(0, 2000) });
    if (lines.length > MAX) lines.splice(0, lines.length - MAX);
  };
}
export const recentLogs = () => lines.slice();
