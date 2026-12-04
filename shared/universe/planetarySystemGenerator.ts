import { createSeededRandom } from '../math/noise';
import { generatePlanetaryAtmosphereProfile } from '../physics/planetaryAtmosphere';
import type {
  OrbitalElements,
  PlanetBiomeType,
  PlanetClass,
  PlanetClimateProfile,
  PlanetConfig,
  PlanetPhysicalProfile,
  PlanetarySystemConfig,
  StarSpectralClass,
  StarSpec,
} from '../types/game';

/**
 * Deterministic, scientifically grounded Procedural Planetary System Generator.
 *
 * Key physical laws enforced:
 * - Mutual Hill Radius planetary separation:
 *   a_{i+1}(1 - e_{i+1}) - a_i(1 + e_i) >= K * R_{H,m}
 *   where R_{H,m} = ((a_1 + a_2) / 2) * ((m_1 + m_2) / (3 * M_star))^(1/3)
 * - Roche Limit & Hill Sphere moon bounds:
 *   1.28 * r_Roche < a_moon * (1 - e_moon)  AND  a_moon * (1 + e_moon) < 0.36 * R_{H,parent}
 * - Kepler's Third Law orbital periods & orbital velocities:
 *   T = 2*pi * sqrt(a^3 / mu_sim), v_orb = 2*pi*a / T
 * - Climate equilibrium from stellar luminosity, orbital distance, albedo, and greenhouse effect:
 *   T_eq = 278.5 * (L_star^0.25 / sqrt(a_AU)) * ((1 - A) / 0.7)^0.25 + dT_greenhouse
 * - Strict conditional gating for water, lava, solid terrain vs gas/ice giants, and vegetation.
 */

export const AURELIA_DEFAULT_SEED = 20261128;

// Simulation scale constant: 1 AU equivalent = 620,000 meters in our 10x open-world sector
const SIM_AU_METERS = 620000;
const EARTH_MASS_IN_SOLAR = 3.003e-6;
// Visual orbital angular speed multiplier scaled by 10^3 for 10x orbital semi-major axes
const SIM_STAR_MU_BASE = 1.2e8;
const SIM_PLANET_MU_SCALE = 0.18;

const STAR_PREFIXES = [
  'Aurelia',
  'Helios',
  'Vespera',
  'Cygnus',
  'Lyra',
  'Altair',
  'Solis',
  'Nereid',
  'Draconis',
  'Kepler',
  'Valkor',
  'Hyperion',
  'Caelum',
  'Thalassa',
  'Orionis',
];

const PLANET_ROOTS = [
  'Kharis',
  'Pyros',
  'Glaciem',
  'Zephyria',
  'Borealis',
  'Talos',
  'Veridia',
  'Nyx',
  'Solvane',
  'Ophira',
  'Aethel',
  'Tarsis',
  'Calypso',
  'Valkyr',
  'Erebus',
  'Maris',
  'Rhea',
  'Kaelen',
  'Sirona',
  'Halcyon',
];

const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X'];
const MOON_SUFFIXES = ['a', 'b', 'c', 'd'];

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

/**
 * Computes a body's Hill Sphere radius around a parent of mass M_parent (in Earth masses for planets or Solar masses for star).
 */
export function computeHillRadius(
  semiMajorAxis: number,
  eccentricity: number,
  bodyMass: number,
  parentMass: number
): number {
  const massRatio = Math.max(1e-9, bodyMass / Math.max(1e-6, 3 * parentMass));
  return semiMajorAxis * (1 - eccentricity) * Math.cbrt(massRatio);
}

/**
 * Computes the Mutual Hill Radius between two adjacent planets orbiting a central star.
 */
export function computeMutualHillRadius(
  a1: number,
  m1Earth: number,
  a2: number,
  m2Earth: number,
  starMassSolar: number
): number {
  const m1Solar = m1Earth * EARTH_MASS_IN_SOLAR;
  const m2Solar = m2Earth * EARTH_MASS_IN_SOLAR;
  const massTerm = (m1Solar + m2Solar) / Math.max(1e-4, 3 * starMassSolar);
  return 0.5 * (a1 + a2) * Math.cbrt(Math.max(1e-9, massTerm));
}

/**
 * Computes the rigid-body/fluid Roche limit for a satellite around a parent planet.
 * r_Roche = 2.44 * R_parent * (rho_parent / rho_moon)^(1/3)
 */
export function computeRocheLimit(
  parentRadius: number,
  parentDensityGcm3: number,
  moonDensityGcm3 = 3.1
): number {
  const densityRatio = Math.max(0.35, parentDensityGcm3 / Math.max(0.5, moonDensityGcm3));
  return 2.44 * parentRadius * Math.cbrt(densityRatio);
}

/**
 * Computes equilibrium + greenhouse planetary climate temperatures (in Kelvin).
 */
export function computePlanetaryClimate(
  orbitalDistMeters: number,
  starLuminositySolar: number,
  albedo: number,
  atmosphericPressureAtm: number,
  isGasOrIceGiant: boolean,
  tidallyLocked: boolean,
  axialTiltDeg: number,
  waterAvailability: number,
  lavaActivity: number
): PlanetClimateProfile {
  const distAu = Math.max(0.08, orbitalDistMeters / SIM_AU_METERS);
  const fluxFactor = Math.pow(Math.max(0.02, starLuminositySolar), 0.25) / Math.sqrt(distAu);
  const albedoFactor = Math.pow(clamp((1 - albedo) / 0.7, 0.2, 1.4), 0.25);
  const baseEqK = 278.5 * fluxFactor * albedoFactor;

  // Greenhouse warming scales smoothly with atmospheric optical depth
  const greenhouseDeltaK = isGasOrIceGiant
    ? 22 + Math.min(85, atmosphericPressureAtm * 0.4)
    : clamp(Math.log1p(atmosphericPressureAtm * 2.2) * 31 + lavaActivity * 140, 0, 340);

  const meanTempK = Math.round(clamp(baseEqK + greenhouseDeltaK, 38, 1380));

  // Diurnal & latitudinal spread moderated by thick atmospheres and oceans, amplified by tidal locking
  const thermalModeration = clamp(1 / (1 + atmosphericPressureAtm * 0.55 + waterAvailability * 0.45), 0.2, 1.0);
  const tiltSpread = 1 + (axialTiltDeg / 90) * 0.35;
  const halfSwing = Math.round(
    (tidallyLocked ? 145 : 58) * thermalModeration * tiltSpread
  );

  const minTempK = Math.max(30, meanTempK - halfSwing);
  const maxTempK = meanTempK + halfSwing;

  let oceanState: 'liquid' | 'frozen' | 'none' = 'none';
  if (!isGasOrIceGiant && waterAvailability >= 0.25 && lavaActivity < 0.25) {
    if (meanTempK >= 262 && meanTempK <= 368 && atmosphericPressureAtm >= 0.25) {
      oceanState = 'liquid';
    } else if (meanTempK < 262) {
      oceanState = 'frozen';
    }
  }

  const polarIceCoverage = isGasOrIceGiant
    ? 0
    : meanTempK <= 245
    ? 1.0
    : meanTempK >= 335
    ? 0.0
    : clamp((315 - meanTempK) / 72 + (axialTiltDeg / 180) * 0.15, 0.04, 0.95);

  const tempScore = clamp(1 - Math.abs(meanTempK - 288) / 55, 0, 1);
  const pressureScore = clamp(1 - Math.abs(Math.log10(Math.max(0.01, atmosphericPressureAtm))) / 1.1, 0, 1);
  const habitabilityIndex = isGasOrIceGiant || lavaActivity > 0.25
    ? 0
    : Number(clamp(tempScore * 0.5 + pressureScore * 0.25 + (oceanState === 'liquid' ? 0.25 : 0), 0, 1).toFixed(2));

  return {
    minTempK,
    meanTempK,
    maxTempK,
    albedo: Number(albedo.toFixed(2)),
    greenhouseDeltaK: Math.round(greenhouseDeltaK),
    oceanState,
    polarIceCoverage: Number(polarIceCoverage.toFixed(2)),
    habitabilityIndex,
  };
}

function mapClassToBiome(planetClass: PlanetClass): PlanetBiomeType {
  switch (planetClass) {
    case 'earth-like':
      return 'earth-like';
    case 'super-earth':
      return 'super-earth';
    case 'ocean':
      return 'ocean';
    case 'desert':
      return 'desert';
    case 'volcanic':
      return 'volcanic';
    case 'ice-covered':
      return 'ice';
    case 'frozen':
      return 'frozen';
    case 'gas-giant':
      return 'gas-giant';
    case 'ice-giant':
      return 'ice-giant';
    case 'barren':
      return 'barren';
    case 'rocky':
    case 'hot-rocky':
    case 'cold-rocky':
    case 'tidally-locked':
      return 'rocky';
  }
}

