import * as THREE from 'three';

/**
 * Physically inspired Rayleigh/Mie planetary atmosphere outer shell (BackSide).
 * Works seamlessly BOTH from deep space (crisp orbital horizon glow + sunset terminator)
 * AND from inside the atmosphere (transitions smoothly into a sunlit planetary sky dome overhead!),
 * with full Three.js logarithmic depth buffer support so distant planets never flicker.
 */
export function createAtmosphereMaterial(
  colorHex: string,
  density: number,
  sunDirection: THREE.Vector3,
  planetCenter: THREE.Vector3,
  planetRadius: number,
  atmosphereRadius: number
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    name: 'astrion-atmosphere',
    uniforms: {
      uColor: { value: new THREE.Color(colorHex) },
      uSunDir: { value: sunDirection.clone().normalize() },
      uDensity: { value: density },
      uPlanetCenter: { value: planetCenter.clone() },
      uPlanetRadius: { value: planetRadius },
      uAtmoRadius: { value: atmosphereRadius },
    },
    vertexShader: `
      #include <common>
      #include <logdepthbuf_pars_vertex>
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;
      void main() {
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        vWorldPos = worldPos.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * worldPos;
        #include <logdepthbuf_vertex>
      }
    `,
    fragmentShader: `
      #include <common>
      #include <logdepthbuf_pars_fragment>
      uniform vec3 uColor;
      uniform vec3 uSunDir;
      uniform float uDensity;
      uniform vec3 uPlanetCenter;
      uniform float uPlanetRadius;
      uniform float uAtmoRadius;
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;

      void main() {
        vec3 viewDir = normalize(cameraPosition - vWorldPos);
        float camDist = length(cameraPosition - uPlanetCenter);
        float insideBlend = 1.0 - smoothstep(uAtmoRadius * 0.88, uAtmoRadius * 1.08, camDist);

        // Orbital limb scatter (viewed from space)
        float ndotv = clamp(dot(-vWorldNormal, viewDir), 0.0, 1.0);
        float horizonGlow = pow(max(ndotv, 0.0001), 2.75) * (1.32 - ndotv * 0.44);
        float sunDot = dot(vWorldNormal, uSunDir);
        float sunLit = smoothstep(-0.22, 0.52, sunDot);
        float tw = (sunDot + 0.02) * 4.5;
        float twilight = exp(-(tw * tw)) * 0.48;
        vec3 scatterCol = mix(uColor, vec3(0.98, 0.46, 0.20), twilight);
        float spaceAlpha = horizonGlow * (0.04 + 0.96 * sunLit) * uDensity * 0.96;

        vec3 finalCol = scatterCol * (1.16 + horizonGlow * 0.55);
        float finalAlpha = clamp(spaceAlpha, 0.0, 0.86);

        // Inside-atmosphere sky dome scatter (evaluated only when near or inside the planet's atmosphere!)
        if (insideBlend > 0.001) {
          vec3 camUp = normalize(cameraPosition - uPlanetCenter);
          vec3 rayDir = normalize(vWorldPos - cameraPosition);
          float elev = clamp(dot(rayDir, camUp), -0.15, 1.0);
          float skyHorizon = pow(max(1.0 - clamp(elev, 0.0, 1.0), 0.0001), 2.4);
          float localSun = smoothstep(-0.25, 0.35, dot(camUp, uSunDir));
          float sunHalo = pow(max(0.0001, dot(rayDir, uSunDir)), 18.0) * 0.38;
          vec3 zenithCol = uColor * vec3(0.22, 0.45, 0.82);
          vec3 horizonCol = mix(uColor * 0.78, vec3(0.68, 0.84, 0.96), 0.28);
          vec3 insideCol = mix(zenithCol, horizonCol, skyHorizon) * (0.16 + 0.72 * localSun) + vec3(1.0, 0.86, 0.64) * sunHalo * localSun;
          float insideAlpha = clamp((0.20 + skyHorizon * 0.34) * uDensity * (0.35 + 0.65 * localSun), 0.0, 0.52);
          finalCol = mix(finalCol, insideCol, insideBlend);
          finalAlpha = mix(finalAlpha, insideAlpha, insideBlend);
        }

        if (finalAlpha < 0.008) discard;
        gl_FragColor = vec4(finalCol, finalAlpha);
        #include <logdepthbuf_fragment>
      }
    `,
    side: THREE.BackSide,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
}

