# ASTRION — Changelog

## v1.0.0 — Initial Production Release

- Implemented 100% programmatic Three.js spacecraft modeling pipeline with 4 distinct ship classes (`Vanguard`, `Valkyrie`, `Titan`, `Phantom`), 5 unlockable cosmetic liveries, procedural PBR CanvasTextures, custom GLSL exhaust plumes, and instanced greebles.
- Implemented Cube-Sphere Quadtree LOD planetary terrain engine with outward-wound faces, crack-free downward edge skirts, 6 planetary biomes, oceans, drifting cloud shells, Rayleigh/Fresnel atmospheric shaders, and concentric planetary rings.
- Implemented hybrid 6DOF arcade-inertia flight physics with boost, braking, auto-level assist, planetary gravity, atmospheric transitions, and an airborne terrain collision cushion (no planetary landing).
- Added 3 modular rotating space stations, 3 instanced multi-variant asteroid belts, and 3 distinct AI combat drone archetypes.
- Built unified Express + Vite + authoritative `ws` multiplayer server on port 3000 supporting `Open World`, `Arena FFA`, and `Arena TDM` rooms.
- Integrated Firebase Authentication (Google Sign-In) and Cloud Firestore persistence for pilot progression, unlocks, discoveries, and fleet leaderboard with ESLint-validated `firestore.rules`.
- Built responsive desktop and Android touch UI (`TitleOverlay`, `FlightHud`, `MobileTouchControls`, `HangarModal`, `SettingsModal`, `StatusModal`).
- Added automated `node:test` unit tests covering deterministic noise, 6DOF flight physics & airborne cushion, and Cube-Sphere Quadtree LOD geometry.
