#!/usr/bin/env node
/**
 * Builds a contact-sheet overview PNG (`proof/sheet.png` by default) from a list of proof PNGs
 * using Playwright Chromium (no extra npm packages). Each tile is ~400 px wide by default.
 *
 * Usage:
 *   node scripts/proof-sheet.mjs [options] [image1.png image2.png ...]
 *   node scripts/proof-sheet.mjs --out proof/sheet.png --width 400 --cols 4 proof/*.png
 *
 * If no images are passed, defaults to all `*.png` files in `proof/` (excluding the output file).
 */
import { mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { basename, dirname, extname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export const DEFAULT_OUT = 'proof/sheet.png';
export const DEFAULT_TILE_WIDTH = 400;
export const DEFAULT_MAX_COLS = 4;
export const SHEET_GAP = 16;
export const SHEET_PADDING = 16;

export function parseSheetArgs(argv) {
  let out = DEFAULT_OUT;
  let tileWidth = DEFAULT_TILE_WIDTH;
  let cols = null;
  const inputs = [];

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--out' && argv[i + 1]) {
      out = argv[++i];
    } else if (arg.startsWith('--out=')) {
      out = arg.slice('--out='.length);
    } else if (arg === '--width' && argv[i + 1]) {
      tileWidth = Number(argv[++i]);
    } else if (arg.startsWith('--width=')) {
      tileWidth = Number(arg.slice('--width='.length));
    } else if (arg === '--cols' && argv[i + 1]) {
      cols = Number(argv[++i]);
    } else if (arg.startsWith('--cols=')) {
      cols = Number(arg.slice('--cols='.length));
    } else if (arg.startsWith('-')) {
      throw new Error(`Unknown option: ${arg}`);
    } else {
      inputs.push(arg);
    }
  }

  if (!Number.isFinite(tileWidth) || tileWidth < 64) {
    throw new Error(`Invalid --width: ${tileWidth} (expected >= 64)`);
  }
  if (cols !== null && (!Number.isInteger(cols) || cols < 1)) {
    throw new Error(`Invalid --cols: ${cols} (expected positive integer)`);
  }

  return { out, tileWidth: Math.round(tileWidth), cols, inputs };
}

export function resolveCols(count, explicitCols) {
  if (explicitCols !== null) return explicitCols;
  return Math.max(1, Math.min(DEFAULT_MAX_COLS, count));
}

export function sheetViewportWidth(cols, tileWidth) {
  return cols * tileWidth + Math.max(0, cols - 1) * SHEET_GAP + SHEET_PADDING * 2;
}

function escapeHtml(s) {
  return s
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

export function buildSheetHtml(items, { tileWidth, cols }) {
  const tiles = items
    .map(
      ({ label, src }) =>
        `<figure class="tile"><figcaption>${escapeHtml(label)}</figcaption><img src="${src}" alt="${escapeHtml(label)}" /></figure>`,
    )
    .join('\n');

  return `<!doctype html>
<html lang="de">
<head>
<meta charset="utf-8" />
<style>
  * { box-sizing: border-box; }
  html, body {
    margin: 0;
    padding: 0;
    background: #141222;
    color: #f3f1fb;
    font-family: system-ui, -apple-system, sans-serif;
  }
  main {
    display: grid;
    grid-template-columns: repeat(${cols}, ${tileWidth}px);
    gap: ${SHEET_GAP}px;
    padding: ${SHEET_PADDING}px;
    align-items: start;
  }
  .tile {
    margin: 0;
    background: #201d35;
    border: 1px solid #3c365f;
    border-radius: 10px;
    overflow: hidden;
  }
  .tile figcaption {
    padding: 8px 10px;
    font-size: 13px;
    font-weight: 600;
    letter-spacing: 0.01em;
    color: #e6e2fa;
    background: #282442;
    border-bottom: 1px solid #3c365f;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .tile img {
    display: block;
    width: 100%;
    height: auto;
  }
</style>
</head>
<body>
<main>${tiles}</main>
</body>
</html>`;
}

function defaultProofImages(outPath) {
  const outAbs = resolve(outPath);
  const proofDir = resolve('proof');
  return readdirSync(proofDir)
    .filter((f) => f.toLowerCase().endsWith('.png'))
    .sort()
    .map((f) => resolve(proofDir, f))
    .filter((abs) => abs !== outAbs);
}

export async function renderProofSheet(argv = process.argv.slice(2)) {
  const { out, tileWidth, cols: explicitCols, inputs } = parseSheetArgs(argv);
  const outAbs = resolve(out);
  const files = inputs.length > 0 ? inputs.map((f) => resolve(f)) : defaultProofImages(outAbs);
  if (files.length === 0) {
    throw new Error('No input PNG files provided or found in proof/.');
  }

  const cols = resolveCols(files.length, explicitCols);
  const width = sheetViewportWidth(cols, tileWidth);
  const items = files.map((file) => {
    const ext = extname(file).toLowerCase();
    const mime = ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg' : ext === '.webp' ? 'image/webp' : 'image/png';
    const b64 = readFileSync(file).toString('base64');
    return {
      label: basename(file, ext),
      src: `data:${mime};base64,${b64}`,
    };
  });

  const html = buildSheetHtml(items, { tileWidth, cols });
  mkdirSync(dirname(outAbs), { recursive: true });

  const { chromium } = await import('@playwright/test');
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({
      viewport: { width, height: 800 },
      deviceScaleFactor: 1,
    });
    await page.setContent(html, { waitUntil: 'load' });
    await page.screenshot({ path: outAbs, fullPage: true });
  } finally {
    await browser.close();
  }

  console.log(`proof-sheet ${out}: ${files.length} tiles (${cols} cols x ${tileWidth}px, width=${width}px)`);
  return { out: outAbs, count: files.length, cols, tileWidth, width };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  renderProofSheet().catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
