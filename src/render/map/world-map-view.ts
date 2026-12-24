import * as THREE from 'three';
import { VoxelGrid } from '../../core/grid';
import { paletteHex } from '../../core/palette';
import type { Level, Vec3 } from '../../core/types';
import { FOG_BAND, MAP_ELEVATION, NO_FOG, tilePx } from './camera';
import { MAP_HALF_WIDTH, type MapLayout, PATH_Y } from './layout';
import { buildClouds, buildTerrain, type MapMesh } from './terrain';
import { mapTheme } from './themes';

/** Largest extent of the floating shape (tiles). */
const FORM_SIZE = 2.7;
/** Gap between pad and floating shape (tiles). */
const FORM_LIFT = 1.35;
const BOB = 0.14;
const TURN_PER_SECOND = 0.6;
const CAMERA_DISTANCE = 120;

/** What one frame of the map shows. */
export interface MapFrame {
  /** v in the middle of the screen. */
  readonly centerV: number;
  /** v where the fog begins; `NO_FOG` for none. */
  readonly fogEdge: number;
  /** Ground position of the floating shape, extra height and scale (0..1); null hides it. */
  readonly form: { readonly pos: Vec3; readonly lift: number; readonly scale: number } | null;
}

const VERTEX = `
attribute vec3 tint;
attribute float glow;
varying vec3 vTint;
varying float vGlow;
varying vec2 vMap;
void main() {
  vTint = tint;
  vGlow = glow;
  vec4 world = modelMatrix * vec4(position, 1.0);
  vMap = vec2(world.x - world.z, -world.x - world.z) * 0.70710678;
  gl_Position = projectionMatrix * viewMatrix * world;
}`;

const FRAGMENT = `
uniform vec3 fogColor;
uniform float fogEdge;
uniform float fogBand;
uniform float time;
uniform float halfWidth;
varying vec3 vTint;
varying float vGlow;
varying vec2 vMap;
float hash(vec2 p) { p = fract(p * vec2(0.1031, 0.1130)); p += dot(p, p.yx + 33.33); return fract((p.x + p.y) * p.x); }
float noise(vec2 p) {
  vec2 i = floor(p); vec2 f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
void main() {
  vec3 color = vTint;
  if (vGlow > 0.0) {
    float wave = noise(vMap * vec2(1.3, 2.2) + vec2(time * 0.35, time * 0.2));
    color += vGlow * 0.22 * smoothstep(0.62, 0.86, wave);
  }
  float n = noise(vMap * 0.45 + vec2(time * 0.12, 0.0)) * 0.65 + noise(vMap * 1.1 - vec2(time * 0.09, 0.0)) * 0.35;
  float fog = smoothstep(fogEdge, fogEdge + fogBand, vMap.y + (n - 0.5) * 3.0);
  fog = max(fog, smoothstep(halfWidth - 3.0, halfWidth - 0.5, abs(vMap.x)));
  gl_FragColor = vec4(mix(color, fogColor * (0.93 + 0.14 * n), fog), 1.0);
}`;

/**
 * 3D view of a world map: static voxel terrain (one draw call), fog, clouds at the fog's edge and the
 * floating shape of the current level. Shares the renderer with the game view.
 */
