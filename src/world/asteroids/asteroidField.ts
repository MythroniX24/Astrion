import * as THREE from 'three';
import { createSeededRandom, fbm3D } from '../../../shared/math/noise';
import type { AsteroidBeltConfig, QualityLevel } from '../../../shared/types/game';
import { getProceduralTextures } from '../../ships/materials/proceduralTextures';

/**
 * Generates an irregular, noise-displaced rocky asteroid BufferGeometry.
 */
function createAsteroidVariantGeometry(seed: number, detail: number): THREE.BufferGeometry {
  const geom = new THREE.IcosahedronGeometry(1.0, detail);
  const pos = geom.attributes.position;
  const v = new THREE.Vector3();

  // Anisotropic stretching per archetype so asteroids don't look like uniform spheres
  const rand = createSeededRandom(seed);
  const sx = 0.78 + rand() * 0.55;
  const sy = 0.65 + rand() * 0.45;
  const sz = 0.78 + rand() * 0.55;

  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i).normalize();
    const n = fbm3D(v.x * 2.4, v.y * 2.4, v.z * 2.4, seed, 3);
    const ridge = Math.abs(fbm3D(v.x * 4.8, v.y * 4.8, v.z * 4.8, seed + 41, 2));
    const disp = 0.76 + n * 0.32 - ridge * 0.16;
    pos.setXYZ(i, v.x * disp * sx, v.y * disp * sy, v.z * disp * sz);
  }
  geom.computeVertexNormals();
  geom.computeBoundingSphere();
  return geom;
}

export interface AsteroidColliderSpec {
  id: string;
  x: number;
  y: number;
  z: number;
  radius: number;
}

export interface AsteroidFieldManager {
  group: THREE.Group;
  colliders: AsteroidColliderSpec[];
  update: (time: number, playerPos: THREE.Vector3) => void;
  dispose: () => void;
}

/**
 * Renders multiple deterministic procedural asteroid belts using 4 distinct irregular
 * rock geometry variants via InstancedMesh with mineral color variation, sector culling,
 * and Rapier3D rigid-body collider specs for authentic asteroid crash physics.
 */
export function createAsteroidFields(
  belts: readonly AsteroidBeltConfig[],
  quality: QualityLevel,
  maxAnisotropy = 4
): AsteroidFieldManager {
  const group = new THREE.Group();
  const colliders: AsteroidColliderSpec[] = [];
  const textures = getProceduralTextures(maxAnisotropy);
  const detail = quality === 'HIGH' ? 2 : 1;
  const countScale = quality === 'HIGH' ? 1.0 : quality === 'MEDIUM' ? 0.7 : 0.45;

  const variantGeoms = [
    createAsteroidVariantGeometry(4101, detail),
    createAsteroidVariantGeometry(4202, detail),
    createAsteroidVariantGeometry(4303, detail),
    createAsteroidVariantGeometry(4404, detail),
  ];

  const material = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    normalMap: textures.terrainDetailNormal,
    normalScale: new THREE.Vector2(1.25, 1.25),
    roughness: 0.86,
    metalness: 0.16,
    envMapIntensity: 0.45,
  });

  const beltGroups: Array<{ container: THREE.Group; center: THREE.Vector3; cullDistSq: number }> = [];
  const dummy = new THREE.Object3D();
  const tint = new THREE.Color();
  const mineralTints = ['#8c8276', '#746b61', '#9c8a74', '#636d7c', '#a39789'];

  for (const belt of belts) {
    const container = new THREE.Group();
    container.name = `belt-${belt.id}`;
    container.position.set(belt.center[0], belt.center[1], belt.center[2]);

    const rand = createSeededRandom(belt.seed);
    const totalCount = Math.max(16, Math.round(belt.count * countScale));
    const perVariant = Math.ceil(totalCount / variantGeoms.length);

    for (let vIdx = 0; vIdx < variantGeoms.length; vIdx++) {
      const inst = new THREE.InstancedMesh(variantGeoms[vIdx], material, perVariant);
      for (let i = 0; i < perVariant; i++) {
        const angle = rand() * Math.PI * 2;
        const r = belt.innerRadius + rand() * (belt.outerRadius - belt.innerRadius);
        const y = (rand() - 0.5) * belt.thickness;
        const lx = Math.cos(angle) * r;
        const lz = Math.sin(angle) * r;
        dummy.position.set(lx, y, lz);
        dummy.rotation.set(rand() * Math.PI, rand() * Math.PI, rand() * Math.PI);
        const scale = 3.5 + Math.pow(rand(), 2.2) * 24;
        dummy.scale.setScalar(scale);
        dummy.updateMatrix();
        inst.setMatrixAt(i, dummy.matrix);

        // Register solid Rapier3D physics colliders for medium & large asteroids
        if (scale >= 8.5 && colliders.length < 160) {
          colliders.push({
            id: `${belt.id}-${vIdx}-${i}`,
            x: belt.center[0] + lx,
            y: belt.center[1] + y,
            z: belt.center[2] + lz,
            radius: scale * 0.88,
          });
        }

        tint.set(mineralTints[Math.floor(rand() * mineralTints.length)]);
        tint.offsetHSL(0, 0, (rand() - 0.5) * 0.08);
        inst.setColorAt(i, tint);
      }
      inst.instanceMatrix.needsUpdate = true;
      if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
      inst.computeBoundingSphere();
      inst.matrixAutoUpdate = false;
      inst.updateMatrix();
      container.add(inst);
    }

    container.matrixAutoUpdate = false;
    container.updateMatrix();
    group.add(container);
    const cullDist = belt.outerRadius + 4600;
    beltGroups.push({
      container,
      center: new THREE.Vector3(belt.center[0], belt.center[1], belt.center[2]),
      cullDistSq: cullDist * cullDist,
    });
  }

  // Keep belts stationary in world space so Rapier3D static asteroid colliders match visual rock positions 1:1
  const update = (_time: number, playerPos: THREE.Vector3) => {
    for (let i = 0; i < beltGroups.length; i++) {
      const b = beltGroups[i];
      const distSq = b.center.distanceToSquared(playerPos);
      b.container.visible = distSq < b.cullDistSq;
    }
  };

  const dispose = () => {
    for (const g of variantGeoms) g.dispose();
    material.dispose();
  };

  return { group, colliders, update, dispose };
}
