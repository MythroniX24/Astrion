export type QualityLevel = 'LOW' | 'MEDIUM' | 'HIGH';

export type FlightMode = 'assisted' | 'advanced';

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
  | 'gas-giant'
  | 'ice-giant'
  | 'ocean'
  | 'barren'
  | 'super-earth'
  | 'frozen';

export type PlanetClass =
  | 'earth-like'
  | 'super-earth'
  | 'ocean'
  | 'desert'
  | 'rocky'
  | 'barren'
  | 'ice-covered'
  | 'frozen'
  | 'volcanic'
  | 'tidally-locked'
  | 'hot-rocky'
  | 'cold-rocky'
  | 'gas-giant'
  | 'ice-giant';

export type StarSpectralClass = 'O' | 'B' | 'A' | 'F' | 'G' | 'K' | 'M';

export interface StarSpec {
  id: string;
  name: string;
  spectralClass: StarSpectralClass;
  massSolar: number; // in solar masses
  luminositySolar: number; // in solar luminosities
  radius: number; // visual/sim radius in meters
  temperatureK: number;
  color: string;
  coronaColor: string;
  position: [number, number, number];
  habitableZoneInner: number; // simulation meters
  habitableZoneOuter: number; // simulation meters
  frostLine: number; // simulation meters
}

export interface OrbitalElements {
  semiMajorAxis: number; // simulation meters from parent (star or host planet)
  eccentricity: number; // 0..0.35
  inclinationRad: number; // radians
  ascendingNodeRad: number; // Omega
  argPeriapsisRad: number; // omega
  meanAnomalyAtEpochRad: number; // M0 at t = 0
  orbitalPeriodSec: number; // real simulation period (seconds)
  orbitalVelocity: number; // mean orbital speed (m/s)
  hillRadius: number; // Hill sphere radius around this body (simulation meters)
  rocheLimit: number; // Roche limit radius for moons around this body (simulation meters)
  tidallyLocked: boolean;
  resonanceLabel?: string; // e.g., '3:2', '2:1'
}

export interface PlanetPhysicalProfile {
  massEarth: number;
  densityGcm3: number;
  surfaceGravityMs2: number;
  escapeVelocityMs: number;
  rotationPeriodSec: number;
  axialTiltDeg: number;
  atmosphericPressureAtm: number;
  atmosphericComposition: string;
  magneticFieldGauss: number;
  geologicalActivity: number; // 0..1
  waterAvailability: number; // 0..1
  lavaActivity: number; // 0..1 (strictly 0 on non-volcanic worlds)
  isGasOrIceGiant: boolean;
}

export interface PlanetClimateProfile {
  minTempK: number;
  meanTempK: number;
  maxTempK: number;
  albedo: number;
  greenhouseDeltaK: number;
  oceanState: 'liquid' | 'frozen' | 'none';
  polarIceCoverage: number; // 0..1
  habitabilityIndex: number; // 0..1
}

export type CloudPatternType =
  | 'cumulus'
  | 'cirrus'
  | 'stratus'
  | 'storm-bands'
  | 'dust-veil'
  | 'ash-plume';

export interface CloudLayerSpec {
  id: string;
  name: string;
  /** Lower bound of cloud deck above mean planet radius (meters) */
  altitudeMin: number;
  /** Upper bound of cloud deck above mean planet radius (meters) */
  altitudeMax: number;
  /** Cloud fraction 0..1 */
  coverage: number;
  /** Optical density 0..1 (influences visibility & turbulence inside cloud) */
  density: number;
  patternType: CloudPatternType;
  color: string;
  shadowColor: string;
  /** Zonal wind speed of this cloud deck (m/s) */
  windSpeedMs: number;
  /** Wind bearing offset in radians */
  windDirectionRad: number;
  /** Atmospheric turbulence amplitude inside this layer (0..1) */
  turbulence: number;
  /** Procedural spatial frequency scale */
  scale: number;
}

