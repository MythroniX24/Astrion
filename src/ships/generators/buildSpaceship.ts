import * as THREE from 'three';
import type { LiveryId, QualityLevel, ShipId } from '../../../shared/types/game';
import {
  createBeveledPlateGeometry,
  createCanopyGeometry,
  createEngineNozzleGeometry,
  createLoftedFuselageGeometry,
  createSweptWingGeometry,
  type FuselageStation,
} from '../geometry/geometryBuilders';
import { createShipMaterials, type ShipMaterialSet } from '../materials/shipMaterials';

export interface SpaceshipBuildResult {
  root: THREE.Group;
  materials: ShipMaterialSet;
  engineAnchors: THREE.Vector3[];
  weaponAnchors: THREE.Vector3[];
  exhaustPlumes: THREE.Mesh[];
  thrusterLight: THREE.PointLight | null;
  animatedParts: {
    ailerons: THREE.Object3D[];
    rotors: THREE.Object3D[];
  };
  updateAnimation: (
    time: number,
    throttle: number,
    boosting: boolean,
    rollInput: number,
    pitchInput: number
  ) => void;
  dispose: () => void;
}

function createPlumeMaterial(colorHex: string): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uIntensity: { value: 1.0 },
      uColor: { value: new THREE.Color(colorHex) },
    },
    vertexShader: `
      varying vec2 vUv;
      varying vec3 vNormalDir;
      varying vec3 vViewDir;
      uniform float uTime;
      uniform float uIntensity;
      void main() {
        vUv = uv;
        vec3 pos = position;
        float wobble = sin(pos.z * 7.5 - uTime * 34.0) * 0.032 * (1.0 - uv.y) * uIntensity;
        pos.x += wobble;
        pos.y += cos(pos.z * 6.5 - uTime * 29.0) * 0.032 * (1.0 - uv.y) * uIntensity;
        vec4 mvPos = modelViewMatrix * vec4(pos, 1.0);
        vNormalDir = normalize(normalMatrix * normal);
        vViewDir = normalize(-mvPos.xyz);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: `
      varying vec2 vUv;
      varying vec3 vNormalDir;
      varying vec3 vViewDir;
      uniform float uTime;
      uniform float uIntensity;
      uniform vec3 uColor;
      void main() {
        float t = 1.0 - vUv.y; // 1.0 at nozzle exit -> 0.0 at rear plume tip
        float pulse = 0.92 + 0.08 * sin(uTime * 38.0 - t * 18.0);
        float ndotv = abs(dot(normalize(vNormalDir), normalize(vViewDir)));
        float edgeSoft = 0.36 + 0.64 * pow(ndotv, 0.75);
        // Vibrant deep electric blue tail -> neon cyan mid-jet -> concentrated hot nozzle core
        vec3 outerBlue = vec3(0.03, 0.28, 1.0);
        vec3 midCyan = mix(outerBlue, vec3(0.08, 0.78, 1.0), smoothstep(0.25, 0.78, t));
        vec3 hotCore = mix(midCyan, vec3(0.78, 0.97, 1.0), pow(t, 4.2));
        float alpha = pow(t, 1.48) * smoothstep(0.0, 0.16, t) * edgeSoft * clamp(uIntensity * 0.72, 0.45, 0.92) * pulse;
        gl_FragColor = vec4(hotCore * (1.02 + min(uIntensity, 1.4) * 0.28), clamp(alpha, 0.0, 0.88));
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
}

