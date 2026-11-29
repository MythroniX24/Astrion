# ASTRION

**ASTRION** is a 3D multiplayer open-world space exploration and sci-fi combat game built for modern desktop and Android mobile browsers using Three.js, WebGL2, React, TypeScript, an authoritative WebSocket server, and Firebase Authentication + Cloud Firestore persistence.

## Core Features

- **100% Procedural Three.js Spacecraft Fleet**: Four genuinely distinct unlockable ships (**Vanguard**, **Valkyrie**, **Titan**, **Phantom**) constructed programmatically via custom lofted `BufferGeometry`, `ExtrudeGeometry`, `LatheGeometry`, `InstancedMesh` hull greebles, PBR procedural CanvasTextures, and custom GLSL thruster exhaust shaders, plus 5 unlockable cosmetic liveries.
- **Seamless Procedural Cube-Sphere Quadtree LOD Planets**: Six distinct planetary worlds (**Aurelia Prime**, **Kharis IV**, **Pyros V**, **Glaciem IX**, **Ferron-7**, **Zephyria**) spanning earth-like, desert, volcanic, ice, rocky cratered, and ringed gas-giant biomes with crack-free edge skirts, drifting cloud decks, oceans, concentric ring shaders, and Rayleigh/Fresnel atmospheric scattering.
- **Hybrid 6DOF Flight & Airborne Surface Cushion**: Smooth quaternion flight physics with boost, inertial drift, braking, auto-level assist, planetary gravity, atmospheric transitions, and an automatic airborne surface lift cushion (no planetary landing or terrain clipping).
- **Real-Time Multiplayer & AI Combat Drones**: Authoritative WebSocket room server (`Open World`, `Arena FFA`, `Arena TDM`) synchronized across connected pilots alongside three distinct AI drone archetypes (`chaser`, `flanker`, `gunboat`).
- **Cloud Progression & Leaderboard**: Optional Google Sign-In via Firebase Auth with Cloud Firestore persistence for XP, Credits, ship/livery unlocks, discovered locations, and fleet leaderboard standings (with automatic local guest fallback).
- **Desktop & Android Mobile Ready**: Full keyboard + mouse flight controls on desktop and responsive multi-touch virtual joystick, aim pad, and tactile Fire/Boost/Brake/Auto-Level buttons on mobile viewports.

## Controls

| Action | Desktop | Android / Touch |
|---|---|---|
| Thrust & Yaw | `W / A / S / D` or Arrow Keys | Left Virtual Joystick |
| Pitch & Aim | Drag Mouse or `I / K` | Right Aim Pad |
| Roll | `Q / E` | Auto-Level Assist |
| Afterburner Boost | `Shift` | `BOOST` Button |
| Air Brake | `Ctrl` or `C` | `BRAKE` Button |
| Fire Plasma Cannons | `Space` or Left Click | `FIRE` Button |
| Toggle Auto-Level | `L` | `LVL` Button |
| Hangar & Planet Hyper-Jump | `H` | Top-Right Hangar Icon |
| Settings | `G` | Top-Right Settings Icon |
| Mute Audio | `M` | Top-Right Audio Icon |
| Pause / Resume | `P` or `Esc` | Top-Right Pause Icon |

## Running Locally

```bash
npm install
npm run dev
```

The unified Express + Vite + WebSocket server runs on `http://localhost:3000`.

### Automated Verification

```bash
npx tsx --test shared/math/noise.test.ts shared/physics/flightPhysics.test.ts src/planets/terrain/cubeSphereQuadtree.test.ts
npm run lint
npm run build
```