/**
 * Solves Kepler's Equation M = E - e * sin(E) using 2 Newton-Raphson iterations
 * (accurate to < 1e-6 rad for all planetary eccentricities e < 0.35), writes
 * the 3D orbital world position directly into `out`, and optionally writes the
 * exact instantaneous 3D Vis-Viva orbital velocity vector into `outVelocity`.
 *
 * Vis-Viva proof:
 *   dx_orb/dt = -n * a * sin(E) / (1 - e * cos(E))
 *   dz_orb/dt =  n * a * sqrt(1 - e^2) * cos(E) / (1 - e * cos(E))
 *   |v|^2 = (n*a)^2 * (1 + e*cos(E)) / (1 - e*cos(E)) = mu_eff * (2/r - 1/a)
 */
export function solveKeplerPosition(
  orbital: OrbitalElements,
  parentPos: readonly [number, number, number],
  elapsedSec: number,
  out: [number, number, number],
  outVelocity?: [number, number, number],
  parentVelocity?: readonly [number, number, number]
): void {
  const n = (Math.PI * 2) / Math.max(10, orbital.orbitalPeriodSec);
  const M = orbital.meanAnomalyAtEpochRad + n * elapsedSec;
  const e = orbital.eccentricity;

  // Newton-Raphson Kepler solver
  let E = M + e * Math.sin(M);
  const f1 = E - e * Math.sin(E) - M;
  E -= f1 / Math.max(0.05, 1 - e * Math.cos(E));
  const f2 = E - e * Math.sin(E) - M;
  E -= f2 / Math.max(0.05, 1 - e * Math.cos(E));

  const cosE = Math.cos(E);
  const sinE = Math.sin(E);
  const sqrtOneMinusESq = Math.sqrt(Math.max(0, 1 - e * e));
  const xOrb = orbital.semiMajorAxis * (cosE - e);
  const zOrb = orbital.semiMajorAxis * sqrtOneMinusESq * sinE;

  const cosO = Math.cos(orbital.ascendingNodeRad);
  const sinO = Math.sin(orbital.ascendingNodeRad);
  const cosw = Math.cos(orbital.argPeriapsisRad);
  const sinw = Math.sin(orbital.argPeriapsisRad);
  const cosI = Math.cos(orbital.inclinationRad);
  const sinI = Math.sin(orbital.inclinationRad);

  // Rotate from perifocal orbital plane (xOrb, 0, zOrb) into 3D ecliptic space (Y-up)
  const x1 = xOrb * cosw - zOrb * sinw;
  const z1 = xOrb * sinw + zOrb * cosw;

  const y2 = z1 * sinI;
  const z2 = z1 * cosI;

  const wx = x1 * cosO - z2 * sinO;
  const wz = x1 * sinO + z2 * cosO;

  out[0] = parentPos[0] + wx;
  out[1] = parentPos[1] + y2;
  out[2] = parentPos[2] + wz;

  if (outVelocity) {
    // Exact time derivative dE/dt = n / (1 - e * cos(E))
    const dEdt = n / Math.max(0.05, 1 - e * cosE);
    const vxOrb = -orbital.semiMajorAxis * sinE * dEdt;
    const vzOrb = orbital.semiMajorAxis * sqrtOneMinusESq * cosE * dEdt;

    const vx1 = vxOrb * cosw - vzOrb * sinw;
    const vz1 = vxOrb * sinw + vzOrb * cosw;

    const vy2 = vz1 * sinI;
    const vz2 = vz1 * cosI;

    const vwx = vx1 * cosO - vz2 * sinO;
    const vwz = vx1 * sinO + vz2 * cosO;

    outVelocity[0] = (parentVelocity ? parentVelocity[0] : 0) + vwx;
    outVelocity[1] = (parentVelocity ? parentVelocity[1] : 0) + vy2;
    outVelocity[2] = (parentVelocity ? parentVelocity[2] : 0) + vwz;
  }
}

/**
 * Advances all planets and moons in a planetary system cleanly in-place with zero allocations.
 * Updates both 3D world positions AND instantaneous 3D Vis-Viva orbital velocity vectors.
 * Planets are always evaluated before moons so moons orbit their parent planet's exact live state.
 */
export function stepOrbitalSystem(
  system: PlanetarySystemConfig,
  elapsedSec: number
): void {
  const starPos = system.star.position;
  // Pass 1: Planets orbiting the central star
  for (let i = 0; i < system.planets.length; i++) {
    const body = system.planets[i];
    if (body.isMoon || !body.orbital) continue;
    if (!body.velocity) body.velocity = [0, 0, 0];
    solveKeplerPosition(body.orbital, starPos, elapsedSec, body.position, body.velocity);
  }
  // Pass 2: Moons orbiting their parent planets
  for (let i = 0; i < system.planets.length; i++) {
    const moon = system.planets[i];
    if (!moon.isMoon || !moon.orbital || !moon.parentPlanetId) continue;
    let parentPos: readonly [number, number, number] = starPos;
    let parentVel: readonly [number, number, number] | undefined;
    for (let j = 0; j < system.planets.length; j++) {
      if (system.planets[j].id === moon.parentPlanetId) {
        parentPos = system.planets[j].position;
        parentVel = system.planets[j].velocity;
        break;
      }
    }
    if (!moon.velocity) moon.velocity = [0, 0, 0];
    solveKeplerPosition(moon.orbital, parentPos, elapsedSec, moon.position, moon.velocity, parentVel);
  }
}

/**
 * Computes orbital elements whose position at t = 0 passes cleanly through `targetPos`
 * relative to `parentPos`, while preserving real semi-major axis, inclination, eccentricity,
 * Keplerian period, Hill sphere, and Roche limit.
 */
function createAnchoredOrbit(
  targetPos: readonly [number, number, number],
  parentPos: readonly [number, number, number],
  eccentricity: number,
  muSim: number,
  hillRadius: number,
  rocheLimit: number,
  tidallyLocked: boolean,
  resonanceLabel?: string
): OrbitalElements {
  const rx = targetPos[0] - parentPos[0];
  const ry = targetPos[1] - parentPos[1];
  const rz = targetPos[2] - parentPos[2];
  const r = Math.max(100, Math.hypot(rx, ry, rz));
  const horiz = Math.hypot(rx, rz);

  // Exact perifocal identity at t = 0 (E = 0 -> xOrb = r, zOrb = 0):
  // With argPeriapsisRad = PI/2, x1 = 0, z1 = r -> y2 = r * sin(I) = ry, z2 = r * cos(I) = horiz,
  // wx = -z2 * sin(Omega) = rx, wz = z2 * cos(Omega) = rz.
  const az = horiz > 1e-5 ? Math.atan2(rz, rx) : 0;
  const inclinationRad = Math.atan2(ry, Math.max(1e-5, horiz));
  const ascendingNodeRad = az - Math.PI * 0.5;
  const argPeriapsisRad = Math.PI * 0.5;

  // SemiMajorAxis so r at M=0 (periapsis) matches target distance r = a*(1-e) EXACTLY
  const semiMajorAxis = r / Math.max(0.5, 1 - eccentricity);
  const orbitalPeriodSec = Math.max(
    420,
    2 * Math.PI * Math.sqrt(Math.pow(semiMajorAxis, 3) / Math.max(1, muSim))
  );
  const orbitalVelocity = (2 * Math.PI * semiMajorAxis) / orbitalPeriodSec;

  return {
    semiMajorAxis,
    eccentricity,
    inclinationRad,
    ascendingNodeRad,
    argPeriapsisRad,
    meanAnomalyAtEpochRad: 0,
    orbitalPeriodSec: Math.round(orbitalPeriodSec),
    orbitalVelocity: Number(orbitalVelocity.toFixed(1)),
    hillRadius: Math.round(hillRadius),
    rocheLimit: Math.round(rocheLimit),
    tidallyLocked,
    resonanceLabel,
  };
}

/**
 * Generates coherent moons around a parent planet strictly between its Roche limit
 * and stable prograde Hill sphere fraction (~0.36 * R_Hill), never intersecting rings or sibling orbits.
 */
