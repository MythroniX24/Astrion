import { createSeededRandom } from '../math/noise';
import type {
  CloudLayerSpec,
  CloudPatternType,
  PlanetConfig,
  PlanetaryAtmosphereProfile,
  ShipId,
} from '../types/game';
import type { Vec3Like } from './flightPhysics';

const UNIVERSAL_GAS_CONSTANT = 8.314462618; // J / (mol * K)
const EARTH_SPECIFIC_GAS_CONSTANT = 287.058; // J / (kg * K) for dry N2/O2 air
const EARTH_SEA_LEVEL_DENSITY = 1.225; // kg / m^3
const ATM_TO_PASCALS = 101325;

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / Math.max(1e-6, edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/**
 * Lightweight 3D gyroid cloud density field matching the planetary cloud shader
 * so physical cloud immersion, visibility, and turbulence align with visible cloud banks.
 */
function sampleGyroidCloudNoise(x: number, y: number, z: number): number {
  const g1 =
    Math.sin(x) * Math.cos(y) +
    Math.sin(y) * Math.cos(z) +
    Math.sin(z) * Math.cos(x);
  const x2 = x * 2.12 + 1.7;
  const y2 = y * 2.12 - 0.9;
  const z2 = z * 2.12 + 1.3;
  const g2 =
    Math.sin(x2) * Math.cos(y2) +
    Math.sin(y2) * Math.cos(z2) +
    Math.sin(z2) * Math.cos(x2);
  const v = 0.52 * g1 + 0.26 * g2;
  return clamp(v * 0.42 + 0.52, 0, 1);
}

/**
 * Procedurally generates a unique, deterministic planetary atmosphere profile directly from
 * a planet's physical properties (mass, gravity, radius, rotation, climate, composition,
 * water/lava availability, and stellar radiation) rather than reusing generic presets.
 */
export function generatePlanetaryAtmosphereProfile(
  planet: PlanetConfig
): PlanetaryAtmosphereProfile {
  const rng = createSeededRandom(((planet.seed ^ 0x51a7c3) >>> 0) || 1337);
  const isGasGiant =
    planet.isGasOrIceGiant === true ||
    planet.biome === 'gas-giant' ||
    planet.biome === 'ice-giant';
  const isIceGiant = planet.biome === 'ice-giant' || planet.planetClass === 'ice-giant';
  const hasLava = planet.hasLava === true || planet.biome === 'volcanic';

  const rawPressureAtm =
    planet.physical?.atmosphericPressureAtm ??
    (isGasGiant
      ? 110
      : planet.biome === 'barren'
      ? 0
      : Math.max(0, planet.atmosphereDensity * 0.85));

  // Airless / vacuum worlds MUST have strictly zero atmosphere, zero clouds, zero drag, and zero reentry heating
  const isAirless =
    !isGasGiant &&
    (planet.biome === 'barren' ||
      planet.planetClass === 'barren' ||
      planet.atmosphereDensity <= 0.05 ||
      rawPressureAtm <= 0.05);

  const baseTempK =
    planet.climate?.meanTempK ??
    (hasLava
      ? 520
      : planet.biome === 'ice' || planet.biome === 'frozen'
      ? 175
      : planet.biome === 'desert'
      ? 338
      : isIceGiant
      ? 88
      : isGasGiant
      ? 145
      : 288);

  if (isAirless) {
    return {
      hasAtmosphere: false,
      categoryLabel: 'Airless Vacuum',
      compositionLabel: planet.physical?.atmosphericComposition || 'Vacuum Exosphere',
      molarMassKgMol: 0,
      specificGasConstant: 0,
      gasSpecificConstantRatio: 1,
      adiabaticGamma: 1.4,
      surfacePressureAtm: 0,
      surfaceDensityKgM3: 0,
      surfaceTempK: Math.round(baseTempK),
      tropopauseTempK: Math.round(baseTempK),
      scaleHeightMeters: 0,
      thicknessMeters: 0,
      rayleighColor: '#000000',
      hazeColor: '#000000',
      sunsetColor: '#000000',
      plasmaEntryColor: '#ff8a2b',
      cloudLayers: [],
      windBaseSpeedMs: 0,
      turbulenceIntensity: 0,
      stormIntensity: 0,
      hazeOpacity: 0,
      visibilityMeters: 999999,
    };
  }

  // Derive gas chemistry, molar mass, adiabatic gamma, optical palette, and reentry plasma spectrum
  const compStr = (planet.physical?.atmosphericComposition || '').toLowerCase();
  const waterAvail = planet.physical?.waterAvailability ?? (planet.hasOcean ? 0.72 : 0.08);
  const geoActivity = planet.physical?.geologicalActivity ?? (hasLava ? 0.92 : 0.35);

  let molarMassKgMol = 0.02897; // N2/O2 reference
  let adiabaticGamma = 1.4;
  let categoryLabel = 'Temperate N2/O2';
  let rayleighColor = planet.atmosphereColor || '#3cc8ff';
  let hazeColor = '#7acbff';
  let sunsetColor = '#ff7b3a';
  let plasmaEntryColor = '#ff8c2e'; // N2/O2 warm orange-gold ionization

  if (isIceGiant) {
    molarMassKgMol = Number((0.0029 + rng() * 0.0008).toFixed(4));
    adiabaticGamma = 1.38;
    categoryLabel = 'Supercritical Methane Ice Giant';
    rayleighColor = planet.atmosphereColor || '#3a7bff';
    hazeColor = '#66b5ff';
    sunsetColor = '#5b8cff';
    plasmaEntryColor = '#5cc8ff'; // H2/CH4 cyan-blue plasma
  } else if (isGasGiant) {
    molarMassKgMol = Number((0.0022 + rng() * 0.0005).toFixed(4));
    adiabaticGamma = 1.41;
    categoryLabel = 'Deep Hydrogen-Helium Giant';
    rayleighColor = planet.atmosphereColor || '#69c0d8';
    hazeColor = '#9fd7e6';
    sunsetColor = '#e69b5c';
    plasmaEntryColor = '#8c70ff'; // H2/He violet-cyan Balmer emission
  } else if (hasLava || compStr.includes('so2')) {
    molarMassKgMol = Number((0.045 + rng() * 0.008).toFixed(4));
    adiabaticGamma = 1.29;
    categoryLabel = rawPressureAtm > 1.6 ? 'Dense Volcanic CO2/SO2' : 'Volcanic Sulfur Plume';
    rayleighColor = planet.atmosphereColor || '#ff6424';
    hazeColor = '#d45d2a';
    sunsetColor = '#ff3814';
    plasmaEntryColor = '#ff3614'; // CO2/SO2 intense crimson-orange shock
  } else if (planet.biome === 'desert' || compStr.includes('dust')) {
    molarMassKgMol = Number((0.036 + rng() * 0.007).toFixed(4));
    adiabaticGamma = 1.32;
    categoryLabel = rawPressureAtm < 0.45 ? 'Arid Thin Silicate' : 'Arid Dusty CO2/N2';
    rayleighColor = planet.atmosphereColor || '#eb9652';
    hazeColor = '#dfa066';
    sunsetColor = '#e8682c';
    plasmaEntryColor = '#ff621f'; // CO2/dust glowing amber-red
  } else if (planet.biome === 'ice' || planet.biome === 'frozen' || baseTempK < 225) {
    molarMassKgMol = Number((0.0265 + rng() * 0.003).toFixed(4));
    adiabaticGamma = 1.38;
    categoryLabel = rawPressureAtm > 0.6 ? 'Cryogenic N2/CH4' : 'Thin Cryogenic Frost';
    rayleighColor = planet.atmosphereColor || '#7be3ff';
    hazeColor = '#a7e8ff';
    sunsetColor = '#ff98b5';
    plasmaEntryColor = '#4cd8ff'; // N2/CH4 electric cyan-blue entry sheath
  } else if (
    planet.biome === 'earth-like' ||
    planet.biome === 'ocean' ||
    planet.biome === 'super-earth'
  ) {
    molarMassKgMol = Number((0.0282 + rng() * 0.0024).toFixed(4));
    adiabaticGamma = 1.4;
    categoryLabel =
      planet.biome === 'super-earth' || rawPressureAtm > 1.45
        ? 'Dense Humid Super-Earth'
        : planet.biome === 'ocean'
        ? 'Marine Oceanic N2/O2'
        : 'Temperate N2/O2';
    rayleighColor = planet.atmosphereColor || '#3cc8ff';
    hazeColor = '#7bd3ff';
    sunsetColor = '#ff7b38';
    plasmaEntryColor = '#ff8c2e'; // N2/O2 classic bright orange-gold
  } else {
    // Thin rocky / alien exosphere
    molarMassKgMol = Number((0.031 + rng() * 0.009).toFixed(4));
    adiabaticGamma = 1.35;
    categoryLabel = rawPressureAtm < 0.28 ? 'Tenuous Rocky Trace' : 'Dry Nitrogen-Argon';
    rayleighColor = planet.atmosphereColor || '#8d9cb5';
    hazeColor = '#9cb0cc';
    sunsetColor = '#e68c5c';
    plasmaEntryColor = '#ff7838';
  }

  const specificGasConstant = UNIVERSAL_GAS_CONSTANT / molarMassKgMol;
  const gasSpecificConstantRatio = clamp(
    specificGasConstant / EARTH_SPECIFIC_GAS_CONSTANT,
    0.55,
    2.4
  );

  // Ideal gas equation of state at mean reference datum: rho_0 = P_0 / (R_spec * T_0)
  // For gas/ice giants, P_ref at cloud-top datum is scaled from deep interior pressure so rho_0 is physically realistic
  const effectiveRefPressureAtm = isGasGiant
    ? clamp(rawPressureAtm * 0.08, 1.8, 14.0)
    : rawPressureAtm;
  const surfaceDensityKgM3 = Number(
    clamp(
      (effectiveRefPressureAtm * ATM_TO_PASCALS) /
        Math.max(1000, specificGasConstant * Math.max(55, baseTempK)),
      0.03,
      24.0
    ).toFixed(3)
  );

  const thicknessMeters = Math.max(180, Math.round(planet.atmosphereRadius - planet.radius));
  // Hydrostatic scale height in simulation coordinates H = thickness / decayExponent
  const scaleDecayExponent = clamp(
    3.1 *
      (planet.gravity / 32.0) *
      (288.0 / Math.max(60, baseTempK * gasSpecificConstantRatio)),
    1.85,
    5.2
  );
  const scaleHeightMeters = Math.round(thicknessMeters / scaleDecayExponent);
  const tropopauseTempK = Math.max(42, Math.round(baseTempK * (isGasGiant ? 0.58 : 0.72)));

  // Planetary wind & storm intensity derived from rotation rate, solar heating, and atmospheric thickness
  const rotationFactor = clamp(Math.abs(planet.rotationSpeed) / 0.0014, 0.5, 2.2);
  const thermalDrive = clamp(baseTempK / 288, 0.45, 2.1);
  const stormIntensity = Number(
    clamp(
      (isGasGiant ? 0.74 : hasLava ? 0.52 : waterAvail * 0.45 + geoActivity * 0.2) *
        (0.72 + rng() * 0.45),
      0.08,
      0.98
    ).toFixed(2)
  );
  const turbulenceIntensity = Number(
    clamp(
      stormIntensity * 0.78 + (isGasGiant ? 0.25 : 0.08) + rng() * 0.14,
      0.06,
      0.96
    ).toFixed(2)
  );

  const windBaseSpeedMs = Number(
    (
      (isGasGiant ? 26 : hasLava ? 14 : planet.biome === 'desert' ? 13 : 8.5) *
      rotationFactor *
      (0.75 + thermalDrive * 0.3) *
      clamp(Math.sqrt(rawPressureAtm), 0.35, 1.8)
    ).toFixed(1)
  );

  // Procedurally assemble 0..3 altitude-separated dynamic cloud decks tailored to this planet's physics
  const cloudLayers: CloudLayerSpec[] = [];
  const terrainTop = isGasGiant ? 0 : Math.max(120, planet.terrainHeight);

  const makeLayer = (
    idx: number,
    name: string,
    altMinFrac: number,
    altMaxFrac: number,
    patternType: CloudPatternType,
    coverage: number,
    density: number,
    color: string,
    shadowColor: string,
    windMult: number,
    turbulence: number,
    scale: number
  ): CloudLayerSpec => {
    const baseMin = isGasGiant
      ? thicknessMeters * altMinFrac
      : Math.max(terrainTop * 1.06, thicknessMeters * altMinFrac);
    const baseMax = Math.min(
      thicknessMeters * 0.88,
      Math.max(baseMin + 55, thicknessMeters * altMaxFrac)
    );
    return {
      id: `${planet.id}-cloud-${idx}`,
      name,
      altitudeMin: Math.round(baseMin),
      altitudeMax: Math.round(baseMax),
      coverage: Number(clamp(coverage, 0.12, 0.96).toFixed(2)),
      density: Number(clamp(density, 0.15, 0.98).toFixed(2)),
      patternType,
      color,
      shadowColor,
      windSpeedMs: Number((windBaseSpeedMs * windMult).toFixed(1)),
      windDirectionRad: Number((rng() * Math.PI * 2).toFixed(2)),
      turbulence: Number(clamp(turbulence, 0.05, 1.0).toFixed(2)),
      scale: Number(scale.toFixed(2)),
    };
  };

  if (isGasGiant) {
    cloudLayers.push(
      makeLayer(
        0,
        isIceGiant ? 'Lower Methane-Ice Deck' : 'Deep Ammonia Storm Deck',
        0.10,
        0.26,
        'storm-bands',
        0.82 + rng() * 0.12,
        0.88,
        isIceGiant ? '#7bc4ff' : '#d8c5a8',
        isIceGiant ? '#234a85' : '#6c5a46',
        1.15,
        0.85,
        4.2 + rng() * 1.1
      ),
      makeLayer(
        1,
        isIceGiant ? 'Cobalt Cyclonic Band' : 'Equatorial Jetstream Deck',
        0.34,
        0.50,
        'storm-bands',
        0.64 + rng() * 0.18,
        0.72,
        isIceGiant ? '#a6ddff' : '#c9eaf2',
        isIceGiant ? '#3464a8' : '#588296',
        -1.45, // Counter-flowing zonal jetstream!
        0.74,
        5.8 + rng() * 1.4
      ),
      makeLayer(
        2,
        'Upper Supersonic Cirrus',
        0.58,
        0.72,
        'cirrus',
        0.38 + rng() * 0.18,
        0.42,
        '#eef8ff',
        '#7aa6c8',
        1.9,
        0.52,
        7.4 + rng() * 1.6
      )
    );
  } else if (
    (planet.biome === 'earth-like' ||
      planet.biome === 'ocean' ||
      planet.biome === 'super-earth') &&
    rawPressureAtm >= 0.35
  ) {
    cloudLayers.push(
      makeLayer(
        0,
        'Lower Cumulus Deck',
        0.30,
        0.44,
        'cumulus',
        clamp(0.46 + waterAvail * 0.28 + rng() * 0.12, 0.38, 0.84),
        clamp(0.56 + stormIntensity * 0.3, 0.45, 0.88),
        '#f4f9ff',
        '#7b95b5',
        0.95,
        0.34 + stormIntensity * 0.32,
        4.8 + rng() * 1.0
      )
    );
    if (waterAvail > 0.55 || stormIntensity > 0.48) {
      cloudLayers.push(
        makeLayer(
          1,
          'High Altitude Cirrus',
          0.56,
          0.69,
          'cirrus',
          0.28 + rng() * 0.22,
          0.34,
          '#ffffff',
          '#9cb9d6',
          1.65,
          0.22 + stormIntensity * 0.2,
          7.6 + rng() * 1.8
        )
      );
    }
  } else if (hasLava && rawPressureAtm >= 0.45) {
    cloudLayers.push(
      makeLayer(
        0,
        'Sulfurous Ash Plume',
        0.32,
        0.48,
        'ash-plume',
        0.52 + rng() * 0.22,
        0.72,
        '#a67358',
        '#38211a',
        1.1,
        0.66,
        5.2 + rng() * 1.2
      ),
      makeLayer(
        1,
        'Upper Thermal Sulfur Veil',
        0.58,
        0.72,
        'stratus',
        0.34 + rng() * 0.18,
        0.46,
        '#e3945b',
        '#6e341e',
        1.5,
        0.48,
        6.4 + rng() * 1.3
      )
    );
  } else if (planet.biome === 'desert' && rawPressureAtm >= 0.28) {
    cloudLayers.push(
      makeLayer(
        0,
        'Silicate Dust Veil',
        0.28,
        0.44,
        'dust-veil',
        0.38 + rng() * 0.22,
        0.54,
        '#ecc498',
        '#915e38',
        1.15,
        0.52,
        4.4 + rng() * 1.1
      ),
      makeLayer(
        1,
        'High Aeolian Cirrus',
        0.56,
        0.68,
        'cirrus',
        0.22 + rng() * 0.16,
        0.28,
        '#f5e4cf',
        '#a88662',
        1.55,
        0.28,
        7.8 + rng() * 1.4
      )
    );
  } else if ((planet.biome === 'ice' || planet.biome === 'frozen') && rawPressureAtm >= 0.28) {
    cloudLayers.push(
      makeLayer(
        0,
        'Cryo-Methane Stratus',
        0.32,
        0.47,
        'stratus',
        0.42 + rng() * 0.22,
        0.52,
        '#d9f2ff',
        '#648fae',
        1.05,
        0.36,
        5.1 + rng() * 1.1
      ),
      makeLayer(
        1,
        'Diamond-Dust Cirrus',
        0.58,
        0.70,
        'cirrus',
        0.26 + rng() * 0.18,
        0.30,
        '#effaff',
        '#8db8d4',
        1.6,
        0.24,
        8.2 + rng() * 1.4
      )
    );
  } else if (planet.hasClouds && rawPressureAtm >= 0.3) {
    cloudLayers.push(
      makeLayer(
        0,
        'High Trace Haze Band',
        0.38,
        0.52,
        'stratus',
        0.30 + rng() * 0.18,
        0.36,
        '#d7e2f0',
        '#728399',
        1.0,
        0.26,
        5.5
      )
    );
  }

  const hazeOpacity = Number(
    clamp(
      (isGasGiant ? 0.55 : hasLava ? 0.44 : planet.biome === 'desert' ? 0.34 : 0.18) *
        clamp(Math.sqrt(rawPressureAtm), 0.3, 1.5),
      0.04,
      0.85
    ).toFixed(2)
  );

  const visibilityMeters = Math.round(
    clamp(
      (isGasGiant
        ? 620
        : hasLava
        ? 1100
        : planet.biome === 'desert'
        ? 1850
        : rawPressureAtm < 0.35
        ? 8500
        : 4200) / Math.max(0.4, 0.75 + hazeOpacity),
      350,
      14000
    )
  );

  return {
    hasAtmosphere: true,
    categoryLabel,
    compositionLabel:
      planet.physical?.atmosphericComposition ||
      (isGasGiant ? 'H2 / He / CH4' : hasLava ? 'CO2 / SO2 / Ash' : 'N2 / O2 / Ar'),
    molarMassKgMol,
    specificGasConstant: Number(specificGasConstant.toFixed(1)),
    gasSpecificConstantRatio: Number(gasSpecificConstantRatio.toFixed(3)),
    adiabaticGamma,
    surfacePressureAtm: Number(rawPressureAtm.toFixed(2)),
    surfaceDensityKgM3,
    surfaceTempK: Math.round(baseTempK),
    tropopauseTempK,
    scaleHeightMeters,
    thicknessMeters,
    rayleighColor,
    hazeColor,
    sunsetColor,
    plasmaEntryColor,
    cloudLayers,
    windBaseSpeedMs,
    turbulenceIntensity,
    stormIntensity,
    hazeOpacity,
    visibilityMeters,
  };
}

export function getPlanetAtmosphereProfile(
  planet: PlanetConfig
): PlanetaryAtmosphereProfile {
  if (planet.atmosphereProfile) {
    return planet.atmosphereProfile;
  }
  const generated = generatePlanetaryAtmosphereProfile(planet);
  planet.atmosphereProfile = generated;
  return generated;
}

export interface AtmosphereSample {
  hasAtmosphere: boolean;
  inAtmosphere: boolean;
  altitude: number;
  pressureAtm: number;
  densityKgM3: number;
  /** Normalized density factor for aerodynamic scaling (0 in vacuum .. 2.5 in dense atmosphere) */
  atmosphereFactor: number;
  ambientTempK: number;
  scaleHeightMeters: number;
  gasSpecificConstantRatio: number;
  adiabaticGamma: number;
  /** Local atmospheric wind velocity vector (m/s) in world frame */
  windVelocity: Vec3Like;
  windSpeedMs: number;
  /** Volumetric cloud immersion 0..1 (strictly 0 outside cloud altitude bands or on airless worlds) */
  cloudImmersion: number;
  activeCloudLayerName: string | null;
  activeCloudColor: string;
  visibilityMeters: number;
  /** Organic turbulence acceleration inside active cloud decks & storms (m/s^2) */
  turbulenceAccel: Vec3Like;
  plasmaEntryColor: string;
  categoryLabel: string;
  hazeOpacity: number;
}

/**
 * Evaluates full altitude-dependent planetary atmosphere state at a 3D world position:
 * - Hydrostatic barometric pressure P(h) = P_0 * exp(-h / H)
 * - Equation-of-state density rho(h) = P(h) / (R_spec * T(h))
 * - Adiabatic tropospheric lapse rate temperature T(h)
 * - Rotating zonal atmospheric winds & altitude jetstreams (attenuated cleanly near ground so parked ships don't slide)
 * - Multi-layer dynamic cloud immersion, visibility modulation, and in-cloud turbulence
 * - Strictly zero atmosphere, zero wind, zero clouds on airless worlds.
 */
export function sampleAtmosphereAtPosition(
  pos: Vec3Like,
  planet: PlanetConfig,
  elapsedTime = 0,
  surfaceRadius?: number
): AtmosphereSample {
  const profile = getPlanetAtmosphereProfile(planet);
  const dx = pos.x - planet.position[0];
  const dy = pos.y - planet.position[1];
  const dz = pos.z - planet.position[2];
  const dist = Math.sqrt(Math.max(1, dx * dx + dy * dy + dz * dz));
  const invDist = 1 / dist;
  const nx = dx * invDist;
  const ny = dy * invDist;
  const nz = dz * invDist;

  const refSurfaceR = surfaceRadius ?? planet.radius;
  const surfaceAlt = Math.max(0, dist - refSurfaceR);
  const meanAlt = Math.max(0, dist - planet.radius);

  if (!profile.hasAtmosphere || dist >= planet.atmosphereRadius) {
    return {
      hasAtmosphere: profile.hasAtmosphere,
      inAtmosphere: false,
      altitude: surfaceAlt,
      pressureAtm: 0,
      densityKgM3: 0,
      atmosphereFactor: 0,
      ambientTempK: profile.hasAtmosphere ? profile.tropopauseTempK : profile.surfaceTempK,
      scaleHeightMeters: profile.scaleHeightMeters,
      gasSpecificConstantRatio: profile.gasSpecificConstantRatio,
      adiabaticGamma: profile.adiabaticGamma,
      windVelocity: { x: 0, y: 0, z: 0 },
      windSpeedMs: 0,
      cloudImmersion: 0,
      activeCloudLayerName: null,
      activeCloudColor: profile.hazeColor,
      visibilityMeters: 999999,
      turbulenceAccel: { x: 0, y: 0, z: 0 },
      plasmaEntryColor: profile.plasmaEntryColor,
      categoryLabel: profile.categoryLabel,
      hazeOpacity: 0,
    };
  }

  const thickness = Math.max(120, profile.thicknessMeters);
  const altRatio = clamp(surfaceAlt / thickness, 0, 1);
  const scaleH = Math.max(40, profile.scaleHeightMeters);

  // Hydrostatic exponential decay with smooth Karman edge taper at atmosphereRadius
  const barometric = Math.exp(-surfaceAlt / scaleH);
  const edgeTaper = Math.max(0, 1 - Math.pow(altRatio, 2.4));
  const ambientTempK = Math.max(
    42,
    Math.round(
      profile.surfaceTempK +
        (profile.tropopauseTempK - profile.surfaceTempK) * Math.min(1, altRatio * 1.15)
    )
  );

  // Physical static pressure (atm) & ideal gas density (kg/m^3)
  const pressureAtm = Math.max(0, profile.surfacePressureAtm * barometric * edgeTaper);
  const isGasGiant =
    planet.isGasOrIceGiant === true ||
    planet.biome === 'gas-giant' ||
    planet.biome === 'ice-giant';
  const refPressureForDensity = isGasGiant
    ? Math.min(pressureAtm, 14.0 * barometric * edgeTaper + pressureAtm * 0.08)
    : pressureAtm;
  const densityKgM3 =
    profile.specificGasConstant > 1
      ? Math.max(
          0,
          (refPressureForDensity * ATM_TO_PASCALS) /
            (profile.specificGasConstant * Math.max(42, ambientTempK))
        )
      : 0;

  // Aerodynamic atmosphereFactor calibrated so Earth sea-level (~1.225 kg/m^3) ~= 1.0..1.25
  // preserving crisp subsonic/supersonic flight feel and Sutton-Graves entry onset.
  const densityNorm = densityKgM3 / EARTH_SEA_LEVEL_DENSITY;
  const legacyBarometric = barometric * edgeTaper * Math.min(1.25, planet.atmosphereDensity);
  const atmosphereFactor = clamp(
    0.55 * legacyBarometric + 0.45 * Math.min(2.2, densityNorm),
    0,
    2.5
  );

  // Evaluate multi-layer dynamic cloud immersion & active cloud deck
  // Fast altitude bounds check avoids iterating or evaluating 3D gyroid FBM when below or above all cloud decks
  let cloudImmersion = 0;
  let activeCloudLayerName: string | null = null;
  let activeCloudColor = profile.hazeColor;
  let activeLayerWindSpeed = profile.windBaseSpeedMs;
  let activeLayerTurbulence = profile.turbulenceIntensity * 0.25;
  let activeLayerWindDir = 0;

  const layers = profile.cloudLayers;
  const layerCount = layers.length;
  if (
    layerCount > 0 &&
    meanAlt >= layers[0].altitudeMin - 32 &&
    meanAlt <= layers[layerCount - 1].altitudeMax + 32
  ) {
    for (let i = 0; i < layerCount; i++) {
      const layer = layers[i];
      const margin = 32;
      if (meanAlt >= layer.altitudeMin - margin && meanAlt <= layer.altitudeMax + margin) {
        const centerAlt = 0.5 * (layer.altitudeMin + layer.altitudeMax);
        const halfThick = Math.max(24, 0.5 * (layer.altitudeMax - layer.altitudeMin) + margin);
        const normDist = Math.abs(meanAlt - centerAlt) / halfThick;
        const verticalBell = Math.max(0, 1 - normDist * normDist);

        // 3D drifting cloud pattern matching the shader's wind-advected gyroid density
        const driftX = elapsedTime * 0.012 * Math.cos(layer.windDirectionRad);
        const driftZ = elapsedTime * 0.012 * Math.sin(layer.windDirectionRad);
        const noiseVal = sampleGyroidCloudNoise(
          nx * layer.scale + driftX,
          ny * layer.scale,
          nz * layer.scale + driftZ
        );
        const threshold = clamp(1.0 - layer.coverage, 0.08, 0.85);
        const cloudPatch = smoothstep(threshold * 0.65, Math.min(0.98, threshold + 0.34), noiseVal);
        // Guarantee meaningful cloud body inside the deck even between puffs so flying through feels volumetric
        const localImmersion = clamp(
          verticalBell * layer.density * (0.28 + 0.72 * cloudPatch),
          0,
          1
        );

        if (localImmersion > cloudImmersion) {
          cloudImmersion = localImmersion;
          activeCloudLayerName = layer.name;
          activeCloudColor = layer.color;
          activeLayerWindSpeed = layer.windSpeedMs;
          activeLayerTurbulence = layer.turbulence;
          activeLayerWindDir = layer.windDirectionRad;
        }
      }
    }
  }

  // Atmospheric wind field:
  // East-west zonal tangent vector around planetary spin axis (0, 1, 0) + altitude jetstream + gust
  // Smoothly tapered to ZERO below 28m surface altitude so parked/landing ships NEVER slide sideways!
  const surfaceWindTaper = isGasGiant ? 1.0 : smoothstep(28, 125, surfaceAlt);
  const altJetBoost = 1.0 + Math.sin(altRatio * Math.PI) * 0.55;
  let eastX = -nz;
  let eastY = 0;
  let eastZ = nx;
  const eastLen = Math.hypot(eastX, eastY, eastZ);
  if (eastLen > 1e-4) {
    eastX /= eastLen;
    eastZ /= eastLen;
  } else {
    eastX = 1;
    eastZ = 0;
  }
  // North tangent vector orthogonal to radial normal & east
  const northX = ny * eastZ - nz * eastY;
  const northY = nz * eastX - nx * eastZ;
  const northZ = nx * eastY - ny * eastX;

  const cosDir = Math.cos(activeLayerWindDir * 0.35);
  const sinDir = Math.sin(activeLayerWindDir * 0.35);
  const dirX = eastX * cosDir + northX * sinDir;
  const dirY = eastY * cosDir + northY * sinDir;
  const dirZ = eastZ * cosDir + northZ * sinDir;

  // Planetary atmosphere boundary layer wind + co-rotation differential
  const effectiveWindMag =
    activeLayerWindSpeed *
    altJetBoost *
    surfaceWindTaper *
    Math.min(1.0, Math.sqrt(Math.max(0.05, atmosphereFactor))) *
    (0.85 + 0.15 * Math.sin(elapsedTime * 0.7 + ny * 6.0));

  let wx = dirX * effectiveWindMag;
  let wy = dirY * effectiveWindMag;
  let wz = dirZ * effectiveWindMag;

  // Thermal updrafts over volcanic calderas & buoyant deep gas-giant updrafts
  const gust = Math.sin(elapsedTime * 1.3 + ny * 9.0) * 0.5 + 0.5;
  if (planet.hasLava || planet.biome === 'volcanic') {
    const updraft = 3.2 * atmosphereFactor * gust * surfaceWindTaper;
    wx += nx * updraft;
    wy += ny * updraft;
    wz += nz * updraft;
  }
  if (isGasGiant && dist < planet.radius + 260) {
    const gasCrush = clamp((planet.radius + 260 - dist) / 360, 0, 1);
    const buoyantUp = gasCrush * (planet.gravity * 1.45 + 18 * gust);
    wx += nx * buoyantUp;
    wy += ny * buoyantUp;
    wz += nz * buoyantUp;
  }

  // Atmospheric & in-cloud turbulence acceleration (only in flight above ground!)
  const turbMag =
    surfaceWindTaper *
    Math.min(1.0, atmosphereFactor) *
    (activeLayerTurbulence * cloudImmersion * 9.5 + profile.stormIntensity * 1.8);
  const turbX = Math.sin(elapsedTime * 3.7 + pos.x * 0.025) * turbMag;
  const turbY = Math.cos(elapsedTime * 4.3 + pos.y * 0.025) * turbMag * 0.85;
  const turbZ = Math.sin(elapsedTime * 3.1 + pos.z * 0.025 + 1.4) * turbMag;

  // Dynamic meteorological visibility (Koschmieder / Beer-Lambert optical extinction inside cloud banks)
  const baseVis = profile.visibilityMeters * (1 + altRatio * 1.15);
  const cloudVisFactor = Math.exp(-cloudImmersion * 4.4);
  const visibilityMeters = Math.round(clamp(baseVis * cloudVisFactor, 75, 25000));

  return {
    hasAtmosphere: true,
    inAtmosphere: true,
    altitude: surfaceAlt,
    pressureAtm: Number(pressureAtm.toFixed(3)),
    densityKgM3: Number(densityKgM3.toFixed(4)),
    atmosphereFactor,
    ambientTempK,
    scaleHeightMeters: scaleH,
    gasSpecificConstantRatio: profile.gasSpecificConstantRatio,
    adiabaticGamma: profile.adiabaticGamma,
    windVelocity: { x: wx, y: wy, z: wz },
    windSpeedMs: Number(Math.hypot(wx, wy, wz).toFixed(1)),
    cloudImmersion: Number(cloudImmersion.toFixed(3)),
    activeCloudLayerName: cloudImmersion > 0.08 ? activeCloudLayerName : null,
    activeCloudColor,
    visibilityMeters,
    turbulenceAccel: { x: turbX, y: turbY, z: turbZ },
    plasmaEntryColor: profile.plasmaEntryColor,
    categoryLabel: profile.categoryLabel,
    hazeOpacity: profile.hazeOpacity * clamp(atmosphereFactor, 0, 1),
  };
}

export interface HullPressureRating {
  maxRatedPressureAtm: number;
  maxRatedDynamicPressureKpa: number;
}

export const SHIP_PRESSURE_RATINGS: Record<ShipId, HullPressureRating> = {
  titan: { maxRatedPressureAtm: 34, maxRatedDynamicPressureKpa: 520 },
  vanguard: { maxRatedPressureAtm: 15, maxRatedDynamicPressureKpa: 320 },
  phantom: { maxRatedPressureAtm: 12, maxRatedDynamicPressureKpa: 360 },
  valkyrie: { maxRatedPressureAtm: 9.5, maxRatedDynamicPressureKpa: 265 },
};

export interface HullPressureStressResult {
  /** Normalized structural pressure stress (0..2+; >0.75 warning, >1.0 structural damage) */
  stressRatio: number;
  /** Structural hull damage per second (strictly 0 when within ship's design pressure envelope!) */
  structuralDamagePerSec: number;
  maxRatedPressureAtm: number;
  maxRatedDynamicPressureKpa: number;
}

/**
 * Evaluates structural hull pressure loading from BOTH ambient hydrostatic pressure P(h)
 * and aerodynamic dynamic pressure q = 0.5 * rho * v_rel^2.
 * Ships never suffer artificial damage under normal flight pressures — damage only occurs
 * when ambient pressure or hypersonic dynamic pressure exceeds the specific ship's structural rating.
 */
export function evaluateHullPressureStress(
  shipId: ShipId,
  ambientPressureAtm: number,
  dynamicPressureKpa: number
): HullPressureStressResult {
  const rating = SHIP_PRESSURE_RATINGS[shipId] ?? SHIP_PRESSURE_RATINGS.vanguard;
  const staticRatio = Math.max(0, ambientPressureAtm) / rating.maxRatedPressureAtm;
  const dynamicRatio = Math.max(0, dynamicPressureKpa) / rating.maxRatedDynamicPressureKpa;
  const stressRatio = Math.max(staticRatio, dynamicRatio);

  if (stressRatio <= 1.0) {
    return {
      stressRatio: Number(stressRatio.toFixed(3)),
      structuralDamagePerSec: 0,
      maxRatedPressureAtm: rating.maxRatedPressureAtm,
      maxRatedDynamicPressureKpa: rating.maxRatedDynamicPressureKpa,
    };
  }

  const overload = stressRatio - 1.0;
  const structuralDamagePerSec = Number(
    Math.min(42, (overload * 14 + overload * overload * 22)).toFixed(2)
  );
  return {
    stressRatio: Number(stressRatio.toFixed(3)),
    structuralDamagePerSec,
    maxRatedPressureAtm: rating.maxRatedPressureAtm,
    maxRatedDynamicPressureKpa: rating.maxRatedDynamicPressureKpa,
  };
}
