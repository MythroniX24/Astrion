import type {
  DamageStage,
  ShipDamageHudSnapshot,
  ShipDamageLevel,
  ShipId,
  ShipModuleId,
} from '../types/game';
import { rotateVecByQuat, type QuatLike, type Vec3Like } from './flightPhysics';
import type { StructuralThermalDistribution } from './thrusterAndAeroPhysics';

export type ImpactZone =
  | 'nose'
  | 'belly'
  | 'dorsal'
  | 'aft'
  | 'port'
  | 'starboard';

export type DebrisGeometryKind =
  | 'wing-panel'
  | 'engine-nacelle'
  | 'armor-plate'
  | 'structural-strut'
  | 'cockpit-frame';

export interface DetachedDebrisSpawn {
  partLabel: string;
  moduleId?: ShipModuleId;
  geometryKind?: DebrisGeometryKind;
  position: Vec3Like;
  velocity: Vec3Like;
  angularVelocity: Vec3Like;
  scale: number;
  massKg?: number;
  dragCoeff?: number;
  colorHint: 'hull' | 'accent' | 'dark';
}

export interface ComponentConnection {
  target: ShipModuleId;
  transferRatio: number; // fraction of excess structural shock propagated along this structural joint
}

export interface ShipComponentSpec {
  id: ShipModuleId;
  label: string;
  present: boolean;
  /** Structural armor durability multiplier (higher = resists kinetic & shock damage better) */
  structuralResistance: number;
  /** Minimum normalized kinetic energy required before damage penetrates this component */
  damageThreshold: number;
  /** Thermal protection threshold (0..1.5 normalized reentry heat before thermal degradation starts) */
  thermalThreshold: number;
  /** Local 3D coordinates in ship body space (+X starboard, +Y dorsal, -Z nose, +Z aft) */
  localAnchor: Vec3Like;
  /** Connected structural neighbors for realistic damage propagation */
  connections: ComponentConnection[];
}

export interface ShipComponentArchitecture {
  shipId: ShipId;
  structuralIntegrityFactor: number;
  hasTwinBooms: boolean;
  hasCenterIonCore: boolean;
  hasRecessedWeapons: boolean;
  components: Record<ShipModuleId, ShipComponentSpec>;
}

export interface ShipDamageState {
  shipId?: ShipId;
  modules: Record<ShipModuleId, number>; // 0..100 health per component
  moduleStages: Record<ShipModuleId, DamageStage>; // 0..4 visual/structural stage per component
  portEngineHealth: number; // 0..100 for asymmetric thrust torque & port plume degradation
  starboardEngineHealth: number; // 0..100 for asymmetric thrust torque & starboard plume degradation
  structuralIntegrity: number; // 0..100 composite airframe integrity
  overallLevel: ShipDamageLevel;
  overallStage: DamageStage;
  disabled: boolean;
  destroyed: boolean;
  detachedParts: Partial<Record<ShipModuleId, boolean>>;
  fieldRepairCooldownSec: number;
  stationRepairActive: boolean;
  lastDamagedModule: ShipModuleId | null;
  lastImpactLocalPoint: Vec3Like | null;
  cumulativeImpactCount: number;
}

export interface DamageFlightModifiers {
  mainThrustMult: number; // 0..1 (0 when engines failed -> ship coasts with real inertia!)
  portEngineThrustMult: number; // 0..1 individual port engine output
  starboardEngineThrustMult: number; // 0..1 individual starboard engine output
  engineInstability: number; // 0..1 sputter/flameout oscillation intensity
  rcsAuthorityMult: number; // 0.15..1
  steeringAuthorityMult: number; // 0.2..1
  stabilizerAvailable: boolean;
  asymmetricYawTorque: number; // rad/s^2 unintended yaw pull from uneven engine damage
  asymmetricRollTorque: number; // rad/s^2 unintended roll pull from uneven wing/stabilizer damage
  aeroLiftMult: number; // 0.25..1 aerodynamic lift degradation from wing damage
  aeroDragPenaltyMult: number; // 1.0..1.65 parasitic drag increase from deformed/missing panels
  shieldCapacityMult: number; // 0.25..1 max shield capacity from shieldGenerator health
  shieldRechargeMult: number; // 0.1..1 shield regen rate from electricalPower & shieldGenerator
  powerOutputMult: number; // 0.15..1 electrical bus supply
  weaponFireRateMult: number; // 0.2..1 weapon fire rate multiplier
  weaponCoolingMult: number; // 0.25..1 weapon cooling rate multiplier
  sensorReliabilityMult: number; // 0.15..1 targeting & radar reliability
  commReliabilityMult: number; // 0.1..1 nav/telemetry link integrity
  fuelLeakRate: number; // boost energy drained per second from ruptured fuel lines
  landingGearToleranceMs: number; // safe vertical touchdown speed (m/s)
  disabled: boolean;
}

export interface CollisionDamageResult {
  nextState: ShipDamageState;
  impactZone: ImpactZone;
  localImpactPoint: Vec3Like;
  glancingAngleDeg: number;
  isGlancing: boolean;
  kineticEnergyKj: number;
  collisionImpulseNs: number;
  hullDamage: number;
  shieldDamage: number;
  damagedModules: ShipModuleId[];
  propagatedModules: ShipModuleId[];
  detachedDebris: DetachedDebrisSpawn[];
  catastrophicBreakup: boolean;
  severityLabel: string;
}

export const ALL_SHIP_MODULES: ShipModuleId[] = [
  'hull',
  'cockpit',
  'leftWing',
  'rightWing',
  'mainEngines',
  'secondaryEngines',
  'rcsThrusters',
  'fuelSystem',
  'electricalPower',
  'shieldGenerator',
  'weapons',
  'sensorsTargeting',
  'communications',
  'stabilizer',
  'flightControl',
  'landingGear',
];

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

export function computeDamageStage(healthPct: number): DamageStage {
  const h = clamp(healthPct, 0, 100);
  if (h >= 95) return 0;
  if (h >= 70) return 1;
  if (h >= 45) return 2;
  if (h >= 20) return 3;
  return 4;
}

export function computeAllModuleStages(
  modules: Record<ShipModuleId, number>
): Record<ShipModuleId, DamageStage> {
  const stages = {} as Record<ShipModuleId, DamageStage>;
  for (const id of ALL_SHIP_MODULES) {
    stages[id] = computeDamageStage(modules[id] ?? 100);
  }
  return stages;
}

/**
 * Ship-Specific Component Architectures derived from each spacecraft's actual 3D model geometry:
 * - Vanguard: Twin-Engine Forward-Swept Interceptor
 * - Valkyrie: Long Needle Recon Explorer with Tri-Wing Gull Frame & Center Ion Drive
 * - Titan: Twin-Boom Heavy Assault Gunship with Quad Engines & Heavy Armor
 * - Phantom: Faceted Stealth Flying-Wing Striker with Recessed Internal Weapons
 */
