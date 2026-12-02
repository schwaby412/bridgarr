import { setAmbientFallback } from './ambient.js';

// Theme + accent handling. Preference is saved per user on the server and cached in
// localStorage so the right theme paints before the app has loaded.
// "House lights": the accent used when there's no artwork on screen to take a color from.
export const ACCENTS = {
  blue: ['#7c8cff', '#5b6cf0'],
  violet: ['#b38cff', '#8b5cf6'],
  rose: ['#ff7a8a', '#e5485d'],
  amber: ['#f2b450', '#c98a1c'],
  emerald: ['#5fd3a0', '#1f9d6a'],
  cyan: ['#5cc8e0', '#1c8fb0'],
};

const rgb = (hex) => {
  const n = parseInt(hex.slice(1), 16);
  return `${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}`;
};

let mql = null;
let current = { theme: 'system', accent: 'blue' };

function paint() {
  const dark = current.theme === 'dark' || (current.theme === 'system' && (mql?.matches ?? true));
  const root = document.documentElement;
  root.dataset.theme = dark ? 'dark' : 'light';
  const [darkAcc, lightAcc] = ACCENTS[current.accent] || ACCENTS.blue;
  const a = dark ? darkAcc : lightAcc;
  const b = a;
  root.style.setProperty('--accent', a);
  root.style.setProperty('--accent-2', b);
  root.style.setProperty('--accent-rgb', rgb(a));
  root.style.setProperty('--accent2-rgb', rgb(b));
  setAmbientFallback(a);
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#0b0d12' : '#f4f6fb');
}

export function applyTheme(prefs = {}) {
  current = { theme: prefs.theme || 'system', accent: prefs.accent || 'blue' };
  if (!mql && window.matchMedia) {
    mql = window.matchMedia('(prefers-color-scheme: dark)');
    mql.addEventListener?.('change', () => current.theme === 'system' && paint());
  }
  paint();
  try {
    localStorage.setItem('bridge-theme', JSON.stringify(current));
  } catch {
    /* storage unavailable */
  }
}

export function initialTheme() {
  try {
    return JSON.parse(localStorage.getItem('bridge-theme') || '{}');
  } catch {
    return {};
  }
}
