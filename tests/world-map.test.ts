import { describe, expect, it } from 'vitest';
import { LEVEL_SPECS } from '../src/levels';
import { getSpecialLevelsForWorld } from '../src/levels/special';
import { WORLDS } from '../src/levels/worlds';
import { centerV, contentPoint, mapScroll, scrollToV, tilePx } from '../src/render/map/camera';
import { createMapLayout, MAP_HALF_WIDTH, PATH_STEP, type MapLayout } from '../src/render/map/layout';
import { buildTerrain } from '../src/render/map/terrain';
import { mapTheme } from '../src/render/map/themes';
import { ARRIVE_SECONDS, arrivePose, LEAVE_SECONDS, leavePose, REVEAL_SECONDS, revealPose } from '../src/ui/map-reveal';

const layoutOf = (worldId: number): MapLayout =>
  createMapLayout(
    worldId,
    LEVEL_SPECS.filter((s) => s.id >= WORLDS[worldId - 1]!.start && s.id <= WORLDS[worldId - 1]!.end).map((s) => s.id),
    getSpecialLevelsForWorld(worldId).map((s) => ({ levelId: s.id, unlockAfterLevel: s.unlockAfterLevel })),
  );

describe('world map layout', () => {
  for (const world of WORLDS) {
    describe(world.name, () => {
      const layout = layoutOf(world.id);
      const all = [...layout.places, ...layout.specials];

      it('has one place per level in order from bottom to top and one per special level', () => {
        expect(layout.places.map((p) => p.levelId)).toEqual(Array.from({ length: 25 }, (_, i) => world.start + i));
        expect(layout.specials.map((p) => p.levelId)).toEqual(getSpecialLevelsForWorld(world.id).map((s) => s.id));
        for (let i = 1; i < layout.places.length; i++) expect(layout.places[i]!.v).toBeGreaterThan(layout.places[i - 1]!.v + 2);
      });

      it('keeps every button on a 360 px screen and 44 px away from all others', () => {
        const scroll = mapScroll({ width: 360, height: 800 }, { top: 150, bottom: 190 }, layout.vMin, layout.vMax);
        const points = all.map((p) => contentPoint(p, scroll));
        for (const [i, a] of points.entries()) {
          expect(a.x).toBeGreaterThanOrEqual(26);
          expect(a.x).toBeLessThanOrEqual(334);
          for (const b of points.slice(i + 1)) expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThanOrEqual(44);
        }
      });

      it('puts every place on the path at path height and nothing higher right in front of it', () => {
        const tiles = new Map(layout.tiles.map((t) => [`${t.x},${t.z}`, t]));
        for (const p of all) {
          const tile = tiles.get(`${p.pos.x},${p.pos.z}`)!;
          expect(tile.path).toBe(true);
          expect(tile.step).toBe(PATH_STEP);
          expect(tiles.get(`${p.pos.x + 1},${p.pos.z + 1}`)!.step).toBeLessThanOrEqual(PATH_STEP);
        }
      });

      it('stays a small mesh', () => {
        const mesh = buildTerrain(layout, mapTheme(world.id));
        expect(mesh.positions.length / 9).toBeLessThan(45_000);
        expect(mesh.colors.length).toBe(mesh.positions.length);
        expect(mesh.glow.length).toBe(mesh.positions.length / 3);
      });
    });
  }

  it('is the same on every call', () => {
    expect(layoutOf(3)).toEqual(layoutOf(3));
  });
});

describe('map camera', () => {
  const insets = { top: 150, bottom: 190 };

  it('scroll position and middle of the screen are inverse', () => {
    const s = mapScroll({ width: 412, height: 915 }, insets, 2, 90);
    const top = scrollToV(40, s, 0.5);
    expect(centerV(top, s)).toBeCloseTo(40, 6);
    expect(contentPoint({ u: 0, v: 40 }, s)).toEqual({ x: 206, y: expect.closeTo(top + 457.5, 6) });
  });

  it('is at least one screen high and clamps the scroll position', () => {
    const s = mapScroll({ width: 1024, height: 768 }, insets, 2, 8);
    expect(s.contentHeight).toBe(768);
    expect(scrollToV(2, s)).toBe(0);
    expect(contentPoint({ u: 0, v: 2 }, s).y).toBeCloseTo(768 - insets.bottom, 6);
  });

  it('never shows the side edges of the terrain on a tablet', () => {
    expect(1280 / 2 / tilePx(1280)).toBeLessThan(MAP_HALF_WIDTH);
  });
});

describe('map reveal', () => {
  const from = { x: 0, y: 1, z: 0 };
  const to = { x: 4, y: 1, z: -2 };
  const path = { from, to, fogFrom: 10, fogTo: 14 };

  it('starts at the cleared place in the old fog and ends at the next place in the new fog', () => {
    expect(revealPose(path, 0)).toEqual({ fogEdge: 10, pos: from, lift: 0, scale: 1, shape: 'cleared' });
    const end = revealPose(path, REVEAL_SECONDS);
    expect(end).toMatchObject({ fogEdge: 14, pos: to, scale: 1, shape: 'next' });
    expect(end.lift).toBeCloseTo(0, 9);
  });

  it('swaps the shapes while none is visible', () => {
    let last = revealPose(path, 0);
    for (let t = 0; t <= REVEAL_SECONDS; t += 0.01) {
      const pose = revealPose(path, t);
      if (pose.shape !== last.shape) expect(Math.max(pose.scale, last.scale)).toBeLessThan(0.05);
      expect(pose.fogEdge).toBeGreaterThanOrEqual(last.fogEdge);
      last = pose;
    }
  });

  it('leaves the old world upwards and comes down in the next one', () => {
    expect(leavePose(from, 99, LEAVE_SECONDS)).toMatchObject({ scale: 0, fogEdge: 99 });
    expect(arrivePose(to, -4, 7, 0)).toMatchObject({ scale: 0, fogEdge: -4 });
    expect(arrivePose(to, -4, 7, ARRIVE_SECONDS)).toMatchObject({ scale: 1, lift: 0, fogEdge: 7, pos: to });
  });
});
