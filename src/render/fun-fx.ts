import * as THREE from 'three';
import { MarkerBase } from './marker-base';
import type { Vec3 } from '../core/types';

/**
 * Marker texture for F1 resonance cubes: crisp concentric ripple rings on a dark-rimmed disc,
 * transparent at the corners so the cube's own colour remains visible.
 */
export function resonanceMarkerTexture(): THREE.Texture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const g = canvas.getContext('2d');
  if (g) {
    const c = size / 2;
    // Outer translucent halo disc
    g.beginPath();
    g.arc(c, c, size * 0.41, 0, Math.PI * 2);
    g.fillStyle = '#2d0a4e';
    g.fill();
    g.lineWidth = size * 0.055;
    g.strokeStyle = '#ff77e9';
    g.stroke();

    // Outer ripple ring
    g.beginPath();
    g.arc(c, c, size * 0.29, 0, Math.PI * 2);
    g.lineWidth = size * 0.048;
    g.strokeStyle = '#ffd6ff';
    g.stroke();

    // Inner ripple ring
    g.beginPath();
    g.arc(c, c, size * 0.17, 0, Math.PI * 2);
    g.lineWidth = size * 0.042;
    g.strokeStyle = '#ff9ef0';
    g.stroke();

    // Bright centre spark
    g.beginPath();
    g.arc(c, c, size * 0.075, 0, Math.PI * 2);
    g.fillStyle = '#ffffff';
    g.fill();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/** Instanced marker for resonance cubes. */
export class ResonanceMarkers extends MarkerBase {
  constructor() {
    super(resonanceMarkerTexture(), { glow: 0xffb3f7, speed: 3.0, mix: 0.45 });
  }
}

/**
 * Marker texture for F2 drill cubes: bold amber-orange badge with a helical steel drill bit,
 * transparent at the corners so the cube's own colour remains visible.
 */
export function drillMarkerTexture(): THREE.Texture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const g = canvas.getContext('2d');
  if (g) {
    const c = size / 2;
    // Outer metallic-amber disc
    g.beginPath();
    g.arc(c, c, size * 0.41, 0, Math.PI * 2);
    g.fillStyle = '#ffbe0b';
    g.fill();
    g.lineWidth = size * 0.055;
    g.strokeStyle = '#3a2200';
    g.stroke();

    // Horizontal drill bit silhouette (pointing right)
    const leftX = c - size * 0.25;
    const midX = c + size * 0.08;
    const tipX = c + size * 0.3;
    const halfH = size * 0.14;
    g.beginPath();
    g.moveTo(leftX, c - halfH);
    g.lineTo(midX, c - halfH);
    g.lineTo(tipX, c);
    g.lineTo(midX, c + halfH);
    g.lineTo(leftX, c + halfH);
    g.closePath();
    g.fillStyle = '#2b2d42';
    g.fill();
    g.lineWidth = size * 0.03;
    g.strokeStyle = '#ffffff';
    g.lineJoin = 'round';
    g.stroke();

    // Diagonal helical flutes across the bit
    g.strokeStyle = '#ffd166';
    g.lineWidth = size * 0.042;
    g.lineCap = 'round';
    for (const offset of [-0.14, -0.02, 0.1]) {
      g.beginPath();
      g.moveTo(c + size * (offset - 0.05), c - halfH * 0.65);
      g.lineTo(c + size * (offset + 0.05), c + halfH * 0.65);
      g.stroke();
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/** Instanced marker for drill cubes. */
export class DrillMarkers extends MarkerBase {
  constructor() {
    super(drillMarkerTexture(), { glow: 0xffe066, speed: 3.4, mix: 0.45 });
  }
}

interface ActiveDrill {
  beam: THREE.Mesh;
  beamMat: THREE.MeshBasicMaterial;
  head: THREE.Mesh;
  headMat: THREE.MeshBasicMaterial;
  from: THREE.Vector3;
  to: THREE.Vector3;
  age: number;
}

const DRILL_TRAVEL_SECONDS = 0.35;
const DRILL_FADE_SECONDS = 0.5;
const UP = new THREE.Vector3(0, 1, 0);

/**
 * Short 3D drill-tunnel animation in pivot local space: a spinning drill cone zips through the
 * carved 1x1 tunnel while a glowing amber streak traces the path and fades out.
 */
export class DrillEffects {
  readonly object = new THREE.Group();
  private readonly beamGeometry = new THREE.BoxGeometry(0.42, 0.42, 1);
  private readonly headGeometry = new THREE.ConeGeometry(0.46, 1.15, 8);
  private readonly active: ActiveDrill[] = [];
  private readonly tmpDir = new THREE.Vector3();

  /** Spawns a drill streak + cone in pivot local space (grid coords already centred on `size / 2`). */
  spawn(start: Vec3, end: Vec3, size: Vec3): void {
    const from = new THREE.Vector3(start.x + 0.5 - size.x / 2, start.y + 0.5 - size.y / 2, start.z + 0.5 - size.z / 2);
    const to = new THREE.Vector3(end.x + 0.5 - size.x / 2, end.y + 0.5 - size.y / 2, end.z + 0.5 - size.z / 2);
    const dist = from.distanceTo(to);

    const beamMat = new THREE.MeshBasicMaterial({
      color: 0xffb703,
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
    });
    const beam = new THREE.Mesh(this.beamGeometry, beamMat);
    beam.position.copy(from).add(to).multiplyScalar(0.5);
    beam.scale.set(1, 1, Math.max(1, dist + 1));
    if (dist > 0.001) {
      beam.lookAt(to);
    }

    const headMat = new THREE.MeshBasicMaterial({
      color: 0xfff3b0,
      transparent: true,
      opacity: 1,
    });
    const head = new THREE.Mesh(this.headGeometry, headMat);
    head.position.copy(from);
    if (dist > 0.001) {
      this.tmpDir.copy(to).sub(from).normalize();
      head.quaternion.setFromUnitVectors(UP, this.tmpDir);
    }

    this.object.add(beam, head);
    this.active.push({ beam, beamMat, head, headMat, from, to, age: 0 });
  }

  update(dt: number): void {
    for (let i = this.active.length - 1; i >= 0; i--) {
      const d = this.active[i]!;
      d.age += dt;
      if (d.age >= DRILL_FADE_SECONDS) {
        this.object.remove(d.beam, d.head);
        d.beamMat.dispose();
        d.headMat.dispose();
        this.active.splice(i, 1);
        continue;
      }
      const k = Math.min(1, d.age / DRILL_TRAVEL_SECONDS);
      d.head.position.lerpVectors(d.from, d.to, k);
      d.head.rotateY(dt * 24);
      const fade = 1 - d.age / DRILL_FADE_SECONDS;
      d.beamMat.opacity = 0.85 * fade;
      d.headMat.opacity = Math.min(1, fade * 1.6);
    }
  }

  clear(): void {
    for (const d of this.active) {
      this.object.remove(d.beam, d.head);
      d.beamMat.dispose();
      d.headMat.dispose();
    }
    this.active.length = 0;
  }

  dispose(): void {
    this.clear();
    this.beamGeometry.dispose();
    this.headGeometry.dispose();
  }
}