function addEngineAssembly(
  parent: THREE.Group,
  pos: THREE.Vector3,
  radius: number,
  length: number,
  mats: ShipMaterialSet,
  plumeColor: string,
  segments: number,
  plumesOut: THREE.Mesh[],
  geometriesOut: THREE.BufferGeometry[],
  materialsOut: THREE.Material[]
) {
  const housingGroup = new THREE.Group();
  housingGroup.position.copy(pos);

  // Outer engine nacelle cowling
  const cowlGeom = new THREE.CylinderGeometry(radius * 1.12, radius * 1.04, length * 1.15, segments);
  cowlGeom.rotateX(Math.PI / 2);
  geometriesOut.push(cowlGeom);
  const cowl = new THREE.Mesh(cowlGeom, mats.armorDark);
  cowl.position.z = -length * 0.45;
  housingGroup.add(cowl);

  // Metallic intake cooling collar
  const collarGeom = new THREE.TorusGeometry(radius * 1.05, radius * 0.11, 8, segments);
  geometriesOut.push(collarGeom);
  const collar = new THREE.Mesh(collarGeom, mats.metallicTrim);
  collar.position.z = -length * 0.95;
  housingGroup.add(collar);

  // Vector-thrust multi-stage Lathe nozzle
  const nozzleGeom = createEngineNozzleGeometry(radius, length, segments);
  geometriesOut.push(nozzleGeom);
  const nozzle = new THREE.Mesh(nozzleGeom, mats.nozzleMetal);
  housingGroup.add(nozzle);

  // Glowing interior plasma core disc + inner ion glow ring
  const coreGeom = new THREE.CircleGeometry(radius * 0.68, segments);
  geometriesOut.push(coreGeom);
  const core = new THREE.Mesh(coreGeom, mats.emissiveCore);
  core.position.z = length * 0.78;
  housingGroup.add(core);

  // Animated volumetric electric-blue exhaust plume cone (outer plasma envelope)
  const plumeGeom = new THREE.ConeGeometry(radius * 0.76, length * 3.4, Math.max(12, segments - 2), 8, true);
  plumeGeom.rotateX(Math.PI / 2);
  plumeGeom.translate(0, 0, length * 2.38);
  geometriesOut.push(plumeGeom);
  const plumeMat = createPlumeMaterial(plumeColor);
  materialsOut.push(plumeMat);
  const plume = new THREE.Mesh(plumeGeom, plumeMat);
  housingGroup.add(plume);
  plumesOut.push(plume);

  // Inner concentrated cyan core cone near nozzle exit
  const innerPlumeGeom = new THREE.ConeGeometry(radius * 0.42, length * 1.95, Math.max(10, segments - 4), 6, true);
  innerPlumeGeom.rotateX(Math.PI / 2);
  innerPlumeGeom.translate(0, 0, length * 1.66);
  geometriesOut.push(innerPlumeGeom);
  const innerPlumeMat = createPlumeMaterial('#28e6ff');
  materialsOut.push(innerPlumeMat);
  const innerPlume = new THREE.Mesh(innerPlumeGeom, innerPlumeMat);
  housingGroup.add(innerPlume);
  plumesOut.push(innerPlume);

  parent.add(housingGroup);
}

function addCockpitAssembly(
  parent: THREE.Group,
  zOffset: number,
  yOffset: number,
  length: number,
  width: number,
  height: number,
  mats: ShipMaterialSet,
  quality: QualityLevel,
  geometriesOut: THREE.BufferGeometry[]
) {
  const cockpit = new THREE.Group();
  cockpit.position.set(0, yOffset, zOffset);

  // Armored canopy frame sill
  const frameGeom = createBeveledPlateGeometry(
    [
      [0, -length * 0.56],
      [width * 0.56, -length * 0.12],
      [width * 0.52, length * 0.52],
      [-width * 0.52, length * 0.52],
      [-width * 0.56, -length * 0.12],
    ],
    0.16,
    0.04
  );
  frameGeom.rotateX(Math.PI / 2);
  geometriesOut.push(frameGeom);
  const frame = new THREE.Mesh(frameGeom, mats.armorDark);
  frame.position.y = -0.02;
  cockpit.add(frame);

  // Interior pilot tub + seat + glowing HUD holographic console
  const seatGeom = new THREE.BoxGeometry(width * 0.42, height * 0.52, length * 0.34);
  geometriesOut.push(seatGeom);
  const seat = new THREE.Mesh(seatGeom, mats.cockpitInterior);
  seat.position.set(0, height * 0.22, length * 0.12);
  cockpit.add(seat);

  const consoleGeom = new THREE.BoxGeometry(width * 0.55, 0.14, 0.36);
  geometriesOut.push(consoleGeom);
  const consoleMesh = new THREE.Mesh(consoleGeom, mats.emissiveAccent);
  consoleMesh.position.set(0, height * 0.18, -length * 0.24);
  cockpit.add(consoleMesh);

  // Sculpted panoramic glass dome
  const segs = quality === 'HIGH' ? 12 : quality === 'MEDIUM' ? 9 : 7;
  const canopyGeom = createCanopyGeometry(length, width, height, segs, segs);
  geometriesOut.push(canopyGeom);
  const canopy = new THREE.Mesh(canopyGeom, mats.canopyGlass);
  canopy.renderOrder = 3;
  cockpit.add(canopy);

  // Structural titanium canopy bow rib
  const ribGeom = new THREE.TorusGeometry(width * 0.49, 0.032, 6, 12, Math.PI);
  geometriesOut.push(ribGeom);
  const rib = new THREE.Mesh(ribGeom, mats.metallicTrim);
  rib.position.set(0, 0.02, -length * 0.04);
  cockpit.add(rib);

  parent.add(cockpit);
}

