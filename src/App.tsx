import { useCallback, useEffect, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import { DEFAULT_PLANETARY_SYSTEM } from '../shared/constants/universe';
import {
  type GameMode,
  type GamePhase,
  type GameSettings,
  type HudSnapshot,
  type LiveryId,
  type PilotProfileData,
  type PlanetarySystemConfig,
  type ShipId,
} from '../shared/types/game';
import { AstrionEngine } from './engine/astrionEngine';
import {
  createDefaultProfile,
  loadOrCreatePilotProfile,
  sanitizeCallsign,
  savePilotProfile,
  signInWithGoogle,
  signOutPilot,
  subscribeAuth,
} from './lib/firebase';
import {
  installAutoFullscreenAndLandscape,
  isFullscreenActive,
  isMobileOrTouchDevice,
  requestFullscreenAndLandscape,
  toggleFullscreenAndLandscape,
} from './lib/viewportFullscreen';
import { ErrorBoundary } from './ui/ErrorBoundary';
import { FlightHud } from './ui/FlightHud';
import { HangarModal } from './ui/HangarModal';
import { MobileTouchControls } from './ui/MobileTouchControls';
import { RepairModal } from './ui/RepairModal';
import { SettingsModal } from './ui/SettingsModal';
import { StatusModal } from './ui/StatusModal';
import { TitleOverlay } from './ui/TitleOverlay';

const LOCAL_PROFILE_KEY = 'astrion_pilot_profile_v1';
const LOCAL_SETTINGS_KEY = 'astrion_settings_v1';

const DEFAULT_SETTINGS: GameSettings = {
  quality: 'HIGH',
  flightMode: 'assisted',
  invertPitch: false,
  autoLevel: true,
  mouseSensitivity: 1.0,
  joystickSensitivity: 1.0,
  cameraSensitivity: 1.0,
  flightInertia: 0.56,
  masterVolume: 0.7,
  muted: false,
  showTouchControls: 'always',
};

const INITIAL_HUD: HudSnapshot = {
  phase: 'title',
  mode: 'open-world',
  flightMode: 'assisted',
  speed: 0,
  maxSpeed: 290,
  throttle: 0,
  targetThrottle: 0,
  headingDeg: 0,
  visualBankDeg: 0,
  atmospherePct: 0,
  reentryHeat: 0,
  boostEnergy: 100,
  isBoosting: false,
  weaponHeat: 0,
  shield: 120,
  maxShield: 120,
  shieldRecharging: false,
  hull: 100,
  maxHull: 100,
  altitude: 600,
  nearestPlanet: null,
  nearestStationName: 'Astrion Citadel',
  nearestStationDist: 500,
  radarContacts: [],
  radarRange: 2200,
  damageSeverity: 0,
  hitImpact: 0,
  onlinePlayers: 1,
  matchTimeRemaining: 0,
  playerKills: 0,
  playerDeaths: 0,
  teamAlphaScore: 0,
  teamOmegaScore: 0,
  playerTeam: 'none',
  targetLockedName: null,
  targetLockedDist: null,
  targetLockedHullPct: null,
  autoLevel: true,
  connected: false,
  fps: 60,
  quality: 'HIGH',
  surfaceWarning: false,
  recentEvent: null,
  matchOutcome: null,
  runXpEarned: 0,
  runCreditsEarned: 0,
};

function loadLocalProfile(): PilotProfileData {
  try {
    const raw = localStorage.getItem(LOCAL_PROFILE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<PilotProfileData>;
      return {
        ...createDefaultProfile('guest-local', parsed.callsign || 'VANGUARD-01'),
        ...parsed,
        uid: 'guest-local',
      };
    }
  } catch {
    // Ignore storage read errors
  }
  return createDefaultProfile('guest-local', 'VANGUARD-01');
}

function loadLocalSettings(): GameSettings {
  try {
    const raw = localStorage.getItem(LOCAL_SETTINGS_KEY);
    if (raw) {
      return { ...DEFAULT_SETTINGS, ...(JSON.parse(raw) as Partial<GameSettings>) };
    }
  } catch {
    // Ignore storage read errors
  }
  const coarse = typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches;
  return {
    ...DEFAULT_SETTINGS,
    quality: coarse ? 'MEDIUM' : 'HIGH',
  };
}

function AstrionShell() {
  const canvasMountRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<AstrionEngine | null>(null);

  const [phase, setPhase] = useState<GamePhase>('title');
  const [mode, setMode] = useState<GameMode>('open-world');
  const [hud, setHud] = useState<HudSnapshot>(INITIAL_HUD);
  const [activeSystem, setActiveSystem] = useState<PlanetarySystemConfig>(DEFAULT_PLANETARY_SYSTEM);
  const [profile, setProfile] = useState<PilotProfileData>(loadLocalProfile);
  const [settings, setSettings] = useState<GameSettings>(loadLocalSettings);
  const [authUser, setAuthUser] = useState<User | null>(null);
  const [activeModal, setActiveModal] = useState<'none' | 'hangar' | 'settings' | 'repair'>('none');
  const [isTouchDevice, setIsTouchDevice] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isMobilePortrait, setIsMobilePortrait] = useState(false);
  const [portraitDismissed, setPortraitDismissed] = useState(false);

  // Refs keep callbacks fresh for the single-mount WebGL engine without ever remounting
  const profileRef = useRef(profile);
  const settingsRef = useRef(settings);
  const authUserRef = useRef<User | null>(authUser);
  const phaseBeforeModalRef = useRef<GamePhase>('title');
  const saveTimerRef = useRef<number | null>(null);

  profileRef.current = profile;
  settingsRef.current = settings;
  authUserRef.current = authUser;

  // Automatically enter fullscreen on open/first gesture and lock mobile devices to landscape
  useEffect(() => {
    const cleanupAutoFs = installAutoFullscreenAndLandscape();
    const syncViewportState = () => {
      const mobile = isMobileOrTouchDevice() || (window.innerWidth <= 920 && 'ontouchstart' in window);
      setIsTouchDevice(mobile);
      setIsFullscreen(isFullscreenActive());
      setIsMobilePortrait(mobile && window.innerHeight > window.innerWidth);
    };
    syncViewportState();
    window.addEventListener('resize', syncViewportState);
    window.addEventListener('orientationchange', syncViewportState);
    document.addEventListener('fullscreenchange', syncViewportState);
    document.addEventListener('webkitfullscreenchange', syncViewportState);
    return () => {
      cleanupAutoFs();
      window.removeEventListener('resize', syncViewportState);
      window.removeEventListener('orientationchange', syncViewportState);
      document.removeEventListener('fullscreenchange', syncViewportState);
      document.removeEventListener('webkitfullscreenchange', syncViewportState);
    };
  }, []);

  const persistProfile = useCallback((next: PilotProfileData) => {
    try {
      localStorage.setItem(LOCAL_PROFILE_KEY, JSON.stringify(next));
    } catch {
      // Ignore quota errors
    }
    if (authUserRef.current && next.uid === authUserRef.current.uid) {
      if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = window.setTimeout(() => {
        void savePilotProfile(next).catch((err) => {
          console.warn('Firestore profile sync skipped:', err);
        });
      }, 900);
    }
  }, []);

  const applyProfileUpdate = useCallback(
    (updater: (prev: PilotProfileData) => PilotProfileData) => {
      setProfile((prev) => {
        const next = updater(prev);
        persistProfile(next);
        return next;
      });
    },
    [persistProfile]
  );

  // Firebase Auth listener
  useEffect(() => {
    const unsub = subscribeAuth(async (user) => {
      setAuthUser(user);
      if (user) {
        try {
          const cloudProfile = await loadOrCreatePilotProfile(user);
          setProfile(cloudProfile);
          engineRef.current?.setLoadout(
            cloudProfile.selectedShipId,
            cloudProfile.selectedLiveryId,
            cloudProfile.callsign
          );
        } catch (err) {
          console.warn('Unable to load cloud profile; keeping local guest state:', err);
        }
      }
    });
    return () => unsub();
  }, []);

  // Mount Three.js WebGL Engine ONCE for the entire application lifecycle
  useEffect(() => {
    const mount = canvasMountRef.current;
    if (!mount) return;
    document.body.dataset.state = 'title';

    const initProf = profileRef.current;
    const initSet = settingsRef.current;

    const engine = new AstrionEngine(
      mount,
      initSet,
      initProf.selectedShipId,
      initProf.selectedLiveryId,
      initProf.callsign,
      initProf.discoveredLocations,
      {
        onHudUpdate: (snapshot) => {
          setHud(snapshot);
        },
        onPhaseChange: (nextPhase) => {
          setPhase(nextPhase);
          document.body.dataset.state = nextPhase;
        },
        onProgressionReward: (deltaXp, deltaCredits, killDelta, deathDelta, discoveryId) => {
          applyProfileUpdate((prev) => {
            const discovered =
              discoveryId && !prev.discoveredLocations.includes(discoveryId)
                ? [...prev.discoveredLocations, discoveryId]
                : prev.discoveredLocations;
            return {
              ...prev,
              xp: prev.xp + deltaXp,
              credits: prev.credits + deltaCredits,
              kills: prev.kills + killDelta,
              deaths: prev.deaths + deathDelta,
              discoveredLocations: discovered,
            };
          });
        },
      }
    );

    engineRef.current = engine;
    setActiveSystem(engine.getActiveSystem());
    (
      window as unknown as {
        __astrionTest?: {
          setHull: (pct: number, hit?: boolean) => void;
          setTurn: (yaw: number, pitch?: number, boost?: boolean, durationSec?: number) => void;
          setFire: (active: boolean) => void;
          setShip: (shipId: ShipId) => void;
          setFlightMode: (mode: 'assisted' | 'advanced') => void;
          triggerCrashTest: (
            impactSpeed?: number,
            glancing?: boolean,
            zone?: 'nose' | 'belly' | 'dorsal' | 'aft' | 'port' | 'starboard'
          ) => void;
          repairComponent: (moduleId: import('../shared/types/game').ShipModuleId) => boolean;
          triggerFieldRepair: () => boolean;
          triggerEmergencyTow: () => void;
          loadSystem: (seed: number) => PlanetarySystemConfig;
          warpToPlanet: (planetId: string) => void;
          landOnPlanetSurface: (planetId: string) => void;
          enterCloudLayer: (planetId: string) => void;
          enterReentryDive: (planetId: string, speed?: number, aoaPitchDeg?: number) => void;
          stepPhysics: (frames?: number, dt?: number) => void;
          getTelemetry: () => ReturnType<AstrionEngine['getTelemetryForTest']>;
        };
      }
    ).__astrionTest = {
      setHull: (pct: number, hit = false) => engine.setHullForTest(pct, hit),
      setTurn: (yaw: number, pitch = 0, boost = false, durationSec = 1.6) =>
        engine.setTurnForTest(yaw, pitch, boost, durationSec),
      setFire: (active: boolean) => engine.setFireForTest(active),
      setShip: (shipId: ShipId) => engine.setShipForTest(shipId),
      setFlightMode: (mode: 'assisted' | 'advanced') => {
        const next = { ...settingsRef.current, flightMode: mode };
        setSettings(next);
        engine.updateSettings(next);
      },
      triggerCrashTest: (
        impactSpeed = 72,
        glancing = false,
        zone?: 'nose' | 'belly' | 'dorsal' | 'aft' | 'port' | 'starboard'
      ) => engine.triggerCrashTest(impactSpeed, glancing, zone),
      repairComponent: (moduleId) => engine.repairComponent(moduleId),
      triggerFieldRepair: () => engine.triggerFieldRepair(),
      triggerEmergencyTow: () => engine.triggerEmergencyTow(),
      loadSystem: (seed: number) => {
        const nextSys = engine.loadPlanetarySystem(seed);
        setActiveSystem(nextSys);
        return nextSys;
      },
      warpToPlanet: (planetId: string) => engine.warpNearPlanet(planetId),
      landOnPlanetSurface: (planetId: string) => engine.landOnPlanetSurface(planetId),
      enterCloudLayer: (planetId: string) => engine.enterCloudLayerForTest(planetId),
      enterReentryDive: (planetId: string, speed = 355, aoaPitchDeg = 18) =>
        engine.enterReentryDiveForTest(planetId, speed, aoaPitchDeg),
      stepPhysics: (frames = 60, dt = 1 / 30) => engine.stepPhysicsForTest(frames, dt),
      getTelemetry: () => engine.getTelemetryForTest(),
    };

    // Support ?autostart=1 for automated testing and direct launch links
    const params = new URLSearchParams(window.location.search);
    if (params.get('autostart') === '1') {
      engine.startGame('open-world');
    }

    return () => {
      if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
      delete (window as unknown as { __astrionTest?: unknown }).__astrionTest;
      engine.dispose();
      engineRef.current = null;
    };
  }, [applyProfileUpdate]);

  // Modal helpers (pause simulation cleanly when opening overlay during active flight)
  const openModal = useCallback(
    (which: 'hangar' | 'settings' | 'repair') => {
      if (activeModal === 'none') {
        phaseBeforeModalRef.current = phase;
        if (phase === 'playing') {
          engineRef.current?.setPhase('paused');
        }
      }
      setActiveModal(which);
    },
    [activeModal, phase]
  );

  const closeModal = useCallback(() => {
    setActiveModal('none');
    if (phaseBeforeModalRef.current === 'playing') {
      engineRef.current?.setPhase('playing');
    }
  }, []);

  const handleLaunch = useCallback(() => {
    setActiveModal('none');
    void requestFullscreenAndLandscape();
    engineRef.current?.startGame(mode);
  }, [mode]);

  const handleSelectMode = useCallback((nextMode: GameMode) => {
    setMode(nextMode);
    engineRef.current?.setMode(nextMode);
  }, []);

  const handleCycleMode = useCallback(() => {
    const order: GameMode[] = ['open-world', 'arena-ffa', 'arena-tdm'];
    const nextMode = order[(order.indexOf(mode) + 1) % order.length];
    setMode(nextMode);
    engineRef.current?.setMode(nextMode);
  }, [mode]);

  const handleToggleFullscreen = useCallback(() => {
    void toggleFullscreenAndLandscape().then((active) => setIsFullscreen(active));
  }, []);

  const handleUpdateSettings = useCallback((next: GameSettings) => {
    setSettings(next);
    try {
      localStorage.setItem(LOCAL_SETTINGS_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage errors
    }
    engineRef.current?.updateSettings(next);
  }, []);

  const handleToggleMute = useCallback(() => {
    handleUpdateSettings({ ...settingsRef.current, muted: !settingsRef.current.muted });
  }, [handleUpdateSettings]);

  const handleToggleFlightMode = useCallback(() => {
    const next = settingsRef.current.flightMode === 'advanced' ? 'assisted' : 'advanced';
    handleUpdateSettings({ ...settingsRef.current, flightMode: next });
  }, [handleUpdateSettings]);

  const handleSelectShip = useCallback(
    (shipId: ShipId) => {
      applyProfileUpdate((prev) => {
        const next = { ...prev, selectedShipId: shipId };
        engineRef.current?.setLoadout(shipId, next.selectedLiveryId, next.callsign);
        return next;
      });
    },
    [applyProfileUpdate]
  );

  const handleUnlockShip = useCallback(
    (shipId: ShipId, cost: number) => {
      applyProfileUpdate((prev) => {
        if (prev.credits < cost || prev.unlockedShips.includes(shipId)) return prev;
        const next: PilotProfileData = {
          ...prev,
          credits: prev.credits - cost,
          unlockedShips: [...prev.unlockedShips, shipId],
          selectedShipId: shipId,
        };
        engineRef.current?.setLoadout(shipId, next.selectedLiveryId, next.callsign);
        return next;
      });
    },
    [applyProfileUpdate]
  );

  const handleSelectLivery = useCallback(
    (liveryId: LiveryId) => {
      applyProfileUpdate((prev) => {
        const next = { ...prev, selectedLiveryId: liveryId };
        engineRef.current?.setLoadout(next.selectedShipId, liveryId, next.callsign);
        return next;
      });
    },
    [applyProfileUpdate]
  );

  const handleUnlockLivery = useCallback(
    (liveryId: LiveryId, cost: number) => {
      applyProfileUpdate((prev) => {
        if (prev.credits < cost || prev.unlockedLiveries.includes(liveryId)) return prev;
        const next: PilotProfileData = {
          ...prev,
          credits: prev.credits - cost,
          unlockedLiveries: [...prev.unlockedLiveries, liveryId],
          selectedLiveryId: liveryId,
        };
        engineRef.current?.setLoadout(next.selectedShipId, liveryId, next.callsign);
        return next;
      });
    },
    [applyProfileUpdate]
  );

  const handleChangeCallsign = useCallback(
    (raw: string) => {
      const cleaned = raw.replace(/[^a-zA-Z0-9_\- ]/g, '').slice(0, 20);
      applyProfileUpdate((prev) => {
        const next = { ...prev, callsign: cleaned };
        engineRef.current?.setLoadout(
          next.selectedShipId,
          next.selectedLiveryId,
          sanitizeCallsign(cleaned)
        );
        return next;
      });
    },
    [applyProfileUpdate]
  );

  const handleWarpPlanet = useCallback((planetId: string) => {
    setActiveModal('none');
    engineRef.current?.warpNearPlanet(planetId);
    engineRef.current?.setPhase('playing');
  }, []);

  const handleGenerateSystem = useCallback((seed: number) => {
    if (!engineRef.current) return;
    const nextSys = engineRef.current.loadPlanetarySystem(seed);
    setActiveSystem(nextSys);
    setActiveModal('none');
    engineRef.current.setPhase('playing');
  }, []);

  const handleSignIn = useCallback(async () => {
    await signInWithGoogle();
  }, []);

  const handleSignOut = useCallback(async () => {
    await signOutPilot();
    setProfile(loadLocalProfile());
  }, []);

  // Global keyboard shortcuts (Enter/Space on Title, Esc/P Pause, H Hangar, G Settings, M Mute)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) {
        if (e.code === 'Enter' && phase === 'title' && activeModal === 'none') {
          target.blur();
          handleLaunch();
        }
        return;
      }

      if (e.code === 'Escape') {
        e.preventDefault();
        if (activeModal !== 'none') {
          closeModal();
        } else if (phase === 'playing') {
          engineRef.current?.setPhase('paused');
        } else if (phase === 'paused') {
          engineRef.current?.setPhase('playing');
        }
        return;
      }

      if (phase === 'title' && activeModal === 'none') {
        if (e.code === 'Enter' || e.code === 'Space') {
          e.preventDefault();
          handleLaunch();
        }
        return;
      }

      if (e.repeat) return;

      if (e.code === 'KeyP') {
        if (activeModal !== 'none') closeModal();
        else if (phase === 'playing') engineRef.current?.setPhase('paused');
        else if (phase === 'paused') engineRef.current?.setPhase('playing');
      } else if (e.code === 'KeyH') {
        if (activeModal === 'hangar') closeModal();
        else openModal('hangar');
      } else if (e.code === 'KeyG') {
        if (activeModal === 'settings') closeModal();
        else openModal('settings');
      } else if (e.code === 'KeyM') {
        handleToggleMute();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [phase, activeModal, closeModal, openModal, handleLaunch, handleToggleMute]);

  const showTouch =
    phase === 'playing' &&
    activeModal === 'none' &&
    (settings.showTouchControls === 'always' ||
      (settings.showTouchControls === 'auto' && isTouchDevice));

  const isShipDamaged =
    hud.hull < hud.maxHull - 0.5 ||
    (hud.shipDamage != null &&
      (hud.shipDamage.overallLevel !== 'NOMINAL' ||
        hud.shipDamage.structuralIntegrityPct < 99 ||
        Object.values(hud.shipDamage.modules).some((hp) => hp < 99)));

  return (
    <main className="relative h-screen w-screen overflow-hidden bg-[#04070f] select-none">
      {/* Persistent Full-Viewport WebGL2 3D Canvas */}
      <div ref={canvasMountRef} className="fixed inset-0 h-full w-full" />

      {/* Title Screen Overlay over Live 3D Showcase */}
      {phase === 'title' && activeModal === 'none' && (
        <TitleOverlay
          mode={mode}
          profile={profile}
          isSignedIn={Boolean(authUser)}
          authEmail={authUser?.email || null}
          onlinePlayers={hud.onlinePlayers}
          onSelectMode={handleSelectMode}
          onLaunch={handleLaunch}
          onOpenHangar={() => openModal('hangar')}
          onOpenSettings={() => openModal('settings')}
          onChangeCallsign={handleChangeCallsign}
          onSignIn={handleSignIn}
          onSignOut={handleSignOut}
        />
      )}

      {/* Active Flight HUD */}
      {phase === 'playing' && (
        <FlightHud
          hud={hud}
          profile={profile}
          muted={settings.muted}
          showTouch={showTouch}
          isShipDamaged={isShipDamaged}
          onOpenHangar={() => openModal('hangar')}
          onOpenSettings={() => openModal('settings')}
          onOpenRepair={() => openModal('repair')}
          onToggleMute={handleToggleMute}
          onPause={() => engineRef.current?.setPhase('paused')}
          onToggleFlightMode={handleToggleFlightMode}
          onToggleRadarRange={() => engineRef.current?.toggleRadarRange()}
          onTriggerShieldSurge={() => engineRef.current?.triggerShieldCapacitor()}
          onCycleMode={handleCycleMode}
        />
      )}

      {/* Responsive Sci-Fi Cockpit On-Screen & Multi-Touch Flight Controls */}
      {showTouch && engineRef.current && (
        <MobileTouchControls
          touchInput={engineRef.current.touchInput}
          isShipDamaged={isShipDamaged}
          isBoosting={hud.isBoosting}
          weaponHeat={hud.weaponHeat}
          surfaceWarning={hud.surfaceWarning}
          hullPct={Math.max(0, Math.min(100, Math.round((hud.hull / Math.max(1, hud.maxHull)) * 100)))}
          targetThrottle={hud.targetThrottle}
          onOpenRepair={() => openModal('repair')}
        />
      )}

      {/* Mobile Portrait Fallback Prompt: 1-tap Fullscreen + Landscape Lock */}
      {isMobilePortrait && !portraitDismissed && (
        <div className="fixed inset-x-3 bottom-3 z-40 flex items-center justify-between gap-2 border border-[#00e5ff]/80 bg-[#041022]/92 px-3 py-2.5 shadow-2xl">
          <div className="text-left">
            <div className="font-display text-xs font-extrabold tracking-[0.14em] text-[#00e5ff] uppercase">
              Landscape Flight Recommended
            </div>
            <div className="text-[11px] text-slate-200">
              Tap to enter Fullscreen Landscape mode
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                void requestFullscreenAndLandscape();
              }}
              className="border border-[#00e5ff] bg-[#00c8ff]/25 px-3 py-1.5 font-display text-[11px] font-extrabold tracking-wider text-white uppercase"
            >
              Landscape
            </button>
            <button
              type="button"
              onClick={() => setPortraitDismissed(true)}
              aria-label="Dismiss landscape prompt"
              className="border border-slate-600 px-2 py-1.5 font-mono-num text-xs text-slate-300"
            >
              ×
            </button>
          </div>
        </div>
      )}

      {/* Focused Pause & Victory/Defeat Modal */}
      {(phase === 'paused' || phase === 'gameover') && activeModal === 'none' && (
        <StatusModal
          phase={phase}
          hud={hud}
          onResume={() => engineRef.current?.setPhase('playing')}
          onRestart={() => {
            engineRef.current?.respawnPlayer(true);
            engineRef.current?.setPhase('playing');
          }}
          onOpenHangar={() => openModal('hangar')}
          onOpenSettings={() => openModal('settings')}
          onReturnTitle={() => {
            setActiveModal('none');
            engineRef.current?.setPhase('title');
          }}
        />
      )}

      {/* Fleet Hangar, Planet Nav & Leaderboard Modal */}
      {activeModal === 'hangar' && (
        <HangarModal
          profile={profile}
          mode={mode}
          system={activeSystem}
          isSignedIn={Boolean(authUser)}
          onSelectShip={handleSelectShip}
          onUnlockShip={handleUnlockShip}
          onSelectLivery={handleSelectLivery}
          onUnlockLivery={handleUnlockLivery}
          onWarpPlanet={handleWarpPlanet}
          onGenerateSystem={handleGenerateSystem}
          onSwitchMode={handleSelectMode}
          onSignIn={handleSignIn}
          onClose={closeModal}
        />
      )}

      {/* Graphics & Flight Settings Modal */}
      {activeModal === 'settings' && (
        <SettingsModal
          settings={settings}
          isFullscreen={isFullscreen}
          onToggleFullscreen={handleToggleFullscreen}
          onChange={handleUpdateSettings}
          onClose={closeModal}
        />
      )}

      {/* Spacecraft Repair Bay Screen */}
      {activeModal === 'repair' && (
        <RepairModal
          hud={hud}
          onRepairComponent={(mod) => engineRef.current?.repairComponent(mod)}
          onRepairFull={() => engineRef.current?.repairFullShip()}
          onFieldRepair={() => engineRef.current?.triggerFieldRepair()}
          onEmergencyStabilize={() => engineRef.current?.triggerEmergencyStabilize()}
          onEmergencyTow={() => engineRef.current?.triggerEmergencyTow()}
          onClose={closeModal}
        />
      )}
    </main>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <AstrionShell />
    </ErrorBoundary>
  );
}