function buildShipArchitecture(shipId: ShipId): ShipComponentArchitecture {
  const isTitan = shipId === 'titan';
  const isValkyrie = shipId === 'valkyrie';
  const isPhantom = shipId === 'phantom';

  const armorScale = isTitan ? 1.38 : isPhantom ? 0.96 : isValkyrie ? 0.88 : 1.0;
  const thermalScale = isPhantom ? 1.24 : isTitan ? 1.16 : isValkyrie ? 1.05 : 1.0;
  const wingSpanX = isValkyrie ? 3.8 : isPhantom ? 3.6 : isTitan ? 3.3 : 3.2;

  const components: Record<ShipModuleId, ShipComponentSpec> = {
    hull: {
      id: 'hull',
      label: 'Main Hull & Frame',
      present: true,
      structuralResistance: 1.15 * armorScale,
      damageThreshold: 3.0,
      thermalThreshold: 0.72 * thermalScale,
      localAnchor: { x: 0, y: 0, z: 0.2 },
      connections: [
        { target: 'electricalPower', transferRatio: 0.34 },
        { target: 'fuelSystem', transferRatio: 0.30 },
        { target: 'shieldGenerator', transferRatio: 0.28 },
      ],
    },
    cockpit: {
      id: 'cockpit',
      label: 'Cockpit & Command Pod',
      present: true,
      structuralResistance: 1.05 * armorScale,
      damageThreshold: 4.0,
      thermalThreshold: 0.65 * thermalScale,
      localAnchor: { x: 0, y: isTitan ? 0.88 : 0.52, z: isValkyrie ? -1.6 : -1.2 },
      connections: [
        { target: 'flightControl', transferRatio: 0.48 },
        { target: 'sensorsTargeting', transferRatio: 0.42 },
        { target: 'communications', transferRatio: 0.36 },
        { target: 'hull', transferRatio: 0.32 },
      ],
    },
    leftWing: {
      id: 'leftWing',
      label: isTitan ? 'Port Armored Boom & Wing' : 'Port Swept Wing',
      present: true,
      structuralResistance: (isTitan ? 1.32 : 0.92) * armorScale,
      damageThreshold: 2.5,
      thermalThreshold: 0.60 * thermalScale,
      localAnchor: { x: -wingSpanX, y: isValkyrie ? 0.35 : -0.05, z: 0.6 },
      connections: [
        { target: 'rcsThrusters', transferRatio: 0.42 },
        { target: 'weapons', transferRatio: isPhantom ? 0.25 : 0.44 },
        { target: 'stabilizer', transferRatio: 0.38 },
        { target: 'hull', transferRatio: 0.35 },
      ],
    },
    rightWing: {
      id: 'rightWing',
      label: isTitan ? 'Starboard Armored Boom & Wing' : 'Starboard Swept Wing',
      present: true,
      structuralResistance: (isTitan ? 1.32 : 0.92) * armorScale,
      damageThreshold: 2.5,
      thermalThreshold: 0.60 * thermalScale,
      localAnchor: { x: wingSpanX, y: isValkyrie ? 0.35 : -0.05, z: 0.6 },
      connections: [
        { target: 'rcsThrusters', transferRatio: 0.42 },
        { target: 'weapons', transferRatio: isPhantom ? 0.25 : 0.44 },
        { target: 'stabilizer', transferRatio: 0.38 },
        { target: 'hull', transferRatio: 0.35 },
      ],
    },
    mainEngines: {
      id: 'mainEngines',
      label: isTitan ? 'Quad Primary Turbines' : isValkyrie ? 'Ion Core & Twin Nacelles' : 'Twin Vector Thrusters',
      present: true,
      structuralResistance: 1.02 * armorScale,
      damageThreshold: 3.0,
      thermalThreshold: 0.82 * thermalScale,
      localAnchor: { x: 0, y: 0.08, z: 3.95 },
      connections: [
        { target: 'secondaryEngines', transferRatio: 0.52 },
        { target: 'fuelSystem', transferRatio: 0.46 },
        { target: 'electricalPower', transferRatio: 0.35 },
        { target: 'hull', transferRatio: 0.30 },
      ],
    },
    secondaryEngines: {
      id: 'secondaryEngines',
      label: 'Auxiliary & Afterburner Injectors',
      present: true,
      structuralResistance: 0.95 * armorScale,
      damageThreshold: 3.0,
      thermalThreshold: 0.78 * thermalScale,
      localAnchor: { x: 0, y: -0.12, z: 3.55 },
      connections: [
        { target: 'mainEngines', transferRatio: 0.45 },
        { target: 'fuelSystem', transferRatio: 0.42 },
      ],
    },
    rcsThrusters: {
      id: 'rcsThrusters',
      label: 'RCS Attitude Verniers',
      present: true,
      structuralResistance: 0.88 * armorScale,
      damageThreshold: 2.0,
      thermalThreshold: 0.64 * thermalScale,
      localAnchor: { x: 1.65, y: 0.05, z: -1.1 },
      connections: [
        { target: 'flightControl', transferRatio: 0.38 },
        { target: 'fuelSystem', transferRatio: 0.28 },
      ],
    },
    fuelSystem: {
      id: 'fuelSystem',
      label: 'Plasma Fuel Tanks & Manifolds',
      present: true,
      structuralResistance: 0.96 * armorScale,
      damageThreshold: 4.5,
      thermalThreshold: 0.70 * thermalScale,
      localAnchor: { x: 0, y: -0.18, z: 1.85 },
      connections: [
        { target: 'mainEngines', transferRatio: 0.48 },
        { target: 'secondaryEngines', transferRatio: 0.44 },
        { target: 'hull', transferRatio: 0.35 },
      ],
    },
    electricalPower: {
      id: 'electricalPower',
      label: 'Reactor Bus & Power Conduit',
      present: true,
      structuralResistance: 1.04 * armorScale,
      damageThreshold: 4.5,
      thermalThreshold: 0.74 * thermalScale,
      localAnchor: { x: 0, y: 0.42, z: 1.45 },
      connections: [
        { target: 'shieldGenerator', transferRatio: 0.46 },
        { target: 'flightControl', transferRatio: 0.38 },
        { target: 'sensorsTargeting', transferRatio: 0.32 },
        { target: 'weapons', transferRatio: 0.34 },
      ],
    },
    shieldGenerator: {
      id: 'shieldGenerator',
      label: 'Deflector Shield Emitter',
      present: true,
      structuralResistance: 1.0 * armorScale,
      damageThreshold: 4.0,
      thermalThreshold: 0.75 * thermalScale,
      localAnchor: { x: 0, y: 0.65, z: 0.85 },
      connections: [
        { target: 'electricalPower', transferRatio: 0.44 },
        { target: 'hull', transferRatio: 0.30 },
      ],
    },
    weapons: {
      id: 'weapons',
      label: isTitan ? 'Twin Boom Rail Turrets' : isPhantom ? 'Internal Plasma Bays' : 'Wing Plasma Cannons',
      present: true,
      structuralResistance: (isPhantom ? 1.18 : 0.90) * armorScale,
      damageThreshold: 2.8,
      thermalThreshold: 0.68 * thermalScale,
      localAnchor: { x: 1.85, y: -0.22, z: -1.45 },
      connections: [
        { target: 'electricalPower', transferRatio: 0.32 },
        { target: 'sensorsTargeting', transferRatio: 0.28 },
      ],
    },
    sensorsTargeting: {
      id: 'sensorsTargeting',
      label: 'Nose Radar & Targeting Array',
      present: true,
      structuralResistance: (isValkyrie ? 1.15 : 0.84) * armorScale,
      damageThreshold: 2.0,
      thermalThreshold: 0.56 * thermalScale,
      localAnchor: { x: 0, y: 0.08, z: -4.45 },
      connections: [
        { target: 'communications', transferRatio: 0.48 },
        { target: 'cockpit', transferRatio: 0.38 },
        { target: 'flightControl', transferRatio: 0.34 },
      ],
    },
    communications: {
      id: 'communications',
      label: 'Telemetry & Subspace Comms',
      present: true,
      structuralResistance: (isValkyrie ? 1.18 : 0.86) * armorScale,
      damageThreshold: 2.2,
      thermalThreshold: 0.58 * thermalScale,
      localAnchor: { x: 0, y: 1.15, z: 2.45 },
      connections: [
        { target: 'sensorsTargeting', transferRatio: 0.42 },
        { target: 'electricalPower', transferRatio: 0.30 },
      ],
    },
    stabilizer: {
      id: 'stabilizer',
      label: isValkyrie ? 'Dorsal Telemetry Keel Fin' : 'Twin Canted Tail Stabilizers',
      present: true,
      structuralResistance: 0.92 * armorScale,
      damageThreshold: 2.4,
      thermalThreshold: 0.64 * thermalScale,
      localAnchor: { x: 0, y: 1.18, z: 3.15 },
      connections: [
        { target: 'flightControl', transferRatio: 0.42 },
        { target: 'rcsThrusters', transferRatio: 0.34 },
      ],
    },
    flightControl: {
      id: 'flightControl',
      label: 'Fly-By-Wire Avionics Core',
      present: true,
      structuralResistance: 1.04 * armorScale,
      damageThreshold: 3.8,
      thermalThreshold: 0.72 * thermalScale,
      localAnchor: { x: 0, y: 0.25, z: -0.65 },
      connections: [
        { target: 'rcsThrusters', transferRatio: 0.40 },
        { target: 'stabilizer', transferRatio: 0.36 },
        { target: 'electricalPower', transferRatio: 0.32 },
      ],
    },
    landingGear: {
      id: 'landingGear',
      label: 'Ventral Hydraulic Landing Skids',
      present: true,
      structuralResistance: (isTitan ? 1.28 : 1.05) * armorScale,
      damageThreshold: 3.5,
      thermalThreshold: 0.62 * thermalScale,
      localAnchor: { x: 0, y: -0.52, z: -0.25 },
      connections: [
        { target: 'hull', transferRatio: 0.38 },
        { target: 'fuelSystem', transferRatio: 0.28 },
      ],
    },
  };

  return {
    shipId,
    structuralIntegrityFactor: armorScale,
    hasTwinBooms: isTitan,
    hasCenterIonCore: isValkyrie,
    hasRecessedWeapons: isPhantom,
    components,
  };
}

export const SHIP_COMPONENT_PROFILES: Record<ShipId, ShipComponentArchitecture> = {
  vanguard: buildShipArchitecture('vanguard'),
  valkyrie: buildShipArchitecture('valkyrie'),
  titan: buildShipArchitecture('titan'),
  phantom: buildShipArchitecture('phantom'),
};

export function createInitialShipDamageState(shipId: ShipId = 'vanguard'): ShipDamageState {
  const modules = {} as Record<ShipModuleId, number>;
  const moduleStages = {} as Record<ShipModuleId, DamageStage>;
  for (const id of ALL_SHIP_MODULES) {
    modules[id] = 100;
    moduleStages[id] = 0;
  }
  return {
    shipId,
    modules,
    moduleStages,
    portEngineHealth: 100,
    starboardEngineHealth: 100,
    structuralIntegrity: 100,
    overallLevel: 'NOMINAL',
    overallStage: 0,
    disabled: false,
    destroyed: false,
    detachedParts: {},
    fieldRepairCooldownSec: 0,
    stationRepairActive: false,
    lastDamagedModule: null,
    lastImpactLocalPoint: null,
    cumulativeImpactCount: 0,
  };
}

export function computeStructuralIntegrity(
  modules: Record<ShipModuleId, number>,
  hullPct: number
): number {
  const hullScore = Math.min(hullPct, modules.hull ?? 100);
  const wingAvg = ((modules.leftWing ?? 100) + (modules.rightWing ?? 100)) * 0.5;
  const coreAvg =
    ((modules.cockpit ?? 100) +
      (modules.mainEngines ?? 100) +
      (modules.electricalPower ?? 100) +
      (modules.stabilizer ?? 100)) *
    0.25;
  return Math.round(clamp(hullScore * 0.52 + wingAvg * 0.22 + coreAvg * 0.26, 0, 100));
}