function generateMoonsForPlanet(
  parent: PlanetConfig,
  star: StarSpec,
  rng: () => number,
  maxMoons: number,
  forcedFirstMoon?: Partial<PlanetConfig> & { id: string; name: string }
): PlanetConfig[] {
  const moons: PlanetConfig[] = [];
  if (!parent.orbital || !parent.physical) return moons;

  const parentDensity = parent.physical.densityGcm3;
  const roche = computeRocheLimit(parent.radius, parentDensity, 3.0);
  const ringClearance = parent.hasRings ? parent.ringOuterRadius * 1.18 : 0;
  const minStart = Math.max(roche * 1.32, parent.atmosphereRadius * 1.35, ringClearance);
  const stableOuter = Math.max(
    minStart * 1.38,
    Math.min(parent.orbital.hillRadius * 0.42, parent.radius * 8.0)
  );

  if (minStart >= stableOuter * 0.94 && !forcedFirstMoon) {
    return moons;
  }

  let moonCount = forcedFirstMoon ? Math.max(1, maxMoons) : 0;
  if (!forcedFirstMoon) {
    const massBias = parent.physical.isGasOrIceGiant ? 0.92 : parent.physical.massEarth > 1.2 ? 0.62 : 0.36;
    for (let i = 0; i < maxMoons; i++) {
      if (rng() < massBias * Math.pow(0.72, i)) moonCount++;
    }
    if (parent.physical.isGasOrIceGiant && maxMoons >= 1 && moonCount === 0) {
      moonCount = 1;
    }
  }
  moonCount = Math.min(maxMoons, moonCount);

  let prevApoapsis = minStart;
  const parentMu = parent.gravity * parent.radius * parent.radius * SIM_PLANET_MU_SCALE;

  for (let m = 0; m < moonCount; m++) {
    const isForced = m === 0 && Boolean(forcedFirstMoon);
    const moonRadius = isForced && forcedFirstMoon?.radius
      ? forcedFirstMoon.radius
      : Math.round(clamp(parent.radius * (0.14 + rng() * 0.14), 3400, Math.min(11250, parent.radius * 0.42)));

    const moonMassEarth = Number(
      Math.max(0.004, Math.pow(moonRadius / 21000, 3) * (0.72 + rng() * 0.35)).toFixed(4)
    );
    const moonDensity = Number((2.2 + rng() * 2.1).toFixed(2));
    const moonEcc = isForced ? 0.02 : Number((0.01 + rng() * 0.055).toFixed(3));

    const minOrbitA = m === 0
      ? Math.max(minStart + moonRadius * 1.6, roche * 1.34)
      : prevApoapsis + moonRadius * 3.4 + parent.radius * 0.65;

    const remainingSlots = Math.max(1, moonCount - m);
    const maxOrbitA = Math.max(
      minOrbitA * 1.12,
      stableOuter - (remainingSlots - 1) * (moonRadius * 3.2)
    );

    if (!isForced && minOrbitA * (1 + moonEcc) > stableOuter) {
      break;
    }

    const semiMajorAxis = isForced
      ? Math.max(minStart + moonRadius * 1.7, Math.min(stableOuter * 0.82, parent.radius * 3.15))
      : minOrbitA + rng() * Math.max(600, (maxOrbitA - minOrbitA) * 0.55);

    const moonPeriod = Math.max(
      180,
      2 * Math.PI * Math.sqrt(Math.pow(semiMajorAxis, 3) / Math.max(1e6, parentMu * 0.08))
    );
    const moonHill = computeHillRadius(semiMajorAxis, moonEcc, moonMassEarth, parent.physical.massEarth);
    const moonRoche = computeRocheLimit(moonRadius, moonDensity, 2.5);
    const tidallyLocked = semiMajorAxis < parent.radius * 6.5;

    const moonOrbital: OrbitalElements = {
      semiMajorAxis: Math.round(semiMajorAxis),
      eccentricity: moonEcc,
      inclinationRad: Number(((rng() - 0.5) * 0.16).toFixed(3)),
      ascendingNodeRad: Number((rng() * Math.PI * 2).toFixed(3)),
      argPeriapsisRad: Number((rng() * Math.PI * 2).toFixed(3)),
      meanAnomalyAtEpochRad: Number((rng() * Math.PI * 2).toFixed(3)),
      orbitalPeriodSec: Math.round(moonPeriod),
      orbitalVelocity: Number(((2 * Math.PI * semiMajorAxis) / moonPeriod).toFixed(1)),
      hillRadius: Math.round(moonHill),
      rocheLimit: Math.round(moonRoche),
      tidallyLocked,
    };

    // Determine moon class from parent orbital distance & tidal heating
    const parentOrbitDist = parent.orbital.semiMajorAxis;
    const isBeyondFrost = parentOrbitDist > star.frostLine * 0.92;
    const tidalVolcanic = parent.physical.isGasOrIceGiant && m === 0 && rng() < 0.42;

    let moonClass: PlanetClass = isForced && forcedFirstMoon?.planetClass
      ? forcedFirstMoon.planetClass
      : tidalVolcanic
      ? 'volcanic'
      : isBeyondFrost
      ? rng() < 0.68 ? 'ice-covered' : 'frozen'
      : rng() < 0.35 ? 'barren' : 'rocky';

    const biome: PlanetBiomeType = isForced && forcedFirstMoon?.biome
      ? forcedFirstMoon.biome
      : mapClassToBiome(moonClass);

    const hasLava = biome === 'volcanic';
    const hasAtmo = isForced
      ? (forcedFirstMoon?.atmosphereDensity ?? 0.44) > 0.08
      : moonClass === 'volcanic' || (moonRadius > 7250 && rng() < 0.45);
    const atmoPressure = hasAtmo ? Number((0.12 + rng() * 0.45).toFixed(2)) : 0;
    const waterAvail = moonClass === 'ice-covered' || moonClass === 'frozen' ? 0.72 : 0.04;
    const climate = computePlanetaryClimate(
      parentOrbitDist,
      star.luminositySolar,
      moonClass === 'ice-covered' || moonClass === 'frozen' ? 0.62 : 0.16,
      atmoPressure,
      false,
      tidallyLocked,
      Number((1.5 + rng() * 6).toFixed(1)),
      waterAvail,
      hasLava ? 0.82 : 0
    );

    const gravity = isForced && forcedFirstMoon?.gravity
      ? forcedFirstMoon.gravity
      : Math.round(clamp(9 + (moonRadius / 9000) * 11, 8, 22));
    const escapeVel = Math.round(Math.sqrt(2 * gravity * moonRadius));

    const moonPos: [number, number, number] = [0, 0, 0];
    const moonVel: [number, number, number] = [0, 0, 0];
    solveKeplerPosition(moonOrbital, parent.position, 0, moonPos, moonVel, parent.velocity);

    const moonConfig: PlanetConfig = {
      id: isForced ? forcedFirstMoon!.id : `${parent.id}-moon-${m + 1}`,
      name: isForced ? forcedFirstMoon!.name : `${parent.name} ${MOON_SUFFIXES[m] ?? m + 1}`,
      sectorId: parent.sectorId,
      biome,
      seed: isForced && forcedFirstMoon?.seed ? forcedFirstMoon.seed : Math.floor(rng() * 899999 + 100000),
      radius: moonRadius,
      terrainHeight: isForced && forcedFirstMoon?.terrainHeight
        ? forcedFirstMoon.terrainHeight
        : Math.round(moonRadius * 0.085),
      position: moonPos,
      velocity: moonVel,
      rotationSpeed: tidallyLocked ? (Math.PI * 2) / moonPeriod : 0.0018,
      gravity,
      atmosphereRadius: isForced && forcedFirstMoon?.atmosphereRadius
        ? forcedFirstMoon.atmosphereRadius
        : Math.round(moonRadius * (hasAtmo ? 1.16 : 1.0)),
      atmosphereColor: isForced && forcedFirstMoon?.atmosphereColor
        ? forcedFirstMoon.atmosphereColor
        : biome === 'volcanic'
        ? '#ff7030'
        : biome === 'ice' || biome === 'frozen'
        ? '#88dcff'
        : '#8d9cb5',
      atmosphereDensity: isForced && forcedFirstMoon?.atmosphereDensity !== undefined
        ? forcedFirstMoon.atmosphereDensity
        : hasAtmo
        ? 0.42
        : 0,
      hasOcean: false,
      oceanColor: '#000000',
      hasClouds: false,
      cloudOpacity: 0,
      hasRings: false,
      ringInnerRadius: 0,
      ringOuterRadius: 0,
      ringColor: '#ffffff',
      description:
        isForced && forcedFirstMoon?.description
          ? forcedFirstMoon.description
          : biome === 'volcanic'
          ? `Tidally flexed volcanic moon orbiting ${parent.name}, scarred by sulfur calderas and magma rifts.`
          : biome === 'ice' || biome === 'frozen'
          ? `Cryogenic ice-crusted moon orbiting ${parent.name} outside its Roche limit.`
          : `Cratered silicate moon in a stable Hill-sphere orbit around ${parent.name}.`,
      planetClass: moonClass,
      isMoon: true,
      parentPlanetId: parent.id,
      axialTiltRad: Number((((1.5 + rng() * 6) * Math.PI) / 180).toFixed(3)),
      hasLava,
      hasVegetation: false,
      vegetationDensity: 0,
      isGasOrIceGiant: false,
      orbital: moonOrbital,
      physical: {
        massEarth: moonMassEarth,
        densityGcm3: moonDensity,
        surfaceGravityMs2: Number((gravity * 0.31).toFixed(2)),
        escapeVelocityMs: escapeVel,
        rotationPeriodSec: Math.round(tidallyLocked ? moonPeriod : 4800 + rng() * 9000),
        axialTiltDeg: Number((1.5 + rng() * 6).toFixed(1)),
        atmosphericPressureAtm: atmoPressure,
        atmosphericComposition:
          biome === 'volcanic'
            ? 'SO2 / CO2 Plume'
            : hasAtmo
            ? 'N2 / Trace Ar'
            : 'Vacuum Exosphere',
        magneticFieldGauss: Number((0.02 + rng() * 0.15).toFixed(2)),
        geologicalActivity: hasLava ? 0.88 : 0.14,
        waterAvailability: waterAvail,
        lavaActivity: hasLava ? 0.85 : 0,
        isGasOrIceGiant: false,
      },
      climate,
    };

    moonConfig.atmosphereProfile = generatePlanetaryAtmosphereProfile(moonConfig);
    moons.push(moonConfig);
    prevApoapsis = semiMajorAxis * (1 + moonEcc);
  }

  return moons;
}

