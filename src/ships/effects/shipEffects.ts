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
  age: number;
  maxAge: number;
  r: number;
  g: number;
  b: number;
}

const _dummy = new THREE.Object3D();
const _color = new THREE.Color();
const _dir = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);
const _negZ = new THREE.Vector3(0, 0, -1);
const _quat = new THREE.Quaternion();

/**
 * Zero-GC pooled InstancedMesh visual effects manager for engine exhaust particles,
 * high-speed boost streaks, plasma laser bolts, and combat impact explosions.
 */
export class ShipEffectsSystem {
  public readonly group = new THREE.Group();

  private readonly particles: ParticleSlot[] = [];
  private readonly particleCapacity: number;
  private particleCursor = 0;
  private readonly particleMesh: THREE.InstancedMesh;
  private readonly particleGeom: THREE.BufferGeometry;
  private readonly particleMat: THREE.MeshBasicMaterial;

  public readonly projectiles: ProjectileSlot[] = [];
  private readonly projectileCapacity = 160;
  private projectileCursor = 0;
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
  private readonly debrisCapacity = 36;
  private debrisCursor = 0;
  private readonly debrisMesh: THREE.InstancedMesh;
  private readonly debrisGeom: THREE.BufferGeometry;
  private readonly debrisMat: THREE.MeshStandardMaterial;

  constructor(quality: QualityLevel) {
    this.particleCapacity = quality === 'HIGH' ? 320 : quality === 'MEDIUM' ? 200 : 110;
    this.streakCount = quality === 'HIGH' ? 70 : quality === 'MEDIUM' ? 42 : 20;

    // 1. Pooled Particles (sleek plasma exhaust sparks, boost trails, explosions, crash debris)
    this.particleGeom = new THREE.IcosahedronGeometry(0.24, 1);
    this.particleMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.78,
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

    // 4. Pooled Physical Detached Spacecraft Hull Debris (inherits ship linear & angular momentum!)
    this.debrisGeom = new THREE.BoxGeometry(1.45, 0.24, 1.95);
    this.debrisMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.42,
      metalness: 0.68,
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
        1.3 + Math.random() * 2.6,
        0.45 + Math.random() * 0.65,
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
    colorHex: string
  ) {
    const slot = this.debrisSlots[this.debrisCursor];
    this.debrisCursor = (this.debrisCursor + 1) % this.debrisCapacity;
    _color.set(colorHex);
    slot.active = true;
    slot.cleared = false;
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
    slot.age = 0;
    slot.maxAge = 8.5;
    slot.r = _color.r;
    slot.g = _color.g;
    slot.b = _color.b;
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
    atmosphereFactor = 0
  ) {
    // 1. Update particles (dirty-tracked so idle slots never trigger redundant matrix/GPU uploads)
    let particleMatrixDirty = false;
    let particleColorDirty = false;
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
    if (particleMatrixDirty) this.particleMesh.instanceMatrix.needsUpdate = true;
    if (particleColorDirty && this.particleMesh.instanceColor) {
      this.particleMesh.instanceColor.needsUpdate = true;
    }

    // 2. Update dual-layer plasma bolts (dirty-tracked zero-upload on idle frames)
    let projMatrixDirty = false;
    let projColorDirty = false;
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
    if (projMatrixDirty) {
      this.projectileCoreMesh.instanceMatrix.needsUpdate = true;
      this.projectileGlowMesh.instanceMatrix.needsUpdate = true;
    }
    if (projColorDirty) {
      if (this.projectileCoreMesh.instanceColor) this.projectileCoreMesh.instanceColor.needsUpdate = true;
      if (this.projectileGlowMesh.instanceColor) this.projectileGlowMesh.instanceColor.needsUpdate = true;
    }

    // 3. Velocity-aligned motion streaks (makes independent drift, high speed, boost & atmospheric entry tactile)
    const speedRatio = THREE.MathUtils.clamp((playerSpeed - 42) / 260, 0, 1);
    const atmoBoostAlpha = atmosphereFactor > 0.25 && playerSpeed > 60 ? atmosphereFactor * 0.24 : 0;
    const streakAlpha = Math.min(0.88, speedRatio * (isBoosting ? 0.84 : 0.46) + atmoBoostAlpha);
    this.streakMat.opacity = streakAlpha;
    if (atmosphereFactor > 0.45 && playerSpeed > 180) {
      this.streakMat.color.setHex(0xffc994); // Warm atmospheric entry plasma wisps
    } else if (isBoosting) {
      this.streakMat.color.setHex(0x66ebff);
    } else {
      this.streakMat.color.setHex(0xc4ebff);
    }
    if (streakAlpha > 0.015) {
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

    // 4. Update physical tumbling detached spacecraft hull debris
    let debrisMatrixDirty = false;
    let debrisColorDirty = false;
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
      d.x += d.vx * dt;
      d.y += d.vy * dt;
      d.z += d.vz * dt;
      d.rx += d.avx * dt;
      d.ry += d.avy * dt;
      d.rz += d.avz * dt;
      const shrink = d.age > d.maxAge * 0.78 ? 1 - (d.age - d.maxAge * 0.78) / (d.maxAge * 0.22) : 1;
      const sc = d.scale * Math.max(0.01, shrink);
      _dummy.position.set(d.x, d.y, d.z);
      _dummy.rotation.set(d.rx, d.ry, d.rz);
      _dummy.scale.set(sc, sc, sc);
      _dummy.updateMatrix();
      this.debrisMesh.setMatrixAt(i, _dummy.matrix);
      this.debrisMesh.setColorAt(i, _color.setRGB(d.r, d.g, d.b));
      debrisMatrixDirty = true;
      debrisColorDirty = true;
    }
    if (debrisMatrixDirty) this.debrisMesh.instanceMatrix.needsUpdate = true;
    if (debrisColorDirty && this.debrisMesh.instanceColor) {
      this.debrisMesh.instanceColor.needsUpdate = true;
    }
  }

  public dispose() {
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