/**
 * Inner aerial-perspective Fresnel atmosphere veil (FrontSide) wrapping the sunlit crescent.
 * Smoothly fades out as the player enters the atmosphere so terrain and ocean stay crystal-clear.
 */
export function createInnerHazeMaterial(
  colorHex: string,
  density: number,
  sunDirection: THREE.Vector3,
  planetCenter: THREE.Vector3,
  atmosphereRadius: number
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    name: 'astrion-inner-haze',
    uniforms: {
      uColor: { value: new THREE.Color(colorHex) },
      uSunDir: { value: sunDirection.clone().normalize() },
      uDensity: { value: density },
      uPlanetCenter: { value: planetCenter.clone() },
      uAtmoRadius: { value: atmosphereRadius },
    },
    vertexShader: `
      #include <common>
      #include <logdepthbuf_pars_vertex>
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;
      void main() {
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        vWorldPos = worldPos.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * worldPos;
        #include <logdepthbuf_vertex>
      }
    `,
    fragmentShader: `
      #include <common>
      #include <logdepthbuf_pars_fragment>
      uniform vec3 uColor;
      uniform vec3 uSunDir;
      uniform float uDensity;
      uniform vec3 uPlanetCenter;
      uniform float uAtmoRadius;
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;

      void main() {
        float camDist = length(cameraPosition - uPlanetCenter);
        float outsideFade = smoothstep(uAtmoRadius * 0.92, uAtmoRadius * 1.12, camDist);
        if (outsideFade < 0.01) discard;

        vec3 viewDir = normalize(cameraPosition - vWorldPos);
        float fresnel = pow(max(1.0 - clamp(dot(vWorldNormal, viewDir), 0.0, 1.0), 0.0001), 3.3);
        float sunDot = dot(vWorldNormal, uSunDir);
        float sunLit = smoothstep(-0.14, 0.45, sunDot);
        float tw = (sunDot + 0.03) * 5.2;
        float twilight = exp(-(tw * tw)) * 0.48;
        vec3 col = mix(uColor, vec3(1.0, 0.48, 0.20), twilight);
        float alpha = fresnel * sunLit * uDensity * 0.46 * outsideFade;
        if (alpha < 0.008) discard;
        gl_FragColor = vec4(col * 1.12, alpha);
        #include <logdepthbuf_fragment>
      }
    `,
    side: THREE.FrontSide,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
}

/**
 * Photorealistic animated planetary ocean shader with logarithmic depth support:
 * - Multi-octave Gerstner-inspired ocean swells + fine capillary wave ripples (visible from orbit AND low flight!)
 * - Turquoise sunlit coastal water transitioning to deep abyssal sapphire
 * - Schlick Fresnel atmospheric sky reflection & crisp GGX solar glitter path
 * - Subtle animated whitecap foam sparkle on wave crests
 */
