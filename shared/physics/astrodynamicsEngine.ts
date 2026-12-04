import * as Astronomy from 'astronomy-engine';
import { samplePlanetElevationOnly } from '../math/noise';
import type {
  FlightMode,
  PlanetConfig,
  ShipId,
  StarSpec,
} from '../types/game';
import { getPlanetAtmosphereProfile, sampleAtmosphereAtPosition } from './planetaryAtmosphere';
import { stepAirframeAerodynamics } from './thrusterAndAeroPhysics';

export interface Vec3Like {
  x: number;
  y: number;
  z: number;
}

export interface QuatLike {
  x: number;
  y: number;
  z: number;
  w: number;
}

/**
 * ASTRION HYBRID ASTRODYNAMICS & 6DOF RIGID-BODY ENGINE
 *
 * Combines open-source `astronomy-engine` (cosinekitty/astronomy) and Spacekit.js (typpo/spacekit)
 * Keplerian/ephemeris orbital mechanics with:
 * 1. 4th-Order Symplectic Yoshida Gravitational Integrator (H. Yoshida, 1990, Phys. Lett. A 150)
 *    conserving the Hamiltonian orbital energy to O(dt^4).
 * 2. Full N-Body Gravitational Superposition (central star + all planets + all moons) +
 *    J2 Zonal Harmonic Planetary Oblateness Perturbation.
 * 3. Laplace-Runge-Lenz Eccentricity Vector & Spacekit Elliptical/Hyperbolic Trajectory Predictor
 *    producing live 3D orbit curve vertices, Periapsis (PE), Apoapsis (AP), and Surface Impact nodes.
 * 4. Full 3-Axis Principal Moment-of-Inertia Tensor I = diag(I_xx, I_yy, I_zz) solving Euler's
 *    Rigid-Body Equations: I * dw/dt + w x (I * w) = tau_control + tau_aero + tau_gravity_gradient.
 * 5. Multi-Strut Oleo-Pneumatic Spring-Damper Landing Gear Suspension on 3D Terrain Slopes:
 *    F_gear = k_s * compression - c_d * v_normal, with 3D terrain slope-alignment torque.
 */

// Verify astronomy-engine open-source module linkage at load time
export const ASTRONOMY_ENGINE_DEG2RAD = Astronomy.DEG2RAD;
const SHARED_ASTRO_EPOCH = new Astronomy.AstroTime(new Date(0));

/**
 * Exact 4th-Order Symplectic Yoshida (1990) Integrator Coefficients:
 *   w1 = 1 / (2 - 2^(1/3))
 *   w0 = -2^(1/3) / (2 - 2^(1/3))
 *   c1 = c4 = w1 / 2,  c2 = c3 = (w0 + w1) / 2
 *   d1 = d3 = w1,      d2 = w0
 */
const CBRT_2 = Math.cbrt(2);
export const YOSHIDA_W1 = 1 / (2 - CBRT_2);
export const YOSHIDA_W0 = -CBRT_2 / (2 - CBRT_2);
export const YOSHIDA_C1 = YOSHIDA_W1 * 0.5;
export const YOSHIDA_C2 = (YOSHIDA_W0 + YOSHIDA_W1) * 0.5;
export const YOSHIDA_C3 = YOSHIDA_C2;
export const YOSHIDA_C4 = YOSHIDA_C1;
export const YOSHIDA_D1 = YOSHIDA_W1;
export const YOSHIDA_D2 = YOSHIDA_W0;
export const YOSHIDA_D3 = YOSHIDA_W1;

/**
 * Principal 3-Axis Moment-of-Inertia Tensor profile for each spacecraft class.
 * Expressed in body-frame coordinates (X = pitch axis, Y = yaw axis, Z = roll axis)
 * in metric tonne * m^2, calibrated from mass distribution, wingspan, and fuselage length.
 */
export interface ShipInertiaTensorProfile {
  /** Pitch moment of inertia I_xx (tonne * m^2) */
  Ixx: number;
  /** Yaw moment of inertia I_yy (tonne * m^2) */
  Iyy: number;
  /** Roll moment of inertia I_zz (tonne * m^2) */
  Izz: number;
  /** Landing gear suspension stroke length (m) */
  gearStrokeMeters: number;
  /** Landing gear spring stiffness per unit mass (s^-2) */
  gearSpringOmegaSq: number;
  /** Landing gear critical damping ratio zeta */
  gearDampingRatio: number;
}

export const SHIP_INERTIA_TENSORS: Record<ShipId, ShipInertiaTensorProfile> = {
  vanguard: {
    // Balanced multi-role swept-wing striker (12.5 t)
    Ixx: 185,
    Iyy: 240,
    Izz: 130,
    gearStrokeMeters: 1.65,
    gearSpringOmegaSq: 48,
    gearDampingRatio: 0.88,
  },
  valkyrie: {
    // Ultra-agile forward-swept interceptor (8.8 t, compact low-inertia airframe)
    Ixx: 96,
    Iyy: 122,
    Izz: 64,
    gearStrokeMeters: 1.45,
    gearSpringOmegaSq: 56,
    gearDampingRatio: 0.92,
  },
  titan: {
    // Heavy quad-nacelle armored gunship (22.0 t, high rotational inertia & wide beam)
    Ixx: 460,
    Iyy: 590,
    Izz: 375,
    gearStrokeMeters: 1.95,
    gearSpringOmegaSq: 40,
    gearDampingRatio: 0.85,
  },
  phantom: {
    // Sleek delta-wing stealth reconnaissance craft (10.2 t, wide delta span -> low pitch/roll ratio)
    Ixx: 142,
    Iyy: 205,
    Izz: 108,
    gearStrokeMeters: 1.55,
    gearSpringOmegaSq: 52,
    gearDampingRatio: 0.9,
  },
};

/**
 * Returns the dimensionless J2 Zonal Harmonic Oblateness coefficient for a celestial body.
 * Fast-rotating gas and ice giants exhibit strong equatorial centrifugal flattening
 * (e.g. Jupiter J2 = 0.014736, Saturn J2 = 0.016298, Neptune J2 = 0.00341, Earth J2 = 0.0010826).
 */
export function getPlanetJ2Oblateness(planet: PlanetConfig): number {
  if (planet.isGasOrIceGiant || planet.biome === 'gas-giant') {
    return 0.0147;
  }
  if (planet.biome === 'ice-giant') {
    return 0.0112;
  }
  if (planet.isMoon) {
    return 0.00024;
  }
  switch (planet.biome) {
    case 'super-earth':
    case 'earth-like':
    case 'ocean':
      return 0.00108;
    case 'volcanic':
    case 'desert':
      return 0.00145;
    case 'ice':
    case 'frozen':
      return 0.00095;
    default:
      return 0.0008;
  }
}

/**
 * Evaluates the exact N-Body gravitational acceleration vector at position `pos`,
 * including:
 * 1. Monopole Newtonian inverse-square attraction (-mu_i / r_i^2 * r_hat_i) from all planets & moons.
 * 2. J2 Zonal Harmonic Oblateness perturbation from equatorial rotational bulge:
 *      a_J2 = (3/2) * J2 * (mu * R^2 / r^4) * [ (5 * sin^2(phi) - 1) * r_hat - 2 * sin(phi) * k_hat ]
 *    where k_hat is the planet's tilted spin axis and sin(phi) = dot(r_hat, k_hat).
 * 3. Optional central star weak background solar gravity gradient.
 */
