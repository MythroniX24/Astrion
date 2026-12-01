import type {
  FlightMode,
  OrbitalState,
  PlanetConfig,
  ShipId,
  ShipStats,
} from '../types/game';
import {
  evaluateLandingGearSuspension,
  stepEulerRotationalDynamics,
  stepSymplecticYoshida4,
} from './astrodynamicsEngine';
import {
  applyContinuousSurfaceContactFriction,
  computeCrashDamage,
  evaluateCelestialFields,
  resolveSurfaceImpactResponse,
  type RapierSpaceWorld,
  type RigidBodyCollisionEvent,
} from './rapierSpacePhysics';
import type { DamageFlightModifiers } from './shipDamageSystem';
import {
  stepAirframeAerodynamics,
  stepThrusterGasDynamics,
  type StructuralThermalDistribution,
} from './thrusterAndAeroPhysics';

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

export interface FlightInput {
  /** Forward/reverse thrust (-1..1). */
  throttle: number;
  /** Sustained throttle slider (0..1) from mobile/HUD throttle lever. */
  cruiseThrottle?: number;
  /** Lateral strafe (-1 left .. 1 right). */
  strafeX: number;
  /** Vertical strafe (-1 down .. 1 up). */
  strafeY: number;
  /** Pitch rate input (-1 nose down .. 1 nose up). */
  pitch: number;
  /** Yaw rate input (-1 left .. 1 right). */
  yaw: number;
  /** Roll rate input (-1 counter-clockwise .. 1 clockwise). */
  roll: number;
  /** Boost active flag. */
  boost: boolean;
  /** Dedicated Brake / Retro-thrust button. Cuts main thrusters to 0 and fires opposing retro jets. */
  brake: boolean;
  /** Auto-level horizon assist in assisted flight mode. */
  autoLevel: boolean;
  /** Optional flight mode ('assisted' | 'advanced'). */
  flightMode?: FlightMode;
  /** Optional ship ID for airframe-specific aerodynamic lift, drag, nozzle Isp, and Sutton-Graves thermal heating. */
  shipId?: ShipId;
  /** Legacy inertia parameter kept for settings compatibility. */
  inertiaFactor?: number;
  /** Optional modular spacecraft damage control authority modifiers. */
  damageModifiers?: DamageFlightModifiers;
}

export interface FlightState {
  position: Vec3Like;
  velocity: Vec3Like;
  quaternion: QuatLike;
  angularVelocity: Vec3Like; // x = pitch, y = yaw, z = roll
  speed: number;
  forwardSpeed?: number;
  throttle: number;
  boostEnergy: number;
  isBoosting: boolean;
  nearestPlanetId: string | null;
  surfaceAltitude: number;
  inAtmosphere: boolean;
  atmosphereFactor: number;
  gravityPull: number;
  orbitalState: OrbitalState;
  circularOrbitSpeed: number;
  escapeVelocity: number;
  /** Instantaneous Keplerian orbital eccentricity e of spacecraft trajectory */
  orbitalEccentricity?: number;
  /** Instantaneous orbit periapsis altitude above dominant planet radius (m) */
  periapsisAlt?: number;
  /** Instantaneous orbit apoapsis altitude above dominant planet radius (m) */
  apoapsisAlt?: number;
  /** True Mach number M = v_air / a(T) in planetary atmosphere */
  machNumber?: number;
  /** Active surface Coulomb kinetic friction coefficient mu_k */
  surfaceFrictionMu?: number;
  /** Normalized aerodynamic atmospheric entry heating (0..1) */
  reentryHeat: number;
  surfaceWarning: boolean;
  surfaceTouchdown: boolean;
  crashEvent: RigidBodyCollisionEvent | null;
  /** Spooled main thruster output (0..1.55). Always 0 when Brake is held! */
  thrusterOutput: number;
  /** Spooled forward-facing retro-braking thruster output (0..1.0). */
  retroThrusterOutput: number;
  /** Plume radial expansion ratio (under-expanded > 1.15 in vacuum, compressed < 0.9 in atmosphere). */
  plumeExpansionRatio: number;
  /** Supersonic Mach shock diamond intensity (0..1). */
  machDiamondIntensity: number;
  /** Effective nozzle Specific Impulse Isp (seconds). */
  effectiveIspSec: number;
  /** Aerodynamic Angle of Attack alpha in radians. */
  aoaRad: number;
  /** Aerodynamic Sideslip angle beta in radians. */
  sideslipRad: number;
  /** Dynamic pressure q_bar = 0.5 * rho * v_rel^2. */
  dynamicPressure: number;
  /** Structure-specific thermal breakdown (nose cap, wing leading edges, ventral belly). */
  structuralHeat: StructuralThermalDistribution;
  /** Updated cruise throttle slider value (bleeds down smoothly when Brake is held). */
  cruiseThrottleSlider: number;
  /** True when flying over liquid planetary water. */
  overOcean?: boolean;
  /** True when flying over molten volcanic lava rifts. */
  overLava?: boolean;
  /** Normalized volcanic lava radiation intensity (0..1). */
  lavaThermalHazard?: number;
  /** Multi-strut landing gear suspension compression ratio (0..1) on 3D terrain slopes. */
  gearCompressionRatio?: number;
}

