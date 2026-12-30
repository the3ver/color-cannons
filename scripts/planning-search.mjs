// Searches a planning deck for every puzzle level and writes src/levels/planning-decks.ts.
// Goals: src/levels/puzzle-curve.ts, limits: color-blind, blockade, solver, bot, duration.
// Run it again after a change to a shape. Deterministic: same code, same decks.
// Usage: node scripts/planning-search.mjs [--only 4,6] [--jobs 10] [--budget 250] [--keep] [--resume]
//   --keep    keep a level's current deck if it still passes
//   --resume  skip levels that have a deck: continue an interrupted run
// Do not run it next to a proof.
import { fork } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

/** Hand-checked on the phone (#177): never searched again. */
const FIXED = [10, 33, 62, 92, 122];
/** Decks from a wider search than this one (#175): tried first, so that a rerun does not lose them. */
const FOUND_WIDER = [41];
const OUTPUT = 'src/levels/planning-decks.ts';
const MAX_JOBS = 10;
/** The farther a cannon may move forward, the harder the level: the strongest lever. */
const REACHES = [4, 8, 12, 16, 24, 32, 40, 48, 64, 80, 96, 128, 200];
/** Once a deck passes, this many further candidates may bring it closer to the aim. */
const POLISH = 30;
/** Runs of the pre-screen: most decks win every time or never, and that already rules them out. */
const SCREEN_RUNS = 4;
/** Decks tried as a fallback when none meets the goal. */
const FALLBACKS = 300;
/** A winning line is found within a few hundred decisions; a longer search is not worth it here. */
const SEARCH_NODES = 3000;

/** Wins out of 20 to aim for inside the window: falling over the game, so that the world means do too. */
function aimFor(id, goal) {
  if (id <= 9) return 17;
  if (goal === 'sanft') return Math.round(15 - ((id - 11) * 4) / 14);
  const world = Math.ceil(id / 25);
  const aim = (goal === 'leichter' ? [undefined, undefined, 16, 11, 14, 10, 10] : [undefined, undefined, 6, 1, 4, 0, 1])[world];
  if (aim === undefined) throw new Error(`no aim for level ${id} (world ${world}): extend aimFor`);
  return aim;
}

const offWindow = (rate, [min, max]) => Math.max(min - rate, rate - max, 0);

async function load() {
  const vite = await createServer({ server: { middlewareMode: true, ws: false, watch: null }, appType: 'custom', logLevel: 'error' });
  const modules = await Promise.all(
    ['core/eval', 'core/bot', 'core/solver', 'core/game', 'core/planning-deck', 'core/rng', 'levels/index', 'levels/puzzle-curve'].map(
      (m) => vite.ssrLoadModule(`/src/${m}.ts`),
    ),
  );
  return { vite, ...Object.assign({}, ...modules) };
}

/** Measures one candidate, cheapest rejection first. `fail` names the first limit it misses. */
function measure(m, level, window, aim) {
  const runs = m.HUMAN_EVAL_RUNS;
  const [min, max] = [Math.ceil(window[0] * runs), Math.floor(window[1] * runs)];
  const maxBlind = Math.floor(m.PLANNING_MAX_BLIND_WIN_RATE * runs);
  const screen = m.shippedWins(level, m.attentiveAct, m.isAttentiveBlocked, SCREEN_RUNS);
  if (screen === SCREEN_RUNS && max < runs) return { fail: 'rule of thumb', near: runs };
  if (screen === 0 && min > 0) return { fail: 'rule of thumb', near: 0 };
  const attentive = m.shippedWins(level, m.attentiveAct, m.isAttentiveBlocked, runs);
  if (attentive < min || attentive > max) return { fail: 'rule of thumb', near: attentive };
  for (let avoid = 0; avoid < m.lanesFor(level).length; avoid++) {
    const wins = m.shippedWins(level, m.laneAct(avoid), m.isStuck, runs, (w) => w > maxBlind);
    if (wins > maxBlind) return { fail: 'color-blind' };
  }
  const line = m.searchSolution(level, undefined, SEARCH_NODES, 'eager');
  if (!line.won || !m.solveLevel(level, SEARCH_NODES).won) return { fail: 'solver' };
  const seconds = line.ticks / m.TICK_HZ;
  if (seconds > m.durationLimitSeconds(level.id)) return { fail: 'duration' };
  const block = m.evaluateBlockade(level);
  const needed = m.PUZZLE_MIN_BLOCK_RATE;
  if (block.greedyBlocked / block.greedyRuns < needed || block.randomBlocked / block.randomRuns < needed) return { fail: 'blockade' };
  return { wins: attentive, seconds, distance: Math.abs(attentive - aim) };
}

