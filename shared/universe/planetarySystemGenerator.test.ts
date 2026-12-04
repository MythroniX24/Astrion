import assert from 'node:assert/strict';
import test from 'node:test';
import {
  AURELIA_DEFAULT_SEED,
  computeHillRadius,
  computeMutualHillRadius,
  computePlanetaryClimate,
  computeRocheLimit,
  generatePlanetarySystem,
  solveKeplerPosition,
  stepOrbitalSystem,
} from './planetarySystemGenerator';

test('generatePlanetarySystem is strictly deterministic for identical seeds', () => {
  const sysA = generatePlanetarySystem(738491);
  const sysB = generatePlanetarySystem(738491);

  assert.equal(sysA.name, sysB.name);
  assert.deepEqual(sysA.star, sysB.star);
  assert.equal(sysA.planets.length, sysB.planets.length);
  for (let i = 0; i < sysA.planets.length; i++) {
    assert.deepEqual(sysA.planets[i], sysB.planets[i]);
  }
});

test('flagship Aurelia Sector preserves all 6 signature worlds plus moons and outer ice giant', () => {
  const aurelia = generatePlanetarySystem(AURELIA_DEFAULT_SEED);
  const ids = new Set(aurelia.planets.map((p) => p.id));

  assert.ok(ids.has('aurelia-prime'), 'must preserve Aurelia Prime');
  assert.ok(ids.has('kharis-iv'), 'must preserve Kharis IV');
  assert.ok(ids.has('pyros-v'), 'must preserve Pyros V');
  assert.ok(ids.has('glaciem-ix'), 'must preserve Glaciem IX');
  assert.ok(ids.has('ferron-7'), 'must preserve Ferron-7');
  assert.ok(ids.has('zephyria'), 'must preserve Zephyria');
  assert.ok(ids.has('borealis-viii'), 'must include outer ice giant Borealis VIII');

  const ferron = aurelia.planets.find((p) => p.id === 'ferron-7');
  assert.ok(ferron?.isMoon, 'Ferron-7 orbits Aurelia Prime as a physically bound moon');
  assert.equal(ferron?.parentPlanetId, 'aurelia-prime');

  // At t = 0, stepOrbitalSystem must preserve initial anchored positions without jumping
  const beforePos = aurelia.planets.map((p) => [...p.position]);
  stepOrbitalSystem(aurelia, 0);
  for (let i = 0; i < aurelia.planets.length; i++) {
    const dx = aurelia.planets[i].position[0] - beforePos[i][0];
    const dy = aurelia.planets[i].position[1] - beforePos[i][1];
    const dz = aurelia.planets[i].position[2] - beforePos[i][2];
    const err = Math.hypot(dx, dy, dz);
    assert.ok(
      err < 0.05,
      `Anchored t=0 Keplerian position for ${aurelia.planets[i].id} drifted by ${err}m`
    );
  }
});

test('multi-seed procedural systems enforce Mutual Hill Radius spacing and non-overlapping planet orbits', () => {
  const testSeeds = [104921, 229847, 391824, 582019, 774123, 891204, 945612, 412398];

  for (const seed of testSeeds) {
    const sys = generatePlanetarySystem(seed);
    const primaryPlanets = sys.planets.filter((p) => !p.isMoon);
    assert.ok(
      primaryPlanets.length >= 5,
      `Seed ${seed} should generate at least 5 primary planets`
    );

    for (let i = 0; i < primaryPlanets.length - 1; i++) {
      const p1 = primaryPlanets[i];
      const p2 = primaryPlanets[i + 1];
      assert.ok(p1.orbital && p2.orbital && p1.physical && p2.physical);

      const apo1 = p1.orbital.semiMajorAxis * (1 + p1.orbital.eccentricity);
      const peri2 = p2.orbital.semiMajorAxis * (1 - p2.orbital.eccentricity);
      const clearance = peri2 - apo1;

      const mutualHill = computeMutualHillRadius(
        p1.orbital.semiMajorAxis,
        p1.physical.massEarth,
        p2.orbital.semiMajorAxis,
        p2.physical.massEarth,
        sys.star.massSolar
      );

      assert.ok(
        clearance > mutualHill * 4.5,
        `Seed ${seed}: planets ${p1.name} and ${p2.name} violate Mutual Hill separation (clearance=${clearance}, R_Hm=${mutualHill})`
      );
      assert.ok(
        clearance > (p1.atmosphereRadius + p2.atmosphereRadius) * 2.2,
        `Seed ${seed}: planets ${p1.name} and ${p2.name} lack safe physical atmosphere clearance`
      );
    }
  }
});

