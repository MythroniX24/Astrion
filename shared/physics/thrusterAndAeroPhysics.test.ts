import assert from 'node:assert/strict';
import test from 'node:test';
import {
  stepAirframeAerodynamics,
  stepThrusterGasDynamics,
} from './thrusterAndAeroPhysics.ts';

test('De Laval nozzle gas dynamics: vacuum Isp and thrust exceed dense atmospheric backpressure thrust', () => {
  const vac = stepThrusterGasDynamics({
    dt: 1 / 30,
    shipId: 'vanguard',
    commandThrottle: 1,
    cruiseThrottleSlider: 1,
    isBoosting: false,
    brakeHeld: false,
    atmosphereFactor: 0,
    currentMainSpool: 1,
    currentRetroSpool: 0,
    nominalMainThrustForce: 3850,
    nominalRcsThrustForce: 2550,
    forward: { x: 0, y: 0, z: -1 },
    velocity: { x: 0, y: 0, z: -150 },
  });

  const atmo = stepThrusterGasDynamics({
    dt: 1 / 30,
    shipId: 'vanguard',
    commandThrottle: 1,
    cruiseThrottleSlider: 1,
    isBoosting: false,
    brakeHeld: false,
    atmosphereFactor: 1.0,
    currentMainSpool: 1,
    currentRetroSpool: 0,
    nominalMainThrustForce: 3850,
    nominalRcsThrustForce: 2550,
    forward: { x: 0, y: 0, z: -1 },
    velocity: { x: 0, y: 0, z: -150 },
  });

  assert.ok(
    vac.effectiveIspSec > atmo.effectiveIspSec,
    `Vacuum Isp (${vac.effectiveIspSec}s) must exceed sea-level Isp (${atmo.effectiveIspSec}s)`
  );
  assert.ok(
    Math.abs(vac.propulsionForce.z) > Math.abs(atmo.propulsionForce.z),
    `Vacuum thrust (${Math.abs(vac.propulsionForce.z)}) must exceed atmospheric backpressure thrust (${Math.abs(atmo.propulsionForce.z)})`
  );
  assert.ok(
    vac.plumeExpansionRatio > atmo.plumeExpansionRatio,
    `Vacuum plume expansion (${vac.plumeExpansionRatio}) must be wider than compressed atmospheric plume (${atmo.plumeExpansionRatio})`
  );
});

test('Brake cutoff law: holding Brake cuts main thruster output to zero, bleeds cruise throttle slider, and fires retro-thrusters', () => {
  let mainSpool = 1.0;
  let retroSpool = 0.0;
  let slider = 0.85;
  let vel = { x: 0, y: 0, z: -200 };

  for (let i = 0; i < 15; i++) {
    const res = stepThrusterGasDynamics({
      dt: 1 / 30,
      shipId: 'vanguard',
      commandThrottle: 1.0, // Even if pilot holds forward throttle, Brake overrides and cuts main thrusters!
      cruiseThrottleSlider: slider,
      isBoosting: false,
      brakeHeld: true,
      atmosphereFactor: 0,
      currentMainSpool: mainSpool,
      currentRetroSpool: retroSpool,
      nominalMainThrustForce: 3850,
      nominalRcsThrustForce: 2550,
      forward: { x: 0, y: 0, z: -1 },
      velocity: vel,
    });
    mainSpool = res.mainSpool;
    retroSpool = res.retroSpool;
    slider = res.nextCruiseThrottleSlider;
    // Apply opposing force to velocity
    vel = {
      x: vel.x + (res.propulsionForce.x / 12.5) * (1 / 30),
      y: vel.y + (res.propulsionForce.y / 12.5) * (1 / 30),
      z: vel.z + (res.propulsionForce.z / 12.5) * (1 / 30),
    };
  }

  assert.equal(mainSpool, 0, `Main thruster spool must cut completely to 0 when Brake is held, got ${mainSpool}`);
  assert.ok(retroSpool > 0.7, `Retro braking thrusters must ignite when braking from speed, got ${retroSpool}`);
  assert.ok(slider < 0.1, `Cruise throttle slider must bleed down when Brake is held, got ${slider}`);
  assert.ok(Math.abs(vel.z) < 90, `Ship speed must decelerate rapidly under retro-braking, got ${Math.abs(vel.z)}`);
});

