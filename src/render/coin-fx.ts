import * as THREE from 'three';

/**
 * Marker texture for bonus coin cubes: golden coin disc with inner rim and gleam,
 * transparent around it so the cube's own colour stays visible at the corners.
 */
export function coinMarkerTexture(): THREE.Texture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const g = canvas.getContext('2d');
  if (g) {
    const c = size / 2;
    // Outer gold disc
    g.beginPath();
    g.arc(c, c, size * 0.4, 0, Math.PI * 2);
    g.fillStyle = '#ffd60a';
    g.fill();
    g.lineWidth = size * 0.055;
    g.strokeStyle = '#9a5b00';
    g.stroke();

    // Inner bevel ring
    g.beginPath();
    g.arc(c, c, size * 0.28, 0, Math.PI * 2);
    g.fillStyle = '#ffea75';
    g.fill();
    g.lineWidth = size * 0.03;
    g.strokeStyle = '#d98a00';
    g.stroke();

    // Center diamond gleam
    g.beginPath();
    g.moveTo(c, c - size * 0.16);
    g.lineTo(c + size * 0.11, c);
    g.lineTo(c, c + size * 0.16);
    g.lineTo(c - size * 0.11, c);
    g.closePath();
    g.fillStyle = '#fff9d6';
    g.fill();
    g.lineWidth = size * 0.025;
    g.strokeStyle = '#c47a00';
    g.stroke();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/** Instanced marker boxes (gold coin icon on each face) for visible coin cubes in bonus mode. */
export class CoinMarkers {
  readonly geometry = new THREE.BoxGeometry(1, 1, 1);
  readonly material = new THREE.MeshBasicMaterial({ map: coinMarkerTexture(), transparent: true, alphaTest: 0.4 });
  private static readonly SHINE = new THREE.Color(0xfff6b8);
  private time = 0;

  create(capacity: number): THREE.InstancedMesh {
    const mesh = new THREE.InstancedMesh(this.geometry, this.material, Math.max(1, capacity));
    mesh.count = 0;
    return mesh;
  }

  /** Gentle golden shimmer so coin cubes stand out clearly on the shape. */
  update(dt: number): void {
    this.time += dt;
    const k = 0.5 + 0.5 * Math.sin(this.time * Math.PI * 2.4);
    this.material.color.setRGB(1, 1, 1).lerp(CoinMarkers.SHINE, k * 0.45);
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.map?.dispose();
    this.material.dispose();
  }
}
