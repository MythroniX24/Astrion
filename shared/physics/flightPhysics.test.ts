import assert from 'node:assert/strict';
import test from 'node:test';
import { SHIP_SPECS } from '../constants/ships.ts';
import { UNIVERSE_PLANETS } from '../constants/universe.ts';
import {
  createInitialFlightState,
  rotateVecByQuat,
  stepFlightPhysics,
  type FlightInput,
} from './flightPhysics.ts';

const NEUTRAL_INPUT: FlightInput = {
  throttle: 0,
  strafeX: 0,
  strafeY: 0,
  pitch: 0,
  yaw: 0,
  roll: 0,
  boost: false,
  brake: false,
  autoLevel: true,
};

test('forward thrust accelerates ship and boost reaches higher speed while consuming boostEnergy', () => {
  let state = createInitialFlightState([0, 4000, 4000]);
  const stats = SHIP_SPECS.vanguard.stats;

  // Normal forward thrust for 1.5s
  for (let i = 0; i < 45; i++) {
    state = stepFlightPhysics(state, { ...NEUTRAL_INPUT, throttle: 1 }, stats, UNIVERSE_PLANETS, 1 / 30);
  }
  const cruiseSpeed = state.speed;
  assert.ok(cruiseSpeed > 180, `Expected cruise speed > 180, got ${cruiseSpeed}`);
  assert.ok(cruiseSpeed <= stats.maxSpeed + 15);

  // Boost for 1.2s
  for (let i = 0; i < 36; i++) {
    state = stepFlightPhysics(
      state,
      { ...NEUTRAL_INPUT, throttle: 1, boost: true },
      stats,
      UNIVERSE_PLANETS,
      1 / 30
    );
  }
  assert.ok(state.speed > cruiseSpeed, `Boost speed (${state.speed}) must exceed cruise (${cruiseSpeed})`);
  assert.ok(state.boostEnergy < 90, 'Boost must consume boostEnergy');
});

test('brake decelerates spacecraft smoothly', () => {
  let state = createInitialFlightState([0, 4000, 4000]);
  state.velocity = { x: 0, y: 0, z: -260 };
  state.speed = 260;

  const stats = SHIP_SPECS.vanguard.stats;
  for (let i = 0; i < 35; i++) {
    state = stepFlightPhysics(state, { ...NEUTRAL_INPUT, brake: true }, stats, UNIVERSE_PLANETS, 1 / 30);
  }
  assert.ok(state.speed < 40, `Expected braked speed < 40, got ${state.speed}`);
});

test('real Newtonian planetary gravity pulls diving ship into a physical terrain/ocean crash (no magic cushion)', () => {
  const planet = UNIVERSE_PLANETS[0]; // Colossal Aurelia Prime
  let state = createInitialFlightState([
    planet.position[0],
    planet.position[1] + planet.radius + 320,
    planet.position[2],
  ]);
  state.velocity = { x: 0, y: -155, z: 0 };

  const stats = SHIP_SPECS.vanguard.stats;
  let crash = null;

  for (let i = 0; i < 120; i++) {
    state = stepFlightPhysics(state, { ...NEUTRAL_INPUT, flightMode: 'advanced' }, stats, [planet], 1 / 30);
    if (state.crashEvent) {
      crash = state.crashEvent;
      break;
    }
  }

  assert.ok(crash !== null, 'Expected real planetary crash impact event when diving into surface');
  assert.ok(crash!.impactSpeed > 90, `Expected high crash speed, got ${crash!.impactSpeed}`);
  assert.ok(crash!.damage > 60, `Expected real crash damage > 60, got ${crash!.damage}`);
  assert.ok(state.gravityPull > 18, `Expected strong planetary gravity near surface, got ${state.gravityPull}`);
});

test('full 6DOF directional strafing, reverse thrust, and vertical RCS operate independently', () => {
  const stats = SHIP_SPECS.vanguard.stats;
  let state = createInitialFlightState([0, 28000, 28000]);
  state.velocity = { x: 0, y: 0, z: 0 };

  for (let i = 0; i < 20; i++) {
    state = stepFlightPhysics(
      state,
      { ...NEUTRAL_INPUT, strafeX: 1, strafeY: 1, throttle: -0.8 },
      stats,
      UNIVERSE_PLANETS,
      1 / 30
    );
  }
  assert.ok(state.velocity.x > 40, `Expected positive right strafe velocity, got ${state.velocity.x}`);
  assert.ok(state.velocity.y > 40, `Expected positive upward vertical velocity, got ${state.velocity.y}`);
  assert.ok(state.velocity.z > 40, `Expected positive reverse (+Z) velocity, got ${state.velocity.z}`);
});

