import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ASTRONOMY_ENGINE_DEG2RAD,
  YOSHIDA_C1,
  YOSHIDA_C2,
  YOSHIDA_C3,
  YOSHIDA_C4,
  YOSHIDA_D1,
  YOSHIDA_D2,
  YOSHIDA_D3,
  SHIP_INERTIA_TENSORS,
  getPlanetJ2Oblateness,
  evaluateNBodyJ2Acceleration,
  stepSymplecticYoshida4,
  predictOrbitalTrajectory3D,
  stepEulerRotationalDynamics,
  evaluateLandingGearSuspension,
} from './astrodynamicsEngine';
import { UNIVERSE_PLANETS } from '../constants/universe';

test('Yoshida 4th-order symplectic coefficients sum to unity and link astronomy-engine', () => {
  assert.ok(Math.abs(ASTRONOMY_ENGINE_DEG2RAD - Math.PI / 180) < 1e-12);
  const sumC = YOSHIDA_C1 + YOSHIDA_C2 + YOSHIDA_C3 + YOSHIDA_C4;
  const sumD = YOSHIDA_D1 + YOSHIDA_D2 + YOSHIDA_D3;
  assert.ok(Math.abs(sumC - 1.0) < 1e-12, `Expected sum(c_i) = 1, got ${sumC}`);
  assert.ok(Math.abs(sumD - 1.0) < 1e-12, `Expected sum(d_i) = 1, got ${sumD}`);
  assert.ok(YOSHIDA_D2 < 0, 'Middle Yoshida kick d2 must be negative for 4th-order error cancellation');
});

test('J2 zonal harmonic oblateness perturbation strengthens equatorial gravity over polar gravity', () => {
  const terra = UNIVERSE_PLANETS[0];
  const j2 = getPlanetJ2Oblateness(terra);
  assert.ok(j2 > 0.0005 && j2 < 0.02);

  const r = terra.radius * 1.25;
  // Equatorial point (y = cy, sin(phi) = 0 when axialTiltRad = 0)
  const testPlanet = { ...terra, axialTiltRad: 0 };
  const eqPos = {
    x: testPlanet.position[0] + r,
    y: testPlanet.position[1],
    z: testPlanet.position[2],
  };
  // Polar point (x = cx, y = cy + r, sin(phi) = 1)
  const polePos = {
    x: testPlanet.position[0],
    y: testPlanet.position[1] + r,
    z: testPlanet.position[2],
  };

  const eqEval = evaluateNBodyJ2Acceleration(eqPos, [testPlanet]);
  const poleEval = evaluateNBodyJ2Acceleration(polePos, [testPlanet]);

  const eqMag = Math.hypot(eqEval.accel.x, eqEval.accel.y, eqEval.accel.z);
  const poleMag = Math.hypot(poleEval.accel.x, poleEval.accel.y, poleEval.accel.z);

  // At the equator (sinPhi=0), radialTerm = -1 so J2 adds inward attraction (+1.5*J2),
  // whereas at the pole (sinPhi=1), radialTerm - 2*sinPhi = 3 - 2 = +1 outward reduction.
  assert.ok(
    eqMag > poleMag,
    `Equatorial gravity with J2 oblateness (${eqMag}) should exceed polar gravity (${poleMag})`
  );
});

test('4th-Order Symplectic Yoshida integrator conserves orbital mechanical energy over 400 steps', () => {
  const planet = { ...UNIVERSE_PLANETS[0], axialTiltRad: 0 };
  const mu = planet.gravity * planet.radius * planet.radius;
  const r0 = planet.radius * 1.45;
  // Slightly elliptical closed orbit (v = 0.96 * v_circular)
  const v0 = Math.sqrt(mu / r0) * 0.96;

  let pos = {
    x: planet.position[0] + r0,
    y: planet.position[1],
    z: planet.position[2],
  };
  let vel = { x: 0, y: 0, z: v0 };

  const computeMechanicalEnergy = (p: typeof pos, v: typeof vel) => {
    const r = Math.hypot(
      p.x - planet.position[0],
      p.y - planet.position[1],
      p.z - planet.position[2]
    );
    const speedSq = v.x * v.x + v.y * v.y + v.z * v.z;
    // Include monopole + equatorial J2 potential V_J2(r, phi=0) = +0.5 * J2 * mu * R^2 / r^3
    const j2 = getPlanetJ2Oblateness(planet);
    const vJ2 = 0.5 * j2 * mu * Math.pow(planet.radius, 2) / Math.pow(r, 3);
    return 0.5 * speedSq - mu / r - vJ2;
  };

  const eInitial = computeMechanicalEnergy(pos, vel);
  const zeroThrust = { x: 0, y: 0, z: 0 };

  for (let i = 0; i < 400; i++) {
    const next = stepSymplecticYoshida4(pos, vel, zeroThrust, [planet], 0.05);
    pos = next.position;
    vel = next.velocity;
  }

  const eFinal = computeMechanicalEnergy(pos, vel);
  const relDrift = Math.abs((eFinal - eInitial) / eInitial);
  assert.ok(
    relDrift < 1e-4,
    `Expected 4th-order symplectic Yoshida energy drift < 1e-4, got ${relDrift}`
  );
});

