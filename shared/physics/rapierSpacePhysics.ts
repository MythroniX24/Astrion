import RAPIER from '@dimforge/rapier3d-compat';
import { samplePlanetElevationOnly } from '../math/noise';
import type { OrbitalState, PlanetConfig } from '../types/game';
import { getPlanetJ2Oblateness } from './astrodynamicsEngine';
import type { QuatLike, Vec3Like } from './flightPhysics';
import { sampleAtmosphereAtPosition } from './planetaryAtmosphere';

let rapierInitPromise: Promise<typeof RAPIER> | null = null;
let rapierReady = false;

/**
 * Initializes the @dimforge/rapier3d-compat (github.com/dimforge/rapier.js) Rust/WASM 3D
 * rigid-body physics engine once per runtime. Safe across both Vite browser & Node test runners.
 */
export function initRapierPhysics(): Promise<typeof RAPIER> {
  if (!rapierInitPromise) {
    rapierInitPromise = RAPIER.init().then(() => {
      rapierReady = true;
      return RAPIER;
    });
  }
  return rapierInitPromise;
}

export function isRapierPhysicsReady(): boolean {
  return rapierReady;
}

export interface StaticObstacleSpec {
  id: string;
  kind: 'asteroid' | 'station';
  x: number;
  y: number;
  z: number;
  radius: number;
}

export interface RigidBodyCollisionEvent {
  kind: 'terrain' | 'ocean' | 'asteroid' | 'station';
  impactSpeed: number;
  normalSpeed?: number;
  tangentialSpeed?: number;
  glancingAngleDeg?: number;
  isGlancing?: boolean;
  damage: number;
  lethal: boolean;
  point: Vec3Like;
  normal: Vec3Like;
  label: string;
}

export interface SurfaceFrictionProfile {
  staticMu: number;
  kineticMu: number;
  restitutionBase: number;
}

/**
 * Returns physically calibrated Coulomb static friction (mu_s), kinetic sliding friction (mu_k),
 * and base coefficient of restitution for each planetary surface biome.
 */
export function getBiomeSurfaceFriction(
  biome?: PlanetConfig['biome'],
  isOcean = false
): SurfaceFrictionProfile {
  if (isOcean || biome === 'ocean') {
    return { staticMu: 0.0, kineticMu: 0.24, restitutionBase: 0.08 };
  }
  switch (biome) {
    case 'ice':
    case 'frozen':
      return { staticMu: 0.16, kineticMu: 0.10, restitutionBase: 0.36 };
    case 'desert':
      return { staticMu: 0.62, kineticMu: 0.46, restitutionBase: 0.26 };
    case 'volcanic':
      return { staticMu: 0.72, kineticMu: 0.56, restitutionBase: 0.30 };
    case 'barren':
    case 'rocky':
    case 'earth-like':
    case 'super-earth':
    default:
      return { staticMu: 0.52, kineticMu: 0.36, restitutionBase: 0.34 };
  }
}

/**
 * Computes the true 3D terrain surface normal n_slope at unit radial direction (nx, ny, nz)
 * by finite-differencing the procedural planetary elevation along two orthogonal tangent axes.
 */
export function samplePlanetSlopeNormal(
  nx: number,
  ny: number,
  nz: number,
  planet: PlanetConfig,
  centerElevRadius?: number
): Vec3Like {
  if (
    planet.isGasOrIceGiant ||
    planet.biome === 'gas-giant' ||
    planet.biome === 'ice-giant' ||
    planet.terrainHeight <= 0
  ) {
    return { x: nx, y: ny, z: nz };
  }

  const r0 =
    centerElevRadius ??
    samplePlanetElevationOnly(
      nx,
      ny,
      nz,
      planet.radius,
      planet.terrainHeight,
      planet.biome,
      planet.seed,
      false
    );
  if (planet.hasOcean && r0 <= planet.radius + 0.5) {
    return { x: nx, y: ny, z: nz };
  }

  // Construct two orthogonal unit tangent vectors (t1, t2) perpendicular to radial normal n
  let tx1 = -nz;
  let ty1 = 0;
  let tz1 = nx;
  let t1Len = Math.hypot(tx1, ty1, tz1);
  if (t1Len < 1e-4) {
    tx1 = 1;
    ty1 = 0;
    tz1 = 0;
    t1Len = 1;
  }
  tx1 /= t1Len;
  ty1 /= t1Len;
  tz1 /= t1Len;

  const tx2 = ny * tz1 - nz * ty1;
  const ty2 = nz * tx1 - nx * tz1;
  const tz2 = nx * ty1 - ny * tx1;

  const eps = 0.0025; // ~8-10m arc step on a 3500-4200m radius planet
  const n1x = nx + tx1 * eps;
  const n1y = ny + ty1 * eps;
  const n1z = nz + tz1 * eps;
  const inv1 = 1 / Math.hypot(n1x, n1y, n1z);

  const n2x = nx + tx2 * eps;
  const n2y = ny + ty2 * eps;
  const n2z = nz + tz2 * eps;
  const inv2 = 1 / Math.hypot(n2x, n2y, n2z);

  const r1 = samplePlanetElevationOnly(
    n1x * inv1,
    n1y * inv1,
    n1z * inv1,
    planet.radius,
    planet.terrainHeight,
    planet.biome,
    planet.seed,
    false
  );
  const r2 = samplePlanetElevationOnly(
    n2x * inv2,
    n2y * inv2,
    n2z * inv2,
    planet.radius,
    planet.terrainHeight,
    planet.biome,
    planet.seed,
    false
  );

  const arcStep = Math.max(1.0, planet.radius * eps);
  // Clamp maximum slope gradient to ~42 degrees so procedural cliffs deflect cleanly without inverting
  const dh1 = Math.max(-0.85, Math.min(0.85, (r1 - r0) / arcStep));
  const dh2 = Math.max(-0.85, Math.min(0.85, (r2 - r0) / arcStep));

  const sx = nx - tx1 * dh1 - tx2 * dh2;
  const sy = ny - ty1 * dh1 - ty2 * dh2;
  const sz = nz - tz1 * dh1 - tz2 * dh2;
  const sLen = Math.hypot(sx, sy, sz) || 1;
  return { x: sx / sLen, y: sy / sLen, z: sz / sLen };
}

