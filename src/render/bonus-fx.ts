import * as THREE from 'three';

/**
 * Marker texture for B2 time cubes: cyan-rimmed hourglass disc, transparent outside
 * so the cube's own colour remains visible at the corners.
 */
export function timeMarkerTexture(): THREE.Texture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const g = canvas.getContext('2d');
  if (g) {
    const c = size / 2;
    // Outer cyan/ice disc
    g.beginPath();
    g.arc(c, c, size * 0.41, 0, Math.PI * 2);
    g.fillStyle = '#e0fbff';
    g.fill();
    g.lineWidth = size * 0.055;
    g.strokeStyle = '#0077b6';
    g.stroke();

    // Hourglass caps (top and bottom bars)
    const barW = size * 0.42;
    const barH = size * 0.065;
    const topY = c - size * 0.27;
    const botY = c + size * 0.27 - barH;
    g.fillStyle = '#023e8a';
    g.fillRect(c - barW / 2, topY, barW, barH);
    g.fillRect(c - barW / 2, botY, barW, barH);

    // Hourglass glass outline (two triangles meeting at centre)
    const glassTop = topY + barH;
    const glassBot = botY;
    const halfW = size * 0.17;
    g.beginPath();
    g.moveTo(c - halfW, glassTop);
    g.lineTo(c + halfW, glassTop);
    g.lineTo(c + size * 0.03, c);
    g.lineTo(c + halfW, glassBot);
    g.lineTo(c - halfW, glassBot);
    g.lineTo(c - size * 0.03, c);
    g.closePath();
    g.fillStyle = '#ffffff';
    g.fill();
    g.lineWidth = size * 0.032;
    g.strokeStyle = '#023e8a';
    g.lineJoin = 'round';
    g.stroke();

    // Golden sand in upper & lower bulbs
    g.fillStyle = '#ffaa00';
    g.beginPath();
    g.moveTo(c - halfW * 0.62, glassTop + size * 0.06);
    g.lineTo(c + halfW * 0.62, glassTop + size * 0.06);
    g.lineTo(c, c - size * 0.02);
    g.closePath();
    g.fill();

    g.beginPath();
    g.moveTo(c - halfW * 0.72, glassBot - size * 0.015);
    g.lineTo(c + halfW * 0.72, glassBot - size * 0.015);
    g.lineTo(c, c + size * 0.09);
    g.closePath();
    g.fill();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/** Instanced marker boxes (hourglass icon on each face) for B2 time cubes. */
export class TimeMarkers {
  readonly geometry = new THREE.BoxGeometry(1, 1, 1);
  readonly material = new THREE.MeshBasicMaterial({ map: timeMarkerTexture(), transparent: true, alphaTest: 0.4 });
  private static readonly GLOW = new THREE.Color(0x90e0ef);
  private time = 0;

  create(capacity: number): THREE.InstancedMesh {
    const mesh = new THREE.InstancedMesh(this.geometry, this.material, Math.max(1, capacity));
    mesh.count = 0;
    return mesh;
  }

  /** Gentle cyan pulse so buried hourglass cubes catch the eye once exposed. */
  update(dt: number): void {
    this.time += dt;
    const k = 0.5 + 0.5 * Math.sin(this.time * Math.PI * 2.8);
    this.material.color.setRGB(1, 1, 1).lerp(TimeMarkers.GLOW, k * 0.4);
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.map?.dispose();
    this.material.dispose();
  }
}

/**
 * Marker texture for B4 treasure-core cubes: rich bevelled gold plaque with a glowing
 * 4-point star gem, distinctly richer than regular coin discs so the core reads as a vault.
 */
export function treasureMarkerTexture(): THREE.Texture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const g = canvas.getContext('2d');
  if (g) {
    const c = size / 2;
    const pad = size * 0.1;
    const w = size - pad * 2;
    const r = size * 0.14;

    // Rounded gold ingot frame
    g.beginPath();
    g.moveTo(pad + r, pad);
    g.lineTo(pad + w - r, pad);
    g.quadraticCurveTo(pad + w, pad, pad + w, pad + r);
    g.lineTo(pad + w, pad + w - r);
    g.quadraticCurveTo(pad + w, pad + w, pad + w - r, pad + w);
    g.lineTo(pad + r, pad + w);
    g.quadraticCurveTo(pad, pad + w, pad, pad + w - r);
    g.lineTo(pad, pad + r);
    g.quadraticCurveTo(pad, pad, pad + r, pad);
    g.closePath();
    const grad = g.createLinearGradient(pad, pad, pad + w, pad + w);
    grad.addColorStop(0, '#fff3a1');
    grad.addColorStop(0.45, '#ffd000');
    grad.addColorStop(1, '#e88a00');
    g.fillStyle = grad;
    g.fill();
    g.lineWidth = size * 0.055;
    g.strokeStyle = '#7f4200';
    g.stroke();

    // Inner dark-gold inset ring
    g.beginPath();
    g.arc(c, c, size * 0.28, 0, Math.PI * 2);
    g.fillStyle = '#ff9f1c';
    g.fill();
    g.lineWidth = size * 0.03;
    g.strokeStyle = '#9a5200';
    g.stroke();

    // Glowing 4-point treasure star in the centre
    g.beginPath();
    const outer = size * 0.24;
    const inner = size * 0.085;
    for (let i = 0; i < 8; i++) {
      const a = (i * Math.PI) / 4 - Math.PI / 2;
      const rad = i % 2 === 0 ? outer : inner;
      const px = c + Math.cos(a) * rad;
      const py = c + Math.sin(a) * rad;
      if (i === 0) g.moveTo(px, py);
      else g.lineTo(px, py);
    }
    g.closePath();
    g.fillStyle = '#fffde6';
    g.fill();
    g.lineWidth = size * 0.024;
    g.strokeStyle = '#b56000';
    g.stroke();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/** Instanced marker boxes (rich gold ingot + star gem) for B4 treasure-core cubes. */
export class TreasureMarkers {
  readonly geometry = new THREE.BoxGeometry(1, 1, 1);
  readonly material = new THREE.MeshBasicMaterial({ map: treasureMarkerTexture(), transparent: true, alphaTest: 0.4 });
  private static readonly SHINE = new THREE.Color(0xfffbe0);
  private time = 0;

  create(capacity: number): THREE.InstancedMesh {
    const mesh = new THREE.InstancedMesh(this.geometry, this.material, Math.max(1, capacity));
    mesh.count = 0;
    return mesh;
  }

  /** Rich golden shimmer on the exposed treasure core. */
  update(dt: number): void {
    this.time += dt;
    const k = 0.5 + 0.5 * Math.sin(this.time * Math.PI * 3.2);
    this.material.color.setRGB(1, 1, 1).lerp(TreasureMarkers.SHINE, k * 0.55);
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.map?.dispose();
    this.material.dispose();
  }
}
