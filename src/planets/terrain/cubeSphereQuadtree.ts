import * as THREE from 'three';
import { samplePlanetElevationOnly, samplePlanetSurfaceRadius } from '../../../shared/math/noise';
import type { PlanetConfig, QualityLevel } from '../../../shared/types/game';
import { evaluateBiomeColorInto, type RGB } from '../biomes/biomeColors';

const _biomeScratch: RGB = { r: 0, g: 0, b: 0 };

export interface CubeFaceBasis {
  id: number;
  normal: [number, number, number];
  axisU: [number, number, number];
  axisV: [number, number, number];
}

/**
 * Six canonical cube faces with right-handed tangent axes (axisU x axisV === +normal).
 */
export const CUBE_FACE_BASES: CubeFaceBasis[] = [
  { id: 0, normal: [0, 1, 0], axisU: [1, 0, 0], axisV: [0, 0, -1] }, // +Y
  { id: 1, normal: [0, -1, 0], axisU: [1, 0, 0], axisV: [0, 0, 1] }, // -Y
  { id: 2, normal: [1, 0, 0], axisU: [0, 0, -1], axisV: [0, 1, 0] }, // +X
  { id: 3, normal: [-1, 0, 0], axisU: [0, 0, 1], axisV: [0, 1, 0] }, // -X
  { id: 4, normal: [0, 0, 1], axisU: [1, 0, 0], axisV: [0, 1, 0] }, // +Z
  { id: 5, normal: [0, 0, -1], axisU: [-1, 0, 0], axisV: [0, 1, 0] }, // -Z
];

/**
 * Shared immutable index buffer cache per patch resolution.
 * Every cube-sphere terrain patch (main grid + 4 downward skirts) has identical topology,
 * eliminating ~95% of index buffer allocations and GPU memory duplication.
 */
const sharedIndexCache = new Map<number, THREE.Uint16BufferAttribute>();

function getSharedPatchIndexAttribute(resolution: number): THREE.Uint16BufferAttribute {
  const existing = sharedIndexCache.get(resolution);
  if (existing) return existing;

  const vertsPerSide = resolution + 1;
  const mainCount = vertsPerSide * vertsPerSide;
  const indices: number[] = [];

  // Main patch grid triangles (outward CCW winding: axisU x axisV = +normal)
  for (let iy = 0; iy < resolution; iy++) {
    for (let ix = 0; ix < resolution; ix++) {
      const a = iy * vertsPerSide + ix;
      const b = a + 1;
      const c = a + vertsPerSide;
      const d = c + 1;
      indices.push(a, b, c);
      indices.push(b, d, c);
    }
  }

  let skirtCursor = mainCount;
  const appendSkirtIndices = (borderIndices: number[], reverse: boolean) => {
    const start = skirtCursor;
    skirtCursor += borderIndices.length;
    for (let i = 0; i < borderIndices.length - 1; i++) {
      const a = borderIndices[i];
      const b = borderIndices[i + 1];
      const sa = start + i;
      const sb = start + i + 1;
      if (reverse) {
        indices.push(a, b, sb, a, sb, sa);
      } else {
        indices.push(a, sa, sb, a, sb, b);
      }
    }
  };

  const bottomEdge: number[] = [];
  const topEdge: number[] = [];
  const leftEdge: number[] = [];
  const rightEdge: number[] = [];
  for (let i = 0; i < vertsPerSide; i++) {
    bottomEdge.push(i);
    topEdge.push(resolution * vertsPerSide + i);
    leftEdge.push(i * vertsPerSide);
    rightEdge.push(i * vertsPerSide + resolution);
  }

  appendSkirtIndices(bottomEdge, false);
  appendSkirtIndices(topEdge, true);
  appendSkirtIndices(leftEdge, true);
  appendSkirtIndices(rightEdge, false);

  const attr = new THREE.Uint16BufferAttribute(new Uint16Array(indices), 1);
  sharedIndexCache.set(resolution, attr);
  return attr;
}

/**
 * Spherified cube projection: maps a cube surface point (x, y, z) in [-1, 1]^3
 * onto the unit sphere with drastically lower corner distortion than simple normalize.
 */
