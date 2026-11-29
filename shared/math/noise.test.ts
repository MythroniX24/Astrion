import assert from 'node:assert/strict';
import test from 'node:test';
import {
  craterField3D,
  createSeededRandom,
  fbm3D,
  noise3D,
  ridged3D,
  samplePlanetSurfaceRadius,
  samplePlanetTerrain,
} from './noise.ts';
import type { PlanetBiomeType } from '../types/game.ts';

test('createSeededRandom is deterministic across calls with identical seed', () => {
  const r1 = createSeededRandom(20261128);
  const r2 = createSeededRandom(20261128);
  for (let i = 0; i < 20; i++) {
    const a = r1();
    const b = r2();
    assert.equal(a, b);
    assert.ok(a >= 0 && a < 1);
  }
});

test('noise3D, fbm3D, ridged3D, and craterField3D produce finite bounded values', () => {
  for (let i = 0; i < 25; i++) {
    const x = Math.cos(i * 0.7);
    const y = Math.sin(i * 1.1);
    const z = Math.cos(i * 1.7);
    const n = noise3D(x, y, z, 104729);
    const f = fbm3D(x, y, z, 104729, 4);
    const r = ridged3D(x, y, z, 104729, 4);
    const c = craterField3D(x, y, z, 104729);
    assert.ok(Number.isFinite(n) && n >= -1 && n <= 1);
    assert.ok(Number.isFinite(f) && f >= -1 && f <= 1);
    assert.ok(Number.isFinite(r) && r >= 0 && r <= 1.2);
    assert.ok(Number.isFinite(c) && c >= -0.6 && c <= 0.4);
  }
});

test('samplePlanetTerrain and samplePlanetSurfaceRadius work deterministically for all 6 biomes', () => {
  const biomes: PlanetBiomeType[] = [
    'earth-like',
    'desert',
    'ice',
    'rocky',
    'volcanic',
    'gas-giant',
  ];

  for (const biome of biomes) {
    const a = samplePlanetTerrain(0.577, 0.577, 0.577, biome, 99123);
    const b = samplePlanetTerrain(0.577, 0.577, 0.577, biome, 99123);
    assert.deepEqual(a, b);
    assert.ok(Number.isFinite(a.elevation));
    assert.ok(a.moisture >= 0 && a.moisture <= 1);

    const surfOcean = samplePlanetSurfaceRadius(0.2, -0.8, 0.56, 500, 45, biome, 99123, true);
    assert.ok(surfOcean.surfaceRadius >= 500, `Ocean planet ${biome} surface radius should be >= base radius`);
  }
});
