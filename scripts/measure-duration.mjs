// Misst die Dauer der aufmerksamen Strategie je Level (Simulationszeit). Usage: node scripts/measure-duration.mjs [ids]
import { createServer } from 'vite';
const ids = process.argv[2] ? new Set(process.argv[2].split(',').map(Number)) : null;
const vite = await createServer({ server: { middlewareMode: true }, appType: 'custom', logLevel: 'error' });
try {
  const { playWithStrategy, attentiveAct, isAttentiveBlocked } = await vite.ssrLoadModule('/src/core/eval.ts');
  const { getLevel, LEVEL_SPECS } = await vite.ssrLoadModule('/src/levels/index.ts');
  const out = [];
  for (const spec of LEVEL_SPECS) {
    if (ids && !ids.has(spec.id)) continue;
    const level = getLevel(spec.id);
    let r;
    for (let k = 0; k < 4; k++) {
      r = playWithStrategy({ ...level, seed: (level.seed + k) >>> 0 }, attentiveAct, undefined, isAttentiveBlocked);
      if (r.won) break;
    }
    out.push({ id: spec.id, cubes: level.voxels.length, won: r.won, s: r.ticks / 60, endspurtS: r.endspurtTick < 0 ? 0 : (r.ticks - r.endspurtTick) / 60 });
  }
  console.log(JSON.stringify(out));
} finally { await vite.close(); }
