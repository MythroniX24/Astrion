import * as THREE from 'three';
import type { LiveryId, QualityLevel, ShipId } from '../../../shared/types/game';
import type { StructuralThermalDistribution } from '../../../shared/physics/thrusterAndAeroPhysics';
import {
  createBeveledPlateGeometry,
  createCanopyGeometry,
  createEngineNozzleGeometry,
  createLoftedFuselageGeometry,
  createSweptWingGeometry,
  type FuselageStation,
} from '../geometry/geometryBuilders';
import { createShipMaterials, type ShipMaterialSet } from '../materials/shipMaterials';

import type { ShipDamageState } from '../../../shared/physics/shipDamageSystem';

export interface ThrusterTelemetryVisuals {
  /** Spooled main thruster output (0..1.55). Always 0 when Brake is held! */
  mainSpool?: number;
  /** Spooled forward-facing retro-brake thruster output (0..1.0) */
  retroSpool?: number;
  /** Plume radial expansion ratio (wide >1.15 in vacuum, compressed <0.9 in dense atmosphere) */
  plumeExpansionRatio?: number;
  /** Supersonic Mach shock-diamond visibility intensity (0..1) */
  machDiamondIntensity?: number;
  /** Aerodynamic Angle of Attack alpha in radians */
  aoaRad?: number;
  /** Aerodynamic Sideslip angle beta in radians */
  sideslipRad?: number;
  /** Per-structure thermal heating distribution (nose, wing leading edges, ventral belly) */
  structuralHeat?: StructuralThermalDistribution;
  /** Unit vector in ship body frame (+X right, +Y up, -Z forward) pointing into oncoming airflow */
  airflowDirBody?: { x: number; y: number; z: number };
  /** Planetary atmospheric plasma entry chemistry tint (e.g. orange-gold N2/O2, crimson CO2, cyan-violet H2/CH4) */
  plasmaColorHex?: string;
  /** Explicit brake button held flag */
  brakeHeld?: boolean;
  /** Live modular spacecraft component damage state for localized visual damage & asymmetric engine plumes */
  damageState?: ShipDamageState;
}

export type DetachablePartId =
  | 'leftWing'
  | 'rightWing'
  | 'leftTail'
  | 'rightTail'
  | 'portEngine'
  | 'starboardEngine'
  | 'leftWeapon'
  | 'rightWeapon'
  | 'noseArmor';

export interface DetachedPartCloneResult {
  partId: DetachablePartId;
  mesh: THREE.Group;
  worldPos: THREE.Vector3;
  worldQuat: THREE.Quaternion;
  localOutwardDir: THREE.Vector3;
  massKg: number;
  dragCoeff: number;
}

export interface SpaceshipBuildResult {
  root: THREE.Group;
  visualRoot: THREE.Group;
  materials: ShipMaterialSet;
  engineAnchors: THREE.Vector3[];
  weaponAnchors: THREE.Vector3[];
  exhaustPlumes: THREE.Mesh[];
  thrusterLight: THREE.PointLight | null;
  animatedParts: {
    ailerons: THREE.Object3D[];
    rotors: THREE.Object3D[];
  };
  detachablePartIds: DetachablePartId[];
  setDetachedParts: (detached: ReadonlySet<DetachablePartId>) => void;
  cloneDetachablePart: (partId: DetachablePartId) => DetachedPartCloneResult | null;
  updateAnimation: (
    time: number,
    throttle: number,
    boosting: boolean,
    rollInput: number,
    pitchInput: number,
    visualBankRad?: number,
    recoilKick?: number,
    reentryHeat?: number,
    telemetry?: ThrusterTelemetryVisuals
  ) => void;
  dispose: () => void;
}

/**
 * Supersonic De Laval Rocket & Magnetoplasmadynamic Plume Shader.
 * Features:
 * - Standing oblique shock-wave Mach diamonds (compression nodes along jet axis)
 * - Atmospheric vs. vacuum Prandtl-Meyer radial expansion bell (`uExpansion`)
 * - Multi-temperature plasma gradient (incandescent white nozzle core -> electric cyan Mach nodes -> deep cobalt tail)
 * - Clean zero-cutoff when throttle is 0 or Brake is held.
 */
function createPlumeMaterial(colorHex: string, isInnerCore = false): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    name: isInnerCore ? 'astrion-engine-plume-core' : 'astrion-engine-plume-outer',
    uniforms: {
      uTime: { value: 0 },
      uIntensity: { value: 1.0 },
      uExpansion: { value: 1.15 },
      uShockDiamonds: { value: 0.75 },
      uColor: { value: new THREE.Color(colorHex) },
    },
    vertexShader: `
      #include <common>
      #include <logdepthbuf_pars_vertex>
      varying vec2 vUv;
      varying vec3 vNormalDir;
      varying vec3 vViewDir;
      uniform float uTime;
      uniform float uIntensity;
      uniform float uExpansion;
      void main() {
        vUv = uv;
        vec3 pos = position;
        float axial = clamp(1.0 - uv.y, 0.0, 1.0); // 1.0 at nozzle exit -> 0.0 at plume tip
        float downstream = 1.0 - axial;
        // Prandtl-Meyer vacuum bell expansion vs atmospheric pinch
        float bellCurve = mix(1.0, uExpansion, smoothstep(0.0, 0.72, downstream));
        // Standing Mach shock wave radial pinch modulation
        float shockPinch = 1.0 + 0.075 * sin(downstream * 26.0 - uTime * 22.0) * min(uIntensity, 1.4);
        pos.xy *= bellCurve * shockPinch;
        // High-frequency supersonic shear-layer turbulence
        float wobble = sin(pos.z * 8.5 - uTime * 38.0) * 0.026 * downstream * min(uIntensity, 1.4);
        pos.x += wobble;
        pos.y += cos(pos.z * 7.5 - uTime * 33.0) * 0.026 * downstream * min(uIntensity, 1.4);
        vec4 mvPos = modelViewMatrix * vec4(pos, 1.0);
        vNormalDir = normalize(normalMatrix * normal);
        vViewDir = normalize(-mvPos.xyz);
        gl_Position = projectionMatrix * mvPos;
        #include <logdepthbuf_vertex>
      }
    `,
    fragmentShader: `
      #include <common>
      #include <logdepthbuf_pars_fragment>
      varying vec2 vUv;
      varying vec3 vNormalDir;
      varying vec3 vViewDir;
      uniform float uTime;
      uniform float uIntensity;
      uniform float uShockDiamonds;
      uniform vec3 uColor;
      void main() {
        float t = clamp(1.0 - vUv.y, 0.0001, 1.0); // 1.0 at nozzle exit -> 0.0 at rear plume tip
        float downstream = 1.0 - t;
        float pulse = 0.93 + 0.07 * sin(uTime * 44.0 - downstream * 20.0);
        float ndotv = max(abs(dot(normalize(vNormalDir), normalize(vViewDir))), 0.0001);
        float coreAxis = pow(ndotv, 0.85);

        // Supersonic Mach Shock Diamonds: standing periodic compression nodes along central axis
        float shockWave = max(0.0, cos(downstream * 26.0 - 0.65));
        float shockNode = pow(shockWave, 3.6) * pow(ndotv, 1.55) * smoothstep(0.06, 0.92, t) * uShockDiamonds;

        vec3 outerCobalt = vec3(0.02, 0.28, 0.92);
        vec3 midCyan = mix(outerCobalt, vec3(0.05, 0.68, 0.96), smoothstep(0.18, 0.78, t));
        vec3 hotCore = mix(midCyan, vec3(0.76, 0.95, 1.0), clamp(pow(t, 3.4) + shockNode * 0.75, 0.0, 1.0));

        float baseAlpha = pow(t, 1.38) * smoothstep(0.0, 0.14, t) * (0.34 + 0.66 * coreAxis);
        float diamondBoost = shockNode * 0.36;
        float intensityGain = clamp(uIntensity, 0.0, 1.45);
        float alpha = clamp((baseAlpha + diamondBoost) * intensityGain * 0.72 * pulse, 0.0, 0.84);
        gl_FragColor = vec4(hotCore * (0.92 + intensityGain * 0.34 + shockNode * 0.42), alpha);
        #include <logdepthbuf_fragment>
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
}

/**
 * Forward-facing Retro-Brake Thruster Plume Material.
 * Ignites with high-contrast cyan-amber compressed gas jets when the pilot presses Brake or Reverse.
 */
function createRetroPlumeMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    name: 'astrion-retro-brake-plume',
    uniforms: {
      uTime: { value: 0 },
      uIntensity: { value: 0.0 },
    },
    vertexShader: `
      #include <common>
      #include <logdepthbuf_pars_vertex>
      varying vec2 vUv;
      varying vec3 vNormalDir;
      varying vec3 vViewDir;
      uniform float uTime;
      uniform float uIntensity;
      void main() {
        vUv = uv;
        vec3 pos = position;
        float tip = 1.0 - uv.y;
        pos.x += sin(uTime * 48.0 + pos.z * 9.0) * 0.018 * tip * uIntensity;
        pos.y += cos(uTime * 42.0 + pos.z * 9.0) * 0.018 * tip * uIntensity;
        vec4 mvPos = modelViewMatrix * vec4(pos, 1.0);
        vNormalDir = normalize(normalMatrix * normal);
        vViewDir = normalize(-mvPos.xyz);
        gl_Position = projectionMatrix * mvPos;
        #include <logdepthbuf_vertex>
      }
    `,
    fragmentShader: `
      #include <common>
      #include <logdepthbuf_pars_fragment>
      varying vec2 vUv;
      varying vec3 vNormalDir;
      varying vec3 vViewDir;
      uniform float uTime;
      uniform float uIntensity;
      void main() {
        float t = clamp(1.0 - vUv.y, 0.0001, 1.0);
        float ndotv = max(abs(dot(normalize(vNormalDir), normalize(vViewDir))), 0.0001);
        float shock = pow(max(0.0, cos((1.0 - t) * 20.0)), 3.0) * ndotv;
        vec3 cyanJet = vec3(0.18, 0.90, 1.0);
        vec3 whiteCore = vec3(1.0, 0.96, 0.88);
        vec3 col = mix(cyanJet, whiteCore, clamp(pow(t, 2.2) + shock * 0.6, 0.0, 1.0));
        float pulse = 0.9 + 0.1 * sin(uTime * 52.0 - t * 14.0);
        float alpha = clamp(pow(t, 1.35) * smoothstep(0.0, 0.15, t) * (0.4 + 0.6 * ndotv) * uIntensity * pulse, 0.0, 0.92);
        gl_FragColor = vec4(col * (1.25 + uIntensity * 0.5), alpha);
        #include <logdepthbuf_fragment>
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
}

