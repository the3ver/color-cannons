import {
  BoxGeometry,
  Color,
  Euler,
  InstancedMesh,
  Matrix4,
  MeshLambertMaterial,
  Quaternion,
  Vector3,
} from 'three';
import { Rng } from '../core/rng';
import type { HitParticles } from './types';

export type { HitParticles } from './types';

export const DEFAULT_PARTICLE_CAPACITY = 400;

const MIN_BURST = 10;
const MAX_BURST = 14;
const MIN_LIFE = 0.5;
const MAX_LIFE = 0.8;
const MIN_SCALE = 0.18;
const MAX_SCALE = 0.3;
const GRAVITY = -16;
const MAX_DT = 0.1;

/**
 * Single-draw-call InstancedMesh hit particle system.
 * World unit = 1 cube; zero per-frame allocations.
 */
export function createHitParticles(capacity = DEFAULT_PARTICLE_CAPACITY): HitParticles {
  const cap = Math.max(1, Math.floor(capacity));
  const geometry = new BoxGeometry(1, 1, 1);
  const material = new MeshLambertMaterial({ color: 0xffffff });
  const mesh = new InstancedMesh(geometry, material, cap);
  mesh.count = 0;
  mesh.frustumCulled = false;

  const px = new Float32Array(cap);
  const py = new Float32Array(cap);
  const pz = new Float32Array(cap);
  const vx = new Float32Array(cap);
  const vy = new Float32Array(cap);
  const vz = new Float32Array(cap);
  const rx = new Float32Array(cap);
  const ry = new Float32Array(cap);
  const rz = new Float32Array(cap);
  const vrx = new Float32Array(cap);
  const vry = new Float32Array(cap);
  const vrz = new Float32Array(cap);
  const age = new Float32Array(cap);
  const maxAge = new Float32Array(cap);
  const baseScale = new Float32Array(cap);
  const cr = new Float32Array(cap);
  const cg = new Float32Array(cap);
  const cb = new Float32Array(cap);

  // Scratch objects reused across burst() and update() to avoid per-frame allocations.
  const tmpMatrix = new Matrix4();
  const tmpPos = new Vector3();
  const tmpQuat = new Quaternion();
  const tmpEuler = new Euler();
  const tmpScale = new Vector3();
  const tmpColor = new Color(0xffffff);

  // Pre-allocate instanceColor buffer once at startup.
  for (let i = 0; i < cap; i++) {
    mesh.setColorAt(i, tmpColor);
  }
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;

  const rng = new Rng(0x51a7c0de);
  let activeCount = 0;
  let disposed = false;

  function syncInstance(i: number): void {
    const t = Math.min(1, age[i]! / maxAge[i]!);
    const scale = baseScale[i]! * (1 - t);
    tmpPos.set(px[i]!, py[i]!, pz[i]!);
    tmpEuler.set(rx[i]!, ry[i]!, rz[i]!);
    tmpQuat.setFromEuler(tmpEuler);
    tmpScale.set(scale, scale, scale);
    tmpMatrix.compose(tmpPos, tmpQuat, tmpScale);
    mesh.setMatrixAt(i, tmpMatrix);

    tmpColor.setRGB(cr[i]!, cg[i]!, cb[i]!);
    mesh.setColorAt(i, tmpColor);
  }

  function copyParticle(src: number, dst: number): void {
    px[dst] = px[src]!;
    py[dst] = py[src]!;
    pz[dst] = pz[src]!;
    vx[dst] = vx[src]!;
    vy[dst] = vy[src]!;
    vz[dst] = vz[src]!;
    rx[dst] = rx[src]!;
    ry[dst] = ry[src]!;
    rz[dst] = rz[src]!;
    vrx[dst] = vrx[src]!;
    vry[dst] = vry[src]!;
    vrz[dst] = vrz[src]!;
    age[dst] = age[src]!;
    maxAge[dst] = maxAge[src]!;
    baseScale[dst] = baseScale[src]!;
    cr[dst] = cr[src]!;
    cg[dst] = cg[src]!;
    cb[dst] = cb[src]!;
  }

  function findOldestSlot(): number {
    let oldest = 0;
    let oldestProgress = age[0]! / maxAge[0]!;
    for (let i = 1; i < activeCount; i++) {
      const progress = age[i]! / maxAge[i]!;
      if (progress > oldestProgress) {
        oldestProgress = progress;
        oldest = i;
      }
    }
    return oldest;
  }

  return {
    object: mesh,

    burst(x: number, y: number, z: number, colorHex: number): void {
      if (disposed) return;

      tmpColor.setHex(colorHex);
      const r = tmpColor.r;
      const g = tmpColor.g;
      const b = tmpColor.b;
      const count = rng.int(MIN_BURST, MAX_BURST);

      for (let k = 0; k < count; k++) {
        const slot = activeCount < cap ? activeCount++ : findOldestSlot();

        const ox = (rng.next() - 0.5) * 0.7;
        const oy = (rng.next() - 0.5) * 0.7;
        const oz = (rng.next() - 0.5) * 0.7;

        px[slot] = x + ox;
        py[slot] = y + oy;
        pz[slot] = z + oz;

        vx[slot] = ox * 6 + (rng.next() - 0.5) * 2.4;
        vy[slot] = 2.5 + rng.next() * 3.0;
        vz[slot] = oz * 6 + (rng.next() - 0.5) * 2.4;

        rx[slot] = rng.next() * Math.PI * 2;
        ry[slot] = rng.next() * Math.PI * 2;
        rz[slot] = rng.next() * Math.PI * 2;

        vrx[slot] = (rng.next() - 0.5) * 12;
        vry[slot] = (rng.next() - 0.5) * 12;
        vrz[slot] = (rng.next() - 0.5) * 12;

        age[slot] = 0;
        maxAge[slot] = MIN_LIFE + rng.next() * (MAX_LIFE - MIN_LIFE);
        baseScale[slot] = MIN_SCALE + rng.next() * (MAX_SCALE - MIN_SCALE);

        cr[slot] = r;
        cg[slot] = g;
        cb[slot] = b;

        syncInstance(slot);
      }

      mesh.count = activeCount;
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    },

    update(dt: number): void {
      if (disposed || activeCount === 0) return;
      if (!(dt > 0) || !Number.isFinite(dt)) return;

      const step = dt > MAX_DT ? MAX_DT : dt;
      let i = 0;

      while (i < activeCount) {
        const nextAge = age[i]! + step;
        if (nextAge >= maxAge[i]!) {
          const last = --activeCount;
          if (i < last) {
            copyParticle(last, i);
          }
          continue;
        }

        age[i] = nextAge;
        vy[i] = vy[i]! + GRAVITY * step;
        px[i] = px[i]! + vx[i]! * step;
        py[i] = py[i]! + vy[i]! * step;
        pz[i] = pz[i]! + vz[i]! * step;
        rx[i] = rx[i]! + vrx[i]! * step;
        ry[i] = ry[i]! + vry[i]! * step;
        rz[i] = rz[i]! + vrz[i]! * step;

        syncInstance(i);
        i++;
      }

      mesh.count = activeCount;
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    },

    clear(): void {
      activeCount = 0;
      mesh.count = 0;
    },

    dispose(): void {
      if (disposed) return;
      disposed = true;
      activeCount = 0;
      mesh.count = 0;
      geometry.dispose();
      material.dispose();
    },
  };
}
