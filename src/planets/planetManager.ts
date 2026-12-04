import * as THREE from 'three';
import { getPlanetAtmosphereProfile } from '../../shared/physics/planetaryAtmosphere';
import type { PlanetConfig, QualityLevel } from '../../shared/types/game';
import { getProceduralTextures } from '../ships/materials/proceduralTextures';
import {
  createAtmosphereMaterial,
  createCloudLayerMaterial,
  createInnerHazeMaterial,
  createOceanMaterial,
  createPlanetaryRingMaterial,
} from './atmosphere/atmosphereShader';
import { PlanetaryVegetationSystem } from './biomes/planetaryVegetation';
import { CubeSpherePlanetTerrain } from './terrain/cubeSphereQuadtree';

interface ManagedCloudLayer {
  mesh: THREE.Mesh;
  windSpeedMs: number;
  windDirRad: number;
  radius: number;
  layerIndex: number;
}

interface ManagedPlanet {
  config: PlanetConfig;
  group: THREE.Group;
  terrain: CubeSpherePlanetTerrain;
  terrainMaterial: THREE.MeshStandardMaterial;
  oceanMesh: THREE.Mesh | null;
  cloudMeshes: ManagedCloudLayer[];
  innerHazeMesh: THREE.Mesh | null;
  atmoMesh: THREE.Mesh | null;
  ringMesh: THREE.Mesh | null;
  boundingSphere: THREE.Sphere;
  geometries: THREE.BufferGeometry[];
  materials: THREE.Material[];
}

const _invMat = new THREE.Matrix4();
const _frustum = new THREE.Frustum();
const _projScreenMat = new THREE.Matrix4();

/**
 * Enhances a planet MeshStandardMaterial with GPU-side world-space procedural
 * micro-relief, slope cliff exposure, coastal surf, desert sandstone strata,
 * animated volcanic magma flow, crystalline glacier sheen, crater rim contrast,
 * and swirling gas/ice-giant storm bands — zero UV tiling & zero extra draw calls!
 */
