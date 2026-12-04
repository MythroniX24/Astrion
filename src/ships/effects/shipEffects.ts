import * as THREE from 'three';
import type { QualityLevel } from '../../../shared/types/game';

interface ParticleSlot {
  active: boolean;
  cleared: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  age: number;
  maxAge: number;
  size: number;
  r: number;
  g: number;
  b: number;
}

export interface ProjectileSlot {
  active: boolean;
  cleared: boolean;
  ownerId: string;
  isPlayer: boolean;
  damage: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  age: number;
  maxAge: number;
  r: number;
  g: number;
  b: number;
}

interface HullDebrisSlot {
  active: boolean;
  cleared: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  rx: number;
  ry: number;
  rz: number;
  avx: number;
  avy: number;
  avz: number;
  scale: number;
  sx: number;
  sy: number;
  sz: number;
  massKg: number;
  dragCoeff: number;
  age: number;
  maxAge: number;
  r: number;
  g: number;
  b: number;
}

interface RealPartDebrisSlot {
  mesh: THREE.Group;
  vx: number;
  vy: number;
  vz: number;
  avx: number;
  avy: number;
  avz: number;
  massKg: number;
  dragCoeff: number;
  age: number;
  maxAge: number;
  trailAccum: number;
}

/**
 * Builds an irregular, bent, jagged torn-armor hull shard geometry (NEVER a plain cube/cuboid)
 * for secondary impact shrapnel plates.
 */
function createTornArmorShardGeometry(): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(-0.34, -0.26);
  shape.lineTo(0.08, -0.38);
  shape.lineTo(0.38, -0.14);
  shape.lineTo(0.28, 0.24);
  shape.lineTo(-0.06, 0.36);
  shape.lineTo(-0.36, 0.12);
  shape.closePath();

  const geom = new THREE.ExtrudeGeometry(shape, {
    depth: 0.06,
    bevelEnabled: true,
    bevelThickness: 0.015,
    bevelSize: 0.018,
    bevelSegments: 1,
  });
  geom.center();
  geom.rotateX(Math.PI / 2);

  // Bend & twist vertices slightly so every torn hull skin fragment looks sheared and crumpled
  const pos = geom.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const bendY = (x * x * 0.42) + (x * z * 0.35);
    pos.setY(i, y + bendY);
  }
  geom.computeVertexNormals();
  return geom;
}

const _dummy = new THREE.Object3D();
const _color = new THREE.Color();
const _dir = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);
const _negZ = new THREE.Vector3(0, 0, -1);
const _quat = new THREE.Quaternion();
const _spinQuat = new THREE.Quaternion();
const _spinEuler = new THREE.Euler();

/**
 * Zero-GC pooled InstancedMesh visual effects manager for engine exhaust particles,
 * high-speed boost streaks, plasma laser bolts, and combat impact explosions.
 */
export class ShipEffectsSystem {
  public readonly group = new THREE.Group();

  private readonly particles: ParticleSlot[] = [];
  private readonly particleCapacity: number;
  private particleCursor = 0;
  private activeOrDirtyParticles = 0;
  private readonly particleMesh: THREE.InstancedMesh;
  private readonly particleGeom: THREE.BufferGeometry;
  private readonly particleMat: THREE.MeshBasicMaterial;

  public readonly projectiles: ProjectileSlot[] = [];
  private readonly projectileCapacity = 160;
  private projectileCursor = 0;
  private activeOrDirtyProjectiles = 0;
  private readonly projectileCoreMesh: THREE.InstancedMesh;
  private readonly projectileCoreGeom: THREE.BufferGeometry;
  private readonly projectileCoreMat: THREE.MeshBasicMaterial;
  private readonly projectileGlowMesh: THREE.InstancedMesh;
  private readonly projectileGlowGeom: THREE.BufferGeometry;
  private readonly projectileGlowMat: THREE.MeshBasicMaterial;

  private readonly streakMesh: THREE.InstancedMesh;
  private readonly streakGeom: THREE.BufferGeometry;
  private readonly streakMat: THREE.MeshBasicMaterial;
  private readonly streakCount: number;
  private readonly streakOffsets: Float32Array;

  private readonly debrisSlots: HullDebrisSlot[] = [];
  private readonly debrisCapacity = 48;
  private debrisCursor = 0;
  private activeOrDirtyDebris = 0;
  private debrisLodTick = 0;
  private readonly debrisMesh: THREE.InstancedMesh;
  private readonly debrisGeom: THREE.BufferGeometry;
  private readonly debrisMat: THREE.MeshStandardMaterial;

  // Real detached 3D spacecraft sub-assemblies (cloned wings, tail fins, engine nacelles, cannons)
  private readonly realPartDebris: RealPartDebrisSlot[] = [];
  private readonly maxRealPartDebris = 18;