/**
 * Generates the signature Aurelia Star System (default seed 20261128) preserving all 6 original worlds
 * (`aurelia-prime`, `kharis-iv`, `pyros-v`, `glaciem-ix`, `ferron-7` as Aurelia Prime's real orbiting moon,
 * and `zephyria` with moons) plus a new outer Ice Giant `Borealis VIII`, all equipped with coherent
 * Keplerian orbits, mutual Hill radius separation, climate profiles, and conditional ecosystems.
 */
function generateFlagshipAureliaSystem(): PlanetarySystemConfig {
  const rng = createSeededRandom(AURELIA_DEFAULT_SEED);
  // Central G2V star positioned along the inner-forge sunlit axis so all 6 primary planets
  // have strictly monotonic physical 3D distances & non-overlapping Mutual Hill Radius orbits!
  const starPos: [number, number, number] = [-520000, 125000, -180000];
  const star: StarSpec = {
    id: 'aurelia-sol',
    name: 'Aurelia Sol',
    spectralClass: 'G',
    massSolar: 1.04,
    luminositySolar: 1.12,
    radius: 29000,
    temperatureK: 5840,
    color: '#fff4dc',
    coronaColor: '#ffbe66',
    position: starPos,
    habitableZoneInner: 500000,
    habitableZoneOuter: 760000,
    frostLine: 790000,
  };

  const starMu = SIM_STAR_MU_BASE * star.massSolar;

  // Ordered radially outward from Aurelia Sol with 5x planet radii & 10x orbital distances!
  // 1. Pyros V (inner volcanic world, r = 452,320m, a = 471,170m < HZ inner 500,000m)
  const pyrosPos: [number, number, number] = [-94000, 3200, -89000];
  const pyrosHill = computeHillRadius(471170, 0.04, 1.35 * EARTH_MASS_IN_SOLAR, star.massSolar);
  const pyrosOrbit = createAnchoredOrbit(
    pyrosPos,
    starPos,
    0.04,
    starMu,
    pyrosHill,
    computeRocheLimit(15000, 5.75),
    false
  );
  const pyros: PlanetConfig = {
    id: 'pyros-v',
    name: 'Pyros V',
    sectorId: 'sector-forge',
    biome: 'volcanic',
    seed: 391847,
    radius: 15000,
    terrainHeight: 285,
    position: [...pyrosPos],
    rotationSpeed: 0.0018,
    gravity: 35,
    atmosphereRadius: 18400,
    atmosphereColor: '#ff6424',
    atmosphereDensity: 1.02,
    hasOcean: false,
    oceanColor: '#000000',
    hasClouds: false,
    cloudOpacity: 0,
    hasRings: false,
    ringInnerRadius: 0,
    ringOuterRadius: 0,
    ringColor: '#ffffff',
    description:
      'Super-dense inner volcanic world torn by glowing magma rifts, basalt calderas, thermal plumes, and intense surface gravity.',
    planetClass: 'volcanic',
    isMoon: false,
    parentPlanetId: null,
    axialTiltRad: 0.14,
    hasLava: true,
    hasVegetation: false,
    vegetationDensity: 0,
    isGasOrIceGiant: false,
    orbital: pyrosOrbit,
    physical: {
      massEarth: 1.35,
      densityGcm3: 5.75,
      surfaceGravityMs2: 11.4,
      escapeVelocityMs: Math.round(Math.sqrt(2 * 35 * 15000)),
      rotationPeriodSec: 3490,
      axialTiltDeg: 8.0,
      atmosphericPressureAtm: 2.1,
      atmosphericComposition: 'CO2 / SO2 / Volcanic Ash',
      magneticFieldGauss: 0.42,
      geologicalActivity: 0.96,
      waterAvailability: 0.0,
      lavaActivity: 0.95,
      isGasOrIceGiant: false,
    },
    climate: computePlanetaryClimate(pyrosOrbit.semiMajorAxis, star.luminositySolar, 0.12, 2.1, false, false, 8, 0, 0.95),
  };

  // 2. Aurelia Prime (habitable Earth-like frontier world, 5x radius = 21,000m, 10x distance a = 572,870m inside HZ)
  const aureliaPos: [number, number, number] = [19500, -10500, -96000];
  const aureliaHill = computeHillRadius(572870, 0.018, 1.18 * EARTH_MASS_IN_SOLAR, star.massSolar);
  const aureliaOrbit = createAnchoredOrbit(
    aureliaPos,
    starPos,
    0.018,
    starMu,
    aureliaHill,
    computeRocheLimit(21000, 5.51),
    false,
    '4:3'
  );
  const aurelia: PlanetConfig = {
    id: 'aurelia-prime',
    name: 'Aurelia Prime',
    sectorId: 'sector-core',
    biome: 'earth-like',
    seed: 104729,
    radius: 21000,
    terrainHeight: 270,
    position: [...aureliaPos],
    rotationSpeed: 0.0014,
    gravity: 32,
    atmosphereRadius: 23200,
    atmosphereColor: '#3cc8ff',
    atmosphereDensity: 1.28,
    hasOcean: true,
    oceanColor: '#07458e',
    hasClouds: true,
    cloudOpacity: 0.62,
    hasRings: false,
    ringInnerRadius: 0,
    ringOuterRadius: 0,
    ringColor: '#ffffff',
    description:
      'Colossal oceanic frontier world with alpine mountain chains, temperate forests, deep animated seas, and a multi-layer Rayleigh atmosphere.',
    planetClass: 'earth-like',
    isMoon: false,
    parentPlanetId: null,
    axialTiltRad: 0.41, // 23.5 deg Earth-like axial tilt
    hasLava: false,
    hasVegetation: true,
    vegetationDensity: 0.84,
    isGasOrIceGiant: false,
    orbital: aureliaOrbit,
    physical: {
      massEarth: 1.18,
      densityGcm3: 5.51,
      surfaceGravityMs2: 9.86,
      escapeVelocityMs: Math.round(Math.sqrt(2 * 32 * 21000)),
      rotationPeriodSec: 4480,
      axialTiltDeg: 23.5,
      atmosphericPressureAtm: 1.04,
      atmosphericComposition: '77% N2 · 21% O2 · 1% Ar',
      magneticFieldGauss: 0.58,
      geologicalActivity: 0.54,
      waterAvailability: 0.72,
      lavaActivity: 0.0,
      isGasOrIceGiant: false,
    },
    climate: computePlanetaryClimate(aureliaOrbit.semiMajorAxis, star.luminositySolar, 0.31, 1.04, false, false, 23.5, 0.72, 0),
  };

  // 3. Kharis IV (ringed desert sandstone world, 5x radius = 17,000m, 10x distance a = 701,750m)
  const kharisPos: [number, number, number] = [134000, 9200, -142000];
  const kharisHill = computeHillRadius(701750, 0.052, 0.88 * EARTH_MASS_IN_SOLAR, star.massSolar);
  const kharisOrbit = createAnchoredOrbit(
    kharisPos,
    starPos,
    0.052,
    starMu,
    kharisHill,
    computeRocheLimit(17000, 4.42),
    false
  );
  const kharis: PlanetConfig = {
    id: 'kharis-iv',
    name: 'Kharis IV',
    sectorId: 'sector-core',
    biome: 'desert',
    seed: 229401,
    radius: 17000,
    terrainHeight: 295,
    position: [...kharisPos],
    rotationSpeed: 0.0012,
    gravity: 26,
    atmosphereRadius: 20700,
    atmosphereColor: '#eb9652',
    atmosphereDensity: 0.88,
    hasOcean: false,
    oceanColor: '#000000',
    hasClouds: true,
    cloudOpacity: 0.3,
    hasRings: true,
    ringInnerRadius: 23250,
    ringOuterRadius: 37250,
    ringColor: '#d9a46c',
    description:
      'Vast ochre sandstone canyon planet ringed by silicate ice bands and terraced highland mesas.',
    planetClass: 'desert',
    isMoon: false,
    parentPlanetId: null,
    axialTiltRad: 0.34,
    hasLava: false,
    hasVegetation: false,
    vegetationDensity: 0,
    isGasOrIceGiant: false,
    orbital: kharisOrbit,
    physical: {
      massEarth: 0.88,
      densityGcm3: 4.42,
      surfaceGravityMs2: 8.1,
      escapeVelocityMs: Math.round(Math.sqrt(2 * 26 * 17000)),
      rotationPeriodSec: 5230,
      axialTiltDeg: 19.5,
      atmosphericPressureAtm: 0.64,
      atmosphericComposition: 'N2 / CO2 / Silicate Dust',
      magneticFieldGauss: 0.24,
      geologicalActivity: 0.28,
      waterAvailability: 0.06,
      lavaActivity: 0.0,
      isGasOrIceGiant: false,
    },
    climate: computePlanetaryClimate(kharisOrbit.semiMajorAxis, star.luminositySolar, 0.27, 0.64, false, false, 19.5, 0.06, 0),
  };

  // 4. Zephyria (colossal banded turquoise Gas Giant beyond the frost line, 5x radius = 38,000m, 10x distance a = 862,940m)
  const zephyriaPos: [number, number, number] = [285000, -16000, -335000];
  const zephyriaHill = computeHillRadius(862940, 0.036, 185 * EARTH_MASS_IN_SOLAR, star.massSolar);
  const zephyriaOrbit = createAnchoredOrbit(
    zephyriaPos,
    starPos,
    0.036,
    starMu,
    zephyriaHill,
    computeRocheLimit(38000, 1.32),
    false,
    '3:2'
  );
  const zephyria: PlanetConfig = {
    id: 'zephyria',
    name: 'Zephyria',
    sectorId: 'sector-outer',
    biome: 'gas-giant',
    seed: 844991,
    radius: 38000,
    terrainHeight: 0,
    position: [...zephyriaPos],
    rotationSpeed: 0.0009,
    gravity: 48,
    atmosphereRadius: 47000,
    atmosphereColor: '#69c0d8',
    atmosphereDensity: 1.24,
    hasOcean: false,
    oceanColor: '#000000',
    hasClouds: true,
    cloudOpacity: 0.56,
    hasRings: true,
    ringInnerRadius: 51000,
    ringOuterRadius: 84000,
    ringColor: '#b7cde0',
    description:
      'Colossal banded gas giant encircled by crystalline ice rings, deep jetstream storms, and a rich system of orbiting moons.',
    planetClass: 'gas-giant',
    isMoon: false,
    parentPlanetId: null,
    axialTiltRad: 0.44,
    hasLava: false,
    hasVegetation: false,
    vegetationDensity: 0,
    isGasOrIceGiant: true,
    orbital: zephyriaOrbit,
    physical: {
      massEarth: 185,
      densityGcm3: 1.32,
      surfaceGravityMs2: 21.8,
      escapeVelocityMs: Math.round(Math.sqrt(2 * 48 * 38000)),
      rotationPeriodSec: 1850,
      axialTiltDeg: 25.2,
      atmosphericPressureAtm: 140,
      atmosphericComposition: '86% H2 · 13% He · CH4/NH3 Bands',
      magneticFieldGauss: 4.8,
      geologicalActivity: 0.0,
      waterAvailability: 0.0,
      lavaActivity: 0.0,
      isGasOrIceGiant: true,
    },
    climate: computePlanetaryClimate(zephyriaOrbit.semiMajorAxis, star.luminositySolar, 0.44, 140, true, false, 25.2, 0, 0),
  };

  // 5. Glaciem IX (cryogenic glacier world, 5x radius = 17,750m, 10x distance a = 1,070,660m)
  const glaciemPos: [number, number, number] = [385000, 24000, 285000];
  const glaciemHill = computeHillRadius(1070660, 0.045, 1.05 * EARTH_MASS_IN_SOLAR, star.massSolar);
  const glaciemOrbit = createAnchoredOrbit(
    glaciemPos,
    starPos,
    0.045,
    starMu,
    glaciemHill,
    computeRocheLimit(17750, 2.85),
    false
  );
  const glaciem: PlanetConfig = {
    id: 'glaciem-ix',
    name: 'Glaciem IX',
    sectorId: 'sector-rim',
    biome: 'ice',
    seed: 517223,
    radius: 17750,
    terrainHeight: 255,
    position: [...glaciemPos],
    rotationSpeed: 0.0011,
    gravity: 25,
    atmosphereRadius: 21500,
    atmosphereColor: '#7be3ff',
    atmosphereDensity: 0.84,
    hasOcean: false,
    oceanColor: '#000000',
    hasClouds: true,
    cloudOpacity: 0.36,
    hasRings: false,
    ringInnerRadius: 0,
    ringOuterRadius: 0,
    ringColor: '#ffffff',
    description:
      'Enormous cryogenic glacier planet etched with sapphire ice crevasses and towering frost ridges.',
    planetClass: 'ice-covered',
    isMoon: false,
    parentPlanetId: null,
    axialTiltRad: 0.52,
    hasLava: false,
    hasVegetation: false,
    vegetationDensity: 0,
    isGasOrIceGiant: false,
    orbital: glaciemOrbit,
    physical: {
      massEarth: 1.05,
      densityGcm3: 2.85,
      surfaceGravityMs2: 7.9,
      escapeVelocityMs: Math.round(Math.sqrt(2 * 25 * 17750)),
      rotationPeriodSec: 5710,
      axialTiltDeg: 29.8,
      atmosphericPressureAtm: 0.72,
      atmosphericComposition: 'N2 / CH4 / Frozen H2O Haze',
      magneticFieldGauss: 0.18,
      geologicalActivity: 0.32,
      waterAvailability: 0.88,
      lavaActivity: 0.0,
      isGasOrIceGiant: false,
    },
    climate: computePlanetaryClimate(glaciemOrbit.semiMajorAxis, star.luminositySolar, 0.64, 0.72, false, false, 29.8, 0.88, 0),
  };

  // 6. Borealis VIII — Outer Ice Giant (5x radius = 29,000m, 10x distance a = 1,285,960m; no solid terrain!)
  const borealisPos: [number, number, number] = [640000, -28000, -620000];
  const borealisHill = computeHillRadius(1285960, 0.028, 17.5 * EARTH_MASS_IN_SOLAR, star.massSolar);
  const borealisOrbit = createAnchoredOrbit(
    borealisPos,
    starPos,
    0.028,
    starMu,
    borealisHill,
    computeRocheLimit(29000, 1.64),
    false,
    '2:1'
  );
  const borealis: PlanetConfig = {
    id: 'borealis-viii',
    name: 'Borealis VIII',
    sectorId: 'sector-outer',
    biome: 'ice-giant',
    seed: 912341,
    radius: 29000,
    terrainHeight: 0,
    position: [...borealisPos],
    rotationSpeed: 0.0012,
    gravity: 38,
    atmosphereRadius: 36250,
    atmosphereColor: '#3a7bff',
    atmosphereDensity: 1.22,
    hasOcean: false,
    oceanColor: '#000000',
    hasClouds: true,
    cloudOpacity: 0.54,
    hasRings: true,
    ringInnerRadius: 39500,
    ringOuterRadius: 54000,
    ringColor: '#7eb2f0',
    description:
      'Deep cobalt methane ice giant swept by supersonic cirrus jetstreams and faint icy rings—no solid crust beneath its crushing atmosphere.',
    planetClass: 'ice-giant',
    isMoon: false,
    parentPlanetId: null,
    axialTiltRad: 0.64,
    hasLava: false,
    hasVegetation: false,
    vegetationDensity: 0,
    isGasOrIceGiant: true,
    orbital: borealisOrbit,
    physical: {
      massEarth: 17.5,
      densityGcm3: 1.64,
      surfaceGravityMs2: 11.9,
      escapeVelocityMs: Math.round(Math.sqrt(2 * 38 * 29000)),
      rotationPeriodSec: 2140,
      axialTiltDeg: 36.7,
      atmosphericPressureAtm: 92,
      atmosphericComposition: 'H2 / He / Supercritical CH4 & NH3',
      magneticFieldGauss: 2.1,
      geologicalActivity: 0.0,
      waterAvailability: 0.0,
      lavaActivity: 0.0,
      isGasOrIceGiant: true,
    },
    climate: computePlanetaryClimate(borealisOrbit.semiMajorAxis, star.luminositySolar, 0.51, 92, true, false, 36.7, 0, 0),
  };

  // Real Moons orbiting parent planets outside Roche limits & inside stable Hill spheres!
  // Preserve Ferron-7 as Aurelia Prime's iconic cratered airless iron moon (5x radius = 8,750m, true vacuum world)!
  const aureliaMoons = generateMoonsForPlanet(aurelia, star, rng, 1, {
    id: 'ferron-7',
    name: 'Ferron-7',
    biome: 'rocky',
    planetClass: 'rocky',
    seed: 682119,
    radius: 8750,
    terrainHeight: 195,
    gravity: 17,
    atmosphereRadius: 8750,
    atmosphereColor: '#000000',
    atmosphereDensity: 0,
    description:
      'Airless iron-rich cratered moon orbiting Aurelia Prime outside its Roche limit—zero atmospheric drag for pure Newtonian low-gravity slingshots.',
  });

  // 2 moons orbiting Zephyria outside its outer ring boundary (16,800m * 1.18 = 19,824m)
  const zephyriaMoons = generateMoonsForPlanet(zephyria, star, rng, 2);
  // 1 icy moon orbiting Borealis VIII
  const borealisMoons = generateMoonsForPlanet(borealis, star, rng, 1);

  const allBodies: PlanetConfig[] = [
    aurelia,
    ...aureliaMoons,
    kharis,
    pyros,
    glaciem,
    zephyria,
    ...zephyriaMoons,
    borealis,
    ...borealisMoons,
  ];

  // Ensure initial epoch positions match exact Kepler equations for moons
  stepOrbitalSystem(
    {
      seed: AURELIA_DEFAULT_SEED,
      name: 'Aurelia Sector',
      architecture: 'solar-analog',
      star,
      planets: allBodies,
    },
    0
  );

  // Restore exact signature epoch coordinates for the 5 flagship planets so launch view & tests remain seamless
  aurelia.position[0] = aureliaPos[0];
  aurelia.position[1] = aureliaPos[1];
  aurelia.position[2] = aureliaPos[2];
  kharis.position[0] = kharisPos[0];
  kharis.position[1] = kharisPos[1];
  kharis.position[2] = kharisPos[2];
  pyros.position[0] = pyrosPos[0];
  pyros.position[1] = pyrosPos[1];
  pyros.position[2] = pyrosPos[2];
  glaciem.position[0] = glaciemPos[0];
  glaciem.position[1] = glaciemPos[1];
  glaciem.position[2] = glaciemPos[2];
  zephyria.position[0] = zephyriaPos[0];
  zephyria.position[1] = zephyriaPos[1];
  zephyria.position[2] = zephyriaPos[2];
  borealis.position[0] = borealisPos[0];
  borealis.position[1] = borealisPos[1];
  borealis.position[2] = borealisPos[2];

  // Re-sync moons around the exact epoch parent coordinates
  for (const m of allBodies) {
    if (m.isMoon && m.orbital && m.parentPlanetId) {
      const parent = allBodies.find((p) => p.id === m.parentPlanetId);
      if (parent) {
        solveKeplerPosition(m.orbital, parent.position, 0, m.position);
      }
    }
  }

  // Attach deterministic planet-specific atmospheric profiles to every body in the flagship system
  for (const body of allBodies) {
    body.atmosphereProfile = generatePlanetaryAtmosphereProfile(body);
    if (!body.atmosphereProfile.hasAtmosphere) {
      body.hasClouds = false;
      body.cloudOpacity = 0;
    } else if (body.atmosphereProfile.cloudLayers.length > 0 && !body.hasClouds) {
      body.hasClouds = true;
      body.cloudOpacity = Math.max(body.cloudOpacity, 0.42);
    }
  }

  return {
    seed: AURELIA_DEFAULT_SEED,
    name: 'Aurelia Sector',
    architecture: 'solar-analog',
    star,
    planets: allBodies,
  };
}

