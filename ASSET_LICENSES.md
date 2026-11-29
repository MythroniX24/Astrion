# ASTRION — Asset Licenses & Attribution

All 3D models, textures, shaders, UI iconography, and audio synthesis in **ASTRION** are 100% procedurally generated in TypeScript/GLSL at runtime with zero third-party binary media assets, zero external `.glb`/`.gltf` downloads, and zero external texture files.

| Asset Category | Source / Generation Method | License |
|---|---|---|
| Spacecraft 3D Models (Vanguard, Valkyrie, Titan, Phantom) | Programmatically built in `/src/ships/` using Three.js `BufferGeometry`, `ExtrudeGeometry`, `LatheGeometry`, and `InstancedMesh` | Project Source (Apache-2.0) |
| Space Stations & Asteroid Belts | Programmatically built in `/src/world/` | Project Source (Apache-2.0) |
| Procedural Planets, Atmospheres & Rings | Programmatically generated in `/src/planets/` via Cube-Sphere Quadtree LOD and custom GLSL | Project Source (Apache-2.0) |
| PBR Hull, Armor, Solar & Rock Micro-Detail Textures | Generated in-memory via HTML5 `<canvas>` in `/src/ships/materials/proceduralTextures.ts` | Project Source (Apache-2.0) |
| Sound Effects (Thrusters, Plasma Cannons, Impacts, Explosions, Chimes) | Real-time Web Audio API synthesis in `/src/audio/soundEngine.ts` | Project Source (Apache-2.0) |
| UI Emblem & HUD Reticle/Icons | Inline custom SVG vectors in `/src/ui/` | Project Source (Apache-2.0) |
| Typography (`Oxanium`, `Plus Jakarta Sans`, `JetBrains Mono`) | Google Fonts CSS stylesheet | SIL Open Font License 1.1 |
| Open-Source Runtime Libraries | Three.js (MIT), React (MIT), Express (MIT), ws (MIT), Firebase JS SDK (Apache-2.0), Tailwind CSS (MIT) | Respective OSI Licenses |