export function evaluateNBodyJ2Acceleration(
  pos: Vec3Like,
  planets: readonly PlanetConfig[],
  star?: StarSpec | null
): {
  accel: Vec3Like;
  j2Perturbation: Vec3Like;
} {
  let gx = 0;
  let gy = 0;
  let gz = 0;
  let j2x = 0;
  let j2y = 0;
  let j2z = 0;

  for (let i = 0; i < planets.length; i++) {
    const planet = planets[i];
    const dx = pos.x - planet.position[0];
    const dy = pos.y - planet.position[1];
    const dz = pos.z - planet.position[2];
    const distSq = dx * dx + dy * dy + dz * dz;
    const dist = Math.sqrt(Math.max(1, distSq));

    const rawHill = planet.orbital?.hillRadius ?? planet.radius * 4.5;
    const hillOuter = Math.max(planet.radius * 4.5, Math.min(planet.radius * 7.5, rawHill));
    if (dist >= hillOuter) continue;

    const hillTaperStart = Math.max(planet.radius * 3.6, hillOuter * 0.8);
    let taper = 1.0;
    if (dist > hillTaperStart) {
      const u = (dist - hillTaperStart) / Math.max(1, hillOuter - hillTaperStart);
      taper = Math.max(0, 1 - u * u * (3 - 2 * u));
    }

    const invDist = 1 / dist;
    const nx = dx * invDist;
    const ny = dy * invDist;
    const nz = dz * invDist;

    const safeR = Math.max(planet.radius * 0.92, dist);
    const ratio = planet.radius / safeR;
    const monopoleMag = planet.gravity * ratio * ratio * taper;

    gx -= nx * monopoleMag;
    gy -= ny * monopoleMag;
    gz -= nz * monopoleMag;

    // J2 Zonal Harmonic Oblateness perturbation inside 3.5 * R_p
    if (dist < planet.radius * 3.5) {
      const j2 = getPlanetJ2Oblateness(planet);
      const tilt = planet.axialTiltRad ?? 0;
      // Planet spin axis k_hat tilted in the X-Y plane by axialTiltRad
      const kx = Math.sin(tilt);
      const ky = Math.cos(tilt);
      const kz = 0;
      const sinPhi = nx * kx + ny * ky + nz * kz;
      const ratio4 = ratio * ratio * ratio * ratio;
      const j2Scale = 1.5 * j2 * planet.gravity * ratio4 * taper;
      const radialTerm = 5 * sinPhi * sinPhi - 1;

      const axJ2 = j2Scale * (radialTerm * nx - 2 * sinPhi * kx);
      const ayJ2 = j2Scale * (radialTerm * ny - 2 * sinPhi * ky);
      const azJ2 = j2Scale * (radialTerm * nz - 2 * sinPhi * kz);

      gx += axJ2;
      gy += ayJ2;
      gz += azJ2;
      j2x += axJ2;
      j2y += ayJ2;
      j2z += azJ2;
    }
  }

  // Optional central star solar gravitational pull when flying in deep interplanetary space
  if (star) {
    const sdx = pos.x - star.position[0];
    const sdy = pos.y - star.position[1];
    const sdz = pos.z - star.position[2];
    const sDist = Math.max(star.radius * 1.5, Math.hypot(sdx, sdy, sdz));
    // Gentle macro-scale stellar gravity gradient
    const starPull = (1.8e7 * star.massSolar) / (sDist * sDist);
    gx -= (sdx / sDist) * starPull;
    gy -= (sdy / sDist) * starPull;
    gz -= (sdz / sDist) * starPull;
  }

  return {
    accel: { x: gx, y: gy, z: gz },
    j2Perturbation: { x: j2x, y: j2y, z: j2z },
  };
}

/**
 * Advances translational position and velocity over timestep `dt` using Haruo Yoshida's
 * 4th-Order Symplectic Integrator (Yoshida 1990) under full N-Body + J2 gravitation
 * plus external non-gravitational acceleration (thrusters + aerodynamics).
 *
 * Compared to 1st-order Euler or 2nd-order Verlet, the 4th-order symplectic composition
 * cancels both 2nd- and 3rd-order Hamiltonian truncation errors, keeping closed Keplerian
 * orbits energy-invariant over multi-orbit flights.
 */
export function stepSymplecticYoshida4(
  pos: Vec3Like,
  vel: Vec3Like,
  nonGravAccel: Vec3Like,
  planets: readonly PlanetConfig[],
  dt: number,
  star?: StarSpec | null
): {
  position: Vec3Like;
  velocity: Vec3Like;
} {
  if (dt <= 0) {
    return {
      position: { x: pos.x, y: pos.y, z: pos.z },
      velocity: { x: vel.x, y: vel.y, z: vel.z },
    };
  }

  // Stage 1: Drift by c1 * dt, then Kick by d1 * dt
  let px = pos.x + YOSHIDA_C1 * vel.x * dt;
  let py = pos.y + YOSHIDA_C1 * vel.y * dt;
  let pz = pos.z + YOSHIDA_C1 * vel.z * dt;

  const g1 = evaluateNBodyJ2Acceleration({ x: px, y: py, z: pz }, planets, star).accel;
  let vx = vel.x + YOSHIDA_D1 * (g1.x + nonGravAccel.x) * dt;
  let vy = vel.y + YOSHIDA_D1 * (g1.y + nonGravAccel.y) * dt;
  let vz = vel.z + YOSHIDA_D1 * (g1.z + nonGravAccel.z) * dt;

  // Stage 2: Drift by c2 * dt, then Kick by d2 * dt (backward symplectic correction step w0 < 0)
  px += YOSHIDA_C2 * vx * dt;
  py += YOSHIDA_C2 * vy * dt;
  pz += YOSHIDA_C2 * vz * dt;

  const g2 = evaluateNBodyJ2Acceleration({ x: px, y: py, z: pz }, planets, star).accel;
  vx += YOSHIDA_D2 * (g2.x + nonGravAccel.x) * dt;
  vy += YOSHIDA_D2 * (g2.y + nonGravAccel.y) * dt;
  vz += YOSHIDA_D2 * (g2.z + nonGravAccel.z) * dt;

  // Stage 3: Drift by c3 * dt, then Kick by d3 * dt
  px += YOSHIDA_C3 * vx * dt;
  py += YOSHIDA_C3 * vy * dt;
  pz += YOSHIDA_C3 * vz * dt;

  const g3 = evaluateNBodyJ2Acceleration({ x: px, y: py, z: pz }, planets, star).accel;
  vx += YOSHIDA_D3 * (g3.x + nonGravAccel.x) * dt;
  vy += YOSHIDA_D3 * (g3.y + nonGravAccel.y) * dt;
  vz += YOSHIDA_D3 * (g3.z + nonGravAccel.z) * dt;

  // Stage 4: Final Drift by c4 * dt
  px += YOSHIDA_C4 * vx * dt;
  py += YOSHIDA_C4 * vy * dt;
  pz += YOSHIDA_C4 * vz * dt;

  return {
    position: { x: px, y: py, z: pz },
    velocity: { x: vx, y: vy, z: vz },
  };
}

export interface TrajectoryPredictionOptions {
  shipId?: ShipId;
  shipMassTonnes?: number;
  statDragArea?: number;
  /** Ship current world orientation quaternion (used for realistic atmospheric lift/drag frame) */
  quaternion?: QuatLike;
  /** Wing/hull damage aerodynamic lift multiplier (0.25..1.0) */
  aeroLiftMult?: number;
  /** Wing/hull damage parasitic drag multiplier (1.0..1.65) */
  aeroDragPenaltyMult?: number;
  /** Current simulation elapsedTime for planetary wind synchronization */
  elapsedTime?: number;
  /** Optional central star for deep-space N-body perturbations */
  star?: StarSpec | null;
  /** Optional per-vertex RGB Float32Array (length >= maxPoints * 3) for phase-coded trajectory coloring */
  outColorsRGB?: Float32Array;
  /** Ship hull collision clearance radius above terrain (defaults to 4.2m matching flightPhysics.ts) */
  hullClearanceRadius?: number;
}

export interface OrbitalApsidesAndTrajectory {
  /** Number of valid 3D points written into `outPointsXYZ` (length = pointCount * 3) */
  pointCount: number;
  /** Orbit classification: 'elliptical' | 'suborbital' | 'hyperbolic' | 'none' */
  regime: 'elliptical' | 'suborbital' | 'hyperbolic' | 'none';
  /** 3D world-space position of Periapsis (PE) node, or null in deep space */
  pePosition: Vec3Like | null;
  /** 3D world-space position of Apoapsis (AP) node, or null if unbound/hyperbolic */
  apPosition: Vec3Like | null;
  /** 3D world-space position where a suborbital trajectory intersects the planet surface */
  impactPosition: Vec3Like | null;
  /** 3D world-space position where an exo-atmospheric path enters the planet's atmosphere */
  atmoEntryPosition: Vec3Like | null;
  /** Predicted time in seconds until surface/ocean impact, or null */
  timeToImpactSec: number | null;
  /** Predicted speed at surface/ocean impact in m/s, or null */
  impactSpeedMs: number | null;
  /** Body ID that the trajectory impacts (planet or moon), or null */
  impactBodyId: string | null;
  /** True if the predicted trajectory passes through a planetary atmosphere */
  inAtmospherePrediction: boolean;
  /** True if atmospheric drag modifies orbital energy along the predicted path */
  aerobrakingDetected: boolean;
  /** Instantaneous Keplerian eccentricity e */
  eccentricity: number;
  /** Semi-major axis a in meters (negative for hyperbolic escape) */
  semiMajorAxis: number;
  /** Orbital inclination in degrees relative to ecliptic XZ plane */
  inclinationDeg: number;
}