function enhancePlanetTerrainMaterial(
  mat: THREE.MeshStandardMaterial,
  cfg: PlanetConfig,
  sunDirection: THREE.Vector3
) {
  const isVolcanic = Boolean(cfg.hasLava || cfg.biome === 'volcanic');
  const isEarth =
    cfg.biome === 'earth-like' || cfg.biome === 'super-earth' || cfg.biome === 'ocean';
  const isGas = cfg.biome === 'gas-giant';
  const isIceGiant = cfg.biome === 'ice-giant';
  const isDesert = cfg.biome === 'desert';
  const isIce = cfg.biome === 'ice' || cfg.biome === 'frozen';
  const isRocky = cfg.biome === 'rocky' || cfg.biome === 'barren';
  const isGiant = isGas || isIceGiant;

  // Compile ONLY the active planet's biome GLSL block (eliminating unused noise evaluations & GPU warp branching!)
  let biomeColorGlsl = '';
  if (isEarth) {
    biomeColorGlsl = `
      float cliffMask = smoothstep(0.14, 0.42, slopeSteep) * smoothstep(8.0, 45.0, pAltCol);
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.24, 0.25, 0.27) * (0.85 + microA * 0.35), cliffMask * 0.72);
      float shoreWave = sin(uTime * 1.6 + microA * 18.0) * 0.45 + 0.55;
      float foamBand = (1.0 - smoothstep(0.0, 3.8, abs(pAltCol - 0.4))) * shoreWave;
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.68, 0.88, 0.94), foamBand * 0.48);
    `;
  } else if (isDesert) {
    biomeColorGlsl = `
      float strata = sin(pAltCol * 0.32 + microA * 3.5) * 0.5 + 0.5;
      vec3 strataCol = mix(vec3(0.46, 0.19, 0.10), vec3(0.76, 0.52, 0.30), strata);
      float mesaSlope = smoothstep(0.08, 0.35, slopeSteep);
      diffuseColor.rgb = mix(diffuseColor.rgb, strataCol, 0.26 + mesaSlope * 0.38);
    `;
  } else if (isIce) {
    biomeColorGlsl = `
      float glint = smoothstep(0.76, 0.96, pNoise(pDir * 240.0));
      diffuseColor.rgb += vec3(0.14, 0.26, 0.34) * glint;
      float crevasse = smoothstep(0.18, 0.44, slopeSteep);
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.06, 0.28, 0.52), crevasse * 0.45);
    `;
  } else if (isRocky) {
    biomeColorGlsl = `
      float craterRim = smoothstep(0.12, 0.38, slopeSteep);
      diffuseColor.rgb *= (0.88 + craterRim * 0.34);
      float oreFleck = smoothstep(0.78, 0.94, microB);
      diffuseColor.rgb += vec3(0.12, 0.08, 0.05) * oreFleck;
    `;
  } else if (isGas) {
    biomeColorGlsl = `
      float lat = pDir.y;
      float jetDir = sin(lat * 18.0) >= 0.0 ? 1.0 : -1.0;
      float lonShift = uTime * 0.018 * jetDir;
      float ca = cos(lonShift);
      float sa = sin(lonShift);
      vec3 spunDir = vec3(pDir.x * ca - pDir.z * sa, pDir.y, pDir.x * sa + pDir.z * ca);
      float eddy = pNoise(spunDir * 14.0 + vec3(0.0, lat * 6.0, 0.0));
      float vortex = smoothstep(0.58, 0.88, pNoise(spunDir * 28.0 + vec3(eddy * 1.8)));
      vec3 stormTint = mix(vec3(0.10, 0.42, 0.58), vec3(0.84, 0.72, 0.52), smoothstep(0.3, 0.7, eddy));
      diffuseColor.rgb = mix(diffuseColor.rgb, stormTint, 0.34 + vortex * 0.24);
    `;
  } else if (isIceGiant) {
    biomeColorGlsl = `
      float lat = pDir.y;
      float jetDir = sin(lat * 13.0) >= 0.0 ? 1.0 : -1.0;
      float lonShift = uTime * 0.022 * jetDir;
      float ca = cos(lonShift);
      float sa = sin(lonShift);
      vec3 spunDir = vec3(pDir.x * ca - pDir.z * sa, pDir.y, pDir.x * sa + pDir.z * ca);
      float swirl = pNoise(spunDir * 12.0 + vec3(0.0, lat * 9.0, 0.0));
      float cirrus = smoothstep(0.68, 0.92, pNoise(spunDir * 26.0 + vec3(swirl * 2.1, 0.0, 0.0)));
      vec3 methaneBand = mix(vec3(0.06, 0.22, 0.58), vec3(0.32, 0.68, 0.96), smoothstep(0.25, 0.78, swirl));
      diffuseColor.rgb = mix(diffuseColor.rgb, methaneBand, 0.42);
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.82, 0.94, 1.0), cirrus * 0.38);
    `;
  }

  let emissiveGlsl = '';
  if (isVolcanic) {
    emissiveGlsl += `
      vec3 pRadDir = normalize(vPlanetWorldPos - uPlanetCenter);
      float pAlt = length(vPlanetLocalPos) - uPlanetRadius;
      float flowT = uTime * 0.22;
      float valleyMask = 1.0 - smoothstep(-5.5, 3.0, pAlt);
      float crackA = 1.0 - smoothstep(0.0, 0.13, abs(pNoise(pRadDir * 14.0 + vec3(flowT * 0.4, -flowT * 0.2, 0.0)) - 0.5));
      float crackB = 1.0 - smoothstep(0.0, 0.09, abs(pNoise(pRadDir * 31.0 + vec3(3.1 - flowT * 0.5, -1.7, 2.4 + flowT * 0.3)) - 0.5));
      float pulse = 0.86 + 0.14 * sin(uTime * 2.4 + pNoise(pRadDir * 9.0) * 10.0);
      float lavaMask = clamp(valleyMask * 0.88 + crackA * 0.78 + crackB * 0.58, 0.0, 1.0);
      float hotCore = pow(max(lavaMask, 0.0001), 2.1);
      vec3 magmaCol = mix(vec3(2.4, 0.42, 0.04), vec3(3.7, 2.15, 0.28), hotCore);
      totalEmissiveRadiance += magmaCol * lavaMask * 1.18 * pulse;
    `;
  } else if (isEarth) {
    emissiveGlsl += `
      vec3 pRadDir = normalize(vPlanetWorldPos - uPlanetCenter);
      float pAlt = length(vPlanetLocalPos) - uPlanetRadius;
      float sunDotP = dot(pRadDir, uSunDir);
      float nightMask = 1.0 - smoothstep(-0.22, 0.05, sunDotP);
      if (nightMask > 0.01) {
        float coastalBand = smoothstep(0.8, 3.0, pAlt) * (1.0 - smoothstep(10.0, 18.0, pAlt));
        if (coastalBand > 0.01) {
          float cityMacro = smoothstep(0.62, 0.82, pNoise(pRadDir * 24.0));
          float citySpark = smoothstep(0.58, 0.86, pNoise(pRadDir * 190.0));
          totalEmissiveRadiance += vec3(1.15, 0.78, 0.36) * nightMask * coastalBand * cityMacro * citySpark * 1.4;
        }
      }
    `;
  }

  const grainScale = isGiant ? '0.06' : '0.24';

  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uSunDir = { value: sunDirection.clone().normalize() };
    shader.uniforms.uPlanetCenter = { value: new THREE.Vector3(...cfg.position) };
    shader.uniforms.uPlanetRadius = { value: cfg.radius };
    shader.uniforms.uTime = { value: 0.0 };
    mat.userData.shader = shader;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vPlanetLocalPos;
        varying vec3 vPlanetWorldPos;
        varying vec3 vPlanetGeomNormal;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vPlanetLocalPos = position;
        vPlanetWorldPos = (modelMatrix * vec4(position, 1.0)).xyz;
        vPlanetGeomNormal = normalize(mat3(modelMatrix) * objectNormal);`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform vec3 uSunDir;
        uniform vec3 uPlanetCenter;
        uniform float uPlanetRadius;
        uniform float uTime;
        varying vec3 vPlanetLocalPos;
        varying vec3 vPlanetWorldPos;
        varying vec3 vPlanetGeomNormal;

        float pHash(vec3 p) {
          p = fract(p * 0.3183099 + 0.1);
          p *= 17.0;
          return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
        }
        float pNoise(vec3 x) {
          vec3 i = floor(x);
          vec3 f = fract(x);
          f = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(mix(pHash(i), pHash(i + vec3(1.0, 0.0, 0.0)), f.x),
                mix(pHash(i + vec3(0.0, 1.0, 0.0)), pHash(i + vec3(1.0, 1.0, 0.0)), f.x), f.y),
            mix(mix(pHash(i + vec3(0.0, 0.0, 1.0)), pHash(i + vec3(1.0, 0.0, 1.0)), f.x),
                mix(pHash(i + vec3(0.0, 1.0, 1.0)), pHash(i + vec3(1.0, 1.0, 1.0)), f.x), f.y),
            f.z
          );
        }`
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        vec3 pDir = normalize(vPlanetLocalPos);
        float pAltCol = length(vPlanetLocalPos) - uPlanetRadius;
        float microA = pNoise(pDir * 58.0);
        float microB = pNoise(pDir * 165.0);
        float grain = (microA * 0.65 + microB * 0.35 - 0.5) * ${grainScale};
        diffuseColor.rgb *= (1.0 + grain);
        vec3 pRadN = normalize(vPlanetWorldPos - uPlanetCenter);
        float slopeSteep = clamp(1.0 - abs(dot(normalize(vPlanetGeomNormal), pRadN)), 0.0, 1.0);
        ${biomeColorGlsl}`
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        ${emissiveGlsl}`
      );
  };
  mat.customProgramCacheKey = () => `astrion-planet-v4-${cfg.biome}-${cfg.hasLava ? 1 : 0}`;
}

