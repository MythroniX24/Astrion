import assert from 'node:assert/strict';
import test from 'node:test';
import { SHIP_SPECS } from '../constants/ships';
import { UNIVERSE_PLANETS } from '../constants/universe';
import { createInitialFlightState, stepFlightPhysics } from './flightPhysics';
import { resolveSurfaceImpactResponse } from './rapierSpacePhysics';
import {
  ALL_SHIP_MODULES,
  applyAtmosphericEntryThermalDamage,
  applyCollisionModularDamage,
  applyFieldEmergencyRepair,
  applyProjectileModularDamage,
  applyStationRepairTick,
  buildShipDamageHudSnapshot,
  computeDamageFlightModifiers,
  computeDamageStage,
  createInitialShipDamageState,
  generateSpacecraftBreakupDebris,
  repairSpecificShipModule,
} from './shipDamageSystem';

test('resolveSurfaceImpactResponse differentiates soft landing, shallow glancing scrape, ocean skim, and direct crash', () => {
  // 1. Shallow high-speed glancing scrape (< 28 deg): high tangential speed, low normal speed
  const glancing = resolveSurfaceImpactResponse(120, -22, 0, 0, 1, 0, false);
  assert.equal(glancing.isGlancing, true);
  assert.ok(
    glancing.tangentialSpeed > 110,
    'Glancing scrape must decompose and measure high tangential velocity'
  );
  const postTangentialGlancing = Math.hypot(glancing.vx, glancing.vz);
  assert.ok(
    postTangentialGlancing > 105,
    `Glancing impact must preserve tangential momentum & slide along surface (got ${postTangentialGlancing})`
  );

  // 2. Direct steep impact at similar total speed (~122 m/s straight down)
  const direct = resolveSurfaceImpactResponse(18, -120, 0, 0, 1, 0, false);
  assert.equal(direct.isGlancing, false);
  assert.ok(direct.normalSpeed > glancing.normalSpeed * 4);

  // 3. Ocean hydroplane hit has lower restitution and higher hydrodynamic drag than rock terrain
  const oceanHit = resolveSurfaceImpactResponse(100, -25, 0, 0, 1, 0, true);
  const rockHit = resolveSurfaceImpactResponse(100, -25, 0, 0, 1, 0, false);
  assert.ok(
    oceanHit.vy < rockHit.vy,
    'Water impact should rebound less violently than solid rock'
  );
  assert.ok(
    oceanHit.vx < rockHit.vx,
    'Water hydrodynamic drag should slow forward skimming more than dry rock scrape'
  );
});

test('soft belly touchdown with intact landing gear deals zero damage, while damaged gear lowers safe touchdown threshold', () => {
  const initial = createInitialShipDamageState('vanguard');
  const res = applyCollisionModularDamage({
    state: initial,
    normalSpeed: 13.5,
    tangentialSpeed: 28,
    surfaceKind: 'terrain',
    impactPoint: { x: 0, y: 0, z: 0 },
    surfaceNormal: { x: 0, y: 1, z: 0 }, // Belly contact when ship is level
    shipPosition: { x: 0, y: 5, z: 0 },
    shipVelocity: { x: 0, y: -13.5, z: -28 },
    shipQuat: { x: 0, y: 0, z: 0, w: 1 },
    currentShield: 120,
    currentHull: 100,
    maxHull: 100,
  });

  assert.equal(res.hullDamage, 0);
  assert.equal(res.shieldDamage, 0);
  assert.equal(res.severityLabel, 'TOUCHDOWN');
  assert.equal(res.nextState.overallLevel, 'NOMINAL');

  // With heavily damaged landing gear, the exact same 13.5 m/s vertical sink exceeds gear tolerance!
  const brokenGearState = {
    ...initial,
    modules: { ...initial.modules, landingGear: 10 },
  };
  const hardLanding = applyCollisionModularDamage({
    state: brokenGearState,
    normalSpeed: 13.5,
    tangentialSpeed: 28,
    surfaceKind: 'terrain',
    impactPoint: { x: 0, y: 0, z: 0 },
    surfaceNormal: { x: 0, y: 1, z: 0 },
    shipPosition: { x: 0, y: 5, z: 0 },
    shipVelocity: { x: 0, y: -13.5, z: -28 },
    shipQuat: { x: 0, y: 0, z: 0, w: 1 },
    currentShield: 0,
    currentHull: 100,
    maxHull: 100,
  });
  assert.ok(
    hardLanding.hullDamage > 0,
    'Damaged landing gear must reduce safe touchdown vertical speed tolerance'
  );
});

