// Builds the published page: node site-src/build.mjs  (run from the project folder)
// Reads site-src/index.html and site-src/film.js, writes small, hard-to-read copies to docs/. Edit only the files in site-src.
import { readFileSync, writeFileSync, mkdtempSync } from 'fs'; import { execSync } from 'child_process'; import { tmpdir } from 'os'; import { join, dirname } from 'path'; import { fileURLToPath } from 'url';
const src = dirname(fileURLToPath(import.meta.url)), out = join(src, '..', 'docs'), tmp = mkdtempSync(join(tmpdir(), 'emynum-')), NOTE = '© 2026 emyNum. All rights reserved. Not licensed for copying or reuse.';
const run = c => execSync(c, { stdio: ['ignore', 'pipe', 'inherit'], maxBuffer: 1 << 26 }).toString();
// shaders live in multi-line strings that a JavaScript minifier leaves alone: drop their comments and spare spaces here
const shaders = js => js.replace(/`[^`]*\n[^`]*`/g, s => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '').split('\n').map(l => l.trim().replace(/\s+/g, ' ')).filter(Boolean).join('\n'));
writeFileSync(join(tmp, 'film.js'), shaders(readFileSync(join(src, 'film.js'), 'utf8')));
const js = run(`npx --yes terser@5 "${join(tmp, 'film.js')}" --compress passes=2 --mangle`);
writeFileSync(join(out, 'film.js'), `/*! ${NOTE} */\n` + js);
const html = run(`npx --yes html-minifier-terser@7 --collapse-whitespace --remove-comments --minify-css true --minify-js "{\\"mangle\\":true,\\"compress\\":{\\"drop_console\\":true}}" "${join(src, 'index.html')}"`);
writeFileSync(join(out, 'index.html'), html.replace(/^<!doctype html>/i, m => m + `\n<!-- ${NOTE} -->\n`));
for (const f of ['index.html', 'film.js']) console.log(f, readFileSync(join(src, f)).length, '->', readFileSync(join(out, f)).length, 'bytes');
