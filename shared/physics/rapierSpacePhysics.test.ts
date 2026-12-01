import test from 'node:test';
import assert from 'node:assert/strict';
import { UNIVERSE_PLANETS } from '../constants/universe';
import { samplePlanetElevationOnly, samplePlanetSurfaceRadius } from '../math/noise';
import {
  applyContinuousSurfaceContactFriction,
  computeCrashDamage,
  evaluateCelestialFields,
  getBiomeSurfaceFriction,
  initRapierPhysics,
  RapierSpaceWorld,
  resolveElasticShipCollision,
  resolveSurfaceImpactResponse,
  samplePlanetSlopeNormal,
} from './rapierSpacePhysics';

test('evaluateCelestialFields obeys Newtonian inverse-square gravity falloff around planets', () => {
  const earth = UNIVERSE_PLANETS[0];
  const r1 = earth.radius * 1.25;
  const r2 = earth.radius * 2.5;

  const f1 = evaluateCelestialFields(
    { x: earth.position[0], y: earth.position[1] + r1, z: earth.position[2] },
    [earth]
  );
  const f2 = evaluateCelestialFields(
    { x: earth.position[0], y: earth.position[1] + r2, z: earth.position[2] },
    [earth]
  );

  assert.ok(f1.totalPull > 0, 'Expected non-zero gravity near planet');
  assert.ok(f2.totalPull > 0, 'Expected gravity at 2.5R within Hill sphere');
  // Inverse-square law: doubling distance quarters gravitational acceleration (ratio ~ 4.0)
  const ratio = f1.totalPull / f2.totalPull;
  assert.ok(ratio > 3.8 && ratio < 4.2, `Expected inverse-square ratio ~4.0, got ${ratio.toFixed(2)}`);
  // Gravity pulls strictly inward (-Y when above planet center)
  assert.ok(f1.accel.y < -5, `Expected downward gravity pull, got ${f1.accel.y}`);
});

test('evaluateCelestialFields accurately computes circular orbit velocity, escape velocity, orbital state, and re-entry heat', () => {
  const earth = UNIVERSE_PLANETS[0];
  const orbitR = earth.atmosphereRadius + 400;
  const pos = { x: earth.position[0], y: earth.position[1] + orbitR, z: earth.position[2] };

  const mu = earth.gravity * earth.radius * earth.radius;
  const expectedVc = Math.sqrt(mu / orbitR);
  const expectedVe = Math.sqrt((2 * mu) / orbitR);

  const orbital = evaluateCelestialFields(pos, [earth], { x: expectedVc, y: 0, z: 0 });
  assert.ok(Math.abs(orbital.circularOrbitSpeed - expectedVc) < 0.5);
  assert.ok(Math.abs(orbital.escapeVelocity - expectedVe) < 0.5);
  assert.equal(orbital.orbitalState, 'ORBITAL');

  const escape = evaluateCelestialFields(pos, [earth], { x: expectedVe * 1.15, y: 0, z: 0 });
  assert.equal(escape.orbitalState, 'ESCAPE');

  // High-speed entry deep inside atmosphere produces non-zero aerodynamic re-entry heat
  const atmoPos = {
    x: earth.position[0],
    y: earth.position[1] + earth.radius + (earth.atmosphereRadius - earth.radius) * 0.35,
    z: earth.position[2],
  };
  const reentry = evaluateCelestialFields(atmoPos, [earth], { x: 240, y: -120, z: 0 }, 1.2);
  assert.equal(reentry.orbitalState, 'ATMOSPHERE');
  assert.ok(reentry.reentryHeat > 0.2, `Expected strong re-entry heat at 268 m/s in atmosphere, got ${reentry.reentryHeat}`);
});

test('Newton 3rd Law: resolveElasticShipCollision conserves exact 3D linear momentum', () => {
  const mA = 12.5;
  const mB = 24.0;
  const pA = { x: 0, y: 0, z: 0 };
  const pB = { x: 8, y: 0, z: 0 };
  const vA = { x: 140, y: -20, z: 35 };
  const vB = { x: -45, y: 12, z: -15 };

  const pBeforeX = mA * vA.x + mB * vB.x;
  const pBeforeY = mA * vA.y + mB * vB.y;
  const pBeforeZ = mA * vA.z + mB * vB.z;

  const res = resolveElasticShipCollision(pA, vA, mA, 5.2, pB, vB, mB, 6.4, 0.55);
  assert.equal(res.collided, true);

  const pAfterX = mA * res.v1.x + mB * res.v2.x;
  const pAfterY = mA * res.v1.y + mB * res.v2.y;
  const pAfterZ = mA * res.v1.z + mB * res.v2.z;

  assert.ok(Math.abs(pAfterX - pBeforeX) < 1e-6, 'Linear momentum X must be strictly conserved');
  assert.ok(Math.abs(pAfterY - pBeforeY) < 1e-6, 'Linear momentum Y must be strictly conserved');
  assert.ok(Math.abs(pAfterZ - pBeforeZ) < 1e-6, 'Linear momentum Z must be strictly conserved');
  assert.ok(res.v1.x < vA.x && res.v2.x > vB.x, 'Equal-and-opposite impulse must reverse closing velocity');
});