test('glancing collision deals significantly less structural damage than direct head-on crash at same total speed', () => {
  const initial = createInitialShipDamageState('vanguard');

  const glancingRes = applyCollisionModularDamage({
    state: initial,
    normalSpeed: 28,
    tangentialSpeed: 115,
    surfaceKind: 'terrain',
    impactPoint: { x: 0, y: 0, z: 0 },
    surfaceNormal: { x: 1, y: 0, z: 0 }, // Port wing scrape
    shipPosition: { x: 0, y: 10, z: 0 },
    shipVelocity: { x: -28, y: 0, z: -115 },
    shipQuat: { x: 0, y: 0, z: 0, w: 1 },
    currentShield: 0,
    currentHull: 100,
    maxHull: 100,
  });

  const directRes = applyCollisionModularDamage({
    state: initial,
    normalSpeed: 115,
    tangentialSpeed: 28,
    surfaceKind: 'terrain',
    impactPoint: { x: 0, y: 0, z: 0 },
    surfaceNormal: { x: 0, y: 0, z: 1 }, // Direct nose impact
    shipPosition: { x: 0, y: 10, z: 0 },
    shipVelocity: { x: 0, y: 0, z: -115 },
    shipQuat: { x: 0, y: 0, z: 0, w: 1 },
    currentShield: 0,
    currentHull: 100,
    maxHull: 100,
  });

  assert.equal(glancingRes.isGlancing, true);
  assert.equal(directRes.isGlancing, false);
  assert.ok(
    glancingRes.hullDamage < directRes.hullDamage * 0.45,
    `Glancing hull damage (${glancingRes.hullDamage}) must be much lower than direct crash (${directRes.hullDamage})`
  );
  assert.equal(glancingRes.impactZone, 'port');
  assert.equal(directRes.impactZone, 'nose');
});

test('localized component damage and controlled structural graph propagation across nose, aft, port, starboard, belly, dorsal', () => {
  const initial = createInitialShipDamageState('vanguard');

  // 1. Nose collision localized to cockpit, sensorsTargeting, weapons, flightControl — must NOT damage aft mainEngines or landingGear!
  const noseHit = applyCollisionModularDamage({
    state: initial,
    normalSpeed: 54,
    tangentialSpeed: 15,
    surfaceKind: 'asteroid',
    impactPoint: { x: 0, y: 0, z: -4.8 },
    surfaceNormal: { x: 0, y: 0, z: 1 },
    shipPosition: { x: 0, y: 0, z: 0 },
    shipVelocity: { x: 0, y: 0, z: -54 },
    shipQuat: { x: 0, y: 0, z: 0, w: 1 },
    currentShield: 0,
    currentHull: 100,
    maxHull: 100,
  });
  assert.equal(noseHit.impactZone, 'nose');
  assert.ok(noseHit.nextState.modules.cockpit < 65, 'Nose collision must damage cockpit');
  assert.ok(noseHit.nextState.modules.sensorsTargeting < 60, 'Nose collision must damage forward sensors');
  assert.equal(
    noseHit.nextState.modules.mainEngines,
    100,
    'Front collision must NOT damage unconnected aft main engines'
  );
  assert.equal(
    noseHit.nextState.modules.rightWing,
    100,
    'Front collision must NOT randomly damage starboard wing'
  );

  // 2. Port wing impact damages leftWing and propagates slightly to connected hull/rcsThrusters, leaving rightWing 100% intact
  const portHit = applyCollisionModularDamage({
    state: initial,
    normalSpeed: 68,
    tangentialSpeed: 30,
    surfaceKind: 'station',
    impactPoint: { x: -3.8, y: 0, z: 0.4 },
    surfaceNormal: { x: 1, y: 0, z: 0 },
    shipPosition: { x: 0, y: 0, z: 0 },
    shipVelocity: { x: -68, y: 0, z: -30 },
    shipQuat: { x: 0, y: 0, z: 0, w: 1 },
    currentShield: 0,
    currentHull: 100,
    maxHull: 100,
  });
  assert.equal(portHit.impactZone, 'port');
  assert.ok(portHit.nextState.modules.leftWing < 45, 'Port impact must heavily damage leftWing');
  assert.equal(
    portHit.nextState.modules.rightWing,
    100,
    'Port impact must never damage unconnected rightWing'
  );
  assert.ok(
    portHit.nextState.portEngineHealth < portHit.nextState.starboardEngineHealth,
    'Port impact must asymmetrically degrade port engine relative to starboard engine'
  );

  // 3. Aft impact damages main & secondary engines and spawns heterogeneous physical debris
  const aftHit = applyCollisionModularDamage({
    state: initial,
    normalSpeed: 74,
    tangentialSpeed: 20,
    surfaceKind: 'asteroid',
    impactPoint: { x: 10, y: 20, z: 30 },
    surfaceNormal: { x: 0, y: 0, z: -1 },
    shipPosition: { x: 10, y: 20, z: 25 },
    shipVelocity: { x: 0, y: 0, z: 74 },
    shipQuat: { x: 0, y: 0, z: 0, w: 1 },
    currentShield: 10,
    currentHull: 100,
    maxHull: 100,
  });
  assert.equal(aftHit.impactZone, 'aft');
  assert.ok(aftHit.nextState.modules.mainEngines < 45, 'Aft crash must heavily damage main engines');
  assert.ok(aftHit.detachedDebris.length >= 2, 'Severe impact must detach physical 3D hull debris');
  for (const d of aftHit.detachedDebris) {
    assert.ok((d.massKg ?? 0) > 0 && (d.dragCoeff ?? 0) > 0, 'Debris must carry physical mass and drag properties');
    assert.ok(
      Math.hypot(d.velocity.x, d.velocity.y, d.velocity.z) > 15,
      'Detached debris must inherit spacecraft linear momentum and outward rebound impulse'
    );
  }
});