export function cubePointToUnitSphere(x: number, y: number, z: number): [number, number, number] {
  const x2 = x * x;
  const y2 = y * y;
  const z2 = z * z;
  const sx = x * Math.sqrt(Math.max(0, 1 - y2 * 0.5 - z2 * 0.5 + (y2 * z2) / 3));
  const sy = y * Math.sqrt(Math.max(0, 1 - z2 * 0.5 - x2 * 0.5 + (z2 * x2) / 3));
  const sz = z * Math.sqrt(Math.max(0, 1 - x2 * 0.5 - y2 * 0.5 + (x2 * y2) / 3));
  const len = Math.hypot(sx, sy, sz) || 1;
  return [sx / len, sy / len, sz / len];
}

export function faceUvToUnitSphere(
  face: CubeFaceBasis,
  u: number, // -1..1
  v: number // -1..1
): [number, number, number] {
  const cx = face.normal[0] + face.axisU[0] * u + face.axisV[0] * v;
  const cy = face.normal[1] + face.axisU[1] * u + face.axisV[1] * v;
  const cz = face.normal[2] + face.axisU[2] * u + face.axisV[2] * v;
  return cubePointToUnitSphere(cx, cy, cz);
}

let _scratchUnitNormals = new Float32Array(0);

/**
 * Generates a single stitched cube-sphere terrain patch with downward edge skirts
 * using a shared precomputed Uint16 index buffer and zero-GC biome palette lookups.
 */
