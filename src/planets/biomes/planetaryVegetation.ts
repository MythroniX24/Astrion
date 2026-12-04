import * as THREE from 'three';
import {
  samplePlanetSurfaceConditions,
  samplePlanetSurfaceRadius,
} from '../../../shared/math/noise';
import type { PlanetConfig, QualityLevel } from '../../../shared/types/game';

const _upAxis = new THREE.Vector3(0, 1, 0);
const _xAxis = new THREE.Vector3(1, 0, 0);
const _normal = new THREE.Vector3();
const _tangentA = new THREE.Vector3();
const _tangentB = new THREE.Vector3();
const _sampleDir = new THREE.Vector3();
const _pos = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _spinQuat = new THREE.Quaternion();
const _scale = new THREE.Vector3();
const _mat = new THREE.Matrix4();
const _color = new THREE.Color();

function fastHash2(ix: number, iz: number, seed: number): number {
  let h = Math.imul(ix, 374761393) + Math.imul(iz, 668265263) + Math.imul(seed, 1597334677);
  h = (h ^ (h >>> 13)) >>> 0;
  h = Math.imul(h, 1274126177) >>> 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/**
 * Zero-GC pooled InstancedMesh Planetary Vegetation System.
 * Renders natural clustered forests & flora canopies strictly on habitable planets
 * (`hasVegetation === true`) when the camera descends below 1,150m surface altitude.
 * Never spawns vegetation on barren, volcanic, ice, desert, or gas/ice giant worlds!
 */
export class PlanetaryVegetationSystem {
  public readonly group = new THREE.Group();

  private readonly capacity: number;
  private readonly trunkGeom: THREE.CylinderGeometry;
  private readonly canopyGeom: THREE.ConeGeometry;
  private readonly trunkMat: THREE.MeshStandardMaterial;
  private readonly canopyMat: THREE.MeshStandardMaterial;
  private readonly trunkMesh: THREE.InstancedMesh;
  private readonly canopyMesh: THREE.InstancedMesh;

  private activePlanetId: string | null = null;
  private lastAnchorNormal = new THREE.Vector3(0, 0, 0);
  private activeCount = 0;

  constructor(quality: QualityLevel) {
    this.capacity = quality === 'HIGH' ? 280 : quality === 'MEDIUM' ? 160 : 80;
    this.group.name = 'planetary-vegetation';
    this.group.visible = false;

    // Tapered woody trunk anchored cleanly at y = 0..10
    this.trunkGeom = new THREE.CylinderGeometry(0.95, 1.75, 10.0, 5);
    this.trunkGeom.translate(0, 5.0, 0);

    // Sculpted layered-profile conifer/alien canopy perched on the trunk
    this.canopyGeom = new THREE.ConeGeometry(7.8, 22.0, 6);
    this.canopyGeom.translate(0, 18.5, 0);

    this.trunkMat = new THREE.MeshStandardMaterial({
      color: 0x4e3726,
      roughness: 0.94,
      metalness: 0.02,
    });
    this.canopyMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.86,
      metalness: 0.02,
    });

    this.trunkMesh = new THREE.InstancedMesh(this.trunkGeom, this.trunkMat, this.capacity);
    this.canopyMesh = new THREE.InstancedMesh(this.canopyGeom, this.canopyMat, this.capacity);
    this.trunkMesh.frustumCulled = false;
    this.canopyMesh.frustumCulled = false;
    this.trunkMesh.count = 0;
    this.canopyMesh.count = 0;

    this.group.add(this.trunkMesh);
    this.group.add(this.canopyMesh);
  }

  public getActiveTreeCount(): number {
    return this.activeCount;
  }

  /**
   * Updates the local instanced flora ring around the camera's sub-orbital ground track.
   * Re-samples only when entering a new habitable planet or moving > ~90m tangentially.
   */
  public update(cameraPos: THREE.Vector3, planets: readonly PlanetConfig[]) {
    let targetPlanet: PlanetConfig | null = null;
    let bestAlt = 1450;

    for (let i = 0; i < planets.length; i++) {
      const p = planets[i];
      // Strict ecological gating: NEVER spawn vegetation on non-habitable, volcanic, barren, or giant worlds!
      if (!p.hasVegetation || p.isGasOrIceGiant || p.hasLava) continue;
      const dx = cameraPos.x - p.position[0];
      const dy = cameraPos.y - p.position[1];
      const dz = cameraPos.z - p.position[2];
      const dist = Math.hypot(dx, dy, dz);
      const approxAlt = dist - p.radius;
      if (approxAlt < bestAlt) {
        bestAlt = approxAlt;
        targetPlanet = p;
      }
    }

    if (!targetPlanet) {
      if (this.group.visible) {
        this.group.visible = false;
        this.activeCount = 0;
        this.trunkMesh.count = 0;
        this.canopyMesh.count = 0;
        this.activePlanetId = null;
      }
      return;
    }

    const px = targetPlanet.position[0];
    const py = targetPlanet.position[1];
    const pz = targetPlanet.position[2];

    _normal.set(cameraPos.x - px, cameraPos.y - py, cameraPos.z - pz).normalize();
    // Always keep group anchored to the live orbiting planet center
    this.group.position.set(px, py, pz);
    this.group.visible = true;

    // Re-populate patch only when camera moves > ~90m along the planetary surface (or switched planets)
    const angularThreshold = 90 / Math.max(1000, targetPlanet.radius);
    const dotDiff = 1 - this.lastAnchorNormal.dot(_normal);
    if (
      this.activePlanetId === targetPlanet.id &&
      dotDiff < angularThreshold * angularThreshold * 0.5
    ) {
      return;
    }

    this.activePlanetId = targetPlanet.id;
    this.lastAnchorNormal.copy(_normal);

    // Construct stable local tangent frame on the planet sphere around camera sub-point
    const refAxis = Math.abs(_normal.y) < 0.92 ? _upAxis : _xAxis;
    _tangentA.crossVectors(refAxis, _normal).normalize();
    _tangentB.crossVectors(_normal, _tangentA).normalize();

    const meanTempK = targetPlanet.climate?.meanTempK ?? 288;
    const isSuperEarth = targetPlanet.biome === 'super-earth';
    const densityScale = targetPlanet.vegetationDensity ?? 0.75;
    const patchRadiusM = 1450;
    const gridSteps = Math.ceil(Math.sqrt(this.capacity * 1.85));
    const stepM = (patchRadiusM * 2) / gridSteps;
    const invR = 1 / Math.max(1000, targetPlanet.radius);

    let placed = 0;
    for (let gx = -gridSteps / 2; gx <= gridSteps / 2 && placed < this.capacity; gx++) {
      for (let gz = -gridSteps / 2; gz <= gridSteps / 2 && placed < this.capacity; gz++) {
        const jx = (fastHash2(gx + 31, gz + 17, targetPlanet.seed) - 0.5) * stepM * 0.85;
        const jz = (fastHash2(gx + 59, gz + 83, targetPlanet.seed + 19) - 0.5) * stepM * 0.85;
        const ox = gx * stepM + jx;
        const oz = gz * stepM + jz;
        if (ox * ox + oz * oz > patchRadiusM * patchRadiusM) continue;

        _sampleDir
          .copy(_normal)
          .addScaledVector(_tangentA, ox * invR)
          .addScaledVector(_tangentB, oz * invR)
          .normalize();

        const { surfaceRadius, sample } = samplePlanetSurfaceRadius(
          _sampleDir.x,
          _sampleDir.y,
          _sampleDir.z,
          targetPlanet.radius,
          targetPlanet.terrainHeight,
          targetPlanet.biome,
          targetPlanet.seed,
          targetPlanet.hasOcean
        );

        const cond = samplePlanetSurfaceConditions(
          _sampleDir.x,
          _sampleDir.y,
          _sampleDir.z,
          sample.elevation,
          sample.moisture,
          meanTempK,
          targetPlanet.hasOcean,
          Boolean(targetPlanet.hasLava),
          Boolean(targetPlanet.hasVegetation)
        );

        const spawnRoll = fastHash2(gx + 101, gz + 211, targetPlanet.seed + 43);
        if (cond.vegetationWeight * densityScale < 0.06 + spawnRoll * 0.22) continue;

        // Place tree flush onto planetary surface, aligned with local gravity up-normal
        _pos.copy(_sampleDir).multiplyScalar(surfaceRadius - 0.8);
        _quat.setFromUnitVectors(_upAxis, _sampleDir);
        const yawSpin = fastHash2(gx + 7, gz + 13, targetPlanet.seed + 71) * Math.PI * 2;
        _spinQuat.setFromAxisAngle(_upAxis, yawSpin);
        _quat.multiply(_spinQuat);

        const sizeVar = 0.82 + fastHash2(gx + 41, gz + 97, targetPlanet.seed + 113) * 0.65;
        const hVar = sizeVar * (0.85 + cond.vegetationWeight * 0.45);
        _scale.set(sizeVar, hVar, sizeVar);
        _mat.compose(_pos, _quat, _scale);

        this.trunkMesh.setMatrixAt(placed, _mat);
        this.canopyMesh.setMatrixAt(placed, _mat);

        // Biome-coherent foliage color variation (emerald forest vs alien teal-jade super-earth)
        const tintVar = fastHash2(gx + 151, gz + 199, targetPlanet.seed + 157);
        if (isSuperEarth) {
          _color.setRGB(0.08 + tintVar * 0.08, 0.34 + tintVar * 0.18, 0.24 + tintVar * 0.14);
        } else {
          _color.setRGB(0.08 + tintVar * 0.1, 0.31 + tintVar * 0.17, 0.09 + tintVar * 0.08);
        }
        this.canopyMesh.setColorAt(placed, _color);
        placed++;
      }
    }

    this.activeCount = placed;
    this.trunkMesh.count = placed;
    this.canopyMesh.count = placed;
    this.trunkMesh.instanceMatrix.needsUpdate = true;
    this.canopyMesh.instanceMatrix.needsUpdate = true;
    if (this.canopyMesh.instanceColor) {
      this.canopyMesh.instanceColor.needsUpdate = true;
    }
  }

  public dispose() {
    this.trunkGeom.dispose();
    this.canopyGeom.dispose();
    this.trunkMat.dispose();
    this.canopyMat.dispose();
  }
}