/**
 * Adds repeated surface greebles (armor bolts, radiator fins, sensor nodules)
 * via InstancedMesh to deliver mechanical depth with minimal draw calls.
 */
function addInstancedSurfaceGreebles(
  parent: THREE.Group,
  points: Array<{ pos: [number, number, number]; scale: [number, number, number]; rotY?: number }>,
  material: THREE.Material,
  geometriesOut: THREE.BufferGeometry[]
) {
  if (points.length === 0) return;
  const geom = new THREE.BoxGeometry(0.16, 0.08, 0.34);
  geometriesOut.push(geom);
  const inst = new THREE.InstancedMesh(geom, material, points.length);
  const dummy = new THREE.Object3D();
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    dummy.position.set(p.pos[0], p.pos[1], p.pos[2]);
    dummy.scale.set(p.scale[0], p.scale[1], p.scale[2]);
    dummy.rotation.set(0, p.rotY ?? 0, 0);
    dummy.updateMatrix();
    inst.setMatrixAt(i, dummy.matrix);
  }
  inst.instanceMatrix.needsUpdate = true;
  inst.computeBoundingSphere();
  parent.add(inst);
}

/**
 * Programmatically builds one of 4 completely distinct high-detail 3D spaceships
 * using custom Three.js BufferGeometry, ExtrudeGeometry, LatheGeometry, InstancedMesh,
 * and PBR procedural materials.
 */