export interface PlanetaryAtmosphereProfile {
  hasAtmosphere: boolean;
  /** Human-readable atmospheric archetype derived from physics (e.g. 'Dense Volcanic Sulfur', 'Temperate Nitrogen-Oxygen', 'Airless Vacuum') */
  categoryLabel: string;
  compositionLabel: string;
  /** Mean molar mass of atmospheric gas mixture (kg/mol, Earth ~0.02897, CO2 ~0.044, H2/He ~0.0023) */
  molarMassKgMol: number;
  /** Specific gas constant R_spec = R_universal / M (J / (kg·K)) */
  specificGasConstant: number;
  /** Ratio R_spec / R_Earth for acoustic speed of sound */
  gasSpecificConstantRatio: number;
  /** Adiabatic index gamma (Cp/Cv, ~1.4 for N2/O2/H2, ~1.29 for CO2/SO2) */
  adiabaticGamma: number;
  surfacePressureAtm: number;
  /** Physical sea-level density rho_0 = P_0 / (R_spec * T_0) in kg/m^3 */
  surfaceDensityKgM3: number;
  surfaceTempK: number;
  tropopauseTempK: number;
  /** Hydrostatic scale height H = R_spec * T / g (simulation meters) */
  scaleHeightMeters: number;
  thicknessMeters: number;
  rayleighColor: string;
  hazeColor: string;
  sunsetColor: string;
  /** Chemistry-specific reentry ionization plasma color (N2/O2 orange-gold, CO2 crimson-amber, H2/CH4 cyan-violet) */
  plasmaEntryColor: string;
  cloudLayers: CloudLayerSpec[];
  windBaseSpeedMs: number;
  turbulenceIntensity: number; // 0..1
  stormIntensity: number; // 0..1
  hazeOpacity: number; // 0..1
  /** Baseline near-surface meteorological visibility (meters) */
  visibilityMeters: number;
}

export interface ShipStats {
  mass: number; // metric tonnes (influences F = m*a, rotational inertia & collision momentum)
  mainThrust: number; // kN main engine thrust force
  rcsThrust: number; // kN lateral/vertical/retro RCS thrust force
  dragArea: number; // aerodynamic Cd*A cross-section in planetary atmospheres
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
  // Scientific planetary system extensions (optional for backwards compatibility with legacy configs)
  planetClass?: PlanetClass;
  isMoon?: boolean;
  parentPlanetId?: string | null;
  axialTiltRad?: number;
  hasLava?: boolean;
  hasVegetation?: boolean;
  vegetationDensity?: number; // 0..1
  isGasOrIceGiant?: boolean;
  orbital?: OrbitalElements;
  physical?: PlanetPhysicalProfile;
  climate?: PlanetClimateProfile;
  /** Procedurally generated planet-specific atmosphere, gas chemistry, winds, and multi-layer dynamic cloud profile */
  atmosphereProfile?: PlanetaryAtmosphereProfile;
  /** Live 3D Keplerian orbital velocity vector (m/s) in world space, updated by stepOrbitalSystem */
  velocity?: [number, number, number];
}

export interface PlanetarySystemConfig {
  seed: number;
  name: string;
  architecture: 'solar-analog' | 'compact-inner' | 'resonant-chain' | 'giant-dominated';
  star: StarSpec;
  planets: PlanetConfig[]; // includes both planets and moons (moons have isMoon: true & parentPlanetId)
}

export type ShipModuleId =
  | 'hull'
  | 'cockpit'
  | 'leftWing'
  | 'rightWing'
  | 'mainEngines'
  | 'secondaryEngines'
  | 'rcsThrusters'
  | 'fuelSystem'
  | 'electricalPower'
  | 'shieldGenerator'
  | 'weapons'
  | 'sensorsTargeting'
  | 'communications'
  | 'stabilizer'
  | 'flightControl'
  | 'landingGear';

/**
 * 5-Stage Visual & Structural Damage Progression:
 * - Stage 0 (95..100%): Undamaged
 * - Stage 1 (70..94%): Minor scratches and surface marks
 * - Stage 2 (45..69%): Visible dents, damaged panels and localized discoloration
 * - Stage 3 (20..44%): Broken panels, exposed internal sections, sparks/smoke, and degraded components
 * - Stage 4 (0..19%): Severe structural damage, major component failure, and visible deformation/separation
 */
export type DamageStage = 0 | 1 | 2 | 3 | 4;

export type ShipDamageLevel =
  | 'NOMINAL'
  | 'MINOR'
  | 'MODERATE'
  | 'SEVERE'
  | 'CRITICAL'
  | 'DISABLED';