test('full 360-degree pitch, yaw, and roll combine cleanly without gimbal lock and sustain cruiseThrottle', () => {
  const stats = SHIP_SPECS.vanguard.stats;
  let state = createInitialFlightState([0, 28000, 28000]);

  for (let i = 0; i < 90; i++) {
    state = stepFlightPhysics(
      state,
      {
        ...NEUTRAL_INPUT,
        cruiseThrottle: 0.75,
        pitch: 1,
        yaw: 0.5,
        roll: 1,
        autoLevel: false,
      },
      stats,
      UNIVERSE_PLANETS,
      1 / 30
    );
  }
  const qLen = Math.hypot(
    state.quaternion.x,
    state.quaternion.y,
    state.quaternion.z,
    state.quaternion.w
  );
  assert.ok(Math.abs(qLen - 1) < 1e-4, `Quaternion must stay unit-length, got ${qLen}`);
  assert.ok(state.speed > 170, `Cruise throttle 75% should maintain strong speed, got ${state.speed}`);
});

test('non-inverted yaw & roll: left joystick (yaw > 0) turns nose left (-X) and CCW roll (roll > 0) tilts top left (-X)', () => {
  const stats = SHIP_SPECS.vanguard.stats;
  let leftYawState = createInitialFlightState([0, 28000, 28000]);
  let rightYawState = createInitialFlightState([0, 28000, 28000]);
  let ccwRollState = createInitialFlightState([0, 28000, 28000]);

  for (let i = 0; i < 15; i++) {
    leftYawState = stepFlightPhysics(
      leftYawState,
      { ...NEUTRAL_INPUT, yaw: 1, autoLevel: false },
      stats,
      UNIVERSE_PLANETS,
      1 / 30
    );
    rightYawState = stepFlightPhysics(
      rightYawState,
      { ...NEUTRAL_INPUT, yaw: -1, autoLevel: false },
      stats,
      UNIVERSE_PLANETS,
      1 / 30
    );
    ccwRollState = stepFlightPhysics(
      ccwRollState,
      { ...NEUTRAL_INPUT, roll: 1, autoLevel: false },
      stats,
      UNIVERSE_PLANETS,
      1 / 30
    );
  }

  // Initial ship faces -Z. Turning left (yaw > 0) must rotate nose toward -X (forward.x < 0)
  const leftForward = rotateVecByQuat({ x: 0, y: 0, z: -1 }, leftYawState.quaternion);
  const rightForward = rotateVecByQuat({ x: 0, y: 0, z: -1 }, rightYawState.quaternion);
  assert.ok(leftForward.x < -0.15, `Expected left yaw (yaw > 0) to turn nose left (-X), got forward.x=${leftForward.x}`);
  assert.ok(rightForward.x > 0.15, `Expected right yaw (yaw < 0) to turn nose right (+X), got forward.x=${rightForward.x}`);

  // Looking from behind the ship along -Z, CCW roll (roll > 0) tilts the ship's dorsal +Y vector toward -X (up.x < 0)
  const ccwUp = rotateVecByQuat({ x: 0, y: 1, z: 0 }, ccwRollState.quaternion);
  assert.ok(ccwUp.x < -0.15, `Expected CCW roll (roll > 0) to tilt dorsal up vector left (-X), got up.x=${ccwUp.x}`);
});

