import * as THREE from 'three';
import type { GameState } from '../core/game';
import type { ColorId } from '../core/types';
import { LOCK_GLYPHS } from './lock-glyphs';
import { MARK_IDS } from './mark-fx';

/** Minimum projected cube edge (CSS px) at which cube face symbols are shown. */
export const CUBE_SYMBOL_MIN_PX = 14;

/** Atlas grid for the 6 color glyphs (same layout as LOCK_ATLAS: 3 columns x 2 rows). */
export const CUBE_SYMBOL_ATLAS = { cols: 3, rows: 2 } as const;

/** Per-instance geometry attribute carrying the glyph index (0..5) or CUBE_SYMBOL_NONE (-1). */
export const CUBE_SYMBOL_ATTR = 'aSymbol';

/** Sentinel stored in `aSymbol` when a cube must not show a color symbol. */
export const CUBE_SYMBOL_NONE = -1;

/**
 * Glyph index (0..5) for a surface cube, or CUBE_SYMBOL_NONE (-1) if the cube should not show a
 * color symbol (sandstorm, lock stone, ice shell, two-stage core, or any cell marker takes priority).
 */
export function cubeSymbolForCell(state: GameState, cell: number, color: ColorId): number {
  if (state.sandstormActive) return CUBE_SYMBOL_NONE;
  if (state.lockStones.has(cell) || state.iceCells.has(cell) || state.innerColors.has(cell)) {
    return CUBE_SYMBOL_NONE;
  }
  for (const id of MARK_IDS) {
    if (state.marks[id].has(cell)) return CUBE_SYMBOL_NONE;
  }
  return color;
}

/** Projected edge length (CSS px) of a cube at the shape centre. */
export function cubeScreenPx(camera: THREE.PerspectiveCamera, heightCssPx: number, cubeEdge: number): number {
  const d = camera.position.length();
  if (d <= 0 || heightCssPx <= 0) return 0;
  const projY = camera.projectionMatrix.elements[5]!;
  return (cubeEdge * projY * (heightCssPx / 2)) / d;
}

/** Attaches the per-instance `aSymbol` buffer attribute (initialized to CUBE_SYMBOL_NONE) to a cube geometry. */
export function attachCubeSymbolAttribute(
  geometry: THREE.BufferGeometry,
  capacity: number,
): THREE.InstancedBufferAttribute {
  const arr = new Float32Array(Math.max(1, capacity)).fill(CUBE_SYMBOL_NONE);
  const attr = new THREE.InstancedBufferAttribute(arr, 1);
  geometry.setAttribute(CUBE_SYMBOL_ATTR, attr);
  return attr;
}

/**
 * 3x2 canvas atlas of the 6 glyphs from LOCK_GLYPHS (single source of truth).
 * Subtle light fill with a soft dark rim so every glyph reads on both bright and dark world palettes.
 */
export function cubeSymbolAtlasTexture(): THREE.Texture {
  const cell = 128;
  const canvas = document.createElement('canvas');
  canvas.width = cell * CUBE_SYMBOL_ATLAS.cols;
  canvas.height = cell * CUBE_SYMBOL_ATLAS.rows;
  const g = canvas.getContext('2d');
  if (g) {
    const glyphSpan = cell * 0.52;
    const scale = glyphSpan / 24;
    const offset = (cell - glyphSpan) / 2;
    for (let k = 0; k < LOCK_GLYPHS.length; k++) {
      g.save();
      g.translate((k % CUBE_SYMBOL_ATLAS.cols) * cell + offset, Math.floor(k / CUBE_SYMBOL_ATLAS.cols) * cell + offset);
      g.scale(scale, scale);
      const path = new Path2D(LOCK_GLYPHS[k]!.path);
      g.lineJoin = 'round';
      g.lineWidth = 2.6;
      g.strokeStyle = 'rgba(20, 16, 36, 0.36)';
      g.stroke(path);
      g.fillStyle = 'rgba(255, 255, 255, 0.44)';
      g.fill(path);
      g.restore();
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.generateMipmaps = false;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.anisotropy = 4;
  return tex;
}

export interface CubeSymbolMaterial {
  readonly material: THREE.MeshStandardMaterial;
  setVisible(visible: boolean): void;
  dispose(): void;
}

/**
 * Standard cube material extended via `onBeforeCompile` to draw per-instance color glyphs from a
 * single 3x2 atlas in the existing cube draw call (zero extra draw calls or triangles).
 */
export function createCubeSymbolMaterial(): CubeSymbolMaterial {
  const map = cubeSymbolAtlasTexture();
  const uSymVisible = { value: 1 };
  const material = new THREE.MeshStandardMaterial({ roughness: 0.42, metalness: 0.02 });
  material.customProgramCacheKey = () => 'cube-symbols-v1';
  const cols = CUBE_SYMBOL_ATLAS.cols.toFixed(1);
  const rows = CUBE_SYMBOL_ATLAS.rows.toFixed(1);
  const maxRow = (CUBE_SYMBOL_ATLAS.rows - 1).toFixed(1);
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uSymMap = { value: map };
    shader.uniforms.uSymVisible = uSymVisible;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
attribute float ${CUBE_SYMBOL_ATTR};
varying vec2 vSymUv;
varying float vSymbol;`,
      )
      .replace(
        '#include <uv_vertex>',
        `#include <uv_vertex>
vSymUv = uv;
vSymbol = ${CUBE_SYMBOL_ATTR};`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
uniform sampler2D uSymMap;
uniform float uSymVisible;
varying vec2 vSymUv;
varying float vSymbol;`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
if (uSymVisible > 0.5 && vSymbol >= 0.0) {
  float symIdx = floor(vSymbol + 0.5);
  float symCol = mod(symIdx, ${cols});
  float symRow = ${maxRow} - floor(symIdx / ${cols});
  vec2 symUv = (vec2(symCol, symRow) + clamp(vSymUv, 0.01, 0.99)) / vec2(${cols}, ${rows});
  vec4 symTex = texture2D(uSymMap, symUv);
  diffuseColor.rgb = mix(diffuseColor.rgb, symTex.rgb, symTex.a);
}`,
      );
  };
  return {
    material,
    setVisible(visible: boolean) {
      uSymVisible.value = visible ? 1 : 0;
    },
    dispose() {
      map.dispose();
      material.dispose();
    },
  };
}
