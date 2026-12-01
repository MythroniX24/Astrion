import type {
  ShipDamageHudSnapshot,
  ShipDamageLevel,
  ShipModuleId,
} from '../types/game';
import { rotateVecByQuat, type QuatLike, type Vec3Like } from './flightPhysics';

export type ImpactZone =
  | 'nose'
  | 'belly'
  | 'dorsal'
  | 'aft'
  | 'port'
  | 'starboard';

export interface DetachedDebrisSpawn {
  partLabel: string;
  position: Vec3Like;
  velocity: Vec3Like;
  angularVelocity: Vec3Like;
  scale: number;
  colorHint: 'hull' | 'accent' | 'dark';
}

export interface ShipDamageState {
  modules: Record<ShipModuleId, number>; // 0..100 health
  portEngineHealth: number; // 0..100 for asymmetric thrust torque
  starboardEngineHealth: number; // 0..100 for asymmetric thrust torque
  overallLevel: ShipDamageLevel;
  disabled: boolean;
  fieldRepairCooldownSec: number;
  stationRepairActive: boolean;
  lastDamagedModule: ShipModuleId | null;
}

export interface DamageFlightModifiers {
  mainThrustMult: number; // 0..1 (0 when engines failed -> ship coasts with real inertia!)
  rcsAuthorityMult: number; // 0.15..1
  steeringAuthorityMult: number; // 0.2..1
  stabilizerAvailable: boolean;
  asymmetricYawTorque: number; // rad/s^2 unintended yaw pull from uneven engine damage
  asymmetricRollTorque: number; // rad/s^2 unintended roll pull from uneven wing/stabilizer damage
  disabled: boolean;
}

export interface CollisionDamageResult {
  nextState: ShipDamageState;
  impactZone: ImpactZone;
  glancingAngleDeg: number;
  isGlancing: boolean;
  hullDamage: number;
  shieldDamage: number;
  damagedModules: ShipModuleId[];
  detachedDebris: DetachedDebrisSpawn[];
  severityLabel: string;
}

const ALL_MODULES: ShipModuleId[] = [
  'hull',
  'cockpit',
  'mainEngines',
  'secondaryEngines',
  'rcsThrusters',
  'stabilizer',
  'flightControl',
  'landingGear',
];

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

export function createInitialShipDamageState(): ShipDamageState {
  return {
    modules: {
      hull: 100,
      cockpit: 100,
      mainEngines: 100,
      secondaryEngines: 100,
      rcsThrusters: 100,
      stabilizer: 100,
      flightControl: 100,
      landingGear: 100,
    },
    portEngineHealth: 100,
    starboardEngineHealth: 100,
    overallLevel: 'NOMINAL',
    disabled: false,
    fieldRepairCooldownSec: 0,
    stationRepairActive: false,
    lastDamagedModule: null,
  };
}