test('samplePlanetElevationOnly returns bit-identical surfaceRadius to samplePlanetSurfaceRadius across all 6 planets', () => {
  const dirs: Array<[number, number, number]> = [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, -1],
    [0.57735027, 0.57735027, 0.57735027],
    [-0.4, 0.7, -0.59160798],
  ];
  for (const p of UNIVERSE_PLANETS) {
    for (const [nx, ny, nz] of dirs) {
      const full = samplePlanetSurfaceRadius(nx, ny, nz, p.radius, p.terrainHeight, p.biome, p.seed, p.hasOcean);
      const fast = samplePlanetElevationOnly(nx, ny, nz, p.radius, p.terrainHeight, p.biome, p.seed, p.hasOcean);
      assert.ok(
        Math.abs(full.surfaceRadius - fast) < 1e-9,
        `Mismatch on ${p.name}: full=${full.surfaceRadius} vs fast=${fast}`
      );
    }
  }
});

test('RapierSpaceWorld executes real @dimforge/rapier3d-compat Newtonian inertia and gravity', async () => {
  await initRapierPhysics();
  const earth = UNIVERSE_PLANETS[0];
  const startY = earth.position[1] + earth.radius + 900;
  const sim = new RapierSpaceWorld(
    { x: earth.position[0], y: startY, z: earth.position[2] },
    { x: 0, y: 0, z: 0 }
  );

  // Drop ship from rest above Aurelia Prime with zero thrust -> Newtonian gravity pulls it downward!
  let pos = { x: earth.position[0], y: startY, z: earth.position[2] };
  let vel = { x: 0, y: 0, z: 0 };
  for (let i = 0; i < 60; i++) {
    const fields = evaluateCelestialFields(pos, [earth]);
    const res = sim.step(1 / 60, fields.accel, { x: 0, y: 0, z: 0, w: 1 }, { x: 0, y: 0, z: 0 }, [earth]);
    pos = res.position;
    vel = res.velocity;
  }

  assert.ok(vel.y < -15, `Expected Newtonian freefall downward velocity, got vy=${vel.y}`);
  assert.ok(pos.y < startY - 8, `Expected ship to fall toward planet, got dy=${pos.y - startY}`);
  sim.dispose();
});

test('RapierSpaceWorld detects real high-speed planetary & asteroid crashes with realistic damage', async () => {
  await initRapierPhysics();
  const earth = UNIVERSE_PLANETS[0];

  // Test high-speed dive into planet surface -> real crash event with damage & bounce (no magic cushion)
  const startY = earth.position[1] + earth.radius + 260;
  const sim = new RapierSpaceWorld(
    { x: earth.position[0], y: startY, z: earth.position[2] },
    { x: 0, y: -145, z: 0 }
  );

  let crashFound = null;
  for (let i = 0; i < 180; i++) {
    const res = sim.step(1 / 60, { x: 0, y: -25, z: 0 }, { x: 0, y: 0, z: 0, w: 1 }, { x: 0, y: 0, z: 0 }, [earth]);
    if (res.collision) {
      crashFound = res.collision;
      break;
    }
  }

  assert.ok(crashFound !== null, 'Expected real planetary crash impact event');
  assert.ok(crashFound!.impactSpeed > 100, `Expected high impact speed, got ${crashFound!.impactSpeed}`);
  assert.ok(crashFound!.damage > 80, `Expected heavy crash damage, got ${crashFound!.damage}`);
  assert.equal(crashFound!.lethal, true, 'Expected >135 m/s impact to register lethal crash');

  // Verify asteroid rigid-body collider detects solid crash
  sim.addStaticObstacles([{ id: 'rock-1', kind: 'asteroid', x: 50000, y: 0, z: -50, radius: 18 }]);
  sim.teleport({ x: 50000, y: 0, z: 0 }, { x: 0, y: 0, z: -90 }, { x: 0, y: 0, z: 0, w: 1 });
  let asteroidHit = null;
  for (let i = 0; i < 60; i++) {
    const res = sim.step(1 / 60, { x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0, w: 1 }, { x: 0, y: 0, z: 0 }, []);
    if (res.collision) {
      asteroidHit = res.collision;
      break;
    }
  }
  assert.ok(asteroidHit !== null && asteroidHit.kind === 'asteroid', 'Expected Rapier3D asteroid collision');
  assert.ok(computeCrashDamage(10, 'terrain').damage === 0, 'Gentle touch <12 m/s should deal 0 crash damage');
  sim.dispose();
});

