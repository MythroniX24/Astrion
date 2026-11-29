import assert from 'node:assert/strict';
import test from 'node:test';
import { SHIP_SPECS } from '../constants/ships.ts';
import { UNIVERSE_PLANETS } from '../constants/universe.ts';
import {
  createInitialFlightState,
  MIN_AIRBORNE_CLEARANCE,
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
  let state = createInitialFlightState([0, 400, 400]);
  const stats = SHIP_SPECS.vanguard.stats;

  // Normal forward thrust for 1.5s
  for (let i = 0; i < 45; i++) {
    state = stepFlightPhysics(state, { ...NEUTRAL_INPUT, throttle: 1 }, stats, UNIVERSE_PLANETS, 1 / 30);
  }
  const cruiseSpeed = state.speed;
  assert.ok(cruiseSpeed > 150, `Expected cruise speed > 150, got ${cruiseSpeed}`);
  assert.ok(cruiseSpeed <= stats.maxSpeed + 5);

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
  let state = createInitialFlightState([0, 400, 400]);
  state.velocity = { x: 0, y: 0, z: -260 };
  state.speed = 260;

  const stats = SHIP_SPECS.vanguard.stats;
  for (let i = 0; i < 30; i++) {
    state = stepFlightPhysics(state, { ...NEUTRAL_INPUT, brake: true }, stats, UNIVERSE_PLANETS, 1 / 30);
  }
  assert.ok(state.speed < 40, `Expected braked speed < 40, got ${state.speed}`);
});

test('airborne surface collision cushion prevents planetary landing or terrain clipping', () => {
  const planet = UNIVERSE_PLANETS[0]; // Aurelia Prime
  // Spawn right above planet surface diving straight downward toward planet center
  let state = createInitialFlightState([
    planet.position[0],
    planet.position[1] + planet.radius + 75,
    planet.position[2],
  ]);
  state.velocity = { x: 0, y: -220, z: 0 };

  const stats = SHIP_SPECS.vanguard.stats;
  let triggeredWarning = false;

  for (let i = 0; i < 60; i++) {
    state = stepFlightPhysics(state, NEUTRAL_INPUT, stats, [planet], 1 / 30);
    if (state.surfaceWarning) triggeredWarning = true;
    assert.ok(
      state.surfaceAltitude >= MIN_AIRBORNE_CLEARANCE - 0.01,
      `Ship breached airborne floor: altitude=${state.surfaceAltitude}`
    );
  }

  assert.ok(triggeredWarning, 'Expected low-altitude airborne cushion warning to trigger');
  assert.ok(state.velocity.y > -20, 'Airborne cushion should arrest downward plunge');
});

test('full 6DOF directional strafing, reverse thrust, and vertical RCS operate independently', () => {
  const stats = SHIP_SPECS.vanguard.stats;
  let state = createInitialFlightState([0, 4000, 4000]);
  state.velocity = { x: 0, y: 0, z: 0 };

  // Strafe right + climb up + reverse backward simultaneously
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
  let state = createInitialFlightState([0, 4000, 4000]);

  // Execute a continuous 360-degree pitch + roll + yaw barrel loop with 75% cruise throttle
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
  assert.ok(state.speed > 140, `Cruise throttle 75% should maintain strong speed, got ${state.speed}`);
});

