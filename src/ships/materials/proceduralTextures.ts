import * as THREE from 'three';

export interface ProceduralTextureBundle {
  hullAlbedo: THREE.CanvasTexture;
  hullNormal: THREE.DataTexture;
  hullRoughness: THREE.CanvasTexture;
  armorNormal: THREE.DataTexture;
  solarAlbedo: THREE.CanvasTexture;
  solarNormal: THREE.DataTexture;
  terrainDetailNormal: THREE.DataTexture;
}

let cachedTextures: ProceduralTextureBundle | null = null;

function configureCanvasTexture(
  tex: THREE.CanvasTexture,
  isColor: boolean,
  anisotropy: number,
  repeatX = 1,
  repeatY = 1
): THREE.CanvasTexture {
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.anisotropy = Math.max(1, Math.min(anisotropy, 8));
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Converts a grayscale height canvas into a crisp tileable Sobel tangent-space Normal DataTexture.
 * Delivers sharper specular bevels and lower GPU shader cost than runtime dFdx/dFdy bump mapping.
 */
function heightCanvasToNormalTexture(
  canvas: HTMLCanvasElement,
  strength: number,
  anisotropy: number,
  repeatX = 1,
  repeatY = 1
): THREE.DataTexture {
  const w = canvas.width;
  const h = canvas.height;
  const ctx = canvas.getContext('2d')!;
  const src = ctx.getImageData(0, 0, w, h).data;
  const out = new Uint8Array(w * h * 4);

  const sample = (x: number, y: number): number => {
    const wx = ((x % w) + w) % w;
    const wy = ((y % h) + h) % h;
    return src[(wy * w + wx) * 4] / 255;
  };

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const tl = sample(x - 1, y - 1);
      const t = sample(x, y - 1);
      const tr = sample(x + 1, y - 1);
      const l = sample(x - 1, y);
      const r = sample(x + 1, y);
      const bl = sample(x - 1, y + 1);
      const b = sample(x, y + 1);
      const br = sample(x + 1, y + 1);

      const dx = (tr + 2 * r + br - (tl + 2 * l + bl)) * strength;
      const dy = (bl + 2 * b + br - (tl + 2 * t + tr)) * strength;
      const dz = 1.0;
      const invLen = 1 / Math.hypot(dx, dy, dz);

      const idx = (y * w + x) * 4;
      out[idx] = Math.round((-dx * invLen * 0.5 + 0.5) * 255);
      out[idx + 1] = Math.round((-dy * invLen * 0.5 + 0.5) * 255);
      out[idx + 2] = Math.round((dz * invLen * 0.5 + 0.5) * 255);
      out[idx + 3] = 255;
    }
  }

  const tex = new THREE.DataTexture(out, w, h, THREE.RGBAFormat);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.colorSpace = THREE.NoColorSpace;
  tex.anisotropy = Math.max(1, Math.min(anisotropy, 8));
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Generates high-detail 100% procedural PBR textures with true Sobel tangent-space
 * normal maps, baked panel cavity AO, brushed titanium anisotropy, micro-weathering,
 * carbon twill armor weave, solar photovoltaic cells, and rocky micro-relief.
 */
