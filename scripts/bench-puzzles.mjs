// Evaluates all shipped levels (or BENCH_LEVELS comma list) against greedy, random, attentive, color-blind, bot, and solver.
// Usage: node scripts/bench-puzzles.mjs
import { createServer } from 'vite';

const filterIds = process.env.BENCH_LEVELS ? new Set(process.env.BENCH_LEVELS.split(',').map(Number)) : null;

const vite = await createServer({ server: { middlewareMode: true }, appType: 'custom', logLevel: 'error' });
try {
  const { playLevel } = await vite.ssrLoadModule('/src/core/bot.ts');
  const {
    BONUS_EVAL_SEEDS,
    EVAL_SEEDS,
    durationLimitSeconds,
    durationStatus,
    evaluateBonusLevel,
    evaluateColorBlind,
    evaluateLevel,
    evaluatePlanning,
    passesLevelThresholds,
  } = await vite.ssrLoadModule('/src/core/eval.ts');
  const { measureDuration } = await vite.ssrLoadModule('/src/core/duration.ts');
  const { SOLVER_MAX_NODES, solveLevel } = await vite.ssrLoadModule('/src/core/solver.ts');
  const { getLevel, LEVEL_SPECS } = await vite.ssrLoadModule('/src/levels/index.ts');
  const { curveGoal, shippedWindow } = await vite.ssrLoadModule('/src/levels/puzzle-curve.ts');
  const { measureOcclusion } = await vite.ssrLoadModule('/src/levels/occlusion.ts');

  const tStart = performance.now();
  console.log(
    '| # | Name | Art | Muster | Würfel | Farben | Verdeckt | Gierig (Win/Block) | Zufall (Win/Block) | Aufmerksam (Win/Block) | Farbblind (gemiedene Spalte) | Löser (0 Verw.) | Bot (0 Verw.) | Dauer aufmerksam (Grenze) | Check |',
  );
  console.log('|---:|---|---|---|---:|---:|---:|---:|---:|---:|---|---|---|---|---|');

  let failures = 0;
  const planningRows = [];
  let puzzleCount = 0;
  let funCount = 0;
  let bonusCount = 0;
  let durationRed = 0;
  let solverWins = 0;
  let blindSeedWins = 0;
  let blindColumn0Wins = 0;

  for (const spec of LEVEL_SPECS) {
    if (filterIds && !filterIds.has(spec.id)) continue;
    const level = getLevel(spec.id);
    const occ = measureOcclusion(level);
    const buriedColors = Object.values(occ.byColor).filter((s) => s >= 0.999).length;
    const bot = playLevel(level, { allowDiscard: false });
    const botStr = bot.won ? `ok (${bot.ticks}t, ${bot.stars}★)` : `FAIL (${bot.ticks}t)`;

    const dur = measureDuration(level);
    const durStatus = durationStatus(spec.id, dur.seconds);
    const durStr = `${dur.seconds.toFixed(0)} s / ${durationLimitSeconds(spec.id)} s ${durStatus}${dur.won ? '' : ' (nicht gewonnen)'}`;
    if (durStatus === 'red' || !dur.won) durationRed++;

    if (spec.kind === 'bonus') {
      bonusCount++;
      const bonusEv = evaluateBonusLevel(level, BONUS_EVAL_SEEDS);
      const ok = passesLevelThresholds(spec.kind, bot, null, bonusEv);
      if (!ok) failures++;
      console.log(
        `| ${spec.id} | ${spec.name} | ${spec.kind} | ${spec.pattern} | ${level.voxels.length} | ${spec.colors} | ${buriedColors}/${spec.colors} (${Math.round(occ.overall * 100)}%) | - | - | ${bonusEv.wins}/${bonusEv.runs} (${bonusEv.avgStars.toFixed(2)}★) | - | - | ${botStr} | ${durStr} | ${ok ? 'OK' : 'FAIL'} |`,
      );
      continue;
    }

    if (spec.kind === 'puzzle') puzzleCount++;
    else if (spec.kind === 'fun') funCount++;
    else throw new Error(`Unsupported level kind in bench-puzzles: ${String(spec.kind)}`);

    const ev = evaluateLevel(level, EVAL_SEEDS);
    const gWinPct = Math.round((ev.greedyWins / ev.greedyRuns) * 100);
    const gBlkPct = Math.round((ev.greedyBlocked / ev.greedyRuns) * 100);
    const rWinPct = Math.round((ev.randomWins / ev.randomRuns) * 100);
    const rBlkPct = Math.round((ev.randomBlocked / ev.randomRuns) * 100);
    const aWinPct = Math.round((ev.attentiveWins / ev.attentiveRuns) * 100);
    const aBlkPct = Math.round((ev.attentiveBlocked / ev.attentiveRuns) * 100);

    const blind = evaluateColorBlind(level, EVAL_SEEDS);
    const blindStr = `${Math.round((blind.wins / blind.runs) * 100)}% (Sp. ${blind.column})`;
    const solved = solveLevel(level, SOLVER_MAX_NODES, bot);
    const how = solved.by === 'bot' ? 'Bot' : `Suche, ${solved.nodes} Knoten`;
    const hidden = solved.knowsHidden ? ', kennt ?-Farben' : '';
    const solverStr = solved.won ? `ok (${how}${hidden})` : `FAIL (${how}${hidden})`;
    if (spec.kind === 'puzzle') {
      if (solved.won) solverWins++;
      if (blind.shippedWins.some(Boolean)) blindSeedWins++;
      if (blind.shippedWins[0]) blindColumn0Wins++;
    }

    const planning = spec.kind === 'puzzle' ? { window: shippedWindow(spec.id), ev: evaluatePlanning(level) } : null;
    if (planning) {
      planningRows.push(
        `| ${spec.id} | ${spec.name} | ${planning.ev.attentiveWins}/${planning.ev.runs} (${curveGoal(spec.id)}) | ${planning.ev.blindWins.join(', ')} von ${planning.ev.runs} |`,
      );
    }
    const ok = passesLevelThresholds(spec.kind, bot, ev, null, planning) && solved.won;
    if (!ok) failures++;

    console.log(
      `| ${spec.id} | ${spec.name} | ${spec.kind} | ${spec.pattern} | ${level.voxels.length} | ${spec.colors} | ${buriedColors}/${spec.colors} (${Math.round(occ.overall * 100)}%) | ${gWinPct}% / ${gBlkPct}% | ${rWinPct}% / ${rBlkPct}% | ${aWinPct}% / ${aBlkPct}% | ${blindStr} | ${solverStr} | ${botStr} | ${durStr} | ${ok ? 'OK' : 'FAIL'} |`,
    );
  }

  const elapsed = ((performance.now() - tStart) / 1000).toFixed(1);
  console.log(
    `\nSumme: ${puzzleCount} puzzle, ${funCount} fun, ${bonusCount} bonus, ${failures} Fehler, ${durationRed} Dauer rot (${elapsed}s)`,
  );
  console.log(
    `Rätsel, ausgelieferter Seed: Löser gewinnt ${solverWins}/${puzzleCount}, farbblind Spalte 0 gemieden ${blindColumn0Wins}/${puzzleCount}, beste Spalte ${blindSeedWins}/${puzzleCount}`,
  );
  if (planningRows.length > 0) {
    console.log('\nPlanungs-Decks, ausgeliefertes Deck, Tipp-Pause 0 bis 2 s:');
    console.log('| # | Name | Faustregel | Farbblind je gemiedener Spalte |\n|---:|---|---|---|');
    for (const row of planningRows) console.log(row);
  }
  if (failures > 0 || durationRed > 0) process.exitCode = 1;
} finally {
  await vite.close();
}
