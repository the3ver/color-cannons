// Generates the app icon drafts (Android adaptive icon, 108x108 dp grid) and renders PNGs.
// Run: node design/icon/build.mjs   (needs Playwright Chromium from the repo's devDependencies)
// Output per draft: design/icon/<n>-<name>/{foreground,background}.svg, icon-432.png;
// overview: design/icon/overview.png
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import { adaptiveTileHtml, svgDataUri } from '../../scripts/render-icon.mjs';

const OUT = dirname(fileURLToPath(import.meta.url));

// Game palette (src/core/palette.ts)
const C = {
  red: '#ff4d6d',
  orange: '#ff9f1c',
  yellow: '#ffd60a',
  green: '#52d273',
  blue: '#3a86ff',
  purple: '#9b5de5',
};
const INK = '#1b1433';

// ---------- color helpers ----------
function mix(hex, other, t) {
  const a = parseInt(hex.slice(1), 16);
  const b = parseInt(other.slice(1), 16);
  const ch = (v, s) => (v >> s) & 255;
  const m = (s) => Math.round(ch(a, s) * (1 - t) + ch(b, s) * t);
  return `#${((m(16) << 16) | (m(8) << 8) | m(0)).toString(16).padStart(6, '0')}`;
}
const light = (h, t) => mix(h, '#ffffff', t);
const dark = (h, t) => mix(h, '#000000', t);

// ---------- isometric voxels ----------
// Voxel (x, y, z), y up. Viewer sees top (+y), left face (+z) and right face (+x).
function iso(cx, cy, s) {
  const k = Math.cos(Math.PI / 6) * s;
  return (x, y, z) => [cx + (x - z) * k, cy + (x + z) * 0.5 * s - y * s];
}
const pts = (arr) => arr.map(([x, y]) => `${x.toFixed(2)},${y.toFixed(2)}`).join(' ');

function voxelSvg(voxels, cx, cy, s, { stroke = INK, sw = 0.6 } = {}) {
  const P = iso(cx, cy, s);
  const sorted = [...voxels].sort((a, b) => a.x + a.y + a.z - (b.x + b.y + b.z) || a.y - b.y);
  return sorted
    .map(({ x, y, z, c, dx = 0, dy = 0 }) => {
      const p = (a, b, d) => {
        const [px, py] = P(a, b, d);
        return [px + dx, py + dy];
      };
      const top = [p(x, y + 1, z), p(x + 1, y + 1, z), p(x + 1, y + 1, z + 1), p(x, y + 1, z + 1)];
      const left = [p(x, y + 1, z + 1), p(x + 1, y + 1, z + 1), p(x + 1, y, z + 1), p(x, y, z + 1)];
      const right = [p(x + 1, y + 1, z), p(x + 1, y + 1, z + 1), p(x + 1, y, z + 1), p(x + 1, y, z)];
      const st = `stroke="${stroke}" stroke-width="${sw}" stroke-linejoin="round"`;
      return [
        `<polygon points="${pts(top)}" fill="${light(c, 0.38)}" ${st}/>`,
        `<polygon points="${pts(left)}" fill="${c}" ${st}/>`,
        `<polygon points="${pts(right)}" fill="${dark(c, 0.28)}" ${st}/>`,
      ].join('');
    })
    .join('\n');
}

const fitSvg = (k, body, dx = 0, dy = 0) => `<g transform="translate(${54 + dx} ${54 + dy}) scale(${k}) translate(-54 -54)">${body}</g>`;
const svg = (body, defs = '') =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 108 108" width="108" height="108">\n<defs>${defs}</defs>\n${body}\n</svg>\n`;

