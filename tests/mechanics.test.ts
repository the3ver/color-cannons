import { describe, expect, it } from 'vitest';
import type { GameEvent, GameMode } from '../src/core/game';
import type { Level } from '../src/core/types';
import { LEVEL_SPECS, getLevel } from '../src/levels/index';
import { SPECIAL_LEVEL_SPECS, getSpecialLevel } from '../src/levels/special';
import { MECHANICS, mechanicById, mechanicsOf, newMechanics } from '../src/ui/mechanics';
import { TOAST_GAP_TICKS, TOAST_KEY_GAP_TICKS, ToastThrottle, toastForEvent } from '../src/ui/mechanic-toast';
import { SEEN_ALL, SEEN_KEY, loadSeen, markSeen } from '../src/ui/seen';

function memStorage(initial?: string) {
  const data = new Map<string, string>();
  if (initial !== undefined) data.set(SEEN_KEY, initial);
  return {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
  };
}

const modeOf = (level: Level): GameMode => (level.kind === 'bonus' ? 'bonus' : 'normal');

/** Every level the game can start: regular 1..LEVEL_COUNT (mode by kind) and special levels (mode from spec). */
function allLevels(): { label: string; level: Level; mode: GameMode }[] {
  const out: { label: string; level: Level; mode: GameMode }[] = [];
  for (const s of LEVEL_SPECS) {
    const level = getLevel(s.id)!;
    out.push({ label: `level ${s.id}`, level, mode: modeOf(level) });
  }
  for (const s of SPECIAL_LEVEL_SPECS) {
    out.push({ label: `special ${s.slug}`, level: getSpecialLevel(s.slug).level, mode: s.mode });
  }
  return out;
}

describe('mechanic registry', () => {
  it('ids unique, texts and icons not empty', () => {
    expect(new Set(MECHANICS.map((m) => m.id)).size).toBe(MECHANICS.length);
    for (const m of MECHANICS) {
      expect(m.name.trim(), m.id).not.toBe('');
      expect(m.text.trim().length, m.id).toBeGreaterThan(20);
      expect(m.icon, m.id).toContain('<svg');
      expect(mechanicById(m.id)).toBe(m);
    }
  });

  it('every mechanic is used by at least one level', () => {
    const levels = allLevels();
    for (const m of MECHANICS) {
      expect(
        levels.some(({ level, mode }) => m.appliesTo(level, mode)),
        m.id,
      ).toBe(true);
    }
  });

  it('every mechanic switch of every level has a registry card (levels 1..LEVEL_COUNT and specials)', () => {
    const switches: Record<string, string> = {
      twoStage: 'two-stage',
      frostShell: 'frost-shell',
      sandstorm: 'sandstorm',
      lockStones: 'lock-stone',
      colorCombo: 'color-combo',
      coinChain: 'coin-chain',
      chainRockets: 'chain-rockets',
      tilt: 'niche-tilt',
      hiddenBackRow: 'hidden-back-row',
    };
    const markCards: Record<string, string> = {
      resonance: 'resonance',
      drill: 'drill',
      time: 'time-cube',
      treasure: 'treasure',
      rocket: 'rocket-cube',
    };
    for (const { label, level, mode } of allLevels()) {
      const ids = new Set(mechanicsOf(level, mode).map((m) => m.id));
      const mech = (level.mechanics ?? {}) as Record<string, unknown>;
      for (const [key, card] of Object.entries(switches)) {
        if (mech[key]) expect(ids.has(card), `${label}: ${key} -> ${card}`).toBe(true);
      }
      for (const mark of level.mechanics?.marks ?? []) {
        if (mark === 'coin') continue; // coin cubes belong to the bonus-level card
        expect(ids.has(markCards[mark]!), `${label}: mark ${mark}`).toBe(true);
      }
      if (level.mechanics?.slots === 3) expect(ids.has('three-slots'), label).toBe(true);
      if (level.mechanics?.lockedColumn) expect(ids.has('locked-column'), label).toBe(true);
      if (mode === 'bonus') expect(ids.has('bonus-coins'), label).toBe(true);
      if (mode === 'rockets-only') expect(ids.has('rockets-only'), label).toBe(true);
      if (mode === 'spores-only') expect(ids.has('spores'), label).toBe(true);
      for (const id of ids) expect(mechanicById(id)!.text.trim(), `${label}: ${id}`).not.toBe('');
    }
  });

  it('known levels show the expected cards', () => {
    const ids = (id: number) => mechanicsOf(getLevel(id)!, 'normal').map((m) => m.id);
    expect(ids(27)).toContain('lock-stone');
    expect(ids(8)).toContain('color-combo');
    expect(ids(35)).toContain('three-slots');
    expect(ids(31)).toContain('locked-column');
    expect(ids(13)).toContain('pinata');
    expect(ids(64)).toContain('hidden-back-row');
    expect(ids(1)).toEqual([]);
  });

  it('newMechanics skips seen ids and honours the all-seen marker', () => {
    const level = getLevel(27)!;
    expect(newMechanics(level, 'normal', new Set()).map((m) => m.id)).toContain('lock-stone');
    expect(newMechanics(level, 'normal', new Set(['lock-stone'])).map((m) => m.id)).not.toContain('lock-stone');
    expect(newMechanics(level, 'normal', new Set([SEEN_ALL]))).toEqual([]);
  });
});

