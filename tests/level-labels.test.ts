import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { LEVEL_COUNT } from '../src/core/types';
import { LEVEL_SPECS } from '../src/levels';
import { LEVEL_LABELS, levelLabel, levelLabelForKind, type LevelLabelId } from '../src/levels/labels';
import { SPECIAL_LEVEL_SPECS } from '../src/levels/special';
import { TUTORIAL_LEVELS } from '../src/levels/tutorial';

const EXPECTED_TEXT: Record<LevelLabelId, string> = {
  fun: 'Fun',
  bonus: 'Bonus',
  special: 'Spezial',
  puzzle: 'Rätsel',
};

describe('levelLabel', () => {
  it(`assigns exactly one valid label to every regular level 1..${LEVEL_COUNT}`, () => {
    const seen = new Set<LevelLabelId>();
    for (let id = 1; id <= LEVEL_COUNT; id++) {
      const spec = LEVEL_SPECS.find((s) => s.id === id);
      expect(spec, `missing spec for level ${id}`).toBeDefined();
      const label = levelLabel(id);
      expect(label, `missing label for level ${id}`).toBeDefined();
      expect(label).toEqual(levelLabelForKind(spec!.kind));
      expect(label!.text).toBe(EXPECTED_TEXT[label!.id]);
      seen.add(label!.id);
    }
    expect(seen).toEqual(new Set(['fun', 'bonus', 'puzzle']));
  });

  it('maps kind values fun, bonus, puzzle to Fun, Bonus, Rätsel', () => {
    expect(levelLabelForKind('fun')).toEqual({ id: 'fun', text: 'Fun' });
    expect(levelLabelForKind('bonus')).toEqual({ id: 'bonus', text: 'Bonus' });
    expect(levelLabelForKind('puzzle')).toEqual({ id: 'puzzle', text: 'Rätsel' });
  });

  it('assigns Spezial to every special level regardless of inner levelSpec.kind', () => {
    expect(SPECIAL_LEVEL_SPECS.length).toBeGreaterThan(0);
    for (const spec of SPECIAL_LEVEL_SPECS) {
      const label = levelLabel(spec.id);
      expect(label, `special level ${spec.slug} (${spec.id})`).toEqual(LEVEL_LABELS.special);
      expect(label?.text).toBe('Spezial');
    }
  });

  it('returns undefined for tutorial and unknown level IDs', () => {
    for (const tut of TUTORIAL_LEVELS) {
      expect(levelLabel(tut.level.id)).toBeUndefined();
    }
    expect(levelLabel(0)).toBeUndefined();
    expect(levelLabel(-1)).toBeUndefined();
    expect(levelLabel(9999)).toBeUndefined();
  });

  it('styles every label with its own filled background color in src/style.css', () => {
    const css = readFileSync('src/style.css', 'utf8');
    const backgrounds = new Set<string>();
    for (const id of Object.keys(EXPECTED_TEXT) as LevelLabelId[]) {
      const match = css.match(new RegExp(`\\.level-label\\[data-level-label=['"]${id}['"]\\]\\s*\\{([^}]*)\\}`));
      expect(match, `missing CSS rule for label ${id}`).not.toBeNull();
      const bg = match![1]!.match(/background\s*:\s*([^;]+);/)?.[1]?.trim();
      expect(bg, `missing background for label ${id}`).toBeTruthy();
      backgrounds.add(bg!);
    }
    expect(backgrounds.size).toBe(4);
  });
});
