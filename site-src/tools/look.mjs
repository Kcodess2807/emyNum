// Measures text contrast against the picture really behind it, and the focus ring. Reads the scratch copy.
import { chromium } from 'playwright-core'; import { existsSync, writeFileSync } from 'fs'; import { execFileSync } from 'child_process';
const b = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', args: ['--use-angle=d3d11', '--ignore-gpu-blocklist'] });
for (const [name, ctx] of [['desktop', { viewport: { width: 1440, height: 900 } }], ['phone', { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }]]) {
  const p = await b.newPage(ctx); await p.route('http://localhost:8000/**', r => { const f = new URL(r.request().url()).pathname.slice(1) || 'index.html'; return existsSync(f) ? r.fulfill({ path: f }) : r.fulfill({ status: 404 }); });
  await p.goto('http://localhost:8000/'); await p.evaluate(() => document.fonts.ready); const out = [];
  for (let s of [0, 1, 2, 3, 4, 5, 7, 's0', 's1', 's2', 's3', 's4', 9, 10, 'told', 'b0', 'b1', 'b2', 'b3', 'b4', 12, 'end']) {
    const key = s; if (s === 'told') { await p.evaluate(() => document.getElementById('skipGuess').click()); s = 10; } await p.evaluate(s => { const e = document.getElementById(s[0] === 's' ? 'size' : 'bets'), w = e.querySelector('.words'); if (/^[sb]\d/.test(s)) e.querySelectorAll('details')[+s[1]].open = true; scrollTo({ top: s === 'end' ? 1e6 : s[0] === 'b' || s[0] === 's' ? w.getBoundingClientRect().top + scrollY - (innerWidth <= 800 ? innerHeight * .2 : Math.max(20, (innerHeight - w.offsetHeight) / 2)) : makeFilm.scrollFor(s, s > 6), behavior: 'instant' }); }, s); await p.waitForFunction(s => Math.abs(document.getElementById('layer').dataset.p - (s === 'end' ? 13 : s[0] === 'b' ? 11 : s[0] === 's' ? 8 : s)) < .012, s); await p.waitForTimeout(900);
    const items = await p.evaluate(() => { const out = [], w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT); let n; while (n = w.nextNode()) { const e = n.parentElement; if (!n.textContent.trim() || /SCRIPT|STYLE/.test(e.tagName) || !e.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
        let o = 1; for (let x = e; x; x = x.parentElement) o *= +getComputedStyle(x).opacity; if (o < .95) continue; const c = getComputedStyle(e), g = document.createRange(); g.selectNodeContents(n);
        for (const r of g.getClientRects()) if (r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth && document.elementsFromPoint(r.left + r.width / 2, r.top + r.height / 2).length) out.push({ t: n.textContent.trim().slice(0, 34), c: c.color.match(/[\d.]+/g).slice(0, 3).map(Number), big: parseFloat(c.fontSize) >= 24, r: [r.left, r.top, r.width, r.height].map(Math.round) }); } return out; });
    const st = await p.addStyleTag({ content: '*{transition:none!important;color:transparent!important} .logo svg{opacity:0}' }); await p.screenshot({ path: `c-${name}-${key}.png` }); await st.evaluate(e => e.remove()); out.push({ s: key, f: `c-${name}-${key}.png`, items });
  }
  writeFileSync(`c-${name}.json`, JSON.stringify(out));
  const rings = []; await p.evaluate(() => scrollTo({ top: 0, behavior: 'instant' })); for (let i = 0; i < 24; i++) { await p.keyboard.press('Tab'); rings.push(await p.evaluate(() => { const e = document.activeElement, c = getComputedStyle(e); return `${(e.id || e.textContent.trim()).slice(0, 22)}: ${c.outlineStyle} ${c.outlineWidth} ${c.outlineColor}`; })); }
  if (name === 'desktop') console.log('focus rings\n ' + [...new Set(rings)].join('\n ')); await p.close();
}
await b.close();
console.log(execFileSync('python', ['contrast.py'], { encoding: 'utf8' }));
