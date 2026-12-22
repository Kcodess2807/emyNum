import { chromium } from 'playwright-core'; import { existsSync } from 'fs';
const DIR='D:/PROJECTS/emyNum/docs/', b = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', args: ['--use-angle=d3d11', '--ignore-gpu-blocklist'] });
await Promise.all([['d',{viewport:{width:1440,height:900}}],['m',{viewport:{width:390,height:844},isMobile:true,hasTouch:true}]].map(async([n,c])=>{ const p=await b.newPage(c);
 await p.route('http://localhost:8000/**', r => { const f = DIR + (new URL(r.request().url()).pathname.slice(1) || 'index.html'); return existsSync(f) ? r.fulfill({ path: f }) : r.fulfill({ status: 404 }); });
 await p.goto('http://localhost:8000/'); await p.evaluate(()=>document.fonts.ready); await p.waitForTimeout(1200); await p.screenshot({path:`j-${n}-hero.png`});
 for (const s of [1,2,4]) { await p.evaluate(s=>scrollTo({top:makeFilm.scrollFor(s),behavior:'instant'}),s); await p.waitForTimeout(2500); await p.screenshot({path:`j-${n}-f${s}.png`}); }
 for (const id of ['problem','what','who','try']) { await p.evaluate(id=>{const e=document.getElementById(id),w=e.querySelector('.words').getBoundingClientRect();scrollTo({top:w.top+scrollY-Math.max(20,(innerHeight-w.height)/2),behavior:'instant'})},id); await p.waitForTimeout(2500); await p.screenshot({path:`j-${n}-${id}.png`}); }
 for (const i of [1,2,3]) { await p.evaluate(i=>{const e=document.getElementById('bets');scrollTo({top:e.getBoundingClientRect().top+scrollY+(e.offsetHeight-innerHeight)*(i+.5)/5,behavior:'instant'})},i); await p.waitForTimeout(2000); await p.screenshot({path:`j-${n}-b${i}.png`}); }
})); await b.close();