test('predictOrbitalTrajectory3D computes elliptical PE/AP nodes and suborbital impact node', () => {
  const planet = UNIVERSE_PLANETS[0];
  const mu = planet.gravity * planet.radius * planet.radius;
  const r0 = planet.radius * 1.35;
  // Slightly elliptical prograde orbit above surface (v = 1.05 * v_circ -> position is Periapsis!)
  const vEllip = Math.sqrt(mu / r0) * 1.05;

  const pos = {
    x: planet.position[0] + r0,
    y: planet.position[1],
    z: planet.position[2],
  };
  const vel = { x: 0, y: 0, z: vEllip };
  const outBuf = new Float32Array(72 * 3);

  const ellip = predictOrbitalTrajectory3D(pos, vel, planet, [planet], outBuf, 72);
  assert.equal(ellip.regime, 'elliptical');
  assert.ok(ellip.pointCount > 20);
  assert.ok(ellip.pePosition !== null, 'Elliptical orbit should produce a 3D PE node');
  assert.ok(ellip.apPosition !== null, 'Elliptical orbit should produce a 3D AP node');
  assert.equal(ellip.impactPosition, null);

  // Suborbital trajectory with insufficient tangential speed should intersect surface
  const subVel = { x: -30, y: 0, z: Math.sqrt(mu / r0) * 0.45 };
  const sub = predictOrbitalTrajectory3D(pos, subVel, planet, [planet], outBuf, 72);
  assert.equal(sub.regime, 'suborbital');
  assert.ok(sub.impactPosition !== null, 'Suborbital trajectory should compute 3D surface impact point');
});

test('stepEulerRotationalDynamics models 3-axis inertia tensor differences and gyroscopic precession', () => {
  assert.ok(
    SHIP_INERTIA_TENSORS.titan.Ixx > SHIP_INERTIA_TENSORS.valkyrie.Ixx * 3,
    'Titan gunship pitch inertia Ixx should be > 3x Valkyrie interceptor'
  );

  // Under identical pilot pitch command, Valkyrie achieves higher angular velocity than Titan
  const baseInput = {
    dt: 0.05,
    flightMode: 'assisted' as const,
    stabilizerAvailable: true,
    shipDisabled: false,
    steeringAuthorityMult: 1.0,
    currentAngularVelocity: { x: 0, y: 0, z: 0 },
    currentQuaternion: { x: 0, y: 0, z: 0, w: 1 },
    pilotInput: { pitch: 1, yaw: 0, roll: 0 },
    turnRateStat: 2.0,
  };

  const valkStep = stepEulerRotationalDynamics({ ...baseInput, shipId: 'valkyrie' });
  const titanStep = stepEulerRotationalDynamics({ ...baseInput, shipId: 'titan' });
  assert.ok(
    valkStep.angularVelocity.x > titanStep.angularVelocity.x,
    'Low-inertia Valkyrie should accelerate rotationally faster than high-inertia Titan'
  );

  // Simultaneous yaw + roll produces non-zero Euler gyroscopic pitch torque: tau_x = (Iyy - Izz) * wy * wz
  const gyroStep = stepEulerRotationalDynamics({
    ...baseInput,
    shipId: 'titan',
    flightMode: 'advanced',
    pilotInput: { pitch: 0, yaw: 0, roll: 0 },
    currentAngularVelocity: { x: 0, y: 1.4, z: 1.8 },
  });
  assert.ok(
    Math.abs(gyroStep.gyroscopicPrecessionTorque.x) > 10,
    'Simultaneous yaw and roll rotation must generate cross-axis Euler gyroscopic pitch precession torque'
  );
});

test('evaluateLandingGearSuspension computes Hookes Law spring-damper support on touchdown', () => {
  const surfaceR = 1000;
  const hullR = 7.4;
  // Slightly compressed landing gear strut descending at -3 m/s onto surface
  const gear = evaluateLandingGearSuspension(
    'vanguard',
    surfaceR + hullR + 0.25,
    surfaceR,
    hullR,
    { x: 0, y: -3.0, z: 0 },
    { x: 0, y: 1, z: 0 },
    100
  );
  assert.equal(gear.onGround, true);
  assert.ok(gear.compressionRatio > 0.1 && gear.compressionRatio <= 1.0);
  assert.ok(gear.normalSupportAccel > 15, 'Compressed strut descending into slope must produce upward support acceleration');
});

