import * as THREE from 'three';

/**
 * Custom GLSL atmospheric Rayleigh-inspired outer scattering halo (BackSide).
 * Softly peaks along the planetary horizon and fades cleanly to zero at the outer vacuum edge,
 * with a warm sunset scatter glow along the day-night terminator.
 */
export function createAtmosphereMaterial(
  colorHex: string,
  density: number,
  sunDirection: THREE.Vector3
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: new THREE.Color(colorHex) },
      uSunDir: { value: sunDirection.clone().normalize() },
      uDensity: { value: density },
    },
    vertexShader: `
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;
      void main() {
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        vWorldPos = worldPos.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: `
      uniform vec3 uColor;
      uniform vec3 uSunDir;
      uniform float uDensity;
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;

      void main() {
        vec3 viewDir = normalize(cameraPosition - vWorldPos);
        float ndotv = clamp(dot(-vWorldNormal, viewDir), 0.0, 1.0);
        float horizonGlow = pow(ndotv, 2.9) * (1.28 - ndotv * 0.45);
        float sunDot = dot(vWorldNormal, uSunDir);
        float sunLit = smoothstep(-0.18, 0.52, sunDot);
        float twilight = exp(-pow((sunDot + 0.02) * 4.8, 2.0)) * 0.42;
        vec3 scatterCol = mix(uColor, vec3(0.98, 0.44, 0.18), twilight);
        float alpha = horizonGlow * (0.03 + 0.97 * sunLit) * uDensity * 0.94;
        gl_FragColor = vec4(scatterCol * (1.18 + horizonGlow * 0.55), clamp(alpha, 0.0, 0.86));
      }
    `,
    side: THREE.BackSide,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
}

/**
 * Inner aerial-perspective Fresnel atmosphere veil (FrontSide) wrapping the sunlit crescent
 * for photographic limb scatter right over oceans and continents.
 */
export function createInnerHazeMaterial(
  colorHex: string,
  density: number,
  sunDirection: THREE.Vector3
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: new THREE.Color(colorHex) },
      uSunDir: { value: sunDirection.clone().normalize() },
      uDensity: { value: density },
    },
    vertexShader: `
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;
      void main() {
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        vWorldPos = worldPos.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: `
      uniform vec3 uColor;
      uniform vec3 uSunDir;
      uniform float uDensity;
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;

      void main() {
        vec3 viewDir = normalize(cameraPosition - vWorldPos);
        float fresnel = pow(1.0 - clamp(dot(vWorldNormal, viewDir), 0.0, 1.0), 3.4);
        float sunDot = dot(vWorldNormal, uSunDir);
        float sunLit = smoothstep(-0.14, 0.45, sunDot);
        float twilight = exp(-pow((sunDot + 0.03) * 5.2, 2.0)) * 0.48;
        vec3 col = mix(uColor, vec3(1.0, 0.48, 0.2), twilight);
        float alpha = fresnel * sunLit * uDensity * 0.48;
        if (alpha < 0.008) discard;
        gl_FragColor = vec4(col * 1.12, alpha);
      }
    `,
    side: THREE.FrontSide,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
}

/**
 * Photorealistic animated planetary ocean shader:
 * - Dual-scrolling micro-wave normal perturbation
 * - Crisp GGX-inspired solar glitter path across water (no blurry plastic highlight!)
 * - Deep abyssal indigo to sunlit azure Fresnel sky reflection
 * - Smooth Rayleigh atmospheric limb haze & deep dark night side
 */
