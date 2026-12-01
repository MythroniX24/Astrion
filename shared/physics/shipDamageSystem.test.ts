import assert from 'node:assert/strict';
import test from 'node:test';
import { SHIP_SPECS } from '../constants/ships';
import { UNIVERSE_PLANETS } from '../constants/universe';
import { createInitialFlightState, stepFlightPhysics } from './flightPhysics';
import { resolveSurfaceImpactResponse } from './rapierSpacePhysics';
import {
  applyCollisionModularDamage,
  applyFieldEmergencyRepair,
  applyStationRepairTick,
  computeDamageFlightModifiers,
  createInitialShipDamageState,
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

test('soft belly touchdown with intact landing gear deals zero damage', () => {
  const initial = createInitialShipDamageState();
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
});

test('glancing collision deals significantly less structural damage than direct head-on crash at same total speed', () => {
  const initial = createInitialShipDamageState();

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

test('impact zones damage corresponding functional modules and spawn physical detached hull debris', () => {
  const initial = createInitialShipDamageState();

  // Aft impact damages main & secondary engines and spawns detached nozzle/shroud debris
  const aftHit = applyCollisionModularDamage({
    state: initial,
    normalSpeed: 74,
    tangentialSpeed: 20,
    surfaceKind: 'asteroid',
    impactPoint: { x: 10, y: 20, z: 30 },
    surfaceNormal: { x: 0, y: 0, z: -1 }, // Obstacle behind ship pushing forward (-Z)
    shipPosition: { x: 10, y: 20, z: 25 },
    shipVelocity: { x: 0, y: 0, z: 74 },
    shipQuat: { x: 0, y: 0, z: 0, w: 1 },
    currentShield: 10,
    currentHull: 100,
    maxHull: 100,
  });

  assert.equal(aftHit.impactZone, 'aft');
  assert.ok(aftHit.nextState.modules.mainEngines < 40, 'Aft crash must heavily damage main engines');
  assert.ok(aftHit.detachedDebris.length >= 2, 'Severe impact must detach physical 3D hull debris');
  for (const d of aftHit.detachedDebris) {
    assert.ok(
      Math.hypot(d.velocity.x, d.velocity.y, d.velocity.z) > 15,
      'Detached debris must inherit spacecraft linear momentum and outward rebound impulse'
    );
  }

  // Port wing impact causes asymmetric engine thrust imbalance (unintended yaw pull)
  const portHit = applyCollisionModularDamage({
    state: initial,
    normalSpeed: 68,
    tangentialSpeed: 30,
    surfaceKind: 'station',
    impactPoint: { x: 0, y: 0, z: 0 },
    surfaceNormal: { x: 1, y: 0, z: 0 },
    shipPosition: { x: 0, y: 0, z: 0 },
    shipVelocity: { x: -68, y: 0, z: -30 },
    shipQuat: { x: 0, y: 0, z: 0, w: 1 },
    currentShield: 0,
    currentHull: 100,
    maxHull: 100,
  });

  assert.equal(portHit.impactZone, 'port');
  assert.ok(portHit.nextState.portEngineHealth < portHit.nextState.starboardEngineHealth);
  const mods = computeDamageFlightModifiers(portHit.nextState);
  assert.ok(
    Math.abs(mods.asymmetricYawTorque) > 0.05,
    'Asymmetric port engine damage must induce realistic yaw pull torque'
  );
  assert.ok(mods.rcsAuthorityMult < 0.75, 'Damaged RCS thrusters must reduce rotational authority');
});

test('disabled engines cut forward thrust to zero while preserving Newtonian inertia in vacuum', () => {
  let dmgState = createInitialShipDamageState();
  dmgState = {
    ...dmgState,
    overallLevel: 'DISABLED',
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

test('Field Emergency Repair and Station Repair restore disabled ship without respawning', () => {
  let dmgState = createInitialShipDamageState();
  dmgState = {
    ...dmgState,
    overallLevel: 'DISABLED',
    disabled: true,
    modules: {
      hull: 10,
      cockpit: 25,
      mainEngines: 0,
      secondaryEngines: 0,
      rcsThrusters: 15,
      stabilizer: 10,
      flightControl: 20,
      landingGear: 5,
    },
    portEngineHealth: 0,
    starboardEngineHealth: 10,
  };

  const repaired = applyFieldEmergencyRepair(dmgState);
  assert.equal(repaired.nextState.disabled, false);
  assert.ok(repaired.nextState.modules.mainEngines >= 62);
  assert.ok(repaired.nextState.fieldRepairCooldownSec > 0);

  // Station repair progressively brings all modules back to 100%
  let stState = repaired.nextState;
  for (let i = 0; i < 10; i++) {
    stState = applyStationRepairTick(stState, 0.5, 100).nextState;
  }
  assert.equal(stState.overallLevel, 'NOMINAL');
  assert.equal(stState.modules.mainEngines, 100);
  assert.equal(stState.modules.landingGear, 100);
});
