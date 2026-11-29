import * as THREE from 'three';
import type { PlanetConfig, QualityLevel } from '../../shared/types/game';
import { getProceduralTextures } from '../ships/materials/proceduralTextures';
import {
  createAtmosphereMaterial,
  createCloudLayerMaterial,
  createInnerHazeMaterial,
  createOceanMaterial,
  createPlanetaryRingMaterial,
} from './atmosphere/atmosphereShader';
import { CubeSpherePlanetTerrain } from './terrain/cubeSphereQuadtree';

interface ManagedPlanet {
  config: PlanetConfig;
  group: THREE.Group;
  terrain: CubeSpherePlanetTerrain;
  terrainMaterial: THREE.MeshStandardMaterial;
  oceanMesh: THREE.Mesh | null;
  cloudMesh: THREE.Mesh | null;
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
 * micro-relief, slope sharpening, volcanic magma self-illumination, and
 * Earth-like night-side orbital city lights — zero UV tiling artifacts at any altitude!
 */
function enhancePlanetTerrainMaterial(
  mat: THREE.MeshStandardMaterial,
  cfg: PlanetConfig,
  sunDirection: THREE.Vector3
) {
  const isVolcanic = cfg.biome === 'volcanic' ? 1.0 : 0.0;
  const isEarth = cfg.biome === 'earth-like' ? 1.0 : 0.0;
  const isGas = cfg.biome === 'gas-giant' ? 1.0 : 0.0;

  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uSunDir = { value: sunDirection.clone().normalize() };
    shader.uniforms.uPlanetCenter = { value: new THREE.Vector3(...cfg.position) };
    shader.uniforms.uPlanetRadius = { value: cfg.radius };
    shader.uniforms.uIsVolcanic = { value: isVolcanic };
    shader.uniforms.uIsEarth = { value: isEarth };
    shader.uniforms.uIsGas = { value: isGas };

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vPlanetLocalPos;
        varying vec3 vPlanetWorldPos;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vPlanetLocalPos = position;
        vPlanetWorldPos = (modelMatrix * vec4(position, 1.0)).xyz;`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform vec3 uSunDir;
        uniform vec3 uPlanetCenter;
        uniform float uPlanetRadius;
        uniform float uIsVolcanic;
        uniform float uIsEarth;
        uniform float uIsGas;
        varying vec3 vPlanetLocalPos;
        varying vec3 vPlanetWorldPos;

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
            mix(mix(pHash(i), pHash(i + vec3(1,0,0)), f.x),
                mix(pHash(i + vec3(0,1,0)), pHash(i + vec3(1,1,0)), f.x), f.y),
            mix(mix(pHash(i + vec3(0,0,1)), pHash(i + vec3(1,0,1)), f.x),
                mix(pHash(i + vec3(0,1,1)), pHash(i + vec3(1,1,1)), f.x), f.y),
            f.z
          );
        }`
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        // World-space multi-scale micro-albedo variation eliminates UV tiling & adds crisp surface rock grain
        vec3 pDir = normalize(vPlanetLocalPos);
        float microA = pNoise(pDir * 58.0);
        float microB = pNoise(pDir * 165.0);
        float grain = (microA * 0.65 + microB * 0.35 - 0.5) * (uIsGas > 0.5 ? 0.08 : 0.24);
        diffuseColor.rgb *= (1.0 + grain);`
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        vec3 pRadDir = normalize(vPlanetWorldPos - uPlanetCenter);
        float pAlt = length(vPlanetLocalPos) - uPlanetRadius;
        float sunDotP = dot(pRadDir, uSunDir);

        // Volcanic magma fissures glow vividly with hot tectonic fracture veins across basalt crust
        if (uIsVolcanic > 0.5) {
          float valleyMask = smoothstep(2.0, -5.0, pAlt);
          float crackA = 1.0 - smoothstep(0.0, 0.13, abs(pNoise(pRadDir * 14.0) - 0.5));
          float crackB = 1.0 - smoothstep(0.0, 0.09, abs(pNoise(pRadDir * 31.0 + vec3(3.1, -1.7, 2.4)) - 0.5));
          float lavaMask = clamp(valleyMask * 0.85 + crackA * 0.78 + crackB * 0.55, 0.0, 1.0);
          float hotCore = pow(lavaMask, 2.2);
          vec3 magmaCol = mix(vec3(2.4, 0.42, 0.04), vec3(3.6, 2.1, 0.25), hotCore);
          totalEmissiveRadiance += magmaCol * lavaMask * 1.15;
        }

        // Earth-like night-side orbital city light clusters along fertile coastal lowlands
        if (uIsEarth > 0.5) {
          float nightMask = smoothstep(0.05, -0.22, sunDotP);
          float coastalBand = smoothstep(0.8, 3.0, pAlt) * (1.0 - smoothstep(10.0, 18.0, pAlt));
          float cityMacro = smoothstep(0.62, 0.82, pNoise(pRadDir * 24.0));
          float citySpark = smoothstep(0.58, 0.86, pNoise(pRadDir * 190.0));
          totalEmissiveRadiance += vec3(1.15, 0.78, 0.36) * nightMask * coastalBand * cityMacro * citySpark * 1.4;
        }`
      );
  };
  mat.customProgramCacheKey = () => `astrion-planet-${cfg.biome}`;
}

