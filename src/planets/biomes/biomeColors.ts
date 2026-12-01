import type { PlanetBiomeType } from '../../../shared/types/game';

export interface RGB {
  r: number;
  g: number;
  b: number;
}

function srgbToLinear(c: number): number {
  const v = c / 255;
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
}

function hex(v: number): RGB {
  return {
    r: srgbToLinear((v >> 16) & 255),
    g: srgbToLinear((v >> 8) & 255),
    b: srgbToLinear(v & 255),
  };
}

// Precomputed module-scope linear RGB biome palettes (zero per-vertex heap allocations)
const EARTH_DEEP_SEA = hex(0x0b3a78);
const EARTH_SHALLOW_SEA = hex(0x1682c4);
const EARTH_SAND = hex(0xdecb9a);
const EARTH_MEADOW = hex(0x3a9942);
const EARTH_FOREST = hex(0x1c662e);
const EARTH_HIGHLAND_ROCK = hex(0x6c7270);
const EARTH_SNOW = hex(0xf2f8ff);

const DESERT_CANYON_FLOOR = hex(0x6e3a24);
const DESERT_OCHRE_SAND = hex(0xd19457);
const DESERT_RED_MESA = hex(0xb05434);
const DESERT_PALE_DUNE = hex(0xe3b982);
const DESERT_DARK_BASALT = hex(0x4c362c);

const ICE_CREVASSE_BLUE = hex(0x1b5c8a);
const ICE_GLACIER_CYAN = hex(0x7ac3de);
const ICE_FROST_WHITE = hex(0xdbeaf4);
const ICE_SLATE_ICE = hex(0x526e85);

const ROCKY_CRATER_DARK = hex(0x3a3d45);
const ROCKY_REGOLITH = hex(0x73767e);
const ROCKY_PALE_DUST = hex(0x9ea2ab);
const ROCKY_RUST_ORE = hex(0x8a6452);

const VOLCANIC_MAGMA_BRIGHT = hex(0xff6b1a);
const VOLCANIC_MAGMA_GLOW = hex(0xd4350c);
const VOLCANIC_OBSIDIAN = hex(0x1f1d22);
const VOLCANIC_ASH_BASALT = hex(0x413b3c);
const VOLCANIC_SULFUR_RIM = hex(0x82653c);

const GAS_BAND_TEAL = hex(0x357d96);
const GAS_BAND_CREAM = hex(0xdcc9a8);
const GAS_BAND_AMBER = hex(0xb87c4b);
const GAS_STORM_BLUE = hex(0x1d4d6b);

const ICE_GIANT_DEEP = hex(0x133878);
const ICE_GIANT_COBALT = hex(0x2564b8);
const ICE_GIANT_AZURE = hex(0x52a6e8);
const ICE_GIANT_CIRRUS = hex(0xb8e0fa);

const SUPER_JUNGLE = hex(0x1d7d52);
const SUPER_MEADOW = hex(0x42a868);

const BARREN_DARK = hex(0x2a2c32);
const BARREN_DUST = hex(0x5e626c);

const _tmpA: RGB = { r: 0, g: 0, b: 0 };
const _tmpB: RGB = { r: 0, g: 0, b: 0 };

function mixInto(a: RGB, b: RGB, t: number, out: RGB): RGB {
  const c = t < 0 ? 0 : t > 1 ? 1 : t;
  out.r = a.r + (b.r - a.r) * c;
  out.g = a.g + (b.g - a.g) * c;
  out.b = a.b + (b.b - a.b) * c;
  return out;
}

/**
 * Zero-allocation variant of biome color evaluation for hot Cube-Sphere patch generation loops.
 * Writes linear-space RGB directly into `out`.
 */