export interface NewtonianGravitySample {
  accel: Vec3Like;
  windAccel: Vec3Like; // local atmospheric wind + planetary orbital/co-rotation velocity (m/s)
  totalPull: number;
  dominantPlanet: PlanetConfig | null;
  dominantDist: number;
  dominantNormal: Vec3Like;
  terrainSlopeNormal: Vec3Like;
  surfaceRadius: number;
  surfaceAltitude: number;
  overOcean: boolean;
  overLava: boolean;
  lavaThermalHazard: number; // 0..1 thermal radiation flux when flying low over volcanic magma rifts
  gasCrushFactor: number; // 0..1 deep atmospheric crush pressure on gas/ice giants
  inAtmosphere: boolean;
  hasAtmosphere: boolean;
  atmosphereFactor: number; // 0..2.5 normalized barometric density for aerodynamics
  pressureAtm: number; // local hydrostatic static pressure P(h) in atm
  densityKgM3: number; // local ideal-gas density rho(h) in kg/m^3
  scaleHeightMeters: number; // physical hydrostatic atmospheric scale height H = R_spec * T / g
  ambientTempK: number; // local atmospheric temperature T(h) in Kelvin
  gasSpecificConstantRatio: number; // R_spec / R_Earth for acoustic speed of sound
  adiabaticGamma: number; // gas Cp/Cv adiabatic index
  windSpeedMs: number; // local wind speed magnitude (m/s)
  cloudImmersion: number; // 0..1 volumetric cloud immersion inside cloud decks
  activeCloudLayerName: string | null;
  activeCloudColor: string;
  visibilityMeters: number;
  turbulenceAccel: Vec3Like; // organic in-cloud / storm turbulence acceleration (m/s^2)
  plasmaEntryColor: string; // planet-chemistry reentry ionization plasma color
  atmosphereCategory: string;
  surfaceFrictionMu: number; // local Coulomb kinetic friction coefficient mu_k
  mu: number; // standard gravitational parameter G*M = g_surface * R^2
  circularOrbitSpeed: number; // sqrt(mu / r)
  escapeVelocity: number; // sqrt(2 * mu / r)
  specificOrbitalEnergy: number; // Vis-Viva specific mechanical energy epsilon = v_rel^2 / 2 - mu / r
  orbitalEccentricity: number; // instantaneous Keplerian eccentricity e of spacecraft trajectory
  periapsisAlt: number; // spacecraft orbit periapsis altitude above planet radius (m)
  apoapsisAlt: number; // spacecraft orbit apoapsis altitude above planet radius (m)
  j2Oblateness: number; // dimensionless J2 zonal harmonic oblateness coefficient of dominant planet
  orbitalState: OrbitalState;
  reentryHeat: number; // 0..1 aerodynamic stagnation heating (proportional to sqrt(rho) * v^3)
}

/**
 * Evaluates Newton's Law of Universal Gravitation (N-body superposition a = -sum(mu_i / r_i^2 * r_hat_i)),
 * Laplace Sphere of Influence (SOI) attractor selection, Vis-Viva specific orbital energy & eccentricity,
 * planet-specific hydrostatic barometric atmosphere density (rho = rho_0 * exp(-h / H) where H = R_spec * T / g),
 * co-rotating planetary winds, volcanic lava thermal fields, gas/ice giant pressure depth, and surface slope normals.
 */