// ---------- shared parts ----------
function cannonSide({ x, y, angle, color, scale = 1 }) {
  // Side view, breech at local origin, barrel pointing to +x, rotated by angle (deg, negative = up).
  const g = `cb-${color.slice(1)}`;
  return `
<g transform="translate(${x} ${y}) scale(${scale})">
  <g transform="rotate(${angle})">
    <path d="M-6,-7.5 L22,-6 Q24,-6 24,-4 L24,4 Q24,6 22,6 L-6,7.5 Q-11,7.5 -11,0 Q-11,-7.5 -6,-7.5 Z"
      fill="url(#${g})" stroke="${INK}" stroke-width="1.6" stroke-linejoin="round"/>
    <path d="M-5,-4.6 L20,-3.6" stroke="${light(color, 0.6)}" stroke-width="1.8" stroke-linecap="round" opacity="0.9"/>
    <rect x="21" y="-8" width="6" height="16" rx="2" fill="${dark(color, 0.12)}" stroke="${INK}" stroke-width="1.6"/>
    <rect x="22.2" y="-6.6" width="1.6" height="9" rx="0.8" fill="${light(color, 0.55)}"/>
    <rect x="4" y="-8.2" width="3.4" height="16.4" rx="1.2" fill="${dark(color, 0.3)}" stroke="${INK}" stroke-width="1.2"/>
  </g>
  <path d="M-14,14 L-2,-1 L8,-1 L10,14 Z" fill="#3b2d66" stroke="${INK}" stroke-width="1.6" stroke-linejoin="round"/>
  <circle cx="2" cy="12" r="8.5" fill="#5a4e82" stroke="${INK}" stroke-width="1.6"/>
  <circle cx="2" cy="12" r="5.6" fill="none" stroke="#2a2147" stroke-width="1.2"/>
  <path d="M2,6.4 V17.6 M-3.6,12 H7.6 M-2,8 L6,16 M-2,16 L6,8" stroke="#2a2147" stroke-width="1.1"/>
  <circle cx="2" cy="12" r="2" fill="#c9bff0" stroke="${INK}" stroke-width="1"/>
</g>`;
}
function cannonGradient(color) {
  return `<linearGradient id="cb-${color.slice(1)}" x1="0" y1="0" x2="0" y2="1">
  <stop offset="0" stop-color="${light(color, 0.35)}"/><stop offset="0.45" stop-color="${color}"/>
  <stop offset="1" stop-color="${dark(color, 0.35)}"/></linearGradient>`;
}

function star(cx, cy, r, fill, n = 8, inner = 0.45, rot = 0) {
  const p = [];
  for (let i = 0; i < n * 2; i++) {
    const a = (Math.PI * i) / n + (rot * Math.PI) / 180;
    const rr = i % 2 ? r * inner : r;
    p.push([cx + Math.cos(a) * rr, cy + Math.sin(a) * rr]);
  }
  return `<polygon points="${pts(p)}" fill="${fill}" stroke="${INK}" stroke-width="1.2" stroke-linejoin="round"/>`;
}

const ORDER = [C.red, C.orange, C.yellow, C.green, C.blue, C.purple];

// Stepped voxel shape with colour regions (like the game's levels), n = footprint size.
function blob(n) {
  const v = [];
  for (let y = 0; y < n; y++)
    for (let z = 0; z < n; z++)
      for (let x = 0; x < n; x++) {
        if (x + z + y * 1.6 > 2 * n - 1.5) continue; // step the far top corner away
        const c = y >= n - 1 ? C.red : y >= n - 2 ? (x > z ? C.orange : C.yellow) : x >= z ? C.blue : C.green;
        v.push({ x, y, z, c: y === 0 && x + z <= 1 ? C.purple : c });
      }
  return v;
}

// ---------- draft 1: cannon fires at voxel cube ----------
function draft1() {
  const bg = svg(
    `<rect width="108" height="108" fill="url(#bg1)"/>
<g opacity="0.16" stroke="#ffffff" stroke-width="0.5">${Array.from({ length: 16 }, (_, i) => {
      const a = (i * Math.PI) / 8;
      return `<line x1="70" y1="40" x2="${70 + Math.cos(a) * 120}" y2="${40 + Math.sin(a) * 120}"/>`;
    }).join('')}</g>`,
    `<radialGradient id="bg1" cx="0.62" cy="0.38" r="0.8">
  <stop offset="0" stop-color="#5b3fa8"/><stop offset="0.55" stop-color="#2e2160"/><stop offset="1" stop-color="#140e2b"/></radialGradient>`,
  );
  const target = voxelSvg(blob(3), 65, 38, 4.6, { sw: 0.8 });
  const flying = voxelSvg([{ x: 0, y: 0, z: 0, c: C.blue }], 54.5, 56, 4.4, { sw: 0.8 });
  const fg = svg(
    fitSvg(
      0.74,
      `
<g opacity="0.85" stroke="#ffffff" stroke-width="1.4" stroke-linecap="round">
  <line x1="45" y1="66" x2="51" y2="63"/><line x1="44" y1="70.5" x2="49" y2="68"/>
</g>
${cannonSide({ x: 33, y: 70, angle: -34, color: C.red, scale: 1 })}
${star(53, 57.5, 6.6, C.yellow, 8, 0.5, 10)}
${target}
${flying}
${star(80, 47, 3.6, '#ffffff', 4, 0.35, 45)}
${star(82, 36, 2.4, C.yellow, 4, 0.35, 45)}
`,
      2,
      -1,
    ),
    cannonGradient(C.red),
  );
  return { bg, fg };
}

