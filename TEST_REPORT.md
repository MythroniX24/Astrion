# ASTRION — Verification & Test Report

## 1. Automated Unit Tests (`node:test` via `tsx --test`)

Command:
```bash
npx --yes tsx --test shared/math/noise.test.ts shared/physics/flightPhysics.test.ts src/planets/terrain/cubeSphereQuadtree.test.ts
```

| Test Suite | Tests | Result | Verified Invariants |
|---|---|---|---|
| `shared/math/noise.test.ts` | 3 / 3 | PASS | Mulberry32 PRNG determinism; finite bounded `noise3D`/`fbm3D`/`ridged3D`/`craterField3D`; deterministic surface elevation across all 6 biomes |
| `shared/physics/flightPhysics.test.ts` | 3 / 3 | PASS | Forward thrust & boost kinematics + boost energy consumption; braking deceleration; airborne surface collision cushion keeping altitude `>= MIN_AIRBORNE_CLEARANCE` (no planetary landing/clipping) |
| `src/planets/terrain/cubeSphereQuadtree.test.ts` | 3 / 3 | PASS | Spherified cube projection unit-length accuracy; finite geometry & radially outward normals on all 6 cube faces; dynamic quadtree LOD subdivision near camera and collapse on retreat |

**Total**: 9 passed, 0 failed.

## 2. Static Checks, Build & Security Rules Audit

- **TypeScript Lint (`npm run lint` / `tsc --noEmit`)**: PASS (0 errors).
- **Production Build (`npm run build`)**: PASS (Vite bundle compiled cleanly).
- **Firestore Security Rules (`npx eslint DRAFT_firestore.rules` -> deployed `firestore.rules`)**: PASS (0 security rule warnings/errors; owner-scoped pilot writes, verified-email requirement, strict schema validation, and non-PII public leaderboard isolation).
- **API & WebSocket Server (`/api/health` on port 3000)**: PASS (`{"status":"ok","service":"astrion-server","universeSeed":20261128}`).

## 3. Headless Chromium Visual & Interactive Verification (`playwright-cli`)

- **Round 1 Critique & Fixes Applied**:
  1. Fixed ocean-planet seabed depth in `cubeSphereQuadtree.ts` so underwater basins sit strictly below the ocean sphere (eliminating ocean Z-fighting diamonds).
  2. Converted sRGB biome colors to linear RGB in `biomeColors.ts` for rich planetary terrain contrast.
  3. Replaced inverted `BackSide` atmosphere Fresnel curve with soft horizon-peaking Rayleigh scatter so the outer vacuum edge fades smoothly to zero.
  4. Inverted thruster plume cone UV gradient (`1.0 - vUv.y`) so plasma exhaust glows brightest at the nozzle throat and tapers smoothly aft.
  5. Spread the 6 planets across wide 360-degree orbital bearings and refined the Title Showcase 3/4 hero camera.
- **Round 2 Verification (`1440x900` Desktop & `844x390` Mobile Landscape)**:
  - Title Showcase (`document.body.dataset.state === 'title'`): Live 3D ship, Aurelia Prime, Astrion Citadel, and ringed Zephyria render cleanly with zero console errors (`Errors: 0, Warnings: 0`).
  - Launch & Flight (`playing`): `WASD` + `Shift` + `Space` flight, target lock reticle on AI combat drones, shield/hull HUD, circular radar, and speedometer verified.
  - Hangar & Planet Hyper-Jump (`H`): Modal pauses simulation cleanly (`paused`), displays all 4 ships & 5 liveries, and Hyper-Jump transports the player into low orbital flight with location discovery XP/Credits awards.
  - Mobile Landscape Touch Layout (`844x390`): Detected overlap between desktop bottom-corner radar/speedometer and mobile touch pads; resolved cleanly by yielding bottom-corner desktop gauges whenever touch controls are active.
