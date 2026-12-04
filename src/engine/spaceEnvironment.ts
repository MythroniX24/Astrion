import * as THREE from 'three';
import { createSeededRandom } from '../../shared/math/noise';
import type { QualityLevel } from '../../shared/types/game';

export interface CloudTraversalParams {
  cloudImmersion: number;
  cloudColorHex?: string;
  visibilityMeters?: number;
  windVelocity?: { x: number; y: number; z: number };
  cameraQuaternion?: THREE.Quaternion;
}

export interface SpaceEnvironmentRig {
  group: THREE.Group;
  sunDirection: THREE.Vector3;
  sunLight: THREE.DirectionalLight;
  hemiLight: THREE.HemisphereLight;
  rimLight: THREE.DirectionalLight;
  update: (
    cameraPos: THREE.Vector3,
    time: number,
    atmoColor: THREE.Color | null,
    atmoFactor: number,
    planetUp?: THREE.Vector3 | null,
    cloudTraversal?: CloudTraversalParams | null
  ) => void;
  setQuality: (quality: QualityLevel) => void;
  dispose: () => void;
}

/**
 * Generates a physically grounded Space PMREM IBL Environment Map:
 * - Deep obsidian-indigo cosmic zenith
 * - Blazing directional warm solar key specular hotspot
 * - Subtle cerulean planetary bounce light from below
 * Makes metallic titanium spacecraft hulls and iridescent canopies reflect
 * realistic space illumination instead of a flat white studio room.
 */
export function createSpacePmremEnvironment(
  renderer: THREE.WebGLRenderer,
  sunDirection: THREE.Vector3
): THREE.Texture {
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envScene = new THREE.Scene();

  const envSphere = new THREE.Mesh(
    new THREE.SphereGeometry(20, 24, 16),
    new THREE.ShaderMaterial({
      name: 'astrion-space-pmrem',
      uniforms: {
        uSunDir: { value: sunDirection.clone().normalize() },
      },
      vertexShader: `
        varying vec3 vDir;
        void main() {
          vDir = normalize(position);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform vec3 uSunDir;
        varying vec3 vDir;
        void main() {
          vec3 d = normalize(vDir);
          // Deep cosmic ambient base + vivid sapphire galactic horizon fill
          vec3 col = mix(vec3(0.08, 0.17, 0.34), vec3(0.035, 0.06, 0.14), clamp(d.y * 0.5 + 0.5, 0.0, 1.0));
          // Planetary azure earthshine bounce from lower hemisphere
          float bounce = 1.0 - smoothstep(-0.85, 0.18, d.y);
          col += vec3(0.12, 0.34, 0.62) * bounce * 0.95;
          // Crisp solar key highlight for metallic specular glints on wings & canopy
          float sunDot = max(0.0001, dot(d, uSunDir));
          col += vec3(5.2, 4.6, 3.8) * pow(sunDot, 26.0);
          col += vec3(0.75, 0.68, 0.58) * pow(sunDot, 4.0) * 0.62;
          // Electric cyan-blue starlight rim fill so shadowed hull panels stay sleek & luminous
          float rimDot = max(0.0001, dot(d, normalize(vec3(-uSunDir.x, 0.4, -uSunDir.z))));
          col += vec3(0.24, 0.58, 0.98) * pow(rimDot, 2.8) * 1.05;
          gl_FragColor = vec4(col, 1.0);
        }
      `,
      side: THREE.BackSide,
    })
  );
  envScene.add(envSphere);

  const rt = pmrem.fromScene(envScene, 0.04);
  envSphere.geometry.dispose();
  (envSphere.material as THREE.Material).dispose();
  pmrem.dispose();
  return rt.texture;
}

/**
 * Constructs a cinematic AAA procedural space environment:
 * - Multi-octave GLSL electric-blue/cyan galactic nebulae, violet deep-space clouds & solar corona
 * - Seamless in-atmosphere sunlit planetary sky dome scattering (zenith + bright horizon + sunset rim)
 * - Dense custom GLSL Airy-disc spectral starfield with log-depth precision
 * - Blazing primary star with soft corona halo
 * - Warm/Cool 3-point space lighting rig with clear low-density atmospheric perspective
 */
