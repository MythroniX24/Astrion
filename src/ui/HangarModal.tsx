import React, { useEffect, useState } from 'react';
import { LIVERY_LIST, SHIP_LIST } from '../../shared/constants/ships';
import { UNIVERSE_PLANETS } from '../../shared/constants/universe';
import type {
  GameMode,
  LeaderboardRecord,
  LiveryId,
  PilotProfileData,
  ShipId,
} from '../../shared/types/game';
import { fetchLeaderboard } from '../lib/firebase';

interface HangarModalProps {
  profile: PilotProfileData;
  mode: GameMode;
  isSignedIn: boolean;
  onSelectShip: (shipId: ShipId) => void;
  onUnlockShip: (shipId: ShipId, cost: number) => void;
  onSelectLivery: (liveryId: LiveryId) => void;
  onUnlockLivery: (liveryId: LiveryId, cost: number) => void;
  onWarpPlanet: (planetId: string) => void;
  onSwitchMode: (mode: GameMode) => void;
  onSignIn: () => void;
  onClose: () => void;
}

type HangarTab = 'ships' | 'planets' | 'leaderboard';

export const HangarModal: React.FC<HangarModalProps> = ({
  profile,
  mode,
  isSignedIn,
  onSelectShip,
  onUnlockShip,
  onSelectLivery,
  onUnlockLivery,
  onWarpPlanet,
  onSwitchMode,
  onSignIn,
  onClose,
}) => {
  const [tab, setTab] = useState<HangarTab>('ships');
  const [leaderboard, setLeaderboard] = useState<LeaderboardRecord[]>([]);
  const [loadingLb, setLoadingLb] = useState(false);

  useEffect(() => {
    if (tab !== 'leaderboard' || !isSignedIn) return;
    setLoadingLb(true);
    fetchLeaderboard()
      .then((rows) => setLeaderboard(rows))
      .catch(() => setLeaderboard([]))
      .finally(() => setLoadingLb(false));
  }, [tab, isSignedIn]);

  return (
    <div className="fixed inset-0 z-30 flex items-center justify-center bg-black/72 p-4">
      <div className="hud-surface hud-cut-corner flex max-h-[88vh] w-full max-w-4xl flex-col border border-sky-400/40 shadow-2xl">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-700/80 px-5 py-3.5">
          <div>
            <h2 className="font-display text-lg font-extrabold tracking-[0.16em] text-white uppercase">
              ASTRION Fleet Hangar &amp; Sector Nav
            </h2>
            <div className="mt-0.5 font-mono-num text-xs text-slate-300">
              {profile.callsign} ·{' '}
              <span className="font-bold text-amber-300">{profile.credits.toLocaleString()} CR</span> ·{' '}
              <span className="text-sky-300">{profile.xp.toLocaleString()} XP</span> ·{' '}
              {profile.discoveredLocations.length} / 9 DISCOVERED
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="border border-slate-600 px-3.5 py-1.5 font-display text-xs font-bold tracking-[0.14em] text-slate-200 uppercase hover:border-sky-400 hover:text-white"
          >
            Return to Cockpit
          </button>
        </div>

        {/* Navigation Tabs */}
        <div className="flex border-b border-slate-700/70 px-5">
          {(
            [
              { id: 'ships', label: 'Spacecraft & Liveries' },
              { id: 'planets', label: 'Planet Hyper-Jump & Modes' },
              { id: 'leaderboard', label: 'Pilot Standings' },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`border-b-2 px-4 py-2.5 font-display text-xs font-bold tracking-[0.14em] uppercase transition-colors ${
                tab === t.id
                  ? 'border-sky-400 text-sky-300'
                  : 'border-transparent text-slate-400 hover:text-slate-200'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {/* Tab Body */}
        <div className="flex-1 overflow-y-auto p-5">
          {tab === 'ships' && (
            <div className="space-y-6">
              <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2">
                {SHIP_LIST.map((ship) => {
                  const unlocked = profile.unlockedShips.includes(ship.id);
                  const equipped = profile.selectedShipId === ship.id;
                  const canAfford = profile.credits >= ship.costCredits;

                  return (
                    <div
                      key={ship.id}
                      className={`border p-4 transition-colors ${
                        equipped
                          ? 'border-sky-400 bg-sky-950/45'
                          : 'border-slate-700/80 bg-slate-950/75'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="font-mono-num text-[10px] tracking-[0.18em] text-sky-400 uppercase">
                            {ship.designation} · {ship.role}
                          </div>
                          <div className="font-display text-lg font-extrabold tracking-wider text-white uppercase">
                            {ship.name}
                          </div>
                        </div>
                        {equipped ? (
                          <span className="border border-sky-400/70 bg-sky-400/15 px-2.5 py-0.5 font-display text-[10px] font-bold tracking-widest text-sky-300 uppercase">
                            Equipped
                          </span>
                        ) : unlocked ? (
                          <button
                            type="button"
                            onClick={() => onSelectShip(ship.id)}
                            className="bg-sky-400 px-3 py-1 font-display text-[11px] font-bold tracking-wider text-slate-950 uppercase hover:bg-sky-300"
                          >
                            Equip
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={!canAfford}
                            onClick={() => onUnlockShip(ship.id, ship.costCredits)}
                            className={`px-3 py-1 font-display text-[11px] font-bold tracking-wider uppercase ${
                              canAfford
                                ? 'bg-amber-400 text-slate-950 hover:bg-amber-300'
                                : 'cursor-not-allowed border border-slate-700 text-slate-500'
                            }`}
                          >
                            Unlock {ship.costCredits} CR
                          </button>
                        )}
                      </div>

                      <p className="mt-2 text-xs leading-relaxed text-slate-300">
                        {ship.description}
                      </p>

                      {/* Numeric Stat Bars */}
                      <div className="mt-3 grid grid-cols-2 gap-x-4 gap-y-1.5 font-mono-num text-[11px]">
                        <div>
                          <div className="flex justify-between text-slate-400">
                            <span>BOOST SPD</span>
                            <span className="text-slate-100">{ship.stats.boostSpeed} m/s</span>
                          </div>
                          <div className="mt-0.5 h-1.5 bg-slate-800">
                            <div
                              className="h-full bg-sky-400"
                              style={{ width: `${Math.min(100, (ship.stats.boostSpeed / 780) * 100)}%` }}
                            />
                          </div>
                        </div>
                        <div>
                          <div className="flex justify-between text-slate-400">
                            <span>AGILITY</span>
                            <span className="text-slate-100">{ship.stats.turnRate.toFixed(1)}</span>
                          </div>
                          <div className="mt-0.5 h-1.5 bg-slate-800">
                            <div
                              className="h-full bg-emerald-400"
                              style={{ width: `${Math.min(100, (ship.stats.turnRate / 2.8) * 100)}%` }}
                            />
                          </div>
                        </div>
                        <div>
                          <div className="flex justify-between text-slate-400">
                            <span>SHIELD / HULL</span>
                            <span className="text-slate-100">
                              {ship.stats.maxShield}/{ship.stats.maxHull}
                            </span>
                          </div>
                          <div className="mt-0.5 h-1.5 bg-slate-800">
                            <div
                              className="h-full bg-indigo-400"
                              style={{
                                width: `${Math.min(100, ((ship.stats.maxShield + ship.stats.maxHull) / 390) * 100)}%`,
                              }}
                            />
                          </div>
                        </div>
                        <div>
                          <div className="flex justify-between text-slate-400">
                            <span>FIREPOWER</span>
                            <span className="text-slate-100">
                              {Math.round(ship.stats.weaponDamage * ship.stats.fireRate)} DPS
                            </span>
                          </div>
                          <div className="mt-0.5 h-1.5 bg-slate-800">
                            <div
                              className="h-full bg-amber-400"
                              style={{
                                width: `${Math.min(
                                  100,
                                  ((ship.stats.weaponDamage * ship.stats.fireRate) / 170) * 100
                                )}%`,
                              }}
                            />
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Hull Liveries */}
              <div>
                <h3 className="font-display text-xs font-bold tracking-[0.18em] text-slate-300 uppercase">
                  Cosmetic Hull Liveries
                </h3>
                <div className="mt-2.5 grid grid-cols-2 gap-2.5 sm:grid-cols-5">
                  {LIVERY_LIST.map((liv) => {
                    const unlocked = profile.unlockedLiveries.includes(liv.id);
                    const equipped = profile.selectedLiveryId === liv.id;
                    const canAfford = profile.credits >= liv.costCredits;
                    return (
                      <button
                        key={liv.id}
                        type="button"
                        disabled={!unlocked && !canAfford}
                        onClick={() => {
                          if (unlocked) onSelectLivery(liv.id);
                          else onUnlockLivery(liv.id, liv.costCredits);
                        }}
                        className={`flex flex-col border p-2.5 text-left transition-colors ${
                          equipped
                            ? 'border-sky-400 bg-sky-950/50'
                            : unlocked
                            ? 'border-slate-700 bg-slate-950/75 hover:border-slate-500'
                            : canAfford
                            ? 'border-amber-500/60 bg-slate-950/75 hover:border-amber-400'
                            : 'cursor-not-allowed border-slate-800 bg-slate-950/50 opacity-55'
                        }`}
                      >
                        <div className="flex h-4 w-full overflow-hidden border border-slate-700/80">
                          <span className="flex-1" style={{ backgroundColor: liv.hullPrimary }} />
                          <span className="flex-1" style={{ backgroundColor: liv.hullSecondary }} />
                          <span className="w-3" style={{ backgroundColor: liv.emissiveCore }} />
                        </div>
                        <div className="mt-2 font-display text-[11px] font-bold text-white uppercase">
                          {liv.name}
                        </div>
                        <div className="font-mono-num text-[10px] text-slate-400">
                          {equipped ? 'ACTIVE' : unlocked ? 'EQUIP' : `${liv.costCredits} CR`}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {tab === 'planets' && (
            <div className="space-y-5">
              {/* Live Mode Switcher */}
              <div className="flex flex-wrap items-center justify-between gap-3 border border-slate-700/80 bg-slate-950/75 p-3.5">
                <div>
                  <div className="font-display text-xs font-bold tracking-[0.16em] text-sky-300 uppercase">
                    Multiplayer Sector Mode
                  </div>
                  <div className="text-xs text-slate-400">
                    Switch rooms seamlessly without leaving the live 3D universe.
                  </div>
                </div>
                <div className="flex gap-2">
                  {(
                    [
                      { id: 'open-world', label: 'Open World' },
                      { id: 'arena-ffa', label: 'Arena FFA' },
                      { id: 'arena-tdm', label: 'Arena TDM' },
                    ] as const
                  ).map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => {
                        onSwitchMode(m.id);
                        onClose();
                      }}
                      className={`border px-3 py-1.5 font-display text-xs font-bold tracking-wider uppercase ${
                        mode === m.id
                          ? 'border-sky-400 bg-sky-500/20 text-white'
                          : 'border-slate-700 text-slate-300 hover:border-slate-500'
                      }`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* 6 Procedural Planets Hyper-Jump Grid */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {UNIVERSE_PLANETS.map((planet) => {
                  const discovered = profile.discoveredLocations.includes(planet.id);
                  return (
                    <div
                      key={planet.id}
                      className="flex flex-col justify-between border border-slate-700/80 bg-slate-950/75 p-3.5"
                    >
                      <div>
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-display text-sm font-extrabold tracking-wider text-white uppercase">
                            {planet.name}
                          </span>
                          <span
                            className="h-3 w-3 rounded-full border border-white/30"
                            style={{ backgroundColor: planet.atmosphereColor }}
                          />
                        </div>
                        <div className="mt-0.5 font-mono-num text-[10px] tracking-[0.14em] text-sky-300 uppercase">
                          {planet.biome} · R {planet.radius}M · G {planet.gravity}
                        </div>
                        <p className="mt-2 text-xs leading-relaxed text-slate-300">
                          {planet.description}
                        </p>
                      </div>
                      <div className="mt-3 flex items-center justify-between pt-2 border-t border-slate-800">
                        <span className="font-mono-num text-[10px] text-slate-400 uppercase">
                          {discovered ? 'CHARTED' : 'UNCHARTED (+150 CR)'}
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            onWarpPlanet(planet.id);
                            onClose();
                          }}
                          className="bg-sky-400 px-3 py-1 font-display text-[11px] font-bold tracking-wider text-slate-950 uppercase hover:bg-sky-300"
                        >
                          Hyper-Jump
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {tab === 'leaderboard' && (
            <div className="space-y-4">
              <div className="grid grid-cols-3 gap-3 border border-slate-700/80 bg-slate-950/75 p-3.5 font-mono-num">
                <div>
                  <div className="text-[10px] text-slate-400 uppercase">TOTAL XP</div>
                  <div className="text-lg font-bold text-sky-300">{profile.xp.toLocaleString()}</div>
                </div>
                <div>
                  <div className="text-[10px] text-slate-400 uppercase">CONFIRMED KILLS</div>
                  <div className="text-lg font-bold text-amber-300">{profile.kills}</div>
                </div>
                <div>
                  <div className="text-[10px] text-slate-400 uppercase">K/D RATIO</div>
                  <div className="text-lg font-bold text-emerald-300">
                    {(profile.kills / Math.max(1, profile.deaths)).toFixed(2)}
                  </div>
                </div>
              </div>

              {!isSignedIn ? (
                <div className="border border-sky-400/40 bg-sky-950/25 p-5 text-center">
                  <p className="text-sm text-slate-200">
                    Sign in with Google to synchronize pilot progression across devices and appear on the live ASTRION leaderboard.
                  </p>
                  <button
                    type="button"
                    onClick={onSignIn}
                    className="mt-3 bg-sky-400 px-4 py-2 font-display text-xs font-bold tracking-[0.14em] text-slate-950 uppercase hover:bg-sky-300"
                  >
                    Sign In with Google
                  </button>
                </div>
              ) : loadingLb ? (
                <div className="py-8 text-center font-mono-num text-xs text-slate-400">
                  LOADING FLEET STANDINGS...
                </div>
              ) : leaderboard.length === 0 ? (
                <div className="py-8 text-center text-xs text-slate-400">
                  No cloud standings recorded yet. Earn XP in flight to claim the #1 rank.
                </div>
              ) : (
                <table className="w-full text-left font-mono-num text-xs">
                  <thead>
                    <tr className="border-b border-slate-700 text-[10px] tracking-widest text-slate-400 uppercase">
                      <th className="py-2 pr-3">#</th>
                      <th className="py-2 pr-3">CALLSIGN</th>
                      <th className="py-2 pr-3">SHIP</th>
                      <th className="py-2 pr-3 text-right">KILLS</th>
                      <th className="py-2 text-right">XP</th>
                    </tr>
                  </thead>
                  <tbody>
                    {leaderboard.map((row, idx) => (
                      <tr
                        key={row.uid}
                        className={`border-b border-slate-800/80 ${
                          row.uid === profile.uid ? 'bg-sky-950/40 text-sky-200' : 'text-slate-200'
                        }`}
                      >
                        <td className="py-2 pr-3 font-bold text-slate-400">{idx + 1}</td>
                        <td className="py-2 pr-3 font-semibold">{row.callsign}</td>
                        <td className="py-2 pr-3 uppercase text-slate-400">{row.shipId}</td>
                        <td className="py-2 pr-3 text-right">{row.kills}</td>
                        <td className="py-2 text-right font-bold text-amber-300">
                          {row.xp.toLocaleString()}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
