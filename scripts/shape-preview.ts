// Browser entry for scripts/shape-preview.mjs: renders one generated shape with the game's GameView.
// URL: ?shape=coral&x=21&y=22&z=21&seed=100&pattern=motif&colors=6&angle=0.6
import { createGame } from '../src/core/game';
import { generateLevel, type PatternKind, type ShapeKind } from '../src/levels/generator';
import { GameView } from '../src/render/view';

const params = new URLSearchParams(location.search);
const num = (key: string, fallback: number) => Number(params.get(key) ?? fallback);
const shape = (params.get('shape') ?? 'cube') as ShapeKind;
const size = { x: num('x', 21), y: num('y', 21), z: num('z', 21) };
const level = generateLevel({
  id: num('id', 1),
  name: shape,
  kind: 'fun',
  shape,
  pattern: (params.get('pattern') ?? 'motif') as PatternKind,
  size,
  colors: num('colors', 6),
  seed: num('seed', 100),
});
const state = createGame(level);
state.dragAngle = num('angle', 0.6);
const canvas = document.getElementById('c') as HTMLCanvasElement;
const view = new GameView(canvas);
view.setState(state);
view.resize(innerWidth, innerHeight);
view.render(0, 0, []);
const label = document.getElementById('label')!;
label.textContent = `${shape} ${size.x}x${size.y}x${size.z}, ${level.voxels.length} Würfel, Seed ${level.seed}`;
document.body.dataset.ready = '1';