test('moons strictly respect parent Roche limit, stable Hill sphere fraction, and ring clearance', () => {
  const testSeeds = [AURELIA_DEFAULT_SEED, 104921, 391824, 582019, 774123, 891204];

  for (const seed of testSeeds) {
    const sys = generatePlanetarySystem(seed);
    const moons = sys.planets.filter((p) => p.isMoon);
    assert.ok(moons.length >= 2, `Seed ${seed} should generate moons around major planets`);

    for (const moon of moons) {
      const parent = sys.planets.find((p) => p.id === moon.parentPlanetId);
      assert.ok(parent && parent.orbital && parent.physical && moon.orbital && moon.physical);

      const roche = computeRocheLimit(
        parent.radius,
        parent.physical.densityGcm3,
        moon.physical.densityGcm3
      );
      const moonPeri = moon.orbital.semiMajorAxis * (1 - moon.orbital.eccentricity);
      const moonApo = moon.orbital.semiMajorAxis * (1 + moon.orbital.eccentricity);

      assert.ok(
        moonPeri > roche * 1.15,
        `Moon ${moon.name} periapsis (${moonPeri}) violates parent ${parent.name} Roche limit (${roche})`
      );
      assert.ok(
        moonPeri > parent.atmosphereRadius * 1.25,
        `Moon ${moon.name} intersects parent atmosphere`
      );
      if (parent.hasRings) {
        assert.ok(
          moonPeri > parent.ringOuterRadius * 1.12,
          `Moon ${moon.name} intersects parent planetary rings`
        );
      }

      const maxHillAllowable = Math.max(parent.orbital.hillRadius * 0.45, parent.radius * 8.2);
      assert.ok(
        moonApo <= maxHillAllowable,
        `Moon ${moon.name} apoapsis (${moonApo}) exceeds stable Hill zone (${maxHillAllowable})`
      );
    }
  }
});

test('conditional water, lava, vegetation, and gas/ice giant rules hold across all generated worlds', () => {
  const testSeeds = [AURELIA_DEFAULT_SEED, 104921, 229847, 391824, 582019, 774123];

  for (const seed of testSeeds) {
    const sys = generatePlanetarySystem(seed);
    for (const p of sys.planets) {
      if (p.isGasOrIceGiant) {
        assert.equal(p.hasOcean, false, `Giant ${p.name} cannot have surface liquid ocean`);
        assert.equal(p.hasLava, false, `Giant ${p.name} cannot have surface lava`);
        assert.equal(p.hasVegetation, false, `Giant ${p.name} cannot have surface vegetation`);
        assert.equal(p.terrainHeight, 0, `Giant ${p.name} must not have solid rocky terrain height`);
      }

      if (p.hasVegetation) {
        assert.equal(p.isGasOrIceGiant, false);
        assert.equal(p.hasLava, false, `Volcanic planet ${p.name} cannot spawn trees`);
        assert.equal(p.hasOcean, true, `Vegetated planet ${p.name} must have liquid water`);
        assert.ok(
          p.biome === 'earth-like' || p.biome === 'super-earth' || p.biome === 'ocean',
          `Unexpected biome ${p.biome} with vegetation`
        );
      }

      if (p.hasLava) {
        assert.equal(p.biome, 'volcanic', `Only volcanic worlds can have active surface lava`);
        assert.equal(p.hasOcean, false, `Active lava world ${p.name} cannot have liquid water oceans`);
      }
    }
  }
});

test('stepOrbitalSystem advances planets around star and moons around moving parent planets', () => {
  const sys = generatePlanetarySystem(AURELIA_DEFAULT_SEED);
  const aurelia = sys.planets.find((p) => p.id === 'aurelia-prime')!;
  const ferron = sys.planets.find((p) => p.id === 'ferron-7')!;

  const initAurelia: [number, number, number] = [...aurelia.position];
  const initRelMoon = Math.hypot(
    ferron.position[0] - aurelia.position[0],
    ferron.position[1] - aurelia.position[1],
    ferron.position[2] - aurelia.position[2]
  );

  stepOrbitalSystem(sys, 180);

  const movedPlanetDist = Math.hypot(
    aurelia.position[0] - initAurelia[0],
    aurelia.position[1] - initAurelia[1],
    aurelia.position[2] - initAurelia[2]
  );
  assert.ok(movedPlanetDist > 15, 'Planet must visibly advance along its Keplerian orbit over 180s');

  const afterRelMoon = Math.hypot(
    ferron.position[0] - aurelia.position[0],
    ferron.position[1] - aurelia.position[1],
    ferron.position[2] - aurelia.position[2]
  );
  assert.ok(
    Math.abs(afterRelMoon - initRelMoon) < initRelMoon * 0.15,
    'Moon must remain gravitationally bound in orbit around its moving parent planet'
  );
});