describe('seen storage', () => {
  it('starts empty, saves, and keeps earlier ids', () => {
    const st = memStorage();
    expect(loadSeen(st).size).toBe(0);
    markSeen(st, ['a']);
    markSeen(st, ['b', 'a']);
    expect([...loadSeen(st)].sort()).toEqual(['a', 'b']);
  });

  it.each(['not json', '{"a":1}', '42', 'null', '""'])('broken value %s gives an empty set', (raw) => {
    expect(loadSeen(memStorage(raw)).size).toBe(0);
  });

  it('drops non-string entries but keeps strings', () => {
    expect([...loadSeen(memStorage('["a",1,null,"",{"x":1},"b"]'))]).toEqual(['a', 'b']);
  });

  it('a throwing storage does not break marking', () => {
    const st = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('full');
      },
    };
    expect(() => markSeen(st, ['a'])).not.toThrow();
    expect(loadSeen(st).size).toBe(0);
  });
});

describe('mechanic toasts', () => {
  const vox = { x: 0, y: 0, z: 0, color: 0 } as const;
  it('maps trigger events to texts', () => {
    const t = (e: GameEvent) => toastForEvent(e)?.text;
    expect(t({ type: 'resonance', center: vox, removed: [] })).toBe('Resonanz!');
    expect(t({ type: 'drill', center: vox, axis: 'x', start: vox, end: vox, removed: [] })).toBe('Bohrer!');
    expect(t({ type: 'iceBreak', voxel: vox })).toBe('Eis gebrochen');
    expect(t({ type: 'unlock', keyColor: 0, removed: [] })).toBe('Aufgeschlossen!');
    expect(t({ type: 'columnUnlock', column: 1, keyColor: 0 })).toBe('Spalte frei!');
    expect(t({ type: 'colorCombo', color: 0, count: 2, multiplier: 1.35 })).toBe('Combo ×2');
    expect(t({ type: 'coinFound', voxel: vox, value: 2, multiplier: 1, treasure: true })).toBe('Schatz!');
    expect(t({ type: 'coinFound', voxel: vox, value: 2, multiplier: 2 })).toBe('Kette ×2!');
  });

  it('plain events give no toast', () => {
    expect(toastForEvent({ type: 'hit', voxel: vox })).toBeNull();
    expect(toastForEvent({ type: 'coinFound', voxel: vox, value: 1, multiplier: 1 })).toBeNull();
    expect(toastForEvent({ type: 'win' })).toBeNull();
  });

  it('throttle: global gap, per-key gap, reset', () => {
    const th = new ToastThrottle();
    expect(th.allow('a', 0)).toBe(true);
    expect(th.allow('b', TOAST_GAP_TICKS - 1)).toBe(false);
    expect(th.allow('b', TOAST_GAP_TICKS)).toBe(true);
    expect(th.allow('a', TOAST_KEY_GAP_TICKS - 1)).toBe(false);
    expect(th.allow('a', TOAST_KEY_GAP_TICKS + TOAST_GAP_TICKS)).toBe(true);
    th.reset();
    expect(th.allow('a', 0)).toBe(true);
  });
});

describe('sandstorm card text matches the storm rhythm', () => {
  it('calm interval, then storm duration, then calm again', async () => {
    const { createGame, step } = await import('../src/core/game');
    const { BALANCE } = await import('../src/core/balance');
    const { interval, duration } = {
      interval: BALANCE.special.sandstorm.intervalSeconds * 60,
      duration: BALANCE.special.sandstorm.durationSeconds * 60,
    };
    const state = createGame(getSpecialLevel('sandstorm').level, { allowEndspurt: false });
    const starts: number[] = [];
    for (let t = 0; t < 2 * interval + duration + 5 && state.status === 'playing'; t++) {
      state.events.length = 0;
      step(state);
      for (const e of state.events) if (e.type === 'sandstormStart') starts.push(state.tick);
    }
    expect(starts).toEqual([interval, 2 * interval + duration]);
    const text = mechanicById('sandstorm')!.text;
    expect(text).toContain(`${BALANCE.special.sandstorm.intervalSeconds} Sekunden Ruhe`);
    expect(text).toContain(`${BALANCE.special.sandstorm.durationSeconds} Sekunden lang`);
  });
});
