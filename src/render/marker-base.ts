import * as THREE from 'three';

/** Symbol edge in cube sizes (1 = one cube). */
export const MARKER_WORLD_SIZE = 1.4;
/** Smallest on-screen edge in CSS px: far or small cubes get a bigger symbol. */
export const MARKER_MIN_PX = 26;
/** Largest symbol edge in cube sizes, so the minimum never grows without bound. */
export const MARKER_MAX_WORLD = 2.8;
/** Shift towards the camera (view space, cube sizes): the symbol floats in front of its cube. */
export const MARKER_LIFT = 0.9;

/** Shared by all marker materials: half the canvas height in CSS px (set by GameView.resize). */
const viewportHalfH = { value: 400 };
export function setMarkerViewport(heightCssPx: number): void {
  viewportHalfH.value = heightCssPx / 2;
}

/** Size constants for the vertex shader (x = min edge, y = max edge, z = min px); same values `markerWorldSize` uses. */
const sizeUniform = { value: new THREE.Vector3(MARKER_WORLD_SIZE, MARKER_MAX_WORLD, MARKER_MIN_PX) };

/** Symbol edge in world units at view depth `depth`, `projY` = projectionMatrix[1][1]. The vertex shader repeats this clamp with the same constants via `uMarkerSize`. */
export function markerWorldSize(depth: number, projY: number, halfH: number = viewportHalfH.value): number {
  const minWorld = (MARKER_MIN_PX * depth) / (projY * halfH);
  return Math.min(MARKER_MAX_WORLD, Math.max(MARKER_WORLD_SIZE, minWorld));
}

/**
 * Puts a white rim and a dark shadow ring around a 128 px disc texture so the symbol reads on any
 * cube colour and world background.
 */
function haloTexture(src: THREE.Texture): THREE.Texture {
  const img = src.image as HTMLCanvasElement | undefined;
  if (!img || typeof img.getContext !== 'function') return src;
  const size = img.width;
  const out = document.createElement('canvas');
  out.width = out.height = size;
  const g = out.getContext('2d');
  if (!g) return src;
  const c = size / 2;
  g.beginPath();
  g.arc(c, c, size * 0.495, 0, Math.PI * 2);
  g.fillStyle = 'rgba(20, 14, 40, 0.7)';
  g.fill();
  g.beginPath();
  g.arc(c, c, size * 0.455, 0, Math.PI * 2);
  g.fillStyle = '#ffffff';
  g.fill();
  g.drawImage(img, 0, 0);
  src.dispose();
  const tex = new THREE.CanvasTexture(out);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/** Pulse of one marker kind: colour it blends to, speed (half-turns/s) and blend strength. */
export interface MarkerPulse {
  glow: number;
  speed: number;
  mix: number;
}

/**
 * Shared base of all cell-mark looks: one instanced mesh (one draw call per kind) with a texture
 * and a gentle colour pulse. Subclasses only choose texture and pulse.
 */
export class MarkerBase {
  readonly geometry: THREE.BufferGeometry = new THREE.PlaneGeometry(1, 1);
  readonly material: THREE.MeshBasicMaterial;
  private readonly glow: THREE.Color;
  private time = 0;
  private readonly uTime = { value: 0 };

  constructor(
    map: THREE.Texture,
    private readonly pulse: MarkerPulse,
  ) {
    this.material = new THREE.MeshBasicMaterial({ map: haloTexture(map), transparent: true, alphaTest: 0.3 });
    this.material.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = this.uTime;
      shader.uniforms.uHalfH = viewportHalfH;
      shader.uniforms.uMarkerSize = sizeUniform;
      shader.vertexShader = shader.vertexShader
        .replace('void main() {', 'uniform float uTime;\nuniform float uHalfH;\nuniform vec3 uMarkerSize;\nvoid main() {')
        .replace(
          '#include <project_vertex>',
          `vec4 mvPosition = vec4( 0.0, 0.0, 0.0, 1.0 );
#ifdef USE_INSTANCING
  mvPosition = instanceMatrix * mvPosition;
#endif
mvPosition = modelViewMatrix * mvPosition;
float depth = -mvPosition.z;
float edge = clamp( uMarkerSize.z * depth / ( projectionMatrix[1][1] * uHalfH ), uMarkerSize.x, uMarkerSize.y );
float bob = sin( uTime * 3.0 + mvPosition.x * 2.0 + mvPosition.y * 3.0 ) * 0.05;
mvPosition.xy += position.xy * edge;
mvPosition.y += bob;
mvPosition.z += ${MARKER_LIFT.toFixed(2)};
gl_Position = projectionMatrix * mvPosition;`,
        );
    };
    this.glow = new THREE.Color(pulse.glow);
  }

  create(capacity: number): THREE.InstancedMesh {
    const mesh = new THREE.InstancedMesh(this.geometry, this.material, Math.max(1, capacity));
    mesh.count = 0;
    mesh.frustumCulled = false;
    mesh.raycast = () => {}; // never picked: GameView.pickCube only wants cubes
    return mesh;
  }

  update(dt: number): void {
    this.time += dt;
    this.uTime.value = this.time;
    const k = 0.5 + 0.5 * Math.sin(this.time * Math.PI * this.pulse.speed);
    this.material.color.setRGB(1, 1, 1).lerp(this.glow, k * this.pulse.mix);
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.map?.dispose();
    this.material.dispose();
  }
}