/** `tests/shields.test.ts` also plays level 36 with extra mechanics. */
const EXTRA_MECHANICS = { 36: { twoStage: true, shields: true } };

/** The bot tests want a win without discards and three stars, and a win with discards. */
function botWins(m, level) {
  const extra = EXTRA_MECHANICS[level.id];
  if (extra && !m.playLevel({ ...level, mechanics: { ...level.mechanics, ...extra } }, { allowDiscard: false }).won) return false;
  const strict = m.playLevel(level, { allowDiscard: false });
  return strict.won && strict.discards === 0 && strict.stars === 3 && m.playLevel(level, { allowDiscard: true }).won;
}

/** Small changes of one parameter: with the same seed they move only a few cannons. */
function neighbours(spec, places) {
  const at = REACHES.indexOf(spec.reach);
  return [
    { ...spec, share: Math.round(spec.share * 20 - 1) / 20 },
    { ...spec, share: Math.round(spec.share * 20 + 1) / 20 },
    { ...spec, reach: REACHES[at - 1] },
    { ...spec, reach: REACHES[at + 1] },
    { ...spec, open: spec.open - 1 },
    { ...spec, open: spec.open + 1 },
  ].filter((n) => n.share > 0 && n.share <= 1 && n.reach !== undefined && n.open >= 0 && n.open <= places);
}

