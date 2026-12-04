import React, { useEffect, useRef, useState } from 'react';
import type { TouchInputState } from '../engine/astrionEngine';

interface MobileTouchControlsProps {
  touchInput: TouchInputState;
  isShipDamaged: boolean;
  isBoosting: boolean;
  weaponHeat: number;
  surfaceWarning: boolean;
  hullPct: number;
  targetThrottle: number;
  onOpenRepair: () => void;
}

/**
 * Applies a clean circular deadzone and smooth non-linear response curve so
 * subtle thumb adjustments give surgical steering while full deflection reaches 100%.
 */
function shapeAnalogAxis(raw: number, deadzone = 0.08): number {
  const abs = Math.abs(raw);
  if (abs <= deadzone) return 0;
  const norm = Math.min(1, (abs - deadzone) / (1 - deadzone));
  return Math.sign(raw) * Math.pow(norm, 1.42);
}

export const MobileTouchControls: React.FC<MobileTouchControlsProps> = ({
  touchInput,
  isShipDamaged,
  isBoosting,
  weaponHeat,
  surfaceWarning,
  hullPct,
  targetThrottle,
  onOpenRepair,
}) => {
  const [steerKnob, setSteerKnob] = useState({ x: 0, y: 0 });
  const [steerBaseOffset, setSteerBaseOffset] = useState({ x: 0, y: 0 });
  const [steerActive, setSteerActive] = useState(false);
  const [boostActive, setBoostActive] = useState(false);
  const [brakeActive, setBrakeActive] = useState(false);
  const [fireActive, setFireActive] = useState(false);
  const [rollDir, setRollDir] = useState<0 | 1 | -1>(0);
  const [sliderPct, setSliderPct] = useState<number>(
    Math.round((touchInput.throttleSlider ?? 0.15) * 100)
  );
  const [isThrottleAnimating, setIsThrottleAnimating] = useState(false);

  const steerPointerId = useRef<number | null>(null);
  const throttlePointerId = useRef<number | null>(null);
  const steerHomeBoxRef = useRef<HTMLDivElement | null>(null);
  const steerOrigin = useRef({ x: 0, y: 0, maxR: 38 });
  const throttleTrackRef = useRef<HTMLDivElement | null>(null);

  // Smooth animated throttle refs for click-anywhere / drag glide
  const currentThrottleNormRef = useRef<number>(touchInput.throttleSlider ?? 0.15);
  const targetThrottleNormRef = useRef<number>(touchInput.throttleSlider ?? 0.15);
  const throttleRafRef = useRef<number | null>(null);

  // Sync internal animated throttle state if external keyboard/brake changes targetThrottle while idle
  useEffect(() => {
    if (throttlePointerId.current === null && throttleRafRef.current === null) {
      const extNorm =
        touchInput.throttleSlider !== null
          ? touchInput.throttleSlider
          : Math.max(0, Math.min(1, targetThrottle / 100));
      currentThrottleNormRef.current = extNorm;
      targetThrottleNormRef.current = extNorm;
      setSliderPct(Math.round(extNorm * 100));
    }
  }, [targetThrottle, touchInput.throttleSlider]);

  useEffect(() => {
    return () => {
      if (throttleRafRef.current !== null) {
        cancelAnimationFrame(throttleRafRef.current);
      }
    };
  }, []);

  const startThrottleAnimationTo = (targetNorm: number) => {
    const clampedTarget = Math.max(0, Math.min(1, targetNorm));
    targetThrottleNormRef.current = clampedTarget;
    setIsThrottleAnimating(true);

    if (throttleRafRef.current !== null) return;

    let lastTime = performance.now();
    const step = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.004, (now - lastTime) / 1000));
      lastTime = now;

      const cur = currentThrottleNormRef.current;
      const tgt = targetThrottleNormRef.current;
      const diff = tgt - cur;

      if (Math.abs(diff) <= 0.0025) {
        currentThrottleNormRef.current = tgt;
        touchInput.throttleSlider = tgt;
        setSliderPct(Math.round(tgt * 100));
        setIsThrottleAnimating(false);
        throttleRafRef.current = null;
        return;
      }

      // Smooth exponential spring glide (~180ms settle time)
      const alpha = 1 - Math.exp(-18 * dt);
      const next = cur + diff * alpha;
      currentThrottleNormRef.current = next;
      touchInput.throttleSlider = next;
      setSliderPct(Math.round(next * 100));
      throttleRafRef.current = requestAnimationFrame(step);
    };

    throttleRafRef.current = requestAnimationFrame(step);
  };

  const displayedThrottle =
    throttlePointerId.current !== null || isThrottleAnimating ? sliderPct : targetThrottle;
  const warningActive = surfaceWarning || hullPct <= 30;

  // --- DYNAMIC FLOATING LEFT STEERING JOYSTICK (Pure Analog Pitch & Yaw) ---
  // If the user clicks/touches near or slightly outside the joystick ring (including to the right),
  // the joystick dynamically centers its base at that point so missed clicks still register seamlessly!
  const updateSteer = (cx: number, cy: number) => {
    const dx = cx - steerOrigin.current.x;
    const dy = cy - steerOrigin.current.y;
    const maxR = steerOrigin.current.maxR;
    const dist = Math.hypot(dx, dy);
    const scale = dist > maxR ? maxR / dist : 1;
    const kx = dx * scale;
    const ky = dy * scale;
    setSteerKnob({ x: kx, y: ky });
    touchInput.lookX = shapeAnalogAxis(kx / maxR, 0.08);
    touchInput.lookY = shapeAnalogAxis(ky / maxR, 0.08);
  };

  const onSteerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Synthetic pointer events in headless tests may not have an active pointerId
    }
    steerPointerId.current = e.pointerId;
    setSteerActive(true);

    const homeEl = steerHomeBoxRef.current ?? e.currentTarget;
    const rect = homeEl.getBoundingClientRect();
    const homeCx = rect.left + rect.width / 2;
    const homeCy = rect.top + rect.height / 2;
    const maxR = rect.width * 0.31;

    // Calculate pointer offset from the home joystick center
    const rawOffsetX = e.clientX - homeCx;
    const rawOffsetY = e.clientY - homeCy;
    const offsetDist = Math.hypot(rawOffsetX, rawOffsetY);

    // If user clicked outside the inner central dead-radius (e.g. near the rim or slightly outside to the right),
    // dynamically shift the joystick base toward the click point (up to maxBaseShift) so the click never misses!
    const innerSnapRadius = maxR * 0.65;
    const maxBaseShift = 38;
    let baseShiftX = 0;
    let baseShiftY = 0;

    if (offsetDist > innerSnapRadius) {
      // Shift the base so the pointer lands comfortably inside the active ring
      const desiredShift = Math.min(maxBaseShift, offsetDist - innerSnapRadius * 0.35);
      baseShiftX = (rawOffsetX / offsetDist) * desiredShift;
      baseShiftY = (rawOffsetY / offsetDist) * desiredShift;
    }

    setSteerBaseOffset({ x: baseShiftX, y: baseShiftY });
    steerOrigin.current = {
      x: homeCx + baseShiftX,
      y: homeCy + baseShiftY,
      maxR,
    };
    updateSteer(e.clientX, e.clientY);
  };

  const onSteerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (steerPointerId.current !== e.pointerId) return;
    updateSteer(e.clientX, e.clientY);
  };

  const onSteerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (steerPointerId.current !== e.pointerId) return;
    steerPointerId.current = null;
    setSteerActive(false);
    setSteerKnob({ x: 0, y: 0 });
    setSteerBaseOffset({ x: 0, y: 0 });
    touchInput.lookX = 0;
    touchInput.lookY = 0;
  };

  // --- INDEPENDENT VERTICAL THROTTLE SLIDER (Click-Anywhere Smooth Animation & Drag 0–100%) ---
  const computeThrottleNormFromClientY = (clientY: number): number => {
    const el = throttleTrackRef.current;
    if (!el) return currentThrottleNormRef.current;
    const rect = el.getBoundingClientRect();
    return Math.max(0, Math.min(1, 1 - (clientY - rect.top) / Math.max(1, rect.height)));
  };

  const onThrottleDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore synthetic pointer capture error
    }
    throttlePointerId.current = e.pointerId;
    const targetNorm = computeThrottleNormFromClientY(e.clientY);
    startThrottleAnimationTo(targetNorm);
  };

  const onThrottleMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (throttlePointerId.current !== e.pointerId) return;
    const targetNorm = computeThrottleNormFromClientY(e.clientY);
    startThrottleAnimationTo(targetNorm);
  };

  const onThrottleUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (throttlePointerId.current !== e.pointerId) return;
    throttlePointerId.current = null;
  };

  // Weapon heat perimeter arc on Fire button
  const fireHeatR = 39;
  const fireHeatCirc = 2 * Math.PI * fireHeatR;
  const fireHeatOffset = fireHeatCirc * (1 - Math.min(100, weaponHeat) / 100);

  return (
    <div className="pointer-events-none fixed inset-0 z-15 touch-none select-none">
      {/* =====================================================================
          BOTTOM-LEFT FLIGHT CLUSTER:
          Dynamic Floating Left Directional Steering Joystick (Pitch & Yaw) + Hexagonal LVL Indicator
      ====================================================================== */}
      <div className="hud-scale-bl pointer-events-auto absolute bottom-2.5 left-2.5 sm:bottom-5 sm:left-5">
        <div className="animate-hud-enter-bottom flex items-end gap-2.5 sm:gap-3.5">
          {/* LEFT DIRECTIONAL STEERING JOYSTICK WITH EXPANDED DYNAMIC CAPTURE ZONE */}
          <div
            ref={steerHomeBoxRef}
            className="relative flex h-[104px] w-[104px] items-center justify-center sm:h-[136px] sm:w-[136px]"
          >
            {/* Expanded Dynamic Touch/Click Capture Zone around Joystick (catches slightly missed clicks to the right/sides) */}
            <div
              onPointerDown={onSteerDown}
              onPointerMove={onSteerMove}
              onPointerUp={onSteerUp}
              onPointerCancel={onSteerUp}
              onLostPointerCapture={onSteerUp}
              role="slider"
              aria-label="Spaceship Steering Joystick (Pitch and Yaw)"
              aria-valuenow={Math.round(touchInput.lookX * 100)}
              className="absolute -top-7 -right-8 -bottom-5 -left-5 z-10 cursor-pointer rounded-full sm:-top-9 sm:-right-10 sm:-bottom-6 sm:-left-6"
            />

            {/* Dynamically Positioned Visual Joystick Base + Thumbstick */}
            <div
              className="pointer-events-none relative flex h-full w-full items-center justify-center"
              style={{
                transform: `translate(${steerBaseOffset.x}px, ${steerBaseOffset.y}px)`,
                transition: steerActive
                  ? 'transform 65ms cubic-bezier(0.22, 1, 0.36, 1)'
                  : 'transform 180ms cubic-bezier(0.22, 1, 0.36, 1)',
              }}
            >
              <svg
                viewBox="0 0 140 140"
                className={`pointer-events-none absolute inset-0 h-full w-full ${
                  steerActive ? 'sci-glow-strong' : 'sci-glow'
                }`}
                aria-hidden="true"
              >
                <circle cx="70" cy="70" r="64" fill="rgba(4, 15, 30, 0.72)" stroke="#00e5ff" strokeWidth="2.1" />
                <circle cx="70" cy="70" r="57.5" fill="none" stroke="#00e5ff" strokeOpacity="0.34" strokeWidth="1.2" />
                <circle
                  cx="70"
                  cy="70"
                  r="61"
                  fill="none"
                  stroke="#7ef8ff"
                  strokeWidth="2.6"
                  strokeDasharray="34 62"
                  strokeLinecap="round"
                />
                {/* Crisp white directional pitch & yaw chevrons */}
                <polyline points="63,25 70,18 77,25" fill="none" stroke="#ffffff" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
                <polyline points="63,115 70,122 77,115" fill="none" stroke="#ffffff" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
                <polyline points="25,63 18,70 25,77" fill="none" stroke="#ffffff" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
                <polyline points="115,63 122,70 115,77" fill="none" stroke="#ffffff" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
              </svg>

              {/* Draggable analog thumbstick */}
              <div
                className={`pointer-events-none h-[38px] w-[38px] rounded-full border-2 sm:h-[48px] sm:w-[48px] ${
                  steerActive
                    ? 'border-[#8cf8ff] bg-[#1e4a7a]/85 shadow-[0_0_14px_rgba(0,229,255,0.6)]'
                    : 'border-white/75 bg-[#2d4566]/78 shadow-[0_0_8px_rgba(0,229,255,0.28)]'
                }`}
                style={{
                  transform: `translate(${steerKnob.x}px, ${steerKnob.y}px)`,
                  transition: steerActive ? 'none' : 'transform 150ms cubic-bezier(0.22, 1, 0.36, 1)',
                }}
              />
            </div>
          </div>

          {/* HEXAGONAL REPAIR BAY BUTTON (Turns Danger Red when Ship is Damaged) */}
          <button
            type="button"
            tabIndex={-1}
            data-testid="hud-repair-btn"
            data-damaged={isShipDamaged ? 'true' : 'false'}
            onClick={(e) => {
              e.currentTarget.blur();
              onOpenRepair();
            }}
            title={isShipDamaged ? 'Ship Damaged — Open Repair Bay' : 'Open Repair Bay'}
            aria-label={isShipDamaged ? 'Ship Damaged, Open Repair Screen' : 'Open Repair Screen'}
            className={`sci-btn relative z-20 flex h-[52px] w-[48px] cursor-pointer flex-col items-center justify-center sm:h-[64px] sm:w-[58px] ${
              isShipDamaged ? 'animate-critical-pulse' : ''
            }`}
          >
            <svg
              viewBox="0 0 56 64"
              className={`pointer-events-none absolute inset-0 h-full w-full ${
                isShipDamaged ? 'sci-glow-red' : 'sci-glow'
              }`}
              aria-hidden="true"
            >
              <polygon
                points="28,2 54,16 54,48 28,62 2,48 2,16"
                fill={isShipDamaged ? 'rgba(135, 12, 34, 0.88)' : 'rgba(4, 15, 30, 0.78)'}
                stroke={isShipDamaged ? '#ff2e55' : '#00e5ff'}
                strokeWidth={isShipDamaged ? '2.6' : '2.2'}
                strokeLinejoin="round"
              />
              <polygon
                points="28,6 50,18 50,46 28,58 6,46 6,18"
                fill="none"
                stroke={isShipDamaged ? '#ff708c' : '#00e5ff'}
                strokeOpacity={isShipDamaged ? '0.45' : '0.25'}
                strokeWidth="0.9"
              />
            </svg>
            <span className="relative z-10 flex flex-col items-center justify-center gap-0.5">
              <svg
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke={isShipDamaged ? '#ffd4dc' : '#ffffff'}
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
                className="sm:h-[19px] sm:w-[19px]"
              >
                <path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z" />
              </svg>
              <span
                className={`font-display text-[8px] font-extrabold tracking-[0.08em] uppercase sm:text-[9px] ${
                  isShipDamaged ? 'text-[#ffd4dc]' : 'text-white'
                }`}
              >
                REPAIR
              </span>
            </span>
          </button>
        </div>
      </div>

      {/* =====================================================================
          BOTTOM-RIGHT FLIGHT & COMBAT CLUSTER (Clean Ergonomic Layout — No Right Joystick):
          Twin Roll CCW/CW, Boost, Brake/Warning (!), Fire Crosshair,
          and Far-Right Independent Vertical Throttle Slider
      ====================================================================== */}
      <div className="hud-scale-br pointer-events-auto absolute right-2 bottom-2.5 sm:right-4 sm:bottom-4">
        <div className="animate-hud-enter-bottom flex items-end gap-2 sm:gap-3">
          {/* ERGONOMIC MULTI-TOUCH ACTION CLUSTER */}
          <div className="flex flex-col items-end gap-2 sm:gap-2.5">
            {/* TOP PAIR: TWIN ROLL CCW & CW BUTTONS */}
            <div className="flex items-center gap-2 pr-1 sm:gap-2.5">
              <button
                type="button"
                tabIndex={-1}
                title="Roll Counter-Clockwise (Q)"
                aria-label="Roll Left Counter-Clockwise"
                onPointerDown={(e) => {
                  e.stopPropagation();
                  try {
                    e.currentTarget.setPointerCapture(e.pointerId);
                  } catch {
                    // Synthetic mouse events in some browsers do not register an active pointerId
                  }
                  touchInput.roll = 1;
                  setRollDir(1);
                }}
                onPointerUp={() => {
                  touchInput.roll = 0;
                  setRollDir(0);
                }}
                onPointerLeave={() => {
                  touchInput.roll = 0;
                  setRollDir(0);
                }}
                onPointerCancel={() => {
                  touchInput.roll = 0;
                  setRollDir(0);
                }}
                className={`sci-btn relative flex h-[38px] w-[38px] cursor-pointer items-center justify-center rounded-full border text-white sm:h-[46px] sm:w-[46px] ${
                  rollDir === 1
                    ? 'border-[#7ef8ff] bg-[#00a8ff]/35 sci-glow-strong'
                    : 'border-[#00e5ff]/65 bg-[#041226]/78 sci-glow'
                }`}
              >
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
                  <polyline points="3 3 3 8 8 8" />
                </svg>
              </button>

              <button
                type="button"
                tabIndex={-1}
                title="Roll Clockwise (E)"
                aria-label="Roll Right Clockwise"
                onPointerDown={(e) => {
                  e.stopPropagation();
                  try {
                    e.currentTarget.setPointerCapture(e.pointerId);
                  } catch {
                    // Ignore synthetic pointer capture error
                  }
                  touchInput.roll = -1;
                  setRollDir(-1);
                }}
                onPointerUp={() => {
                  touchInput.roll = 0;
                  setRollDir(0);
                }}
                onPointerLeave={() => {
                  touchInput.roll = 0;
                  setRollDir(0);
                }}
                onPointerCancel={() => {
                  touchInput.roll = 0;
                  setRollDir(0);
                }}
                className={`sci-btn relative flex h-[38px] w-[38px] cursor-pointer items-center justify-center rounded-full border text-white sm:h-[46px] sm:w-[46px] ${
                  rollDir === -1
                    ? 'border-[#7ef8ff] bg-[#00a8ff]/35 sci-glow-strong'
                    : 'border-[#00e5ff]/65 bg-[#041226]/78 sci-glow'
                }`}
              >
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M21 12a9 9 0 1 1-3-6.7L21 8" />
                  <polyline points="21 3 21 8 16 8" />
                </svg>
              </button>
            </div>

            {/* MIDDLE ROW: BOOST ROCKET BUTTON */}
            <div className="flex items-center justify-end pr-0.5">
              <button
                type="button"
                tabIndex={-1}
                title="Afterburner Boost (Shift)"
                aria-label="Activate Boost"
                onPointerDown={(e) => {
                  e.stopPropagation();
                  try {
                    e.currentTarget.setPointerCapture(e.pointerId);
                  } catch {
                    // Ignore synthetic pointer capture error
                  }
                  touchInput.boost = true;
                  setBoostActive(true);
                }}
                onPointerUp={() => {
                  touchInput.boost = false;
                  setBoostActive(false);
                }}
                onPointerLeave={() => {
                  touchInput.boost = false;
                  setBoostActive(false);
                }}
                onPointerCancel={() => {
                  touchInput.boost = false;
                  setBoostActive(false);
                }}
                className={`sci-btn relative flex h-[60px] w-[60px] cursor-pointer items-center justify-center rounded-full sm:h-[76px] sm:w-[76px] ${
                  boostActive || isBoosting ? 'animate-boost-pulse' : ''
                }`}
              >
                <svg
                  viewBox="0 0 84 84"
                  className={`pointer-events-none absolute inset-0 h-full w-full ${
                    boostActive || isBoosting ? 'sci-glow-strong' : 'sci-glow'
                  }`}
                  aria-hidden="true"
                >
                  <circle
                    cx="42"
                    cy="42"
                    r="38"
                    fill={boostActive || isBoosting ? 'rgba(0, 165, 255, 0.34)' : 'rgba(4, 15, 30, 0.78)'}
                    stroke={boostActive || isBoosting ? '#8cf8ff' : '#00e5ff'}
                    strokeWidth="2.2"
                  />
                  <circle
                    cx="42"
                    cy="42"
                    r="34"
                    fill="none"
                    stroke="#00e5ff"
                    strokeOpacity="0.55"
                    strokeWidth="2.4"
                    strokeDasharray="28 24"
                    strokeLinecap="round"
                  />
                </svg>
                <svg width="28" height="28" viewBox="0 0 32 32" fill="none" className="relative z-10 sm:h-[34px] sm:w-[34px]">
                  <path
                    d="M25.5 6.5C21 6.5 15.5 8.5 12 12L8.5 15.5L16.5 23.5L20 20C23.5 16.5 25.5 11 25.5 6.5Z"
                    fill="#ffffff"
                  />
                  <path d="M12 12L7.5 11.5L5.5 15.5L9.5 16.5Z" fill="#cfefff" />
                  <path d="M20 20L20.5 24.5L16.5 26.5L15.5 22.5Z" fill="#cfefff" />
                  <circle cx="18.5" cy="13.5" r="2.2" fill="#062244" />
                  <path d="M11 21L5.5 26.5M14 23.5L10.5 27M8.5 18L5 21.5" stroke="#00e5ff" strokeWidth="2.2" strokeLinecap="round" />
                </svg>
              </button>
            </div>

            {/* BOTTOM ROW: DEDICATED BRAKE BUTTON (ICON ONLY, NO TEXT) + LARGE FIRE CROSSHAIR BUTTON */}
            <div className="flex items-end gap-2.5 sm:gap-3.5">
              {/* DEDICATED BRAKE / RETRO-THRUST CUTOFF BUTTON */}
              <button
                type="button"
                tabIndex={-1}
                title="Retro-Brake & Thruster Cutoff (Hold Ctrl / C)"
                aria-label="Brake and Cut Thrusters"
                onPointerDown={(e) => {
                  e.stopPropagation();
                  try {
                    e.currentTarget.setPointerCapture(e.pointerId);
                  } catch {
                    // Ignore synthetic pointer capture error
                  }
                  touchInput.brake = true;
                  touchInput.boost = false;
                  startThrottleAnimationTo(0);
                  setBoostActive(false);
                  setBrakeActive(true);
                }}
                onPointerUp={() => {
                  touchInput.brake = false;
                  setBrakeActive(false);
                }}
                onPointerLeave={() => {
                  touchInput.brake = false;
                  setBrakeActive(false);
                }}
                onPointerCancel={() => {
                  touchInput.brake = false;
                  setBrakeActive(false);
                }}
                className={`sci-btn relative flex h-[50px] w-[50px] cursor-pointer items-center justify-center rounded-full border-2 text-white sm:h-[60px] sm:w-[60px] ${
                  brakeActive
                    ? 'border-[#ff9d42] bg-[#ff5a1f]/35 text-[#ffe4c4] shadow-[0_0_18px_rgba(255,120,40,0.75)]'
                    : warningActive
                    ? 'animate-critical-pulse border-rose-500 bg-rose-950/80 sci-glow-red'
                    : 'border-[#00e5ff]/80 bg-[#041226]/82 sci-glow'
                }`}
              >
                <svg
                  width="26"
                  height="26"
                  viewBox="0 0 28 28"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  className="sm:h-[30px] sm:w-[30px]"
                >
                  {/* Outer Automotive/Aerospace Brake Caliper Shoes */}
                  <path d="M5.5 6.2a11.5 11.5 0 0 0 0 15.6" strokeWidth="2.5" />
                  <path d="M22.5 6.2a11.5 11.5 0 0 1 0 15.6" strokeWidth="2.5" />
                  {/* Inner Brake Rotor Ring */}
                  <circle cx="14" cy="14" r="6.8" strokeOpacity="0.88" strokeWidth="1.9" />
                  {/* Central Retro-Brake Clamp Bar & Core Hub */}
                  <rect x="11.4" y="11.4" width="5.2" height="5.2" rx="1.2" fill="currentColor" stroke="none" />
                </svg>
              </button>

              {/* LARGE CIRCULAR FIRE / ATTACK BUTTON */}
              <button
                type="button"
                tabIndex={-1}
                title="Fire Weapons (Space / Left Click)"
                aria-label="Fire Primary Weapons"
                onPointerDown={(e) => {
                  e.stopPropagation();
                  try {
                    e.currentTarget.setPointerCapture(e.pointerId);
                  } catch {
                    // Ignore synthetic pointer capture error
                  }
                  touchInput.fire = true;
                  touchInput.fireQueued = true;
                  setFireActive(true);
                }}
                onPointerUp={() => {
                  touchInput.fire = false;
                  setFireActive(false);
                }}
                onPointerLeave={() => {
                  touchInput.fire = false;
                  setFireActive(false);
                }}
                onPointerCancel={() => {
                  touchInput.fire = false;
                  setFireActive(false);
                }}
                className="sci-btn relative flex h-[68px] w-[68px] cursor-pointer items-center justify-center rounded-full sm:h-[88px] sm:w-[88px]"
              >
                <svg
                  viewBox="0 0 92 92"
                  className={`pointer-events-none absolute inset-0 h-full w-full ${
                    weaponHeat > 75 ? 'sci-glow-red' : fireActive ? 'sci-glow-strong' : 'sci-glow'
                  }`}
                  aria-hidden="true"
                >
                  <circle
                    cx="46"
                    cy="46"
                    r="42"
                    fill={fireActive ? 'rgba(0, 175, 255, 0.34)' : 'rgba(4, 15, 30, 0.80)'}
                    stroke={fireActive ? '#8cf8ff' : '#00e5ff'}
                    strokeWidth="2.4"
                  />
                  {/* Live radial weapon heat indicator */}
                  <circle
                    cx="46"
                    cy="46"
                    r={fireHeatR}
                    fill="none"
                    stroke={weaponHeat > 75 ? '#ff3355' : '#00e5ff'}
                    strokeOpacity={weaponHeat > 3 ? 0.9 : 0.25}
                    strokeWidth="3"
                    strokeDasharray={fireHeatCirc}
                    strokeDashoffset={fireHeatOffset}
                    transform="rotate(-90 46 46)"
                  />
                </svg>

                <svg width="34" height="34" viewBox="0 0 36 36" fill="none" stroke="#ffffff" strokeWidth="2.6" strokeLinecap="round" className="relative z-10 sm:h-[44px] sm:w-[44px]">
                  <circle cx="18" cy="18" r="10.5" />
                  <line x1="18" y1="3" x2="18" y2="11" />
                  <line x1="18" y1="25" x2="18" y2="33" />
                  <line x1="3" y1="18" x2="11" y2="18" />
                  <line x1="25" y1="18" x2="33" y2="18" />
                  <circle cx="18" cy="18" r="2.2" fill="#ffffff" stroke="none" />
                </svg>
              </button>
            </div>
          </div>

          {/* FAR-RIGHT INDEPENDENT VERTICAL CHAMFERED THROTTLE SLIDER */}
          <div
            className="relative flex h-[178px] w-[38px] flex-col items-center justify-between py-2.5 sm:h-[248px] sm:w-[46px] sm:py-3.5"
            aria-label={`Cruise Throttle Slider ${displayedThrottle}%`}
          >
            <svg
              viewBox="0 0 46 250"
              preserveAspectRatio="none"
              className="pointer-events-none absolute inset-0 h-full w-full sci-glow"
              aria-hidden="true"
            >
              <polygon
                points="23,2 44,14 44,236 23,248 2,236 2,14"
                fill="rgba(4, 15, 30, 0.80)"
                stroke="#00e5ff"
                strokeWidth="2.1"
                strokeLinejoin="round"
              />
            </svg>

            <span className="relative z-10 font-mono-num text-[9px] font-extrabold text-white sm:text-[11px]">
              {displayedThrottle}%
            </span>

            <div
              ref={throttleTrackRef}
              onPointerDown={onThrottleDown}
              onPointerMove={onThrottleMove}
              onPointerUp={onThrottleUp}
              onPointerCancel={onThrottleUp}
              onLostPointerCapture={onThrottleUp}
              role="slider"
              aria-label="Throttle Level"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={displayedThrottle}
              className="relative z-10 my-1.5 flex w-full flex-1 cursor-pointer items-center justify-center"
            >
              <div className="relative h-full w-[9px] overflow-hidden rounded-full bg-[#09203d] sm:w-[11px]">
                <div
                  className="absolute right-0 bottom-0 left-0 rounded-full bg-gradient-to-t from-[#0077ff] via-[#00d8ff] to-[#8cf8ff]"
                  style={{ height: `${displayedThrottle}%` }}
                />
              </div>

              <div
                className="pointer-events-none absolute left-1/2 h-[10px] w-[24px] -translate-x-1/2 translate-y-1/2 rounded-full border border-[#00e5ff] bg-white shadow-[0_0_10px_rgba(0,229,255,0.75)] sm:h-[12px] sm:w-[28px]"
                style={{ bottom: `${displayedThrottle}%` }}
              />
            </div>

            <button
              type="button"
              tabIndex={-1}
              title="Cut Cruise Throttle to 0%"
              aria-label="Cut Throttle to Zero"
              onClick={(e) => {
                e.stopPropagation();
                e.currentTarget.blur();
                startThrottleAnimationTo(0);
              }}
              className="sci-btn relative z-10 flex h-5 w-6 items-center justify-center text-[#00e5ff] hover:text-white"
            >
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                <polyline points="3,4 8,9 13,4" />
                <polyline points="3,9.5 8,14.5 13,9.5" />
              </svg>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