export function createSpaceEnvironment(
  scene: THREE.Scene,
  quality: QualityLevel,
  isSoftwareGl: boolean
): SpaceEnvironmentRig {
  const group = new THREE.Group();
  const disposables: Array<{ dispose: () => void }> = [];

  const sunDirection = new THREE.Vector3(0.68, 0.36, 0.64).normalize();

  // 1. Procedural Electric-Blue & Cyan Galactic Nebula + In-Atmosphere Planetary Sky Dome
  const skyGeom = new THREE.SphereGeometry(1800000, 32, 24);
  const skyMat = new THREE.ShaderMaterial({
    name: 'astrion-sky-dome',
    uniforms: {
      uSunDir: { value: sunDirection.clone() },
      uTime: { value: 0 },
      uAtmoColor: { value: new THREE.Color('#4db8ff') },
      uAtmoFactor: { value: 0 },
      uPlanetUp: { value: new THREE.Vector3(0, 1, 0) },
    },
    vertexShader: `
      #include <common>
      #include <logdepthbuf_pars_vertex>
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        #include <logdepthbuf_vertex>
      }
    `,
    fragmentShader: `
      #include <common>
      #include <logdepthbuf_pars_fragment>
      uniform vec3 uSunDir;
      uniform float uTime;
      uniform vec3 uAtmoColor;
      uniform float uAtmoFactor;
      uniform vec3 uPlanetUp;
      varying vec3 vDir;

      // Ultra-lightweight, zero-seam 3D gyroid turbulence (mobile-GPU friendly & organic nebula wisps)
      float gyroid(vec3 p) {
        return dot(sin(p), cos(p.yzx));
      }

      float nebulaFbm(vec3 p) {
        float n = 0.50 * gyroid(p);
        p = p * 2.07 + vec3(1.7, -1.3, 0.9);
        n += 0.26 * gyroid(p);
        p = p * 2.09 + vec3(-1.1, 1.9, -1.4);
        n += 0.13 * gyroid(p);
        return clamp(n * 0.38 + 0.5, 0.0, 1.0);
      }

      void main() {
        vec3 d = normalize(vDir);
        // Deep astronomical obsidian-navy void
        vec3 col = vec3(0.005, 0.011, 0.026);

        // Crisp sweeping diagonal galactic nebula ribbon (deep space contrast behind asteroids & planets)
        float diagCoord = d.x * 0.74 - d.y * 0.62 + d.z * 0.18 + 0.12;
        float diagAbs = abs(diagCoord);
        float galacticRibbon = exp(-diagAbs * diagAbs * 11.5 - diagAbs * 2.4);

        // Multi-scale turbulent cosmic gas clouds & fine filaments (low ALU count, zero register pressure)
        float warp = nebulaFbm(d * 3.1 + vec3(0.0, uTime * 0.0014, 0.0));
        float cloud = nebulaFbm(d * 4.8 + vec3(warp * 1.35, -warp * 0.95, warp * 0.75));
        float filaments = clamp(gyroid(d * 11.5 + vec3(warp * 2.4, -1.7, 2.5)) * 0.34 + 0.5, 0.0, 1.0);
        float darkRift = 1.0 - smoothstep(0.46, 0.76, filaments) * exp(-diagAbs * 14.0) * 0.68;

        // Luminous electric blue, bright cyan, and cosmic violet nebula palette
        vec3 deepSapphire = vec3(0.025, 0.14, 0.44);
        vec3 electricBlue = vec3(0.04, 0.40, 0.96);
        vec3 brightCyan = vec3(0.16, 0.82, 1.0);
        vec3 cosmicViolet = vec3(0.32, 0.10, 0.68);

        float nebCore = smoothstep(0.48, 0.84, cloud) * smoothstep(0.40, 0.80, filaments);
        vec3 neb = deepSapphire * smoothstep(0.30, 0.80, cloud) * 0.95
          + electricBlue * smoothstep(0.46, 0.84, cloud) * 0.82
          + brightCyan * nebCore * 1.18;

        col += neb * galacticRibbon * darkRift;

        // Focused luminous blue-cyan star-forming knots & subtle lower-right violet nebula wisp
        vec3 knotA = normalize(vec3(-0.14, 0.28, -0.95));
        vec3 knotB = normalize(vec3(-0.32, -0.36, -0.87));
        vec3 knotViolet = normalize(vec3(0.24, -0.40, -0.88));
        float kA = exp(-22.0 * (1.0 - clamp(dot(d, knotA), -1.0, 1.0))) * smoothstep(0.36, 0.82, cloud);
        float kB = exp(-16.0 * (1.0 - clamp(dot(d, knotB), -1.0, 1.0))) * smoothstep(0.38, 0.82, filaments);
        float kV = exp(-11.0 * (1.0 - clamp(dot(d, knotViolet), -1.0, 1.0))) * smoothstep(0.38, 0.84, cloud);

        col += vec3(0.06, 0.48, 1.0) * kA * 1.15 + vec3(0.42, 0.92, 1.0) * (kA * kA) * 1.25;
        col += vec3(0.04, 0.38, 0.92) * kB * 0.92 + vec3(0.26, 0.82, 1.0) * (kB * kB) * 0.88;
        col += cosmicViolet * kV * 0.86 + vec3(0.14, 0.34, 0.88) * kV * 0.36;

        // Branchless space-to-planet atmospheric sky transition when descending into a planet
        vec3 up = normalize(uPlanetUp);
        vec3 sunN = normalize(uSunDir);
        float elev = dot(d, up);
        float sunElev = dot(up, sunN);
        float daySide = smoothstep(-0.22, 0.35, sunElev);
        float horizonBand = exp(-abs(elev) * 4.2);
        float zenithGlow = smoothstep(-0.15, 0.85, elev);
        vec3 skyZenith = mix(uAtmoColor * 0.26, uAtmoColor * 0.72 + vec3(0.04, 0.14, 0.28), daySide);
        vec3 skyHorizon = mix(uAtmoColor * 0.55, uAtmoColor * 1.18 + vec3(0.24, 0.28, 0.32), daySide);
        float twilight = (1.0 - smoothstep(-0.10, 0.55, sunElev)) * smoothstep(-0.35, 0.05, sunElev);
        skyHorizon += vec3(0.85, 0.42, 0.16) * twilight * horizonBand * 0.85;
        vec3 atmoSky = mix(skyZenith, skyHorizon, horizonBand) * (0.45 + 0.55 * zenithGlow);
        float atmoBlend = clamp(uAtmoFactor * (0.42 + 0.54 * daySide), 0.0, 0.94);
        col = mix(col, atmoSky, atmoBlend);

        // Blazing solar corona + subtle horizontal anamorphic lens flare streak
        float sunDot = clamp(dot(d, sunN), -1.0, 1.0);
        float sunGap = max(0.0, 1.0 - sunDot);
        col += vec3(1.0, 0.92, 0.78) * exp(-260.0 * sunGap) * 2.1;
        col += vec3(0.95, 0.62, 0.32) * exp(-24.0 * sunGap) * 0.28;

        vec3 sunRight = normalize(cross(vec3(0.0, 1.0, 0.0), sunN));
        vec3 sunUp = cross(sunN, sunRight);
        float flareX = abs(dot(d, sunRight));
        float flareY = abs(dot(d, sunUp));
        float anamorphic = exp(-flareY * 72.0) * exp(-flareX * 5.2) * smoothstep(0.35, 0.95, sunDot);
        col += vec3(0.42, 0.84, 1.0) * anamorphic * 0.52;

        gl_FragColor = vec4(col, 1.0);
        #include <logdepthbuf_fragment>
      }
    `,
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
  });
  const skyDome = new THREE.Mesh(skyGeom, skyMat);
  skyDome.frustumCulled = false;
  skyDome.renderOrder = -10;
  group.add(skyDome);
  disposables.push(skyGeom, skyMat);

  // 2. Custom GLSL Airy-Disc Multi-Spectral Starfield (crisp dense optical stars, log-depth safe)
  const buildStarfield = (count: number) => {
    const rand = createSeededRandom(90901);
    const positions = new Float32Array(count * 3);
    const colors = new Float32Array(count * 3);
    const sizes = new Float32Array(count);
    const phases = new Float32Array(count);
    const spectralPalette = [
      new THREE.Color('#c8ecff'), // O/B electric cyan-white
      new THREE.Color('#ffffff'), // A pure diamond white
      new THREE.Color('#8cd9ff'), // B luminous sky blue
      new THREE.Color('#fff4dd'), // G warm starlight
      new THREE.Color('#b8d6ff'), // A/B blue-white
    ];

    for (let i = 0; i < count; i++) {
      const u = rand();
      const v = rand();
      const theta = u * Math.PI * 2;
      const phi = Math.acos(2 * v - 1);
      const r = 900000 + rand() * 500000;
      positions[i * 3] = r * Math.sin(phi) * Math.cos(theta);
      positions[i * 3 + 1] = r * Math.cos(phi);
      positions[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);

      const c = spectralPalette[Math.floor(rand() * spectralPalette.length)];
      const mag = Math.pow(rand(), 2.5);
      const brightness = 0.45 + mag * 0.55;
      colors[i * 3] = c.r * brightness;
      colors[i * 3 + 1] = c.g * brightness;
      colors[i * 3 + 2] = c.b * brightness;
      sizes[i] = 1.6 + mag * 5.8;
      phases[i] = rand() * Math.PI * 2;
    }

    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geom.setAttribute('aColor', new THREE.BufferAttribute(colors, 3));
    geom.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
    geom.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));

    const mat = new THREE.ShaderMaterial({
      name: 'astrion-starfield',
      uniforms: {
        uTime: { value: 0 },
        uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 2) },
        uVisibility: { value: 1.0 },
      },
      vertexShader: `
        #include <common>
        #include <logdepthbuf_pars_vertex>
        attribute vec3 aColor;
        attribute float aSize;
        attribute float aPhase;
        uniform float uTime;
        uniform float uPixelRatio;
        varying vec3 vColor;
        varying float vTwinkle;
        void main() {
          vColor = aColor;
          vTwinkle = 0.84 + 0.16 * sin(uTime * 2.1 + aPhase);
          vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = clamp(aSize * uPixelRatio, 1.3, 12.0);
          gl_Position = projectionMatrix * mvPos;
          #include <logdepthbuf_vertex>
        }
      `,
      fragmentShader: `
        #include <common>
        #include <logdepthbuf_pars_fragment>
        uniform float uVisibility;
        varying vec3 vColor;
        varying float vTwinkle;
        void main() {
          vec2 ptUv = gl_PointCoord - vec2(0.5);
          float d = length(ptUv);
          if (d > 0.5) discard;
          // Sharp optical Airy core + soft cyan-tinted diffraction halo
          float core = exp(-d * d * 26.0);
          float halo = exp(-d * d * 7.0) * 0.48;
          float intensity = (core + halo) * vTwinkle * uVisibility;
          gl_FragColor = vec4(vColor * (1.05 + core * 0.75), clamp(intensity, 0.0, 1.0));
          #include <logdepthbuf_fragment>
        }
      `,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      fog: false,
    });
    const pts = new THREE.Points(geom, mat);
    pts.frustumCulled = false;
    return { pts, geom, mat };
  };

  let starBundle = buildStarfield(quality === 'HIGH' ? 4400 : quality === 'MEDIUM' ? 2800 : 1400);
  group.add(starBundle.pts);

  // 3. Blazing Primary Sun Disc
  const sunGeom = new THREE.SphereGeometry(17000, 20, 16);
  const sunMat = new THREE.MeshBasicMaterial({
    color: 0xfff5dc,
    fog: false,
    toneMapped: false,
  });
  const sunDisc = new THREE.Mesh(sunGeom, sunMat);
  sunDisc.frustumCulled = false;
  group.add(sunDisc);
  disposables.push(sunGeom, sunMat);

  // 4. Warm Key Sunlight + Cool Cosmic Hemisphere Fill + Subtle Rim Light
  const sunLight = new THREE.DirectionalLight(0xfff1d9, 2.45);
  sunLight.position.copy(sunDirection).multiplyScalar(320);
  if (!isSoftwareGl && quality !== 'LOW') {
    sunLight.castShadow = true;
    sunLight.shadow.mapSize.set(1024, 1024);
    const d = 36;
    sunLight.shadow.camera.left = -d;
    sunLight.shadow.camera.right = d;
    sunLight.shadow.camera.top = d;
    sunLight.shadow.camera.bottom = -d;
    sunLight.shadow.camera.near = 10;
    sunLight.shadow.camera.far = 640;
    sunLight.shadow.bias = -0.0005;
    sunLight.shadow.normalBias = 0.02;
  }
  scene.add(sunLight);
  scene.add(sunLight.target);

  const hemiLight = new THREE.HemisphereLight(0x4a7cb8, 0x0a111f, 0.36);
  scene.add(hemiLight);

  const rimLight = new THREE.DirectionalLight(0x4aa6ff, 0.52);
  rimLight.position.copy(sunDirection).multiplyScalar(-180).add(new THREE.Vector3(0, 80, 0));
  scene.add(rimLight);

  // 5. Volumetric Camera-Local Cloud Traversal Rig (active ONLY when flying inside a cloud layer!)
  const createCloudPuffTexture = (): THREE.CanvasTexture => {
    const size = 128;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.clearRect(0, 0, size, size);
      // Multi-lobed soft volumetric cumulus puff with smooth zero-seam radial falloff
      const lobes = [
        { x: 0.5, y: 0.52, r: 0.44, a: 0.52 },
        { x: 0.36, y: 0.46, r: 0.31, a: 0.42 },
        { x: 0.65, y: 0.48, r: 0.32, a: 0.40 },
        { x: 0.48, y: 0.36, r: 0.28, a: 0.38 },
        { x: 0.54, y: 0.62, r: 0.30, a: 0.34 },
      ];
      for (const l of lobes) {
        const gx = l.x * size;
        const gy = l.y * size;
        const gr = l.r * size;
        const grad = ctx.createRadialGradient(gx, gy, gr * 0.08, gx, gy, gr);
        grad.addColorStop(0, `rgba(255,255,255,${l.a})`);
        grad.addColorStop(0.52, `rgba(244,248,255,${l.a * 0.55})`);
        grad.addColorStop(1, 'rgba(240,246,255,0)');
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, size, size);
      }
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.needsUpdate = true;
    return tex;
  };

  const cloudPuffCount = 44;
  const cloudPuffTex = createCloudPuffTexture();
  const cloudPuffGeom = new THREE.PlaneGeometry(1, 1);
  const cloudPuffMat = new THREE.MeshBasicMaterial({
    map: cloudPuffTex,
    color: new THREE.Color('#f2f7ff'),
    transparent: true,
    opacity: 0,
    depthWrite: false,
    fog: false,
    side: THREE.DoubleSide,
  });
  const cloudPuffMesh = new THREE.InstancedMesh(cloudPuffGeom, cloudPuffMat, cloudPuffCount);
  cloudPuffMesh.frustumCulled = false;
  cloudPuffMesh.visible = false;
  cloudPuffMesh.renderOrder = 8;
  group.add(cloudPuffMesh);
  disposables.push(cloudPuffTex, cloudPuffGeom, cloudPuffMat);

  const puffRand = createSeededRandom(55129);
  const puffSeeds = Array.from({ length: cloudPuffCount }, () => ({
    ox: (puffRand() - 0.5) * 260,
    oy: (puffRand() - 0.5) * 140,
    oz: (puffRand() - 0.5) * 260,
    scale: 42 + puffRand() * 68,
    spin: puffRand() * Math.PI * 2,
    spinSpeed: (puffRand() - 0.5) * 0.14,
  }));

  // Zero-GC scratch buffers for per-frame volumetric cloud & lighting updates
  const _puffMatrix = new THREE.Matrix4();
  const _puffPos = new THREE.Vector3();
  const _puffScale = new THREE.Vector3();
  const _puffQuat = new THREE.Quaternion();
  const _puffSpinQ = new THREE.Quaternion();
  const _zAxis = new THREE.Vector3(0, 0, 1);
  const _cloudTintCol = new THREE.Color('#eef5ff');

  // Ultra-clear horizon-matched exponential fog (preserves crisp distant mountains & oceans inside atmosphere)
  const baseFogColor = new THREE.Color('#040812');
  const fog = new THREE.FogExp2(baseFogColor, 0.000006);
  scene.fog = fog;
  scene.background = baseFogColor.clone();
  scene.add(group);

  const wrapCoord = (val: number, span: number): number => {
    const half = span * 0.5;
    let r = ((val + half) % span + span) % span;
    return r - half;
  };

  const update = (
    cameraPos: THREE.Vector3,
    time: number,
    atmoColor: THREE.Color | null,
    atmoFactor: number,
    planetUp?: THREE.Vector3 | null,
    cloudTraversal?: CloudTraversalParams | null
  ) => {
    skyDome.position.copy(cameraPos);
    starBundle.pts.position.copy(cameraPos);
    sunDisc.position.copy(cameraPos).addScaledVector(sunDirection, 1400000);
    skyMat.uniforms.uTime.value = time;
    starBundle.mat.uniforms.uTime.value = time;

    // Keep shadow frustum anchored around active flight zone
    sunLight.position.copy(cameraPos).addScaledVector(sunDirection, 180);
    sunLight.target.position.copy(cameraPos);
    sunLight.target.updateMatrixWorld();

    const cloudImmersion = THREE.MathUtils.clamp(cloudTraversal?.cloudImmersion ?? 0, 0, 1);
    const visibilityMeters = cloudTraversal?.visibilityMeters ?? 999999;

    // Space-to-atmosphere visual transition: luminous planetary sky dome + clear low-haze perspective
    let dayFade = 0.85;
    if (atmoColor && atmoFactor > 0.01) {
      const easedAtmo = atmoFactor * atmoFactor * (3 - 2 * atmoFactor);
      skyMat.uniforms.uAtmoColor.value.copy(atmoColor);
      skyMat.uniforms.uAtmoFactor.value = easedAtmo;
      if (planetUp) {
        skyMat.uniforms.uPlanetUp.value.copy(planetUp);
      } else {
        skyMat.uniforms.uPlanetUp.value.set(0, 1, 0);
      }
      const sunElev = skyMat.uniforms.uPlanetUp.value.dot(sunDirection);
      dayFade = THREE.MathUtils.clamp((sunElev + 0.15) * 1.4, 0, 1);
      starBundle.mat.uniforms.uVisibility.value = Math.max(
        0.04,
        (1.0 - easedAtmo * dayFade * 0.78) * (1.0 - cloudImmersion * 0.88)
      );

      fog.color.copy(baseFogColor).lerp(atmoColor, easedAtmo * 0.56);
      if (cloudImmersion > 0.02) {
        _cloudTintCol.set(cloudTraversal?.cloudColorHex ?? '#eef5ff');
        _cloudTintCol.multiplyScalar(0.28 + 0.72 * dayFade);
        fog.color.lerp(_cloudTintCol, cloudImmersion * 0.72);
      }

      // Keep clear-air fog super light so mountains/oceans stay crisp, while scaling up smoothly inside clouds/storms
      const baseAtmoFog = 0.000006 + easedAtmo * 0.00013;
      const cloudVisFog =
        cloudImmersion > 0.015
          ? Math.min(0.0046, (1.85 / Math.max(240, visibilityMeters)) * (0.28 + cloudImmersion * 0.72))
          : visibilityMeters < 9000
          ? Math.min(0.0009, 0.75 / Math.max(1200, visibilityMeters))
          : 0;
      fog.density = Math.max(baseAtmoFog, cloudVisFog);

      hemiLight.color.set('#4a7cb8').lerp(atmoColor, easedAtmo * 0.78);
      if (cloudImmersion > 0.02) {
        hemiLight.color.lerp(_cloudTintCol, cloudImmersion * 0.45);
      }
      hemiLight.intensity = 0.38 + easedAtmo * 0.92 + cloudImmersion * 0.28;
      sunLight.intensity = 2.45 * (1.0 - cloudImmersion * 0.34);
      rimLight.color.set('#4aa6ff').lerp(atmoColor, easedAtmo * 0.45);
    } else {
      skyMat.uniforms.uAtmoFactor.value = 0;
      starBundle.mat.uniforms.uVisibility.value = 1.0;
      fog.color.copy(baseFogColor);
      fog.density = 0.000006;
      hemiLight.color.set('#4a7cb8');
      hemiLight.intensity = 0.36;
      sunLight.intensity = 2.45;
      rimLight.color.set('#4aa6ff');
    }

    // Update volumetric camera-local cloud puffs when traversing a cloud deck
    if (cloudImmersion > 0.02) {
      cloudPuffMesh.visible = true;
      _cloudTintCol.set(cloudTraversal?.cloudColorHex ?? '#f0f6ff');
      _cloudTintCol.multiplyScalar(0.32 + 0.68 * dayFade);
      cloudPuffMat.color.copy(_cloudTintCol);
      cloudPuffMat.opacity = Math.min(0.56, cloudImmersion * 0.48);

      const wx = (cloudTraversal?.windVelocity?.x ?? 12) * time * 0.35;
      const wy = (cloudTraversal?.windVelocity?.y ?? 0) * time * 0.35;
      const wz = (cloudTraversal?.windVelocity?.z ?? 8) * time * 0.35;
      const camQ = cloudTraversal?.cameraQuaternion;

      for (let i = 0; i < cloudPuffCount; i++) {
        const s = puffSeeds[i];
        const rx = wrapCoord(s.ox + wx - cameraPos.x, 260);
        const ry = wrapCoord(s.oy + wy - cameraPos.y, 140);
        const rz = wrapCoord(s.oz + wz - cameraPos.z, 260);
        const distSq = rx * rx + ry * ry + rz * rz;
        const dist = Math.sqrt(distSq);

        // Smooth scale fade near camera (<18m) and near wrap boundary (>108m) so puffs never pop
        const nearFade = THREE.MathUtils.clamp((dist - 12) / 22, 0, 1);
        const farFade = THREE.MathUtils.clamp((132 - dist) / 28, 0, 1);
        const effScale = s.scale * (0.7 + cloudImmersion * 0.55) * nearFade * farFade;

        _puffPos.set(cameraPos.x + rx, cameraPos.y + ry, cameraPos.z + rz);
        if (camQ) {
          _puffQuat.copy(camQ);
        } else {
          _puffQuat.identity();
        }
        _puffSpinQ.setFromAxisAngle(_zAxis, s.spin + time * s.spinSpeed);
        _puffQuat.multiply(_puffSpinQ);
        _puffScale.set(effScale, effScale * 0.78, 1);
        _puffMatrix.compose(_puffPos, _puffQuat, _puffScale);
        cloudPuffMesh.setMatrixAt(i, _puffMatrix);
      }
      cloudPuffMesh.instanceMatrix.needsUpdate = true;
    } else if (cloudPuffMesh.visible) {
      cloudPuffMesh.visible = false;
    }
  };

  const setQuality = (next: QualityLevel) => {
    group.remove(starBundle.pts);
    starBundle.geom.dispose();
    starBundle.mat.dispose();
    starBundle = buildStarfield(next === 'HIGH' ? 4400 : next === 'MEDIUM' ? 2800 : 1400);
    group.add(starBundle.pts);
    sunLight.castShadow = !isSoftwareGl && next !== 'LOW';
  };

  const dispose = () => {
    for (const d of disposables) d.dispose();
    starBundle.geom.dispose();
    starBundle.mat.dispose();
  };

  return {
    group,
    sunDirection,
    sunLight,
    hemiLight,
    rimLight,
    update,
    setQuality,
    dispose,
  };
}