export function evaluateCelestialFields(
  pos: Vec3Like,
  planets: readonly PlanetConfig[],
  vel?: Vec3Like,
  elapsedTime = 0
): NewtonianGravitySample {
  let gx = 0;
  let gy = 0;
  let gz = 0;

  let dominantPlanet: PlanetConfig | null = null;
  let dominantDist = Infinity;
  let dominantPull = -1;
  let dominantScore = -1;
  let dominantNormal: Vec3Like = { x: 0, y: 1, z: 0 };

  for (let i = 0; i < planets.length; i++) {
    const planet = planets[i];
    const dx = pos.x - planet.position[0];
    const dy = pos.y - planet.position[1];
    const dz = pos.z - planet.position[2];
    const distSq = dx * dx + dy * dy + dz * dz;
    const dist = Math.sqrt(Math.max(1, distSq));
    const invDist = 1 / dist;
    const nx = dx * invDist;
    const ny = dy * invDist;
    const nz = dz * invDist;

    // Physical Hill / Laplace Sphere of Influence boundary:
    // Guarantees un-tapered 1/r^2 inverse-square law inside 3.6 * R_p while honoring wider Hill spheres
    const rawHill = planet.orbital?.hillRadius ?? planet.radius * 4.5;
    const hillOuter = Math.max(planet.radius * 4.5, Math.min(planet.radius * 7.5, rawHill));
    const hillTaperStart = Math.max(planet.radius * 3.6, hillOuter * 0.8);

    let bodyPull = 0;
    if (dist < hillOuter) {
      // Real Newtonian inverse-square gravity: g(r) = g_surface * (R / r)^2 = mu / r^2
      const safeR = Math.max(planet.radius * 0.92, dist);
      const ratio = planet.radius / safeR;
      let taper = 1.0;
      if (dist > hillTaperStart) {
        const u = (dist - hillTaperStart) / Math.max(1, hillOuter - hillTaperStart);
        taper = Math.max(0, 1 - u * u * (3 - 2 * u));
      }
      bodyPull = planet.gravity * ratio * ratio * taper;
      gx -= nx * bodyPull;
      gy -= ny * bodyPull;
      gz -= nz * bodyPull;

      // J2 Zonal Harmonic Oblateness perturbation from equatorial rotational bulge inside 3.5 * R_p
      if (dist < planet.radius * 3.5) {
        const j2 = getPlanetJ2Oblateness(planet);
        const tilt = planet.axialTiltRad ?? 0;
        const kx = Math.sin(tilt);
        const ky = Math.cos(tilt);
        const sinPhi = nx * kx + ny * ky;
        const ratio4 = ratio * ratio * ratio * ratio;
        const j2Scale = 1.5 * j2 * planet.gravity * ratio4 * taper;
        const radialTerm = 5 * sinPhi * sinPhi - 1;
        gx += j2Scale * (radialTerm * nx - 2 * sinPhi * kx);
        gy += j2Scale * (radialTerm * ny - 2 * sinPhi * ky);
        gz += j2Scale * (radialTerm * nz);
      }
    }

    // Patched-conic Laplace Sphere of Influence (SOI) priority:
    // If spacecraft is inside a moon's local SOI (dist < 2.8 * R_moon), the moon dominates local altitude & landing
    const isInsideMoonSoi = Boolean(planet.isMoon && dist < planet.radius * 2.8);
    const attractorScore = isInsideMoonSoi ? bodyPull * 2.4 + 15 : bodyPull;

    const normalizedDist = dist / Math.max(1, planet.radius);
    const prevNormalized = dominantPlanet ? dominantDist / Math.max(1, dominantPlanet.radius) : Infinity;
    if (
      attractorScore > dominantScore + 0.05 ||
      (attractorScore === 0 && dominantScore <= 0 && normalizedDist < prevNormalized)
    ) {
      dominantScore = attractorScore;
      dominantPull = bodyPull;
      dominantPlanet = planet;
      dominantDist = dist;
      dominantNormal = { x: nx, y: ny, z: nz };
    }
  }

  let surfaceRadius = 0;
  let surfaceAltitude = 99999;
  let terrainSlopeNormal: Vec3Like = dominantNormal;
  let overOcean = false;
  let overLava = false;
  let lavaThermalHazard = 0;
  let gasCrushFactor = 0;
  let inAtmosphere = false;
  let hasAtmosphere = false;
  let atmosphereFactor = 0;
  let pressureAtm = 0;
  let densityKgM3 = 0;
  let scaleHeightMeters = 240;
  let ambientTempK = 288;
  let gasSpecificConstantRatio = 1.0;
  let adiabaticGamma = 1.4;
  let windSpeedMs = 0;
  let cloudImmersion = 0;
  let activeCloudLayerName: string | null = null;
  let activeCloudColor = '#ffffff';
  let visibilityMeters = 999999;
  let turbulenceAccel: Vec3Like = { x: 0, y: 0, z: 0 };
  let plasmaEntryColor = '#ff8c2e';
  let atmosphereCategory = 'Deep Space Vacuum';
  let surfaceFrictionMu = 0.36;
  let mu = 0;
  let circularOrbitSpeed = 0;
  let escapeVelocity = 0;
  let specificOrbitalEnergy = 0;
  let orbitalEccentricity = 0;
  let periapsisAlt = 0;
  let apoapsisAlt = 0;
  let j2Oblateness = 0;
  let orbitalState: OrbitalState = 'DEEP SPACE';
  let reentryHeat = 0;
  let wx = 0;
  let wy = 0;
  let wz = 0;

  if (dominantPlanet) {
    const isGasGiant =
      dominantPlanet.isGasOrIceGiant === true ||
      dominantPlanet.biome === 'gas-giant' ||
      dominantPlanet.biome === 'ice-giant';
    const hasLava = dominantPlanet.hasLava === true || dominantPlanet.biome === 'volcanic';

    // Only evaluate multi-octave 3D simplex terrain noise when within low altitude of the planet's terrain envelope
    // (above radius + terrainHeight + 650m, surface altitude & flight physics are completely unaffected by local ridge height!)
    const nearTerrainEnvelope =
      !isGasGiant && dominantDist < dominantPlanet.radius + dominantPlanet.terrainHeight + 650;
    const rawRadius = nearTerrainEnvelope
      ? samplePlanetElevationOnly(
          dominantNormal.x,
          dominantNormal.y,
          dominantNormal.z,
          dominantPlanet.radius,
          dominantPlanet.terrainHeight,
          dominantPlanet.biome,
          dominantPlanet.seed,
          false
        )
      : dominantPlanet.radius;

    overOcean = nearTerrainEnvelope && dominantPlanet.hasOcean && rawRadius <= dominantPlanet.radius + 0.5;
    surfaceRadius = dominantPlanet.hasOcean && !isGasGiant ? Math.max(dominantPlanet.radius, rawRadius) : rawRadius;
    surfaceAltitude = Math.max(0, dominantDist - surfaceRadius);

    // Compute true 3D terrain slope normal when near the surface (< 140m)
    if (nearTerrainEnvelope && !overOcean && surfaceAltitude < 140) {
      terrainSlopeNormal = samplePlanetSlopeNormal(
        dominantNormal.x,
        dominantNormal.y,
        dominantNormal.z,
        dominantPlanet,
        rawRadius
      );
    } else {
      terrainSlopeNormal = dominantNormal;
    }

    const frictionProfile = getBiomeSurfaceFriction(dominantPlanet.biome, overOcean);
    surfaceFrictionMu = frictionProfile.kineticMu;
    j2Oblateness = getPlanetJ2Oblateness(dominantPlanet);

    // Volcanic lava rift thermal radiation hazard (ONLY on volcanic/molten worlds!)
    if (hasLava && !isGasGiant) {
      const normalizedElev = (rawRadius - dominantPlanet.radius) / Math.max(1, dominantPlanet.terrainHeight);
      if (normalizedElev < -0.02) {
        overLava = true;
        if (surfaceAltitude < 140) {
          lavaThermalHazard = Math.max(0, Math.min(1, 1 - surfaceAltitude / 140));
        }
      }
    }

    // Gas / Ice giant deep atmospheric pressure stress (no solid ground!)
    if (isGasGiant && dominantDist < dominantPlanet.radius + 260) {
      gasCrushFactor = Math.max(0, Math.min(1, (dominantPlanet.radius + 260 - dominantDist) / 360));
    }

    // Exact Keplerian gravitational parameter mu = g_surface * R^2
    mu = dominantPlanet.gravity * dominantPlanet.radius * dominantPlanet.radius;
    const safeOrbitR = Math.max(dominantPlanet.radius, dominantDist);
    circularOrbitSpeed = Math.sqrt(mu / safeOrbitR);
    escapeVelocity = Math.sqrt((2 * mu) / safeOrbitR);

    // Planet-specific procedural atmosphere, hydrostatic pressure/density, winds & multi-layer cloud sampling
    const atmoSample = sampleAtmosphereAtPosition(pos, dominantPlanet, elapsedTime, surfaceRadius);
    hasAtmosphere = atmoSample.hasAtmosphere;
    inAtmosphere = atmoSample.inAtmosphere;
    atmosphereFactor = atmoSample.atmosphereFactor;
    pressureAtm = atmoSample.pressureAtm;
    densityKgM3 = atmoSample.densityKgM3;
    scaleHeightMeters = atmoSample.scaleHeightMeters;
    ambientTempK = atmoSample.ambientTempK;
    gasSpecificConstantRatio = atmoSample.gasSpecificConstantRatio;
    adiabaticGamma = atmoSample.adiabaticGamma;
    wx = atmoSample.windVelocity.x;
    wy = atmoSample.windVelocity.y;
    wz = atmoSample.windVelocity.z;
    windSpeedMs = atmoSample.windSpeedMs;
    cloudImmersion = atmoSample.cloudImmersion;
    activeCloudLayerName = atmoSample.activeCloudLayerName;
    activeCloudColor = atmoSample.activeCloudColor;
    visibilityMeters = atmoSample.visibilityMeters;
    turbulenceAccel = atmoSample.turbulenceAccel;
    plasmaEntryColor = atmoSample.plasmaEntryColor;
    atmosphereCategory = atmoSample.categoryLabel;

    // Evaluate Vis-Viva specific orbital energy, angular momentum & eccentricity in planet-local inertial frame
    const relVx = vel ? vel.x : 0;
    const relVy = vel ? vel.y : 0;
    const relVz = vel ? vel.z : 0;
    const relSpeed = Math.hypot(relVx, relVy, relVz);

    // Vis-Viva Specific Orbital Energy: epsilon = v^2 / 2 - mu / r
    specificOrbitalEnergy = 0.5 * relSpeed * relSpeed - mu / safeOrbitR;

    // Specific Relative Angular Momentum: h = r x v_rel
    const rx = dominantNormal.x * safeOrbitR;
    const ry = dominantNormal.y * safeOrbitR;
    const rz = dominantNormal.z * safeOrbitR;
    const hx = ry * relVz - rz * relVy;
    const hy = rz * relVx - rx * relVz;
    const hz = rx * relVy - ry * relVx;
    const hSq = hx * hx + hy * hy + hz * hz;

    if (mu > 1e-3) {
      const eccTerm = 1 + (2 * specificOrbitalEnergy * hSq) / (mu * mu);
      orbitalEccentricity = Number(Math.sqrt(Math.max(0, eccTerm)).toFixed(3));
      if (specificOrbitalEnergy < -1e-2) {
        const semiMajorShip = -mu / (2 * specificOrbitalEnergy);
        const rPeri = semiMajorShip * (1 - orbitalEccentricity);
        const rApo = semiMajorShip * (1 + orbitalEccentricity);
        periapsisAlt = Math.round(rPeri - dominantPlanet.radius);
        apoapsisAlt = Math.round(rApo - dominantPlanet.radius);
      } else {
        // Hyperbolic / parabolic escape trajectory
        const rPeri = hSq / Math.max(1, mu * (1 + orbitalEccentricity));
        periapsisAlt = Math.round(rPeri - dominantPlanet.radius);
        apoapsisAlt = 999999;
      }
    }

    // Aerodynamic stagnation heating from relative atmospheric airspeed (STRICTLY 0 on airless worlds!)
    const airVx = vel ? vel.x - wx : 0;
    const airVy = vel ? vel.y - wy : 0;
    const airVz = vel ? vel.z - wz : 0;
    const airSpeed = Math.hypot(airVx, airVy, airVz);
    if (hasAtmosphere && inAtmosphere && atmosphereFactor > 0.002 && airSpeed > 140) {
      const vRatio = Math.max(0, (airSpeed - 140) / 210);
      const rawHeat = Math.sqrt(atmosphereFactor) * Math.pow(vRatio, 1.85) * 1.35;
      reentryHeat = Math.max(0, Math.min(1, rawHeat));
    }
    if (lavaThermalHazard > 0) {
      reentryHeat = Math.max(reentryHeat, lavaThermalHazard * 0.92);
    }

    if (surfaceAltitude <= 18 && !isGasGiant) {
      orbitalState = 'SURFACE';
    } else if (inAtmosphere) {
      orbitalState = 'ATMOSPHERE';
    } else if (dominantPull > 0.35) {
      const radialSpeed =
        relVx * dominantNormal.x + relVy * dominantNormal.y + relVz * dominantNormal.z;
      const tangSpeedSq = Math.max(0, relSpeed * relSpeed - radialSpeed * radialSpeed);
      const tangSpeed = Math.sqrt(tangSpeedSq);
      if (
        (specificOrbitalEnergy >= -mu * 0.02 / safeOrbitR || relSpeed >= escapeVelocity * 0.98) &&
        radialSpeed >= -25
      ) {
        orbitalState = 'ESCAPE';
      } else if (
        (periapsisAlt > 0 && tangSpeed >= circularOrbitSpeed * 0.72) ||
        (tangSpeed >= circularOrbitSpeed * 0.72 && Math.abs(radialSpeed) < circularOrbitSpeed * 0.55)
      ) {
        orbitalState = 'ORBITAL';
      } else {
        orbitalState = 'SUBORBITAL';
      }
    }
  }

  return {
    accel: { x: gx, y: gy, z: gz },
    windAccel: { x: wx, y: wy, z: wz },
    totalPull: Math.hypot(gx, gy, gz),
    dominantPlanet,
    dominantDist,
    dominantNormal,
    terrainSlopeNormal,
    surfaceRadius,
    surfaceAltitude,
    overOcean,
    overLava,
    lavaThermalHazard,
    gasCrushFactor,
    inAtmosphere,
    hasAtmosphere,
    atmosphereFactor,
    pressureAtm,
    densityKgM3,
    scaleHeightMeters,
    ambientTempK,
    gasSpecificConstantRatio,
    adiabaticGamma,
    windSpeedMs,
    cloudImmersion,
    activeCloudLayerName,
    activeCloudColor,
    visibilityMeters,
    turbulenceAccel,
    plasmaEntryColor,
    atmosphereCategory,
    surfaceFrictionMu,
    mu,
    circularOrbitSpeed,
    escapeVelocity,
    specificOrbitalEnergy,
    orbitalEccentricity,
    periapsisAlt,
    apoapsisAlt,
    j2Oblateness,
    orbitalState,
    reentryHeat,
  };
}

