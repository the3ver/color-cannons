import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ANDROID_RES_DIR,
  FAVICON_PATH,
  ICON_SOURCE_DIR,
  buildFaviconSvg,
  mipmapTargets,
  readPngSize,
  // @ts-expect-error -- untyped .mjs build script
} from '../scripts/render-icon.mjs';

describe('app icon assets', () => {
  it('adaptive icon XMLs wire @drawable/ic_launcher_background and @mipmap/ic_launcher_foreground', () => {
    for (const file of ['ic_launcher.xml', 'ic_launcher_round.xml']) {
      const xml = readFileSync(join(ANDROID_RES_DIR, 'mipmap-anydpi-v26', file), 'utf8');
      expect(xml).toContain('android:drawable="@drawable/ic_launcher_background"');
      expect(xml).toContain('android:drawable="@mipmap/ic_launcher_foreground"');
    }
  });

  it('background vector matches draft 3 gradient stops', () => {
    const bgXml = readFileSync(join(ANDROID_RES_DIR, 'drawable', 'ic_launcher_background.xml'), 'utf8');
    for (const stop of ['#FFFFF4E6', '#FFFFE9F3', '#FFE3E8FF']) {
      expect(bgXml).toContain(stop);
    }
  });

  it('public/favicon.svg matches draft 3 and is linked in index.html', () => {
    const bgSvg = readFileSync(join(ICON_SOURCE_DIR, 'background.svg'), 'utf8');
    const fgSvg = readFileSync(join(ICON_SOURCE_DIR, 'foreground.svg'), 'utf8');
    expect(readFileSync(FAVICON_PATH, 'utf8')).toBe(buildFaviconSvg(bgSvg, fgSvg));
    const html = readFileSync('index.html', 'utf8');
    expect(html).toContain('<link rel="icon" type="image/svg+xml" href="./favicon.svg" />');
  });

  it('all 15 Android mipmap PNG targets exist with standard dimensions', () => {
    const targets = mipmapTargets();
    expect(targets).toHaveLength(15);
    for (const t of targets) {
      expect(existsSync(t.path), t.path).toBe(true);
      expect(readPngSize(t.path), t.path).toEqual({ width: t.size, height: t.size });
    }
  });
});