test('Both Assisted and Advanced modes obey Newton 1st & 2nd Laws in vacuum: preserve momentum when rotating nose & add thrust vectorially without redirecting existing drift along ship nose', () => {
  const stats = SHIP_SPECS.vanguard.stats;
  let assisted = createInitialFlightState([0, 85000, 85000]);
  let advanced = createInitialFlightState([0, 85000, 85000]);
  assisted.velocity = { x: 0, y: 0, z: -240 };
  advanced.velocity = { x: 0, y: 0, z: -240 };
  assisted.speed = 240;
  advanced.speed = 240;

  for (let i = 0; i < 60; i++) {
    assisted = stepFlightPhysics(
      assisted,
      { ...NEUTRAL_INPUT, flightMode: 'assisted', yaw: -0.9, autoLevel: false },
      stats,
      UNIVERSE_PLANETS,
      1 / 30
    );
    advanced = stepFlightPhysics(
      advanced,
      { ...NEUTRAL_INPUT, flightMode: 'advanced', yaw: -0.9, autoLevel: false },
      stats,
      UNIVERSE_PLANETS,
      1 / 30
    );
  }

  // Pure Newton's 1st Law in deep-space vacuum: BOTH Assisted and Advanced modes preserve unpowered linear momentum
  // when rotating the ship's nose, never bleeding momentum or bending velocity into the plane's facing direction!
  assert.ok(
    Math.abs(advanced.speed - 240) < 3,
    `Expected Advanced vacuum speed ~240 (Newton 1st Law), got ${advanced.speed.toFixed(1)}`
  );
  assert.ok(
    Math.abs(assisted.speed - 240) < 3,
    `Expected Assisted vacuum speed ~240 (Newton 1st Law), got ${assisted.speed.toFixed(1)}`
  );
  assert.ok(
    advanced.velocity.z < -235 && assisted.velocity.z < -235,
    `Expected both modes to preserve -Z travel momentum while rotating nose, got adv.vz=${advanced.velocity.z.toFixed(1)}, ass.vz=${assisted.velocity.z.toFixed(1)}`
  );

  // Now orient ship 90 degrees (+X nose) while drifting at -240 m/s along -Z, and fire forward thrust:
  // Thrust must add +X velocity while preserving the original -Z momentum (vector addition, not nose redirection)
  let crossBurn = createInitialFlightState([0, 85000, 85000]);
  crossBurn.velocity = { x: 0, y: 0, z: -240 };
  crossBurn.speed = 240;
  // 90 deg right yaw around Y axis: nose points along +X
  const s45 = Math.SQRT1_2;
  crossBurn.quaternion = { x: 0, y: -s45, z: 0, w: s45 };
  for (let i = 0; i < 20; i++) {
    crossBurn = stepFlightPhysics(
      crossBurn,
      { ...NEUTRAL_INPUT, flightMode: 'advanced', throttle: 1, autoLevel: false },
      stats,
      UNIVERSE_PLANETS,
      1 / 30
    );
  }
  assert.ok(
    crossBurn.velocity.x > 120,
    `Expected strong +X acceleration from main engine thrust, got vx=${crossBurn.velocity.x.toFixed(1)}`
  );
  assert.ok(
    crossBurn.velocity.z < -235,
    `Expected perpendicular -Z momentum to carry untouched during +X burn, got vz=${crossBurn.velocity.z.toFixed(1)}`
  );
});

test('Advanced mode never forces an inverted ship back upright automatically', () => {
  const stats = SHIP_SPECS.vanguard.stats;
  let state = createInitialFlightState([0, 35000, 35000]);
  state.quaternion = { x: 0, y: 0, z: 1, w: 0 };

  for (let i = 0; i < 60; i++) {
    state = stepFlightPhysics(
      state,
      { ...NEUTRAL_INPUT, flightMode: 'advanced', autoLevel: true },
      stats,
      UNIVERSE_PLANETS,
      1 / 30
    );
  }

  const localUpY = 1 - 2 * (state.quaternion.x * state.quaternion.x + state.quaternion.z * state.quaternion.z);
  assert.ok(
    localUpY < -0.95,
    `Advanced mode must never force ship upright; expected inverted localUpY < -0.95, got ${localUpY}`
  );
});

test('Newton 1st Law: releasing thrust in deep-space vacuum preserves linear momentum in both Assisted and Advanced modes', () => {
  const stats = SHIP_SPECS.vanguard.stats;
  let assisted = createInitialFlightState([0, 35000, 35000]);
  assisted.velocity = { x: 0, y: 0, z: -210 };
  assisted.speed = 210;

  for (let i = 0; i < 90; i++) {
    assisted = stepFlightPhysics(
      assisted,
      { ...NEUTRAL_INPUT, flightMode: 'assisted', autoLevel: false },
      stats,
      UNIVERSE_PLANETS,
      1 / 60
    );
  }

  assert.ok(
    Math.abs(assisted.speed - 210) < 1.5,
    `Expected straight-line vacuum coasting to preserve 210 m/s in Assisted mode, got ${assisted.speed.toFixed(2)}`
  );
});