// ---------- draft 2: voxel cube with a bursting cubelet ----------
function draft2() {
  const bg = svg(
    `<rect width="108" height="108" fill="url(#bg2)"/>
<circle cx="54" cy="54" r="34" fill="url(#glow2)"/>`,
    `<radialGradient id="bg2" cx="0.5" cy="0.45" r="0.75">
  <stop offset="0" stop-color="#3d2f7a"/><stop offset="0.6" stop-color="#211845"/><stop offset="1" stop-color="#110c24"/></radialGradient>
<radialGradient id="glow2"><stop offset="0" stop-color="#b9a6ff" stop-opacity="0.45"/><stop offset="1" stop-color="#b9a6ff" stop-opacity="0"/></radialGradient>`,
  );
  const s = 5.6;
  const body = voxelSvg(blob(4), 51, 64, 4.4, { sw: 0.8 });
  const burst = `<g transform="rotate(14 66 34)">${voxelSvg([{ x: 0, y: 0, z: 0, c: C.yellow }], 66, 34, s, { sw: 0.9 })}</g>`;
  const shards =
    voxelSvg([{ x: 0, y: 0, z: 0, c: C.red }], 40, 36, 2.8, { sw: 0.6 }) +
    voxelSvg([{ x: 0, y: 0, z: 0, c: C.green }], 78, 46, 2.6, { sw: 0.6 });
  const fg = svg(`
${star(60, 41, 11, '#ffffff', 10, 0.55, 0)}${star(60, 41, 7.5, C.yellow, 10, 0.55, 18)}
${body}
${burst}
${shards}
<g stroke="#ffffff" stroke-width="1.6" stroke-linecap="round" opacity="0.9">
  <line x1="47" y1="34" x2="44" y2="30.5"/><line x1="74" y1="38" x2="78" y2="36"/>
</g>`);
  return { bg, fg };
}

// ---------- draft 3: carousel, six cannons (top view) aim at the shape ----------
function draft3() {
  const bg = svg(
    `<rect width="108" height="108" fill="url(#bg3)"/>`,
    `<linearGradient id="bg3" x1="0" y1="0" x2="0" y2="1">
  <stop offset="0" stop-color="#fff4e6"/><stop offset="0.5" stop-color="#ffe9f3"/><stop offset="1" stop-color="#e3e8ff"/></linearGradient>`,
  );
  const cannons = ORDER.map((c, i) => {
    const a = -60 + i * 60;
    return `<g transform="translate(54 54) rotate(${a})">
  <rect x="16" y="-4.8" width="12" height="9.6" rx="2" fill="${c}" stroke="${INK}" stroke-width="1.5"/>
  <rect x="18" y="-3.4" width="9" height="2.4" rx="1.2" fill="${light(c, 0.55)}"/>
  <rect x="14" y="-6.2" width="4.4" height="12.4" rx="1.6" fill="${dark(c, 0.15)}" stroke="${INK}" stroke-width="1.5"/>
  <circle cx="29.5" cy="0" r="3.6" fill="${dark(c, 0.25)}" stroke="${INK}" stroke-width="1.5"/>
</g>`;
  }).join('\n');
  const fg = svg(
    fitSvg(
      0.86,
      `
<circle cx="54" cy="54" r="12.5" fill="#ffffff" stroke="${INK}" stroke-opacity="0.12" stroke-width="1"/>
${cannons}
${voxelSvg(blob(3), 54, 54, 3.6, { sw: 0.7 })}
`,
    ),
  );
  return { bg, fg };
}