/**
 * Newton's 3rd Law exact 3D mass-weighted rigid-body collision impulse solver.
 * Conserves linear momentum (m1*v1' + m2*v2' = m1*v1 + m2*v2) and returns
 * equal-and-opposite velocity changes + separating positions + impact speed.
 */
export function resolveElasticShipCollision(
  p1: Vec3Like,
  v1: Vec3Like,
  m1: number,
  r1: number,
  p2: Vec3Like,
  v2: Vec3Like,
  m2: number,
  r2: number,
  restitution = 0.42
): {
  collided: boolean;
  impactSpeed: number;
  normal: Vec3Like; // points from body 2 toward body 1
  p1: Vec3Like;
  p2: Vec3Like;
  v1: Vec3Like;
  v2: Vec3Like;
} {
  const dx = p1.x - p2.x;
  const dy = p1.y - p2.y;
  const dz = p1.z - p2.z;
  const minDist = r1 + r2;
  const distSq = dx * dx + dy * dy + dz * dz;
  if (distSq >= minDist * minDist) {
    return { collided: false, impactSpeed: 0, normal: { x: 0, y: 1, z: 0 }, p1, p2, v1, v2 };
  }

  const dist = Math.sqrt(Math.max(1e-6, distSq));
  const nx = dx / dist;
  const ny = dy / dist;
  const nz = dz / dist;

  const invM1 = 1 / Math.max(0.1, m1);
  const invM2 = 1 / Math.max(0.1, m2);
  const invSum = invM1 + invM2;

  // Positional separation weighted inversely by mass
  const overlap = minDist - dist;
  const sep1 = overlap * (invM1 / invSum);
  const sep2 = overlap * (invM2 / invSum);
  const nextP1 = { x: p1.x + nx * sep1, y: p1.y + ny * sep1, z: p1.z + nz * sep1 };
  const nextP2 = { x: p2.x - nx * sep2, y: p2.y - ny * sep2, z: p2.z - nz * sep2 };

  // Relative velocity along contact normal
  const rvx = v1.x - v2.x;
  const rvy = v1.y - v2.y;
  const rvz = v1.z - v2.z;
  const relNormalSpeed = rvx * nx + rvy * ny + rvz * nz;

  if (relNormalSpeed >= 0) {
    return {
      collided: true,
      impactSpeed: 0,
      normal: { x: nx, y: ny, z: nz },
      p1: nextP1,
      p2: nextP2,
      v1,
      v2,
    };
  }

  const j = (-(1 + restitution) * relNormalSpeed) / invSum;
  return {
    collided: true,
    impactSpeed: -relNormalSpeed,
    normal: { x: nx, y: ny, z: nz },
    p1: nextP1,
    p2: nextP2,
    v1: {
      x: v1.x + nx * j * invM1,
      y: v1.y + ny * j * invM1,
      z: v1.z + nz * j * invM1,
    },
    v2: {
      x: v2.x - nx * j * invM2,
      y: v2.y - ny * j * invM2,
      z: v2.z - nz * j * invM2,
    },
  };
}