export function buildCubeSpherePatchGeometry(
  planet: PlanetConfig,
  face: CubeFaceBasis,
  uMin: number,
  uMax: number,
  vMin: number,
  vMax: number,
  resolution: number,
  depth: number
): THREE.BufferGeometry {
  const vertsPerSide = resolution + 1;
  const mainCount = vertsPerSide * vertsPerSide;
  const skirtEdgeVerts = vertsPerSide * 4;
  const totalVerts = mainCount + skirtEdgeVerts;

  const positions = new Float32Array(totalVerts * 3);
  const colors = new Float32Array(totalVerts * 3);
  const uvs = new Float32Array(totalVerts * 2);

  if (_scratchUnitNormals.length < mainCount * 3) {
    _scratchUnitNormals = new Float32Array(mainCount * 3);
  }
  const unitNormals = _scratchUnitNormals;
  const skirtDepth = Math.max(4, (planet.radius * 0.032) / Math.pow(1.75, depth));

  for (let iy = 0; iy < vertsPerSide; iy++) {
    const ty = iy / resolution;
    const v = vMin + (vMax - vMin) * ty;
    for (let ix = 0; ix < vertsPerSide; ix++) {
      const tx = ix / resolution;
      const u = uMin + (uMax - uMin) * tx;
      const idx = iy * vertsPerSide + ix;

      const [nx, ny, nz] = faceUvToUnitSphere(face, u, v);
      // Underwater ocean basins dip strictly below planet.radius so the ocean sphere has zero Z-fighting
      const { surfaceRadius, sample } = samplePlanetSurfaceRadius(
        nx,
        ny,
        nz,
        planet.radius,
        planet.terrainHeight,
        planet.biome,
        planet.seed,
        false
      );

      positions[idx * 3] = nx * surfaceRadius;
      positions[idx * 3 + 1] = ny * surfaceRadius;
      positions[idx * 3 + 2] = nz * surfaceRadius;

      unitNormals[idx * 3] = nx;
      unitNormals[idx * 3 + 1] = ny;
      unitNormals[idx * 3 + 2] = nz;

      evaluateBiomeColorInto(
        planet.biome,
        sample.elevation,
        sample.moisture,
        sample.ridge,
        Math.abs(ny),
        _biomeScratch
      );
      colors[idx * 3] = _biomeScratch.r;
      colors[idx * 3 + 1] = _biomeScratch.g;
      colors[idx * 3 + 2] = _biomeScratch.b;

      uvs[idx * 2] = (u + 1) * 0.5;
      uvs[idx * 2 + 1] = (v + 1) * 0.5;
    }
  }

  let skirtCursor = mainCount;
  const writeSkirtVertex = (src: number) => {
    const dst = skirtCursor++;
    const nx = unitNormals[src * 3];
    const ny = unitNormals[src * 3 + 1];
    const nz = unitNormals[src * 3 + 2];
    positions[dst * 3] = positions[src * 3] - nx * skirtDepth;
    positions[dst * 3 + 1] = positions[src * 3 + 1] - ny * skirtDepth;
    positions[dst * 3 + 2] = positions[src * 3 + 2] - nz * skirtDepth;

    colors[dst * 3] = colors[src * 3] * 0.85;
    colors[dst * 3 + 1] = colors[src * 3 + 1] * 0.85;
    colors[dst * 3 + 2] = colors[src * 3 + 2] * 0.85;

    uvs[dst * 2] = uvs[src * 2];
    uvs[dst * 2 + 1] = uvs[src * 2 + 1];
  };

  // Bottom edge
  for (let i = 0; i < vertsPerSide; i++) writeSkirtVertex(i);
  // Top edge
  for (let i = 0; i < vertsPerSide; i++) writeSkirtVertex(resolution * vertsPerSide + i);
  // Left edge
  for (let i = 0; i < vertsPerSide; i++) writeSkirtVertex(i * vertsPerSide);
  // Right edge
  for (let i = 0; i < vertsPerSide; i++) writeSkirtVertex(i * vertsPerSide + resolution);

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geom.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geom.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geom.setIndex(getSharedPatchIndexAttribute(resolution));
  geom.computeVertexNormals();

  // Stitch seamless continuous spherical-gradient normals across cube-face & LOD borders
  // Uses fast elevation-only sampler (~25% fewer noise octaves, bit-identical surface height)
  const normalAttr = geom.getAttribute('normal') as THREE.BufferAttribute;
  const eps = 0.008 / Math.pow(1.6, depth);

  const computeSeamlessNormal = (nx: number, ny: number, nz: number): [number, number, number] => {
    if (planet.biome === 'gas-giant') {
      return [nx, ny, nz];
    }
    const refX = Math.abs(ny) < 0.9 ? 0 : 1;
    const refY = Math.abs(ny) < 0.9 ? 1 : 0;
    const refZ = 0;
    let tx = refY * nz - refZ * ny;
    let ty = refZ * nx - refX * nz;
    let tz = refX * ny - refY * nx;
    const tLen = Math.hypot(tx, ty, tz) || 1;
    tx /= tLen;
    ty /= tLen;
    tz /= tLen;
    const bx = ny * tz - nz * ty;
    const by = nz * tx - nx * tz;
    const bz = nx * ty - ny * tx;

    const sampleR = (dx: number, dy: number, dz: number) => {
      const l = Math.hypot(dx, dy, dz) || 1;
      return samplePlanetElevationOnly(
        dx / l,
        dy / l,
        dz / l,
        planet.radius,
        planet.terrainHeight,
        planet.biome,
        planet.seed,
        false
      );
    };

    const rTPlus = sampleR(nx + tx * eps, ny + ty * eps, nz + tz * eps);
    const rTMinus = sampleR(nx - tx * eps, ny - ty * eps, nz - tz * eps);
    const rBPlus = sampleR(nx + bx * eps, ny + by * eps, nz + bz * eps);
    const rBMinus = sampleR(nx - bx * eps, ny - by * eps, nz - bz * eps);

    const stepArc = 2 * eps * planet.radius;
    const dT = (rTPlus - rTMinus) / stepArc;
    const dB = (rBPlus - rBMinus) / stepArc;

    const sx = nx - tx * dT - bx * dB;
    const sy = ny - ty * dT - by * dB;
    const sz = nz - tz * dT - bz * dB;
    const sLen = Math.hypot(sx, sy, sz) || 1;
    return [sx / sLen, sy / sLen, sz / sLen];
  };

  if (planet.biome === 'gas-giant') {
    for (let i = 0; i < mainCount; i++) {
      normalAttr.setXYZ(i, unitNormals[i * 3], unitNormals[i * 3 + 1], unitNormals[i * 3 + 2]);
    }
  } else {
    for (let iy = 0; iy < vertsPerSide; iy++) {
      for (let ix = 0; ix < vertsPerSide; ix++) {
        if (ix === 0 || ix === resolution || iy === 0 || iy === resolution) {
          const idx = iy * vertsPerSide + ix;
          const [snx, sny, snz] = computeSeamlessNormal(
            unitNormals[idx * 3],
            unitNormals[idx * 3 + 1],
            unitNormals[idx * 3 + 2]
          );
          normalAttr.setXYZ(idx, snx, sny, snz);
        }
      }
    }
  }
  normalAttr.needsUpdate = true;

  geom.computeBoundingSphere();
  return geom;
}

