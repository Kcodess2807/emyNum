// Opens every item in both lists: one open, wall in step, nothing covered or cut off. Screens go to l-*.png
import { chromium } from 'playwright-core'; import { existsSync } from 'fs';
const D='D:/PROJECTS/emyNum/docs/', b = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', args: ['--use-angle=d3d11', '--ignore-gpu-blocklist'] });
for (const [n,c] of [['d',{viewport:{width:1440,height:900}}],['u',{viewport:{width:726,height:1027}}],['m',{viewport:{width:390,height:844},isMobile:true,hasTouch:true}]]) { const p=await b.newPage(c), errs=[]; p.on('pageerror',e=>errs.push(e.message));
 await p.route('http://localhost:8000/**', r => { const f = D + (new URL(r.request().url()).pathname.slice(1) || 'index.html'); return existsSync(f) ? r.fulfill({ path: f }) : r.fulfill({ status: 404 }); });
 await p.goto('http://localhost:8000/'); await p.evaluate(()=>document.fonts.ready); const out=[];
 for (const id of ['size','bets']) { await p.evaluate(id=>{const w=document.querySelector('#'+id+' .words').getBoundingClientRect();scrollTo({top:w.top+scrollY-(innerWidth<801?innerHeight*.38:Math.max(20,(innerHeight-w.height)/2)),behavior:'instant'})},id); await p.waitForTimeout(2200);
  for (let i=0;i<5;i++){ if(i||await p.locator(`#${id} details`).nth(0).evaluate(e=>!e.open)) await p.locator(`#${id} summary`).nth(i).click(); await p.waitForTimeout(1300); if([0,1,3].includes(i)) await p.screenshot({path:`l-${n}-${id}${i}.png`});
   out.push(await p.evaluate(([id,i])=>{const a=[...document.querySelectorAll('#'+id+' details')];return (a.filter(e=>e.open).length===1&&a[i].open?'':'WRONG OPEN ')+['gpuName','gpuCount','gpuNote'].map(x=>document.getElementById(x).textContent).join('/')+' @'+(+document.getElementById('gpu').style.opacity).toFixed(1)},[id,i])); } }
 console.log(n,errs,out.join('\n  ')); await p.close(); } await b.close();
