import React from 'react';
import type { HudSnapshot, ShipModuleId } from '../../shared/types/game';

interface RepairModalProps {
  hud: HudSnapshot;
  onRepairComponent: (moduleId: ShipModuleId) => void;
  onRepairFull: () => void;
  onFieldRepair: () => void;
  onEmergencyStabilize: () => void;
  onEmergencyTow: () => void;
  onClose: () => void;
}

const MODULE_LIST: ReadonlyArray<{ id: ShipModuleId; label: string }> = [
  { id: 'hull', label: 'HULL' },
  { id: 'cockpit', label: 'COCKPIT' },
  { id: 'leftWing', label: 'L-WING' },
  { id: 'rightWing', label: 'R-WING' },
  { id: 'mainEngines', label: 'ENGINES' },
  { id: 'secondaryEngines', label: 'BOOST' },
  { id: 'rcsThrusters', label: 'RCS' },
  { id: 'stabilizer', label: 'TAIL' },
  { id: 'shieldGenerator', label: 'SHIELDS' },
  { id: 'electricalPower', label: 'POWER' },
  { id: 'fuelSystem', label: 'FUEL' },
  { id: 'weapons', label: 'WEAPONS' },
  { id: 'sensorsTargeting', label: 'SENSORS' },
  { id: 'flightControl', label: 'CONTROL' },
  { id: 'communications', label: 'COMMS' },
  { id: 'landingGear', label: 'GEAR' },
];

function getHealthStroke(hp: number): string {
  if (hp >= 90) return '#00e5ff';
  if (hp >= 65) return '#38bdf8';
  if (hp >= 35) return '#f59e0b';
  return '#ff2e55';
}

function getHealthFill(hp: number): string {
  if (hp >= 90) return 'rgba(0, 229, 255, 0.16)';
  if (hp >= 65) return 'rgba(56, 189, 248, 0.22)';
  if (hp >= 35) return 'rgba(245, 158, 11, 0.28)';
  return 'rgba(255, 46, 85, 0.36)';
}

function getBarColorClass(hp: number): string {
  if (hp >= 90) return 'bg-[#00e5ff]';
  if (hp >= 65) return 'bg-sky-400';
  if (hp >= 35) return 'bg-amber-400';
  return 'bg-[#ff2e55]';
}

function getTextColorClass(hp: number): string {
  if (hp >= 90) return 'text-[#7ef8ff]';
  if (hp >= 65) return 'text-sky-300';
  if (hp >= 35) return 'text-amber-300';
  return 'text-[#ff5778]';
}

