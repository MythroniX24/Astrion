import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { SpaceStationConfig } from '../../../shared/types/game';
import { getProceduralTextures } from '../../ships/materials/proceduralTextures';

export interface SpaceStationInstance {
  config: SpaceStationConfig;
  group: THREE.Group;
  update: (time: number, cameraPos?: THREE.Vector3) => void;
  dispose: () => void;
}

function mergeNormalized(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const normalized = parts.map((g) => (g.index ? g.toNonIndexed() : g));
  const merged = mergeGeometries(normalized, false);
  for (const g of normalized) g.dispose();
  if (!merged) {
    throw new Error('Failed to merge space station geometry batch');
  }
  merged.computeBoundingSphere();
  return merged;
}

/**
 * Generates a detailed modular procedural 3D Space Station using batched merged geometry
 * (reducing draw calls by ~70% with zero visual loss) and Sobel tangent-space PBR normal maps.
 */
export function buildSpaceStation(
  config: SpaceStationConfig,
  maxAnisotropy = 4
): SpaceStationInstance {
  const group = new THREE.Group();
  group.name = `station-${config.id}`;
  group.position.set(config.position[0], config.position[1], config.position[2]);
  group.scale.setScalar(config.scale);

  const textures = getProceduralTextures(maxAnisotropy);
  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];

  const hullMat = new THREE.MeshStandardMaterial({
    color: 0xd0d9e6,
    map: textures.hullAlbedo,
    normalMap: textures.hullNormal,
    normalScale: new THREE.Vector2(0.6, 0.6),
    roughnessMap: textures.hullRoughness,
    roughness: 0.42,
    metalness: 0.62,
    envMapIntensity: 1.15,
  });
  const trussMat = new THREE.MeshStandardMaterial({
    color: 0x354256,
    normalMap: textures.armorNormal,
    normalScale: new THREE.Vector2(0.35, 0.35),
    roughness: 0.62,
    metalness: 0.76,
    envMapIntensity: 1.0,
  });
  const solarMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: textures.solarAlbedo,
    normalMap: textures.solarNormal,
    normalScale: new THREE.Vector2(0.45, 0.45),
    roughness: 0.22,
    metalness: 0.74,
    envMapIntensity: 1.35,
  });
  const accentMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(config.accentColor),
    emissive: new THREE.Color(config.accentColor),
    emissiveIntensity: 2.3,
    roughness: 0.2,
    toneMapped: false,
  });
  const windowMat = new THREE.MeshStandardMaterial({
    color: 0xffe4b3,
    emissive: 0xffc870,
    emissiveIntensity: 1.65,
    roughness: 0.15,
    toneMapped: false,
  });
  materials.push(hullMat, trussMat, solarMat, accentMat, windowMat);

  // Batch static sub-parts by material to cut draw calls drastically
  const staticHullParts: THREE.BufferGeometry[] = [];
  const staticTrussParts: THREE.BufferGeometry[] = [];
  const staticSolarParts: THREE.BufferGeometry[] = [];
  const staticAccentParts: THREE.BufferGeometry[] = [];

  // 1. Central Vertical Core Column + Octagonal Command Module
  staticHullParts.push(new THREE.CylinderGeometry(12, 15, 76, 8));

  const topCap = new THREE.CylinderGeometry(5, 14, 18, 8);
  topCap.translate(0, 47, 0);
  staticTrussParts.push(topCap);

  const botCap = new THREE.CylinderGeometry(5, 14, 18, 8);
  botCap.rotateZ(Math.PI);
  botCap.translate(0, -47, 0);
  staticTrussParts.push(botCap);

  // 2. Communications Tower Spire + Beacon
  const spire = new THREE.CylinderGeometry(0.9, 2.2, 34, 8);
  spire.translate(0, 70, 0);
  staticTrussParts.push(spire);

  const beacon = new THREE.SphereGeometry(2.1, 10, 8);
  beacon.translate(0, 88, 0);
  staticAccentParts.push(beacon);

  // 3. Open-Air Flythrough Docking Portal + Bridge
  const portalFrame = new THREE.TorusGeometry(18, 1.4, 8, 28);
  portalFrame.translate(0, 0, 56);
  staticTrussParts.push(portalFrame);

  const portalGlow = new THREE.TorusGeometry(16.6, 0.45, 6, 28);
  portalGlow.translate(0, 0, 56);
  staticAccentParts.push(portalGlow);

  const bridge = new THREE.BoxGeometry(8, 5, 42);
  bridge.translate(0, -14, 34);
  staticTrussParts.push(bridge);

  // 4. Twin Articulated Photovoltaic Solar Array Wings
  for (const side of [-1, 1]) {
    const mast = new THREE.CylinderGeometry(1.1, 1.1, 56, 8);
    mast.rotateZ(Math.PI / 2);
    mast.translate(side * 42, -38, 0);
    staticTrussParts.push(mast);

    for (const zOff of [9.5, -9.5]) {
      const panel = new THREE.BoxGeometry(46, 0.6, 14);
      panel.translate(side * 54, -38, zOff);
      staticSolarParts.push(panel);
    }
  }

  // Add merged static batches (4 draw calls total for the entire static station frame!)
  const mergedHull = mergeNormalized(staticHullParts);
  const mergedTruss = mergeNormalized(staticTrussParts);
  const mergedSolar = mergeNormalized(staticSolarParts);
  const mergedAccent = mergeNormalized(staticAccentParts);
  geometries.push(mergedHull, mergedTruss, mergedSolar, mergedAccent);

  const addFrozenStaticMesh = (parent: THREE.Object3D, geom: THREE.BufferGeometry, mat: THREE.Material) => {
    const m = new THREE.Mesh(geom, mat);
    m.matrixAutoUpdate = false;
    m.updateMatrix();
    parent.add(m);
  };

  addFrozenStaticMesh(group, mergedHull, hullMat);
  addFrozenStaticMesh(group, mergedTruss, trussMat);
  addFrozenStaticMesh(group, mergedSolar, solarMat);
  addFrozenStaticMesh(group, mergedAccent, accentMat);

  // 5. Dual Counter-Rotating Centrifuge Habitat Rings (each batched into 3 draw calls)
  const buildRingAssembly = (radius: number, tube: number, yPos: number) => {
    const ringGroup = new THREE.Group();
    ringGroup.position.y = yPos;

    const ringParts: THREE.BufferGeometry[] = [];
    const ringGeom = new THREE.TorusGeometry(radius, tube, 14, 40);
    ringGeom.rotateX(Math.PI / 2);
    ringParts.push(ringGeom);

    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      const pod = new THREE.BoxGeometry(9.5, 6.2, 12.5);
      pod.rotateY(-a);
      pod.translate(Math.cos(a) * (radius + tube * 0.55), 0, Math.sin(a) * (radius + tube * 0.55));
      ringParts.push(pod);
    }
    const mergedRingHull = mergeNormalized(ringParts);
    geometries.push(mergedRingHull);
    addFrozenStaticMesh(ringGroup, mergedRingHull, hullMat);

    const stripGeom = new THREE.TorusGeometry(radius - tube * 0.88, tube * 0.16, 6, 40);
    stripGeom.rotateX(Math.PI / 2);
    geometries.push(stripGeom);
    addFrozenStaticMesh(ringGroup, stripGeom, windowMat);

    const spokeA = new THREE.BoxGeometry(radius * 2 - tube, 3.6, 3.6);
    const spokeB = new THREE.BoxGeometry(radius * 2 - tube, 3.6, 3.6);
    spokeB.rotateY(Math.PI / 2);
    const mergedSpokes = mergeNormalized([spokeA, spokeB]);
    geometries.push(mergedSpokes);
    addFrozenStaticMesh(ringGroup, mergedSpokes, trussMat);

    group.add(ringGroup);
    return ringGroup;
  };

  const upperRing = buildRingAssembly(46, 5.2, 16);
  const lowerRing = buildRingAssembly(36, 4.4, -18);

  group.matrixAutoUpdate = false;
  group.updateMatrix();

  const stationPos = new THREE.Vector3(...config.position);

  const update = (time: number, cameraPos?: THREE.Vector3) => {
    if (cameraPos) {
      const distSq = stationPos.distanceToSquared(cameraPos);
      group.visible = distSq < 4200 * 4200;
      if (!group.visible) return;
    }
    upperRing.rotation.y = time * 0.14;
    lowerRing.rotation.y = -time * 0.19;
  };

  const dispose = () => {
    for (const g of geometries) g.dispose();
    for (const m of materials) m.dispose();
  };

  return { config, group, update, dispose };
}