test('Airframe aerodynamics & Sutton-Graves re-entry heating: generates lift at positive Angle of Attack and distributes heat by ship structure', () => {
  // Ship pitched nose-up by ~15 degrees relative to -Z airflow
  const aoaInput = 0.26;
  const forward = { x: 0, y: Math.sin(aoaInput), z: -Math.cos(aoaInput) };
  const up = { x: 0, y: Math.cos(aoaInput), z: Math.sin(aoaInput) };
  const right = { x: 1, y: 0, z: 0 };

  let heat = 0;
  let lastRes = stepAirframeAerodynamics({
    dt: 1 / 30,
    shipId: 'phantom',
    atmosphereFactor: 0.9,
    relativeVelocity: { x: 0, y: 0, z: -340 },
    forward,
    up,
    right,
    statDragArea: 0.01,
    shipMass: 10.2,
    currentReentryHeat: heat,
  });

  for (let i = 0; i < 20; i++) {
    lastRes = stepAirframeAerodynamics({
      dt: 1 / 30,
      shipId: 'phantom',
      atmosphereFactor: 0.9,
      relativeVelocity: { x: 0, y: 0, z: -340 },
      forward,
      up,
      right,
      statDragArea: 0.01,
      shipMass: 10.2,
      currentReentryHeat: lastRes.reentryHeat,
    });
  }

  assert.ok(lastRes.aoaRad > 0.2, `Expected positive Angle of Attack > 0.2 rad, got ${lastRes.aoaRad}`);
  assert.ok(lastRes.liftCoeff > 0.3, `Expected positive lift coefficient at +15 deg AoA, got ${lastRes.liftCoeff}`);
  assert.ok(lastRes.liftForce.y > 50, `Expected upward aerodynamic lift force > 50, got ${lastRes.liftForce.y}`);
  assert.ok(lastRes.dragForce.z > 100, `Expected opposing (+Z) aerodynamic drag force > 100, got ${lastRes.dragForce.z}`);
  assert.ok(lastRes.reentryHeat > 35, `Expected Sutton-Graves atmospheric entry heating > 35, got ${lastRes.reentryHeat}`);
  assert.ok(
    lastRes.structuralHeat.wingLeadingEdgeHeat > 0.35,
    `Expected strong swept-wing leading-edge shock heating on Phantom, got ${lastRes.structuralHeat.wingLeadingEdgeHeat}`
  );
});

test('Mach wave-drag divergence & 3D sideslip: transonic drag coefficient peaks past critical Mach and sideslip generates lateral force', () => {
  const forward = { x: 0, y: 0, z: -1 };
  const up = { x: 0, y: 1, z: 0 };
  const right = { x: 1, y: 0, z: 0 };

  // Subsonic (Mach ~0.45), Transonic (Mach ~1.06), and Supersonic (Mach ~2.2) at zero AoA
  const subsonic = stepAirframeAerodynamics({
    dt: 1 / 30,
    shipId: 'vanguard',
    atmosphereFactor: 1.0,
    ambientTempK: 288,
    gasSpecificConstantRatio: 1.0,
    relativeVelocity: { x: 0, y: 0, z: -50 },
    forward,
    up,
    right,
    statDragArea: 0.01,
    shipMass: 12.5,
    currentReentryHeat: 0,
  });

  const transonic = stepAirframeAerodynamics({
    dt: 1 / 30,
    shipId: 'vanguard',
    atmosphereFactor: 1.0,
    ambientTempK: 288,
    gasSpecificConstantRatio: 1.0,
    relativeVelocity: { x: 0, y: 0, z: -132 },
    forward,
    up,
    right,
    statDragArea: 0.01,
    shipMass: 12.5,
    currentReentryHeat: 0,
  });

  const supersonic = stepAirframeAerodynamics({
    dt: 1 / 30,
    shipId: 'vanguard',
    atmosphereFactor: 1.0,
    ambientTempK: 288,
    gasSpecificConstantRatio: 1.0,
    relativeVelocity: { x: 0, y: 0, z: -310 },
    forward,
    up,
    right,
    statDragArea: 0.01,
    shipMass: 12.5,
    currentReentryHeat: 0,
  });

  assert.ok(
    transonic.dragCoeff > subsonic.dragCoeff * 2.0,
    `Transonic sound-barrier drag coeff (${transonic.dragCoeff}) must surge above subsonic (${subsonic.dragCoeff})`
  );
  assert.ok(
    transonic.dragCoeff > supersonic.dragCoeff,
    `Transonic peak drag coeff (${transonic.dragCoeff}) must decay in supersonic regime (${supersonic.dragCoeff})`
  );

  // 3D Sideslip (crabbing sideways with +X velocity component) must generate restoring -X side force
  const sideslip = stepAirframeAerodynamics({
    dt: 1 / 30,
    shipId: 'vanguard',
    atmosphereFactor: 1.0,
    ambientTempK: 288,
    gasSpecificConstantRatio: 1.0,
    relativeVelocity: { x: 45, y: 0, z: -110 },
    forward,
    up,
    right,
    statDragArea: 0.01,
    shipMass: 12.5,
    currentReentryHeat: 0,
  });

  assert.ok(sideslip.sideslipRad > 0.3, `Expected positive sideslip angle beta, got ${sideslip.sideslipRad}`);
  assert.ok(
    sideslip.sideForce.x < -15,
    `Expected restoring lateral side force opposing +X sideslip, got ${sideslip.sideForce.x}`
  );
});