  constructor(quality: QualityLevel) {
    this.particleCapacity = quality === 'HIGH' ? 320 : quality === 'MEDIUM' ? 200 : 110;
    this.streakCount = quality === 'HIGH' ? 70 : quality === 'MEDIUM' ? 42 : 20;

    // 1. Pooled Particles (crisp fiery sparks, electrical welding arcs, plasma exhaust embers)
    this.particleGeom = new THREE.IcosahedronGeometry(0.12, 1);
    this.particleMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.86,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });
    this.particleMesh = new THREE.InstancedMesh(
      this.particleGeom,
      this.particleMat,
      this.particleCapacity
    );
    this.particleMesh.frustumCulled = false;

    for (let i = 0; i < this.particleCapacity; i++) {
      this.particles.push({
        active: false,
        cleared: true,
        x: 0,
        y: 0,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        age: 0,
        maxAge: 1,
        size: 0,
        r: 1,
        g: 1,
        b: 1,
      });
      _dummy.scale.set(0, 0, 0);
      _dummy.updateMatrix();
      this.particleMesh.setMatrixAt(i, _dummy.matrix);
      this.particleMesh.setColorAt(i, _color.setRGB(1, 1, 1));
    }
    this.particleMesh.instanceMatrix.needsUpdate = true;
    if (this.particleMesh.instanceColor) this.particleMesh.instanceColor.needsUpdate = true;
    this.group.add(this.particleMesh);

    // 2. Pooled AAA Dual-Layer Luminous Plasma Bolts (incandescent inner lance + wide glowing plasma sheath)
    this.projectileCoreGeom = new THREE.CylinderGeometry(0.18, 0.12, 22.0, 6);
    this.projectileCoreMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      blending: THREE.AdditiveBlending,
      transparent: true,
      opacity: 1.0,
      depthWrite: false,
      toneMapped: false,
    });
    this.projectileCoreMesh = new THREE.InstancedMesh(
      this.projectileCoreGeom,
      this.projectileCoreMat,
      this.projectileCapacity
    );
    this.projectileCoreMesh.frustumCulled = false;

    this.projectileGlowGeom = new THREE.CylinderGeometry(0.64, 0.34, 28.0, 6);
    this.projectileGlowMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      blending: THREE.AdditiveBlending,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
      toneMapped: false,
    });
    this.projectileGlowMesh = new THREE.InstancedMesh(
      this.projectileGlowGeom,
      this.projectileGlowMat,
      this.projectileCapacity
    );
    this.projectileGlowMesh.frustumCulled = false;

    for (let i = 0; i < this.projectileCapacity; i++) {
      this.projectiles.push({
        active: false,
        cleared: true,
        ownerId: '',
        isPlayer: false,
        damage: 18,
        x: 0,
        y: 0,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        age: 0,
        maxAge: 2.2,
        r: 0.25,
        g: 0.88,
        b: 1.0,
      });
      _dummy.scale.set(0, 0, 0);
      _dummy.updateMatrix();
      this.projectileCoreMesh.setMatrixAt(i, _dummy.matrix);
      this.projectileCoreMesh.setColorAt(i, _color.setRGB(1, 1, 1));
      this.projectileGlowMesh.setMatrixAt(i, _dummy.matrix);
      this.projectileGlowMesh.setColorAt(i, _color.setRGB(0.25, 0.88, 1));
    }
    this.projectileCoreMesh.instanceMatrix.needsUpdate = true;
    this.projectileGlowMesh.instanceMatrix.needsUpdate = true;
    if (this.projectileCoreMesh.instanceColor) this.projectileCoreMesh.instanceColor.needsUpdate = true;
    if (this.projectileGlowMesh.instanceColor) this.projectileGlowMesh.instanceColor.needsUpdate = true;
    this.group.add(this.projectileGlowMesh);
    this.group.add(this.projectileCoreMesh);

    // 3. High-Speed Starlight Speed Streaks around player ship
    this.streakGeom = new THREE.BoxGeometry(0.055, 0.055, 6.5);
    this.streakMat = new THREE.MeshBasicMaterial({
      color: 0xaadfff,
      transparent: true,
      opacity: 0.0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.streakMesh = new THREE.InstancedMesh(
      this.streakGeom,
      this.streakMat,
      this.streakCount
    );
    this.streakMesh.frustumCulled = false;
    this.streakOffsets = new Float32Array(this.streakCount * 3);
    for (let i = 0; i < this.streakCount; i++) {
      const angle = (i * 2.39996) % (Math.PI * 2);
      const rad = 8 + ((i * 19) % 24);
      this.streakOffsets[i * 3] = Math.cos(angle) * rad;
      this.streakOffsets[i * 3 + 1] = Math.sin(angle) * rad;
      this.streakOffsets[i * 3 + 2] = -((i * 13) % 90);
    }
    this.group.add(this.streakMesh);

    // 4. Pooled Physical Torn-Armor Shrapnel Shards (bent irregular metal plates, NEVER plain white cubes!)
    this.debrisGeom = createTornArmorShardGeometry();
    this.debrisMat = new THREE.MeshStandardMaterial({
      color: 0xb8c4d4,
      roughness: 0.54,
      metalness: 0.72,
    });
    this.debrisMesh = new THREE.InstancedMesh(
      this.debrisGeom,
      this.debrisMat,
      this.debrisCapacity
    );
    this.debrisMesh.frustumCulled = false;
    for (let i = 0; i < this.debrisCapacity; i++) {
      this.debrisSlots.push({
        active: false,
        cleared: true,
        x: 0,
        y: 0,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        rx: 0,
        ry: 0,
        rz: 0,
        avx: 0,
        avy: 0,
        avz: 0,
        scale: 1,
        sx: 1,
        sy: 1,
        sz: 1,
        massKg: 250,
        dragCoeff: 0.85,
        age: 0,
        maxAge: 8,
        r: 0.6,
        g: 0.65,
        b: 0.72,
      });
      _dummy.scale.set(0, 0, 0);
      _dummy.updateMatrix();
      this.debrisMesh.setMatrixAt(i, _dummy.matrix);
      this.debrisMesh.setColorAt(i, _color.setRGB(0.6, 0.65, 0.72));
    }
    this.debrisMesh.instanceMatrix.needsUpdate = true;
    if (this.debrisMesh.instanceColor) this.debrisMesh.instanceColor.needsUpdate = true;
    this.particleMesh.matrixAutoUpdate = false;
    this.particleMesh.updateMatrix();
    this.projectileCoreMesh.matrixAutoUpdate = false;
    this.projectileCoreMesh.updateMatrix();
    this.projectileGlowMesh.matrixAutoUpdate = false;
    this.projectileGlowMesh.updateMatrix();
    this.streakMesh.matrixAutoUpdate = false;
    this.streakMesh.updateMatrix();
    this.debrisMesh.matrixAutoUpdate = false;
    this.debrisMesh.updateMatrix();
    this.group.matrixAutoUpdate = false;
    this.group.updateMatrix();
    this.group.add(this.debrisMesh);
  }

  public spawnParticle(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    size: number,
    maxAge: number,
    colorHex: string | number
  ) {
    const slot = this.particles[this.particleCursor];
    this.particleCursor = (this.particleCursor + 1) % this.particleCapacity;
    _color.set(colorHex);
    slot.active = true;
    slot.cleared = false;
    this.activeOrDirtyParticles++;
    slot.x = x;
    slot.y = y;
    slot.z = z;
    slot.vx = vx;
    slot.vy = vy;
    slot.vz = vz;
    slot.age = 0;
    slot.maxAge = maxAge;
    slot.size = size;
    slot.r = _color.r;
    slot.g = _color.g;
    slot.b = _color.b;
  }

  public spawnExplosion(x: number, y: number, z: number, count = 20, colorA = '#ff9838', colorB = '#38d9ff') {
    for (let i = 0; i < count; i++) {
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(2 * Math.random() - 1);
      const spd = 25 + Math.random() * 85;
      const vx = Math.sin(phi) * Math.cos(theta) * spd;
      const vy = Math.sin(phi) * Math.sin(theta) * spd;
      const vz = Math.cos(phi) * spd;
      this.spawnParticle(
        x,
        y,
        z,
        vx,
        vy,
        vz,
        1.1 + Math.random() * 2.1,
        0.4 + Math.random() * 0.55,
        i % 3 === 0 ? colorB : colorA
      );
    }
  }

  public spawnCrashDebris(
    x: number,
    y: number,
    z: number,
    nx: number,
    ny: number,
    nz: number,
    isOcean: boolean
  ) {
    const count = isOcean ? 26 : 30;
    for (let i = 0; i < count; i++) {
      const spd = (isOcean ? 26 : 36) + Math.random() * 95;
      const rx = nx * 0.85 + (Math.random() - 0.5) * 1.4;
      const ry = ny * 0.85 + (Math.random() - 0.5) * 1.4;
      const rz = nz * 0.85 + (Math.random() - 0.5) * 1.4;
      const len = Math.hypot(rx, ry, rz) || 1;
      const color = isOcean
        ? i % 3 === 0
          ? '#e8fbff'
          : '#2fd8ff'
        : i % 3 === 0
        ? '#ffe066'
        : '#ff6422';
      this.spawnParticle(
        x,
        y,
        z,
        (rx / len) * spd,
        (ry / len) * spd,
        (rz / len) * spd,
        0.55 + Math.random() * 1.15,
        0.35 + Math.random() * 0.45,
        color
      );
    }
  }

  public spawnDetachedHullPiece(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    avx: number,
    avy: number,
    avz: number,
    scale: number,
    colorHex: string,
    geometryKind: 'wing-panel' | 'engine-nacelle' | 'armor-plate' | 'structural-strut' | 'cockpit-frame' = 'armor-plate',
    massKg = 240,
    dragCoeff = 0.88
  ) {
    const slot = this.debrisSlots[this.debrisCursor];
    this.debrisCursor = (this.debrisCursor + 1) % this.debrisCapacity;
    _color.set(colorHex);
    slot.active = true;
    slot.cleared = false;
    this.activeOrDirtyDebris++;
    slot.x = x;
    slot.y = y;
    slot.z = z;
    slot.vx = vx;
    slot.vy = vy;
    slot.vz = vz;
    slot.rx = Math.random() * Math.PI * 2;
    slot.ry = Math.random() * Math.PI * 2;
    slot.rz = Math.random() * Math.PI * 2;
    slot.avx = avx;
    slot.avy = avy;
    slot.avz = avz;
    slot.scale = scale;
    // Modest torn-armor shard proportions (major wings/tails/engines use real cloned 3D sub-assemblies!)
    if (geometryKind === 'wing-panel') {
      slot.sx = 1.15;
      slot.sy = 0.85;
      slot.sz = 1.05;
    } else if (geometryKind === 'engine-nacelle') {
      slot.sx = 0.85;
      slot.sy = 1.1;
      slot.sz = 0.95;
    } else if (geometryKind === 'structural-strut') {
      slot.sx = 0.52;
      slot.sy = 0.85;
      slot.sz = 1.45;
    } else if (geometryKind === 'cockpit-frame') {
      slot.sx = 0.95;
      slot.sy = 1.0;
      slot.sz = 1.1;
    } else {
      slot.sx = 0.9;
      slot.sy = 0.9;
      slot.sz = 0.95;
    }
    slot.massKg = Math.max(40, massKg);
    slot.dragCoeff = Math.max(0.2, dragCoeff);
    slot.age = 0;
    slot.maxAge = 7.5;
    // Slightly darken torn shrapnel so it reads as charred ripped armor skin rather than bright boxes
    slot.r = _color.r * 0.72;
    slot.g = _color.g * 0.72;
    slot.b = _color.b * 0.74;
  }

  /**
   * Spawns an authentic cloned 3D spacecraft sub-assembly (swept wing, canted tail fin,
   * cylindrical de Laval engine nacelle, weapon barrel, or prow) with true 6DOF momentum,
   * angular tumble, gravity, atmospheric drag, bounce collisions & live smoke/spark trails!
   */
  public spawnRealPartDebris(
    mesh: THREE.Group,
    worldPos: THREE.Vector3,
    worldQuat: THREE.Quaternion,
    vx: number,
    vy: number,
    vz: number,
    avx: number,
    avy: number,
    avz: number,
    massKg = 350,
    dragCoeff = 0.98
  ) {
    // Recycle oldest real part if pool cap reached
    while (this.realPartDebris.length >= this.maxRealPartDebris) {
      const oldest = this.realPartDebris.shift();
      if (oldest) this.removeAndDisposeRealPart(oldest);
    }

    mesh.position.copy(worldPos);
    mesh.quaternion.copy(worldQuat);
    mesh.scale.set(1, 1, 1);
    mesh.visible = true;
    mesh.matrixAutoUpdate = true;
    this.group.add(mesh);

    this.realPartDebris.push({
      mesh,
      vx,
      vy,
      vz,
      avx,
      avy,
      avz,
      massKg: Math.max(60, massKg),
      dragCoeff: Math.max(0.25, dragCoeff),
      age: 0,
      maxAge: 14.0,
      trailAccum: 0,
    });
  }

  private removeAndDisposeRealPart(slot: RealPartDebrisSlot) {
    this.group.remove(slot.mesh);
    const disposedMats = new Set<THREE.Material>();
    slot.mesh.traverse((child) => {
      if ((child as THREE.Mesh).isMesh) {
        const m = child as THREE.Mesh;
        if (m.userData?.ownedGeometry && m.geometry) {
          m.geometry.dispose();
        }
        if (m.userData?.ownedMaterial && m.material && !Array.isArray(m.material)) {
          if (!disposedMats.has(m.material)) {
            disposedMats.add(m.material);
            m.material.dispose();
          }
        }
      }
    });
  }

  public clearRealPartDebris() {
    while (this.realPartDebris.length > 0) {
      const slot = this.realPartDebris.pop();
      if (slot) this.removeAndDisposeRealPart(slot);
    }
  }

  /**
   * Emits localized, procedurally varied subsystem damage effects originating at the exact 3D
   * component anchor on the spacecraft (electrical arcs, plasma fuel vapor leaks, engine smoke, or impact sparks).
   */
  public spawnLocalizedSubsystemEffect(
    x: number,
    y: number,
    z: number,
    shipVx: number,
    shipVy: number,
    shipVz: number,
    kind: 'electrical-arc' | 'fuel-vapor' | 'engine-smoke' | 'impact-sparks',
    seedPhase = 0
  ) {
    const count = kind === 'impact-sparks' ? 5 : kind === 'electrical-arc' ? 3 : 2;
    for (let i = 0; i < count; i++) {
      const h1 = Math.sin(seedPhase * 12.9898 + i * 78.233) * 43758.5453;
      const u1 = h1 - Math.floor(h1);
      const u2 = ((h1 * 1.618) % 1 + 1) % 1;
      const u3 = ((h1 * 2.718) % 1 + 1) % 1;
      const spread = kind === 'electrical-arc' ? 24 : kind === 'impact-sparks' ? 32 : 11;
      const vx = shipVx * 0.75 + (u1 - 0.5) * spread;
      const vy = shipVy * 0.75 + (u2 - 0.35) * spread;
      const vz = shipVz * 0.75 + (u3 - 0.5) * spread;
      const color =
        kind === 'electrical-arc'
          ? i === 0
            ? '#ffffff'
            : '#38f2ff'
          : kind === 'fuel-vapor'
          ? '#6ee7ff'
          : kind === 'engine-smoke'
          ? u1 > 0.45
            ? '#ff6b26'
            : '#64748b'
          : u1 > 0.35
          ? '#ffb838'
          : '#fff3b0';
      const size =
        kind === 'electrical-arc'
          ? 0.28 + u2 * 0.28
          : kind === 'fuel-vapor'
          ? 0.36 + u1 * 0.34
          : 0.38 + u3 * 0.38;
      const life =
        kind === 'electrical-arc'
          ? 0.12 + u1 * 0.14
          : kind === 'fuel-vapor'
          ? 0.28 + u2 * 0.22
          : 0.26 + u3 * 0.22;
      this.spawnParticle(x, y, z, vx, vy, vz, size, life, color);
    }
  }

  public spawnTouchdownDust(
    x: number,
    y: number,
    z: number,
    nx: number,
    ny: number,
    nz: number,
    colorHex: string
  ) {
    for (let i = 0; i < 4; i++) {
      const spd = 8 + Math.random() * 18;
      const rx = nx * 0.45 + (Math.random() - 0.5) * 1.6;
      const ry = ny * 0.45 + (Math.random() - 0.5) * 1.6;
      const rz = nz * 0.45 + (Math.random() - 0.5) * 1.6;
      const len = Math.hypot(rx, ry, rz) || 1;
      this.spawnParticle(
        x + (Math.random() - 0.5) * 2.5,
        y + (Math.random() - 0.5) * 2.5,
        z + (Math.random() - 0.5) * 2.5,
        (rx / len) * spd,
        (ry / len) * spd,
        (rz / len) * spd,
        0.9 + Math.random() * 1.4,
        0.35 + Math.random() * 0.35,
        colorHex
      );
    }
  }

  public spawnMuzzleFlash(
    x: number,
    y: number,
    z: number,
    dx: number,
    dy: number,
    dz: number,
    colorHex = '#5cf0ff'
  ) {
    for (let i = 0; i < 6; i++) {
      const spread = i === 0 ? 4 : 22;
      const fwd = i === 0 ? 95 : 52 + i * 24;
      this.spawnParticle(
        x + dx * 0.5,
        y + dy * 0.5,
        z + dz * 0.5,
        dx * fwd + (Math.random() - 0.5) * spread,
        dy * fwd + (Math.random() - 0.5) * spread,
        dz * fwd + (Math.random() - 0.5) * spread,
        i === 0 ? 1.45 : 0.62 + Math.random() * 0.45,
        i === 0 ? 0.065 : 0.09 + Math.random() * 0.07,
        i < 2 ? '#ffffff' : colorHex
      );
    }
  }

  public spawnProjectile(
    ownerId: string,
    isPlayer: boolean,
    damage: number,
    ox: number,
    oy: number,
    oz: number,
    dx: number,
    dy: number,
    dz: number,
    speed: number,
    colorHex: string,
    inheritVx = 0,
    inheritVy = 0,
    inheritVz = 0
  ) {
    const slot = this.projectiles[this.projectileCursor];
    this.projectileCursor = (this.projectileCursor + 1) % this.projectileCapacity;
    _color.set(colorHex);
    slot.active = true;
    slot.cleared = false;
    this.activeOrDirtyProjectiles++;
    slot.ownerId = ownerId;
    slot.isPlayer = isPlayer;
    slot.damage = damage;
    slot.x = ox;
    slot.y = oy;
    slot.z = oz;
    slot.vx = dx * speed + inheritVx;
    slot.vy = dy * speed + inheritVy;
    slot.vz = dz * speed + inheritVz;
    slot.age = 0;
    slot.maxAge = isPlayer ? 2.1 : 2.5;
    slot.r = _color.r;
    slot.g = _color.g;
    slot.b = _color.b;
  }

  public update(
    dt: number,
    playerPos: THREE.Vector3,
    playerQuat: THREE.Quaternion,
    playerSpeed: number,
    isBoosting: boolean,
    travelVelocity?: { x: number; y: number; z: number },
    atmosphereFactor = 0,
    nearestPlanetEnv?: {
      center: { x: number; y: number; z: number };
      radius: number;
      gravity: number;
      airDensityKgM3: number;
    } | null
  ) {
    // 1. Update particles (fast-skipped when no particles are active or awaiting clear)
    if (this.activeOrDirtyParticles > 0) {
      let particleMatrixDirty = false;
      let particleColorDirty = false;
      let remainingParticles = 0;
      for (let i = 0; i < this.particleCapacity; i++) {
        const p = this.particles[i];
        if (!p.active) {
          if (!p.cleared) {
            p.cleared = true;
            _dummy.scale.set(0, 0, 0);
            _dummy.updateMatrix();
            this.particleMesh.setMatrixAt(i, _dummy.matrix);
            particleMatrixDirty = true;
          }
          continue;
        }
        p.age += dt;
        if (p.age >= p.maxAge) {
          p.active = false;
          p.cleared = true;
          _dummy.scale.set(0, 0, 0);
          _dummy.updateMatrix();
          this.particleMesh.setMatrixAt(i, _dummy.matrix);
          particleMatrixDirty = true;
          continue;
        }
        remainingParticles++;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.z += p.vz * dt;
        const life = 1 - p.age / p.maxAge;
        const s = p.size * life;
        _dummy.position.set(p.x, p.y, p.z);
        _dummy.rotation.set(p.age * 3, p.age * 2, 0);
        _dummy.scale.set(s, s, s);
        _dummy.updateMatrix();
        this.particleMesh.setMatrixAt(i, _dummy.matrix);
        this.particleMesh.setColorAt(i, _color.setRGB(p.r * life, p.g * life, p.b * life));
        particleMatrixDirty = true;
        particleColorDirty = true;
      }
      this.activeOrDirtyParticles = remainingParticles;
      this.particleMesh.visible = remainingParticles > 0;
      if (particleMatrixDirty) this.particleMesh.instanceMatrix.needsUpdate = true;
      if (particleColorDirty && this.particleMesh.instanceColor) {
        this.particleMesh.instanceColor.needsUpdate = true;
      }
    } else {
      this.particleMesh.visible = false;
    }

    // 2. Update dual-layer plasma bolts (fast-skipped when no projectiles are active or awaiting clear)
    if (this.activeOrDirtyProjectiles > 0) {
      let projMatrixDirty = false;
      let projColorDirty = false;
      let remainingProjectiles = 0;
      for (let i = 0; i < this.projectileCapacity; i++) {
        const pr = this.projectiles[i];
        if (!pr.active) {
          if (!pr.cleared) {
            pr.cleared = true;
            _dummy.scale.set(0, 0, 0);
            _dummy.updateMatrix();
            this.projectileCoreMesh.setMatrixAt(i, _dummy.matrix);
            this.projectileGlowMesh.setMatrixAt(i, _dummy.matrix);
            projMatrixDirty = true;
          }
          continue;
        }
        pr.age += dt;
        if (pr.age >= pr.maxAge) {
          pr.active = false;
          pr.cleared = true;
          _dummy.scale.set(0, 0, 0);
          _dummy.updateMatrix();
          this.projectileCoreMesh.setMatrixAt(i, _dummy.matrix);
          this.projectileGlowMesh.setMatrixAt(i, _dummy.matrix);
          projMatrixDirty = true;
          continue;
        }
        remainingProjectiles++;
        pr.x += pr.vx * dt;
        pr.y += pr.vy * dt;
        pr.z += pr.vz * dt;

        _dir.set(pr.vx, pr.vy, pr.vz).normalize();
        _quat.setFromUnitVectors(_up, _dir);
        const fade = pr.age > pr.maxAge * 0.8 ? 1 - (pr.age - pr.maxAge * 0.8) / (pr.maxAge * 0.2) : 1;
        const lengthStretch = pr.isPlayer ? 1.15 : 0.92;
        _dummy.position.set(pr.x, pr.y, pr.z);
        _dummy.quaternion.copy(_quat);
        _dummy.scale.set(fade, lengthStretch * fade, fade);
        _dummy.updateMatrix();
        this.projectileCoreMesh.setMatrixAt(i, _dummy.matrix);
        this.projectileCoreMesh.setColorAt(
          i,
          _color.setRGB(
            0.78 + pr.r * 0.22,
            0.78 + pr.g * 0.22,
            0.78 + pr.b * 0.22
          )
        );
        this.projectileGlowMesh.setMatrixAt(i, _dummy.matrix);
        this.projectileGlowMesh.setColorAt(i, _color.setRGB(pr.r, pr.g, pr.b));
        projMatrixDirty = true;
        projColorDirty = true;
      }
      this.activeOrDirtyProjectiles = remainingProjectiles;
      this.projectileCoreMesh.visible = remainingProjectiles > 0;
      this.projectileGlowMesh.visible = remainingProjectiles > 0;
      if (projMatrixDirty) {
        this.projectileCoreMesh.instanceMatrix.needsUpdate = true;
        this.projectileGlowMesh.instanceMatrix.needsUpdate = true;
      }
      if (projColorDirty) {
        if (this.projectileCoreMesh.instanceColor) this.projectileCoreMesh.instanceColor.needsUpdate = true;
        if (this.projectileGlowMesh.instanceColor) this.projectileGlowMesh.instanceColor.needsUpdate = true;
      }
    } else {
      this.projectileCoreMesh.visible = false;
      this.projectileGlowMesh.visible = false;
    }

    // 3. Velocity-aligned motion streaks (makes independent drift, high speed, boost & atmospheric entry tactile)
    const speedRatio = THREE.MathUtils.clamp((playerSpeed - 42) / 260, 0, 1);
    const atmoBoostAlpha = atmosphereFactor > 0.25 && playerSpeed > 60 ? atmosphereFactor * 0.24 : 0;
    const streakAlpha = Math.min(0.88, speedRatio * (isBoosting ? 0.84 : 0.46) + atmoBoostAlpha);
    const streaksVisible = streakAlpha > 0.015;
    this.streakMesh.visible = streaksVisible;
    if (streaksVisible) {
      this.streakMat.opacity = streakAlpha;
      if (atmosphereFactor > 0.45 && playerSpeed > 180) {
        this.streakMat.color.setHex(0xffc994); // Warm atmospheric entry plasma wisps
      } else if (isBoosting) {
        this.streakMat.color.setHex(0x66ebff);
      } else {
        this.streakMat.color.setHex(0xc4ebff);
      }
      // Orient streaks along actual travel velocity vector when moving (falls back to ship heading)
      let streakQuat = playerQuat;
      if (travelVelocity && playerSpeed > 18) {
        _dir.set(travelVelocity.x, travelVelocity.y, travelVelocity.z).normalize();
        // Streaks geometry stretches along Z, so align -Z with travel direction
        _quat.setFromUnitVectors(_negZ, _dir);
        streakQuat = _quat;
      }

      const advance = Math.max(90, playerSpeed * (isBoosting ? 1.55 : 1.1)) * dt;
      const lenScale = 0.55 + (playerSpeed / 290) * (isBoosting ? 2.9 : 1.45);
      for (let i = 0; i < this.streakCount; i++) {
        let lz = this.streakOffsets[i * 3 + 2] + advance;
        if (lz > 28) lz -= 122;
        this.streakOffsets[i * 3 + 2] = lz;

        _dir.set(this.streakOffsets[i * 3], this.streakOffsets[i * 3 + 1], lz).applyQuaternion(streakQuat);
        _dummy.position.copy(playerPos).add(_dir);
        _dummy.quaternion.copy(streakQuat);
        _dummy.scale.set(isBoosting ? 1.3 : 0.9, isBoosting ? 1.3 : 0.9, lenScale);
        _dummy.updateMatrix();
        this.streakMesh.setMatrixAt(i, _dummy.matrix);
      }
      this.streakMesh.instanceMatrix.needsUpdate = true;
    }

    // 4. Update physical tumbling detached spacecraft hull debris (with gravity, drag, surface collisions & distant LOD throttling)
    if (this.activeOrDirtyDebris > 0) {
      this.debrisLodTick = (this.debrisLodTick + 1) & 1;
      let debrisMatrixDirty = false;
      let debrisColorDirty = false;
      let remainingDebris = 0;
      const airRho = nearestPlanetEnv?.airDensityKgM3 ?? 0;

      for (let i = 0; i < this.debrisCapacity; i++) {
        const d = this.debrisSlots[i];
        if (!d.active) {
          if (!d.cleared) {
            d.cleared = true;
            _dummy.scale.set(0, 0, 0);
            _dummy.updateMatrix();
            this.debrisMesh.setMatrixAt(i, _dummy.matrix);
            debrisMatrixDirty = true;
          }
          continue;
        }
        d.age += dt;
        if (d.age >= d.maxAge) {
          d.active = false;
          d.cleared = true;
          _dummy.scale.set(0, 0, 0);
          _dummy.updateMatrix();
          this.debrisMesh.setMatrixAt(i, _dummy.matrix);
          debrisMatrixDirty = true;
          continue;
        }
        remainingDebris++;

        // Mobile LOD optimization: throttle physics & matrix updates for distant debris (> 650m from player)
        const distSqToPlayer =
          (d.x - playerPos.x) * (d.x - playerPos.x) +
          (d.y - playerPos.y) * (d.y - playerPos.y) +
          (d.z - playerPos.z) * (d.z - playerPos.z);
        const isDistant = distSqToPlayer > 650 * 650;
        if (isDistant && (i & 1) !== this.debrisLodTick) {
          continue;
        }
        const stepDt = isDistant ? dt * 2 : dt;

        // Planetary gravity & atmospheric drag on physical detached debris
        if (nearestPlanetEnv) {
          const pdx = d.x - nearestPlanetEnv.center.x;
          const pdy = d.y - nearestPlanetEnv.center.y;
          const pdz = d.z - nearestPlanetEnv.center.z;
          const pDist = Math.hypot(pdx, pdy, pdz) || 1;
          if (pDist < nearestPlanetEnv.radius * 3.8) {
            const nx = pdx / pDist;
            const ny = pdy / pDist;
            const nz = pdz / pDist;
            const gScale = (nearestPlanetEnv.radius * nearestPlanetEnv.radius) / (pDist * pDist);
            const gPull = nearestPlanetEnv.gravity * Math.min(1.2, gScale);
            d.vx -= nx * gPull * stepDt;
            d.vy -= ny * gPull * stepDt;
            d.vz -= nz * gPull * stepDt;

            // Surface impact collision bounce & friction when debris hits planetary ground/ocean
            const minSurfaceR = nearestPlanetEnv.radius + 1.5;
            if (pDist < minSurfaceR) {
              d.x = nearestPlanetEnv.center.x + nx * minSurfaceR;
              d.y = nearestPlanetEnv.center.y + ny * minSurfaceR;
              d.z = nearestPlanetEnv.center.z + nz * minSurfaceR;
              const vDotN = d.vx * nx + d.vy * ny + d.vz * nz;
              if (vDotN < 0) {
                d.vx = (d.vx - 1.38 * vDotN * nx) * 0.78;
                d.vy = (d.vy - 1.38 * vDotN * ny) * 0.78;
                d.vz = (d.vz - 1.38 * vDotN * nz) * 0.78;
                d.avx *= 0.72;
                d.avy *= 0.72;
                d.avz *= 0.72;
              }
            }
          }

          // Aerodynamic drag F_drag = 0.5 * rho * Cd * A * v^2 / mass
          if (airRho > 0.001) {
            const spd = Math.hypot(d.vx, d.vy, d.vz);
            if (spd > 0.5) {
              const refArea = d.scale * d.scale * 2.2;
              const dragDecel = Math.min(
                spd / stepDt * 0.75,
                (0.5 * airRho * d.dragCoeff * refArea * spd * spd) / Math.max(40, d.massKg)
              );
              const dragRatio = Math.max(0.15, 1 - (dragDecel / spd) * stepDt);
              d.vx *= dragRatio;
              d.vy *= dragRatio;
              d.vz *= dragRatio;
              const rotDamp = Math.max(0.5, 1 - airRho * 0.25 * stepDt);
              d.avx *= rotDamp;
              d.avy *= rotDamp;
              d.avz *= rotDamp;
            }
          }
        }

        d.x += d.vx * stepDt;
        d.y += d.vy * stepDt;
        d.z += d.vz * stepDt;
        d.rx += d.avx * stepDt;
        d.ry += d.avy * stepDt;
        d.rz += d.avz * stepDt;
        const shrink = d.age > d.maxAge * 0.78 ? 1 - (d.age - d.maxAge * 0.78) / (d.maxAge * 0.22) : 1;
        const sc = d.scale * Math.max(0.01, shrink);
        _dummy.position.set(d.x, d.y, d.z);
        _dummy.rotation.set(d.rx, d.ry, d.rz);
        _dummy.scale.set(sc * d.sx, sc * d.sy, sc * d.sz);
        _dummy.updateMatrix();
        this.debrisMesh.setMatrixAt(i, _dummy.matrix);
        this.debrisMesh.setColorAt(i, _color.setRGB(d.r, d.g, d.b));
        debrisMatrixDirty = true;
        debrisColorDirty = true;
      }
      this.activeOrDirtyDebris = remainingDebris;
      this.debrisMesh.visible = remainingDebris > 0;
      if (debrisMatrixDirty) this.debrisMesh.instanceMatrix.needsUpdate = true;
      if (debrisColorDirty && this.debrisMesh.instanceColor) {
        this.debrisMesh.instanceColor.needsUpdate = true;
      }
    } else {
      this.debrisMesh.visible = false;
    }

    // 5. Update Real Cloned 3D Detached Ship Parts (wings, tail fins, engine nacelles, cannons)
    if (this.realPartDebris.length > 0) {
      const airRhoReal = nearestPlanetEnv?.airDensityKgM3 ?? 0;
      for (let i = this.realPartDebris.length - 1; i >= 0; i--) {
        const rp = this.realPartDebris[i];
        rp.age += dt;
        if (rp.age >= rp.maxAge) {
          this.removeAndDisposeRealPart(rp);
          this.realPartDebris.splice(i, 1);
          continue;
        }

        const pos = rp.mesh.position;
        // Planetary gravity & atmospheric drag
        if (nearestPlanetEnv) {
          const pdx = pos.x - nearestPlanetEnv.center.x;
          const pdy = pos.y - nearestPlanetEnv.center.y;
          const pdz = pos.z - nearestPlanetEnv.center.z;
          const pDist = Math.hypot(pdx, pdy, pdz) || 1;
          if (pDist < nearestPlanetEnv.radius * 3.8) {
            const nx = pdx / pDist;
            const ny = pdy / pDist;
            const nz = pdz / pDist;
            const gScale = (nearestPlanetEnv.radius * nearestPlanetEnv.radius) / (pDist * pDist);
            const gPull = nearestPlanetEnv.gravity * Math.min(1.2, gScale);
            rp.vx -= nx * gPull * dt;
            rp.vy -= ny * gPull * dt;
            rp.vz -= nz * gPull * dt;

            const minSurfaceR = nearestPlanetEnv.radius + 2.2;
            if (pDist < minSurfaceR) {
              pos.set(
                nearestPlanetEnv.center.x + nx * minSurfaceR,
                nearestPlanetEnv.center.y + ny * minSurfaceR,
                nearestPlanetEnv.center.z + nz * minSurfaceR
              );
              const vDotN = rp.vx * nx + rp.vy * ny + rp.vz * nz;
              if (vDotN < 0) {
                rp.vx = (rp.vx - 1.35 * vDotN * nx) * 0.72;
                rp.vy = (rp.vy - 1.35 * vDotN * ny) * 0.72;
                rp.vz = (rp.vz - 1.35 * vDotN * nz) * 0.72;
                rp.avx *= 0.65;
                rp.avy *= 0.65;
                rp.avz *= 0.65;
              }
            }
          }

          if (airRhoReal > 0.001) {
            const spd = Math.hypot(rp.vx, rp.vy, rp.vz);
            if (spd > 0.5) {
              const refArea = 3.6;
              const dragDecel = Math.min(
                (spd / Math.max(0.001, dt)) * 0.7,
                (0.5 * airRhoReal * rp.dragCoeff * refArea * spd * spd) / rp.massKg
              );
              const dragRatio = Math.max(0.2, 1 - (dragDecel / spd) * dt);
              rp.vx *= dragRatio;
              rp.vy *= dragRatio;
              rp.vz *= dragRatio;
              const rotDamp = Math.max(0.55, 1 - airRhoReal * 0.22 * dt);
              rp.avx *= rotDamp;
              rp.avy *= rotDamp;
              rp.avz *= rotDamp;
            }
          }
        }

        pos.x += rp.vx * dt;
        pos.y += rp.vy * dt;
        pos.z += rp.vz * dt;

        // Smooth 3D rigid-body quaternion tumbling
        _spinEuler.set(rp.avx * dt, rp.avy * dt, rp.avz * dt);
        _spinQuat.setFromEuler(_spinEuler);
        rp.mesh.quaternion.premultiply(_spinQuat).normalize();

        // Fade/shrink cleanly only in final 18% of 14-second lifetime
        const fade = rp.age > rp.maxAge * 0.82 ? 1 - (rp.age - rp.maxAge * 0.82) / (rp.maxAge * 0.18) : 1;
        const sc = Math.max(0.01, fade);
        rp.mesh.scale.set(sc, sc, sc);

        // Emit crisp fiery spark & ember trail from the freshly snapped ship part during first 4.2s
        if (rp.age < 4.2) {
          rp.trailAccum += dt;
          if (rp.trailAccum >= 0.075) {
            rp.trailAccum = 0;
            const isFire = rp.age < 2.8 && Math.random() < 0.7;
            this.spawnParticle(
              pos.x + (Math.random() - 0.5) * 0.6,
              pos.y + (Math.random() - 0.5) * 0.6,
              pos.z + (Math.random() - 0.5) * 0.6,
              rp.vx * 0.35 + (Math.random() - 0.5) * 12,
              rp.vy * 0.35 + (Math.random() - 0.5) * 12,
              rp.vz * 0.35 + (Math.random() - 0.5) * 12,
              isFire ? 0.32 + Math.random() * 0.34 : 0.42 + Math.random() * 0.35,
              isFire ? 0.22 + Math.random() * 0.16 : 0.32 + Math.random() * 0.22,
              isFire ? (Math.random() > 0.35 ? '#ff6a1f' : '#ffe066') : '#64748b'
            );
          }
        }
      }
    }
  }

  public dispose() {
    this.clearRealPartDebris();
    this.particleGeom.dispose();
    this.particleMat.dispose();
    this.projectileCoreGeom.dispose();
    this.projectileCoreMat.dispose();
    this.projectileGlowGeom.dispose();
    this.projectileGlowMat.dispose();
    this.streakGeom.dispose();
    this.streakMat.dispose();
    this.debrisGeom.dispose();
    this.debrisMat.dispose();
  }
}
