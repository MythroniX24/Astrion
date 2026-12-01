import type {
  AsteroidBeltConfig,
  PlanetConfig,
  PlanetarySystemConfig,
  SpaceStationConfig,
} from '../types/game';
import {
  AURELIA_DEFAULT_SEED,
  generatePlanetarySystem,
} from '../universe/planetarySystemGenerator';

export const UNIVERSE_SEED = AURELIA_DEFAULT_SEED;

/**
 * Scientifically generated flagship Aurelia Planetary System synchronized across server and all clients.
 * Preserves all 6 iconic worlds (Aurelia Prime, Kharis IV, Pyros V, Glaciem IX, Ferron-7 orbiting Aurelia Prime,
 * and Zephyria with orbiting moons) plus the outer Ice Giant Borealis VIII, with Mutual Hill Radius spacing,
 * Roche-limited moons, Keplerian orbital motion, climate models, and conditional ecosystems.
 */
export const DEFAULT_PLANETARY_SYSTEM: PlanetarySystemConfig =
  generatePlanetarySystem(UNIVERSE_SEED);

export const UNIVERSE_PLANETS: PlanetConfig[] = DEFAULT_PLANETARY_SYSTEM.planets;

export const UNIVERSE_STATIONS: SpaceStationConfig[] = [
  {
    id: 'astrion-citadel',
    name: 'Astrion Citadel',
    sectorId: 'sector-core',
    position: [430, 150, -640],
    scale: 1.0,
    accentColor: '#00e5ff',
    description:
      'Primary fleet command hub with dual counter-rotating centrifuge rings and automated orbital hull-repair bays.',
  },
  {
    id: 'helios-relay',
    name: 'Helios Relay',
    sectorId: 'sector-forge',
    position: [-860, 140, -1480],
    scale: 0.85,
    accentColor: '#f59e0b',
    description:
      'Deep-space communications relay and repair outpost monitoring volcanic convoys around Pyros V.',
  },
  {
    id: 'vanguard-arena-ring',
    name: 'Aegis Combat Spire',
    sectorId: 'sector-core',
    position: [820, -40, -1350],
    scale: 0.92,
    accentColor: '#ef4444',
    description:
      'Orbital telemetry spire marking the central tactical skirmish zone.',
  },
];

export const UNIVERSE_ASTEROID_BELTS: AsteroidBeltConfig[] = [
  {
    id: 'core-debris-field',
    name: 'Vanguard Drift',
    center: [-340, 28, -560],
    innerRadius: 115,
    outerRadius: 430,
    thickness: 140,
    count: 156,
    seed: 1001,
  },
  {
    id: 'ferron-ring-belt',
    name: 'Ferron Shard Belt',
    center: [1060, 260, -680],
    innerRadius: 430,
    outerRadius: 720,
    thickness: 130,
    count: 160,
    seed: 2002,
  },
  {
    id: 'pyros-slag-belt',
    name: 'Pyros Cinder Cluster',
    center: [-1100, -120, -1900],
    innerRadius: 140,
    outerRadius: 520,
    thickness: 180,
    count: 150,
    seed: 3003,
  },
];

export const SPAWN_POINTS: Array<{ position: [number, number, number]; lookAt: [number, number, number] }> = [
  { position: [0, 18, 0], lookAt: [180, -80, -1400] },
  { position: [140, 45, -180], lookAt: [180, -120, -1400] },
  { position: [-160, 35, -140], lookAt: [160, -40, -1100] },
  { position: [380, 90, -280], lookAt: [180, -100, -1400] },
];
