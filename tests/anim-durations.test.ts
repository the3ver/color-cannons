import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { SHOP_PURCHASE_ANIM_MS, SHOP_REJECT_ANIM_MS } from '../src/ui/app';

describe('Shop animation durations have one source (app.ts)', () => {
  it('style.css takes them from custom properties, no literal seconds', () => {
    const css = readFileSync('src/style.css', 'utf8');
    for (const name of ['shop-card-purchase', 'shop-plus-fly', 'shop-coin-delta-fly'])
      expect(css).toContain(`animation: ${name} var(--shop-purchase-ms)`);
    for (const name of ['shop-card-reject', 'shop-coin-spend'])
      expect(css).toContain(`animation: ${name} var(--shop-reject-ms)`);
  });

  it('constants keep the values the CSS keyframes were tuned for', () => {
    expect(SHOP_PURCHASE_ANIM_MS).toBe(520);
    expect(SHOP_REJECT_ANIM_MS).toBe(420);
  });
});