class QuadtreeNode {
  public children: QuadtreeNode[] | null = null;
  public mesh: THREE.Mesh | null = null;
  public readonly centerDir: THREE.Vector3;
  public readonly patchArcSize: number;
  public readonly angularHalfSpan: number;

  constructor(
    public readonly face: CubeFaceBasis,
    public readonly uMin: number,
    public readonly uMax: number,
    public readonly vMin: number,
    public readonly vMax: number,
    public readonly depth: number,
    planetRadius: number
  ) {
    const uMid = (uMin + uMax) * 0.5;
    const vMid = (vMin + vMax) * 0.5;
    const [nx, ny, nz] = faceUvToUnitSphere(face, uMid, vMid);
    this.centerDir = new THREE.Vector3(nx, ny, nz);
    const span = uMax - uMin;
    this.patchArcSize = planetRadius * span * 0.78;
    // Conservative bounding cone angle for horizon backface culling
    this.angularHalfSpan = Math.min(1.15, span * 0.65);
  }

  public dispose(parentGroup: THREE.Group) {
    if (this.mesh) {
      parentGroup.remove(this.mesh);
      // Do NOT dispose the shared index buffer attribute — detach before disposing geometry
      this.mesh.geometry.setIndex(null);
      this.mesh.geometry.dispose();
      this.mesh = null;
    }
    if (this.children) {
      for (const c of this.children) {
        c.dispose(parentGroup);
      }
      this.children = null;
    }
  }
}

const _localCam = new THREE.Vector3();
const _camDir = new THREE.Vector3();
const _patchPoint = new THREE.Vector3();

/**
 * Quadtree Cube-Sphere Terrain Controller for a single procedural planet.
 * Includes horizon backface culling, retained parent meshes for instant 0ms LOD collapse,
 * time-budgeted streaming, and shared Uint16 index buffer pooling.
 */
export class CubeSpherePlanetTerrain {
  public readonly group = new THREE.Group();
  private readonly roots: QuadtreeNode[] = [];
  private maxDepth: number;
  private patchResolution: number;
  private activePatchCount = 0;

  constructor(
    private readonly planet: PlanetConfig,
    private readonly material: THREE.Material,
    quality: QualityLevel
  ) {
    this.maxDepth = planet.biome === 'gas-giant' ? 1 : quality === 'HIGH' ? 6 : quality === 'MEDIUM' ? 4 : 3;
    this.patchResolution = planet.biome === 'gas-giant' ? 18 : quality === 'HIGH' ? 20 : quality === 'MEDIUM' ? 15 : 10;

    for (const face of CUBE_FACE_BASES) {
      const node = new QuadtreeNode(face, -1, 1, -1, 1, 0, planet.radius);
      this.ensureMesh(node);
      this.roots.push(node);
    }
  }

  public setQuality(quality: QualityLevel) {
    const nextDepth = this.planet.biome === 'gas-giant' ? 1 : quality === 'HIGH' ? 6 : quality === 'MEDIUM' ? 4 : 3;
    const nextRes = this.planet.biome === 'gas-giant' ? 18 : quality === 'HIGH' ? 20 : quality === 'MEDIUM' ? 15 : 10;
    if (nextDepth === this.maxDepth && nextRes === this.patchResolution) return;
    this.maxDepth = nextDepth;
    this.patchResolution = nextRes;
    for (const root of this.roots) {
      root.dispose(this.group);
      this.ensureMesh(root);
    }
  }

  public getPatchCount(): number {
    return this.activePatchCount;
  }

