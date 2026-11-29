import React, { useRef, useState } from 'react';
import type { TouchInputState } from '../engine/astrionEngine';

interface MobileTouchControlsProps {
  touchInput: TouchInputState;
  autoLevel: boolean;
  isBoosting: boolean;
  weaponHeat: number;
  surfaceWarning: boolean;
  hullPct: number;
  targetThrottle: number;
  onToggleAutoLevel: () => void;
}

/**
 * Applies a clean circular deadzone and smooth non-linear response curve so
 * tiny thumb adjustments allow surgical aiming while full deflection hits 100%.
 */
function shapeAnalogAxis(raw: number, deadzone = 0.1): number {
  const abs = Math.abs(raw);
  if (abs <= deadzone) return 0;
  const norm = Math.min(1, (abs - deadzone) / (1 - deadzone));
  return Math.sign(raw) * Math.pow(norm, 1.45);
}

export const MobileTouchControls: React.FC<MobileTouchControlsProps> = ({
  touchInput,
  autoLevel,
  isBoosting,
  weaponHeat,
  surfaceWarning,
  hullPct,
  targetThrottle,
  onToggleAutoLevel,
}) => {
  const [joyKnob, setJoyKnob] = useState({ x: 0, y: 0 });
  const [lookKnob, setLookKnob] = useState({ x: 0, y: 0 });
  const [joyActive, setJoyActive] = useState(false);
  const [lookActive, setLookActive] = useState(false);
  const [boostActive, setBoostActive] = useState(false);
  const [brakeActive, setBrakeActive] = useState(false);
  const [fireActive, setFireActive] = useState(false);
  const [rollDir, setRollDir] = useState<0 | 1 | -1>(0);
  const [vertDir, setVertDir] = useState<0 | 1 | -1>(0);
  const [sliderPct, setSliderPct] = useState<number>(Math.round((touchInput.throttleSlider ?? 0.15) * 100));

  const joyPointerId = useRef<number | null>(null);
  const lookPointerId = useRef<number | null>(null);
  const throttlePointerId = useRef<number | null>(null);
  const joyOrigin = useRef({ x: 0, y: 0, maxR: 38 });
  const lookOrigin = useRef({ x: 0, y: 0, maxR: 30 });
  const throttleTrackRef = useRef<HTMLDivElement | null>(null);

  const displayedThrottle = throttlePointerId.current !== null ? sliderPct : targetThrottle;
  const warningActive = surfaceWarning || hullPct <= 30;

  // --- LEFT MOVEMENT JOYSTICK (Forward/Back Thrust + Left/Right Strafe) ---
  const updateJoy = (cx: number, cy: number) => {
    const dx = cx - joyOrigin.current.x;
    const dy = cy - joyOrigin.current.y;
    const maxR = joyOrigin.current.maxR;
    const dist = Math.hypot(dx, dy);
    const scale = dist > maxR ? maxR / dist : 1;
    const kx = dx * scale;
    const ky = dy * scale;
    setJoyKnob({ x: kx, y: ky });
    touchInput.moveX = shapeAnalogAxis(kx / maxR, 0.1);
    touchInput.moveY = shapeAnalogAxis(-ky / maxR, 0.1);
  };

  const onJoyDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    joyPointerId.current = e.pointerId;
    setJoyActive(true);
    const rect = e.currentTarget.getBoundingClientRect();
    joyOrigin.current = {
      x: rect.left + rect.width / 2,
      y: rect.top + rect.height / 2,
      maxR: rect.width * 0.31,
    };
    updateJoy(e.clientX, e.clientY);
  };

  const onJoyMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (joyPointerId.current !== e.pointerId) return;
    updateJoy(e.clientX, e.clientY);
  };

  const onJoyUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (joyPointerId.current !== e.pointerId) return;
    joyPointerId.current = null;
    setJoyActive(false);
    setJoyKnob({ x: 0, y: 0 });
    touchInput.moveX = 0;
    touchInput.moveY = 0;
  };

  // --- RIGHT ROTATION JOYSTICK (Pure Pitch & Yaw Rotation) ---
  const updateLook = (cx: number, cy: number) => {
    const dx = cx - lookOrigin.current.x;
    const dy = cy - lookOrigin.current.y;
    const maxR = lookOrigin.current.maxR;
    const dist = Math.hypot(dx, dy);
    const scale = dist > maxR ? maxR / dist : 1;
    const kx = dx * scale;
    const ky = dy * scale;
    setLookKnob({ x: kx, y: ky });
    touchInput.lookX = shapeAnalogAxis(kx / maxR, 0.09);
    touchInput.lookY = shapeAnalogAxis(ky / maxR, 0.09);
  };

  const onLookDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    lookPointerId.current = e.pointerId;
    setLookActive(true);
    const rect = e.currentTarget.getBoundingClientRect();
    lookOrigin.current = {
      x: rect.left + rect.width / 2,
      y: rect.top + rect.height / 2,
      maxR: rect.width * 0.3,
    };
    updateLook(e.clientX, e.clientY);
  };

  const onLookMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (lookPointerId.current !== e.pointerId) return;
    updateLook(e.clientX, e.clientY);
  };

  const onLookUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (lookPointerId.current !== e.pointerId) return;
    lookPointerId.current = null;
    setLookActive(false);
    setLookKnob({ x: 0, y: 0 });
    touchInput.lookX = 0;
    touchInput.lookY = 0;
  };

  // --- VERTICAL THROTTLE SLIDER (Sustained 0–100% Cruise Thrust) ---
  const updateThrottleFromClientY = (clientY: number) => {
    const el = throttleTrackRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const t = Math.max(0, Math.min(1, 1 - (clientY - rect.top) / Math.max(1, rect.height)));
    touchInput.throttleSlider = t;
    setSliderPct(Math.round(t * 100));
  };

  const onThrottleDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    throttlePointerId.current = e.pointerId;
    updateThrottleFromClientY(e.clientY);
  };

  const onThrottleMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (throttlePointerId.current !== e.pointerId) return;
    updateThrottleFromClientY(e.clientY);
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
          Left Movement Joystick + Vertical RCS Micro-Thrusters + LVL Hex
      ====================================================================== */}
      <div className="hud-scale-bl pointer-events-auto absolute bottom-2.5 left-2.5 sm:bottom-5 sm:left-5">
        <div className="animate-hud-enter-bottom flex items-end gap-2 sm:gap-3">
        {/* LEFT MOVEMENT JOYSTICK */}
        <div
          onPointerDown={onJoyDown}
          onPointerMove={onJoyMove}
          onPointerUp={onJoyUp}
          onPointerCancel={onJoyUp}
          onLostPointerCapture={onJoyUp}
          role="slider"
          aria-label="Spaceship Directional Movement Joystick"
          aria-valuenow={Math.round(touchInput.moveY * 100)}
          className="relative flex h-[98px] w-[98px] cursor-pointer items-center justify-center rounded-full sm:h-[134px] sm:w-[134px]"
        >
          <svg
            viewBox="0 0 140 140"
            className={`pointer-events-none absolute inset-0 h-full w-full ${
              joyActive ? 'sci-glow-strong' : 'sci-glow'
            }`}
            aria-hidden="true"
          >
            {/* Dark transparent glass interior */}
            <circle cx="70" cy="70" r="64" fill="rgba(4, 15, 30, 0.72)" stroke="#00e5ff" strokeWidth="2.1" />
            <circle cx="70" cy="70" r="57.5" fill="none" stroke="#00e5ff" strokeOpacity="0.34" strokeWidth="1.2" />
            {/* Segmented neon cyan outer accent arcs */}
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
            {/* Crisp white directional arrows (^ v < >) */}
            <polyline points="63,25 70,18 77,25" fill="none" stroke="#ffffff" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
            <polyline points="63,115 70,122 77,115" fill="none" stroke="#ffffff" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
            <polyline points="25,63 18,70 25,77" fill="none" stroke="#ffffff" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
            <polyline points="115,63 122,70 115,77" fill="none" stroke="#ffffff" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
          </svg>

          {/* Draggable circular thumbstick */}
          <div
            className={`pointer-events-none h-[36px] w-[36px] rounded-full border-2 sm:h-[48px] sm:w-[48px] ${
              joyActive
                ? 'border-[#8cf8ff] bg-[#1e4a7a]/85 shadow-[0_0_14px_rgba(0,229,255,0.6)]'
                : 'border-white/75 bg-[#2d4566]/78 shadow-[0_0_8px_rgba(0,229,255,0.28)]'
            }`}
            style={{
              transform: `translate(${joyKnob.x}px, ${joyKnob.y}px)`,
              transition: joyActive ? 'none' : 'transform 150ms cubic-bezier(0.22, 1, 0.36, 1)',
            }}
          />
        </div>

        {/* VERTICAL RCS MICRO-THRUSTERS + HEXAGONAL LVL BUTTON */}
        <div className="flex flex-col items-center gap-1.5">
          {/* Compact 6DOF Ascend / Descend micro-buttons */}
          <div className="flex items-center gap-1">
            <button
              type="button"
              tabIndex={-1}
              aria-label="Ascend Vertically"
              title="Ascend (R)"
              onPointerDown={(e) => {
                e.stopPropagation();
                e.currentTarget.setPointerCapture(e.pointerId);
                touchInput.strafeY = 1;
                setVertDir(1);
              }}
              onPointerUp={() => {
                touchInput.strafeY = 0;
                setVertDir(0);
              }}
              onPointerCancel={() => {
                touchInput.strafeY = 0;
                setVertDir(0);
              }}
              onLostPointerCapture={() => {
                touchInput.strafeY = 0;
                setVertDir(0);
              }}
              className={`sci-btn flex h-[22px] w-[22px] cursor-pointer items-center justify-center rounded-sm border text-white sm:h-[26px] sm:w-[26px] ${
                vertDir === 1
                  ? 'border-[#7ef8ff] bg-[#00b8ff]/35 sci-glow-strong'
                  : 'border-[#00e5ff]/60 bg-[#041022]/75'
              }`}
            >
              <svg width="10" height="10" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round">
                <polyline points="2,8 6,3.5 10,8" />
              </svg>
            </button>
            <button
              type="button"
              tabIndex={-1}
              aria-label="Descend Vertically"
              title="Descend (F)"
              onPointerDown={(e) => {
                e.stopPropagation();
                e.currentTarget.setPointerCapture(e.pointerId);
                touchInput.strafeY = -1;
                setVertDir(-1);
              }}
              onPointerUp={() => {
                touchInput.strafeY = 0;
                setVertDir(0);
              }}
              onPointerCancel={() => {
                touchInput.strafeY = 0;
                setVertDir(0);
              }}
              onLostPointerCapture={() => {
                touchInput.strafeY = 0;
                setVertDir(0);
              }}
              className={`sci-btn flex h-[22px] w-[22px] cursor-pointer items-center justify-center rounded-sm border text-white sm:h-[26px] sm:w-[26px] ${
                vertDir === -1
                  ? 'border-[#7ef8ff] bg-[#00b8ff]/35 sci-glow-strong'
                  : 'border-[#00e5ff]/60 bg-[#041022]/75'
              }`}
            >
              <svg width="10" height="10" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round">
                <polyline points="2,4 6,8.5 10,4" />
              </svg>
            </button>
          </div>

          {/* HEXAGONAL AUTO-LEVEL (LVL) BUTTON */}
          <button
            type="button"
            tabIndex={-1}
            onClick={(e) => {
              e.currentTarget.blur();
              onToggleAutoLevel();
            }}
            title="Toggle Auto-Level Assist (L)"
            aria-label={autoLevel ? 'Disable Auto-Level' : 'Enable Auto-Level'}
            className="sci-btn relative flex h-[48px] w-[44px] flex-col items-center justify-center sm:h-[62px] sm:w-[56px]"
          >
            <svg
              viewBox="0 0 56 64"
              className={`pointer-events-none absolute inset-0 h-full w-full ${
                autoLevel ? 'sci-glow-strong' : 'sci-glow'
              }`}
              aria-hidden="true"
            >
              <polygon
                points="28,2 54,16 54,48 28,62 2,48 2,16"
                fill={autoLevel ? 'rgba(0, 148, 210, 0.28)' : 'rgba(4, 15, 30, 0.78)'}
                stroke={autoLevel ? '#22f088' : '#00e5ff'}
                strokeWidth="2.2"
                strokeLinejoin="round"
              />
              <polygon
                points="28,6 50,18 50,46 28,58 6,46 6,18"
                fill="none"
                stroke="#00e5ff"
                strokeOpacity="0.25"
                strokeWidth="0.9"
              />
            </svg>
            <span className="relative z-10 flex flex-col items-center justify-center gap-0.5">
              {/* 3-bar ascending level icon */}
              <svg width="18" height="15" viewBox="0 0 20 16" fill="#ffffff" className="sm:h-[18px] sm:w-[22px]">
                <rect x="2" y="9" width="3.8" height="6" rx="0.6" />
                <rect x="8.1" y="5" width="3.8" height="10" rx="0.6" />
                <rect x="14.2" y="1" width="3.8" height="14" rx="0.6" />
              </svg>
              <span
                className={`font-display text-[9px] font-extrabold tracking-[0.12em] uppercase sm:text-[10px] ${
                  autoLevel ? 'text-[#74ffaa]' : 'text-white'
                }`}
              >
                LVL
              </span>
            </span>
          </button>
        </div>
        </div>
      </div>

      {/* =====================================================================
          BOTTOM-RIGHT FLIGHT & COMBAT CLUSTER:
          Roll CCW/CW, Boost, Brake/Warning (!), Right Rotation Joystick,
          Fire Crosshair Button, and Far-Right Vertical Throttle Slider
      ====================================================================== */}
      <div className="hud-scale-br pointer-events-auto absolute right-2 bottom-2.5 sm:right-4 sm:bottom-4">
        <div className="animate-hud-enter-bottom flex items-end gap-1.5 sm:gap-2.5">
        {/* ERGONOMIC ARC OF ROTATION, ROLL, BOOST, BRAKE & FIRE CONTROLS */}
        <div className="flex flex-col items-end gap-1.5 sm:gap-2">
          {/* TOP PAIR: TWIN ROLL CCW & CW BUTTONS */}
          <div className="flex items-center gap-2 pr-1 sm:gap-2.5">
            <button
              type="button"
              tabIndex={-1}
              title="Roll Counter-Clockwise (Q)"
              aria-label="Roll Left Counter-Clockwise"
              onPointerDown={(e) => {
                e.stopPropagation();
                e.currentTarget.setPointerCapture(e.pointerId);
                touchInput.roll = 1;
                setRollDir(1);
              }}
              onPointerUp={() => {
                touchInput.roll = 0;
                setRollDir(0);
              }}
              onPointerCancel={() => {
                touchInput.roll = 0;
                setRollDir(0);
              }}
              onLostPointerCapture={() => {
                touchInput.roll = 0;
                setRollDir(0);
              }}
              className={`sci-btn relative flex h-[34px] w-[34px] cursor-pointer items-center justify-center rounded-full border text-white sm:h-[44px] sm:w-[44px] ${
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
                e.currentTarget.setPointerCapture(e.pointerId);
                touchInput.roll = -1;
                setRollDir(-1);
              }}
              onPointerUp={() => {
                touchInput.roll = 0;
                setRollDir(0);
              }}
              onPointerCancel={() => {
                touchInput.roll = 0;
                setRollDir(0);
              }}
              onLostPointerCapture={() => {
                touchInput.roll = 0;
                setRollDir(0);
              }}
              className={`sci-btn relative flex h-[34px] w-[34px] cursor-pointer items-center justify-center rounded-full border text-white sm:h-[44px] sm:w-[44px] ${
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

          {/* MIDDLE ROW: BRAKE/WARNING (!) + LARGE BOOST BUTTON */}
          <div className="flex items-end gap-2 sm:gap-3">
            {/* BRAKE / WARNING (!) BUTTON */}
            <button
              type="button"
              tabIndex={-1}
              title="Airbrake / Stabilize Drift (Ctrl / C)"
              aria-label="Brake and Stabilize"
              onPointerDown={(e) => {
                e.stopPropagation();
                e.currentTarget.setPointerCapture(e.pointerId);
                touchInput.brake = true;
                setBrakeActive(true);
              }}
              onPointerUp={() => {
                touchInput.brake = false;
                setBrakeActive(false);
              }}
              onPointerCancel={() => {
                touchInput.brake = false;
                setBrakeActive(false);
              }}
              onLostPointerCapture={() => {
                touchInput.brake = false;
                setBrakeActive(false);
              }}
              className={`sci-btn relative flex h-[42px] w-[42px] cursor-pointer items-center justify-center rounded-full border-2 text-white sm:h-[54px] sm:w-[54px] ${
                warningActive
                  ? 'animate-critical-pulse border-rose-500 bg-rose-950/80 sci-glow-red'
                  : brakeActive
                  ? 'border-[#7ef8ff] bg-[#00a8ff]/35 sci-glow-strong'
                  : 'border-[#00e5ff]/75 bg-[#041226]/78 sci-glow'
              }`}
            >
              <svg width="24" height="24" viewBox="0 0 28 28" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round">
                <circle cx="14" cy="14" r="7.5" />
                <path d="M5.5 8.5a10.5 10.5 0 0 0 0 11" strokeOpacity="0.85" />
                <path d="M22.5 8.5a10.5 10.5 0 0 1 0 11" strokeOpacity="0.85" />
                <line x1="14" y1="10" x2="14" y2="14.5" strokeWidth="2.4" />
                <circle cx="14" cy="17.8" r="1.2" fill="currentColor" stroke="none" />
              </svg>
            </button>

            {/* LARGE CIRCULAR BOOST ROCKET BUTTON */}
            <button
              type="button"
              tabIndex={-1}
              title="Afterburner Boost (Shift)"
              aria-label="Activate Boost"
              onPointerDown={(e) => {
                e.stopPropagation();
                e.currentTarget.setPointerCapture(e.pointerId);
                touchInput.boost = true;
                setBoostActive(true);
              }}
              onPointerUp={() => {
                touchInput.boost = false;
                setBoostActive(false);
              }}
              onPointerCancel={() => {
                touchInput.boost = false;
                setBoostActive(false);
              }}
              onLostPointerCapture={() => {
                touchInput.boost = false;
                setBoostActive(false);
              }}
              className={`sci-btn relative flex h-[56px] w-[56px] cursor-pointer items-center justify-center rounded-full sm:h-[74px] sm:w-[74px] ${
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
              {/* Angled Sci-Fi Rocket Icon with cyan exhaust */}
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

          {/* BOTTOM ROW: RIGHT ROTATION JOYSTICK + LARGE FIRE CROSSHAIR BUTTON */}
          <div className="flex items-end gap-2 sm:gap-3">
            {/* RIGHT ROTATION JOYSTICK (Pitch & Yaw) */}
            <div
              onPointerDown={onLookDown}
              onPointerMove={onLookMove}
              onPointerUp={onLookUp}
              onPointerCancel={onLookUp}
              onLostPointerCapture={onLookUp}
              role="slider"
              aria-label="Spaceship Pitch and Yaw Rotation Joystick"
              aria-valuenow={Math.round(touchInput.lookX * 100)}
              className="relative flex h-[78px] w-[78px] cursor-pointer items-center justify-center rounded-full sm:h-[104px] sm:w-[104px]"
            >
              <svg
                viewBox="0 0 112 112"
                className={`pointer-events-none absolute inset-0 h-full w-full ${
                  lookActive ? 'sci-glow-strong' : 'sci-glow'
                }`}
                aria-hidden="true"
              >
                <circle cx="56" cy="56" r="52" fill="rgba(4, 15, 30, 0.74)" stroke="#00e5ff" strokeWidth="2" />
                <circle cx="56" cy="56" r="46" fill="none" stroke="#00e5ff" strokeOpacity="0.34" strokeWidth="1.1" />
                <polyline points="50,20 56,14 62,20" fill="none" stroke="#ffffff" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
                <polyline points="50,92 56,98 62,92" fill="none" stroke="#ffffff" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
                <polyline points="20,50 14,56 20,62" fill="none" stroke="#ffffff" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
                <polyline points="92,50 98,56 92,62" fill="none" stroke="#ffffff" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
              <div
                className={`pointer-events-none h-[28px] w-[28px] rounded-full border-2 sm:h-[38px] sm:w-[38px] ${
                  lookActive
                    ? 'border-[#8cf8ff] bg-[#1e4a7a]/85 shadow-[0_0_12px_rgba(0,229,255,0.6)]'
                    : 'border-white/75 bg-[#2d4566]/78'
                }`}
                style={{
                  transform: `translate(${lookKnob.x}px, ${lookKnob.y}px)`,
                  transition: lookActive ? 'none' : 'transform 150ms cubic-bezier(0.22, 1, 0.36, 1)',
                }}
              />
            </div>

            {/* LARGE CIRCULAR FIRE / ATTACK BUTTON */}
            <button
              type="button"
              tabIndex={-1}
              title="Fire Weapons (Space / Left Click)"
              aria-label="Fire Primary Weapons"
              onPointerDown={(e) => {
                e.stopPropagation();
                e.currentTarget.setPointerCapture(e.pointerId);
                touchInput.fire = true;
                touchInput.fireQueued = true;
                setFireActive(true);
              }}
              onPointerUp={() => {
                touchInput.fire = false;
                setFireActive(false);
              }}
              onPointerCancel={() => {
                touchInput.fire = false;
                setFireActive(false);
              }}
              onLostPointerCapture={() => {
                touchInput.fire = false;
                setFireActive(false);
              }}
              className="sci-btn relative flex h-[64px] w-[64px] cursor-pointer items-center justify-center rounded-full sm:h-[86px] sm:w-[86px]"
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

              {/* Bold crisp white tactical crosshair icon */}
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

        {/* FAR-RIGHT VERTICAL CHAMFERED THROTTLE SLIDER */}
        <div
          className="relative flex h-[174px] w-[36px] flex-col items-center justify-between py-2.5 sm:h-[246px] sm:w-[44px] sm:py-3.5"
          aria-label={`Cruise Throttle Slider ${displayedThrottle}%`}
        >
          {/* Chamfered vertical cyan housing */}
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

          {/* Live Throttle Percentage */}
          <span className="relative z-10 font-mono-num text-[9px] font-extrabold text-white sm:text-[11px]">
            {displayedThrottle}%
          </span>

          {/* Interactive Draggable Track */}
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
            className="relative z-10 my-1.5 flex w-full flex-1 cursor-ns-resize items-center justify-center"
          >
            {/* Background track slot */}
            <div className="relative h-full w-[9px] overflow-hidden rounded-full bg-[#09203d] sm:w-[11px]">
              <div
                className="absolute right-0 bottom-0 left-0 rounded-full bg-gradient-to-t from-[#0077ff] via-[#00d8ff] to-[#8cf8ff]"
                style={{ height: `${displayedThrottle}%` }}
              />
            </div>

            {/* White tactile pill handle */}
            <div
              className="pointer-events-none absolute left-1/2 h-[10px] w-[24px] -translate-x-1/2 translate-y-1/2 rounded-full border border-[#00e5ff] bg-white shadow-[0_0_10px_rgba(0,229,255,0.75)] sm:h-[12px] sm:w-[28px]"
              style={{ bottom: `${displayedThrottle}%` }}
            />
          </div>

          {/* Double Down Chevron: tap to quickly cut cruise throttle to 0% */}
          <button
            type="button"
            tabIndex={-1}
            title="Cut Cruise Throttle to 0%"
            aria-label="Cut Throttle to Zero"
            onClick={(e) => {
              e.stopPropagation();
              e.currentTarget.blur();
              touchInput.throttleSlider = 0;
              setSliderPct(0);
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
