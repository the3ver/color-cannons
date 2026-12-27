import { LOCK_GLYPHS } from './lock-glyphs';
import * as THREE from 'three';
import { BALANCE } from '../core/balance';
import type { SpecialIconId } from '../levels/special';
import { MarkerBase } from './marker-base';
import { netSvg } from './net-icon';
import { rocketSvg } from './rocket-icon';

/** Look of the R1 two-stage cube: glass shell in color A around a visibly smaller core in color B. */
export const TWO_STAGE_LOOK = {
  /** Core half-width as a share of the face (0.5 = core covers 50 % of each face edge). */
  coreHalf: 0.27,
  /** Dark outline ring width around the core; makes the core readable by contrast, not only by hue. */
  outline: 0.06,
  /** Opacity of the glass over the cube face (cube color A shines through). */
  glassAlpha: 0.14,
  /** Extra opacity and brightness at grazing angles. */
  rimAlpha: 0.4,
  rimPower: 2.0,
  /** Strength of the sliding glint on the glass. */
  glint: 0.35,
  /** Shell edge length; a hair above the cube so it never z-fights. */
  size: 1.02,
} as const;

const TWO_STAGE_VERT = /* glsl */ `
varying vec2 vUv;
varying vec3 vN;
varying vec3 vV;
varying vec3 vObj;
varying vec3 vCore;
void main() {
  vUv = uv;
  vCore = instanceColor;
  mat4 mv = modelViewMatrix * instanceMatrix;
  vec4 vp = mv * vec4(position, 1.0);
  vN = normalize(mat3(mv) * normal);
  vV = -vp.xyz;
  vObj = (instanceMatrix * vec4(position, 1.0)).xyz;
  gl_Position = projectionMatrix * vp;
}`;

const TWO_STAGE_FRAG = /* glsl */ `
uniform float coreHalf;
uniform float outline;
uniform float glassAlpha;
uniform float rimAlpha;
uniform float rimPower;
uniform float glint;
uniform float time;
varying vec2 vUv;
varying vec3 vN;
varying vec3 vV;
varying vec3 vObj;
varying vec3 vCore;
void main() {
  vec2 q = abs(vUv - 0.5);
  float d = max(q.x, q.y);
  float fres = pow(1.0 - abs(dot(normalize(vN), normalize(vV))), rimPower);
  float band = fract((vObj.x + vObj.y * 0.7 + vObj.z * 0.4) * 0.22 - time * 0.35);
  float g = smoothstep(0.0, 0.04, band) * (1.0 - smoothstep(0.04, 0.12, band)) * glint;
  vec3 col;
  float a;
  if (d < coreHalf) {
    // Core B: brighter in the middle, shaded to the edge so it reads as a solid block.
    float k = 1.0 - smoothstep(0.0, coreHalf, d) * 0.35;
    col = vCore * k;
    a = 1.0;
  } else if (d < coreHalf + outline) {
    col = vec3(0.07, 0.08, 0.1);
    a = 0.95;
  } else {
    // Glass in front of color A: faint white veil, bright bevel at the face edge, Fresnel rim.
    float edge = smoothstep(0.42, 0.5, d);
    col = vec3(0.92, 0.97, 1.0) + vec3(g);
    a = clamp(glassAlpha + edge * 0.45 + rimAlpha * fres + g * 0.5, 0.0, 0.9);
  }
  gl_FragColor = vec4(col, a);
  #include <colorspace_fragment>
}`;