  private ensureMesh(node: QuadtreeNode) {
    if (node.mesh) {
      node.mesh.visible = true;
      return;
    }
    const geom = buildCubeSpherePatchGeometry(
      this.planet,
      node.face,
      node.uMin,
      node.uMax,
      node.vMin,
      node.vMax,
      this.patchResolution,
      node.depth
    );
    const mesh = new THREE.Mesh(geom, this.material);
    mesh.receiveShadow = true;
    mesh.castShadow = false;
    // Terrain patch vertices are already generated in planet-local coordinates —
    // freezing local matrixAutoUpdate eliminates per-frame TRS matrix recomputation across all active patches!
    mesh.matrixAutoUpdate = false;
    mesh.updateMatrix();
    node.mesh = mesh;
    this.group.add(mesh);
  }

  /**
   * Updates quadtree LOD relative to camera position in the planet's local space.
   * Uses horizon culling, retained parent meshes for instant LOD collapse, a 3.5ms frame
   * time budget, and strong hysteresis (1.52x collapse band) for flicker-free streaming.
   */
  public updateLod(
    cameraWorldPos: THREE.Vector3,
    planetWorldMatrixInverse: THREE.Matrix4,
    maxBuildsPerFrame = 4,
    maxBuildMs = 3.5
  ) {
    _localCam.copy(cameraWorldPos).applyMatrix4(planetWorldMatrixInverse);
    const camDist = _localCam.length();
    const horizonDotLimit = camDist > this.planet.radius * 1.05 ? this.planet.radius / camDist : -1;
    _camDir.copy(_localCam).divideScalar(Math.max(1e-4, camDist));

    const startMs = typeof performance !== 'undefined' ? performance.now() : 0;
    const budget = { remaining: maxBuildsPerFrame };
    let count = 0;

    const visit = (node: QuadtreeNode) => {
      // Geometric horizon culling: never waste subdivisions on far occluded backside of planet
      const facingDot = node.centerDir.dot(_camDir);
      const isOccludedBackside =
        horizonDotLimit > 0 && facingDot < horizonDotLimit - Math.sin(node.angularHalfSpan) - 0.22;

      _patchPoint.copy(node.centerDir).multiplyScalar(this.planet.radius);
      const dist = _localCam.distanceTo(_patchPoint);
      const splitThreshold = node.patchArcSize * 2.15;
      const shouldSplit = !isOccludedBackside && node.depth < this.maxDepth && dist < splitThreshold;

      if (shouldSplit) {
        const withinTimeBudget =
          startMs === 0 || budget.remaining === maxBuildsPerFrame || performance.now() - startMs < maxBuildMs;
        if (!node.children && budget.remaining > 0 && withinTimeBudget) {
          const uMid = (node.uMin + node.uMax) * 0.5;
          const vMid = (node.vMin + node.vMax) * 0.5;
          const d = node.depth + 1;
          node.children = [
            new QuadtreeNode(node.face, node.uMin, uMid, node.vMin, vMid, d, this.planet.radius),
            new QuadtreeNode(node.face, uMid, node.uMax, node.vMin, vMid, d, this.planet.radius),
            new QuadtreeNode(node.face, node.uMin, uMid, vMid, node.vMax, d, this.planet.radius),
            new QuadtreeNode(node.face, uMid, node.uMax, vMid, node.vMax, d, this.planet.radius),
          ];
          for (const child of node.children) {
            this.ensureMesh(child);
            budget.remaining--;
          }
          // Retain parent mesh hidden instead of disposing so LOD collapse is instant (0ms rebuild!)
          if (node.mesh) {
            node.mesh.visible = false;
          }
        }
        if (node.children) {
          for (const child of node.children) {
            visit(child);
          }
          return;
        }
      } else if (node.children && (isOccludedBackside || dist > splitThreshold * 1.52)) {
        for (const child of node.children) {
          child.dispose(this.group);
        }
        node.children = null;
        if (node.mesh) {
          node.mesh.visible = true;
        } else {
          this.ensureMesh(node);
        }
      }

      if (node.mesh && node.mesh.visible) count++;
    };

    for (const root of this.roots) {
      visit(root);
    }
    this.activePatchCount = count;
  }

  public dispose() {
    for (const root of this.roots) {
      root.dispose(this.group);
    }
  }
}