export function classifyOverallDamageLevel(
  modules: Record<ShipModuleId, number>,
  hullPct: number
): { level: ShipDamageLevel; disabled: boolean; stage: DamageStage } {
  const enginesDead = (modules.mainEngines ?? 100) <= 2 && (modules.secondaryEngines ?? 100) <= 2;
  const powerDead = (modules.electricalPower ?? 100) <= 2 && (modules.flightControl ?? 100) <= 5;
  const hullDead = hullPct <= 0 || (modules.hull ?? 100) <= 0;
  if (hullDead || enginesDead || powerDead) {
    return { level: 'DISABLED', disabled: true, stage: 4 };
  }

  const keyValues = [
    hullPct,
    modules.hull ?? 100,
    modules.mainEngines ?? 100,
    modules.rcsThrusters ?? 100,
    modules.flightControl ?? 100,
    modules.stabilizer ?? 100,
    modules.leftWing ?? 100,
    modules.rightWing ?? 100,
    modules.electricalPower ?? 100,
    modules.fuelSystem ?? 100,
  ];
  const minMod = Math.min(...keyValues);
  const avg = keyValues.reduce((a, b) => a + b, 0) / keyValues.length;

  if (minMod <= 18 || avg < 32) return { level: 'CRITICAL', disabled: false, stage: 4 };
  if (minMod <= 42 || avg < 55) return { level: 'SEVERE', disabled: false, stage: 3 };
  if (minMod <= 68 || avg < 76) return { level: 'MODERATE', disabled: false, stage: 2 };
  if (minMod < 95 || avg < 95) return { level: 'MINOR', disabled: false, stage: 1 };
  return { level: 'NOMINAL', disabled: false, stage: 0 };
}

/**
 * Converts a world-space point or direction into the spacecraft's local body frame
 * (+X starboard, +Y dorsal, -Z nose forward, +Z aft rear).
 */
export function worldToShipLocalPoint(
  worldPoint: Vec3Like,
  shipPosition: Vec3Like,
  shipQuat: QuatLike
): Vec3Like {
  const dx = worldPoint.x - shipPosition.x;
  const dy = worldPoint.y - shipPosition.y;
  const dz = worldPoint.z - shipPosition.z;
  const invQuat: QuatLike = {
    x: -shipQuat.x,
    y: -shipQuat.y,
    z: -shipQuat.z,
    w: shipQuat.w,
  };
  return rotateVecByQuat({ x: dx, y: dy, z: dz }, invQuat);
}

/**
 * Classifies which structural zone of the spacecraft absorbed a 3D collision
 * by projecting the incoming contact direction onto the ship's local forward/right/up axes.
 */
export function classifyImpactZone(
  surfaceNormal: Vec3Like,
  shipQuat: QuatLike
): ImpactZone {
  // Contact force pushes along surfaceNormal; incoming obstacle direction from ship center is -surfaceNormal
  const forward = rotateVecByQuat({ x: 0, y: 0, z: -1 }, shipQuat);
  const right = rotateVecByQuat({ x: 1, y: 0, z: 0 }, shipQuat);
  const up = rotateVecByQuat({ x: 0, y: 1, z: 0 }, shipQuat);

  const ix = -surfaceNormal.x;
  const iy = -surfaceNormal.y;
  const iz = -surfaceNormal.z;

  const fwdDot = ix * forward.x + iy * forward.y + iz * forward.z;
  const rightDot = ix * right.x + iy * right.y + iz * right.z;
  const upDot = ix * up.x + iy * up.y + iz * up.z;

  const absF = Math.abs(fwdDot);
  const absR = Math.abs(rightDot);
  const absU = Math.abs(upDot);

  if (absU >= absF && absU >= absR) {
    return upDot < 0 ? 'belly' : 'dorsal';
  }
  if (absF >= absR) {
    return fwdDot >= 0 ? 'nose' : 'aft';
  }
  return rightDot >= 0 ? 'starboard' : 'port';
}

/**
 * Computes real-time flight control authority, subsystem degradation, power distribution,
 * and asymmetric torque modifiers from the spacecraft's modular damage state.
 */
export function computeDamageFlightModifiers(
  state: ShipDamageState
): DamageFlightModifiers {
  const m = state.modules;
  const powerHealth = m.electricalPower ?? 100;
  const fuelHealth = m.fuelSystem ?? 100;
  const leftWingHealth = m.leftWing ?? 100;
  const rightWingHealth = m.rightWing ?? 100;
  const shieldGenHealth = m.shieldGenerator ?? 100;
  const weaponsHealth = m.weapons ?? 100;
  const sensorsHealth = m.sensorsTargeting ?? 100;
  const commsHealth = m.communications ?? 100;
  const gearHealth = m.landingGear ?? 100;

  // Power bus health modulates connected powered systems when degraded below 60%
  const powerOutputMult = clamp(0.15 + (powerHealth / 100) * 0.85, 0.15, 1.0);
  const powerSupplyFactor = powerHealth >= 65 ? 1.0 : 0.55 + (powerHealth / 65) * 0.45;
  const fuelSupplyFactor = fuelHealth >= 50 ? 1.0 : 0.45 + (fuelHealth / 50) * 0.55;

  // Combine main engines (72% share) and secondary engines (28% share) + fuel/power delivery
  const mainRatio = clamp((m.mainEngines ?? 100) / 100, 0, 1);
  const secRatio = clamp((m.secondaryEngines ?? 100) / 100, 0, 1);
  const rawThrustMult = (mainRatio * 0.72 + secRatio * 0.28) * fuelSupplyFactor * (0.75 + 0.25 * powerSupplyFactor);
  const enginesFailed = (m.mainEngines ?? 100) <= 2 && (m.secondaryEngines ?? 100) <= 2;

  const mainThrustMult =
    state.disabled || enginesFailed
      ? 0
      : clamp(rawThrustMult, 0.08, 1.0);

  const portEngineThrustMult =
    state.disabled || state.portEngineHealth <= 2
      ? 0
      : clamp((state.portEngineHealth / 100) * fuelSupplyFactor, 0.05, 1.0);

  const starboardEngineThrustMult =
    state.disabled || state.starboardEngineHealth <= 2
      ? 0
      : clamp((state.starboardEngineHealth / 100) * fuelSupplyFactor, 0.05, 1.0);

  // Engine instability / flameout sputtering increases when engines or fuel lines drop below 55%
  const minEngineOrFuel = Math.min(
    m.mainEngines ?? 100,
    state.portEngineHealth,
    state.starboardEngineHealth,
    fuelHealth
  );
  const engineInstability =
    minEngineOrFuel >= 65 ? 0 : clamp((65 - minEngineOrFuel) / 65, 0, 1);

  const rcsAuthorityMult = state.disabled
    ? 0.08
    : clamp((0.18 + ((m.rcsThrusters ?? 100) / 100) * 0.82) * (0.7 + 0.3 * powerSupplyFactor), 0.14, 1.0);

  const steeringAuthorityMult = state.disabled
    ? 0.1
    : clamp((0.24 + ((m.flightControl ?? 100) / 100) * 0.76) * (0.72 + 0.28 * powerSupplyFactor), 0.18, 1.0);

  const stabilizerAvailable = !state.disabled && (m.stabilizer ?? 100) > 24 && powerHealth > 15;

  // Asymmetric engine damage generates realistic yaw pull proportional to thrust imbalance
  const engineDiff = (state.portEngineHealth - state.starboardEngineHealth) / 100; // -1..1
  const asymmetricYawTorque = Math.abs(engineDiff) > 0.12 ? engineDiff * 0.44 : 0;

  // Asymmetric wing or stabilizer damage induces roll torque and reduces aerodynamic lift in atmospheres
  const wingDiff = (leftWingHealth - rightWingHealth) / 100; // -1..1
  const stabLoss = Math.max(0, 1 - (m.stabilizer ?? 100) / 100);
  const wingRollPull = Math.abs(wingDiff) > 0.12 ? wingDiff * 0.34 : 0;
  const stabRollPull = stabLoss > 0.35 ? (engineDiff >= 0 ? 1 : -1) * stabLoss * 0.22 : 0;
  const asymmetricRollTorque = wingRollPull + stabRollPull;

  const wingAvg = (leftWingHealth + rightWingHealth) * 0.5;
  const aeroLiftMult = clamp(0.28 + (wingAvg / 100) * 0.72, 0.28, 1.0);
  const aeroDragPenaltyMult = Number(
    (1.0 + (1 - wingAvg / 100) * 0.42 + (1 - (m.hull ?? 100) / 100) * 0.22).toFixed(3)
  );

  // Shield generator & electrical power affect max shield capacity and recharge rate
  const shieldCapacityMult =
    shieldGenHealth <= 3
      ? 0
      : clamp((0.25 + (shieldGenHealth / 100) * 0.75) * (0.65 + 0.35 * powerOutputMult), 0, 1.0);
  const shieldRechargeMult =
    shieldGenHealth <= 5 || powerHealth <= 8
      ? 0
      : clamp((shieldGenHealth / 100) * (powerHealth / 100), 0.08, 1.0);

  // Weapons, sensors, communications, fuel leaks, and landing gear degradation
  const weaponFireRateMult =
    weaponsHealth <= 4
      ? 0.18
      : clamp((0.28 + (weaponsHealth / 100) * 0.72) * (0.65 + 0.35 * powerOutputMult), 0.18, 1.0);
  const weaponCoolingMult = clamp(
    (0.32 + (weaponsHealth / 100) * 0.68) * (0.55 + 0.45 * powerOutputMult),
    0.22,
    1.0
  );
  const sensorReliabilityMult = clamp(
    (0.18 + (sensorsHealth / 100) * 0.82) * (0.68 + 0.32 * powerOutputMult),
    0.15,
    1.0
  );
  const commReliabilityMult = clamp(
    (0.15 + (commsHealth / 100) * 0.85) * (0.65 + 0.35 * powerOutputMult),
    0.12,
    1.0
  );

  const fuelLeakRate = fuelHealth < 45 ? Number(((45 - fuelHealth) * 0.11).toFixed(2)) : 0;
  const landingGearToleranceMs = gearHealth > 60 ? 16.5 : gearHealth > 25 ? 13.5 : 9.2;

  return {
    mainThrustMult,
    portEngineThrustMult,
    starboardEngineThrustMult,
    engineInstability,
    rcsAuthorityMult,
    steeringAuthorityMult,
    stabilizerAvailable,
    asymmetricYawTorque,
    asymmetricRollTorque,
    aeroLiftMult,
    aeroDragPenaltyMult,
    shieldCapacityMult,
    shieldRechargeMult,
    powerOutputMult,
    weaponFireRateMult,
    weaponCoolingMult,
    sensorReliabilityMult,
    commReliabilityMult,
    fuelLeakRate,
    landingGearToleranceMs,
    disabled: state.disabled,
  };
}