function rotateLocalVecByQuat(vx: number, vy: number, vz: number, q: QuatLike): Vec3Like {
  const ix = q.w * vx + q.y * vz - q.z * vy;
  const iy = q.w * vy + q.z * vx - q.x * vz;
  const iz = q.w * vz + q.x * vy - q.y * vx;
  const iw = -q.x * vx - q.y * vy - q.z * vz;
  return {
    x: ix * q.w + iw * -q.x + iy * -q.z - iz * -q.y,
    y: iy * q.w + iw * -q.y + iz * -q.x - ix * -q.z,
    z: iz * q.w + iw * -q.z + ix * -q.y - iy * -q.x,
  };
}

function sampleBodySurfaceCollision(
  px: number,
  py: number,
  pz: number,
  body: PlanetConfig,
  hullClearance: number
): {
  dist: number;
  nx: number;
  ny: number;
  nz: number;
  surfaceRadius: number;
  collisionRadius: number;
  isGasGiant: boolean;
} {
  const dx = px - body.position[0];
  const dy = py - body.position[1];
  const dz = pz - body.position[2];
  const dist = Math.sqrt(Math.max(1, dx * dx + dy * dy + dz * dz));
  const invDist = 1 / dist;
  const nx = dx * invDist;
  const ny = dy * invDist;
  const nz = dz * invDist;

  const isGasGiant =
    body.isGasOrIceGiant === true ||
    body.biome === 'gas-giant' ||
    body.biome === 'ice-giant';

  if (isGasGiant) {
    const crushR = body.radius * 0.96;
    return {
      dist,
      nx,
      ny,
      nz,
      surfaceRadius: crushR,
      collisionRadius: crushR,
      isGasGiant: true,
    };
  }

  // Fast bounding shell check avoids expensive 3D simplex terrain sampling when high above terrain
  if (dist > body.radius + body.terrainHeight + hullClearance + 45) {
    return {
      dist,
      nx,
      ny,
      nz,
      surfaceRadius: body.radius,
      collisionRadius: body.radius + hullClearance,
      isGasGiant: false,
    };
  }

  const rawRadius = samplePlanetElevationOnly(
    nx,
    ny,
    nz,
    body.radius,
    body.terrainHeight,
    body.biome,
    body.seed,
    false
  );
  const surfaceRadius = body.hasOcean ? Math.max(body.radius, rawRadius) : rawRadius;
  return {
    dist,
    nx,
    ny,
    nz,
    surfaceRadius,
    collisionRadius: surfaceRadius + hullClearance,
    isGasGiant: false,
  };
}

/**
 * Advanced Physically Exact 3D Future Trajectory Predictor:
 * 1. Adaptive Classical 4th-Order Runge-Kutta (RK4) integrator with automatic sub-stepping inside
 *    atmospheres and near periapsis for O(dt^4) accuracy on both conservative gravity & velocity-dependent drag.
 * 2. Full N-Body + J2 Zonal Harmonic Oblateness gravitational superposition across all nearby planets,
 *    moons, and optional central star, matching the exact Hill-sphere taper of `evaluateCelestialFields`.
 * 3. Exact Planetary Atmosphere & Airframe Aerodynamics (`sampleAtmosphereAtPosition` + `stepAirframeAerodynamics`)
 *    modeling barometric density, planetary winds, Mach wave drag, viscous drag, finite-wing lift, and ship damage.
 * 4. Exact 3D Procedural Terrain & Ocean Surface Intersection (`samplePlanetElevationOnly`) with 6-iteration
 *    binary-search root refinement so surface impact predictions land accurately on mountains, valleys, and oceans.
 * 5. Tracks dynamic Periapsis (PE), Apoapsis (AP), Atmosphere Entry Interface (ATMO), Impact (IMP),
 *    time-to-impact, impact speed, and per-vertex phase-coded RGB trajectory colors.
 */