test('predictOrbitalTrajectory3D models atmospheric drag & exact 3D procedural terrain impact inside planets', async () => {
  const { samplePlanetElevationOnly } = await import('../math/noise');
  const terra = UNIVERSE_PLANETS[0]; // Earth-like world with real atmosphere, terrain & ocean
  const airlessTwin = {
    ...terra,
    id: 'airless-twin',
    biome: 'barren' as const,
    planetClass: 'barren' as const,
    atmosphereDensity: 0,
    atmosphereProfile: undefined,
  };

  // Start inside terra's atmosphere at +380m altitude with high tangential velocity
  const startR = terra.radius + 380;
  const pos = {
    x: terra.position[0] + startR,
    y: terra.position[1],
    z: terra.position[2],
  };
  const vel = { x: -18, y: 0, z: 260 };

  const bufAtmo = new Float32Array(144 * 3);
  const colAtmo = new Float32Array(144 * 3);
  const bufVac = new Float32Array(144 * 3);

  const atmoPred = predictOrbitalTrajectory3D(pos, vel, terra, [terra], bufAtmo, 144, {
    shipId: 'vanguard',
    shipMassTonnes: 12.5,
    statDragArea: 0.014,
    outColorsRGB: colAtmo,
    hullClearanceRadius: 4.2,
  });

  const vacPred = predictOrbitalTrajectory3D(pos, vel, airlessTwin, [airlessTwin], bufVac, 144, {
    shipId: 'vanguard',
    shipMassTonnes: 12.5,
    statDragArea: 0.014,
    hullClearanceRadius: 4.2,
  });

  assert.equal(atmoPred.inAtmospherePrediction, true);
  assert.equal(atmoPred.aerobrakingDetected, true);
  assert.equal(atmoPred.regime, 'suborbital');
  assert.ok(atmoPred.impactPosition !== null, 'Atmospheric trajectory should compute exact impact point');
  assert.ok(atmoPred.timeToImpactSec !== null && atmoPred.timeToImpactSec > 0);
  assert.ok(atmoPred.impactSpeedMs !== null && atmoPred.impactSpeedMs > 0);

  // Atmospheric drag must slow down the craft and bring impact closer in downrange distance than vacuum!
  const atmoRange = Math.hypot(
    atmoPred.impactPosition.x - pos.x,
    atmoPred.impactPosition.y - pos.y,
    atmoPred.impactPosition.z - pos.z
  );
  if (vacPred.impactPosition) {
    const vacRange = Math.hypot(
      vacPred.impactPosition.x - pos.x,
      vacPred.impactPosition.y - pos.y,
      vacPred.impactPosition.z - pos.z
    );
    assert.ok(
      atmoRange < vacRange * 0.85,
      `Expected atmospheric drag to shorten downrange impact distance (${atmoRange.toFixed(1)}m vs vacuum ${vacRange.toFixed(1)}m)`
    );
  }

  // Verify impact point lands precisely on the true 3D procedural terrain/ocean surface + 4.2m hull clearance!
  const imp = atmoPred.impactPosition;
  const dx = imp.x - terra.position[0];
  const dy = imp.y - terra.position[1];
  const dz = imp.z - terra.position[2];
  const impDist = Math.hypot(dx, dy, dz);
  const rawSurfR = samplePlanetElevationOnly(
    dx / impDist,
    dy / impDist,
    dz / impDist,
    terra.radius,
    terra.terrainHeight,
    terra.biome,
    terra.seed,
    false
  );
  const expectedSurfR = terra.hasOcean ? Math.max(terra.radius, rawSurfR) : rawSurfR;
  const expectedCollisionR = expectedSurfR + 4.2;
  assert.ok(
    Math.abs(impDist - expectedCollisionR) < 1.0,
    `Impact radius (${impDist.toFixed(2)}) must match true 3D terrain/ocean surface + clearance (${expectedCollisionR.toFixed(2)}) within 1m`
  );

  // Verify per-vertex phase color buffer shifted to warm amber/crimson for atmospheric impact descent
  const lastIdx = (atmoPred.pointCount - 1) * 3;
  assert.ok(colAtmo[0] > 0.7 && colAtmo[0] > colAtmo[2], 'Atmospheric descent should start warm amber');
  assert.ok(colAtmo[lastIdx] > colAtmo[lastIdx + 1], 'Near-impact vertex should glow crimson-red');
});

test('predictOrbitalTrajectory3D detects exo-atmospheric ATMO entry interface on reentry dive', () => {
  const terra = UNIVERSE_PLANETS[0];
  const startR = terra.atmosphereRadius + 420;
  const pos = {
    x: terra.position[0] + startR,
    y: terra.position[1],
    z: terra.position[2],
  };
  const vel = { x: -120, y: 0, z: 180 };
  const buf = new Float32Array(144 * 3);

  const pred = predictOrbitalTrajectory3D(pos, vel, terra, [terra], buf, 144);
  assert.ok(pred.atmoEntryPosition !== null, 'Reentry dive from space should detect ATMO entry point');
  const entryDist = Math.hypot(
    pred.atmoEntryPosition.x - terra.position[0],
    pred.atmoEntryPosition.y - terra.position[1],
    pred.atmoEntryPosition.z - terra.position[2]
  );
  assert.ok(
    Math.abs(entryDist - terra.atmosphereRadius) < 12,
    `ATMO entry radius (${entryDist.toFixed(1)}) should match atmosphereRadius (${terra.atmosphereRadius})`
  );
  assert.equal(pred.inAtmospherePrediction, true);
});
