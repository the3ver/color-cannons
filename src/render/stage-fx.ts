import * as THREE from 'three';
import type { SpecialIconId } from '../levels/special';
import { rocketSvg } from './rocket-icon';

/**
 * Face texture for R1 two-stage cubes: a centered white core dot with a darker rim,
 * transparent outside so the cube's outer color A remains dominant. Multiplied by
 * `instanceColor` (inner color B) on the InstancedMesh.
 */
export function twoStageOverlayTexture(): THREE.Texture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const g = canvas.getContext('2d');
  if (g) {
    const c = size / 2;
    // Darker rim (multiplied by inner color B) for separation against outer color A
    g.beginPath();
    g.arc(c, c, size * 0.29, 0, Math.PI * 2);
    g.fillStyle = '#484848';
    g.fill();

    // Bright inner core dot (multiplied by inner color B -> pure B)
    g.beginPath();
    g.arc(c, c, size * 0.22, 0, Math.PI * 2);
    g.fillStyle = '#ffffff';
    g.fill();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/** Instanced core-dot boxes over R1 two-stage surface cubes, tinted to each cube's inner color. */
export class TwoStageOverlay {
  readonly geometry = new THREE.BoxGeometry(0.96, 0.96, 0.96);
  readonly material = new THREE.MeshBasicMaterial({
    map: twoStageOverlayTexture(),
    transparent: true,
    alphaTest: 0.4,
  });

  create(capacity: number): THREE.InstancedMesh {
    const mesh = new THREE.InstancedMesh(this.geometry, this.material, Math.max(1, capacity));
    mesh.count = 0;
    return mesh;
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.map?.dispose();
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
    for (const [x, y, r] of [[0.7, 0.3, 0.05], [0.3, 0.72, 0.035], [0.55, 0.55, 0.03]] as const) {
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

/**
 * Face texture for R2 lock stones: a crisp padlock icon whose white body & shackle are
 * multiplied by `instanceColor` (the key color), framed by a dark outline and dark keyhole
 * for high contrast against the gray stone cube.
 */
export function lockStoneOverlayTexture(): THREE.Texture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const g = canvas.getContext('2d');
  if (g) {
    const cx = size / 2;

    // Dark outline behind shackle & body for separation on gray stone
    g.strokeStyle = '#24272c';
    g.lineWidth = size * 0.14;
    g.lineCap = 'round';
    g.beginPath();
    g.arc(cx, size * 0.44, size * 0.17, Math.PI, 0, false);
    g.stroke();

    const bx = size * 0.24;
    const by = size * 0.44;
    const bw = size * 0.52;
    const bh = size * 0.38;
    const r = size * 0.06;
    const pad = size * 0.04;
    g.fillStyle = '#24272c';
    g.beginPath();
    g.roundRect(bx - pad, by - pad, bw + pad * 2, bh + pad * 2, r + pad * 0.5);
    g.fill();

    // Bright shackle (multiplied by instanceColor -> key color)
    g.strokeStyle = '#ffffff';
    g.lineWidth = size * 0.075;
    g.beginPath();
    g.arc(cx, size * 0.44, size * 0.17, Math.PI, 0, false);
    g.stroke();

    // Bright padlock body (multiplied by instanceColor -> key color)
    g.fillStyle = '#ffffff';
    g.beginPath();
    g.roundRect(bx, by, bw, bh, r);
    g.fill();

    // Dark keyhole in the centre of the body
    g.fillStyle = '#24272c';
    g.beginPath();
    g.arc(cx, by + bh * 0.42, size * 0.065, 0, Math.PI * 2);
    g.fill();
    g.beginPath();
    g.moveTo(cx - size * 0.04, by + bh * 0.44);
    g.lineTo(cx + size * 0.04, by + bh * 0.44);
    g.lineTo(cx + size * 0.055, by + bh * 0.78);
    g.lineTo(cx - size * 0.055, by + bh * 0.78);
    g.closePath();
    g.fill();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/** Instanced padlock overlays on R2 lock stone surface cubes, tinted to each stone's key color. */
export class LockStoneOverlay {
  readonly geometry = new THREE.BoxGeometry(0.96, 0.96, 0.96);
  readonly material = new THREE.MeshBasicMaterial({
    map: lockStoneOverlayTexture(),
    transparent: true,
    alphaTest: 0.4,
  });

  create(capacity: number): THREE.InstancedMesh {
    const mesh = new THREE.InstancedMesh(this.geometry, this.material, Math.max(1, capacity));
    mesh.count = 0;
    return mesh;
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.map?.dispose();
    this.material.dispose();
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

/** Inline SVG icon for a special level card by `SpecialLevelSpec.icon`. */
export function specialIconSvg(icon: SpecialIconId): string {
  if (icon === 'ice') return iceSvg();
  if (icon === 'sandstorm') return sandstormSvg();
  if (icon === 'spores') return sporesSvg();
  return rocketSvg();
}