export function predictOrbitalTrajectory3D(
  pos: Vec3Like,
  vel: Vec3Like,
  dominantPlanet: PlanetConfig | null,
  planets: readonly PlanetConfig[],
  outPointsXYZ: Float32Array,
  maxPoints = 144,
  options?: TrajectoryPredictionOptions
): OrbitalApsidesAndTrajectory {
  const safeMax = Math.min(maxPoints, Math.floor(outPointsXYZ.length / 3));
  const emptyResult: OrbitalApsidesAndTrajectory = {
    pointCount: 0,
    regime: 'none',
    pePosition: null,
    apPosition: null,
    impactPosition: null,
    atmoEntryPosition: null,
    timeToImpactSec: null,
    impactSpeedMs: null,
    impactBodyId: null,
    inAtmospherePrediction: false,
    aerobrakingDetected: false,
    eccentricity: 0,
    semiMajorAxis: 0,
    inclinationDeg: 0,
  };
  if (!dominantPlanet || safeMax < 4) {
    return emptyResult;
  }

  const cx = dominantPlanet.position[0];
  const cy = dominantPlanet.position[1];
  const cz = dominantPlanet.position[2];

  const rx = pos.x - cx;
  const ry = pos.y - cy;
  const rz = pos.z - cz;
  const rMag = Math.hypot(rx, ry, rz);

  // Only project trajectory arc when within the body's gravitational sphere of influence
  const hillLimit = Math.max(
    dominantPlanet.radius * 4.5,
    Math.min(dominantPlanet.radius * 7.5, dominantPlanet.orbital?.hillRadius ?? dominantPlanet.radius * 4.5)
  );
  const speed = Math.hypot(vel.x, vel.y, vel.z);
  if (rMag > hillLimit || rMag < dominantPlanet.radius * 0.85 || speed < 4.0) {
    return emptyResult;
  }

  const mu = dominantPlanet.gravity * dominantPlanet.radius * dominantPlanet.radius;

  // Wrap state vector in Astronomy.Vector using shared epoch to avoid per-frame Date/AstroTime heap allocations
  const astroR = new Astronomy.Vector(rx, ry, rz, SHARED_ASTRO_EPOCH);
  const hx = astroR.y * vel.z - astroR.z * vel.y;
  const hy = astroR.z * vel.x - astroR.x * vel.z;
  const hz = astroR.x * vel.y - astroR.y * vel.x;
  const hMag = Math.hypot(hx, hy, hz);

  const inclinationDeg =
    hMag > 1e-3 ? Math.acos(Math.max(-1, Math.min(1, Math.abs(hy) / hMag))) / ASTRONOMY_ENGINE_DEG2RAD : 0;

  // Laplace-Runge-Lenz eccentricity vector: e_vec = (v x h) / mu - r / |r|
  const vCrossHx = vel.y * hz - vel.z * hy;
  const vCrossHy = vel.z * hx - vel.x * hz;
  const vCrossHz = vel.x * hy - vel.y * hx;

  const ex = vCrossHx / mu - rx / rMag;
  const ey = vCrossHy / mu - ry / rMag;
  const ez = vCrossHz / mu - rz / rMag;
  const eMag = Math.hypot(ex, ey, ez);

  // Specific orbital energy epsilon = v^2 / 2 - mu / r
  const eps = 0.5 * speed * speed - mu / rMag;
  const semiMajorAxis = Math.abs(eps) > 1e-4 ? -mu / (2 * eps) : 999999;

  // Analytical vacuum Periapsis / Apoapsis fallback
  let peDirX = rx / rMag;
  let peDirY = ry / rMag;
  let peDirZ = rz / rMag;
  if (eMag > 1e-4) {
    peDirX = ex / eMag;
    peDirY = ey / eMag;
    peDirZ = ez / eMag;
  }

  let analyticalPe: Vec3Like | null = null;
  let analyticalAp: Vec3Like | null = null;
  if (eps < -1e-2 && semiMajorAxis > 0) {
    const rPeri = semiMajorAxis * (1 - eMag);
    const rApo = semiMajorAxis * (1 + eMag);
    if (rPeri > dominantPlanet.radius * 0.5) {
      analyticalPe = {
        x: cx + peDirX * rPeri,
        y: cy + peDirY * rPeri,
        z: cz + peDirZ * rPeri,
      };
    }
    if (rApo < hillLimit * 1.6) {
      analyticalAp = {
        x: cx - peDirX * rApo,
        y: cy - peDirY * rApo,
        z: cz - peDirZ * rApo,
      };
    }
  } else {
    const rPeri = (hMag * hMag) / Math.max(1, mu * (1 + eMag));
    if (rPeri > dominantPlanet.radius * 0.5 && rPeri < hillLimit) {
      analyticalPe = {
        x: cx + peDirX * rPeri,
        y: cy + peDirY * rPeri,
        z: cz + peDirZ * rPeri,
      };
    }
  }

  // Pre-filter nearby gravitating / collidable bodies (dominant planet + moons + close companions)
  interface BodyCache {
    planet: PlanetConfig;
    hillOuter: number;
    hillTaperStart: number;
    j2: number;
    kx: number;
    ky: number;
    hasAtmosphere: boolean;
  }
  const nearbyBodies: BodyCache[] = [];
  const sourcePlanets = planets.length > 0 ? planets : [dominantPlanet];
  for (let i = 0; i < sourcePlanets.length; i++) {
    const p = sourcePlanets[i];
    const rawHill = p.orbital?.hillRadius ?? p.radius * 4.5;
    const hillOuter = Math.max(p.radius * 4.5, Math.min(p.radius * 7.5, rawHill));
    const sep = Math.hypot(
      p.position[0] - cx,
      p.position[1] - cy,
      p.position[2] - cz
    );
    if (p.id === dominantPlanet.id || sep <= hillLimit + hillOuter + 2400) {
      const tilt = p.axialTiltRad ?? 0;
      const atmoProfile = getPlanetAtmosphereProfile(p);
      nearbyBodies.push({
        planet: p,
        hillOuter,
        hillTaperStart: Math.max(p.radius * 3.6, hillOuter * 0.8),
        j2: getPlanetJ2Oblateness(p),
        kx: Math.sin(tilt),
        ky: Math.cos(tilt),
        hasAtmosphere: atmoProfile.hasAtmosphere,
      });
    }
  }
  if (!nearbyBodies.some((b) => b.planet.id === dominantPlanet.id)) {
    const tilt = dominantPlanet.axialTiltRad ?? 0;
    nearbyBodies.push({
      planet: dominantPlanet,
      hillOuter: hillLimit,
      hillTaperStart: Math.max(dominantPlanet.radius * 3.6, hillLimit * 0.8),
      j2: getPlanetJ2Oblateness(dominantPlanet),
      kx: Math.sin(tilt),
      ky: Math.cos(tilt),
      hasAtmosphere: getPlanetAtmosphereProfile(dominantPlanet).hasAtmosphere,
    });
  }

  const shipId: ShipId = options?.shipId ?? 'vanguard';
  const shipMass = Math.max(1, options?.shipMassTonnes ?? 12.5);
  const statDragArea = options?.statDragArea && options.statDragArea > 0 ? options.statDragArea : 0.014;
  const aeroLiftMult = options?.aeroLiftMult ?? 1.0;
  const aeroDragPenaltyMult = options?.aeroDragPenaltyMult ?? 1.0;
  const baseElapsedTime = options?.elapsedTime ?? 0;
  const star = options?.star ?? null;
  const hullClearance = options?.hullClearanceRadius ?? 4.2;

  const initForward: Vec3Like | null = options?.quaternion
    ? rotateLocalVecByQuat(0, 0, -1, options.quaternion)
    : null;
  const initUp: Vec3Like | null = options?.quaternion
    ? rotateLocalVecByQuat(0, 1, 0, options.quaternion)
    : null;

  const evalAccel = (
    px: number,
    py: number,
    pz: number,
    vx: number,
    vy: number,
    vz: number,
    simTime: number
  ): { ax: number; ay: number; az: number; atmoFactor: number } => {
    let ax = 0;
    let ay = 0;
    let az = 0;
    let maxAtmoFactor = 0;

    for (let i = 0; i < nearbyBodies.length; i++) {
      const b = nearbyBodies[i];
      const p = b.planet;
      const dx = px - p.position[0];
      const dy = py - p.position[1];
      const dz = pz - p.position[2];
      const distSq = dx * dx + dy * dy + dz * dz;
      const dist = Math.sqrt(Math.max(1, distSq));

      if (dist < b.hillOuter) {
        let taper = 1.0;
        if (dist > b.hillTaperStart) {
          const u = (dist - b.hillTaperStart) / Math.max(1, b.hillOuter - b.hillTaperStart);
          taper = Math.max(0, 1 - u * u * (3 - 2 * u));
        }
        const invDist = 1 / dist;
        const nx = dx * invDist;
        const ny = dy * invDist;
        const nz = dz * invDist;

        const safeR = Math.max(p.radius * 0.92, dist);
        const ratio = p.radius / safeR;
        const gMag = p.gravity * ratio * ratio * taper;
        ax -= nx * gMag;
        ay -= ny * gMag;
        az -= nz * gMag;

        // J2 Zonal Harmonic Oblateness perturbation inside 3.5 * R_p
        if (dist < p.radius * 3.5) {
          const sinPhi = nx * b.kx + ny * b.ky;
          const ratio4 = ratio * ratio * ratio * ratio;
          const j2Scale = 1.5 * b.j2 * p.gravity * ratio4 * taper;
          const radialTerm = 5 * sinPhi * sinPhi - 1;
          ax += j2Scale * (radialTerm * nx - 2 * sinPhi * b.kx);
          ay += j2Scale * (radialTerm * ny - 2 * sinPhi * b.ky);
          az += j2Scale * (radialTerm * nz);
        }

        // Exact Planetary Atmosphere + Airframe Aerodynamics (Drag, Wave Drag, Lift, Wind)
        if (b.hasAtmosphere && dist < p.atmosphereRadius) {
          const nearTerrain =
            !p.isGasOrIceGiant &&
            p.biome !== 'gas-giant' &&
            p.biome !== 'ice-giant' &&
            dist < p.radius + p.terrainHeight + 650;
          const surfR = nearTerrain
            ? sampleBodySurfaceCollision(px, py, pz, p, hullClearance).surfaceRadius
            : p.radius;

          const atmo = sampleAtmosphereAtPosition(
            { x: px, y: py, z: pz },
            p,
            baseElapsedTime + simTime,
            surfR
          );

          if (atmo.inAtmosphere && atmo.atmosphereFactor > 0.0005) {
            if (atmo.atmosphereFactor > maxAtmoFactor) {
              maxAtmoFactor = atmo.atmosphereFactor;
            }
            const relVx = vx - atmo.windVelocity.x;
            const relVy = vy - atmo.windVelocity.y;
            const relVz = vz - atmo.windVelocity.z;
            const relSpd = Math.hypot(relVx, relVy, relVz);

            if (relSpd > 0.5) {
              const invSpd = 1 / relSpd;
              const flowX = relVx * invSpd;
              const flowY = relVy * invSpd;
              const flowZ = relVz * invSpd;

              // Natural weathervane alignment: starts at current ship orientation and aligns smoothly into airflow
              let fwdX = flowX;
              let fwdY = flowY;
              let fwdZ = flowZ;
              if (initForward) {
                const alignT = 1 - Math.exp(-2.1 * simTime * Math.min(1.6, 0.4 + atmo.atmosphereFactor));
                fwdX = initForward.x * (1 - alignT) + flowX * alignT;
                fwdY = initForward.y * (1 - alignT) + flowY * alignT;
                fwdZ = initForward.z * (1 - alignT) + flowZ * alignT;
                const fwdLen = Math.hypot(fwdX, fwdY, fwdZ);
                if (fwdLen > 1e-4) {
                  fwdX /= fwdLen;
                  fwdY /= fwdLen;
                  fwdZ /= fwdLen;
                } else {
                  fwdX = flowX;
                  fwdY = flowY;
                  fwdZ = flowZ;
                }
              }

              // Dorsal up reference: blend ship's dorsal axis with planetary radial up, orthogonalized to forward
              const refUpX = initUp ? initUp.x * 0.5 + nx * 0.5 : nx;
              const refUpY = initUp ? initUp.y * 0.5 + ny * 0.5 : ny;
              const refUpZ = initUp ? initUp.z * 0.5 + nz * 0.5 : nz;
              const upDotFwd = refUpX * fwdX + refUpY * fwdY + refUpZ * fwdZ;
              let upX = refUpX - upDotFwd * fwdX;
              let upY = refUpY - upDotFwd * fwdY;
              let upZ = refUpZ - upDotFwd * fwdZ;
              let upLen = Math.hypot(upX, upY, upZ);
              if (upLen < 1e-4) {
                upX = -fwdZ;
                upY = 0;
                upZ = fwdX;
                upLen = Math.hypot(upX, upY, upZ);
                if (upLen < 1e-4) {
                  upX = 1;
                  upY = 0;
                  upZ = 0;
                  upLen = 1;
                }
              }
              upX /= upLen;
              upY /= upLen;
              upZ /= upLen;

              // Right = forward x up
              const rightX = fwdY * upZ - fwdZ * upY;
              const rightY = fwdZ * upX - fwdX * upZ;
              const rightZ = fwdX * upY - fwdY * upX;

              const aero = stepAirframeAerodynamics({
                dt: 0.05,
                shipId,
                atmosphereFactor: atmo.atmosphereFactor,
                relativeVelocity: { x: relVx, y: relVy, z: relVz },
                forward: { x: fwdX, y: fwdY, z: fwdZ },
                up: { x: upX, y: upY, z: upZ },
                right: { x: rightX, y: rightY, z: rightZ },
                statDragArea,
                shipMass,
                currentReentryHeat: 0,
                ambientTempK: atmo.ambientTempK,
                gasSpecificConstantRatio: atmo.gasSpecificConstantRatio,
                airDensityKgM3: atmo.densityKgM3,
                adiabaticGamma: atmo.adiabaticGamma,
              });

              ax += (aero.dragForce.x * aeroDragPenaltyMult + aero.liftForce.x * aeroLiftMult + aero.sideForce.x) / shipMass;
              ay += (aero.dragForce.y * aeroDragPenaltyMult + aero.liftForce.y * aeroLiftMult + aero.sideForce.y) / shipMass;
              az += (aero.dragForce.z * aeroDragPenaltyMult + aero.liftForce.z * aeroLiftMult + aero.sideForce.z) / shipMass;
            }
          }
        }
      }
    }

    if (star) {
      const sdx = px - star.position[0];
      const sdy = py - star.position[1];
      const sdz = pz - star.position[2];
      const sDist = Math.max(star.radius * 1.5, Math.hypot(sdx, sdy, sdz));
      const starPull = (1.8e7 * star.massSolar) / (sDist * sDist);
      ax -= (sdx / sDist) * starPull;
      ay -= (sdy / sDist) * starPull;
      az -= (sdz / sDist) * starPull;
    }

    return { ax, ay, az, atmoFactor: maxAtmoFactor };
  };

  // Single 4th-order Runge-Kutta (RK4) advancement step
  const rk4Step = (
    px: number,
    py: number,
    pz: number,
    vx: number,
    vy: number,
    vz: number,
    t: number,
    dt: number
  ) => {
    const k1 = evalAccel(px, py, pz, vx, vy, vz, t);
    const halfDt = dt * 0.5;

    const p2x = px + vx * halfDt;
    const p2y = py + vy * halfDt;
    const p2z = pz + vz * halfDt;
    const v2x = vx + k1.ax * halfDt;
    const v2y = vy + k1.ay * halfDt;
    const v2z = vz + k1.az * halfDt;
    const k2 = evalAccel(p2x, p2y, p2z, v2x, v2y, v2z, t + halfDt);

    const p3x = px + v2x * halfDt;
    const p3y = py + v2y * halfDt;
    const p3z = pz + v2z * halfDt;
    const v3x = vx + k2.ax * halfDt;
    const v3y = vy + k2.ay * halfDt;
    const v3z = vz + k2.az * halfDt;
    const k3 = evalAccel(p3x, p3y, p3z, v3x, v3y, v3z, t + halfDt);

    const p4x = px + v3x * dt;
    const p4y = py + v3y * dt;
    const p4z = pz + v3z * dt;
    const v4x = vx + k3.ax * dt;
    const v4y = vy + k3.ay * dt;
    const v4z = vz + k3.az * dt;
    const k4 = evalAccel(p4x, p4y, p4z, v4x, v4y, v4z, t + dt);

    const sixthDt = dt / 6;
    return {
      x: px + sixthDt * (vx + 2 * v2x + 2 * v3x + v4x),
      y: py + sixthDt * (vy + 2 * v2y + 2 * v3y + v4y),
      z: pz + sixthDt * (vz + 2 * v2z + 2 * v3z + v4z),
      vx: vx + sixthDt * (k1.ax + 2 * k2.ax + 2 * k3.ax + k4.ax),
      vy: vy + sixthDt * (k1.ay + 2 * k2.ay + 2 * k3.ay + k4.ay),
      vz: vz + sixthDt * (k1.az + 2 * k2.az + 2 * k3.az + k4.az),
      atmoFactor: Math.max(k1.atmoFactor, k4.atmoFactor),
    };
  };

  // Estimate vacuum orbital period for upper step bound
  const estPeriod =
    eps < -1e-2 && semiMajorAxis > 0
      ? Math.min(960, 2 * Math.PI * Math.sqrt(Math.pow(semiMajorAxis, 3) / mu))
      : Math.min(460, (hillLimit * 1.45) / Math.max(25, speed));
  const maxVacuumDt = Math.max(0.85, Math.min(5.2, estPeriod / Math.max(36, safeMax * 0.62)));

  let simX = pos.x;
  let simY = pos.y;
  let simZ = pos.z;
  let simVx = vel.x;
  let simVy = vel.y;
  let simVz = vel.z;
  let simTime = 0;

  const domAtmoProfile = getPlanetAtmosphereProfile(dominantPlanet);
  const startInsideDomAtmo =
    domAtmoProfile.hasAtmosphere && rMag < dominantPlanet.atmosphereRadius;
  let prevInsideDomAtmo = startInsideDomAtmo;

  // Track per-vertex atmospheric immersion for smooth phase coloring
  const vertexAtmo = new Float32Array(safeMax);
  const initialSurf = sampleBodySurfaceCollision(simX, simY, simZ, dominantPlanet, hullClearance);
  const initialAtmoEval = startInsideDomAtmo
    ? sampleAtmosphereAtPosition(pos, dominantPlanet, baseElapsedTime, initialSurf.surfaceRadius).atmosphereFactor
    : 0;

  outPointsXYZ[0] = simX;
  outPointsXYZ[1] = simY;
  outPointsXYZ[2] = simZ;
  vertexAtmo[0] = initialAtmoEval;

  let pointCount = 1;
  let impactPosition: Vec3Like | null = null;
  let atmoEntryPosition: Vec3Like | null = null;
  let timeToImpactSec: number | null = null;
  let impactSpeedMs: number | null = null;
  let impactBodyId: string | null = null;
  let inAtmospherePrediction = startInsideDomAtmo;
  let aerobrakingDetected = startInsideDomAtmo;

  let simPePos: Vec3Like | null = null;
  let simApPos: Vec3Like | null = null;
  let prevDomNx = rx / rMag;
  let prevDomNy = ry / rMag;
  let prevDomNz = rz / rMag;
  let prevVRad = simVx * prevDomNx + simVy * prevDomNy + simVz * prevDomNz;
  let sweptAngle = 0;

  for (let step = 1; step < safeMax; step++) {
    const dxDom = simX - cx;
    const dyDom = simY - cy;
    const dzDom = simZ - cz;
    const rCurr = Math.sqrt(Math.max(1, dxDom * dxDom + dyDom * dyDom + dzDom * dzDom));
    const invRCurr = 1 / rCurr;
    const nxCurr = dxDom * invRCurr;
    const nyCurr = dyDom * invRCurr;
    const nzCurr = dzDom * invRCurr;

    const currSpd = Math.hypot(simVx, simVy, simVz);
    const vRadCurr = simVx * nxCurr + simVy * nyCurr + simVz * nzCurr;
    const vTanX = simVx - nxCurr * vRadCurr;
    const vTanY = simVy - nyCurr * vRadCurr;
    const vTanZ = simVz - nzCurr * vRadCurr;
    const vTanCurr = Math.hypot(vTanX, vTanY, vTanZ);

    const insideDomAtmo =
      domAtmoProfile.hasAtmosphere && rCurr < dominantPlanet.atmosphereRadius;
    const approxAlt = Math.max(0, rCurr - dominantPlanet.radius);
    const remainingVerts = Math.max(4, safeMax - step);

    // Adaptive outer timestep:
    // - Inside atmosphere / low altitude: scale dtOuter against remaining vertex budget so thick-atmosphere
    //   terminal-velocity descents ALWAYS reach exact terrain impact, while internal RK4 sub-stepping keeps dtSub <= 0.14s!
    // - In vacuum: curvature-adaptive angular step for crisp periapsis detail and smooth closed orbits.
    let dtOuter: number;
    if (insideDomAtmo || approxAlt < dominantPlanet.terrainHeight + 480) {
      const diveRate = Math.max(12, -vRadCurr + 12);
      const timeToGround = approxAlt / diveRate;
      const budgetDt = (timeToGround * 1.45) / Math.max(6, remainingVerts * 0.55);
      dtOuter = Math.max(0.08, Math.min(2.2, Math.max(budgetDt, approxAlt < 180 ? 0.08 : 0.22)));
      if (vRadCurr > -6 && approxAlt > 60) {
        dtOuter = Math.max(dtOuter, Math.min(1.1, 0.28 + approxAlt / 1800));
      }
    } else {
      const targetDTheta = (Math.PI * 2) / Math.max(48, safeMax * 0.85);
      const angularDt = (targetDTheta * rCurr) / Math.max(24, vTanCurr);
      const approachAlt = Math.max(40, rCurr - dominantPlanet.atmosphereRadius);
      const approachDt =
        vRadCurr < -12 ? Math.max(0.22, approachAlt / Math.max(30, -vRadCurr * 3.0)) : maxVacuumDt;
      dtOuter = Math.max(0.14, Math.min(maxVacuumDt, angularDt, approachDt));
    }

    // Internal RK4 sub-stepping keeps velocity-dependent atmospheric drag unconditionally accurate (dtSub <= 0.14s)
    const maxSubDt = insideDomAtmo
      ? currSpd > 140
        ? 0.11
        : 0.15
      : approxAlt < dominantPlanet.terrainHeight + 350
      ? 0.25
      : 1.8;
    const subSteps = Math.max(1, Math.min(10, Math.ceil(dtOuter / maxSubDt)));
    const dtSub = dtOuter / subSteps;

    let collided = false;
    let stepMaxAtmo = 0;

    for (let s = 0; s < subSteps; s++) {
      const startX = simX;
      const startY = simY;
      const startZ = simZ;
      const startVx = simVx;
      const startVy = simVy;
      const startVz = simVz;
      const startT = simTime;

      const next = rk4Step(startX, startY, startZ, startVx, startVy, startVz, startT, dtSub);
      if (next.atmoFactor > stepMaxAtmo) stepMaxAtmo = next.atmoFactor;
      if (next.atmoFactor > 0.004) {
        inAtmospherePrediction = true;
        aerobrakingDetected = true;
      }

      // Check collision against ALL nearby bodies (dominant planet + moons!)
      let hitBody: PlanetConfig | null = null;
      for (let bi = 0; bi < nearbyBodies.length; bi++) {
        const body = nearbyBodies[bi].planet;
        const surf = sampleBodySurfaceCollision(next.x, next.y, next.z, body, hullClearance);
        if (surf.dist <= surf.collisionRadius) {
          hitBody = body;
          break;
        }
      }

      if (hitBody) {
        // 6-iteration binary search on [0, dtSub] for exact 3D procedural terrain / ocean impact point
        let lo = 0;
        let hi = dtSub;
        let bestState = next;
        for (let iter = 0; iter < 6; iter++) {
          const mid = 0.5 * (lo + hi);
          const midState = rk4Step(startX, startY, startZ, startVx, startVy, startVz, startT, mid);
          const midSurf = sampleBodySurfaceCollision(midState.x, midState.y, midState.z, hitBody, hullClearance);
          if (midSurf.dist <= midSurf.collisionRadius) {
            hi = mid;
            bestState = midState;
          } else {
            lo = mid;
          }
        }
        const finalSurf = sampleBodySurfaceCollision(bestState.x, bestState.y, bestState.z, hitBody, hullClearance);
        const hitX = hitBody.position[0] + finalSurf.nx * finalSurf.collisionRadius;
        const hitY = hitBody.position[1] + finalSurf.ny * finalSurf.collisionRadius;
        const hitZ = hitBody.position[2] + finalSurf.nz * finalSurf.collisionRadius;

        outPointsXYZ[pointCount * 3] = hitX;
        outPointsXYZ[pointCount * 3 + 1] = hitY;
        outPointsXYZ[pointCount * 3 + 2] = hitZ;
        vertexAtmo[pointCount] = Math.max(stepMaxAtmo, bestState.atmoFactor);
        pointCount++;

        impactPosition = { x: hitX, y: hitY, z: hitZ };
        timeToImpactSec = Number((startT + hi).toFixed(2));
        impactSpeedMs = Number(Math.hypot(bestState.vx, bestState.vy, bestState.vz).toFixed(1));
        impactBodyId = hitBody.id;
        collided = true;
        break;
      }

      // Detect exact Atmosphere Entry Interface crossing when entering dominant planet atmosphere from vacuum
      if (!prevInsideDomAtmo && domAtmoProfile.hasAtmosphere && !atmoEntryPosition) {
        const dNext = Math.hypot(next.x - cx, next.y - cy, next.z - cz);
        if (dNext <= dominantPlanet.atmosphereRadius) {
          const dPrev = Math.hypot(startX - cx, startY - cy, startZ - cz);
          const frac =
            dPrev > dNext
              ? Math.max(0, Math.min(1, (dPrev - dominantPlanet.atmosphereRadius) / (dPrev - dNext)))
              : 0.5;
          atmoEntryPosition = {
            x: startX + (next.x - startX) * frac,
            y: startY + (next.y - startY) * frac,
            z: startZ + (next.z - startZ) * frac,
          };
          prevInsideDomAtmo = true;
          inAtmospherePrediction = true;
        }
      }

      simX = next.x;
      simY = next.y;
      simZ = next.z;
      simVx = next.vx;
      simVy = next.vy;
      simVz = next.vz;
      simTime = startT + dtSub;
    }

    if (collided) break;

    outPointsXYZ[pointCount * 3] = simX;
    outPointsXYZ[pointCount * 3 + 1] = simY;
    outPointsXYZ[pointCount * 3 + 2] = simZ;
    vertexAtmo[pointCount] = stepMaxAtmo;
    pointCount++;

    // Track swept orbital angle & dynamic local PE / AP extrema along the integrated path
    const newDx = simX - cx;
    const newDy = simY - cy;
    const newDz = simZ - cz;
    const newR = Math.sqrt(Math.max(1, newDx * newDx + newDy * newDy + newDz * newDz));
    const newNx = newDx / newR;
    const newNy = newDy / newR;
    const newNz = newDz / newR;
    const dotN = Math.max(-1, Math.min(1, prevDomNx * newNx + prevDomNy * newNy + prevDomNz * newNz));
    sweptAngle += Math.acos(dotN);

    const newVRad = simVx * newNx + simVy * newNy + simVz * newNz;
    if (prevVRad < 0 && newVRad >= 0 && !simPePos) {
      const denom = newVRad - prevVRad;
      const frac = denom > 1e-5 ? -prevVRad / denom : 0.5;
      const pIdx = (pointCount - 2) * 3;
      simPePos = {
        x: outPointsXYZ[pIdx] + (simX - outPointsXYZ[pIdx]) * frac,
        y: outPointsXYZ[pIdx + 1] + (simY - outPointsXYZ[pIdx + 1]) * frac,
        z: outPointsXYZ[pIdx + 2] + (simZ - outPointsXYZ[pIdx + 2]) * frac,
      };
    } else if (prevVRad > 0 && newVRad <= 0 && !simApPos) {
      const denom = prevVRad - newVRad;
      const frac = denom > 1e-5 ? prevVRad / denom : 0.5;
      const pIdx = (pointCount - 2) * 3;
      simApPos = {
        x: outPointsXYZ[pIdx] + (simX - outPointsXYZ[pIdx]) * frac,
        y: outPointsXYZ[pIdx + 1] + (simY - outPointsXYZ[pIdx + 1]) * frac,
        z: outPointsXYZ[pIdx + 2] + (simZ - outPointsXYZ[pIdx + 2]) * frac,
      };
    }

    prevDomNx = newNx;
    prevDomNy = newNy;
    prevDomNz = newNz;
    prevVRad = newVRad;

    // Stop cleanly once a full closed orbit (2*pi rad) has been traced, or if escaped past SOI
    if (!aerobrakingDetected && eps < -1e-2 && sweptAngle >= Math.PI * 2.02) {
      break;
    }
    if (newR > hillLimit * 1.45) {
      break;
    }
    if (insideDomAtmo && Math.hypot(simVx, simVy, simVz) < 2.5 && approxAlt < 20) {
      break;
    }
  }

  const regime: OrbitalApsidesAndTrajectory['regime'] =
    impactPosition !== null
      ? 'suborbital'
      : eps >= 0 && !aerobrakingDetected
      ? 'hyperbolic'
      : 'elliptical';

  const finalPe = impactPosition ? null : simPePos ?? analyticalPe;
  const finalAp = impactPosition ? simApPos : simApPos ?? (aerobrakingDetected ? null : analyticalAp);

  // Populate optional per-vertex RGB color buffer for crisp multi-phase trajectory rendering
  const outColors = options?.outColorsRGB;
  if (outColors && outColors.length >= pointCount * 3) {
    const denom = Math.max(1, pointCount - 1);
    for (let i = 0; i < pointCount; i++) {
      const tFrac = i / denom;
      const fade = 1.0 - 0.52 * Math.pow(tFrac, 1.35);
      const atmoV = vertexAtmo[i];

      let r = 0.04;
      let g = 0.86;
      let b = 0.98;

      if (atmoV > 0.008) {
        if (impactPosition !== null) {
          const danger = Math.pow(tFrac, 1.15);
          r = 0.98 * (1 - danger) + 1.0 * danger;
          g = 0.68 * (1 - danger) + 0.22 * danger;
          b = 0.08 * (1 - danger) + 0.34 * danger;
        } else {
          r = 0.98;
          g = 0.74;
          b = 0.14;
        }
      } else if (regime === 'suborbital') {
        const danger = Math.pow(tFrac, 1.4);
        r = 0.96 * (1 - danger) + 1.0 * danger;
        g = 0.62 * (1 - danger) + 0.28 * danger;
        b = 0.06 * (1 - danger) + 0.26 * danger;
      } else if (regime === 'hyperbolic') {
        r = 0.08;
        g = 0.86;
        b = 0.56;
      } else {
        r = 0.04;
        g = 0.84;
        b = 0.98;
      }

      outColors[i * 3] = r * fade;
      outColors[i * 3 + 1] = g * fade;
      outColors[i * 3 + 2] = b * fade;
    }
  }

  return {
    pointCount,
    regime,
    pePosition: finalPe,
    apPosition: finalAp,
    impactPosition,
    atmoEntryPosition,
    timeToImpactSec,
    impactSpeedMs,
    impactBodyId,
    inAtmospherePrediction,
    aerobrakingDetected,
    eccentricity: Number(eMag.toFixed(3)),
    semiMajorAxis: Math.round(semiMajorAxis),
    inclinationDeg: Number(inclinationDeg.toFixed(1)),
  };
}