export const RepairModal: React.FC<RepairModalProps> = ({
  hud,
  onRepairComponent,
  onRepairFull,
  onFieldRepair,
  onEmergencyStabilize,
  onEmergencyTow,
  onClose,
}) => {
  const hullPct = Math.round((hud.hull / Math.max(1, hud.maxHull)) * 100);
  const shieldPct = Math.round((hud.shield / Math.max(1, hud.maxShield)) * 100);
  const dmg = hud.shipDamage;
  const modules = dmg?.modules;

  const getHp = (id: ShipModuleId): number => {
    if (modules && typeof modules[id] === 'number') {
      return Math.round(modules[id]);
    }
    return id === 'hull' ? hullPct : 100;
  };

  const structuralPct = dmg ? Math.round(dmg.structuralIntegrityPct) : hullPct;
  const damagedCount = MODULE_LIST.filter((m) => getHp(m.id) < 99).length;
  const isDamaged =
    hullPct < 100 ||
    damagedCount > 0 ||
    (dmg != null && dmg.overallLevel !== 'NOMINAL');
  const cooldownSec = dmg ? Math.ceil(dmg.fieldRepairCooldownSec) : 0;
  const canFieldRepair = isDamaged && cooldownSec <= 0;

  // Schematic zone healths
  const cockpitHp = getHp('cockpit');
  const hullHp = Math.min(getHp('hull'), hullPct);
  const leftWingHp = getHp('leftWing');
  const rightWingHp = getHp('rightWing');
  const portEngineHp = dmg ? Math.round(dmg.portEnginePct) : getHp('mainEngines');
  const starboardEngineHp = dmg ? Math.round(dmg.starboardEnginePct) : getHp('mainEngines');
  const tailHp = getHp('stabilizer');
  const shieldGenHp = getHp('shieldGenerator');
  const weaponsHp = getHp('weapons');

  return (
    <div
      data-testid="repair-modal"
      className="fixed inset-0 z-30 flex items-center justify-center bg-[#020814]/82 p-2.5 backdrop-blur-md sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className={`hud-surface hud-cut-corner flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden border shadow-2xl ${
          isDamaged ? 'border-[#ff2e55]/65' : 'border-[#00e5ff]/45'
        }`}
      >
        {/* Top Bar */}
        <div
          className={`flex items-center justify-between border-b px-4 py-3 sm:px-5 ${
            isDamaged
              ? 'border-[#ff2e55]/35 bg-[#2a0712]/55'
              : 'border-[#00e5ff]/25 bg-[#041428]/70'
          }`}
        >
          <div className="flex items-center gap-3">
            <div
              className={`flex h-9 w-9 items-center justify-center border ${
                isDamaged
                  ? 'border-[#ff2e55]/75 bg-[#ff2e55]/18 text-[#ff5c7c]'
                  : 'border-[#00e5ff]/55 bg-[#00e5ff]/12 text-[#00e5ff]'
              }`}
              style={{
                clipPath:
                  'polygon(25% 4%, 75% 4%, 98% 50%, 75% 96%, 25% 96%, 2% 50%)',
              }}
            >
              <svg
                width="17"
                height="17"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.1"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z" />
              </svg>
            </div>

            <div className="flex items-baseline gap-3">
              <h2 className="font-display text-base font-extrabold tracking-[0.18em] text-white uppercase sm:text-lg">
                REPAIR
              </h2>
              <span
                data-testid="repair-integrity-pct"
                className={`font-mono-num text-base font-extrabold sm:text-lg ${getTextColorClass(
                  structuralPct
                )}`}
              >
                {structuralPct}%
              </span>
              {dmg?.stationRepairActive && (
                <span className="font-display text-[11px] font-bold tracking-[0.14em] text-emerald-300 uppercase">
                  STATION FIELD
                </span>
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close Repair Screen"
            className="flex h-8 w-8 cursor-pointer items-center justify-center border border-slate-600/80 bg-slate-950/75 text-slate-200 transition-colors hover:border-[#00e5ff] hover:text-white"
          >
            <svg
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.4"
              strokeLinecap="round"
            >
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>

        {/* Main 2-Column Body */}
        <div className="grid min-h-0 flex-1 grid-cols-1 gap-4 overflow-y-auto p-4 md:grid-cols-12 sm:p-5">
          {/* Left: Interactive Ship Blueprint + Hull/Shield Gauges */}
          <div className="flex flex-col justify-between border border-slate-700/60 bg-[#030b18]/80 p-3.5 md:col-span-4">
            <div className="relative flex flex-1 items-center justify-center py-1">
              <svg
                viewBox="0 0 220 230"
                className="h-44 w-44 sm:h-52 sm:w-52 md:h-56 md:w-56"
                role="img"
                aria-label="Spacecraft Damage Schematic"
              >
                {/* Subtle Blueprint Grid Crosshair */}
                <circle
                  cx="110"
                  cy="115"
                  r="96"
                  fill="none"
                  stroke={getHealthStroke(shieldGenHp)}
                  strokeOpacity={shieldPct > 15 ? 0.32 : 0.16}
                  strokeWidth="1.2"
                  strokeDasharray="6 6"
                  className="cursor-pointer"
                  onClick={() => onRepairComponent('shieldGenerator')}
                />
                <line
                  x1="110"
                  y1="10"
                  x2="110"
                  y2="220"
                  stroke="#00e5ff"
                  strokeOpacity="0.1"
                  strokeWidth="1"
                />
                <line
                  x1="14"
                  y1="115"
                  x2="206"
                  y2="115"
                  stroke="#00e5ff"
                  strokeOpacity="0.1"
                  strokeWidth="1"
                />

                {/* Port Wing (Clickable) */}
                <polygon
                  points="92,94 20,148 34,164 90,144"
                  fill={getHealthFill(leftWingHp)}
                  stroke={getHealthStroke(leftWingHp)}
                  strokeWidth="2"
                  strokeLinejoin="round"
                  strokeDasharray={leftWingHp <= 28 ? '5 4' : undefined}
                  className="cursor-pointer transition-opacity hover:opacity-85"
                  onClick={() => onRepairComponent('leftWing')}
                />

                {/* Starboard Wing (Clickable) */}
                <polygon
                  points="128,94 200,148 186,164 130,144"
                  fill={getHealthFill(rightWingHp)}
                  stroke={getHealthStroke(rightWingHp)}
                  strokeWidth="2"
                  strokeLinejoin="round"
                  strokeDasharray={rightWingHp <= 28 ? '5 4' : undefined}
                  className="cursor-pointer transition-opacity hover:opacity-85"
                  onClick={() => onRepairComponent('rightWing')}
                />

                {/* Wingtip Weapon Hardpoints (Clickable) */}
                <rect
                  x="26"
                  y="130"
                  width="9"
                  height="26"
                  rx="2"
                  fill={getHealthFill(weaponsHp)}
                  stroke={getHealthStroke(weaponsHp)}
                  strokeWidth="1.6"
                  className="cursor-pointer transition-opacity hover:opacity-85"
                  onClick={() => onRepairComponent('weapons')}
                />
                <rect
                  x="185"
                  y="130"
                  width="9"
                  height="26"
                  rx="2"
                  fill={getHealthFill(weaponsHp)}
                  stroke={getHealthStroke(weaponsHp)}
                  strokeWidth="1.6"
                  className="cursor-pointer transition-opacity hover:opacity-85"
                  onClick={() => onRepairComponent('weapons')}
                />

                {/* Central Hull Spine (Clickable) */}
                <polygon
                  points="110,20 128,68 132,162 110,174 88,162 92,68"
                  fill={getHealthFill(hullHp)}
                  stroke={getHealthStroke(hullHp)}
                  strokeWidth="2.2"
                  strokeLinejoin="round"
                  className="cursor-pointer transition-opacity hover:opacity-85"
                  onClick={() => onRepairComponent('hull')}
                />

                {/* Cockpit Canopy (Clickable) */}
                <polygon
                  points="110,44 121,76 110,92 99,76"
                  fill={getHealthFill(cockpitHp)}
                  stroke={getHealthStroke(cockpitHp)}
                  strokeWidth="2"
                  strokeLinejoin="round"
                  className="cursor-pointer transition-opacity hover:opacity-85"
                  onClick={() => onRepairComponent('cockpit')}
                />

                {/* Twin Tail Stabilizers (Clickable) */}
                <polygon
                  points="86,158 64,196 80,200 96,170"
                  fill={getHealthFill(tailHp)}
                  stroke={getHealthStroke(tailHp)}
                  strokeWidth="1.8"
                  strokeLinejoin="round"
                  strokeDasharray={tailHp <= 32 ? '4 3' : undefined}
                  className="cursor-pointer transition-opacity hover:opacity-85"
                  onClick={() => onRepairComponent('stabilizer')}
                />
                <polygon
                  points="134,158 156,196 140,200 124,170"
                  fill={getHealthFill(tailHp)}
                  stroke={getHealthStroke(tailHp)}
                  strokeWidth="1.8"
                  strokeLinejoin="round"
                  strokeDasharray={tailHp <= 32 ? '4 3' : undefined}
                  className="cursor-pointer transition-opacity hover:opacity-85"
                  onClick={() => onRepairComponent('stabilizer')}
                />

                {/* Twin Aft Thruster Nacelles (Clickable) */}
                <rect
                  x="93"
                  y="172"
                  width="13"
                  height="26"
                  rx="2"
                  fill={getHealthFill(portEngineHp)}
                  stroke={getHealthStroke(portEngineHp)}
                  strokeWidth="2"
                  strokeDasharray={portEngineHp <= 22 ? '4 3' : undefined}
                  className="cursor-pointer transition-opacity hover:opacity-85"
                  onClick={() => onRepairComponent('mainEngines')}
                />
                <rect
                  x="114"
                  y="172"
                  width="13"
                  height="26"
                  rx="2"
                  fill={getHealthFill(starboardEngineHp)}
                  stroke={getHealthStroke(starboardEngineHp)}
                  strokeWidth="2"
                  strokeDasharray={starboardEngineHp <= 22 ? '4 3' : undefined}
                  className="cursor-pointer transition-opacity hover:opacity-85"
                  onClick={() => onRepairComponent('mainEngines')}
                />
              </svg>
            </div>

            {/* Compact Hull & Shield Bars */}
            <div className="mt-2 space-y-2 border-t border-slate-800/90 pt-3">
              <div>
                <div className="mb-1 flex items-center justify-between text-[11px] font-bold tracking-[0.12em]">
                  <span className="font-display text-slate-300 uppercase">HULL</span>
                  <span className={`font-mono-num ${getTextColorClass(hullPct)}`}>
                    {hullPct}%
                  </span>
                </div>
                <div className="h-1.5 w-full overflow-hidden bg-slate-900">
                  <div
                    className={`h-full transition-all duration-200 ${getBarColorClass(hullPct)}`}
                    style={{ width: `${Math.max(0, Math.min(100, hullPct))}%` }}
                  />
                </div>
              </div>

              <div>
                <div className="mb-1 flex items-center justify-between text-[11px] font-bold tracking-[0.12em]">
                  <span className="font-display text-slate-300 uppercase">SHIELD</span>
                  <span className="font-mono-num text-[#7ef8ff]">{shieldPct}%</span>
                </div>
                <div className="h-1.5 w-full overflow-hidden bg-slate-900">
                  <div
                    className="h-full bg-[#00e5ff] transition-all duration-200"
                    style={{ width: `${Math.max(0, Math.min(100, shieldPct))}%` }}
                  />
                </div>
              </div>
            </div>
          </div>

          {/* Right: 16-Module Clickable Repair Grid */}
          <div className="grid h-full grid-cols-2 auto-rows-fr gap-2 sm:grid-cols-4 md:col-span-8">
            {MODULE_LIST.map((mod) => {
              const hp = getHp(mod.id);
              const needsRepair = hp < 100 || (mod.id === 'hull' && hullPct < 100);
              const displayHp = mod.id === 'hull' ? Math.min(hp, hullPct) : hp;
              const critical = displayHp < 35;
              const warning = displayHp >= 35 && displayHp < 75;

              return (
                <button
                  key={mod.id}
                  type="button"
                  data-testid={`repair-mod-${mod.id}`}
                  disabled={!needsRepair}
                  onClick={() => onRepairComponent(mod.id)}
                  className={`group flex flex-col justify-between border px-2.5 py-2.5 text-left transition-all ${
                    critical
                      ? 'cursor-pointer border-[#ff2e55]/80 bg-[#3a0714]/75 hover:border-[#ff708c] hover:bg-[#4e0b1d]/85'
                      : warning
                      ? 'cursor-pointer border-amber-400/70 bg-amber-950/35 hover:border-amber-300 hover:bg-amber-950/55'
                      : needsRepair
                      ? 'cursor-pointer border-sky-400/60 bg-[#071b33]/75 hover:border-[#00e5ff] hover:bg-[#0b2747]/85'
                      : 'cursor-default border-slate-800/90 bg-[#040d1b]/65'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="truncate font-display text-[11px] font-bold tracking-[0.11em] text-slate-100 uppercase">
                      {mod.label}
                    </span>
                    <span
                      className={`font-mono-num text-xs font-extrabold ${getTextColorClass(
                        displayHp
                      )}`}
                    >
                      {displayHp}%
                    </span>
                  </div>

                  <div className="mt-2 h-1.5 w-full overflow-hidden bg-slate-950/90">
                    <div
                      className={`h-full transition-all duration-200 ${getBarColorClass(
                        displayHp
                      )}`}
                      style={{ width: `${Math.max(0, Math.min(100, displayHp))}%` }}
                    />
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Footer Action Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-700/70 bg-[#030b18]/90 px-4 py-3 sm:px-5">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              data-testid="repair-all-btn"
              disabled={!isDamaged}
              onClick={onRepairFull}
              className={`whitespace-nowrap border px-4 py-2 font-display text-xs font-extrabold tracking-[0.15em] uppercase transition-all ${
                isDamaged
                  ? 'cursor-pointer border-emerald-400 bg-emerald-500/22 text-emerald-100 hover:bg-emerald-500/35'
                  : 'cursor-not-allowed border-slate-700/80 bg-slate-900/60 text-slate-500'
              }`}
            >
              REPAIR ALL
            </button>

            <button
              type="button"
              data-testid="repair-field-btn"
              disabled={!canFieldRepair}
              onClick={onFieldRepair}
              className={`whitespace-nowrap border px-3.5 py-2 font-display text-xs font-bold tracking-[0.13em] uppercase transition-all ${
                canFieldRepair
                  ? 'cursor-pointer border-[#00e5ff]/75 bg-[#00e5ff]/14 text-[#9af6ff] hover:bg-[#00e5ff]/26'
                  : 'cursor-not-allowed border-slate-700/80 bg-slate-900/60 text-slate-500'
              }`}
            >
              {cooldownSec > 0 ? `NANITES ${cooldownSec}S` : 'FIELD 62%'}
            </button>

            <button
              type="button"
              data-testid="repair-stabilize-btn"
              onClick={onEmergencyStabilize}
              className="cursor-pointer whitespace-nowrap border border-sky-400/55 bg-sky-950/45 px-3.5 py-2 font-display text-xs font-bold tracking-[0.13em] text-sky-100 uppercase transition-all hover:border-sky-300 hover:bg-sky-900/55"
            >
              STABILIZE
            </button>
          </div>

          <button
            type="button"
            data-testid="repair-tow-btn"
            onClick={() => {
              onEmergencyTow();
              onClose();
            }}
            className={`cursor-pointer whitespace-nowrap border px-3.5 py-2 font-display text-xs font-bold tracking-[0.13em] uppercase transition-all ${
              dmg?.disabled || structuralPct < 40
                ? 'border-[#ff2e55]/85 bg-[#ff2e55]/22 text-[#ff9db0] hover:bg-[#ff2e55]/35'
                : 'border-amber-400/60 bg-amber-950/35 text-amber-200 hover:border-amber-300 hover:bg-amber-900/50'
            }`}
          >
            TOW · CITADEL
          </button>
        </div>
      </div>
    </div>
  );
};
