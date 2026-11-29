import * as THREE from 'three';

export interface FuselageStation {
  /** Z coordinate along ship axis (-Z = nose, +Z = tail) */
  z: number;
  /** Half-width at chine line */
  halfWidth: number;
  /** Top spine height */
  topY: number;
  /** Bottom keel depth */
  bottomY: number;
  /** Upper shoulder bevel width ratio (0..1) */
  topWidthRatio: number;
  /** Lower keel bevel width ratio (0..1) */
  bottomWidthRatio: number;
  /** Vertical offset of the chine edge */
  chineY: number;
}

/**
 * Generates a custom watertight, faceted-bevel 8-point octagonal cross-section
 * lofted BufferGeometry for aerospace hulls and fuselages.
 * Includes proper outward-facing normals and cylindrical/planar UV mapping.
 */
export function createLoftedFuselageGeometry(
  stations: FuselageStation[]
): THREE.BufferGeometry {
  const ringVerts = 8;
  const ringCount = stations.length;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  const minZ = stations[0].z;
  const maxZ = stations[ringCount - 1].z;
  const spanZ = Math.max(0.001, maxZ - minZ);

  for (let s = 0; s < ringCount; s++) {
    const st = stations[s];
    const vCoord = (st.z - minZ) / spanZ;
    const hw = st.halfWidth;
    const tw = hw * st.topWidthRatio;
    const bw = hw * st.bottomWidthRatio;

    // 8 points ordered counter-clockwise looking from +Z toward -Z
    const ring: Array<[number, number]> = [
      [0, st.topY], // 0: top center spine
      [-tw, st.topY * 0.88 + st.chineY * 0.12], // 1: port upper shoulder
      [-hw, st.chineY], // 2: port chine
      [-bw, st.bottomY * 0.85 + st.chineY * 0.15], // 3: port lower bevel
      [0, st.bottomY], // 4: bottom keel
      [bw, st.bottomY * 0.85 + st.chineY * 0.15], // 5: starboard lower bevel
      [hw, st.chineY], // 6: starboard chine
      [tw, st.topY * 0.88 + st.chineY * 0.12], // 7: starboard upper shoulder
    ];

    for (let i = 0; i < ringVerts; i++) {
      positions.push(ring[i][0], ring[i][1], st.z);
      uvs.push(i / ringVerts, vCoord * 2.2);
    }
  }

  for (let s = 0; s < ringCount - 1; s++) {
    const rowA = s * ringVerts;
    const rowB = (s + 1) * ringVerts;
    for (let i = 0; i < ringVerts; i++) {
      const next = (i + 1) % ringVerts;
      const a0 = rowA + i;
      const a1 = rowA + next;
      const b0 = rowB + i;
      const b1 = rowB + next;

      indices.push(a0, a1, b1);
      indices.push(a0, b1, b0);
    }
  }

  // Cap front nose and rear bulkhead
  const frontCenterIdx = positions.length / 3;
  const f = stations[0];
  positions.push(0, (f.topY + f.bottomY) * 0.5, f.z - 0.18);
  uvs.push(0.5, 0);
  for (let i = 0; i < ringVerts; i++) {
    const next = (i + 1) % ringVerts;
    indices.push(frontCenterIdx, next, i);
  }

  const rearCenterIdx = positions.length / 3;
  const r = stations[ringCount - 1];
  const lastRow = (ringCount - 1) * ringVerts;
  positions.push(0, (r.topY + r.bottomY) * 0.5, r.z);
  uvs.push(0.5, 1);
  for (let i = 0; i < ringVerts; i++) {
    const next = (i + 1) % ringVerts;
    indices.push(rearCenterIdx, lastRow + i, lastRow + next);
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geom.setIndex(indices);
  geom.computeVertexNormals();
  return geom;
}

export interface SweptWingParams {
  side: 1 | -1; // 1 = starboard (+X), -1 = port (-X)
  rootX: number;
  span: number;
  rootChord: number;
  tipChord: number;
  rootZ: number; // leading edge Z at root
  sweepZ: number; // +Z sweeps backward, -Z sweeps forward
  dihedralY: number; // vertical rise/drop at wingtip
  rootThickness: number;
  tipThickness: number;
}

/**
 * Generates a custom beveled diamond-airfoil 3D swept wing BufferGeometry.
 */
export function createSweptWingGeometry(params: SweptWingParams): THREE.BufferGeometry {
  const {
    side,
    rootX,
    span,
    rootChord,
    tipChord,
    rootZ,
    sweepZ,
    dihedralY,
    rootThickness,
    tipThickness,
  } = params;

  const rx = side * rootX;
  const tx = side * (rootX + span);

  // 6-vertex airfoil cross-section: LE, upper-mid, upper-aft, TE, lower-aft, lower-mid
  const makeSection = (x: number, yOff: number, zLE: number, chord: number, thick: number) => [
    [x, yOff, zLE], // 0: leading edge
    [x, yOff + thick * 0.55, zLE + chord * 0.28], // 1: upper crest
    [x, yOff + thick * 0.35, zLE + chord * 0.72], // 2: upper aft
    [x, yOff, zLE + chord], // 3: trailing edge
    [x, yOff - thick * 0.3, zLE + chord * 0.72], // 4: lower aft
    [x, yOff - thick * 0.45, zLE + chord * 0.28], // 5: lower crest
  ];

  const rootPts = makeSection(rx, 0, rootZ, rootChord, rootThickness);
  const tipPts = makeSection(tx, dihedralY, rootZ + sweepZ, tipChord, tipThickness);

  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i < 6; i++) {
    positions.push(...rootPts[i]);
    uvs.push(0, i / 5);
  }
  for (let i = 0; i < 6; i++) {
    positions.push(...tipPts[i]);
    uvs.push(1, i / 5);
  }

  for (let i = 0; i < 6; i++) {
    const next = (i + 1) % 6;
    const r0 = i;
    const r1 = next;
    const t0 = 6 + i;
    const t1 = 6 + next;
    if (side > 0) {
      indices.push(r0, t0, t1, r0, t1, r1);
    } else {
      indices.push(r0, t1, t0, r0, r1, t1);
    }
  }

  // Cap root and tip ends
  const rootCenter = positions.length / 3;
  positions.push(rx, 0, rootZ + rootChord * 0.45);
  uvs.push(0, 0.5);
  for (let i = 0; i < 6; i++) {
    const next = (i + 1) % 6;
    if (side > 0) indices.push(rootCenter, next, i);
    else indices.push(rootCenter, i, next);
  }

  const tipCenter = positions.length / 3;
  positions.push(tx, dihedralY, rootZ + sweepZ + tipChord * 0.45);
  uvs.push(1, 0.5);
  for (let i = 0; i < 6; i++) {
    const next = (i + 1) % 6;
    if (side > 0) indices.push(tipCenter, 6 + i, 6 + next);
    else indices.push(tipCenter, 6 + next, 6 + i);
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geom.setIndex(indices);
  geom.computeVertexNormals();
  return geom;
}

/**
 * Generates a multi-stage aerospace vector-thrust engine nozzle via LatheGeometry.
 */
export function createEngineNozzleGeometry(
  outerRadius = 0.58,
  length = 1.4,
  segments = 20
): THREE.BufferGeometry {
  const pts = [
    new THREE.Vector2(outerRadius * 0.62, 0),
    new THREE.Vector2(outerRadius * 0.96, 0.08 * length),
    new THREE.Vector2(outerRadius * 1.0, 0.42 * length),
    new THREE.Vector2(outerRadius * 0.88, 0.55 * length),
    new THREE.Vector2(outerRadius * 0.94, 0.72 * length),
    new THREE.Vector2(outerRadius * 0.76, length),
    new THREE.Vector2(outerRadius * 0.64, length),
    new THREE.Vector2(outerRadius * 0.52, 0.65 * length),
    new THREE.Vector2(outerRadius * 0.46, 0.15 * length),
  ];
  const geom = new THREE.LatheGeometry(pts, segments);
  // Orient nozzle opening toward +Z (rear of ship)
  geom.rotateX(Math.PI / 2);
  geom.computeVertexNormals();
  return geom;
}

/**
 * Generates a beveled armored plate or fin via ExtrudeGeometry.
 */
export function createBeveledPlateGeometry(
  points: Array<[number, number]>,
  depth: number,
  bevelSize = 0.04
): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(points[0][0], points[0][1]);
  for (let i = 1; i < points.length; i++) {
    shape.lineTo(points[i][0], points[i][1]);
  }
  shape.closePath();

  const geom = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelThickness: bevelSize,
    bevelSize,
    bevelSegments: 2,
  });
  geom.center();
  geom.computeVertexNormals();
  return geom;
}

