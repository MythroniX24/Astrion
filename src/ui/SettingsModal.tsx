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
    <div className="fixed inset-0 z-30 flex items-center justify-center bg-black/72 p-4">
      <div className="hud-surface hud-cut-corner max-h-[90vh] w-full max-w-lg overflow-y-auto border border-sky-400/40 p-5 shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-700/80 pb-3">
          <h2 className="font-display text-lg font-extrabold tracking-[0.16em] text-white uppercase">
            Flight &amp; Graphics Settings
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="border border-slate-600 px-3 py-1 font-display text-xs font-bold tracking-wider text-slate-200 uppercase hover:border-sky-400"
          >
            Done
          </button>
        </div>

        <div className="mt-4 space-y-4 text-sm">
          {/* Graphics Quality */}
          <div>
            <div className="text-xs font-bold tracking-[0.14em] text-slate-300 uppercase">
              Graphics Quality &amp; Planet LOD
            </div>
            <div className="mt-1.5 grid grid-cols-3 gap-2">
              {QUALITIES.map((q) => (
                <button
                  key={q}
                  type="button"
                  onClick={() => update('quality', q)}
                  className={`border py-2 font-display text-xs font-bold tracking-widest uppercase ${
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

          {/* Flight Assist Toggles */}
          <div className="grid grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => update('autoLevel', !settings.autoLevel)}
              className={`border p-3 text-left ${
                settings.autoLevel
                  ? 'border-emerald-400/70 bg-emerald-950/40 text-emerald-200'
                  : 'border-slate-700 bg-slate-950/75 text-slate-300'
              }`}
            >
              <div className="font-display text-xs font-bold tracking-wider uppercase">
                Auto-Level Assist
              </div>
              <div className="mt-0.5 font-mono-num text-[11px]">
                {settings.autoLevel ? 'ENABLED [L]' : 'DISABLED [L]'}
              </div>
            </button>

            <button
              type="button"
              onClick={() => update('invertPitch', !settings.invertPitch)}
              className={`border p-3 text-left ${
                settings.invertPitch
                  ? 'border-sky-400/70 bg-sky-950/40 text-sky-200'
                  : 'border-slate-700 bg-slate-950/75 text-slate-300'
              }`}
            >
              <div className="font-display text-xs font-bold tracking-wider uppercase">
                Invert Pitch Axis
              </div>
              <div className="mt-0.5 font-mono-num text-[11px]">
                {settings.invertPitch ? 'INVERTED' : 'STANDARD'}
              </div>
            </button>
          </div>

          {/* Mouse Steering Sensitivity */}
          <div>
            <div className="flex justify-between text-xs font-bold tracking-[0.14em] text-slate-300 uppercase">
              <span>Mouse Steering Sensitivity</span>
              <span className="font-mono-num text-sky-300">
                {settings.mouseSensitivity.toFixed(1)}x
              </span>
            </div>
            <input
              type="range"
              min="0.5"
              max="2.0"
              step="0.1"
              value={settings.mouseSensitivity}
              onChange={(e) => update('mouseSensitivity', Number(e.target.value))}
              className="mt-1.5 w-full accent-sky-400"
            />
          </div>

          {/* Joystick Rotation Sensitivity */}
          <div>
            <div className="flex justify-between text-xs font-bold tracking-[0.14em] text-slate-300 uppercase">
              <span>Joystick Rotation Sensitivity</span>
              <span className="font-mono-num text-sky-300">
                {(settings.joystickSensitivity ?? 1.0).toFixed(1)}x
              </span>
            </div>
            <input
              type="range"
              min="0.5"
              max="2.0"
              step="0.1"
              value={settings.joystickSensitivity ?? 1.0}
              onChange={(e) => update('joystickSensitivity', Number(e.target.value))}
              className="mt-1.5 w-full accent-sky-400"
            />
          </div>

          {/* Space Flight Inertia */}
          <div>
            <div className="flex justify-between text-xs font-bold tracking-[0.14em] text-slate-300 uppercase">
              <span>Space Flight Drift / Inertia</span>
              <span className="font-mono-num text-sky-300">
                {Math.round((settings.flightInertia ?? 0.56) * 100)}%
              </span>
            </div>
            <input
              type="range"
              min="0.15"
              max="0.95"
              step="0.05"
              value={settings.flightInertia ?? 0.56}
              onChange={(e) => update('flightInertia', Number(e.target.value))}
              className="mt-1.5 w-full accent-sky-400"
            />
          </div>

          {/* Audio Volume & Mute */}
          <div>
            <div className="flex items-center justify-between text-xs font-bold tracking-[0.14em] text-slate-300 uppercase">
              <span>Master Audio Volume</span>
              <button
                type="button"
                onClick={() => update('muted', !settings.muted)}
                className="font-mono-num text-sky-300 hover:underline"
              >
                {settings.muted ? 'MUTED' : `${Math.round(settings.masterVolume * 100)}%`}
              </button>
            </div>
            <input
              type="range"
              min="0"
              max="1"
              step="0.05"
              value={settings.muted ? 0 : settings.masterVolume}
              onChange={(e) => {
                const v = Number(e.target.value);
                onChange({ ...settings, masterVolume: v, muted: v === 0 });
              }}
              className="mt-1.5 w-full accent-sky-400"
            />
          </div>

          {/* On-Screen Cockpit Flight Controls Visibility */}
          <div>
            <div className="text-xs font-bold tracking-[0.14em] text-slate-300 uppercase">
              On-Screen Cockpit Controls
            </div>
            <div className="mt-1.5 grid grid-cols-3 gap-2">
              {(['always', 'auto', 'off'] as const).map((opt) => (
                <button
                  key={opt}
                  type="button"
                  onClick={() => update('showTouchControls', opt)}
                  className={`border py-1.5 font-display text-xs font-bold tracking-widest uppercase ${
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

          {/* Fullscreen & Mobile Landscape Toggle */}
          {onToggleFullscreen && (
            <button
              type="button"
              onClick={onToggleFullscreen}
              className={`flex w-full items-center justify-between border px-3 py-2.5 text-left ${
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
          <div className="border-t border-slate-700/80 pt-3 font-mono-num text-[11px] leading-relaxed text-slate-400">
            W/S: Thrust · A/D: Strafe · R/F: Ascend/Descend · Arrows / Mouse Drag: Pitch &amp; Yaw ·
            Q/E: Roll · Shift: Boost · Ctrl/C: Brake · Space / Click: Fire · L: Auto-Level · H: Hangar · P/Esc: Pause
          </div>
        </div>
      </div>
    </div>
  );
};
