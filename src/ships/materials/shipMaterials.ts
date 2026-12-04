import * as THREE from 'three';
import { LIVERY_SPECS } from '../../../shared/constants/ships';
import type { LiveryId } from '../../../shared/types/game';
import { getProceduralTextures } from './proceduralTextures';

export interface ShipMaterialSet {
  hullPrimary: THREE.MeshPhysicalMaterial;
  hullSecondary: THREE.MeshStandardMaterial;
  armorDark: THREE.MeshStandardMaterial;
  metallicTrim: THREE.MeshStandardMaterial;
  nozzleMetal: THREE.MeshStandardMaterial;
  canopyGlass: THREE.MeshPhysicalMaterial;
  cockpitInterior: THREE.MeshStandardMaterial;
  emissiveCore: THREE.MeshStandardMaterial;
  emissiveAccent: THREE.MeshStandardMaterial;
  navPort: THREE.MeshStandardMaterial;
  navStarboard: THREE.MeshStandardMaterial;
  updateThermalUniforms: (
    heatNorm: number,
    airflowWorldDir: THREE.Vector3,
    shipCenterWorld: THREE.Vector3,
    plasmaColorHex: string,
    time: number
  ) => void;
  updateDamageUniforms: (
    portDmg: number,
    starboardDmg: number,
    noseDmg: number,
    aftDmg: number,
    hullDmg: number,
    arcPulse: number,
    shipCenterWorld?: THREE.Vector3,
    shipRight?: THREE.Vector3,
    shipUp?: THREE.Vector3,
    shipForward?: THREE.Vector3,
    time?: number
  ) => void;
  dispose: () => void;
}

interface SharedReentryThermalUniforms {
  uReentryHeat: { value: number };
  uAirflowWorldDir: { value: THREE.Vector3 };
  uShipCenterWorld: { value: THREE.Vector3 };
  uShipRight: { value: THREE.Vector3 };
  uShipUp: { value: THREE.Vector3 };
  uShipForward: { value: THREE.Vector3 };
  uPlasmaColor: { value: THREE.Color };
  uThermalTime: { value: number };
  /** (x: portWingDmg, y: starboardWingDmg, z: noseCockpitDmg, w: aftEngineDmg) in 0..1 */
  uZoneDamageA: { value: THREE.Vector4 };
  /** (x: hullCoreDmg, y: electricalArcPulse) in 0..1 */
  uZoneDamageB: { value: THREE.Vector2 };
  uDamageTex: { value: THREE.Texture };
}

let cachedDamageDetailTexture: THREE.Texture | null = null;

/**
 * Deterministic seeded PRNG for procedural battle-damage texture generation.
 */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Generates a tileable 512x512 RGB procedural battle-damage texture cached globally:
 * - R channel: Crisp metallic gouge scratches, ricochet scrapes & chipped paint streaks
 * - G channel: Carbon blast scorch craters, soot splatters & thermal burn halos
 * - B channel: Physical hull impact dent depressions & buckled panel crease lines
 */
