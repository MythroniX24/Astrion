import React from 'react';
import type { GamePhase, HudSnapshot } from '../../shared/types/game';

interface StatusModalProps {
  phase: GamePhase;
  hud: HudSnapshot;
  onResume: () => void;
  onRestart: () => void;
  onOpenHangar: () => void;
  onOpenSettings: () => void;
  onReturnTitle: () => void;
}

export const StatusModal: React.FC<StatusModalProps> = ({
  phase,
  hud,
  onResume,
  onRestart,
  onOpenHangar,
  onOpenSettings,
  onReturnTitle,
}) => {
  if (phase !== 'paused' && phase !== 'gameover') return null;

  const isGameOver = phase === 'gameover';
  const isVictory = hud.matchOutcome === 'victory';

  return (
    <div className="fixed inset-0 z-25 flex items-center justify-center bg-black/68 p-4">
      <div className="hud-surface hud-cut-corner max-h-[92vh] w-full max-w-sm overflow-y-auto border border-sky-400/45 p-6 shadow-2xl">
        <div className="text-center">
          <div
            className={`font-mono-num text-[11px] font-bold tracking-[0.22em] uppercase ${
              isGameOver
                ? isVictory
                  ? 'text-emerald-300'
                  : 'text-rose-400'
                : 'text-sky-300'
            }`}
          >
            {isGameOver ? 'SORTIE COMPLETE' : 'FLIGHT DECK PAUSED'}
          </div>
          <h2 className="mt-1 font-display text-3xl font-extrabold tracking-[0.16em] text-white uppercase">
            {isGameOver ? (isVictory ? 'VICTORY' : 'HULL BREACHED') : 'PAUSED'}
          </h2>
        </div>

        {/* Summary Telemetry */}
        <div className="mt-4 grid grid-cols-3 gap-2 border border-slate-700/80 bg-slate-950/80 p-3 text-center font-mono-num">
          <div>
            <div className="text-[10px] text-slate-400 uppercase">KILLS</div>
            <div className="text-base font-bold text-white">{hud.playerKills}</div>
          </div>
          <div>
            <div className="text-[10px] text-slate-400 uppercase">XP EARNED</div>
            <div className="text-base font-bold text-sky-300">+{hud.runXpEarned}</div>
          </div>
          <div>
            <div className="text-[10px] text-slate-400 uppercase">CREDITS</div>
            <div className="text-base font-bold text-amber-300">+{hud.runCreditsEarned}</div>
          </div>
        </div>

        <div className="mt-5 space-y-2.5">
          {!isGameOver ? (
            <button
              type="button"
              onClick={onResume}
              className="w-full bg-sky-400 py-3 font-display text-sm font-extrabold tracking-[0.16em] text-slate-950 uppercase transition-colors hover:bg-sky-300"
            >
              Resume Flight
            </button>
          ) : (
            <button
              type="button"
              data-start="true"
              onClick={onRestart}
              className="w-full bg-sky-400 py-3 font-display text-sm font-extrabold tracking-[0.16em] text-slate-950 uppercase transition-colors hover:bg-sky-300"
            >
              {isVictory ? 'Play Again' : 'Try Again'}
            </button>
          )}

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={onOpenHangar}
              className="border border-slate-600 bg-slate-900/80 py-2.5 font-display text-xs font-bold tracking-[0.12em] text-slate-100 uppercase hover:border-sky-400"
            >
              Hangar
            </button>
            <button
              type="button"
              onClick={onOpenSettings}
              className="border border-slate-600 bg-slate-900/80 py-2.5 font-display text-xs font-bold tracking-[0.12em] text-slate-100 uppercase hover:border-sky-400"
            >
              Settings
            </button>
          </div>

          {!isGameOver && (
            <button
              type="button"
              onClick={onRestart}
              className="w-full border border-slate-700 bg-slate-950/75 py-2 font-display text-xs font-bold tracking-[0.14em] text-slate-300 uppercase hover:border-slate-500 hover:text-white"
            >
              Respawn Ship
            </button>
          )}

          <button
            type="button"
            onClick={onReturnTitle}
            className="w-full border border-slate-800 py-2 font-display text-xs font-bold tracking-[0.14em] text-slate-400 uppercase hover:border-slate-600 hover:text-slate-200"
          >
            Return to Title
          </button>
        </div>
      </div>
    </div>
  );
};