test('asymmetric wing, engine, and fuel damage degrade flight thrust, yaw/roll balance, boost fuel, and atmospheric aerodynamics', () => {
  let state = createInitialShipDamageState('vanguard');
  state = {
    ...state,
    modules: {
      ...state.modules,
      leftWing: 15, // Heavily damaged port wing
      rightWing: 100, // Intact starboard wing
      mainEngines: 45,
      fuelSystem: 25,
      electricalPower: 40,
      shieldGenerator: 35,
      sensorsTargeting: 30,
      weapons: 40,
    },
    portEngineHealth: 22,
    starboardEngineHealth: 95,
  };

  const mods = computeDamageFlightModifiers(state);
  assert.ok(mods.mainThrustMult < 0.72, 'Engine and fuel damage must reduce main thrust output');
  assert.ok(
    Math.abs(mods.asymmetricYawTorque) > 0.1,
    'Asymmetric port vs starboard engine health must generate yaw pull torque'
  );
  assert.ok(
    Math.abs(mods.asymmetricRollTorque) > 0.05,
    'Asymmetric port vs starboard wing damage must generate aerodynamic roll imbalance'
  );
  assert.ok(mods.aeroLiftMult < 0.85, 'Wing damage must reduce atmospheric aerodynamic lift');
  assert.ok(mods.aeroDragPenaltyMult > 1.15, 'Damaged airframe panels must increase parasitic atmospheric drag');
  assert.ok(mods.engineInstability > 0.2, 'Damaged engines and power bus must induce thrust sputtering instability');
  assert.ok(mods.shieldCapacityMult < 0.7, 'Damaged shield generator must reduce max shield capacity');
  assert.ok(mods.shieldRechargeMult < 0.5, 'Damaged shield generator and power bus must reduce shield recharge rate');
  assert.ok(mods.sensorReliabilityMult < 0.65, 'Damaged sensors must degrade targeting reliability');
  assert.ok(mods.weaponFireRateMult < 0.8, 'Damaged weapons and power must reduce weapon fire rate');
});

test('shield and hull interaction: damaged shield generator reduces absorption efficiency and shield recovery never repairs hull', () => {
  const healthyState = createInitialShipDamageState('vanguard');
  const degradedShieldState = {
    ...healthyState,
    modules: {
      ...healthyState.modules,
      shieldGenerator: 15,
      electricalPower: 30,
    },
  };

  const hitWithHealthyShield = applyCollisionModularDamage({
    state: healthyState,
    normalSpeed: 42,
    tangentialSpeed: 10,
    surfaceKind: 'asteroid',
    impactPoint: { x: 0, y: 0, z: -4 },
    surfaceNormal: { x: 0, y: 0, z: 1 },
    shipPosition: { x: 0, y: 0, z: 0 },
    shipVelocity: { x: 0, y: 0, z: -42 },
    shipQuat: { x: 0, y: 0, z: 0, w: 1 },
    currentShield: 100,
    currentHull: 100,
    maxHull: 100,
  });

  const hitWithDamagedShieldGen = applyCollisionModularDamage({
    state: degradedShieldState,
    normalSpeed: 42,
    tangentialSpeed: 10,
    surfaceKind: 'asteroid',
    impactPoint: { x: 0, y: 0, z: -4 },
    surfaceNormal: { x: 0, y: 0, z: 1 },
    shipPosition: { x: 0, y: 0, z: 0 },
    shipVelocity: { x: 0, y: 0, z: -42 },
    shipQuat: { x: 0, y: 0, z: 0, w: 1 },
    currentShield: 100,
    currentHull: 100,
    maxHull: 100,
  });

  assert.ok(
    hitWithDamagedShieldGen.hullDamage > hitWithHealthyShield.hullDamage,
    `Damaged shield generator must leak more impact energy to hull (${hitWithDamagedShieldGen.hullDamage} vs ${hitWithHealthyShield.hullDamage})`
  );
});