/** Instanced glass shells with a smaller colored core over R1 two-stage surface cubes. One draw call. */
export class TwoStageOverlay {
  readonly geometry = new THREE.BoxGeometry(TWO_STAGE_LOOK.size, TWO_STAGE_LOOK.size, TWO_STAGE_LOOK.size);
  readonly material = new THREE.ShaderMaterial({
    uniforms: {
      coreHalf: { value: TWO_STAGE_LOOK.coreHalf },
      outline: { value: TWO_STAGE_LOOK.outline },
      glassAlpha: { value: TWO_STAGE_LOOK.glassAlpha },
      rimAlpha: { value: TWO_STAGE_LOOK.rimAlpha },
      rimPower: { value: TWO_STAGE_LOOK.rimPower },
      glint: { value: TWO_STAGE_LOOK.glint },
      time: { value: 0 },
    },
    vertexShader: TWO_STAGE_VERT,
    fragmentShader: TWO_STAGE_FRAG,
    transparent: true,
    depthWrite: false,
  });

  create(capacity: number): THREE.InstancedMesh {
    const mesh = new THREE.InstancedMesh(this.geometry, this.material, Math.max(1, capacity));
    mesh.count = 0;
    mesh.renderOrder = 2;
    return mesh;
  }

  /** Glint clock in simulation seconds: stands still while the game is paused. */
  setTime(seconds: number): void {
    this.material.uniforms.time!.value = seconds;
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
  }
}

/** Look of the Frost-Panzer ice shell (shared by the shader and the tests). */
export const ICE_SHELL = {
  /** Base opacity over the cube face; the cube color shines through (target pick stays readable). */
  baseAlpha: 0.3,
  /** Extra opacity and brightness at grazing view angles (Fresnel rim). */
  rimAlpha: 0.45,
  rimPower: 2.2,
  /** Strength of the moving glint stripe. */
  glint: 0.55,
  /** Frost color (bluish white). */
  color: 0xcdeeff,
  /** Shell edge length; a hair above the cube so it never z-fights. */
  size: 1.02,
} as const;

/**
 * Ice shell face texture: milky frost with a bright bevelled border, facet lines and sparkles. The
 * border and facets are light shapes, so ice differs from plain cubes by form and gloss, not only hue.
 */
