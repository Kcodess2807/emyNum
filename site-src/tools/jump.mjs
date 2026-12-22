// Scrolls like a mouse wheel and records how much the picture behind the words changes each frame. node jump.mjs <folder>
import { chromium } from 'playwright-core'; import { existsSync } from 'fs';
const dir = process.argv[2];
const b = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', args: ['--use-angle=d3d11', '--ignore-gpu-blocklist'] });
const p = await b.newPage({ viewport: { width: 1600, height: 860 } }); p.on('pageerror', e => console.log('ERR', e.message));
await p.route('http://localhost:8000/**', r => { const f = dir + '/' + (new URL(r.request().url()).pathname.slice(1) || 'index.html'); return existsSync(f) ? r.fulfill({ path: f }) : r.fulfill({ status: 404 }); });
await p.goto('http://localhost:8000/'); await p.evaluate(() => document.fonts.ready); const worst = {};
for (const dirn of ['down', 'up']) { const rows = await p.evaluate(async dirn => {
    const v = document.getElementById('view'), c = document.createElement('canvas'); c.width = 80; c.height = 43; const g = c.getContext('2d', { willReadFrequently: true }), out = []; let was, y0 = makeFilm.scrollFor(5.3), y1 = document.documentElement.scrollHeight - innerHeight, y = dirn === 'down' ? y0 : y1;
    scrollTo({ top: y, behavior: 'instant' }); await new Promise(r => setTimeout(r, 1500));
    return new Promise(done => { let k = 0; requestAnimationFrame(function f() {
      if (k++ % 18 === 0) { y += dirn === 'down' ? 100 : -100; scrollTo({ top: y, behavior: 'instant' }); } // one wheel notch
      g.globalAlpha = 1; g.fillStyle = '#040807'; g.fillRect(0, 0, 80, 43); g.globalAlpha = +getComputedStyle(v).opacity; g.drawImage(v, 0, 0, 80, 43); const d = g.getImageData(0, 0, 80, 43).data; let s = 0, l = 0; for (let i = 1; i < d.length; i += 4) { if (was) s += Math.abs(d[i] - was[i]); l += d[i]; } was = d; out.push([+document.getElementById('layer').dataset.p, s / 3440, l / 3440]);
      (dirn === 'down' ? y < y1 : y > y0) ? requestAnimationFrame(f) : done(out); }); }); }, dirn);
  for (const [q, s, l] of rows.slice(3)) { const n = Math.min(12, Math.floor(q)), z = q < 7 ? '05-7 film to page' : String(n).padStart(2, '0') + '-' + (n + 1), o = (worst[z] ??= {})[dirn] ??= { biggest: 0, darkest: 255 }; o.biggest = Math.max(o.biggest, +s.toFixed(2)); o.darkest = Math.min(o.darkest, +l.toFixed(1)); } }
for (const [z, o] of Object.entries(worst).sort()) console.log(z.padEnd(18), JSON.stringify(o)); await b.close();