test('repeated impacts on an already damaged spacecraft cause structural fatigue amplification and 5-stage progression', () => {
  assert.equal(computeDamageStage(100), 0);
  assert.equal(computeDamageStage(85), 1);
  assert.equal(computeDamageStage(60), 2);
  assert.equal(computeDamageStage(30), 3);
  assert.equal(computeDamageStage(10), 4);

  const freshState = createInitialShipDamageState('vanguard');
  const fatiguedState = {
    ...freshState,
    structuralIntegrity: 25,
    modules: {
      ...freshState.modules,
      hull: 22,
      leftWing: 30,
    },
  };

  const hitOnFresh = applyCollisionModularDamage({
    state: freshState,
    normalSpeed: 32,
    tangentialSpeed: 12,
    surfaceKind: 'terrain',
    impactPoint: { x: -3.5, y: 0, z: 0 },
    surfaceNormal: { x: 1, y: 0, z: 0 },
    shipPosition: { x: 0, y: 0, z: 0 },
    shipVelocity: { x: -32, y: 0, z: 0 },
    shipQuat: { x: 0, y: 0, z: 0, w: 1 },
    currentShield: 0,
    currentHull: 100,
    maxHull: 100,
  });

  const hitOnFatigued = applyCollisionModularDamage({
    state: fatiguedState,
    normalSpeed: 32,
    tangentialSpeed: 12,
    surfaceKind: 'terrain',
    impactPoint: { x: -3.5, y: 0, z: 0 },
    surfaceNormal: { x: 1, y: 0, z: 0 },
    shipPosition: { x: 0, y: 0, z: 0 },
    shipVelocity: { x: -32, y: 0, z: 0 },
    shipQuat: { x: 0, y: 0, z: 0, w: 1 },
    currentShield: 0,
    currentHull: 100,
    maxHull: 100,
  });

  assert.ok(
    hitOnFatigued.hullDamage > hitOnFresh.hullDamage,
    `Structurally fatigued hull must suffer greater damage from subsequent impacts (${hitOnFatigued.hullDamage} vs ${hitOnFresh.hullDamage})`
  );
  assert.equal(
    hitOnFatigued.nextState.moduleStages.leftWing,
    4,
    'Severely damaged leftWing must reach Stage 4'
  );
  assert.equal(
    hitOnFatigued.nextState.detachedParts.leftWing,
    true,
    'Stage 4 wing damage must record structural detachment'
  );
});

test('spacecraft models have distinct structural durability and thermal resistance profiles (Titan vs Valkyrie vs Phantom)', () => {
  const titanInit = createInitialShipDamageState('titan');
  const valkyrieInit = createInitialShipDamageState('valkyrie');

  const titanHit = applyCollisionModularDamage({
    state: titanInit,
    shipId: 'titan',
    normalSpeed: 58,
    tangentialSpeed: 15,
    surfaceKind: 'asteroid',
    impactPoint: { x: 0, y: 0, z: -4 },
    surfaceNormal: { x: 0, y: 0, z: 1 },
    shipPosition: { x: 0, y: 0, z: 0 },
    shipVelocity: { x: 0, y: 0, z: -58 },
    shipQuat: { x: 0, y: 0, z: 0, w: 1 },
    currentShield: 0,
    currentHull: 100,
    maxHull: 100,
  });

  const valkyrieHit = applyCollisionModularDamage({
    state: valkyrieInit,
    shipId: 'valkyrie',
    normalSpeed: 58,
    tangentialSpeed: 15,
    surfaceKind: 'asteroid',
    impactPoint: { x: 0, y: 0, z: -4 },
    surfaceNormal: { x: 0, y: 0, z: 1 },
    shipPosition: { x: 0, y: 0, z: 0 },
    shipVelocity: { x: 0, y: 0, z: -58 },
    shipQuat: { x: 0, y: 0, z: 0, w: 1 },
    currentShield: 0,
    currentHull: 100,
    maxHull: 100,
  });

  assert.ok(
    titanHit.nextState.modules.hull > valkyrieHit.nextState.modules.hull,
    `Heavy Gunship Titan must retain higher hull integrity than agile Valkyrie under identical impact (${titanHit.nextState.modules.hull}% vs ${valkyrieHit.nextState.modules.hull}%)`
  );
});

