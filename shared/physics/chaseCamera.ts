import { samplePlanetSurfaceRadius } from '../math/noise';
import type { PlanetConfig } from '../types/game';
import { rotateVecByQuat, type QuatLike, type Vec3Like } from './flightPhysics';

export interface CameraObstacleSphere {
  x: number;
  y: number;
  z: number;
  radius: number;
}

export interface HybridChaseCameraState {
  position: Vec3Like;
  lookAt: Vec3Like;
  up: Vec3Like;
  orientation: QuatLike;
  fov: number;
  distance: number;
  collisionPullIn: number; // 0..1 smoothed obstruction pull-in factor
  orbitYaw: number; // Optional user touch-drag orbit offset (radians)
  orbitPitch: number;
  turnLagX: number;
  turnLagY: number;
}

export interface HybridChaseCameraInput {
  shipPos: Vec3Like;
  shipQuat: QuatLike;
  shipVel: Vec3Like;
  speed: number;
  maxSpeed: number;
  boostSpeed: number;
  isBoosting: boolean;
  yawInput: number;
  pitchInput: number;
  strafeX: number;
  strafeY: number;
  turnIntensity: number; // 0..1 from dynamic banking
  visualBankRad: number; // Visual bank angle in radians
  surfaceAltitude: number;
  atmosphereFactor: number; // 0..1
  inAtmosphere: boolean;
  lockedTargetPos: Vec3Like | null;
  manualOrbitActive: boolean;
  orbitDeltaYaw: number;
  orbitDeltaPitch: number;
  isCompactViewport: boolean;
  planets: readonly PlanetConfig[];
  obstacleSpheres: readonly CameraObstacleSphere[];
}

function quatNormalize(q: QuatLike): QuatLike {
  const len = Math.hypot(q.x, q.y, q.z, q.w) || 1;
  return { x: q.x / len, y: q.y / len, z: q.z / len, w: q.w / len };
}

function quatMultiply(a: QuatLike, b: QuatLike): QuatLike {
  return {
    x: a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y,
    y: a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x,
    z: a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w,
    w: a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z,
  };
}

function quatFromAxisAngle(ax: number, ay: number, az: number, angle: number): QuatLike {
  const half = angle * 0.5;
  const s = Math.sin(half);
  return { x: ax * s, y: ay * s, z: az * s, w: Math.cos(half) };
}

