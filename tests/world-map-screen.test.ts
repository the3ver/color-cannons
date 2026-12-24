// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { NO_FOG } from '../src/render/map/camera';
import type { MapFrame } from '../src/render/map/world-map-view';
import { buildLevelOverview } from '../src/ui/level-entries';
import { type MapView, WorldMapScreen } from '../src/ui/world-map-screen';

/** Screen after clearing `levelId` for the first time, with everything the 3D side was asked to draw. */
function wonLevel(levelId: number) {
  const frames: MapFrame[] = [];
  const view: MapView = { setWorld() {}, setForm() {}, resize() {}, render: (frame) => void frames.push(frame) };
  const screen = new WorldMapScreen(view, {
    makeSettingsButton: () => document.createElement('button'),
    playTap() {},
    isReducedMotion: () => false,
    openPvp() {},
    openLevel() {},
    openSpecial() {},
  });
  document.body.append(screen.root);
  screen.resize(412, 915);
  const stars = Object.fromEntries(Array.from({ length: levelId }, (_, i) => [i + 1, 3]));
  screen.show(buildLevelOverview({ stars, bestTimeMs: {} }, new Set(['*']), false), 0, { levelId, firstClear: true });
  const run = (seconds: number) => {
    for (let t = 0; t < seconds; t += 0.05) screen.frame(0.05);
    return frames.at(-1)!;
  };
  return { root: screen.root, run, screen };
}

describe('world map screen: interrupted reveals', () => {
  beforeEach(() => document.body.replaceChildren());

  it('an arrow during the change of worlds shows the chosen world at rest, without the fog of the new one', () => {
    const { root, run } = wonLevel(50);
    expect(root.dataset.reveal).toBe('leave-world');
    root.querySelector<HTMLButtonElement>('.map-arrow-prev')!.click();
    expect(root.dataset.world).toBe('1');
    expect(root.dataset.reveal).toBeUndefined();
    expect(run(3).fogEdge).toBe(NO_FOG);
    expect(root.dataset.world).toBe('1');
  });

  it('turning the device during a reveal still ends with the new place in view', () => {
    const { root, run, screen } = wonLevel(12);
    run(1.5);
    screen.resize(915, 412);
    run(2);
    const turned = root.querySelector('.map-scroll')!.scrollTop;
    const fresh = wonLevel(12);
    fresh.screen.resize(915, 412);
    fresh.screen.show(
      buildLevelOverview(
        { stars: Object.fromEntries(Array.from({ length: 12 }, (_, i) => [i + 1, 3])), bestTimeMs: {} },
        new Set(['*']),
        false,
      ),
      0,
    );
    expect(turned).toBeCloseTo(fresh.root.querySelector('.map-scroll')!.scrollTop, 6);
  });
});