/**
 * Manages all procedural Cube-Sphere Quadtree LOD planets & moons, photorealistic oceans,
 * multi-layer Rayleigh atmospheres, drifting clouds, eclipse-shadowed planetary rings,
 * Keplerian orbital position syncing, and conditional instanced planetary vegetation.
 */
export class PlanetManager {
  public readonly group = new THREE.Group();
  private readonly planets: ManagedPlanet[] = [];
  private readonly configs: readonly PlanetConfig[];
  private readonly sunDirection: THREE.Vector3;
  private readonly vegetation: PlanetaryVegetationSystem;

  constructor(
    configs: readonly PlanetConfig[],
    sunDirection: THREE.Vector3,
    quality: QualityLevel,
    maxAnisotropy = 4
  ) {
    this.configs = configs;
    this.sunDirection = sunDirection.clone().normalize();
    const textures = getProceduralTextures(maxAnisotropy);

    this.vegetation = new PlanetaryVegetationSystem(quality);
    this.group.add(this.vegetation.group);

    for (const cfg of configs) {
      const pGroup = new THREE.Group();
      pGroup.name = `planet-${cfg.id}`;
      pGroup.position.set(cfg.position[0], cfg.position[1], cfg.position[2]);

      const geometries: THREE.BufferGeometry[] = [];
      const materials: THREE.Material[] = [];
      const isGiant =
        cfg.isGasOrIceGiant === true ||
        cfg.biome === 'gas-giant' ||
        cfg.biome === 'ice-giant';

      const terrainMat = new THREE.MeshStandardMaterial({
        vertexColors: true,
        normalMap: textures.terrainDetailNormal,
        normalScale: new THREE.Vector2(isGiant ? 0.02 : 0.72, isGiant ? 0.02 : 0.72),
        roughness:
          cfg.biome === 'ice' || cfg.biome === 'frozen'
            ? 0.42
            : isGiant
            ? 0.9
            : 0.92,
        metalness: cfg.biome === 'rocky' || cfg.biome === 'barren' ? 0.1 : 0.02,
        envMapIntensity: cfg.biome === 'ice' || cfg.biome === 'frozen' ? 0.35 : 0.14,
      });
      enhancePlanetTerrainMaterial(terrainMat, cfg, this.sunDirection);
      materials.push(terrainMat);

      const terrain = new CubeSpherePlanetTerrain(cfg, terrainMat, quality);
      pGroup.add(terrain.group);

      // Photorealistic animated Ocean Shader Sphere (strictly gated by cfg.hasOcean & !isGiant)
      let oceanMesh: THREE.Mesh | null = null;
      if (cfg.hasOcean && !isGiant) {
        const oceanGeom = new THREE.SphereGeometry(cfg.radius, 72, 54);
        const oceanMat = createOceanMaterial(cfg.oceanColor, cfg.atmosphereColor, this.sunDirection);
        geometries.push(oceanGeom);
        materials.push(oceanMat);
        oceanMesh = new THREE.Mesh(oceanGeom, oceanMat);
        oceanMesh.renderOrder = 1;
        oceanMesh.matrixAutoUpdate = false;
        oceanMesh.updateMatrix();
        pGroup.add(oceanMesh);
      }

      const planetCenterVec = new THREE.Vector3(...cfg.position);
      const atmoProfile = getPlanetAtmosphereProfile(cfg);

      // Multi-layer procedural dynamic cloud decks (strictly absent on airless worlds!)
      const cloudMeshes: ManagedCloudLayer[] = [];
      if (atmoProfile.hasAtmosphere && atmoProfile.cloudLayers.length > 0) {
        const majorWorld =
          cfg.biome === 'earth-like' ||
          cfg.biome === 'super-earth' ||
          cfg.biome === 'ocean' ||
          cfg.biome === 'gas-giant' ||
          cfg.biome === 'ice-giant';
        for (let li = 0; li < atmoProfile.cloudLayers.length; li++) {
          const layer = atmoProfile.cloudLayers[li];
          const midAlt = 0.5 * (layer.altitudeMin + layer.altitudeMax);
          const cloudRadius = cfg.radius + midAlt;
          const cloudGeom = new THREE.SphereGeometry(cloudRadius, 48, 36);
          const cloudMat = createCloudLayerMaterial(
            Math.min(0.92, layer.density * 0.96 + 0.06),
            layer.color,
            this.sunDirection,
            {
              shadowColorHex: layer.shadowColor,
              coverage: layer.coverage,
              scale: layer.scale,
              windSpeed: layer.windSpeedMs,
              windDirRad: layer.windDirectionRad,
              patternType: layer.patternType,
              turbulence: layer.turbulence,
            }
          );
          geometries.push(cloudGeom);
          materials.push(cloudMat);
          const mesh = new THREE.Mesh(cloudGeom, cloudMat);
          mesh.renderOrder = 2;
          mesh.visible = quality !== 'LOW' || (majorWorld && li === 0);
          pGroup.add(mesh);
          cloudMeshes.push({
            mesh,
            windSpeedMs: layer.windSpeedMs,
            windDirRad: layer.windDirectionRad,
            radius: cloudRadius,
            layerIndex: li,
          });
        }
      }

      // Inner Aerial-Perspective Fresnel Veil + Outer Rayleigh Scattering Atmosphere (strictly gated by hasAtmosphere!)
      let innerHazeMesh: THREE.Mesh | null = null;
      let atmoMesh: THREE.Mesh | null = null;
      if (atmoProfile.hasAtmosphere && cfg.atmosphereDensity > 0.03) {
        const innerR = isGiant
          ? cfg.radius * 1.055
          : cfg.radius + Math.max(cfg.terrainHeight * 1.56, atmoProfile.thicknessMeters * 0.16);
        const innerGeom = new THREE.SphereGeometry(innerR, 40, 28);
        const innerMat = createInnerHazeMaterial(
          atmoProfile.hazeColor || cfg.atmosphereColor,
          cfg.atmosphereDensity,
          this.sunDirection,
          planetCenterVec,
          cfg.atmosphereRadius
        );
        geometries.push(innerGeom);
        materials.push(innerMat);
        innerHazeMesh = new THREE.Mesh(innerGeom, innerMat);
        innerHazeMesh.renderOrder = 3;
        innerHazeMesh.matrixAutoUpdate = false;
        innerHazeMesh.updateMatrix();
        pGroup.add(innerHazeMesh);

        const atmoGeom = new THREE.SphereGeometry(cfg.atmosphereRadius, 48, 34);
        const atmoMat = createAtmosphereMaterial(
          atmoProfile.rayleighColor || cfg.atmosphereColor,
          cfg.atmosphereDensity,
          this.sunDirection,
          planetCenterVec,
          cfg.radius,
          cfg.atmosphereRadius
        );
        geometries.push(atmoGeom);
        materials.push(atmoMat);
        atmoMesh = new THREE.Mesh(atmoGeom, atmoMat);
        atmoMesh.renderOrder = 4;
        atmoMesh.matrixAutoUpdate = false;
        atmoMesh.updateMatrix();
        pGroup.add(atmoMesh);
      }

      // Concentric Planetary Ring System with analytic planet eclipse shadow
      let ringMesh: THREE.Mesh | null = null;
      if (cfg.hasRings) {
        const ringGeom = new THREE.RingGeometry(cfg.ringInnerRadius, cfg.ringOuterRadius, 96, 2);
        const ringMat = createPlanetaryRingMaterial(
          cfg.ringColor,
          cfg.ringInnerRadius,
          cfg.ringOuterRadius,
          cfg.radius,
          planetCenterVec,
          this.sunDirection
        );
        geometries.push(ringGeom);
        materials.push(ringMat);
        ringMesh = new THREE.Mesh(ringGeom, ringMat);
        ringMesh.rotation.x = Math.PI * 0.44 + (cfg.axialTiltRad ?? 0) * 0.25;
        ringMesh.rotation.y = 0.24;
        ringMesh.renderOrder = 3;
        ringMesh.matrixAutoUpdate = false;
        ringMesh.updateMatrix();
        pGroup.add(ringMesh);
      }

      const maxBoundR = cfg.hasRings
        ? cfg.ringOuterRadius
        : Math.max(cfg.atmosphereRadius, cfg.radius + cfg.terrainHeight);

      this.group.add(pGroup);
      this.planets.push({
        config: cfg,
        group: pGroup,
        terrain,
        terrainMaterial: terrainMat,
        oceanMesh,
        cloudMeshes,
        innerHazeMesh,
        atmoMesh,
        ringMesh,
        boundingSphere: new THREE.Sphere(planetCenterVec.clone(), maxBoundR * 1.22),
        geometries,
        materials,
      });
    }
  }

