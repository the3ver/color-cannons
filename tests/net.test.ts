import { describe, expect, it } from 'vitest';
import { BALANCE } from '../src/core/balance';
import { botAct, newBotMemory, playLevel } from '../src/core/bot';
import { CLAM_CYCLE_TICKS, createGame, isClamOpen, NET_MAX_CUBES, step, useItem, type GameEvent, type GameState } from '../src/core/game';
import type { ColorId, Level, Voxel } from '../src/core/types';
import { getLevel } from '../src/levels';

type NetEvent = Extract<GameEvent, { type: 'net' }>;

function level(voxels: Voxel[], size = { x: 10, y: 3, z: 10 }): Level {
  return { format: 1, id: 1, name: 'net', size, voxels, seed: 7, kind: 'fun' };
}

/** 10x10 slab at y=0: color 0 on x<8, color 1 on x>=8; one color-2 cube on top so the level does not end. */
function slab(): Level {
  const v: Voxel[] = [];
  for (let x = 0; x < 10; x++) for (let z = 0; z < 10; z++) v.push({ x, y: 0, z, color: (x < 8 ? 0 : 1) as ColorId });
  v.push({ x: 9, y: 1, z: 9, color: 2 });
  return level(v);
}

function withNet(lv: Level, n = 1): GameState {
  const s = createGame(lv);
  s.inventory.net = n;
  s.events.length = 0;
  return s;
}

function netEvent(s: GameState): NetEvent {
  const e = s.events.find((x): x is NetEvent => x.type === 'net');
  if (!e) throw new Error('no net event');
  return e;
}

const key = (v: { x: number; y: number; z: number }) => `${v.x},${v.y},${v.z}`;

