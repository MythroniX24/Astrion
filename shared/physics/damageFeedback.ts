export interface HullDamageFeedback {
  /** Normalized combat damage severity 0 (healthy) .. 1 (critical/near-destruction) */
  severity: number;
  /** Continuous camera instability shake amplitude in world units */
  cameraShakeAmp: number;
  /** Radial screen-edge chromatic aberration UV offset for WebGL post-processing */
  chromaticOffset: number;
  /** CSS screen-edge RGB chromatic split offset in pixels */
  hudChromaPx: number;
  /** Subtle HUD jitter amplitude in pixels during heavy/critical damage */
  hudShakePx: number;
  /** Crimson screen-edge combat vignette opacity (0..0.72) */
  vignetteOpacity: number;
  /** Heartbeat alarm pulse duration in milliseconds (faster at critical hull) */
  pulseDurationMs: number;
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

/**
 * Pure, deterministic combat damage feedback calculator.
 * Intensifies visual shake and screen-edge chromatic aberration progressively
 * as the ship's hull percentage drops below 75%, plus instantaneous hit-impact spikes.
 */
export function computeDamageFeedback(
  hullPct: number,
  hitImpact = 0
): HullDamageFeedback {
  const clampedHull = Math.max(0, Math.min(100, hullPct));
  const impact = clamp01(hitImpact);

  // Subtle onset below 75% hull, escalating noticeably below 50% and sharply below 30%
  const rawHullDamage = clamp01((75 - clampedHull) / 75);
  const curvedHull = Math.pow(rawHullDamage, 1.32);

  // Blend sustained hull stress with transient hit impact spike
  const severity = clamp01(
    Math.max(curvedHull, impact * 0.85) + curvedHull * impact * 0.35
  );

  // Smoothly ramp shake and chromatic aberration intensity with severity
  const cameraShakeAmp = severity > 0.01 ? 0.03 + Math.pow(severity, 1.45) * 0.42 : 0;
  const chromaticOffset = severity > 0.01 ? 0.0008 + Math.pow(severity, 1.25) * 0.0115 : 0;
  const hudChromaPx = severity > 0.01 ? Number((0.6 + Math.pow(severity, 1.18) * 4.4).toFixed(2)) : 0;
  const hudShakePx = severity > 0.08 ? Number((Math.pow(severity, 1.35) * 3.8).toFixed(2)) : 0;
  const vignetteOpacity = severity > 0.01 ? Number((0.06 + Math.pow(severity, 1.1) * 0.62).toFixed(3)) : 0;
  const pulseDurationMs = Math.round(1450 - severity * 1020);

  return {
    severity: Number(severity.toFixed(4)),
    cameraShakeAmp: Number(cameraShakeAmp.toFixed(4)),
    chromaticOffset: Number(chromaticOffset.toFixed(5)),
    hudChromaPx,
    hudShakePx,
    vignetteOpacity,
    pulseDurationMs,
  };
}
