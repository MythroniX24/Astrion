export type QualityLevel = 'LOW' | 'MEDIUM' | 'HIGH';

export type GameMode = 'open-world' | 'arena-ffa' | 'arena-tdm';

export type GamePhase = 'title' | 'playing' | 'paused' | 'gameover';

export type ShipId = 'vanguard' | 'valkyrie' | 'titan' | 'phantom';

export type LiveryId =
  | 'astrion-cobalt'
  | 'solar-vanguard'
  | 'obsidian-gold'
  | 'crimson-raider'
  | 'arctic-ghost';

export type PlanetBiomeType =
  | 'earth-like'
  | 'desert'
  | 'ice'
  | 'rocky'
  | 'volcanic'
  | 'gas-giant';

export interface ShipStats {
  maxSpeed: number;
  boostSpeed: number;
  acceleration: number;
  turnRate: number;
  maxShield: number;
  maxHull: number;
  fireRate: number; // shots per second
  weaponDamage: number;
}

export interface ShipSpec {
  id: ShipId;
  name: string;
  designation: string;
  role: string;
  description: string;
  costCredits: number;
  engineCount: number;
  stats: ShipStats;
}

export interface LiverySpec {
  id: LiveryId;
  name: string;
  costCredits: number;
  hullPrimary: string;
  hullSecondary: string;
  armorDark: string;
  trimAccent: string;
  emissiveCore: string;
  canopyTint: string;
}

export interface PlanetConfig {
  id: string;
  name: string;
  sectorId: string;
  biome: PlanetBiomeType;
  seed: number;
  radius: number;
  terrainHeight: number;
  position: [number, number, number];
  rotationSpeed: number;
  gravity: number;
  atmosphereRadius: number;
  atmosphereColor: string;
  atmosphereDensity: number;
  hasOcean: boolean;
  oceanColor: string;
  hasClouds: boolean;
  cloudOpacity: number;
  hasRings: boolean;
  ringInnerRadius: number;
  ringOuterRadius: number;
  ringColor: string;
  description: string;
}

export interface SpaceStationConfig {
  id: string;
  name: string;
  sectorId: string;
  position: [number, number, number];
  scale: number;
  accentColor: string;
  description: string;
}

export interface AsteroidBeltConfig {
  id: string;
  name: string;
  center: [number, number, number];
  innerRadius: number;
  outerRadius: number;
  thickness: number;
  count: number;
  seed: number;
}

export interface PilotProfileData {
  uid: string;
  callsign: string;
  xp: number;
  credits: number;
  selectedShipId: ShipId;
  selectedLiveryId: LiveryId;
  unlockedShips: ShipId[];
  unlockedLiveries: LiveryId[];
  discoveredLocations: string[];
  kills: number;
  deaths: number;
  matchesPlayed: number;
}

export interface LeaderboardRecord {
  uid: string;
  callsign: string;
  xp: number;
  kills: number;
  shipId: ShipId;
}

export interface RemotePilotState {
  id: string;
  callsign: string;
  shipId: ShipId;
  liveryId: LiveryId;
  team: 'none' | 'alpha' | 'omega';
  x: number;
  y: number;
  z: number;
  qx: number;
  qy: number;
  qz: number;
  qw: number;
  vx: number;
  vy: number;
  vz: number;
  speed: number;
  boosting: boolean;
  shield: number;
  maxShield: number;
  hull: number;
  maxHull: number;
  kills: number;
  alive: boolean;
  isBot?: boolean;
}

export interface RadarContact {
  id: string;
  label: string;
  kind: 'planet' | 'station' | 'player' | 'drone';
  relX: number; // -1..1 normalized radar X
  relZ: number; // -1..1 normalized radar Z
  relY: number; // elevation delta indicator
  distance: number;
  hostile: boolean;
  team?: 'none' | 'alpha' | 'omega';
}

export interface NearestPlanetHud {
  id: string;
  name: string;
  biome: PlanetBiomeType;
  altitude: number; // distance above surface in meters
  inAtmosphere: boolean;
  gravityPull: number;
}