test('computePlanetaryClimate and computeHillRadius follow physical scaling laws', () => {
  const innerHot = computePlanetaryClimate(180000, 1.0, 0.25, 1.0, false, false, 15, 0.1, 0.7);
  const habitable = computePlanetaryClimate(620000, 1.0, 0.3, 1.0, false, false, 23, 0.7, 0);
  const outerFrozen = computePlanetaryClimate(2100000, 1.0, 0.6, 0.4, false, false, 18, 0.8, 0);

  assert.ok(innerHot.meanTempK > habitable.meanTempK);
  assert.ok(habitable.meanTempK > outerFrozen.meanTempK);
  assert.equal(habitable.oceanState, 'liquid');
  assert.equal(outerFrozen.oceanState, 'frozen');

  const hInner = computeHillRadius(30000, 0.02, 1.0, 333000);
  const hOuter = computeHillRadius(90000, 0.02, 1.0, 333000);
  assert.ok(hOuter > hInner * 2.8, 'Hill sphere radius scales linearly with orbital semi-major axis');
});

test('solveKeplerPosition computes Vis-Viva 3D orbital velocity faster at periapsis than apoapsis', () => {
  const orbit = {
    semiMajorAxis: 40000,
    eccentricity: 0.25,
    inclinationRad: 0.1,
    ascendingNodeRad: 0.4,
    argPeriapsisRad: 0.2,
    meanAnomalyAtEpochRad: 0,
    orbitalPeriodSec: 1200,
    orbitalVelocity: 209.4,
    hillRadius: 5000,
    rocheLimit: 1200,
    tidallyLocked: false,
  };

  // At t = 0 (meanAnomaly = 0 -> periapsis) vs t = T/2 (meanAnomaly = pi -> apoapsis)
  const periPos: [number, number, number] = [0, 0, 0];
  const periVel: [number, number, number] = [0, 0, 0];
  solveKeplerPosition(orbit, [0, 0, 0], 0, periPos, periVel);

  const apoPos: [number, number, number] = [0, 0, 0];
  const apoVel: [number, number, number] = [0, 0, 0];
  solveKeplerPosition(orbit, [0, 0, 0], 600, apoPos, apoVel);

  const rPeri = Math.hypot(periPos[0], periPos[1], periPos[2]);
  const rApo = Math.hypot(apoPos[0], apoPos[1], apoPos[2]);
  const vPeri = Math.hypot(periVel[0], periVel[1], periVel[2]);
  const vApo = Math.hypot(apoVel[0], apoVel[1], apoVel[2]);

  assert.ok(rPeri < rApo, `Periapsis radius (${rPeri}) must be less than apoapsis radius (${rApo})`);
  assert.ok(
    vPeri > vApo * 1.5,
    `Vis-Viva periapsis speed (${vPeri}) must exceed apoapsis speed (${vApo}) by (1+e)/(1-e)`
  );
});

test('flagship Aurelia Sector primary planets have strictly monotonic physical 3D distances from Aurelia Sol', () => {
  const sys = generatePlanetarySystem(AURELIA_DEFAULT_SEED);
  const starPos = sys.star.position;
  const orderedIds = [
    'pyros-v',
    'aurelia-prime',
    'kharis-iv',
    'zephyria',
    'glaciem-ix',
    'borealis-viii',
  ];

  let prevDist = 0;
  for (const id of orderedIds) {
    const planet = sys.planets.find((p) => p.id === id);
    assert.ok(planet, `Expected planet ${id} in flagship system`);
    const dist = Math.hypot(
      planet.position[0] - starPos[0],
      planet.position[1] - starPos[1],
      planet.position[2] - starPos[2]
    );
    assert.ok(
      dist > prevDist + 80000,
      `Planet ${id} physical 3D distance from star (${dist.toFixed(0)}m) must exceed previous planet (${prevDist.toFixed(0)}m) by >80km`
    );
    assert.ok(planet.velocity && Math.hypot(...planet.velocity) > 0, `Planet ${id} must have live 3D orbital velocity`);
    prevDist = dist;
  }
});

