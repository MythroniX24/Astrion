import React from 'react';
import { SHIP_SPECS } from '../../shared/constants/ships';
import type { GameMode, PilotProfileData } from '../../shared/types/game';

interface TitleOverlayProps {
  mode: GameMode;
  profile: PilotProfileData;
  isSignedIn: boolean;
  authEmail: string | null;
  onlinePlayers: number;
  onSelectMode: (mode: GameMode) => void;
  onLaunch: () => void;
  onOpenHangar: () => void;
  onOpenSettings: () => void;
  onChangeCallsign: (callsign: string) => void;
  onSignIn: () => void;
  onSignOut: () => void;
}

const MODE_OPTIONS: Array<{ id: GameMode; label: string }> = [
  { id: 'open-world', label: 'Open World' },
  { id: 'arena-ffa', label: 'Arena FFA' },
  { id: 'arena-tdm', label: 'Arena TDM' },
];

export const TitleOverlay: React.FC<TitleOverlayProps> = ({
  mode,
  profile,
  isSignedIn,
  authEmail,
  onlinePlayers,
  onSelectMode,
  onLaunch,
  onOpenHangar,
  onOpenSettings,
  onChangeCallsign,
  onSignIn,
  onSignOut,
}) => {
  const activeShip = SHIP_SPECS[profile.selectedShipId];

  return (
    <div
      className="pointer-events-none fixed inset-0 z-20 flex flex-col justify-between p-5 sm:p-8 lg:p-10"
      style={{
        background:
          'linear-gradient(95deg, rgba(4,7,15,0.82) 0%, rgba(4,7,15,0.44) 30%, rgba(4,7,15,0.04) 56%, rgba(4,7,15,0) 100%)',
      }}
    >
      {/* Top Bar: Minimal Sector Signal + Cloud Sync */}
      <div className="pointer-events-auto flex items-center justify-between gap-4">
        <div className="hud-stroke font-mono-num text-[11px] font-semibold tracking-[0.22em] text-sky-300/90 uppercase">
          AURELIA SECTOR · {onlinePlayers} ACTIVE
        </div>

        <div className="flex items-center gap-2">
          {isSignedIn ? (
            <button
              type="button"
              onClick={onSignOut}
              className="hud-surface border border-slate-700/80 px-3 py-1.5 text-xs font-medium text-slate-200 transition-colors hover:border-sky-400/60 hover:text-white"
              title={authEmail || 'Signed in with Google'}
            >
              Cloud Sync · Sign Out
            </button>
          ) : (
            <button
              type="button"
              onClick={onSignIn}
              className="hud-surface border border-sky-400/45 px-3.5 py-1.5 text-xs font-semibold tracking-wide text-sky-200 transition-colors hover:border-sky-300 hover:bg-sky-950/80"
            >
              Sign In · Cloud Sync
            </button>
          )}
        </div>
      </div>

      {/* Main Left-Third Command Lockup (Clean, uncluttered sci-fi silhouette) */}
      <div className="pointer-events-auto my-auto w-full max-w-[368px] space-y-4">
        <div className="flex items-center gap-3">
          <svg
            width="42"
            height="42"
            viewBox="0 0 48 48"
            fill="none"
            aria-hidden="true"
            className="shrink-0"
          >
            <path
              d="M24 3L44 38H32.5L24 22.5L15.5 38H4L24 3Z"
              fill="url(#astrion-grad)"
            />
            <path d="M24 26L30 43L24 39.2L18 43L24 26Z" fill="#f59e0b" />
            <line x1="7" y1="42" x2="41" y2="42" stroke="#38bdf8" strokeWidth="1.6" strokeOpacity="0.65" />
            <defs>
              <linearGradient id="astrion-grad" x1="24" y1="3" x2="24" y2="38" gradientUnits="userSpaceOnUse">
                <stop stopColor="#e0f2fe" />
                <stop offset="0.55" stopColor="#38bdf8" />
                <stop offset="1" stopColor="#0284c7" />
              </linearGradient>
            </defs>
          </svg>
          <h1 className="hud-stroke font-display text-5xl font-extrabold tracking-[0.18em] text-white sm:text-6xl">
            ASTRION
          </h1>
        </div>

        {/* Compact Pilot Callsign & Craft Card */}
        <div className="hud-surface hud-cut-corner border border-slate-700/75 p-3">
          <div className="flex items-center justify-between gap-2">
            <label
              htmlFor="astrion-callsign"
              className="text-[10px] font-bold tracking-[0.2em] text-slate-400 uppercase"
            >
              Callsign
            </label>
            <span className="font-mono-num text-[11px] font-semibold text-amber-300">
              {profile.credits.toLocaleString()} CR · {profile.xp.toLocaleString()} XP
            </span>
          </div>
          <input
            id="astrion-callsign"
            type="text"
            maxLength={20}
            value={profile.callsign}
            onChange={(e) => onChangeCallsign(e.target.value)}
            className="mt-1.5 w-full border border-slate-700 bg-slate-950/90 px-2.5 py-1.5 font-mono-num text-sm font-semibold tracking-wider text-white outline-none focus:border-sky-400"
            placeholder="VANGUARD-01"
          />
          <div className="mt-2 flex items-center justify-between text-xs text-slate-300">
            <strong className="font-display tracking-wider text-sky-300 uppercase">
              {activeShip.name}
            </strong>
            <span className="text-[11px] text-slate-400">{activeShip.role}</span>
          </div>
        </div>

        {/* Clean Segmented Mode Selector */}
        <div className="grid grid-cols-3 gap-1.5">
          {MODE_OPTIONS.map((opt) => {
            const active = mode === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => onSelectMode(opt.id)}
                className={`border px-2 py-2 text-center font-display text-xs font-bold tracking-wider uppercase transition-colors ${
                  active
                    ? 'border-sky-400 bg-sky-500/22 text-white'
                    : 'hud-surface border-slate-700/80 text-slate-300 hover:border-slate-500'
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>

        {/* Primary Launch CTA + Hangar / Settings */}
        <div className="space-y-2 pt-0.5">
          <button
            type="button"
            data-start="true"
            onClick={onLaunch}
            className="hud-cut-corner flex w-full cursor-pointer items-center justify-between bg-sky-400 px-5 py-3.5 font-display text-base font-extrabold tracking-[0.18em] text-slate-950 uppercase transition-all hover:bg-sky-300 active:scale-[0.99]"
          >
            <span>Launch Flight</span>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path
                d="M5 12H19M13 6L19 12L13 18"
                stroke="currentColor"
                strokeWidth="2.4"
                strokeLinecap="square"
              />
            </svg>
          </button>

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={onOpenHangar}
              className="hud-surface cursor-pointer border border-slate-600/80 px-4 py-2.5 font-display text-xs font-bold tracking-[0.14em] text-slate-100 uppercase transition-colors hover:border-sky-400 hover:text-sky-200"
            >
              Hangar &amp; Nav
            </button>
            <button
              type="button"
              onClick={onOpenSettings}
              className="hud-surface cursor-pointer border border-slate-600/80 px-4 py-2.5 font-display text-xs font-bold tracking-[0.14em] text-slate-100 uppercase transition-colors hover:border-sky-400 hover:text-sky-200"
            >
              Settings
            </button>
          </div>
        </div>
      </div>

      {/* Concise Flat Bottom Keybind Strip */}
      <div className="hud-stroke flex flex-wrap items-center justify-between gap-2 text-[11px] font-medium tracking-[0.12em] text-slate-300/85 uppercase">
        <span>W/S Thrust · A/D Strafe · Q/E Roll · Shift Boost · Space Fire · V Flight Mode</span>
        <span className="font-mono-num text-slate-400">ENTER TO LAUNCH</span>
      </div>
    </div>
  );
};