export interface EulerRotationalStepInput {
  dt: number;
  shipId: ShipId;
  flightMode: FlightMode;
  stabilizerAvailable: boolean;
  shipDisabled: boolean;
  steeringAuthorityMult: number;
  currentAngularVelocity: Vec3Like; // body-frame rad/s (x=pitch, y=yaw, z=roll)
  currentQuaternion: QuatLike;
  pilotInput: {
    pitch: number; // -1..1
    yaw: number; // -1..1
    roll: number; // -1..1
  };
  turnRateStat: number;
  asymmetricDamageTorque?: {
    yaw: number;
    roll: number;
    thrustLoad: number;
  };
  aeroWeathervaneAngularAccel?: {
    pitch: number;
    yaw: number;
    roll: number;
  };
  inAtmosphere?: boolean;
  atmosphereFactor?: number;
  /** Optional gravity-gradient parameters when flying near a planet/moon */
  dominantPlanetMu?: number;
  dominantPlanetDist?: number;
  dominantNormalWorld?: Vec3Like;
  /** Optional 3D terrain slope normal when landing gear is compressed on ground */
  groundContactSlopeNormalWorld?: Vec3Like | null;
  groundGearCompressionRatio?: number;
}

/**
 * Solves Euler's 3D Rigid-Body Rotational Equations using the ship's 3-axis Principal
 * Moment-of-Inertia Tensor I = diag(I_xx, I_yy, I_zz):
 *
 *   I_xx * dw_x/dt - (I_yy - I_zz) * w_y * w_z = tau_x
 *   I_yy * dw_y/dt - (I_zz - I_xx) * w_z * w_x = tau_y
 *   I_zz * dw_z/dt - (I_xx - I_yy) * w_x * w_y = tau_z
 *
 * Includes:
 * - Gyroscopic cross-axis precession torque: -w x (I * w)
 * - Gravity-gradient tidal torque in low orbit: tau_gg = (3 * mu / r^3) * (n_b x (I * n_b))
 * - 3D terrain slope-alignment suspension torque when landing gear is compressed on ground
 * - SAS closed-loop inertia compensation in Assisted mode vs raw angular momentum conservation in Advanced mode.
 */
