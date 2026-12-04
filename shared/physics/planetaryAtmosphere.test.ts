import test from 'node:test';
import assert from 'node:assert/strict';
import {
  evaluateHullPressureStress,
  generatePlanetaryAtmosphereProfile,
  sampleAtmosphereAtPosition,
} from './planetaryAtmosphere';
import { generatePlanetarySystem, AURELIA_DEFAULT_SEED } from '../universe/planetarySystemGenerator';
import type { PlanetConfig } from '../types/game';

const system = generatePlanetarySystem(AURELIA_DEFAULT_SEED);
const aurelia = system.planets.find((p) => p.id === 'aurelia-prime')!;
const pyros = system.planets.find((p) => p.id === 'pyros-v')!;
const kharis = system.planets.find((p) => p.id === 'kharis-iv')!;
const glaciem = system.planets.find((p) => p.id === 'glaciem-ix')!;
const zephyria = system.planets.find((p) => p.id === 'zephyria')!;
const borealis = system.planets.find((p) => p.id === 'borealis-viii')!;

const airlessMoon: PlanetConfig = {
  id: 'selene-barren',
  name: 'Selene Barren',
  sectorId: 'sector-core',
  biome: 'barren',
  planetClass: 'barren',
  seed: 777111,
  radius: 1500,
  terrainHeight: 160,
  position: [20000, 0, 20000],
  rotationSpeed: 0.001,
  gravity: 12,
  atmosphereRadius: 1550,
  atmosphereColor: '#000000',
  atmosphereDensity: 0,
  hasOcean: false,
  oceanColor: '#000000',
  hasClouds: false,
  cloudOpacity: 0,
  hasRings: false,
  ringInnerRadius: 0,
  ringOuterRadius: 0,
  ringColor: '#ffffff',
  description: 'Airless vacuum moon.',
  physical: {
    massEarth: 0.015,
    densityGcm3: 3.3,
    surfaceGravityMs2: 1.62,
    escapeVelocityMs: 240,
    rotationPeriodSec: 9000,
    axialTiltDeg: 1.5,
    atmosphericPressureAtm: 0,
    atmosphericComposition: 'Vacuum Exosphere',
    magneticFieldGauss: 0,
    geologicalActivity: 0.02,
    waterAvailability: 0,
    lavaActivity: 0,
    isGasOrIceGiant: false,
  },
};

test('every planet generates a unique deterministic atmospheric profile from physical properties', () => {
  const pA1 = generatePlanetaryAtmosphereProfile(aurelia);
  const pA2 = generatePlanetaryAtmosphereProfile(aurelia);
  assert.deepEqual(pA1, pA2, 'profile generation must be 100% deterministic');

  const pPyros = generatePlanetaryAtmosphereProfile(pyros);
  const pKharis = generatePlanetaryAtmosphereProfile(kharis);
  const pGlaciem = generatePlanetaryAtmosphereProfile(glaciem);
  const pZeph = generatePlanetaryAtmosphereProfile(zephyria);
  const pBorealis = generatePlanetaryAtmosphereProfile(borealis);

  assert.equal(pA1.hasAtmosphere, true);
  assert.notEqual(pA1.plasmaEntryColor, pPyros.plasmaEntryColor);
  assert.notEqual(pPyros.plasmaEntryColor, pZeph.plasmaEntryColor);
  assert.notEqual(pA1.molarMassKgMol, pZeph.molarMassKgMol);
  assert.ok(pPyros.molarMassKgMol > pA1.molarMassKgMol, 'CO2/SO2 atmosphere must have higher molar mass than N2/O2');
  assert.ok(pZeph.molarMassKgMol < pA1.molarMassKgMol, 'H2/He gas giant must have lower molar mass than N2/O2');
  assert.ok(pZeph.cloudLayers.length >= 2, 'gas giant must have multi-layer storm cloud decks');
  assert.ok(pA1.cloudLayers.length >= 1, 'earth-like world must have dynamic cloud decks');
  assert.notEqual(pKharis.categoryLabel, pGlaciem.categoryLabel);
  assert.notEqual(pBorealis.categoryLabel, pA1.categoryLabel);
});

test('airless barren worlds produce strictly zero pressure, density, clouds, wind, and turbulence', () => {
  const profile = generatePlanetaryAtmosphereProfile(airlessMoon);
  assert.equal(profile.hasAtmosphere, false);
  assert.equal(profile.cloudLayers.length, 0);
  assert.equal(profile.surfacePressureAtm, 0);
  assert.equal(profile.surfaceDensityKgM3, 0);
  assert.equal(profile.windBaseSpeedMs, 0);

  const sample = sampleAtmosphereAtPosition(
    { x: airlessMoon.position[0], y: airlessMoon.position[1] + airlessMoon.radius + 20, z: airlessMoon.position[2] },
    airlessMoon,
    12.5
  );
  assert.equal(sample.hasAtmosphere, false);
  assert.equal(sample.inAtmosphere, false);
  assert.equal(sample.pressureAtm, 0);
  assert.equal(sample.densityKgM3, 0);
  assert.equal(sample.atmosphereFactor, 0);
  assert.equal(sample.cloudImmersion, 0);
  assert.equal(sample.windSpeedMs, 0);
  assert.equal(sample.turbulenceAccel.x, 0);
});

