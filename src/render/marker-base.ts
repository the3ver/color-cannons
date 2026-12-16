import * as THREE from 'three';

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
  readonly geometry: THREE.BufferGeometry = new THREE.BoxGeometry(1, 1, 1);
  readonly material: THREE.MeshBasicMaterial;
  private readonly glow: THREE.Color;
  private time = 0;

  constructor(
    map: THREE.Texture,
    private readonly pulse: MarkerPulse,
  ) {
    this.material = new THREE.MeshBasicMaterial({ map, transparent: true, alphaTest: 0.4 });
    this.glow = new THREE.Color(pulse.glow);
  }

  create(capacity: number): THREE.InstancedMesh {
    const mesh = new THREE.InstancedMesh(this.geometry, this.material, Math.max(1, capacity));
    mesh.count = 0;
    return mesh;
  }

  update(dt: number): void {
    this.time += dt;
    const k = 0.5 + 0.5 * Math.sin(this.time * Math.PI * this.pulse.speed);
    this.material.color.setRGB(1, 1, 1).lerp(this.glow, k * this.pulse.mix);
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.map?.dispose();
    this.material.dispose();
  }
}
