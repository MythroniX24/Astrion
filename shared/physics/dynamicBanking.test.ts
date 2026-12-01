import assert from 'node:assert/strict';
import test from 'node:test';
import {
  computeTargetBankDegrees,
  createInitialBankingState,
  MAX_VISUAL_BANK_DEG,
  stepDynamicBanking,
} from './dynamicBanking';

test('computeTargetBankDegrees stays calm for tiny micro-inputs and scales across 5-90° tiers', () => {
  assert.equal(computeTargetBankDegrees(0.02, 0.8, false), 0);

  const light = Math.abs(computeTargetBankDegrees(0.25, 0.85, false));
  assert.ok(light >= 5 && light <= 15, `expected light turn 5-15°, got ${light}`);

  const medium = Math.abs(computeTargetBankDegrees(0.5, 0.9, false));
  assert.ok(medium >= 15 && medium <= 35, `expected medium turn 15-35°, got ${medium}`);

  const sharp = Math.abs(computeTargetBankDegrees(0.78, 0.95, false));
  assert.ok(sharp >= 35 && sharp <= 60, `expected sharp turn 35-60°, got ${sharp}`);

  const extreme = Math.abs(computeTargetBankDegrees(1.0, 1.2, true));
  assert.ok(extreme >= 60 && extreme <= MAX_VISUAL_BANK_DEG, `expected extreme turn 60-90°, got ${extreme}`);
});

test('stepDynamicBanking smoothly banks into turns, respects 90° max cap, and returns cleanly to neutral', () => {
  let state = createInitialBankingState();

  // Hold extreme turn + boost for 1.5s
  for (let i = 0; i < 90; i++) {
    state = stepDynamicBanking(
      state,
      {
        yawInput: 1.0,
        yawRateNorm: 1.0,
        strafeX: 0,
        speedRatio: 1.3,
        isBoosting: true,
        manualRollActive: false,
      },
      1 / 60
    );
  }
  assert.ok(state.angleDeg >= 60 && state.angleDeg <= 90, `expected extreme bank 60..90°, got ${state.angleDeg}`);
  assert.ok(state.turnIntensity > 0.9);

  // Release turn input and let ship smoothly return to neutral over 2s
  for (let i = 0; i < 120; i++) {
    state = stepDynamicBanking(
      state,
      {
        yawInput: 0,
        yawRateNorm: 0,
        strafeX: 0,
        speedRatio: 0.7,
        isBoosting: false,
        manualRollActive: false,
      },
      1 / 60
    );
  }
  assert.ok(Math.abs(state.angleDeg) < 0.8, `expected neutral recovery near 0°, got ${state.angleDeg}`);
});

test('manual roll scales back automatic banking so it never fights deliberate barrel rolls', () => {
  let bankNormal = createInitialBankingState();
  let bankDuringRoll = createInitialBankingState();

  for (let i = 0; i < 45; i++) {
    bankNormal = stepDynamicBanking(
      bankNormal,
      { yawInput: 0.75, yawRateNorm: 0.75, strafeX: 0, speedRatio: 0.9, isBoosting: false, manualRollActive: false },
      1 / 60
    );
    bankDuringRoll = stepDynamicBanking(
      bankDuringRoll,
      { yawInput: 0.75, yawRateNorm: 0.75, strafeX: 0, speedRatio: 0.9, isBoosting: false, manualRollActive: true },
      1 / 60
    );
  }

  assert.ok(Math.abs(bankDuringRoll.angleDeg) < Math.abs(bankNormal.angleDeg) * 0.35);
});
