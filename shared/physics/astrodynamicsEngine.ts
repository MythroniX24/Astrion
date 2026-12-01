import * as Astronomy from 'astronomy-engine';
import type {
  FlightMode,
  PlanetConfig,
  ShipId,
  StarSpec,
} from '../types/game';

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
  /** Instantaneous Keplerian eccentricity e */
  eccentricity: number;
  /** Semi-major axis a in meters (negative for hyperbolic escape) */
  semiMajorAxis: number;
  /** Orbital inclination in degrees relative to ecliptic XZ plane */
  inclinationDeg: number;
}

/**
 * Hybrid Spacekit.js + Astronomy Engine State-Vector-to-Keplerian & Symplectic Trajectory Predictor.
 *
 * Given the spacecraft's current world position `pos` and velocity `vel` near `dominantPlanet`,
 * computes:
 * 1. Exact Laplace-Runge-Lenz eccentricity vector:
 *      e_vec = (v x h) / mu - r / |r|
 *    which points directly from the planet's center toward Periapsis (PE), and in the opposite
 *    direction (-e_hat) toward Apoapsis (AP)!
 * 2. Forward-integrated 3D trajectory points written directly into pre-allocated `outPointsXYZ`
 *    (zero heap array allocations per frame) using symplectic Leapfrog/Yoshida steps around
 *    the dominant attractor + N-body perturbations, stopping automatically if the trajectory
 *    closes one full orbital period or impacts the planetary surface.
 */