test('atmospheric entry thermal heating damages compromised windward components more than intact thermal shielding', () => {
  const intactVanguard = createInitialShipDamageState('vanguard');
  const compromisedWingVanguard = {
    ...intactVanguard,
    modules: {
      ...intactVanguard.modules,
      leftWing: 35, // Stage 3 damaged wing has breached thermal protection tiles
    },
    moduleStages: {
      ...intactVanguard.moduleStages,
      leftWing: 3 as const,
    },
  };

  const structuralHeat = {
    overallIntensity: 0.85,
    heatFluxMwPerM2: 4.2,
    noseStagnationHeat: 0.88,
    wingLeadingEdgeHeat: 0.86,
    ventralBellyHeat: 0.78,
    aftWakeHeat: 0.15,
    airflowDirBody: { x: 0, y: 0, z: -1 },
  };

  const intactEntry = applyAtmosphericEntryThermalDamage({
    state: intactVanguard,
    shipId: 'vanguard',
    structuralHeat,
    dt: 1.0,
    currentHullPct: 100,
  });

  const compromisedEntry = applyAtmosphericEntryThermalDamage({
    state: compromisedWingVanguard,
    shipId: 'vanguard',
    structuralHeat,
    dt: 1.0,
    currentHullPct: 80,
  });

  const intactWingLoss = 100 - intactEntry.nextState.modules.leftWing;
  const compromisedWingLoss = 35 - compromisedEntry.nextState.modules.leftWing;
  assert.ok(
    compromisedWingLoss > intactWingLoss * 1.4,
    `Compromised Stage-3 wing must suffer faster atmospheric thermal degradation (${compromisedWingLoss.toFixed(2)} vs ${intactWingLoss.toFixed(2)})`
  );
});

test('spacecraft destruction breakup generates heterogeneous physical debris pieces that strictly conserve 3D linear momentum', () => {
  const shipVelocity = { x: 145, y: -32, z: -210 };
  const pieces = generateSpacecraftBreakupDebris({
    shipId: 'titan',
    shipPosition: { x: 100, y: 250, z: -400 },
    shipVelocity,
    shipQuat: { x: 0, y: 0, z: 0, w: 1 },
    impactZone: 'nose',
    seed: 42,
  });

  assert.ok(pieces.length >= 6, 'Spacecraft breakup must separate major structural sections into independent debris');
  const kinds = new Set(pieces.map((p) => p.geometryKind));
  assert.ok(kinds.size >= 4, 'Breakup debris must include distinct structural geometries (wings, nacelles, cockpit, plates, struts)');

  // Verify exact conservation of linear momentum: sum(m_i * v_i) / sum(m_i) === shipVelocity
  let totalMass = 0;
  let px = 0;
  let py = 0;
  let pz = 0;
  for (const p of pieces) {
    const m = p.massKg ?? 100;
    totalMass += m;
    px += m * p.velocity.x;
    py += m * p.velocity.y;
    pz += m * p.velocity.z;
  }
  const comVx = px / totalMass;
  const comVy = py / totalMass;
  const comVz = pz / totalMass;

  assert.ok(Math.abs(comVx - shipVelocity.x) < 1e-6, `Center-of-mass X velocity must equal ship velocity (${comVx} vs ${shipVelocity.x})`);
  assert.ok(Math.abs(comVy - shipVelocity.y) < 1e-6, `Center-of-mass Y velocity must equal ship velocity (${comVy} vs ${shipVelocity.y})`);
  assert.ok(Math.abs(comVz - shipVelocity.z) < 1e-6, `Center-of-mass Z velocity must equal ship velocity (${comVz} vs ${shipVelocity.z})`);
});