describe('Fischernetz (net)', () => {
  it('balance: price 400, world 5, at most 40 cubes', () => {
    expect(BALANCE.items.prices.net).toBe(400);
    expect(BALANCE.items.unlockWorld.net).toBe(5);
    expect(NET_MAX_CUBES).toBe(40);
  });

  it('removes only the connected area of the target color and uses one net', () => {
    // Row of color 0 at z=0 split by a color-1 cube at x=3: target side x<3 goes, x>3 stays.
    const v: Voxel[] = [];
    for (let x = 0; x < 7; x++) v.push({ x, y: 0, z: 0, color: (x === 3 ? 1 : 0) as ColorId });
    v.push({ x: 0, y: 1, z: 0, color: 2 });
    const s = withNet(level(v, { x: 7, y: 2, z: 1 }));
    expect(useItem(s, 'net', { x: 1, y: 0, z: 0 })).toBe(true);
    expect(s.inventory.net).toBe(0);
    const e = netEvent(s);
    expect(e.removed.map(key).sort()).toEqual(['0,0,0', '1,0,0', '2,0,0']);
    expect(e.staged).toEqual([]);
    for (let x = 0; x < 3; x++) expect(s.grid.has(x, 0, 0)).toBe(false);
    for (let x = 3; x < 7; x++) expect(s.grid.has(x, 0, 0)).toBe(true);
    expect(s.grid.has(0, 1, 0)).toBe(true);
    expect(s.remaining[0]).toBe(3);
  });

  it('stops at 40 cubes in breadth-first order, target included', () => {
    const s = withNet(slab());
    const before = s.grid.count;
    useItem(s, 'net', { x: 0, y: 0, z: 0 });
    const e = netEvent(s);
    expect(e.removed).toHaveLength(NET_MAX_CUBES);
    expect(e.removed[0]).toEqual({ x: 0, y: 0, z: 0, color: 0 });
    expect(s.grid.count).toBe(before - NET_MAX_CUBES);
    // Breadth-first on a slab: no remaining color-0 cube is closer to the target than a caught one.
    const dist = (v: Voxel) => v.x + v.z;
    const maxCaught = Math.max(...e.removed.map(dist));
    const left = [...s.grid.voxels()].filter((v) => v.color === 0);
    expect(left).toHaveLength(80 - NET_MAX_CUBES);
    expect(Math.min(...left.map(dist))).toBeGreaterThanOrEqual(maxCaught);
    expect(e.removed.every((v) => v.color === 0)).toBe(true);
  });

  it('is deterministic: same game, same target, same caught cubes in the same order', () => {
    const a = withNet(slab());
    const b = withNet(slab());
    useItem(a, 'net', { x: 4, y: 0, z: 5 });
    useItem(b, 'net', { x: 4, y: 0, z: 5 });
    expect(netEvent(a).removed).toEqual(netEvent(b).removed);
    expect([...a.grid.voxels()]).toEqual([...b.grid.voxels()]);
  });

  it('lock stones stay and stop the net; a stone is no target', () => {
    const v: Voxel[] = [];
    for (let x = 0; x < 6; x++) v.push({ x, y: 0, z: 0, color: 0 });
    v.push({ x: 0, y: 1, z: 0, color: 2 });
    const s = withNet(level(v, { x: 6, y: 2, z: 1 }), 2);
    s.remaining[0]!--;
    s.grid.setStone(2, 0, 0);
    s.lockStones.set(s.grid.index(2, 0, 0), 2);
    expect(useItem(s, 'net', { x: 2, y: 0, z: 0 })).toBe(false);
    expect(s.events.at(-1)).toEqual({ type: 'blocked' });
    expect(s.inventory.net).toBe(2);
    s.events.length = 0;
    expect(useItem(s, 'net', { x: 0, y: 0, z: 0 })).toBe(true);
    expect(netEvent(s).removed.map(key).sort()).toEqual(['0,0,0', '1,0,0']);
    expect(s.grid.isStone(2, 0, 0)).toBe(true);
    for (let x = 3; x < 6; x++) expect(s.grid.has(x, 0, 0)).toBe(true);
  });

  it('two-stage cubes take one hit (lose the outer color and stay); iced cubes lose the ice', () => {
    const s = withNet(slab());
    const outer = s.grid.index(1, 0, 0);
    s.innerColors.set(outer, 2);
    const iced = s.grid.index(0, 0, 1);
    s.iceCells.add(iced);
    useItem(s, 'net', { x: 0, y: 0, z: 0 });
    const e = netEvent(s);
    expect(e.staged.map(key).sort()).toEqual(['0,0,1', '1,0,0']);
    expect(e.removed).toHaveLength(NET_MAX_CUBES - 2);
    expect(s.grid.color(1, 0, 0)).toBe(2);
    expect(s.innerColors.has(outer)).toBe(false);
    expect(s.grid.color(0, 0, 1)).toBe(0);
    expect(s.iceCells.has(iced)).toBe(false);
    expect(s.events.some((x) => x.type === 'stageHit')).toBe(true);
    expect(s.events.some((x) => x.type === 'iceBreak')).toBe(true);
  });

  it('caught rocket cubes put their rocket into the inventory', () => {
    const s = withNet(slab());
    s.marks.rocket.add(s.grid.index(1, 0, 0));
    useItem(s, 'net', { x: 0, y: 0, z: 0 });
    expect(s.inventory.rocket).toBe(1);
  });

  it('is blocked without stock, without target, on an empty cell, in rockets-only and after the win', () => {
    const none = withNet(slab(), 0);
    expect(useItem(none, 'net', { x: 0, y: 0, z: 0 })).toBe(false);
    expect(none.grid.has(0, 0, 0)).toBe(true);

    const s = withNet(slab());
    expect(useItem(s, 'net')).toBe(false);
    expect(useItem(s, 'net', { x: 0, y: 2, z: 0 })).toBe(false);
    expect(s.inventory.net).toBe(1);
    expect(s.events.filter((e) => e.type === 'blocked')).toHaveLength(2);

    const ro = createGame(slab(), { mode: 'rockets-only' });
    ro.inventory.net = 1;
    expect(useItem(ro, 'net', { x: 0, y: 0, z: 0 })).toBe(false);

    // Small level: one net clears everything.
    const tiny = withNet(
      level(
        [
          { x: 0, y: 0, z: 0, color: 0 },
          { x: 1, y: 0, z: 0, color: 0 },
        ],
        { x: 2, y: 1, z: 1 },
      ),
      2,
    );
    expect(useItem(tiny, 'net', { x: 0, y: 0, z: 0 })).toBe(true);
    for (let i = 0; i < 5 && tiny.status === 'playing'; i++) step(tiny);
    expect(tiny.status).toBe('won');
    expect(useItem(tiny, 'net', { x: 0, y: 0, z: 0 })).toBe(false);
    expect(tiny.inventory.net).toBe(1);
  });

  it('fills deferred waiting rows when the net exposes a hidden color from the deck', () => {
    const voxels: Voxel[] = [];
    for (let x = 0; x < 3; x++) {
      for (let y = 0; y < 3; y++) {
        for (let z = 0; z < 3; z++) {
          const isCore = x === 1 && y === 1 && z === 1;
          voxels.push({ x, y, z, color: (isCore ? 1 : 0) as ColorId });
        }
      }
    }
    const s = withNet(level(voxels, { x: 3, y: 3, z: 3 }));
    s.rows[0].fill(null);
    s.rows[1].fill(null);
    s.deck = [{ kind: 'cannon', id: 99, color: 1, shots: 1 }];
    s.deckDeferred = true;

    expect(useItem(s, 'net', { x: 0, y: 0, z: 0 })).toBe(true);
    expect(s.grid.count).toBe(1);
    expect(s.deckDeferred).toBe(false);
    expect(s.deck).toHaveLength(0);
    expect(s.rows[0].some((c) => c?.color === 1)).toBe(true);
  });

  it('triggers endspurt when the net removes the penultimate color completely', () => {
    const voxels: Voxel[] = [];
    for (let x = 0; x < 3; x++) {
      for (let y = 0; y < 3; y++) {
        for (let z = 0; z < 3; z++) {
          const isCore = x === 1 && y === 1 && z === 1;
          voxels.push({ x, y, z, color: (isCore ? 1 : 0) as ColorId });
        }
      }
    }
    const s = withNet(level(voxels, { x: 3, y: 3, z: 3 }));
    expect(s.allowEndspurt).toBe(true);
    expect(s.endspurt).toBe(false);

    expect(useItem(s, 'net', { x: 0, y: 0, z: 0 })).toBe(true);
    expect(s.endspurt).toBe(true);
    expect(s.events.some((e) => e.type === 'endspurt')).toBe(true);
  });

  it('catches and destroys closed clams (direct target and BFS across clam cells) without hanging', () => {
    const lv = level(
      [
        { x: 0, y: 0, z: 0, color: 0 },
        { x: 1, y: 0, z: 0, color: 0 },
        { x: 2, y: 0, z: 0, color: 0 },
        { x: 0, y: 0, z: 2, color: 1 },
      ],
      { x: 3, y: 1, z: 3 },
    );
    const s = withNet(lv, 2);
    const bridgeClam = s.grid.index(1, 0, 0);
    const directClam = s.grid.index(0, 0, 2);
    s.clamCells.add(bridgeClam);
    s.clamCells.add(directClam);

    const advanceUntilClosed = (idx: number) => {
      for (let i = 0; i < CLAM_CYCLE_TICKS && isClamOpen(s, idx); i++) step(s);
      expect(isClamOpen(s, idx)).toBe(false);
    };

    // 1) BFS crosses closed clam cell (1,0,0) to also catch (2,0,0) and removes the clam.
    advanceUntilClosed(bridgeClam);
    s.events.length = 0;
    expect(useItem(s, 'net', { x: 0, y: 0, z: 0 })).toBe(true);
    const e1 = netEvent(s);
    expect(e1.removed.map(key).sort()).toEqual(['0,0,0', '1,0,0', '2,0,0']);
    expect(s.clamCells.has(bridgeClam)).toBe(false);
    expect(s.grid.has(2, 0, 0)).toBe(false);

    // 2) Direct net target on a closed clam destroys it and allows the level to win cleanly.
    advanceUntilClosed(directClam);
    s.events.length = 0;
    expect(useItem(s, 'net', { x: 0, y: 0, z: 2 })).toBe(true);
    expect(s.clamCells.size).toBe(0);
    expect(s.grid.count).toBe(0);
    for (let i = 0; i < 5 && s.status === 'playing'; i++) step(s);
    expect(s.status).toBe('won');
  });

  it('keeps clam levels solvable for the bot before and after casting net on a closed clam', () => {
    const base = getLevel(12)!;
    const clamLevel: Level = { ...base, mechanics: { ...base.mechanics, clams: true } };

    // Pure bot without items still solves the clam level.
    expect(playLevel(clamLevel, { allowDiscard: false }).won).toBe(true);

    // Mid-game net on a closed clam leaves a clean state that the bot finishes without hanging.
    const s = withNet(clamLevel, 1);
    const idx = [...s.clamCells][0]!;
    for (let i = 0; i < CLAM_CYCLE_TICKS && isClamOpen(s, idx); i++) step(s);
    expect(isClamOpen(s, idx)).toBe(false);
    const sx = s.grid.size.x;
    const sxz = sx * s.grid.size.z;
    const y = Math.floor(idx / sxz);
    const z = Math.floor((idx - y * sxz) / sx);
    const x = idx - y * sxz - z * sx;

    expect(useItem(s, 'net', { x, y, z })).toBe(true);
    expect(s.clamCells.has(idx)).toBe(false);
    expect(s.grid.has(x, y, z)).toBe(false);

    const mem = newBotMemory();
    for (let i = 0; i < 30_000 && s.status === 'playing'; i++) {
      botAct(s, { allowDiscard: false }, mem);
      step(s);
      s.events.length = 0;
    }
    expect(s.status).toBe('won');
    expect(s.clamCells.size).toBe(0);
  });
});