/**
 * Angle-aware surface collision impulse, velocity-dependent restitution, and Coulomb friction solver
 * shared by Rapier3D and the headless deterministic physics path:
 * - Landing-gear shock absorption: low normal speeds (v_n < 3.5 m/s) damp bounce to 0 so landings don't micro-hop.
 * - Coulomb Impulse Friction Law (|dv_t| <= mu_k * dv_n + ploughing drag): shallow glancing hits have small normal
 *   impulse dv_n = v_n * (1 + e) so they naturally preserve high tangential sliding momentum, whereas steep hits
 *   generate high normal impulse that arrests tangential motion according to the surface biome's friction mu_k.
 * - Biome-specific friction: glacier ice ('ice'/'frozen', mu_k=0.10) slides far more freely than abrasive
 *   volcanic basalt ('volcanic', mu_k=0.56) or desert sand ('desert', mu_k=0.46).
 */
export function resolveSurfaceImpactResponse(
  vx: number,
  vy: number,
  vz: number,
  nx: number,
  ny: number,
  nz: number,
  isOcean: boolean,
  biome?: PlanetConfig['biome']
): {
  vx: number;
  vy: number;
  vz: number;
  normalSpeed: number;
  tangentialSpeed: number;
  glancingAngleDeg: number;
  isGlancing: boolean;
  tumbleImpulse: number;
  frictionMu: number;
  restitutionUsed: number;
} {
  const vnPre = vx * nx + vy * ny + vz * nz;
  const normalSpeed = Math.max(0, -vnPre);
  const tx = vx - nx * vnPre;
  const ty = vy - ny * vnPre;
  const tz = vz - nz * vnPre;
  const tangentialSpeed = Math.hypot(tx, ty, tz);
  const totalSpeed = Math.hypot(normalSpeed, tangentialSpeed);

  const sinAngle = totalSpeed > 1e-4 ? Math.min(1, normalSpeed / totalSpeed) : 1;
  const glancingAngleDeg = Number(((Math.asin(sinAngle) * 180) / Math.PI).toFixed(1));
  const isGlancing = glancingAngleDeg < 28 && tangentialSpeed > normalSpeed * 1.3;

  const friction = getBiomeSurfaceFriction(biome, isOcean);

  // Base restitution by impact regime (glancing vs direct, ocean vs solid biome)
  const baseRestitution = isOcean
    ? isGlancing
      ? 0.12 // water hydroplane skip (less rebound than dry rock 0.18)
      : 0.08 // plunge absorption
    : isGlancing
    ? 0.18
    : friction.restitutionBase;

  // Oleo-pneumatic landing gear shock absorption at low touchdown vertical speeds (< 3.5 m/s)
  const lowSpeedGearDamping =
    normalSpeed < 3.5 ? (normalSpeed / 3.5) * (normalSpeed / 3.5) : 1.0;
  const restitution = baseRestitution * lowSpeedGearDamping;

  // Coulomb Impulse Friction Law:
  // Normal velocity change dv_n = v_n * (1 + e) produces Coulomb friction dv_t_coulomb = mu_k * dv_n,
  // combined with surface ploughing / hydrodynamic skin drag.
  const deltaVn = normalSpeed * (1 + restitution);
  const coulombDeltaVt = friction.kineticMu * deltaVn * (isGlancing ? 0.58 : 0.85);
  const mediumPloughLoss = isOcean
    ? tangentialSpeed * (isGlancing ? 0.075 : 0.36)
    : tangentialSpeed * (isGlancing ? 0.042 : 0.18) * (friction.kineticMu / 0.36);

  const totalTangentialLoss = Math.min(tangentialSpeed, coulombDeltaVt + mediumPloughLoss);
  const tangentialRetention =
    tangentialSpeed > 1e-4
      ? Math.max(0, (tangentialSpeed - totalTangentialLoss) / tangentialSpeed)
      : 0;

  const vnOut = normalSpeed * restitution;
  const nextVx = nx * vnOut + tx * tangentialRetention;
  const nextVy = ny * vnOut + ty * tangentialRetention;
  const nextVz = nz * vnOut + tz * tangentialRetention;

  const tumbleImpulse =
    normalSpeed > 14
      ? Math.min(3.4, (normalSpeed - 12) * (isGlancing ? 0.022 : 0.048))
      : 0;

  return {
    vx: nextVx,
    vy: nextVy,
    vz: nextVz,
    normalSpeed,
    tangentialSpeed,
    glancingAngleDeg,
    isGlancing,
    tumbleImpulse,
    frictionMu: friction.kineticMu,
    restitutionUsed: restitution,
  };
}

/**
 * Applies continuous Coulomb kinetic sliding friction (F_f = mu_k * F_N) and static stiction arrest
 * (F_s <= mu_s * F_N) when the spacecraft is in continuous contact with a planetary surface.
 */