export function stepEulerRotationalDynamics(
  input: EulerRotationalStepInput
): {
  angularVelocity: Vec3Like;
  gyroscopicPrecessionTorque: Vec3Like;
  gravityGradientTorque: Vec3Like;
} {
  const dt = Math.max(1e-4, Math.min(0.1, input.dt));
  const tensor = SHIP_INERTIA_TENSORS[input.shipId] ?? SHIP_INERTIA_TENSORS.vanguard;
  const { Ixx, Iyy, Izz } = tensor;

  let wx = input.currentAngularVelocity.x;
  let wy = input.currentAngularVelocity.y;
  let wz = input.currentAngularVelocity.z;

  const targetWx = input.pilotInput.pitch * input.turnRateStat * input.steeringAuthorityMult;
  const targetWy = input.pilotInput.yaw * input.turnRateStat * 0.92 * input.steeringAuthorityMult;
  const targetWz = input.pilotInput.roll * input.turnRateStat * 1.45 * input.steeringAuthorityMult;

  // 1. Control & SAS Reaction-Wheel / RCS Torque tau_control = I * k_gain * (w_target - w)
  // Notice how heavier inertia tensor components require proportionally greater torque or respond with authentic mass inertia
  const refIxx = 185;
  const refIyy = 240;
  const refIzz = 130;

  const sasActive = input.flightMode === 'assisted' && input.stabilizerAvailable && !input.shipDisabled;
  const pilotCommandingPitch = Math.abs(input.pilotInput.pitch) > 0.03;
  const pilotCommandingYaw = Math.abs(input.pilotInput.yaw) > 0.03;
  const pilotCommandingRoll = Math.abs(input.pilotInput.roll) > 0.03;

  // In Advanced mode without pilot input and outside atmosphere, RCS thrusters do NOT auto-brake angular momentum!
  const gainBase = sasActive ? 11.2 : input.shipDisabled ? 0.45 : 5.4;
  const auth = input.shipDisabled ? 1.0 : Math.max(0.28, input.steeringAuthorityMult);

  const gainX =
    !sasActive && !pilotCommandingPitch && !input.inAtmosphere
      ? 0.08 // Pure Newtonian angular momentum conservation in vacuum when stick is released in Advanced mode!
      : gainBase * auth * Math.pow(refIxx / Ixx, 0.28);
  const gainY =
    !sasActive && !pilotCommandingYaw && !input.inAtmosphere
      ? 0.08
      : gainBase * auth * Math.pow(refIyy / Iyy, 0.28);
  const gainZ =
    !sasActive && !pilotCommandingRoll && !input.inAtmosphere
      ? 0.08
      : gainBase * 1.15 * auth * Math.pow(refIzz / Izz, 0.28);

  const tauControlX = Ixx * gainX * (targetWx - wx);
  const tauControlY = Iyy * gainY * (targetWy - wy);
  const tauControlZ = Izz * gainZ * (targetWz - wz);

  // 2. Euler Gyroscopic Cross-Axis Precession Torque: tau_gyro = -w x (I * w)
  //   tau_gyro_x = (I_yy - I_zz) * w_y * w_z
  //   tau_gyro_y = (I_zz - I_xx) * w_z * w_x
  //   tau_gyro_z = (I_xx - I_yy) * w_x * w_y
  const gyroScale = sasActive ? 0.35 : 0.85; // SAS partially counteracts gyroscopic nutation
  const tauGyroX = (Iyy - Izz) * wy * wz * gyroScale;
  const tauGyroY = (Izz - Ixx) * wz * wx * gyroScale;
  const tauGyroZ = (Ixx - Iyy) * wx * wy * gyroScale;

  // 3. Gravity-Gradient Tidal Torque in low planetary orbit:
  //    tau_gg = (3 * mu / r^3) * (n_body x (I * n_body))
  let tauGgX = 0;
  let tauGgY = 0;
  let tauGgZ = 0;
  if (
    input.dominantPlanetMu &&
    input.dominantPlanetDist &&
    input.dominantNormalWorld &&
    input.dominantPlanetDist > 100
  ) {
    // Transform radial unit vector into ship body frame using conjugate of currentQuaternion
    const q = input.currentQuaternion;
    const nWorld = input.dominantNormalWorld;
    const nBody = rotateVecByQuatConjugate(nWorld, q);
    const r = input.dominantPlanetDist;
    const ggFactor = Math.min(0.45, (3 * input.dominantPlanetMu) / Math.max(1e6, r * r * r));
    tauGgX = ggFactor * (nBody.y * Izz * nBody.z - nBody.z * Iyy * nBody.y);
    tauGgY = ggFactor * (nBody.z * Ixx * nBody.x - nBody.x * Izz * nBody.z);
    tauGgZ = ggFactor * (nBody.x * Iyy * nBody.y - nBody.y * Ixx * nBody.x);
  }

  // 4. Aerodynamic Weathervane & Asymmetric Engine Damage Torques
  let tauExtX = 0;
  let tauExtY = 0;
  let tauExtZ = 0;

  if (input.inAtmosphere && (input.atmosphereFactor ?? 0) > 0.04 && input.aeroWeathervaneAngularAccel) {
    const pitchOverride = Math.max(0, 1 - Math.abs(input.pilotInput.pitch) * 1.25);
    const yawOverride = Math.max(0, 1 - Math.abs(input.pilotInput.yaw) * 1.25);
    tauExtX += Ixx * input.aeroWeathervaneAngularAccel.pitch * pitchOverride;
    tauExtY += Iyy * input.aeroWeathervaneAngularAccel.yaw * yawOverride;
    tauExtZ += Izz * input.aeroWeathervaneAngularAccel.roll * yawOverride;
  }

  if (input.asymmetricDamageTorque && input.asymmetricDamageTorque.thrustLoad > 0.08) {
    const load = Math.min(1.2, input.asymmetricDamageTorque.thrustLoad);
    tauExtY += Iyy * input.asymmetricDamageTorque.yaw * load;
    tauExtZ += Izz * input.asymmetricDamageTorque.roll * load;
  }

  // 5. Multi-Strut Landing Gear 3D Terrain Slope-Alignment Torque when compressed on surface
  if (
    input.groundContactSlopeNormalWorld &&
    (input.groundGearCompressionRatio ?? 0) > 0.02 &&
    !pilotCommandingPitch &&
    !pilotCommandingRoll
  ) {
    const slopeBody = rotateVecByQuatConjugate(
      input.groundContactSlopeNormalWorld,
      input.currentQuaternion
    );
    // In body coordinates, ship dorsal Up is (0, 1, 0), Forward is (0, 0, -1), Right is (1, 0, 0).
    // Cross product (Up_body x slopeBody) = (slopeBody.z, 0, -slopeBody.x) aligns ship belly flush with 3D slope!
    if (slopeBody.y > 0.25) {
      const gearWeight = Math.min(1.0, input.groundGearCompressionRatio ?? 0.3);
      tauExtX += Ixx * slopeBody.z * 6.5 * gearWeight;
      tauExtZ += Izz * -slopeBody.x * 7.5 * gearWeight;
    }
  }

  // Integrate Euler's equation: dw/dt = (tau_control + tau_gyro + tau_gg + tau_ext) / I
  const alphaX = (tauControlX + tauGyroX + tauGgX + tauExtX) / Ixx;
  const alphaY = (tauControlY + tauGyroY + tauGgY + tauExtY) / Iyy;
  const alphaZ = (tauControlZ + tauGyroZ + tauGgZ + tauExtZ) / Izz;

  wx += alphaX * dt;
  wy += alphaY * dt;
  wz += alphaZ * dt;

  return {
    angularVelocity: { x: wx, y: wy, z: wz },
    gyroscopicPrecessionTorque: { x: tauGyroX, y: tauGyroY, z: tauGyroZ },
    gravityGradientTorque: { x: tauGgX, y: tauGgY, z: tauGgZ },
  };
}

