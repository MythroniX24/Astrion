import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { UNIVERSE_PLANETS } from '../../../shared/constants/universe.ts';
import {
  buildCubeSpherePatchGeometry,
  CUBE_FACE_BASES,
  cubePointToUnitSphere,
  CubeSpherePlanetTerrain,
} from './cubeSphereQuadtree.ts';

test('cubePointToUnitSphere returns unit-length vectors across corners and edges', () => {
  const samples: Array<[number, number, number]> = [
    [1, 0, 0],
    [-1, 1, 1],
    [1, -1, -1],
    [0.5, 1, -0.25],
    [-0.7, -0.4, 1],
  ];
  for (const [x, y, z] of samples) {
    const [sx, sy, sz] = cubePointToUnitSphere(x, y, z);
    const len = Math.hypot(sx, sy, sz);
    assert.ok(Math.abs(len - 1) < 1e-6, `Expected unit length, got ${len}`);
  }
});

test('buildCubeSpherePatchGeometry produces finite positions and outward-facing normals on all 6 faces', () => {
  const planet = UNIVERSE_PLANETS[0];
  for (const face of CUBE_FACE_BASES) {
    const geom = buildCubeSpherePatchGeometry(planet, face, -1, 1, -1, 1, 8, 0);
    const pos = geom.getAttribute('position');
    const norm = geom.getAttribute('normal');
    assert.ok(pos.count > 81);

    let outwardCount = 0;
    const mainGridCount = 9 * 9;
    for (let i = 0; i < mainGridCount; i++) {
      const px = pos.getX(i);
      const py = pos.getY(i);
      const pz = pos.getZ(i);
      const nx = norm.getX(i);
      const ny = norm.getY(i);
      const nz = norm.getZ(i);
      assert.ok(Number.isFinite(px) && Number.isFinite(py) && Number.isFinite(pz));
      assert.ok(Number.isFinite(nx) && Number.isFinite(ny) && Number.isFinite(nz));
      if (px * nx + py * ny + pz * nz > 0) outwardCount++;
    }
    assert.ok(
      outwardCount > mainGridCount * 0.9,
      `Face ${face.id} normals must point radially outward (${outwardCount}/${mainGridCount})`
    );
    geom.dispose();
  }
});

test('CubeSpherePlanetTerrain subdivides near camera and collapses when camera retreats', () => {
  const planet = UNIVERSE_PLANETS[0];
  const mat = new THREE.MeshStandardMaterial();
  const terrain = new CubeSpherePlanetTerrain(planet, mat, 'HIGH');
  const invMat = new THREE.Matrix4(); // identity local space

  // Initially 6 root face patches when viewed from deep space
  terrain.updateLod(new THREE.Vector3(0, 0, planet.radius * 7), invMat, 12);
  assert.equal(terrain.getPatchCount(), 6);

  // Move camera close to +Z surface: should subdivide
  for (let step = 0; step < 5; step++) {
    terrain.updateLod(new THREE.Vector3(0, 0, planet.radius + 90), invMat, 8);
  }
  const subdividedCount = terrain.getPatchCount();
  assert.ok(subdividedCount > 6, `Expected quadtree subdivision (>6 patches), got ${subdividedCount}`);

  // Retreat camera far away: should collapse back to 6 root patches
  for (let step = 0; step < 4; step++) {
    terrain.updateLod(new THREE.Vector3(0, 0, planet.radius * 9), invMat, 12);
  }
  assert.equal(terrain.getPatchCount(), 6);

  terrain.dispose();
  mat.dispose();
});