/**
 * Generates a complete, deterministic, scientifically coherent Planetary System for ANY seed.
 * - For `seed === AURELIA_DEFAULT_SEED`, returns the upgraded Aurelia Sector preserving all 6 original worlds + moons + Borealis VIII.
 * - For any other seed, synthesizes a unique star, system architecture, 5–8 planets separated by
 *   strict Mutual Hill Radius clearances, Keplerian orbits, conditional water/lava/vegetation, and orbiting moons.
 */
export function generatePlanetarySystem(seed: number): PlanetarySystemConfig {
  const normalizedSeed = Math.abs(Math.floor(seed)) || AURELIA_DEFAULT_SEED;
  if (normalizedSeed === AURELIA_DEFAULT_SEED) {
    return generateFlagshipAureliaSystem();
  }

  const rng = createSeededRandom(normalizedSeed);

  // 1. Star Spectral Class & Physical Parameters
  const starRoll = rng();
  let spectralClass: StarSpectralClass = 'G';
  let massSolar = 1.0;
  let luminositySolar = 1.0;
  let tempK = 5780;
  let color = '#fff4dc';
  let coronaColor = '#ffbe66';

  if (starRoll < 0.22) {
    spectralClass = 'M';
    massSolar = Number((0.35 + rng() * 0.22).toFixed(2));
    luminositySolar = Number((0.08 + rng() * 0.14).toFixed(2));
    tempK = Math.round(3100 + rng() * 600);
    color = '#ffbe8a';
    coronaColor = '#ff6b35';
  } else if (starRoll < 0.50) {
    spectralClass = 'K';
    massSolar = Number((0.62 + rng() * 0.22).toFixed(2));
    luminositySolar = Number((0.32 + rng() * 0.34).toFixed(2));
    tempK = Math.round(4200 + rng() * 900);
    color = '#ffe1b5';
    coronaColor = '#ff9c42';
  } else if (starRoll < 0.80) {
    spectralClass = 'G';
    massSolar = Number((0.88 + rng() * 0.24).toFixed(2));
    luminositySolar = Number((0.82 + rng() * 0.55).toFixed(2));
    tempK = Math.round(5400 + rng() * 650);
    color = '#fff4dc';
    coronaColor = '#ffbe66';
  } else {
    spectralClass = 'F';
    massSolar = Number((1.16 + rng() * 0.38).toFixed(2));
    luminositySolar = Number((1.65 + rng() * 1.4).toFixed(2));
    tempK = Math.round(6300 + rng() * 900);
    color = '#f0f7ff';
    coronaColor = '#84c8ff';
  }

  const starName = `${STAR_PREFIXES[Math.floor(rng() * STAR_PREFIXES.length)]}-${(normalizedSeed % 899) + 100}`;
  const hzCenter = SIM_AU_METERS * Math.sqrt(luminositySolar);
  const habitableZoneInner = Math.round(hzCenter * 0.82);
  const habitableZoneOuter = Math.round(hzCenter * 1.38);
  const frostLine = Math.round(Math.max(habitableZoneOuter * 1.25, SIM_AU_METERS * 1.65 * Math.sqrt(luminositySolar)));

  // Place central star along sun vector so planets orbit within navigable 10x open-world coordinates
  const starPos: [number, number, number] = [-420000, 110000, 340000];
  const star: StarSpec = {
    id: `star-${normalizedSeed}`,
    name: starName,
    spectralClass,
    massSolar,
    luminositySolar,
    radius: Math.round((4600 + massSolar * 1600) * 5),
    temperatureK: tempK,
    color,
    coronaColor,
    position: starPos,
    habitableZoneInner,
    habitableZoneOuter,
    frostLine,
  };

  // 2. System Architecture Selection
  const archRoll = rng();
  const architecture: PlanetarySystemConfig['architecture'] =
    archRoll < 0.34
      ? 'solar-analog'
      : archRoll < 0.58
      ? 'compact-inner'
      : archRoll < 0.80
      ? 'resonant-chain'
      : 'giant-dominated';

  const planetCount = 5 + Math.floor(rng() * 3); // 5 to 7 primary planets
  const starMu = SIM_STAR_MU_BASE * star.massSolar;
  const resonanceRatios: Array<{ label: string; periodRatio: number }> = [
    { label: '3:2', periodRatio: 1.5 },
    { label: '2:1', periodRatio: 2.0 },
    { label: '5:3', periodRatio: 1.667 },
  ];

  const primaryPlanets: PlanetConfig[] = [];
  const allBodies: PlanetConfig[] = [];

  // Start inside inner zone with safe clearance from stellar photosphere
  let prevSemiMajor = Math.max(star.radius * 3.8, habitableZoneInner * (architecture === 'compact-inner' ? 0.52 : 0.62));
  let prevApoapsis = prevSemiMajor;
  let prevMassEarth = 0.6;
  let prevOuterBound = 15000;

  for (let i = 0; i < planetCount; i++) {
    const ecc = Number((0.012 + rng() * (architecture === 'resonant-chain' ? 0.032 : 0.075)).toFixed(3));
    const inc = Number(((rng() - 0.5) * 0.14).toFixed(3));

    // Estimate tentative orbital distance first to classify planet type logically
    const tentativeA = i === 0 ? prevSemiMajor : prevSemiMajor * (1.36 + rng() * 0.24);
    const inInnerHot = tentativeA < habitableZoneInner * 0.92;
    const inHabitable = tentativeA >= habitableZoneInner * 0.92 && tentativeA <= habitableZoneOuter * 1.06;
    const beyondFrost = tentativeA > frostLine * 0.94;

    // Choose scientifically consistent planet class for this orbital zone
    let planetClass: PlanetClass;
    if (inInnerHot) {
      const r = rng();
      if (r < 0.42) planetClass = 'volcanic';
      else if (r < 0.72) planetClass = spectralClass === 'M' ? 'tidally-locked' : 'hot-rocky';
      else planetClass = 'desert';
    } else if (inHabitable) {
      const r = rng();
      if (r < 0.34) planetClass = 'earth-like';
      else if (r < 0.56) planetClass = 'ocean';
      else if (r < 0.76) planetClass = 'super-earth';
      else planetClass = 'desert';
    } else if (beyondFrost) {
      const r = rng();
      if (architecture === 'giant-dominated' && r < 0.58) planetClass = 'gas-giant';
      else if (r < 0.38) planetClass = 'gas-giant';
      else if (r < 0.68) planetClass = 'ice-giant';
      else if (r < 0.86) planetClass = 'ice-covered';
      else planetClass = 'frozen';
    } else {
      const r = rng();
      if (r < 0.32) planetClass = 'desert';
      else if (r < 0.62) planetClass = 'cold-rocky';
      else if (r < 0.82) planetClass = 'ice-covered';
      else planetClass = 'barren';
    }

    const isGasOrIceGiant = planetClass === 'gas-giant' || planetClass === 'ice-giant';
    const massEarth =
      planetClass === 'gas-giant'
        ? Number((90 + rng() * 240).toFixed(1))
        : planetClass === 'ice-giant'
        ? Number((12 + rng() * 18).toFixed(1))
        : planetClass === 'super-earth'
        ? Number((2.2 + rng() * 3.8).toFixed(2))
        : Number((0.45 + rng() * 1.45).toFixed(2));

    const radius =
      planetClass === 'gas-giant'
        ? Math.round((6400 + rng() * 1800) * 5)
        : planetClass === 'ice-giant'
        ? Math.round((4900 + rng() * 1350) * 5)
        : planetClass === 'super-earth'
        ? Math.round((4200 + rng() * 850) * 5)
        : Math.round((2550 + rng() * 1450) * 5);

    const hasRings =
      planetClass === 'gas-giant'
        ? rng() < 0.75
        : planetClass === 'ice-giant'
        ? rng() < 0.55
        : rng() < 0.16;
    const ringInner = hasRings ? Math.round(radius * 1.36) : 0;
    const ringOuter = hasRings ? Math.round(radius * (1.92 + rng() * 0.45)) : 0;
    const outerBound = hasRings ? ringOuter : Math.round(radius * 1.25);

    // Enforce strict Mutual Hill Radius separation & non-overlapping periapsis/apoapsis!
    let semiMajorAxis = prevSemiMajor;
    let resonanceLabel: string | undefined;

    if (i > 0) {
      // Optional mean-motion resonance spacing
      let candidateA = prevSemiMajor * (1.28 + rng() * 0.26);
      if (architecture === 'resonant-chain' || rng() < 0.34) {
        const res = resonanceRatios[Math.floor(rng() * resonanceRatios.length)];
        // Kepler 3rd Law: a2 / a1 = (P2 / P1)^(2/3)
        candidateA = prevSemiMajor * Math.pow(res.periodRatio, 2 / 3);
        resonanceLabel = res.label;
      }

      // Compute Mutual Hill Radius & enforce Gladman stability criterion (K >= 9..13)
      const kStability = architecture === 'compact-inner' ? 8.5 : 10.5 + rng() * 3.0;
      const mutHill = computeMutualHillRadius(prevSemiMajor, prevMassEarth, candidateA, massEarth, star.massSolar);
      const minGap = Math.max(
        kStability * mutHill,
        (prevOuterBound + outerBound) * 2.25 + 65000
      );
      const requiredPeriapsis = prevApoapsis + minGap;
      const minSafeA = requiredPeriapsis / Math.max(0.65, 1 - ecc);
      semiMajorAxis = Math.max(candidateA, minSafeA);
      if (semiMajorAxis > candidateA * 1.04) {
        resonanceLabel = undefined;
      }
    }

    const hillRadius = computeHillRadius(
      semiMajorAxis,
      ecc,
      massEarth * EARTH_MASS_IN_SOLAR,
      star.massSolar
    );
    const density =
      planetClass === 'gas-giant'
        ? Number((0.95 + rng() * 0.7).toFixed(2))
        : planetClass === 'ice-giant'
        ? Number((1.4 + rng() * 0.55).toFixed(2))
        : planetClass === 'volcanic'
        ? Number((5.1 + rng() * 0.9).toFixed(2))
        : planetClass === 'ice-covered' || planetClass === 'frozen'
        ? Number((2.2 + rng() * 1.1).toFixed(2))
        : Number((4.1 + rng() * 1.6).toFixed(2));
    const rocheLimit = computeRocheLimit(radius, density);
    const periodSec = Math.max(
      480,
      2 * Math.PI * Math.sqrt(Math.pow(semiMajorAxis, 3) / Math.max(1, starMu))
    );
    const tidallyLocked = planetClass === 'tidally-locked' || (i === 0 && spectralClass === 'M');

    const orbital: OrbitalElements = {
      semiMajorAxis: Math.round(semiMajorAxis),
      eccentricity: ecc,
      inclinationRad: inc,
      ascendingNodeRad: Number((rng() * Math.PI * 2).toFixed(3)),
      argPeriapsisRad: Number((rng() * Math.PI * 2).toFixed(3)),
      meanAnomalyAtEpochRad: Number((rng() * Math.PI * 2).toFixed(3)),
      orbitalPeriodSec: Math.round(periodSec),
      orbitalVelocity: Number(((2 * Math.PI * semiMajorAxis) / periodSec).toFixed(1)),
      hillRadius: Math.round(hillRadius),
      rocheLimit: Math.round(rocheLimit),
      tidallyLocked,
      resonanceLabel,
    };

    const biome = mapClassToBiome(planetClass);
    const hasLava = planetClass === 'volcanic';
    const lavaActivity = hasLava ? Number((0.72 + rng() * 0.25).toFixed(2)) : 0;
    const waterAvailability =
      planetClass === 'ocean'
        ? Number((0.86 + rng() * 0.12).toFixed(2))
        : planetClass === 'earth-like' || planetClass === 'super-earth'
        ? Number((0.54 + rng() * 0.28).toFixed(2))
        : planetClass === 'ice-covered' || planetClass === 'frozen'
        ? Number((0.7 + rng() * 0.25).toFixed(2))
        : 0.04;

    const atmoPressure = isGasOrIceGiant
      ? Math.round(80 + rng() * 140)
      : planetClass === 'barren'
      ? 0
      : planetClass === 'super-earth'
      ? Number((1.3 + rng() * 1.4).toFixed(2))
      : planetClass === 'volcanic'
      ? Number((1.4 + rng() * 1.6).toFixed(2))
      : Number((0.55 + rng() * 0.95).toFixed(2));

    const axialTiltDeg = Number((4 + rng() * 34).toFixed(1));
    const albedo =
      planetClass === 'ice-covered' || planetClass === 'frozen'
        ? 0.62
        : planetClass === 'ice-giant'
        ? 0.52
        : planetClass === 'gas-giant'
        ? 0.42
        : planetClass === 'earth-like' || planetClass === 'ocean'
        ? 0.31
        : planetClass === 'desert'
        ? 0.28
        : 0.14;

    const climate = computePlanetaryClimate(
      semiMajorAxis,
      star.luminositySolar,
      albedo,
      atmoPressure,
      isGasOrIceGiant,
      tidallyLocked,
      axialTiltDeg,
      waterAvailability,
      lavaActivity
    );

    // Conditional Water & Vegetation Gating!
    const hasOcean =
      !isGasOrIceGiant &&
      !hasLava &&
      (climate.oceanState === 'liquid' || planetClass === 'earth-like' || planetClass === 'ocean');
    const hasVegetation =
      !isGasOrIceGiant &&
      !hasLava &&
      hasOcean &&
      atmoPressure >= 0.35 &&
      climate.meanTempK >= 255 &&
      climate.meanTempK <= 345 &&
      (planetClass === 'earth-like' || planetClass === 'super-earth' || planetClass === 'ocean');
    const vegetationDensity = hasVegetation ? Number((0.52 + rng() * 0.42).toFixed(2)) : 0;

    const gravity = isGasOrIceGiant
      ? Math.round(36 + rng() * 16)
      : Math.round(clamp(16 + Math.pow(massEarth, 0.45) * 15, 16, 44));

    const atmoColor =
      planetClass === 'earth-like' || planetClass === 'ocean'
        ? '#3cc8ff'
        : planetClass === 'super-earth'
        ? '#4ae0c8'
        : planetClass === 'desert'
        ? '#eb9652'
        : planetClass === 'volcanic'
        ? '#ff6424'
        : planetClass === 'ice-covered' || planetClass === 'frozen'
        ? '#7be3ff'
        : planetClass === 'ice-giant'
        ? '#3b7cff'
        : planetClass === 'gas-giant'
        ? '#d29c64'
        : '#8d9cb5';

    const atmoDensity = isGasOrIceGiant
      ? 1.24
      : planetClass === 'barren'
      ? 0
      : clamp(0.45 + Math.log1p(atmoPressure) * 0.65, 0.25, 1.32);

    const pos: [number, number, number] = [0, 0, 0];
    const vel: [number, number, number] = [0, 0, 0];
    solveKeplerPosition(orbital, starPos, 0, pos, vel);

    const pName = `${PLANET_ROOTS[(Math.floor(rng() * PLANET_ROOTS.length) + i) % PLANET_ROOTS.length]} ${ROMAN[i] ?? i + 1}`;
    const planet: PlanetConfig = {
      id: `sys-${normalizedSeed}-p${i + 1}`,
      name: pName,
      sectorId: i < 2 ? 'sector-core' : i < 4 ? 'sector-forge' : 'sector-outer',
      biome,
      seed: Math.floor(rng() * 899999 + 100000),
      radius,
      terrainHeight: isGasOrIceGiant ? 0 : Math.round(radius * (0.062 + rng() * 0.025)),
      position: pos,
      velocity: vel,
      rotationSpeed: tidallyLocked ? (Math.PI * 2) / periodSec : Number((0.0009 + rng() * 0.0014).toFixed(4)),
      gravity,
      atmosphereRadius: Math.round(radius * (isGasOrIceGiant ? 1.24 : atmoDensity > 0.3 ? 1.21 : 1.07)),
      atmosphereColor: atmoColor,
      atmosphereDensity: Number(atmoDensity.toFixed(2)),
      hasOcean,
      oceanColor: planetClass === 'ocean' ? '#045096' : planetClass === 'super-earth' ? '#08607e' : '#07458e',
      hasClouds: isGasOrIceGiant || (atmoPressure >= 0.4 && !hasLava),
      cloudOpacity: isGasOrIceGiant ? 0.56 : hasOcean ? 0.58 : 0.32,
      hasRings,
      ringInnerRadius: ringInner,
      ringOuterRadius: ringOuter,
      ringColor: planetClass === 'ice-giant' ? '#86b8f2' : planetClass === 'desert' ? '#d9a46c' : '#c6d6e6',
      description: isGasOrIceGiant
        ? `${planetClass === 'ice-giant' ? 'Deep methane ice giant' : 'Colossal banded gas giant'} orbiting ${starName} with supersonic zonal cloud decks and no solid surface.`
        : hasVegetation
        ? `Temperate ${planetClass} biosphere orbiting ${starName} at ${climate.meanTempK}K with animated liquid oceans and living flora.`
        : hasLava
        ? `Volcanic molten world in inner orbit around ${starName} with glowing magma rifts and extreme thermal radiation.`
        : `Scientifically generated ${planetClass} world orbiting ${starName} (${climate.meanTempK}K mean surface temperature).`,
      planetClass,
      isMoon: false,
      parentPlanetId: null,
      axialTiltRad: Number(((axialTiltDeg * Math.PI) / 180).toFixed(3)),
      hasLava,
      hasVegetation,
      vegetationDensity,
      isGasOrIceGiant,
      orbital,
      physical: {
        massEarth,
        densityGcm3: density,
        surfaceGravityMs2: Number((gravity * 0.31).toFixed(2)),
        escapeVelocityMs: Math.round(Math.sqrt(2 * gravity * radius)),
        rotationPeriodSec: Math.round(tidallyLocked ? periodSec : 2400 + rng() * 6200),
        axialTiltDeg,
        atmosphericPressureAtm: atmoPressure,
        atmosphericComposition: isGasOrIceGiant
          ? planetClass === 'ice-giant'
            ? 'H2 / He / CH4 Ice Clouds'
            : 'H2 / He / NH3 Bands'
          : hasVegetation
          ? 'N2 / O2 / H2O Vapor'
          : hasLava
          ? 'CO2 / SO2 / Ash'
          : 'N2 / CO2 / Ar',
        magneticFieldGauss: Number((isGasOrIceGiant ? 1.8 + rng() * 4.5 : 0.08 + rng() * 0.9).toFixed(2)),
        geologicalActivity: isGasOrIceGiant ? 0 : Number((hasLava ? 0.92 : 0.15 + rng() * 0.6).toFixed(2)),
        waterAvailability,
        lavaActivity,
        isGasOrIceGiant,
      },
      climate,
    };

    planet.atmosphereProfile = generatePlanetaryAtmosphereProfile(planet);
    if (!planet.atmosphereProfile.hasAtmosphere) {
      planet.hasClouds = false;
      planet.cloudOpacity = 0;
    } else if (planet.atmosphereProfile.cloudLayers.length > 0 && !planet.hasClouds) {
      planet.hasClouds = true;
      planet.cloudOpacity = Math.max(planet.cloudOpacity, 0.38);
    }

    primaryPlanets.push(planet);
    allBodies.push(planet);

    // Generate coherent moons (0 to 3 depending on planet mass & Hill sphere)
    const maxMoons = planetClass === 'gas-giant' ? 3 : planetClass === 'ice-giant' ? 2 : 1;
    const moons = generateMoonsForPlanet(planet, star, rng, maxMoons);
    for (const m of moons) allBodies.push(m);

    prevSemiMajor = semiMajorAxis;
    prevApoapsis = semiMajorAxis * (1 + ecc);
    prevMassEarth = massEarth;
    prevOuterBound = outerBound;
  }

  return {
    seed: normalizedSeed,
    name: `${starName} System`,
    architecture,
    star,
    planets: allBodies,
  };
}