/**
 * Controlled Graph-Based Damage Propagation Helper.
 * Applies localized damage to primary impacted components first, respecting each component's
 * structural resistance and threshold, and propagates overflow energy along connected structural joints.
 */
function applyLocalizedAndPropagatedModuleDamage(params: {
  arch: ShipComponentArchitecture;
  nextModules: Record<ShipModuleId, number>;
  primaryHits: Array<{ id: ShipModuleId; weight: number }>;
  moduleBaseDmg: number;
  existingVulnerabilityMult: number;
}): {
  damagedModules: ShipModuleId[];
  propagatedModules: ShipModuleId[];
} {
  const { arch, nextModules, primaryHits, moduleBaseDmg, existingVulnerabilityMult } = params;
  const damagedSet = new Set<ShipModuleId>();
  const propagatedSet = new Set<ShipModuleId>();

  const applyHit = (id: ShipModuleId, rawAmount: number, isPropagated: boolean): number => {
    const spec = arch.components[id];
    if (!spec || !spec.present) return 0;
    const effective =
      (rawAmount * existingVulnerabilityMult) / Math.max(0.45, spec.structuralResistance);
    if (effective <= spec.damageThreshold * 0.45 || effective <= 0.5) return 0;

    const prev = nextModules[id] ?? 100;
    const actualLoss = Math.round(effective);
    nextModules[id] = Math.max(0, prev - actualLoss);
    if (nextModules[id] < prev) {
      damagedSet.add(id);
      if (isPropagated) propagatedSet.add(id);
    }
    return effective;
  };

  for (const hit of primaryHits) {
    const rawPrimary = moduleBaseDmg * hit.weight;
    const absorbed = applyHit(hit.id, rawPrimary, false);

    // Controlled structural propagation: only when primary hit energy exceeds local threshold
    // does remaining shock wave propagate along connected structural joints!
    const spec = arch.components[hit.id];
    const propagationThreshold = (spec?.damageThreshold ?? 3.0) * 4.5;
    if (absorbed > propagationThreshold && spec && spec.connections.length > 0) {
      const overflowEnergy = absorbed - propagationThreshold;
      for (const conn of spec.connections) {
        const propDmg = overflowEnergy * conn.transferRatio;
        if (propDmg > 2.2) {
          applyHit(conn.target, propDmg, true);
        }
      }
    }
  }

  return {
    damagedModules: Array.from(damagedSet),
    propagatedModules: Array.from(propagatedSet),
  };
}

/**
 * Applies physical collision damage to shields, hull, and specific spacecraft modules
 * based on impact kinetic energy, collision impulse, impact angle (glancing vs direct),
 * surface material hardness, spacecraft mass/structure, and 3D contact location.
 * Propagates heavy shocks along the spacecraft's structural connection graph and
 * spawns physical detached debris inheriting the ship's velocity & spin.
 */