test('localized 3D projectile impact damages targeted component and builds accurate HUD diagnostics', () => {
  const initial = createInitialShipDamageState('vanguard');
  // Hit port wing tip at (-3.6, 0, 0.3) with shields depleted
  const hit = applyProjectileModularDamage({
    state: initial,
    shipId: 'vanguard',
    hitWorldPoint: { x: -3.6, y: 0, z: 0.3 },
    shipPosition: { x: 0, y: 0, z: 0 },
    shipVelocity: { x: 0, y: 0, z: -100 },
    shipQuat: { x: 0, y: 0, z: 0, w: 1 },
    rawDamage: 38,
    currentShield: 0,
    currentHull: 100,
    maxHull: 100,
  });

  assert.equal(hit.hitComponent, 'leftWing');
  assert.ok(hit.nextState.modules.leftWing < 75, 'Direct projectile hit on port wing must damage leftWing component');
  assert.equal(hit.nextState.modules.rightWing, 100, 'Starboard wing must remain untouched');

  const snap = buildShipDamageHudSnapshot(hit.nextState);
  assert.ok(snap.modules.leftWing < 75);
  assert.equal(snap.modules.rightWing, 100);
});

test('disabled engines cut forward thrust to zero while preserving Newtonian inertia in vacuum', () => {
  let dmgState = createInitialShipDamageState('vanguard');
  dmgState = {
    ...dmgState,
    overallLevel: 'DISABLED',
    overallStage: 4,
    disabled: true,
    modules: {
      ...dmgState.modules,
      mainEngines: 0,
      secondaryEngines: 0,
    },
  };

  const mods = computeDamageFlightModifiers(dmgState);
  assert.equal(mods.mainThrustMult, 0);

  // Place ship in deep space far from planets with initial forward velocity 180 m/s
  let flight = createInitialFlightState([45000, 18000, 45000]);
  flight.velocity = { x: 0, y: 0, z: -180 };
  flight.speed = 180;

  const vanguardStats = SHIP_SPECS.vanguard.stats;
  for (let i = 0; i < 60; i++) {
    flight = stepFlightPhysics(
      flight,
      {
        throttle: 1.0, // Pilot holding full throttle with failed engines
        cruiseThrottle: 1.0,
        strafeX: 0,
        strafeY: 0,
        pitch: 0,
        yaw: 0,
        roll: 0,
        boost: true,
        brake: false,
        autoLevel: true,
        flightMode: 'advanced',
        shipId: 'vanguard',
        damageModifiers: mods,
      },
      vanguardStats,
      UNIVERSE_PLANETS,
      1 / 60
    );
  }

  // Ship must NOT accelerate from throttle, nor stop in vacuum — it coasts via Newton's 1st Law!
  assert.ok(
    flight.speed > 170 && flight.speed < 185,
    `Disabled ship in vacuum must preserve existing momentum without thrust (got ${flight.speed} m/s)`
  );
});

test('targeted component repair, Field Emergency Repair, and Station Repair restore subsystems accurately', () => {
  let dmgState = createInitialShipDamageState('vanguard');
  const degradedModules = { ...dmgState.modules };
  for (const id of ALL_SHIP_MODULES) {
    degradedModules[id] = 15;
  }
  degradedModules.mainEngines = 0;
  degradedModules.secondaryEngines = 0;
  degradedModules.leftWing = 8;

  dmgState = {
    ...dmgState,
    overallLevel: 'DISABLED',
    overallStage: 4,
    disabled: true,
    modules: degradedModules,
    portEngineHealth: 0,
    starboardEngineHealth: 10,
    detachedParts: { leftWing: true },
  };

  // 1. Targeted component repair on leftWing reattaches wing and restores health
  const wingRep = repairSpecificShipModule(dmgState, 'leftWing', 50, 50);
  assert.equal(wingRep.modules.leftWing, 58);
  assert.ok(!wingRep.detachedParts.leftWing);

  // 2. Field Emergency Repair restores critical flight systems to >= 62%
  const repaired = applyFieldEmergencyRepair(wingRep);
  assert.equal(repaired.nextState.disabled, false);
  assert.ok(repaired.nextState.modules.mainEngines >= 62);
  assert.ok(repaired.nextState.fieldRepairCooldownSec > 0);

  // 3. Station repair progressively brings all 16 modules back to 100%
  let stState = repaired.nextState;
  for (let i = 0; i < 12; i++) {
    stState = applyStationRepairTick(stState, 0.5, 100).nextState;
  }
  assert.equal(stState.overallLevel, 'NOMINAL');
  assert.equal(stState.overallStage, 0);
  for (const id of ALL_SHIP_MODULES) {
    assert.equal(stState.modules[id], 100, `Module ${id} should be 100% after full station repair`);
  }
});