export interface ShipDamageHudSnapshot {
  overallLevel: ShipDamageLevel;
  overallStage: DamageStage;
  disabled: boolean;
  structuralIntegrityPct: number;
  canFieldRepair: boolean;
  fieldRepairCooldownSec: number;
  stationRepairActive: boolean;
  mainThrustPct: number;
  rcsAuthorityPct: number;
  powerOutputPct: number;
  shieldCapacityPct: number;
  sensorReliabilityPct: number;
  weaponEfficiencyPct: number;
  portEnginePct: number;
  starboardEnginePct: number;
  fuelLeakActive: boolean;
  criticalAlerts: string[];
  modules: Record<ShipModuleId, number>; // 0..100 health per module
  moduleStages: Record<ShipModuleId, DamageStage>; // 0..4 visual/functional stage per module
  lastDamagedModule: ShipModuleId | null;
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

export type OrbitalState =
  | 'DEEP SPACE'
  | 'ESCAPE'
  | 'ORBITAL'
  | 'SUBORBITAL'
  | 'ATMOSPHERE'
  | 'SURFACE';

export interface NearestPlanetHud {
  id: string;
  name: string;
  biome: PlanetBiomeType;
  planetClass?: PlanetClass;
  isMoon?: boolean;
  altitude: number; // distance above surface in meters
  inAtmosphere: boolean;
  gravityPull: number;
  orbitalState: OrbitalState;
  circularOrbitSpeed: number;
  escapeVelocity: number;
  surfaceTempK?: number;
  overOcean?: boolean;
  overLava?: boolean;
  periapsisAlt?: number;
  apoapsisAlt?: number;
  orbitalEccentricity?: number;
  machNumber?: number;
  surfaceFrictionMu?: number;
  gearCompressionPct?: number;
  j2Oblateness?: number;
  /** Local atmospheric static pressure (atm) */
  pressureAtm?: number;
  /** Dynamic aerodynamic pressure q = 0.5 * rho * v_rel^2 (kPa) */
  dynamicPressureKpa?: number;
  /** Local air density rho (kg/m^3) */
  airDensityKgM3?: number;
  /** Local ambient atmospheric temperature T(h) (Kelvin) */
  ambientTempK?: number;
  /** Local wind speed (m/s) */
  windSpeedMs?: number;
  /** Cloud immersion factor 0..1 when flying inside a dynamic cloud layer */
  cloudImmersion?: number;
  /** Active cloud layer name if flying inside clouds */
  activeCloudLayerName?: string | null;
  /** Effective visibility distance in current atmosphere/cloud layer (meters) */
  visibilityMeters?: number;
  /** Atmospheric category label (e.g. 'Temperate N2/O2', 'Airless Vacuum') */
  atmosphereCategory?: string;
  /** Structural hull pressure stress (0..1; >0.75 triggers pressure warning) */
  pressureStress?: number;
}

export interface CombatEventBanner {
  id: number;
  text: string;
  tone: 'info' | 'discovery' | 'kill' | 'warning';
}

export interface HudSnapshot {
  phase: GamePhase;
  mode: GameMode;
  flightMode: FlightMode;
  speed: number;
  maxSpeed: number;
  throttle: number;
  targetThrottle: number; // 0..100 throttle slider setting
  headingDeg: number; // 0..360 compass heading
  visualBankDeg: number; // -90..90 dynamic visual banking readout
  atmospherePct: number; // 0..100 planetary atmospheric entry density
  reentryHeat: number; // 0..100 aerodynamic atmospheric entry heating
  dynamicPressureKpa?: number; // live aerodynamic q in kPa
  pressureStress?: number; // 0..1 structural pressure load ratio
  cloudImmersion?: number; // 0..1 volumetric cloud penetration factor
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
  shipDamage?: ShipDamageHudSnapshot;
  systemSeed?: number;
  systemName?: string;
  starClass?: StarSpectralClass;
}

export interface GameSettings {
  quality: QualityLevel;
  flightMode: FlightMode;
  invertPitch: boolean;
  autoLevel: boolean;
  mouseSensitivity: number;
  joystickSensitivity: number;
  cameraSensitivity: number;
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