export function applyCollisionModularDamage(params: {
  state: ShipDamageState;
  normalSpeed: number;
  tangentialSpeed: number;
  surfaceKind: 'terrain' | 'ocean' | 'asteroid' | 'station' | 'lava';
  impactPoint: Vec3Like;
  surfaceNormal: Vec3Like;
  shipPosition: Vec3Like;
  shipVelocity: Vec3Like;
  shipQuat: QuatLike;
  currentShield: number;
  currentHull: number;
  maxHull: number;
  shipId?: ShipId;
  shipMassTonnes?: number;
}): CollisionDamageResult {
  const {
    state,
    normalSpeed,
    tangentialSpeed,
    surfaceKind,
    impactPoint,
    surfaceNormal,
    shipPosition,
    shipVelocity,
    shipQuat,
    currentShield,
    currentHull,
    maxHull,
    shipId = state.shipId ?? 'vanguard',
    shipMassTonnes = 20,
  } = params;

  const arch = SHIP_COMPONENT_PROFILES[shipId] ?? SHIP_COMPONENT_PROFILES.vanguard;
  const totalSpeed = Math.hypot(normalSpeed, tangentialSpeed);
  const glancingAngleRad = Math.asin(clamp(normalSpeed / Math.max(0.01, totalSpeed), 0, 1));
  const glancingAngleDeg = Number(((glancingAngleRad * 180) / Math.PI).toFixed(1));
  const isGlancing = glancingAngleDeg < 28 && tangentialSpeed > normalSpeed * 1.4;

  const impactZone = classifyImpactZone(surfaceNormal, shipQuat);
  const localImpactPoint = worldToShipLocalPoint(impactPoint, shipPosition, shipQuat);

  // Physical kinetic energy (kJ) & collision impulse (N·s)
  const kineticEnergyKj = Number(
    (0.5 * shipMassTonnes * (normalSpeed * normalSpeed + 0.15 * tangentialSpeed * tangentialSpeed)).toFixed(1)
  );
  const collisionImpulseNs = Number((shipMassTonnes * 1000 * normalSpeed).toFixed(0));

  // Soft landing / gentle belly touchdown with healthy landing gear causes ZERO damage
  const gearHealth = state.modules.landingGear ?? 100;
  const landingTolerance =
    impactZone === 'belly' && gearHealth > 25
      ? gearHealth > 60
        ? 16.5
        : 13.5
      : 11.5;

  if (normalSpeed < landingTolerance && surfaceKind !== 'lava') {
    return {
      nextState: state,
      impactZone,
      localImpactPoint,
      glancingAngleDeg,
      isGlancing,
      kineticEnergyKj,
      collisionImpulseNs,
      hullDamage: 0,
      shieldDamage: 0,
      damagedModules: [],
      propagatedModules: [],
      detachedDebris: [],
      catastrophicBreakup: false,
      severityLabel: 'TOUCHDOWN',
    };
  }

  // Surface material hardness multiplier
  const hardness =
    surfaceKind === 'ocean'
      ? 0.62
      : surfaceKind === 'station'
      ? 1.18
      : surfaceKind === 'asteroid'
      ? 1.08
      : surfaceKind === 'lava'
      ? 1.35
      : 1.0;

  // Existing structural fatigue makes already-damaged airframes more vulnerable to repeat collisions
  const prevIntegrity = state.structuralIntegrity ?? 100;
  const existingVulnerabilityMult = 1.0 + Math.max(0, (100 - prevIntegrity) / 100) * 0.35;

  // Glancing collisions dissipate energy along the tangent rather than crushing straight inward
  const angleFactor = isGlancing ? 0.54 : 0.72 + 0.35 * Math.sin(glancingAngleRad);
  const excessNormal = Math.max(0, normalSpeed - landingTolerance * 0.85);
  const scrapeContribution = isGlancing ? tangentialSpeed * 0.08 : tangentialSpeed * 0.025;

  const rawKineticDamage = Math.round(
    (excessNormal * 0.88 + excessNormal * excessNormal * 0.022 + scrapeContribution) *
      hardness *
      angleFactor
  );

  // Shield absorption depends on shield generator integrity
  const shieldGenEff = clamp(0.35 + ((state.modules.shieldGenerator ?? 100) / 100) * 0.65, 0.35, 1.0);
  const shieldDamage = Math.min(currentShield, Math.round(rawKineticDamage * shieldGenEff));
  const postShieldDmg = Math.max(0, rawKineticDamage - shieldDamage);
  const shockBleed = rawKineticDamage > 42 ? Math.round((rawKineticDamage - 42) * 0.18) : 0;
  const hullDamage = Math.min(currentHull, Math.round(postShieldDmg * existingVulnerabilityMult));
  const moduleBaseDmg = postShieldDmg + shockBleed;

  const nextModules: Record<ShipModuleId, number> = { ...state.modules };
  let portEngineHealth = state.portEngineHealth;
  let starboardEngineHealth = state.starboardEngineHealth;
  const nextDetachedParts: Partial<Record<ShipModuleId, boolean>> = { ...state.detachedParts };
  let damagedModules: ShipModuleId[] = [];
  let propagatedModules: ShipModuleId[] = [];
  const detachedDebris: DetachedDebrisSpawn[] = [];

  if (moduleBaseDmg > 0) {
    // Determine localized primary hit components from impactZone and local 3D contact point
    const primaryHits: Array<{ id: ShipModuleId; weight: number }> = [
      { id: 'hull', weight: 0.78 * arch.structuralIntegrityFactor },
    ];

    switch (impactZone) {
      case 'nose':
        primaryHits.push(
          { id: 'cockpit', weight: 0.82 },
          { id: 'sensorsTargeting', weight: 0.92 },
          { id: 'flightControl', weight: 0.55 },
          { id: 'rcsThrusters', weight: 0.36 },
          { id: 'weapons', weight: arch.hasRecessedWeapons ? 0.25 : 0.46 }
        );
        if (localImpactPoint.x < -0.6) primaryHits.push({ id: 'leftWing', weight: 0.38 });
        if (localImpactPoint.x > 0.6) primaryHits.push({ id: 'rightWing', weight: 0.38 });
        break;
      case 'belly':
        primaryHits.push(
          { id: 'landingGear', weight: 0.95 },
          { id: 'fuelSystem', weight: 0.45 },
          { id: 'stabilizer', weight: 0.42 },
          { id: 'secondaryEngines', weight: 0.25 }
        );
        break;
      case 'dorsal':
        primaryHits.push(
          { id: 'shieldGenerator', weight: 0.68 },
          { id: 'communications', weight: 0.76 },
          { id: 'cockpit', weight: 0.45 },
          { id: 'stabilizer', weight: 0.72 },
          { id: 'flightControl', weight: 0.48 },
          { id: 'electricalPower', weight: 0.42 }
        );
        break;
      case 'aft':
        primaryHits.push(
          { id: 'mainEngines', weight: 0.96 },
          { id: 'secondaryEngines', weight: 0.74 },
          { id: 'fuelSystem', weight: 0.56 },
          { id: 'electricalPower', weight: 0.38 }
        );
        portEngineHealth = Math.max(0, Math.round(portEngineHealth - moduleBaseDmg * 0.85));
        starboardEngineHealth = Math.max(0, Math.round(starboardEngineHealth - moduleBaseDmg * 0.65));
        break;
      case 'port':
        primaryHits.push(
          { id: 'leftWing', weight: 0.94 },
          { id: 'rcsThrusters', weight: 0.84 },
          { id: 'stabilizer', weight: 0.66 },
          { id: 'mainEngines', weight: 0.48 },
          { id: 'flightControl', weight: 0.42 },
          { id: 'weapons', weight: 0.52 }
        );
        portEngineHealth = Math.max(0, Math.round(portEngineHealth - moduleBaseDmg * 0.92));
        break;
      case 'starboard':
        primaryHits.push(
          { id: 'rightWing', weight: 0.94 },
          { id: 'rcsThrusters', weight: 0.84 },
          { id: 'stabilizer', weight: 0.66 },
          { id: 'mainEngines', weight: 0.48 },
          { id: 'flightControl', weight: 0.42 },
          { id: 'weapons', weight: 0.52 }
        );
        starboardEngineHealth = Math.max(0, Math.round(starboardEngineHealth - moduleBaseDmg * 0.92));
        break;
    }

    const propRes = applyLocalizedAndPropagatedModuleDamage({
      arch,
      nextModules,
      primaryHits,
      moduleBaseDmg,
      existingVulnerabilityMult,
    });
    damagedModules = propRes.damagedModules;
    propagatedModules = propRes.propagatedModules;

    // Check for Stage 4 partial structural detachment of outer components (leftWing, rightWing, stabilizer, landingGear)
    for (const partId of ['leftWing', 'rightWing', 'stabilizer', 'landingGear'] as const) {
      if (nextModules[partId] <= 12 && !nextDetachedParts[partId]) {
        nextDetachedParts[partId] = true;
      }
    }

    // Spawn physical detached hull/wing/cowling debris on moderate-to-severe impacts!
    if (moduleBaseDmg >= 14) {
      const pieceCount = moduleBaseDmg >= 55 ? 5 : moduleBaseDmg >= 30 ? 3 : 2;
      const zoneConfigs: Record<
        ImpactZone,
        Array<{ label: string; kind: DebrisGeometryKind; mass: number; drag: number; mod: ShipModuleId }>
      > = {
        port: [
          { label: 'Port Wing Panel', kind: 'wing-panel', mass: 340, drag: 1.15, mod: 'leftWing' },
          { label: 'Port RCS Cowling', kind: 'structural-strut', mass: 120, drag: 0.75, mod: 'rcsThrusters' },
          { label: 'Port Weapon Fairing', kind: 'armor-plate', mass: 190, drag: 0.85, mod: 'weapons' },
          { label: 'Stabilizer Fin', kind: 'wing-panel', mass: 210, drag: 1.05, mod: 'stabilizer' },
        ],
        starboard: [
          { label: 'Starboard Wing Panel', kind: 'wing-panel', mass: 340, drag: 1.15, mod: 'rightWing' },
          { label: 'Starboard RCS Cowling', kind: 'structural-strut', mass: 120, drag: 0.75, mod: 'rcsThrusters' },
          { label: 'Starboard Weapon Fairing', kind: 'armor-plate', mass: 190, drag: 0.85, mod: 'weapons' },
          { label: 'Stabilizer Fin', kind: 'wing-panel', mass: 210, drag: 1.05, mod: 'stabilizer' },
        ],
        aft: [
          { label: 'De Laval Nozzle Shroud', kind: 'engine-nacelle', mass: 420, drag: 0.65, mod: 'mainEngines' },
          { label: 'Turbine Pre-Cooler Ring', kind: 'engine-nacelle', mass: 280, drag: 0.70, mod: 'secondaryEngines' },
          { label: 'Aft Armor Baffle', kind: 'armor-plate', mass: 240, drag: 0.90, mod: 'hull' },
          { label: 'Fuel Manifold Cover', kind: 'structural-strut', mass: 150, drag: 0.80, mod: 'fuelSystem' },
        ],
        nose: [
          { label: 'Nose Radome Fairing', kind: 'cockpit-frame', mass: 180, drag: 0.68, mod: 'sensorsTargeting' },
          { label: 'Forward Prow Armor Plate', kind: 'armor-plate', mass: 290, drag: 0.88, mod: 'hull' },
          { label: 'Canopy Frame Strut', kind: 'cockpit-frame', mass: 145, drag: 0.72, mod: 'cockpit' },
          { label: 'Forward Vernier Pod', kind: 'structural-strut', mass: 110, drag: 0.76, mod: 'rcsThrusters' },
        ],
        belly: [
          { label: 'Ventral Landing Skid', kind: 'structural-strut', mass: 260, drag: 0.74, mod: 'landingGear' },
          { label: 'Belly Heat-Shield Tile', kind: 'armor-plate', mass: 210, drag: 0.95, mod: 'hull' },
          { label: 'Ventral Fuel Conduit', kind: 'structural-strut', mass: 165, drag: 0.80, mod: 'fuelSystem' },
          { label: 'Lower Strut Fairing', kind: 'wing-panel', mass: 195, drag: 1.02, mod: 'stabilizer' },
        ],
        dorsal: [
          { label: 'Dorsal Spine Armor', kind: 'armor-plate', mass: 275, drag: 0.88, mod: 'hull' },
          { label: 'Telemetry Antenna Mast', kind: 'structural-strut', mass: 115, drag: 0.78, mod: 'communications' },
          { label: 'Shield Emitter Cowl', kind: 'armor-plate', mass: 225, drag: 0.82, mod: 'shieldGenerator' },
          { label: 'Dorsal Stabilizer Fin', kind: 'wing-panel', mass: 230, drag: 1.08, mod: 'stabilizer' },
        ],
      };

      const cfgList = zoneConfigs[impactZone];
      const seedOffset = (state.cumulativeImpactCount + 1) * 1.37;
      for (let i = 0; i < pieceCount; i++) {
        const cfg = cfgList[i % cfgList.length];
        const compAnchor = arch.components[cfg.mod]?.localAnchor ?? { x: 0, y: 0, z: 0 };
        const worldAnchor = rotateVecByQuat(compAnchor, shipQuat);
        const angle = (i / pieceCount) * Math.PI * 2 + 0.6 + seedOffset;
        const ejectSpeed = 12 + (i % 3) * 8 + Math.min(32, normalSpeed * 0.26);
        // Detached pieces inherit spacecraft velocity + outward surface bounce impulse
        const dvx = surfaceNormal.x * ejectSpeed + Math.cos(angle) * 14;
        const dvy = surfaceNormal.y * ejectSpeed + Math.sin(angle) * 11;
        const dvz = surfaceNormal.z * ejectSpeed + Math.cos(angle * 1.7) * 14;
        detachedDebris.push({
          partLabel: cfg.label,
          moduleId: cfg.mod,
          geometryKind: cfg.kind,
          position: {
            x: impactPoint.x * 0.65 + (shipPosition.x + worldAnchor.x) * 0.35 + surfaceNormal.x * 1.2,
            y: impactPoint.y * 0.65 + (shipPosition.y + worldAnchor.y) * 0.35 + surfaceNormal.y * 1.2,
            z: impactPoint.z * 0.65 + (shipPosition.z + worldAnchor.z) * 0.35 + surfaceNormal.z * 1.2,
          },
          velocity: {
            x: shipVelocity.x * 0.85 + dvx,
            y: shipVelocity.y * 0.85 + dvy,
            z: shipVelocity.z * 0.85 + dvz,
          },
          angularVelocity: {
            x: (i % 2 === 0 ? 1 : -1) * (2.4 + i * 1.1),
            y: (i % 3 === 0 ? 1 : -1) * (1.8 + i * 0.9),
            z: (i % 2 === 0 ? -1 : 1) * (3.1 + i * 0.8),
          },
          scale: 0.78 + (i % 3) * 0.36,
          massKg: cfg.mass,
          dragCoeff: cfg.drag,
          colorHint: i === 0 ? 'hull' : i === 1 ? 'accent' : 'dark',
        });
      }
    }
  }

  const nextHullPct = Math.round(((currentHull - hullDamage) / Math.max(1, maxHull)) * 100);
  const structuralIntegrity = computeStructuralIntegrity(nextModules, nextHullPct);
  const { level, disabled, stage } = classifyOverallDamageLevel(nextModules, nextHullPct);
  const moduleStages = computeAllModuleStages(nextModules);
  const catastrophicBreakup =
    (nextHullPct <= 0 || structuralIntegrity <= 12) && rawKineticDamage >= 52;

  const severityLabel = catastrophicBreakup
    ? 'STRUCTURAL BREAKUP'
    : disabled
    ? 'SYSTEMS DISABLED'
    : isGlancing
    ? 'GLANCING SCRAPE'
    : moduleBaseDmg >= 45
    ? 'SEVERE IMPACT'
    : moduleBaseDmg >= 18
    ? 'HULL IMPACT'
    : 'SHIELD IMPACT';

  return {
    nextState: {
      shipId,
      modules: nextModules,
      moduleStages,
      portEngineHealth,
      starboardEngineHealth,
      structuralIntegrity,
      overallLevel: level,
      overallStage: stage,
      disabled,
      destroyed: catastrophicBreakup,
      detachedParts: nextDetachedParts,
      fieldRepairCooldownSec: state.fieldRepairCooldownSec,
      stationRepairActive: false,
      lastDamagedModule: damagedModules[0] ?? state.lastDamagedModule,
      lastImpactLocalPoint: localImpactPoint,
      cumulativeImpactCount: state.cumulativeImpactCount + 1,
    },
    impactZone,
    localImpactPoint,
    glancingAngleDeg,
    isGlancing,
    kineticEnergyKj,
    collisionImpulseNs,
    hullDamage,
    shieldDamage,
    damagedModules,
    propagatedModules,
    detachedDebris,
    catastrophicBreakup,
    severityLabel,
  };
}