function searchLevel(m, id, budget, keep) {
  const base = m.getLevel(id);
  const window = m.curveWindow(id);
  const aim = aimFor(id, m.curveGoal(id));
  const places = m.openingPlaces({
    columns: m.lanesFor(base).length,
    hiddenBackRow: base.mechanics?.hiddenBackRow === true,
  }).length;
  const rng = new m.Rng((id * 7919) >>> 0);
  const fails = {};
  let best = null;
  let polish = POLISH;
  /** Decks that only miss the window, to fall back on. */
  const near = [];
  /** Neighbours of decks on which the tap timing decides: there the rate can be tuned. */
  const close = [];
  const seen = new Set();
  const random = (k) => ({
    seed: id * 1000 + k,
    share: rng.int(1, 20) / 20,
    reach: REACHES[rng.int(0, REACHES.length - 1)],
    open: rng.int(0, places),
  });
  for (let k = keep && base.planningDeck ? -1 : 0; k < budget; k++) {
    const spec = k < 0 ? base.planningDeck : (close.shift() ?? random(k));
    const key = `${spec.seed} ${spec.share} ${spec.reach} ${spec.open}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const level = { ...base, planningDeck: spec };
    const result = measure(m, level, window, aim);
    if (result.fail) {
      fails[result.fail] = (fails[result.fail] ?? 0) + 1;
      if (result.near !== undefined) near.push({ spec, off: offWindow(result.near / m.HUMAN_EVAL_RUNS, window), k });
      if (result.near > 0 && result.near < m.HUMAN_EVAL_RUNS) close.push(...neighbours(spec, places));
    } else if (!best || result.distance < best.distance) {
      if (botWins(m, level)) best = { ...result, spec, tried: k + 1 };
      else fails.bot = (fails.bot ?? 0) + 1;
    }
    if (best && (best.distance <= 1 || --polish <= 0 || k < 0)) break;
  }
  // No deck meets the goal: the closest one that keeps every other limit, reported as a deviation.
  if (!best) {
    near.sort((a, b) => a.off - b.off || a.k - b.k);
    for (const { spec, k } of near.slice(0, FALLBACKS)) {
      const level = { ...base, planningDeck: spec };
      const result = measure(m, level, [0, 1], aim);
      if (!result.fail && botWins(m, level)) {
        best = { ...result, spec, tried: k + 1, off: true };
        break;
      }
    }
  }
  return { id, aim, best, fails };
}

function write(decks) {
  const lines = Object.keys(decks)
    .map(Number)
    .sort((a, b) => a - b)
    .map((id) => {
      const { seed, share, reach, open } = decks[id];
      return `  ${id}: { seed: ${seed}, share: ${share}, reach: ${reach}, open: ${open} },`;
    });
  writeFileSync(
    OUTPUT,
    `/**
 * Planning deck of every puzzle level (src/core/planning-deck.ts). Written by
 * \`node scripts/planning-search.mjs\`; the levels ${FIXED.slice(0, -1).join(', ')} and ${FIXED.at(-1)} are hand-checked and stay.
 */
import type { PlanningDeckSpec } from '../core/types';

export const PLANNING_DECKS: Readonly<Record<number, PlanningDeckSpec>> = {
${lines.join('\n')}
};
`,
  );
}

function option(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i < 0 ? fallback : process.argv[i + 1];
}

if (process.send) {
  const m = await load();
  process.on('message', async (job) => {
    if (!job) {
      await m.vite.close();
      process.exit(0);
    }
    process.send(searchLevel(m, job.id, job.budget, job.keep || FOUND_WIDER.includes(job.id)));
  });
  process.send({ ready: true });
} else {
  const m = await load();
  const only = option('only', null)?.split(',').map(Number);
  const jobs = Math.min(MAX_JOBS, Number(option('jobs', MAX_JOBS)));
  const budget = Number(option('budget', 250));
  const keep = process.argv.includes('--keep');
  const puzzles = m.LEVEL_SPECS.filter((s) => s.kind === 'puzzle' && !FIXED.includes(s.id)).map((s) => s.id);
  const decks = {};
  for (const s of m.LEVEL_SPECS) if (s.planningDeck) decks[s.id] = s.planningDeck;
  const resume = process.argv.includes('--resume');
  const queue = puzzles.filter((id) => (!only || only.includes(id)) && !(resume && decks[id]));
  await m.vite.close();

  const total = queue.length;
  let done = 0;
  const missing = [];
  const deviations = [];
  await Promise.all(
    Array.from({ length: Math.min(jobs, total) }, () => {
      const worker = fork(fileURLToPath(import.meta.url));
      const next = () => {
        const id = queue.shift();
        worker.send(id === undefined ? null : { id, budget, keep });
      };
      worker.on('message', (result) => {
        if (!result.ready) {
          done++;
          const { id, aim, best, fails } = result;
          if (best) {
            decks[id] = best.spec;
            write(decks);
            if (best.off) deviations.push(id);
            const note = best.off ? ' DEVIATION' : '';
            console.log(`${done}/${total} L${id}: ${best.wins}/20 (aim ${aim}), ${best.seconds.toFixed(0)} s, ${best.tried} tried${note}`);
          } else {
            missing.push(id);
            console.log(`${done}/${total} L${id}: NO DECK (aim ${aim}), rejected ${JSON.stringify(fails)}`);
          }
        }
        next();
      });
      return new Promise((resolve, reject) => {
        worker.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`worker exited with ${code}`))));
      });
    }),
  );
  const byId = (a, b) => a - b;
  if (deviations.length > 0) console.log(`Outside the window of the curve: ${deviations.sort(byId).join(', ')}`);
  if (missing.length > 0) {
    console.log(`No deck found for: ${missing.sort(byId).join(', ')}`);
    process.exitCode = 1;
  }
}