export function iceOverlayTexture(): THREE.Texture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const g = canvas.getContext('2d');
  if (g) {
    // Frost: lighter towards the edges, nearly clear in the middle.
    const grad = g.createRadialGradient(size / 2, size / 2, size * 0.18, size / 2, size / 2, size * 0.75);
    grad.addColorStop(0, 'rgba(210, 240, 255, 0.10)');
    grad.addColorStop(1, 'rgba(235, 250, 255, 0.55)');
    g.fillStyle = grad;
    g.fillRect(0, 0, size, size);

    // Crystal facets: two corner triangles and a diagonal.
    g.fillStyle = 'rgba(255, 255, 255, 0.30)';
    g.beginPath();
    g.moveTo(0, 0);
    g.lineTo(size * 0.5, 0);
    g.lineTo(0, size * 0.5);
    g.closePath();
    g.fill();
    g.fillStyle = 'rgba(120, 200, 255, 0.22)';
    g.beginPath();
    g.moveTo(size, size);
    g.lineTo(size * 0.45, size);
    g.lineTo(size, size * 0.45);
    g.closePath();
    g.fill();
    g.strokeStyle = 'rgba(255, 255, 255, 0.75)';
    g.lineWidth = size * 0.05;
    g.beginPath();
    g.moveTo(size * 0.2, size * 0.62);
    g.lineTo(size * 0.62, size * 0.2);
    g.stroke();

    // Thick bright border with a cyan inner line (bevel).
    const bw = size * 0.14;
    g.strokeStyle = 'rgba(245, 253, 255, 0.97)';
    g.lineWidth = bw;
    g.strokeRect(bw / 2, bw / 2, size - bw, size - bw);
    g.strokeStyle = 'rgba(80, 190, 255, 0.9)';
    g.lineWidth = size * 0.04;
    g.strokeRect(bw, bw, size - bw * 2, size - bw * 2);

    // Sparkles.
    g.fillStyle = '#ffffff';
    for (const [x, y, r] of [
      [0.7, 0.3, 0.05],
      [0.3, 0.72, 0.035],
      [0.55, 0.55, 0.03],
    ] as const) {
      g.beginPath();
      g.arc(size * x, size * y, size * r, 0, Math.PI * 2);
      g.fill();
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

const ICE_VERT = /* glsl */ `
varying vec2 vUv;
varying vec3 vN;
varying vec3 vV;
varying vec3 vObj;
void main() {
  vUv = uv;
  mat4 mv = modelViewMatrix * instanceMatrix;
  vec4 vp = mv * vec4(position, 1.0);
  vN = normalize(mat3(mv) * normal);
  vV = -vp.xyz;
  vObj = (instanceMatrix * vec4(position, 1.0)).xyz;
  gl_Position = projectionMatrix * vp;
}`;

const ICE_FRAG = /* glsl */ `
uniform sampler2D map;
uniform vec3 frost;
uniform float baseAlpha;
uniform float rimAlpha;
uniform float rimPower;
uniform float glint;
uniform float time;
varying vec2 vUv;
varying vec3 vN;
varying vec3 vV;
varying vec3 vObj;
void main() {
  vec4 t = texture2D(map, vUv);
  float fres = pow(1.0 - abs(dot(normalize(vN), normalize(vV))), rimPower);
  // Glint stripe that slides diagonally over the whole shape.
  float band = fract((vObj.x + vObj.y * 0.7 + vObj.z * 0.4) * 0.22 - time * 0.35);
  float g = smoothstep(0.0, 0.04, band) * (1.0 - smoothstep(0.04, 0.12, band)) * glint;
  vec3 col = mix(frost, t.rgb, t.a) + vec3(g) + fres * 0.35;
  float a = clamp(max(baseAlpha, t.a) + rimAlpha * fres + g * 0.6, 0.0, 0.95);
  gl_FragColor = vec4(col, a);
  #include <colorspace_fragment>
}`;

/** Instanced glossy ice shells wrapping iced surface cubes (Frost-Panzer). One draw call. */
export class IceOverlay {
  readonly geometry = new THREE.BoxGeometry(ICE_SHELL.size, ICE_SHELL.size, ICE_SHELL.size);
  readonly material = new THREE.ShaderMaterial({
    uniforms: {
      map: { value: iceOverlayTexture() },
      frost: { value: new THREE.Color(ICE_SHELL.color) },
      baseAlpha: { value: ICE_SHELL.baseAlpha },
      rimAlpha: { value: ICE_SHELL.rimAlpha },
      rimPower: { value: ICE_SHELL.rimPower },
      glint: { value: ICE_SHELL.glint },
      time: { value: 0 },
    },
    vertexShader: ICE_VERT,
    fragmentShader: ICE_FRAG,
    transparent: true,
    depthWrite: false,
  });

  create(capacity: number): THREE.InstancedMesh {
    const mesh = new THREE.InstancedMesh(this.geometry, this.material, Math.max(1, capacity));
    mesh.count = 0;
    mesh.renderOrder = 2;
    // Drive the glint from the clock right before each draw.
    mesh.onBeforeRender = () => {
      this.material.uniforms.time!.value = performance.now() / 1000;
    };
    return mesh;
  }

  dispose(): void {
    this.geometry.dispose();
    (this.material.uniforms.map!.value as THREE.Texture).dispose();
    this.material.dispose();
  }
}

/** Look of the R2 lock stone body (shared by the texture and the tests). */
export const LOCK_STONE_LOOK = {
  /** Box edge: clearly larger than the rounded cube (1), so the stone overhangs its neighbours and its dark mass shows around the padlock. */
  size: 1.16,
  base: '#34373e',
  light: '#a9aeb8',
  dark: '#0d0e11',
} as const;

/**
 * Face texture of an R2 lock stone: dark block with a black outline, a bright bevel and cracks with a
 * light rim. Reads as "stone" by form and contrast, without any hue; the key color lives on the padlock.
 */
export function lockStoneBodyTexture(): THREE.Texture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const g = canvas.getContext('2d');
  if (g) {
    const { base, light, dark } = LOCK_STONE_LOOK;
    g.fillStyle = base;
    g.fillRect(0, 0, size, size);
    // Speckles (fixed pattern, no randomness).
    for (let i = 0; i < 70; i++) {
      const x = (i * 53) % size;
      const y = (i * 97 + i * i * 7) % size;
      g.fillStyle = i % 2 ? 'rgba(255,255,255,0.10)' : 'rgba(0,0,0,0.22)';
      g.fillRect(x, y, 3 + (i % 3), 2 + (i % 2));
    }
    // Hard bevel: light top/left, dark bottom/right.
    const b = size * 0.12;
    g.fillStyle = light;
    g.beginPath();
    g.moveTo(0, 0);
    g.lineTo(size, 0);
    g.lineTo(size - b, b);
    g.lineTo(b, b);
    g.lineTo(b, size - b);
    g.lineTo(0, size);
    g.closePath();
    g.fill();
    g.fillStyle = dark;
    g.beginPath();
    g.moveTo(size, size);
    g.lineTo(0, size);
    g.lineTo(b, size - b);
    g.lineTo(size - b, size - b);
    g.lineTo(size - b, b);
    g.lineTo(size, 0);
    g.closePath();
    g.fill();
    // Cracks: dark zig-zag lines with a bright rim on both sides.
    const cracks: number[][][] = [
      [
        [22, 20],
        [40, 44],
        [34, 64],
        [58, 84],
        [52, 108],
      ],
      [
        [104, 24],
        [86, 46],
        [92, 66],
        [72, 78],
      ],
      [
        [36, 64],
        [18, 76],
        [16, 96],
      ],
      [
        [92, 66],
        [108, 88],
        [102, 106],
      ],
    ];
    g.lineCap = 'round';
    g.lineJoin = 'round';
    for (const [w, col] of [
      [9, 'rgba(235,238,245,0.75)'],
      [4.5, dark],
    ] as const) {
      g.lineWidth = w;
      g.strokeStyle = col;
      for (const c of cracks) {
        g.beginPath();
        c.forEach(([x, y], i) => {
          if (i) g.lineTo(x!, y!);
          else g.moveTo(x!, y!);
        });
        g.stroke();
      }
    }
    // Black outline around every face.
    g.strokeStyle = '#000';
    g.lineWidth = size * 0.07;
    g.strokeRect(0, 0, size, size);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/** Instanced dark cracked stone bodies over R2 lock stone surface cubes. One draw call. */
export class LockStoneOverlay {
  readonly geometry = new THREE.BoxGeometry(LOCK_STONE_LOOK.size, LOCK_STONE_LOOK.size, LOCK_STONE_LOOK.size);
  readonly material = new THREE.MeshBasicMaterial({ map: lockStoneBodyTexture() });

  create(capacity: number): THREE.InstancedMesh {
    const mesh = new THREE.InstancedMesh(this.geometry, this.material, Math.max(1, capacity));
    mesh.count = 0;
    mesh.raycast = () => {}; // pickCube only targets the cube mesh
    return mesh;
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.map?.dispose();
    this.material.dispose();
  }
}

/** Atlas grid of the padlock symbols: one cell per key colour (ColorId = cell index). */
export const LOCK_ATLAS = { cols: 3, rows: 2 } as const;

/**
 * Padlock atlas: per key colour a padlock with a dark shackle, a white body (tinted by the
 * per-instance key color) with a dark outline, and that key colour's glyph on the body.
 */
export function lockSymbolTexture(): THREE.Texture {
  const cell = 128;
  const canvas = document.createElement('canvas');
  canvas.width = cell * LOCK_ATLAS.cols;
  canvas.height = cell * LOCK_ATLAS.rows;
  const g = canvas.getContext('2d');
  if (g) {
    for (let k = 0; k < LOCK_GLYPHS.length; k++) {
      g.save();
      g.translate((k % LOCK_ATLAS.cols) * cell, Math.floor(k / LOCK_ATLAS.cols) * cell);
      const cx = cell / 2;
      // Shackle: dark outer stroke with a white core.
      g.lineCap = 'round';
      g.beginPath();
      g.arc(cx, cell * 0.4, cell * 0.17, Math.PI, 0, false);
      g.lineTo(cx + cell * 0.17, cell * 0.5);
      g.moveTo(cx - cell * 0.17, cell * 0.4);
      g.lineTo(cx - cell * 0.17, cell * 0.5);
      g.strokeStyle = '#1b1d22';
      g.lineWidth = cell * 0.13;
      g.stroke();
      g.strokeStyle = '#ffffff';
      g.lineWidth = cell * 0.05;
      g.stroke();
      // Body: dark outline, white fill.
      g.beginPath();
      g.roundRect(cell * 0.14, cell * 0.44, cell * 0.72, cell * 0.5, cell * 0.1);
      g.fillStyle = '#1b1d22';
      g.fill();
      g.beginPath();
      g.roundRect(cell * 0.2, cell * 0.5, cell * 0.6, cell * 0.38, cell * 0.06);
      g.fillStyle = '#ffffff';
      g.fill();
      // Glyph of this key colour.
      g.translate(cx - cell * 0.15, cell * 0.69 - cell * 0.15);
      g.scale((cell * 0.3) / 24, (cell * 0.3) / 24);
      g.fillStyle = '#1b1d22';
      g.fill(new Path2D(LOCK_GLYPHS[k]!.path));
      g.restore();
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/** Floating billboard padlock in the key color over each R2 lock stone (a MarkerBase kind, one draw call; glyph per key colour via atlas). */
export class LockSymbolMarkers extends MarkerBase {
  constructor() {
    super(lockSymbolTexture(), { glow: 0xffffff, speed: 1, mix: 0 }, { atlas: LOCK_ATLAS, halo: false });
  }
}

/** Inline SVG icon of an ice crystal (Frost-Panzer special level card). */
export function iceSvg(): string {
  return (
    '<svg viewBox="0 0 24 24" aria-hidden="true">' +
    '<polygon points="12,1.5 19.5,6 19.5,18 12,22.5 4.5,18 4.5,6" fill="#bceeff" stroke="#2c4a6b" stroke-width="1.3" stroke-linejoin="round"/>' +
    '<polygon points="12,4.5 17,7.5 17,16.5 12,19.5 7,16.5 7,7.5" fill="#e6f9ff" stroke="#5bb8e8" stroke-width="0.9" stroke-linejoin="round"/>' +
    '<path d="M12 4.5 V19.5 M5.5 8.2 L18.5 15.8 M18.5 8.2 L5.5 15.8" stroke="#2c4a6b" stroke-width="1.4" stroke-linecap="round"/>' +
    '<circle cx="12" cy="12" r="2.2" fill="#ffffff" stroke="#2c4a6b" stroke-width="1"/>' +
    '</svg>'
  );
}

/** Inline SVG icon of a desert sandstorm swirl (Sandsturm special level card & HUD). */
export function sandstormSvg(): string {
  return (
    '<svg viewBox="0 0 24 24" aria-hidden="true">' +
    '<path d="M3 8.5 H15.5 C17.8 8.5 19.2 7.1 19.2 5.5 C19.2 4 18 2.9 16.5 2.9 C15.1 2.9 14.1 3.8 14 5" fill="none" stroke="#8a5a18" stroke-width="2" stroke-linecap="round"/>' +
    '<path d="M2 12.8 H18.5 C20.6 12.8 22 14.1 22 15.8 C22 17.5 20.6 18.8 18.9 18.8 C17.4 18.8 16.3 17.8 16.2 16.5" fill="none" stroke="#c88c32" stroke-width="2.1" stroke-linecap="round"/>' +
    '<path d="M4.5 16.8 H12.5 C13.9 16.8 14.9 17.7 14.9 18.9 C14.9 20.1 13.9 21 12.7 21 C11.7 21 11 20.4 10.9 19.6" fill="none" stroke="#8a5a18" stroke-width="1.8" stroke-linecap="round"/>' +
    '<circle cx="7.5" cy="5.5" r="1.2" fill="#d9a14a"/>' +
    '<circle cx="20.5" cy="9.5" r="1.1" fill="#8a5a18"/>' +
    '<circle cx="6.2" cy="20.2" r="1.1" fill="#c88c32"/>' +
    '</svg>'
  );
}

/** Inline SVG icon of a meadow blossom with floating golden pollen spores (Blüten-Sporen special level card). */
export function sporesSvg(): string {
  return (
    '<svg viewBox="0 0 24 24" aria-hidden="true">' +
    '<circle cx="12" cy="6.2" r="3" fill="#ff7aa8" stroke="#8a2a52" stroke-width="1"/>' +
    '<circle cx="17.5" cy="10.2" r="3" fill="#ff7aa8" stroke="#8a2a52" stroke-width="1"/>' +
    '<circle cx="15.4" cy="16.7" r="3" fill="#ff7aa8" stroke="#8a2a52" stroke-width="1"/>' +
    '<circle cx="8.6" cy="16.7" r="3" fill="#ff7aa8" stroke="#8a2a52" stroke-width="1"/>' +
    '<circle cx="6.5" cy="10.2" r="3" fill="#ff7aa8" stroke="#8a2a52" stroke-width="1"/>' +
    '<circle cx="12" cy="12" r="3.4" fill="#ffd84a" stroke="#a87608" stroke-width="1.2"/>' +
    '<circle cx="4.2" cy="4.4" r="1.3" fill="#ffd84a"/>' +
    '<circle cx="20" cy="4.8" r="1.2" fill="#ffd84a"/>' +
    '<circle cx="20.2" cy="19.4" r="1.3" fill="#ffd84a"/>' +
    '<circle cx="3.8" cy="19.2" r="1.1" fill="#ffd84a"/>' +
    '</svg>'
  );
}

/** Inline SVG icon for the Laser-Schnitt special level: glowing cyan beam cutting diagonally through a cube. */
export function laserSvg(): string {
  return (
    '<svg viewBox="0 0 24 24" aria-hidden="true">' +
    '<defs><linearGradient id="laserBeamGrad" x1="0" y1="0" x2="1" y2="1">' +
    '<stop offset="0%" stop-color="#6fffe9"/><stop offset="50%" stop-color="#ffffff"/><stop offset="100%" stop-color="#4db4ff"/></linearGradient></defs>' +
    '<polygon points="7,6 15,6 18,9 18,17 10,17 7,14" fill="#2d1e54" stroke="#9a4dff" stroke-width="1.3" stroke-linejoin="round"/>' +
    '<line x1="2.5" y1="21.5" x2="21.5" y2="2.5" stroke="#4db4ff" stroke-width="4.4" stroke-linecap="round" opacity="0.5"/>' +
    '<line x1="2.5" y1="21.5" x2="21.5" y2="2.5" stroke="url(#laserBeamGrad)" stroke-width="2.1" stroke-linecap="round"/>' +
    '<circle cx="12" cy="12" r="2.2" fill="#ffffff"/>' +
    '<circle cx="15.5" cy="8.5" r="1.1" fill="#ffea80"/><circle cx="8.5" cy="15.5" r="1" fill="#6fffe9"/>' +
    '</svg>'
  );
}

/** Inline SVG icon for a special level card by `SpecialLevelSpec.icon`. */
export function specialIconSvg(icon: SpecialIconId): string {
  if (icon === 'ice') return iceSvg();
  if (icon === 'sandstorm') return sandstormSvg();
  if (icon === 'spores') return sporesSvg();
  if (icon === 'net') return netSvg();
  if (icon === 'laser') return laserSvg();
  return rocketSvg();
}

/** Look of the Kraftfeld: a bright cyan honeycomb bubble around each generator. */
export const SHIELD_LOOK = {
  /** Sphere radius in cube units: covers the cubes of the field (centre distance `BALANCE.shields.radius` + half-cube margin). */
  radius: BALANCE.shields.radius + 0.6,
  color: '#4df3ff',
  /** Alpha in the middle of a honeycomb cell and on a honeycomb line: low, so cube colors and symbols stay readable. */
  faceAlpha: 0.1,
  lineAlpha: 0.3,
  /** Alpha of the narrow bright outline of the bubble. */
  rimAlpha: 0.85,
} as const;

/** Antenna size relative to the other cell symbols. */
export const ANTENNA_SCALE = 1.6;

/** Instanced force-field bubbles, one per generator. One draw call. */
export class ShieldOverlay {
  readonly geometry = new THREE.SphereGeometry(SHIELD_LOOK.radius, 32, 20);
  readonly material = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: {
      uColor: { value: new THREE.Color(SHIELD_LOOK.color) },
      uAlpha: { value: new THREE.Vector3(SHIELD_LOOK.faceAlpha, SHIELD_LOOK.lineAlpha, SHIELD_LOOK.rimAlpha) },
    },
    vertexShader: `
varying vec3 vNormal2;
varying vec3 vView;
varying vec3 vDir;
void main() {
  vec4 mv = modelViewMatrix * instanceMatrix * vec4(position, 1.0);
  vDir = normalize(position);
  vNormal2 = normalize(normalMatrix * normal);
  vView = -mv.xyz;
  gl_Position = projectionMatrix * mv;
}`,
    fragmentShader: `
uniform vec3 uColor;
uniform vec3 uAlpha;
varying vec3 vNormal2;
varying vec3 vView;
varying vec3 vDir;
// Distance to the nearest honeycomb edge (0 = on the edge).
float hexEdge(vec2 p) {
  const vec2 s = vec2(1.0, 1.7320508);
  vec2 a = mod(p, s) - s * 0.5;
  vec2 b = mod(p - s * 0.5, s) - s * 0.5;
  vec2 q = abs(dot(a, a) < dot(b, b) ? a : b);
  return 0.5 - max(q.x, dot(q, s * 0.5));
}
void main() {
  // Honeycomb projected along the dominant axis (cube map), so it stays even at the poles.
  vec3 d = abs(vDir);
  vec2 uv = d.x > d.y && d.x > d.z ? vDir.zy / d.x : d.y > d.z ? vDir.xz / d.y : vDir.xy / d.z;
  float line = 1.0 - smoothstep(0.03, 0.09, hexEdge(uv * 3.5));
  // Grazing angle: 0 facing the camera, 1 on the outline.
  float grazing = 1.0 - abs(dot(normalize(vNormal2), normalize(vView)));
  float alpha = max(mix(uAlpha.x, uAlpha.y, line), uAlpha.z * smoothstep(0.55, 0.8, grazing));
  gl_FragColor = vec4(uColor, alpha);
  #include <colorspace_fragment>
}`,
  });

  create(generators: number): THREE.InstancedMesh {
    const mesh = new THREE.InstancedMesh(this.geometry, this.material, Math.max(1, generators));
    mesh.count = 0;
    mesh.frustumCulled = false;
    mesh.raycast = () => {}; // pickCube only targets the cube mesh
    return mesh;
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
  }
}

/** Antenna glyph without a disc behind it, so the generator's cube color stays readable around it. */
function antennaTexture(): THREE.Texture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const g = canvas.getContext('2d');
  if (g) {
    g.lineCap = 'round';
    g.lineJoin = 'round';
    const shape = new Path2D();
    shape.moveTo(42, 112);
    shape.lineTo(64, 44);
    shape.lineTo(86, 112);
    shape.moveTo(52, 82);
    shape.lineTo(76, 82);
    const waves = new Path2D();
    for (const r of [24, 40]) {
      waves.moveTo(64 + Math.cos(-0.7) * r, 36 + Math.sin(-0.7) * r);
      waves.arc(64, 36, r, -0.7, 0.7);
      waves.moveTo(64 + Math.cos(Math.PI - 0.7) * r, 36 + Math.sin(Math.PI - 0.7) * r);
      waves.arc(64, 36, r, Math.PI - 0.7, Math.PI + 0.7);
    }
    for (const [color, extra] of [
      ['#140e28', 9],
      ['#ffffff', 0],
    ] as const) {
      g.strokeStyle = color;
      g.fillStyle = color;
      g.lineWidth = 8 + extra;
      g.stroke(shape);
      g.lineWidth = 6 + extra;
      g.stroke(waves);
      g.beginPath();
      g.arc(64, 36, 11 + extra / 2, 0, Math.PI * 2);
      g.fill();
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/** Floating billboard antenna over each Kraftfeld generator (a MarkerBase kind, one draw call). */
export class AntennaMarkers extends MarkerBase {
  constructor() {
    super(antennaTexture(), { glow: 0x4df3ff, speed: 1.4, mix: 0.8 }, { halo: false, scale: ANTENNA_SCALE });
  }
}

/** Look of the Muschel shell (shared by the texture, the overlay and the tests). */
export const CLAM_LOOK = {
  /** Box edge: a bit larger than the cube (1), so a closed shell hides the cube's color completely. */
  size: 1.12,
  /** Height of each jaw of an open clam, in cube units. */
  jaw: 0.3,
  /** How far an open clam's upper jaw rises above the closed position. */
  gape: 0.32,
  light: '#fff6e4',
  base: '#e9cfa3',
  rib: '#8a5a32',
  /** Dark outline, so the cream shell stands out against light and dark cubes alike. */
  edge: '#3b2414',
} as const;

/** Face texture of a clam shell: cream scallop with brown ribs fanning out from the hinge and a dark rim. */
export function clamShellTexture(): THREE.Texture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const g = canvas.getContext('2d');
  if (g) {
    const { light, base, rib } = CLAM_LOOK;
    const grad = g.createRadialGradient(size / 2, size, size * 0.1, size / 2, size, size * 1.1);
    grad.addColorStop(0, light);
    grad.addColorStop(1, base);
    g.fillStyle = grad;
    g.fillRect(0, 0, size, size);
    g.strokeStyle = rib;
    g.lineWidth = 6;
    g.lineCap = 'round';
    for (let k = 0; k <= 6; k++) {
      const a = Math.PI * (0.12 + (0.76 * k) / 6);
      g.beginPath();
      g.moveTo(size / 2, size * 0.96);
      g.lineTo(size / 2 - Math.cos(a) * size * 0.9, size * 0.96 - Math.sin(a) * size * 0.9);
      g.stroke();
    }
    g.strokeStyle = CLAM_LOOK.edge;
    g.lineWidth = size * 0.1;
    g.strokeRect(0, 0, size, size);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/** Instanced clam shells: a closed clam is one full shell box, an open one a lower and a raised upper jaw. One draw call. */
export class ClamOverlay {
  readonly geometry = new THREE.BoxGeometry(CLAM_LOOK.size, CLAM_LOOK.size, CLAM_LOOK.size);
  readonly material = new THREE.MeshBasicMaterial({ map: clamShellTexture() });

  /** `clams` = number of clam cells; an open clam needs two instances. */
  create(clams: number): THREE.InstancedMesh {
    const mesh = new THREE.InstancedMesh(this.geometry, this.material, Math.max(1, 2 * clams));
    mesh.count = 0;
    mesh.raycast = () => {}; // pickCube only targets the cube mesh
    return mesh;
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.map?.dispose();
    this.material.dispose();
  }
}