/**
 * Airframe-Conformant Sutton-Graves Atmospheric Re-entry Plasma & Leading-Edge Shock Shader.
 * Renders structure-hugging incandescent stagnation heating across the nose cap,
 * swept wing leading edges, and ventral heat shield modulated by Angle of Attack (alpha).
 */
function createReentryPlasmaMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    name: 'astrion-reentry-plasma',
    uniforms: {
      uTime: { value: 0 },
      uHeat: { value: 0 },
      uAoaRad: { value: 0 },
      uPlasmaColor: { value: new THREE.Color('#ff8c2e') },
      uAirflowDir: { value: new THREE.Vector3(0, 0, -1) },
    },
    vertexShader: `
      #include <common>
      #include <logdepthbuf_pars_vertex>
      varying vec2 vUv;
      varying vec3 vNormalDir;
      varying vec3 vViewDir;
      varying vec3 vLocalPos;
      varying vec3 vLocalNormal;
      uniform float uTime;
      uniform float uHeat;
      void main() {
        vUv = uv;
        vLocalPos = position;
        vLocalNormal = normalize(normal);
        vec3 pos = position;
        float wakeFactor = clamp(1.0 - uv.y, 0.0, 1.0);
        float shimmer = sin(pos.z * 6.5 + uTime * 32.0 + pos.x * 4.0) * 0.032 * uHeat * wakeFactor;
        pos.x += shimmer;
        pos.y += cos(pos.z * 5.5 + uTime * 27.0) * 0.028 * uHeat * wakeFactor;
        vec4 mvPos = modelViewMatrix * vec4(pos, 1.0);
        vNormalDir = normalize(normalMatrix * normal);
        vViewDir = normalize(-mvPos.xyz);
        gl_Position = projectionMatrix * mvPos;
        #include <logdepthbuf_vertex>
      }
    `,
    fragmentShader: `
      #include <common>
      #include <logdepthbuf_pars_fragment>
      varying vec2 vUv;
      varying vec3 vNormalDir;
      varying vec3 vViewDir;
      varying vec3 vLocalPos;
      varying vec3 vLocalNormal;
      uniform float uTime;
      uniform float uHeat;
      uniform float uAoaRad;
      uniform vec3 uPlasmaColor;
      uniform vec3 uAirflowDir;
      void main() {
        float forwardStagnation = clamp(smoothstep(0.02, 0.88, vUv.y), 0.0001, 1.0);
        float rimBase = clamp(1.0 - abs(dot(normalize(vNormalDir), normalize(vViewDir))), 0.0001, 1.0);
        float rim = pow(rimBase, 1.25);
        // Orientation-aware windward compression bias from actual ship-frame airflow vector
        float windwardAlign = clamp(0.42 + 0.68 * max(0.0, dot(normalize(vLocalNormal), normalize(uAirflowDir))), 0.35, 1.35);
        float ventralBias = clamp(1.0 - vLocalPos.y * 0.65 + uAoaRad * 1.1, 0.55, 1.45) * windwardAlign;
        // High-speed ionized plasma stream filaments
        float filamentA = sin(vUv.x * 34.0 + uTime * 22.0 - vUv.y * 16.0);
        float filamentB = cos(vUv.x * 19.0 - uTime * 18.0 - vUv.y * 24.0);
        float plasmaFilaments = 0.68 + 0.32 * (filamentA * 0.6 + filamentB * 0.4);

        vec3 outerTint = uPlasmaColor * vec3(0.92, 0.28, 0.08);
        vec3 midPlasma = uPlasmaColor * vec3(1.45, 0.82, 0.32);
        vec3 stagnationWhite = mix(uPlasmaColor * 1.4, vec3(1.0, 0.96, 0.82), 0.72);

        float coreTemp = clamp(pow(forwardStagnation, 1.45) * uHeat * ventralBias, 0.0, 1.0);
        vec3 col = mix(outerTint, midPlasma, smoothstep(0.05, 0.52, coreTemp));
        col = mix(col, stagnationWhite, smoothstep(0.50, 0.95, coreTemp));

        float alpha = clamp(
          (pow(forwardStagnation, 1.25) * 0.64 + rim * 0.58) *
          plasmaFilaments *
          ventralBias *
          clamp(uHeat, 0.0, 1.25) * 0.92,
          0.0,
          0.94
        );
        gl_FragColor = vec4(col * (1.35 + uHeat * 0.95), alpha);
        #include <logdepthbuf_fragment>
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.NormalBlending,
    side: THREE.DoubleSide,
  });
}

interface NozzlePetalEntry {
  mesh: THREE.Object3D;
  baseAngleX: number;
  engineSide: number; // -1 port, 0 center, +1 starboard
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
  nozzlePetalsOut: NozzlePetalEntry[],
  geometriesOut: THREE.BufferGeometry[],
  materialsOut: THREE.Material[]
) {
  const housingGroup = new THREE.Group();
  housingGroup.position.copy(pos);

  // Outer engine nacelle armored shroud
  const cowlGeom = new THREE.CylinderGeometry(radius * 1.15, radius * 1.06, length * 1.18, segments);
  cowlGeom.rotateX(Math.PI / 2);
  geometriesOut.push(cowlGeom);
  const cowl = new THREE.Mesh(cowlGeom, mats.armorDark);
  cowl.position.z = -length * 0.45;
  housingGroup.add(cowl);

  // Glowing annular plasma pre-cooler ring around nacelle
  const coolerRingGeom = new THREE.TorusGeometry(radius * 1.12, radius * 0.045, 8, segments);
  geometriesOut.push(coolerRingGeom);
  const coolerRing = new THREE.Mesh(coolerRingGeom, mats.emissiveAccent);
  coolerRing.position.z = -length * 0.22;
  housingGroup.add(coolerRing);

  // Metallic intake cooling collar
  const collarGeom = new THREE.TorusGeometry(radius * 1.08, radius * 0.11, 8, segments);
  geometriesOut.push(collarGeom);
  const collar = new THREE.Mesh(collarGeom, mats.metallicTrim);
  collar.position.z = -length * 0.95;
  housingGroup.add(collar);

  // Vector-thrust multi-stage de Laval Lathe nozzle
  const nozzleGeom = createEngineNozzleGeometry(radius, length, segments);
  geometriesOut.push(nozzleGeom);
  const nozzle = new THREE.Mesh(nozzleGeom, mats.nozzleMetal);
  housingGroup.add(nozzle);

  // Articulated Variable-Geometry Nozzle Petals (8 radial mechanical turkey-feather flaps around nozzle lip)
  const petalCount = 8;
  const petalGeom = new THREE.BoxGeometry(radius * 0.42, radius * 0.09, length * 0.44);
  petalGeom.translate(0, 0, length * 0.2);
  geometriesOut.push(petalGeom);
  for (let i = 0; i < petalCount; i++) {
    const angle = (i / petalCount) * Math.PI * 2;
    const petalPivot = new THREE.Group();
    petalPivot.position.set(
      Math.cos(angle) * radius * 0.88,
      Math.sin(angle) * radius * 0.88,
      length * 0.66
    );
    petalPivot.rotation.z = angle - Math.PI / 2;
    const petalMesh = new THREE.Mesh(petalGeom, i % 2 === 0 ? mats.nozzleMetal : mats.metallicTrim);
    const baseAngleX = -0.14;
    petalMesh.rotation.x = baseAngleX;
    petalPivot.add(petalMesh);
    housingGroup.add(petalPivot);
    const engineSide = pos.x < -0.15 ? -1 : pos.x > 0.15 ? 1 : 0;
    nozzlePetalsOut.push({ mesh: petalMesh, baseAngleX, engineSide });
  }

  // Deep turbineinjector ring + glowing interior plasma core disc
  const injectorRingGeom = new THREE.TorusGeometry(radius * 0.56, radius * 0.075, 8, segments);
  geometriesOut.push(injectorRingGeom);
  const injectorRing = new THREE.Mesh(injectorRingGeom, mats.emissiveCore);
  injectorRing.position.z = length * 0.82;
  housingGroup.add(injectorRing);

  const coreGeom = new THREE.CircleGeometry(radius * 0.68, segments);
  geometriesOut.push(coreGeom);
  const core = new THREE.Mesh(coreGeom, mats.emissiveCore);
  core.position.z = length * 0.78;
  housingGroup.add(core);

  const engineSide = pos.x < -0.15 ? -1 : pos.x > 0.15 ? 1 : 0;

  // Animated volumetric electric-blue exhaust plume cone (outer plasma envelope with Mach shock diamonds)
  const plumeGeom = new THREE.ConeGeometry(radius * 0.92, length * 4.45, Math.max(14, segments), 12, true);
  plumeGeom.rotateX(Math.PI / 2);
  plumeGeom.translate(0, 0, length * 2.92);
  geometriesOut.push(plumeGeom);
  const plumeMat = createPlumeMaterial(plumeColor, false);
  materialsOut.push(plumeMat);
  const plume = new THREE.Mesh(plumeGeom, plumeMat);
  plume.userData.isInnerCore = false;
  plume.userData.isExhaustPlume = true;
  plume.userData.engineSide = engineSide;
  housingGroup.add(plume);
  plumesOut.push(plume);

  // Inner concentrated white-cyan supersonic shock-diamond core lance
  const innerPlumeGeom = new THREE.ConeGeometry(radius * 0.52, length * 2.85, Math.max(12, segments - 2), 10, true);
  innerPlumeGeom.rotateX(Math.PI / 2);
  innerPlumeGeom.translate(0, 0, length * 2.12);
  geometriesOut.push(innerPlumeGeom);
  const innerPlumeMat = createPlumeMaterial('#5cf2ff', true);
  materialsOut.push(innerPlumeMat);
  const innerPlume = new THREE.Mesh(innerPlumeGeom, innerPlumeMat);
  innerPlume.userData.isInnerCore = true;
  innerPlume.userData.isExhaustPlume = true;
  innerPlume.userData.engineSide = engineSide;
  housingGroup.add(innerPlume);
  plumesOut.push(innerPlume);

  parent.add(housingGroup);
  return housingGroup;
}

/**
 * Creates a pivot-aligned detachable sub-assembly group.
 * `pivot` sits at the anatomical joint (wing root, tail base, engine mount) so bending
 * rotates naturally around the seam, while `content` offsets back so existing ship-local
 * mesh coordinates remain 100% unchanged.
 */
function createDetachablePivotGroup(
  parent: THREE.Group,
  pivotX: number,
  pivotY: number,
  pivotZ: number
): { pivot: THREE.Group; content: THREE.Group } {
  const pivot = new THREE.Group();
  pivot.position.set(pivotX, pivotY, pivotZ);
  const content = new THREE.Group();
  content.position.set(-pivotX, -pivotY, -pivotZ);
  pivot.add(content);
  parent.add(pivot);
  return { pivot, content };
}

/**
 * Builds a 3D jagged charred fracture bulkhead + exposed bent titanium rib spars
 * + glowing molten-orange sheared inner edge at a detached component's attachment point.
 */
function createBrokenStumpGroup(
  parent: THREE.Group,
  pos: THREE.Vector3,
  outwardDir: THREE.Vector3,
  widthZ: number,
  heightY: number,
  charredMat: THREE.Material,
  emberMat: THREE.Material,
  sparMat: THREE.Material,
  geometriesOut: THREE.BufferGeometry[]
): THREE.Group {
  const stump = new THREE.Group();
  stump.position.copy(pos);
  stump.visible = false;

  // Charred torn outer bulkhead collar
  const flangeGeom = new THREE.BoxGeometry(0.28, heightY * 0.92, widthZ * 0.94);
  geometriesOut.push(flangeGeom);
  const flange = new THREE.Mesh(flangeGeom, charredMat);
  stump.add(flange);

  // Glowing molten-orange sheared inner rib seam
  const emberGeom = new THREE.BoxGeometry(0.16, heightY * 0.56, widthZ * 0.74);
  geometriesOut.push(emberGeom);
  const ember = new THREE.Mesh(emberGeom, emberMat);
  ember.position.set(outwardDir.x * 0.12, outwardDir.y * 0.12, outwardDir.z * 0.12);
  stump.add(ember);

  // 4 jagged bent exposed structural spars & ripped conduit tubes protruding out of the tear
  const sparGeom = new THREE.BoxGeometry(0.55, 0.08, 0.11);
  geometriesOut.push(sparGeom);
  for (let i = 0; i < 4; i++) {
    const spar = new THREE.Mesh(sparGeom, i % 2 === 0 ? sparMat : charredMat);
    const t = (i / 3 - 0.5) * widthZ * 0.72;
    const ty = ((i % 2) * 2 - 1) * heightY * 0.24;
    spar.position.set(
      outwardDir.x * (0.26 + (i % 2) * 0.14),
      ty + outwardDir.y * 0.22,
      t + outwardDir.z * 0.22
    );
    spar.rotation.set(
      (i - 1.5) * 0.28,
      (i % 2 === 0 ? 0.32 : -0.26) * (outwardDir.x || 1),
      (i % 2 === 0 ? -0.35 : 0.28)
    );
    stump.add(spar);
  }

  parent.add(stump);
  return stump;
}

/**
 * Adds forward-facing Retro-Braking Thruster Ports & Plumes on both sides of the hull.
 * When the pilot holds Brake (or reverse thrust), these forward jets ignite visibly while rear main engines shut off.
 */
function addRetroBrakeAssembly(
  parent: THREE.Group,
  portPositions: THREE.Vector3[],
  mats: ShipMaterialSet,
  retroPlumesOut: THREE.Mesh[],
  geometriesOut: THREE.BufferGeometry[],
  materialsOut: THREE.Material[]
) {
  const nozzleGeom = new THREE.CylinderGeometry(0.11, 0.16, 0.36, 10);
  nozzleGeom.rotateX(-Math.PI / 2);
  geometriesOut.push(nozzleGeom);

  const plumeGeom = new THREE.ConeGeometry(0.24, 2.35, 10, 4, true);
  // Point cone forward along -Z so retro exhaust blasts forward opposing motion!
  plumeGeom.rotateX(-Math.PI / 2);
  plumeGeom.translate(0, 0, -1.25);
  geometriesOut.push(plumeGeom);

  const retroMat = createRetroPlumeMaterial();
  materialsOut.push(retroMat);

  for (const pos of portPositions) {
    const portGroup = new THREE.Group();
    portGroup.position.copy(pos);

    const portNozzle = new THREE.Mesh(nozzleGeom, mats.metallicTrim);
    portGroup.add(portNozzle);

    const retroPlume = new THREE.Mesh(plumeGeom, retroMat);
    retroPlume.visible = false;
    retroPlume.renderOrder = 4;
    portGroup.add(retroPlume);
    retroPlumesOut.push(retroPlume);

    parent.add(portGroup);
  }
}

/**
 * Builds an Airframe-Conformant Re-entry Plasma Rig tailored to the specific 3D structure of each ship:
 * - Zone 1 (`noseMeshes`): Stagnation bow-shock cap hugging the nose prow
 * - Zone 2 (`wingEdgeMeshes`): Port & Starboard swept-wing leading-edge shock sheaths matching wing sweep & dihedral
 * - Zone 3 (`bellyMeshes`): Ventral heat-shield ionization layer underneath the hull
 */
interface AirframeReentryRig {
  group: THREE.Group;
  noseMat: THREE.ShaderMaterial;
  wingEdgeMat: THREE.ShaderMaterial;
  bellyMat: THREE.ShaderMaterial;
}

function buildStructureConformantReentryRig(
  shipId: ShipId,
  parent: THREE.Group,
  geometriesOut: THREE.BufferGeometry[],
  materialsOut: THREE.Material[]
): AirframeReentryRig {
  const rigGroup = new THREE.Group();
  rigGroup.name = `reentry-rig-${shipId}`;
  rigGroup.visible = false;
  rigGroup.renderOrder = 4;

  const noseMat = createReentryPlasmaMaterial();
  const wingEdgeMat = createReentryPlasmaMaterial();
  const bellyMat = createReentryPlasmaMaterial();
  materialsOut.push(noseMat, wingEdgeMat, bellyMat);

  // 1. Nose Stagnation Bow-Shock Cap (sized and positioned to match each ship's exact nose coordinates)
  const noseParams: Record<ShipId, { z: number; y: number; sx: number; sy: number; sz: number }> = {
    vanguard: { z: -4.15, y: 0.04, sx: 0.92, sy: 0.56, sz: 1.85 },
    valkyrie: { z: -5.1, y: 0.02, sx: 0.68, sy: 0.46, sz: 2.15 },
    titan: { z: -3.85, y: 0.08, sx: 1.55, sy: 0.78, sz: 1.65 },
    phantom: { z: -4.25, y: 0.02, sx: 1.35, sy: 0.42, sz: 1.95 },
  };
  const np = noseParams[shipId];
  const noseGeom = new THREE.SphereGeometry(1.45, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.62);
  noseGeom.rotateX(-Math.PI / 2);
  noseGeom.scale(np.sx, np.sy, np.sz);
  geometriesOut.push(noseGeom);
  const noseMesh = new THREE.Mesh(noseGeom, noseMat);
  noseMesh.position.set(0, np.y, np.z);
  rigGroup.add(noseMesh);

  // For Titan's twin forward booms, add dedicated stagnation caps over both armored boom prows!
  if (shipId === 'titan') {
    const boomCapGeom = new THREE.SphereGeometry(0.75, 12, 10, 0, Math.PI * 2, 0, Math.PI * 0.6);
    boomCapGeom.rotateX(-Math.PI / 2);
    boomCapGeom.scale(1.0, 0.85, 1.75);
    geometriesOut.push(boomCapGeom);
    for (const side of [-1, 1] as const) {
      const bCap = new THREE.Mesh(boomCapGeom, noseMat);
      bCap.position.set(side * 2.25, 0.0, -4.45);
      rigGroup.add(bCap);
    }
  }

  // 2. Port & Starboard Swept-Wing Leading-Edge Plasma Sheaths (aligned with each ship's exact wing sweep & span)
  const wingParams: Record<
    ShipId,
    { x: number; y: number; z: number; length: number; radius: number; rotY: number; rotZ: number }
  > = {
    vanguard: { x: 3.15, y: -0.06, z: 0.55, length: 4.15, radius: 0.34, rotY: 0.42, rotZ: -0.06 },
    valkyrie: { x: 3.25, y: 0.34, z: -0.25, length: 4.95, radius: 0.28, rotY: -0.26, rotZ: 0.13 },
    titan: { x: 3.45, y: -0.16, z: -0.25, length: 3.85, radius: 0.46, rotY: 0.32, rotZ: -0.09 },
    phantom: { x: 3.55, y: -0.04, z: 0.35, length: 4.65, radius: 0.32, rotY: 0.56, rotZ: -0.03 },
  };
  const wp = wingParams[shipId];
  const wingEdgeGeom = new THREE.CylinderGeometry(wp.radius * 0.45, wp.radius * 1.15, wp.length, 10, 4, true);
  // Orient cylinder along X span and flatten slightly into an aerodynamic leading-edge cuff
  wingEdgeGeom.rotateZ(Math.PI / 2);
  wingEdgeGeom.scale(1.0, 0.58, 1.55);
  geometriesOut.push(wingEdgeGeom);

  for (const side of [-1, 1] as const) {
    const edgeMesh = new THREE.Mesh(wingEdgeGeom, wingEdgeMat);
    edgeMesh.position.set(side * wp.x, wp.y, wp.z);
    edgeMesh.rotation.y = side * -wp.rotY;
    edgeMesh.rotation.z = side * wp.rotZ;
    rigGroup.add(edgeMesh);
  }

  // 3. Ventral Heat-Shield Belly Ionization Layer + Trailing Wingtip Plasma Wake Ribbons
  const bellyGeom = new THREE.SphereGeometry(2.1, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.52);
  bellyGeom.rotateX(Math.PI / 2); // Cup hugging the underside of the fuselage
  bellyGeom.scale(
    shipId === 'titan' ? 1.45 : shipId === 'phantom' ? 1.55 : 1.05,
    0.28,
    2.15
  );
  geometriesOut.push(bellyGeom);
  const bellyMesh = new THREE.Mesh(bellyGeom, bellyMat);
  bellyMesh.position.set(0, -0.34, -0.45);
  rigGroup.add(bellyMesh);

  parent.add(rigGroup);
  return {
    group: rigGroup,
    noseMat,
    wingEdgeMat,
    bellyMat,
  };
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
 * articulated de Laval nozzle petals, retro-braking jets, and structure-conformant re-entry plasma.
 */
export function buildSpaceship(
  shipId: ShipId,
  liveryId: LiveryId,
  quality: QualityLevel,
  isSoftwareGl: boolean,
  maxAnisotropy = 4
): SpaceshipBuildResult {
  const outerRoot = new THREE.Group();
  outerRoot.name = `ship-${shipId}`;
  // Child visual hull group receives decoupled dynamic visual banking without altering physics quaternion
  const root = new THREE.Group();
  root.name = `ship-visual-${shipId}`;
  outerRoot.add(root);

  const mats = createShipMaterials(liveryId, isSoftwareGl, maxAnisotropy);
  const geometries: THREE.BufferGeometry[] = [];
  const extraMaterials: THREE.Material[] = [];
  const engineAnchors: THREE.Vector3[] = [];
  const weaponAnchors: THREE.Vector3[] = [];
  const exhaustPlumes: THREE.Mesh[] = [];
  const retroPlumes: THREE.Mesh[] = [];
  const nozzlePetals: NozzlePetalEntry[] = [];
  const ailerons: THREE.Object3D[] = [];
  const rotors: THREE.Object3D[] = [];

  const nozzleSegments = quality === 'HIGH' ? 20 : quality === 'MEDIUM' ? 14 : 10;
  const plumeColor = '#' + mats.emissiveCore.emissive.getHexString();

  // Shared materials for torn fracture stumps on detached wings, tails, engines & weapons
  const stumpCharredMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#11151d'),
    roughness: 0.92,
    metalness: 0.55,
  });
  const stumpEmberMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#ff5511'),
    emissive: new THREE.Color('#ff3b00'),
    emissiveIntensity: 2.6,
    roughness: 0.35,
    metalness: 0.2,
    toneMapped: false,
  });
  extraMaterials.push(stumpCharredMat, stumpEmberMat);

  interface DetachablePartRecord {
    id: DetachablePartId;
    pivot: THREE.Group;
    basePos: THREE.Vector3;
    baseRot: THREE.Euler;
    stump: THREE.Group | null;
    localOutwardDir: THREE.Vector3;
    massKg: number;
    dragCoeff: number;
    side: number;
  }
  const detachableMap = new Map<DetachablePartId, DetachablePartRecord>();
  const registerDetachable = (
    id: DetachablePartId,
    pivot: THREE.Group,
    stump: THREE.Group | null,
    localOutwardDir: THREE.Vector3,
    massKg: number,
    dragCoeff: number,
    side = 0
  ) => {
    detachableMap.set(id, {
      id,
      pivot,
      basePos: pivot.position.clone(),
      baseRot: pivot.rotation.clone(),
      stump,
      localOutwardDir: localOutwardDir.clone().normalize(),
      massKg,
      dragCoeff,
      side,
    });
  };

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

    // Front nose sensor probe + armored prow splitter (detachable noseArmor sub-assembly)
    const noseGrp = createDetachablePivotGroup(root, 0, 0.12, -3.55);
    const prowGeom = createBeveledPlateGeometry(
      [[0, -1.6], [0.44, 0.7], [0.22, 1.0], [-0.22, 1.0], [-0.44, 0.7]],
      0.16,
      0.03
    );
    prowGeom.rotateX(Math.PI / 2);
    geometries.push(prowGeom);
    const prow = new THREE.Mesh(prowGeom, mats.hullSecondary);
    prow.position.set(0, 0.28, -3.55);
    noseGrp.content.add(prow);

    const probeGeom = new THREE.CylinderGeometry(0.025, 0.06, 1.2, 8);
    probeGeom.rotateX(Math.PI / 2);
    geometries.push(probeGeom);
    const probe = new THREE.Mesh(probeGeom, mats.metallicTrim);
    probe.position.set(0, -0.02, -5.85);
    noseGrp.content.add(probe);

    const noseStump = createBrokenStumpGroup(
      root,
      new THREE.Vector3(0, 0.12, -3.4),
      new THREE.Vector3(0, 0.15, -1),
      0.55,
      0.34,
      stumpCharredMat,
      stumpEmberMat,
      mats.metallicTrim,
      geometries
    );
    registerDetachable('noseArmor', noseGrp.pivot, noseStump, new THREE.Vector3(0, 0.35, -1), 160, 0.85, 0);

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

    const stripGeom = new THREE.BoxGeometry(0.14, 0.09, 2.5);
    geometries.push(stripGeom);
    for (const s of [-1, 1]) {
      const strip = new THREE.Mesh(stripGeom, mats.emissiveAccent);
      strip.position.set(s * 0.44, 0.87, 1.65);
      root.add(strip);
    }

    // Twin lateral intake ducts + detachable swept wings + detachable twin tail fins + detachable cannons + engines
    for (const side of [-1, 1] as const) {
      // Side intake cowling (remains on core hull)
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

      // Glowing ram-air plasma intake slot at front of each side nacelle
      const intakeGlowGeom = new THREE.BoxGeometry(0.54, 0.22, 0.12);
      geometries.push(intakeGlowGeom);
      const intakeGlow = new THREE.Mesh(intakeGlowGeom, mats.emissiveCore);
      intakeGlow.position.set(side * 1.48, 0.02, -0.18);
      root.add(intakeGlow);

      // DETACHABLE WING ASSEMBLY (swept wing + armor + chine glow + winglet + nav lights + aileron)
      const wingGrp = createDetachablePivotGroup(root, side * 1.52, 0.0, 1.65);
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
      wingGrp.content.add(mainWing);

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
      wingGrp.content.add(wingArmor);

      const wingChineGlowGeom = new THREE.BoxGeometry(2.6, 0.055, 0.11);
      geometries.push(wingChineGlowGeom);
      const wingChineGlow = new THREE.Mesh(wingChineGlowGeom, mats.emissiveAccent);
      wingChineGlow.position.set(side * 3.1, -0.01, 0.98);
      wingChineGlow.rotation.y = side * -0.34;
      wingChineGlow.rotation.z = side * -0.06;
      wingGrp.content.add(wingChineGlow);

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
      wingGrp.content.add(winglet);

      const navGeom = new THREE.BoxGeometry(0.14, 0.14, 0.62);
      geometries.push(navGeom);
      const nav = new THREE.Mesh(navGeom, mats.emissiveCore);
      nav.position.set(side * 5.28, 0.08, 1.98);
      wingGrp.content.add(nav);

      const navDotGeom = new THREE.BoxGeometry(0.08, 0.08, 0.24);
      geometries.push(navDotGeom);
      const navDot = new THREE.Mesh(navDotGeom, side < 0 ? mats.navPort : mats.navStarboard);
      navDot.position.set(side * 5.26, 0.36, 1.72);
      wingGrp.content.add(navDot);

      const flapGeom = new THREE.BoxGeometry(1.5, 0.06, 0.34);
      geometries.push(flapGeom);
      const flap = new THREE.Mesh(flapGeom, mats.metallicTrim);
      flap.position.set(side * 3.1, -0.1, 3.05);
      flap.userData.side = side;
      wingGrp.content.add(flap);
      ailerons.push(flap);

      const wingStump = createBrokenStumpGroup(
        root,
        new THREE.Vector3(side * 1.56, 0.02, 1.65),
        new THREE.Vector3(side, 0, 0),
        2.6,
        0.34,
        stumpCharredMat,
        stumpEmberMat,
        mats.metallicTrim,
        geometries
      );
      registerDetachable(
        side < 0 ? 'leftWing' : 'rightWing',
        wingGrp.pivot,
        wingStump,
        new THREE.Vector3(side * 1.0, 0.24, 0.25),
        420,
        1.12,
        side
      );

      // DETACHABLE TAIL STABILIZER FIN ASSEMBLY
      const tailGrp = createDetachablePivotGroup(root, side * 1.12, 0.68, 3.25);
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
      tailGrp.content.add(fin);

      const finTrimGeom = new THREE.BoxGeometry(0.06, 0.95, 0.12);
      geometries.push(finTrimGeom);
      const finTrim = new THREE.Mesh(finTrimGeom, mats.emissiveAccent);
      finTrim.position.set(side * 1.42, 1.32, 3.92);
      finTrim.rotation.z = side * -0.34;
      tailGrp.content.add(finTrim);

      const tailStump = createBrokenStumpGroup(
        root,
        new THREE.Vector3(side * 1.12, 0.68, 3.25),
        new THREE.Vector3(side * 0.4, 0.9, 0.2),
        1.45,
        0.24,
        stumpCharredMat,
        stumpEmberMat,
        mats.metallicTrim,
        geometries
      );
      registerDetachable(
        side < 0 ? 'leftTail' : 'rightTail',
        tailGrp.pivot,
        tailStump,
        new THREE.Vector3(side * 0.55, 0.85, 0.3),
        185,
        1.05,
        side
      );

      // DETACHABLE UNDER-WING PLASMA CANNON BARREL
      const wepGrp = createDetachablePivotGroup(root, side * 1.95, -0.26, 0.55);
      const barrelGeom = new THREE.CylinderGeometry(0.055, 0.095, 2.25, 10);
      barrelGeom.rotateX(Math.PI / 2);
      geometries.push(barrelGeom);
      const barrel = new THREE.Mesh(barrelGeom, mats.metallicTrim);
      barrel.position.set(side * 1.95, -0.26, 0.05);
      wepGrp.content.add(barrel);
      weaponAnchors.push(new THREE.Vector3(side * 1.95, -0.26, -1.15));
      registerDetachable(
        side < 0 ? 'leftWeapon' : 'rightWeapon',
        wepGrp.pivot,
        null,
        new THREE.Vector3(side * 0.75, -0.4, -0.35),
        115,
        0.72,
        side
      );

      // Side RCS vernier thruster pods
      const rcsGeom = new THREE.CylinderGeometry(0.11, 0.14, 0.42, 8);
      geometries.push(rcsGeom);
      const rcs = new THREE.Mesh(rcsGeom, mats.nozzleMetal);
      rcs.position.set(side * 1.65, -0.04, -1.4);
      rcs.rotation.z = Math.PI / 2;
      root.add(rcs);

      // DETACHABLE MAIN VECTOR-THRUST ENGINE NACELLE
      const engPos = new THREE.Vector3(side * 0.78, 0.08, 4.15);
      engineAnchors.push(engPos);
      const engineHousing = addEngineAssembly(
        root,
        engPos,
        0.56,
        1.32,
        mats,
        plumeColor,
        nozzleSegments,
        exhaustPlumes,
        nozzlePetals,
        geometries,
        extraMaterials
      );
      const engStump = createBrokenStumpGroup(
        root,
        new THREE.Vector3(side * 0.78, 0.08, 3.65),
        new THREE.Vector3(side * 0.25, 0, 1),
        0.72,
        0.72,
        stumpCharredMat,
        stumpEmberMat,
        mats.nozzleMetal,
        geometries
      );
      registerDetachable(
        side < 0 ? 'portEngine' : 'starboardEngine',
        engineHousing,
        engStump,
        new THREE.Vector3(side * 0.45, -0.15, 0.9),
        520,
        0.78,
        side
      );
    }

    // Forward-facing Retro-Braking thruster ports on the nacelle shoulders & nose chines
    addRetroBrakeAssembly(
      root,
      [
        new THREE.Vector3(-1.52, 0.14, -0.45),
        new THREE.Vector3(1.52, 0.14, -0.45),
        new THREE.Vector3(-2.45, -0.08, 1.05),
        new THREE.Vector3(2.45, -0.08, 1.05),
      ],
      mats,
      retroPlumes,
      geometries,
      extraMaterials
    );

    // Instanced surface detail plates & vents (HIGH & MEDIUM quality)
    if (quality !== 'LOW') {
      const greebles: Array<{ pos: [number, number, number]; scale: [number, number, number] }> = [];
      for (const s of [-1, 1]) {
        for (let i = 0; i < (quality === 'HIGH' ? 5 : 3); i++) {
          greebles.push({
            pos: [s * (0.95 + i * 0.06), 0.56 - i * 0.03, -0.6 + i * 0.95],
            scale: [0.9, 0.7, 1.1],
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

    // Long forward-swept gull wings + dorsal vertical keel mast (detachable assemblies)
    for (const side of [-1, 1] as const) {
      const wingGrp = createDetachablePivotGroup(root, side * 1.02, 0.0, 0.85);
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
      wingGrp.content.add(new THREE.Mesh(upperWingGeom, mats.hullPrimary));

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
      wingGrp.content.add(new THREE.Mesh(lowerStrutGeom, mats.hullSecondary));

      const navGeom = new THREE.BoxGeometry(0.14, 0.1, 0.6);
      geometries.push(navGeom);
      const nav = new THREE.Mesh(navGeom, side < 0 ? mats.navPort : mats.navStarboard);
      nav.position.set(side * 5.85, 0.66, -0.35);
      wingGrp.content.add(nav);

      const wingStump = createBrokenStumpGroup(
        root,
        new THREE.Vector3(side * 1.05, 0.0, 0.85),
        new THREE.Vector3(side, 0.1, 0),
        2.2,
        0.32,
        stumpCharredMat,
        stumpEmberMat,
        mats.metallicTrim,
        geometries
      );
      registerDetachable(
        side < 0 ? 'leftWing' : 'rightWing',
        wingGrp.pivot,
        wingStump,
        new THREE.Vector3(side, 0.3, -0.2),
        380,
        1.15,
        side
      );

      const wepGrp = createDetachablePivotGroup(root, side * 1.45, -0.22, -1.1);
      const barrelGeom = new THREE.CylinderGeometry(0.045, 0.07, 2.0, 8);
      barrelGeom.rotateX(Math.PI / 2);
      geometries.push(barrelGeom);
      const barrel = new THREE.Mesh(barrelGeom, mats.metallicTrim);
      barrel.position.set(side * 1.45, -0.22, -1.6);
      wepGrp.content.add(barrel);
      weaponAnchors.push(new THREE.Vector3(side * 1.45, -0.22, -2.7));
      registerDetachable(
        side < 0 ? 'leftWeapon' : 'rightWeapon',
        wepGrp.pivot,
        null,
        new THREE.Vector3(side * 0.7, -0.35, -0.4),
        105,
        0.72,
        side
      );

      const sideEng = new THREE.Vector3(side * 1.32, 0.05, 3.6);
      engineAnchors.push(sideEng);
      const engHousing = addEngineAssembly(
        root,
        sideEng,
        0.36,
        1.05,
        mats,
        plumeColor,
        nozzleSegments,
        exhaustPlumes,
        nozzlePetals,
        geometries,
        extraMaterials
      );
      const engStump = createBrokenStumpGroup(
        root,
        new THREE.Vector3(side * 1.32, 0.05, 3.2),
        new THREE.Vector3(side * 0.3, 0, 1),
        0.52,
        0.52,
        stumpCharredMat,
        stumpEmberMat,
        mats.nozzleMetal,
        geometries
      );
      registerDetachable(
        side < 0 ? 'portEngine' : 'starboardEngine',
        engHousing,
        engStump,
        new THREE.Vector3(side * 0.5, -0.15, 0.9),
        340,
        0.8,
        side
      );
    }

    // Center high-thrust ion core engine
    const centerEng = new THREE.Vector3(0, 0.08, 3.85);
    engineAnchors.push(centerEng);
    addEngineAssembly(
      root,
      centerEng,
      0.64,
      1.45,
      mats,
      plumeColor,
      nozzleSegments,
      exhaustPlumes,
      nozzlePetals,
      geometries,
      extraMaterials
    );

    // Tall dorsal telemetry fin (detachable leftTail)
    const dorsalGrp = createDetachablePivotGroup(root, 0, 0.66, 2.55);
    const dorsalFinGeom = createBeveledPlateGeometry(
      [[0, -1.0], [1.95, 0.75], [1.75, 1.45], [0, 1.15]],
      0.12,
      0.025
    );
    dorsalFinGeom.rotateY(Math.PI / 2);
    geometries.push(dorsalFinGeom);
    const dorsalFin = new THREE.Mesh(dorsalFinGeom, mats.armorDark);
    dorsalFin.position.set(0, 1.42, 2.55);
    dorsalGrp.content.add(dorsalFin);
    const dorsalStump = createBrokenStumpGroup(
      root,
      new THREE.Vector3(0, 0.68, 2.55),
      new THREE.Vector3(0, 1, 0.2),
      1.6,
      0.24,
      stumpCharredMat,
      stumpEmberMat,
      mats.metallicTrim,
      geometries
    );
    registerDetachable('leftTail', dorsalGrp.pivot, dorsalStump, new THREE.Vector3(0.2, 1, 0.3), 195, 1.05, 0);

    addRetroBrakeAssembly(
      root,
      [
        new THREE.Vector3(-1.25, 0.12, -0.85),
        new THREE.Vector3(1.25, 0.12, -0.85),
      ],
      mats,
      retroPlumes,
      geometries,
      extraMaterials
    );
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

    // Twin armored forward booms + detachable gunship wings + rail-cannons + quad turbine pods
    for (const side of [-1, 1] as const) {
      const wingGrp = createDetachablePivotGroup(root, side * 1.75, 0.0, 0.25);

      const boomGeom = new THREE.BoxGeometry(0.95, 0.78, 6.4);
      geometries.push(boomGeom);
      const boom = new THREE.Mesh(boomGeom, mats.hullSecondary);
      boom.position.set(side * 2.25, 0.0, -0.35);
      wingGrp.content.add(boom);

      const capGeom = new THREE.ConeGeometry(0.66, 1.6, 4);
      capGeom.rotateY(Math.PI / 4);
      capGeom.rotateX(-Math.PI / 2);
      geometries.push(capGeom);
      const cap = new THREE.Mesh(capGeom, mats.armorDark);
      cap.position.set(side * 2.25, 0.0, -4.3);
      wingGrp.content.add(cap);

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
      wingGrp.content.add(new THREE.Mesh(wingGeom, mats.hullPrimary));

      const radGeom = new THREE.BoxGeometry(0.12, 0.22, 3.2);
      geometries.push(radGeom);
      const rad = new THREE.Mesh(radGeom, mats.emissiveAccent);
      rad.position.set(side * 2.75, 0.08, 0.2);
      wingGrp.content.add(rad);

      const wingStump = createBrokenStumpGroup(
        root,
        new THREE.Vector3(side * 1.76, 0.0, 0.45),
        new THREE.Vector3(side, 0, 0),
        3.2,
        0.58,
        stumpCharredMat,
        stumpEmberMat,
        mats.metallicTrim,
        geometries
      );
      registerDetachable(
        side < 0 ? 'leftWing' : 'rightWing',
        wingGrp.pivot,
        wingStump,
        new THREE.Vector3(side, 0.18, 0.15),
        680,
        1.18,
        side
      );

      // Detachable heavy rail-cannon turret barrel
      const wepGrp = createDetachablePivotGroup(root, side * 2.25, 0.52, -2.0);
      const railGeom = new THREE.CylinderGeometry(0.12, 0.16, 3.2, 10);
      railGeom.rotateX(Math.PI / 2);
      geometries.push(railGeom);
      const rail = new THREE.Mesh(railGeom, mats.metallicTrim);
      rail.position.set(side * 2.25, 0.52, -3.2);
      wepGrp.content.add(rail);
      weaponAnchors.push(new THREE.Vector3(side * 2.25, 0.52, -4.9));
      registerDetachable(
        side < 0 ? 'leftWeapon' : 'rightWeapon',
        wepGrp.pivot,
        null,
        new THREE.Vector3(side * 0.65, 0.4, -0.5),
        210,
        0.75,
        side
      );

      // Quad heavy engine array (inner fixed + outer detachable per side)
      const innerEngPos = new THREE.Vector3(side * 0.92, 0.16, 3.55);
      engineAnchors.push(innerEngPos);
      addEngineAssembly(
        root,
        innerEngPos,
        0.58,
        1.38,
        mats,
        plumeColor,
        nozzleSegments,
        exhaustPlumes,
        nozzlePetals,
        geometries,
        extraMaterials
      );

      const outerEngPos = new THREE.Vector3(side * 2.25, 0.02, 3.55);
      engineAnchors.push(outerEngPos);
      const outerEngHousing = addEngineAssembly(
        root,
        outerEngPos,
        0.58,
        1.38,
        mats,
        plumeColor,
        nozzleSegments,
        exhaustPlumes,
        nozzlePetals,
        geometries,
        extraMaterials
      );
      const engStump = createBrokenStumpGroup(
        root,
        new THREE.Vector3(side * 2.25, 0.02, 3.05),
        new THREE.Vector3(side * 0.25, 0, 1),
        0.74,
        0.74,
        stumpCharredMat,
        stumpEmberMat,
        mats.nozzleMetal,
        geometries
      );
      registerDetachable(
        side < 0 ? 'portEngine' : 'starboardEngine',
        outerEngHousing,
        engStump,
        new THREE.Vector3(side * 0.5, -0.1, 0.9),
        620,
        0.82,
        side
      );
    }

    addRetroBrakeAssembly(
      root,
      [
        new THREE.Vector3(-2.85, 0.15, -1.8),
        new THREE.Vector3(2.85, 0.15, -1.8),
        new THREE.Vector3(-1.45, -0.25, -2.4),
        new THREE.Vector3(1.45, -0.25, -2.4),
      ],
      mats,
      retroPlumes,
      geometries,
      extraMaterials
    );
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
      // Detachable swept angular flying-wing outer panels
      const wingGrp = createDetachablePivotGroup(root, side * 1.98, 0.0, 0.95);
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
      wingGrp.content.add(new THREE.Mesh(stealthWing, mats.hullPrimary));

      const edgeStripGeom = new THREE.BoxGeometry(2.8, 0.06, 0.14);
      geometries.push(edgeStripGeom);
      const edgeStrip = new THREE.Mesh(edgeStripGeom, mats.emissiveAccent);
      edgeStrip.position.set(side * 3.6, 0.09, 0.82);
      edgeStrip.rotation.y = side * -0.52;
      wingGrp.content.add(edgeStrip);

      const wingStump = createBrokenStumpGroup(
        root,
        new THREE.Vector3(side * 2.02, 0.02, 0.95),
        new THREE.Vector3(side, 0, 0),
        2.8,
        0.28,
        stumpCharredMat,
        stumpEmberMat,
        mats.metallicTrim,
        geometries
      );
      registerDetachable(
        side < 0 ? 'leftWing' : 'rightWing',
        wingGrp.pivot,
        wingStump,
        new THREE.Vector3(side, 0.2, 0.35),
        410,
        1.16,
        side
      );

      // Detachable inward-canted stealth tail fins
      const tailGrp = createDetachablePivotGroup(root, side * 1.45, 0.45, 2.75);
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
      tailGrp.content.add(fin);

      const tailStump = createBrokenStumpGroup(
        root,
        new THREE.Vector3(side * 1.45, 0.45, 2.75),
        new THREE.Vector3(side * 0.25, 0.9, 0.2),
        1.15,
        0.22,
        stumpCharredMat,
        stumpEmberMat,
        mats.metallicTrim,
        geometries
      );
      registerDetachable(
        side < 0 ? 'leftTail' : 'rightTail',
        tailGrp.pivot,
        tailStump,
        new THREE.Vector3(side * 0.4, 0.9, 0.3),
        155,
        1.02,
        side
      );

      // Recessed internal weapon bays
      weaponAnchors.push(new THREE.Vector3(side * 1.65, -0.15, -2.5));

      const engPos = new THREE.Vector3(side * 0.85, 0.06, 3.85);
      engineAnchors.push(engPos);
      const engHousing = addEngineAssembly(
        root,
        engPos,
        0.5,
        1.15,
        mats,
        plumeColor,
        nozzleSegments,
        exhaustPlumes,
        nozzlePetals,
        geometries,
        extraMaterials
      );
      const engStump = createBrokenStumpGroup(
        root,
        new THREE.Vector3(side * 0.85, 0.06, 3.4),
        new THREE.Vector3(side * 0.2, 0, 1),
        0.64,
        0.56,
        stumpCharredMat,
        stumpEmberMat,
        mats.nozzleMetal,
        geometries
      );
      registerDetachable(
        side < 0 ? 'portEngine' : 'starboardEngine',
        engHousing,
        engStump,
        new THREE.Vector3(side * 0.4, -0.1, 0.92),
        460,
        0.78,
        side
      );
    }

    addRetroBrakeAssembly(
      root,
      [
        new THREE.Vector3(-2.15, 0.06, -0.95),
        new THREE.Vector3(2.15, 0.06, -0.95),
      ],
      mats,
      retroPlumes,
      geometries,
      extraMaterials
    );
  }

  // Dedicated cannon muzzle flash cones + glowing core rings at each weapon barrel tip
  const muzzleFlashes: THREE.Group[] = [];
  if (weaponAnchors.length > 0) {
    const flashConeGeom = new THREE.ConeGeometry(0.48, 3.8, 8, 1, true);
    flashConeGeom.rotateX(-Math.PI / 2);
    flashConeGeom.translate(0, 0, -1.85);
    geometries.push(flashConeGeom);

    const flashCoreGeom = new THREE.SphereGeometry(0.36, 8, 6);
    geometries.push(flashCoreGeom);

    const flashConeMat = new THREE.MeshBasicMaterial({
      color: mats.emissiveCore.emissive.clone().lerp(new THREE.Color('#ffffff'), 0.45),
      transparent: true,
      opacity: 0.85,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
    });
    const flashCoreMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.96,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });
    extraMaterials.push(flashConeMat, flashCoreMat);

    for (const anchor of weaponAnchors) {
      const fg = new THREE.Group();
      fg.position.copy(anchor);
      fg.visible = false;
      const cone = new THREE.Mesh(flashConeGeom, flashConeMat);
      const core = new THREE.Mesh(flashCoreGeom, flashCoreMat);
      fg.add(cone);
      fg.add(core);
      root.add(fg);
      muzzleFlashes.push(fg);
    }
  }

  // Airframe-Conformant Sutton-Graves Atmospheric Re-entry Thermal Plasma Rig
  const reentryRig = buildStructureConformantReentryRig(
    shipId,
    root,
    geometries,
    extraMaterials
  );

  // Dynamic rear thruster point light + forward muzzle flash light (skipped on LOW quality)
  let thrusterLight: THREE.PointLight | null = null;
  let muzzleLight: THREE.PointLight | null = null;
  if (quality !== 'LOW') {
    thrusterLight = new THREE.PointLight(mats.emissiveCore.emissive, 4.5, 24, 1.6);
    thrusterLight.position.set(0, 0.1, 5.2);
    root.add(thrusterLight);

    muzzleLight = new THREE.PointLight(mats.emissiveCore.emissive, 0, 18, 1.8);
    muzzleLight.position.set(0, -0.1, -3.2);
    root.add(muzzleLight);
  }

  // Freeze local matrices on all static hull/wing/cockpit/engine meshes so Three.js never recomputes
  // compose(position, quaternion, scale) on static ship parts every frame across the player & combat drones.
  const dynamicObjects = new Set<THREE.Object3D>([
    outerRoot,
    root,
    reentryRig.group,
    ...ailerons,
    ...rotors,
    ...exhaustPlumes,
    ...retroPlumes,
    ...muzzleFlashes,
  ]);
  for (let i = 0; i < nozzlePetals.length; i++) {
    dynamicObjects.add(nozzlePetals[i].mesh);
  }
  // Keep every detachable part pivot & its fracture stump dynamic so progressive bending & detachment work live
  for (const rec of detachableMap.values()) {
    dynamicObjects.add(rec.pivot);
    if (rec.stump) dynamicObjects.add(rec.stump);
  }
  reentryRig.group.traverse((child) => dynamicObjects.add(child));
  for (let i = 0; i < muzzleFlashes.length; i++) {
    muzzleFlashes[i].traverse((child) => dynamicObjects.add(child));
  }
  root.traverse((child) => {
    if (!dynamicObjects.has(child)) {
      child.matrixAutoUpdate = false;
      child.updateMatrix();
    }
  });

  // Track externally synced detached parts (driven by AstrionEngine on collision/combat breakup & cleared on repair)
  const detachedVisualSet = new Set<DetachablePartId>();

  const setDetachedParts = (detached: ReadonlySet<DetachablePartId>) => {
    detachedVisualSet.clear();
    for (const id of detached) detachedVisualSet.add(id);
    for (const rec of detachableMap.values()) {
      const isOff = detachedVisualSet.has(rec.id);
      rec.pivot.visible = !isOff;
      if (rec.stump) rec.stump.visible = isOff;
    }
  };

  /**
   * Clones the EXACT real 3D spacecraft sub-assembly (swept wing, canted tail fin, cylindrical de Laval
   * engine nacelle, cannon barrel, or prow armor) at its exact live world transform, centered around its
   * true bounding-box center of mass and capped with a glowing sheared fracture edge, ready to tumble
   * away through space as authentic detached ship debris!
   */
  const cloneDetachablePart = (partId: DetachablePartId): DetachedPartCloneResult | null => {
    const rec = detachableMap.get(partId);
    if (!rec) return null;

    outerRoot.updateMatrixWorld(true);
    const prevVis = rec.pivot.visible;
    rec.pivot.visible = true;

    const pivotWorldPos = new THREE.Vector3();
    const pivotWorldQuat = new THREE.Quaternion();
    rec.pivot.getWorldPosition(pivotWorldPos);
    rec.pivot.getWorldQuaternion(pivotWorldQuat);

    // Clone the actual 3D part hierarchy
    const rawClone = rec.pivot.clone(true);
    rawClone.position.set(0, 0, 0);
    rawClone.rotation.set(0, 0, 0);
    rawClone.scale.set(1, 1, 1);
    rawClone.visible = true;

    // Strip exhaust plume cones and replace ship-center-uniform hull materials with clean
    // livery-matched scarred PBR materials so the detached wing/tail/thruster looks 100% like
    // the real ship part everywhere in space (even after the ship flies away or repairs!).
    const staticDebrisMatCache = new Map<THREE.Material, THREE.Material>();
    const toRemove: THREE.Object3D[] = [];
    rawClone.traverse((child) => {
      child.matrixAutoUpdate = true;
      child.visible = true;
      if (child.userData && child.userData.isExhaustPlume) {
        toRemove.push(child);
        return;
      }
      if ((child as THREE.Mesh).isMesh) {
        const mesh = child as THREE.Mesh;
        const srcMat = mesh.material as THREE.MeshStandardMaterial;
        if (srcMat && !Array.isArray(srcMat)) {
          let cached = staticDebrisMatCache.get(srcMat);
          if (!cached) {
            const isEmissive = srcMat === mats.emissiveCore || srcMat === mats.emissiveAccent || srcMat === mats.navPort || srcMat === mats.navStarboard;
            const clonedMat = new THREE.MeshStandardMaterial({
              color: srcMat.color ? srcMat.color.clone().multiplyScalar(isEmissive ? 0.55 : 0.78) : new THREE.Color('#64748b'),
              map: srcMat.map ?? null,
              normalMap: srcMat.normalMap ?? null,
              normalScale: srcMat.normalScale ? srcMat.normalScale.clone() : new THREE.Vector2(0.7, 0.7),
              roughness: isEmissive ? 0.35 : Math.min(0.88, (srcMat.roughness ?? 0.4) + 0.22),
              metalness: isEmissive ? 0.2 : Math.max(0.35, (srcMat.metalness ?? 0.6) * 0.9),
              emissive: isEmissive && srcMat.emissive ? srcMat.emissive.clone() : new THREE.Color('#000000'),
              emissiveIntensity: isEmissive ? 0.65 : 0,
            });
            cached = clonedMat;
            staticDebrisMatCache.set(srcMat, cached);
          }
          mesh.material = cached;
          mesh.userData.ownedMaterial = true;
        }
      }
    });
    for (const rem of toRemove) {
      rem.parent?.remove(rem);
    }

    // Add a charred glowing sheared fracture cap right at the snapped root of the flying part
    const capMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#ff5511'),
      emissive: new THREE.Color('#ff3b00'),
      emissiveIntensity: 2.2,
      roughness: 0.4,
      metalness: 0.2,
      toneMapped: false,
    });
    const capMesh = new THREE.Mesh(
      new THREE.BoxGeometry(0.24, 0.28, 0.85),
      capMat
    );
    capMesh.userData.ownedGeometry = true;
    capMesh.userData.ownedMaterial = true;
    rawClone.add(capMesh);

    // Recenter cloned meshes around their true 3D geometric center so tumbling spin looks physically natural
    rawClone.updateMatrixWorld(true);
    const bbox = new THREE.Box3().setFromObject(rawClone);
    const localCenter = new THREE.Vector3();
    if (!bbox.isEmpty()) {
      bbox.getCenter(localCenter);
    }

    const wrapper = new THREE.Group();
    rawClone.position.copy(localCenter).negate();
    wrapper.add(rawClone);

    const worldCenterOffset = localCenter.clone().applyQuaternion(pivotWorldQuat);
    const finalWorldPos = pivotWorldPos.clone().add(worldCenterOffset);

    rec.pivot.visible = prevVis;

    return {
      partId,
      mesh: wrapper,
      worldPos: finalWorldPos,
      worldQuat: pivotWorldQuat,
      localOutwardDir: rec.localOutwardDir.clone(),
      massKg: rec.massKg,
      dragCoeff: rec.dragCoeff,
    };
  };

  // Zero-GC scratch buffers for orientation-aware reentry thermal & ship-local damage shading
  const _airflowBodyScratch = new THREE.Vector3(0, 0, -1);
  const _airflowWorldScratch = new THREE.Vector3(0, 0, -1);
  const _shipWorldPosScratch = new THREE.Vector3();
  const _shipWorldQuatScratch = new THREE.Quaternion();
  const _shipRightScratch = new THREE.Vector3(1, 0, 0);
  const _shipUpScratch = new THREE.Vector3(0, 1, 0);
  const _shipFwdScratch = new THREE.Vector3(0, 0, 1);
  let lastSheathColorHex = '#ff8c2e';
  let wasThermallyHot = true;
  let wasDamaged = true;

  const updateAnimation = (
    time: number,
    throttle: number,
    boosting: boolean,
    rollInput: number,
    pitchInput: number,
    visualBankRad = 0,
    muzzleFlash = 0,
    reentryHeat = 0,
    telemetry?: ThrusterTelemetryVisuals
  ) => {
    // Strictly decoupled dynamic visual banking ONLY — NEVER push the ship hull backward on fire!
    root.rotation.z = visualBankRad;
    root.rotation.x = THREE.MathUtils.clamp(pitchInput * 0.055, -0.09, 0.09);
    root.position.set(0, 0, 0);

    // 1. Structure-Conformant Atmospheric Re-entry Plasma & Geometry-Aware Hull Surface Heating
    const clampedHeat = Math.max(0, Math.min(1.25, reentryHeat));
    const structHeat = telemetry?.structuralHeat;
    const aoaRad = telemetry?.aoaRad ?? 0;
    const sideslipRad = telemetry?.sideslipRad ?? 0;
    const plasmaHex = telemetry?.plasmaColorHex ?? '#ff8c2e';
    const afBody = telemetry?.airflowDirBody ?? structHeat?.airflowDirBody;

    if (afBody) {
      _airflowBodyScratch.set(afBody.x, afBody.y, afBody.z);
      if (_airflowBodyScratch.lengthSq() > 1e-6) {
        _airflowBodyScratch.normalize();
      } else {
        _airflowBodyScratch.set(0, 0, -1);
      }
    } else {
      _airflowBodyScratch.set(0, 0, -1);
    }

    // Drive geometry- and orientation-aware PBR hull material thermal glow directly on nose/wings/belly/flanks
    const isThermallyHot = clampedHeat > 0.002;
    if (isThermallyHot || wasThermallyHot) {
      wasThermallyHot = isThermallyHot;
      outerRoot.getWorldQuaternion(_shipWorldQuatScratch);
      outerRoot.getWorldPosition(_shipWorldPosScratch);
      _airflowWorldScratch.copy(_airflowBodyScratch).applyQuaternion(_shipWorldQuatScratch).normalize();
      mats.updateThermalUniforms(clampedHeat, _airflowWorldScratch, _shipWorldPosScratch, plasmaHex, time);
    }

    // 1b. Localized 5-Stage Component Damage Visuals:
    //     - True ship-local coordinates for scratches, physical dents, blast craters & glowing fractures
    //     - Real physical bending/warping (Stages 2–3) on wings, tails, engines & cannons
    //     - Real part disappearance + glowing jagged broken stump reveal (Stage 4 / detached)
    const dmgState = telemetry?.damageState;
    let portEngineRatio = 1.0;
    let starboardEngineRatio = 1.0;
    let portWingDmg = 0;
    let starboardWingDmg = 0;
    if (dmgState) {
      const m = dmgState.modules;
      portWingDmg = THREE.MathUtils.clamp(1 - (m.leftWing ?? 100) / 100, 0, 1);
      starboardWingDmg = THREE.MathUtils.clamp(1 - (m.rightWing ?? 100) / 100, 0, 1);
      const noseDmg = THREE.MathUtils.clamp(
        1 - Math.min(m.cockpit ?? 100, m.sensorsTargeting ?? 100) / 100,
        0,
        1
      );
      const aftDmg = THREE.MathUtils.clamp(
        1 - Math.min(m.mainEngines ?? 100, m.stabilizer ?? 100) / 100,
        0,
        1
      );
      const hullDmg = THREE.MathUtils.clamp(1 - (m.hull ?? 100) / 100, 0, 1);
      const tailDmg = THREE.MathUtils.clamp(1 - (m.stabilizer ?? 100) / 100, 0, 1);
      const wepDmg = THREE.MathUtils.clamp(1 - (m.weapons ?? 100) / 100, 0, 1);
      const portEngDmg = THREE.MathUtils.clamp(1 - (dmgState.portEngineHealth ?? 100) / 100, 0, 1);
      const stbdEngDmg = THREE.MathUtils.clamp(1 - (dmgState.starboardEngineHealth ?? 100) / 100, 0, 1);
      const powerHealth = m.electricalPower ?? 100;
      const arcPulse =
        powerHealth < 60
          ? Math.max(0, Math.sin(time * 31.0) * 0.75 + 0.25) * ((60 - powerHealth) / 60)
          : 0;

      const maxAnyDmg = Math.max(portWingDmg, starboardWingDmg, noseDmg, aftDmg, hullDmg, tailDmg, wepDmg);
      const isDamaged = maxAnyDmg > 0.01 || detachedVisualSet.size > 0;
      if (isDamaged || wasDamaged) {
        wasDamaged = isDamaged;
        outerRoot.updateMatrixWorld(true);
        root.matrixWorld.extractBasis(_shipRightScratch, _shipUpScratch, _shipFwdScratch);
        _shipRightScratch.normalize();
        _shipUpScratch.normalize();
        _shipFwdScratch.normalize();
        _shipWorldPosScratch.setFromMatrixPosition(root.matrixWorld);
        mats.updateDamageUniforms(
          portWingDmg,
          starboardWingDmg,
          noseDmg,
          aftDmg,
          hullDmg,
          arcPulse,
          _shipWorldPosScratch,
          _shipRightScratch,
          _shipUpScratch,
          _shipFwdScratch,
          time
        );
      }

      // Drive real physical bending (Stage 2–3) and full detachment + stump reveal (Stage 4) on each sub-assembly
      for (const rec of detachableMap.values()) {
        const isDetached = detachedVisualSet.has(rec.id);
        rec.pivot.visible = !isDetached;
        if (rec.stump) {
          rec.stump.visible = isDetached;
        }
        if (!isDetached) {
          let partDmg = 0;
          if (rec.id === 'leftWing') partDmg = portWingDmg;
          else if (rec.id === 'rightWing') partDmg = starboardWingDmg;
          else if (rec.id === 'leftTail' || rec.id === 'rightTail') partDmg = tailDmg;
          else if (rec.id === 'portEngine') partDmg = portEngDmg;
          else if (rec.id === 'starboardEngine') partDmg = stbdEngDmg;
          else if (rec.id === 'leftWeapon' || rec.id === 'rightWeapon') partDmg = wepDmg;
          else if (rec.id === 'noseArmor') partDmg = noseDmg;

          if (partDmg > 0.22) {
            const bend = THREE.MathUtils.clamp((partDmg - 0.22) / 0.78, 0, 1);
            const rattle = Math.sin(time * (28 + rec.side * 5)) * 0.018 * bend * (0.35 + Math.abs(throttle));
            if (rec.id === 'leftWing' || rec.id === 'rightWing') {
              // Damaged wing visibly droops & sweeps crookedly backward with aerodynamic flutter!
              rec.pivot.rotation.set(
                bend * 0.08 + rattle,
                rec.baseRot.y + rec.side * bend * 0.19,
                rec.baseRot.z + rec.side * -bend * 0.26 + rattle * 0.8
              );
            } else if (rec.id === 'leftTail' || rec.id === 'rightTail') {
              // Damaged tail fin cants crookedly sideways and twists
              rec.pivot.rotation.set(
                rec.baseRot.x + bend * 0.16,
                rec.baseRot.y + (rec.side || 1) * bend * 0.18,
                rec.baseRot.z + (rec.side || 1) * bend * 0.34 + rattle
              );
            } else if (rec.id === 'portEngine' || rec.id === 'starboardEngine') {
              // Damaged thruster nacelle tilts misaligned and shudders violently under thrust
              rec.pivot.rotation.set(
                rec.baseRot.x - bend * 0.14 + rattle * 2.2,
                rec.baseRot.y + rec.side * bend * 0.16 + rattle * 1.6,
                rec.baseRot.z + rattle * 1.4
              );
            } else if (rec.id === 'noseArmor') {
              rec.pivot.rotation.set(bend * 0.14, bend * 0.09, -bend * 0.11);
            } else {
              // Bent weapon barrel
              rec.pivot.rotation.set(-bend * 0.12, rec.side * bend * 0.18, 0);
            }
          } else {
            rec.pivot.rotation.copy(rec.baseRot);
          }
        }
      }

      // Pulse molten ember glow on exposed broken stumps while any part is sheared off
      if (detachedVisualSet.size > 0) {
        stumpEmberMat.emissiveIntensity = 2.1 + Math.sin(time * 9.5) * 0.65;
      }

      portEngineRatio =
        dmgState.disabled || detachedVisualSet.has('portEngine')
          ? 0
          : THREE.MathUtils.clamp(dmgState.portEngineHealth / 100, 0, 1);
      starboardEngineRatio =
        dmgState.disabled || detachedVisualSet.has('starboardEngine')
          ? 0
          : THREE.MathUtils.clamp(dmgState.starboardEngineHealth / 100, 0, 1);
    }

    reentryRig.group.visible = clampedHeat > 0.035;
    if (reentryRig.group.visible) {
      const noseH = structHeat ? structHeat.noseStagnationHeat : clampedHeat;
      const wingH = structHeat ? structHeat.wingLeadingEdgeHeat : clampedHeat * 0.92;
      const bellyH = structHeat ? structHeat.ventralBellyHeat : clampedHeat * 0.82;

      if (plasmaHex !== lastSheathColorHex) {
        lastSheathColorHex = plasmaHex;
        reentryRig.noseMat.uniforms.uPlasmaColor.value.set(plasmaHex);
        reentryRig.wingEdgeMat.uniforms.uPlasmaColor.value.set(plasmaHex);
        reentryRig.bellyMat.uniforms.uPlasmaColor.value.set(plasmaHex);
      }

      reentryRig.noseMat.uniforms.uTime.value = time;
      reentryRig.noseMat.uniforms.uHeat.value = noseH;
      reentryRig.noseMat.uniforms.uAoaRad.value = aoaRad;
      (reentryRig.noseMat.uniforms.uAirflowDir.value as THREE.Vector3).copy(_airflowBodyScratch);

      reentryRig.wingEdgeMat.uniforms.uTime.value = time;
      reentryRig.wingEdgeMat.uniforms.uHeat.value = wingH;
      reentryRig.wingEdgeMat.uniforms.uAoaRad.value = aoaRad;
      (reentryRig.wingEdgeMat.uniforms.uAirflowDir.value as THREE.Vector3).copy(_airflowBodyScratch);

      reentryRig.bellyMat.uniforms.uTime.value = time;
      reentryRig.bellyMat.uniforms.uHeat.value = bellyH;
      reentryRig.bellyMat.uniforms.uAoaRad.value = aoaRad;
      (reentryRig.bellyMat.uniforms.uAirflowDir.value as THREE.Vector3).copy(_airflowBodyScratch);

      // Aerodynamic shock-envelope shift with Angle of Attack & Sideslip
      reentryRig.group.rotation.x = THREE.MathUtils.clamp(aoaRad * 0.24, -0.18, 0.18);
      reentryRig.group.rotation.y = THREE.MathUtils.clamp(-sideslipRad * 0.22, -0.16, 0.16);
    }

    // 2. Crisp cannon muzzle flash flares at wingtip barrels
    const flashVisible = muzzleFlash > 0.04;
    for (let i = 0; i < muzzleFlashes.length; i++) {
      const fg = muzzleFlashes[i];
      fg.visible = flashVisible;
      if (flashVisible) {
        const s = 0.45 + muzzleFlash * 0.95;
        fg.scale.set(s, s, 0.55 + muzzleFlash * 1.15);
        fg.rotation.z = time * 42 + i * 1.7;
      }
    }
    if (muzzleLight) {
      muzzleLight.intensity = flashVisible ? muzzleFlash * 9.5 : 0;
    }

    // 3. De Laval Main Thruster Plume Scaling, Mach Shock Diamonds, Asymmetric Engine Damage & Brake Cutoff
    const brakeActive = Boolean(telemetry?.brakeHeld);
    const rawSpool =
      telemetry?.mainSpool !== undefined
        ? telemetry.mainSpool
        : brakeActive
        ? 0
        : Math.max(0, throttle);
    const effectiveSpool = brakeActive ? 0 : Math.max(0, Math.min(1.55, rawSpool));
    const expansionRatio = telemetry?.plumeExpansionRatio ?? 1.15;
    const machDiamonds =
      telemetry?.machDiamondIntensity ??
      (effectiveSpool > 0.02 ? Math.min(1.0, 0.45 + effectiveSpool * 0.45) : 0);

    // Dramatic, physically responsive flame progression from 0% -> 100% -> Boost without excessive bloom!
    // When brakeActive is true or effectiveSpool <= 0.008, main rear thrusters turn COMPLETELY OFF!
    const plumesActive = !brakeActive && effectiveSpool > 0.008;
    const plumeScaleZ = !plumesActive
      ? 0.001
      : boosting
      ? 1.58
      : 0.14 + effectiveSpool * 1.12;
    const plumeScaleXY = !plumesActive
      ? 0.001
      : (boosting ? 1.08 : 0.42 + effectiveSpool * 0.54) *
        THREE.MathUtils.clamp(expansionRatio * 0.85, 0.7, 1.15);
    const shaderIntensity = !plumesActive
      ? 0.0
      : boosting
      ? 1.12
      : 0.14 + effectiveSpool * 0.74;

    for (const plume of exhaustPlumes) {
      const side = (plume.userData.engineSide as number) || 0;
      const sideHealthRatio =
        side < 0
          ? portEngineRatio
          : side > 0
          ? starboardEngineRatio
          : (portEngineRatio + starboardEngineRatio) * 0.5;
      // Sputtering flameout jitter when an individual engine is damaged (< 65% health)
      const sideSputter =
        sideHealthRatio < 0.65
          ? 1.0 - (0.65 - sideHealthRatio) * 0.55 * (0.5 + 0.5 * Math.sin(time * 47.0 + side * 2.1))
          : 1.0;
      const sideGain = sideHealthRatio * sideSputter;
      const thisPlumeActive = plumesActive && sideHealthRatio > 0.025 && sideGain > 0.04;
      plume.visible = thisPlumeActive;
      if (thisPlumeActive) {
        const isInner = Boolean(plume.userData.isInnerCore);
        const coreZ = (isInner ? plumeScaleZ * 0.88 : plumeScaleZ) * (0.35 + 0.65 * sideGain);
        const coreXY = (isInner ? plumeScaleXY * 0.82 : plumeScaleXY) * (0.45 + 0.55 * sideGain);
        plume.scale.set(coreXY, coreXY, coreZ);
        const mat = plume.material as THREE.ShaderMaterial;
        mat.uniforms.uTime.value = time;
        mat.uniforms.uIntensity.value = (isInner ? shaderIntensity * 0.95 : shaderIntensity) * sideGain;
        mat.uniforms.uExpansion.value = expansionRatio;
        mat.uniforms.uShockDiamonds.value = machDiamonds * sideHealthRatio;
      }
    }

    // 4. Articulated Variable-Geometry Nozzle Petals (pinch closed on brake/idle, flare open on high thrust/boost, twitch when damaged)
    const petalFlareAngle = !plumesActive
      ? -0.26
      : boosting
      ? 0.16
      : -0.18 + effectiveSpool * 0.24;
    for (let i = 0; i < nozzlePetals.length; i++) {
      const np = nozzlePetals[i];
      const sideRatio = np.engineSide < 0 ? portEngineRatio : np.engineSide > 0 ? starboardEngineRatio : 1;
      const damageTwitch =
        sideRatio < 0.6 ? Math.sin(time * 38.0 + i * 1.9) * 0.09 * (0.6 - sideRatio) : 0;
      np.mesh.rotation.x = sideRatio <= 0.03 ? -0.32 : petalFlareAngle + damageTwitch;
    }

    // 5. Forward-Facing Retro-Braking Thruster Jets (ignite when Brake or Reverse is active)
    const retroSpool =
      telemetry?.retroSpool !== undefined
        ? telemetry.retroSpool
        : brakeActive
        ? 0.85
        : throttle < -0.05
        ? Math.min(1, Math.abs(throttle))
        : 0;
    const retroActive = retroSpool > 0.02;
    for (let i = 0; i < retroPlumes.length; i++) {
      const rp = retroPlumes[i];
      rp.visible = retroActive;
      if (retroActive) {
        const rsXY = 0.6 + retroSpool * 0.45;
        const rsZ = 0.4 + retroSpool * 0.85;
        rp.scale.set(rsXY, rsXY, rsZ);
        const rMat = rp.material as THREE.ShaderMaterial;
        rMat.uniforms.uTime.value = time;
        rMat.uniforms.uIntensity.value = 0.35 + retroSpool * 0.65;
      }
    }

    // 6. Emissive Core & Dynamic PointLight response (balanced to avoid blowing out UnrealBloomPass)
    const avgEngineRatio = (portEngineRatio + starboardEngineRatio) * 0.5;
    mats.emissiveCore.emissiveIntensity = !plumesActive
      ? 0.22 * Math.max(0.25, avgEngineRatio)
      : (boosting ? 1.95 : 0.45 + effectiveSpool * 0.95) * avgEngineRatio;

    if (thrusterLight) {
      thrusterLight.intensity = !plumesActive
        ? 0.08
        : (boosting ? 4.8 : 0.35 + effectiveSpool * 2.4) * avgEngineRatio;
    }

    // 7. Control surface deflection & Stage 2..4 physical wing deformation on ailerons
    for (const flap of ailerons) {
      const side = (flap.userData.side as number) || 1;
      const wingDmg = side < 0 ? portWingDmg : starboardWingDmg;
      const deformTwist = wingDmg > 0.35 ? (wingDmg - 0.35) * 0.48 * side : 0;
      flap.visible = wingDmg < 0.88; // Detaches at Stage 4 severe wing breakup!
      flap.rotation.x = THREE.MathUtils.clamp(
        pitchInput * 0.35 + rollInput * side * 0.38 + deformTwist,
        -0.55,
        0.55
      );
      flap.rotation.z = deformTwist * 0.65;
    }

    // 8. Rotating ion shroud rings (stutter when power or engines are heavily damaged)
    for (const rotor of rotors) {
      rotor.rotation.z = time * (boosting ? 4.4 : 0.8 + effectiveSpool * 1.8) * Math.max(0.15, avgEngineRatio);
    }
  };

  const dispose = () => {
    for (const g of geometries) g.dispose();
    for (const m of extraMaterials) m.dispose();
    mats.dispose();
  };

  return {
    root: outerRoot,
    visualRoot: root,
    materials: mats,
    engineAnchors,
    weaponAnchors,
    exhaustPlumes,
    thrusterLight,
    animatedParts: { ailerons, rotors },
    detachablePartIds: Array.from(detachableMap.keys()),
    setDetachedParts,
    cloneDetachablePart,
    updateAnimation,
    dispose,
  };
}
