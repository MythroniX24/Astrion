import { samplePlanetSurfaceRadius } from '../math/noise';
import type { PlanetConfig, ShipStats } from '../types/game';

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
  throttle: number; // -1..1 (W/S or left joystick Y)
  strafeX: number; // -1..1 (A/D or left joystick X)
  strafeY: number; // -1..1 (R/F or vertical RCS thrusters)
  pitch: number; // -1..1 (right joystick Y / mouse / arrows)
  yaw: number; // -1..1 (right joystick X / mouse / arrows)
  roll: number; // -1..1 (Q/E or roll buttons)
  boost: boolean;
  brake: boolean;
  autoLevel: boolean;
  cruiseThrottle?: number; // 0..1 optional sustained throttle slider target
  inertia?: number; // 0.35 (snappy) .. 1.0 (floaty space drift), default 0.58
}

export interface FlightState {
  position: Vec3Like;
  velocity: Vec3Like;
  quaternion: QuatLike;
  angularVelocity: Vec3Like; // local pitch, yaw, roll
  boostEnergy: number; // 0..100
  isBoosting: boolean;
  speed: number;
  nearestPlanetId: string | null;
  surfaceAltitude: number;
  inAtmosphere: boolean;
  atmosphereFactor: number; // 0..1
  gravityPull: number;
  surfaceWarning: boolean;
}

export const MIN_AIRBORNE_CLEARANCE = 22; // Ship always remains airborne (no planetary landing)
export const SOFT_CUSHION_ALTITUDE = 58;

function quatMultiply(a: QuatLike, b: QuatLike): QuatLike {
  return {
    x: a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y,
    y: a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x,
    z: a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w,
    w: a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z,
  };
}

function quatNormalize(q: QuatLike): QuatLike {
  const len = Math.hypot(q.x, q.y, q.z, q.w) || 1;
  return { x: q.x / len, y: q.y / len, z: q.z / len, w: q.w / len };
}

