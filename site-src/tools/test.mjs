// Full check of docs/ in Chrome, or in the Safari and Firefox engines with "other".
import { chromium, webkit, firefox, devices } from 'playwright-core';
import { readFileSync, existsSync } from 'fs';
const DOCS = 'D:/PROJECTS/emyNum/docs/', axe = readFileSync('node_modules/axe-core/axe.min.js', 'utf8'), other = process.argv[2] === 'other';
const open = async (b, ctx) => {
  const p = await (await b.newContext(ctx)).newPage(); p.errs = [];
  p.on('pageerror', e => p.errs.push(e.message)); p.on('console', m => /error|warn/.test(m.type()) && !/GPU stall|WEBGL_debug|software WebGL|GL Driver/i.test(m.text()) && p.errs.push(m.text()));
  await p.route('http://localhost:8000/**', r => { const f = DOCS + (new URL(r.request().url()).pathname.slice(1) || 'index.html'); return existsSync(f) ? r.fulfill({ path: f }) : r.fulfill({ status: 404 }); });
  await p.goto('http://localhost:8000/'); await p.evaluate(() => document.fonts.ready); return p;
};
const shot = async (p, s, middle) => {
  await p.evaluate(([s, m]) => scrollTo({ top: Math.round(makeFilm.scrollFor(s, m)), behavior: 'instant' }), [s, middle]);
  await p.waitForFunction(s => Math.abs(document.getElementById('layer').dataset.p - s) < .012, s, { timeout: 30000 });
};
const jump = (p, q) => p.evaluate(q => scrollTo({ top: document.querySelector(q).getBoundingClientRect().top + scrollY, behavior: 'instant' }), q);
const bet = async (p, f, id = 'bets') => { await p.evaluate(([f, id]) => { const e = document.querySelectorAll('#' + id + ' details')[Math.floor(f)]; e.open = true; }, [f, id]); await p.waitForTimeout(350); await p.evaluate(id => { const w = document.querySelector('#' + id + ' .words').getBoundingClientRect(); scrollTo({ top: w.top + scrollY - (innerWidth <= 800 ? innerHeight * .38 : Math.max(20, (innerHeight - w.height) / 2)), behavior: 'instant' }); }, id); };
async function page(name, b, ctx) {
  const p = await open(b, ctx), r = { name }, calm = ctx.reducedMotion;
  r.webgl = await p.evaluate(() => !!document.getElementById('view').getContext('webgl2'));
  r.captions = [];
  for (const s of [0, 1, 2, 3, 4, 5]) {
    await shot(p, s);
    // the right caption shows, alone, inside the screen, and clear of the buttons below it
    r.captions.push(await p.evaluate(s => {
      const all = [document.getElementById('title'), ...document.querySelectorAll('.shot')], on = all.filter(e => +getComputedStyle(e).opacity > .05), e = all[s], q = e.getBoundingClientRect();
      const run = document.querySelector('.run').getBoundingClientRect(), hit = !(q.right < run.left || q.left > run.right || q.bottom < run.top + 2 || q.top > run.bottom) && getComputedStyle(document.getElementById('freeze')).display !== 'none' && !document.getElementById('freeze').hidden;
      const top = document.querySelector('.top').getBoundingClientRect().bottom;
      const pins = s === 2 ? [...document.querySelectorAll('.pin')].filter(x => +x.style.opacity > .5).every(x => { const z = x.querySelector('span').getBoundingClientRect(); return z.left >= 0 && z.right <= innerWidth && z.bottom < q.top; }) : true;
      return on.length === 1 && on[0] === e && q.left >= 0 && q.right <= innerWidth + 1 && q.top >= top - 12 && q.bottom <= innerHeight && !hit && pins ? 'ok' : JSON.stringify({ s, on: on.length, top: Math.round(q.top), bottom: Math.round(q.bottom), hit, pins });
    }, s));
    if ([0, 3, 5].includes(s)) await p.screenshot({ path: `t-${name}-${s}.png` });
  }
  r.captions = r.captions.every(x => x === 'ok') ? 'all ok' : r.captions.filter(x => x !== 'ok');
  if (calm) r.moving = await p.evaluate(() => document.getAnimations().length);
  r.sideways = await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  r.spill = await p.evaluate(() => [...document.querySelectorAll('article *, footer *')].filter(e => !e.closest('.cards') && e.getBoundingClientRect().right > innerWidth + 1).map(e => e.className || e.tagName).slice(0, 5));
  for (const s of [7, 9, 10, 12, 13]) { await shot(p, s, true); await p.screenshot({ path: `t-${name}-${s}.png` }); }
  // the five bets: one at a time, inside the screen, clear of the wall, its label and the buttons
  r.bets = []; for (const id of ['size', 'bets']) for (let i = 0; i < 5; i++) { await bet(p, i + .5, id); await p.waitForTimeout(900); await p.waitForFunction(() => +document.getElementById('gpu').style.opacity > .95, null, { timeout: 15000 }).catch(() => {}); if (i % 2) await p.screenshot({ path: `t-${name}-${id}${i}.png` });
    r.bets.push(await p.evaluate(([i, id]) => { const all = [...document.querySelectorAll('#' + id + ' details')], why = [], box = s => document.querySelector(s).getBoundingClientRect(), hit = (a, b) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
      if (all.filter(e => e.open).length !== 1 || !all[i].open) why.push('not alone'); for (const e of document.querySelectorAll('#' + id + ' .words *')) { const q = e.getBoundingClientRect(); if (q.width && (q.right > innerWidth + 1 || q.left < 0)) { why.push('off screen ' + e.tagName); break; } }
      if (+document.querySelector('#gpu').style.opacity < .9) why.push('wall hidden'); if (innerWidth > 1000 && hit(box('#' + id + ' .words'), box('#gpu'))) why.push('touches wall');
      for (const s of ['#gpuName', '#gpuCount', '#gpuNote']) { const g = box(s); if (g.left < 0 || g.right > innerWidth) why.push(s + ' off screen'); } if (hit(box('#gpuName'), box('#gpuCount'))) why.push('wall labels touch'); return why.length ? id + i + ': ' + why.join(', ') : 'ok'; }, [i, id])); }
  r.bets = r.bets.every(x => x === 'ok') ? 'all ok' : r.bets.filter(x => x !== 'ok');
  if (!other) { await p.evaluate(axe); r.axe = await p.evaluate(async () => (await axe.run()).violations.map(v => [v.id, v.nodes.map(n => n.target[0]).slice(0, 4)])); }
  r.small = await p.evaluate(() => [...document.querySelectorAll('a,button')].filter(e => e.offsetParent && !e.closest('.skip,p,li')).map(e => [e.textContent.trim() || e.getAttribute('aria-label'), Math.round(e.getBoundingClientRect().height)]).filter(x => x[1] < 40));
  r.errs = p.errs; return r;
}
async function controls(b) {
  const p = await open(b, { viewport: { width: 1280, height: 720 } }), r = { name: 'controls' }, y = () => p.evaluate(() => scrollY), tick = n => p.evaluate(n => new Promise(r => { let k = 0; requestAnimationFrame(function f() { ++k < n ? requestAnimationFrame(f) : r(); }); }), n);
  await p.click('#play'); await tick(40); const a = await y(); r.plays = a > 20; r.label = await p.textContent('#roll');
  await p.mouse.move(600, 500); await p.mouse.wheel(0, 10); await p.waitForFunction(() => document.getElementById('roll').textContent === 'Play the film'); r.wheelStops = true;
  await shot(p, 1); await p.focus('#freeze'); await p.keyboard.press('Enter'); await tick(5); r.freezeLabel = await p.textContent('#freeze');
  const look = () => p.evaluate(() => new Promise(d => requestAnimationFrame(() => d(document.getElementById('view').toDataURL().length)))); await p.evaluate(() => new Promise(r => { const g = document.getElementById('layer'); let was, same = 0; requestAnimationFrame(function f() { const v = g.dataset.p; same = v === was ? same + 1 : 0; was = v; same > 60 ? r() : requestAnimationFrame(f); }); }));
  const one = await p.screenshot(), two = (await tick(20), await p.screenshot()); r.frozen = one.equals(two);
  // resizing while frozen must not leave a blank picture
  await p.setViewportSize({ width: 1100, height: 700 }); await tick(6); r.resizeKeepsPicture = (await p.screenshot()).length > 120000;
  await p.keyboard.press('Enter'); await tick(20); const three = await p.screenshot(); await tick(20); r.resumes = !three.equals(await p.screenshot());
  await p.setViewportSize({ width: 1280, height: 720 }); await shot(p, 0); await p.click('.top nav a[href="#try"]'); await p.waitForFunction(() => Math.abs(document.getElementById('try').getBoundingClientRect().top) < 3); r.menu = true;
  r.errs = p.errs; return r;
}
async function live(b, n, ctx) {
  const p = await open(b, ctx), r = { name: 'live ' + n, bad: [] }, wait = (f, a) => p.waitForFunction(f, a, { timeout: 60000 });
  const nums = () => p.evaluate(() => ['deafOut', 'hearsOut'].map(i => document.getElementById(i).textContent.split(' of ').map(Number)));
  await shot(p, 10, true); await p.waitForTimeout(500); r.hiddenFirst = !(await p.isVisible('#calls')); await p.click('#guess .pick button >> nth=0'); await p.waitForTimeout(400); r.answer = await p.textContent('#said'); r.focus = await p.evaluate(() => document.activeElement.id); r.questionGone = !(await p.isVisible('#skipGuess')); await wait(() => +document.getElementById('deafOut').textContent.split(' of ')[1] >= 25); r.at50 = await nums();
  if (r.at50[1][0] !== 0 || r.at50[0][0] < 5) r.bad.push('50 calls');
  await p.focus('#deaf'); await p.keyboard.press('Enter'); await wait(() => document.getElementById('gpuCount').textContent.startsWith('40 ')); r.deaf = 'GPU full';
  await p.focus('#calls'); for (let i = 0; i < 4; i++) await p.keyboard.press('ArrowLeft'); r.slider = await p.textContent('#callsOut'); await wait(() => +document.getElementById('deafOut').textContent.split(' of ')[1] < 15);
  await wait(() => +document.getElementById('deafOut').textContent.split(' of ')[1] >= 20); r.at30 = await nums(); if (r.at30[0][0] || r.at30[1][0]) r.bad.push('30 calls should tie');
  await p.click('#freeze'); const a = JSON.stringify(await nums()); await p.evaluate(() => new Promise(r => { let k = 0; requestAnimationFrame(function f() { ++k < 90 ? requestAnimationFrame(f) : r(); }); })); r.freezes = a === JSON.stringify(await nums());
  // scrolling back up into the film and down again
  // with motion frozen, scrolling still has to change the bet and the wall together
  for (const [f, s] of [[1.5, 'RAM'], [3.5, 'half as many'], [.5, 'Nobody']]) { await bet(p, f); await wait(([i, s]) => document.getElementById('gpuNote').textContent.includes(s) && document.querySelectorAll('#bets details')[i].open, [Math.floor(f), s]); } r.frozenBets = true;
  await p.click('#freeze');
  // what the wall claims in each bet must be what it shows
  const says = async () => p.evaluate(() => ['gpuName', 'gpuCount', 'gpuNote'].map(i => document.getElementById(i).textContent).join(' | ')), until = (f, s) => bet(p, f).then(() => wait(s => document.getElementById('gpuNote').textContent.includes(s), s));
  await until(.5, 'Nobody'); await until(1.5, 'RAM'); await wait(() => document.getElementById('gpuCount').textContent.startsWith('40 ')); await until(2.5, 'ready'); await wait(() => document.getElementById('gpuNote').textContent.includes('starts over')); await until(3.5, 'half as many'); await until(4.5, 'Sent to A'); await wait(() => document.getElementById('gpuNote').textContent.includes('Sent to B')); r.bets = await says();
  await shot(p, 10, true); await wait(() => document.getElementById('gpuCount').textContent.includes('of 40')); r.backToTry = await p.textContent('#callsOut'); await shot(p, 4); r.film = await p.textContent('#gpuCount'); await p.evaluate(() => scrollTo({ top: 1e6, behavior: 'instant' })); await p.waitForFunction(() => +getComputedStyle(document.getElementById('close')).opacity > .9 && document.getElementById('close').getBoundingClientRect().bottom < innerHeight); r.ending = true; r.errs = p.errs; return r;
}
async function story(b, n, ctx) {
  const p = await open(b, ctx), r = { name: 'story ' + n, bad: [] };
  const at = async s => { await shot(p, s); return p.evaluate(() => {
    const box = e => e.getBoundingClientRect(), cap = [...document.querySelectorAll('.shot')].find(e => +getComputedStyle(e).opacity > .3), gpu = document.getElementById('gpu');
    const rects = [...(cap ? cap.children : [])].map(e => { const g = document.createRange(); g.selectNodeContents(e); return [...g.getClientRects()]; }).flat(), pins = [...document.querySelectorAll('.pin')].filter(e => +e.style.opacity > .5).map(e => [e.textContent, box(e.firstChild)]);
    const hit = (a, c) => a.left < c.right && a.right > c.left && a.top < c.bottom && a.bottom > c.top, bad = [];
    for (const [t, q] of pins) { if (q.left < 0 || q.right > innerWidth) bad.push('off screen: ' + t); if (rects.some(c => hit(q, c))) bad.push('on caption: ' + t); if (+gpu.style.opacity > .5 && hit(q, box(gpu))) bad.push('on meter: ' + t); for (const [u, v] of pins) if (u !== t && hit(q, v)) bad.push(t + ' x ' + u); }
    return { n: parseInt(document.getElementById('gpuCount').textContent), note: document.getElementById('gpuNote').textContent, pins: pins.map(x => x[0]), bad }; }); };
  const log = {}; for (const s of [1.2, 2.3, 3.2, 3.8, 4.08, 4.45, 4.9, 5.3]) { const v = log[s] = await at(s); r.bad.push(...v.bad.map(x => s + ' ' + x)); if (!v.pins.length && ![1.2, 3.8].includes(s)) r.bad.push('no label at ' + s); }
  r.meter = [3.2, 3.8, 4.08, 4.45, 4.9, 5.3].map(s => log[s].n + ' ' + log[s].note); const again = await at(3.2); r.backwards = [again.n, again.note, log[3.2].n]; if (Math.abs(again.n - log[3.2].n) > 1 || again.note) r.bad.push('does not run backwards'); r.errs = p.errs; return r;
}
async function noWebgl(b) {
  const c = await b.newContext({ viewport: { width: 1280, height: 720 } }); await c.addInitScript(() => { const g = HTMLCanvasElement.prototype.getContext; HTMLCanvasElement.prototype.getContext = function (t, ...a) { return t === 'webgl2' ? null : g.call(this, t, ...a); }; });
  const p = await c.newPage(), errs = []; p.on('pageerror', e => errs.push(e.message)); await p.goto('file:///' + DOCS + 'index.html'); await shot(p, 4);
  return { name: 'no 3D support', caption: await p.evaluate(() => getComputedStyle(document.querySelectorAll('.shot')[3]).opacity), errs };
}
const d = { viewport: { width: 1440, height: 900 } }, phone = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 };
const want = n => !process.env.ONLY || process.env.ONLY.split(',').includes(n);
const say = r => console.log(JSON.stringify(r));
if (!other) {
  const b = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', args: ['--use-angle=d3d11', '--ignore-gpu-blocklist'] });
  for (const [n, c] of Object.entries({ desktop: d, laptop: { viewport: { width: 1366, height: 680 } }, big: { viewport: { width: 1920, height: 1000 } }, phone, tablet: { viewport: { width: 820, height: 1100 }, isMobile: true, hasTouch: true }, small: { viewport: { width: 320, height: 640 }, isMobile: true, hasTouch: true }, zoom200: { viewport: { width: 720, height: 450 } }, calm: { ...d, reducedMotion: 'reduce' } })) if (want(n)) say(await page(n, b, c).catch(e => ({ name: n, FAILED: e.message.slice(0, 300) })));
  if (want('controls')) say(await controls(b).catch(e => ({ name: 'controls', FAILED: e.message.slice(0, 300) }))); if (want('none')) say(await noWebgl(b)); for (const [n, c] of [['desktop', d], ['phone', phone]]) if (want('live')) say(await live(b, n, c).catch(e => ({ name: 'live ' + n, FAILED: e.message.slice(0, 300) }))); for (const [n, c] of [['desktop', d], ['laptop', { viewport: { width: 1366, height: 680 } }], ['tablet', { viewport: { width: 820, height: 1100 } }], ['phone', phone]]) if (want('story')) say(await story(b, n, c).catch(e => ({ name: 'story ' + n, FAILED: e.message.slice(0, 300) }))); await b.close();
} else {
  const w = await webkit.launch(), f = await firefox.launch();
  for (const [n, b, c] of [['safari', w, d], ['iphone', w, devices['iPhone 15']], ['firefox', f, d]]) if (want(n)) say(await page(n, b, c).catch(e => ({ name: n, FAILED: e.message.slice(0, 300) })));
  await w.close(); await f.close();
}