export function classifyOverallDamageLevel(
  modules: Record<ShipModuleId, number>,
  hullPct: number
): { level: ShipDamageLevel; disabled: boolean } {
  const enginesDead = modules.mainEngines <= 2 && modules.secondaryEngines <= 2;
  const hullDead = hullPct <= 0 || modules.hull <= 0;
  if (hullDead || enginesDead) {
    return { level: 'DISABLED', disabled: true };
  }
  const minMod = Math.min(
    hullPct,
    modules.hull,
    modules.mainEngines,
    modules.rcsThrusters,
    modules.flightControl,
    modules.stabilizer
  );
  const avg =
    (hullPct +
      modules.hull +
      modules.mainEngines +
      modules.secondaryEngines +
      modules.rcsThrusters +
      modules.stabilizer +
      modules.flightControl) /
    7;

  if (minMod <= 18 || avg < 32) return { level: 'CRITICAL', disabled: false };
  if (minMod <= 42 || avg < 55) return { level: 'SEVERE', disabled: false };
  if (minMod <= 68 || avg < 76) return { level: 'MODERATE', disabled: false };
  if (minMod < 95 || avg < 95) return { level: 'MINOR', disabled: false };
  return { level: 'NOMINAL', disabled: false };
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
 * Computes real-time flight control authority & asymmetric torque modifiers from
 * the spacecraft's modular damage state.
 */
export function computeDamageFlightModifiers(
  state: ShipDamageState
): DamageFlightModifiers {
  const m = state.modules;
  // Combine main engines (72% share) and secondary engines (28% share)
  const mainRatio = clamp(m.mainEngines / 100, 0, 1);
  const secRatio = clamp(m.secondaryEngines / 100, 0, 1);
  const rawThrustMult = mainRatio * 0.72 + secRatio * 0.28;
  const mainThrustMult = state.disabled || (m.mainEngines <= 2 && m.secondaryEngines <= 2)
    ? 0
    : clamp(rawThrustMult, 0.08, 1.0);

  const rcsAuthorityMult = state.disabled
    ? 0.08
    : clamp(0.18 + (m.rcsThrusters / 100) * 0.82, 0.18, 1.0);

  const steeringAuthorityMult = state.disabled
    ? 0.1
    : clamp(0.24 + (m.flightControl / 100) * 0.76, 0.24, 1.0);

  const stabilizerAvailable = !state.disabled && m.stabilizer > 24;

  // Asymmetric engine damage generates realistic yaw/roll pull proportional to thrust imbalance
  const engineDiff = (state.portEngineHealth - state.starboardEngineHealth) / 100; // -1..1
  const asymmetricYawTorque = Math.abs(engineDiff) > 0.12 ? engineDiff * 0.42 : 0;
  const stabLoss = Math.max(0, 1 - m.stabilizer / 100);
  const asymmetricRollTorque = stabLoss > 0.35 ? (engineDiff >= 0 ? 1 : -1) * stabLoss * 0.22 : 0;

  return {
    mainThrustMult,
    rcsAuthorityMult,
    steeringAuthorityMult,
    stabilizerAvailable,
    asymmetricYawTorque,
    asymmetricRollTorque,
    disabled: state.disabled,
  };
}

/**
 * Applies physical collision damage to shields, hull, and specific spacecraft modules
 * based on impact speed, impact angle (glancing vs direct), surface material, and impact zone.
 * Produces physical detached hull debris inheriting the ship's velocity & spin.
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
}): CollisionDamageResult {
  const {
    state,
    normalSpeed,
    tangentialSpeed,
    surfaceKind,
    impactPoint,
    surfaceNormal,
    shipVelocity,
    shipQuat,
    currentShield,
    currentHull,
    maxHull,
  } = params;

  const totalSpeed = Math.hypot(normalSpeed, tangentialSpeed);
  const glancingAngleRad = Math.asin(clamp(normalSpeed / Math.max(0.01, totalSpeed), 0, 1));
  const glancingAngleDeg = Number(((glancingAngleRad * 180) / Math.PI).toFixed(1));
  const isGlancing = glancingAngleDeg < 28 && tangentialSpeed > normalSpeed * 1.4;

  const impactZone = classifyImpactZone(surfaceNormal, shipQuat);

  // Soft landing / gentle belly touchdown with healthy landing gear causes ZERO damage
  const landingTolerance =
    impactZone === 'belly' && state.modules.landingGear > 25 ? 16.5 : 11.5;

  if (normalSpeed < landingTolerance && surfaceKind !== 'lava') {
    return {
      nextState: state,
      impactZone,
      glancingAngleDeg,
      isGlancing,
      hullDamage: 0,
      shieldDamage: 0,
      damagedModules: [],
      detachedDebris: [],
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

  // Glancing collisions dissipate energy along the tangent rather than crushing straight inward
  const angleFactor = isGlancing ? 0.54 : 0.72 + 0.35 * Math.sin(glancingAngleRad);
  const excessNormal = Math.max(0, normalSpeed - landingTolerance * 0.85);
  const scrapeContribution = isGlancing ? tangentialSpeed * 0.08 : tangentialSpeed * 0.025;

  const rawKineticDamage = Math.round(
    (excessNormal * 0.88 + excessNormal * excessNormal * 0.022 + scrapeContribution) *
      hardness *
      angleFactor
  );

  // Shields absorb kinetic energy first, though extreme shocks bleed structural shock to modules
  const shieldDamage = Math.min(currentShield, rawKineticDamage);
  const postShieldDmg = Math.max(0, rawKineticDamage - shieldDamage);
  const shockBleed = rawKineticDamage > 42 ? Math.round((rawKineticDamage - 42) * 0.18) : 0;
  const hullDamage = Math.min(currentHull, postShieldDmg);
  const moduleBaseDmg = postShieldDmg + shockBleed;

  const nextModules: Record<ShipModuleId, number> = { ...state.modules };
  let portEngineHealth = state.portEngineHealth;
  let starboardEngineHealth = state.starboardEngineHealth;
  const damagedModules: ShipModuleId[] = [];
  const detachedDebris: DetachedDebrisSpawn[] = [];

  const hitModule = (id: ShipModuleId, amount: number) => {
    if (amount <= 0.5) return;
    const prev = nextModules[id];
    nextModules[id] = Math.max(0, Math.round(prev - amount));
    if (nextModules[id] < prev) {
      damagedModules.push(id);
    }
  };

  if (moduleBaseDmg > 0) {
    hitModule('hull', moduleBaseDmg * 0.78);

    switch (impactZone) {
      case 'nose':
        hitModule('cockpit', moduleBaseDmg * 0.82);
        hitModule('flightControl', moduleBaseDmg * 0.55);
        hitModule('rcsThrusters', moduleBaseDmg * 0.36);
        break;
      case 'belly':
        hitModule('landingGear', moduleBaseDmg * 0.95);
        hitModule('stabilizer', moduleBaseDmg * 0.42);
        hitModule('secondaryEngines', moduleBaseDmg * 0.25);
        break;
      case 'dorsal':
        hitModule('cockpit', moduleBaseDmg * 0.45);
        hitModule('stabilizer', moduleBaseDmg * 0.72);
        hitModule('flightControl', moduleBaseDmg * 0.48);
        break;
      case 'aft':
        hitModule('mainEngines', moduleBaseDmg * 0.96);
        hitModule('secondaryEngines', moduleBaseDmg * 0.74);
        portEngineHealth = Math.max(0, Math.round(portEngineHealth - moduleBaseDmg * 0.85));
        starboardEngineHealth = Math.max(0, Math.round(starboardEngineHealth - moduleBaseDmg * 0.65));
        break;
      case 'port':
        hitModule('rcsThrusters', moduleBaseDmg * 0.84);
        hitModule('stabilizer', moduleBaseDmg * 0.66);
        hitModule('mainEngines', moduleBaseDmg * 0.48);
        hitModule('flightControl', moduleBaseDmg * 0.42);
        portEngineHealth = Math.max(0, Math.round(portEngineHealth - moduleBaseDmg * 0.92));
        break;
      case 'starboard':
        hitModule('rcsThrusters', moduleBaseDmg * 0.84);
        hitModule('stabilizer', moduleBaseDmg * 0.66);
        hitModule('mainEngines', moduleBaseDmg * 0.48);
        hitModule('flightControl', moduleBaseDmg * 0.42);
        starboardEngineHealth = Math.max(0, Math.round(starboardEngineHealth - moduleBaseDmg * 0.92));
        break;
    }

    // Spawn physical detached hull/wing/cowling debris on moderate-to-severe impacts!
    if (moduleBaseDmg >= 16) {
      const pieceCount = moduleBaseDmg >= 55 ? 4 : moduleBaseDmg >= 30 ? 3 : 2;
      const partLabels =
        impactZone === 'port' || impactZone === 'starboard'
          ? ['Wing Panel', 'RCS Cowling', 'Armor Strut', 'Stabilizer Fin']
          : impactZone === 'aft'
          ? ['Nozzle Shroud', 'Engine Baffle', 'Hull Plate', 'Coolant Fin']
          : ['Hull Plating', 'Nose Fairing', 'Belly Skids', 'Armor Panel'];

      for (let i = 0; i < pieceCount; i++) {
        const angle = (i / pieceCount) * Math.PI * 2 + 0.6;
        const ejectSpeed = 12 + (i % 3) * 8 + Math.min(28, normalSpeed * 0.25);
        // Detached pieces inherit spacecraft velocity + outward surface bounce impulse
        const dvx = surfaceNormal.x * ejectSpeed + Math.cos(angle) * 14;
        const dvy = surfaceNormal.y * ejectSpeed + Math.sin(angle) * 11;
        const dvz = surfaceNormal.z * ejectSpeed + Math.cos(angle * 1.7) * 14;
        detachedDebris.push({
          partLabel: partLabels[i % partLabels.length],
          position: {
            x: impactPoint.x + surfaceNormal.x * 1.2,
            y: impactPoint.y + surfaceNormal.y * 1.2,
            z: impactPoint.z + surfaceNormal.z * 1.2,
          },
          velocity: {
            x: shipVelocity.x * 0.82 + dvx,
            y: shipVelocity.y * 0.82 + dvy,
            z: shipVelocity.z * 0.82 + dvz,
          },
          angularVelocity: {
            x: (i % 2 === 0 ? 1 : -1) * (2.4 + i * 1.1),
            y: (i % 3 === 0 ? 1 : -1) * (1.8 + i * 0.9),
            z: (i % 2 === 0 ? -1 : 1) * (3.1 + i * 0.8),
          },
          scale: 0.75 + (i % 3) * 0.35,
          colorHint: i === 0 ? 'hull' : i === 1 ? 'accent' : 'dark',
        });
      }
    }
  }

  const nextHullPct = Math.round(((currentHull - hullDamage) / Math.max(1, maxHull)) * 100);
  const { level, disabled } = classifyOverallDamageLevel(nextModules, nextHullPct);

  const severityLabel = disabled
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
      modules: nextModules,
      portEngineHealth,
      starboardEngineHealth,
      overallLevel: level,
      disabled,
      fieldRepairCooldownSec: state.fieldRepairCooldownSec,
      stationRepairActive: false,
      lastDamagedModule: damagedModules[0] ?? state.lastDamagedModule,
    },
    impactZone,
    glancingAngleDeg,
    isGlancing,
    hullDamage,
    shieldDamage,
    damagedModules,
    detachedDebris,
    severityLabel,
  };
}

/**
 * Applies volcanic lava / thermal radiation damage to exposed hull, landing gear, and engines.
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
  const { level, disabled } = classifyOverallDamageLevel(nextModules, currentHullPct);
  return {
    ...state,
    modules: nextModules,
    overallLevel: level,
    disabled,
    lastDamagedModule: 'hull',
  };
}

/**
 * Field Emergency Nanite Repair: restores critically damaged modules to limp-home operational
 * status (~58% minimum) without forcing a respawn or losing progress.
 */
export function applyFieldEmergencyRepair(
  state: ShipDamageState
): { nextState: ShipDamageState; restoredHullFraction: number } {
  const nextModules: Record<ShipModuleId, number> = { ...state.modules };
  for (const id of ALL_MODULES) {
    nextModules[id] = Math.max(nextModules[id], 62);
  }
  const portEngineHealth = Math.max(state.portEngineHealth, 62);
  const starboardEngineHealth = Math.max(state.starboardEngineHealth, 62);
  const { level, disabled } = classifyOverallDamageLevel(nextModules, 62);

  return {
    nextState: {
      modules: nextModules,
      portEngineHealth,
      starboardEngineHealth,
      overallLevel: level,
      disabled,
      fieldRepairCooldownSec: 12.0,
      stationRepairActive: state.stationRepairActive,
      lastDamagedModule: null,
    },
    restoredHullFraction: 0.62,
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
  for (const id of ALL_MODULES) {
    if (nextModules[id] < 100) {
      nextModules[id] = Math.min(100, nextModules[id] + rate);
      repairedAny = true;
    }
  }
  const portEngineHealth = Math.min(100, state.portEngineHealth + rate);
  const starboardEngineHealth = Math.min(100, state.starboardEngineHealth + rate);
  const { level, disabled } = classifyOverallDamageLevel(nextModules, Math.max(currentHullPct, nextModules.hull));

  return {
    nextState: {
      modules: nextModules,
      portEngineHealth,
      starboardEngineHealth,
      overallLevel: level,
      disabled,
      fieldRepairCooldownSec: Math.max(0, state.fieldRepairCooldownSec - dt * 2),
      stationRepairActive: repairedAny,
      lastDamagedModule: repairedAny ? null : state.lastDamagedModule,
    },
    repairedAny,
  };
}

export function buildShipDamageHudSnapshot(state: ShipDamageState): ShipDamageHudSnapshot {
  const mods = computeDamageFlightModifiers(state);
  return {
    overallLevel: state.overallLevel,
    disabled: state.disabled,
    canFieldRepair: state.fieldRepairCooldownSec <= 0.05 && state.overallLevel !== 'NOMINAL',
    fieldRepairCooldownSec: Math.ceil(state.fieldRepairCooldownSec),
    stationRepairActive: state.stationRepairActive,
    mainThrustPct: Math.round(mods.mainThrustMult * 100),
    rcsAuthorityPct: Math.round(mods.rcsAuthorityMult * 100),
    modules: {
      hull: Math.round(state.modules.hull),
      cockpit: Math.round(state.modules.cockpit),
      mainEngines: Math.round(state.modules.mainEngines),
      secondaryEngines: Math.round(state.modules.secondaryEngines),
      rcsThrusters: Math.round(state.modules.rcsThrusters),
      stabilizer: Math.round(state.modules.stabilizer),
      flightControl: Math.round(state.modules.flightControl),
      landingGear: Math.round(state.modules.landingGear),
    },
    lastDamagedModule: state.lastDamagedModule,
  };
}