/**
 * Applies localized 3D weapon projectile / laser hit damage to shields and the specific
 * spacecraft component closest to the 3D hit location in the ship's body frame.
 */
export function applyProjectileModularDamage(params: {
  state: ShipDamageState;
  rawDamage: number;
  hitWorldPoint: Vec3Like;
  shipPosition: Vec3Like;
  shipVelocity: Vec3Like;
  shipQuat: QuatLike;
  currentShield: number;
  currentHull: number;
  maxHull: number;
  shipId?: ShipId;
}): {
  nextState: ShipDamageState;
  shieldDamage: number;
  hullDamage: number;
  hitComponent: ShipModuleId;
  localHitPoint: Vec3Like;
  detachedDebris: DetachedDebrisSpawn[];
} {
  const {
    state,
    rawDamage,
    hitWorldPoint,
    shipPosition,
    shipVelocity,
    shipQuat,
    currentShield,
    currentHull,
    maxHull,
    shipId = state.shipId ?? 'vanguard',
  } = params;

  const arch = SHIP_COMPONENT_PROFILES[shipId] ?? SHIP_COMPONENT_PROFILES.vanguard;
  const localHitPoint = worldToShipLocalPoint(hitWorldPoint, shipPosition, shipQuat);

  // Find closest damageable component to localHitPoint
  let closestModule: ShipModuleId = 'hull';
  let bestDistSq = Infinity;
  for (const id of ALL_SHIP_MODULES) {
    const spec = arch.components[id];
    if (!spec || !spec.present) continue;
    const dx = localHitPoint.x - spec.localAnchor.x;
    const dy = localHitPoint.y - spec.localAnchor.y;
    const dz = localHitPoint.z - spec.localAnchor.z;
    const dSq = dx * dx + dy * dy + dz * dz;
    if (dSq < bestDistSq) {
      bestDistSq = dSq;
      closestModule = id;
    }
  }

  // Shields absorb weapon energy first (modulated by shieldGenerator health)
  const shieldGenEff = clamp(0.4 + ((state.modules.shieldGenerator ?? 100) / 100) * 0.6, 0.4, 1.0);
  const shieldDamage = Math.min(currentShield, Math.round(rawDamage * shieldGenEff));
  const hullDamage = Math.min(currentHull, Math.max(0, rawDamage - shieldDamage));

  if (hullDamage <= 0) {
    return {
      nextState: state,
      shieldDamage,
      hullDamage: 0,
      hitComponent: closestModule,
      localHitPoint,
      detachedDebris: [],
    };
  }

  const nextModules: Record<ShipModuleId, number> = { ...state.modules };
  let portEngineHealth = state.portEngineHealth;
  let starboardEngineHealth = state.starboardEngineHealth;
  const nextDetachedParts: Partial<Record<ShipModuleId, boolean>> = { ...state.detachedParts };

  const existingVulnerabilityMult = 1.0 + Math.max(0, (100 - state.structuralIntegrity) / 100) * 0.25;
  applyLocalizedAndPropagatedModuleDamage({
    arch,
    nextModules,
    primaryHits: [
      { id: closestModule, weight: 1.15 },
      { id: 'hull', weight: 0.45 },
    ],
    moduleBaseDmg: hullDamage,
    existingVulnerabilityMult,
  });

  if (closestModule === 'leftWing' || (closestModule === 'mainEngines' && localHitPoint.x < 0)) {
    portEngineHealth = Math.max(0, Math.round(portEngineHealth - hullDamage * 0.75));
  } else if (closestModule === 'rightWing' || (closestModule === 'mainEngines' && localHitPoint.x >= 0)) {
    starboardEngineHealth = Math.max(0, Math.round(starboardEngineHealth - hullDamage * 0.75));
  }

  const detachedDebris: DetachedDebrisSpawn[] = [];
  if ((nextModules[closestModule] ?? 100) <= 25 && hullDamage >= 8) {
    if (
      (closestModule === 'leftWing' ||
        closestModule === 'rightWing' ||
        closestModule === 'stabilizer') &&
      nextModules[closestModule] <= 12
    ) {
      nextDetachedParts[closestModule] = true;
    }
    detachedDebris.push({
      partLabel: arch.components[closestModule].label,
      moduleId: closestModule,
      geometryKind:
        closestModule === 'leftWing' || closestModule === 'rightWing' || closestModule === 'stabilizer'
          ? 'wing-panel'
          : closestModule === 'mainEngines'
          ? 'engine-nacelle'
          : 'armor-plate',
      position: { ...hitWorldPoint },
      velocity: {
        x: shipVelocity.x * 0.85 + (localHitPoint.x >= 0 ? 14 : -14),
        y: shipVelocity.y * 0.85 + 8,
        z: shipVelocity.z * 0.85 + 10,
      },
      angularVelocity: { x: 3.2, y: -2.4, z: 4.1 },
      scale: 0.72,
      massKg: 185,
      dragCoeff: 0.95,
      colorHint: 'hull',
    });
  }

  const nextHullPct = Math.round(((currentHull - hullDamage) / Math.max(1, maxHull)) * 100);
  const structuralIntegrity = computeStructuralIntegrity(nextModules, nextHullPct);
  const { level, disabled, stage } = classifyOverallDamageLevel(nextModules, nextHullPct);
  const moduleStages = computeAllModuleStages(nextModules);

  return {
    nextState: {
      ...state,
      shipId,
      modules: nextModules,
      moduleStages,
      portEngineHealth,
      starboardEngineHealth,
      structuralIntegrity,
      overallLevel: level,
      overallStage: stage,
      disabled,
      detachedParts: nextDetachedParts,
      lastDamagedModule: closestModule,
      lastImpactLocalPoint: localHitPoint,
      cumulativeImpactCount: state.cumulativeImpactCount + 1,
    },
    shieldDamage,
    hullDamage,
    hitComponent: closestModule,
    localHitPoint,
    detachedDebris,
  };
}

/**
 * Applies volcanic lava / thermal radiation or extreme pressure damage to exposed hull,
 * landing gear, fuel manifolds, and engines.
 */
export function applyThermalHazardDamage(
  state: ShipDamageState,
  thermalDmg: number,
  currentHullPct: number
): ShipDamageState {
  if (thermalDmg <= 0.1) return state;
  const nextModules = { ...state.modules };
  nextModules.hull = Math.max(0, nextModules.hull - thermalDmg * 0.7);
  nextModules.landingGear = Math.max(0, nextModules.landingGear - thermalDmg * 0.9);
  nextModules.mainEngines = Math.max(0, nextModules.mainEngines - thermalDmg * 0.45);
  nextModules.fuelSystem = Math.max(0, (nextModules.fuelSystem ?? 100) - thermalDmg * 0.40);
  const structuralIntegrity = computeStructuralIntegrity(nextModules, currentHullPct);
  const { level, disabled, stage } = classifyOverallDamageLevel(nextModules, currentHullPct);
  const moduleStages = computeAllModuleStages(nextModules);
  return {
    ...state,
    modules: nextModules,
    moduleStages,
    structuralIntegrity,
    overallLevel: level,
    overallStage: stage,
    disabled,
    lastDamagedModule: 'hull',
  };
}

