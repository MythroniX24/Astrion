# ASTRION — Development Plan & Architecture

## 1. Architecture Overview

ASTRION uses a clean modular architecture shared between the WebGL2 client and the authoritative Node.js WebSocket server:

- `/shared/` — Pure, deterministic TypeScript modules imported by both client and server:
  - `types/game.ts`: All domain types, HUD snapshots, and WebSocket message schemas.
  - `constants/ships.ts`: 4 spacecraft specifications and 5 cosmetic liveries.
  - `constants/universe.ts`: Deterministic sector manifest (`UNIVERSE_SEED = 20261128`) defining 6 planets, 3 space stations, 3 asteroid belts, and arena spawns.
  - `math/noise.ts`: Seeded Mulberry32 PRNG, 3D value noise, `fbm3D`, `ridged3D`, `craterField3D`, and unified `samplePlanetSurfaceRadius`.
  - `physics/flightPhysics.ts`: Pure quaternion 6DOF flight physics with gravity, atmospheric density, and airborne terrain clearance floor (`MIN_AIRBORNE_CLEARANCE = 22`).
- `/src/ships/` — 100% programmatic Three.js ship modeling:
  - `materials/proceduralTextures.ts` & `shipMaterials.ts`: Cached procedural hull panel/rivet, carbon weave, solar cell, and terrain micro-bump CanvasTextures + multi-material PBR sets.
  - `geometry/geometryBuilders.ts`: Custom lofted fuselage, airfoil swept wing, lathe thruster nozzle, beveled armor plate, and glass canopy builders.
  - `generators/buildSpaceship.ts`: Programmatic assembly of all 4 unique silhouettes (18+ structural assemblies, GLSL thruster plumes, `InstancedMesh` surface greebles, animated control surfaces).
  - `effects/shipEffects.ts`: Zero-GC pooled `InstancedMesh` engine particles, plasma bolts, explosions, and speed streaks.
- `/src/planets/` — Procedural Cube-Sphere Quadtree LOD planet engine:
  - `terrain/cubeSphereQuadtree.ts`: Spherified cube projection, outward-wound patches, downward crack-hiding edge skirts, hysteresis-guarded dynamic splitting/collapsing.
  - `biomes/biomeColors.ts`: Multi-band elevation/moisture/ridge/latitude shading for 6 biomes.
  - `atmosphere/atmosphereShader.ts` & `planetManager.ts`: Custom GLSL Fresnel/Rayleigh atmosphere shells, drifting cloud shells, oceans, and concentric planetary rings.
- `/src/world/` — Modular space stations (`buildSpaceStation.ts`) and 4-variant instanced asteroid belts (`asteroidField.ts`).
- `/src/engine/` — Master `AstrionEngine` (`astrionEngine.ts`) and sky/starfield/lighting rig (`spaceEnvironment.ts`), including software-WebGL detection and `fenceSync` frame pacing.
- `/src/ui/` — Full-viewport React Game Shell (`TitleOverlay`, `FlightHud`, `MobileTouchControls`, `HangarModal`, `SettingsModal`, `StatusModal`, `ErrorBoundary`).
- `/server.ts` — Express + Vite dev/prod middleware + authoritative `ws` multiplayer room server on port 3000.

## 2. Technical Notes & Deliberate Adaptations

- **Authoritative WebSocket Server (`ws`)**: Rather than introducing legacy decorator-based room libraries incompatible with TypeScript 7 + ESM, ASTRION implements a lightweight, strongly typed, server-authoritative WebSocket room manager directly on `ws` attached to the port 3000 HTTP server. It enforces fire-rate limits, bounds checking, server-side damage/shield/hull authority, match timers, and 20Hz state snapshots across `open-world`, `arena-ffa`, and `arena-tdm`.
- **Cloud Persistence (Firebase Auth + Cloud Firestore)**: Pilot profiles (`pilots/{uid}`) and global standings (`leaderboard/{uid}`) persist in Cloud Firestore with schema-validated `firestore.rules` (audited via `@firebase/eslint-plugin-security-rules`) and graceful localStorage guest fallback when unauthenticated.
- **Zero External 3D/Texture/Audio Assets**: Every geometry, texture, shader, and sound effect (Web Audio API procedural synthesizer) is generated in code, eliminating external 404 failures and minimizing initial bundle size.
