import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import {
  acquireLock,
  animationsOnFakeClock,
  createProofExitGuard,
  DEFAULT_SHARDS,
  extractLiteralProofLevelIds,
  fixPvpRandom,
  formatTimings,
  holdPvpMessages,
  parseOnly,
  parseShard,
  pickMechanicLevels,
  pickProofLevels,
  planSections,
  type PvpHold,
  rasterAfresh,
  shardCount,
  shardFailures,
  splitShards,
  withTimeLimit,
} from '../scripts/proof-lib';
import { createGame, PLACE_TICKS, PROJECTILE_TICKS, SLOT_COUNT, step, tapFront } from '../src/core/game';
import { getLevel, LEVEL_SPECS } from '../src/levels';
import { generateRoomCode } from '../src/pvp/protocol';
import { DEMO_LEVEL } from '../src/ui/rocket-demo';

describe('parseOnly', () => {
  it('reads --only N,M, --only=N,M and PROOF_ONLY; nothing means all', () => {
    expect(parseOnly(['--only', '17,18'], undefined)).toEqual(new Set(['17', '18']));
    expect(parseOnly(['--only=18'], undefined)).toEqual(new Set(['18']));
    expect(parseOnly([], ' 12 , 13 ')).toEqual(new Set(['12', '13']));
    expect(parseOnly(['--only', '7'], '12')).toEqual(new Set(['7']));
    expect(parseOnly([], undefined)).toBeNull();
    expect(parseOnly([], '')).toBeNull();
  });
});