function getBattleDamageTexture(): THREE.Texture {
  if (cachedDamageDetailTexture) return cachedDamageDetailTexture;

  if (typeof document === 'undefined') {
    const data = new Uint8Array([0, 0, 0, 255]);
    const fallback = new THREE.DataTexture(data, 1, 1);
    fallback.needsUpdate = true;
    cachedDamageDetailTexture = fallback;
    return fallback;
  }

  const size = 512;
  const rCanvas = document.createElement('canvas');
  const gCanvas = document.createElement('canvas');
  const bCanvas = document.createElement('canvas');
  rCanvas.width = gCanvas.width = bCanvas.width = size;
  rCanvas.height = gCanvas.height = bCanvas.height = size;
  const rCtx = rCanvas.getContext('2d')!;
  const gCtx = gCanvas.getContext('2d')!;
  const bCtx = bCanvas.getContext('2d')!;

  rCtx.fillStyle = '#000';
  rCtx.fillRect(0, 0, size, size);
  gCtx.fillStyle = '#000';
  gCtx.fillRect(0, 0, size, size);
  bCtx.fillStyle = '#000';
  bCtx.fillRect(0, 0, size, size);

  const rand = mulberry32(948271);

  const drawWrapped = (fn: (ox: number, oy: number) => void) => {
    for (let ox = -size; ox <= size; ox += size) {
      for (let oy = -size; oy <= size; oy += size) {
        fn(ox, oy);
      }
    }
  };

  // 1. R CHANNEL: Long directional aerospace ricochet scratches + jagged paint scrapes
  rCtx.lineCap = 'round';
  for (let i = 0; i < 165; i++) {
    const x0 = rand() * size;
    const y0 = rand() * size;
    // Mix of streamwise (front-to-back) scratches and glancing cross-gouges
    const angle = rand() < 0.68
      ? (rand() - 0.5) * 0.55 + Math.PI * 0.5
      : rand() * Math.PI * 2;
    const len = 24 + rand() * 118;
    const x1 = x0 + Math.cos(angle) * len;
    const y1 = y0 + Math.sin(angle) * len;
    const mx = (x0 + x1) * 0.5 + (rand() - 0.5) * 14;
    const my = (y0 + y1) * 0.5 + (rand() - 0.5) * 14;
    const width = i < 38 ? 2.6 + rand() * 3.4 : 1.0 + rand() * 2.1;
    const alpha = 0.55 + rand() * 0.45;

    drawWrapped((ox, oy) => {
      // Soft chipped paint rim
      rCtx.strokeStyle = `rgba(180,180,180,${alpha * 0.42})`;
      rCtx.lineWidth = width + 2.8;
      rCtx.beginPath();
      rCtx.moveTo(x0 + ox, y0 + oy);
      rCtx.quadraticCurveTo(mx + ox, my + oy, x1 + ox, y1 + oy);
      rCtx.stroke();

      // Razor-sharp exposed titanium scratch core
      rCtx.strokeStyle = `rgba(255,255,255,${alpha})`;
      rCtx.lineWidth = width;
      rCtx.beginPath();
      rCtx.moveTo(x0 + ox, y0 + oy);
      rCtx.quadraticCurveTo(mx + ox, my + oy, x1 + ox, y1 + oy);
      rCtx.stroke();
    });
  }

  // 2. G CHANNEL: Blast scorch craters, carbon burn marks & soot streaks
  for (let i = 0; i < 42; i++) {
    const cx = rand() * size;
    const cy = rand() * size;
    const rad = 18 + rand() * 54;
    const intensity = 0.55 + rand() * 0.45;
    drawWrapped((ox, oy) => {
      const grad = gCtx.createRadialGradient(cx + ox, cy + oy, rad * 0.08, cx + ox, cy + oy, rad);
      grad.addColorStop(0, `rgba(255,255,255,${intensity})`);
      grad.addColorStop(0.45, `rgba(215,215,215,${intensity * 0.72})`);
      grad.addColorStop(0.78, `rgba(110,110,110,${intensity * 0.35})`);
      grad.addColorStop(1, 'rgba(0,0,0,0)');
      gCtx.fillStyle = grad;
      gCtx.beginPath();
      gCtx.arc(cx + ox, cy + oy, rad, 0, Math.PI * 2);
      gCtx.fill();
    });
  }
  // Directional carbon smoke streaks trailing aft from blast impacts
  for (let i = 0; i < 48; i++) {
    const x0 = rand() * size;
    const y0 = rand() * size;
    const len = 36 + rand() * 95;
    const width = 6 + rand() * 18;
    drawWrapped((ox, oy) => {
      const grad = gCtx.createLinearGradient(x0 + ox, y0 + oy, x0 + ox, y0 + oy + len);
      grad.addColorStop(0, 'rgba(240,240,240,0.68)');
      grad.addColorStop(1, 'rgba(0,0,0,0)');
      gCtx.strokeStyle = grad;
      gCtx.lineWidth = width;
      gCtx.lineCap = 'round';
      gCtx.beginPath();
      gCtx.moveTo(x0 + ox, y0 + oy);
      gCtx.lineTo(x0 + ox + (rand() - 0.5) * 14, y0 + oy + len);
      gCtx.stroke();
    });
  }

  // 3. B CHANNEL: Deep impact dent craters + buckled metal crease lines
  for (let i = 0; i < 55; i++) {
    const cx = rand() * size;
    const cy = rand() * size;
    const rx = 14 + rand() * 34;
    const ry = 12 + rand() * 32;
    const rot = rand() * Math.PI;
    const depth = 0.6 + rand() * 0.4;
    drawWrapped((ox, oy) => {
      bCtx.save();
      bCtx.translate(cx + ox, cy + oy);
      bCtx.rotate(rot);
      bCtx.scale(rx, ry);
      const grad = bCtx.createRadialGradient(0, 0, 0.05, 0, 0, 1.0);
      grad.addColorStop(0, `rgba(255,255,255,${depth})`);
      grad.addColorStop(0.55, `rgba(185,185,185,${depth * 0.72})`);
      grad.addColorStop(0.86, `rgba(65,65,65,${depth * 0.3})`);
      grad.addColorStop(1, 'rgba(0,0,0,0)');
      bCtx.fillStyle = grad;
      bCtx.beginPath();
      bCtx.arc(0, 0, 1.0, 0, Math.PI * 2);
      bCtx.fill();
      bCtx.restore();
    });
  }
  // Sharp jagged structural crease / fracture cracks in B channel
  for (let i = 0; i < 36; i++) {
    let x = rand() * size;
    let y = rand() * size;
    const segs = 3 + Math.floor(rand() * 4);
    const pts: Array<[number, number]> = [[x, y]];
    let ang = rand() * Math.PI * 2;
    for (let s = 0; s < segs; s++) {
      ang += (rand() - 0.5) * 1.1;
      const step = 12 + rand() * 24;
      x += Math.cos(ang) * step;
      y += Math.sin(ang) * step;
      pts.push([x, y]);
    }
    drawWrapped((ox, oy) => {
      bCtx.strokeStyle = 'rgba(255,255,255,0.88)';
      bCtx.lineWidth = 2.2;
      bCtx.beginPath();
      bCtx.moveTo(pts[0][0] + ox, pts[0][1] + oy);
      for (let k = 1; k < pts.length; k++) {
        bCtx.lineTo(pts[k][0] + ox, pts[k][1] + oy);
      }
      bCtx.stroke();
    });
  }

  // Pack R, G, B channels into one compact RGBA CanvasTexture
  const outCanvas = document.createElement('canvas');
  outCanvas.width = size;
  outCanvas.height = size;
  const outCtx = outCanvas.getContext('2d')!;
  const rData = rCtx.getImageData(0, 0, size, size).data;
  const gData = gCtx.getImageData(0, 0, size, size).data;
  const bData = bCtx.getImageData(0, 0, size, size).data;
  const outImg = outCtx.createImageData(size, size);
  const out = outImg.data;
  for (let i = 0; i < out.length; i += 4) {
    out[i] = rData[i];
    out[i + 1] = gData[i];
    out[i + 2] = bData[i];
    out[i + 3] = 255;
  }
  outCtx.putImageData(outImg, 0, 0);

  const tex = new THREE.CanvasTexture(outCanvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  cachedDamageDetailTexture = tex;
  return tex;
}

/**
 * Injects geometry- and orientation-aware atmospheric reentry convective heating
 * AND 5-stage localized 3D component damage (Stage 1 crisp bare-metal scratches,
 * Stage 2 shaded physical dents & carbon scorch marks, Stage 3 buckled panels &
 * dark blast craters, Stage 4 severe vertex deformation & glowing internal fractures)
 * in TRUE ship-local coordinates across every mesh of the spacecraft.
 */
function enhanceShipMaterialWithReentryThermal(
  mat: THREE.MeshStandardMaterial,
  sharedUniforms: SharedReentryThermalUniforms,
  thermalWeight: number,
  keySuffix: string
) {
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uReentryHeat = sharedUniforms.uReentryHeat;
    shader.uniforms.uAirflowWorldDir = sharedUniforms.uAirflowWorldDir;
    shader.uniforms.uShipCenterWorld = sharedUniforms.uShipCenterWorld;
    shader.uniforms.uShipRight = sharedUniforms.uShipRight;
    shader.uniforms.uShipUp = sharedUniforms.uShipUp;
    shader.uniforms.uShipForward = sharedUniforms.uShipForward;
    shader.uniforms.uPlasmaColor = sharedUniforms.uPlasmaColor;
    shader.uniforms.uThermalTime = sharedUniforms.uThermalTime;
    shader.uniforms.uThermalWeight = { value: thermalWeight };
    shader.uniforms.uZoneDamageA = sharedUniforms.uZoneDamageA;
    shader.uniforms.uZoneDamageB = sharedUniforms.uZoneDamageB;
    shader.uniforms.uDamageTex = sharedUniforms.uDamageTex;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform vec3 uShipCenterWorld;
        uniform vec3 uShipRight;
        uniform vec3 uShipUp;
        uniform vec3 uShipForward;
        uniform vec4 uZoneDamageA;
        uniform vec2 uZoneDamageB;
        varying vec3 vReentryWorldPos;
        varying vec3 vReentryWorldNormal;
        varying vec3 vShipLocalPos;
        varying vec3 vShipLocalNormal;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vec3 rawWorldP = (modelMatrix * vec4(transformed, 1.0)).xyz;
        vec3 rawRelW = rawWorldP - uShipCenterWorld;
        vec3 shipP = vec3(
          dot(rawRelW, uShipRight),
          dot(rawRelW, uShipUp),
          dot(rawRelW, uShipForward)
        );
        float maxZoneDmg = max(max(uZoneDamageA.x, uZoneDamageA.y), max(uZoneDamageA.z, max(uZoneDamageA.w, uZoneDamageB.x)));
        if (maxZoneDmg > 0.22) {
          float portW = smoothstep(-0.35, -2.35, shipP.x) * uZoneDamageA.x;
          float stbdW = smoothstep(0.35, 2.35, shipP.x) * uZoneDamageA.y;
          float noseW = smoothstep(-0.35, -2.65, shipP.z) * uZoneDamageA.z;
          float aftW = smoothstep(0.75, 3.15, shipP.z) * uZoneDamageA.w;
          float coreW = (1.0 - smoothstep(0.95, 2.7, abs(shipP.x))) * uZoneDamageB.x * 0.92;
          float locD = clamp(max(max(portW, stbdW), max(max(noseW, aftW), coreW)), 0.0, 1.0);
          if (locD > 0.24) {
            // Multi-scale physical hull denting & inward panel buckling in true ship-local space
            float dentA = sin(shipP.x * 3.1 + shipP.z * 2.7) * cos(shipP.y * 4.3 - shipP.z * 2.4);
            float dentB = sin(shipP.x * 7.4 - shipP.z * 6.2 + shipP.y * 5.1);
            float craterPocket = smoothstep(-0.15, 0.85, dentA * 0.65 + dentB * 0.35);
            float buckleAmp = smoothstep(0.24, 1.0, locD);
            // Push damaged plating inward along normal + jagged rim crease
            float inwardDisp = (-0.19 * craterPocket + 0.065 * dentB) * buckleAmp;
            transformed += objectNormal * inwardDisp;
          }
        }
        vReentryWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
        vReentryWorldNormal = normalize(mat3(modelMatrix) * objectNormal);
        vec3 finalRelW = vReentryWorldPos - uShipCenterWorld;
        vShipLocalPos = vec3(
          dot(finalRelW, uShipRight),
          dot(finalRelW, uShipUp),
          dot(finalRelW, uShipForward)
        );
        vShipLocalNormal = normalize(vec3(
          dot(vReentryWorldNormal, uShipRight),
          dot(vReentryWorldNormal, uShipUp),
          dot(vReentryWorldNormal, uShipForward)
        ));`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uReentryHeat;
        uniform vec3 uAirflowWorldDir;
        uniform vec3 uShipCenterWorld;
        uniform vec3 uPlasmaColor;
        uniform float uThermalTime;
        uniform float uThermalWeight;
        uniform vec4 uZoneDamageA;
        uniform vec2 uZoneDamageB;
        uniform sampler2D uDamageTex;
        varying vec3 vReentryWorldPos;
        varying vec3 vReentryWorldNormal;
        varying vec3 vShipLocalPos;
        varying vec3 vShipLocalNormal;

        float computeShipLocalDamage(vec3 sp) {
          float portMask = smoothstep(0.65, 2.35, -sp.x) * uZoneDamageA.x;
          float stbdMask = smoothstep(0.65, 2.35, sp.x) * uZoneDamageA.y;
          float noseMask = smoothstep(0.45, 2.55, -sp.z) * (1.0 - smoothstep(1.3, 2.3, abs(sp.x))) * uZoneDamageA.z;
          float aftMask = smoothstep(0.95, 2.95, sp.z) * (1.0 - smoothstep(1.3, 2.3, abs(sp.x))) * uZoneDamageA.w;
          float coreMask = (1.0 - smoothstep(0.85, 1.85, abs(sp.x))) * uZoneDamageB.x * 0.92;
          return clamp(max(max(portMask, stbdMask), max(max(noseMask, aftMask), coreMask)), 0.0, 1.0);
        }

        vec3 sampleTriplanarDamage(vec3 sp, vec3 sn) {
          vec3 w = abs(sn);
          w = pow(w, vec3(3.0));
          w /= max(0.001, w.x + w.y + w.z);
          vec3 sTop = texture2D(uDamageTex, sp.xz * 0.21 + vec2(0.19, 0.37)).rgb;
          vec3 sSide = texture2D(uDamageTex, sp.zy * 0.25 + vec2(0.53, 0.11)).rgb;
          vec3 sFront = texture2D(uDamageTex, sp.xy * 0.25 + vec2(0.71, 0.29)).rgb;
          return sTop * w.y + sSide * w.x + sFront * w.z;
        }`
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        if (uReentryHeat > 0.01) {
          vec3 airW = normalize(uAirflowWorldDir);
          float wFace = clamp(dot(normalize(vReentryWorldNormal), airW), 0.0, 1.0);
          float scorch = clamp(wFace * uReentryHeat * uThermalWeight * 0.42, 0.0, 0.42);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.08, 0.05, 0.04), scorch);
        }
        float maxDmgFrag = max(max(uZoneDamageA.x, uZoneDamageA.y), max(uZoneDamageA.z, max(uZoneDamageA.w, uZoneDamageB.x)));
        if (maxDmgFrag > 0.04) {
          float locDmg = computeShipLocalDamage(vShipLocalPos);
          if (locDmg > 0.05) {
            vec3 dmgSample = sampleTriplanarDamage(vShipLocalPos, vShipLocalNormal);
            vec3 dmgSampleFine = sampleTriplanarDamage(vShipLocalPos * 1.85 + vec3(1.4, -0.7, 2.3), vShipLocalNormal);
            // Offset sample for directional 3D dent cavity shadow / highlight relief
            vec3 dmgSampleOff = sampleTriplanarDamage(vShipLocalPos + vec3(0.14, 0.08, 0.14), vShipLocalNormal);

            float scratchRaw = max(dmgSample.r, dmgSampleFine.r * 0.72);
            float craterRaw = clamp(dmgSample.g * 0.78 + dmgSampleFine.g * 0.42, 0.0, 1.0);
            float dentDepth = clamp(dmgSample.b * 0.75 + dmgSampleFine.b * 0.45, 0.0, 1.0);
            float dentSlope = (dmgSampleOff.b - dmgSample.b) * 3.4;

            // Stage 1..4: High-contrast chipped paint + razor-sharp bare titanium scratches
            float scratchStrength = smoothstep(0.05, 0.40, locDmg);
            float chipHalo = smoothstep(0.24, 0.50, scratchRaw) * (1.0 - smoothstep(0.50, 0.76, scratchRaw)) * scratchStrength;
            float bareScratch = smoothstep(0.46, 0.78, scratchRaw) * scratchStrength;
            // Dark exposed primer rim right beside bright metallic gouge so scratches read cleanly on every livery
            diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.06, 0.08, 0.11), chipHalo * 0.85);
            diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.84, 0.89, 0.96), bareScratch * 0.84);

            // Stage 2..4: Deep shaded physical impact dents (dark cavity + bright bent rim highlight)
            float dentStrength = smoothstep(0.20, 0.68, locDmg);
            float dentShadow = clamp(dentDepth * 0.74 + max(0.0, -dentSlope) * 1.0, 0.0, 1.0) * dentStrength;
            float dentRim = clamp(max(0.0, dentSlope) * 1.2, 0.0, 1.0) * dentStrength * smoothstep(0.18, 0.55, dentDepth);
            diffuseColor.rgb *= (1.0 - dentShadow * 0.70);
            diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.76, 0.82, 0.90), dentRim * 0.52);

            // Stage 2..4: Localized blackened blast scorch craters & torn carbonized armor
            float scorchMask = smoothstep(0.24 - locDmg * 0.18, 0.72, craterRaw) * smoothstep(0.18, 0.82, locDmg);
            diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.035, 0.038, 0.045), scorchMask * 0.90);

            // Stage 3..4: Deep torn hull puncture cores showing dark steel inner bulkheads
            float breachCore = smoothstep(0.62, 0.90, craterRaw * dentDepth * 1.35) * smoothstep(0.52, 0.92, locDmg);
            diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.015, 0.015, 0.02), breachCore * 0.95);
          }
        }`
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        float maxDmgRough = max(max(uZoneDamageA.x, uZoneDamageA.y), max(uZoneDamageA.z, max(uZoneDamageA.w, uZoneDamageB.x)));
        if (maxDmgRough > 0.04) {
          float locDmgR = computeShipLocalDamage(vShipLocalPos);
          if (locDmgR > 0.05) {
            vec3 dR = sampleTriplanarDamage(vShipLocalPos, vShipLocalNormal);
            // Bare scratched metal is glossy (low roughness); charred craters are rough matte soot
            float scratchR = smoothstep(0.42, 0.78, dR.r) * smoothstep(0.05, 0.35, locDmgR);
            float sootR = smoothstep(0.28, 0.75, dR.g) * smoothstep(0.22, 0.85, locDmgR);
            roughnessFactor = mix(roughnessFactor, 0.14, scratchR * 0.85);
            roughnessFactor = mix(roughnessFactor, 0.94, sootR * 0.88);
          }
        }`
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        if (uReentryHeat > 0.01) {
          vec3 airW = normalize(uAirflowWorldDir);
          vec3 relPos = vReentryWorldPos - uShipCenterWorld;
          float relLen = max(0.001, length(relPos));
          vec3 relDir = relPos / relLen;

          float rawDot = dot(normalize(vReentryWorldNormal), airW);
          float faceIncidence = smoothstep(-0.28, 0.82, rawDot);
          float protrusion = smoothstep(-0.22, 0.72, dot(relDir, airW));
          float wingSpanEdge = smoothstep(1.2, 4.2, abs(vShipLocalPos.x)) * smoothstep(-0.35, 0.45, dot(relDir, airW));
          float flowCoord = dot(relPos, airW);
          float streakA = sin(flowCoord * 4.5 - uThermalTime * 26.0 + relPos.x * 2.1 + relPos.y * 1.7) * 0.5 + 0.5;
          float streakB = sin(flowCoord * 9.2 - uThermalTime * 38.0 - relPos.z * 2.8) * 0.5 + 0.5;
          float shimmer = 0.78 + 0.22 * (streakA * 0.65 + streakB * 0.35);

          float localHeat = clamp(
            (pow(faceIncidence, 0.72) * (0.45 + 0.82 * protrusion) + wingSpanEdge * 0.55) *
              uReentryHeat *
              uThermalWeight *
              shimmer,
            0.0,
            1.75
          );
          if (localHeat > 0.015) {
            vec3 cherryCol = vec3(0.88, 0.12, 0.02);
            vec3 whiteHot = vec3(1.0, 0.95, 0.80);
            vec3 blackbody = mix(cherryCol, uPlasmaColor * 1.55, smoothstep(0.04, 0.52, localHeat));
            blackbody = mix(blackbody, whiteHot * 2.1, smoothstep(0.58, 1.30, localHeat));
            totalEmissiveRadiance += blackbody * localHeat * 3.2;
          }
        }
        float maxEmissiveDmg = max(max(uZoneDamageA.x, uZoneDamageA.y), max(uZoneDamageA.z, max(uZoneDamageA.w, uZoneDamageB.x)));
        if (maxEmissiveDmg > 0.38) {
          float locDmgE = computeShipLocalDamage(vShipLocalPos);
          if (locDmgE > 0.40) {
            vec3 dE = sampleTriplanarDamage(vShipLocalPos, vShipLocalNormal);
            vec3 dEFine = sampleTriplanarDamage(vShipLocalPos * 1.85 + vec3(1.4, -0.7, 2.3), vShipLocalNormal);
            // Stage 3..4: Glowing molten orange fracture seams inside blast craters & electric-cyan short-circuit arcs
            float fractureLine = smoothstep(0.62, 0.88, dE.b) * smoothstep(0.35, 0.75, dE.g);
            float fineCrack = smoothstep(0.72, 0.94, dEFine.b) * smoothstep(0.30, 0.70, dE.g);
            float seamMask = clamp(fractureLine + fineCrack * 0.75, 0.0, 1.0) * smoothstep(0.40, 0.90, locDmgE);
            float flicker = 0.78 + 0.36 * sin(uThermalTime * 13.0 + vShipLocalPos.z * 4.5 + vShipLocalPos.x * 3.2);
            vec3 emberGlow = vec3(1.25, 0.36, 0.05) * flicker;
            vec3 arcGlow = vec3(0.28, 0.92, 1.2) * uZoneDamageB.y * smoothstep(0.78, 0.96, dEFine.r) * 2.8;
            totalEmissiveRadiance += (emberGlow + arcGlow) * seamMask;
          }
        }`
      );
  };
  mat.customProgramCacheKey = () => `astrion-ship-reentry-dmg-v4-${keySuffix}`;
}

/**
 * Builds a photorealistic multi-material PBR library for a spaceship livery:
 * - Sobel tangent-space normal-mapped anodized aerospace plating with clearcoat
 * - Carbon twill composite armor plating
 * - Brushed titanium hardware & heat-blued thruster alloys
 * - Gold-iridium / tinted fighter canopy glass (uses physical iridescence + high Fresnel
 *   specular instead of costly multi-pass transmission — higher FPS AND crisper realism)
 * - Shape- and orientation-aware atmospheric reentry surface heating shader + 5-stage localized damage shader
 */
export function createShipMaterials(
  liveryId: LiveryId,
  _isSoftwareGl: boolean,
  maxAnisotropy = 4
): ShipMaterialSet {
  const livery = LIVERY_SPECS[liveryId] ?? LIVERY_SPECS['astrion-cobalt'];
  const textures = getProceduralTextures(maxAnisotropy);
  const damageTex = getBattleDamageTexture();

  const sharedThermal: SharedReentryThermalUniforms = {
    uReentryHeat: { value: 0 },
    uAirflowWorldDir: { value: new THREE.Vector3(0, 0, -1) },
    uShipCenterWorld: { value: new THREE.Vector3(0, 0, 0) },
    uShipRight: { value: new THREE.Vector3(1, 0, 0) },
    uShipUp: { value: new THREE.Vector3(0, 1, 0) },
    uShipForward: { value: new THREE.Vector3(0, 0, 1) },
    uPlasmaColor: { value: new THREE.Color('#ff8c2e') },
    uThermalTime: { value: 0 },
    uZoneDamageA: { value: new THREE.Vector4(0, 0, 0, 0) },
    uZoneDamageB: { value: new THREE.Vector2(0, 0) },
    uDamageTex: { value: damageTex },
  };

  const hullPrimary = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(livery.hullPrimary),
    map: textures.hullAlbedo,
    normalMap: textures.hullNormal,
    normalScale: new THREE.Vector2(0.75, 0.75),
    roughnessMap: textures.hullRoughness,
    roughness: 0.28,
    metalness: 0.74,
    clearcoat: 0.85,
    clearcoatRoughness: 0.14,
    envMapIntensity: 1.55,
  });
  enhanceShipMaterialWithReentryThermal(hullPrimary, sharedThermal, 1.0, 'hull-primary');

  const hullSecondary = new THREE.MeshStandardMaterial({
    color: new THREE.Color(livery.hullSecondary),
    normalMap: textures.hullNormal,
    normalScale: new THREE.Vector2(0.6, 0.6),
    roughnessMap: textures.hullRoughness,
    roughness: 0.36,
    metalness: 0.64,
    envMapIntensity: 1.35,
  });
  enhanceShipMaterialWithReentryThermal(hullSecondary, sharedThermal, 0.92, 'hull-secondary');

  const armorDark = new THREE.MeshStandardMaterial({
    color: new THREE.Color(livery.armorDark),
    normalMap: textures.armorNormal,
    normalScale: new THREE.Vector2(0.65, 0.65),
    roughness: 0.62,
    metalness: 0.42,
    envMapIntensity: 1.05,
  });
  enhanceShipMaterialWithReentryThermal(armorDark, sharedThermal, 0.82, 'armor-dark');

  const metallicTrim = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#c2d4ea'),
    roughness: 0.16,
    metalness: 0.96,
    envMapIntensity: 1.65,
  });
  enhanceShipMaterialWithReentryThermal(metallicTrim, sharedThermal, 1.18, 'metallic-trim');

  const nozzleMetal = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#2a3342'),
    normalMap: textures.armorNormal,
    normalScale: new THREE.Vector2(0.35, 0.35),
    roughness: 0.26,
    metalness: 0.94,
    envMapIntensity: 1.45,
  });
  enhanceShipMaterialWithReentryThermal(nozzleMetal, sharedThermal, 0.74, 'nozzle-metal');

  // Aerospace fighter canopy glass: physical clearcoat + thin-film iridescence
  // Avoids full-scene extra transmission render pass while delivering sharper specular realism.
  const canopyGlass = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(livery.canopyTint),
    roughness: 0.04,
    metalness: 0.22,
    clearcoat: 1.0,
    clearcoatRoughness: 0.03,
    iridescence: 0.78,
    iridescenceIOR: 1.42,
    ior: 1.54,
    reflectivity: 1.0,
    transparent: true,
    opacity: 0.76,
    depthWrite: false,
    envMapIntensity: 2.1,
  });

  const cockpitInterior = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#101620'),
    roughness: 0.84,
    metalness: 0.2,
  });

  const emissiveCore = new THREE.MeshStandardMaterial({
    color: new THREE.Color(livery.emissiveCore),
    emissive: new THREE.Color(livery.emissiveCore),
    emissiveIntensity: 3.9,
    roughness: 0.12,
    metalness: 0.1,
    toneMapped: false,
  });

  const emissiveAccent = new THREE.MeshStandardMaterial({
    color: new THREE.Color(livery.trimAccent),
    emissive: new THREE.Color(livery.trimAccent),
    emissiveIntensity: 2.4,
    roughness: 0.18,
    metalness: 0.2,
    toneMapped: false,
  });

  const navPort = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#ff3b30'),
    emissive: new THREE.Color('#ff3b30'),
    emissiveIntensity: 2.4,
    roughness: 0.2,
    toneMapped: false,
  });

  const navStarboard = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#22c55e'),
    emissive: new THREE.Color('#22c55e'),
    emissiveIntensity: 2.4,
    roughness: 0.2,
    toneMapped: false,
  });

  const all = [
    hullPrimary,
    hullSecondary,
    armorDark,
    metallicTrim,
    nozzleMetal,
    canopyGlass,
    cockpitInterior,
    emissiveCore,
    emissiveAccent,
    navPort,
    navStarboard,
  ];

  let lastPlasmaHex = '#ff8c2e';

  return {
    hullPrimary,
    hullSecondary,
    armorDark,
    metallicTrim,
    nozzleMetal,
    canopyGlass,
    cockpitInterior,
    emissiveCore,
    emissiveAccent,
    navPort,
    navStarboard,
    updateThermalUniforms: (
      heatNorm: number,
      airflowWorldDir: THREE.Vector3,
      shipCenterWorld: THREE.Vector3,
      plasmaColorHex: string,
      time: number
    ) => {
      sharedThermal.uReentryHeat.value = heatNorm;
      sharedThermal.uAirflowWorldDir.value.copy(airflowWorldDir);
      sharedThermal.uShipCenterWorld.value.copy(shipCenterWorld);
      sharedThermal.uThermalTime.value = time;
      if (plasmaColorHex && plasmaColorHex !== lastPlasmaHex) {
        lastPlasmaHex = plasmaColorHex;
        sharedThermal.uPlasmaColor.value.set(plasmaColorHex);
      }
    },
    updateDamageUniforms: (
      portDmg: number,
      starboardDmg: number,
      noseDmg: number,
      aftDmg: number,
      hullDmg: number,
      arcPulse: number,
      shipCenterWorld?: THREE.Vector3,
      shipRight?: THREE.Vector3,
      shipUp?: THREE.Vector3,
      shipForward?: THREE.Vector3,
      time?: number
    ) => {
      sharedThermal.uZoneDamageA.value.set(portDmg, starboardDmg, noseDmg, aftDmg);
      sharedThermal.uZoneDamageB.value.set(hullDmg, arcPulse);
      if (shipCenterWorld) sharedThermal.uShipCenterWorld.value.copy(shipCenterWorld);
      if (shipRight) sharedThermal.uShipRight.value.copy(shipRight);
      if (shipUp) sharedThermal.uShipUp.value.copy(shipUp);
      if (shipForward) sharedThermal.uShipForward.value.copy(shipForward);
      if (time !== undefined) sharedThermal.uThermalTime.value = time;
    },
    dispose: () => {
      for (const mat of all) mat.dispose();
    },
  };
}
