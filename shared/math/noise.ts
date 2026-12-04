import type { PlanetBiomeType } from '../types/game';

/**
 * Deterministic Mulberry32 PRNG for reproducible universe & terrain generation across clients.
 */
export function createSeededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hash3(ix: number, iy: number, iz: number, seed: number): number {
  let h =
    Math.imul(ix, 374761393) +
    Math.imul(iy, 668265263) +
    Math.imul(iz, 2147483647) +
    Math.imul(seed, 1597334677);
  h = (h ^ (h >>> 13)) >>> 0;
  h = Math.imul(h, 1274126177) >>> 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function fade(t: number): number {
  return t * t * t * (t * (t * 6 - 15) + 10);
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/**
 * Smooth 3D value noise in [-1, 1], deterministic for any (x, y, z, seed).
 */
export function noise3D(x: number, y: number, z: number, seed: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const iz = Math.floor(z);

  const fx = fade(x - ix);
  const fy = fade(y - iy);
  const fz = fade(z - iz);

  const n000 = hash3(ix, iy, iz, seed);
  const n100 = hash3(ix + 1, iy, iz, seed);
  const n010 = hash3(ix, iy + 1, iz, seed);
  const n110 = hash3(ix + 1, iy + 1, iz, seed);
  const n001 = hash3(ix, iy, iz + 1, seed);
  const n101 = hash3(ix + 1, iy, iz + 1, seed);
  const n011 = hash3(ix, iy + 1, iz + 1, seed);
  const n111 = hash3(ix + 1, iy + 1, iz + 1, seed);

  const nx00 = lerp(n000, n100, fx);
  const nx10 = lerp(n010, n110, fx);
  const nx01 = lerp(n001, n101, fx);
  const nx11 = lerp(n011, n111, fx);

  const nxy0 = lerp(nx00, nx10, fy);
  const nxy1 = lerp(nx01, nx11, fy);

  return lerp(nxy0, nxy1, fz) * 2 - 1;
}

export function fbm3D(
  x: number,
  y: number,
  z: number,
  seed: number,
  octaves = 5,
  lacunarity = 2.05,
  gain = 0.5
): number {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;

  for (let i = 0; i < octaves; i++) {
    sum += noise3D(x * freq, y * freq, z * freq, seed + i * 97) * amp;
    norm += amp;
    freq *= lacunarity;
    amp *= gain;
  }
  return norm > 0 ? sum / norm : 0;
}

const RIDGED_4_INV_NORM = 1 / (0.55 + 0.55 * 0.48 + 0.55 * 0.48 * 0.48 + 0.55 * 0.48 * 0.48 * 0.48);

export function ridged3D(
  x: number,
  y: number,
  z: number,
  seed: number,
  octaves = 4
): number {
  let sum = 0;
  let amp = 0.55;
  let freq = 1;
  let weight = 1;
  let norm = 0;

  for (let i = 0; i < octaves; i++) {
    let n = 1 - Math.abs(noise3D(x * freq, y * freq, z * freq, seed + i * 131));
    n = n * n * weight;
    weight = Math.min(1, Math.max(0.2, n * 1.6));
    sum += n * amp;
    norm += amp;
    freq *= 2.12;
    amp *= 0.48;
  }
  if (octaves === 4) {
    return sum * RIDGED_4_INV_NORM;
  }
  return norm > 0 ? sum / norm : 0;
}

/**
 * Deterministic procedural crater field evaluated on a unit sphere normal.
 */
export function craterField3D(nx: number, ny: number, nz: number, seed: number): number {
  const scale = 5.5;
  const gx = nx * scale;
  const gy = ny * scale;
  const gz = nz * scale;

  const ix = Math.floor(gx);
  const iy = Math.floor(gy);
  const iz = Math.floor(gz);

  let impact = 0;
  for (let dx = -1; dx <= 1; dx++) {
    for (let dy = -1; dy <= 1; dy++) {
      for (let dz = -1; dz <= 1; dz++) {
        const cx = ix + dx;
        const cy = iy + dy;
        const cz = iz + dz;
        const chance = hash3(cx, cy, cz, seed + 701);
        if (chance > 0.62) {
          const px = cx + hash3(cx, cy, cz, seed + 709);
          const py = cy + hash3(cx, cy, cz, seed + 719);
          const pz = cz + hash3(cx, cy, cz, seed + 727);
          const distSq = (gx - px) ** 2 + (gy - py) ** 2 + (gz - pz) ** 2;
          const radius = 0.22 + hash3(cx, cy, cz, seed + 733) * 0.42;
          if (distSq < radius * radius) {
            const d = Math.sqrt(distSq) / radius;
            // Bowl interior + raised ejecta rim
            const bowl = d < 0.78 ? -Math.cos((d / 0.78) * (Math.PI * 0.5)) * 0.72 : 0;
            const rim =
              d >= 0.65
                ? Math.sin(((d - 0.65) / 0.35) * Math.PI) * 0.28
                : 0;
            impact += (bowl + rim) * radius;
          }
        }
      }
    }
  }
  return Math.max(-0.55, Math.min(0.35, impact));
}

export interface TerrainSample {
  /** Normalized elevation roughly in [-0.35, 1.0] */
  elevation: number;
  /** Secondary moisture / heat / canyon factor in [0, 1] */
  moisture: number;
  /** Ridged mountain mask in [0, 1] */
  ridge: number;
}

/**
 * Unified deterministic planet surface elevation function shared by
 * the Cube-Sphere Quadtree LOD mesh generator AND the ship physics / collision avoidance engine.
 */
export function samplePlanetTerrain(
  nx: number,
  ny: number,
  nz: number,
  biome: PlanetBiomeType,
  seed: number
): TerrainSample {
  if (biome === 'gas-giant' || biome === 'ice-giant') {
    const bandFreq = biome === 'ice-giant' ? 11 : 14;
    const band = Math.sin(ny * bandFreq + fbm3D(nx * 2.5, ny * 5, nz * 2.5, seed, 3) * 2.2);
    // Gas & Ice giants have NO solid mountain topography — smooth atmospheric cloud-top reference shell
    return {
      elevation: band * 0.008,
      moisture: 0.5 + 0.5 * band,
      ridge: 0,
    };
  }

  const continents = fbm3D(nx * 1.9, ny * 1.9, nz * 1.9, seed, 5);
  const detail = fbm3D(nx * 7.5, ny * 7.5, nz * 7.5, seed + 503, 4);
  const ridge = ridged3D(nx * 3.4, ny * 3.4, nz * 3.4, seed + 307, 4);
  const moisture = Math.max(
    0,
    Math.min(1, 0.5 + 0.5 * fbm3D(nx * 2.8 + 11.3, ny * 2.8, nz * 2.8 - 5.1, seed + 911, 3))
  );

  let elevation = 0;

  switch (biome) {
    case 'earth-like':
    case 'super-earth': {
      // Tectonic continents, coastal shelves, river erosion valleys, and sharp alpine chains
      const landMask = Math.max(0, continents + (biome === 'super-earth' ? 0.16 : 0.12));
      const mountains = Math.pow(ridge, 1.7) * Math.min(1, landMask * 2.1);
      // Erosion river valleys carved into mid-elevation plains
      const riverTrace = Math.abs(fbm3D(nx * 4.6, ny * 4.6, nz * 4.6, seed + 823, 3));
      const riverCarve =
        landMask > 0.06 && landMask < 0.48 && riverTrace < 0.055
          ? -(0.055 - riverTrace) * 1.65
          : 0;
      elevation = continents * 0.52 + mountains * 0.58 + detail * 0.1 + riverCarve;
      break;
    }
    case 'ocean': {
      // Vast pelagic ocean basins with volcanic island arcs and sunlit coral archipelagos
      const islandMask = Math.max(0, continents - 0.14);
      const volcanicArc = Math.pow(ridge, 1.9) * Math.min(1, islandMask * 2.8);
      elevation = (continents - 0.22) * 0.62 + volcanicArc * 0.72 + detail * 0.09;
      break;
    }
    case 'desert': {
      // Terraced sandstone plateaus, deep wind-carved canyons, and dune ripples
      const raw = continents * 0.5 + detail * 0.16;
      const terraced = Math.floor(raw * 6) / 6 + ((raw * 6 - Math.floor(raw * 6)) * 0.35) / 6;
      const dunes = Math.sin(nx * 18 + nz * 14 + detail * 4) * 0.04;
      elevation = terraced * 0.72 + ridge * 0.42 + dunes;
      break;
    }
    case 'ice':
    case 'frozen': {
      // Sharp tectonic ice ridges, frozen plains, and fractured sapphire crevasses
      const fracture = Math.abs(fbm3D(nx * 4.2, ny * 4.2, nz * 4.2, seed + 173, 4));
      const crevasse = fracture < 0.09 ? -(0.09 - fracture) * 3.2 : 0;
      const frozenScale = biome === 'frozen' ? 0.82 : 1.0;
      elevation = (continents * 0.36 + Math.pow(ridge, 1.5) * 0.65 + detail * 0.08 + crevasse) * frozenScale;
      break;
    }
    case 'rocky':
    case 'barren': {
      // Heavy cratering + stark tectonic scarps
      const craters = craterField3D(nx, ny, nz, seed);
      const craterWeight = biome === 'barren' ? 1.05 : 0.85;
      elevation = continents * 0.38 + ridge * 0.42 + detail * 0.14 + craters * craterWeight;
      break;
    }
    case 'volcanic': {
      // Calderas, basalt spires, and sunken glowing magma rifts
      const riftNoise = Math.abs(fbm3D(nx * 3.1, ny * 3.1, nz * 3.1, seed + 619, 4));
      const lavaRift = riftNoise < 0.11 ? -(0.11 - riftNoise) * 3.8 : 0;
      const spires = Math.pow(ridge, 1.85) * 0.85;
      elevation = continents * 0.3 + spires + detail * 0.12 + lavaRift;
      break;
    }
  }

  return { elevation, moisture, ridge };
}

/**
 * Returns exact radial surface height (planet radius + terrain displacement) for a unit normal.
 */
export function samplePlanetSurfaceRadius(
  nx: number,
  ny: number,
  nz: number,
  radius: number,
  terrainHeight: number,
  biome: PlanetBiomeType,
  seed: number,
  hasOcean: boolean
): { surfaceRadius: number; sample: TerrainSample } {
  const sample = samplePlanetTerrain(nx, ny, nz, biome, seed);
  let disp = sample.elevation * terrainHeight;
  if (hasOcean && disp < 0) {
    disp = 0;
  }
  return {
    surfaceRadius: radius + disp,
    sample,
  };
}

/**
 * Fast elevation-only radial height sampler (skips moisture fBM octaves) for high-frequency
 * physics collision queries and seamless quadtree border-normal finite differences.
 * Produces bit-identical surfaceRadius to samplePlanetSurfaceRadius with ~25% less CPU cost.
 */
export function samplePlanetElevationOnly(
  nx: number,
  ny: number,
  nz: number,
  radius: number,
  terrainHeight: number,
  biome: PlanetBiomeType,
  seed: number,
  hasOcean: boolean
): number {
  let elevation = 0;
  if (biome === 'gas-giant' || biome === 'ice-giant') {
    const bandFreq = biome === 'ice-giant' ? 11 : 14;
    const band = Math.sin(ny * bandFreq + fbm3D(nx * 2.5, ny * 5, nz * 2.5, seed, 3) * 2.2);
    elevation = band * 0.008;
  } else {
    const continents = fbm3D(nx * 1.9, ny * 1.9, nz * 1.9, seed, 5);
    const detail = fbm3D(nx * 7.5, ny * 7.5, nz * 7.5, seed + 503, 4);
    const ridge = ridged3D(nx * 3.4, ny * 3.4, nz * 3.4, seed + 307, 4);

    switch (biome) {
      case 'earth-like':
      case 'super-earth': {
        const landMask = Math.max(0, continents + (biome === 'super-earth' ? 0.16 : 0.12));
        const mountains = Math.pow(ridge, 1.7) * Math.min(1, landMask * 2.1);
        const riverTrace = Math.abs(fbm3D(nx * 4.6, ny * 4.6, nz * 4.6, seed + 823, 3));
        const riverCarve =
          landMask > 0.06 && landMask < 0.48 && riverTrace < 0.055
            ? -(0.055 - riverTrace) * 1.65
            : 0;
        elevation = continents * 0.52 + mountains * 0.58 + detail * 0.1 + riverCarve;
        break;
      }
      case 'ocean': {
        const islandMask = Math.max(0, continents - 0.14);
        const volcanicArc = Math.pow(ridge, 1.9) * Math.min(1, islandMask * 2.8);
        elevation = (continents - 0.22) * 0.62 + volcanicArc * 0.72 + detail * 0.09;
        break;
      }
      case 'desert': {
        const raw = continents * 0.5 + detail * 0.16;
        const terraced = Math.floor(raw * 6) / 6 + ((raw * 6 - Math.floor(raw * 6)) * 0.35) / 6;
        const dunes = Math.sin(nx * 18 + nz * 14 + detail * 4) * 0.04;
        elevation = terraced * 0.72 + ridge * 0.42 + dunes;
        break;
      }
      case 'ice':
      case 'frozen': {
        const fracture = Math.abs(fbm3D(nx * 4.2, ny * 4.2, nz * 4.2, seed + 173, 4));
        const crevasse = fracture < 0.09 ? -(0.09 - fracture) * 3.2 : 0;
        const frozenScale = biome === 'frozen' ? 0.82 : 1.0;
        elevation = (continents * 0.36 + Math.pow(ridge, 1.5) * 0.65 + detail * 0.08 + crevasse) * frozenScale;
        break;
      }
      case 'rocky':
      case 'barren': {
        const craters = craterField3D(nx, ny, nz, seed);
        const craterWeight = biome === 'barren' ? 1.05 : 0.85;
        elevation = continents * 0.38 + ridge * 0.42 + detail * 0.14 + craters * craterWeight;
        break;
      }
      case 'volcanic': {
        const riftNoise = Math.abs(fbm3D(nx * 3.1, ny * 3.1, nz * 3.1, seed + 619, 4));
        const lavaRift = riftNoise < 0.11 ? -(0.11 - riftNoise) * 3.8 : 0;
        const spires = Math.pow(ridge, 1.85) * 0.85;
        elevation = continents * 0.3 + spires + detail * 0.12 + lavaRift;
        break;
      }
    }
  }

  let disp = elevation * terrainHeight;
  if (hasOcean && disp < 0) {
    disp = 0;
  }
  return radius + disp;
}

/**
 * Evaluates local planetary surface conditions (temperature K, liquid water, active lava rift,
 * and vegetation suitability) at unit sphere normal (nx, ny, nz) for physics, biomes, and instanced flora.
 */
export function samplePlanetSurfaceConditions(
  nx: number,
  ny: number,
  nz: number,
  elevation: number,
  moisture: number,
  meanTempK: number,
  hasOcean: boolean,
  hasLava: boolean,
  hasVegetation: boolean
): {
  localTempK: number;
  overLiquidWater: boolean;
  overLavaRift: boolean;
  vegetationWeight: number;
} {
  const lat = Math.abs(ny);
  // Latitude cooling toward poles + adiabatic lapse rate cooling at high mountain elevation
  const localTempK = Math.round(meanTempK + (0.35 - lat) * 58 - Math.max(0, elevation) * 36);
  const overLiquidWater = hasOcean && elevation <= 0.008;
  const overLavaRift = hasLava && elevation < -0.02;

  let vegetationWeight = 0;
  if (
    hasVegetation &&
    !overLiquidWater &&
    !overLavaRift &&
    elevation > 0.014 &&
    elevation < 0.52 &&
    lat < 0.80 &&
    localTempK >= 252 &&
    localTempK <= 342
  ) {
    const elevFactor = 1 - Math.abs(elevation - 0.22) / 0.34;
    const moistureFactor = Math.max(0.25, (moisture - 0.12) / 0.88);
    vegetationWeight = Math.max(0, Math.min(1, elevFactor * moistureFactor * (1 - lat * 0.55)));
  }

  return {
    localTempK,
    overLiquidWater,
    overLavaRift,
    vegetationWeight,
  };
}
