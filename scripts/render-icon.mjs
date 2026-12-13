// Renders the selected app icon (design/icon/3-karussell) into Android mipmap PNGs
// and public/favicon.svg.
// Run: node scripts/render-icon.mjs               (renders PNGs via Playwright Chromium + favicon.svg)
//      node scripts/render-icon.mjs --favicon-only (updates public/favicon.svg without Chromium)
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { inflateSync } from 'node:zlib';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const ICON_SOURCE_DIR = join(ROOT, 'design', 'icon', '3-karussell');
export const ANDROID_RES_DIR = join(ROOT, 'android', 'app', 'src', 'main', 'res');
export const FAVICON_PATH = join(ROOT, 'public', 'favicon.svg');

export const MIPMAP_DENSITIES = [
  { name: 'mdpi', legacy: 48, foreground: 108 },
  { name: 'hdpi', legacy: 72, foreground: 162 },
  { name: 'xhdpi', legacy: 96, foreground: 216 },
  { name: 'xxhdpi', legacy: 144, foreground: 324 },
  { name: 'xxxhdpi', legacy: 192, foreground: 432 },
];

export function mipmapTargets(resDir = ANDROID_RES_DIR) {
  const out = [];
  for (const d of MIPMAP_DENSITIES) {
    const dir = join(resDir, `mipmap-${d.name}`);
    out.push({ path: join(dir, 'ic_launcher_foreground.png'), size: d.foreground, kind: 'foreground' });
    out.push({ path: join(dir, 'ic_launcher.png'), size: d.legacy, kind: 'legacy' });
    out.push({ path: join(dir, 'ic_launcher_round.png'), size: d.legacy, kind: 'round' });
  }
  return out;
}

function innerSvg(svgText) {
  return svgText
    .replace(/^[\s\S]*?<svg[^>]*>/i, '')
    .replace(/<\/svg>\s*$/i, '')
    .trim();
}

// Crops the 108x108 adaptive icon to its visible 72x72 center (18..90) with rounded corners.
export function buildFaviconSvg(bgSvg, fgSvg) {
  const bgInner = innerSvg(bgSvg);
  const fgInner = innerSvg(fgSvg).replace(/<defs>\s*<\/defs>\s*/i, '');
  return [
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="18 18 72 72" width="64" height="64">',
    '<defs><clipPath id="fav-clip"><rect x="18" y="18" width="72" height="72" rx="16"/></clipPath></defs>',
    '<g clip-path="url(#fav-clip)">',
    bgInner,
    fgInner,
    '</g>',
    '</svg>',
    '',
  ].join('\n');
}