test('Vis-Viva specific orbital energy, eccentricity, periapsis/apoapsis, and planet-specific scale height', () => {
  const earth = UNIVERSE_PLANETS[0];
  const rOrbit = earth.atmosphereRadius + 600;
  const pos = { x: earth.position[0], y: earth.position[1] + rOrbit, z: earth.position[2] };
  const mu = earth.gravity * earth.radius * earth.radius;
  const vc = Math.sqrt(mu / rOrbit);

  // Nearly circular orbit -> eccentricity ~ 0, periapsis & apoapsis ~ rOrbit - earth.radius
  const circular = evaluateCelestialFields(pos, [earth], { x: vc, y: 0, z: 0 });
  assert.ok(circular.orbitalEccentricity < 0.05, `Expected circular eccentricity ~0, got ${circular.orbitalEccentricity}`);
  assert.ok(
    Math.abs(circular.periapsisAlt - (rOrbit - earth.radius)) < 25,
    `Expected circular periapsisAlt ~ ${rOrbit - earth.radius}, got ${circular.periapsisAlt}`
  );

  // Elliptical orbit (prograde burn above circular speed but below escape speed) -> apoapsis > periapsis
  const elliptical = evaluateCelestialFields(pos, [earth], { x: vc * 1.18, y: 0, z: 0 });
  assert.equal(elliptical.orbitalState, 'ORBITAL');
  assert.ok(elliptical.orbitalEccentricity > 0.25, `Expected elliptical eccentricity > 0.25, got ${elliptical.orbitalEccentricity}`);
  assert.ok(
    elliptical.apoapsisAlt > elliptical.periapsisAlt + 1000,
    `Expected elliptical apoapsisAlt (${elliptical.apoapsisAlt}) >> periapsisAlt (${elliptical.periapsisAlt})`
  );
});

test('true 3D terrain slope normal, landing-gear shock absorption, and biome Coulomb friction laws', () => {
  const earth = UNIVERSE_PLANETS[0];
  const slopeNormal = samplePlanetSlopeNormal(0.57735027, 0.57735027, 0.57735027, earth);
  const nLen = Math.hypot(slopeNormal.x, slopeNormal.y, slopeNormal.z);
  assert.ok(Math.abs(nLen - 1.0) < 1e-5, 'Terrain slope normal must be unit length');
  // Dot product with radial direction is high (>0.5) while reflecting local terrain gradient
  const radialDot =
    slopeNormal.x * 0.57735027 + slopeNormal.y * 0.57735027 + slopeNormal.z * 0.57735027;
  assert.ok(radialDot > 0.5, `Expected terrain slope normal aligned outward, got dot=${radialDot}`);

  // Gentle vertical landing (< 3.5 m/s) absorbs impact energy via landing gear (near-zero upward bounce)
  const gentleTouch = resolveSurfaceImpactResponse(10, -1.8, 0, 0, 1, 0, false, 'earth-like');
  assert.ok(
    gentleTouch.vy < 0.25,
    `Landing gear must absorb gentle touchdown without significant upward bounce, got vy=${gentleTouch.vy}`
  );

  // Coulomb impulse friction: volcanic ground (high mu_k) slows horizontal skid significantly more than icy ground (low mu_k)
  const iceFriction = getBiomeSurfaceFriction('ice', false);
  const volcanicFriction = getBiomeSurfaceFriction('volcanic', false);
  assert.ok(
    volcanicFriction.kineticMu > iceFriction.kineticMu * 4,
    `Volcanic kinetic friction (${volcanicFriction.kineticMu}) must exceed ice friction (${iceFriction.kineticMu})`
  );

  const skidIce = resolveSurfaceImpactResponse(40, -15, 0, 0, 1, 0, false, 'ice');
  const skidVolcanic = resolveSurfaceImpactResponse(40, -15, 0, 0, 1, 0, false, 'volcanic');
  assert.ok(
    skidVolcanic.vx < skidIce.vx,
    `Volcanic surface must arrest horizontal skid (${skidVolcanic.vx}) faster than ice (${skidIce.vx})`
  );

  // Continuous surface contact static friction arrests creeping drift on flat terrain when throttle is idle
  const stopped = applyContinuousSurfaceContactFriction(
    { x: 0.4, y: 0, z: -0.3 },
    { x: 0, y: 1, z: 0 },
    { x: 0, y: -18, z: 0 },
    'rocky',
    false,
    1 / 30,
    false
  );
  assert.equal(stopped.x, 0, 'Static Coulomb stiction must arrest slow horizontal drift on level terrain');
  assert.equal(stopped.z, 0, 'Static Coulomb stiction must arrest slow Z drift on level terrain');
});