describe('proof section ids', () => {
  it('registers every section of scripts/proof.mjs under its own id', () => {
    const source = readFileSync(resolve(__dirname, '../scripts/proof.mjs'), 'utf8');
    const ids = [...source.matchAll(/^\s*section\(\s*'([^']+)'/gm)].map((m) => m[1]!);
    // Every registration has a literal id, or the check below would not see it.
    expect(ids.length).toBe(source.match(/^\s*section\(/gm)?.length);
    expect(ids.length).toBeGreaterThan(0);
    expect(ids.filter((id, i) => ids.indexOf(id) !== i)).toEqual([]);
  });

  it('runs only with a known context, so a typo cannot fall back to the real clock', () => {
    const source = readFileSync(resolve(__dirname, '../scripts/proof.mjs'), 'utf8');
    expect(source).toContain("if (!['frozen', 'game'].includes(ctx)) throw new Error(");
  });

  it('registers no section on the real clock', () => {
    const source = readFileSync(resolve(__dirname, '../scripts/proof.mjs'), 'utf8');
    const contexts = [...source.matchAll(/^ {2}section\(\s*'[^']+',\s*'[^']+',\s*'([^']+)'/gm)].map((m) => m[1]!);
    expect(contexts.length).toBe(source.match(/^\s*section\(/gm)?.length);
    expect(contexts.filter((ctx) => ctx !== 'frozen' && ctx !== 'game')).toEqual([]);
  });
});

describe('frozen sections of scripts/proof.mjs', () => {
  const source = readFileSync(resolve(__dirname, '../scripts/proof.mjs'), 'utf8');
  const blocks = source.split(/^(?= {2}section\()/m);

  const frozenIds = [
    '1',
    '3',
    '4',
    '10',
    '11',
    '12',
    '13',
    '14',
    '16',
    '17',
    '19',
    '20',
    '21',
    '23',
    '24',
    '26',
    '27',
    '28',
    '29',
    '30',
    '31',
    '32',
    '37',
    '39',
    '40',
    '41',
    '42',
    '43',
    '44',
    '45',
    '47',
    '48',
    '49',
    '50',
    '51',
    '52',
    '53',
    '56',
    '58',
    '59',
    '62',
    '63',
    '64',
    '67',
    '68',
    '70',
    '72',
    '73',
    '74',
    '75',
    '76',
  ];

  it('lists every frozen section of scripts/proof.mjs, so a new one is checked too', () => {
    const frozen = [...source.matchAll(/^ {2}section\(\s*'([^']+)',\s*'[^']+',\s*'frozen'/gm)].map((m) => m[1]!);
    expect(frozen.filter((id) => !frozenIds.includes(id))).toEqual([]);
  });

  it.each(frozenIds)('section %s runs on the frozen clock and waits on it', (id) => {
    const found = blocks.find((b) => b.startsWith(`  section('${id}', `))!;
    // Only the section itself: helpers defined after it may wait for real events.
    const block = found.slice(0, found.indexOf('\n  });\n'));
    expect(block.split('\n')[0]).toContain("'frozen'");
    // Wall-time waits and unstepped captures make two runs differ; `live` is the page 73 measures frame cost on.
    expect(block).not.toMatch(/(?<!\blive)\.waitFor|\bcapture\(|pauseClock|Date\.now\(|(?<!costCtx)\.newPage\(/);
  });
});

// Pixels must not depend on what the browser does in real time between two fake frames (#44).
describe('captures independent of real time', () => {
  it('never lets a :active style match, also inside at-rules', () => {
    const rule = (selectorText: string) => ({ selectorText, cssRules: [] as unknown[] });
    const rules = [rule('.cell .cannon:active'), rule('.a:not(:active), .b:active:not(.c)'), rule('.cell .cannon')];
    const nested = rule('.shop-buy:active');
    const sheet = { cssRules: [...rules, { cssRules: [nested] }] };
    vi.stubGlobal(
      'Element',
      class {
        animate() {}
      },
    );
    vi.stubGlobal('window', {});
    vi.stubGlobal('requestAnimationFrame', () => 0);
    vi.stubGlobal('document', {
      styleSheets: [sheet],
      getAnimations: () => [],
      getElementById: () => null,
      addEventListener: () => {},
    });
    try {
      animationsOnFakeClock();
      (window as unknown as { __proofSyncAnimations: () => void }).__proofSyncAnimations();
    } finally {
      vi.unstubAllGlobals();
    }
    expect([...rules, nested].map((r) => r.selectorText)).toEqual([
      '.cell .cannon:not(*)',
      '.a:not(:not(*)), .b:not(*):not(.c)',
      '.cell .cannon',
      '.shop-buy:not(*)',
    ]);
  });

  it('rasters once at another scale before a capture at scale 1', async () => {
    const calls = async (dpr: number) => {
      const log: string[] = [];
      await rasterAfresh(
        dpr,
        async (scale) => log.push(`scale ${scale}`),
        async () => log.push('throwaway'),
      );
      return log;
    };
    expect(await calls(1)).toEqual(['scale 2', 'throwaway', 'scale 1']);
    expect(await calls(2)).toEqual(['scale 2', 'throwaway']);
  });

  it('captures only from a page at scale 1, whatever the capture ratio', () => {
    const source = readFileSync(resolve(__dirname, '../scripts/proof.mjs'), 'utf8');
    const captureNow = source.slice(source.indexOf('const captureNow ='), source.indexOf('await rasterAfresh('));
    expect(captureNow).toMatch(/^ {4}if \(inner\[2\] !== 1\) \{$/m);
  });

  it('takes every PNG of scripts/proof.mjs through capture, apart from the listed pixel measurements', () => {
    const source = readFileSync(resolve(__dirname, '../scripts/proof.mjs'), 'utf8');
    expect(source).toContain('await rasterAfresh(dpr, setScale,');
    // 52 compares two screenshots in memory, 63 writes a canvas crop for inspection.
    expect(source.match(/\.screenshot\([^)]*\)/g)).toEqual(['.screenshot()', '.screenshot()', '.screenshot({ path: inspectPath })']);
  });
});

describe('PvP init scripts', () => {
  const name = 'color-cannons-pvp:ABCDEF';

  it('holds PvP messages until flush and never hands a page its own', async () => {
    const native = globalThis.BroadcastChannel;
    const pages = [0, 1].map(() => {
      holdPvpMessages();
      const hold = (globalThis as unknown as { __pvpHold: PvpHold }).__pvpHold;
      const channel = new globalThis.BroadcastChannel(name);
      const got: unknown[] = [];
      channel.addEventListener('message', (e) => got.push((e as MessageEvent).data));
      globalThis.BroadcastChannel = native;
      return { hold, channel, got };
    });
    const [a, b] = pages as [(typeof pages)[number], (typeof pages)[number]];
    try {
      expect(a.hold.listening()).toBe(true);
      expect(a.hold.mark('m0')).toBe(false); // nothing posted yet
      a.channel.postMessage(1);
      a.channel.postMessage(2);
      expect(a.hold.mark('m1')).toBe(true);
      expect(a.hold.mark('m2')).toBe(false);
      await expect.poll(() => b.hold.arrived('m1')).toBe(true);
      expect(b.got).toEqual([]);
      expect(b.hold.flush()).toBe(2);
      expect(b.got).toEqual([1, 2]);
      expect(b.hold.flush()).toBe(0);
      expect(a.hold.flush()).toBe(0);
    } finally {
      a.channel.close();
      b.channel.close();
    }
    expect(a.hold.listening()).toBe(false);
  });

  it('fixes the room code and the match seed, other random draws stay random', () => {
    const random = crypto.getRandomValues;
    try {
      fixPvpRandom();
      expect(generateRoomCode()).toBe('ABCDEF');
      expect([...crypto.getRandomValues(new Uint32Array(1))]).toEqual([28]);
      expect(crypto.getRandomValues(new Uint8Array(32)).some((v) => v > 5)).toBe(true);
    } finally {
      crypto.getRandomValues = random;
    }
  });
});

describe('planSections', () => {
  const sections = [{ id: '1' }, { id: '3' }, { id: '12' }, { id: '14' }, { id: '15' }, { id: '15' }];
  const ids = (plan: ReturnType<typeof planSections>) => plan.map((s) => s.id);

  it('runs everything in order when nothing is selected', () => {
    expect(ids(planSections(sections, null, ['1', '3']))).toEqual(['1', '3', '12', '14', '15', '15']);
  });

  it('adds the base sections to a selection, including every entry of one id', () => {
    expect(ids(planSections(sections, new Set(['14']), ['1', '3']))).toEqual(['1', '3', '14']);
    expect(ids(planSections(sections, new Set(['15']), ['1', '3']))).toEqual(['1', '3', '15', '15']);
  });

  it('rejects unknown ids', () => {
    expect(() => planSections(sections, new Set(['99']), ['1'])).toThrow(/unknown proof section\(s\): 99/);
  });
});

describe('shards', () => {
  it('runs --only in one process and the full run in several, PROOF_SHARDS overrides both', () => {
    expect(shardCount(undefined, null)).toBe(DEFAULT_SHARDS);
    expect(shardCount('', new Set(['1']))).toBe(1);
    expect(shardCount('4', new Set(['1']))).toBe(4);
    expect(() => shardCount('0', null)).toThrow(/PROOF_SHARDS/);
  });

  it('parses the child variable and rejects nonsense instead of running everything', () => {
    expect(parseShard(undefined)).toBeNull();
    expect(parseShard('2/3')).toEqual({ index: 2, count: 3 });
    expect(() => parseShard('3/3')).toThrow(/PROOF_SHARD/);
    expect(() => parseShard('1')).toThrow(/PROOF_SHARD/);
  });

  it('gives every item to exactly one shard, balances by weight and keeps the order', () => {
    const items = [10, 70, 20, 30, 50, 40];
    const split = splitShards(items, 3, (n) => n);
    expect(split).toEqual([
      [10, 70],
      [20, 50],
      [30, 40],
    ]);
    expect(splitShards([1], 3, (n) => n)).toEqual([[1], [], []]);
  });

  it('is red when a shard exits non-zero, does not complete or leaves no result', () => {
    const ok = { code: 0, result: { completed: true, timings: [], notRun: [] } };
    expect(shardFailures([ok, ok])).toEqual([]);
    expect(shardFailures([ok, { code: 1, result: { completed: false, timings: [], notRun: ['20 worlds', '21 bonus'] } }])).toEqual([
      'shard 2/2 failed (exit 1, not finished: 20 worlds, 21 bonus)',
    ]);
    expect(shardFailures([{ code: 0, result: null }])).toEqual(['shard 1/1 failed (exit 0, no result)']);
    expect(shardFailures([{ code: null, result: null }])).toEqual(['shard 1/1 failed (exit signal, no result)']);
    expect(shardFailures([{ code: 0, result: { completed: false, timings: [], notRun: [] } }])).toHaveLength(1);
  });

  it('prints one table over all shards, slowest first, with the wall-clock total', () => {
    const lines = formatTimings(
      [
        { label: '1 a', s: 2 },
        { label: '2 b', s: 9 },
      ],
      10,
    );
    expect(lines.map((l) => l.replace(/\s+/g, ' '))).toEqual([
      '[proof] durations (s), slowest first:',
      '[proof] 2 b 9.0',
      '[proof] 1 a 2.0',
      '[proof] total 10.0',
    ]);
  });
});

describe('withTimeLimit', () => {
  it('names work that never settles and passes results and errors through', async () => {
    await expect(withTimeLimit('section 26', 20, new Promise(() => {}))).rejects.toThrow('section 26 hangs: not finished after 0.02 s');
    await expect(withTimeLimit('a', 1000, Promise.resolve(3))).resolves.toBe(3);
    await expect(withTimeLimit('b', 1000, Promise.reject(new Error('real')))).rejects.toThrow('real');
  });
});

describe('acquireLock', () => {
  const lockPath = () => join(mkdtempSync(join(tmpdir(), 'proof-lock-')), 'proof.lock');

  it('writes the pid, makes a second caller wait for the owner, then hands over', async () => {
    const path = lockPath();
    const release = await acquireLock(path);
    expect(readFileSync(path, 'utf8')).toBe(String(process.pid));
    const waitedFor: number[] = [];
    let second = false;
    const pending = acquireLock(path, { pollMs: 10, onWait: (pid) => waitedFor.push(pid) }).then((r) => {
      second = true;
      return r;
    });
    await new Promise((r) => setTimeout(r, 60));
    expect(second).toBe(false);
    expect(waitedFor).toEqual([process.pid]);
    release();
    const release2 = await pending;
    expect(existsSync(path)).toBe(true);
    release2();
    expect(existsSync(path)).toBe(false);
  });

  it('takes over a lock whose owner process is gone', async () => {
    const path = lockPath();
    writeFileSync(path, '2147483646');
    const waitedFor: number[] = [];
    const release = await acquireLock(path, { pollMs: 10, onWait: (pid) => waitedFor.push(pid) });
    expect(waitedFor).toEqual([]);
    expect(readFileSync(path, 'utf8')).toBe(String(process.pid));
    release();
  });
});

describe('pickProofLevels & proof.mjs level kinds', () => {
  it('picks fun and puzzle levels by kind and rejects missing kinds', () => {
    const picked = pickProofLevels(LEVEL_SPECS);
    expect(LEVEL_SPECS[picked.intro - 1]?.kind).toBe('fun');
    expect(LEVEL_SPECS[picked.fun - 1]?.kind).toBe('fun');
    expect(LEVEL_SPECS[picked.funAlt - 1]?.kind).toBe('fun');
    expect(picked.fun).not.toBe(picked.funAlt);
    expect(picked.fun).toBe(DEMO_LEVEL);
    for (const id of picked.puzzles) {
      expect(LEVEL_SPECS[id - 1]?.kind, `puzzle L${id}`).toBe('puzzle');
    }
    expect(() => pickProofLevels([{ id: 1, kind: 'puzzle' }])).toThrow(/at least one fun level/);
  });

  it('uses only fun levels for literal ?level= URLs in scripts/proof.mjs (no hardcoded non-intro levels)', () => {
    const src = readFileSync(resolve(process.cwd(), 'scripts/proof.mjs'), 'utf8');
    const literalIds = extractLiteralProofLevelIds(src);
    expect(literalIds.length).toBeGreaterThan(0);
    for (const id of literalIds) {
      const spec = LEVEL_SPECS[id - 1];
      expect(spec, `proof.mjs ?level=${id} exists`).toBeDefined();
      expect(spec!.kind, `proof.mjs ?level=${id} must be fun`).toBe('fun');
      expect(id, `proof.mjs should only hardcode intro ?level=1, got ?level=${id}`).toBe(1);
    }
  });

  it('fires immediately from every front lane on PROOF_LEVELS.fun (prevents recoil/projectile timeouts)', () => {
    const { fun } = pickProofLevels(LEVEL_SPECS);
    const level = getLevel(fun)!;
    for (let col = 0; col < SLOT_COUNT; col++) {
      const s = createGame(level);
      tapFront(s, col);
      let hit = false;
      for (let t = 0; t < PLACE_TICKS + PROJECTILE_TICKS + 40; t++) {
        s.events.length = 0;
        step(s);
        if (s.events.some((e) => e.type === 'hit')) {
          hit = true;
          break;
        }
      }
      expect(hit, `L${fun} front lane ${col} must hit immediately`).toBe(true);
    }
  });
});

describe('pickMechanicLevels', () => {
  it('liest die Einführungslevel aus dem Zeitplan', () => {
    expect(pickMechanicLevels(LEVEL_SPECS)).toEqual({
      lockStones: 27,
      lockedColumn: 31,
      colorCombo: 8,
      hiddenBackRow: 105,
    });
  });

  it('wirft, wenn eine Mechanik in keinem Level vorkommt', () => {
    expect(() => pickMechanicLevels([{ id: 1 }])).toThrow(/lockStones/);
  });

  it('proof.mjs hartkodiert keine Levelnummer für Mechanik-Abschnitte (45, 47)', () => {
    const src = readFileSync(resolve(__dirname, '../scripts/proof.mjs'), 'utf8');
    expect(src).not.toMatch(/const (colLevel|stoneLevel|lockLevel|comboLevel|lockLevelId) = \d/);
  });
});

describe('createProofExitGuard & installProofExitGuard', () => {
  it('forces exit code 1 with last section on premature beforeExit, browser disconnect, or fatal error', () => {
    const logs: string[] = [];
    let code = 0;
    let exited: number | null = null;
    const guard = createProofExitGuard({
      logError: (m) => logs.push(m),
      setExitCode: (c) => {
        code = c;
      },
      exit: (c) => {
        exited = c;
      },
    });
    guard.setCurrentSection('21 shop-items');
    guard.onBeforeExit();
    expect(code).toBe(1);
    expect(logs).toHaveLength(1);
    expect(logs[0]).toContain('21 shop-items');
    expect(logs[0]).toContain('before completion');

    // Subsequent fatal error still logs the actual error and exits non-zero
    guard.onFatalError('unhandledRejection', new Error('boom'));
    expect(exited).toBe(1);
    expect(logs.some((m) => m.includes('boom'))).toBe(true);
  });

  it('logs the actual section error instead of swallowing it behind browser disconnect in finally', () => {
    const logs: string[] = [];
    let code = 0;
    const guard = createProofExitGuard({
      logError: (m) => logs.push(m),
      setExitCode: (c) => {
        code = c;
      },
    });
    guard.setCurrentSection('17 special-levels');
    guard.onError(new Error('hud clipped at 360px'));
    guard.onBrowserDisconnected();
    guard.onBeforeExit();
    expect(code).toBe(1);
    expect(logs).toHaveLength(1);
    expect(logs[0]).toContain('17 special-levels');
    expect(logs[0]).toContain('hud clipped at 360px');
    expect(logs[0]).not.toContain('browser disconnected');
  });

  it('still logs an unhandledRejection error even if browser disconnected fired first', () => {
    const logs: string[] = [];
    let code = 0;
    let exited: number | null = null;
    const guard = createProofExitGuard({
      logError: (m) => logs.push(m),
      setExitCode: (c) => {
        code = c;
      },
      exit: (c) => {
        exited = c;
      },
    });
    guard.setCurrentSection('17 special-levels');
    guard.onBrowserDisconnected();
    guard.onFatalError('unhandledRejection', new Error('real section failure'));
    expect(code).toBe(1);
    expect(exited).toBe(1);
    expect(logs.some((m) => m.includes('real section failure'))).toBe(true);
  });

  it('proof.mjs catches section errors via exitGuard.onError before finally closes the browser', () => {
    const src = readFileSync(resolve(process.cwd(), 'scripts/proof.mjs'), 'utf8');
    expect(src).toMatch(/catch\s*\(\s*err\s*\)\s*\{\s*exitGuard\.onError\(err\);\s*\}\s*finally/);
  });

  it('ignores beforeExit and browser disconnect once markCompleted() was called', () => {
    const logs: string[] = [];
    let code = 0;
    const guard = createProofExitGuard({
      logError: (m) => logs.push(m),
      setExitCode: (c) => {
        code = c;
      },
    });
    guard.setCurrentSection('58 hidden-back-row');
    guard.markCompleted();
    guard.onBrowserDisconnected();
    guard.onBeforeExit();
    expect(code).toBe(0);
    expect(logs).toEqual([]);
  });

  it('exits non-zero with message when a child proof process terminates before completion', () => {
    const libUrl = pathToFileURL(resolve(process.cwd(), 'scripts/proof-lib.ts')).href;
    const script = `
      import { installProofExitGuard } from ${JSON.stringify(libUrl)};
      const guard = installProofExitGuard();
      guard.setCurrentSection('21 simulated-crash');
      // Event loop drains without markCompleted() -> simulates silent early exit
    `;
    const r = spawnSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8' });
    expect(r.status).not.toBe(0);
    expect(r.stderr).toContain('FATAL');
    expect(r.stderr).toContain('21 simulated-crash');
  });

  it('proof.mjs leitet Levelzahl und Welten ab (kein festes 100, [1, 2, 3, 4], 4 Spezial-Level)', () => {
    const src = readFileSync(resolve(process.cwd(), 'scripts/proof.mjs'), 'utf8');
    expect(src).not.toMatch(/data-level="100"/);
    expect(src).not.toMatch(/data-level="125"/);
    expect(src).not.toMatch(/\[1, 2, 3, 4\]/);
    expect(src).not.toMatch(/\[1, 2, 3, 4, 5\]/);
    expect(src).not.toMatch(/(levelCount|regular) !== 100\b/);
    expect(src).not.toMatch(/(levelCount|regular) !== 125\b/);
    expect(src).not.toMatch(/special !== 4\b/);
    expect(src).not.toMatch(/special !== 5\b/);
    expect(src).not.toMatch(/slots !== 6\b/);
    expect(src).not.toMatch(/20c-worlds-jump-w5\.png/);
    expect(src).not.toMatch(/W1-W5/);
    expect(src).not.toMatch(/turbo:[^,]*,rocket:/);
    expect(src).not.toMatch(/\['turbo',\s*'rocket',\s*'joker'/);
    expect(src).not.toMatch(/length: 80\b/);
    expect(src).not.toMatch(/'Blumenwiese', 'Wüste'/);
  });

  it('proof.mjs has no throw inside finally (noUnsafeFinally)', () => {
    const src = readFileSync(resolve(process.cwd(), 'scripts/proof.mjs'), 'utf8');
    // The DPR restore check in captureNow must happen outside the finally block.
    const idx = src.indexOf('Emulation.clearDeviceMetricsOverride');
    expect(idx).toBeGreaterThan(-1);
    const snippet = src.slice(idx, idx + 800);
    const closeFinally = snippet.indexOf('if (!captureFailed && restoredDpr !== 1)');
    expect(closeFinally).toBeGreaterThan(-1);
  });
});