/**
 * Generates a sculpted panoramic cockpit glass dome via custom BufferGeometry.
 */
export function createCanopyGeometry(
  length = 2.9,
  width = 1.18,
  height = 0.66,
  lengthSegments = 10,
  radialSegments = 10
): THREE.BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i <= lengthSegments; i++) {
    const t = i / lengthSegments; // 0 = front tip, 1 = rear bulkhead
    const z = (t - 0.5) * length;
    // Teardrop profile: sharp sleek windshield rising smoothly, tapering aft
    const profile = Math.sin(Math.pow(t, 0.72) * Math.PI);
    const w = width * 0.5 * Math.pow(profile, 0.65);
    const h = height * profile;

    for (let j = 0; j <= radialSegments; j++) {
      const s = j / radialSegments;
      const angle = s * Math.PI; // 0 = +X, PI = -X
      const x = Math.cos(angle) * w;
      const y = Math.sin(angle) * h;
      positions.push(x, y, z);
      uvs.push(s, t);
    }
  }

  const stride = radialSegments + 1;
  for (let i = 0; i < lengthSegments; i++) {
    for (let j = 0; j < radialSegments; j++) {
      const a = i * stride + j;
      const b = a + 1;
      const c = (i + 1) * stride + j;
      const d = c + 1;
      indices.push(a, c, b);
      indices.push(b, c, d);
    }
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geom.setIndex(indices);
  geom.computeVertexNormals();
  return geom;
}
