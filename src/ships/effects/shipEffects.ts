import * as THREE from 'three';
import type { QualityLevel } from '../../../shared/types/game';

interface ParticleSlot {
  active: boolean;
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

const _dummy = new THREE.Object3D();
const _color = new THREE.Color();
const _dir = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);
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
  private readonly projectileCapacity = 84;
  private projectileCursor = 0;
  private readonly projectileMesh: THREE.InstancedMesh;
  private readonly projectileGeom: THREE.BufferGeometry;
  private readonly projectileMat: THREE.MeshBasicMaterial;

  private readonly streakMesh: THREE.InstancedMesh;
  private readonly streakGeom: THREE.BufferGeometry;
  private readonly streakMat: THREE.MeshBasicMaterial;
  private readonly streakCount: number;
  private readonly streakOffsets: Float32Array;

  constructor(quality: QualityLevel) {
    this.particleCapacity = quality === 'HIGH' ? 260 : quality === 'MEDIUM' ? 160 : 90;
    this.streakCount = quality === 'HIGH' ? 70 : quality === 'MEDIUM' ? 42 : 20;

    // 1. Pooled Particles (sleek plasma exhaust sparks, boost trails, explosions)
    this.particleGeom = new THREE.IcosahedronGeometry(0.24, 1);
    this.particleMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.72,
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

    // 2. Pooled Laser Plasma Bolts
    this.projectileGeom = new THREE.CylinderGeometry(0.12, 0.12, 5.2, 6);
    this.projectileMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      blending: THREE.AdditiveBlending,
      transparent: true,
      opacity: 0.95,
      depthWrite: false,
      toneMapped: false,
    });
    this.projectileMesh = new THREE.InstancedMesh(
      this.projectileGeom,
      this.projectileMat,
      this.projectileCapacity
    );
    this.projectileMesh.frustumCulled = false;

    for (let i = 0; i < this.projectileCapacity; i++) {
      this.projectiles.push({
        active: false,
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
      this.projectileMesh.setMatrixAt(i, _dummy.matrix);
      this.projectileMesh.setColorAt(i, _color.setRGB(0.25, 0.88, 1));
    }
    this.projectileMesh.instanceMatrix.needsUpdate = true;
    if (this.projectileMesh.instanceColor) this.projectileMesh.instanceColor.needsUpdate = true;
    this.group.add(this.projectileMesh);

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
    colorHex: string
  ) {
    const slot = this.projectiles[this.projectileCursor];
    this.projectileCursor = (this.projectileCursor + 1) % this.projectileCapacity;
    _color.set(colorHex);
    slot.active = true;
    slot.ownerId = ownerId;
    slot.isPlayer = isPlayer;
    slot.damage = damage;
    slot.x = ox;
    slot.y = oy;
    slot.z = oz;
    slot.vx = dx * speed;
    slot.vy = dy * speed;
    slot.vz = dz * speed;
    slot.age = 0;
    slot.maxAge = 1.9;
    slot.r = _color.r;
    slot.g = _color.g;
    slot.b = _color.b;
  }

  public update(
    dt: number,
    playerPos: THREE.Vector3,
    playerQuat: THREE.Quaternion,
    playerSpeed: number,
    isBoosting: boolean
  ) {
    // 1. Update particles
    for (let i = 0; i < this.particleCapacity; i++) {
      const p = this.particles[i];
      if (!p.active) {
        _dummy.scale.set(0, 0, 0);
        _dummy.updateMatrix();
        this.particleMesh.setMatrixAt(i, _dummy.matrix);
        continue;
      }
      p.age += dt;
      if (p.age >= p.maxAge) {
        p.active = false;
        _dummy.scale.set(0, 0, 0);
        _dummy.updateMatrix();
        this.particleMesh.setMatrixAt(i, _dummy.matrix);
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
    }
    this.particleMesh.instanceMatrix.needsUpdate = true;
    if (this.particleMesh.instanceColor) this.particleMesh.instanceColor.needsUpdate = true;

    // 2. Update projectiles
    for (let i = 0; i < this.projectileCapacity; i++) {
      const pr = this.projectiles[i];
      if (!pr.active) {
        _dummy.scale.set(0, 0, 0);
        _dummy.updateMatrix();
        this.projectileMesh.setMatrixAt(i, _dummy.matrix);
        continue;
      }
      pr.age += dt;
      if (pr.age >= pr.maxAge) {
        pr.active = false;
        _dummy.scale.set(0, 0, 0);
        _dummy.updateMatrix();
        this.projectileMesh.setMatrixAt(i, _dummy.matrix);
        continue;
      }
      pr.x += pr.vx * dt;
      pr.y += pr.vy * dt;
      pr.z += pr.vz * dt;

      _dir.set(pr.vx, pr.vy, pr.vz).normalize();
      _quat.setFromUnitVectors(_up, _dir);
      _dummy.position.set(pr.x, pr.y, pr.z);
      _dummy.quaternion.copy(_quat);
      _dummy.scale.set(1, 1, 1);
      _dummy.updateMatrix();
      this.projectileMesh.setMatrixAt(i, _dummy.matrix);
      this.projectileMesh.setColorAt(i, _color.setRGB(pr.r, pr.g, pr.b));
    }
    this.projectileMesh.instanceMatrix.needsUpdate = true;
    if (this.projectileMesh.instanceColor) this.projectileMesh.instanceColor.needsUpdate = true;

    // 3. Update speed-streak warp lines around ship driven by real velocity & afterburner state
    const speedRatio = THREE.MathUtils.clamp((playerSpeed - 65) / 280, 0, 1);
    const streakAlpha = speedRatio * (isBoosting ? 0.78 : 0.42);
    this.streakMat.opacity = streakAlpha;
    if (isBoosting) {
      this.streakMat.color.setHex(0x66ebff);
    } else {
      this.streakMat.color.setHex(0xbbe6ff);
    }
    if (streakAlpha > 0.015) {
      const advance = Math.max(95, playerSpeed * (isBoosting ? 1.45 : 1.05)) * dt;
      const lenScale = 0.55 + (playerSpeed / 310) * (isBoosting ? 2.6 : 1.35);
      for (let i = 0; i < this.streakCount; i++) {
        let lz = this.streakOffsets[i * 3 + 2] + advance;
        if (lz > 26) lz -= 118;
        this.streakOffsets[i * 3 + 2] = lz;

        _dir.set(this.streakOffsets[i * 3], this.streakOffsets[i * 3 + 1], lz).applyQuaternion(playerQuat);
        _dummy.position.copy(playerPos).add(_dir);
        _dummy.quaternion.copy(playerQuat);
        _dummy.scale.set(isBoosting ? 1.25 : 0.9, isBoosting ? 1.25 : 0.9, lenScale);
        _dummy.updateMatrix();
        this.streakMesh.setMatrixAt(i, _dummy.matrix);
      }
      this.streakMesh.instanceMatrix.needsUpdate = true;
    }
  }

  public dispose() {
    this.particleGeom.dispose();
    this.particleMat.dispose();
    this.projectileGeom.dispose();
    this.projectileMat.dispose();
    this.streakGeom.dispose();
    this.streakMat.dispose();
  }
}