/**
 * Connects atmospheric entry convective heating (`StructuralThermalDistribution`) with
 * component-level thermal protection and vulnerability.
 * Intact components withstand normal atmospheric entry, whereas damaged components
 * (Stage 2..4 with cracked/missing thermal plating) or extreme hypersonic entry fluxes
 * suffer localized thermal degradation on windward surfaces.
 */
export function applyAtmosphericEntryThermalDamage(params: {
  state: ShipDamageState;
  structuralHeat: StructuralThermalDistribution;
  dt: number;
  currentHullPct: number;
  shipId?: ShipId;
}): {
  nextState: ShipDamageState;
  thermalHullDamage: number;
  overheatedModules: ShipModuleId[];
} {
  const {
    state,
    structuralHeat,
    dt,
    currentHullPct,
    shipId = state.shipId ?? 'vanguard',
  } = params;

  const arch = SHIP_COMPONENT_PROFILES[shipId] ?? SHIP_COMPONENT_PROFILES.vanguard;
  const nextModules = { ...state.modules };
  const overheatedModules: ShipModuleId[] = [];
  let totalModuleLoss = 0;

  // Map each structural thermal zone to the exposed components on that surface
  const zones: Array<{ id: ShipModuleId; localHeat: number; exposure: number }> = [
    { id: 'sensorsTargeting', localHeat: structuralHeat.noseStagnationHeat, exposure: 1.05 },
    { id: 'cockpit', localHeat: structuralHeat.noseStagnationHeat, exposure: 0.85 },
    {
      id: 'leftWing',
      localHeat:
        structuralHeat.wingLeadingEdgeHeat *
        (1 - Math.max(0, structuralHeat.airflowDirBody?.x ?? 0) * 0.35),
      exposure: 1.0,
    },
    {
      id: 'rightWing',
      localHeat:
        structuralHeat.wingLeadingEdgeHeat *
        (1 + Math.min(0, structuralHeat.airflowDirBody?.x ?? 0) * 0.35),
      exposure: 1.0,
    },
    { id: 'landingGear', localHeat: structuralHeat.ventralBellyHeat, exposure: 0.92 },
    { id: 'hull', localHeat: structuralHeat.ventralBellyHeat, exposure: 0.76 },
    { id: 'weapons', localHeat: structuralHeat.wingLeadingEdgeHeat, exposure: arch.hasRecessedWeapons ? 0.35 : 0.78 },
  ];

  for (const z of zones) {
    const spec = arch.components[z.id];
    const currentHealth = nextModules[z.id] ?? 100;
    // Damaged components have compromised thermal shielding (threshold drops up to 45% when severely damaged)
    const healthIntegrity = clamp(currentHealth / 100, 0.25, 1.0);
    const effectiveThreshold = spec.thermalThreshold * (0.52 + 0.48 * healthIntegrity);
    if (z.localHeat > effectiveThreshold) {
      const excessHeat = z.localHeat - effectiveThreshold;
      const vulnerability = 1.0 + (1.0 - healthIntegrity) * 1.4;
      const dmg = excessHeat * z.exposure * vulnerability * 16.5 * dt;
      if (dmg > 0.02) {
        nextModules[z.id] = Math.max(0, currentHealth - dmg);
        totalModuleLoss += dmg;
        overheatedModules.push(z.id);
      }
    }
  }

  if (overheatedModules.length === 0) {
    return { nextState: state, thermalHullDamage: 0, overheatedModules: [] };
  }

  const thermalHullDamage = Number((totalModuleLoss * 0.24).toFixed(2));
  const structuralIntegrity = computeStructuralIntegrity(nextModules, currentHullPct);
  const { level, disabled, stage } = classifyOverallDamageLevel(nextModules, currentHullPct);
  const moduleStages = computeAllModuleStages(nextModules);

  return {
    nextState: {
      ...state,
      modules: nextModules,
      moduleStages,
      structuralIntegrity,
      overallLevel: level,
      overallStage: stage,
      disabled,
      lastDamagedModule: overheatedModules[0] ?? state.lastDamagedModule,
    },
    thermalHullDamage,
    overheatedModules,
  };
}

/**
 * Generates a dynamic, location-dependent multi-piece spacecraft breakup sequence
 * when a spacecraft or combat drone is destroyed.
 * Separates structural sections (nose/cockpit, port wing, starboard wing, engine nacelles,
 * dorsal stabilizer, fuselage core) with conserved linear momentum and realistic spin.
 */
export function generateSpacecraftBreakupDebris(params: {
  shipId: ShipId;
  shipPosition: Vec3Like;
  shipVelocity: Vec3Like;
  shipQuat: QuatLike;
  impactZone?: ImpactZone;
  damageState?: ShipDamageState;
  seed?: number;
}): DetachedDebrisSpawn[] {
  const {
    shipId,
    shipPosition,
    shipVelocity,
    shipQuat,
    impactZone = 'nose',
    seed = 101,
  } = params;

  const arch = SHIP_COMPONENT_PROFILES[shipId] ?? SHIP_COMPONENT_PROFILES.vanguard;
  const sections: Array<{
    id: ShipModuleId;
    label: string;
    kind: DebrisGeometryKind;
    scale: number;
    massKg: number;
    dragCoeff: number;
    color: 'hull' | 'accent' | 'dark';
  }> = [
    {
      id: 'cockpit',
      label: 'Forward Command Section',
      kind: 'cockpit-frame',
      scale: 1.35,
      massKg: 680,
      dragCoeff: 0.72,
      color: 'hull',
    },
    {
      id: 'leftWing',
      label: arch.components.leftWing.label,
      kind: 'wing-panel',
      scale: 1.48,
      massKg: 520,
      dragCoeff: 1.18,
      color: 'hull',
    },
    {
      id: 'rightWing',
      label: arch.components.rightWing.label,
      kind: 'wing-panel',
      scale: 1.48,
      massKg: 520,
      dragCoeff: 1.18,
      color: 'hull',
    },
    {
      id: 'mainEngines',
      label: 'Port Engine Nacelle',
      kind: 'engine-nacelle',
      scale: 1.25,
      massKg: 610,
      dragCoeff: 0.64,
      color: 'dark',
    },
    {
      id: 'secondaryEngines',
      label: 'Starboard Engine Nacelle',
      kind: 'engine-nacelle',
      scale: 1.25,
      massKg: 610,
      dragCoeff: 0.64,
      color: 'accent',
    },
    {
      id: 'stabilizer',
      label: arch.components.stabilizer.label,
      kind: 'structural-strut',
      scale: 1.05,
      massKg: 290,
      dragCoeff: 1.02,
      color: 'dark',
    },
    {
      id: 'hull',
      label: 'Ventral Armor Bulkhead',
      kind: 'armor-plate',
      scale: 1.32,
      massKg: 480,
      dragCoeff: 0.94,
      color: 'hull',
    },
  ];

  // Impact-zone bias pushes separated sections away from the primary breach epicenter
  const breachEpicenter: Vec3Like =
    impactZone === 'nose'
      ? { x: 0, y: 0, z: -2.5 }
      : impactZone === 'aft'
      ? { x: 0, y: 0, z: 2.5 }
      : impactZone === 'port'
      ? { x: -2.2, y: 0, z: 0 }
      : impactZone === 'starboard'
      ? { x: 2.2, y: 0, z: 0 }
      : { x: 0, y: -1.0, z: 0 };

  const spawns: DetachedDebrisSpawn[] = [];
  let sumPx = 0;
  let sumPy = 0;
  let sumPz = 0;
  let totalMass = 0;

  for (let i = 0; i < sections.length; i++) {
    const sec = sections[i];
    const baseAnchor = arch.components[sec.id]?.localAnchor ?? { x: 0, y: 0, z: 0 };
    const localPos: Vec3Like = {
      x:
        sec.id === 'mainEngines'
          ? -0.95
          : sec.id === 'secondaryEngines'
          ? 0.95
          : baseAnchor.x,
      y: baseAnchor.y,
      z: baseAnchor.z,
    };

    const rx = localPos.x - breachEpicenter.x;
    const ry = localPos.y - breachEpicenter.y + (i % 2 === 0 ? 0.45 : -0.35);
    const rz = localPos.z - breachEpicenter.z;
    const rLen = Math.hypot(rx, ry, rz) || 1;
    const hash = Math.sin(seed * 17.3 + i * 43.7) * 0.5 + 0.5;
    const sepSpeed = (18 + hash * 22) * (550 / sec.massKg);

    const localSepVel = {
      x: (rx / rLen) * sepSpeed,
      y: (ry / rLen) * sepSpeed,
      z: (rz / rLen) * sepSpeed,
    };
    const worldOffset = rotateVecByQuat(localPos, shipQuat);
    const worldSepVel = rotateVecByQuat(localSepVel, shipQuat);

    sumPx += worldSepVel.x * sec.massKg;
    sumPy += worldSepVel.y * sec.massKg;
    sumPz += worldSepVel.z * sec.massKg;
    totalMass += sec.massKg;

    spawns.push({
      partLabel: sec.label,
      moduleId: sec.id,
      geometryKind: sec.kind,
      position: {
        x: shipPosition.x + worldOffset.x,
        y: shipPosition.y + worldOffset.y,
        z: shipPosition.z + worldOffset.z,
      },
      velocity: {
        x: shipVelocity.x + worldSepVel.x,
        y: shipVelocity.y + worldSepVel.y,
        z: shipVelocity.z + worldSepVel.z,
      },
      angularVelocity: {
        x: (i % 2 === 0 ? 1 : -1) * (1.8 + hash * 3.4),
        y: (i % 3 === 0 ? -1 : 1) * (1.5 + (1 - hash) * 2.8),
        z: (i % 2 === 0 ? -1 : 1) * (2.2 + hash * 3.6),
      },
      scale: sec.scale,
      massKg: sec.massKg,
      dragCoeff: sec.dragCoeff,
      colorHint: sec.color,
    });
  }

  // Exact center-of-mass linear momentum conservation: subtract residual separation impulse
  if (totalMass > 0) {
    const corrVx = sumPx / totalMass;
    const corrVy = sumPy / totalMass;
    const corrVz = sumPz / totalMass;
    for (const sp of spawns) {
      sp.velocity.x -= corrVx;
      sp.velocity.y -= corrVy;
      sp.velocity.z -= corrVz;
    }
  }

  return spawns;
}