  public setQuality(quality: QualityLevel) {
    for (const p of this.planets) {
      p.terrain.setQuality(quality);
      const majorWorld =
        p.config.biome === 'earth-like' ||
        p.config.biome === 'super-earth' ||
        p.config.biome === 'ocean' ||
        p.config.biome === 'gas-giant' ||
        p.config.biome === 'ice-giant';
      for (const cl of p.cloudMeshes) {
        cl.mesh.visible = quality !== 'LOW' || (majorWorld && cl.layerIndex === 0);
      }
    }
  }

  public getActiveVegetationCount(): number {
    return this.vegetation.getActiveTreeCount();
  }

  public update(elapsedTime: number, dt: number, camera: THREE.PerspectiveCamera) {
    _projScreenMat.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    _frustum.setFromProjectionMatrix(_projScreenMat);

    // Frame-wide quadtree build time budget shared across all visible planets so multi-planet scenes never spike
    const frameLodStartMs = typeof performance !== 'undefined' ? performance.now() : 0;

    for (let i = 0; i < this.planets.length; i++) {
      const p = this.planets[i];
      const cx = p.config.position[0];
      const cy = p.config.position[1];
      const cz = p.config.position[2];

      // Sync live Keplerian orbital position & bounding sphere
      p.group.position.set(cx, cy, cz);
      p.boundingSphere.center.set(cx, cy, cz);

      const inView = _frustum.intersectsSphere(p.boundingSphere);
      p.group.visible = inView;
      if (!inView) continue;

      const compiledShader = p.terrainMaterial.userData.shader as
        | { uniforms: { uTime?: { value: number }; uPlanetCenter?: { value: THREE.Vector3 } } }
        | undefined;
      if (compiledShader?.uniforms.uTime) {
        compiledShader.uniforms.uTime.value = elapsedTime;
      }
      if (compiledShader?.uniforms.uPlanetCenter) {
        compiledShader.uniforms.uPlanetCenter.value.set(cx, cy, cz);
      }

      if (p.oceanMesh) {
        const mat = p.oceanMesh.material as THREE.ShaderMaterial;
        mat.uniforms.uTime.value = elapsedTime;
      }

      for (let cIdx = 0; cIdx < p.cloudMeshes.length; cIdx++) {
        const cl = p.cloudMeshes[cIdx];
        if (!cl.mesh.visible) continue;
        const windOmega = (cl.windSpeedMs / Math.max(500, cl.radius)) * Math.cos(cl.windDirRad);
        cl.mesh.rotation.y += (p.config.rotationSpeed * 1.35 + windOmega * 0.85) * dt;
        const mat = cl.mesh.material as THREE.ShaderMaterial;
        mat.uniforms.uTime.value = elapsedTime;
      }

      if (p.innerHazeMesh) {
        const mat = p.innerHazeMesh.material as THREE.ShaderMaterial;
        (mat.uniforms.uPlanetCenter.value as THREE.Vector3).set(cx, cy, cz);
      }
      if (p.atmoMesh) {
        const mat = p.atmoMesh.material as THREE.ShaderMaterial;
        (mat.uniforms.uPlanetCenter.value as THREE.Vector3).set(cx, cy, cz);
      }
      if (p.ringMesh) {
        const mat = p.ringMesh.material as THREE.ShaderMaterial;
        (mat.uniforms.uPlanetCenter.value as THREE.Vector3).set(cx, cy, cz);
      }

      // Stream & refine Cube-Sphere Quadtree LOD around the player camera:
      // Distant planets (> 4.1 * radius away) already collapsed to their 6 root faces cannot split
      // (split threshold is <= 3.7 * radius), so skip matrix inversion and quadtree traversal!
      const camDistToCenter = camera.position.distanceTo(p.boundingSphere.center);
      if (camDistToCenter <= p.config.radius * 4.1 || p.terrain.getPatchCount() > 6) {
        const elapsedFrameLodMs =
          frameLodStartMs > 0 ? performance.now() - frameLodStartMs : 0;
        const remainingMs = Math.max(0.4, 2.2 - elapsedFrameLodMs);
        const maxBuilds = elapsedFrameLodMs < 1.8 ? 3 : 1;
        p.group.updateMatrixWorld();
        _invMat.copy(p.group.matrixWorld).invert();
        p.terrain.updateLod(camera.position, _invMat, maxBuilds, remainingMs);
      }
    }

    // Update conditional instanced planetary vegetation patch when flying low over habitable worlds
    this.vegetation.update(camera.position, this.configs);
  }

  public getPlanetById(id: string | null): PlanetConfig | null {
    if (!id) return null;
    const found = this.planets.find((p) => p.config.id === id);
    return found ? found.config : null;
  }

  public dispose() {
    this.vegetation.dispose();
    for (const p of this.planets) {
      p.terrain.dispose();
      for (const g of p.geometries) g.dispose();
      for (const m of p.materials) m.dispose();
    }
  }
}

