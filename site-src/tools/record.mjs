// Records a walk through the whole page to an MP4, frame by frame on a controlled clock, plus the preview image.
// node record.mjs <out.mp4>   (the page must be on http://localhost:8000)
import { chromium } from 'playwright-core';
import { spawn } from 'child_process';
const out = process.argv[2], STEP = 32, FPS = 1000 / STEP;
const b = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', args: ['--use-angle=d3d11', '--ignore-gpu-blocklist'] });
{ // preview image, 1200 x 630
  const p = await b.newPage({ viewport: { width: 1200, height: 630 } }); await p.goto('http://localhost:8000/'); await p.evaluate(() => document.fonts.ready);
  await p.addStyleTag({ content: '.top nav,.run,.actions{display:none!important}' }); await p.waitForFunction(() => document.getElementById('view').width > 1);
  await p.waitForTimeout(1500); await p.screenshot({ path: 'og.png' }); await p.close();
}
const p = await b.newPage({ viewport: { width: 1920, height: 1080 } }); p.on('pageerror', e => console.log('ERR', e.message));
await p.clock.install({ time: 0 }); await p.goto('http://localhost:8000/'); await p.evaluate(() => document.fonts.ready);
await p.clock.pauseAt(2000);
const ff = spawn('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'image2pipe', '-framerate', String(FPS), '-c:v', 'mjpeg', '-i', '-', '-r', '30', '-c:v', 'libx264', '-preset', 'medium', '-crf', '20', '-vf', 'scale=in_range=full:out_range=tv,format=yuv420p', '-color_range', 'tv', '-movflags', '+faststart', out], { stdio: ['pipe', 'inherit', 'inherit'] });
const done = new Promise(r => ff.on('close', r)); let n = 0;
const frame = async () => { await p.clock.runFor(STEP); const j = await p.screenshot({ type: 'jpeg', quality: 94 }); if (!ff.stdin.write(j)) await new Promise(r => ff.stdin.once('drain', r)); if (++n % 250 === 0) console.log('frame', n, 'at', (n / FPS).toFixed(0) + ' s'); };
const hold = async s => { for (let i = 0; i < s * FPS; i++) await frame(); };
const glide = async (to, s) => { const from = await p.evaluate(() => scrollY), k = Math.round(s * FPS); for (let i = 1; i <= k; i++) { const t = i / k, e = t * t * (3 - 2 * t); await p.evaluate(y => scrollTo({ top: y, behavior: 'instant' }), from + (to - from) * e); await frame(); } };
const mid = s => p.evaluate(s => makeFilm.scrollFor(s, true), s);
const part = (id, f) => p.evaluate(([id, f]) => { const e = document.getElementById(id); return e.getBoundingClientRect().top + scrollY + (e.offsetHeight - innerHeight) * f; }, [id, f]);
const press = id => p.evaluate(id => document.getElementById(id).click(), id);

await hold(2.6); await press('play');
while (await p.evaluate(() => document.getElementById('roll').textContent === 'Pause the film')) { await frame(); if (n > 2400) throw new Error('film never ended'); }
console.log('film ended at', (n / FPS).toFixed(1), 's');
await glide(await mid(7), 3); await hold(3.5); // the problem
for (let i = 0; i < 5; i++) { await glide(await part('size', (i + .5) / 5), 1.5); await hold(3.2); } // five figures
await glide(await mid(9), 2.2); await hold(2.8); // what it is
await glide(await mid(10), 2.2); await hold(2); await press('deaf'); await hold(3.5); // try it
await hold(1.6); await press('hears'); await hold(3.4);
for (let i = 0; i < 5; i++) { await glide(await part('bets', (i + .5) / 5), 1.5); await hold(3); } // five bets
await glide(await mid(12), 2.2); await hold(3); // roadmap
await glide(await p.evaluate(() => document.documentElement.scrollHeight - innerHeight), 3.5); await hold(4.5); // the end
ff.stdin.end(); console.log('encoder exit', await done, 'frames', n, 'length', (n / FPS).toFixed(1), 's'); await b.close();