export interface CombatEventBanner {
  id: number;
  text: string;
  tone: 'info' | 'discovery' | 'kill' | 'warning';
}

export interface HudSnapshot {
  phase: GamePhase;
  mode: GameMode;
  speed: number;
  maxSpeed: number;
  throttle: number;
  targetThrottle: number; // 0..100 throttle slider setting
  headingDeg: number; // 0..360 compass heading
  boostEnergy: number;
  isBoosting: boolean;
  weaponHeat: number;
  shield: number;
  maxShield: number;
  shieldRecharging: boolean;
  hull: number;
  maxHull: number;
  altitude: number;
  nearestPlanet: NearestPlanetHud | null;
  nearestStationName: string | null;
  nearestStationDist: number | null;
  radarContacts: RadarContact[];
  radarRange: number;
  damageSeverity: number; // 0..1 hull-damage + impact intensity for shake & chromatic aberration
  hitImpact: number; // 0..1 transient impact pulse
  onlinePlayers: number;
  matchTimeRemaining: number;
  playerKills: number;
  playerDeaths: number;
  teamAlphaScore: number;
  teamOmegaScore: number;
  playerTeam: 'none' | 'alpha' | 'omega';
  targetLockedName: string | null;
  targetLockedDist: number | null;
  targetLockedHullPct: number | null;
  autoLevel: boolean;
  connected: boolean;
  fps: number;
  quality: QualityLevel;
  surfaceWarning: boolean;
  recentEvent: CombatEventBanner | null;
  matchOutcome: 'victory' | 'defeat' | null;
  runXpEarned: number;
  runCreditsEarned: number;
}

export interface GameSettings {
  quality: QualityLevel;
  invertPitch: boolean;
  autoLevel: boolean;
  mouseSensitivity: number;
  joystickSensitivity: number;
  flightInertia: number; // 0.35 (snappy) .. 1.0 (heavy drift)
  masterVolume: number;
  muted: boolean;
  showTouchControls: 'auto' | 'always' | 'off';
}

// WebSocket protocol messages between client and authoritative server
export type ClientWsMessage =
  | {
      type: 'join';
      mode: GameMode;
      callsign: string;
      shipId: ShipId;
      liveryId: LiveryId;
    }
  | {
      type: 'state';
      x: number;
      y: number;
      z: number;
      qx: number;
      qy: number;
      qz: number;
      qw: number;
      vx: number;
      vy: number;
      vz: number;
      speed: number;
      boosting: boolean;
    }
  | {
      type: 'fire';
      ox: number;
      oy: number;
      oz: number;
      dx: number;
      dy: number;
      dz: number;
    }
  | {
      type: 'hit';
      targetId: string;
      damage: number;
    }
  | {
      type: 'loadout';
      shipId: ShipId;
      liveryId: LiveryId;
      callsign: string;
    }
  | {
      type: 'respawn';
    };

export type ServerWsMessage =
  | {
      type: 'welcome';
      playerId: string;
      mode: GameMode;
      team: 'none' | 'alpha' | 'omega';
      universeSeed: number;
      matchTimeRemaining: number;
      players: RemotePilotState[];
    }
  | {
      type: 'snapshot';
      serverTime: number;
      matchTimeRemaining: number;
      teamAlphaScore: number;
      teamOmegaScore: number;
      players: RemotePilotState[];
    }
  | {
      type: 'fire';
      shooterId: string;
      ox: number;
      oy: number;
      oz: number;
      dx: number;
      dy: number;
      dz: number;
      color: string;
    }
  | {
      type: 'damage';
      targetId: string;
      attackerId: string;
      shield: number;
      hull: number;
      killed: boolean;
      attackerCallsign: string;
      targetCallsign: string;
    }
  | {
      type: 'match_end';
      winner: string;
      teamAlphaScore: number;
      teamOmegaScore: number;
    };
