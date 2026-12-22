import { chromium } from 'playwright-core'; import { existsSync } from 'fs';
const D='D:/PROJECTS/emyNum/docs/', b = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', args: ['--use-angle=d3d11', '--ignore-gpu-blocklist'] }), p=await b.newPage({viewport:{width:1280,height:720}});
await p.route('http://localhost:8000/**', r => { const f = D + (new URL(r.request().url()).pathname.slice(1) || 'index.html'); return existsSync(f) ? r.fulfill({ path: f }) : r.fulfill({ status: 404 }); });
await p.goto('http://localhost:8000/'); await p.waitForTimeout(800); await p.focus('#plan a');
for (let i=0;i<30;i++){ await p.keyboard.press('Shift+Tab'); const e=await p.evaluate(()=>document.activeElement.closest('details')&&document.activeElement.tagName==='SUMMARY'); if(!e) continue; await p.keyboard.press('Enter'); await p.waitForTimeout(3500);
 console.log(await p.evaluate(()=>{const e=document.activeElement;return [e.textContent.trim().slice(0,24),'top '+Math.round(e.getBoundingClientRect().top),'p '+document.getElementById('layer').dataset.p,'wall '+(+document.getElementById('gpu').style.opacity).toFixed(2),document.getElementById('gpuName').textContent].join(' | ')})); }
await b.close();