export function createOceanMaterial(
  oceanColorHex: string,
  atmosphereColorHex: string,
  sunDirection: THREE.Vector3
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    name: 'astrion-ocean',
    uniforms: {
      uTime: { value: 0 },
      uDeepColor: { value: new THREE.Color(oceanColorHex) },
      uAtmoColor: { value: new THREE.Color(atmosphereColorHex) },
      uSunDir: { value: sunDirection.clone().normalize() },
    },
    vertexShader: `
      #include <common>
      #include <logdepthbuf_pars_vertex>
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      varying vec3 vLocalDir;
      void main() {
        vLocalDir = normalize(position);
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
        #include <logdepthbuf_vertex>
      }
    `,
    fragmentShader: `
      #include <common>
      #include <logdepthbuf_pars_fragment>
      uniform float uTime;
      uniform vec3 uDeepColor;
      uniform vec3 uAtmoColor;
      uniform vec3 uSunDir;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      varying vec3 vLocalDir;

      float waveHash(vec3 p) {
        p = fract(p * 0.3183099 + 0.1);
        p *= 17.0;
        return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
      }

      float waveNoise(vec3 x) {
        vec3 i = floor(x);
        vec3 f = fract(x);
        f = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(mix(waveHash(i), waveHash(i + vec3(1.0, 0.0, 0.0)), f.x),
              mix(waveHash(i + vec3(0.0, 1.0, 0.0)), waveHash(i + vec3(1.0, 1.0, 0.0)), f.x), f.y),
          mix(mix(waveHash(i + vec3(0.0, 0.0, 1.0)), waveHash(i + vec3(1.0, 0.0, 1.0)), f.x),
              mix(waveHash(i + vec3(0.0, 1.0, 1.0)), waveHash(i + vec3(1.0, 1.0, 1.0)), f.x), f.y),
          f.z
        );
      }

      void main() {
        vec3 N = normalize(vWorldNormal);
        vec3 V = normalize(cameraPosition - vWorldPos);
        vec3 L = normalize(uSunDir);
        float camDist = length(cameraPosition - vWorldPos);
        float closeDetail = 1.0 - smoothstep(450.0, 3200.0, camDist);

        // Multi-scale animated ocean swells (orbital scale + close-up low-altitude wave crests)
        vec3 pMacro = vLocalDir * 68.0 + vec3(uTime * 0.18, 0.0, -uTime * 0.14);
        vec3 pMid = vLocalDir * 190.0 + vec3(-uTime * 0.32, uTime * 0.14, uTime * 0.28);

        float w1 = waveNoise(pMacro) - 0.5;
        float w2 = waveNoise(pMid) - 0.5;
        float w3 = waveNoise(pMacro + vec3(0.42, 0.16, -0.31)) - 0.5;
        float wFine = 0.0;
        if (closeDetail > 0.005) {
          vec3 pFine = vLocalDir * 640.0 + vec3(uTime * 0.72, -uTime * 0.45, -uTime * 0.62);
          wFine = (waveNoise(pFine) - 0.5) * closeDetail;
        }

        vec3 upRef = abs(N.y) < 0.99 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
        vec3 T = normalize(cross(upRef, N));
        vec3 B = cross(N, T);
        vec3 waveN = normalize(
          N +
          T * (w1 * 0.085 + w2 * 0.055 + wFine * 0.085) +
          B * (w3 * 0.085 - w2 * 0.048 - wFine * 0.075)
        );

        float ndotl = dot(N, L);
        float waveNdotL = max(0.0, dot(waveN, L));
        float dayMask = smoothstep(-0.14, 0.24, ndotl);

        // Deep pelagic navy -> luminous turquoise subsurface scatter on wave crests
        vec3 turquoise = vec3(0.04, 0.42, 0.64);
        vec3 shallowTint = mix(uDeepColor * vec3(1.3, 1.9, 2.4), turquoise, 0.45);
        float swellCrest = smoothstep(0.08, 0.42, w1 + w2 * 0.65);
        vec3 baseWater = mix(uDeepColor * 0.68, shallowTint, clamp(waveNdotL * 0.75 + swellCrest * 0.35, 0.0, 1.0));

        // Schlick Fresnel reflection of sky & space
        float ndotv = clamp(dot(waveN, V), 0.0, 1.0);
        float fresnel = 0.04 + 0.96 * pow(max(1.0 - ndotv, 0.0001), 3.8);

        // Crisp sparkling solar glitter path across rolling ocean swells
        vec3 H = normalize(L + V);
        float ndoth = max(0.0001, dot(waveN, H));
        float sunGlint = pow(ndoth, 220.0) * 2.4 + pow(ndoth, 34.0) * 0.28;
        vec3 sunSpec = vec3(1.0, 0.96, 0.88) * sunGlint * dayMask;

        // Subtle wind-driven whitecap foam streaks visible during low-altitude ocean skimming
        float whitecap = smoothstep(0.32, 0.48, w1 + w2 * 0.7 + wFine * 0.5) * closeDetail * dayMask * 0.36;

        vec3 skyReflect = uAtmoColor * (0.36 + 0.68 * dayMask);
        vec3 col = mix(baseWater * (0.14 + 0.86 * waveNdotL), skyReflect, fresnel * 0.74);
        col = mix(col, vec3(0.88, 0.95, 1.0), whitecap);
        col += sunSpec;

        // Warm sunset reflection across grazing terminator waves
        float su = (ndotl + 0.01) * 5.8;
        float sunset = exp(-(su * su)) * 0.28;
        col += vec3(0.98, 0.45, 0.20) * sunset * fresnel;

        gl_FragColor = vec4(col, 0.98);
        #include <logdepthbuf_fragment>
      }
    `,
    transparent: false,
    depthWrite: true,
    polygonOffset: true,
    polygonOffsetFactor: 1,
    polygonOffsetUnits: 1,
  });
}