function quatFromAxisAngle(ax: number, ay: number, az: number, angle: number): QuatLike {
  const half = angle * 0.5;
  const s = Math.sin(half);
  return { x: ax * s, y: ay * s, z: az * s, w: Math.cos(half) };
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

export function createInitialFlightState(
  pos: [number, number, number] = [0, 18, 0]
): FlightState {
  return {
    position: { x: pos[0], y: pos[1], z: pos[2] },
    velocity: { x: 0, y: 0, z: -24 },
    quaternion: { x: 0, y: 0, z: 0, w: 1 },
    angularVelocity: { x: 0, y: 0, z: 0 },
    boostEnergy: 100,
    isBoosting: false,
    speed: 24,
    nearestPlanetId: null,
    surfaceAltitude: 9999,
    inAtmosphere: false,
    atmosphereFactor: 0,
    gravityPull: 0,
    surfaceWarning: false,
  };
}

/**
 * Pure hybrid 6DOF arcade-inertia flight physics step with unrestricted 360°
 * pitch/yaw/roll, independent forward/back/strafe/vertical RCS thrusters,
 * sustained cruise throttle control, planetary gravity, atmospheric density,
 * and airborne terrain collision avoidance (no landing).
 */
export function stepFlightPhysics(
  state: FlightState,
  input: FlightInput,
  stats: ShipStats,
  planets: readonly PlanetConfig[],
  rawDt: number
): FlightState {
  const dt = Math.min(Math.max(rawDt, 0.0001), 0.05);
  const inertia = Math.max(0.3, Math.min(1.0, input.inertia ?? 0.56));

  // 1. Boost resource management (powerful afterburner with responsive recharge)
  const wantsBoost = input.boost && state.boostEnergy > 3 && !input.brake;
  let boostEnergy = state.boostEnergy;
  if (wantsBoost) {
    boostEnergy = Math.max(0, boostEnergy - 24 * dt);
  } else {
    boostEnergy = Math.min(100, boostEnergy + 19 * dt);
  }
  const isBoosting = wantsBoost && boostEnergy > 0.5;

  // 2. Crisp 6DOF rotational kinematics (full 360° pitch, yaw, roll without gimbal lock)
  // Snappier rotational stop when sticks are released prevents unwanted spinning or drift
  const hasPitch = Math.abs(input.pitch) > 0.01;
  const hasYaw = Math.abs(input.yaw) > 0.01;
  const hasRoll = Math.abs(input.roll) > 0.01;
  const rotAccelDamp = 1 - Math.exp(-(11.5 - inertia * 3.5) * dt);
  const rotStopDamp = 1 - Math.exp(-(14.5 - inertia * 4.0) * dt);

  const targetPitch = Math.max(-1, Math.min(1, input.pitch)) * stats.turnRate;
  const targetYaw = Math.max(-1, Math.min(1, input.yaw)) * stats.turnRate;
  const targetRoll = Math.max(-1, Math.min(1, input.roll)) * (stats.turnRate * 1.45);

  const ax = state.angularVelocity.x + (targetPitch - state.angularVelocity.x) * (hasPitch ? rotAccelDamp : rotStopDamp);
  const ay = state.angularVelocity.y + (targetYaw - state.angularVelocity.y) * (hasYaw ? rotAccelDamp : rotStopDamp);
  const az = state.angularVelocity.z + (targetRoll - state.angularVelocity.z) * (hasRoll ? rotAccelDamp : rotStopDamp);

  // Apply incremental local rotations to quaternion
  let q = { ...state.quaternion };
  if (Math.abs(ax) > 1e-5) {
    q = quatMultiply(q, quatFromAxisAngle(1, 0, 0, ax * dt));
  }
  if (Math.abs(ay) > 1e-5) {
    q = quatMultiply(q, quatFromAxisAngle(0, 1, 0, ay * dt));
  }
  if (Math.abs(az) > 1e-5) {
    q = quatMultiply(q, quatFromAxisAngle(0, 0, 1, az * dt));
  }
  q = quatNormalize(q);

  // Local ship basis vectors (-Z is forward in Three.js)
  const forward = rotateVecByQuat({ x: 0, y: 0, z: -1 }, q);
  const right = rotateVecByQuat({ x: 1, y: 0, z: 0 }, q);
  const up = rotateVecByQuat({ x: 0, y: 1, z: 0 }, q);

  // 3. Evaluate nearest planet proximity, exact surface height, gravity, and atmosphere
  let nearestPlanet: PlanetConfig | null = null;
  let nearestCenterDist = Infinity;
  let nearestNormal: Vec3Like = { x: 0, y: 1, z: 0 };

  for (const planet of planets) {
    const dx = state.position.x - planet.position[0];
    const dy = state.position.y - planet.position[1];
    const dz = state.position.z - planet.position[2];
    const dist = Math.hypot(dx, dy, dz);
    if (dist < nearestCenterDist) {
      nearestCenterDist = dist;
      nearestPlanet = planet;
      const inv = dist > 1e-4 ? 1 / dist : 1;
      nearestNormal = { x: dx * inv, y: dy * inv, z: dz * inv };
    }
  }

  let surfaceAltitude = 9999;
  let inAtmosphere = false;
  let atmosphereFactor = 0;
  let gravityPull = 0;

  if (nearestPlanet) {
    const { surfaceRadius } = samplePlanetSurfaceRadius(
      nearestNormal.x,
      nearestNormal.y,
      nearestNormal.z,
      nearestPlanet.radius,
      nearestPlanet.terrainHeight,
      nearestPlanet.biome,
      nearestPlanet.seed,
      nearestPlanet.hasOcean
    );
    surfaceAltitude = Math.max(0, nearestCenterDist - surfaceRadius);

    const atmoThick = Math.max(20, nearestPlanet.atmosphereRadius - nearestPlanet.radius);
    if (nearestCenterDist < nearestPlanet.atmosphereRadius + 140) {
      atmosphereFactor = Math.max(
        0,
        Math.min(1, 1 - surfaceAltitude / (atmoThick + 120))
      );
      inAtmosphere = nearestCenterDist <= nearestPlanet.atmosphereRadius;
    }

    // Gentle, fun planetary gravity inside sphere of influence
    const soiRadius = nearestPlanet.radius * 2.4;
    if (nearestCenterDist < soiRadius) {
      const falloff = 1 - nearestCenterDist / soiRadius;
      gravityPull = nearestPlanet.gravity * falloff * falloff;
    }
  }

  // Optional auto-level assist (gently levels roll relative to world up OR nearest planet up)
  // Suspended when player is actively rolling or inverted past 80 degrees so full 360° loops feel clean
  if (input.autoLevel && Math.abs(input.roll) < 0.05 && Math.abs(input.pitch) < 0.7) {
    const refUp =
      nearestPlanet && surfaceAltitude < 380
        ? nearestNormal
        : { x: 0, y: 1, z: 0 };
    const uprightDot = up.x * refUp.x + up.y * refUp.y + up.z * refUp.z;
    if (uprightDot > 0.15) {
      const bankDot = right.x * refUp.x + right.y * refUp.y + right.z * refUp.z;
      const rollCorrection = Math.max(-1.5, Math.min(1.5, bankDot * 2.2));
      q = quatNormalize(
        quatMultiply(q, quatFromAxisAngle(0, 0, 1, rollCorrection * dt))
      );
    }
  }

  // 4. Full 6DOF Thrust, Sustained Throttle Cruise, RCS Strafing, Braking & Configurable Inertia
  let vx = state.velocity.x;
  let vy = state.velocity.y;
  let vz = state.velocity.z;

  // Combine direct forward/back thrust with optional sustained cruise throttle slider
  const cruiseSlider = Math.max(0, Math.min(1, input.cruiseThrottle ?? 0));
  const combinedThrottle = input.brake
    ? 0
    : Math.max(-1, Math.min(1, input.throttle !== 0 ? input.throttle : cruiseSlider));

  const thrustPower = isBoosting ? stats.acceleration * 2.55 : stats.acceleration * 1.12;
  const forwardThrottle = isBoosting ? Math.max(0.95, combinedThrottle) : combinedThrottle;

  vx += forward.x * forwardThrottle * thrustPower * dt;
  vy += forward.y * forwardThrottle * thrustPower * dt;
  vz += forward.z * forwardThrottle * thrustPower * dt;

  // Responsive Lateral (Left/Right) & Vertical (Up/Down) RCS thrusters
  const strafePower = stats.acceleration * 0.78;
  vx += (right.x * input.strafeX + up.x * input.strafeY) * strafePower * dt;
  vy += (right.y * input.strafeX + up.y * input.strafeY) * strafePower * dt;
  vz += (right.z * input.strafeX + up.z * input.strafeY) * strafePower * dt;

  // Subtle gravity pull (kept manageable so low-altitude flight feels thrilling, not punishing)
  if (nearestPlanet && gravityPull > 0.01 && surfaceAltitude > MIN_AIRBORNE_CLEARANCE + 8) {
    vx -= nearestNormal.x * gravityPull * 0.42 * dt;
    vy -= nearestNormal.y * gravityPull * 0.42 * dt;
    vz -= nearestNormal.z * gravityPull * 0.42 * dt;
  }

  // Hybrid inertial damping scaled by configurable flightInertia:
  // Keeps space momentum tangible while eliminating sluggish, uncontrollable drift
  const inertiaDrag = 1.42 - inertia * 0.85; // ~0.95 at default 0.56, ~1.12 snappy, ~0.57 floaty
  const baseDrag = input.brake ? 5.6 : inertiaDrag + atmosphereFactor * 0.65;
  const dragFactor = Math.exp(-baseDrag * dt);
  vx *= dragFactor;
  vy *= dragFactor;
  vz *= dragFactor;

  // When cruising purely on the throttle slider (no boost/brake/manual surge), smoothly match target cruise speed
  if (!isBoosting && !input.brake && Math.abs(input.throttle) < 0.05 && cruiseSlider > 0.02) {
    const desiredForwardSpeed = stats.maxSpeed * cruiseSlider;
    const currentForwardSpeed = vx * forward.x + vy * forward.y + vz * forward.z;
    const deltaV = (desiredForwardSpeed - currentForwardSpeed) * (1 - Math.exp(-3.2 * dt));
    vx += forward.x * deltaV;
    vy += forward.y * deltaV;
    vz += forward.z * deltaV;
  }

  // Speed cap (slightly gentler near ground so terrain detail shines and stays controllable)
  const groundSpeedScale =
    surfaceAltitude < 180 ? 0.62 + 0.38 * (surfaceAltitude / 180) : 1.0;
  const maxAllowed = (isBoosting ? stats.boostSpeed : stats.maxSpeed) * groundSpeedScale;
  let speed = Math.hypot(vx, vy, vz);
  if (speed > maxAllowed) {
    const clampScale =
      maxAllowed / speed + (1 - maxAllowed / speed) * Math.exp(-5.5 * dt);
    vx *= clampScale;
    vy *= clampScale;
    vz *= clampScale;
    speed = Math.hypot(vx, vy, vz);
  }

  // 5. Integrate position
  let px = state.position.x + vx * dt;
  let py = state.position.y + vy * dt;
  let pz = state.position.z + vz * dt;

  // 6. Airborne terrain collision avoidance & smooth surface lift cushion (NO planetary landing)
  let surfaceWarning = false;
  if (nearestPlanet) {
    const ndx = px - nearestPlanet.position[0];
    const ndy = py - nearestPlanet.position[1];
    const ndz = pz - nearestPlanet.position[2];
    const newDist = Math.hypot(ndx, ndy, ndz);
    const inv = newDist > 1e-4 ? 1 / newDist : 1;
    const nx = ndx * inv;
    const ny = ndy * inv;
    const nz = ndz * inv;

    const { surfaceRadius } = samplePlanetSurfaceRadius(
      nx,
      ny,
      nz,
      nearestPlanet.radius,
      nearestPlanet.terrainHeight,
      nearestPlanet.biome,
      nearestPlanet.seed,
      nearestPlanet.hasOcean
    );
    const newAlt = newDist - surfaceRadius;
    surfaceAltitude = Math.max(0, newAlt);

    if (newAlt < SOFT_CUSHION_ALTITUDE) {
      surfaceWarning = true;
      const radialVel = vx * nx + vy * ny + vz * nz;
      // Soft airborne lift cushion pushes downward velocity smoothly upward along terrain contour
      if (radialVel < 0) {
        const cushionStrength = (SOFT_CUSHION_ALTITUDE - newAlt) / SOFT_CUSHION_ALTITUDE;
        const lift = -radialVel * Math.min(1, cushionStrength * 6 * dt + 0.15);
        vx += nx * lift;
        vy += ny * lift;
        vz += nz * lift;
      }

      // Hard airborne clearance floor so ship NEVER clips terrain or lands
      if (newAlt < MIN_AIRBORNE_CLEARANCE) {
        const safeDist = surfaceRadius + MIN_AIRBORNE_CLEARANCE;
        px = nearestPlanet.position[0] + nx * safeDist;
        py = nearestPlanet.position[1] + ny * safeDist;
        pz = nearestPlanet.position[2] + nz * safeDist;
        const inward = vx * nx + vy * ny + vz * nz;
        if (inward < 12) {
          vx += nx * (12 - inward);
          vy += ny * (12 - inward);
          vz += nz * (12 - inward);
        }
        surfaceAltitude = MIN_AIRBORNE_CLEARANCE;
      }
    }
  }

  return {
    position: { x: px, y: py, z: pz },
    velocity: { x: vx, y: vy, z: vz },
    quaternion: q,
    angularVelocity: { x: ax, y: ay, z: az },
    boostEnergy,
    isBoosting,
    speed: Math.hypot(vx, vy, vz),
    nearestPlanetId: nearestPlanet ? nearestPlanet.id : null,
    surfaceAltitude,
    inAtmosphere,
    atmosphereFactor,
    gravityPull,
    surfaceWarning,
  };
}
