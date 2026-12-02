// Ambient light: sample the artwork on screen and tint the interface with it, like bias
// lighting behind a TV. Sets --amb (accent) and --amb-ink (readable text on top of it).
import { useEffect } from 'react';

const cache = new Map(); // image url -> [r, g, b] | null
let owner = null; // the most recent caller decides the color
let fallback = '#7c8cff';

function rgbToHsl(r, g, b) {
  r /= 255;
  g /= 255;
  b /= 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h;
  if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  return [h * 60, s, l];
}
function hslToHex(h, s, l) {
  const k = (n) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n) => Math.round(255 * (l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)))))
    .toString(16)
    .padStart(2, '0');
  return `#${f(0)}${f(8)}${f(4)}`;
}

/** Pick the most characterful color: saturated, mid-light, and common. */
function dominant(data) {
  const bins = new Array(36).fill(null).map(() => ({ w: 0, r: 0, g: 0, b: 0 }));
  for (let i = 0; i < data.length; i += 4) {
    const [r, g, b, a] = [data[i], data[i + 1], data[i + 2], data[i + 3]];
    if (a < 200) continue;
    const [h, s, l] = rgbToHsl(r, g, b);
    if (l < 0.1 || l > 0.94 || s < 0.12) continue;
    const w = s * s * (1 - Math.abs(l - 0.5) * 1.6);
    if (w <= 0) continue;
    const bin = bins[Math.floor(h / 10) % 36];
    bin.w += w;
    bin.r += r * w;
    bin.g += g * w;
    bin.b += b * w;
  }
  const best = bins.reduce((a, b) => (b.w > a.w ? b : a));
  return best.w > 0.5 ? [best.r / best.w, best.g / best.w, best.b / best.w] : null;
}

function sample(url) {
  if (cache.has(url)) return Promise.resolve(cache.get(url));
  return new Promise((resolve) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => {
      try {
        const c = document.createElement('canvas');
        c.width = c.height = 40;
        const ctx = c.getContext('2d', { willReadFrequently: true });
        ctx.drawImage(img, 0, 0, 40, 40);
        const rgb = dominant(ctx.getImageData(0, 0, 40, 40).data);
        cache.set(url, rgb);
        resolve(rgb);
      } catch {
        cache.set(url, null); // cross-origin image: can't read pixels
        resolve(null);
      }
    };
    img.onerror = () => (cache.set(url, null), resolve(null));
    img.src = url;
  });
}

/** Turn a raw sampled color into an accent that reads well on the current theme. */
function tune([r, g, b]) {
  const [h, s] = rgbToHsl(r, g, b);
  const light = document.documentElement.dataset.theme === 'light';
  const sat = Math.min(0.78, Math.max(0.42, s));
  return hslToHex(h, sat, light ? 0.4 : 0.64);
}

function paint(hex) {
  const root = document.documentElement;
  root.style.setProperty('--amb', hex);
  const n = parseInt(hex.slice(1), 16);
  const lum = (0.2126 * ((n >> 16) & 255) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255)) / 255;
  root.style.setProperty('--amb-ink', lum > 0.55 ? '#121316' : '#ffffff');
}

export function setAmbientFallback(hex) {
  fallback = hex;
  if (!owner) paint(hex);
}

/** Tint the UI from an image while the calling component is on screen. */
export function useAmbient(url) {
  useEffect(() => {
    const token = {};
    owner = token;
    let alive = true;
    if (url)
      sample(url).then((rgb) => {
        if (alive && owner === token) paint(rgb ? tune(rgb) : fallback);
      });
    else paint(fallback);
    return () => {
      alive = false;
      if (owner === token) {
        owner = null;
        paint(fallback);
      }
    };
  }, [url]);
}