export interface CloudLayerMaterialOptions {
  shadowColorHex?: string;
  coverage?: number;
  scale?: number;
  windSpeed?: number;
  windDirRad?: number;
  patternType?: 'cumulus' | 'cirrus' | 'stratus' | 'storm-bands' | 'dust-veil' | 'ash-plume';
  turbulence?: number;
}

function cloudPatternToMode(
  pattern?: CloudLayerMaterialOptions['patternType']
): number {
  switch (pattern) {
    case 'cirrus':
      return 1;
    case 'stratus':
      return 2;
    case 'storm-bands':
      return 3;
    case 'dust-veil':
      return 4;
    case 'ash-plume':
      return 5;
    case 'cumulus':
    default:
      return 0;
  }
}

/**
 * Multi-layer animated procedural volumetric-feel cloud deck shader (DoubleSide + logarithmic depth).
 * Renders planet-specific cumulus, high wispy cirrus, stratus sheets, sheared gas-giant storm bands,
 * sweeping desert dust veils, or dark volcanic ash plumes with self-shadowing and wind advection.
 * Visible from orbit above AND from beneath the cloud ceiling inside a planet's atmosphere,
 * smoothly fading around the camera as the ship pierces through each cloud layer!
 */
export function createCloudLayerMaterial(
  opacity: number,
  tintHex: string,
  sunDirection: THREE.Vector3,
  options?: CloudLayerMaterialOptions
): THREE.ShaderMaterial {
  const shadowHex = options?.shadowColorHex ?? '#6b7e96';
  const coverage = options?.coverage ?? 0.55;
  const scale = options?.scale ?? 5.2;
  const windSpeed = options?.windSpeed ?? 18;
  const windDirRad = options?.windDirRad ?? 0.35;
  const turbulence = options?.turbulence ?? 0.35;
  const patternMode = cloudPatternToMode(options?.patternType);

  return new THREE.ShaderMaterial({
    name: `astrion-clouds-${patternMode}`,
    uniforms: {
      uTime: { value: 0 },
      uOpacity: { value: opacity },
      uColor: { value: new THREE.Color(tintHex) },
      uShadowColor: { value: new THREE.Color(shadowHex) },
      uSunDir: { value: sunDirection.clone().normalize() },
      uCoverage: { value: coverage },
      uScale: { value: scale },
      uWindVec: {
        value: new THREE.Vector2(
          Math.cos(windDirRad) * Math.min(0.06, 0.004 + windSpeed * 0.00045),
          Math.sin(windDirRad) * Math.min(0.06, 0.004 + windSpeed * 0.00045)
        ),
      },
      uTurbulence: { value: turbulence },
      uPatternMode: { value: patternMode },
    },
    vertexShader: `
      #include <common>
      #include <logdepthbuf_pars_vertex>
      varying vec3 vLocalPos;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      void main() {
        vLocalPos = normalize(position);
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
        #include <logdepthbuf_vertex>
      }
    `,
    fragmentShader: `
      #include <common>
      #include <logdepthbuf_pars_fragment>
      uniform float uTime;
      uniform float uOpacity;
      uniform vec3 uColor;
      uniform vec3 uShadowColor;
      uniform vec3 uSunDir;
      uniform float uCoverage;
      uniform float uScale;
      uniform vec2 uWindVec;
      uniform float uTurbulence;
      uniform float uPatternMode;
      varying vec3 vLocalPos;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;

      float cloudGyroid(vec3 p) {
        return dot(sin(p), cos(p.yzx));
      }

      float cloudFbm(vec3 p) {
        float v = 0.52 * cloudGyroid(p);
        p = p * 2.12 + vec3(1.7, -0.9, 1.3);
        v += 0.26 * cloudGyroid(p);
        p = p * 2.08 + vec3(-1.2, 1.4, -0.8);
        v += 0.13 * cloudGyroid(p);
        return clamp(v * 0.38 + 0.5, 0.0, 1.0);
      }

      void main() {
        // Smooth fade right around the camera when piercing the cloud deck
        float camDist = length(cameraPosition - vWorldPos);
        float nearFade = smoothstep(16.0, 110.0, camDist);
        if (nearFade < 0.01) discard;

        vec3 drift = vec3(uTime * uWindVec.x, uTime * 0.0025 * uTurbulence, uTime * uWindVec.y);
        vec3 baseP = vLocalPos;

        // Shape domain per planetary cloud morphology
        if (uPatternMode > 0.5 && uPatternMode < 1.5) {
          // Cirrus: fine stretched high-altitude filaments
          baseP = vec3(vLocalPos.x * 0.72, vLocalPos.y * 2.15, vLocalPos.z * 0.72);
        } else if (uPatternMode > 1.5 && uPatternMode < 2.5) {
          // Stratus: wide horizontal blanket sheets
          baseP = vec3(vLocalPos.x * 0.85, vLocalPos.y * 1.45, vLocalPos.z * 0.85);
        } else if (uPatternMode > 2.5 && uPatternMode < 3.5) {
          // Storm bands: latitudinally sheared jetstream belts
          float shear = sin(vLocalPos.y * 14.0) * 0.26;
          baseP = vec3(vLocalPos.x * 0.55 + shear, vLocalPos.y * 2.65, vLocalPos.z * 0.55 - shear);
        } else if (uPatternMode > 3.5 && uPatternMode < 4.5) {
          // Dust veil: sweeping broad planetary haze fronts
          baseP = vec3(vLocalPos.x * 0.78, vLocalPos.y * 1.12, vLocalPos.z * 0.78);
        } else if (uPatternMode > 4.5) {
          // Ash plume: turbulent convective volcanic billowing
          baseP = vLocalPos * 1.18;
        }

        float warpStrength = 0.72 + uTurbulence * 0.95;
        float warp = cloudFbm(baseP * (uScale * 0.54) + drift);
        vec3 samplePos = baseP * uScale + vec3(warp * warpStrength, warp * 0.36, -warp * warpStrength * 0.78) + drift * 1.35;
        float n = cloudFbm(samplePos);

        // Second higher-frequency billow detail for cumulus / ash / storm structure
        float detail = cloudFbm(samplePos * 2.15 - drift * 0.7);
        float combined = mix(n, n * 0.72 + detail * 0.28, clamp(0.25 + uTurbulence * 0.6, 0.0, 0.85));

        float thresh = clamp(0.84 - uCoverage * 0.58, 0.16, 0.76);
        float softness = (uPatternMode > 3.5 && uPatternMode < 4.5) ? 0.34 : 0.24;
        float clouds = smoothstep(thresh, min(0.98, thresh + softness), combined);

        float sunDot = dot(vWorldNormal, uSunDir);
        float light = 0.10 + 0.90 * smoothstep(-0.18, 0.62, sunDot);
        float su = (sunDot + 0.02) * 5.2;
        float sunset = exp(-(su * su)) * 0.44;

        // Self-shadowing between cloud underside/troughs and sunlit billowing tops
        float selfLit = clamp(0.28 + 0.72 * smoothstep(thresh, min(0.99, thresh + 0.35), n) * smoothstep(-0.16, 0.52, sunDot), 0.0, 1.0);
        vec3 baseTint = mix(uShadowColor, uColor, selfLit);
        vec3 cloudCol = mix(baseTint, vec3(1.0, 0.58, 0.34), sunset) * light;

        float alpha = clouds * uOpacity * nearFade;
        if (alpha < 0.02) discard;
        gl_FragColor = vec4(cloudCol, alpha);
        #include <logdepthbuf_fragment>
      }
    `,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
}

/**
 * Translucent banded planetary ring shader with concentric Cassini divisions,
 * analytic planetary eclipse shadow, and logarithmic depth support.
 */
export function createPlanetaryRingMaterial(
  colorHex: string,
  innerRadius: number,
  outerRadius: number,
  planetRadius: number,
  planetCenter: THREE.Vector3,
  sunDirection: THREE.Vector3
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    name: 'astrion-planetary-ring',
    uniforms: {
      uColor: { value: new THREE.Color(colorHex) },
      uInner: { value: innerRadius },
      uOuter: { value: outerRadius },
      uPlanetRadius: { value: planetRadius },
      uPlanetCenter: { value: planetCenter.clone() },
      uSunDir: { value: sunDirection.clone().normalize() },
    },
    vertexShader: `
      #include <common>
      #include <logdepthbuf_pars_vertex>
      varying vec3 vLocalPos;
      varying vec3 vWorldPos;
      void main() {
        vLocalPos = position;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
        #include <logdepthbuf_vertex>
      }
    `,
    fragmentShader: `
      #include <common>
      #include <logdepthbuf_pars_fragment>
      uniform vec3 uColor;
      uniform float uInner;
      uniform float uOuter;
      uniform float uPlanetRadius;
      uniform vec3 uPlanetCenter;
      uniform vec3 uSunDir;
      varying vec3 vLocalPos;
      varying vec3 vWorldPos;

      void main() {
        float r = length(vLocalPos.xy);
        float t = clamp((r - uInner) / max(1.0, uOuter - uInner), 0.0, 1.0);
        float edgeFade = smoothstep(0.0, 0.07, t) * (1.0 - smoothstep(0.9, 1.0, t));
        float bands = 0.52
          + 0.24 * sin(t * 52.0)
          + 0.16 * sin(t * 124.0 + 1.4)
          + 0.12 * cos(t * 230.0);
        float gap = 1.0 - 0.85 * smoothstep(0.57, 0.60, t) * (1.0 - smoothstep(0.64, 0.67, t));
        float alpha = clamp(edgeFade * bands * gap * 0.72, 0.0, 0.82);

        vec3 rel = vWorldPos - uPlanetCenter;
        float proj = dot(rel, uSunDir);
        float shadow = 1.0;
        if (proj < 0.0) {
          float perpDist = length(rel - uSunDir * proj);
          shadow = smoothstep(uPlanetRadius * 0.94, uPlanetRadius * 1.05, perpDist);
        }

        vec3 col = mix(uColor * 0.72, uColor * 1.24, clamp(bands, 0.0, 1.0));
        col *= (0.1 + 0.9 * shadow);
        if (alpha < 0.01) discard;
        gl_FragColor = vec4(col, alpha);
        #include <logdepthbuf_fragment>
      }
    `,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
}