/** Shortest-path spherical linear interpolation (prevents 360° flip discontinuities) */
export function quatSlerp(a: QuatLike, b: QuatLike, t: number): QuatLike {
  let bx = b.x;
  let by = b.y;
  let bz = b.z;
  let bw = b.w;
  let dot = a.x * bx + a.y * by + a.z * bz + a.w * bw;
  if (dot < 0) {
    dot = -dot;
    bx = -bx;
    by = -by;
    bz = -bz;
    bw = -bw;
  }
  if (dot > 0.9995) {
    return quatNormalize({
      x: a.x + (bx - a.x) * t,
      y: a.y + (by - a.y) * t,
      z: a.z + (bz - a.z) * t,
      w: a.w + (bw - a.w) * t,
    });
  }
  const theta0 = Math.acos(Math.min(1, Math.max(-1, dot)));
  const theta = theta0 * t;
  const sinTheta = Math.sin(theta);
  const sinTheta0 = Math.sin(theta0);
  const s0 = Math.cos(theta) - (dot * sinTheta) / sinTheta0;
  const s1 = sinTheta / sinTheta0;
  return quatNormalize({
    x: s0 * a.x + s1 * bx,
    y: s0 * a.y + s1 * by,
    z: s0 * a.z + s1 * bz,
    w: s0 * a.w + s1 * bw,
  });
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function damp(current: number, target: number, lambda: number, dt: number): number {
  return current + (target - current) * (1 - Math.exp(-lambda * dt));
}

export function createInitialChaseCameraState(
  shipPos: Vec3Like,
  shipQuat: QuatLike
): HybridChaseCameraState {
  const offset = rotateVecByQuat({ x: 0, y: 4.5, z: 15.2 }, shipQuat);
  const forward = rotateVecByQuat({ x: 0, y: 1.0, z: -48 }, shipQuat);
  const up = rotateVecByQuat({ x: 0, y: 1, z: 0 }, shipQuat);
  return {
    position: {
      x: shipPos.x + offset.x,
      y: shipPos.y + offset.y,
      z: shipPos.z + offset.z,
    },
    lookAt: {
      x: shipPos.x + forward.x,
      y: shipPos.y + forward.y,
      z: shipPos.z + forward.z,
    },
    up,
    orientation: quatNormalize(shipQuat),
    fov: 60,
    distance: 15.2,
    collisionPullIn: 0,
    orbitYaw: 0,
    orbitPitch: 0,
    turnLagX: 0,
    turnLagY: 0,
  };
}

/**
 * Ray-sphere intersection fraction t in [0, 1] along segment A -> B.
 * Returns null if no obstruction lies strictly between ship and desired camera position.
 */
function segmentSphereHitFraction(
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
  cx: number,
  cy: number,
  cz: number,
  radius: number
): number | null {
  const dx = bx - ax;
  const dy = by - ay;
  const dz = bz - az;
  const lenSq = dx * dx + dy * dy + dz * dz;
  if (lenSq < 1e-6) return null;

  const fx = ax - cx;
  const fy = ay - cy;
  const fz = az - cz;

  const b = 2 * (fx * dx + fy * dy + fz * dz);
  const c = fx * fx + fy * fy + fz * fz - radius * radius;
  const disc = b * b - 4 * lenSq * c;
  if (disc < 0) return null;

  const sqrtDisc = Math.sqrt(disc);
  const t1 = (-b - sqrtDisc) / (2 * lenSq);
  const t2 = (-b + sqrtDisc) / (2 * lenSq);

  if (t1 >= 0.02 && t1 <= 1.0) return t1;
  if (t2 >= 0.02 && t2 <= 1.0 && t1 < 0) return 0.28; // Endpoint inside sphere -> pull in safely
  return null;
}

/**
 * Pure Hybrid Dynamic Third-Person Chase Camera solver:
 * - Independently damped 360° quaternion tracking (zero gimbal flipping)
 * - Cinematic turn lead-lag that intensifies smoothly on sharp turns
 * - Speed- & boost-responsive distance pullback and moderate FOV widening (58°–78°)
 * - Planetary approach & atmospheric entry scale framing
 * - Combat target-lock soft framing bias
 * - Full planet terrain, space station, and obstacle collision avoidance
 * - Optional non-interfering manual touch orbit with smooth auto-recenter
 */
export function stepHybridChaseCamera(
  state: HybridChaseCameraState,
  input: HybridChaseCameraInput,
  rawDt: number
): HybridChaseCameraState {
  const dt = clamp(rawDt, 0.0001, 0.05);

  // 1. Optional manual touch-orbit offset (smoothly auto-recenters once released)
  let orbitYaw = state.orbitYaw;
  let orbitPitch = state.orbitPitch;
  if (input.manualOrbitActive) {
    orbitYaw = clamp(orbitYaw + input.orbitDeltaYaw, -Math.PI * 0.72, Math.PI * 0.72);
    orbitPitch = clamp(orbitPitch + input.orbitDeltaPitch, -0.55, 0.75);
  } else {
    orbitYaw = damp(orbitYaw, 0, 4.6, dt);
    orbitPitch = damp(orbitPitch, 0, 4.6, dt);
    if (Math.abs(orbitYaw) < 0.001) orbitYaw = 0;
    if (Math.abs(orbitPitch) < 0.001) orbitPitch = 0;
  }

  // 2. Rotation-aware independently damped camera orientation (full 360° slerp, no flips)
  // During sharp maneuvers, camera orientation lags slightly behind for cinematic weight while staying responsive
  const sharpFactor = clamp((input.turnIntensity - 0.35) / 0.65, 0, 1);
  const rotFollowRate = 8.4 - sharpFactor * 2.6;
  const baseOrientation = quatSlerp(
    state.orientation,
    input.shipQuat,
    1 - Math.exp(-rotFollowRate * dt)
  );

  // Subtle camera roll echo (~16% of dynamic visual banking) enhances turn immersion without disorienting
  const bankEchoQuat = quatFromAxisAngle(0, 0, 1, input.visualBankRad * 0.16);
  const orbitQuat = quatMultiply(
    quatFromAxisAngle(0, 1, 0, orbitYaw),
    quatFromAxisAngle(1, 0, 0, orbitPitch)
  );
  const effectiveQuat = quatNormalize(
    quatMultiply(quatMultiply(baseOrientation, bankEchoQuat), orbitQuat)
  );

  // 3. Speed-, Boost-, and Planet-Scale-Responsive Distance & FOV
  const speedRatio = clamp(input.speed / Math.max(1, input.maxSpeed), 0, 1.5);
  const boostRatio = clamp(input.speed / Math.max(1, input.boostSpeed), 0, 1);

  // Planetary approach framing: subtly pulls camera back & raises elevation to showcase massive planetary horizons
  const planetApproachT =
    input.surfaceAltitude < 950
      ? clamp(1 - input.surfaceAltitude / 950, 0, 1)
      : 0;
  const nearSurfaceLift = planetApproachT * 2.1 + input.atmosphereFactor * 1.1;

  // Compact mobile landscape screens get a slightly tighter base distance so the hero ship reads powerfully between controls
  const baseDist = input.isCompactViewport ? 14.0 : 15.0;
  const targetDist =
    baseDist +
    Math.min(3.4, speedRatio * 2.4) +
    (input.isBoosting ? 3.8 : 0) +
    planetApproachT * 1.6;
  const smoothedDist = damp(state.distance, targetDist, input.isBoosting ? 4.8 : 5.6, dt);

  // Moderate, natural FOV progression (never distorted fish-eye)
  const targetFov = clamp(
    58 +
      boostRatio * 12 +
      (input.isBoosting ? 6.5 : 0) +
      planetApproachT * 2.5,
    56,
    78
  );
  const nextFov = damp(state.fov, targetFov, input.isBoosting ? 4.8 : 5.4, dt);

  // 4. Cinematic Turning Frame Offset (ship shifts gracefully in frame on sharp turns)
  // Positive yawInput = turning left (-X), so camera lags slightly right (+X) and looks ahead left (-X)
  const targetLagX =
    input.yawInput * (1.2 + sharpFactor * 2.15) - input.strafeX * 1.35;
  const targetLagY =
    -input.pitchInput * (0.85 + sharpFactor * 1.15) - input.strafeY * 0.85;
  const nextLagX = damp(state.turnLagX, targetLagX, 6.2, dt);
  const nextLagY = damp(state.turnLagY, targetLagY, 6.2, dt);

  const localOffset: Vec3Like = {
    x: nextLagX,
    y: 4.15 + nearSurfaceLift + nextLagY,
    z: smoothedDist,
  };
  const worldOffset = rotateVecByQuat(localOffset, effectiveQuat);
  const idealCamPos: Vec3Like = {
    x: input.shipPos.x + worldOffset.x,
    y: input.shipPos.y + worldOffset.y,
    z: input.shipPos.z + worldOffset.z,
  };

  // 5. Camera Collision Avoidance (Planets with exact terrain surface, Stations, Asteroids)
  let minSafeFraction = 1.0;

  // Check ray from ship -> ideal camera against station & asteroid obstacle spheres
  for (const obs of input.obstacleSpheres) {
    const hitT = segmentSphereHitFraction(
      input.shipPos.x,
      input.shipPos.y,
      input.shipPos.z,
      idealCamPos.x,
      idealCamPos.y,
      idealCamPos.z,
      obs.x,
      obs.y,
      obs.z,
      obs.radius + 4.5
    );
    if (hitT !== null) {
      minSafeFraction = Math.min(minSafeFraction, Math.max(0.38, hitT - 0.08));
    }
  }

  const targetPullIn = 1 - minSafeFraction;
  const nextPullIn = damp(
    state.collisionPullIn,
    targetPullIn,
    targetPullIn > state.collisionPullIn ? 18.0 : 4.2,
    dt
  );
  const smoothedSafeFraction = clamp(1 - nextPullIn, 0.35, 1.0);

  // Anchor directly to shipPos + damped local/pull-in offset (zero longitudinal world-space lag = zero forward/backward ship jitter!)
  let resolvedCamX = input.shipPos.x + worldOffset.x * smoothedSafeFraction;
  let resolvedCamY = input.shipPos.y + worldOffset.y * smoothedSafeFraction;
  let resolvedCamZ = input.shipPos.z + worldOffset.z * smoothedSafeFraction;

  // Enforce strict clearance above every planetary surface (never clips terrain!)
  for (const planet of input.planets) {
    const dx = resolvedCamX - planet.position[0];
    const dy = resolvedCamY - planet.position[1];
    const dz = resolvedCamZ - planet.position[2];
    const dist = Math.hypot(dx, dy, dz);
    const maxTerrainReach = planet.radius + planet.terrainHeight + 40;
    if (dist < maxTerrainReach && dist > 1e-4) {
      const nx = dx / dist;
      const ny = dy / dist;
      const nz = dz / dist;
      const { surfaceRadius } = samplePlanetSurfaceRadius(
        nx,
        ny,
        nz,
        planet.radius,
        planet.terrainHeight,
        planet.biome,
        planet.seed,
        planet.hasOcean
      );
      const minCamRadius = surfaceRadius + 14;
      if (dist < minCamRadius) {
        resolvedCamX = planet.position[0] + nx * minCamRadius;
        resolvedCamY = planet.position[1] + ny * minCamRadius;
        resolvedCamZ = planet.position[2] + nz * minCamRadius;
      }
    }
  }

  const nextPos: Vec3Like = {
    x: resolvedCamX,
    y: resolvedCamY,
    z: resolvedCamZ,
  };

  // 6. Look-Ahead Target + Subtle Combat Target-Lock Framing Assistance
  const baseLookLocal: Vec3Like = {
    x: -nextLagX * 1.6,
    y: 1.2 - nextLagY * 1.4 + planetApproachT * 0.65,
    z: -48,
  };
  const lookVec = rotateVecByQuat(baseLookLocal, effectiveQuat);
  let targetLookX = input.shipPos.x + lookVec.x;
  let targetLookY = input.shipPos.y + lookVec.y;
  let targetLookZ = input.shipPos.z + lookVec.z;

  // Soft combat target framing: gently pulls camera sightline ~14% toward locked enemy without overriding aim
  if (input.lockedTargetPos && !input.manualOrbitActive) {
    const tx = input.lockedTargetPos.x - input.shipPos.x;
    const ty = input.lockedTargetPos.y - input.shipPos.y;
    const tz = input.lockedTargetPos.z - input.shipPos.z;
    const tDist = Math.hypot(tx, ty, tz);
    if (tDist > 15 && tDist < 1200) {
      const normX = (tx / tDist) * 48;
      const normY = (ty / tDist) * 48;
      const normZ = (tz / tDist) * 48;
      targetLookX += (input.shipPos.x + normX - targetLookX) * 0.14;
      targetLookY += (input.shipPos.y + normY - targetLookY) * 0.14;
      targetLookZ += (input.shipPos.z + normZ - targetLookZ) * 0.14;
    }
  }

  const nextLook: Vec3Like = {
    x: targetLookX,
    y: targetLookY,
    z: targetLookZ,
  };

  const nextUp = rotateVecByQuat({ x: 0, y: 1, z: 0 }, effectiveQuat);

  return {
    position: nextPos,
    lookAt: nextLook,
    up: nextUp,
    orientation: baseOrientation,
    fov: nextFov,
    distance: smoothedDist,
    collisionPullIn: nextPullIn,
    orbitYaw,
    orbitPitch,
    turnLagX: nextLagX,
    turnLagY: nextLagY,
  };
}
