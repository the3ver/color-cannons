import { afterEach, describe, expect, it, vi } from 'vitest';
import { animationsOnFakeClock, freezeForCapture, installFrozenClock, PROOF_CLOCK_START, releaseCapture } from '../scripts/proof-lib';

class FakeAnimation {
  playState = 'running';
  currentTime = 0;
  playbackRate = 1;
  onfinish: (() => void) | null = null;
  effect: { getComputedTiming: () => { endTime: number } };
  constructor(endTime: number) {
    this.effect = { getComputedTiming: () => ({ endTime }) };
  }
  pause() {
    this.playState = 'paused';
  }
  play() {
    this.playState = 'running';
  }
  finish() {
    this.playState = 'finished';
  }
}
class FakeCss extends FakeAnimation {}

/** Just enough page for the two in-page functions. Returns the clock and the running animations. */
function fakePage(animations: FakeAnimation[]) {
  const page = { now: 0, frames: [] as (() => void)[], animations, window: {} as Record<string, unknown> };
  vi.stubGlobal('window', page.window);
  vi.stubGlobal('performance', { now: () => page.now });
  vi.stubGlobal('requestAnimationFrame', (fn: () => void) => page.frames.push(fn));
  vi.stubGlobal('CSSAnimation', FakeCss);
  vi.stubGlobal('CSSTransition', class {});
  vi.stubGlobal('Element', { prototype: { animate: () => new FakeAnimation(100) } });
  vi.stubGlobal('document', {
    getAnimations: () => page.animations,
    getElementById: () => null,
    querySelector: () => null,
    createElement: () => ({}),
    documentElement: { append: () => {} },
  });
  return page;
}
const step = (page: ReturnType<typeof fakePage>, ms: number) => {
  page.now += ms;
  for (const fn of page.frames.splice(0)) fn();
};

afterEach(() => vi.unstubAllGlobals());

describe('installFrozenClock', () => {
  it('pauses the clock before the page loads and ties animations to it', async () => {
    const calls: unknown[] = [];
    await installFrozenClock({
      clock: {
        pauseAt: async (t) => calls.push(['pauseAt', t]),
      },
      addInitScript: async (script) => calls.push(['init', script.name]),
    });
    expect(calls).toEqual([
      ['pauseAt', PROOF_CLOCK_START],
      ['init', 'animationsOnFakeClock'],
    ]);
  });
});

describe('animations on the fake clock', () => {
  it('advance only with the fake clock and finish at their end', () => {
    const anim = new FakeCss(300);
    const page = fakePage([anim]);
    animationsOnFakeClock();
    step(page, 16);
    step(page, 100);
    expect([anim.playState, anim.currentTime]).toEqual(['paused', 100]);
    step(page, 250);
    expect(anim.playState).toBe('finished');
  });
});

describe('end of an animation on the fake clock', () => {
  it('runs the clean-up at once and only once', () => {
    const anim = new FakeAnimation(100);
    let cleanups = 0;
    anim.onfinish = () => cleanups++;
    const page = fakePage([anim]);
    animationsOnFakeClock();
    step(page, 16);
    step(page, 120);
    step(page, 16);
    expect(cleanups).toBe(1);
  });
});

describe('freezeForCapture', () => {
  it('finishes finite animations, holds endless ones at 0 and lets them go again', () => {
    const finite = new FakeAnimation(300);
    const endless = new FakeCss(Number.POSITIVE_INFINITY);
    endless.currentTime = 700;
    fakePage([finite, endless]);
    freezeForCapture(true);
    expect([finite.playState, endless.playState, endless.currentTime]).toEqual(['finished', 'paused', 0]);
    releaseCapture();
    expect(endless.playState).toBe('running');
  });

  it('keeps Web Animations at their time on a frozen clock, but settles CSS animations', () => {
    const motion = new FakeAnimation(300);
    const pop = new FakeCss(300);
    const page = fakePage([motion, pop]);
    animationsOnFakeClock();
    step(page, 16);
    step(page, 120);
    freezeForCapture(true);
    expect([motion.playState, motion.currentTime, pop.playState]).toEqual(['paused', 120, 'finished']);
  });

  it('touches nothing when the section steps its animations itself', () => {
    const anim = new FakeCss(300);
    fakePage([anim]);
    freezeForCapture(false);
    expect(anim.playState).toBe('running');
  });
});