/**
 * Manages all procedural Cube-Sphere Quadtree LOD planets, photorealistic oceans,
 * multi-layer Rayleigh atmospheres, drifting clouds, and eclipse-shadowed planetary rings,
 * using camera frustum culling to keep off-screen planets near-zero CPU cost.
 */
export class PlanetManager {
  public readonly group = new THREE.Group();
  private readonly planets: ManagedPlanet[] = [];
  private readonly sunDirection: THREE.Vector3;

  constructor(
    configs: readonly PlanetConfig[],
    sunDirection: THREE.Vector3,
    quality: QualityLevel,
    maxAnisotropy = 4
  ) {
    this.sunDirection = sunDirection.clone().normalize();
    const textures = getProceduralTextures(maxAnisotropy);

    for (const cfg of configs) {
      const pGroup = new THREE.Group();
      pGroup.name = `planet-${cfg.id}`;
      pGroup.position.set(cfg.position[0], cfg.position[1], cfg.position[2]);

      const geometries: THREE.BufferGeometry[] = [];
      const materials: THREE.Material[] = [];

      // Terrain PBR material with vertex biome colors, Sobel rock normal map & GPU procedural micro-detail
      const terrainMat = new THREE.MeshStandardMaterial({
        vertexColors: true,
        normalMap: textures.terrainDetailNormal,
        normalScale: new THREE.Vector2(
          cfg.biome === 'gas-giant' ? 0.04 : 0.72,
          cfg.biome === 'gas-giant' ? 0.04 : 0.72
        ),
        roughness: cfg.biome === 'ice' ? 0.42 : cfg.biome === 'gas-giant' ? 0.9 : 0.92,
        metalness: cfg.biome === 'rocky' ? 0.1 : 0.02,
        envMapIntensity: cfg.biome === 'ice' ? 0.35 : 0.14,
      });
      enhancePlanetTerrainMaterial(terrainMat, cfg, this.sunDirection);
      materials.push(terrainMat);

      const terrain = new CubeSpherePlanetTerrain(cfg, terrainMat, quality);
      pGroup.add(terrain.group);

      // Photorealistic animated Ocean Shader Sphere (Earth-like worlds)
      let oceanMesh: THREE.Mesh | null = null;
      if (cfg.hasOcean) {
        const oceanGeom = new THREE.SphereGeometry(cfg.radius + 0.5, 64, 48);
        const oceanMat = createOceanMaterial(cfg.oceanColor, cfg.atmosphereColor, this.sunDirection);
        geometries.push(oceanGeom);
        materials.push(oceanMat);
        oceanMesh = new THREE.Mesh(oceanGeom, oceanMat);
        pGroup.add(oceanMesh);
      }

      // Animated procedural cyclonic Cloud Shell
      let cloudMesh: THREE.Mesh | null = null;
      if (cfg.hasClouds) {
        const cloudGeom = new THREE.SphereGeometry(cfg.radius + cfg.terrainHeight * 0.62, 42, 30);
        const cloudTint = cfg.biome === 'desert' ? '#efd1b0' : cfg.biome === 'gas-giant' ? '#d4eef7' : '#f4f8ff';
        const cloudMat = createCloudLayerMaterial(cfg.cloudOpacity, cloudTint, this.sunDirection);
        geometries.push(cloudGeom);
        materials.push(cloudMat);
        cloudMesh = new THREE.Mesh(cloudGeom, cloudMat);
        cloudMesh.renderOrder = 2;
        pGroup.add(cloudMesh);
      }

      // Inner Aerial-Perspective Fresnel Veil + Outer Rayleigh Scattering Halo
      let innerHazeMesh: THREE.Mesh | null = null;
      let atmoMesh: THREE.Mesh | null = null;
      if (cfg.atmosphereDensity > 0.05) {
        const innerGeom = new THREE.SphereGeometry(cfg.radius + cfg.terrainHeight * 0.72, 36, 26);
        const innerMat = createInnerHazeMaterial(cfg.atmosphereColor, cfg.atmosphereDensity, this.sunDirection);
        geometries.push(innerGeom);
        materials.push(innerMat);
        innerHazeMesh = new THREE.Mesh(innerGeom, innerMat);
        innerHazeMesh.renderOrder = 3;
        pGroup.add(innerHazeMesh);

        const atmoGeom = new THREE.SphereGeometry(cfg.atmosphereRadius, 40, 28);
        const atmoMat = createAtmosphereMaterial(cfg.atmosphereColor, cfg.atmosphereDensity, this.sunDirection);
        geometries.push(atmoGeom);
        materials.push(atmoMat);
        atmoMesh = new THREE.Mesh(atmoGeom, atmoMat);
        atmoMesh.renderOrder = 4;
        pGroup.add(atmoMesh);
      }

      // Concentric Planetary Ring System with analytic planet eclipse shadow
      let ringMesh: THREE.Mesh | null = null;
      if (cfg.hasRings) {
        const ringGeom = new THREE.RingGeometry(cfg.ringInnerRadius, cfg.ringOuterRadius, 88, 2);
        const ringMat = createPlanetaryRingMaterial(
          cfg.ringColor,
          cfg.ringInnerRadius,
          cfg.ringOuterRadius,
          cfg.radius,
          new THREE.Vector3(...cfg.position),
          this.sunDirection
        );
        geometries.push(ringGeom);
        materials.push(ringMat);
        ringMesh = new THREE.Mesh(ringGeom, ringMat);
        ringMesh.rotation.x = Math.PI * 0.44;
        ringMesh.rotation.y = 0.24;
        ringMesh.renderOrder = 3;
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
        cloudMesh,
        innerHazeMesh,
        atmoMesh,
        ringMesh,
        boundingSphere: new THREE.Sphere(new THREE.Vector3(...cfg.position), maxBoundR * 1.05),
        geometries,
        materials,
      });
    }
  }

  public setQuality(quality: QualityLevel) {
    for (const p of this.planets) {
      p.terrain.setQuality(quality);
      if (p.cloudMesh) {
        p.cloudMesh.visible = quality !== 'LOW' || p.config.biome === 'earth-like';
      }
    }
  }

  public update(elapsedTime: number, dt: number, camera: THREE.PerspectiveCamera) {
    _projScreenMat.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    _frustum.setFromProjectionMatrix(_projScreenMat);

    for (const p of this.planets) {
      const inView = _frustum.intersectsSphere(p.boundingSphere);
      p.group.visible = inView;
      if (!inView) continue;

      if (p.oceanMesh) {
        const mat = p.oceanMesh.material as THREE.ShaderMaterial;
        mat.uniforms.uTime.value = elapsedTime;
      }

      if (p.cloudMesh && p.cloudMesh.visible) {
        p.cloudMesh.rotation.y += p.config.rotationSpeed * dt * 2.2;
        const mat = p.cloudMesh.material as THREE.ShaderMaterial;
        mat.uniforms.uTime.value = elapsedTime;
      }

      // Stream & refine Cube-Sphere Quadtree LOD around the player camera
      p.group.updateMatrixWorld();
      _invMat.copy(p.group.matrixWorld).invert();
      p.terrain.updateLod(camera.position, _invMat, 4);
    }
  }

  public getPlanetById(id: string | null): PlanetConfig | null {
    if (!id) return null;
    const found = this.planets.find((p) => p.config.id === id);
    return found ? found.config : null;
  }

  public dispose() {
    for (const p of this.planets) {
      p.terrain.dispose();
      for (const g of p.geometries) g.dispose();
      for (const m of p.materials) m.dispose();
    }
  }
}
