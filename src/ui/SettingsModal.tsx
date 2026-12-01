import React from 'react';
import type { GameSettings, QualityLevel } from '../../shared/types/game';

interface SettingsModalProps {
  settings: GameSettings;
  isFullscreen?: boolean;
  onToggleFullscreen?: () => void;
  onChange: (next: GameSettings) => void;
  onClose: () => void;
}

const QUALITIES: QualityLevel[] = ['LOW', 'MEDIUM', 'HIGH'];

export const SettingsModal: React.FC<SettingsModalProps> = ({
  settings,
  isFullscreen = false,
  onToggleFullscreen,
  onChange,
  onClose,
}) => {
  const update = <K extends keyof GameSettings>(key: K, value: GameSettings[K]) => {
    onChange({ ...settings, [key]: value });
  };

  return (
    <div className="fixed inset-0 z-30 flex items-center justify-center bg-black/72 p-3 sm:p-4">
      <div className="hud-surface hud-cut-corner max-h-[92vh] w-full max-w-xl overflow-y-auto border border-sky-400/40 p-4 shadow-2xl sm:p-5">
        <div className="flex items-center justify-between border-b border-slate-700/80 pb-2.5">
          <h2 className="font-display text-base font-extrabold tracking-[0.16em] text-white uppercase sm:text-lg">
            Flight &amp; Graphics Settings
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="cursor-pointer border border-slate-600 px-3 py-1 font-display text-xs font-bold tracking-wider text-slate-200 uppercase hover:border-sky-400"
          >
            Done
          </button>
        </div>

        <div className="mt-3 space-y-3 text-sm">
          {/* Graphics Quality */}
          <div>
            <div className="text-[11px] font-bold tracking-[0.14em] text-slate-300 uppercase">
              Graphics Quality &amp; Planet LOD
            </div>
            <div className="mt-1 grid grid-cols-3 gap-2">
              {QUALITIES.map((q) => (
                <button
                  key={q}
                  type="button"
                  onClick={() => update('quality', q)}
                  className={`cursor-pointer border py-1.5 font-display text-xs font-bold tracking-widest uppercase ${
                    settings.quality === q
                      ? 'border-sky-400 bg-sky-500/25 text-white'
                      : 'border-slate-700 bg-slate-950/80 text-slate-300 hover:border-slate-500'
                  }`}
                >
                  {q}
                </button>
              ))}
            </div>
          </div>

          {/* Flight Control Mode: Assisted vs Advanced 6DOF */}
          <div>
            <div className="text-[11px] font-bold tracking-[0.14em] text-slate-300 uppercase">
              Flight Physics Mode [V]
            </div>
            <div className="mt-1 grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => update('flightMode', 'assisted')}
                className={`cursor-pointer border p-2 text-left transition-colors ${
                  (settings.flightMode ?? 'assisted') === 'assisted'
                    ? 'border-sky-400 bg-sky-500/25 text-white'
                    : 'border-slate-700 bg-slate-950/80 text-slate-300 hover:border-slate-500'
                }`}
              >
                <div className="font-display text-xs font-bold tracking-wider uppercase">
                  Assisted
                </div>
                <div className="mt-0.5 text-[10px] text-slate-400">
                  Stabilized · Smooth Mobile Control
                </div>
              </button>
              <button
                type="button"
                onClick={() => update('flightMode', 'advanced')}
                className={`cursor-pointer border p-2 text-left transition-colors ${
                  settings.flightMode === 'advanced'
                    ? 'border-amber-400 bg-amber-500/20 text-amber-100'
                    : 'border-slate-700 bg-slate-950/80 text-slate-300 hover:border-slate-500'
                }`}
              >
                <div className="font-display text-xs font-bold tracking-wider uppercase">
                  Advanced 6DOF
                </div>
                <div className="mt-0.5 text-[10px] text-slate-400">
                  True Vacuum Drift · No Auto-Upright
                </div>
              </button>
            </div>
          </div>

          {/* Flight Assist Toggles */}
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => update('autoLevel', !settings.autoLevel)}
              className={`cursor-pointer border p-2.5 text-left ${
                settings.autoLevel
                  ? 'border-emerald-400/70 bg-emerald-950/40 text-emerald-200'
                  : 'border-slate-700 bg-slate-950/75 text-slate-300'
              }`}
            >
              <div className="font-display text-xs font-bold tracking-wider uppercase">
                Auto-Level Assist
              </div>
              <div className="mt-0.5 font-mono-num text-[10px]">
                {settings.autoLevel ? 'ENABLED [L]' : 'DISABLED [L]'}
              </div>
            </button>

            <button
              type="button"
              onClick={() => update('invertPitch', !settings.invertPitch)}
              className={`cursor-pointer border p-2.5 text-left ${
                settings.invertPitch
                  ? 'border-sky-400/70 bg-sky-950/40 text-sky-200'
                  : 'border-slate-700 bg-slate-950/75 text-slate-300'
              }`}
            >
              <div className="font-display text-xs font-bold tracking-wider uppercase">
                Invert Pitch Axis
              </div>
              <div className="mt-0.5 font-mono-num text-[10px]">
                {settings.invertPitch ? 'INVERTED' : 'STANDARD'}
              </div>
            </button>
          </div>

          {/* Responsive 2-Column Sliders Grid */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <div className="flex justify-between text-[11px] font-bold tracking-[0.12em] text-slate-300 uppercase">
                <span>Mouse Sensitivity</span>
                <span className="font-mono-num text-sky-300">
                  {settings.mouseSensitivity.toFixed(1)}x
                </span>
              </div>
              <input
                type="range"
                aria-label="Mouse Steering Sensitivity"
                min="0.5"
                max="2.0"
                step="0.1"
                value={settings.mouseSensitivity}
                onChange={(e) => update('mouseSensitivity', Number(e.target.value))}
                className="mt-1 w-full accent-sky-400"
              />
            </div>

            <div>
              <div className="flex justify-between text-[11px] font-bold tracking-[0.12em] text-slate-300 uppercase">
                <span>Joystick Steering</span>
                <span className="font-mono-num text-sky-300">
                  {(settings.joystickSensitivity ?? 1.0).toFixed(1)}x
                </span>
              </div>
              <input
                type="range"
                aria-label="Joystick Steering Sensitivity"
                min="0.5"
                max="2.0"
                step="0.1"
                value={settings.joystickSensitivity ?? 1.0}
                onChange={(e) => update('joystickSensitivity', Number(e.target.value))}
                className="mt-1 w-full accent-sky-400"
              />
            </div>

            <div>
              <div className="flex justify-between text-[11px] font-bold tracking-[0.12em] text-slate-300 uppercase">
                <span>Camera Orbit</span>
                <span className="font-mono-num text-sky-300">
                  {(settings.cameraSensitivity ?? 1.0).toFixed(1)}x
                </span>
              </div>
              <input
                type="range"
                aria-label="Camera Orbit Sensitivity"
                min="0.4"
                max="2.0"
                step="0.1"
                value={settings.cameraSensitivity ?? 1.0}
                onChange={(e) => update('cameraSensitivity', Number(e.target.value))}
                className="mt-1 w-full accent-sky-400"
              />
            </div>

            <div>
              <div className="flex justify-between text-[11px] font-bold tracking-[0.12em] text-slate-300 uppercase">
                <span>Space Drift / Inertia</span>
                <span className="font-mono-num text-sky-300">
                  {Math.round((settings.flightInertia ?? 0.56) * 100)}%
                </span>
              </div>
              <input
                type="range"
                aria-label="Space Flight Drift Inertia"
                min="0.15"
                max="0.95"
                step="0.05"
                value={settings.flightInertia ?? 0.56}
                onChange={(e) => update('flightInertia', Number(e.target.value))}
                className="mt-1 w-full accent-sky-400"
              />
            </div>
          </div>

          {/* Audio Volume & On-Screen Controls */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <div className="flex items-center justify-between text-[11px] font-bold tracking-[0.12em] text-slate-300 uppercase">
                <span>Master Audio</span>
                <button
                  type="button"
                  onClick={() => update('muted', !settings.muted)}
                  className="cursor-pointer font-mono-num text-sky-300 hover:underline"
                >
                  {settings.muted ? 'MUTED' : `${Math.round(settings.masterVolume * 100)}%`}
                </button>
              </div>
              <input
                type="range"
                aria-label="Master Audio Volume"
                min="0"
                max="1"
                step="0.05"
                value={settings.muted ? 0 : settings.masterVolume}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  onChange({ ...settings, masterVolume: v, muted: v === 0 });
                }}
                className="mt-1 w-full accent-sky-400"
              />
            </div>

            <div>
              <div className="text-[11px] font-bold tracking-[0.12em] text-slate-300 uppercase">
                On-Screen Controls
              </div>
              <div className="mt-1 grid grid-cols-3 gap-1.5">
                {(['always', 'auto', 'off'] as const).map((opt) => (
                  <button
                    key={opt}
                    type="button"
                    onClick={() => update('showTouchControls', opt)}
                    className={`cursor-pointer border py-1 font-display text-[11px] font-bold tracking-widest uppercase ${
                      settings.showTouchControls === opt
                        ? 'border-sky-400 bg-sky-500/25 text-white'
                        : 'border-slate-700 bg-slate-950/80 text-slate-300'
                    }`}
                  >
                    {opt}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Fullscreen & Mobile Landscape Toggle */}
          {onToggleFullscreen && (
            <button
              type="button"
              onClick={onToggleFullscreen}
              className={`flex w-full cursor-pointer items-center justify-between border px-3 py-2 text-left ${
                isFullscreen
                  ? 'border-sky-400 bg-sky-500/20 text-white'
                  : 'border-slate-700 bg-slate-950/80 text-slate-200 hover:border-sky-400/70'
              }`}
            >
              <span className="font-display text-xs font-bold tracking-[0.14em] uppercase">
                Fullscreen &amp; Landscape Display
              </span>
              <span className="font-mono-num text-[11px] font-bold text-sky-300 uppercase">
                {isFullscreen ? 'ACTIVE · EXIT' : 'ENTER FULLSCREEN'}
              </span>
            </button>
          )}

          {/* Compact 6DOF Key Reference */}
          <div className="border-t border-slate-700/80 pt-2.5 font-mono-num text-[10px] leading-relaxed text-slate-400">
            W/S: Thrust · A/D: Strafe · R/F: Ascend/Descend · Left Stick / Arrows / Mouse: Pitch &amp; Yaw ·
            Q/E: Roll · Shift: Boost · Ctrl/C: Brake · Space: Fire · V: Assisted/Advanced · L: Auto-Level ·
            Right-Drag / Touch-Drag: Orbit Camera
          </div>
        </div>
      </div>
    </div>
  );
};