export function applyContinuousSurfaceContactFriction(
  vel: Vec3Like,
  slopeNormal: Vec3Like,
  netAccel: Vec3Like,
  biome: PlanetConfig['biome'],
  isOcean: boolean,
  dt: number,
  hasActiveHorizontalThrust: boolean,
  landingGearHealthPct = 100,
  shipRight?: Vec3Like
): Vec3Like {
  // Normal force per unit mass pressing ship into the slope: f_N = -dot(a_net, n_slope).
  // If landing gear spring-damper suspension already counterbalanced gravity in netAccel,
  // only skip friction when the ship is actively accelerating upward off the ground (> +6 m/s^2).
  const rawDotNormal =
    netAccel.x * slopeNormal.x +
    netAccel.y * slopeNormal.y +
    netAccel.z * slopeNormal.z;
  if (rawDotNormal > 6.0) {
    return vel;
  }
  const normalAccelIntoGround = rawDotNormal < -0.5 ? -rawDotNormal : 24.0;

  const friction = getBiomeSurfaceFriction(biome, isOcean);
  // Damaged landing gear increases metal-on-ground scraping kinetic friction
  const gearDamageFactor = 1 + Math.max(0, (100 - landingGearHealthPct) / 100) * 0.65;
  const effectiveKineticMu = friction.kineticMu * gearDamageFactor;
  const effectiveStaticMu = friction.staticMu * gearDamageFactor;

  const vn = vel.x * slopeNormal.x + vel.y * slopeNormal.y + vel.z * slopeNormal.z;
  const tx = vel.x - slopeNormal.x * vn;
  const ty = vel.y - slopeNormal.y * vn;
  const tz = vel.z - slopeNormal.z * vn;
  const vt = Math.hypot(tx, ty, tz);

  // Tangential acceleration component along the slope (e.g., gravity down a steep hill)
  const anx = netAccel.x - slopeNormal.x * rawDotNormal;
  const any = netAccel.y - slopeNormal.y * rawDotNormal;
  const anz = netAccel.z - slopeNormal.z * rawDotNormal;
  const tangentialSlopeAccel = Math.hypot(anx, any, anz);

  // Static stiction check: when throttle is idle, landing gear parking brakes & tire stiction arrest slow drift
  const staticThresholdSpeed =
    effectiveStaticMu * normalAccelIntoGround * dt * 2.8 + (hasActiveHorizontalThrust ? 0.35 : 3.25);
  if (
    !isOcean &&
    !hasActiveHorizontalThrust &&
    vt <= staticThresholdSpeed &&
    tangentialSlopeAccel <= Math.max(24.0, effectiveStaticMu * normalAccelIntoGround * 1.65)
  ) {
    const clampedVn = vn < -12.0 ? vn : vn > 6.5 ? vn : 0;
    return {
      x: slopeNormal.x * clampedVn,
      y: slopeNormal.y * clampedVn,
      z: slopeNormal.z * clampedVn,
    };
  }

  if (vt <= 1e-4) {
    return vel;
  }

  // Prevent terrain bumps from launching an unpowered sliding ship into upward micro-hops
  const clampedVn =
    vn < -12.0 ? vn : hasActiveHorizontalThrust ? Math.max(0, vn) : vn > 6.5 ? vn : 0;

  // Anisotropic Aircraft Tire / Landing-Skid Tribology (Pacejka/Coulomb Cornering Stiffness):
  // When shipRight is provided, lateral sideways skid perpendicular to the ship's nose is
  // arrested with 4.5x higher cornering stiffness than longitudinal rollout, eliminating sideways sliding!
  if (shipRight && !isOcean) {
    // Project shipRight onto the surface tangent plane
    const rDotN =
      shipRight.x * slopeNormal.x +
      shipRight.y * slopeNormal.y +
      shipRight.z * slopeNormal.z;
    let rx = shipRight.x - slopeNormal.x * rDotN;
    let ry = shipRight.y - slopeNormal.y * rDotN;
    let rz = shipRight.z - slopeNormal.z * rDotN;
    const rLen = Math.hypot(rx, ry, rz);
    if (rLen > 1e-4) {
      rx /= rLen;
      ry /= rLen;
      rz /= rLen;

      const vLat = tx * rx + ty * ry + tz * rz;
      const lx = tx - rx * vLat;
      const ly = ty - ry * vLat;
      const lz = tz - rz * vLat;
      const vLong = Math.hypot(lx, ly, lz);

      // Lateral tire cornering stiffness arrests sideways drift rapidly
      const latDecel = (effectiveKineticMu * 4.5 * normalAccelIntoGround + Math.abs(vLat) * 5.2) * dt;
      const nextVLatMag = Math.max(0, Math.abs(vLat) - latDecel);
      const nextVLat = nextVLatMag < 0.45 ? 0 : Math.sign(vLat) * nextVLatMag;

      // Longitudinal wheel-brake / skid rollout deceleration (strong auto-braking when throttle is idle)
      const brakeMult = hasActiveHorizontalThrust ? 0.85 : 3.25;
      const longViscous = hasActiveHorizontalThrust ? 0.15 : 1.95;
      const longDecel = (effectiveKineticMu * brakeMult * normalAccelIntoGround + vLong * longViscous) * dt;
      const nextVLong = Math.max(0, vLong - longDecel);
      const scaleLong = vLong > 1e-4 ? (nextVLong < 0.45 && !hasActiveHorizontalThrust ? 0 : nextVLong / vLong) : 0;

      return {
        x: slopeNormal.x * clampedVn + rx * nextVLat + lx * scaleLong,
        y: slopeNormal.y * clampedVn + ry * nextVLat + ly * scaleLong,
        z: slopeNormal.z * clampedVn + rz * nextVLat + lz * scaleLong,
      };
    }
  }

  // Isotropic fallback (used in unit tests without shipRight or on water):
  const hydroDecel = isOcean ? (0.024 * vt * vt + 0.65 * vt) * dt : 0;
  const brakeMult = !isOcean && !hasActiveHorizontalThrust ? 2.85 : 1.0;
  const viscousGroundDrag = !isOcean && !hasActiveHorizontalThrust ? vt * 1.65 * dt : 0;
  const coulombDecel =
    effectiveKineticMu * brakeMult * normalAccelIntoGround * dt + hydroDecel + viscousGroundDrag;
  const nextVt = Math.max(0, vt - coulombDecel);
  const scaleT = nextVt / vt;

  return {
    x: slopeNormal.x * clampedVn + tx * scaleT,
    y: slopeNormal.y * clampedVn + ty * scaleT,
    z: slopeNormal.z * clampedVn + tz * scaleT,
  };
}