// ---------- write + render ----------
const DRAFTS = [
  { dir: '1-kanone', title: 'Kanone + Würfel', make: draft1 },
  { dir: '2-voxel', title: 'Voxel-Würfel', make: draft2 },
  { dir: '3-karussell', title: 'Kanonen-Karussell', make: draft3 },
];

for (const d of DRAFTS) {
  const { bg, fg } = d.make();
  mkdirSync(join(OUT, d.dir), { recursive: true });
  writeFileSync(join(OUT, d.dir, 'background.svg'), bg);
  writeFileSync(join(OUT, d.dir, 'foreground.svg'), fg);
}

const uri = (file) => svgDataUri(readFileSync(file, 'utf8'));
const layers = (d) => `<img src="${uri(join(OUT, d.dir, 'background.svg'))}"><img src="${uri(join(OUT, d.dir, 'foreground.svg'))}">`;

// Launchers show the middle 72 of 108 dp; masks clip that area.
const MASKS = [
  { name: 'Kreis', css: 'border-radius:50%' },
  { name: 'Squircle', css: 'border-radius:32%' },
  { name: 'Quadrat', css: 'border-radius:8%' },
];
const tile = (d, size, css) =>
  adaptiveTileHtml(size, css, uri(join(OUT, d.dir, 'background.svg')), uri(join(OUT, d.dir, 'foreground.svg')));

const html = `<!doctype html><html><head><style>
body{margin:0;font:600 15px system-ui,sans-serif;color:#2b2150;background:#f3f0fa}
.wrap{display:flex;gap:28px;padding:28px}
.col{background:#fff;border-radius:18px;padding:20px;box-shadow:0 2px 8px #0001;display:flex;flex-direction:column;align-items:center;gap:14px}
.col h2{margin:0;font-size:18px}
.row{display:flex;gap:14px;align-items:flex-end}
.lbl{font-size:12px;color:#6a6390;text-align:center;margin-top:4px}
.icon{position:relative;overflow:hidden;flex:none}
.layers{position:relative}
.layers img{position:absolute;inset:0;width:100%;height:100%}
.full{position:relative;width:216px;height:216px}
.full img{position:absolute;inset:0;width:100%;height:100%}
.safe{position:absolute;left:50%;top:50%;width:132px;height:132px;margin:-66px;border:1.5px dashed #fff;border-radius:50%;mix-blend-mode:difference}
.home{display:flex;gap:18px;padding:14px 18px;border-radius:14px;background:linear-gradient(135deg,#355c7d,#6c5b7b,#c06c84)}
.home.light{background:linear-gradient(135deg,#dfe7f2,#f6efe9)}
</style></head><body><div class="wrap">
${DRAFTS.map(
  (d, i) => `<div class="col"><h2>${i + 1}. ${d.title}</h2>
<div class="full">${layers(d)}<div class="safe"></div></div><div class="lbl">108 dp Ebenen, gestrichelt: sichere Zone 66 dp</div>
<div class="row">${MASKS.map((m) => `<div>${tile(d, 96, m.css)}<div class="lbl">${m.name}</div></div>`).join('')}</div>
<div class="home">${MASKS.map((m) => tile(d, 48, m.css)).join('')}</div>
<div class="home light">${MASKS.map((m) => tile(d, 48, m.css)).join('')}</div><div class="lbl">48 px wie auf dem Homescreen</div>
</div>`,
).join('')}
</div></body></html>`;

const browser = await chromium.launch();
const page = await browser.newPage({ deviceScaleFactor: 2 });
await page.setContent(html);
await page.locator('.wrap').screenshot({ path: join(OUT, 'overview.png') });
for (const d of DRAFTS) {
  await page.setContent(
    `<body style="margin:0"><div style="position:relative;width:432px;height:432px">${layers(d).replaceAll('<img', '<img style="position:absolute;inset:0;width:100%;height:100%"')}</div></body>`,
  );
  await page
    .locator('div')
    .first()
    .screenshot({ path: join(OUT, d.dir, 'icon-432.png') });
}
await browser.close();
console.log('ok', join(OUT, 'overview.png'));