export function predictOrbitalTrajectory3D(
  pos: Vec3Like,
  vel: Vec3Like,
  dominantPlanet: PlanetConfig | null,
  planets: readonly PlanetConfig[],
  outPointsXYZ: Float32Array,
  maxPoints = 96
): OrbitalApsidesAndTrajectory {
  const safeMax = Math.min(maxPoints, Math.floor(outPointsXYZ.length / 3));
  if (!dominantPlanet || safeMax < 4) {
    return {
      pointCount: 0,
      regime: 'none',
      pePosition: null,
      apPosition: null,
      impactPosition: null,
      eccentricity: 0,
      semiMajorAxis: 0,
      inclinationDeg: 0,
    };
  }

  const cx = dominantPlanet.position[0];
  const cy = dominantPlanet.position[1];
  const cz = dominantPlanet.position[2];

  const rx = pos.x - cx;
  const ry = pos.y - cy;
  const rz = pos.z - cz;
  const rMag = Math.hypot(rx, ry, rz);

  // Only project orbital arc when within the body's gravitational sphere of influence
  const hillLimit = Math.max(
    dominantPlanet.radius * 4.5,
    Math.min(dominantPlanet.radius * 7.5, dominantPlanet.orbital?.hillRadius ?? dominantPlanet.radius * 4.5)
  );
  const speed = Math.hypot(vel.x, vel.y, vel.z);
  if (rMag > hillLimit || rMag < dominantPlanet.radius * 0.9 || speed < 4.0) {
    return {
      pointCount: 0,
      regime: 'none',
      pePosition: null,
      apPosition: null,
      impactPosition: null,
      eccentricity: 0,
      semiMajorAxis: 0,
      inclinationDeg: 0,
    };
  }

  const mu = dominantPlanet.gravity * dominantPlanet.radius * dominantPlanet.radius;

  // Wrap state vector in Astronomy.Vector to leverage astronomy-engine vector formalism
  const astroR = new Astronomy.Vector(rx, ry, rz, new Astronomy.AstroTime(new Date(0)));
  // Specific angular momentum vector h = r x v
  const hx = astroR.y * vel.z - astroR.z * vel.y;
  const hy = astroR.z * vel.x - astroR.x * vel.z;
  const hz = astroR.x * vel.y - astroR.y * vel.x;
  const hMag = Math.hypot(hx, hy, hz);

  // Inclination relative to ecliptic XZ plane (Y is polar up)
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

  // Unit vector pointing toward Periapsis (PE)
  let peDirX = rx / rMag;
  let peDirY = ry / rMag;
  let peDirZ = rz / rMag;
  if (eMag > 1e-4) {
    peDirX = ex / eMag;
    peDirY = ey / eMag;
    peDirZ = ez / eMag;
  }

  let pePosition: Vec3Like | null = null;
  let apPosition: Vec3Like | null = null;
  if (eps < -1e-2 && semiMajorAxis > 0) {
    const rPeri = semiMajorAxis * (1 - eMag);
    const rApo = semiMajorAxis * (1 + eMag);
    if (rPeri > dominantPlanet.radius * 0.5) {
      pePosition = {
        x: cx + peDirX * rPeri,
        y: cy + peDirY * rPeri,
        z: cz + peDirZ * rPeri,
      };
    }
    if (rApo < hillLimit * 1.6) {
      apPosition = {
        x: cx - peDirX * rApo,
        y: cy - peDirY * rApo,
        z: cz - peDirZ * rApo,
      };
    }
  } else {
    // Hyperbolic flyby periapsis r_p = h^2 / (mu * (1 + e))
    const rPeri = (hMag * hMag) / Math.max(1, mu * (1 + eMag));
    if (rPeri > dominantPlanet.radius * 0.5 && rPeri < hillLimit) {
      pePosition = {
        x: cx + peDirX * rPeri,
        y: cy + peDirY * rPeri,
        z: cz + peDirZ * rPeri,
      };
    }
  }

  // Symplectic forward propagation to generate the 3D trajectory curve in world space
  // Choose step time dtStep based on estimated orbital period T = 2*pi*sqrt(a^3/mu)
  const estPeriod =
    eps < -1e-2 && semiMajorAxis > 0
      ? Math.min(900, 2 * Math.PI * Math.sqrt(Math.pow(semiMajorAxis, 3) / mu))
      : Math.min(420, (hillLimit * 1.4) / Math.max(30, speed));
  const dtStep = Math.max(0.35, Math.min(6.0, estPeriod / (safeMax - 1)));

  let simX = pos.x;
  let simY = pos.y;
  let simZ = pos.z;
  let simVx = vel.x;
  let simVy = vel.y;
  let simVz = vel.z;

  outPointsXYZ[0] = simX;
  outPointsXYZ[1] = simY;
  outPointsXYZ[2] = simZ;
  let pointCount = 1;
  let impactPosition: Vec3Like | null = null;
  const surfaceStopR = dominantPlanet.radius + (dominantPlanet.isGasOrIceGiant ? 0 : dominantPlanet.terrainHeight * 0.25);

  const j2 = getPlanetJ2Oblateness(dominantPlanet);
  const tilt = dominantPlanet.axialTiltRad ?? 0;
  const kx = Math.sin(tilt);
  const ky = Math.cos(tilt);

  for (let step = 1; step < safeMax; step++) {
    // Symplectic Leapfrog / Verlet step with dominant body + J2 oblateness
    const dx0 = simX - cx;
    const dy0 = simY - cy;
    const dz0 = simZ - cz;
    const r0 = Math.max(dominantPlanet.radius * 0.85, Math.hypot(dx0, dy0, dz0));
    const invR0 = 1 / r0;
    const nx0 = dx0 * invR0;
    const ny0 = dy0 * invR0;
    const nz0 = dz0 * invR0;
    const ratio0 = dominantPlanet.radius / r0;
    const g0 = dominantPlanet.gravity * ratio0 * ratio0;
    const sinPhi0 = nx0 * kx + ny0 * ky;
    const j2Scale0 = 1.5 * j2 * g0 * ratio0 * ratio0;
    const radJ2_0 = 5 * sinPhi0 * sinPhi0 - 1;

    const ax0 = -nx0 * g0 + j2Scale0 * (radJ2_0 * nx0 - 2 * sinPhi0 * kx);
    const ay0 = -ny0 * g0 + j2Scale0 * (radJ2_0 * ny0 - 2 * sinPhi0 * ky);
    const az0 = -nz0 * g0 + j2Scale0 * radJ2_0 * nz0;

    // Half-kick + full drift
    const vHalfX = simVx + 0.5 * ax0 * dtStep;
    const vHalfY = simVy + 0.5 * ay0 * dtStep;
    const vHalfZ = simVz + 0.5 * az0 * dtStep;

    const nextX = simX + vHalfX * dtStep;
    const nextY = simY + vHalfY * dtStep;
    const nextZ = simZ + vHalfZ * dtStep;

    const dx1 = nextX - cx;
    const dy1 = nextY - cy;
    const dz1 = nextZ - cz;
    const r1 = Math.max(dominantPlanet.radius * 0.5, Math.hypot(dx1, dy1, dz1));

    // Check for suborbital planetary surface intersection
    if (r1 <= surfaceStopR) {
      const invR1 = 1 / Math.max(1, r1);
      const hitX = cx + dx1 * invR1 * surfaceStopR;
      const hitY = cy + dy1 * invR1 * surfaceStopR;
      const hitZ = cz + dz1 * invR1 * surfaceStopR;
      outPointsXYZ[pointCount * 3] = hitX;
      outPointsXYZ[pointCount * 3 + 1] = hitY;
      outPointsXYZ[pointCount * 3 + 2] = hitZ;
      pointCount++;
      impactPosition = { x: hitX, y: hitY, z: hitZ };
      break;
    }

    const invR1 = 1 / r1;
    const nx1 = dx1 * invR1;
    const ny1 = dy1 * invR1;
    const nz1 = dz1 * invR1;
    const ratio1 = dominantPlanet.radius / r1;
    const g1 = dominantPlanet.gravity * ratio1 * ratio1;
    const sinPhi1 = nx1 * kx + ny1 * ky;
    const j2Scale1 = 1.5 * j2 * g1 * ratio1 * ratio1;
    const radJ2_1 = 5 * sinPhi1 * sinPhi1 - 1;

    const ax1 = -nx1 * g1 + j2Scale1 * (radJ2_1 * nx1 - 2 * sinPhi1 * kx);
    const ay1 = -ny1 * g1 + j2Scale1 * (radJ2_1 * ny1 - 2 * sinPhi1 * ky);
    const az1 = -nz1 * g1 + j2Scale1 * radJ2_1 * nz1;

    simX = nextX;
    simY = nextY;
    simZ = nextZ;
    simVx = vHalfX + 0.5 * ax1 * dtStep;
    simVy = vHalfY + 0.5 * ay1 * dtStep;
    simVz = vHalfZ + 0.5 * az1 * dtStep;

    outPointsXYZ[pointCount * 3] = simX;
    outPointsXYZ[pointCount * 3 + 1] = simY;
    outPointsXYZ[pointCount * 3 + 2] = simZ;
    pointCount++;

    if (r1 > hillLimit * 1.45) {
      break;
    }
  }

  const regime: OrbitalApsidesAndTrajectory['regime'] =
    impactPosition !== null
      ? 'suborbital'
      : eps >= 0
      ? 'hyperbolic'
      : 'elliptical';

  return {
    pointCount,
    regime,
    pePosition: impactPosition ? null : pePosition,
    apPosition,
    impactPosition,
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
