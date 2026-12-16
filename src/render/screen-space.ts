import * as THREE from 'three';
import type { Vec3 } from '../core/types';

/** Share of the camera-to-centre distance at which screen points become world points (between camera and shape). */
const ORIGIN_DEPTH = 0.62;

/** World point for a screen position (CSS px in a `width` x `height` view), on the plane between camera and shape. */
export function screenToWorld(camera: THREE.PerspectiveCamera, width: number, height: number, px: number, py: number): Vec3 {
  const ndc = new THREE.Vector3((px / width) * 2 - 1, -(py / height) * 2 + 1, 0.5);
  ndc.unproject(camera);
  const dir = ndc.sub(camera.position).normalize();
  const p = camera.position.clone().addScaledVector(dir, camera.position.length() * ORIGIN_DEPTH);
  return { x: p.x, y: p.y, z: p.z };
}

/** Screen position (CSS px) of a world point; inverse of screenToWorld. */
export function worldToScreen(camera: THREE.PerspectiveCamera, width: number, height: number, v: Vec3): { x: number; y: number } {
  const p = new THREE.Vector3(v.x, v.y, v.z).project(camera);
  return { x: ((p.x + 1) / 2) * width, y: ((1 - p.y) / 2) * height };
}
