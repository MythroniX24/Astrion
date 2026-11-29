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
  dispose: () => void;
}

/**
 * Builds a photorealistic multi-material PBR library for a spaceship livery:
 * - Sobel tangent-space normal-mapped anodized aerospace plating with clearcoat
 * - Carbon twill composite armor plating
 * - Brushed titanium hardware & heat-blued thruster alloys
 * - Gold-iridium / tinted fighter canopy glass (uses physical iridescence + high Fresnel
 *   specular instead of costly multi-pass transmission — higher FPS AND crisper realism)
 */
export function createShipMaterials(
  liveryId: LiveryId,
  _isSoftwareGl: boolean,
  maxAnisotropy = 4
): ShipMaterialSet {
  const livery = LIVERY_SPECS[liveryId] ?? LIVERY_SPECS['astrion-cobalt'];
  const textures = getProceduralTextures(maxAnisotropy);

  const hullPrimary = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(livery.hullPrimary),
    map: textures.hullAlbedo,
    normalMap: textures.hullNormal,
    normalScale: new THREE.Vector2(0.55, 0.55),
    roughnessMap: textures.hullRoughness,
    roughness: 0.36,
    metalness: 0.68,
    clearcoat: 0.62,
    clearcoatRoughness: 0.2,
    envMapIntensity: 1.28,
  });

  const hullSecondary = new THREE.MeshStandardMaterial({
    color: new THREE.Color(livery.hullSecondary),
    normalMap: textures.hullNormal,
    normalScale: new THREE.Vector2(0.45, 0.45),
    roughnessMap: textures.hullRoughness,
    roughness: 0.44,
    metalness: 0.54,
    envMapIntensity: 1.1,
  });

  const armorDark = new THREE.MeshStandardMaterial({
    color: new THREE.Color(livery.armorDark),
    normalMap: textures.armorNormal,
    normalScale: new THREE.Vector2(0.5, 0.5),
    roughness: 0.72,
    metalness: 0.32,
    envMapIntensity: 0.9,
  });

  const metallicTrim = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#a8bacf'),
    roughness: 0.2,
    metalness: 0.94,
    envMapIntensity: 1.45,
  });

  const nozzleMetal = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#343d4c'),
    normalMap: textures.armorNormal,
    normalScale: new THREE.Vector2(0.25, 0.25),
    roughness: 0.32,
    metalness: 0.92,
    envMapIntensity: 1.25,
  });

  // Aerospace fighter canopy glass: physical clearcoat + thin-film iridescence
  // Avoids full-scene extra transmission render pass while delivering sharper specular realism.
  const canopyGlass = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(livery.canopyTint),
    roughness: 0.06,
    metalness: 0.18,
    clearcoat: 1.0,
    clearcoatRoughness: 0.04,
    iridescence: 0.65,
    iridescenceIOR: 1.38,
    ior: 1.52,
    reflectivity: 1.0,
    transparent: true,
    opacity: 0.72,
    depthWrite: false,
    envMapIntensity: 1.85,
  });

  const cockpitInterior = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#101620'),
    roughness: 0.84,
    metalness: 0.2,
  });

  const emissiveCore = new THREE.MeshStandardMaterial({
    color: new THREE.Color(livery.emissiveCore),
    emissive: new THREE.Color(livery.emissiveCore),
    emissiveIntensity: 3.4,
    roughness: 0.14,
    metalness: 0.1,
    toneMapped: false,
  });

  const emissiveAccent = new THREE.MeshStandardMaterial({
    color: new THREE.Color(livery.trimAccent),
    emissive: new THREE.Color(livery.trimAccent),
    emissiveIntensity: 2.0,
    roughness: 0.22,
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
    dispose: () => {
      for (const mat of all) mat.dispose();
    },
  };
}