export function getProceduralTextures(maxAnisotropy = 4): ProceduralTextureBundle {
  if (cachedTextures) {
    return cachedTextures;
  }

  // 1. Aerospace Hull Albedo (with baked seam AO & subtle micro-wear), Height->Normal, & Roughness (1024x1024)
  const size = 1024;
  const albedoCanvas = document.createElement('canvas');
  albedoCanvas.width = size;
  albedoCanvas.height = size;
  const aCtx = albedoCanvas.getContext('2d')!;

  const heightCanvas = document.createElement('canvas');
  heightCanvas.width = size;
  heightCanvas.height = size;
  const hCtx = heightCanvas.getContext('2d')!;

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const rCtx = roughCanvas.getContext('2d')!;

  aCtx.fillStyle = '#e5ebf3';
  aCtx.fillRect(0, 0, size, size);

  hCtx.fillStyle = '#808080';
  hCtx.fillRect(0, 0, size, size);

  rCtx.fillStyle = '#5c5c5c';
  rCtx.fillRect(0, 0, size, size);

  // Fine anisotropic brushed titanium grain
  for (let i = 0; i < 1800; i++) {
    const y = (i * 137) % size;
    const x = (i * 389) % size;
    const w = 60 + ((i * 53) % 240);
    const bright = 216 + (i % 30);
    aCtx.fillStyle = `rgba(${bright},${bright + 3},${bright + 7},0.14)`;
    aCtx.fillRect(x, y, w, 1.5);

    const rb = 72 + (i % 46);
    rCtx.fillStyle = `rgba(${rb},${rb},${rb},0.18)`;
    rCtx.fillRect(x, y, w, 2);

    const hb = 122 + (i % 14);
    hCtx.fillStyle = `rgba(${hb},${hb},${hb},0.15)`;
    hCtx.fillRect(x, y, w, 1.5);
  }

  // Interlocking aerospace titanium plating layout
  const panels = [
    [0, 0, 512, 340, 0],
    [512, 0, 512, 340, -12],
    [0, 340, 336, 344, -8],
    [336, 340, 352, 344, 7],
    [688, 340, 336, 344, -14],
    [0, 684, 580, 340, -5],
    [580, 684, 444, 340, 6],
  ];

  for (const [px, py, pw, ph, shade] of panels) {
    const v = 228 + shade;
    aCtx.fillStyle = `rgb(${v},${v + 2},${v + 5})`;
    aCtx.fillRect(px + 3, py + 3, pw - 6, ph - 6);

    // Subtle edge highlight (paint edge wear along bevel)
    aCtx.strokeStyle = 'rgba(255, 255, 255, 0.24)';
    aCtx.lineWidth = 2;
    aCtx.strokeRect(px + 5, py + 5, pw - 10, ph - 10);

    // Subtle cavity ambient occlusion inside seam border
    const aoGrad = aCtx.createLinearGradient(px, py, px, py + 24);
    aoGrad.addColorStop(0, 'rgba(18, 28, 42, 0.22)');
    aoGrad.addColorStop(1, 'rgba(18, 28, 42, 0)');
    aCtx.fillStyle = aoGrad;
    aCtx.fillRect(px + 3, py + 3, pw - 6, 24);

    // Panel height & roughness micro-variation
    const hv = 138 + Math.round(shade * 0.9);
    hCtx.fillStyle = `rgb(${hv},${hv},${hv})`;
    hCtx.fillRect(px + 4, py + 4, pw - 8, ph - 8);

    const rv = 86 - shade * 2;
    rCtx.fillStyle = `rgb(${rv},${rv},${rv})`;
    rCtx.fillRect(px + 3, py + 3, pw - 6, ph - 6);

    // Deep chamfered panel seams
    aCtx.strokeStyle = 'rgba(20, 30, 46, 0.56)';
    aCtx.lineWidth = 3;
    aCtx.strokeRect(px + 1.5, py + 1.5, pw - 3, ph - 3);

    hCtx.strokeStyle = '#141414';
    hCtx.lineWidth = 5;
    hCtx.strokeRect(px + 2, py + 2, pw - 4, ph - 4);

    rCtx.strokeStyle = '#e8e8e8';
    rCtx.lineWidth = 5;
    rCtx.strokeRect(px + 2, py + 2, pw - 4, ph - 4);

    // Precision countersunk titanium fasteners
    const rivetStep = 64;
    for (let rx = px + 26; rx < px + pw - 20; rx += rivetStep) {
      for (const ry of [py + 18, py + ph - 18]) {
        aCtx.fillStyle = 'rgba(28, 40, 56, 0.42)';
        aCtx.beginPath();
        aCtx.arc(rx, ry, 3.6, 0, Math.PI * 2);
        aCtx.fill();

        hCtx.fillStyle = '#383838';
        hCtx.beginPath();
        hCtx.arc(rx, ry, 4.2, 0, Math.PI * 2);
        hCtx.fill();
        hCtx.fillStyle = '#cfcfcf';
        hCtx.beginPath();
        hCtx.arc(rx, ry, 2.2, 0, Math.PI * 2);
        hCtx.fill();
      }
    }
  }

  // Maintenance access hatch & cooling louvers
  aCtx.strokeStyle = 'rgba(24, 34, 48, 0.52)';
  aCtx.lineWidth = 2.5;
  aCtx.strokeRect(380, 385, 250, 230);
  hCtx.strokeStyle = '#202020';
  hCtx.lineWidth = 4;
  hCtx.strokeRect(380, 385, 250, 230);

  for (let i = 0; i < 7; i++) {
    const vy = 408 + i * 28;
    aCtx.fillStyle = 'rgba(18, 25, 36, 0.65)';
    aCtx.fillRect(408, vy, 194, 11);
    hCtx.fillStyle = '#0e0e0e';
    hCtx.fillRect(408, vy, 194, 11);
    rCtx.fillStyle = '#f0f0f0';
    rCtx.fillRect(408, vy, 194, 11);
  }

  // Subtle aerospace caution stripe accent
  aCtx.fillStyle = 'rgba(218, 152, 42, 0.35)';
  aCtx.fillRect(62, 718, 130, 12);

  // 2. Carbon-Twill Composite Armor Normal Map (256x256)
  const armorCanvas = document.createElement('canvas');
  armorCanvas.width = 256;
  armorCanvas.height = 256;
  const arCtx = armorCanvas.getContext('2d')!;
  arCtx.fillStyle = '#484848';
  arCtx.fillRect(0, 0, 256, 256);
  for (let y = 0; y < 256; y += 8) {
    for (let x = 0; x < 256; x += 8) {
      const twill = ((x / 8 + y / 8) % 4) < 2;
      arCtx.fillStyle = twill ? '#b0b0b0' : '#303030';
      arCtx.fillRect(x, y, 7, 7);
    }
  }

  // 3. Space Station Photovoltaic Solar Cell Albedo + Normal Map (512x512)
  const solarCanvas = document.createElement('canvas');
  solarCanvas.width = 512;
  solarCanvas.height = 512;
  const sCtx = solarCanvas.getContext('2d')!;
  const solarHCanvas = document.createElement('canvas');
  solarHCanvas.width = 512;
  solarHCanvas.height = 512;
  const shCtx = solarHCanvas.getContext('2d')!;

  sCtx.fillStyle = '#091830';
  sCtx.fillRect(0, 0, 512, 512);
  shCtx.fillStyle = '#242424';
  shCtx.fillRect(0, 0, 512, 512);

  for (let y = 0; y < 512; y += 32) {
    for (let x = 0; x < 512; x += 64) {
      sCtx.fillStyle = ((x + y) / 32) % 2 === 0 ? '#11305c' : '#0e284e';
      sCtx.fillRect(x + 2, y + 2, 60, 28);
      shCtx.fillStyle = '#b8b8b8';
      shCtx.fillRect(x + 2, y + 2, 60, 28);
      // Gold interconnect busbars
      sCtx.fillStyle = '#d4a64a';
      sCtx.fillRect(x + 2, y + 15, 60, 1.8);
      shCtx.fillStyle = '#e5e5e5';
      shCtx.fillRect(x + 2, y + 15, 60, 2);
    }
  }

  // 4. Multi-Octave Tileable Periodic 2D fBM Planetary Rock / Regolith Normal Map (256x256)
  const terrainCanvas = document.createElement('canvas');
  terrainCanvas.width = 256;
  terrainCanvas.height = 256;
  const tCtx = terrainCanvas.getContext('2d')!;
  const imgData = tCtx.createImageData(256, 256);

  const hash2 = (ix: number, iy: number, period: number, seed: number): number => {
    const wx = ((ix % period) + period) % period;
    const wy = ((iy % period) + period) % period;
    let h = Math.imul(wx, 374761393) + Math.imul(wy, 668265263) + Math.imul(seed, 1442695041);
    h = (h ^ (h >>> 13)) >>> 0;
    h = Math.imul(h, 1274126177) >>> 0;
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  };

  const tileNoise2D = (u: number, v: number, period: number, seed: number): number => {
    const gx = u * period;
    const gy = v * period;
    const ix = Math.floor(gx);
    const iy = Math.floor(gy);
    const fx = gx - ix;
    const fy = gy - iy;
    const sx = fx * fx * (3 - 2 * fx);
    const sy = fy * fy * (3 - 2 * fy);
    const a = hash2(ix, iy, period, seed);
    const b = hash2(ix + 1, iy, period, seed);
    const c = hash2(ix, iy + 1, period, seed);
    const d = hash2(ix + 1, iy + 1, period, seed);
    return (a + (b - a) * sx) * (1 - sy) + (c + (d - c) * sx) * sy;
  };

  for (let y = 0; y < 256; y++) {
    const v = y / 256;
    for (let x = 0; x < 256; x++) {
      const u = x / 256;
      const idx = (y * 256 + x) * 4;
      const fbm =
        tileNoise2D(u, v, 8, 101) * 0.48 +
        tileNoise2D(u, v, 16, 211) * 0.28 +
        tileNoise2D(u, v, 32, 307) * 0.16 +
        tileNoise2D(u, v, 64, 409) * 0.08;
      const val = Math.max(0, Math.min(255, Math.round(fbm * 255)));
      imgData.data[idx] = val;
      imgData.data[idx + 1] = val;
      imgData.data[idx + 2] = val;
      imgData.data[idx + 3] = 255;
    }
  }
  tCtx.putImageData(imgData, 0, 0);

  cachedTextures = {
    hullAlbedo: configureCanvasTexture(new THREE.CanvasTexture(albedoCanvas), true, maxAnisotropy, 2, 2),
    hullNormal: heightCanvasToNormalTexture(heightCanvas, 2.8, maxAnisotropy, 2, 2),
    hullRoughness: configureCanvasTexture(new THREE.CanvasTexture(roughCanvas), false, maxAnisotropy, 2, 2),
    armorNormal: heightCanvasToNormalTexture(armorCanvas, 2.2, maxAnisotropy, 4, 4),
    solarAlbedo: configureCanvasTexture(new THREE.CanvasTexture(solarCanvas), true, maxAnisotropy, 2, 4),
    solarNormal: heightCanvasToNormalTexture(solarHCanvas, 2.0, maxAnisotropy, 2, 4),
    terrainDetailNormal: heightCanvasToNormalTexture(terrainCanvas, 2.2, maxAnisotropy, 6, 6),
  };

  return cachedTextures;
}