export class WorldMapView {
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 1, CAMERA_DISTANCE * 2.5);
  private readonly uniforms = {
    fogColor: { value: new THREE.Vector3() },
    fogEdge: { value: NO_FOG },
    fogBand: { value: FOG_BAND },
    time: { value: 0 },
    halfWidth: { value: MAP_HALF_WIDTH },
  };
  private readonly terrainMaterial = new THREE.ShaderMaterial({ uniforms: this.uniforms, vertexShader: VERTEX, fragmentShader: FRAGMENT });
  /** Clouds use the same shader with a fog edge of their own that never reaches them. */
  private readonly cloudMaterial = new THREE.ShaderMaterial({
    uniforms: { ...this.uniforms, fogEdge: { value: NO_FOG } },
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
  });
  private readonly background = new THREE.Color();
  private readonly terrain = new THREE.Mesh(new THREE.BufferGeometry(), this.terrainMaterial);
  private readonly clouds = new THREE.Mesh(new THREE.BufferGeometry(), this.cloudMaterial);
  private readonly form = new THREE.Group();
  private readonly formSpin = new THREE.Group();
  private readonly formGeometry = new THREE.BoxGeometry(0.94, 0.94, 0.94);
  private readonly formMaterial = new THREE.MeshLambertMaterial();
  private formMesh: THREE.InstancedMesh | null = null;
  /** Scale that fits the shape into FORM_SIZE, and its half height after scaling. */
  private formScale = 1;
  private formHalfHeight = 1;
  private readonly shadow = new THREE.Mesh(
    new THREE.CircleGeometry(0.62, 32).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: 0x1a1430, transparent: true, opacity: 0.35, depthWrite: false }),
  );
  private readonly ring = new THREE.Mesh(
    new THREE.RingGeometry(0.86, 1, 48).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, depthWrite: false }),
  );
  private worldId = 0;
  private formLevelId: number | null = null;
  private width = 1;
  private height = 1;
  private time = 0;

  constructor(private readonly renderer: THREE.WebGLRenderer) {
    this.scene.background = this.background;
    this.terrain.frustumCulled = this.clouds.frustumCulled = false;
    this.form.add(this.formSpin);
    const sun = new THREE.DirectionalLight(0xffffff, 2.4);
    sun.position.set(3, 6, 0.5);
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x9a90b8, 1.7), sun, this.terrain, this.clouds, this.form, this.shadow, this.ring);
  }

  /** Shows the map of `layout`; keeps the built terrain while the world stays the same. */
  setWorld(layout: MapLayout): void {
    if (layout.worldId === this.worldId) return;
    this.worldId = layout.worldId;
    const theme = mapTheme(layout.worldId);
    this.background.setHex(theme.fog);
    this.uniforms.fogColor.value.set(((theme.fog >> 16) & 255) / 255, ((theme.fog >> 8) & 255) / 255, (theme.fog & 255) / 255);
    setGeometry(this.terrain, buildTerrain(layout, theme));
    setGeometry(this.clouds, buildClouds(theme, layout.worldId, MAP_HALF_WIDTH));
  }

  /** Shape that floats over the current place: the surface cubes of `level` in the colours of the shown world. */
  setForm(level: Level): void {
    if (this.formLevelId === level.id) return;
    this.formLevelId = level.id;
    if (this.formMesh) {
      this.formSpin.remove(this.formMesh);
      this.formMesh.dispose();
    }
    const { size } = level;
    const palette = paletteHex(this.worldId).map((hex) => new THREE.Color(hex));
    const cells: { x: number; y: number; z: number; color: THREE.Color }[] = [];
    const grid = VoxelGrid.fromLevel(level);
    grid.forEachSurfaceCell(null, (_i, x, y, z, color) => {
      cells.push({ x, y, z, color: palette[color]! });
    });
    const mesh = new THREE.InstancedMesh(this.formGeometry, this.formMaterial, Math.max(1, cells.length));
    const matrix = new THREE.Matrix4();
    cells.forEach((c, i) => {
      mesh.setMatrixAt(i, matrix.makeTranslation(c.x + 0.5 - size.x / 2, c.y + 0.5 - size.y / 2, c.z + 0.5 - size.z / 2));
      mesh.setColorAt(i, c.color);
    });
    mesh.count = cells.length;
    mesh.frustumCulled = false;
    this.formScale = FORM_SIZE / Math.max(size.y, Math.hypot(size.x, size.z));
    this.formHalfHeight = (size.y * this.formScale) / 2;
    this.formMesh = mesh;
    this.formSpin.add(mesh);
  }

  resize(width: number, height: number): void {
    this.width = Math.max(1, width);
    this.height = Math.max(1, height);
    const px = tilePx(this.width);
    this.camera.right = this.width / 2 / px;
    this.camera.left = -this.camera.right;
    this.camera.top = this.height / 2 / px;
    this.camera.bottom = -this.camera.top;
    this.camera.updateProjectionMatrix();
  }

  /** Draws one frame; `dt` in seconds moves water, fog and the floating shape. `draw = false` skips WebGL. */
  render(frame: MapFrame, dt: number, draw = true): void {
    this.time += dt;
    this.uniforms.time.value = this.time;
    this.uniforms.fogEdge.value = frame.fogEdge;
    const back = -frame.centerV * Math.SQRT1_2;
    const flat = CAMERA_DISTANCE * Math.cos(MAP_ELEVATION) * Math.SQRT1_2;
    this.camera.position.set(back + flat, PATH_Y + CAMERA_DISTANCE * Math.sin(MAP_ELEVATION), back + flat);
    this.camera.lookAt(back, PATH_Y, back);

    this.clouds.visible = frame.fogEdge < NO_FOG;
    const cloudV = -(frame.fogEdge + FOG_BAND * 0.75) * Math.SQRT1_2;
    const sway = Math.sin(this.time * 0.25) * 0.8 * Math.SQRT1_2;
    this.clouds.position.set(cloudV + sway, Math.sin(this.time * 0.6) * 0.1, cloudV - sway);

    const { form } = frame;
    this.form.visible = this.shadow.visible = this.ring.visible = form !== null && form.scale > 0;
    if (form) this.placeForm(form.pos, form.lift, form.scale);
    if (draw) this.renderer.render(this.scene, this.camera);
  }

  private placeForm(pos: Vec3, lift: number, scale: number): void {
    const bob = Math.sin(this.time * 1.9) * BOB;
    this.form.position.set(pos.x, pos.y + (FORM_LIFT + this.formHalfHeight + bob) * scale + lift, pos.z);
    this.formSpin.rotation.y = this.time * TURN_PER_SECOND;
    this.formSpin.scale.setScalar(this.formScale * scale);
    // The shadow shrinks and fades with the height.
    const near = Math.max(0, 1 - lift / 4) * scale;
    this.shadow.position.set(pos.x, pos.y + 0.135, pos.z);
    this.shadow.scale.setScalar(Math.max(0.01, near * (1 - bob * 0.6)));
    const pulse = (this.time * 0.55) % 1;
    this.ring.position.set(pos.x, pos.y + 0.14, pos.z);
    this.ring.scale.setScalar(0.8 + pulse * 1.1);
    this.ring.material.opacity = 0.85 * (1 - pulse) * near;
  }
}

function setGeometry(target: THREE.Mesh, mesh: MapMesh): void {
  target.geometry.dispose();
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(mesh.positions, 3));
  geometry.setAttribute('tint', new THREE.BufferAttribute(mesh.colors, 3));
  geometry.setAttribute('glow', new THREE.BufferAttribute(mesh.glow, 1));
  target.geometry = geometry;
}