test('hydrostatic pressure, density, and temperature decrease monotonically with altitude', () => {
  const low = sampleAtmosphereAtPosition(
    { x: aurelia.position[0], y: aurelia.position[1] + aurelia.radius + 40, z: aurelia.position[2] },
    aurelia,
    5
  );
  const mid = sampleAtmosphereAtPosition(
    { x: aurelia.position[0], y: aurelia.position[1] + aurelia.radius + 420, z: aurelia.position[2] },
    aurelia,
    5
  );
  const vacuum = sampleAtmosphereAtPosition(
    { x: aurelia.position[0], y: aurelia.position[1] + aurelia.atmosphereRadius + 150, z: aurelia.position[2] },
    aurelia,
    5
  );

  assert.equal(low.inAtmosphere, true);
  assert.equal(mid.inAtmosphere, true);
  assert.equal(vacuum.inAtmosphere, false);
  assert.ok(low.pressureAtm > mid.pressureAtm, 'pressure must decrease with altitude');
  assert.ok(low.densityKgM3 > mid.densityKgM3, 'density must decrease with altitude');
  assert.ok(low.ambientTempK >= mid.ambientTempK, 'tropospheric temperature must cool with altitude');
  assert.equal(vacuum.pressureAtm, 0);
  assert.equal(vacuum.densityKgM3, 0);
});

test('cloud immersion rises inside cloud deck altitude band and clears below cloud base', () => {
  const profile = generatePlanetaryAtmosphereProfile(aurelia);
  const deck = profile.cloudLayers[0];
  assert.ok(deck, 'Aurelia Prime must have at least one cloud deck');
  const midCloudAlt = 0.5 * (deck.altitudeMin + deck.altitudeMax);

  const inside = sampleAtmosphereAtPosition(
    { x: aurelia.position[0], y: aurelia.position[1] + aurelia.radius + midCloudAlt, z: aurelia.position[2] },
    aurelia,
    10
  );
  const below = sampleAtmosphereAtPosition(
    { x: aurelia.position[0], y: aurelia.position[1] + aurelia.radius + 45, z: aurelia.position[2] },
    aurelia,
    10
  );

  assert.ok(inside.cloudImmersion > 0.1, `expected cloud immersion > 0.1 inside deck, got ${inside.cloudImmersion}`);
  assert.equal(inside.activeCloudLayerName, deck.name);
  assert.equal(below.cloudImmersion, 0, 'below cloud base must have zero cloud immersion');
  assert.ok(below.visibilityMeters > inside.visibilityMeters, 'visibility must clear when exiting below cloud base');
});

test('surface wind smoothly attenuates to zero near ground so parked ships do not slide', () => {
  const ground = sampleAtmosphereAtPosition(
    { x: aurelia.position[0], y: aurelia.position[1] + aurelia.radius + 5, z: aurelia.position[2] },
    aurelia,
    12,
    aurelia.radius
  );
  const aloft = sampleAtmosphereAtPosition(
    { x: aurelia.position[0], y: aurelia.position[1] + aurelia.radius + 320, z: aurelia.position[2] },
    aurelia,
    12,
    aurelia.radius
  );

  assert.equal(ground.windSpeedMs, 0, 'ground wind must taper to 0 so parked spacecraft stay stationary');
  assert.ok(aloft.windSpeedMs > 1.0, `aloft wind should be active (>1 m/s), got ${aloft.windSpeedMs}`);
});

test('pressure structural stress does not damage ships in normal 1 atm flight and differentiates ship armor', () => {
  const normal = evaluateHullPressureStress('valkyrie', 1.04, 42);
  assert.equal(normal.structuralDamagePerSec, 0);
  assert.ok(normal.stressRatio < 0.25);

  const deepCrushValkyrie = evaluateHullPressureStress('valkyrie', 22, 60);
  const deepCrushTitan = evaluateHullPressureStress('titan', 22, 60);
  assert.ok(deepCrushValkyrie.structuralDamagePerSec > 0, 'lightweight interceptor should take crush damage at 22 atm');
  assert.equal(deepCrushTitan.structuralDamagePerSec, 0, 'armored Titan gunship should withstand 22 atm safely');
});
