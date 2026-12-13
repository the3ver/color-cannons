// Renders the selected app icon (design/icon/3-karussell) into Android mipmap PNGs
// and public/favicon.svg.
// Run: node scripts/render-icon.mjs               (renders PNGs via Playwright Chromium + favicon.svg)
//      node scripts/render-icon.mjs --favicon-only (updates public/favicon.svg without Chromium)
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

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

function svgDataUri(svgText) {
  return 'data:image/svg+xml;base64,' + Buffer.from(svgText, 'utf8').toString('base64');
}

function renderHtml(kind, size, bgUri, fgUri) {
  if (kind === 'foreground') {
    return `<!doctype html><html><body style="margin:0;background:transparent">
<div id="icon" style="width:${size}px;height:${size}px;position:relative">
  <img src="${fgUri}" style="position:absolute;inset:0;width:100%;height:100%;display:block">
</div></body></html>`;
  }
  const radius = kind === 'round' ? '50%' : '20%';
  const layerSize = size * 1.5;
  const offset = -size * 0.25;
  return `<!doctype html><html><body style="margin:0;background:transparent">
<div id="icon" style="width:${size}px;height:${size}px;position:relative;overflow:hidden;border-radius:${radius}">
  <div style="position:relative;width:${layerSize}px;height:${layerSize}px;margin:${offset}px">
    <img src="${bgUri}" style="position:absolute;inset:0;width:100%;height:100%;display:block">
    <img src="${fgUri}" style="position:absolute;inset:0;width:100%;height:100%;display:block">
  </div>
</div></body></html>`;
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
