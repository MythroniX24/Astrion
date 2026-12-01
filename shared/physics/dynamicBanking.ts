export interface DynamicBankingState {
  /** Current visual bank angle in radians (-PI/2 .. +PI/2), strictly visual & separate from physics quaternion */
  angleRad: number;
  /** Current visual bank angle in degrees (-90 .. +90) */
  angleDeg: number;
  /** Current angular velocity of visual banking (rad/s) for spring-damped motion */
  velocityRad: number;
  /** Normalized turn intensity (0..1) used by camera & visual effects */
  turnIntensity: number;
}

export interface DynamicBankingInput {
  /** Steering yaw input (-1 right .. +1 left) */
  yawInput: number;
  /** Actual normalized yaw angular velocity (-1..1) */
  yawRateNorm: number;
  /** Optional lateral strafe contribution (-1 left .. +1 right) */
  strafeX: number;
  /** Normalized speed ratio (0..1.5) */
  speedRatio: number;
  /** Whether afterburner boost is active */
  isBoosting: boolean;
  /** Whether player is actively commanding manual roll (reduces artificial bank conflict) */
  manualRollActive: boolean;
}

export const MAX_VISUAL_BANK_DEG = 90;
const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;

export function createInitialBankingState(): DynamicBankingState {
  return {
    angleRad: 0,
    angleDeg: 0,
    velocityRad: 0,
    turnIntensity: 0,
  };
}

/**
 * Maps turn intensity (0..1) onto the calibrated visual tilt curve:
 * - Light turn   (0.15..0.35):  5° – 15°
 * - Medium turn  (0.35..0.65): 15° – 35°
 * - Sharp turn   (0.65..0.88): 35° – 60°
 * - Extreme turn (0.88..1.00): 60° – 90° (hard capped at 90°)
 * Tiny micro-corrections (< 0.04) stay calm so small thumb nudges never twitch the ship.
 */
export function computeTargetBankDegrees(
  signedTurnSignal: number,
  speedRatio: number,
  isBoosting: boolean
): number {
  const absTurn = Math.min(1, Math.abs(signedTurnSignal));
  if (absTurn <= 0.04) return 0;

  // Piecewise smooth progression calibrated to the exact banking tiers
  let baseDeg = 0;
  if (absTurn <= 0.35) {
    const t = (absTurn - 0.04) / (0.35 - 0.04);
    baseDeg = 2 + t * t * 13; // ~5° at 0.18, 15° at 0.35
  } else if (absTurn <= 0.65) {
    const t = (absTurn - 0.35) / (0.65 - 0.35);
    baseDeg = 15 + t * 20; // 15° -> 35°
  } else if (absTurn <= 0.88) {
    const t = (absTurn - 0.65) / (0.88 - 0.65);
    baseDeg = 35 + t * 25; // 35° -> 60°
  } else {
    const t = (absTurn - 0.88) / (1.0 - 0.88);
    baseDeg = 60 + t * 26; // 60° -> 86° at full deflection
  }

  // High-speed & boost maneuvers unlock the full 60°–90° extreme banking envelope
  const speedScale = 0.82 + Math.min(0.26, Math.max(0, speedRatio) * 0.22);
  const boostBonus = isBoosting && absTurn > 0.72 ? 1.12 : 1.0;
  const clampedDeg = Math.min(MAX_VISUAL_BANK_DEG, baseDeg * speedScale * boostBonus);

  return Math.sign(signedTurnSignal) * clampedDeg;
}

/**
 * Advances the decoupled visual spacecraft banking state with smooth second-order
 * spring-damped interpolation so turns feel weighty, cinematic, and cleanly return
 * to neutral when steering settles — never distorting actual physics orientation.
 */
export function stepDynamicBanking(
  state: DynamicBankingState,
  input: DynamicBankingInput,
  rawDt: number
): DynamicBankingState {
  const dt = Math.min(Math.max(rawDt, 0.0001), 0.05);

  // Combine yaw command, physical yaw angular momentum, and gentle lateral strafe tilt
  // Positive yaw (+1, turning left) banks ship left (+Z roll in Three.js -Z forward convention)
  let rawSignal = input.yawInput * 0.68 + input.yawRateNorm * 0.32 - input.strafeX * 0.24;
  rawSignal = Math.max(-1, Math.min(1, rawSignal));

  // If pilot is actively applying manual roll, scale back visual banking so it never fights manual roll
  if (input.manualRollActive) {
    rawSignal *= 0.22;
  }

  const targetDeg = computeTargetBankDegrees(rawSignal, input.speedRatio, input.isBoosting);
  const targetRad = targetDeg * DEG_TO_RAD;

  // Critically-damped spring interpolation: snappier engagement into turns, silky neutral recovery
  const isReturning = Math.abs(targetRad) < Math.abs(state.angleRad);
  const stiffness = isReturning ? 30 : 42;
  const damping = isReturning ? 11.2 : 12.6;

  const accel = (targetRad - state.angleRad) * stiffness - state.velocityRad * damping;
  let nextVel = state.velocityRad + accel * dt;
  let nextAngle = state.angleRad + nextVel * dt;

  // Enforce strict ±90° visual banking limit
  const maxRad = MAX_VISUAL_BANK_DEG * DEG_TO_RAD;
  if (nextAngle > maxRad) {
    nextAngle = maxRad;
    if (nextVel > 0) nextVel = 0;
  } else if (nextAngle < -maxRad) {
    nextAngle = -maxRad;
    if (nextVel < 0) nextVel = 0;
  }

  // Settle cleanly to exact zero when virtually neutral
  if (Math.abs(targetRad) < 0.001 && Math.abs(nextAngle) < 0.002 && Math.abs(nextVel) < 0.01) {
    nextAngle = 0;
    nextVel = 0;
  }

  return {
    angleRad: nextAngle,
    angleDeg: nextAngle * RAD_TO_DEG,
    velocityRad: nextVel,
    turnIntensity: Math.min(1, Math.abs(rawSignal)),
  };
}
