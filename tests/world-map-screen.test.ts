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

describe('world map screen: room below the header', () => {
  beforeEach(() => document.body.replaceChildren());

  /** The header as laid out on a phone with a tall status bar (jsdom has no layout). */
  const setHeaderBottom = (root: HTMLElement, bottom: number) => {
    const nav = root.querySelector('.map-nav')!;
    Object.defineProperty(nav, 'offsetTop', { configurable: true, value: bottom - 64 });
    Object.defineProperty(nav, 'offsetHeight', { configurable: true, value: 64 });
  };
  /** Top edge of the shape floating over a place when the map is scrolled all the way up: about 4 tiles of 412 / 14 px. */
  const formTopAtScrollEnd = (root: HTMLElement, levelId: number) =>
    Number.parseFloat(root.querySelector<HTMLElement>(`[data-level="${levelId}"]`)!.style.top) - 119;

  it('the last level of a world and its shape scroll out from under a header pushed down by the status bar', () => {
    const { root, run } = wonLevel(24);
    setHeaderBottom(root, 196);
    run(6);
    expect(root.dataset.form).toBe('25');
    expect(formTopAtScrollEnd(root, 25)).toBeGreaterThanOrEqual(196);
  });

  it('follows a header that moves while the map is open and keeps the scroll position', () => {
    const { root, run } = wonLevel(24);
    setHeaderBottom(root, 130);
    run(6);
    root.querySelector('.map-scroll')!.scrollTop = 600;
    const before = run(0.05).centerV;
    setHeaderBottom(root, 196);
    expect(run(0.1).centerV).toBeCloseTo(before, 6);
    expect(formTopAtScrollEnd(root, 25)).toBeGreaterThanOrEqual(196);
  });
});
