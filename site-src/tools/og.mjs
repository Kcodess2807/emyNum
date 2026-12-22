import { chromium } from 'playwright-core'; import { existsSync } from 'fs';
const D='D:/PROJECTS/emyNum/docs/', b = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', args: ['--use-angle=d3d11', '--ignore-gpu-blocklist'] }), p=await b.newPage({viewport:{width:1200,height:630}});
await p.route('http://localhost:8000/**', r => { const f = D + (new URL(r.request().url()).pathname.slice(1) || 'index.html'); return existsSync(f) ? r.fulfill({ path: f }) : r.fulfill({ status: 404 }); });
await p.goto('http://localhost:8000/'); await p.addStyleTag({content:'.top nav,.actions,.run{display:none!important}'}); await p.evaluate(()=>document.fonts.ready); await p.waitForTimeout(1000); await p.screenshot({path:D+'og.png'}); await b.close();