export function buildSpaceship(
  shipId: ShipId,
  liveryId: LiveryId,
  quality: QualityLevel,
  isSoftwareGl: boolean,
  maxAnisotropy = 4
): SpaceshipBuildResult {
  const root = new THREE.Group();
  root.name = `ship-${shipId}`;

  const mats = createShipMaterials(liveryId, isSoftwareGl, maxAnisotropy);
  const geometries: THREE.BufferGeometry[] = [];
  const extraMaterials: THREE.Material[] = [];
  const engineAnchors: THREE.Vector3[] = [];
  const weaponAnchors: THREE.Vector3[] = [];
  const exhaustPlumes: THREE.Mesh[] = [];
  const ailerons: THREE.Object3D[] = [];
  const rotors: THREE.Object3D[] = [];

  const nozzleSegments = quality === 'HIGH' ? 20 : quality === 'MEDIUM' ? 14 : 10;
  const plumeColor = '#' + mats.emissiveCore.emissive.getHexString();

  if (shipId === 'vanguard') {
    // =========================================================================
    // 1. ASTRION-01 VANGUARD — Sleek Twin-Engine Forward-Swept Interceptor
    // =========================================================================
    const stations: FuselageStation[] = [
      { z: -5.4, halfWidth: 0.14, topY: 0.08, bottomY: -0.06, topWidthRatio: 0.45, bottomWidthRatio: 0.45, chineY: 0.0 },
      { z: -3.6, halfWidth: 0.68, topY: 0.34, bottomY: -0.24, topWidthRatio: 0.56, bottomWidthRatio: 0.62, chineY: 0.02 },
      { z: -1.6, halfWidth: 1.18, topY: 0.62, bottomY: -0.42, topWidthRatio: 0.6, bottomWidthRatio: 0.7, chineY: 0.05 },
      { z: 0.6, halfWidth: 1.48, topY: 0.78, bottomY: -0.5, topWidthRatio: 0.68, bottomWidthRatio: 0.72, chineY: 0.04 },
      { z: 2.6, halfWidth: 1.62, topY: 0.74, bottomY: -0.46, topWidthRatio: 0.72, bottomWidthRatio: 0.78, chineY: 0.02 },
      { z: 4.1, halfWidth: 1.38, topY: 0.58, bottomY: -0.36, topWidthRatio: 0.74, bottomWidthRatio: 0.74, chineY: 0.0 },
    ];
    const fuselageGeom = createLoftedFuselageGeometry(stations);
    geometries.push(fuselageGeom);
    const fuselage = new THREE.Mesh(fuselageGeom, mats.hullPrimary);
    fuselage.castShadow = true;
    fuselage.receiveShadow = true;
    root.add(fuselage);

    // Front nose sensor probe + armored prow splitter
    const prowGeom = createBeveledPlateGeometry(
      [[0, -1.6], [0.44, 0.7], [0.22, 1.0], [-0.22, 1.0], [-0.44, 0.7]],
      0.16,
      0.03
    );
    prowGeom.rotateX(Math.PI / 2);
    geometries.push(prowGeom);
    const prow = new THREE.Mesh(prowGeom, mats.hullSecondary);
    prow.position.set(0, 0.28, -3.55);
    root.add(prow);

    const probeGeom = new THREE.CylinderGeometry(0.025, 0.06, 1.2, 8);
    probeGeom.rotateX(Math.PI / 2);
    geometries.push(probeGeom);
    const probe = new THREE.Mesh(probeGeom, mats.metallicTrim);
    probe.position.set(0, -0.02, -5.85);
    root.add(probe);

    // Sculpted panoramic cockpit
    addCockpitAssembly(root, -1.15, 0.56, 2.75, 1.18, 0.62, mats, quality, geometries);

    // Layered dorsal spine armor ridge + glowing reactor vent strips
    const spineGeom = createBeveledPlateGeometry(
      [[0, -1.8], [0.46, -0.9], [0.58, 1.4], [0.35, 2.0], [-0.35, 2.0], [-0.58, 1.4], [-0.46, -0.9]],
      0.24,
      0.04
    );
    spineGeom.rotateX(Math.PI / 2);
    geometries.push(spineGeom);
    const spine = new THREE.Mesh(spineGeom, mats.armorDark);
    spine.position.set(0, 0.82, 1.65);
    root.add(spine);

    const stripGeom = new THREE.BoxGeometry(0.12, 0.08, 2.3);
    geometries.push(stripGeom);
    for (const s of [-1, 1]) {
      const strip = new THREE.Mesh(stripGeom, mats.emissiveAccent);
      strip.position.set(s * 0.42, 0.86, 1.65);
      root.add(strip);
    }

    // Twin lateral intake ducts + forward-swept main wings + wingtip extensions + canted twin fins
    for (const side of [-1, 1] as const) {
      // Side intake cowling
      const intakeGeom = createBeveledPlateGeometry(
        [[-0.36, -1.2], [0.36, -0.9], [0.44, 1.3], [-0.36, 1.5]],
        0.52,
        0.04
      );
      intakeGeom.rotateX(Math.PI / 2);
      geometries.push(intakeGeom);
      const intake = new THREE.Mesh(intakeGeom, mats.hullSecondary);
      intake.position.set(side * 1.48, 0.04, 0.85);
      root.add(intake);

      // Main swept delta wing
      const mainWingGeom = createSweptWingGeometry({
        side,
        rootX: 1.38,
        span: 3.85,
        rootChord: 3.1,
        tipChord: 1.15,
        rootZ: 0.25,
        sweepZ: 1.25,
        dihedralY: -0.24,
        rootThickness: 0.32,
        tipThickness: 0.1,
      });
      geometries.push(mainWingGeom);
      const mainWing = new THREE.Mesh(mainWingGeom, mats.hullPrimary);
      mainWing.castShadow = true;
      root.add(mainWing);

      // Layered armor plate on top of wing
      const wingArmorGeom = createBeveledPlateGeometry(
        [[0, -0.75], [2.1, -0.15], [1.9, 0.72], [0, 0.95]],
        0.09,
        0.025
      );
      wingArmorGeom.rotateX(Math.PI / 2);
      if (side < 0) wingArmorGeom.scale(-1, 1, 1);
      geometries.push(wingArmorGeom);
      const wingArmor = new THREE.Mesh(wingArmorGeom, mats.hullSecondary);
      wingArmor.position.set(side * 2.55, 0.08, 1.88);
      wingArmor.rotation.z = side * -0.06;
      root.add(wingArmor);

      // Wingtip vertical extension + navigation strobe
      const wingletGeom = createBeveledPlateGeometry(
        [[0, -0.65], [0.85, 0.15], [0.75, 0.72], [0, 0.52]],
        0.1,
        0.02
      );
      wingletGeom.rotateY(Math.PI / 2);
      geometries.push(wingletGeom);
      const winglet = new THREE.Mesh(wingletGeom, mats.armorDark);
      winglet.position.set(side * 5.2, 0.12, 2.02);
      winglet.rotation.z = side * -0.22;
      root.add(winglet);

      const navGeom = new THREE.BoxGeometry(0.14, 0.14, 0.62);
      geometries.push(navGeom);
      const nav = new THREE.Mesh(navGeom, mats.emissiveCore);
      nav.position.set(side * 5.28, 0.08, 1.98);
      root.add(nav);

      const navDotGeom = new THREE.BoxGeometry(0.08, 0.08, 0.24);
      geometries.push(navDotGeom);
      const navDot = new THREE.Mesh(navDotGeom, side < 0 ? mats.navPort : mats.navStarboard);
      navDot.position.set(side * 5.26, 0.36, 1.72);
      root.add(navDot);

      // Animated trailing-edge aileron flap
      const flapGeom = new THREE.BoxGeometry(1.5, 0.06, 0.34);
      geometries.push(flapGeom);
      const flap = new THREE.Mesh(flapGeom, mats.metallicTrim);
      flap.position.set(side * 3.1, -0.1, 3.05);
      flap.userData.side = side;
      root.add(flap);
      ailerons.push(flap);

      // Canted twin dorsal tail stabilizers
      const finGeom = createBeveledPlateGeometry(
        [[0, -0.8], [1.45, 0.55], [1.35, 1.15], [0, 0.85]],
        0.11,
        0.02
      );
      finGeom.rotateY(Math.PI / 2);
      geometries.push(finGeom);
      const fin = new THREE.Mesh(finGeom, mats.hullSecondary);
      fin.position.set(side * 1.18, 1.16, 3.25);
      fin.rotation.z = side * -0.34;
      root.add(fin);

      // Under-wing twin plasma cannon barrels
      const barrelGeom = new THREE.CylinderGeometry(0.055, 0.095, 2.25, 10);
      barrelGeom.rotateX(Math.PI / 2);
      geometries.push(barrelGeom);
      const barrel = new THREE.Mesh(barrelGeom, mats.metallicTrim);
      barrel.position.set(side * 1.95, -0.26, 0.05);
      root.add(barrel);
      weaponAnchors.push(new THREE.Vector3(side * 1.95, -0.26, -1.15));

      // Side RCS vernier thruster pods
      const rcsGeom = new THREE.CylinderGeometry(0.11, 0.14, 0.42, 8);
      geometries.push(rcsGeom);
      const rcs = new THREE.Mesh(rcsGeom, mats.nozzleMetal);
      rcs.position.set(side * 1.65, -0.04, -1.4);
      rcs.rotation.z = Math.PI / 2;
      root.add(rcs);

      // Twin main vector-thrust engines
      const engPos = new THREE.Vector3(side * 0.78, 0.08, 4.15);
      engineAnchors.push(engPos);
      addEngineAssembly(
        root,
        engPos,
        0.56,
        1.32,
        mats,
        plumeColor,
        nozzleSegments,
        exhaustPlumes,
        geometries,
        extraMaterials
      );
    }

    // Instanced surface detail plates & vents (HIGH & MEDIUM quality)
    if (quality !== 'LOW') {
      const greebles: Array<{ pos: [number, number, number]; scale: [number, number, number] }> = [];
      for (const s of [-1, 1]) {
        for (let i = 0; i < (quality === 'HIGH' ? 5 : 3); i++) {
          greebles.push({
            pos: [s * (0.95 + i * 0.06), 0.56 - i * 0.03, -0.6 + i * 0.95],
            scale: [0.9, 0.7, 1.1],
          });
          greebles.push({
            pos: [s * (2.1 + i * 0.52), 0.12 - i * 0.04, 1.45 + i * 0.25],
            scale: [0.7, 0.6, 1.3],
          });
        }
      }
      addInstancedSurfaceGreebles(root, greebles, mats.metallicTrim, geometries);
    }
  } else if (shipId === 'valkyrie') {
    // =========================================================================
    // 2. HELIOS-07 VALKYRIE — Long Needle Recon Explorer with Tri-Wing Gull Frame
    // =========================================================================
    const stations: FuselageStation[] = [
      { z: -6.4, halfWidth: 0.1, topY: 0.06, bottomY: -0.05, topWidthRatio: 0.4, bottomWidthRatio: 0.4, chineY: 0.0 },
      { z: -4.2, halfWidth: 0.45, topY: 0.26, bottomY: -0.2, topWidthRatio: 0.55, bottomWidthRatio: 0.55, chineY: 0.02 },
      { z: -1.8, halfWidth: 0.92, topY: 0.55, bottomY: -0.35, topWidthRatio: 0.62, bottomWidthRatio: 0.62, chineY: 0.04 },
      { z: 1.0, halfWidth: 1.18, topY: 0.68, bottomY: -0.42, topWidthRatio: 0.65, bottomWidthRatio: 0.68, chineY: 0.02 },
      { z: 3.8, halfWidth: 1.05, topY: 0.52, bottomY: -0.36, topWidthRatio: 0.7, bottomWidthRatio: 0.7, chineY: 0.0 },
    ];
    const fuselageGeom = createLoftedFuselageGeometry(stations);
    geometries.push(fuselageGeom);
    root.add(new THREE.Mesh(fuselageGeom, mats.hullPrimary));

    addCockpitAssembly(root, -1.5, 0.5, 2.9, 0.94, 0.58, mats, quality, geometries);

    // Shrouded orbital ion drive ring (slowly rotating cooling ring)
    const shroudGeom = new THREE.TorusGeometry(1.55, 0.16, 10, 28);
    geometries.push(shroudGeom);
    const shroud = new THREE.Mesh(shroudGeom, mats.hullSecondary);
    shroud.position.set(0, 0.08, 3.25);
    root.add(shroud);
    rotors.push(shroud);

    const innerRingGeom = new THREE.TorusGeometry(1.36, 0.05, 8, 28);
    geometries.push(innerRingGeom);
    const innerRing = new THREE.Mesh(innerRingGeom, mats.emissiveAccent);
    innerRing.position.set(0, 0.08, 3.25);
    root.add(innerRing);

    // Long forward-swept gull wings + dorsal vertical keel mast
    for (const side of [-1, 1] as const) {
      const upperWingGeom = createSweptWingGeometry({
        side,
        rootX: 0.95,
        span: 4.9,
        rootChord: 2.35,
        tipChord: 0.78,
        rootZ: 0.5,
        sweepZ: -1.15, // sleek forward sweep!
        dihedralY: 0.65,
        rootThickness: 0.24,
        tipThickness: 0.08,
      });
      geometries.push(upperWingGeom);
      const upperWing = new THREE.Mesh(upperWingGeom, mats.hullPrimary);
      root.add(upperWing);

      const lowerStrutGeom = createSweptWingGeometry({
        side,
        rootX: 0.9,
        span: 2.6,
        rootChord: 1.5,
        tipChord: 0.65,
        rootZ: 1.2,
        sweepZ: 0.85,
        dihedralY: -0.78,
        rootThickness: 0.18,
        tipThickness: 0.08,
      });
      geometries.push(lowerStrutGeom);
      root.add(new THREE.Mesh(lowerStrutGeom, mats.hullSecondary));

      const navGeom = new THREE.BoxGeometry(0.14, 0.1, 0.6);
      geometries.push(navGeom);
      const nav = new THREE.Mesh(navGeom, side < 0 ? mats.navPort : mats.navStarboard);
      nav.position.set(side * 5.85, 0.66, -0.35);
      root.add(nav);

      const barrelGeom = new THREE.CylinderGeometry(0.045, 0.07, 2.0, 8);
      barrelGeom.rotateX(Math.PI / 2);
      geometries.push(barrelGeom);
      const barrel = new THREE.Mesh(barrelGeom, mats.metallicTrim);
      barrel.position.set(side * 1.45, -0.22, -1.6);
      root.add(barrel);
      weaponAnchors.push(new THREE.Vector3(side * 1.45, -0.22, -2.7));

      const sideEng = new THREE.Vector3(side * 1.32, 0.05, 3.6);
      engineAnchors.push(sideEng);
      addEngineAssembly(root, sideEng, 0.36, 1.05, mats, plumeColor, nozzleSegments, exhaustPlumes, geometries, extraMaterials);
    }

    // Center high-thrust ion core engine
    const centerEng = new THREE.Vector3(0, 0.08, 3.85);
    engineAnchors.push(centerEng);
    addEngineAssembly(root, centerEng, 0.64, 1.45, mats, plumeColor, nozzleSegments, exhaustPlumes, geometries, extraMaterials);

    // Tall dorsal telemetry fin
    const dorsalFinGeom = createBeveledPlateGeometry(
      [[0, -1.0], [1.95, 0.75], [1.75, 1.45], [0, 1.15]],
      0.12,
      0.025
    );
    dorsalFinGeom.rotateY(Math.PI / 2);
    geometries.push(dorsalFinGeom);
    const dorsalFin = new THREE.Mesh(dorsalFinGeom, mats.armorDark);
    dorsalFin.position.set(0, 1.42, 2.55);
    root.add(dorsalFin);
  } else if (shipId === 'titan') {
    // =========================================================================
    // 3. AEGIS-X4 TITAN — Twin-Boom Heavy Assault Gunship with Quad Engines
    // =========================================================================
    const stations: FuselageStation[] = [
      { z: -4.8, halfWidth: 0.85, topY: 0.42, bottomY: -0.35, topWidthRatio: 0.75, bottomWidthRatio: 0.78, chineY: 0.04 },
      { z: -2.4, halfWidth: 1.45, topY: 0.82, bottomY: -0.58, topWidthRatio: 0.78, bottomWidthRatio: 0.82, chineY: 0.05 },
      { z: 0.8, halfWidth: 1.85, topY: 1.02, bottomY: -0.68, topWidthRatio: 0.8, bottomWidthRatio: 0.82, chineY: 0.04 },
      { z: 3.6, halfWidth: 1.75, topY: 0.92, bottomY: -0.6, topWidthRatio: 0.78, bottomWidthRatio: 0.8, chineY: 0.02 },
    ];
    const hullGeom = createLoftedFuselageGeometry(stations);
    geometries.push(hullGeom);
    root.add(new THREE.Mesh(hullGeom, mats.hullPrimary));

    // Reinforced bridge canopy set back behind heavy prow armor
    addCockpitAssembly(root, -0.95, 0.92, 2.25, 1.42, 0.56, mats, quality, geometries);

    // Twin armored forward booms + heavy stubby gunship wings + quad turbine pods
    for (const side of [-1, 1] as const) {
      const boomGeom = new THREE.BoxGeometry(0.95, 0.78, 6.4);
      geometries.push(boomGeom);
      const boom = new THREE.Mesh(boomGeom, mats.hullSecondary);
      boom.position.set(side * 2.25, 0.0, -0.35);
      root.add(boom);

      // Sloped prow cap on each boom
      const capGeom = new THREE.ConeGeometry(0.66, 1.6, 4);
      capGeom.rotateY(Math.PI / 4);
      capGeom.rotateX(-Math.PI / 2);
      geometries.push(capGeom);
      const cap = new THREE.Mesh(capGeom, mats.armorDark);
      cap.position.set(side * 2.25, 0.0, -4.3);
      root.add(cap);

      // Armored bridge wings connecting hull to booms & outer hardpoints
      const wingGeom = createSweptWingGeometry({
        side,
        rootX: 1.6,
        span: 3.6,
        rootChord: 3.6,
        tipChord: 2.1,
        rootZ: -0.4,
        sweepZ: 0.8,
        dihedralY: -0.35,
        rootThickness: 0.48,
        tipThickness: 0.24,
      });
      geometries.push(wingGeom);
      root.add(new THREE.Mesh(wingGeom, mats.hullPrimary));

      // Heavy rail-cannon turret barrel
      const railGeom = new THREE.CylinderGeometry(0.12, 0.16, 3.2, 10);
      railGeom.rotateX(Math.PI / 2);
      geometries.push(railGeom);
      const rail = new THREE.Mesh(railGeom, mats.metallicTrim);
      rail.position.set(side * 2.25, 0.52, -3.2);
      root.add(rail);
      weaponAnchors.push(new THREE.Vector3(side * 2.25, 0.52, -4.9));

      // Glow radiator stripe on boom flank
      const radGeom = new THREE.BoxGeometry(0.12, 0.22, 3.2);
      geometries.push(radGeom);
      const rad = new THREE.Mesh(radGeom, mats.emissiveAccent);
      rad.position.set(side * 2.75, 0.08, 0.2);
      root.add(rad);

      // Quad heavy engine array (inner + outer per side)
      for (const [ex, ey] of [[side * 0.92, 0.16], [side * 2.25, 0.02]]) {
        const engPos = new THREE.Vector3(ex, ey, 3.55);
        engineAnchors.push(engPos);
        addEngineAssembly(root, engPos, 0.58, 1.38, mats, plumeColor, nozzleSegments, exhaustPlumes, geometries, extraMaterials);
      }
    }
  } else {
    // =========================================================================
    // 4. SPECTRE-09 PHANTOM — Faceted Stealth Flying-Wing Striker
    // =========================================================================
    const stations: FuselageStation[] = [
      { z: -5.6, halfWidth: 0.2, topY: 0.08, bottomY: -0.06, topWidthRatio: 0.35, bottomWidthRatio: 0.35, chineY: 0.0 },
      { z: -2.8, halfWidth: 1.55, topY: 0.44, bottomY: -0.22, topWidthRatio: 0.48, bottomWidthRatio: 0.6, chineY: -0.02 },
      { z: 0.2, halfWidth: 2.65, topY: 0.62, bottomY: -0.28, topWidthRatio: 0.52, bottomWidthRatio: 0.68, chineY: -0.04 },
      { z: 2.8, halfWidth: 2.15, topY: 0.46, bottomY: -0.22, topWidthRatio: 0.62, bottomWidthRatio: 0.72, chineY: -0.02 },
      { z: 3.9, halfWidth: 1.25, topY: 0.28, bottomY: -0.14, topWidthRatio: 0.68, bottomWidthRatio: 0.7, chineY: 0.0 },
    ];
    const stealthHull = createLoftedFuselageGeometry(stations);
    geometries.push(stealthHull);
    root.add(new THREE.Mesh(stealthHull, mats.hullPrimary));

    // Low-profile flush stealth cockpit
    addCockpitAssembly(root, -1.65, 0.38, 2.6, 1.05, 0.42, mats, quality, geometries);

    for (const side of [-1, 1] as const) {
      // Swept angular flying-wing outer panels
      const stealthWing = createSweptWingGeometry({
        side,
        rootX: 1.9,
        span: 4.15,
        rootChord: 3.4,
        tipChord: 0.85,
        rootZ: -0.65,
        sweepZ: 2.35,
        dihedralY: -0.12,
        rootThickness: 0.26,
        tipThickness: 0.07,
      });
      geometries.push(stealthWing);
      root.add(new THREE.Mesh(stealthWing, mats.hullPrimary));

      // Sawtooth stealth leading-edge accent strip
      const edgeStripGeom = new THREE.BoxGeometry(2.8, 0.06, 0.14);
      geometries.push(edgeStripGeom);
      const edgeStrip = new THREE.Mesh(edgeStripGeom, mats.emissiveAccent);
      edgeStrip.position.set(side * 3.6, 0.09, 0.82);
      edgeStrip.rotation.y = side * -0.52;
      root.add(edgeStrip);

      // Sharp inward-canted twin stealth tail fins
      const finGeom = createBeveledPlateGeometry(
        [[0, -0.75], [1.1, 0.45], [0.95, 0.95], [0, 0.65]],
        0.09,
        0.02
      );
      finGeom.rotateY(Math.PI / 2);
      geometries.push(finGeom);
      const fin = new THREE.Mesh(finGeom, mats.armorDark);
      fin.position.set(side * 1.45, 0.72, 2.75);
      fin.rotation.z = side * 0.48;
      root.add(fin);

      // Recessed internal weapon bays
      weaponAnchors.push(new THREE.Vector3(side * 1.65, -0.15, -2.5));

      const engPos = new THREE.Vector3(side * 0.85, 0.06, 3.85);
      engineAnchors.push(engPos);
      addEngineAssembly(root, engPos, 0.5, 1.15, mats, plumeColor, nozzleSegments, exhaustPlumes, geometries, extraMaterials);
    }
  }

  // Dynamic rear thruster point light (skipped on LOW quality to save shader cost)
  let thrusterLight: THREE.PointLight | null = null;
  if (quality !== 'LOW') {
    thrusterLight = new THREE.PointLight(mats.emissiveCore.emissive, 4.5, 22, 1.6);
    thrusterLight.position.set(0, 0.1, 5.2);
    root.add(thrusterLight);
  }

  const updateAnimation = (
    time: number,
    throttle: number,
    boosting: boolean,
    rollInput: number,
    pitchInput: number
  ) => {
    const intensity = boosting ? 1.38 : 0.62 + Math.max(0, throttle) * 0.52;
    const plumeScaleZ = boosting ? 1.28 : 0.76 + Math.max(0, throttle) * 0.36;
    const plumeScaleXY = boosting ? 1.12 : 0.92 + Math.max(0, throttle) * 0.12;

    for (const plume of exhaustPlumes) {
      plume.scale.set(plumeScaleXY, plumeScaleXY, plumeScaleZ);
      const mat = plume.material as THREE.ShaderMaterial;
      mat.uniforms.uTime.value = time;
      mat.uniforms.uIntensity.value = intensity;
    }

    mats.emissiveCore.emissiveIntensity = boosting ? 4.8 : 2.2 + Math.max(0, throttle) * 1.4;

    if (thrusterLight) {
      thrusterLight.intensity = boosting ? 9.5 : 2.5 + Math.max(0, throttle) * 3.8;
    }

    // Control surface deflection on ailerons
    for (const flap of ailerons) {
      const side = (flap.userData.side as number) || 1;
      flap.rotation.x = THREE.MathUtils.clamp(pitchInput * 0.35 + rollInput * side * 0.38, -0.45, 0.45);
    }

    // Rotating ion shroud rings
    for (const rotor of rotors) {
      rotor.rotation.z = time * (boosting ? 4.2 : 1.5);
    }
  };

  const dispose = () => {
    for (const g of geometries) g.dispose();
    for (const m of extraMaterials) m.dispose();
    mats.dispose();
  };

  return {
    root,
    materials: mats,
    engineAnchors,
    weaponAnchors,
    exhaustPlumes,
    thrusterLight,
    animatedParts: { ailerons, rotors },
    updateAnimation,
    dispose,
  };
}