export function createOceanMaterial(
  oceanColorHex: string,
  atmosphereColorHex: string,
  sunDirection: THREE.Vector3
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uDeepColor: { value: new THREE.Color(oceanColorHex) },
      uAtmoColor: { value: new THREE.Color(atmosphereColorHex) },
      uSunDir: { value: sunDirection.clone().normalize() },
    },
    vertexShader: `
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      varying vec3 vLocalDir;
      void main() {
        vLocalDir = normalize(position);
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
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
          mix(mix(waveHash(i), waveHash(i + vec3(1,0,0)), f.x),
              mix(waveHash(i + vec3(0,1,0)), waveHash(i + vec3(1,1,0)), f.x), f.y),
          mix(mix(waveHash(i + vec3(0,0,1)), waveHash(i + vec3(1,0,1)), f.x),
              mix(waveHash(i + vec3(0,1,1)), waveHash(i + vec3(1,1,1)), f.x), f.y),
          f.z
        );
      }

      void main() {
        vec3 N = normalize(vWorldNormal);
        vec3 V = normalize(cameraPosition - vWorldPos);
        vec3 L = normalize(uSunDir);

        // Dual-scrolling animated wave normal perturbation
        vec3 p1 = vLocalDir * 44.0 + vec3(uTime * 0.14, 0.0, -uTime * 0.11);
        vec3 p2 = vLocalDir * 96.0 + vec3(-uTime * 0.19, uTime * 0.08, uTime * 0.16);
        float w1 = waveNoise(p1) - 0.5;
        float w2 = waveNoise(p2) - 0.5;
        float w3 = waveNoise(p1 + vec3(0.35, 0.12, -0.24)) - 0.5;

        // Tangent basis on sphere
        vec3 upRef = abs(N.y) < 0.99 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
        vec3 T = normalize(cross(upRef, N));
        vec3 B = cross(N, T);
        vec3 waveN = normalize(N + T * (w1 * 0.075 + w2 * 0.045) + B * (w3 * 0.075 - w2 * 0.04));

        float ndotl = dot(N, L);
        float waveNdotL = max(0.0, dot(waveN, L));
        float dayMask = smoothstep(-0.12, 0.22, ndotl);

        // Rich sunlit sapphire pelagic water color with vivid orbital blue scattering
        vec3 shallowTint = uDeepColor * vec3(1.25, 1.85, 2.35);
        vec3 baseWater = mix(uDeepColor * 0.72, shallowTint, clamp(waveNdotL, 0.0, 1.0) * 0.82);

        // Schlick Fresnel sky reflection
        float ndotv = clamp(dot(waveN, V), 0.0, 1.0);
        float fresnel = 0.05 + 0.95 * pow(1.0 - ndotv, 3.6);

        // Crisp tight solar sun-glitter path + broad azure sheen
        vec3 H = normalize(L + V);
        float ndoth = max(0.0, dot(waveN, H));
        float sunGlint = pow(ndoth, 180.0) * 1.9 + pow(ndoth, 28.0) * 0.24;
        vec3 sunSpec = vec3(1.0, 0.95, 0.86) * sunGlint * dayMask;

        // Atmospheric Fresnel horizon tint
        vec3 skyReflect = uAtmoColor * (0.34 + 0.66 * dayMask);
        vec3 col = mix(baseWater * (0.14 + 0.86 * waveNdotL), skyReflect, fresnel * 0.72);
        col += sunSpec;

        // Sunset terminator warmth on grazing water
        float sunset = exp(-pow((ndotl + 0.01) * 6.0, 2.0)) * 0.24;
        col += vec3(0.95, 0.42, 0.18) * sunset * fresnel;

        gl_FragColor = vec4(col, 0.97);
      }
    `,
    transparent: true,
    depthWrite: true,
  });
}

/**
 * Animated procedural cloud layer shader with curled cyclonic weather bands
 * and warm sunset terminator scattering.
 */
export function createCloudLayerMaterial(
  opacity: number,
  tintHex: string,
  sunDirection: THREE.Vector3
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uOpacity: { value: opacity },
      uColor: { value: new THREE.Color(tintHex) },
      uSunDir: { value: sunDirection.clone().normalize() },
    },
    vertexShader: `
      varying vec3 vLocalPos;
      varying vec3 vWorldNormal;
      void main() {
        vLocalPos = normalize(position);
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform float uOpacity;
      uniform vec3 uColor;
      uniform vec3 uSunDir;
      varying vec3 vLocalPos;
      varying vec3 vWorldNormal;

      float hash(vec3 p) {
        p = fract(p * 0.3183099 + 0.1);
        p *= 17.0;
        return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
      }

      float vnoise(vec3 x) {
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
          v += a * vnoise(p);
          p = p * 2.12 + vec3(1.7, -0.9, 1.3);
          a *= 0.5;
        }
        return v;
      }

      void main() {
        // Domain-warped cyclonic swirl for realistic planetary weather systems
        vec3 drift = vec3(uTime * 0.015, 0.0, uTime * 0.01);
        float warp = fbm(vLocalPos * 2.4 + drift);
        vec3 samplePos = vLocalPos * 4.6 + vec3(warp * 1.15, warp * 0.4, -warp * 0.85) + drift;
        float n = fbm(samplePos);
        float clouds = smoothstep(0.49, 0.8, n);
        float sunDot = dot(vWorldNormal, uSunDir);
        float light = 0.05 + 0.95 * smoothstep(-0.15, 0.65, sunDot);
        float sunset = exp(-pow((sunDot + 0.02) * 5.2, 2.0)) * 0.42;
        vec3 cloudCol = mix(uColor, vec3(1.0, 0.58, 0.34), sunset) * light;
        float alpha = clouds * uOpacity;
        if (alpha < 0.02) discard;
        gl_FragColor = vec4(cloudCol, alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
  });
}

/**
 * Translucent banded planetary ring shader with concentric Cassini divisions
 * AND analytic cylindrical planetary eclipse shadow across the ring plane.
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
    uniforms: {
      uColor: { value: new THREE.Color(colorHex) },
      uInner: { value: innerRadius },
      uOuter: { value: outerRadius },
      uPlanetRadius: { value: planetRadius },
      uPlanetCenter: { value: planetCenter.clone() },
      uSunDir: { value: sunDirection.clone().normalize() },
    },
    vertexShader: `
      varying vec3 vLocalPos;
      varying vec3 vWorldPos;
      void main() {
        vLocalPos = position;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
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

        // Analytic eclipse shadow cast by the planet sphere onto its ring plane
        vec3 rel = vWorldPos - uPlanetCenter;
        float proj = dot(rel, uSunDir);
        float shadow = 1.0;
        if (proj < 0.0) {
          float perpDist = length(rel - uSunDir * proj);
          shadow = smoothstep(uPlanetRadius * 0.94, uPlanetRadius * 1.05, perpDist);
        }

        vec3 col = mix(uColor * 0.72, uColor * 1.24, clamp(bands, 0.0, 1.0));
        col *= (0.1 + 0.9 * shadow);
        gl_FragColor = vec4(col, alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
}
