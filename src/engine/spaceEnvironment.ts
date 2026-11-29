import * as THREE from 'three';
import { createSeededRandom } from '../../shared/math/noise';
import type { QualityLevel } from '../../shared/types/game';

export interface SpaceEnvironmentRig {
  group: THREE.Group;
  sunDirection: THREE.Vector3;
  sunLight: THREE.DirectionalLight;
  hemiLight: THREE.HemisphereLight;
  rimLight: THREE.DirectionalLight;
  update: (cameraPos: THREE.Vector3, time: number, atmoColor: THREE.Color | null, atmoFactor: number) => void;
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
          float bounce = smoothstep(0.18, -0.85, d.y);
          col += vec3(0.12, 0.34, 0.62) * bounce * 0.95;
          // Crisp solar key highlight for metallic specular glints on wings & canopy
          float sunDot = max(0.0, dot(d, uSunDir));
          col += vec3(5.2, 4.6, 3.8) * pow(sunDot, 26.0);
          col += vec3(0.75, 0.68, 0.58) * pow(sunDot, 4.0) * 0.62;
          // Electric cyan-blue starlight rim fill so shadowed hull panels stay sleek & luminous
          float rimDot = max(0.0, dot(d, normalize(vec3(-uSunDir.x, 0.4, -uSunDir.z))));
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
 * - Dense custom GLSL Airy-disc spectral starfield (crisp round optical stars + twinkling star clusters)
 * - Blazing primary star with soft corona halo
 * - Warm/Cool 3-point space lighting rig with smooth atmospheric fog transitions
 */
export function createSpaceEnvironment(
  scene: THREE.Scene,
  quality: QualityLevel,
  isSoftwareGl: boolean
): SpaceEnvironmentRig {
  const group = new THREE.Group();
  const disposables: Array<{ dispose: () => void }> = [];

  const sunDirection = new THREE.Vector3(0.68, 0.36, 0.64).normalize();

  // 1. Procedural Electric-Blue & Cyan Galactic Nebula + Solar Corona Sky Dome
  const skyGeom = new THREE.SphereGeometry(14000, 32, 24);
  const skyMat = new THREE.ShaderMaterial({
    uniforms: {
      uSunDir: { value: sunDirection.clone() },
      uTime: { value: 0 },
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
      uniform float uTime;
      varying vec3 vDir;

      float hash(vec3 p) {
        p = fract(p * 0.3183099 + 0.1);
        p *= 17.0;
        return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
      }

      float noise(vec3 x) {
        vec3 i = floor(x);
        vec3 f = fract(x);
        f = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(mix(hash(i + vec3(0,0,0)), hash(i + vec3(1,0,0)), f.x),
              mix(hash(i + vec3(0,1,0)), hash(i + vec3(1,1,0)), f.x), f.y),
          mix(mix(hash(i + vec3(0,0,1)), hash(i + vec3(1,0,1)), f.x),
              mix(hash(i + vec3(0,1,1)), hash(i + vec3(1,1,1)), f.x), f.y),
          f.z
        );
      }

      float fbm(vec3 p) {
        float v = 0.0;
        float a = 0.52;
        for (int i = 0; i < 4; i++) {
          v += a * noise(p);
          p = p * 2.15 + vec3(2.1, -1.3, 0.8);
          a *= 0.5;
        }
        return v;
      }

      void main() {
        vec3 d = normalize(vDir);
        // Deep astronomical obsidian-navy void
        vec3 col = vec3(0.005, 0.011, 0.026);

        // Crisp sweeping diagonal galactic nebula ribbon (deep space contrast behind asteroids & planets)
        float diagCoord = d.x * 0.74 - d.y * 0.62 + d.z * 0.18 + 0.12;
        float galacticRibbon = exp(-pow(abs(diagCoord), 1.65) * 8.2);

        // Multi-scale turbulent cosmic gas clouds & fine filaments
        float warp = fbm(d * 3.4 + vec3(0.0, uTime * 0.0014, 0.0));
        float cloud = fbm(d * 5.2 + vec3(warp * 1.15, -warp * 0.85, warp * 0.65));
        float filaments = fbm(d * 13.5 + vec3(4.2, -1.7, 2.5));
        float darkRift = 1.0 - smoothstep(0.46, 0.72, filaments) * exp(-abs(diagCoord) * 14.0) * 0.72;

        // Luminous electric blue, bright cyan, and cosmic violet nebula palette
        vec3 deepSapphire = vec3(0.025, 0.14, 0.44);
        vec3 electricBlue = vec3(0.04, 0.40, 0.96);
        vec3 brightCyan = vec3(0.16, 0.82, 1.0);
        vec3 cosmicViolet = vec3(0.32, 0.10, 0.68);

        float nebCore = smoothstep(0.50, 0.86, cloud) * smoothstep(0.42, 0.82, filaments);
        vec3 neb = deepSapphire * smoothstep(0.34, 0.82, cloud) * 0.92
          + electricBlue * smoothstep(0.48, 0.85, cloud) * 0.78
          + brightCyan * nebCore * 1.12;

        col += neb * galacticRibbon * darkRift;

        // Focused luminous blue-cyan star-forming knots & subtle lower-right violet nebula wisp
        vec3 knotA = normalize(vec3(-0.14, 0.28, -0.95));
        vec3 knotB = normalize(vec3(-0.32, -0.36, -0.87));
        vec3 knotViolet = normalize(vec3(0.24, -0.40, -0.88));
        float kA = pow(max(0.0, dot(d, knotA)), 24.0) * smoothstep(0.38, 0.82, cloud);
        float kB = pow(max(0.0, dot(d, knotB)), 18.0) * smoothstep(0.40, 0.82, filaments);
        float kV = pow(max(0.0, dot(d, knotViolet)), 12.0) * smoothstep(0.40, 0.84, cloud);

        col += vec3(0.06, 0.48, 1.0) * kA * 1.15 + vec3(0.42, 0.92, 1.0) * pow(kA, 2.0) * 1.25;
        col += vec3(0.04, 0.38, 0.92) * kB * 0.92 + vec3(0.26, 0.82, 1.0) * pow(kB, 2.0) * 0.88;
        col += cosmicViolet * kV * 0.86 + vec3(0.14, 0.34, 0.88) * kV * 0.36;

        // Blazing solar corona + subtle horizontal anamorphic lens flare streak
        float sunDot = max(0.0, dot(d, uSunDir));
        col += vec3(1.0, 0.92, 0.78) * pow(sunDot, 280.0) * 2.1;
        col += vec3(0.95, 0.62, 0.32) * pow(sunDot, 24.0) * 0.28;

        vec3 sunRight = normalize(cross(vec3(0.0, 1.0, 0.0), uSunDir));
        vec3 sunUp = cross(uSunDir, sunRight);
        float flareX = abs(dot(d, sunRight));
        float flareY = abs(dot(d, sunUp));
        float anamorphic = exp(-flareY * 72.0) * exp(-flareX * 5.2) * smoothstep(0.35, 0.95, sunDot);
        col += vec3(0.42, 0.84, 1.0) * anamorphic * 0.52;

        gl_FragColor = vec4(col, 1.0);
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

  // 2. Custom GLSL Airy-Disc Multi-Spectral Starfield (crisp dense optical stars, zero square pixels!)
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
      const r = 7400 + rand() * 4400;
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
      uniforms: {
        uTime: { value: 0 },
        uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 2) },
      },
      vertexShader: `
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
        }
      `,
      fragmentShader: `
        varying vec3 vColor;
        varying float vTwinkle;
        void main() {
          vec2 uv = gl_PointCoord - vec2(0.5);
          float d = length(uv);
          if (d > 0.5) discard;
          // Sharp optical Airy core + soft cyan-tinted diffraction halo
          float core = exp(-d * d * 26.0);
          float halo = exp(-d * d * 7.0) * 0.48;
          float intensity = (core + halo) * vTwinkle;
          gl_FragColor = vec4(vColor * (1.05 + core * 0.75), clamp(intensity, 0.0, 1.0));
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
  const sunGeom = new THREE.SphereGeometry(340, 20, 16);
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

  // Horizon-matched exponential fog (intensifies smoothly inside planetary atmospheres)
  const baseFogColor = new THREE.Color('#040812');
  const fog = new THREE.FogExp2(baseFogColor, 0.000042);
  scene.fog = fog;
  scene.background = baseFogColor.clone();
  scene.add(group);

  const update = (
    cameraPos: THREE.Vector3,
    time: number,
    atmoColor: THREE.Color | null,
    atmoFactor: number
  ) => {
    skyDome.position.copy(cameraPos);
    starBundle.pts.position.copy(cameraPos);
    sunDisc.position.copy(cameraPos).addScaledVector(sunDirection, 10500);
    skyMat.uniforms.uTime.value = time;
    starBundle.mat.uniforms.uTime.value = time;

    // Keep shadow frustum anchored around active flight zone
    sunLight.position.copy(cameraPos).addScaledVector(sunDirection, 180);
    sunLight.target.position.copy(cameraPos);
    sunLight.target.updateMatrixWorld();

    // Space-to-atmosphere visual transition: subtly tint fog & ambient light
    if (atmoColor && atmoFactor > 0.02) {
      fog.color.copy(baseFogColor).lerp(atmoColor, atmoFactor * 0.45);
      fog.density = 0.000042 + atmoFactor * 0.00042;
      hemiLight.color.set('#4a7cb8').lerp(atmoColor, atmoFactor * 0.55);
      hemiLight.intensity = 0.36 + atmoFactor * 0.48;
    } else {
      fog.color.copy(baseFogColor);
      fog.density = 0.000042;
      hemiLight.color.set('#4a7cb8');
      hemiLight.intensity = 0.36;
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