/**
 * Computes realistic kinetic collision damage from normal impact speed (m/s).
 * Low-speed grazes scrape shields; medium impacts breach hull; high-speed crashes are catastrophic.
 */
export function computeCrashDamage(
  impactSpeed: number,
  surfaceKind: 'terrain' | 'ocean' | 'asteroid' | 'station',
  isGlancing = false
): {
  damage: number;
  lethal: boolean;
} {
  if (impactSpeed < 12) return { damage: 0, lethal: false };
  const hardness =
    surfaceKind === 'ocean' ? 0.72 : surfaceKind === 'station' ? 1.15 : surfaceKind === 'asteroid' ? 1.05 : 1.0;
  const angleScale = isGlancing ? 0.62 : 1.0;
  // Kinetic energy-inspired progressive curve: mild scrape at 15-28 m/s, brutal above 60 m/s
  const excess = impactSpeed - 12;
  const damage = Math.round((excess * 0.95 + excess * excess * 0.028) * hardness * angleScale);
  return {
    damage,
    lethal: !isGlancing && impactSpeed >= 135,
  };
}

/**
 * Real 3D rigid-body physics world powered by @dimforge/rapier3d-compat (Rust/WASM).
 * Simulates the player spacecraft as a true CCD-enabled 3D dynamic RigidBody under
 * Newtonian universal gravitation, thrust forces, atmospheric drag, and real 3D collisions
 * against asteroids, space stations, and planetary surfaces.
 */
export class RapierSpaceWorld {
  private readonly world: RAPIER.World;
  private readonly playerBody: RAPIER.RigidBody;
  private readonly playerCollider: RAPIER.Collider;
  private readonly obstacles: StaticObstacleSpec[] = [];
  private readonly staticColliders: Map<number, StaticObstacleSpec> = new Map();
  private readonly shipRadius = 4.2;
  private shipMass: number;

  constructor(initialPos: Vec3Like, initialVel: Vec3Like, shipMass = 12.5) {
    this.world = new RAPIER.World({ x: 0, y: 0, z: 0 });
    this.shipMass = Math.max(1, shipMass);

    const bodyDesc = RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(initialPos.x, initialPos.y, initialPos.z)
      .setLinvel(initialVel.x, initialVel.y, initialVel.z)
      .setCcdEnabled(true)
      .setCanSleep(false)
      .setLinearDamping(0)
      .setAngularDamping(0);

    this.playerBody = this.world.createRigidBody(bodyDesc);
    const colliderDesc = RAPIER.ColliderDesc.ball(this.shipRadius)
      .setMass(this.shipMass)
      .setRestitution(0.28)
      .setFriction(0.45);
    this.playerCollider = this.world.createCollider(colliderDesc, this.playerBody);
  }

  public setShipMass(mass: number) {
    const nextMass = Math.max(1, mass);
    this.shipMass = nextMass;
    this.playerCollider.setMass(nextMass);
  }

  public getShipMass(): number {
    return this.shipMass;
  }

  public addStaticObstacles(specs: readonly StaticObstacleSpec[]) {
    for (const spec of specs) {
      this.obstacles.push(spec);
      const rb = this.world.createRigidBody(
        RAPIER.RigidBodyDesc.fixed().setTranslation(spec.x, spec.y, spec.z)
      );
      const col = this.world.createCollider(
        RAPIER.ColliderDesc.ball(spec.radius).setRestitution(0.32).setFriction(0.5),
        rb
      );
      this.staticColliders.set(col.handle, spec);
    }
  }

  public teleport(pos: Vec3Like, vel: Vec3Like, quat: QuatLike, angVel: Vec3Like = { x: 0, y: 0, z: 0 }) {
    this.playerBody.setTranslation(pos, true);
    this.playerBody.setLinvel(vel, true);
    this.playerBody.setRotation(quat, true);
    this.playerBody.setAngvel(angVel, true);
    this.playerBody.resetForces(true);
    this.playerBody.resetTorques(true);
  }

