// Evaluates all 30 levels (or BENCH_LEVELS comma list) against greedy, random, and no-discard bot.
// Usage: node scripts/bench-puzzles.mjs
import { createServer } from 'vite';

const filterIds = process.env.BENCH_LEVELS
  ? new Set(process.env.BENCH_LEVELS.split(',').map(Number))
  : null;

const vite = await createServer({ server: { middlewareMode: true }, appType: 'custom', logLevel: 'error' });
try {
  const { playLevel } = await vite.ssrLoadModule('/src/core/bot.ts');
  const { evaluateLevel, EVAL_SEEDS, FUN_MIN_WIN_RATE, PUZZLE_MIN_ATTENTIVE_WIN_RATE, PUZZLE_MIN_BLOCK_RATE } =
    await vite.ssrLoadModule('/src/core/eval.ts');
  const { getLevel, LEVEL_SPECS } = await vite.ssrLoadModule('/src/levels/index.ts');
  const { measureOcclusion } = await vite.ssrLoadModule('/src/levels/occlusion.ts');

  const tStart = performance.now();
  console.log(
    '| # | Name | Art | Muster | Würfel | Farben | Verdeckt | Gierig (Win/Block) | Zufall (Win/Block) | Aufmerksam (Win/Block) | Bot (0 Verw.) | Check |',
  );
  console.log('|---:|---|---|---|---:|---:|---:|---:|---:|---:|---|---|');

  let failures = 0;
  let puzzleCount = 0;
  let funCount = 0;

  for (const spec of LEVEL_SPECS) {
    if (filterIds && !filterIds.has(spec.id)) continue;
    const level = getLevel(spec.id);
    const occ = measureOcclusion(level);
    const buriedColors = Object.values(occ.byColor).filter((s) => s >= 0.999).length;
    const ev = evaluateLevel(level, EVAL_SEEDS);
    const bot = playLevel(level, { allowDiscard: false });

    const gWinPct = Math.round((ev.greedyWins / ev.greedyRuns) * 100);
    const gBlkPct = Math.round((ev.greedyBlocked / ev.greedyRuns) * 100);
    const rWinPct = Math.round((ev.randomWins / ev.randomRuns) * 100);
    const rBlkPct = Math.round((ev.randomBlocked / ev.randomRuns) * 100);
    const aWinPct = Math.round((ev.attentiveWins / ev.attentiveRuns) * 100);
    const aBlkPct = Math.round((ev.attentiveBlocked / ev.attentiveRuns) * 100);

    let ok = bot.won && bot.discards === 0 && bot.stars === 3;
    if (spec.kind === 'puzzle') {
      puzzleCount++;
      ok =
        ok &&
        ev.greedyBlocked / ev.greedyRuns >= PUZZLE_MIN_BLOCK_RATE &&
        ev.randomBlocked / ev.randomRuns >= PUZZLE_MIN_BLOCK_RATE &&
        ev.attentiveWins / ev.attentiveRuns >= PUZZLE_MIN_ATTENTIVE_WIN_RATE;
    } else {
      funCount++;
      ok =
        ok &&
        ev.greedyWins / ev.greedyRuns >= FUN_MIN_WIN_RATE &&
        ev.randomWins / ev.randomRuns >= FUN_MIN_WIN_RATE &&
        ev.attentiveWins / ev.attentiveRuns >= FUN_MIN_WIN_RATE;
    }
    if (!ok) failures++;

    const botStr = bot.won ? `ok (${bot.ticks}t)` : `FAIL (${bot.ticks}t)`;
    console.log(
      `| ${spec.id} | ${spec.name} | ${spec.kind} | ${spec.pattern} | ${level.voxels.length} | ${spec.colors} | ${buriedColors}/${spec.colors} (${Math.round(occ.overall * 100)}%) | ${gWinPct}% / ${gBlkPct}% | ${rWinPct}% / ${rBlkPct}% | ${aWinPct}% / ${aBlkPct}% | ${botStr} | ${ok ? 'OK' : 'FAIL'} |`,
    );
  }

  const elapsed = ((performance.now() - tStart) / 1000).toFixed(1);
  console.log(`\nSumme: ${puzzleCount} puzzle, ${funCount} fun, ${failures} Fehler (${elapsed}s)`);
  if (failures > 0) process.exitCode = 1;
} finally {
  await vite.close();
}
