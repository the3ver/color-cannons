import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Every gesture that takes pointer capture needs a lostpointercapture handler; without it the
 * element stays blocked after the capture is lost (happened in PR #7 and PR #8).
 */
describe('setPointerCapture has lostpointercapture handlers', () => {
  const dir = join(__dirname, '../src/ui');
  for (const file of readdirSync(dir).filter((f) => f.endsWith('.ts'))) {
    it(file, () => {
      const src = readFileSync(join(dir, file), 'utf8');
      const captures = src.match(/\.setPointerCapture\(/g)?.length ?? 0;
      const lost = src.match(/addEventListener\('lostpointercapture'/g)?.length ?? 0;
      expect(lost).toBeGreaterThanOrEqual(captures);
    });
  }
});