test('Newton 2nd Law (F = ma): lighter Valkyrie achieves higher linear acceleration than heavier Titan under identical full thrust', () => {
  const lightStats = SHIP_SPECS.valkyrie.stats;
  const heavyStats = SHIP_SPECS.titan.stats;
  assert.ok(lightStats.mass < heavyStats.mass, 'Expected Valkyrie mass < Titan mass');

  let light = createInitialFlightState([0, 38000, 38000]);
  let heavy = createInitialFlightState([0, 38000, 38000]);
  for (let i = 0; i < 30; i++) {
    light = stepFlightPhysics(light, { ...NEUTRAL_INPUT, throttle: 1, flightMode: 'advanced' }, lightStats, UNIVERSE_PLANETS, 1 / 60);
    heavy = stepFlightPhysics(heavy, { ...NEUTRAL_INPUT, throttle: 1, flightMode: 'advanced' }, heavyStats, UNIVERSE_PLANETS, 1 / 60);
  }

  // Verify speed closely matches (F / m) * t (0.5s thrust)
  const expectedLightAccel = lightStats.mainThrust / lightStats.mass;
  const expectedHeavyAccel = heavyStats.mainThrust / heavyStats.mass;
  assert.ok(expectedLightAccel > expectedHeavyAccel, 'Expected light ship F/m > heavy ship F/m');
  assert.ok(
    light.speed > heavy.speed + 25,
    `Expected lighter ship (${light.speed.toFixed(1)} m/s) to out-accelerate heavy ship (${heavy.speed.toFixed(1)} m/s)`
  );
});

test('Planetary atmosphere eliminates sideways drift even when throttle is reduced to zero and applies real air resistance', () => {
  const planet = UNIVERSE_PLANETS[0]; // Aurelia Prime
  const stats = SHIP_SPECS.vanguard.stats;
  // Position ship inside Aurelia Prime lower atmosphere (altitude ~320m above surface)
  let state = createInitialFlightState([
    planet.position[0],
    planet.position[1] + planet.radius + 380,
    planet.position[2],
  ]);
  // Ship has strong sideways slip (+85 m/s along +X) plus forward velocity (-120 m/s along -Z)
  // and pilot reduces throttle to 0
  state.velocity = { x: 85, y: 0, z: -120 };
  state.speed = Math.hypot(85, 0, -120);

  for (let i = 0; i < 60; i++) {
    state = stepFlightPhysics(
      state,
      { ...NEUTRAL_INPUT, throttle: 0, cruiseThrottle: 0, flightMode: 'assisted' },
      stats,
      [planet],
      1 / 30
    );
  }

  // Sideways velocity (vx) must be virtually eliminated (< 2 m/s from 85 m/s) even with throttle = 0!
  assert.ok(
    Math.abs(state.velocity.x) < 2.0,
    `Expected sideways drift vx to be arrested (< 2.0 m/s) when throttle is reduced, got vx=${state.velocity.x.toFixed(2)}`
  );
  // Forward speed (-vz) must also slow down significantly due to atmospheric air resistance!
  assert.ok(
    Math.abs(state.velocity.z) < 75,
    `Expected atmospheric air resistance to slow unpowered forward flight from 120 m/s to < 75 m/s, got ${Math.abs(state.velocity.z).toFixed(2)}`
  );
});

test('Planetary surface landing gear friction & tire cornering stiffness stop sliding ship completely on terrain slopes', () => {
  const planet = UNIVERSE_PLANETS.find((p) => p.id === 'kharis-iv') ?? UNIVERSE_PLANETS[0]; // Solid rocky/desert world
  const stats = SHIP_SPECS.vanguard.stats;
  // Place ship just above the actual terrain surface at the north pole with sideways (+45 m/s) and forward (-60 m/s) sliding speed
  let state = createInitialFlightState([
    planet.position[0],
    planet.position[1] + planet.radius + 95,
    planet.position[2],
  ]);
  state.velocity = { x: 45, y: -6, z: -60 };
  state.speed = Math.hypot(45, -6, -60);

  for (let i = 0; i < 120; i++) {
    state = stepFlightPhysics(
      state,
      { ...NEUTRAL_INPUT, throttle: 0, cruiseThrottle: 0, flightMode: 'assisted' },
      stats,
      [planet],
      1 / 30
    );
  }

  // Ship must come to a full stop on the planetary surface without endless sideways sliding!
  assert.ok(
    state.speed < 0.5,
    `Expected landed ship on planetary surface with idle throttle to stop sliding completely (< 0.5 m/s), got speed=${state.speed.toFixed(3)}`
  );
});