export function readPngSize(filePath) {
  const buf = readFileSync(filePath);
  if (buf.length < 24 || buf.toString('ascii', 1, 4) !== 'PNG') {
    throw new Error(`Not a valid PNG: ${filePath}`);
  }
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

function paethPredictor(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  return pb <= pc ? b : c;
}

/**
 * Decodes an 8-bit non-interlaced RGBA PNG and returns the maximum distance (in px)
 * from the image centre to any non-transparent pixel (`alpha > 0`).
 */
export function maxOpaqueRadiusPx(filePath) {
  const buf = readFileSync(filePath);
  if (buf.length < 33 || buf.toString('ascii', 1, 4) !== 'PNG') {
    throw new Error(`Not a valid PNG: ${filePath}`);
  }
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  const bitDepth = buf[24];
  const colorType = buf[25];
  const interlace = buf[28];
  if (bitDepth !== 8 || colorType !== 6 || interlace !== 0) {
    throw new Error(`Expected 8-bit non-interlaced RGBA PNG (${filePath}), got depth=${bitDepth} type=${colorType} interlace=${interlace}`);
  }
  const idat = [];
  let offset = 8;
  while (offset + 8 <= buf.length) {
    const len = buf.readUInt32BE(offset);
    const type = buf.toString('ascii', offset + 4, offset + 8);
    if (type === 'IDAT') idat.push(buf.subarray(offset + 8, offset + 8 + len));
    else if (type === 'IEND') break;
    offset += 12 + len;
  }
  const raw = inflateSync(Buffer.concat(idat));
  const bpp = 4;
  const stride = width * bpp;
  const prev = new Uint8Array(stride);
  const curr = new Uint8Array(stride);
  const cx = width / 2;
  const cy = height / 2;
  let maxDistSq = 0;

  for (let y = 0; y < height; y++) {
    const rowStart = y * (stride + 1);
    const filter = raw[rowStart];
    for (let i = 0; i < stride; i++) {
      const x = raw[rowStart + 1 + i];
      const a = i >= bpp ? curr[i - bpp] : 0;
      const b = prev[i];
      const c = i >= bpp ? prev[i - bpp] : 0;
      if (filter === 0) curr[i] = x;
      else if (filter === 1) curr[i] = (x + a) & 255;
      else if (filter === 2) curr[i] = (x + b) & 255;
      else if (filter === 3) curr[i] = (x + ((a + b) >> 1)) & 255;
      else if (filter === 4) curr[i] = (x + paethPredictor(a, b, c)) & 255;
      else throw new Error(`Unsupported PNG filter ${filter} in ${filePath}`);
    }
    const dy = y + 0.5 - cy;
    const dySq = dy * dy;
    for (let x = 0; x < width; x++) {
      if (curr[x * bpp + 3] > 0) {
        const dx = x + 0.5 - cx;
        const dSq = dx * dx + dySq;
        if (dSq > maxDistSq) maxDistSq = dSq;
      }
    }
    prev.set(curr);
  }
  return Math.sqrt(maxDistSq);
}

export function svgDataUri(svgText) {
  return 'data:image/svg+xml;base64,' + Buffer.from(svgText, 'utf8').toString('base64');
}

/** Adaptive-icon 108dp -> 72dp centre crop tile shared between draft overview and production renderer. */
export function adaptiveTileHtml(size, maskCss, bgUri, fgUri, id = '') {
  const layerSize = size * 1.5;
  const offset = -size * 0.25;
  const idAttr = id ? ` id="${id}"` : '';
  return `<div${idAttr} class="icon" style="width:${size}px;height:${size}px;position:relative;overflow:hidden;${maskCss}">
  <div class="layers" style="position:relative;width:${layerSize}px;height:${layerSize}px;margin:${offset}px">
    <img src="${bgUri}" style="position:absolute;inset:0;width:100%;height:100%;display:block">
    <img src="${fgUri}" style="position:absolute;inset:0;width:100%;height:100%;display:block">
  </div>
</div>`;
}

function renderHtml(kind, size, bgUri, fgUri) {
  if (kind === 'foreground') {
    return `<!doctype html><html><body style="margin:0;background:transparent">
<div id="icon" style="width:${size}px;height:${size}px;position:relative">
  <img src="${fgUri}" style="position:absolute;inset:0;width:100%;height:100%;display:block">
</div></body></html>`;
  }
  const maskCss = kind === 'round' ? 'border-radius:50%' : 'border-radius:20%';
  return `<!doctype html><html><body style="margin:0;background:transparent">
${adaptiveTileHtml(size, maskCss, bgUri, fgUri, 'icon')}
</body></html>`;
}

export async function main(argv = process.argv.slice(2)) {
  const faviconOnly = argv.includes('--favicon-only');
  const bgSvg = readFileSync(join(ICON_SOURCE_DIR, 'background.svg'), 'utf8');
  const fgSvg = readFileSync(join(ICON_SOURCE_DIR, 'foreground.svg'), 'utf8');

  mkdirSync(dirname(FAVICON_PATH), { recursive: true });
  writeFileSync(FAVICON_PATH, buildFaviconSvg(bgSvg, fgSvg), 'utf8');
  console.log('wrote', FAVICON_PATH);
  if (faviconOnly) return;

  const { chromium } = await import('@playwright/test');
  const bgUri = svgDataUri(bgSvg);
  const fgUri = svgDataUri(fgSvg);
  const targets = mipmapTargets();

  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ deviceScaleFactor: 1, viewport: { width: 512, height: 512 } });
    for (const t of targets) {
      mkdirSync(dirname(t.path), { recursive: true });
      await page.setContent(renderHtml(t.kind, t.size, bgUri, fgUri));
      await page.locator('#icon').screenshot({ path: t.path, omitBackground: true });
      const actual = readPngSize(t.path);
      if (actual.width !== t.size || actual.height !== t.size) {
        throw new Error(`Size mismatch for ${t.path}: expected ${t.size}x${t.size}, got ${actual.width}x${actual.height}`);
      }
      console.log('wrote', t.path, `${actual.width}x${actual.height}`);
    }
  } finally {
    await browser.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
