/* The emyNum film: a landscape where every ridge is one phone call.
   Height is speech, colour is a conversation held in GPU memory, and time moves forward as you scroll.
   New moments are drawn at the "now" edge. The GPU on the horizon has 40 blocks, one per conversation.
   makeFilm(canvas) returns null without WebGL 2, otherwise { size, look, draw, spot, block, times, live }.
   Nothing here is measured: the calls are made up by talk(), and simulate() runs a toy engine on them. */
(() => {
  'use strict';
  const ROWS = 90, HERO = 8, CAP = 40, START = 32, NOW = 3; // the caller we follow, the blocks on the GPU, when the story starts, and where "now" sits

  /* A toy engine. Time is s, in the same units the shader uses.
     plain: a call is loaded when its caller stops talking, and stays until the GPU is full and it has been quiet the longest.
     heard: a call is in memory from just before its caller speaks until just after the model has answered. */
  const talk = (s, id) => { const a = Math.sin(s * .9 + 2.2 * Math.sin(id * .23) + id * .11) + .6 * Math.sin(s * 1.7 + id * .37), t = Math.min(1, Math.max(0, (a - .45) / .7)); return t * t * (3 - 2 * t); };
  const soon = (s, id) => Math.max(talk(s + .35, id), talk(s, id), talk(s - .3, id));
  const STEP = .01, RELOAD = .6, ORDER = [...Array(CAP).keys()].map(n => n * 7 % CAP); // ORDER spreads the first calls over the blocks
  function makeEngine(heroFrom, restFrom, seen) {
    const list = v => Array(ROWS).fill(v), slot = list(-1), used = list(0), known = list(false), due = list(0), warm = list(-1), was = list(false);
    const log = () => ({ cells: Array.from({ length: CAP }, () => [-99, -1, -1]), waits: 0 }), e = { calls: ROWS, turns: 0, plain: log(), heard: log(), slot, known };
    const put = (kind, k, s, id) => { e[kind].cells[k] = [s, id, e[kind].cells[k][1]]; seen?.(kind, k, s, id); };
    e.restart = () => { e.turns = e.plain.waits = e.heard.waits = 0; for (let id = 0; id < ROWS; id++) if (slot[id] < 0) known[id] = false; }; // count afresh: a call's first load is not a wait
    e.held = kind => (kind === 'plain' ? slot : warm).reduce((n, v) => n + (v >= 0), 0);
    e.step = s => {
      for (let id = 0; id < ROWS; id++) {
        const on = id < e.calls && talk(s, id) > .5, stops = was[id] && !on && id < e.calls; was[id] = on;
        if (id >= e.calls) { // hung up
          if (slot[id] >= 0) put('plain', slot[id], s, -1); if (warm[id] >= 0) put('heard', warm[id], s, -1);
          slot[id] = warm[id] = -1; due[id] = 0; known[id] = false; continue;
        }
        if (stops && s >= (id === HERO ? heroFrom : restFrom)) {
          if (known[id]) { e.turns++; if (warm[id] < 0) e.heard.waits++; }
          if (slot[id] >= 0) used[id] = s; else if (known[id]) { e.plain.waits++; seen?.('wait', id, s); due[id] = s + RELOAD; } else due[id] = s;
        }
        if (due[id] && s >= due[id]) {
          due[id] = 0; let k = ORDER.find(n => !slot.includes(n));
          if (k === undefined) { const old = slot.reduce((m, v, n) => v >= 0 && (m < 0 || used[n] < used[m]) ? n : m, -1); k = slot[old]; slot[old] = -1; }
          slot[id] = k; used[id] = s; known[id] = true; put('plain', k, s, id);
        }
        const want = soon(s, id) > .5;
        if (want && warm[id] < 0) { const k = ORDER.find(n => !warm.includes(n)); if (k !== undefined) { warm[id] = k; put('heard', k, s, id); } }
        if (!want && warm[id] >= 0) { put('heard', warm[id], s, -1); warm[id] = -1; }
      }
    };
    return e;
  }
  /* The film plays one recorded run of it, so it can be scrolled forwards and back */
  function simulate(start) {
    const edge = (s, up) => { while ((talk(s, HERO) > .5) === up) s += STEP; while ((talk(s, HERO) > .5) !== up) s += STEP; return s; };
    const a = edge(start, true), b = edge(a, false), c = edge(b, true), d = edge(c, false); // the caller we follow speaks from a to b, is quiet, then speaks from c to d
    const from = b - .5, steps = Math.ceil((d + 4 - from) / STEP), past = new Uint8Array(steps * ROWS), log = () => ({ slots: Array.from({ length: CAP }, () => []), waits: [], count: [] });
    const r = { a, b, c, d, from, steps, past, plain: log(), heard: log(), dropped: null };
    const e = makeEngine(b - STEP, b + 1, (kind, k, s, id) => { if (kind === 'wait') return r.plain.waits.push(s); const l = r[kind].slots[k]; if (kind === 'plain' && r.dropped === null && l.length && l[l.length - 1][1] === HERO) r.dropped = s; l.push([s, id]); });
    for (let i = 0; i < steps; i++) { e.step(from + i * STEP); for (let id = 0; id < ROWS; id++) if (e.slot[id] >= 0) past[i * ROWS + id] = 255; r.plain.count.push(e.held('plain')); r.heard.count.push(e.held('heard')); }
    return r;
  }

  const COMMON = `#version 300 es
precision highp float; precision highp int;
uniform mat4 uVP; uniform vec2 uRes, uSunAt; uniform float uFlow, uFocus, uSink, uRise, uSwell, uLow, uRipple, uNow, uPolicy, uFrom, uLong, uStar, uGlow, uWall, uCalls, uBuilt, uOpen, uTie, uCalm, uKeep, uSplit, uPair, uShelf, uSun, uPx, uLine; uniform int uCols; uniform sampler2D uMap, uPast; uniform vec4 uSlot[41], uFall[40], uPlace, uTry;
uniform vec3 uBase, uHot, uSunA, uSunB, uSunC, uCold, uLit; // the colour look
float depth(float id) { return 4. - id * .5; }
float span(float id) { return 12. + id * .56; }
float wide(float id) { return 2. * span(id) / float(uCols); }
float where(float col, float id) { return col * wide(id) - span(id) - mod(uFlow / .55, wide(id)); } // points move with the line, so peaks keep their shape
vec3 sky(vec2 frag) { // a low sun behind the far ridges
  vec2 q = (frag / uRes * 2. - 1. - uSunAt) * vec2(uRes.x / uRes.y, 1.); q.y = q.y < 0. ? -q.y * .7 : q.y;
  float r = length(q * vec2(.62, 1.15));
  return uBase + uSun * (uSunA * .62 * exp(-r * 4.6) + uSunB * .42 * exp(-q.y * 3.4 - abs(q.x) * .55) + uSunC * .30 * exp(-q.y * 1.25));
}`;

  /* Step 1: work out every ridge once per frame, into a small picture. Height is in R and G, memory in B. */
  const MAP = COMMON + `
out vec4 o;
float hash(int a, int b) { uint h = uint(a) * 374761393u + uint(b) * 668265263u; h = (h ^ (h >> 13)) * 1274126177u; return float((h ^ (h >> 16)) & 65535u) / 65535.; }
float noise(float x, int id) { float i = floor(x), f = x - i; f = f * f * (3. - 2. * f); return mix(hash(int(i), id), hash(int(i) + 1, id), f); }
float talk(float s, float id) { return smoothstep(.45, 1.15, sin(s * .9 + 2.2 * sin(id * .23) + id * .11) + .6 * sin(s * 1.7 + id * .37)); }
void main() {
  float id = floor(gl_FragCoord.y), x = where(floor(gl_FragCoord.x), id), s = x * .55 + uFlow, far = id / ${ROWS}.; int n = int(id);
  float v = noise(s * 6., n) * .5 + noise(s * 15., n + 200) * .32 + noise(s * 38., n + 400) * .18 * (1. - far);
  float h = talk(s, id) * (.12 + 2.3 * v * v) * mix(.75, 1.3, hash(n, 7)) + .03 * noise(s * 24., n + 600) * (1. - far);
  h *= max(1. - uSink, smoothstep(0., .3, uRise * 1.3 - far)) * (1. + (n == ${HERO} ? 0. : .85) * exp(-pow((far - uSwell) / .17, 2.)) + uLow * 1.5 * smoothstep(.04, .3, far) * exp(-pow((far - uRipple) / .13, 2.))) * mix(1., .36, uLow) * mix(1., n == ${HERO} ? .8 : 0., uFocus);
  float done = 1. - smoothstep(uNow - .07, uNow + .03, x); done = mix(done, 1., uOpen); h *= (n == ${HERO} ? done : 1.) * clamp(uCalls - id, 0., 1.); // nothing after now has happened yet
  h *= 1. - uCalm;
  float held = texture(uPast, vec2((id + .5) / ${ROWS}., (s - uFrom) / uLong)).r; float soon = max(max(talk(s + .35, id), talk(s, id)), talk(s - .3, id));
  float q = clamp(h / 4., 0., .9999) * 255.;
  o = vec4(floor(q) / 255., fract(q), uGlow * (1. - uCalm) * done * clamp(uCalls - id, 0., 1.) * (1. - smoothstep(uBuilt, uBuilt + .05, far)) * max(uKeep, mix(held, soon, uPolicy)), 1.);
}`;

  /* Step 2: draw the ridges from that picture */
  const LAND = COMMON + `
uniform int uOnly; out float vDrop, vHot, vFar, vSide, vDim; out vec3 vHaze;
vec3 point(int col, int row, out float hot) { vec4 t = texelFetch(uMap, ivec2(clamp(col, 0, uCols), row), 0); hot = t.b; float id = float(row); return vec3(where(float(col), id), (t.r * 255. + t.g) / 255. * 4., depth(id)); }
void main() {
  int col = gl_VertexID >> 1, row = uOnly < 0 ? gl_InstanceID : uOnly; float side = float(gl_VertexID & 1), no; vec3 w = point(col, row, vHot);
  vDim = mix(1., row == ${HERO} ? 1. : .16, uFocus) * mix(1., row == ${HERO} ? 1. : .68, uStar) * (w.x > uNow ? mix(row == ${HERO} ? .3 : .62, 1., uOpen) : 1.) * mix(.35, 1., clamp(uCalls - float(row), 0., 1.));
  vFar = (1. - exp(-pow(float(row) / ${ROWS}., 1.6) * 3.4));
  if (uLine == 0.) { vDrop = side * (w.y + 1.2); gl_Position = uVP * vec4(w.x, w.y - vDrop, w.z, 1.); vSide = 0.; vHaze = sky((gl_Position.xy / max(gl_Position.w, .7) * .5 + .5) * uRes); return; }
  vec4 a = uVP * vec4(point(col - 1, row, no), 1.), b = uVP * vec4(point(col + 1, row, no), 1.), c = uVP * vec4(w, 1.);
  vDrop = 0.; vHaze = vec3(0.); vSide = side * 2. - 1.;
  if (c.w < .7) { gl_Position = vec4(2., 2., 2., 1.); return; }
  vec2 m = c.xy / c.w * uRes, d1 = normalize(m - a.xy / max(a.w, .7) * uRes + vec2(1e-4, 0.)), d2 = normalize(b.xy / max(b.w, .7) * uRes - m + vec2(1e-4, 0.));
  if (col == 0) d1 = d2; if (col == uCols) d2 = d1;
  vec2 d = normalize(d1 + d2 + vec2(1e-4, 0.)); float corner = 1. / max(dot(d, d1), .4); // keeps the width steady around sharp peaks
  c.xy += vec2(-d.y, d.x) * corner * vSide * (uLine > 8. ? uLine * min(1., 9. / c.w) * uPx : max(uLine * uPx, 2.) * (row == ${HERO} ? 1. + .9 * max(uFocus, uWall) : 1.)) / uRes * c.w;
  c.z -= .00008 * c.w; gl_Position = c;
}`;

  const INK = COMMON + `
in float vDrop, vHot, vFar, vSide, vDim; in vec3 vHaze; out vec4 o;
void main() {
  float lit = vHot * vDim * (1. - vFar);
  if (uLine == 0.) { o = vec4(mix(uBase, vHaze, vFar) + uHot * lit * (.42 * exp(-vDrop * 5.) + .12 * exp(-vDrop * 1.3)), 1.); return; }
  if (uLine > 8.) { o = vec4(uHot * lit * (exp(-vSide * vSide * 5.) - .0067) * .26, 0.); return; }
  vec3 c = mix(uCold, uLit, min(vHot * 1.2, 1.));
  float al = (1. - smoothstep(.45, 1., abs(vSide))) * vDim * (1. - vFar * .95); o = vec4(c * al, al);
}`;

  /* Step 3: the GPU on the horizon, the strings of light that tie each call to its block, and the points where lines are being drawn */
  const THINGS = COMMON + `
uniform int uKind; out vec2 vAt; flat out vec4 vSlot; out float vT;
vec3 block(int k) { int c = k % 10; return uPlace.xyz + vec3((float(c) - 4.5) * 3.75 + (c < 5 ? -uSplit : uSplit) + (c % 2 == 0 ? uPair : -uPair), (1.5 - float(k / 10)) * 2.55, 0.) * uPlace.w; }
vec3 pen(int row) { float id = float(row), c = (uNow - .12 + span(id) + mod(uFlow / .55, wide(id))) / wide(id); vec4 t = texelFetch(uMap, ivec2(int(c), row), 0); return vec3(uNow - .06, (t.r * 255. + t.g) / 255. * 4., depth(id)); }
vec3 along(vec3 a, vec3 b, float t, float sag) { vec3 m = mix(a, b, .5) + vec3(0., 1.2 - sag * 14., 0.); return mix(mix(a, m, t), mix(m, b, t), t); }
void main() {
  int i = gl_InstanceID; vT = 0.; vAt = vec2(gl_VertexID & 1, (gl_VertexID >> 1) & 1) * 2. - 1.;
  if (uKind < 2) { // blocks, then the light falling out of them
    vSlot = uKind == 0 ? uSlot[i] : uFall[i]; vec3 c = block(uKind == 1 && uShelf > 0. ? 30 + i % 10 : i); if (uKind == 1) c.y -= uShelf > 0. ? smoothstep(0., .5, vSlot.z) * uShelf * uPlace.w : vSlot.z * vSlot.z * 34.;
    gl_Position = uVP * vec4(c + vec3(vAt * vec2(1.65, 1.05) * 1.7 * uPlace.w, uKind == 1 ? .05 : 0.), 1.); return;
  }
  if (uKind == 2) { // strings
    float side = vAt.x, t = float(gl_VertexID >> 1) / 48.; vSlot = uSlot[i]; vT = t; int k = i, row = int(vSlot.x); float sag = 0.;
    if (i == 40) { k = int(uTry.x); row = ${HERO}; sag = uTry.w; }
    if (row < 0) { gl_Position = vec4(2., 2., 2., 1.); return; }
    vec3 a = pen(row), b = block(k) - vec3(0., 1.05 * uPlace.w, 0.); vec4 p = uVP * vec4(along(a, b, t, sag), 1.), q = uVP * vec4(along(a, b, t + .02, sag), 1.);
    vec2 d = normalize((q.xy / q.w - p.xy / p.w) * uRes + vec2(1e-4, 0.)); bool star = i == 40 || row == ${HERO};
    p.xy += vec2(-d.y, d.x) * side * (star ? 5. : 2.6) * uPx / uRes * p.w; vAt = vec2(side, star ? 1. : 0.); gl_Position = p; return;
  }
  vec3 w = pen(i); vec4 m = texelFetch(uMap, ivec2(int((uNow - .12 + span(float(i)) + mod(uFlow / .55, wide(float(i)))) / wide(float(i))), i), 0); // points at now
  vSlot = vec4(m.b, i == ${HERO} ? 1. : 0., 0., 0.); gl_Position = uVP * vec4(w, 1.); gl_Position.z -= .0004 * gl_Position.w;
  gl_PointSize = clamp((i == ${HERO} ? 260. : 56.) / gl_Position.w, i == ${HERO} ? 20. : 3., 34.) * uPx; vT = clamp(uCalls - float(i), 0., 1.) * (1. - uOpen) * (i == ${HERO} ? 1. : (1. - uFocus) * mix(1., .5, uStar)) * exp(-float(i) * .03);
}`;
  const LIGHT = COMMON + `
uniform int uKind; in vec2 vAt; flat in vec4 vSlot; in float vT; out vec4 o;
void main() {
  if (uKind < 2) {
    vec2 p = vAt * vec2(1.65, 1.05) * 1.7, e = abs(p) - vec2(1.65, 1.05) + .22; float d = length(max(e, 0.)) + min(max(e.x, e.y), 0.) - .22, aa = fwidth(d), in_ = 1. - smoothstep(-aa, aa, d), lit = vSlot.y, star = vSlot.w;
    vec3 hot = mix(uHot, uLit, .25 + .3 * star); float halo = exp(-max(d, 0.) * 3.4) * (1. - in_) * smoothstep(1., .72, max(abs(vAt.x), abs(vAt.y)));
    if (uKind == 1) { o = vec4(mix(uCold, hot, .5) * in_ * lit * .8 + hot * halo * lit * .3, 0.) * uWall; return; }
    float edge = smoothstep(.13, .05, abs(d + .07)), cells = smoothstep(.06, .02, abs(fract(p.x * 1.55 + .5) - .5)) * .35 + smoothstep(.06, .02, abs(p.y)) * .35;
    vec3 body = uBase * .7 + mix(uCold * .05, hot * (.62 + .3 * p.y), lit) * (1. - cells * .5) + mix(uCold * .34, uLit, lit) * edge * .7 + vec3(1.) * star * edge * lit * .8;
    body += vec3(1.) * exp(-vSlot.z * 9.) * lit * .5; // a flash as a conversation lands
    o = vec4((body * in_ + hot * halo * lit * (.4 + .5 * star)), in_) * uWall; return;
  }
  if (uKind == 2) {
    float soft = exp(-vAt.x * vAt.x * 3.2) - .04, star = vAt.y, run = exp(-pow((vT - vSlot.z / .5) * 7., 2.));
    vec3 c = mix(uHot, uLit, .5 * star); float a = vSlot.y * (mix(.09, .75, star) * (1. - .6 * uStar * (1. - star)) + run * .55) * smoothstep(0., .02, vT);
    if (vSlot.x == -2.) { c = vec3(1.); a = uTry.z * step(vT, uTry.y) * (.55 + .45 * sin(vT * 90.)); } // looking for a conversation that is no longer there
    o = vec4(c * max(soft, 0.) * a * uWall * uTie, 0.); return;
  }
  float r = length(gl_PointCoord * 2. - 1.); vec3 c = mix(uCold * 1.15, uLit, vSlot.x); if (vSlot.y > .5) c = mix(vec3(1.), uLit, .5 * vSlot.x);
  float a = (smoothstep(.5, .34, r) + .35 * exp(-r * r * 5.) * smoothstep(1., .6, r)) * vT; o = vec4(c * a, a * .6);
}`;

  const FULL = `#version 300 es
void main() { gl_Position = vec4(vec2(gl_VertexID & 1, gl_VertexID >> 1) * 4. - 1., .9999, 1.); }`;
  const SKY = COMMON + `out vec4 o;
void main() { float n = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715)))); o = vec4(sky(gl_FragCoord.xy) + (n - .5) / 170., 1.); }`;

  /* The camera for each shot */
  const SHOTS = [
    { at: [0, 2.5, 8.5], to: [0, 3.5, -12], fov: 42, sun: 1, focus: 0 },
    { at: [-1.2, 4.2, 10.5], to: [.9, 1.6, -12], fov: 44, sun: .25, focus: 0 },
    { at: [-1.2, 2.0, 8.2], to: [.2, .35, 0], fov: 44, sun: 0, focus: 1 },
    { at: [.2, 3.5, 11.6], to: [.5, 2.4, -14], fov: 44, sun: .22, focus: 0 },
    { at: [.9, 3.9, 12], to: [.9, 2.75, -14], fov: 44, sun: .34, focus: 0 },
    { at: [0, 3.6, 11.4], to: [.8, 2.5, -14], fov: 44, sun: .75, focus: 0 },
    { at: [-2, 6.5, 15], to: [2, 2.6, -14], fov: 44, sun: .3, focus: 0 }, // 6, unseen: the film hands over to live time here
    { at: [-2.2, 3.3, 10.6], to: [1.6, 2.6, -14], fov: 44, sun: .8, focus: 0 }, // 7 the problem
    { at: [-.4, 3.7, 12], to: [.2, 2.6, -14], fov: 44, sun: .4, focus: 0 }, // 8 how big it is
    { at: [-2.6, 2.9, 9.6], to: [1.2, 2.6, -14], fov: 44, sun: 1, focus: 0 }, // 9 what emyNum is
    { at: [.2, 3.7, 12], to: [.2, 2.55, -14], fov: 44, sun: .5, focus: 0 }, // 10 try it
    { at: [.9, 3.9, 12], to: [.6, 2.65, -14], fov: 44, sun: .45, focus: 0 }, // 11 the five bets
    { at: [-1.5, 3.4, 9.5], to: [.5, 2.6, -13], fov: 44, sun: .9, focus: 0 }, // 12 roadmap
    { at: [0, 1.9, 8.5], to: [0, 2.7, -12], fov: 42, sun: 1, focus: 0 } // 13 the end, back where it began
  ];
  const ramp = (q, a, b) => Math.min(1, Math.max(0, (q - a) / (b - a)));
  const SIM = simulate(START);
  /* The script: which moment of the calls is "now" at each scroll position. It runs forward, rewinds once at 4.54, and plays the same moment again. */
  const TIME = (({ a, b, c, d, dropped }) => [[.5, a - 3.4], [.95, a - 2], [1.36, a - .7], [1.66, a - .2], [1.98, b + .02], [2.12, b + .3], [2.42, b + .95], [2.66, b + 1.02], [3.4, b + 2.5], [3.6, b + 2.8], [3.98, dropped - .02], [4.12, dropped + .4], [4.17, c - .3], [4.36, d + .02], [4.5, d + .55], [4.55, d + .55], [4.7, c - 1], [5.08, d + .02], [5.42, d + .8], [6.1, d + 1.2]])(SIM);
  const timeAt = q => { const i = Math.max(1, TIME.findIndex(k => k[0] >= q)), [q0, t0] = TIME[i - 1], [q1, t1] = TIME[i]; return lerp(t0, t1, ramp(q, q0, q1)); };
  const between = (q, a, b, c, d) => ramp(q, a, b) * (1 - ramp(q, c, d));
  const CUT = 6.1; // from here on, time runs by itself
  const wallAct = (q, live) => q > 7.2 && q < 8.8 ? 5 + live.fact : q > 10.5 && q < 12 ? live.bet : -1; // what the wall is acting out: bets 0 to 4, figures 5 to 8, or nothing
  const story = (q, live) => {
    if (q > CUT) {
      const w = between(q, 9.2, 9.75, 11.25, 11.8);
      return { t: live.t, policy: live.policy, glow: 1, sink: 0, rise: 1, now: NOW, open: 1 - smooth(w), pens: w, wall: Math.max(between(q, 7.3, 7.9, 8.1, 8.7), between(q, 9.3, 9.9, 11.1, 11.7)), star: 0, bet: wallAct(q, live),
        low: smooth(ramp(q, 12.2, 12.9)), calls: lerp(ROWS, live.shown, w), built: lerp(1.2, live.built, between(q, 11.25, 11.8, 12.2, 12.75)), live: true };
    }
    const policy = q < 1.5 ? 1 : ramp(q, 4.58, 4.68), t = q < .5 ? 0 : timeAt(q), { c, d, dropped } = SIM;
    return {
      t, policy, glow: q < 1.5 ? .85 * (1 - ramp(q, .08, .42)) : 1, sink: ramp(q, .1, .48), rise: ramp(q, .55, 1.2),
      now: NOW, open: Math.max(1 - smooth(ramp(q, 1.3, 1.65)), smooth(ramp(q, 5.45, CUT))), pens: ramp(q, 1.5, 1.7) * (1 - ramp(q, 5.5, 5.9)), wall: between(q, 2.36, 2.6, 5.5, 6), calls: ROWS, built: 1.2, bet: -1,
      star: policy < .5 ? ramp(t, dropped - .25, dropped) * ramp(q, 3.9, 4) : ramp(q, 4.68, 4.74) * (1 - ramp(q, 5.12, 5.24))
    };
  };
  /* Colour looks. hot is memory on the GPU, cold is an ordinary line, sunA to sunC run from the sun outwards. */
  const LOOKS = {
    ember: { base: [.026, .023, .022], hot: [1, .47, .13], sunA: [1, .60, .28], sunB: [.82, .30, .11], sunC: [.34, .12, .08], cold: [.80, .77, .74], lit: [1, .66, .34] },
    teal: { base: [.010, .032, .038], hot: [1, .44, .15], sunA: [1.35, .56, .22], sunB: [.20, .40, .42], sunC: [.05, .34, .38], cold: [.50, .78, .78], lit: [1, .68, .40] },
    aurora: { base: [.010, .026, .022], hot: [.14, .92, .50], sunA: [.66, 1, .80], sunB: [.10, .58, .42], sunC: [.04, .26, .24], cold: [.70, .78, .75], lit: [.58, 1, .76] },
    dusk: { base: [.032, .018, .034], hot: [1, .28, .42], sunA: [1, .72, .50], sunB: [.88, .28, .36], sunC: [.36, .12, .30], cold: [.80, .74, .81], lit: [1, .62, .67] },
    moon: { base: [.020, .020, .020], hot: [.80, .78, .74], sunA: [1, .98, .92], sunB: [.40, .39, .37], sunC: [.15, .15, .14], cold: [.42, .42, .41], lit: [1, .99, .95] }
  };
  function lerp(a, b, t) { return Array.isArray(a) ? a.map((v, i) => lerp(v, b[i], t)) : a + (b - a) * t; }
  const smooth = t => t * t * (3 - 2 * t), ease = t => t * t * t * (t * (6 * t - 15) + 10);
  const shotAt = p => { // hold on each shot, then move to the next
    const glide = p > 5 && p < 7, i = glide ? 5 : Math.min(SHOTS.length - 2, Math.max(0, Math.floor(p))), f = Math.min(1, Math.max(0, p - i)), t = smooth(glide ? ramp(p, 5.2, 7) : f), o = {};
    for (const k in SHOTS[0]) o[k] = lerp(SHOTS[i][k], SHOTS[glide ? 7 : i + 1][k], t); return o;
  };

  /* The same sums as the shader, so labels and the meter follow the picture exactly */
  function hash(a, b) { let h = (Math.imul(a, 374761393) + Math.imul(b, 668265263)) >>> 0; h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0; return ((h ^ (h >>> 16)) & 65535) / 65535; };
  const noise = (x, id) => { const i = Math.floor(x); let f = x - i; f = f * f * (3 - 2 * f); return hash(i, id) + (hash(i + 1, id) - hash(i, id)) * f; };
  const height = (s, id) => { const far = 1 - id / ROWS, v = noise(s * 6, id) * .5 + noise(s * 15, id + 200) * .32 + noise(s * 38, id + 400) * .18 * far; return talk(s, id) * (.12 + 2.3 * v * v) * (.75 + .55 * hash(id, 7)) + .03 * noise(s * 24, id + 600) * far; };
  const sub = (a, b) => a.map((v, i) => v - b[i]), cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], unit = a => { const l = Math.hypot(...a); return a.map(v => v / l); };
  function camera(at, to, fov, aspect) {
    const f = unit(sub(to, at)), r = unit(cross(f, [0, 1, 0])), u = cross(r, f), n = .7, z = 140;
    const t = 1 / Math.tan(fov * Math.PI / 360), A = (z + n) / (n - z), B = 2 * z * n / (n - z), sx = t / aspect;
    const V = [[...r, -dot(r, at)], [...u, -dot(u, at)], [...f.map(v => -v), dot(f, at)]];
    const M = []; for (let c = 0; c < 4; c++) M.push(sx * V[0][c], t * V[1][c], A * V[2][c] + (c === 3 ? B : 0), -V[2][c]);
    return { M: new Float32Array(M), horizon: -f[1] / Math.hypot(f[0], f[2]) * t };
  }

  window.makeFilm = canvas => {
    const screen = v => { const c = [0, 1, 3].map(r => [...v, 1].reduce((t, q, i) => t + q * last[i * 4 + r], 0)); return c[2] > .7 ? [c[0] / c[2] * .5 + .5, .5 - c[1] / c[2] * .5] : null; };
    const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, powerPreference: 'high-performance' });
    if (!gl) return null;
    const build = (v, f) => {
      const p = gl.createProgram();
      for (const [type, src] of [[gl.VERTEX_SHADER, v], [gl.FRAGMENT_SHADER, f]]) { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); gl.attachShader(p, s); }
      gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
      const at = {}; return { p, u: n => at[n] ??= gl.getUniformLocation(p, n) };
    };
    const map = build(FULL, MAP), land = build(LAND, INK), back = build(FULL, SKY), things = build(THINGS, LIGHT);
    const tex = gl.createTexture(), fb = gl.createFramebuffer(); gl.bindTexture(gl.TEXTURE_2D, tex);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.NEAREST], [gl.TEXTURE_MAG_FILTER, gl.NEAREST], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    const past = gl.createTexture(); gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, past); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, ROWS, SIM.steps, 0, gl.RED, gl.UNSIGNED_BYTE, SIM.past);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    // after the film the same engine keeps running; its last 40 seconds are kept in a ring
    const RING = 4096, ring = gl.createTexture(), line = new Uint8Array(ROWS), engine = makeEngine(SIM.b - STEP, SIM.b + 1), live = { t: SIM.from, policy: 1, shown: ROWS, built: 1 / 6, bet: 0, age: 0, keep: 0, split: 0, pair: 0, shelf: 0, tie: 1, fact: 0, act: -1 }; let tick = 0;
    gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, ring); gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, ROWS, RING, 0, gl.RED, gl.UNSIGNED_BYTE, new Uint8Array(ROWS * RING));
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.REPEAT]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    const run = until => {
      gl.activeTexture(gl.TEXTURE2);
      while (SIM.from + tick * STEP <= until) { engine.step(SIM.from + tick * STEP); for (let id = 0; id < ROWS; id++) line[id] = engine.slot[id] >= 0 ? 255 : 0; gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, tick % RING, ROWS, 1, gl.RED, gl.UNSIGNED_BYTE, line); tick++; }
      gl.activeTexture(gl.TEXTURE0); live.t = until;
    };
    run(SIM.d + 1.2); // live time starts where the film ends, so the first time through is one unbroken shot
    gl.activeTexture(gl.TEXTURE0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0); gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.bindVertexArray(gl.createVertexArray());
    let w = 1, h = 1, px = 1, cols = 640, flow = START, clock = 0, mode = 1, built = 1 / 6, wish = ROWS, last = null, now = null, place = [0, 0, 0, 1], look = LOOKS.ember, want = look;
    // what is in each block at time t
    const slots = new Float32Array(164), fall = new Float32Array(160), attempt = new Float32Array(4);
    /* The five bets. Each one sets up the wall to show what it claims: 0 room for all, 1 a shelf of slower memory, 2 a changed prompt, 3 calls that need twice the space, 4 two servers. */
    const BETS = [30, 50, 30, 20, 30], CHART = [
      k => Math.floor(k / 10) * 5 + k % 5 < (k % 10 > 4 ? 18 : 10), // 0.31 s and 0.54 s, where 20 blocks are 0.6 s
      (k, age) => { const t = age % 7.5, half = k % 10 > 4, n = Math.floor(k / 10) * 5 + k % 5; return t * 20 / (half ? .6 : 4.3) > n + .5; }, // 4.3 s against 0.6 s, at real speed
      k => k < 16, // 40% of the work
      (k, age) => ORDER.indexOf(k) < (age % 9 < 2 ? 38 : Math.max(4, 38 - (age % 9 - 2) * 26)), // 95% falls to 10% and stays there
      k => k % 10 < 5 || Math.floor(k / 10) * 5 + k % 5 < 13 // 1.55 times less: 20 blocks against 13
    ], lit = new Float32Array(CAP), halo = new Float32Array(CAP), soft = (a, k, goal, dt, speed = 5) => a[k] += (goal - a[k]) * (dt ? 1 - Math.exp(-dt * speed) : 1), shelf = Array(10).fill(null), HOME = 11, AWAY = 17;
    const seat = ORDER.filter(k => k !== HOME && k !== AWAY), owner = n => { const o = Array(CAP).fill(-1); o[HOME] = HERO; seat.slice(0, n - 1).forEach((k, i) => { o[k] = i < HERO ? i : i + 1; }); return o; }, room = owner(30);
    const act = (s, dt) => {
      if (s.bet > 4) { s.age = live.age; for (let k = 0; k < CAP; k++) slots.set([-1, soft(lit, k, CHART[s.bet - 5](k, live.age) ? 1 : 0, dt, 14), 9, soft(halo, k, 0, dt)], k * 4); return; }
      const b = s.bet, age = live.age, turn = b === 2 ? age % 6 : b === 4 ? age % 7 : 0, lost = b === 2 && turn > 1.6 && turn < 3.6, away = b === 4 && turn > 3; s.odd = lost || away;
      for (let k = 0; k < CAP; k++) {
        const id = b === 3 ? k >> 1 : room[k], hero = id === HERO, goal = id < 0 || (hero && lost) ? 0 : 1; soft(lit, k, goal, dt); soft(halo, k, hero ? 1 : 0, dt);
        slots.set([hero && s.odd ? -1 : id, lit[k], hero && b === 2 && turn >= 3.6 ? turn - 3.6 : 9, halo[k]], k * 4); if (hero && s.block < 0) s.block = k;
      }
      if (s.odd) attempt.set([lost ? HOME : AWAY, Math.min(1, (turn - (lost ? 1.6 : 3)) / 1.4), 1, 0]);
      s.used = BETS[b]; if (live.shelf > .01) stack(s);
    };
    const stack = s => { // calls pushed out of the GPU wait here
      shelf.forEach((v, i) => { if (v && (engine.slot[v.id] >= 0 || v.id >= engine.calls)) shelf[i] = null; });
      for (let id = 0; id < engine.calls; id++) if (engine.known[id] && engine.slot[id] < 0 && !shelf.some(v => v?.id === id)) { const i = shelf.indexOf(null); if (i >= 0) shelf[i] = { id, at: s.t }; }
      fall.fill(0); shelf.forEach((v, i) => { if (v) fall.set([v.id, .62 * live.shelf, s.t - v.at, 0], i * 4); });
    };
    const fill = (s, dt) => {
      const kind = s.policy < .5 ? 'plain' : 'heard', log = SIM[kind]; slots.fill(-1); fall.fill(0); attempt.fill(0); s.block = -1; slots.set([-2, 1, 9, 1], 160);
      if (s.bet >= 0 && s.bet !== 1) return act(s, dt);
      for (let k = 0; k < CAP; k++) {
        let at, id, before;
        if (s.live) [at, id, before] = engine[kind].cells[k]; else { const events = log.slots[k]; let n = events.length - 1; while (n >= 0 && events[n][0] > s.t) n--; [at, id] = n < 0 ? [-99, -1] : events[n]; before = n > 0 ? events[n - 1][1] : -1; }
        const since = s.t - at;
        slots.set([id, id < 0 ? Math.max(0, 1 - since / .25) : Math.min(1, since / .12), since, id === HERO || (id < 0 && before === HERO) ? 1 : 0], k * 4);
        if (s.policy < .5 && before >= 0 && since < .7) fall.set([before, 1 - since / .7, since, before === HERO ? 1 : 0], k * 4);
        if (id === HERO) s.block = k;
        if (before === HERO && s.policy < .5 && since < .6) { attempt.set([k, 1, .9 * (1 - since / .6), since]); } // the string falls away
      }
      const { d } = SIM; if (!s.live && s.policy < .5 && s.t > d && s.t < d + RELOAD) attempt.set([SIM.plain.slots.findIndex(e => e.some(([at, id]) => id === HERO && at > d)), (s.t - d) / RELOAD, 1, 0]);
      const i = Math.min(SIM.steps - 1, Math.max(0, Math.round((s.t - SIM.from) / STEP))); s.used = s.live ? engine.held(kind) : log.count[i]; if (s.bet === 1) { stack(s); for (let k = 0; k < CAP; k++) { slots[k * 4 + 1] = soft(lit, k, slots[k * 4 + 1], dt); slots[k * 4 + 3] = soft(halo, k, slots[k * 4 + 3], dt); } }
    };
    return {
      times: SIM, voice: talk,
      /* Live part of the page: which policy to show, how many calls, how much of the land has come to life */
      live: { set policy(v) { mode = v; }, set calls(v) { wish = v; if (engine.calls !== v) { engine.calls = v; engine.restart(); } }, set built(v) { built = v; }, set tie(v) { live.tie = v; }, set bet(v) { live.bet = v; }, set fact(v) { live.fact = v; }, get score() { return { turns: engine.turns, plain: engine.plain.waits, heard: engine.heard.waits }; } },
      size(cw, ch, ratio) { px = ratio; w = canvas.width = Math.round(cw * ratio); h = canvas.height = Math.round(ch * ratio); cols = cw < 700 ? 360 : 560; gl.bindTexture(gl.TEXTURE_2D, tex); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, cols + 1, ROWS, 0, gl.RGBA, gl.UNSIGNED_BYTE, null); },
      look(name, now) { want = LOOKS[name] || LOOKS.ember; if (now) look = want; },
      draw(p, dt, sway = [0, 0], q = p) { // p moves the camera, q tells the story
        if (look !== want) { const t = 1 - Math.exp(-(dt || 1) * 5), o = {}; let gap = 0; for (const k in want) { o[k] = lerp(look[k], want[k], t); o[k].forEach((v, i) => { gap = Math.max(gap, Math.abs(v - want[k][i])); }); } look = gap < .003 ? want : o; }
        const act = q > CUT ? wallAct(q, live) : -1, bet = act < 5 ? act : -1, calls = bet < 0 ? wish : 50; if (act !== live.act) { live.act = act; live.age = -1; } if (engine.calls !== calls) { engine.calls = calls; engine.restart(); }
        live.age = live.age < 0 ? (dt ? 0 : 2.6) : live.age + dt; // a still picture shows the moment that matters
        if (q > CUT) { // live time: brisk where one call or the experiment is shown, slow elsewhere
          run(live.t + dt * lerp(.16, .55, between(q, 9.4, 9.7, 11.4, 11.7))); const t = 1 - Math.exp(-(dt || 1) * 4);
          live.policy = lerp(live.policy, bet === 1 ? 0 : q > 9.3 && q < 10.5 ? mode : 1, Math.min(1, t * 1.6)); live.shown = lerp(live.shown, bet < 0 ? wish : BETS[bet], t);
          for (const [k, v] of [['keep', bet >= 0 && bet !== 1], ['split', act === 4 || act === 5 || act === 6 || act === 9], ['pair', bet === 3], ['shelf', bet === 1]]) { live[k] = lerp(live[k], +v, t); if (Math.abs(live[k] - v) < .004) live[k] = +v; } live.built = lerp(live.built, built, t);
        }
        const s = Object.assign(shotAt(p), story(q, live), { calm: Math.min(1, Math.abs(live.t - SIM.d - 1.2) / .2) * between(q, 5.55, 6, 6.2, 6.75) }), aspect = w / h, fov = s.fov * (aspect < 1 ? 1.28 + .5 * s.focus : 1);
        clock += dt; flow = q < .5 ? START + clock * .12 : s.t - NOW * .55; fill(s, dt);
        const slim = Math.min(1, aspect / 1.75), pan = aspect < 1.3 ? [0, 2.6, 1.6, 2.4, 1.9, 2.4, 0, 0, 2.4, 0, 2.4, 2.4, 0, 0] : Array(14).fill(0), i = Math.min(12, Math.floor(p)), x = lerp(pan[i], pan[i + 1], smooth(p - i)); s.at[0] += x; s.to[0] += x; // tall screens: keep "now" in view
        if (aspect < 1.3) s.to[1] -= 2.6 * ramp(p, .5, 1) * (1 - ramp(p, 12.3, 12.8)) * (1 - s.focus * .75); // and lift the picture above the words
        place = aspect < 1.3 ? [2.9, 12.5, -44, Math.max(.5, aspect * .95)] : [.8 + 12.5 * slim, 13, -44, .96 * slim];
        const cam = camera([s.at[0] + sway[0] * .5, s.at[1] - sway[1] * .25, s.at[2]], s.to, fov, aspect);
        last = cam.M; now = s;
        for (const g of [map, back, land, things]) {
          if (g === things && s.wall + s.pens < .01) continue;
          gl.useProgram(g.p); gl.uniformMatrix4fv(g.u('uVP'), false, cam.M); gl.uniform2f(g.u('uRes'), w, h); gl.uniform2f(g.u('uSunAt'), (.22 - s.to[0] * .03) * (1 - (s.low || 0)), cam.horizon); gl.uniform1i(g.u('uCols'), cols);
          for (const [n, v] of [['uFlow', flow], ['uFocus', s.focus], ['uSink', s.sink], ['uRise', s.rise], ['uSwell', (p % 1) * 1.8 - .4], ['uLow', s.low || 0], ['uRipple', (clock * .1 % 1) * 1.7 - .35], ['uNow', s.now], ['uPolicy', s.policy], ['uFrom', SIM.from], ['uLong', (s.live ? RING : SIM.steps) * STEP], ['uCalls', s.calls], ['uBuilt', s.built], ['uCalm', s.calm || 0], ['uOpen', s.open], ['uTie', s.bet > 4 ? 0 : (s.bet >= 0 ? live.tie : 1) * (s.live ? Math.min(1, Math.abs(q - 10.5) / .25) : 1)], ['uKeep', s.live ? live.keep : 0], ['uSplit', s.live ? live.split * 1.1 : 0], ['uPair', s.live ? live.pair * .2 : 0], ['uShelf', s.bet >= 0 && live.shelf > .01 ? (aspect < 1.3 ? 8 : 4.9) : 0], ['uStar', s.star], ['uWall', s.wall], ['uGlow', s.glow], ['uSun', s.sun], ['uPx', px]]) gl.uniform1f(g.u(n), v);
          for (const k in look) gl.uniform3fv(g.u('u' + k[0].toUpperCase() + k.slice(1)), look[k]);
          gl.uniform1i(g.u('uPast'), s.live ? 2 : 1);
          if (g === things) {
            gl.uniform4fv(g.u('uSlot'), slots); gl.uniform4fv(g.u('uFall'), fall); gl.uniform4fv(g.u('uPlace'), place); gl.uniform4fv(g.u('uTry'), attempt);
            const part = (kind, mode, n, count) => { gl.uniform1i(g.u('uKind'), kind); gl.drawArraysInstanced(mode, 0, n, count); };
            gl.enable(gl.DEPTH_TEST); gl.depthMask(false); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
            if (s.wall > .01) { part(0, gl.TRIANGLE_STRIP, 4, 40); part(1, gl.TRIANGLE_STRIP, 4, 40); part(2, gl.TRIANGLE_STRIP, 98, 41); }
            if (s.pens > .01) part(3, gl.POINTS, 1, ROWS);
            gl.depthMask(true); continue;
          }
          if (g !== land) {
            gl.disable(gl.DEPTH_TEST); gl.disable(gl.BLEND); gl.bindFramebuffer(gl.FRAMEBUFFER, g === map ? fb : null);
            if (g === map) { gl.bindTexture(gl.TEXTURE_2D, null); gl.viewport(0, 0, cols + 1, ROWS); } else { gl.bindTexture(gl.TEXTURE_2D, tex); gl.viewport(0, 0, w, h); gl.clear(gl.DEPTH_BUFFER_BIT); }
            gl.drawArrays(gl.TRIANGLES, 0, 3); continue;
          }
          const pass = (line, rows = ROWS, only = -1) => { gl.uniform1f(g.u('uLine'), line); gl.uniform1i(g.u('uOnly'), only); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, (cols + 1) * 2, rows); };
          gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.depthMask(true); pass(0);
          gl.enable(gl.BLEND); gl.depthMask(false);
          if (s.glow > .01) { gl.blendFunc(gl.ONE, gl.ONE); pass(15, 44); }
          gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); pass(1.7);
          if (s.wall > .01) { gl.disable(gl.DEPTH_TEST); gl.blendColor(0, 0, 0, .6 * s.wall); gl.blendFunc(gl.CONSTANT_ALPHA, gl.ONE_MINUS_SRC_ALPHA); pass(1.7, 1, HERO); } // the caller we follow shows through the hills
          gl.depthMask(true);
        }
        return s;
      },
      /* Screen position, 0 to 1, of a moment on a line ('now' is the edge where it is being drawn), and of a point on the GPU */
      spot(row, s, up = 0) { const t = s === 'now' ? now.t - .07 : s; return t > now.t ? null : screen([(t - flow) / .55, height(t, row) * (1 - .2 * now.focus) + up, 4 - row * .5]); },
      block(col, line) { return screen([place[0] + ((col - 4.5) * 3.75 + (now.live ? live.split * 1.1 * Math.sign(col - 4.5) : 0)) * place[3], place[1] + (1.5 - line) * 2.55 * place[3], place[2]]); }
    };
  };
})();
