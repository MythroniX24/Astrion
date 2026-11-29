import type { PlanetBiomeType } from '../../../shared/types/game';

export interface RGB {
  r: number;
  g: number;
  b: number;
}

function mixRgb(a: RGB, b: RGB, t: number): RGB {
  const c = Math.max(0, Math.min(1, t));
  return {
    r: a.r + (b.r - a.r) * c,
    g: a.g + (b.g - a.g) * c,
    b: a.b + (b.b - a.b) * c,
  };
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
  switch (biome) {
    case 'earth-like': {
      const deepSea = hex(0x0b3a78);
      const shallowSea = hex(0x1682c4);
      const sand = hex(0xdecb9a);
      const meadow = hex(0x3a9942);
      const forest = hex(0x1c662e);
      const highlandRock = hex(0x6c7270);
      const snow = hex(0xf2f8ff);

      if (elevation <= 0.01) {
        const depthT = Math.max(0, Math.min(1, (elevation + 0.32) / 0.33));
        return mixRgb(deepSea, shallowSea, depthT);
      }
      if (elevation < 0.065) {
        return mixRgb(sand, meadow, (elevation - 0.01) / 0.055);
      }

      // Polar ice cap blending
      const polarFactor = Math.max(0, (latitude - 0.68) / 0.24);
      const grassBase = mixRgb(meadow, forest, moisture);

      let land = grassBase;
      if (elevation > 0.28) {
        const rockT = Math.min(1, (elevation - 0.28) / 0.24 + ridge * 0.25);
        land = mixRgb(grassBase, highlandRock, rockT);
      }
      if (elevation > 0.56) {
        const snowT = Math.min(1, (elevation - 0.56) / 0.2);
        land = mixRgb(land, snow, snowT);
      }
      return mixRgb(land, snow, polarFactor * 0.9);
    }

    case 'desert': {
      const canyonFloor = hex(0x6e3a24);
      const ochreSand = hex(0xd19457);
      const redMesa = hex(0xb05434);
      const paleDune = hex(0xe3b982);
      const darkBasalt = hex(0x4c362c);

      if (elevation < -0.05) {
        return mixRgb(canyonFloor, redMesa, (elevation + 0.35) / 0.3);
      }
      let col = mixRgb(ochreSand, paleDune, moisture);
      if (elevation > 0.22) {
        col = mixRgb(col, redMesa, Math.min(1, (elevation - 0.22) / 0.28));
      }
      if (elevation > 0.52 || ridge > 0.65) {
        col = mixRgb(col, darkBasalt, Math.min(0.85, (elevation - 0.45) * 1.4));
      }
      return col;
    }

    case 'ice': {
      const crevasseBlue = hex(0x1b5c8a);
      const glacierCyan = hex(0x7ac3de);
      const frostWhite = hex(0xdbeaf4);
      const slateIce = hex(0x526e85);

      if (elevation < -0.06) {
        return mixRgb(crevasseBlue, glacierCyan, (elevation + 0.35) / 0.29);
      }
      let col = mixRgb(glacierCyan, frostWhite, Math.min(1, 0.35 + elevation * 1.1));
      if (ridge > 0.55) {
        col = mixRgb(col, slateIce, (ridge - 0.55) * 0.9);
      }
      return col;
    }

    case 'rocky': {
      const craterDark = hex(0x3a3d45);
      const regolith = hex(0x73767e);
      const paleDust = hex(0x9ea2ab);
      const rustOre = hex(0x8a6452);

      let col = mixRgb(craterDark, regolith, Math.max(0, Math.min(1, elevation + 0.45)));
      col = mixRgb(col, rustOre, moisture * 0.35);
      if (elevation > 0.35) {
        col = mixRgb(col, paleDust, Math.min(1, (elevation - 0.35) / 0.4));
      }
      return col;
    }

    case 'volcanic': {
      const magmaBright = hex(0xff6b1a);
      const magmaGlow = hex(0xd4350c);
      const obsidian = hex(0x1f1d22);
      const ashBasalt = hex(0x413b3c);
      const sulfurRim = hex(0x82653c);

      if (elevation < -0.08) {
        return mixRgb(magmaBright, magmaGlow, Math.min(1, (-0.08 - elevation) / 0.16));
      }
      let col = mixRgb(obsidian, ashBasalt, Math.min(1, (elevation + 0.08) * 1.25));
      if (ridge > 0.62) {
        col = mixRgb(col, sulfurRim, (ridge - 0.62) * 0.85);
      }
      return col;
    }

    case 'gas-giant': {
      const bandTeal = hex(0x357d96);
      const bandCream = hex(0xdcc9a8);
      const bandAmber = hex(0xb87c4b);
      const stormBlue = hex(0x1d4d6b);

      const bandA = mixRgb(stormBlue, bandTeal, moisture);
      const bandB = mixRgb(bandAmber, bandCream, Math.sin(latitude * Math.PI * 3.5) * 0.5 + 0.5);
      return mixRgb(bandA, bandB, Math.max(0, Math.min(1, 0.5 + elevation * 22)));
    }
  }
}
