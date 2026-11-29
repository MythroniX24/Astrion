import assert from 'node:assert/strict';
import test from 'node:test';
import { computeDamageFeedback } from './damageFeedback';

test('computeDamageFeedback stays completely calm at healthy hull (>= 75%) with no hit impact', () => {
  const full = computeDamageFeedback(100, 0);
  const healthy = computeDamageFeedback(75, 0);

  assert.equal(full.severity, 0);
  assert.equal(full.cameraShakeAmp, 0);
  assert.equal(full.chromaticOffset, 0);
  assert.equal(full.hudChromaPx, 0);
  assert.equal(full.hudShakePx, 0);
  assert.equal(full.vignetteOpacity, 0);

  assert.equal(healthy.severity, 0);
  assert.equal(healthy.chromaticOffset, 0);
});

test('computeDamageFeedback intensifies shake and chromatic aberration monotonically as hull drops', () => {
  const hull60 = computeDamageFeedback(60, 0);
  const hull40 = computeDamageFeedback(40, 0);
  const hull20 = computeDamageFeedback(20, 0);
  const hull5 = computeDamageFeedback(5, 0);

  assert.ok(hull60.severity > 0 && hull60.chromaticOffset > 0);
  assert.ok(hull40.severity > hull60.severity);
  assert.ok(hull20.severity > hull40.severity);
  assert.ok(hull5.severity > hull20.severity);

  assert.ok(hull40.cameraShakeAmp > hull60.cameraShakeAmp);
  assert.ok(hull20.cameraShakeAmp > hull40.cameraShakeAmp);
  assert.ok(hull5.cameraShakeAmp > hull20.cameraShakeAmp);

  assert.ok(hull40.chromaticOffset > hull60.chromaticOffset);
  assert.ok(hull20.chromaticOffset > hull40.chromaticOffset);
  assert.ok(hull5.chromaticOffset > hull20.chromaticOffset);

  assert.ok(hull20.hudChromaPx > hull40.hudChromaPx);
  assert.ok(hull5.hudShakePx > hull20.hudShakePx);
  assert.ok(hull5.pulseDurationMs < hull40.pulseDurationMs);
});

test('computeDamageFeedback spikes immediately on combat hit impact even at full hull', () => {
  const hitAtFull = computeDamageFeedback(100, 0.9);
  assert.ok(hitAtFull.severity > 0.7);
  assert.ok(hitAtFull.chromaticOffset > 0.005);
  assert.ok(hitAtFull.cameraShakeAmp > 0.2);
  assert.ok(hitAtFull.hudChromaPx >= 2.5);
});
