// Captures the story at chosen scroll positions. node beats.mjs <name> <width> <height> p p p ...
import { chromium } from 'playwright-core';
import { readFileSync, existsSync } from 'fs';
const [name, W, H, ...ps] = process.argv.slice(2);
const b = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', args: ['--use-angle=d3d11', '--ignore-gpu-blocklist'] });
const p = await b.newPage({ viewport: { width: +W, height: +H } }); p.on('pageerror', e => console.log('ERR', e.message)); p.on('console', m => /error|warn/.test(m.type()) && !/GPU stall/.test(m.text()) && console.log(m.text()));
await p.route('http://localhost:8000/**', r => { const f = new URL(r.request().url()).pathname.slice(1) || 'index.html'; return existsSync(f) ? r.fulfill({ path: f }) : r.fulfill({ status: 404 }); });
await p.goto('http://localhost:8000/'); await p.evaluate(() => document.fonts.ready);
for (const raw of ps) { const s = parseFloat(raw), mid = raw.endsWith('m');
  await p.evaluate(([s, m]) => scrollTo({ top: Math.round(makeFilm.scrollFor(s, m)), behavior: 'instant' }), [s, mid]);
  await p.waitForFunction(s => Math.abs(document.getElementById('layer').dataset.p - s) < .01, s); await p.waitForTimeout(s > 6 ? 2600 : 60); await p.screenshot({ path: `b-${name}-${raw}.png` });
}
await b.close();