/**
 * Field Emergency Nanite Repair: restores critically damaged modules to limp-home operational
 * status (~62% minimum) without forcing a respawn or losing progress.
 */
export function applyFieldEmergencyRepair(
  state: ShipDamageState
): { nextState: ShipDamageState; restoredHullFraction: number } {
  const nextModules: Record<ShipModuleId, number> = { ...state.modules };
  for (const id of ALL_SHIP_MODULES) {
    nextModules[id] = Math.max(nextModules[id] ?? 100, 62);
  }
  const portEngineHealth = Math.max(state.portEngineHealth, 62);
  const starboardEngineHealth = Math.max(state.starboardEngineHealth, 62);
  const structuralIntegrity = computeStructuralIntegrity(nextModules, 62);
  const { level, disabled, stage } = classifyOverallDamageLevel(nextModules, 62);
  const moduleStages = computeAllModuleStages(nextModules);

  return {
    nextState: {
      ...state,
      modules: nextModules,
      moduleStages,
      portEngineHealth,
      starboardEngineHealth,
      structuralIntegrity,
      overallLevel: level,
      overallStage: stage,
      disabled,
      destroyed: false,
      detachedParts: {},
      fieldRepairCooldownSec: 12.0,
      stationRepairActive: state.stationRepairActive,
      lastDamagedModule: null,
    },
    restoredHullFraction: 0.62,
  };
}

/**
 * Targeted Component-Level Repair: repairs a specific spacecraft subsystem (or the most critically
 * damaged component) by a specified amount, reconnecting disabled systems and restoring its visual condition.
 */
export function repairSpecificShipModule(
  state: ShipDamageState,
  moduleId: ShipModuleId,
  repairAmount = 45,
  currentHullPct = 100
): ShipDamageState {
  const nextModules: Record<ShipModuleId, number> = { ...state.modules };
  nextModules[moduleId] = clamp((nextModules[moduleId] ?? 100) + repairAmount, 0, 100);

  let portEngineHealth = state.portEngineHealth;
  let starboardEngineHealth = state.starboardEngineHealth;
  if (moduleId === 'mainEngines' || moduleId === 'secondaryEngines') {
    portEngineHealth = clamp(portEngineHealth + repairAmount, 0, 100);
    starboardEngineHealth = clamp(starboardEngineHealth + repairAmount, 0, 100);
  } else if (moduleId === 'leftWing') {
    portEngineHealth = clamp(portEngineHealth + repairAmount * 0.5, 0, 100);
  } else if (moduleId === 'rightWing') {
    starboardEngineHealth = clamp(starboardEngineHealth + repairAmount * 0.5, 0, 100);
  }

  const nextDetachedParts = { ...state.detachedParts };
  if (nextModules[moduleId] >= 35) {
    delete nextDetachedParts[moduleId];
  }

  const structuralIntegrity = computeStructuralIntegrity(nextModules, currentHullPct);
  const { level, disabled, stage } = classifyOverallDamageLevel(nextModules, currentHullPct);
  const moduleStages = computeAllModuleStages(nextModules);

  return {
    ...state,
    modules: nextModules,
    moduleStages,
    portEngineHealth,
    starboardEngineHealth,
    structuralIntegrity,
    overallLevel: level,
    overallStage: stage,
    disabled,
    destroyed: false,
    detachedParts: nextDetachedParts,
  };
}

/**
 * Automated Orbital Station Repair Field: progressively restores all damaged modules to 100%
 * while within a space station's docking / repair perimeter.
 */
export function applyStationRepairTick(
  state: ShipDamageState,
  dt: number,
  currentHullPct: number
): { nextState: ShipDamageState; repairedAny: boolean } {
  const rate = 26 * dt;
  const nextModules: Record<ShipModuleId, number> = { ...state.modules };
  let repairedAny = false;
  for (const id of ALL_SHIP_MODULES) {
    if ((nextModules[id] ?? 100) < 100) {
      nextModules[id] = Math.min(100, (nextModules[id] ?? 100) + rate);
      repairedAny = true;
    }
  }
  const portEngineHealth = Math.min(100, state.portEngineHealth + rate);
  const starboardEngineHealth = Math.min(100, state.starboardEngineHealth + rate);
  const effectiveHull = Math.max(currentHullPct, nextModules.hull);
  const structuralIntegrity = computeStructuralIntegrity(nextModules, effectiveHull);
  const { level, disabled, stage } = classifyOverallDamageLevel(nextModules, effectiveHull);
  const moduleStages = computeAllModuleStages(nextModules);

  return {
    nextState: {
      ...state,
      modules: nextModules,
      moduleStages,
      portEngineHealth,
      starboardEngineHealth,
      structuralIntegrity,
      overallLevel: level,
      overallStage: stage,
      disabled,
      destroyed: false,
      detachedParts: repairedAny && structuralIntegrity > 55 ? {} : state.detachedParts,
      fieldRepairCooldownSec: Math.max(0, state.fieldRepairCooldownSec - dt * 2),
      stationRepairActive: repairedAny,
      lastDamagedModule: repairedAny ? null : state.lastDamagedModule,
    },
    repairedAny,
  };
}

export function buildShipDamageHudSnapshot(state: ShipDamageState): ShipDamageHudSnapshot {
  const mods = computeDamageFlightModifiers(state);
  const roundedModules = {} as Record<ShipModuleId, number>;
  const moduleStages = {} as Record<ShipModuleId, DamageStage>;
  for (const id of ALL_SHIP_MODULES) {
    const val = Math.round(state.modules[id] ?? 100);
    roundedModules[id] = val;
    moduleStages[id] = computeDamageStage(val);
  }

  const criticalAlerts: string[] = [];
  if (state.disabled) criticalAlerts.push('PROPULSION / CORE OFFLINE');
  if (roundedModules.mainEngines <= 35) criticalAlerts.push('ENGINE THRUST DEGRADED');
  if (Math.abs(state.portEngineHealth - state.starboardEngineHealth) >= 22) {
    criticalAlerts.push('ASYMMETRIC THRUST IMBALANCE');
  }
  if (roundedModules.leftWing <= 35 || roundedModules.rightWing <= 35) {
    criticalAlerts.push('WING AIRFRAME DEFORMATION');
  }
  if (roundedModules.electricalPower <= 40) criticalAlerts.push('POWER BUS BROWNOUT');
  if (roundedModules.shieldGenerator <= 40) criticalAlerts.push('SHIELD EMITTER DAMAGED');
  if (mods.fuelLeakRate > 0) criticalAlerts.push('PLASMA FUEL LEAK');
  if (roundedModules.sensorsTargeting <= 40) criticalAlerts.push('TARGET SENSORS DEGRADED');
  if (roundedModules.landingGear <= 30) criticalAlerts.push('LANDING GEAR COMPROMISED');

  return {
    overallLevel: state.overallLevel,
    overallStage: state.overallStage ?? computeDamageStage(state.structuralIntegrity ?? 100),
    disabled: state.disabled,
    structuralIntegrityPct: Math.round(state.structuralIntegrity ?? 100),
    canFieldRepair: state.fieldRepairCooldownSec <= 0.05 && state.overallLevel !== 'NOMINAL',
    fieldRepairCooldownSec: Math.ceil(state.fieldRepairCooldownSec),
    stationRepairActive: state.stationRepairActive,
    mainThrustPct: Math.round(mods.mainThrustMult * 100),
    rcsAuthorityPct: Math.round(mods.rcsAuthorityMult * 100),
    powerOutputPct: Math.round(mods.powerOutputMult * 100),
    shieldCapacityPct: Math.round(mods.shieldCapacityMult * 100),
    sensorReliabilityPct: Math.round(mods.sensorReliabilityMult * 100),
    weaponEfficiencyPct: Math.round(mods.weaponFireRateMult * 100),
    portEnginePct: Math.round(state.portEngineHealth),
    starboardEnginePct: Math.round(state.starboardEngineHealth),
    fuelLeakActive: mods.fuelLeakRate > 0,
    criticalAlerts,
    modules: roundedModules,
    moduleStages,
    lastDamagedModule: state.lastDamagedModule,
  };
}