  public step(
    dt: number,
    netForceAccel: Vec3Like,
    targetQuat: QuatLike,
    targetAngVel: Vec3Like,
    planets: readonly PlanetConfig[],
    hasActiveHorizontalThrust = false
  ): {
    position: Vec3Like;
    velocity: Vec3Like;
    quaternion: QuatLike;
    angularVelocity: Vec3Like;
    collision: RigidBodyCollisionEvent | null;
  } {
    const clampedDt = Math.min(Math.max(dt, 0.0005), 0.05);

    this.playerBody.setRotation(targetQuat, true);
    this.playerBody.setAngvel(targetAngVel, true);

    const preVel = this.playerBody.linvel();
    this.playerBody.resetForces(true);
    this.playerBody.addForce(
      {
        x: netForceAccel.x * this.shipMass,
        y: netForceAccel.y * this.shipMass,
        z: netForceAccel.z * this.shipMass,
      },
      true
    );

    this.world.timestep = clampedDt;
    this.world.step();

    const pos = this.playerBody.translation();
    const vel = this.playerBody.linvel();

    let collision: RigidBodyCollisionEvent | null = null;

    // 1. Detect Rapier3D solid rigid-body contacts against asteroids & space stations (angle-aware!)
    this.world.contactPairsWith(this.playerCollider, (otherCol) => {
      const spec = this.staticColliders.get(otherCol.handle);
      if (!spec) return;
      const dx = pos.x - spec.x;
      const dy = pos.y - spec.y;
      const dz = pos.z - spec.z;
      const dist = Math.hypot(dx, dy, dz) || 1;
      const nx = dx / dist;
      const ny = dy / dist;
      const nz = dz / dist;
      const vnPre = preVel.x * nx + preVel.y * ny + preVel.z * nz;
      const normalSpeed = Math.max(0, -vnPre);
      const tx = preVel.x - nx * vnPre;
      const ty = preVel.y - ny * vnPre;
      const tz = preVel.z - nz * vnPre;
      const tangentialSpeed = Math.hypot(tx, ty, tz);
      const totalSpd = Math.hypot(normalSpeed, tangentialSpeed);
      const glancingAngleDeg = totalSpd > 1e-4 ? Number(((Math.asin(Math.min(1, normalSpeed / totalSpd)) * 180) / Math.PI).toFixed(1)) : 90;
      const isGlancing = glancingAngleDeg < 28 && tangentialSpeed > normalSpeed * 1.3;

      if (normalSpeed > 12) {
        const { damage, lethal } = computeCrashDamage(normalSpeed, spec.kind, isGlancing);
        if (!collision || normalSpeed > collision.impactSpeed) {
          collision = {
            kind: spec.kind,
            impactSpeed: normalSpeed,
            normalSpeed,
            tangentialSpeed,
            glancingAngleDeg,
            isGlancing,
            damage,
            lethal,
            point: {
              x: spec.x + nx * spec.radius,
              y: spec.y + ny * spec.radius,
              z: spec.z + nz * spec.radius,
            },
            normal: { x: nx, y: ny, z: nz },
            label: spec.kind === 'station' ? 'Station Hull' : 'Asteroid',
          };
        }
      }
    });

    // 2. Continuous planetary terrain, ocean hydroplane, and gas-giant pressure resolution
    let px = pos.x;
    let py = pos.y;
    let pz = pos.z;
    let vx = vel.x;
    let vy = vel.y;
    let vz = vel.z;
    let ax = targetAngVel.x;
    let ay = targetAngVel.y;
    let az = targetAngVel.z;

    for (let i = 0; i < planets.length; i++) {
      const planet = planets[i];
      const dx = px - planet.position[0];
      const dy = py - planet.position[1];
      const dz = pz - planet.position[2];
      const dist = Math.hypot(dx, dy, dz);
      if (dist > planet.radius + planet.terrainHeight + 60) continue;

      const inv = dist > 1e-4 ? 1 / dist : 1;
      const nx = dx * inv;
      const ny = dy * inv;
      const nz = dz * inv;

      const isGasGiant =
        planet.isGasOrIceGiant === true ||
        planet.biome === 'gas-giant' ||
        planet.biome === 'ice-giant';

      if (isGasGiant) {
        // Gas & Ice Giants have NO solid ground — dense supercritical pressure floor prevents sinking to core
        const crushRadius = planet.radius * 0.96;
        if (dist < crushRadius) {
          px = planet.position[0] + nx * crushRadius;
          py = planet.position[1] + ny * crushRadius;
          pz = planet.position[2] + nz * crushRadius;
          const vn = vx * nx + vy * ny + vz * nz;
          if (vn < 0) {
            vx -= nx * vn * 1.15;
            vy -= ny * vn * 1.15;
            vz -= nz * vn * 1.15;
          }
          // Dense turbulent drag
          vx *= 0.92;
          vy *= 0.92;
          vz *= 0.92;
          this.playerBody.setTranslation({ x: px, y: py, z: pz }, true);
          this.playerBody.setLinvel({ x: vx, y: vy, z: vz }, true);
        }
        break;
      }

      const rawRadius = samplePlanetElevationOnly(
        nx,
        ny,
        nz,
        planet.radius,
        planet.terrainHeight,
        planet.biome,
        planet.seed,
        false
      );
      const isOceanHit = planet.hasOcean && rawRadius <= planet.radius + 0.5;
      const groundRadius = planet.hasOcean ? Math.max(planet.radius, rawRadius) : rawRadius;
      const minCenterDist = groundRadius + this.shipRadius;

      if (dist < minCenterDist + 2.4) {
        const slopeN = isOceanHit
          ? { x: nx, y: ny, z: nz }
          : samplePlanetSlopeNormal(nx, ny, nz, planet, rawRadius);

        if (dist < minCenterDist) {
          const normalSpeed = -(vx * slopeN.x + vy * slopeN.y + vz * slopeN.z);
          px = planet.position[0] + nx * minCenterDist;
          py = planet.position[1] + ny * minCenterDist;
          pz = planet.position[2] + nz * minCenterDist;

          if (normalSpeed > 0) {
            const response = resolveSurfaceImpactResponse(
              vx,
              vy,
              vz,
              slopeN.x,
              slopeN.y,
              slopeN.z,
              isOceanHit,
              planet.biome
            );
            vx = response.vx;
            vy = response.vy;
            vz = response.vz;

            if (response.tumbleImpulse > 0) {
              ax += (Math.sin(px * 0.1) * 0.6 + 0.4) * response.tumbleImpulse;
              az += (Math.cos(pz * 0.1) * 0.8) * response.tumbleImpulse;
            }

            const kind = isOceanHit ? 'ocean' : 'terrain';
            const { damage, lethal } = computeCrashDamage(
              response.normalSpeed,
              kind,
              response.isGlancing
            );
            const prevCollision = collision as RigidBodyCollisionEvent | null;
            if (!prevCollision || response.normalSpeed > prevCollision.impactSpeed) {
              collision = {
                kind,
                impactSpeed: response.normalSpeed,
                normalSpeed: response.normalSpeed,
                tangentialSpeed: response.tangentialSpeed,
                glancingAngleDeg: response.glancingAngleDeg,
                isGlancing: response.isGlancing,
                damage,
                lethal,
                point: {
                  x: planet.position[0] + nx * groundRadius,
                  y: planet.position[1] + ny * groundRadius,
                  z: planet.position[2] + nz * groundRadius,
                },
                normal: slopeN,
                label: isOceanHit ? `${planet.name} Ocean` : `${planet.name} Surface`,
              };
            }
          }
        }

        // Compute ship starboard (right) vector from targetQuat for anisotropic tire cornering friction
        const q = targetQuat;
        const shipRight: Vec3Like = {
          x: 1 - 2 * (q.y * q.y + q.z * q.z),
          y: 2 * (q.x * q.y + q.w * q.z),
          z: 2 * (q.x * q.z - q.w * q.y),
        };
        const gravLoadAccel: Vec3Like = {
          x: -nx * planet.gravity,
          y: -ny * planet.gravity,
          z: -nz * planet.gravity,
        };
        // Continuous Coulomb kinetic sliding & static rest friction along radial tangent plane
        const slid = applyContinuousSurfaceContactFriction(
          { x: vx, y: vy, z: vz },
          { x: nx, y: ny, z: nz },
          gravLoadAccel,
          planet.biome,
          isOceanHit,
          clampedDt,
          hasActiveHorizontalThrust,
          100,
          shipRight
        );
        vx = slid.x;
        vy = slid.y;
        vz = slid.z;

        this.playerBody.setTranslation({ x: px, y: py, z: pz }, true);
        this.playerBody.setLinvel({ x: vx, y: vy, z: vz }, true);
        break;
      }
    }

    const finalRot = this.playerBody.rotation();
    return {
      position: { x: px, y: py, z: pz },
      velocity: { x: vx, y: vy, z: vz },
      quaternion: { x: finalRot.x, y: finalRot.y, z: finalRot.z, w: finalRot.w },
      angularVelocity: { x: ax, y: ay, z: az },
      collision,
    };
  }

  public getObstacleCount(): number {
    return this.obstacles.length;
  }

  public dispose() {
    this.world.free();
  }
}