export function evaluateBiomeColorInto(
  biome: PlanetBiomeType,
  elevation: number,
  moisture: number,
  ridge: number,
  latitude: number, // abs(ny) in [0..1]
  out: RGB
): RGB {
  switch (biome) {
    case 'earth-like':
    case 'super-earth':
    case 'ocean': {
      if (elevation <= 0.01) {
        const depthT = (elevation + 0.32) / 0.33;
        return mixInto(EARTH_DEEP_SEA, EARTH_SHALLOW_SEA, depthT, out);
      }
      if (elevation < 0.065) {
        return mixInto(
          EARTH_SAND,
          biome === 'super-earth' ? SUPER_MEADOW : EARTH_MEADOW,
          (elevation - 0.01) / 0.055,
          out
        );
      }

      const polarFactor = Math.max(0, (latitude - 0.68) / 0.24);
      if (biome === 'super-earth') {
        mixInto(SUPER_MEADOW, SUPER_JUNGLE, moisture, out);
      } else {
        mixInto(EARTH_MEADOW, EARTH_FOREST, moisture, out);
      }

      if (elevation > 0.28) {
        const rockT = Math.min(1, (elevation - 0.28) / 0.24 + ridge * 0.25);
        mixInto(out, EARTH_HIGHLAND_ROCK, rockT, out);
      }
      if (elevation > 0.56) {
        const snowT = Math.min(1, (elevation - 0.56) / 0.2);
        mixInto(out, EARTH_SNOW, snowT, out);
      }
      return mixInto(out, EARTH_SNOW, polarFactor * 0.9, out);
    }

    case 'desert': {
      if (elevation < -0.05) {
        return mixInto(DESERT_CANYON_FLOOR, DESERT_RED_MESA, (elevation + 0.35) / 0.3, out);
      }
      mixInto(DESERT_OCHRE_SAND, DESERT_PALE_DUNE, moisture, out);
      if (elevation > 0.22) {
        mixInto(out, DESERT_RED_MESA, Math.min(1, (elevation - 0.22) / 0.28), out);
      }
      if (elevation > 0.52 || ridge > 0.65) {
        mixInto(out, DESERT_DARK_BASALT, Math.min(0.85, (elevation - 0.45) * 1.4), out);
      }
      return out;
    }

    case 'ice':
    case 'frozen': {
      if (elevation < -0.06) {
        return mixInto(ICE_CREVASSE_BLUE, ICE_GLACIER_CYAN, (elevation + 0.35) / 0.29, out);
      }
      mixInto(ICE_GLACIER_CYAN, ICE_FROST_WHITE, Math.min(1, 0.35 + elevation * 1.1), out);
      if (ridge > 0.55 || biome === 'frozen') {
        mixInto(out, ICE_SLATE_ICE, biome === 'frozen' ? 0.32 + Math.max(0, ridge - 0.4) * 0.6 : (ridge - 0.55) * 0.9, out);
      }
      return out;
    }

    case 'rocky': {
      mixInto(ROCKY_CRATER_DARK, ROCKY_REGOLITH, elevation + 0.45, out);
      mixInto(out, ROCKY_RUST_ORE, moisture * 0.35, out);
      if (elevation > 0.35) {
        mixInto(out, ROCKY_PALE_DUST, Math.min(1, (elevation - 0.35) / 0.4), out);
      }
      return out;
    }

    case 'barren': {
      mixInto(BARREN_DARK, BARREN_DUST, elevation + 0.42, out);
      if (elevation > 0.3) {
        mixInto(out, ROCKY_PALE_DUST, Math.min(0.65, (elevation - 0.3) * 1.2), out);
      }
      return out;
    }

    case 'volcanic': {
      if (elevation < -0.08) {
        return mixInto(VOLCANIC_MAGMA_BRIGHT, VOLCANIC_MAGMA_GLOW, Math.min(1, (-0.08 - elevation) / 0.16), out);
      }
      mixInto(VOLCANIC_OBSIDIAN, VOLCANIC_ASH_BASALT, Math.min(1, (elevation + 0.08) * 1.25), out);
      if (ridge > 0.62) {
        mixInto(out, VOLCANIC_SULFUR_RIM, (ridge - 0.62) * 0.85, out);
      }
      return out;
    }

    case 'gas-giant': {
      mixInto(GAS_STORM_BLUE, GAS_BAND_TEAL, moisture, _tmpA);
      mixInto(GAS_BAND_AMBER, GAS_BAND_CREAM, Math.sin(latitude * Math.PI * 3.5) * 0.5 + 0.5, _tmpB);
      return mixInto(_tmpA, _tmpB, 0.5 + elevation * 22, out);
    }

    case 'ice-giant': {
      mixInto(ICE_GIANT_DEEP, ICE_GIANT_COBALT, moisture, _tmpA);
      mixInto(ICE_GIANT_AZURE, ICE_GIANT_CIRRUS, Math.sin(latitude * Math.PI * 5.0) * 0.5 + 0.5, _tmpB);
      return mixInto(_tmpA, _tmpB, 0.45 + elevation * 28, out);
    }
  }
}

/**
 * Evaluates physically grounded procedural biome colors based on
 * elevation, latitude, moisture, and mountain ridge factor.
 */
export function evaluateBiomeColor(
  biome: PlanetBiomeType,
  elevation: number,
  moisture: number,
  ridge: number,
  latitude: number // abs(ny) in [0..1]
): RGB {
  return evaluateBiomeColorInto(biome, elevation, moisture, ridge, latitude, { r: 0, g: 0, b: 0 });
}