export function createInitialFlightState(
  spawn: readonly [number, number, number] | Vec3Like = [0, 35, 450]
): FlightState {
  const pos: Vec3Like = Array.isArray(spawn)
    ? { x: spawn[0], y: spawn[1], z: spawn[2] }
    : { x: (spawn as Vec3Like).x, y: (spawn as Vec3Like).y, z: (spawn as Vec3Like).z };

  return {
    position: pos,
    velocity: { x: 0, y: 0, z: 0 },
    quaternion: { x: 0, y: 0, z: 0, w: 1 },
    angularVelocity: { x: 0, y: 0, z: 0 },
    speed: 0,
    forwardSpeed: 0,
    throttle: 0,
    boostEnergy: 100,
    isBoosting: false,
    nearestPlanetId: null,
    surfaceAltitude: 99999,
    inAtmosphere: false,
    atmosphereFactor: 0,
    gravityPull: 0,
    orbitalState: 'DEEP SPACE',
    circularOrbitSpeed: 0,
    escapeVelocity: 0,
    orbitalEccentricity: 0,
    periapsisAlt: 0,
    apoapsisAlt: 0,
    machNumber: 0,
    surfaceFrictionMu: 0.36,
    reentryHeat: 0,
    surfaceWarning: false,
    surfaceTouchdown: false,
    crashEvent: null,
    thrusterOutput: 0,
    retroThrusterOutput: 0,
    plumeExpansionRatio: 1.28,
    machDiamondIntensity: 0,
    effectiveIspSec: 465,
    aoaRad: 0,
    sideslipRad: 0,
    dynamicPressure: 0,
    structuralHeat: {
      overallIntensity: 0,
      noseStagnationHeat: 0,
      wingLeadingEdgeHeat: 0,
      ventralBellyHeat: 0,
      heatFluxMwPerM2: 0,
    },
    cruiseThrottleSlider: 0,
    gearCompressionRatio: 0,
  };
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

export function quatMultiply(a: QuatLike, b: QuatLike): QuatLike {
  return {
    x: a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y,
    y: a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x,
    z: a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w,
    w: a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z,
  };
}

export function quatNormalize(q: QuatLike): QuatLike {
  const len = Math.hypot(q.x, q.y, q.z, q.w);
  if (len < 1e-8) return { x: 0, y: 0, z: 0, w: 1 };
  return { x: q.x / len, y: q.y / len, z: q.z / len, w: q.w / len };
}

export function quatFromAxisAngle(ax: number, ay: number, az: number, angle: number): QuatLike {
  const half = angle * 0.5;
  const s = Math.sin(half);
  return {
    x: ax * s,
    y: ay * s,
    z: az * s,
    w: Math.cos(half),
  };
}

export function rotateVecByQuat(v: Vec3Like, q: QuatLike): Vec3Like {
  const ix = q.w * v.x + q.y * v.z - q.z * v.y;
  const iy = q.w * v.y + q.z * v.x - q.x * v.z;
  const iz = q.w * v.z + q.x * v.y - q.y * v.x;
  const iw = -q.x * v.x - q.y * v.y - q.z * v.z;
  return {
    x: ix * q.w + iw * -q.x + iy * -q.z - iz * -q.y,
    y: iy * q.w + iw * -q.y + iz * -q.x - ix * -q.z,
    z: iz * q.w + iw * -q.z + ix * -q.y - iy * -q.x,
  };
}

/**
 * Pure 6DOF Newtonian Space & Planetary Flight Physics Engine:
 * - Newton's 1st Law (Law of Inertia): zero artificial space drag in vacuum; momentum is preserved.
 * - Newton's 2nd Law (F = m * a):
 *   - De Laval Nozzle Thruster Gas-Dynamics (`stepThrusterGasDynamics`) with altitude-dependent Isp,
 *     spool inertia, and instant Brake fuel cutoff.
 *   - Airframe Aerodynamics (`stepAirframeAerodynamics`) with finite-wing lift, induced/wave drag,
 *     Angle of Attack alpha, and Sutton-Graves convective stagnation heating.
 *   - Universal Gravitation (`evaluateCelestialFields`) across all planets.
 * - Newton's 3rd Law (Action & Reaction):
 *   - Real 3D rigid-body collisions against planetary terrain, oceans, asteroids, and space stations
 *     (powered by Rapier3D when available, with exact deterministic fallback in headless unit tests).
 */
export function stepFlightPhysics(
  state: FlightState,
  input: FlightInput,
  stats: ShipStats,
  planets: readonly PlanetConfig[],
  dt: number,
  rapierWorld: RapierSpaceWorld | null = null,
  elapsedTime = 0
): FlightState {
  const clampedDt = clamp(dt, 0.0005, 0.05);
  const flightMode: FlightMode = input.flightMode ?? 'assisted';
  const shipMass = Math.max(1, stats.mass || 12.5);
  const shipId: ShipId = input.shipId ?? 'vanguard';

  // 1. Sample celestial gravitational field, atmospheric density, winds & orbital telemetry at current position
  const preGrav = evaluateCelestialFields(state.position, planets, state.velocity, elapsedTime);

  const dmg = input.damageModifiers;
  const mainThrustMult = dmg ? dmg.mainThrustMult : 1;
  const rcsAuthMult = dmg ? dmg.rcsAuthorityMult : 1;
  const steerAuthMult = dmg ? dmg.steeringAuthorityMult : 1;
  const stabilizerOk = dmg ? dmg.stabilizerAvailable : true;
  const shipDisabled = dmg ? dmg.disabled : false;

  // 2. Boost Energy & Active State (cannot boost while holding Brake or when engines disabled!)
  const cruiseSlider = shipDisabled ? 0 : clamp(input.cruiseThrottle ?? state.cruiseThrottleSlider ?? 0, 0, 1);
  const rawForwardThrust = shipDisabled ? 0 : clamp(input.throttle, -1, 1);
  const wantsForward = !input.brake && mainThrustMult > 0.05 && (rawForwardThrust > 0.04 || cruiseSlider > 0.04);
  const wantsBoost = input.boost && !input.brake && mainThrustMult > 0.3 && state.boostEnergy > 4 && (wantsForward || state.isBoosting);
  const isBoosting = Boolean(wantsBoost && state.boostEnergy > 1);
  const boostEnergy = isBoosting
    ? Math.max(0, state.boostEnergy - 24 * clampedDt)
    : Math.min(100, state.boostEnergy + 15 * clampedDt);

  // 3. Evaluate Oleo-Pneumatic Spring-Damper Landing Gear Suspension on Planetary Surfaces
  //    Support force acts radially against planetary gravity so slopes never induce perpetual sideways sliding!
  let preGearSuspension = { compressionRatio: 0, normalSupportAccel: 0, onGround: false };
  if (
    preGrav.dominantPlanet &&
    !preGrav.dominantPlanet.isGasOrIceGiant &&
    preGrav.dominantPlanet.biome !== 'gas-giant' &&
    preGrav.dominantPlanet.biome !== 'ice-giant' &&
    !preGrav.overOcean &&
    preGrav.surfaceAltitude < 8.5
  ) {
    preGearSuspension = evaluateLandingGearSuspension(
      shipId,
      preGrav.dominantDist,
      preGrav.surfaceRadius,
      4.2,
      state.velocity,
      preGrav.dominantNormal
    );
  }

  // 4. Full 3-Axis Rotational Moment-of-Inertia Tensor & Euler Gyroscopic + Gravity-Gradient Dynamics:
  //    I * dw/dt + w x (I * w) = tau_control + tau_gyro + tau_gravity_gradient + tau_slope_suspension
  const eulerRot = stepEulerRotationalDynamics({
    dt: clampedDt,
    shipId,
    flightMode,
    stabilizerAvailable: stabilizerOk,
    shipDisabled,
    steeringAuthorityMult: steerAuthMult,
    currentAngularVelocity: state.angularVelocity,
    currentQuaternion: state.quaternion,
    pilotInput: {
      pitch: input.pitch,
      yaw: input.yaw,
      roll: input.roll,
    },
    turnRateStat: stats.turnRate,
    asymmetricDamageTorque: dmg
      ? {
          yaw: dmg.asymmetricYawTorque,
          roll: dmg.asymmetricRollTorque,
          thrustLoad: state.thrusterOutput ?? 0,
        }
      : undefined,
    inAtmosphere: preGrav.inAtmosphere,
    atmosphereFactor: preGrav.atmosphereFactor,
    dominantPlanetMu: preGrav.mu,
    dominantPlanetDist: preGrav.dominantDist,
    dominantNormalWorld: preGrav.dominantNormal,
    groundContactSlopeNormalWorld: preGearSuspension.onGround ? preGrav.terrainSlopeNormal : null,
    groundGearCompressionRatio: preGearSuspension.compressionRatio,
  });

  let angX = eulerRot.angularVelocity.x;
  let angY = eulerRot.angularVelocity.y;
  let angZ = eulerRot.angularVelocity.z;

  const dqPitch = quatFromAxisAngle(1, 0, 0, angX * clampedDt);
  const dqYaw = quatFromAxisAngle(0, 1, 0, angY * clampedDt);
  const dqRoll = quatFromAxisAngle(0, 0, 1, angZ * clampedDt);

  let nextQuat = quatNormalize(
    quatMultiply(quatMultiply(quatMultiply(state.quaternion, dqYaw), dqPitch), dqRoll)
  );

  let forward = rotateVecByQuat({ x: 0, y: 0, z: -1 }, nextQuat);
  let right = rotateVecByQuat({ x: 1, y: 0, z: 0 }, nextQuat);
  let up = rotateVecByQuat({ x: 0, y: 1, z: 0 }, nextQuat);

  // Horizon auto-leveling in Assisted mode ONLY when stabilizer module is functional
  const activeTurn =
    Math.abs(input.pitch) > 0.06 ||
    Math.abs(input.yaw) > 0.06 ||
    Math.abs(input.roll) > 0.06;

  if (flightMode === 'assisted' && stabilizerOk && input.autoLevel && !activeTurn) {
    const horizonUp =
      preGrav.dominantPlanet && preGrav.surfaceAltitude < preGrav.dominantPlanet.radius * 0.85
        ? preGrav.dominantNormal
        : { x: 0, y: 1, z: 0 };
    const rollTilt =
      right.x * horizonUp.x + right.y * horizonUp.y + right.z * horizonUp.z;
    const upAlign =
      up.x * horizonUp.x + up.y * horizonUp.y + up.z * horizonUp.z;
    if (Math.abs(rollTilt) > 0.002 && upAlign > -0.25) {
      const levelStep = clamp(-rollTilt * 2.2 * clampedDt, -0.05, 0.05);
      nextQuat = quatNormalize(
        quatMultiply(nextQuat, quatFromAxisAngle(0, 0, 1, levelStep))
      );
      forward = rotateVecByQuat({ x: 0, y: 0, z: -1 }, nextQuat);
      right = rotateVecByQuat({ x: 1, y: 0, z: 0 }, nextQuat);
      up = rotateVecByQuat({ x: 0, y: 1, z: 0 }, nextQuat);
    }
  }

  // 4. Advanced Thruster Gas-Dynamics Engine (scaled by modular engine & RCS integrity!)
  const mainForceMag =
    (stats.mainThrust > 0 ? stats.mainThrust : shipMass * stats.acceleration) * mainThrustMult;
  const rcsForceMag =
    (stats.rcsThrust > 0 ? stats.rcsThrust : shipMass * stats.acceleration * 0.68) * rcsAuthMult;

  const thrusterSim = stepThrusterGasDynamics({
    dt: clampedDt,
    shipId,
    commandThrottle: rawForwardThrust,
    cruiseThrottleSlider: cruiseSlider,
    isBoosting,
    brakeHeld: input.brake,
    atmosphereFactor: preGrav.atmosphereFactor,
    currentMainSpool: shipDisabled ? 0 : state.thrusterOutput ?? 0,
    currentRetroSpool: shipDisabled ? 0 : state.retroThrusterOutput ?? 0,
    nominalMainThrustForce: mainForceMag,
    nominalRcsThrustForce: rcsForceMag,
    forward,
    velocity: state.velocity,
  });

  let forceX = thrusterSim.propulsionForce.x;
  let forceY = thrusterSim.propulsionForce.y;
  let forceZ = thrusterSim.propulsionForce.z;

  // 5. Lateral & Vertical 6DOF RCS Translation Thrusters
  if (!shipDisabled && Math.abs(input.strafeX) > 1e-3) {
    forceX += right.x * (rcsForceMag * clamp(input.strafeX, -1, 1));
    forceY += right.y * (rcsForceMag * clamp(input.strafeX, -1, 1));
    forceZ += right.z * (rcsForceMag * clamp(input.strafeX, -1, 1));
  }
  if (!shipDisabled && Math.abs(input.strafeY) > 1e-3) {
    forceX += up.x * (rcsForceMag * clamp(input.strafeY, -1, 1));
    forceY += up.y * (rcsForceMag * clamp(input.strafeY, -1, 1));
    forceZ += up.z * (rcsForceMag * clamp(input.strafeY, -1, 1));
  }

  // 6. Assisted Flight Computer RCS Vector-Alignment Thrusters
  const vForward =
    state.velocity.x * forward.x +
    state.velocity.y * forward.y +
    state.velocity.z * forward.z;
  const vRight =
    state.velocity.x * right.x +
    state.velocity.y * right.y +
    state.velocity.z * right.z;
  const vUp =
    state.velocity.x * up.x +
    state.velocity.y * up.y +
    state.velocity.z * up.z;

  const pilotTranslatingOrTurning =
    thrusterSim.mainSpool > 0.04 ||
    Math.abs(rawForwardThrust) > 0.04 ||
    activeTurn;

  if (flightMode === 'assisted' && stabilizerOk && !shipDisabled && !input.brake) {
    // Lateral drift damper is ALWAYS active in Assisted mode when not manually strafing:
    // Eliminates sideways sliding even after the pilot reduces throttle to zero or finishes a turn!
    if (Math.abs(input.strafeX) < 0.05) {
      const latGain = 4.2 + preGrav.atmosphereFactor * 4.5;
      const lateralCancelForce = clamp(-vRight * shipMass * latGain, -rcsForceMag * 0.95, rcsForceMag * 0.95);
      forceX += right.x * lateralCancelForce;
      forceY += right.y * lateralCancelForce;
      forceZ += right.z * lateralCancelForce;
    }
    // Vertical drift damper aligns velocity with pitch attitude during active powered flight or turns,
    // without artificially cancelling planetary gravity when throttle is cut to zero!
    if (Math.abs(input.strafeY) < 0.05 && pilotTranslatingOrTurning) {
      const verticalCancelForce = clamp(-vUp * shipMass * 3.4, -rcsForceMag * 0.85, rcsForceMag * 0.85);
      forceX += up.x * verticalCancelForce;
      forceY += up.y * verticalCancelForce;
      forceZ += up.z * verticalCancelForce;
    }
  }

  // 7. Structure-Conformant Airframe Aerodynamics (Lift, Drag, Weathervane Stability) & Sutton-Graves Re-entry Heating
  const relVel = {
    x: state.velocity.x - preGrav.windAccel.x,
    y: state.velocity.y - preGrav.windAccel.y,
    z: state.velocity.z - preGrav.windAccel.z,
  };

  const aeroSim = stepAirframeAerodynamics({
    dt: clampedDt,
    shipId,
    atmosphereFactor: preGrav.atmosphereFactor,
    relativeVelocity: relVel,
    forward,
    up,
    right,
    statDragArea: stats.dragArea > 0 ? stats.dragArea : 0.014,
    shipMass,
    currentReentryHeat: (state.reentryHeat ?? 0) * 100,
    ambientTempK: preGrav.ambientTempK,
    gasSpecificConstantRatio: preGrav.gasSpecificConstantRatio,
  });

  forceX += aeroSim.netAeroForce.x;
  forceY += aeroSim.netAeroForce.y;
  forceZ += aeroSim.netAeroForce.z;

  // Apply gentle aerodynamic weathervane pitch/yaw alignment in dense atmosphere
  if (preGrav.inAtmosphere && preGrav.atmosphereFactor > 0.05) {
    const pitchOverride = Math.max(0, 1 - Math.abs(input.pitch) * 1.25);
    const yawOverride = Math.max(0, 1 - Math.abs(input.yaw) * 1.25);
    angX += aeroSim.weathervaneAngularAccel.pitch * pitchOverride * clampedDt;
    angY += aeroSim.weathervaneAngularAccel.yaw * yawOverride * clampedDt;
    angZ += aeroSim.weathervaneAngularAccel.roll * yawOverride * clampedDt;
  }

  // 8. Non-Gravitational Linear Acceleration (Thrusters + RCS + Aerodynamics + Landing Gear Spring-Damper Struts)
  const nonGravForceX =
    forceX +
    (preGearSuspension.onGround
      ? preGrav.dominantNormal.x * preGearSuspension.normalSupportAccel * shipMass
      : 0);
  const nonGravForceY =
    forceY +
    (preGearSuspension.onGround
      ? preGrav.dominantNormal.y * preGearSuspension.normalSupportAccel * shipMass
      : 0);
  const nonGravForceZ =
    forceZ +
    (preGearSuspension.onGround
      ? preGrav.dominantNormal.z * preGearSuspension.normalSupportAccel * shipMass
      : 0);

  const nonGravAccelX = nonGravForceX / shipMass;
  const nonGravAccelY = nonGravForceY / shipMass;
  const nonGravAccelZ = nonGravForceZ / shipMass;

  // Total linear acceleration including N-Body + J2 Gravitation (for Rapier3D & surface normal load)
  const accelX = nonGravAccelX + preGrav.accel.x;
  const accelY = nonGravAccelY + preGrav.accel.y;
  const accelZ = nonGravAccelZ + preGrav.accel.z;

  // 9. Advance 3D Rigid-Body Kinematics & Collision Detection
  //    Uses 4th-Order Symplectic Yoshida N-Body + J2 Integrator (or Rapier3D coupled with Yoshida gravity)
  let nextPos: Vec3Like;
  let nextVel: Vec3Like;
  let crashEvent: RigidBodyCollisionEvent | null = null;
  let hadSurfaceContact = preGearSuspension.onGround;
  let finalGearCompressionRatio = preGearSuspension.compressionRatio;

  const activeEnginePush =
    thrusterSim.mainSpool > 0.02 ||
    Math.abs(input.strafeX) > 0.02 ||
    Math.abs(input.strafeY) > 0.02;

  if (rapierWorld) {
    if (Math.abs(rapierWorld.getShipMass() - shipMass) > 0.05) {
      rapierWorld.setShipMass(shipMass);
    }
    const stepped = rapierWorld.step(
      clampedDt,
      { x: accelX, y: accelY, z: accelZ },
      nextQuat,
      { x: angX, y: angY, z: angZ },
      planets,
      activeEnginePush
    );
    nextPos = stepped.position;
    nextVel = stepped.velocity;
    nextQuat = stepped.quaternion;
    angX = stepped.angularVelocity.x;
    angY = stepped.angularVelocity.y;
    angZ = stepped.angularVelocity.z;
    crashEvent = stepped.collision;
    if (crashEvent) hadSurfaceContact = true;
  } else {
    // 4th-Order Symplectic Yoshida Gravitational & Translational Step (O(dt^4) Hamiltonian energy conservation)
    const yoshida = stepSymplecticYoshida4(
      state.position,
      state.velocity,
      { x: nonGravAccelX, y: nonGravAccelY, z: nonGravAccelZ },
      planets,
      clampedDt
    );
    let px = yoshida.position.x;
    let py = yoshida.position.y;
    let pz = yoshida.position.z;
    let vx = yoshida.velocity.x;
    let vy = yoshida.velocity.y;
    let vz = yoshida.velocity.z;

    // Planetary terrain, ocean hydroplane, spring-damper landing gear, Coulomb sliding friction & gas-giant pressure fallback
    const postCheck = evaluateCelestialFields({ x: px, y: py, z: pz }, planets, { x: vx, y: vy, z: vz }, elapsedTime);
    if (postCheck.dominantPlanet) {
      const planet = postCheck.dominantPlanet;
      const isGasGiant =
        planet.isGasOrIceGiant === true ||
        planet.biome === 'gas-giant' ||
        planet.biome === 'ice-giant';
      const nx = postCheck.dominantNormal.x;
      const ny = postCheck.dominantNormal.y;
      const nz = postCheck.dominantNormal.z;

      if (isGasGiant) {
        const crushRadius = planet.radius * 0.96;
        if (postCheck.dominantDist < crushRadius) {
          hadSurfaceContact = true;
          px = planet.position[0] + nx * crushRadius;
          py = planet.position[1] + ny * crushRadius;
          pz = planet.position[2] + nz * crushRadius;
          const vn = vx * nx + vy * ny + vz * nz;
          if (vn < 0) {
            vx -= nx * vn * 1.15;
            vy -= ny * vn * 1.15;
            vz -= nz * vn * 1.15;
          }
          vx *= 0.92;
          vy *= 0.92;
          vz *= 0.92;
        }
      } else {
        const minCenterDist = postCheck.surfaceRadius + 4.2;
        if (postCheck.dominantDist < minCenterDist + 2.4) {
          hadSurfaceContact = true;
          const slopeN = postCheck.overOcean ? postCheck.dominantNormal : postCheck.terrainSlopeNormal;

          if (postCheck.dominantDist < minCenterDist) {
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
                postCheck.overOcean,
                planet.biome
              );
              vx = response.vx;
              vy = response.vy;
              vz = response.vz;
              if (response.tumbleImpulse > 0) {
                angX += (Math.sin(px * 0.1) * 0.6 + 0.4) * response.tumbleImpulse;
                angZ += (Math.cos(pz * 0.1) * 0.8) * response.tumbleImpulse;
              }

              const kind = postCheck.overOcean ? 'ocean' : 'terrain';
              const { damage, lethal } = computeCrashDamage(
                response.normalSpeed,
                kind,
                response.isGlancing
              );
              crashEvent = {
                kind,
                impactSpeed: response.normalSpeed,
                normalSpeed: response.normalSpeed,
                tangentialSpeed: response.tangentialSpeed,
                glancingAngleDeg: response.glancingAngleDeg,
                isGlancing: response.isGlancing,
                damage,
                lethal,
                point: {
                  x: planet.position[0] + nx * postCheck.surfaceRadius,
                  y: planet.position[1] + ny * postCheck.surfaceRadius,
                  z: planet.position[2] + nz * postCheck.surfaceRadius,
                },
                normal: slopeN,
                label: postCheck.overOcean
                  ? `${planet.name} Ocean`
                  : `${planet.name} Surface`,
              };
            }
          }

          // Continuous Coulomb kinetic sliding, anisotropic tire cornering friction & static rest stiction
          const slid = applyContinuousSurfaceContactFriction(
            { x: vx, y: vy, z: vz },
            postCheck.dominantNormal,
            postCheck.accel,
            planet.biome,
            postCheck.overOcean,
            clampedDt,
            activeEnginePush,
            100,
            right
          );
          vx = slid.x;
          vy = slid.y;
          vz = slid.z;
        }
      }
    }

    nextPos = { x: px, y: py, z: pz };
    nextVel = { x: vx, y: vy, z: vz };
  }

  // Re-evaluate final celestial telemetry at updated position
  const postGrav = evaluateCelestialFields(nextPos, planets, nextVel, elapsedTime);
  if (
    postGrav.dominantPlanet &&
    !postGrav.dominantPlanet.isGasOrIceGiant &&
    !postGrav.overOcean &&
    postGrav.surfaceAltitude < 8.5
  ) {
    const postGear = evaluateLandingGearSuspension(
      shipId,
      postGrav.dominantDist,
      postGrav.surfaceRadius,
      4.2,
      nextVel,
      postGrav.dominantNormal
    );
    if (postGear.onGround || postGrav.dominantDist < postGrav.surfaceRadius + 6.6) {
      hadSurfaceContact = true;
    }
    finalGearCompressionRatio = Math.max(finalGearCompressionRatio, postGear.compressionRatio);
  }

  // Clean zero-snap when holding Brake or parked idle on planetary surface at near-standstill
  const currentSpd = Math.hypot(nextVel.x, nextVel.y, nextVel.z);
  if (
    ((input.brake && currentSpd < 0.45) || (hadSurfaceContact && !activeEnginePush && currentSpd < 0.95)) &&
    Math.abs(rawForwardThrust) < 0.05
  ) {
    nextVel.x = 0;
    nextVel.y = 0;
    nextVel.z = 0;
    if (rapierWorld) {
      rapierWorld.teleport(nextPos, nextVel, nextQuat, { x: angX, y: angY, z: angZ });
    }
  }

  // Structural safety velocity limiter (only caps active thruster push above max structural speed;
  // unpowered coasting inertia or gravity dive is never artificially damped)
  let nextSpeed = Math.hypot(nextVel.x, nextVel.y, nextVel.z);
  const maxAllowedSpeed = isBoosting ? stats.boostSpeed : stats.maxSpeed;

  if (nextSpeed > maxAllowedSpeed && activeEnginePush) {
    const preSpeed = Math.hypot(state.velocity.x, state.velocity.y, state.velocity.z);
    const capTarget = Math.max(maxAllowedSpeed, preSpeed);
    if (nextSpeed > capTarget) {
      const scale = capTarget / nextSpeed;
      nextVel.x *= scale;
      nextVel.y *= scale;
      nextVel.z *= scale;
      nextSpeed = capTarget;
      if (rapierWorld) {
        rapierWorld.teleport(nextPos, nextVel, nextQuat, { x: angX, y: angY, z: angZ });
      }
    }
  }

  const surfaceTouchdown =
    postGrav.dominantPlanet !== null &&
    postGrav.surfaceAltitude <= 9.5 &&
    nextSpeed < 65;
  const surfaceWarning =
    postGrav.dominantPlanet !== null &&
    postGrav.surfaceAltitude < 240 &&
    !surfaceTouchdown;

  // Combine Sutton-Graves airframe heating (0..1) with high-speed planetary entry heating
  const normalizedReentryHeat = Math.max(
    postGrav.reentryHeat,
    clamp(aeroSim.reentryHeat / 100, 0, 1)
  );

  const effectiveThrottle = input.brake
    ? 0
    : thrusterSim.mainSpool > 0
    ? Math.min(1, thrusterSim.mainSpool)
    : -thrusterSim.retroSpool;

  return {
    position: nextPos,
    velocity: nextVel,
    quaternion: nextQuat,
    angularVelocity: { x: angX, y: angY, z: angZ },
    speed: nextSpeed,
    forwardSpeed: vForward,
    throttle: effectiveThrottle,
    boostEnergy,
    isBoosting,
    nearestPlanetId: postGrav.dominantPlanet ? postGrav.dominantPlanet.id : null,
    surfaceAltitude: Math.round(postGrav.surfaceAltitude),
    inAtmosphere: postGrav.inAtmosphere,
    atmosphereFactor: postGrav.atmosphereFactor,
    gravityPull: Number(postGrav.totalPull.toFixed(1)),
    orbitalState: postGrav.orbitalState,
    circularOrbitSpeed: Math.round(postGrav.circularOrbitSpeed),
    escapeVelocity: Math.round(postGrav.escapeVelocity),
    orbitalEccentricity: postGrav.orbitalEccentricity,
    periapsisAlt: postGrav.periapsisAlt,
    apoapsisAlt: postGrav.apoapsisAlt,
    machNumber: Number(aeroSim.machNumber.toFixed(2)),
    surfaceFrictionMu: postGrav.surfaceFrictionMu,
    reentryHeat: Number(normalizedReentryHeat.toFixed(3)),
    surfaceWarning,
    surfaceTouchdown,
    crashEvent,
    thrusterOutput: thrusterSim.mainSpool,
    retroThrusterOutput: thrusterSim.retroSpool,
    plumeExpansionRatio: thrusterSim.plumeExpansionRatio,
    machDiamondIntensity: thrusterSim.machDiamondIntensity,
    effectiveIspSec: thrusterSim.effectiveIspSec,
    aoaRad: aeroSim.aoaRad,
    sideslipRad: aeroSim.sideslipRad,
    dynamicPressure: aeroSim.dynamicPressure,
    structuralHeat: {
      ...aeroSim.structuralHeat,
      overallIntensity: normalizedReentryHeat,
      noseStagnationHeat: Math.max(
        aeroSim.structuralHeat.noseStagnationHeat,
        normalizedReentryHeat * 1.05
      ),
      wingLeadingEdgeHeat: Math.max(
        aeroSim.structuralHeat.wingLeadingEdgeHeat,
        normalizedReentryHeat * 0.94
      ),
      ventralBellyHeat: Math.max(
        aeroSim.structuralHeat.ventralBellyHeat,
        normalizedReentryHeat * 0.84
      ),
    },
    cruiseThrottleSlider: thrusterSim.nextCruiseThrottleSlider,
    overOcean: postGrav.overOcean,
    overLava: postGrav.overLava,
    lavaThermalHazard: postGrav.lavaThermalHazard,
    gearCompressionRatio: finalGearCompressionRatio,
  };
}
