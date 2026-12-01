import React, { useEffect, useRef, useState } from 'react';
import { computeDamageFeedback } from '../../shared/physics/damageFeedback';
import type { HudSnapshot, PilotProfileData } from '../../shared/types/game';

interface FlightHudProps {
  hud: HudSnapshot;
  profile: PilotProfileData;
  muted: boolean;
  showTouch: boolean;
  onOpenHangar: () => void;
  onOpenSettings: () => void;
  onToggleMute: () => void;
  onPause: () => void;
  onToggleAutoLevel: () => void;
  onToggleFlightMode: () => void;
  onToggleRadarRange: () => void;
  onTriggerShieldSurge: () => void;
  onCycleMode: () => void;
  onFieldRepair: () => void;
  onEmergencyStabilize: () => void;
  onEmergencyTow: () => void;
}

function formatDistance(meters: number): string {
  if (meters >= 1000) return `${(meters / 1000).toFixed(1)} KM`;
  return `${Math.round(meters)} M`;
}

function formatTimer(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = Math.max(0, seconds % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

interface HexButtonProps {
  title: string;
  ariaLabel: string;
  active?: boolean;
  onClick: (e: React.MouseEvent<HTMLButtonElement>) => void;
  children: React.ReactNode;
}

const HexActionButton: React.FC<HexButtonProps> = ({
  title,
  ariaLabel,
  active,
  onClick,
  children,
}) => (
  <button
    type="button"
    tabIndex={-1}
    onClick={onClick}
    title={title}
    aria-label={ariaLabel}
    className="sci-btn group relative flex h-[34px] w-[39px] cursor-pointer items-center justify-center sm:h-[42px] sm:w-[48px]"
  >
    <svg
      viewBox="0 0 56 48"
      className="pointer-events-none absolute inset-0 h-full w-full sci-glow"
      aria-hidden="true"
    >
      <polygon
        points="14,2 42,2 54,24 42,46 14,46 2,24"
        fill={active ? 'rgba(0, 175, 255, 0.28)' : 'rgba(4, 16, 34, 0.78)'}
        stroke={active ? '#7ef4ff' : '#00e5ff'}
        strokeWidth="2.1"
        strokeLinejoin="round"
        className="transition-colors duration-150 group-hover:fill-[rgba(0,185,255,0.22)] group-hover:stroke-[#8cf6ff]"
      />
      <polygon
        points="16,5 40,5 50,24 40,43 16,43 6,24"
        fill="none"
        stroke="#00e5ff"
        strokeOpacity="0.22"
        strokeWidth="0.9"
      />
    </svg>
    <span className="relative z-10 flex items-center justify-center text-white transition-transform duration-100 group-hover:scale-105">
      {children}
    </span>
  </button>
);

export const FlightHud: React.FC<FlightHudProps> = ({
  hud,
  profile,
  muted,
  showTouch,
  onOpenHangar,
  onOpenSettings,
  onToggleMute,
  onPause,
  onToggleAutoLevel,
  onToggleFlightMode,
  onToggleRadarRange,
  onTriggerShieldSurge,
  onCycleMode,
  onFieldRepair,
  onEmergencyStabilize,
  onEmergencyTow,
}) => {
  const hullPct = Math.max(0, Math.min(100, Math.round((hud.hull / Math.max(1, hud.maxHull)) * 100)));
  const shieldPct = Math.max(
    0,
    Math.min(100, Math.round((hud.shield / Math.max(1, hud.maxShield)) * 100))
  );
  const boostPct = Math.max(0, Math.min(100, hud.boostEnergy));
  const heatPct = Math.max(0, Math.min(100, hud.weaponHeat));
  const isCriticalHull = hullPct <= 30;
  const isCriticalShield = shieldPct <= 20;

  // Hull-percentage-driven visual shake & screen-edge chromatic aberration feedback
  const dmg = computeDamageFeedback(hullPct, hud.hitImpact ?? 0);
  const showDamageOverlay = dmg.severity > 0.01;
  const showHudShake = dmg.hudShakePx >= 0.35;

  // Trailing damage ghost arc + brief damage flash feedback
  const [ghostHullPct, setGhostHullPct] = useState(100);
  const [damageFlash, setDamageFlash] = useState(false);
  const prevTotalRef = useRef(hud.shield + hud.hull);
  const ghostTimerRef = useRef<number | null>(null);
  const flashTimerRef = useRef<number | null>(null);

  useEffect(() => {
    const total = hud.shield + hud.hull;
    if (total < prevTotalRef.current - 0.5) {
      setDamageFlash(true);
      if (flashTimerRef.current) window.clearTimeout(flashTimerRef.current);
      flashTimerRef.current = window.setTimeout(() => setDamageFlash(false), 240);
    }
    prevTotalRef.current = total;
  }, [hud.shield, hud.hull]);

  useEffect(() => {
    if (hullPct < ghostHullPct) {
      if (ghostTimerRef.current) window.clearTimeout(ghostTimerRef.current);
      ghostTimerRef.current = window.setTimeout(() => setGhostHullPct(hullPct), 380);
    } else if (hullPct > ghostHullPct) {
      setGhostHullPct(hullPct);
    }
    return () => {
      if (ghostTimerRef.current) window.clearTimeout(ghostTimerRef.current);
    };
  }, [hullPct, ghostHullPct]);

  useEffect(() => {
    return () => {
      if (flashTimerRef.current) window.clearTimeout(flashTimerRef.current);
    };
  }, []);

  // Dual-Ring 270-degree arc math (centered at 54,54 in 108x108 SVG)
  const outerR = 44;
  const outerCirc = 2 * Math.PI * outerR;
  const outerArcMax = outerCirc * 0.75; // 270 degrees
  const shieldArcLen = outerArcMax * (shieldPct / 100);

  const innerR = 35.5;
  const innerCirc = 2 * Math.PI * innerR;
  const innerArcMax = innerCirc * 0.75; // 270 degrees
  const hullArcLen = innerArcMax * (hullPct / 100);
  const ghostHullArcLen = innerArcMax * (ghostHullPct / 100);

  // Center reticle weapon heat arc
  const heatArcR = 27;
  const heatCirc = 2 * Math.PI * heatArcR;
  const heatDashOffset = heatCirc * (1 - (heatPct / 100) * 0.36);

  // Heading rotation for N/E/S/W compass ring
  const compassRot = -(hud.headingDeg || 0);
  const radarKmLabel = `${((hud.radarRange || 2200) / 1000).toFixed(1)}K`;

  const blurAndCall = (fn: () => void) => (e: React.MouseEvent<HTMLButtonElement>) => {
    e.currentTarget.blur();
    fn();
  };

  return (
    <>
      {/* =====================================================================
          SCREEN-EDGE CHROMATIC ABERRATION & HULL DAMAGE COMBAT VIGNETTE
          Intensifies smoothly as ship hull drops below 75% (works on all GPUs)
      ====================================================================== */}
      {showDamageOverlay && (
        <div
          data-testid="hull-damage-fx"
          data-severity={dmg.severity.toFixed(2)}
          className="pointer-events-none fixed inset-0 z-5 overflow-hidden"
          style={
            {
              '--dmg-pulse-ms': `${dmg.pulseDurationMs}ms`,
            } as React.CSSProperties
          }
        >
          {/* Radial crimson combat vignette around screen edges */}
          <div
            className="animate-chroma-pulse absolute inset-0"
            style={{
              background: `radial-gradient(ellipse at center, rgba(0,0,0,0) ${Math.round(
                58 - dmg.severity * 20
              )}%, rgba(215, 16, 52, ${(dmg.vignetteOpacity * 0.65).toFixed(
                3
              )}) 88%, rgba(255, 22, 66, ${dmg.vignetteOpacity.toFixed(3)}) 100%)`,
            }}
          />

          {/* Red/Magenta shifted screen-edge chromatic aberration fringe */}
          <div
            className="absolute inset-0"
            style={{
              transform: `translate3d(${-dmg.hudChromaPx}px, ${(-dmg.hudChromaPx * 0.45).toFixed(2)}px, 0)`,
              boxShadow: `inset 0 0 ${Math.round(28 + dmg.severity * 52)}px rgba(255, 24, 72, ${(
                0.24 +
                dmg.severity * 0.56
              ).toFixed(3)})`,
              border: `${Math.max(1, Math.round(dmg.severity * 3))}px solid rgba(255, 32, 86, ${(
                0.2 +
                dmg.severity * 0.5
              ).toFixed(3)})`,
            }}
          />

          {/* Electric-Cyan opposing screen-edge chromatic aberration fringe */}
          <div
            className="absolute inset-0"
            style={{
              transform: `translate3d(${dmg.hudChromaPx}px, ${(dmg.hudChromaPx * 0.45).toFixed(2)}px, 0)`,
              boxShadow: `inset 0 0 ${Math.round(22 + dmg.severity * 42)}px rgba(0, 232, 255, ${(
                0.18 +
                dmg.severity * 0.44
              ).toFixed(3)})`,
              border: `${Math.max(1, Math.round(dmg.severity * 2.5))}px solid rgba(0, 229, 255, ${(
                0.15 +
                dmg.severity * 0.42
              ).toFixed(3)})`,
            }}
          />
        </div>
      )}

      <div
        className={`pointer-events-none fixed inset-0 z-10 select-none overflow-hidden ${
          showHudShake ? 'animate-hull-shake' : ''
        }`}
        style={
          showHudShake
            ? ({
                '--dmg-shake': `${dmg.hudShakePx}px`,
                '--dmg-shake-ms': `${Math.max(115, Math.round(290 - dmg.severity * 165))}ms`,
              } as React.CSSProperties)
            : undefined
        }
      >
        {/* ===================================================================
            EXACT CENTER (50%, 50%) SCI-FI TACTICAL RETICLE & TARGET LOCK
        ==================================================================== */}
        <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2">
          <svg
            width="96"
            height="96"
            viewBox="0 0 96 96"
            fill="none"
            aria-hidden="true"
            className="overflow-visible sci-glow"
          >
            {/* Outer glowing electric-cyan circular reticle ring */}
            <circle
              cx="48"
              cy="48"
              r="22"
              stroke={isCriticalHull ? '#ff5474' : '#00e5ff'}
              strokeOpacity="0.88"
              strokeWidth="2.1"
            />
            <circle
              cx="48"
              cy="48"
              r="16.5"
              stroke="#6cefff"
              strokeOpacity="0.38"
              strokeWidth="1"
              strokeDasharray="10 6"
            />

            {/* 4 cardinal crosshair pointer ticks */}
            <line x1="48" y1="15" x2="48" y2="27" stroke="#00e5ff" strokeWidth="2.4" strokeLinecap="round" />
            <line x1="48" y1="69" x2="48" y2="81" stroke="#00e5ff" strokeWidth="2.4" strokeLinecap="round" />
            <line x1="15" y1="48" x2="27" y2="48" stroke="#00e5ff" strokeWidth="2.4" strokeLinecap="round" />
            <line x1="69" y1="48" x2="81" y2="48" stroke="#00e5ff" strokeWidth="2.4" strokeLinecap="round" />

            {/* Curved weapon heat gauge outside reticle */}
            <circle
              cx="48"
              cy="48"
              r={heatArcR}
              stroke={heatPct > 75 ? '#ff3355' : '#00e5ff'}
              strokeOpacity={heatPct > 4 ? 0.9 : 0.16}
              strokeWidth="2.4"
              strokeDasharray={heatCirc}
              strokeDashoffset={heatDashOffset}
              transform="rotate(-154 48 48)"
              strokeLinecap="round"
            />

            {/* Hostile Target Lock Diamond Bracket */}
            {hud.targetLockedName && (
              <g className="sci-glow-red">
                <polygon
                  points="48,14 82,48 48,82 14,48"
                  stroke="#ff2e55"
                  strokeWidth="2.1"
                  fill="none"
                />
                <polygon
                  points="48,22 74,48 48,74 22,48"
                  stroke="#ff6b86"
                  strokeOpacity="0.65"
                  strokeWidth="1"
                  fill="none"
                />
              </g>
            )}

            {/* Center glowing diamond bore sight */}
            <polygon
              points="48,43.5 52.5,48 48,52.5 43.5,48"
              fill={hud.targetLockedName ? '#ff2e55' : hud.isBoosting ? '#7ef4ff' : '#00e5ff'}
              stroke="#e0fbff"
              strokeWidth="0.9"
            />
          </svg>

          {hud.targetLockedName && (
            <div className="hud-stroke -mt-1 whitespace-nowrap text-center font-mono-num text-[10px] font-bold tracking-[0.14em] text-rose-300 uppercase sm:text-[11px]">
              {hud.targetLockedName} · {hud.targetLockedDist}M · {hud.targetLockedHullPct}%
            </div>
          )}

          {isCriticalHull && (
            <div
              className="animate-critical-pulse mx-auto mt-1.5 w-fit whitespace-nowrap border border-[#ff3a63]/80 bg-[#12040a]/84 px-2.5 py-0.5 text-center font-display text-[10px] font-extrabold tracking-[0.22em] text-rose-200 uppercase sm:text-xs"
              style={{
                textShadow: `${-dmg.hudChromaPx * 0.55}px 0 rgba(255, 28, 74, 0.95), ${dmg.hudChromaPx * 0.55}px 0 rgba(0, 229, 255, 0.9)`,
              }}
            >
              HULL CRITICAL · {hullPct}%
            </div>
          )}

          {hud.surfaceWarning && (
            <div className="animate-critical-pulse hud-stroke mt-1 whitespace-nowrap text-center font-display text-[10px] font-extrabold tracking-[0.2em] text-amber-300 uppercase sm:text-xs">
              PULL UP · TERRAIN PROXIMITY WARNING
            </div>
          )}

          {hud.nearestPlanet?.overLava && (
            <div className="animate-critical-pulse hud-stroke mt-1 whitespace-nowrap text-center font-display text-[10px] font-extrabold tracking-[0.2em] text-orange-400 uppercase sm:text-xs">
              VOLCANIC LAVA THERMAL HAZARD · ASCEND
            </div>
          )}
        </div>

        {/* ===================================================================
            TRANSIENT TOP-CENTER EVENT BANNER
        ==================================================================== */}
        {hud.recentEvent && (
          <div className="animate-hud-enter absolute top-[78px] left-1/2 -translate-x-1/2 lg:top-4">
            <div
              className={`whitespace-nowrap border px-3 py-1 font-display text-[10px] font-bold tracking-[0.14em] uppercase sm:px-4 sm:py-1.5 sm:text-xs ${
                hud.recentEvent.tone === 'kill'
                  ? 'border-amber-400/80 bg-[#041022]/82 text-amber-200'
                  : hud.recentEvent.tone === 'discovery'
                  ? 'border-[#00e5ff]/85 bg-[#041022]/82 text-[#9bf4ff]'
                  : hud.recentEvent.tone === 'warning'
                  ? 'border-rose-500/85 bg-[#1a0610]/85 text-rose-200'
                  : 'border-[#00e5ff]/60 bg-[#041022]/80 text-slate-100'
              }`}
            >
              {hud.recentEvent.text}
            </div>
          </div>
        )}

        {/* ===================================================================
            TOP-LEFT CLUSTER (3 DISTINCT SIDE-BY-SIDE INTERACTIVE ELEMENTS)
            1. Circular Compass / Minimap (tap to toggle radar range)
            2. Separate Dual-Ring Shield & Hull (tap for Emergency Shield Surge)
            3. Planet & Orbital Telemetry (tap to open Planetary Nav)
        ==================================================================== */}
        <div className="hud-scale-tl absolute top-2 left-2 sm:top-3.5 sm:left-3.5">
          <div className="animate-hud-enter flex items-start gap-2 sm:gap-3">
            {/* ELEMENT 1: INTERACTIVE CIRCULAR COMPASS / MINIMAP */}
            <button
              type="button"
              tabIndex={-1}
              onClick={blurAndCall(onToggleRadarRange)}
              title={`Toggle Tactical Radar Range (${radarKmLabel})`}
              aria-label={`Tactical Compass and Sector Radar ${radarKmLabel}`}
              className="sci-btn pointer-events-auto relative flex h-[74px] w-[74px] shrink-0 cursor-pointer items-center justify-center rounded-full sm:h-[108px] sm:w-[108px]"
            >
              <svg
                viewBox="-56 -56 112 112"
                className="h-full w-full overflow-hidden sci-glow"
              >
                <defs>
                  <clipPath id="astrion-radar-inner-clip">
                    <circle cx="0" cy="0" r="46" />
                  </clipPath>
                  <linearGradient id="astrion-radar-sweep-grad" x1="0" y1="-46" x2="36" y2="-28" gradientUnits="userSpaceOnUse">
                    <stop offset="0%" stopColor="#00f0ff" stopOpacity="0.42" />
                    <stop offset="55%" stopColor="#00d8ff" stopOpacity="0.16" />
                    <stop offset="100%" stopColor="#00b4ff" stopOpacity="0" />
                  </linearGradient>
                </defs>

                <circle cx="0" cy="0" r="52" fill="rgba(4, 15, 30, 0.78)" stroke="#00e5ff" strokeWidth="1.9" />
                <circle cx="0" cy="0" r="46" fill="none" stroke="#00e5ff" strokeOpacity="0.30" strokeWidth="0.9" strokeDasharray="4 4" />
                <circle cx="0" cy="0" r="28" fill="none" stroke="#00e5ff" strokeOpacity="0.22" strokeWidth="0.9" />
                <line x1="-44" y1="0" x2="44" y2="0" stroke="#00e5ff" strokeOpacity="0.18" strokeWidth="0.8" />
                <line x1="0" y1="-44" x2="0" y2="44" stroke="#00e5ff" strokeOpacity="0.18" strokeWidth="0.8" />

                {/* Cleanly centered & strictly clipped rotating radar scan sweep */}
                <g clipPath="url(#astrion-radar-inner-clip)">
                  <g>
                    <path
                      d="M 0 0 L 0 -46 A 46 46 0 0 1 38 -26 Z"
                      fill="url(#astrion-radar-sweep-grad)"
                    />
                    <line
                      x1="0"
                      y1="0"
                      x2="0"
                      y2="-46"
                      stroke="#78f6ff"
                      strokeOpacity="0.9"
                      strokeWidth="1.35"
                      strokeLinecap="round"
                    />
                    <animateTransform
                      attributeName="transform"
                      type="rotate"
                      from="0 0 0"
                      to="360 0 0"
                      dur="3.4s"
                      repeatCount="indefinite"
                    />
                  </g>
                </g>

                {/* Rotating N / E / S / W cardinal heading indicators */}
                <g transform={`rotate(${compassRot})`}>
                  <polygon points="0,-53 2.5,-48 -2.5,-48" fill="#00e5ff" />
                  <text
                    x="0"
                    y="-39.5"
                    textAnchor="middle"
                    dominantBaseline="central"
                    fill="#ffffff"
                    fontSize="8.5"
                    fontWeight="800"
                    fontFamily="Oxanium, sans-serif"
                    transform={`rotate(${-compassRot} 0 -39.5)`}
                  >
                    N
                  </text>
                  <text
                    x="40.5"
                    y="0"
                    textAnchor="middle"
                    dominantBaseline="central"
                    fill="#cbeeff"
                    fontSize="8"
                    fontWeight="700"
                    fontFamily="Oxanium, sans-serif"
                    transform={`rotate(${-compassRot} 40.5 0)`}
                  >
                    E
                  </text>
                  <text
                    x="0"
                    y="41"
                    textAnchor="middle"
                    dominantBaseline="central"
                    fill="#cbeeff"
                    fontSize="8"
                    fontWeight="700"
                    fontFamily="Oxanium, sans-serif"
                    transform={`rotate(${-compassRot} 0 41)`}
                  >
                    S
                  </text>
                  <text
                    x="-40.5"
                    y="0"
                    textAnchor="middle"
                    dominantBaseline="central"
                    fill="#cbeeff"
                    fontSize="8"
                    fontWeight="700"
                    fontFamily="Oxanium, sans-serif"
                    transform={`rotate(${-compassRot} -40.5 0)`}
                  >
                    W
                  </text>
                </g>

                {/* Live radar blips */}
                {hud.radarContacts.map((c) => {
                  const cx = c.relX * 37;
                  const cy = c.relZ * 37;
                  if (c.kind === 'planet') {
                    return (
                      <circle
                        key={c.id}
                        cx={cx}
                        cy={cy}
                        r="3.4"
                        fill="#00d8ff"
                        fillOpacity="0.65"
                        stroke="#b8f6ff"
                        strokeWidth="0.9"
                      />
                    );
                  }
                  if (c.kind === 'station') {
                    return (
                      <rect
                        key={c.id}
                        x={cx - 2.3}
                        y={cy - 2.3}
                        width="4.6"
                        height="4.6"
                        fill="#fbbf24"
                        stroke="#fef08a"
                        strokeWidth="0.6"
                      />
                    );
                  }
                  return (
                    <circle
                      key={c.id}
                      cx={cx}
                      cy={cy}
                      r={c.kind === 'player' ? '3.0' : '2.4'}
                      fill={c.hostile ? '#ff3355' : '#22f088'}
                    />
                  );
                })}

                {/* Center player directional nose chevron */}
                <polygon points="0,-7.5 5.2,5.5 0,2.5 -5.2,5.5" fill="#ffffff" />
                <circle cx="0" cy="1.8" r="1.4" fill="#ff3355" />
              </svg>
              <span className="pointer-events-none absolute -bottom-1 rounded bg-[#041226]/90 px-1 font-mono-num text-[8px] font-bold text-[#00e5ff] sm:text-[9px]">
                {radarKmLabel}
              </span>
            </button>

            {/* ELEMENT 2: SEPARATE INTERACTIVE DUAL-RING SHIELD & HULL MODULE */}
            <button
              type="button"
              tabIndex={-1}
              onClick={blurAndCall(onTriggerShieldSurge)}
              title="Tap for Emergency Shield Surge (-25% Boost -> +36 Shield)"
              aria-label={`Shield ${hud.shield} of ${hud.maxShield}, Hull ${hud.hull} of ${hud.maxHull}. Activate Shield Surge`}
              className={`sci-btn pointer-events-auto relative flex h-[74px] w-[74px] shrink-0 cursor-pointer items-center justify-center rounded-full sm:h-[108px] sm:w-[108px] ${
                isCriticalHull ? 'animate-critical-pulse' : ''
              }`}
            >
              <svg
                viewBox="0 0 108 108"
                className={`h-full w-full overflow-visible ${
                  isCriticalHull || damageFlash ? 'sci-glow-red' : 'sci-glow'
                }`}
              >
                <circle
                  cx="54"
                  cy="54"
                  r="51"
                  fill={damageFlash ? 'rgba(92, 12, 26, 0.78)' : 'rgba(4, 15, 30, 0.76)'}
                  stroke={isCriticalHull ? '#ff3355' : '#00e5ff'}
                  strokeOpacity="0.72"
                  strokeWidth="1.4"
                />

                {/* Measurement tick marks along the 270-degree perimeter */}
                {Array.from({ length: 13 }).map((_, idx) => {
                  const deg = 135 + idx * 22.5;
                  const rad = (deg * Math.PI) / 180;
                  const x1 = 54 + Math.cos(rad) * 48.2;
                  const y1 = 54 + Math.sin(rad) * 48.2;
                  const x2 = 54 + Math.cos(rad) * 51;
                  const y2 = 54 + Math.sin(rad) * 51;
                  return (
                    <line
                      key={idx}
                      x1={x1}
                      y1={y1}
                      x2={x2}
                      y2={y2}
                      stroke={idx % 3 === 0 ? '#7ef4ff' : '#00e5ff'}
                      strokeOpacity={idx % 3 === 0 ? '0.9' : '0.45'}
                      strokeWidth={idx % 3 === 0 ? '1.3' : '0.8'}
                    />
                  );
                })}

                {/* OUTER RING TRACK (SHIELD — 270 deg) */}
                <circle
                  cx="54"
                  cy="54"
                  r={outerR}
                  fill="none"
                  stroke="rgba(0, 229, 255, 0.16)"
                  strokeWidth="4.6"
                  strokeDasharray={`${outerArcMax} ${outerCirc}`}
                  strokeLinecap="round"
                  transform="rotate(135 54 54)"
                />

                {/* OUTER RING LIVE FILL (ELECTRIC CYAN SHIELD) */}
                <circle
                  cx="54"
                  cy="54"
                  r={outerR}
                  fill="none"
                  stroke={isCriticalShield ? '#ff4d6d' : hud.shieldRecharging ? '#7ff8ff' : '#00e5ff'}
                  strokeWidth="4.8"
                  strokeDasharray={`${shieldArcLen} ${outerCirc}`}
                  strokeLinecap="round"
                  transform="rotate(135 54 54)"
                  style={{ transition: 'stroke-dasharray 120ms ease-out' }}
                />

                {/* INNER RING TRACK (HULL — 270 deg) */}
                <circle
                  cx="54"
                  cy="54"
                  r={innerR}
                  fill="none"
                  stroke="rgba(24, 240, 120, 0.15)"
                  strokeWidth="4.4"
                  strokeDasharray={`${innerArcMax} ${innerCirc}`}
                  strokeLinecap="round"
                  transform="rotate(135 54 54)"
                />

                {/* INNER RING TRAILING DAMAGE GHOST ARC */}
                <circle
                  cx="54"
                  cy="54"
                  r={innerR}
                  fill="none"
                  stroke="#fbbf24"
                  strokeOpacity="0.55"
                  strokeWidth="4.2"
                  strokeDasharray={`${ghostHullArcLen} ${innerCirc}`}
                  strokeLinecap="round"
                  transform="rotate(135 54 54)"
                  style={{ transition: 'stroke-dasharray 260ms ease-out' }}
                />

                {/* INNER RING LIVE FILL (NEON GREEN HULL -> RED AT CRITICAL <= 30%) */}
                <circle
                  cx="54"
                  cy="54"
                  r={innerR}
                  fill="none"
                  stroke={isCriticalHull ? '#ff2e55' : '#18f078'}
                  strokeWidth="4.6"
                  strokeDasharray={`${hullArcLen} ${innerCirc}`}
                  strokeLinecap="round"
                  transform="rotate(135 54 54)"
                  style={{ transition: 'stroke-dasharray 95ms ease-out' }}
                />

                {/* Minimal white spacecraft icon at center top */}
                <polygon points="54,28 60,42 54,38.5 48,42" fill="#ffffff" />

                {/* Compact Shield icon + numeric reading */}
                <path
                  d="M40.5,48.5 L44.5,46.8 L48.5,48.5 L48.5,52.8 C48.5,55.2 46.7,57 44.5,58 C42.3,57 40.5,55.2 40.5,52.8 Z"
                  fill={isCriticalShield ? '#ff4d6d' : '#00e5ff'}
                />
                <text
                  x="51.5"
                  y="55.2"
                  fill="#ffffff"
                  fontSize="11"
                  fontWeight="800"
                  fontFamily="JetBrains Mono, monospace"
                >
                  {hud.shield}
                </text>

                {/* Compact Hull '+' icon + numeric reading */}
                <path
                  d="M43.2,63.2 H45.8 V65.8 H48.4 V68.4 H45.8 V71 H43.2 V68.4 H40.6 V65.8 H43.2 Z"
                  fill={isCriticalHull ? '#ff2e55' : '#18f078'}
                />
                <text
                  x="51.5"
                  y="70.5"
                  fill={isCriticalHull ? '#ff7a92' : '#74ffaa'}
                  fontSize="11"
                  fontWeight="800"
                  fontFamily="JetBrains Mono, monospace"
                >
                  {hud.hull}
                </text>
              </svg>
            </button>

            {/* ELEMENT 3: INTERACTIVE PLANET & ORBITAL TELEMETRY (OPENS PLANET NAV) */}
            {hud.nearestPlanet && (
              <button
                type="button"
                tabIndex={-1}
                onClick={blurAndCall(onOpenHangar)}
                title="Open Planetary Navigation & Hangar (H)"
                aria-label={`Nearest planet ${hud.nearestPlanet.name}, open Planetary Navigation`}
                className="hud-stroke sci-btn pointer-events-auto hidden min-w-[155px] cursor-pointer flex-col pt-0.5 text-left sm:flex"
              >
                <div className="flex items-center gap-2">
                  <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#ffffff" strokeWidth="1.6" className="shrink-0 sci-glow">
                    <circle cx="12" cy="12" r="9.5" />
                    <ellipse cx="12" cy="12" rx="4.5" ry="9.5" />
                    <line x1="2.5" y1="12" x2="21.5" y2="12" />
                    <path d="M4.5 7.5h15M4.5 16.5h15" strokeOpacity="0.7" />
                  </svg>
                  <div className="leading-tight">
                    <div className="flex items-center gap-1.5 font-display text-[13px] font-extrabold tracking-[0.12em] text-white uppercase">
                      <span>{hud.nearestPlanet.name}</span>
                      {hud.nearestPlanet.isMoon && (
                        <span className="border border-sky-400/70 bg-sky-950/80 px-1 py-0.2 text-[9px] font-bold tracking-widest text-sky-300">
                          MOON
                        </span>
                      )}
                    </div>
                    <div className="font-display text-[11px] font-bold tracking-[0.14em] text-[#00e5ff] uppercase">
                      {hud.nearestPlanet.planetClass || hud.nearestPlanet.biome}
                      {hud.nearestPlanet.surfaceTempK ? ` · ${hud.nearestPlanet.surfaceTempK}K` : ''}
                    </div>
                  </div>
                </div>

                <div className="my-1.5 h-px w-full bg-gradient-to-r from-[#00e5ff]/85 via-[#00e5ff]/35 to-transparent" />

                <div className="flex items-center gap-2 font-mono-num text-[11px] font-bold tracking-[0.1em] text-white">
                  <svg width="16" height="14" viewBox="0 0 20 16" fill="#ffffff" className="shrink-0 opacity-90">
                    <polygon points="1,15 7.5,3 13,15" />
                    <polygon points="9,15 14,6.5 19,15" opacity="0.75" />
                  </svg>
                  <span>
                    ALT {formatDistance(hud.nearestPlanet.altitude)}
                    {hud.nearestPlanet.gravityPull > 0.2 ? ` · ${(hud.nearestPlanet.gravityPull / 9.8).toFixed(2)}G` : ''}
                  </span>
                </div>

                <div className="mt-0.5 flex items-center gap-2 font-display text-[11px] font-bold tracking-[0.12em] uppercase">
                  <svg width="16" height="14" viewBox="0 0 22 16" fill="none" stroke="#e2f7ff" strokeWidth="1.5" className="shrink-0">
                    <circle cx="11" cy="8" r="3.4" />
                    <ellipse cx="11" cy="8" rx="9.5" ry="3.2" transform="rotate(-14 11 8)" />
                  </svg>
                  <span
                    className={
                      hud.nearestPlanet.overLava
                        ? 'text-orange-400'
                        : hud.nearestPlanet.overOcean
                        ? 'text-cyan-300'
                        : hud.reentryHeat >= 15
                        ? 'text-orange-300'
                        : hud.nearestPlanet.inAtmosphere
                        ? 'text-amber-300'
                        : hud.nearestPlanet.orbitalState === 'ORBITAL'
                        ? 'text-[#7ef8ff]'
                        : 'text-slate-100'
                    }
                  >
                    {hud.nearestPlanet.overLava
                      ? 'LAVA RIFT · THERMAL HAZARD'
                      : hud.nearestPlanet.overOcean && hud.nearestPlanet.altitude < 120
                      ? 'OCEAN HYDRO-SKIM'
                      : hud.reentryHeat >= 15
                      ? `RE-ENTRY HEAT ${hud.reentryHeat}%${hud.nearestPlanet.machNumber ? ` · M${hud.nearestPlanet.machNumber.toFixed(1)}` : ''}`
                      : hud.nearestPlanet.orbitalState === 'SURFACE'
                      ? `SURFACE CONTACT${hud.nearestPlanet.surfaceFrictionMu !== undefined ? ` · μ ${hud.nearestPlanet.surfaceFrictionMu.toFixed(2)}` : ''}${hud.nearestPlanet.gearCompressionPct ? ` · GEAR ${hud.nearestPlanet.gearCompressionPct}%` : ''}`
                      : hud.nearestPlanet.inAtmosphere
                      ? `ATMO ${hud.atmospherePct}%${hud.nearestPlanet.machNumber && hud.nearestPlanet.machNumber >= 0.2 ? ` · MACH ${hud.nearestPlanet.machNumber.toFixed(1)}` : ''}`
                      : hud.nearestPlanet.orbitalState === 'ORBITAL'
                      ? `ORBITAL · PE ${formatDistance(hud.nearestPlanet.periapsisAlt ?? hud.nearestPlanet.altitude)}${hud.nearestPlanet.apoapsisAlt && hud.nearestPlanet.apoapsisAlt < 500000 ? ` · AP ${formatDistance(hud.nearestPlanet.apoapsisAlt)}` : ` · Vc ${hud.nearestPlanet.circularOrbitSpeed} M/S`}`
                      : hud.nearestPlanet.orbitalState === 'ESCAPE'
                      ? `ESCAPE · Ve ${hud.nearestPlanet.escapeVelocity} M/S`
                      : hud.nearestPlanet.orbitalState === 'SUBORBITAL'
                      ? `SUBORBITAL · Vc ${hud.nearestPlanet.circularOrbitSpeed} M/S`
                      : 'ORBITAL SPACE'}
                  </span>
                </div>
              </button>
            )}

            {/* Ultra-compact planet telemetry button for small phone screens (<640px) */}
            {hud.nearestPlanet && (
              <button
                type="button"
                tabIndex={-1}
                onClick={blurAndCall(onOpenHangar)}
                aria-label={`Nearest planet ${hud.nearestPlanet.name}, open Planetary Navigation`}
                className="hud-stroke pointer-events-auto flex cursor-pointer flex-col pt-0.5 text-left text-[10px] leading-tight sm:hidden"
              >
                <span className="font-display font-extrabold tracking-[0.1em] text-white uppercase">
                  {hud.nearestPlanet.name}
                </span>
                <span className="font-display text-[9px] font-bold tracking-[0.12em] text-[#00e5ff] uppercase">
                  {hud.nearestPlanet.planetClass || hud.nearestPlanet.biome}
                </span>
                <span className="mt-0.5 font-mono-num text-[10px] font-bold text-slate-100">
                  ALT {formatDistance(hud.nearestPlanet.altitude)}
                </span>
                <span
                  className={`font-display text-[9px] font-bold uppercase ${
                    hud.nearestPlanet.overLava
                      ? 'text-orange-400'
                      : hud.reentryHeat >= 15
                      ? 'text-orange-300'
                      : hud.nearestPlanet.inAtmosphere
                      ? 'text-amber-300'
                      : 'text-slate-200'
                  }`}
                >
                  {hud.nearestPlanet.overLava
                    ? 'LAVA HAZARD'
                    : hud.reentryHeat >= 15
                    ? `HEAT ${hud.reentryHeat}%`
                    : hud.nearestPlanet.inAtmosphere
                    ? `ATMO ${hud.atmospherePct}%`
                    : hud.nearestPlanet.orbitalState}
                </span>
              </button>
            )}
          </div>

          {/* =================================================================
              MODULAR SPACECRAFT DAMAGE DIAGNOSTICS & FIELD RECOVERY STRIP
              Appears cleanly under the top-left cluster when any module is damaged
          ================================================================== */}
          {hud.shipDamage && hud.shipDamage.overallLevel !== 'NOMINAL' && (
            <div
              data-testid="modular-damage-hud"
              data-damage-level={hud.shipDamage.overallLevel}
              className="pointer-events-auto mt-2 flex max-w-[440px] flex-col gap-1.5 border border-amber-400/75 bg-[#061022]/90 px-2.5 py-2 shadow-lg"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <span
                    className={`inline-block h-2 w-2 rounded-full ${
                      hud.shipDamage.disabled
                        ? 'animate-ping bg-rose-500'
                        : hud.shipDamage.overallLevel === 'CRITICAL' ||
                          hud.shipDamage.overallLevel === 'SEVERE'
                        ? 'bg-rose-400'
                        : 'bg-amber-400'
                    }`}
                  />
                  <span className="font-display text-[10px] font-extrabold tracking-[0.14em] text-white uppercase sm:text-[11px]">
                    {hud.shipDamage.disabled
                      ? 'SHIP SYSTEMS DISABLED · ADRIFT'
                      : `DAMAGE · ${hud.shipDamage.overallLevel} (THR ${hud.shipDamage.mainThrustPct}% · RCS ${hud.shipDamage.rcsAuthorityPct}%)`}
                  </span>
                </div>

                {hud.shipDamage.stationRepairActive && (
                  <span className="font-mono-num text-[9px] font-bold tracking-wider text-emerald-300 uppercase">
                    STATION REPAIRING...
                  </span>
                )}
              </div>

              {/* 6 Key Spacecraft Subsystem Health Badges */}
              <div className="grid grid-cols-6 gap-1 font-mono-num text-[9px] font-bold">
                {(
                  [
                    { label: 'HULL', val: hud.shipDamage.modules.hull },
                    { label: 'ENG', val: hud.shipDamage.modules.mainEngines },
                    { label: 'RCS', val: hud.shipDamage.modules.rcsThrusters },
                    { label: 'STB', val: hud.shipDamage.modules.stabilizer },
                    { label: 'FCTL', val: hud.shipDamage.modules.flightControl },
                    { label: 'GEAR', val: hud.shipDamage.modules.landingGear },
                  ] as const
                ).map((m) => (
                  <div
                    key={m.label}
                    className={`flex flex-col items-center border px-1 py-0.5 ${
                      m.val <= 25
                        ? 'border-rose-500/80 bg-rose-950/60 text-rose-200'
                        : m.val <= 65
                        ? 'border-amber-400/70 bg-amber-950/45 text-amber-200'
                        : 'border-sky-500/40 bg-slate-900/70 text-emerald-300'
                    }`}
                  >
                    <span>{m.label}</span>
                    <span>{m.val}%</span>
                  </div>
                ))}
              </div>

              {/* Non-Forced Field Recovery Actions (Field Repair [X], Gyro Stabilize, Optional Tow) */}
              <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                <button
                  type="button"
                  data-testid="field-repair-btn"
                  disabled={!hud.shipDamage.canFieldRepair}
                  onClick={blurAndCall(onFieldRepair)}
                  className={`cursor-pointer border px-2 py-0.5 font-display text-[10px] font-extrabold tracking-wider uppercase transition-colors ${
                    hud.shipDamage.canFieldRepair
                      ? 'border-emerald-400 bg-emerald-500/25 text-emerald-200 hover:bg-emerald-400/35'
                      : 'cursor-not-allowed border-slate-700 bg-slate-900/60 text-slate-400'
                  }`}
                >
                  {hud.shipDamage.canFieldRepair
                    ? 'Field Repair [X]'
                    : `Repair Cooldown (${hud.shipDamage.fieldRepairCooldownSec}s)`}
                </button>

                <button
                  type="button"
                  data-testid="emergency-stabilize-btn"
                  onClick={blurAndCall(onEmergencyStabilize)}
                  className="cursor-pointer border border-sky-400/75 bg-sky-500/20 px-2 py-0.5 font-display text-[10px] font-bold tracking-wider text-sky-200 uppercase hover:bg-sky-400/30"
                >
                  Stabilize Spin
                </button>

                {hud.shipDamage.disabled && (
                  <button
                    type="button"
                    data-testid="emergency-tow-btn"
                    onClick={blurAndCall(onEmergencyTow)}
                    className="cursor-pointer border border-amber-400 bg-amber-500/25 px-2 py-0.5 font-display text-[10px] font-extrabold tracking-wider text-amber-200 uppercase hover:bg-amber-400/35"
                  >
                    Tow to Citadel
                  </button>
                )}
              </div>
            </div>
          )}
        </div>

        {/* ===================================================================
            TOP-RIGHT CLUSTER: 4 HEXAGONAL SCI-FI BUTTONS + MODE + KILLS/CREDITS
        ==================================================================== */}
        <div className="hud-scale-tr absolute top-2 right-2 sm:top-3.5 sm:right-3.5">
          <div className="animate-hud-enter flex flex-col items-end gap-1.5 sm:gap-2">
            {/* Row 1: 4 Hexagonal Sci-Fi Buttons */}
            <div className="pointer-events-auto flex items-center gap-1 sm:gap-1.5">
              <HexActionButton
                title="Hangar, Ships & Planet Nav (H)"
                ariaLabel="Open Hangar and Navigation"
                onClick={blurAndCall(onOpenHangar)}
              >
                <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinejoin="round">
                  <polygon points="12 3 21 19 15.5 19 12 12.5 8.5 19 3 19" />
                </svg>
              </HexActionButton>

              <HexActionButton
                title="Toggle Audio (M)"
                ariaLabel={muted ? 'Unmute audio' : 'Mute audio'}
                active={muted}
                onClick={blurAndCall(onToggleMute)}
              >
                {muted ? (
                  <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round">
                    <path d="M11 5L6 9H2v6h4l5 4V5z" fill="currentColor" fillOpacity="0.25" />
                    <line x1="22" y1="9" x2="16" y2="15" stroke="#ff5c7c" />
                    <line x1="16" y1="9" x2="22" y2="15" stroke="#ff5c7c" />
                  </svg>
                ) : (
                  <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round">
                    <path d="M11 5L6 9H2v6h4l5 4V5z" fill="currentColor" fillOpacity="0.28" />
                    <path d="M15.5 8.5a5 5 0 0 1 0 7" />
                    <path d="M19 5a10 10 0 0 1 0 14" />
                  </svg>
                )}
              </HexActionButton>

              <HexActionButton
                title="Flight & Graphics Settings (G)"
                ariaLabel="Open Settings"
                onClick={blurAndCall(onOpenSettings)}
              >
                <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <circle cx="12" cy="12" r="3.2" />
                  <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
                </svg>
              </HexActionButton>

              <HexActionButton
                title="Pause Game (P / Esc)"
                ariaLabel="Pause Game"
                onClick={blurAndCall(onPause)}
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor">
                  <rect x="5" y="4" width="4.5" height="16" rx="0.8" />
                  <rect x="14.5" y="4" width="4.5" height="16" rx="0.8" />
                </svg>
              </HexActionButton>
            </div>

            {/* Row 2: Interactive Chamfered Mode Plate (click to switch sector mode) */}
            <button
              type="button"
              tabIndex={-1}
              onClick={blurAndCall(onCycleMode)}
              title="Click to Switch Game Mode (Open World / Arena FFA / TDM)"
              aria-label="Switch Game Mode"
              className="sci-btn sci-glow pointer-events-auto flex cursor-pointer items-center gap-2 border border-[#00e5ff]/70 bg-[#041022]/76 px-2.5 py-0.5 hover:border-[#8cf8ff] hover:bg-[#082244]/85 sm:px-3.5 sm:py-1"
              style={{ clipPath: 'polygon(8px 0, calc(100% - 8px) 0, 100% 50%, calc(100% - 8px) 100%, 8px 100%, 0 50%)' }}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#ffffff" strokeWidth="1.8" className="shrink-0">
                <circle cx="12" cy="12" r="9.5" />
                <ellipse cx="12" cy="12" rx="4.2" ry="9.5" />
                <line x1="2.5" y1="12" x2="21.5" y2="12" />
              </svg>
              <span className="font-display text-[10px] font-extrabold tracking-[0.14em] text-[#00e5ff] uppercase sm:text-xs">
                {hud.mode === 'open-world'
                  ? 'OPEN WORLD'
                  : hud.mode === 'arena-ffa'
                  ? `ARENA FFA · ${formatTimer(hud.matchTimeRemaining)}`
                  : `TDM ${hud.teamAlphaScore}–${hud.teamOmegaScore} · ${formatTimer(hud.matchTimeRemaining)}`}
              </span>
            </button>

            {/* Row 3: Interactive Chamfered Kills & Credits Plate (click to open Fleet Hangar) */}
            <button
              type="button"
              tabIndex={-1}
              onClick={blurAndCall(onOpenHangar)}
              title="Open Fleet Hangar & Credits Store"
              aria-label="Kills and Credits, open Fleet Hangar"
              className="sci-btn pointer-events-auto flex cursor-pointer items-center gap-2 border border-[#00e5ff]/55 bg-[#041022]/76 px-2.5 py-0.5 font-mono-num text-[10px] font-bold hover:border-[#8cf8ff] hover:bg-[#082244]/85 sm:gap-2.5 sm:px-3 sm:py-1 sm:text-xs"
              style={{ clipPath: 'polygon(7px 0, calc(100% - 7px) 0, 100% 50%, calc(100% - 7px) 100%, 7px 100%, 0 50%)' }}
            >
              <span className="flex items-center gap-1.5 text-white">
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#ffffff" strokeWidth="2">
                  <circle cx="12" cy="12" r="6" />
                  <line x1="12" y1="2" x2="12" y2="6" />
                  <line x1="12" y1="18" x2="12" y2="22" />
                  <line x1="2" y1="12" x2="6" y2="12" />
                  <line x1="18" y1="12" x2="22" y2="12" />
                </svg>
                <span>KILLS {hud.playerKills}</span>
              </span>

              <span className="h-3 w-px bg-[#00e5ff]/40" />

              <span className="flex items-center gap-1.5 text-amber-300">
                <svg width="13" height="13" viewBox="0 0 24 24" fill="#fbbf24" stroke="#fef08a" strokeWidth="1.2">
                  <ellipse cx="12" cy="7" rx="7" ry="3" />
                  <path d="M5 7v5c0 1.66 3.13 3 7 3s7-1.34 7-3V7" fill="#f59e0b" />
                  <path d="M5 12v5c0 1.66 3.13 3 7 3s7-1.34 7-3v-5" fill="#d97706" />
                </svg>
                <span>{profile.credits.toLocaleString()} CR</span>
              </span>
            </button>
          </div>
        </div>

        {/* ===================================================================
            BOTTOM-CENTER SPEED & BOOST MODULE (WITH CYAN WING FILAMENTS)
            Always visible on desktop & mobile — never collides with corners!
        ==================================================================== */}
        <div className="hud-scale-bc absolute bottom-2.5 left-1/2 -translate-x-1/2 sm:bottom-4">
          <div className="animate-hud-enter-bottom flex items-center">
            {/* Left glowing wing filament */}
            <div className="hidden items-center sm:flex" aria-hidden="true">
              <div className="h-1.5 w-1.5 rounded-full bg-[#00e5ff] sci-glow" />
              <div className="h-[1.5px] w-10 bg-gradient-to-r from-[#00e5ff]/55 to-[#00e5ff] lg:w-16" />
            </div>

            {/* Chamfered Hexagonal Speed + Boost Plate */}
            <div className="relative flex h-[34px] items-center justify-center px-5 sm:h-[44px] sm:px-7">
              <svg
                viewBox="0 0 320 48"
                preserveAspectRatio="none"
                className={`pointer-events-none absolute inset-0 h-full w-full ${
                  hud.isBoosting ? 'sci-glow-strong' : 'sci-glow'
                }`}
                aria-hidden="true"
              >
                <polygon
                  points="18,2 302,2 318,24 302,46 18,46 2,24"
                  fill="rgba(4, 15, 30, 0.80)"
                  stroke={hud.isBoosting ? '#7ef8ff' : '#00e5ff'}
                  strokeWidth="2.2"
                  strokeLinejoin="round"
                />
                <polygon
                  points="21,6 299,6 312,24 299,42 21,42 8,24"
                  fill="none"
                  stroke="#00e5ff"
                  strokeOpacity="0.24"
                  strokeWidth="0.9"
                />
              </svg>

              <div className="relative z-10 flex items-center gap-3 font-mono-num text-xs font-extrabold whitespace-nowrap sm:gap-5 sm:text-[15px]">
                {/* Speedometer gauge + live speed */}
                <span className="flex items-center gap-1.5 text-white sm:gap-2">
                  <svg width="18" height="14" viewBox="0 0 24 18" fill="none" stroke="#ffffff" strokeWidth="2" strokeLinecap="round" className="shrink-0">
                    <path d="M3 15a9 9 0 0 1 18 0" />
                    <line x1="12" y1="15" x2="16.5" y2="9.5" stroke="#00e5ff" />
                    <circle cx="12" cy="15" r="1.4" fill="#ffffff" />
                  </svg>
                  <span>{hud.speed} M/S</span>
                </span>

                <span className="h-4 w-px bg-[#00e5ff]/45" />

                {/* Boost bolt + live boost % */}
                <span
                  className={`flex items-center gap-1 sm:gap-1.5 ${
                    hud.isBoosting
                      ? 'animate-boost-pulse text-[#8cf8ff]'
                      : boostPct < 20
                      ? 'text-amber-300'
                      : 'text-[#00e5ff]'
                  }`}
                >
                  <svg width="14" height="16" viewBox="0 0 18 22" fill="currentColor" className="shrink-0">
                    <polygon points="10,1 2,13 8.5,13 7,21 16,9 9.5,9" />
                  </svg>
                  <span>BST {boostPct}%</span>
                </span>

                {/* Interactive Flight Mode Switch (Assisted / Advanced 6DOF) */}
                <span className="h-4 w-px bg-[#00e5ff]/45" />
                <button
                  type="button"
                  tabIndex={-1}
                  onClick={blurAndCall(onToggleFlightMode)}
                  title="Switch Flight Physics Mode: Assisted / Advanced 6DOF (V)"
                  aria-label={`Flight Mode ${hud.flightMode === 'advanced' ? 'Advanced' : 'Assisted'}. Click to switch`}
                  className={`pointer-events-auto cursor-pointer font-display text-[10px] font-extrabold tracking-[0.12em] uppercase transition-colors sm:text-[11px] ${
                    hud.flightMode === 'advanced'
                      ? 'text-amber-300 hover:text-amber-200'
                      : 'text-[#7ef8ff] hover:text-white'
                  }`}
                >
                  {hud.flightMode === 'advanced' ? 'ADV' : 'AST'}
                </button>

                {/* Auto-Level toggle badge when touch controls are hidden */}
                {!showTouch && (
                  <>
                    <span className="hidden h-4 w-px bg-[#00e5ff]/45 md:inline-block" />
                    <button
                      type="button"
                      tabIndex={-1}
                      onClick={blurAndCall(onToggleAutoLevel)}
                      title="Toggle Auto-Level Assist (L)"
                      className={`pointer-events-auto hidden cursor-pointer font-display text-[11px] font-bold tracking-wider uppercase transition-colors md:inline-block ${
                        hud.autoLevel ? 'text-[#22f088]' : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      LVL {hud.autoLevel ? 'ON' : 'OFF'}
                    </button>
                  </>
                )}
              </div>
            </div>

            {/* Right glowing wing filament */}
            <div className="hidden items-center sm:flex" aria-hidden="true">
              <div className="h-[1.5px] w-10 bg-gradient-to-l from-[#00e5ff]/55 to-[#00e5ff] lg:w-16" />
              <div className="h-1.5 w-1.5 rounded-full bg-[#00e5ff] sci-glow" />
            </div>
          </div>
        </div>
      </div>
    </>
  );
};