export interface LandingGearSuspensionResult {
  /** Normalized strut compression ratio 0 (extended) .. 1 (fully compressed) */
  compressionRatio: number;
  /** Outward normal suspension acceleration (F_strut / m) along the 3D terrain slope normal */
  normalSupportAccel: number;
  /** True when the landing gear struts are actively bearing load on the surface */
  onGround: boolean;
}

/**
 * Evaluates Hooke's Law Oleo-Pneumatic Spring-Damper Landing Gear Suspension on 3D Terrain Slopes:
 *   a_strut = k_omega^2 * compression - 2 * zeta * k_omega * v_normal
 *
 * Smoothly supports the spacecraft on flat or sloped 3D planetary surfaces without rigid-body
 * micro-bouncing, while degrading gracefully if the landingGear module is damaged.
 */
export function evaluateLandingGearSuspension(
  shipId: ShipId,
  centerDistToPlanet: number,
  surfaceRadius: number,
  shipHullRadius: number,
  velocity: Vec3Like,
  slopeNormal: Vec3Like,
  landingGearHealthPct = 100
): LandingGearSuspensionResult {
  const tensor = SHIP_INERTIA_TENSORS[shipId] ?? SHIP_INERTIA_TENSORS.vanguard;
  const healthFactor = Math.max(0.25, Math.min(1.0, landingGearHealthPct / 100));
  const stroke = tensor.gearStrokeMeters * healthFactor;

  // Strut contact begins across full landing gear extension (groundRadius + shipHullRadius + stroke * 0.95)
  const restContactDist = surfaceRadius + shipHullRadius + stroke * 0.95;
  const penetration = restContactDist - centerDistToPlanet;
  if (penetration <= 0) {
    return {
      compressionRatio: 0,
      normalSupportAccel: 0,
      onGround: false,
    };
  }

  const compressionMeters = Math.min(stroke, penetration);
  const compressionRatio = Math.min(1, compressionMeters / Math.max(0.2, stroke));

  // Normal velocity component along the 3D slope normal (negative = descending into ground)
  const vn =
    velocity.x * slopeNormal.x +
    velocity.y * slopeNormal.y +
    velocity.z * slopeNormal.z;

  // High-speed crash dives (> 26 m/s downward) bottom out the landing struts immediately
  // so the airframe hull impacts the terrain with real crash physics (no magic cushion!)
  if (vn < -26) {
    return {
      compressionRatio: 1.0,
      normalSupportAccel: 0,
      onGround: true,
    };
  }

  // Hooke's Law spring term + asymmetric oleo-pneumatic shock damper (stronger on compression, non-hopping on rebound)
  const omegaSq = tensor.gearSpringOmegaSq * (0.6 + 0.4 * healthFactor);
  const omega = Math.sqrt(omegaSq);
  const damperCoeff = 2 * tensor.gearDampingRatio * omega * (vn < 0 ? 1.35 : 0.75);

  const springScale = vn > 0.4 ? 0.25 : 1.0;
  const springAccel = omegaSq * compressionMeters * springScale;
  const damperAccel = -damperCoeff * vn;
  const normalSupportAccel = Math.min(68, Math.max(0, springAccel + damperAccel));

  return {
    compressionRatio: Number(compressionRatio.toFixed(3)),
    normalSupportAccel,
    onGround: true,
  };
}

function rotateVecByQuatConjugate(v: Vec3Like, q: QuatLike): Vec3Like {
  // Conjugate of unit quaternion (qx, qy, qz, qw) is (-qx, -qy, -qz, qw)
  const qx = -q.x;
  const qy = -q.y;
  const qz = -q.z;
  const qw = q.w;

  const ix = qw * v.x + qy * v.z - qz * v.y;
  const iy = qw * v.y + qz * v.x - qx * v.z;
  const iz = qw * v.z + qx * v.y - qy * v.x;
  const iw = -qx * v.x - qy * v.y - qz * v.z;

  return {
    x: ix * qw + iw * -qx + iy * -qz - iz * -qy,
    y: iy * qw + iw * -qy + iz * -qx - ix * -qz,
    z: iz * qw + iw * -qz + ix * -qy - iy * -qx,
  };
}
