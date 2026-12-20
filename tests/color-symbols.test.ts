import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { CAMERA_ELEVATION, cameraDistance } from '../src/core/camera';
import { createGame } from '../src/core/game';
import { PALETTE } from '../src/core/palette';
import type { ColorId, Level } from '../src/core/types';
import { getLevel } from '../src/levels';
import { CubeInstances } from '../src/render/cube-instances';
import {
  attachCubeSymbolAttribute,
  CUBE_SYMBOL_ATLAS,
  CUBE_SYMBOL_MIN_PX,
  CUBE_SYMBOL_NONE,
  cubeScreenPx,
  cubeSymbolForCell,
} from '../src/render/cube-symbols';
import { cameraFrame } from '../src/render/framing';
import { LOCK_GLYPHS, lockGlyph, lockGlyphSvg } from '../src/render/lock-glyphs';
import { MARK_IDS } from '../src/render/mark-fx';
import { LOCK_ATLAS } from '../src/render/stage-fx';
import { CUBE_EDGE } from '../src/render/view';

function makeLevel(voxels: Level['voxels'], size = { x: 4, y: 1, z: 1 }): Level {
  return { format: 1, id: 1, name: 'SymbolTest', size, voxels, seed: 7, kind: 'fun' };
}

describe('color symbols: single glyph source shared with lock stones', () => {
  it('gives every palette color its own distinct glyph identical to LOCK_GLYPHS', () => {
    expect(LOCK_GLYPHS.length).toBe(PALETTE.length);
    const names = new Set<string>();
    const paths = new Set<string>();
    for (let c = 0; c < PALETTE.length; c++) {
      const g = lockGlyph(c);
      expect(g).toBe(LOCK_GLYPHS[c]);
      names.add(g.name);
      paths.add(g.path);
      expect(lockGlyphSvg(c, 'cannon-glyph')).toContain(g.path);
    }
    expect(names.size).toBe(PALETTE.length);
    expect(paths.size).toBe(PALETTE.length);
    expect(CUBE_SYMBOL_ATLAS).toEqual(LOCK_ATLAS);
  });
});

describe('cubeSymbolForCell: marker priority & sandstorm', () => {
  it('returns color for plain cubes and CUBE_SYMBOL_NONE when any marker, overlay, or sandstorm is active', () => {
    const level = makeLevel([
      { x: 0, y: 0, z: 0, color: 0 },
      { x: 1, y: 0, z: 0, color: 1 },
      { x: 2, y: 0, z: 0, color: 2 },
      { x: 3, y: 0, z: 0, color: 3 },
    ]);
    const state = createGame(level);
    const c0 = state.grid.index(0, 0, 0);
    const c1 = state.grid.index(1, 0, 0);
    const c2 = state.grid.index(2, 0, 0);
    const c3 = state.grid.index(3, 0, 0);

    expect(cubeSymbolForCell(state, c0, 0)).toBe(0);

    // Every cell mark suppresses the color symbol.
    for (const mark of MARK_IDS) {
      state.marks[mark].add(c0);
      expect(cubeSymbolForCell(state, c0, 0), `mark ${mark}`).toBe(CUBE_SYMBOL_NONE);
      state.marks[mark].delete(c0);
    }
    expect(cubeSymbolForCell(state, c0, 0)).toBe(0);

    // Stage overlays suppress the color symbol.
    state.iceCells.add(c1);
    expect(cubeSymbolForCell(state, c1, 1)).toBe(CUBE_SYMBOL_NONE);
    state.innerColors.set(c2, 4 as ColorId);
    expect(cubeSymbolForCell(state, c2, 2)).toBe(CUBE_SYMBOL_NONE);
    state.lockStones.set(c3, 0 as ColorId);
    expect(cubeSymbolForCell(state, c3, 3)).toBe(CUBE_SYMBOL_NONE);

    // Sandstorm suppresses all cube symbols.
    state.sandstormActive = true;
    expect(cubeSymbolForCell(state, c0, 0)).toBe(CUBE_SYMBOL_NONE);
  });
});

describe('CubeInstances aSymbol attribute synchronization (1 draw call)', () => {
  it('writes aSymbol per instance, keeps it synced on swap-remove and ice/two-stage recolor', () => {
    const level = makeLevel([
      { x: 0, y: 0, z: 0, color: 0 },
      { x: 1, y: 0, z: 0, color: 2 },
      { x: 2, y: 0, z: 0, color: 4 },
    ]);
    const state = createGame(level);
    const c1 = state.grid.index(1, 0, 0);
    state.iceCells.add(c1);

    const geo = new THREE.BoxGeometry(CUBE_EDGE, CUBE_EDGE, CUBE_EDGE);
    const symAttr = attachCubeSymbolAttribute(geo, 4);
    const mat = new THREE.MeshBasicMaterial();
    const cubes = new THREE.InstancedMesh(geo, mat, 4);
    const inst = new CubeInstances(state, cubes, null);
    inst.update();

    const slotSymbols = (): Map<number, number> => {
      const m = new THREE.Matrix4();
      const p = new THREE.Vector3();
      const map = new Map<number, number>();
      for (let i = 0; i < cubes.count; i++) {
        cubes.getMatrixAt(i, m);
        p.setFromMatrixPosition(m);
        map.set(Math.floor(p.x), symAttr.getX(i));
      }
      return map;
    };

    expect(slotSymbols()).toEqual(
      new Map([
        [0, 0],
        [1, CUBE_SYMBOL_NONE],
        [2, 4],
      ]),
    );
    expect(inst.symbolCount()).toBe(2);

    // Breaking ice on cell 1 restores its color symbol on recolor.
    state.iceCells.delete(c1);
    inst.recolor([{ x: 1, y: 0, z: 0 }]);
    inst.update();
    expect(slotSymbols().get(1)).toBe(2);
    expect(inst.symbolCount()).toBe(3);

    // Removing cell 0 swap-removes the last instance (cell 2) into slot 0 and keeps its symbol intact.
    state.grid.remove(0, 0, 0);
    inst.removed([{ x: 0, y: 0, z: 0 }]);
    inst.update();
    expect(slotSymbols()).toEqual(
      new Map([
        [1, 2],
        [2, 4],
      ]),
    );
    expect(inst.symbolCount()).toBe(2);

    geo.dispose();
    mat.dispose();
  });
});

describe('cubeScreenPx threshold', () => {
  function phoneCubePx(levelId: number, width = 412, height = 915): number {
    const level = getLevel(levelId)!;
    const { size } = level;
    const d = cameraDistance(size);
    const r = 0.5 * Math.hypot(size.x, size.y, size.z);
    const frame = cameraFrame(r, d, width, height);
    const cam = new THREE.PerspectiveCamera(frame.fov, width / height, 0.1, 500);
    cam.position.set(0, d * Math.sin(CAMERA_ELEVATION), d * Math.cos(CAMERA_ELEVATION));
    cam.lookAt(0, 0, 0);
    cam.updateProjectionMatrix();
    return cubeScreenPx(cam, height, CUBE_EDGE);
  }

  it('shows symbols on Level 1 (>= CUBE_SYMBOL_MIN_PX) and hides them on Level 89 (< CUBE_SYMBOL_MIN_PX)', () => {
    expect(phoneCubePx(1)).toBeGreaterThanOrEqual(CUBE_SYMBOL_MIN_PX);
    expect(phoneCubePx(89)).toBeLessThan(CUBE_SYMBOL_MIN_PX);
  });
});
