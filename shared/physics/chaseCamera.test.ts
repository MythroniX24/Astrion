import assert from 'node:assert/strict';
import test from 'node:test';
import { UNIVERSE_PLANETS } from '../constants/universe';
import { samplePlanetSurfaceRadius } from '../math/noise';
import {
  createInitialChaseCameraState,
  stepHybridChaseCamera,
  type HybridChaseCameraInput,
} from './chaseCamera';

function baseInput(overrides: Partial<HybridChaseCameraInput> = {}): HybridChaseCameraInput {
  return {
    shipPos: { x: 0, y: 20, z: 0 },
    shipQuat: { x: 0, y: 0, z: 0, w: 1 },
    shipVel: { x: 0, y: 0, z: -80 },
    speed: 80,
    maxSpeed: 290,
    boostSpeed: 480,
    isBoosting: false,
    yawInput: 0,
    pitchInput: 0,
    strafeX: 0,
    strafeY: 0,
    turnIntensity: 0,
    visualBankRad: 0,
    surfaceAltitude: 2000,
    atmosphereFactor: 0,
    inAtmosphere: false,
    lockedTargetPos: null,
    manualOrbitActive: false,
    orbitDeltaYaw: 0,
    orbitDeltaPitch: 0,
    isCompactViewport: false,
    planets: [],
    obstacleSpheres: [],
    ...overrides,
  };
}

test('hybrid chase camera pulls back and increases FOV smoothly during high speed and boost', () => {
  const startPos = { x: 0, y: 20, z: 0 };
  const startQuat = { x: 0, y: 0, z: 0, w: 1 };
  let cam = createInitialChaseCameraState(startPos, startQuat);

  for (let i = 0; i < 60; i++) {
    cam = stepHybridChaseCamera(cam, baseInput({ speed: 60, isBoosting: false }), 1 / 60);
  }
  const cruiseFov = cam.fov;
  const cruiseDist = cam.distance;

  for (let i = 0; i < 90; i++) {
    cam = stepHybridChaseCamera(cam, baseInput({ speed: 460, isBoosting: true }), 1 / 60);
  }
  assert.ok(cam.fov > cruiseFov + 8, `expected boost FOV increase, cruise=${cruiseFov}, boost=${cam.fov}`);
  assert.ok(cam.fov <= 78.1, `expected moderate non-distorted FOV <= 78°, got ${cam.fov}`);
  assert.ok(cam.distance > cruiseDist + 3.5, `expected boost pullback, cruise=${cruiseDist}, boost=${cam.distance}`);
});

test('hybrid chase camera avoids clipping through obstacles and planetary terrain', () => {
  const planet = UNIVERSE_PLANETS[0];
  const { surfaceRadius } = samplePlanetSurfaceRadius(
    0,
    1,
    0,
    planet.radius,
    planet.terrainHeight,
    planet.biome,
    planet.seed,
    planet.hasOcean
  );

  // Place ship low above north pole of planet, pitched up so camera offset wants to dip below surface
  const shipPos = {
    x: planet.position[0],
    y: planet.position[1] + surfaceRadius + 16,
    z: planet.position[2],
  };
  // Pitch up 45 deg so ship rear (+Z) points down into planet terrain
  const angle = Math.PI * 0.25;
  const shipQuat = { x: Math.sin(angle / 2), y: 0, z: 0, w: Math.cos(angle / 2) };

  let cam = createInitialChaseCameraState(shipPos, shipQuat);
  for (let i = 0; i < 45; i++) {
    cam = stepHybridChaseCamera(
      cam,
      baseInput({
        shipPos,
        shipQuat,
        surfaceAltitude: 16,
        atmosphereFactor: 0.9,
        inAtmosphere: true,
        planets: [planet],
      }),
      1 / 60
    );
  }

  const camDistFromPlanet = Math.hypot(
    cam.position.x - planet.position[0],
    cam.position.y - planet.position[1],
    cam.position.z - planet.position[2]
  );
  assert.ok(
    camDistFromPlanet >= surfaceRadius + 10,
    `camera clipped planet terrain! camDist=${camDistFromPlanet}, surface=${surfaceRadius}`
  );

  // Also check obstacle sphere pull-in right behind ship
  let camObs = createInitialChaseCameraState({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0, w: 1 });
  for (let i = 0; i < 45; i++) {
    camObs = stepHybridChaseCamera(
      camObs,
      baseInput({
        shipPos: { x: 0, y: 0, z: 0 },
        obstacleSpheres: [{ x: 0, y: 3, z: 12, radius: 5 }],
      }),
      1 / 60
    );
  }
  const obsDist = Math.hypot(camObs.position.x, camObs.position.y, camObs.position.z);
  assert.ok(obsDist < 12.5, `expected camera pull-in in front of obstacle, got dist=${obsDist}`);
});

test('hybrid chase camera smoothly tracks full 360-degree inverted rotation without flipping discontinuities', () => {
  let cam = createInitialChaseCameraState({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0, w: 1 });
  let prevUpY = cam.up.y;

  // Smoothly pitch through a complete 360° vertical loop in 120 steps
  for (let i = 1; i <= 120; i++) {
    const theta = (i / 120) * Math.PI * 2;
    const shipQuat = { x: Math.sin(theta / 2), y: 0, z: 0, w: Math.cos(theta / 2) };
    cam = stepHybridChaseCamera(
      cam,
      baseInput({ shipPos: { x: 0, y: 0, z: 0 }, shipQuat, pitchInput: 0.8 }),
      1 / 60
    );
    assert.ok(Number.isFinite(cam.position.x) && Number.isFinite(cam.up.y));
    assert.ok(
      Math.abs(cam.up.y - prevUpY) < 0.35,
      `abrupt camera flip detected at step ${i}: prevUpY=${prevUpY}, nextUpY=${cam.up.y}`
    );
    prevUpY = cam.up.y;
  }
});
