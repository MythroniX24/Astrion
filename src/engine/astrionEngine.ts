import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { LIVERY_SPECS, SHIP_SPECS } from '../../shared/constants/ships';
import {
  DEFAULT_PLANETARY_SYSTEM,
  SPAWN_POINTS,
  UNIVERSE_ASTEROID_BELTS,
  UNIVERSE_STATIONS,
} from '../../shared/constants/universe';
import { samplePlanetElevationOnly } from '../../shared/math/noise';
import {
  createInitialChaseCameraState,
  stepHybridChaseCamera,
  type CameraObstacleSphere,
  type HybridChaseCameraState,
} from '../../shared/physics/chaseCamera';
import { computeDamageFeedback } from '../../shared/physics/damageFeedback';
import {
  createInitialBankingState,
  stepDynamicBanking,
  type DynamicBankingState,
} from '../../shared/physics/dynamicBanking';
import {
  createInitialFlightState,
  stepFlightPhysics,
  type FlightInput,
  type FlightState,
} from '../../shared/physics/flightPhysics';
import { getPlanetAtmosphereProfile } from '../../shared/physics/planetaryAtmosphere';
import {
  evaluateCelestialFields,
  initRapierPhysics,
  RapierSpaceWorld,
  resolveElasticShipCollision,
  type StaticObstacleSpec,
} from '../../shared/physics/rapierSpacePhysics';
import {
  SHIP_COMPONENT_PROFILES,
  applyAtmosphericEntryThermalDamage,
  applyCollisionModularDamage,
  applyFieldEmergencyRepair,
  applyProjectileModularDamage,
  applyStationRepairTick,
  applyThermalHazardDamage,
  buildShipDamageHudSnapshot,
  computeDamageFlightModifiers,
  createInitialShipDamageState,
  generateSpacecraftBreakupDebris,
  repairSpecificShipModule,
  type ShipDamageState,
} from '../../shared/physics/shipDamageSystem';
import { predictOrbitalTrajectory3D } from '../../shared/physics/astrodynamicsEngine';
import type {
  CombatEventBanner,
  FlightMode,
  GameMode,
  GamePhase,
  GameSettings,
  HudSnapshot,
  LiveryId,
  PlanetarySystemConfig,
  QualityLevel,
  RadarContact,
  RemotePilotState,
  ShipId,
  ShipModuleId,
} from '../../shared/types/game';
import {
  generatePlanetarySystem,
  stepOrbitalSystem,
} from '../../shared/universe/planetarySystemGenerator';
import { SoundEngine } from '../audio/soundEngine';
import { MultiplayerClient } from '../multiplayer/networkClient';
import { PlanetManager } from '../planets/planetManager';
import { ShipEffectsSystem } from '../ships/effects/shipEffects';
import {
  buildSpaceship,
  type DetachablePartId,
  type SpaceshipBuildResult,
} from '../ships/generators/buildSpaceship';
import { createAsteroidFields, type AsteroidFieldManager } from '../world/asteroids/asteroidField';
import { buildSpaceStation, type SpaceStationInstance } from '../world/stations/buildSpaceStation';
import {
  createSpaceEnvironment,
  createSpacePmremEnvironment,
  type SpaceEnvironmentRig,
} from './spaceEnvironment';

interface RemoteShipEntity {
  id: string;
  shipId: ShipId;
  liveryId: LiveryId;
  model: SpaceshipBuildResult;
  targetPos: THREE.Vector3;
  targetQuat: THREE.Quaternion;
  state: RemotePilotState;
}

type DroneArchetype = 'chaser' | 'flanker' | 'gunboat';

interface CombatDroneEntity {
  id: string;
  label: string;
  archetype: DroneArchetype;
  shipId: ShipId;
  liveryId: LiveryId;
  model: SpaceshipBuildResult;
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  quaternion: THREE.Quaternion;
  hull: number;
  maxHull: number;
  shield: number;
  maxShield: number;
  fireCooldown: number;
  telegraphTimer: number;
  hitFlashTimer: number;
  koTimer: number; // > 0 means dissolving/exploding KO transition
  respawnTimer: number;
  orbitSign: number;
  homePos: THREE.Vector3;
  team: 'none' | 'alpha' | 'omega';
}

export interface EngineCallbacks {
  onHudUpdate: (snapshot: HudSnapshot) => void;
  onPhaseChange: (phase: GamePhase) => void;
  onProgressionReward: (deltaXp: number, deltaCredits: number, killDelta: number, deathDelta: number, discoveryId?: string) => void;
}

export interface TouchInputState {
  moveX: number; // -1..1 (lateral strafe left/right)
  moveY: number; // -1..1 (forward/reverse thrust)
  strafeY: number; // -1..1 (vertical RCS ascend/descend)
  lookX: number; // -1..1 (yaw rotation)
  lookY: number; // -1..1 (pitch rotation)
  roll: number; // -1..1 (CCW / CW roll)
  throttleSlider: number; // 0..1 (sustained cruise throttle slider)
  boost: boolean;
  brake: boolean;
  fire: boolean;
  fireQueued: boolean; // Ensures even brief single taps on Fire button always fire a shot
}

const ChromaticDamageShader = {
  name: 'astrion-chromatic-damage',
  uniforms: {
    tDiffuse: { value: null },
    uChromaticOffset: { value: 0.0 },
    uDamageIntensity: { value: 0.0 },
    uTime: { value: 0.0 },
  },
  vertexShader: `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: `
    uniform sampler2D tDiffuse;
    uniform float uChromaticOffset;
    uniform float uDamageIntensity;
    uniform float uTime;
    varying vec2 vUv;

    void main() {
      if (uChromaticOffset <= 0.0001 && uDamageIntensity <= 0.001) {
        gl_FragColor = texture2D(tDiffuse, vUv);
      } else {
        vec2 centered = vUv - vec2(0.5);
        float dist = length(centered) * 1.4142;
        // Keep center crosshair razor-sharp; intensify radial RGB split toward screen edges
        float edgeMask = smoothstep(0.28, 0.98, dist);
        vec2 dir = dist > 0.0001 ? normalize(centered) : vec2(0.0);
        float pulse = 0.88 + 0.12 * sin(uTime * (6.0 + uDamageIntensity * 10.0));
        vec2 offset = dir * uChromaticOffset * edgeMask * pulse;

        float r = texture2D(tDiffuse, clamp(vUv + offset, 0.0, 1.0)).r;
        float g = texture2D(tDiffuse, vUv).g;
        float b = texture2D(tDiffuse, clamp(vUv - offset, 0.0, 1.0)).b;

        vec3 col = vec3(r, g, b);
        // Subtle combat crimson screen-edge stress vignette
        float vig = pow(max(edgeMask, 0.0001), 1.75) * uDamageIntensity * 0.42 * pulse;
        col = mix(col, vec3(0.88, 0.08, 0.18), vig);
        gl_FragColor = vec4(col, 1.0);
      }
    }
  `,
};

// Pre-allocated zero-GC math scratch buffers
const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _v4 = new THREE.Vector3();
const _q1 = new THREE.Quaternion();
const _q2 = new THREE.Quaternion();
const _m1 = new THREE.Matrix4();
const _atmoColor = new THREE.Color();
const _planetUp = new THREE.Vector3(0, 1, 0);
const _forwardLocal = new THREE.Vector3(0, 0, -1);
const _upLocal = new THREE.Vector3(0, 1, 0);
const _lockWorldPos = new THREE.Vector3();

function detectSoftwareGl(): boolean {
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param));
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

export class AstrionEngine {
  private readonly container: HTMLElement;
  private readonly callbacks: EngineCallbacks;
  private readonly isSoftwareGl: boolean;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private composer: EffectComposer | null = null;
  private bloomPass: UnrealBloomPass | null = null;
  private chromaticPass: ShaderPass | null = null;
  private readonly spaceEnv: SpaceEnvironmentRig;
  private planetarySystem: PlanetarySystemConfig;
  private planetManager: PlanetManager;
  private readonly stations: SpaceStationInstance[] = [];
  private asteroidFields: AsteroidFieldManager;
  private readonly effects: ShipEffectsSystem;
  public readonly sound = new SoundEngine();
  private readonly network: MultiplayerClient;

  // Live 3D Predicted Orbital & Atmospheric Trajectory Core + Volumetric Halo Ribbon + Spatial Markers
  private readonly orbitTrajectoryGroup = new THREE.Group();
  private readonly orbitTrajectoryMaxPoints = 144;
  private readonly orbitTrajectoryBuffer = new Float32Array(144 * 3);
  private readonly orbitTrajectoryColorBuffer = new Float32Array(144 * 3);
  private readonly orbitTrajectoryRibbonPositions = new Float32Array(144 * 2 * 3);
  private readonly orbitTrajectoryRibbonColors = new Float32Array(144 * 2 * 3);
  private readonly orbitTrajectoryGeometry = new THREE.BufferGeometry();
  private readonly orbitTrajectoryRibbonGeometry = new THREE.BufferGeometry();
  private readonly orbitTrajectoryMaterial = new THREE.LineBasicMaterial({
    color: 0xffffff,
    vertexColors: true,
    transparent: true,
    opacity: 0.96,
    depthWrite: false,
  });
  private readonly orbitTrajectoryRibbonMaterial = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    vertexColors: true,
    transparent: true,
    opacity: 0.34,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  private readonly orbitTrajectoryLine: THREE.Line;
  private readonly orbitTrajectoryRibbon: THREE.Mesh;
  private readonly impactRingMesh: THREE.Mesh;
  private readonly peMarker: THREE.Sprite;
  private readonly apMarker: THREE.Sprite;
  private readonly atmoEntryMarker: THREE.Sprite;
  private readonly impactMarker: THREE.Sprite;
  private orbitPredictAccum = 0;
  private lastTrajectorySummary: {
    regime: string;
    pointCount: number;
    inAtmospherePrediction: boolean;
    aerobrakingDetected: boolean;
    timeToImpactSec: number | null;
    impactSpeedMs: number | null;
    impactBodyId: string | null;
  } | null = null;

  // Player state
  private phase: GamePhase = 'title';
  private mode: GameMode = 'open-world';
  private settings: GameSettings;
  private shipId: ShipId = 'vanguard';
  private liveryId: LiveryId = 'astrion-cobalt';
  private callsign = 'VANGUARD-01';
  private playerModel: SpaceshipBuildResult;
  private flight: FlightState;
  private shipDamage: ShipDamageState = createInitialShipDamageState('vanguard');
  private detachedVisualParts = new Set<DetachablePartId>();
  private rapierWorld: RapierSpaceWorld | null = null;
  private crashDamageCooldown = 0;
  private repairBannerCooldown = 0;
  private lavaWarningCooldown = 0;
  private pressureWarningCooldown = 0;
  private damageSmokeAccum = 0;
  private shield = 120;
  private hull = 100;
  private lastDamagedTime = 0;
  private radarRange = 2200;
  private weaponCooldown = 0;
  private weaponHeat = 0;
  private weaponOverheated = false;
  private weaponBarrelToggle = 0;
  private playerKills = 0;
  private playerDeaths = 0;
  private playerTeam: 'none' | 'alpha' | 'omega' = 'none';
  private teamAlphaScore = 0;
  private teamOmegaScore = 0;
  private matchTimeRemaining = 0;
  private matchOutcome: 'victory' | 'defeat' | null = null;
  private runXpEarned = 0;
  private runCreditsEarned = 0;
  private discoveredSet = new Set<string>(['aurelia-prime']);

  // Entities
  private readonly remoteShips = new Map<string, RemoteShipEntity>();
  private readonly drones: CombatDroneEntity[] = [];

  // Camera, Dynamic Visual Banking & Juice
  private readonly camPos = new THREE.Vector3(0, 26, 22);
  private readonly camLook = new THREE.Vector3(0, 18, -30);
  private bankingState: DynamicBankingState = createInitialBankingState();
  private chaseCamState: HybridChaseCameraState = createInitialChaseCameraState(
    { x: 0, y: 24, z: 0 },
    { x: 0, y: 0, z: 0, w: 1 }
  );
  private readonly cameraObstacles: CameraObstacleSphere[] = [];
  private weaponMuzzleFlash = 0;
  private cameraShakeTrauma = 0;
  private hitImpactPulse = 0;
  private hitstopTimer = 0;
  private titleMouseX = 0;
  private titleMouseY = 0;
  private eventSeq = 1;
  private recentEvent: CombatEventBanner | null = null;
  private recentEventTimer = 0;

  // Optional non-interfering empty-canvas touch/right-drag camera orbit
  private orbitPointerId: number | null = null;
  private orbitLastX = 0;
  private orbitLastY = 0;
  private orbitDeltaYaw = 0;
  private orbitDeltaPitch = 0;
  private testTurnOverride: { yaw: number; pitch: number; boost: boolean; timer: number } | null = null;
  private testFireActive = false;

  // Input state
  private readonly keys = new Set<string>();
  private mouseDown = false;
  private pointerLocked = false;
  private mouseSteerX = 0;
  private mouseSteerY = 0;
  public readonly touchInput: TouchInputState = {
    moveX: 0,
    moveY: 0,
    strafeY: 0,
    lookX: 0,
    lookY: 0,
    roll: 0,
    throttleSlider: 0,
    boost: false,
    brake: false,
    fire: false,
    fireQueued: false,
  };

  // Loop & Timers
  private frameId = 0;
  private lastFrameMs = performance.now();
  private elapsedTime = 0;
  private physicsAccum = 0;
  private touchdownDustAccum = 0;
  private hudEmitAccum = 0;
  private netEmitAccum = 0;
  private particleAccum = 0;
  private fpsAvg = 60;
  private drsScale = 1.0;
  private drsAccum = 0;
  private envTexture: THREE.Texture | null = null;
  private destroyed = false;
  private resizeObserver: ResizeObserver;

  constructor(
    container: HTMLElement,
    initialSettings: GameSettings,
    initialShip: ShipId,
    initialLivery: LiveryId,
    initialCallsign: string,
    initialDiscovered: string[],
    callbacks: EngineCallbacks
  ) {
    this.container = container;
    this.settings = { ...initialSettings };
    this.shipId = initialShip;
    this.liveryId = initialLivery;
    this.callsign = initialCallsign;
    this.discoveredSet = new Set(initialDiscovered);
    this.callbacks = callbacks;

    this.isSoftwareGl = detectSoftwareGl();

    // 1. WebGL2 Renderer with Logarithmic Depth Buffer (eliminates distant colossal planet Z-fighting!)
    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isSoftwareGl && initialSettings.quality !== 'LOW',
      powerPreference: 'high-performance',
      logarithmicDepthBuffer: true,
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.12;
    this.renderer.setPixelRatio(
      this.isSoftwareGl
        ? 1
        : Math.min(window.devicePixelRatio || 1, initialSettings.quality === 'LOW' ? 1.25 : 2)
    );
    this.renderer.shadowMap.enabled = !this.isSoftwareGl && initialSettings.quality !== 'LOW';
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    const w = Math.max(1, container.clientWidth || window.innerWidth);
    const h = Math.max(1, container.clientHeight || window.innerHeight);
    this.renderer.setSize(w, h, false);
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.dataset.testid = 'astrion-canvas';
    container.appendChild(this.renderer.domElement);

    // 2. Scene, Camera (2,500,000m cosmic far plane with log-depth precision for 5x colossal planets & 10x orbital distances)
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(60, w / h, 0.5, 2500000);

    // Optional GPU Bloom Post-Processing (strictly skipped on software WebGL & LOW quality)
    this.configurePostProcessing(w, h);

    // 3. Space Environment, Space PMREM IBL, Planets, Space Stations, Asteroid Fields
    const maxAniso = this.renderer.capabilities.getMaxAnisotropy();
    this.spaceEnv = createSpaceEnvironment(this.scene, this.settings.quality, this.isSoftwareGl);
    this.envTexture = createSpacePmremEnvironment(this.renderer, this.spaceEnv.sunDirection);
    this.scene.environment = this.envTexture;
    this.planetarySystem = generatePlanetarySystem(DEFAULT_PLANETARY_SYSTEM.seed);
    this.planetManager = new PlanetManager(
      this.planetarySystem.planets,
      this.spaceEnv.sunDirection,
      this.settings.quality,
      maxAniso
    );
    this.scene.add(this.planetManager.group);

    for (const stCfg of UNIVERSE_STATIONS) {
      const station = buildSpaceStation(stCfg, maxAniso);
      this.stations.push(station);
      this.scene.add(station.group);
      this.cameraObstacles.push({
        x: stCfg.position[0],
        y: stCfg.position[1],
        z: stCfg.position[2],
        radius: 62 * stCfg.scale,
      });
    }

    this.asteroidFields = createAsteroidFields(UNIVERSE_ASTEROID_BELTS, this.settings.quality, maxAniso);
    this.scene.add(this.asteroidFields.group);

    // 4. Pooled Ship Visual Effects (Particles, Laser Bolts, Speed Streaks)
    this.effects = new ShipEffectsSystem(this.settings.quality);
    this.scene.add(this.effects.group);

    // 4b. Live 3D Predicted Orbital & Atmospheric Trajectory Curve + Volumetric Ribbon + PE / AP / ATMO / IMP Nodes
    this.orbitTrajectoryGeometry.setAttribute(
      'position',
      new THREE.BufferAttribute(this.orbitTrajectoryBuffer, 3)
    );
    this.orbitTrajectoryGeometry.setAttribute(
      'color',
      new THREE.BufferAttribute(this.orbitTrajectoryColorBuffer, 3)
    );
    this.orbitTrajectoryGeometry.setDrawRange(0, 0);
    this.orbitTrajectoryLine = new THREE.Line(
      this.orbitTrajectoryGeometry,
      this.orbitTrajectoryMaterial
    );
    this.orbitTrajectoryLine.frustumCulled = false;

    // Pre-indexed triangle strip for crisp camera-facing trajectory ribbon visible across bright planetary skies
    const ribbonIndices: number[] = [];
    for (let i = 0; i < this.orbitTrajectoryMaxPoints - 1; i++) {
      const a = i * 2;
      const b = a + 1;
      const c = a + 2;
      const d = a + 3;
      ribbonIndices.push(a, b, c, b, d, c);
    }
    this.orbitTrajectoryRibbonGeometry.setAttribute(
      'position',
      new THREE.BufferAttribute(this.orbitTrajectoryRibbonPositions, 3)
    );
    this.orbitTrajectoryRibbonGeometry.setAttribute(
      'color',
      new THREE.BufferAttribute(this.orbitTrajectoryRibbonColors, 3)
    );
    this.orbitTrajectoryRibbonGeometry.setIndex(ribbonIndices);
    this.orbitTrajectoryRibbonGeometry.setDrawRange(0, 0);
    this.orbitTrajectoryRibbon = new THREE.Mesh(
      this.orbitTrajectoryRibbonGeometry,
      this.orbitTrajectoryRibbonMaterial
    );
    this.orbitTrajectoryRibbon.frustumCulled = false;

    // 3D Surface-aligned Planetary Impact Target Reticle Ring
    const impactRingGeo = new THREE.RingGeometry(0.66, 1.0, 32);
    const impactRingMat = new THREE.MeshBasicMaterial({
      color: 0xff3b5c,
      transparent: true,
      opacity: 0.85,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.impactRingMesh = new THREE.Mesh(impactRingGeo, impactRingMat);
    this.impactRingMesh.visible = false;
    this.impactRingMesh.frustumCulled = false;

    this.peMarker = this.createApsisMarkerSprite('PE', '#06b6d4');
    this.apMarker = this.createApsisMarkerSprite('AP', '#38bdf8');
    this.atmoEntryMarker = this.createApsisMarkerSprite('ATMO', '#fbbf24');
    this.impactMarker = this.createApsisMarkerSprite('IMP', '#ff3b5c');
    this.orbitTrajectoryGroup.add(
      this.orbitTrajectoryRibbon,
      this.orbitTrajectoryLine,
      this.impactRingMesh,
      this.peMarker,
      this.apMarker,
      this.atmoEntryMarker,
      this.impactMarker
    );
    this.orbitTrajectoryGroup.visible = false;
    this.scene.add(this.orbitTrajectoryGroup);

    // 5. Player Hero Spaceship
    this.flight = createInitialFlightState([0, 24, 0]);
    this.playerModel = buildSpaceship(
      this.shipId,
      this.liveryId,
      this.settings.quality,
      this.isSoftwareGl,
      maxAniso
    );
    this.playerModel.root.position.set(this.flight.position.x, this.flight.position.y, this.flight.position.z);
    this.scene.add(this.playerModel.root);

    const spec = SHIP_SPECS[this.shipId];
    this.shield = spec.stats.maxShield;
    this.hull = spec.stats.maxHull;

    // 5b. Boot Real 3D Rigid-Body Physics Engine (@dimforge/rapier3d-compat from github.com/dimforge/rapier.js)
    void initRapierPhysics()
      .then(() => {
        if (this.destroyed) return;
        this.rebuildRapierWorld();
      })
      .catch((err) => {
        console.warn('Rapier3D WASM init fell back to Newtonian solver:', err);
      });

    // 6. Autonomous AI Combat Drones (3 distinct archetypes with visible [DRONE] designation)
    this.spawnCombatDrones();

    // 7. Real-Time WebSocket Multiplayer Client
    this.network = new MultiplayerClient({
      onConnected: (_playerId, team, matchTime) => {
        this.playerTeam = team;
        this.matchTimeRemaining = matchTime;
      },
      onDisconnected: () => {
        // Auto-reconnect handled internally
      },
      onSnapshot: (players, matchTime, alpha, omega) => {
        this.matchTimeRemaining = matchTime;
        this.teamAlphaScore = alpha;
        this.teamOmegaScore = omega;
        this.syncRemotePilots(players);
      },
      onRemoteFire: (shooterId, ox, oy, oz, dx, dy, dz, color) => {
        this.effects.spawnProjectile(shooterId, false, 16, ox, oy, oz, dx, dy, dz, 780, color);
      },
      onDamageEvent: (ev) => {
        if (ev.targetId === this.network.playerId) {
          this.shield = ev.shield;
          this.hull = ev.hull;
          this.lastDamagedTime = this.elapsedTime;
          this.cameraShakeTrauma = Math.min(1, this.cameraShakeTrauma + 0.55);
          this.hitImpactPulse = 1.0;
          this.sound.playHit(ev.shield > 0);
          if (ev.killed) {
            this.handlePlayerDefeat(`Destroyed by ${ev.attackerCallsign}`);
          }
        } else if (ev.killed && ev.attackerId === this.network.playerId) {
          this.playerKills += 1;
          this.runXpEarned += 150;
          this.runCreditsEarned += 120;
          this.callbacks.onProgressionReward(150, 120, 1, 0);
          this.pushEvent(`Eliminated ${ev.targetCallsign} (+150 XP · +120 CR)`, 'kill');
          this.hitstopTimer = 0.045;
          this.sound.playExplosion();
        }
      },
      onMatchEnd: (winner, alpha, omega) => {
        this.teamAlphaScore = alpha;
        this.teamOmegaScore = omega;
        this.matchOutcome =
          winner === this.callsign ||
          (this.playerTeam === 'alpha' && winner === 'ALPHA SQUADRON') ||
          (this.playerTeam === 'omega' && winner === 'OMEGA SQUADRON')
            ? 'victory'
            : 'defeat';
        this.setPhase('gameover');
      },
    });
    this.network.connect(this.mode, this.callsign, this.shipId, this.liveryId);

    // Pre-warm shaders once on real GPU (skip on software WebGL)
    if (!this.isSoftwareGl) {
      this.renderer.compile(this.scene, this.camera);
    }

    // Bind events & start loop
    this.bindInputListeners();
    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    this.resizeObserver.observe(this.container);
    this.renderer.domElement.addEventListener('webglcontextlost', this.onContextLost);

    this.lastFrameMs = performance.now();
    this.scheduleNextFrame();
  }

  private rebuildRapierWorld() {
    if (this.rapierWorld) {
      this.rapierWorld.dispose();
      this.rapierWorld = null;
    }
    const shipMass = SHIP_SPECS[this.shipId].stats.mass;
    const world = new RapierSpaceWorld(this.flight.position, this.flight.velocity, shipMass);
    const obstacles: StaticObstacleSpec[] = [];
    for (const stCfg of UNIVERSE_STATIONS) {
      obstacles.push({
        id: stCfg.name,
        kind: 'station',
        x: stCfg.position[0],
        y: stCfg.position[1],
        z: stCfg.position[2],
        radius: 54 * stCfg.scale,
      });
    }
    for (const ast of this.asteroidFields.colliders) {
      obstacles.push({
        id: ast.id,
        kind: 'asteroid',
        x: ast.x,
        y: ast.y,
        z: ast.z,
        radius: ast.radius,
      });
    }
    world.addStaticObstacles(obstacles);
    world.teleport(
      this.flight.position,
      this.flight.velocity,
      this.flight.quaternion,
      this.flight.angularVelocity
    );
    this.rapierWorld = world;
  }

  private configurePostProcessing(width: number, height: number) {
    if (this.composer) {
      this.composer.dispose();
      this.composer = null;
      this.bloomPass = null;
      this.chromaticPass = null;
    }
    if (!this.isSoftwareGl && this.settings.quality !== 'LOW') {
      const composer = new EffectComposer(this.renderer);
      composer.addPass(new RenderPass(this.scene, this.camera));
      // Half-resolution Gaussian bloom buffer: visually indistinguishable from full-res blur while saving 75% bloom fill-rate
      const bloom = new UnrealBloomPass(
        new THREE.Vector2(Math.max(1, Math.round(width * 0.5)), Math.max(1, Math.round(height * 0.5))),
        this.settings.quality === 'HIGH' ? 0.42 : 0.28,
        0.55,
        0.84
      );
      composer.addPass(bloom);
      const chromatic = new ShaderPass(ChromaticDamageShader);
      chromatic.enabled = false; // Auto-enabled only when hull damage / impact chromatic aberration > 0
      composer.addPass(chromatic);
      this.composer = composer;
      this.bloomPass = bloom;
      this.chromaticPass = chromatic;
    }
  }

  private spawnCombatDrones() {
    const configs: Array<{
      id: string;
      label: string;
      archetype: DroneArchetype;
      shipId: ShipId;
      liveryId: LiveryId;
      home: [number, number, number];
      team: 'none' | 'alpha' | 'omega';
    }> = [
      {
        id: 'drone-chaser-1',
        label: 'DRONE · STRIKER-01',
        archetype: 'chaser',
        shipId: 'phantom',
        liveryId: 'crimson-raider',
        home: [-160, 45, -360],
        team: 'omega',
      },
      {
        id: 'drone-flanker-2',
        label: 'DRONE · INTERCEPT-02',
        archetype: 'flanker',
        shipId: 'valkyrie',
        liveryId: 'solar-vanguard',
        home: [240, 35, -520],
        team: 'omega',
      },
      {
        id: 'drone-gunboat-3',
        label: 'DRONE · AEGIS-03',
        archetype: 'gunboat',
        shipId: 'titan',
        liveryId: 'obsidian-gold',
        home: [40, -10, -680],
        team: 'omega',
      },
      {
        id: 'drone-flanker-4',
        label: 'DRONE · VANGUARD-04',
        archetype: 'flanker',
        shipId: 'vanguard',
        liveryId: 'crimson-raider',
        home: [640, 40, -1120],
        team: 'omega',
      },
    ];

    const maxAniso = this.renderer.capabilities.getMaxAnisotropy();
    for (let i = 0; i < configs.length; i++) {
      const c = configs[i];
      const model = buildSpaceship(c.shipId, c.liveryId, 'MEDIUM', this.isSoftwareGl, maxAniso);
      model.root.position.set(c.home[0], c.home[1], c.home[2]);
      this.scene.add(model.root);

      const baseHull = c.archetype === 'gunboat' ? 130 : c.archetype === 'flanker' ? 75 : 65;
      const baseShield = c.archetype === 'gunboat' ? 90 : 50;

      this.drones.push({
        id: c.id,
        label: c.label,
        archetype: c.archetype,
        shipId: c.shipId,
        liveryId: c.liveryId,
        model,
        position: new THREE.Vector3(...c.home),
        velocity: new THREE.Vector3(),
        quaternion: new THREE.Quaternion(),
        hull: baseHull,
        maxHull: baseHull,
        shield: baseShield,
        maxShield: baseShield,
        fireCooldown: 1.5 + i * 0.7,
        telegraphTimer: 0,
        hitFlashTimer: 0,
        koTimer: 0,
        respawnTimer: 0,
        orbitSign: i % 2 === 0 ? 1 : -1,
        homePos: new THREE.Vector3(...c.home),
        team: c.team,
      });
    }
  }

  private syncRemotePilots(players: RemotePilotState[]) {
    const activeIds = new Set<string>();
    const maxAniso = this.renderer.capabilities.getMaxAnisotropy();

    for (const p of players) {
      if (p.id === this.network.playerId) continue;
      activeIds.add(p.id);

      let entity = this.remoteShips.get(p.id);
      if (entity && (entity.shipId !== p.shipId || entity.liveryId !== p.liveryId)) {
        this.scene.remove(entity.model.root);
        entity.model.dispose();
        this.remoteShips.delete(p.id);
        entity = undefined;
      }

      if (!entity) {
        const model = buildSpaceship(p.shipId, p.liveryId, 'MEDIUM', this.isSoftwareGl, maxAniso);
        model.root.position.set(p.x, p.y, p.z);
        model.root.quaternion.set(p.qx, p.qy, p.qz, p.qw);
        this.scene.add(model.root);
        entity = {
          id: p.id,
          shipId: p.shipId,
          liveryId: p.liveryId,
          model,
          targetPos: new THREE.Vector3(p.x, p.y, p.z),
          targetQuat: new THREE.Quaternion(p.qx, p.qy, p.qz, p.qw),
          state: p,
        };
        this.remoteShips.set(p.id, entity);
      } else {
        entity.targetPos.set(p.x, p.y, p.z);
        entity.targetQuat.set(p.qx, p.qy, p.qz, p.qw);
        entity.state = p;
      }
      entity.model.root.visible = p.alive;
    }

    for (const [id, ent] of this.remoteShips.entries()) {
      if (!activeIds.has(id)) {
        this.scene.remove(ent.model.root);
        ent.model.dispose();
        this.remoteShips.delete(id);
      }
    }
  }

  // Public API for React Game Shell
  public setPhase(next: GamePhase) {
    if (this.phase === next) return;
    this.phase = next;
    document.body.dataset.state = next;

    if (next === 'playing') {
      this.sound.unlock();
      this.keys.clear();
      this.mouseDown = false;
      this.mouseSteerX = 0;
      this.mouseSteerY = 0;
      this.orbitPointerId = null;
      this.orbitDeltaYaw = 0;
      this.orbitDeltaPitch = 0;
      this.matchOutcome = null;
      this.bankingState = createInitialBankingState();
      this.chaseCamState = createInitialChaseCameraState(
        this.flight.position,
        this.flight.quaternion
      );
      this.camPos.set(
        this.chaseCamState.position.x,
        this.chaseCamState.position.y,
        this.chaseCamState.position.z
      );
      this.camLook.set(
        this.chaseCamState.lookAt.x,
        this.chaseCamState.lookAt.y,
        this.chaseCamState.lookAt.z
      );
    } else {
      this.keys.clear();
      this.mouseDown = false;
      this.orbitPointerId = null;
      if (document.pointerLockElement === this.renderer.domElement) {
        document.exitPointerLock?.();
      }
      this.sound.updateEngine(0, false, false);
    }

    this.callbacks.onPhaseChange(next);
    this.emitHud();
  }

  public startGame(mode?: GameMode) {
    if (mode && mode !== this.mode) {
      this.setMode(mode);
    }
    this.respawnPlayer(false);
    this.setPhase('playing');
  }

  public setMode(nextMode: GameMode) {
    this.mode = nextMode;
    this.playerKills = 0;
    this.playerDeaths = 0;
    this.matchTimeRemaining = nextMode === 'open-world' ? 0 : 240;
    this.teamAlphaScore = 0;
    this.teamOmegaScore = 0;
    this.network.switchMode(nextMode);
    this.respawnPlayer(false);
    this.pushEvent(
      nextMode === 'open-world'
        ? 'Entered Astrion Open World Sector'
        : nextMode === 'arena-ffa'
        ? 'Joined Free-For-All Combat Arena'
        : 'Joined Team Deathmatch Arena',
      'info'
    );
    this.emitHud();
  }

  public respawnPlayer(notifyServer = true) {
    const sp = SPAWN_POINTS[Math.floor(Math.random() * SPAWN_POINTS.length)];
    const startPos: [number, number, number] =
      this.mode === 'open-world' ? [0, 24, 0] : [sp.position[0], sp.position[1], sp.position[2]];

    this.flight = createInitialFlightState(startPos);
    this.rapierWorld?.teleport(
      this.flight.position,
      this.flight.velocity,
      this.flight.quaternion,
      this.flight.angularVelocity
    );
    this.bankingState = createInitialBankingState();
    this.chaseCamState = createInitialChaseCameraState(this.flight.position, this.flight.quaternion);
    const spec = SHIP_SPECS[this.shipId];
    this.shield = spec.stats.maxShield;
    this.hull = spec.stats.maxHull;
    this.shipDamage = createInitialShipDamageState(this.shipId);
    this.detachedVisualParts.clear();
    this.playerModel.setDetachedParts(this.detachedVisualParts);
    this.weaponHeat = 0;
    this.weaponOverheated = false;
    this.weaponMuzzleFlash = 0;
    this.crashDamageCooldown = 0.15;
    this.physicsAccum = 0;
    this.touchInput.throttleSlider = 0;
    this.playerModel.root.visible = true;
    this.playerModel.root.position.set(startPos[0], startPos[1], startPos[2]);
    this.playerModel.root.quaternion.set(0, 0, 0, 1);

    if (notifyServer) {
      this.network.send({ type: 'respawn' });
    }
  }

  public setLoadout(shipId: ShipId, liveryId: LiveryId, callsign: string) {
    const needsRebuild = shipId !== this.shipId || liveryId !== this.liveryId;
    this.shipId = shipId;
    this.liveryId = liveryId;
    this.callsign = callsign;

    if (needsRebuild) {
      this.rebuildPlayerShip();
    }
    this.network.updateLoadout(shipId, liveryId, callsign);
    this.emitHud();
  }

  private rebuildPlayerShip() {
    this.effects.clearRealPartDebris();
    this.scene.remove(this.playerModel.root);
    this.playerModel.dispose();
    const maxAniso = this.renderer.capabilities.getMaxAnisotropy();
    this.playerModel = buildSpaceship(
      this.shipId,
      this.liveryId,
      this.settings.quality,
      this.isSoftwareGl,
      maxAniso
    );
    this.playerModel.root.position.set(this.flight.position.x, this.flight.position.y, this.flight.position.z);
    this.playerModel.root.quaternion.set(
      this.flight.quaternion.x,
      this.flight.quaternion.y,
      this.flight.quaternion.z,
      this.flight.quaternion.w
    );
    this.scene.add(this.playerModel.root);

    const spec = SHIP_SPECS[this.shipId];
    this.shield = spec.stats.maxShield;
    this.hull = spec.stats.maxHull;
    this.shipDamage = createInitialShipDamageState(this.shipId);
    this.detachedVisualParts.clear();
    this.playerModel.setDetachedParts(this.detachedVisualParts);
    this.rapierWorld?.setShipMass(spec.stats.mass);
  }

  public updateSettings(next: GameSettings) {
    const qualityChanged = next.quality !== this.settings.quality;
    const autoLevelChanged = next.autoLevel !== this.settings.autoLevel;
    const flightModeChanged = next.flightMode !== this.settings.flightMode;
    const mutedChanged = next.muted !== this.settings.muted;
    this.settings = { ...next };
    this.sound.setMuted(next.muted);
    this.sound.setVolume(next.masterVolume);

    if (flightModeChanged && this.phase === 'playing') {
      this.pushEvent(
        next.flightMode === 'advanced'
          ? 'Flight Mode · ADVANCED (True 6DOF Inertia)'
          : 'Flight Mode · ASSISTED (Stabilized)',
        'info'
      );
    } else if (autoLevelChanged && this.phase === 'playing') {
      this.pushEvent(`Auto-Level Assist ${next.autoLevel ? 'Enabled' : 'Disabled'}`, 'info');
    } else if (mutedChanged && this.phase === 'playing') {
      this.pushEvent(next.muted ? 'Cockpit Audio Muted' : 'Cockpit Audio Active', 'info');
    }

    if (qualityChanged) {
      this.renderer.setPixelRatio(
        this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, next.quality === 'LOW' ? 1.25 : 2)
      );
      this.renderer.shadowMap.enabled = !this.isSoftwareGl && next.quality !== 'LOW';
      this.configurePostProcessing(this.container.clientWidth || 1280, this.container.clientHeight || 720);
      this.spaceEnv.setQuality(next.quality);
      this.planetManager.setQuality(next.quality);
      this.scene.remove(this.asteroidFields.group);
      this.asteroidFields.dispose();
      this.asteroidFields = createAsteroidFields(
        UNIVERSE_ASTEROID_BELTS,
        next.quality,
        this.renderer.capabilities.getMaxAnisotropy()
      );
      this.scene.add(this.asteroidFields.group);
      if (this.rapierWorld) {
        this.rebuildRapierWorld();
      }
      this.rebuildPlayerShip();
    }
    this.emitHud();
  }

  public toggleRadarRange() {
    this.radarRange = this.radarRange === 2200 ? 4800 : 2200;
    this.pushEvent(`Tactical Radar Range · ${(this.radarRange / 1000).toFixed(1)} KM`, 'info');
    this.emitHud();
  }

  public triggerShieldCapacitor() {
    const spec = SHIP_SPECS[this.shipId];
    if (this.shield >= spec.stats.maxShield - 0.5) {
      this.pushEvent('Shields at Maximum Capacity', 'info');
      this.emitHud();
      return;
    }
    if (this.flight.boostEnergy < 25) {
      this.pushEvent('Insufficient Boost Energy for Shield Surge', 'warning');
      this.emitHud();
      return;
    }
    this.flight.boostEnergy = Math.max(0, this.flight.boostEnergy - 25);
    this.shield = Math.min(spec.stats.maxShield, this.shield + 36);
    this.sound.playDiscovery();
    this.pushEvent('Emergency Shield Surge +36 SHD', 'discovery');
    this.emitHud();
  }

  public setHullForTest(hullPct: number, triggerHit = false) {
    const spec = SHIP_SPECS[this.shipId];
    this.hull = Math.max(1, Math.min(spec.stats.maxHull, (spec.stats.maxHull * hullPct) / 100));
    if (hullPct < 100) {
      this.shield = 0;
    } else {
      this.shield = spec.stats.maxShield;
    }
    if (triggerHit) {
      this.hitImpactPulse = 1.0;
      this.cameraShakeTrauma = Math.min(1, this.cameraShakeTrauma + 0.65);
    }
    this.emitHud();
  }

  public toggleFlightMode(): FlightMode {
    const next: FlightMode = this.settings.flightMode === 'advanced' ? 'assisted' : 'advanced';
    this.settings.flightMode = next;
    this.pushEvent(
      next === 'advanced'
        ? 'Flight Mode · ADVANCED (True 6DOF Inertia)'
        : 'Flight Mode · ASSISTED (Stabilized)',
      'info'
    );
    this.emitHud();
    return next;
  }

  public setTurnForTest(yaw: number, pitch = 0, boost = false, durationSec = 1.6) {
    this.testTurnOverride = {
      yaw: THREE.MathUtils.clamp(yaw, -1, 1),
      pitch: THREE.MathUtils.clamp(pitch, -1, 1),
      boost,
      timer: Math.max(0.1, durationSec),
    };
  }

  public setFireForTest(active: boolean) {
    this.testFireActive = active;
  }

  public triggerCrashTest(
    impactSpeed = 72,
    glancing = false,
    zone?: 'nose' | 'belly' | 'dorsal' | 'aft' | 'port' | 'starboard'
  ) {
    // Simulates a real planetary impact through the exact same angle-aware modular crash pipeline
    this.crashDamageCooldown = 0;
    const normalSpeed = glancing ? impactSpeed * 0.28 : impactSpeed * 0.92;
    const tangentialSpeed = glancing ? impactSpeed * 0.96 : impactSpeed * 0.35;
    const dmg = Math.round((normalSpeed - 10) * 0.95 + (normalSpeed - 10) * (normalSpeed - 10) * 0.025);
    let normal = glancing ? { x: 0.72, y: 0.69, z: 0 } : { x: 0, y: 1, z: 0 };
    let point = { ...this.flight.position };
    if (zone) {
      const localN =
        zone === 'nose'
          ? _v1.set(0, 0, 1)
          : zone === 'aft'
          ? _v1.set(0, 0, -1)
          : zone === 'port'
          ? _v1.set(1, 0, 0)
          : zone === 'starboard'
          ? _v1.set(-1, 0, 0)
          : zone === 'dorsal'
          ? _v1.set(0, -1, 0)
          : _v1.set(0, 1, 0);
      localN.applyQuaternion(this.playerModel.root.quaternion).normalize();
      normal = { x: localN.x, y: localN.y, z: localN.z };
      point = {
        x: this.flight.position.x - normal.x * 4.5,
        y: this.flight.position.y - normal.y * 4.5,
        z: this.flight.position.z - normal.z * 4.5,
      };
    }
    this.applyCrashImpact({
      kind: 'terrain',
      impactSpeed,
      normalSpeed,
      tangentialSpeed,
      isGlancing: glancing,
      damage: Math.max(8, dmg),
      lethal: false,
      point,
      normal,
      label: 'Aurelia Prime Surface',
    });
  }

  public triggerFieldRepair(): boolean {
    if (this.shipDamage.overallLevel === 'NOMINAL' && this.hull >= SHIP_SPECS[this.shipId].stats.maxHull - 1) {
      this.pushEvent('All Ship Systems Nominal', 'info');
      this.emitHud();
      return false;
    }
    if (this.shipDamage.fieldRepairCooldownSec > 0.05) {
      this.pushEvent(
        `Field Nanite Repair Cooldown · ${Math.ceil(this.shipDamage.fieldRepairCooldownSec)}S`,
        'warning'
      );
      this.emitHud();
      return false;
    }
    const spec = SHIP_SPECS[this.shipId];
    const { nextState, restoredHullFraction } = applyFieldEmergencyRepair(this.shipDamage);
    this.shipDamage = nextState;
    this.syncDetachedPlayerParts(false);
    this.hull = Math.max(this.hull, Math.round(spec.stats.maxHull * restoredHullFraction));
    this.shield = Math.max(this.shield, Math.round(spec.stats.maxShield * 0.35));
    // Damp runaway collision tumble so the pilot regains control cleanly
    this.flight.angularVelocity = {
      x: this.flight.angularVelocity.x * 0.25,
      y: this.flight.angularVelocity.y * 0.25,
      z: this.flight.angularVelocity.z * 0.25,
    };
    this.rapierWorld?.teleport(
      this.flight.position,
      this.flight.velocity,
      this.flight.quaternion,
      this.flight.angularVelocity
    );
    this.sound.playDiscovery();
    this.pushEvent('FIELD EMERGENCY REPAIR · SYSTEMS RESTORED TO 62%', 'discovery');
    this.emitHud();
    return true;
  }

  public triggerEmergencyStabilize() {
    this.flight.angularVelocity = {
      x: this.flight.angularVelocity.x * 0.12,
      y: this.flight.angularVelocity.y * 0.12,
      z: this.flight.angularVelocity.z * 0.12,
    };
    this.rapierWorld?.teleport(
      this.flight.position,
      this.flight.velocity,
      this.flight.quaternion,
      this.flight.angularVelocity
    );
    this.pushEvent('BACKUP GYRO STABILIZER · TUMBLE DAMPED', 'info');
    this.emitHud();
  }

  public triggerEmergencyTow() {
    // Player-initiated manual Emergency Tow to Astrion Citadel (preserves all XP, credits, discoveries)
    const st = UNIVERSE_STATIONS[0];
    const towPos: [number, number, number] = st
      ? [st.position[0] + 45, st.position[1] + 24, st.position[2] + 95]
      : [0, 24, 0];
    this.flight = createInitialFlightState(towPos);
    this.rapierWorld?.teleport(
      this.flight.position,
      this.flight.velocity,
      this.flight.quaternion,
      this.flight.angularVelocity
    );
    this.bankingState = createInitialBankingState();
    this.chaseCamState = createInitialChaseCameraState(this.flight.position, this.flight.quaternion);
    const spec = SHIP_SPECS[this.shipId];
    this.shield = spec.stats.maxShield;
    this.hull = spec.stats.maxHull;
    this.shipDamage = createInitialShipDamageState(this.shipId);
    this.detachedVisualParts.clear();
    this.playerModel.setDetachedParts(this.detachedVisualParts);
    this.touchInput.throttleSlider = 0;
    this.playerModel.root.position.set(towPos[0], towPos[1], towPos[2]);
    this.playerModel.root.quaternion.set(0, 0, 0, 1);
    this.sound.playDiscovery();
    this.pushEvent('EMERGENCY TOW COMPLETE · DOCKED AT ASTRION CITADEL', 'discovery');
    this.emitHud();
  }

  public repairComponent(moduleId: ShipModuleId): boolean {
    const spec = SHIP_SPECS[this.shipId];
    const currentModHp = this.shipDamage.modules[moduleId] ?? 100;
    const hullNeedsRepair = moduleId === 'hull' && this.hull < spec.stats.maxHull - 0.5;
    if (currentModHp >= 99.5 && !hullNeedsRepair) return false;
    const nextHull =
      moduleId === 'hull'
        ? Math.min(spec.stats.maxHull, Math.max(this.hull + Math.round(spec.stats.maxHull * 0.45), Math.round(((Math.min(100, currentModHp + 45)) / 100) * spec.stats.maxHull)))
        : Math.min(spec.stats.maxHull, this.hull + Math.round(spec.stats.maxHull * 0.08));
    this.hull = nextHull;
    const hullPctNow = (this.hull / Math.max(1, spec.stats.maxHull)) * 100;
    this.shipDamage = repairSpecificShipModule(this.shipDamage, moduleId, 45, hullPctNow);
    this.syncDetachedPlayerParts(false);
    this.sound.playDiscovery();
    this.pushEvent(`REPAIRED · ${moduleId.toUpperCase()}`, 'discovery');
    this.emitHud();
    return true;
  }

  public repairFullShip(): boolean {
    const spec = SHIP_SPECS[this.shipId];
    const anyDamaged =
      this.hull < spec.stats.maxHull - 0.5 ||
      this.shipDamage.structuralIntegrity < 99.5 ||
      this.shipDamage.overallLevel !== 'NOMINAL' ||
      Object.values(this.shipDamage.modules).some((v) => v < 99.5);
    if (!anyDamaged) return false;
    this.hull = spec.stats.maxHull;
    this.shield = spec.stats.maxShield;
    this.shipDamage = createInitialShipDamageState(this.shipId);
    this.detachedVisualParts.clear();
    this.playerModel.setDetachedParts(this.detachedVisualParts);
    this.flight.angularVelocity = {
      x: this.flight.angularVelocity.x * 0.2,
      y: this.flight.angularVelocity.y * 0.2,
      z: this.flight.angularVelocity.z * 0.2,
    };
    this.rapierWorld?.teleport(
      this.flight.position,
      this.flight.velocity,
      this.flight.quaternion,
      this.flight.angularVelocity
    );
    this.sound.playDiscovery();
    this.pushEvent('FULL NANITE RESTORATION · 100%', 'discovery');
    this.emitHud();
    return true;
  }

  /**
   * Synchronizes the player's actual 3D detachable spacecraft sub-assemblies (wings, tail fins,
   * engine nacelles, weapons, nose armor) against live component health.
   * - When a component drops below its shear threshold, the REAL 3D part is cloned at its exact
   *   world position & orientation, launched away with conserved ship momentum + tumbling spin,
   *   and hidden on the ship to reveal a glowing jagged charred fracture stump!
   * - When repaired back above threshold, the real 3D part seamlessly reattaches to the ship!
   */
  private syncDetachedPlayerParts(
    spawnNewDebris: boolean,
    impactNormal?: { x: number; y: number; z: number }
  ) {
    const m = this.shipDamage.modules;
    const portEngHp = this.shipDamage.portEngineHealth ?? m.mainEngines ?? 100;
    const stbdEngHp = this.shipDamage.starboardEngineHealth ?? m.mainEngines ?? 100;
    const leftWingHp = m.leftWing ?? 100;
    const rightWingHp = m.rightWing ?? 100;
    const tailHp = m.stabilizer ?? 100;
    const wepHp = m.weapons ?? 100;
    const noseHp = Math.min(m.cockpit ?? 100, m.sensorsTargeting ?? 100);

    const shouldBeDetached: Record<DetachablePartId, boolean> = {
      leftWing: this.detachedVisualParts.has('leftWing') ? leftWingHp < 34 : leftWingHp <= 28,
      rightWing: this.detachedVisualParts.has('rightWing') ? rightWingHp < 34 : rightWingHp <= 28,
      leftTail: this.detachedVisualParts.has('leftTail') ? tailHp < 36 : tailHp <= 32,
      rightTail: this.detachedVisualParts.has('rightTail') ? tailHp < 24 : tailHp <= 18,
      portEngine: this.detachedVisualParts.has('portEngine') ? portEngHp < 28 : portEngHp <= 22,
      starboardEngine: this.detachedVisualParts.has('starboardEngine') ? stbdEngHp < 28 : stbdEngHp <= 22,
      leftWeapon: this.detachedVisualParts.has('leftWeapon') ? wepHp < 32 && leftWingHp < 34 : wepHp <= 25 || leftWingHp <= 28,
      rightWeapon: this.detachedVisualParts.has('rightWeapon') ? wepHp < 32 && rightWingHp < 34 : wepHp <= 25 || rightWingHp <= 28,
      noseArmor: this.detachedVisualParts.has('noseArmor') ? noseHp < 26 : noseHp <= 20,
    };

    const newlyDetached: DetachablePartId[] = [];
    for (const partId of this.playerModel.detachablePartIds) {
      const wantOff = Boolean(shouldBeDetached[partId]);
      const wasOff = this.detachedVisualParts.has(partId);
      if (wantOff && !wasOff) {
        newlyDetached.push(partId);
      } else if (!wantOff && wasOff) {
        this.detachedVisualParts.delete(partId);
      }
    }

    if (newlyDetached.length > 0 && spawnNewDebris) {
      const shipQuat = this.playerModel.root.quaternion;
      const partLabels: Record<DetachablePartId, string> = {
        leftWing: 'LEFT WING',
        rightWing: 'RIGHT WING',
        leftTail: 'PORT TAIL FIN',
        rightTail: 'STARBOARD TAIL FIN',
        portEngine: 'PORT THRUSTER',
        starboardEngine: 'STARBOARD THRUSTER',
        leftWeapon: 'PORT CANNON',
        rightWeapon: 'STARBOARD CANNON',
        noseArmor: 'NOSE PROW ARMOR',
      };
      for (let i = 0; i < newlyDetached.length; i++) {
        const partId = newlyDetached[i];
        const cloned = this.playerModel.cloneDetachablePart(partId);
        this.detachedVisualParts.add(partId);
        if (cloned) {
          const outWorld = cloned.localOutwardDir.clone().applyQuaternion(shipQuat).normalize();
          const sepSpeed = 10.5 + (i % 3) * 3.8 + Math.random() * 4.5;
          const nxKick = impactNormal ? impactNormal.x * 5.5 : 0;
          const nyKick = impactNormal ? impactNormal.y * 5.5 : 0;
          const nzKick = impactNormal ? impactNormal.z * 5.5 : 0;
          const vx = this.flight.velocity.x * 0.92 + outWorld.x * sepSpeed + nxKick;
          const vy = this.flight.velocity.y * 0.92 + outWorld.y * sepSpeed + nyKick;
          const vz = this.flight.velocity.z * 0.92 + outWorld.z * sepSpeed + nzKick;
          const spinSign = i % 2 === 0 ? 1 : -1;
          this.effects.spawnRealPartDebris(
            cloned.mesh,
            cloned.worldPos,
            cloned.worldQuat,
            vx,
            vy,
            vz,
            spinSign * (1.15 + Math.random() * 1.4),
            -spinSign * (0.95 + Math.random() * 1.3),
            spinSign * (1.35 + Math.random() * 1.5),
            cloned.massKg,
            cloned.dragCoeff
          );
          // Shear flash + spark shower right at the snapped structural seam
          this.effects.spawnLocalizedSubsystemEffect(
            cloned.worldPos.x,
            cloned.worldPos.y,
            cloned.worldPos.z,
            this.flight.velocity.x,
            this.flight.velocity.y,
            this.flight.velocity.z,
            'impact-sparks',
            this.elapsedTime + i * 1.7
          );
          if (i === 0) {
            this.pushEvent(`${partLabels[partId]} SHEARED OFF!`, 'warning');
          }
        }
      }
    } else if (newlyDetached.length > 0) {
      for (const partId of newlyDetached) {
        this.detachedVisualParts.add(partId);
      }
    }

    this.playerModel.setDetachedParts(this.detachedVisualParts);
  }

  /**
   * Launches real cloned 3D spacecraft parts (wings, tail fins, engine nacelles, nose)
   * when any spacecraft (player or combat drone) suffers catastrophic structural breakup.
   */
  private spawnRealModelBreakup(
    model: SpaceshipBuildResult,
    shipVel: { x: number; y: number; z: number },
    alreadyDetached?: ReadonlySet<DetachablePartId>,
    maxParts = 5
  ) {
    const shipQuat = model.root.quaternion;
    let spawned = 0;
    for (const partId of model.detachablePartIds) {
      if (spawned >= maxParts) break;
      if (alreadyDetached?.has(partId)) continue;
      const cloned = model.cloneDetachablePart(partId);
      if (!cloned) continue;
      const outWorld = cloned.localOutwardDir.clone().applyQuaternion(shipQuat).normalize();
      const sepSpeed = 14 + Math.random() * 14;
      this.effects.spawnRealPartDebris(
        cloned.mesh,
        cloned.worldPos,
        cloned.worldQuat,
        shipVel.x + outWorld.x * sepSpeed,
        shipVel.y + outWorld.y * sepSpeed,
        shipVel.z + outWorld.z * sepSpeed,
        (Math.random() - 0.5) * 4.2,
        (Math.random() - 0.5) * 4.2,
        (Math.random() - 0.5) * 4.2,
        cloned.massKg,
        cloned.dragCoeff
      );
      spawned++;
    }
  }

  public getActiveSystem(): PlanetarySystemConfig {
    return this.planetarySystem;
  }

  public loadPlanetarySystem(seed: number): PlanetarySystemConfig {
    const cleanSeed = Math.max(1, Math.floor(Math.abs(seed)) || DEFAULT_PLANETARY_SYSTEM.seed);
    const nextSystem = generatePlanetarySystem(cleanSeed);
    this.scene.remove(this.planetManager.group);
    this.planetManager.dispose();

    const maxAniso = this.renderer.capabilities.getMaxAnisotropy();
    this.planetarySystem = nextSystem;
    this.planetManager = new PlanetManager(
      this.planetarySystem.planets,
      this.spaceEnv.sunDirection,
      this.settings.quality,
      maxAniso
    );
    this.scene.add(this.planetManager.group);

    // Warp near the new star system's primary habitable or innermost major planet
    const primaryPlanet =
      nextSystem.planets.find((p) => !p.isMoon && (p.hasOcean || p.hasVegetation)) ||
      nextSystem.planets.find((p) => !p.isMoon) ||
      nextSystem.planets[0];

    if (primaryPlanet) {
      this.warpNearPlanet(primaryPlanet.id);
    }
    this.pushEvent(
      `CHARGED HYPERDRIVE · ${nextSystem.name.toUpperCase()} (SEED ${cleanSeed})`,
      'discovery'
    );
    this.emitHud();
    return nextSystem;
  }

  public setShipForTest(shipId: ShipId) {
    this.setLoadout(shipId, this.liveryId, this.callsign);
  }

  public getTelemetryForTest() {
    let activePlayerProjectiles = 0;
    for (const pr of this.effects.projectiles) {
      if (pr.active && pr.isPlayer) activePlayerProjectiles++;
    }
    const spec = SHIP_SPECS[this.shipId];
    return {
      phase: this.phase,
      flightMode: this.settings.flightMode,
      shipId: this.shipId,
      shipMass: spec.stats.mass,
      rapierReady: Boolean(this.rapierWorld),
      rapierObstacles: this.rapierWorld?.getObstacleCount() ?? 0,
      speed: Math.round(this.flight.speed),
      visualBankDeg: Number(this.bankingState.angleDeg.toFixed(1)),
      visualRootZ: Number(this.playerModel.visualRoot.position.z.toFixed(4)),
      cameraFov: Number(this.camera.fov.toFixed(1)),
      cameraDistance: Number(this.chaseCamState.distance.toFixed(2)),
      altitude: Math.round(this.flight.surfaceAltitude),
      inAtmosphere: this.flight.inAtmosphere,
      atmospherePct: Math.round(this.flight.atmosphereFactor * 100),
      gravityPull: Number(this.flight.gravityPull.toFixed(2)),
      sideslipDeg: Number((((this.flight.sideslipRad ?? 0) * 180) / Math.PI).toFixed(2)),
      aoaDeg: Number((((this.flight.aoaRad ?? 0) * 180) / Math.PI).toFixed(2)),
      onGround: Boolean(this.flight.surfaceTouchdown),
      gearCompressionPct: Math.round((this.flight.gearCompressionRatio ?? 0) * 100),
      nearestPlanetId: this.flight.nearestPlanetId,
      velocity: {
        x: Number(this.flight.velocity.x.toFixed(2)),
        y: Number(this.flight.velocity.y.toFixed(2)),
        z: Number(this.flight.velocity.z.toFixed(2)),
      },
      orbitalState: this.flight.orbitalState,
      trajectoryPrediction: this.lastTrajectorySummary,
      circularOrbitSpeed: Math.round(this.flight.circularOrbitSpeed),
      escapeVelocity: Math.round(this.flight.escapeVelocity),
      reentryHeat: Math.round(this.flight.reentryHeat * 100),
      overOcean: this.flight.overOcean,
      overLava: this.flight.overLava,
      pressureAtm: Number((this.flight.pressureAtm ?? 0).toFixed(3)),
      dynamicPressureKpa: Number((this.flight.dynamicPressureKpa ?? 0).toFixed(2)),
      airDensityKgM3: Number((this.flight.airDensityKgM3 ?? 0).toFixed(4)),
      ambientTempK: Math.round(this.flight.ambientTempK ?? 0),
      windSpeedMs: Number((this.flight.windSpeedMs ?? 0).toFixed(2)),
      cloudImmersion: Number((this.flight.cloudImmersion ?? 0).toFixed(3)),
      activeCloudLayerName: this.flight.activeCloudLayerName ?? null,
      visibilityMeters: Math.round(this.flight.visibilityMeters ?? 999999),
      atmosphereCategory: this.flight.atmosphereCategory ?? 'Airless Vacuum',
      plasmaEntryColor: this.flight.plasmaEntryColor ?? '#ff8c2e',
      pressureStress: Number((this.flight.pressureStress ?? 0).toFixed(3)),
      linearMomentum: this.flight.linearMomentum
        ? {
            x: Math.round(this.flight.linearMomentum.x),
            y: Math.round(this.flight.linearMomentum.y),
            z: Math.round(this.flight.linearMomentum.z),
          }
        : undefined,
      airflowDirBody: this.flight.airflowDirBody
        ? {
            x: Number(this.flight.airflowDirBody.x.toFixed(3)),
            y: Number(this.flight.airflowDirBody.y.toFixed(3)),
            z: Number(this.flight.airflowDirBody.z.toFixed(3)),
          }
        : undefined,
      hull: Math.round(this.hull),
      shield: Math.round(this.shield),
      weaponHeat: Math.round(this.weaponHeat),
      activePlayerProjectiles,
      systemSeed: this.planetarySystem.seed,
      systemName: this.planetarySystem.name,
      planetCount: this.planetarySystem.planets.length,
      activeVegetationCount: this.planetManager.getActiveVegetationCount(),
      shipDamage: buildShipDamageHudSnapshot(this.shipDamage),
    };
  }

  public warpNearPlanet(planetId: string) {
    const planet = this.planetarySystem.planets.find((p) => p.id === planetId);
    if (!planet) return;
    const atmoProfile = getPlanetAtmosphereProfile(planet);
    // Place on the sunlit side (aligned with sunDirection ~ [0.68, 0.36, 0.64])
    const dirX = 0.56;
    const dirY = 0.44;
    const dirZ = 0.70;
    const len = Math.hypot(dirX, dirY, dirZ);
    const nx = dirX / len;
    const ny = dirY / len;
    const nz = dirZ / len;

    const probePos = {
      x: planet.position[0] + nx * (planet.radius + 50),
      y: planet.position[1] + ny * (planet.radius + 50),
      z: planet.position[2] + nz * (planet.radius + 50),
    };
    const fields = evaluateCelestialFields(probePos, [planet], undefined, this.elapsedTime);
    // Drop below the lowest cloud deck on atmospheric worlds so terrain & oceans are crystal clear,
    // or into crisp low orbital flight over airless worlds!
    const lowestCloudBase =
      atmoProfile.hasAtmosphere && atmoProfile.cloudLayers.length > 0
        ? atmoProfile.cloudLayers[0].altitudeMin
        : Math.max(180, (planet.atmosphereRadius - planet.radius) * 0.24);
    const atmoDepth = atmoProfile.hasAtmosphere
      ? Math.max(135, Math.min(lowestCloudBase * 0.62, (planet.atmosphereRadius - planet.radius) * 0.24))
      : Math.max(180, planet.terrainHeight * 2.4 + 120);
    const orbitRadius = fields.surfaceRadius + atmoDepth;

    const px = planet.position[0] + nx * orbitRadius;
    const py = planet.position[1] + ny * orbitRadius;
    const pz = planet.position[2] + nz * orbitRadius;

    // Orient ship horizontally skimming across the sunlit planet horizon & terrain
    const up = _v1.set(nx, ny, nz);
    const tangent = _v2.set(-nz, 0, nx).normalize();
    const forward = _v3.copy(tangent).normalize();
    _m1.lookAt(_v4.set(0, 0, 0), forward, up);
    _q1.setFromRotationMatrix(_m1);

    this.flight.position = { x: px, y: py, z: pz };
    this.flight.velocity = {
      x: forward.x * 115,
      y: forward.y * 115,
      z: forward.z * 115,
    };
    this.flight.quaternion = { x: _q1.x, y: _q1.y, z: _q1.z, w: _q1.w };
    this.flight.angularVelocity = { x: 0, y: 0, z: 0 };
    this.flight.nearestPlanetId = planet.id;
    this.flight.inAtmosphere = atmoProfile.hasAtmosphere;
    this.flight.atmosphereFactor = atmoProfile.hasAtmosphere ? 0.62 : 0;
    this.flight.reentryHeat = 0;
    this.flight.cloudImmersion = 0;
    this.flight.activeCloudLayerName = null;
    this.flight.surfaceAltitude = atmoDepth;
    this.flight.cruiseThrottleSlider = 0;
    this.touchInput.throttleSlider = 0;

    this.rapierWorld?.teleport(
      this.flight.position,
      this.flight.velocity,
      this.flight.quaternion,
      this.flight.angularVelocity
    );
    this.physicsAccum = 0;
    this.bankingState = createInitialBankingState();
    this.chaseCamState = createInitialChaseCameraState(this.flight.position, this.flight.quaternion);
    this.pushEvent(
      atmoProfile.hasAtmosphere
        ? `Atmospheric Entry · ${planet.name}`
        : `Low Vacuum Approach · ${planet.name}`,
      'discovery'
    );
    this.sound.playDiscovery();
    this.emitHud();
  }

  public enterCloudLayerForTest(planetId: string) {
    const planet = this.planetarySystem.planets.find((p) => p.id === planetId);
    if (!planet) return;
    const atmoProfile = getPlanetAtmosphereProfile(planet);
    if (!atmoProfile.hasAtmosphere || atmoProfile.cloudLayers.length === 0) {
      this.warpNearPlanet(planetId);
      return;
    }

    const layer = atmoProfile.cloudLayers[0];
    const midAlt = 0.5 * (layer.altitudeMin + layer.altitudeMax);
    const targetRadius = planet.radius + midAlt;

    // Sample sunlit unit directions around the day hemisphere to locate a dense cloud bank
    let bestDir = new THREE.Vector3(0.56, 0.44, 0.70).normalize();
    let bestImmersion = -1;
    for (let i = 0; i < 24; i++) {
      const a = (i / 24) * Math.PI * 2;
      const cand = new THREE.Vector3(
        0.58 + Math.cos(a) * 0.32,
        0.38 + Math.sin(a) * 0.28,
        0.66 + Math.sin(a * 1.7) * 0.26
      ).normalize();
      const testPos = {
        x: planet.position[0] + cand.x * targetRadius,
        y: planet.position[1] + cand.y * targetRadius,
        z: planet.position[2] + cand.z * targetRadius,
      };
      const f = evaluateCelestialFields(testPos, [planet], undefined, this.elapsedTime);
      if (f.cloudImmersion > bestImmersion) {
        bestImmersion = f.cloudImmersion;
        bestDir = cand;
        if (bestImmersion > 0.55) break;
      }
    }

    const px = planet.position[0] + bestDir.x * targetRadius;
    const py = planet.position[1] + bestDir.y * targetRadius;
    const pz = planet.position[2] + bestDir.z * targetRadius;

    const up = _v1.copy(bestDir);
    const forward = _v2.set(-bestDir.z, 0, bestDir.x).normalize();
    _m1.lookAt(_v4.set(0, 0, 0), forward, up);
    _q1.setFromRotationMatrix(_m1);

    this.flight.position = { x: px, y: py, z: pz };
    this.flight.velocity = {
      x: forward.x * 85,
      y: forward.y * 85,
      z: forward.z * 85,
    };
    this.flight.quaternion = { x: _q1.x, y: _q1.y, z: _q1.z, w: _q1.w };
    this.flight.angularVelocity = { x: 0, y: 0, z: 0 };
    this.flight.nearestPlanetId = planet.id;
    this.flight.reentryHeat = 0;
    this.flight.cruiseThrottleSlider = 0.28;
    this.touchInput.throttleSlider = 0.28;

    this.rapierWorld?.teleport(
      this.flight.position,
      this.flight.velocity,
      this.flight.quaternion,
      this.flight.angularVelocity
    );
    this.physicsAccum = 0;
    this.bankingState = createInitialBankingState();
    this.chaseCamState = createInitialChaseCameraState(this.flight.position, this.flight.quaternion);
    this.pushEvent(`Cloud Deck Entry · ${layer.name}`, 'discovery');
    this.emitHud();
  }

  public enterReentryDiveForTest(planetId: string, speed = 355, aoaPitchDeg = 18) {
    const planet = this.planetarySystem.planets.find((p) => p.id === planetId);
    if (!planet) return;
    const atmoProfile = getPlanetAtmosphereProfile(planet);
    const dir = new THREE.Vector3(0.58, 0.44, 0.68).normalize();
    const atmoThick = Math.max(220, planet.atmosphereRadius - planet.radius);
    const entryAlt = atmoProfile.hasAtmosphere
      ? Math.max(220, atmoThick * 0.34)
      : Math.max(260, planet.terrainHeight * 2.5 + 180);
    const entryRadius = planet.radius + entryAlt;

    const px = planet.position[0] + dir.x * entryRadius;
    const py = planet.position[1] + dir.y * entryRadius;
    const pz = planet.position[2] + dir.z * entryRadius;

    // Velocity descends shallowly (-14 deg flight path) through sunlit atmosphere
    const up = _v1.copy(dir);
    const tangent = _v2.set(-dir.z, 0, dir.x).normalize();
    const diveDir = _v3
      .copy(tangent)
      .multiplyScalar(0.95)
      .addScaledVector(up, -0.30)
      .normalize();

    // Ship nose pitched UP by aoaPitchDeg relative to velocity vector for dramatic belly + leading-edge compression
    const right = new THREE.Vector3().crossVectors(diveDir, up).normalize();
    const noseDir = diveDir
      .clone()
      .applyAxisAngle(right, (aoaPitchDeg * Math.PI) / 180)
      .normalize();
    const shipUp = new THREE.Vector3().crossVectors(right, noseDir).normalize();
    _m1.lookAt(_v4.set(0, 0, 0), noseDir, shipUp);
    _q1.setFromRotationMatrix(_m1);

    this.flight.position = { x: px, y: py, z: pz };
    this.flight.velocity = {
      x: diveDir.x * speed,
      y: diveDir.y * speed,
      z: diveDir.z * speed,
    };
    this.flight.quaternion = { x: _q1.x, y: _q1.y, z: _q1.z, w: _q1.w };
    this.flight.angularVelocity = { x: 0, y: 0, z: 0 };
    this.flight.nearestPlanetId = planet.id;
    this.flight.cruiseThrottleSlider = 0.65;
    this.touchInput.throttleSlider = 0.65;

    this.rapierWorld?.teleport(
      this.flight.position,
      this.flight.velocity,
      this.flight.quaternion,
      this.flight.angularVelocity
    );
    this.physicsAccum = 0;
    this.orbitPredictAccum = 1;
    this.bankingState = createInitialBankingState();
    this.chaseCamState = createInitialChaseCameraState(this.flight.position, this.flight.quaternion);
    this.pushEvent(`Hypersonic Atmospheric Entry · ${planet.name}`, 'warning');
    this.emitHud();
  }

  public landOnPlanetSurface(planetId: string) {
    const planet = this.planetarySystem.planets.find((p) => p.id === planetId);
    if (!planet) return;
    const dirX = 0.56;
    const dirY = 0.44;
    const dirZ = 0.70;
    const len = Math.hypot(dirX, dirY, dirZ);
    const nx = dirX / len;
    const ny = dirY / len;
    const nz = dirZ / len;

    // Sample exact terrain surface radius at this unit normal via evaluateCelestialFields
    const probePos = {
      x: planet.position[0] + nx * (planet.radius + 50),
      y: planet.position[1] + ny * (planet.radius + 50),
      z: planet.position[2] + nz * (planet.radius + 50),
    };
    const fields = evaluateCelestialFields(probePos, [planet]);
    const touchdownRadius = fields.surfaceRadius + 5.2;

    const px = planet.position[0] + nx * touchdownRadius;
    const py = planet.position[1] + ny * touchdownRadius;
    const pz = planet.position[2] + nz * touchdownRadius;

    const up = _v1.set(nx, ny, nz);
    const forward = _v2.set(-nz, 0, nx).normalize();
    const right = _v3.crossVectors(forward, up).normalize();
    _m1.lookAt(_v4.set(0, 0, 0), forward, up);
    _q1.setFromRotationMatrix(_m1);

    // Give initial forward rollout (28 m/s) + sideways skid (18 m/s) + gentle downward sink (-3 m/s)
    this.flight.position = { x: px, y: py, z: pz };
    this.flight.velocity = {
      x: forward.x * 28 + right.x * 18 - nx * 3,
      y: forward.y * 28 + right.y * 18 - ny * 3,
      z: forward.z * 28 + right.z * 18 - nz * 3,
    };
    this.flight.quaternion = { x: _q1.x, y: _q1.y, z: _q1.z, w: _q1.w };
    this.flight.angularVelocity = { x: 0, y: 0, z: 0 };
    this.flight.nearestPlanetId = planet.id;
    this.flight.cruiseThrottleSlider = 0;
    this.touchInput.throttleSlider = 0;

    this.rapierWorld?.teleport(
      this.flight.position,
      this.flight.velocity,
      this.flight.quaternion,
      this.flight.angularVelocity
    );
    this.physicsAccum = 0;
    this.bankingState = createInitialBankingState();
    this.chaseCamState = createInitialChaseCameraState(this.flight.position, this.flight.quaternion);
    this.pushEvent(`Surface Touchdown · ${planet.name}`, 'discovery');
    this.emitHud();
  }

  public stepPhysicsForTest(frames = 60, dt = 1 / 30) {
    const spec = SHIP_SPECS[this.shipId];
    let lastInput = this.sampleFlightInput();
    for (let i = 0; i < frames; i++) {
      if (this.testTurnOverride) {
        this.testTurnOverride.timer -= dt;
        if (this.testTurnOverride.timer <= 0) this.testTurnOverride = null;
      }
      lastInput = this.sampleFlightInput();
      this.flight = stepFlightPhysics(
        this.flight,
        lastInput,
        spec.stats,
        this.planetarySystem.planets,
        dt,
        this.rapierWorld,
        this.elapsedTime
      );
      this.elapsedTime += dt;
    }

    // Immediately synchronize ship transform, reentry thermal shaders, chase camera & volumetric clouds
    this.playerModel.root.position.set(
      this.flight.position.x,
      this.flight.position.y,
      this.flight.position.z
    );
    this.playerModel.root.quaternion.set(
      this.flight.quaternion.x,
      this.flight.quaternion.y,
      this.flight.quaternion.z,
      this.flight.quaternion.w
    );
    this.playerModel.root.updateMatrixWorld(true);
    this.playerModel.updateAnimation(
      this.elapsedTime,
      lastInput.brake ? 0 : this.flight.thrusterOutput,
      this.flight.isBoosting,
      lastInput.roll - lastInput.strafeX * 0.4,
      lastInput.pitch,
      this.bankingState.angleRad,
      this.weaponMuzzleFlash,
      this.flight.reentryHeat,
      {
        mainSpool: this.flight.thrusterOutput,
        retroSpool: this.flight.retroThrusterOutput,
        plumeExpansionRatio: this.flight.plumeExpansionRatio,
        machDiamondIntensity: this.flight.machDiamondIntensity,
        aoaRad: this.flight.aoaRad,
        sideslipRad: this.flight.sideslipRad,
        structuralHeat: this.flight.structuralHeat,
        airflowDirBody: this.flight.airflowDirBody,
        plasmaColorHex: this.flight.plasmaEntryColor,
        brakeHeld: lastInput.brake,
        damageState: this.shipDamage,
      }
    );

    this.chaseCamState = createInitialChaseCameraState(this.flight.position, this.flight.quaternion);
    this.camPos.set(
      this.chaseCamState.position.x,
      this.chaseCamState.position.y,
      this.chaseCamState.position.z
    );
    this.camLook.set(
      this.chaseCamState.lookAt.x,
      this.chaseCamState.lookAt.y,
      this.chaseCamState.lookAt.z
    );
    this.camera.position.copy(this.camPos);
    const upVec = _v3.copy(_upLocal).applyQuaternion(this.playerModel.root.quaternion);
    this.camera.up.copy(upVec);
    this.camera.lookAt(this.camLook);
    this.camera.updateMatrixWorld();

    const nearestPlanet = this.planetManager.getPlanetById(this.flight.nearestPlanetId);
    const atmoColor = nearestPlanet ? _atmoColor.set(nearestPlanet.atmosphereColor) : null;
    if (nearestPlanet) {
      _planetUp
        .set(
          this.camera.position.x - nearestPlanet.position[0],
          this.camera.position.y - nearestPlanet.position[1],
          this.camera.position.z - nearestPlanet.position[2]
        )
        .normalize();
    } else {
      _planetUp.set(0, 1, 0);
    }
    this.spaceEnv.update(
      this.camera.position,
      this.elapsedTime,
      atmoColor,
      this.flight.atmosphereFactor,
      _planetUp,
      {
        cloudImmersion: this.flight.cloudImmersion ?? 0,
        cloudColorHex: this.flight.activeCloudColor ?? undefined,
        visibilityMeters: this.flight.visibilityMeters ?? 999999,
        windVelocity: this.flight.windVelocity,
        cameraQuaternion: this.camera.quaternion,
      }
    );
    this.planetManager.update(this.elapsedTime, dt, this.camera);
    this.emitHud();
  }

  public pushEvent(text: string, tone: CombatEventBanner['tone']) {
    this.recentEvent = { id: this.eventSeq++, text, tone };
    this.recentEventTimer = 3.8;
  }

  private handlePlayerDefeat(reason: string) {
    this.effects.spawnExplosion(
      this.flight.position.x,
      this.flight.position.y,
      this.flight.position.z,
      28,
      '#ff6b1a',
      '#38d9ff'
    );
    // Launch real 3D cloned ship sections (wings, tail fins, engine nacelles) + small torn-armor shrapnel!
    this.spawnRealModelBreakup(this.playerModel, this.flight.velocity, this.detachedVisualParts, 6);
    for (const partId of this.playerModel.detachablePartIds) {
      this.detachedVisualParts.add(partId);
    }
    this.playerModel.setDetachedParts(this.detachedVisualParts);

    const liv = LIVERY_SPECS[this.liveryId];
    const breakupPieces = generateSpacecraftBreakupDebris({
      shipId: this.shipId,
      damageState: this.shipDamage,
      shipPosition: this.flight.position,
      shipVelocity: this.flight.velocity,
      shipQuat: this.flight.quaternion,
      seed: Math.round(this.elapsedTime * 100) + 17,
    });
    for (const piece of breakupPieces) {
      const hex =
        piece.colorHint === 'accent'
          ? liv?.emissiveCore || '#38e8ff'
          : piece.colorHint === 'dark'
          ? liv?.hullSecondary || '#1e293b'
          : liv?.hullPrimary || '#cbd5e1';
      this.effects.spawnDetachedHullPiece(
        piece.position.x,
        piece.position.y,
        piece.position.z,
        piece.velocity.x,
        piece.velocity.y,
        piece.velocity.z,
        piece.angularVelocity.x,
        piece.angularVelocity.y,
        piece.angularVelocity.z,
        piece.scale * 0.55,
        hex,
        piece.geometryKind,
        piece.massKg,
        piece.dragCoeff
      );
    }
    this.sound.playExplosion();
    if (this.mode === 'open-world') {
      // NEVER automatically respawn in Open World! Leave spacecraft physically disabled / adrift
      // so the pilot can perform Field Emergency Repair, Stabilize, or request an Emergency Tow.
      this.hull = Math.max(1, this.hull);
      this.shipDamage = {
        ...this.shipDamage,
        overallLevel: 'DISABLED',
        overallStage: 4,
        disabled: true,
        modules: {
          ...this.shipDamage.modules,
          mainEngines: 0,
          secondaryEngines: 0,
        },
      };
      this.pushEvent(`${reason} · SHIP DISABLED (PRESS [X] FIELD REPAIR)`, 'warning');
      this.emitHud();
    } else {
      this.playerDeaths += 1;
      this.callbacks.onProgressionReward(0, 0, 0, 1);
      this.pushEvent(reason, 'warning');
      this.matchOutcome = 'defeat';
      this.setPhase('gameover');
    }
  }

  private bindInputListeners() {
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('mousemove', this.onMouseMove);
    window.addEventListener('mousedown', this.onMouseDown);
    window.addEventListener('mouseup', this.onMouseUp);
    window.addEventListener('blur', this.onWindowBlur);
    document.addEventListener('visibilitychange', this.onVisibilityChange);
    document.addEventListener('pointerlockchange', this.onPointerLockChange);
    // Optional non-interfering camera orbit on empty canvas space (touch drag or right-mouse drag)
    this.renderer.domElement.addEventListener('pointerdown', this.onCanvasPointerDown);
    this.renderer.domElement.addEventListener('pointermove', this.onCanvasPointerMove);
    this.renderer.domElement.addEventListener('pointerup', this.onCanvasPointerUp);
    this.renderer.domElement.addEventListener('pointercancel', this.onCanvasPointerUp);
    this.renderer.domElement.addEventListener('contextmenu', this.onCanvasContextMenu);
  }

  private onCanvasContextMenu = (e: MouseEvent) => {
    if (this.phase === 'playing') e.preventDefault();
  };

  private onCanvasPointerDown = (e: PointerEvent) => {
    if (this.phase !== 'playing' || e.target !== this.renderer.domElement) return;
    // Touch drag on open viewport OR right/middle mouse drag orbits the camera cleanly without interfering with HUD
    const wantsOrbit = e.pointerType === 'touch' || e.button === 2 || e.button === 1;
    if (!wantsOrbit || this.orbitPointerId !== null) return;
    this.orbitPointerId = e.pointerId;
    this.orbitLastX = e.clientX;
    this.orbitLastY = e.clientY;
    try {
      this.renderer.domElement.setPointerCapture(e.pointerId);
    } catch {
      // Ignore synthetic pointer capture rejection
    }
  };

  private onCanvasPointerMove = (e: PointerEvent) => {
    if (this.orbitPointerId !== e.pointerId) return;
    const dx = e.clientX - this.orbitLastX;
    const dy = e.clientY - this.orbitLastY;
    this.orbitLastX = e.clientX;
    this.orbitLastY = e.clientY;
    const camSens = this.settings.cameraSensitivity ?? 1.0;
    this.orbitDeltaYaw -= dx * 0.0052 * camSens;
    this.orbitDeltaPitch -= dy * 0.0044 * camSens;
  };

  private onCanvasPointerUp = (e: PointerEvent) => {
    if (this.orbitPointerId !== e.pointerId) return;
    this.orbitPointerId = null;
  };

  private onKeyDown = (e: KeyboardEvent) => {
    const target = e.target as HTMLElement | null;
    if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) {
      return;
    }

    const code = e.code;
    if (this.phase === 'playing') {
      if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(code)) {
        e.preventDefault();
      }
      if (code === 'KeyL' && !e.repeat) {
        this.settings.autoLevel = !this.settings.autoLevel;
        this.pushEvent(`Auto-Level Assist ${this.settings.autoLevel ? 'Enabled' : 'Disabled'}`, 'info');
        this.emitHud();
      }
      if (code === 'KeyV' && !e.repeat) {
        this.toggleFlightMode();
      }
      if (code === 'KeyX' && !e.repeat) {
        this.triggerFieldRepair();
      }
    }
    this.keys.add(code);
  };

  private onKeyUp = (e: KeyboardEvent) => {
    this.keys.delete(e.code);
  };

  private onMouseMove = (e: MouseEvent) => {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const nx = ((e.clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1;
    const ny = ((e.clientY - rect.top) / Math.max(1, rect.height)) * 2 - 1;
    this.titleMouseX = THREE.MathUtils.clamp(nx, -1, 1);
    this.titleMouseY = THREE.MathUtils.clamp(ny, -1, 1);

    if (this.phase !== 'playing') return;

    if (this.pointerLocked) {
      const sens = 0.0052 * this.settings.mouseSensitivity;
      this.mouseSteerX = THREE.MathUtils.clamp(this.mouseSteerX + e.movementX * sens, -1, 1);
      this.mouseSteerY = THREE.MathUtils.clamp(this.mouseSteerY + e.movementY * sens, -1, 1);
    } else if (e.buttons & 1) {
      this.mouseSteerX = THREE.MathUtils.clamp(nx * 0.9 * this.settings.mouseSensitivity, -1, 1);
      this.mouseSteerY = THREE.MathUtils.clamp(ny * 0.9 * this.settings.mouseSensitivity, -1, 1);
    }
  };

  private onMouseDown = (e: MouseEvent) => {
    if (e.target !== this.renderer.domElement) return;
    if (this.phase === 'playing') {
      this.sound.unlock();
      if (e.button === 0) {
        this.mouseDown = true;
      }
    }
  };

  private onMouseUp = (e: MouseEvent) => {
    if (e.button === 0) this.mouseDown = false;
  };

  private onPointerLockChange = () => {
    this.pointerLocked = document.pointerLockElement === this.renderer.domElement;
  };

  private onWindowBlur = () => {
    this.keys.clear();
    this.mouseDown = false;
    this.orbitPointerId = null;
    this.mouseSteerX = 0;
    this.mouseSteerY = 0;
  };

  private onVisibilityChange = () => {
    if (document.hidden) {
      this.keys.clear();
      this.mouseDown = false;
      this.orbitPointerId = null;
    }
  };

  private onContextLost = (e: Event) => {
    e.preventDefault();
  };

  private handleResize() {
    if (this.destroyed) return;
    const w = Math.max(1, this.container.clientWidth || window.innerWidth);
    const h = Math.max(1, this.container.clientHeight || window.innerHeight);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
    if (this.bloomPass) {
      this.bloomPass.setSize(Math.max(1, Math.round(w * 0.5)), Math.max(1, Math.round(h * 0.5)));
    }
    if (this.composer) {
      this.composer.setSize(w, h);
      this.composer.render();
    } else {
      this.renderer.render(this.scene, this.camera);
    }
  }

  private sampleFlightInput(): FlightInput {
    const joySens = this.settings.joystickSensitivity ?? 1.0;

    // 1. Longitudinal thrust (Forward / Backward) — controlled by keyboard W/S + independent Throttle slider
    let throttle = 0;
    if (this.keys.has('KeyW')) throttle += 1;
    if (this.keys.has('KeyS')) throttle -= 1;

    // 2. Lateral 6DOF strafing (Left / Right) — decoupled from yaw for true space maneuvering
    let strafeX = 0;
    if (this.keys.has('KeyD')) strafeX += 1;
    if (this.keys.has('KeyA')) strafeX -= 1;

    // 3. Vertical 6DOF RCS thrusters (Ascend / Descend)
    let strafeY = 0;
    if (this.keys.has('KeyR')) strafeY += 1;
    if (this.keys.has('KeyF')) strafeY -= 1;

    // 4. Yaw rotation (Left / Right) — Left joystick horizontal axis + Arrows + Mouse
    let yaw = 0;
    if (this.keys.has('ArrowLeft')) yaw += 1;
    if (this.keys.has('ArrowRight')) yaw -= 1;
    if (Math.abs(this.touchInput.lookX) > 0.03) yaw -= this.touchInput.lookX * joySens;
    yaw -= this.mouseSteerX;

    // 5. Pitch rotation (Up / Down) — Left joystick vertical axis + Arrows + Mouse
    let pitch = 0;
    if (this.keys.has('ArrowUp') || this.keys.has('KeyI')) pitch += 1;
    if (this.keys.has('ArrowDown') || this.keys.has('KeyK')) pitch -= 1;
    if (Math.abs(this.touchInput.lookY) > 0.03) pitch -= this.touchInput.lookY * joySens;
    pitch -= this.mouseSteerY;
    if (this.settings.invertPitch) pitch = -pitch;

    // 6. Roll rotation (Counter-Clockwise / Clockwise)
    let roll = 0;
    if (this.keys.has('KeyQ')) roll += 1;
    if (this.keys.has('KeyE')) roll -= 1;
    if (Math.abs(this.touchInput.roll) > 0.04) roll += this.touchInput.roll;

    let boost = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight') || this.touchInput.boost;
    const brake = this.keys.has('ControlLeft') || this.keys.has('KeyC') || this.touchInput.brake;

    if (this.testTurnOverride) {
      yaw = this.testTurnOverride.yaw;
      pitch = this.testTurnOverride.pitch;
      boost = this.testTurnOverride.boost;
      if (boost) throttle = 1;
    }

    return {
      throttle: THREE.MathUtils.clamp(throttle, -1, 1),
      cruiseThrottle: THREE.MathUtils.clamp(this.touchInput.throttleSlider, 0, 1),
      strafeX: THREE.MathUtils.clamp(strafeX, -1, 1),
      strafeY: THREE.MathUtils.clamp(strafeY, -1, 1),
      pitch: THREE.MathUtils.clamp(pitch, -1, 1),
      yaw: THREE.MathUtils.clamp(yaw, -1, 1),
      roll: THREE.MathUtils.clamp(roll, -1, 1),
      boost,
      brake,
      autoLevel: this.settings.autoLevel,
      flightMode: this.settings.flightMode ?? 'assisted',
      shipId: this.shipId,
      inertiaFactor: this.settings.flightInertia ?? 0.56,
      damageModifiers: computeDamageFlightModifiers(this.shipDamage),
    };
  }

  private applyCrashImpact(crash: NonNullable<FlightState['crashEvent']>) {
    if (this.crashDamageCooldown > 0) return;
    this.crashDamageCooldown = 0.24;
    this.lastDamagedTime = this.elapsedTime;

    const spec = SHIP_SPECS[this.shipId];
    const normalSpeed = crash.normalSpeed ?? crash.impactSpeed;
    const tangentialSpeed = crash.tangentialSpeed ?? 0;
    const surfaceKind =
      this.flight.overLava && crash.kind === 'terrain'
        ? 'lava'
        : crash.kind;

    const dmgResult = applyCollisionModularDamage({
      state: this.shipDamage,
      shipId: this.shipId,
      shipMassTonnes: spec.stats.mass,
      normalSpeed,
      tangentialSpeed,
      surfaceKind,
      impactPoint: crash.point,
      surfaceNormal: crash.normal,
      shipPosition: this.flight.position,
      shipVelocity: this.flight.velocity,
      shipQuat: this.flight.quaternion,
      currentShield: this.shield,
      currentHull: this.hull,
      maxHull: spec.stats.maxHull,
    });

    if (dmgResult.severityLabel === 'TOUCHDOWN') {
      return;
    }

    this.shipDamage = dmgResult.nextState;
    this.shield = Math.max(0, this.shield - dmgResult.shieldDamage);
    // In Open World, keep minimum 1 hull point on collision so the ship becomes physically DISABLED
    // rather than auto-respawning; in Arena modes allow hull to hit 0 for match elimination.
    const minHull = this.mode === 'open-world' ? 1 : 0;
    this.hull = Math.max(minHull, this.hull - dmgResult.hullDamage);

    this.effects.spawnCrashDebris(
      crash.point.x,
      crash.point.y,
      crash.point.z,
      crash.normal.x,
      crash.normal.y,
      crash.normal.z,
      crash.kind === 'ocean'
    );

    // Detach REAL 3D spacecraft parts (wings, tail fins, engine nacelles, cannons, nose prow)
    // whenever their module health drops below shear threshold, hiding them on the ship + showing stumps!
    this.syncDetachedPlayerParts(true, crash.normal);

    // Spawn secondary small jagged torn-armor hull shrapnel inheriting ship velocity & spin
    const liv = LIVERY_SPECS[this.liveryId];
    const allDebrisPieces = [...dmgResult.detachedDebris];
    if (dmgResult.catastrophicBreakup) {
      const extraBreakup = generateSpacecraftBreakupDebris({
        shipId: this.shipId,
        damageState: this.shipDamage,
        shipPosition: this.flight.position,
        shipVelocity: this.flight.velocity,
        shipQuat: this.flight.quaternion,
        impactZone: dmgResult.impactZone,
        seed: Math.round(this.elapsedTime * 100) + 31,
      });
      for (let i = 0; i < Math.min(3, extraBreakup.length); i++) {
        allDebrisPieces.push(extraBreakup[i]);
      }
    }

    for (const piece of allDebrisPieces) {
      const hex =
        piece.colorHint === 'accent'
          ? liv?.emissiveCore || '#38e8ff'
          : piece.colorHint === 'dark'
          ? liv?.hullSecondary || '#1e293b'
          : liv?.hullPrimary || '#cbd5e1';
      this.effects.spawnDetachedHullPiece(
        piece.position.x,
        piece.position.y,
        piece.position.z,
        piece.velocity.x,
        piece.velocity.y,
        piece.velocity.z,
        piece.angularVelocity.x,
        piece.angularVelocity.y,
        piece.angularVelocity.z,
        piece.scale * 0.52,
        hex,
        piece.geometryKind,
        piece.massKg,
        piece.dragCoeff
      );
    }

    this.cameraShakeTrauma = Math.min(
      1,
      this.cameraShakeTrauma + (dmgResult.isGlancing ? 0.45 : 0.72) + Math.min(0.28, crash.impactSpeed / 220)
    );
    this.hitImpactPulse = 1.0;
    this.sound.playExplosion();

    const zoneTag = dmgResult.impactZone.toUpperCase();
    const totalDeducted = dmgResult.shieldDamage + dmgResult.hullDamage;
    if (this.shipDamage.disabled) {
      this.pushEvent(
        `SYSTEMS DISABLED · ${zoneTag} IMPACT (${Math.round(crash.impactSpeed)} M/S) · PRESS [X] REPAIR`,
        'warning'
      );
      if (this.mode !== 'open-world' && this.hull <= 0) {
        this.handlePlayerDefeat(`Destroyed in ${crash.label} Impact`);
      }
    } else {
      this.pushEvent(
        `${dmgResult.severityLabel} · ${zoneTag} (${Math.round(crash.impactSpeed)} M/S · -${totalDeducted})`,
        'warning'
      );
    }

    this.emitHud();
  }

  private firePlayerWeapon() {
    const spec = SHIP_SPECS[this.shipId];
    const anchors = this.playerModel.weaponAnchors;
    if (anchors.length === 0) return;

    this.playerModel.root.updateMatrixWorld(true);
    _v2.copy(_forwardLocal).applyQuaternion(this.playerModel.root.quaternion).normalize();

    // Subtle target auto-lead assist when aiming close to a drone or remote pilot
    const lock = this.findReticleTarget();
    const boltColor = LIVERY_SPECS[this.liveryId]?.emissiveCore || '#38e8ff';
    const boltSpeed = 980;

    // Fire twin synchronized barrels for crisp, visceral AAA laser volleys without ship pushback
    const barrelCount = Math.min(2, anchors.length);
    for (let b = 0; b < barrelCount; b++) {
      const idx = (this.weaponBarrelToggle + b) % anchors.length;
      const localAnchor = anchors[idx];
      _v1.copy(localAnchor).applyMatrix4(this.playerModel.visualRoot.matrixWorld);

      const aimDir = _v4.copy(_v2);
      const sensorRel = computeDamageFlightModifiers(this.shipDamage).sensorReliabilityMult;
      if (lock && lock.dist < 1350 * sensorRel) {
        _v3.copy(lock.worldPos).sub(_v1).normalize();
        if (_v3.dot(aimDir) > 0.95) {
          aimDir.lerp(_v3, 0.62 * sensorRel).normalize();
        }
      }

      // True Galilean momentum inheritance: bolts inherit ship velocity so forward volleys stay crisp at any speed
      this.effects.spawnProjectile(
        this.network.playerId || 'local',
        true,
        Math.round(spec.stats.weaponDamage * (barrelCount === 2 ? 0.65 : 1)),
        _v1.x + aimDir.x * 2.2,
        _v1.y + aimDir.y * 2.2,
        _v1.z + aimDir.z * 2.2,
        aimDir.x,
        aimDir.y,
        aimDir.z,
        boltSpeed,
        boltColor,
        this.flight.velocity.x,
        this.flight.velocity.y,
        this.flight.velocity.z
      );
      this.effects.spawnMuzzleFlash(_v1.x, _v1.y, _v1.z, aimDir.x, aimDir.y, aimDir.z, boltColor);

      if (b === 0) {
        this.network.send({
          type: 'fire',
          ox: _v1.x,
          oy: _v1.y,
          oz: _v1.z,
          dx: aimDir.x,
          dy: aimDir.y,
          dz: aimDir.z,
        });
      }
    }
    this.weaponBarrelToggle = (this.weaponBarrelToggle + 1) % anchors.length;

    // Crisp muzzle flash ONLY — ZERO backward ship pushback!
    this.weaponMuzzleFlash = 1.0;
    this.sound.playLaser(this.shipId === 'titan');
    this.cameraShakeTrauma = Math.min(0.14, this.cameraShakeTrauma + 0.022);
  }

  private findReticleTarget(): { id: string; label: string; dist: number; hullPct: number; worldPos: THREE.Vector3 } | null {
    const playerPos = this.playerModel.root.position;
    const forward = _v4.copy(_forwardLocal).applyQuaternion(this.playerModel.root.quaternion).normalize();
    let bestScore = 0.92;
    let best: { id: string; label: string; dist: number; hullPct: number; worldPos: THREE.Vector3 } | null = null;

    for (const d of this.drones) {
      if (d.koTimer > 0 || d.respawnTimer > 0) continue;
      const to = _v3.copy(d.position).sub(playerPos);
      const dist = to.length();
      if (dist > 1400 || dist < 10) continue;
      const dot = to.divideScalar(dist).dot(forward);
      if (dot > bestScore) {
        bestScore = dot;
        _lockWorldPos.copy(d.position);
        best = {
          id: d.id,
          label: d.label,
          dist,
          hullPct: Math.round((d.hull / d.maxHull) * 100),
          worldPos: _lockWorldPos,
        };
      }
    }

    for (const r of this.remoteShips.values()) {
      if (!r.state.alive) continue;
      const to = _v3.copy(r.model.root.position).sub(playerPos);
      const dist = to.length();
      if (dist > 1400 || dist < 10) continue;
      const dot = to.divideScalar(dist).dot(forward);
      if (dot > bestScore) {
        bestScore = dot;
        _lockWorldPos.copy(r.model.root.position);
        best = {
          id: r.id,
          label: r.state.callsign,
          dist,
          hullPct: Math.round((r.state.hull / Math.max(1, r.state.maxHull)) * 100),
          worldPos: _lockWorldPos,
        };
      }
    }

    return best;
  }

  private updateDrones(dt: number) {
    const playerPos = this.playerModel.root.position;
    let attackers = 0;

    for (const d of this.drones) {
      if (d.respawnTimer > 0) {
        d.respawnTimer -= dt;
        d.model.root.visible = false;
        if (d.respawnTimer <= 0) {
          d.hull = d.maxHull;
          d.shield = d.maxShield;
          d.koTimer = 0;
          d.position.copy(d.homePos);
          d.model.root.position.copy(d.position);
          d.model.root.scale.setScalar(1);
          d.model.root.visible = true;
        }
        continue;
      }

      // KO dissolve & tumble transition (never vanish instantly on hp <= 0)
      if (d.koTimer > 0) {
        d.koTimer -= dt;
        d.position.addScaledVector(d.velocity, dt);
        d.model.root.position.copy(d.position);
        d.model.root.rotation.x += dt * 4.2;
        d.model.root.rotation.z += dt * 5.6;
        d.model.root.scale.setScalar(Math.max(0.05, d.koTimer / 0.45));
        if (d.koTimer <= 0) {
          this.effects.spawnExplosion(d.position.x, d.position.y, d.position.z, 22, '#ff8a2a', '#fde047');
          d.model.root.visible = false;
          d.respawnTimer = 9.0;
        }
        continue;
      }

      // Hit flash visual feedback
      if (d.hitFlashTimer > 0) {
        d.hitFlashTimer -= dt;
        d.model.materials.hullPrimary.emissive.setHex(d.hitFlashTimer > 0 ? 0x664422 : 0x000000);
      }

      // 3 Distinct Archetype AI Policies (aggressive close-mid dogfighting so shields & hull are truly tested!)
      const distToPlayer = d.position.distanceTo(playerPos);
      const engaged = this.phase === 'playing' && (this.mode !== 'open-world' || distToPlayer < 1250);

      if (!engaged) {
        // Patrol figure-eight around home sector
        const t = this.elapsedTime * 0.35 + (d.orbitSign > 0 ? 0 : 2.1);
        _v1.set(
          d.homePos.x + Math.cos(t) * 160,
          d.homePos.y + Math.sin(t * 1.4) * 45,
          d.homePos.z + Math.sin(t) * 160
        );
      } else if (d.archetype === 'chaser') {
        // Policy 1: Aggressive dogfight pursuit closing to 120m behind/beside player
        _v1.copy(playerPos).addScaledVector(_v2.set(0, 12, 0), 1);
      } else if (d.archetype === 'flanker') {
        // Policy 2: High-speed lateral strafing orbit around player at ~220m
        const orbitAngle = this.elapsedTime * 0.9 * d.orbitSign;
        _v1.set(
          playerPos.x + Math.cos(orbitAngle) * 230,
          playerPos.y + Math.sin(orbitAngle * 1.3) * 65,
          playerPos.z + Math.sin(orbitAngle) * 230
        );
      } else {
        // Policy 3: Heavy standoff gunboat keeping 320m range with broadside tracking
        _v2.copy(d.position).sub(playerPos).normalize();
        _v1.copy(playerPos).addScaledVector(_v2, 310);
        _v1.y += Math.sin(this.elapsedTime * 0.6) * 35;
      }

      _v2.copy(_v1).sub(d.position);
      const desiredDist = _v2.length();
      if (desiredDist > 1) _v2.divideScalar(desiredDist);
      const cruiseSpeed = d.archetype === 'gunboat' ? 115 : d.archetype === 'flanker' ? 175 : 155;

      const damp = 1 - Math.exp(-3.0 * dt);
      d.velocity.lerp(_v2.multiplyScalar(cruiseSpeed), damp);
      d.position.addScaledVector(d.velocity, dt);

      // Keep combat drones above planetary terrain so they never clip through solid worlds
      for (const p of this.planetarySystem.planets) {
        if (p.isGasOrIceGiant) continue;
        const dxp = d.position.x - p.position[0];
        const dyp = d.position.y - p.position[1];
        const dzp = d.position.z - p.position[2];
        const distP = Math.hypot(dxp, dyp, dzp);
        const maxTerrainR = p.radius + p.terrainHeight + 40;
        if (distP > 1 && distP < maxTerrainR) {
          const nx = dxp / distP;
          const ny = dyp / distP;
          const nz = dzp / distP;
          const surfR = samplePlanetElevationOnly(nx, ny, nz, p.radius, p.terrainHeight, p.biome, p.seed, p.hasOcean);
          const minClearR = surfR + 18;
          if (distP < minClearR) {
            d.position.set(
              p.position[0] + nx * minClearR,
              p.position[1] + ny * minClearR,
              p.position[2] + nz * minClearR
            );
            const vn = d.velocity.x * nx + d.velocity.y * ny + d.velocity.z * nz;
            if (vn < 0) {
              d.velocity.x -= nx * vn * 1.4;
              d.velocity.y -= ny * vn * 1.4;
              d.velocity.z -= nz * vn * 1.4;
            }
          }
        }
      }

      // Newton's 3rd Law: real momentum-conserving 3D rigid-body collision between player ship & combat drone
      // Broadphase distance check avoids per-drone heap allocations when separated by > 20m
      if (this.phase === 'playing' && distToPlayer < 22) {
        const playerRadius = this.shipId === 'titan' ? 6.4 : 5.2;
        const droneRadius = d.archetype === 'gunboat' ? 6.4 : 5.2;
        const playerMass = SHIP_SPECS[this.shipId].stats.mass;
        const droneMass = SHIP_SPECS[d.shipId].stats.mass;
        const resolved = resolveElasticShipCollision(
          this.flight.position,
          this.flight.velocity,
          playerMass,
          playerRadius,
          d.position,
          d.velocity,
          droneMass,
          droneRadius,
          0.52
        );

        if (resolved.collided) {
          this.flight.position = resolved.p1;
          this.flight.velocity = resolved.v1;
          this.flight.speed = Math.hypot(resolved.v1.x, resolved.v1.y, resolved.v1.z);
          d.position.set(resolved.p2.x, resolved.p2.y, resolved.p2.z);
          d.velocity.set(resolved.v2.x, resolved.v2.y, resolved.v2.z);
          this.rapierWorld?.teleport(
            this.flight.position,
            this.flight.velocity,
            this.flight.quaternion,
            this.flight.angularVelocity
          );

          if (resolved.impactSpeed > 18 && this.crashDamageCooldown <= 0) {
            const impactDmg = Math.min(48, Math.round((resolved.impactSpeed - 14) * 0.42));
            if (impactDmg > 0) {
              d.hull = Math.max(1, d.hull - Math.round(impactDmg * (playerMass / droneMass)));
              d.hitFlashTimer = 0.14;
              this.applyCrashImpact({
                kind: 'station',
                impactSpeed: resolved.impactSpeed,
                damage: impactDmg,
                lethal: false,
                point: {
                  x: (this.flight.position.x + d.position.x) * 0.5,
                  y: (this.flight.position.y + d.position.y) * 0.5,
                  z: (this.flight.position.z + d.position.z) * 0.5,
                },
                normal: resolved.normal,
                label: d.label,
              });
            }
          }
        }
      }

      // Smoothly orient nose along velocity or toward player during attack telegraph
      _v3.copy(d.telegraphTimer > 0 ? playerPos : _v1.copy(d.position).add(d.velocity));
      _m1.lookAt(d.position, _v3, _upLocal);
      _q1.setFromRotationMatrix(_m1);
      d.quaternion.slerp(_q1, 1 - Math.exp(-5.0 * dt));

      d.model.root.position.copy(d.position);
      d.model.root.quaternion.copy(d.quaternion);
      if (distToPlayer < 1600) {
        d.model.updateAnimation(this.elapsedTime, 0.85, false, 0, 0);
      }

      // Fair attack token pool (max 2 drones firing concurrently) + predictive velocity-leading aim!
      if (engaged && distToPlayer < 820 && this.elapsedTime > 2.4) {
        d.fireCooldown -= dt;
        if (d.telegraphTimer > 0) {
          d.telegraphTimer -= dt;
          d.model.materials.emissiveAccent.emissiveIntensity = 5.5;
          if (d.telegraphTimer <= 0) {
            d.model.materials.emissiveAccent.emissiveIntensity = 1.9;
            // Predictive velocity-leading interception aim so combat genuinely threatens player shields & hull
            const enemyBoltSpeed = 880;
            const leadTime = Math.min(1.1, distToPlayer / enemyBoltSpeed);
            _v1.set(
              playerPos.x + this.flight.velocity.x * leadTime,
              playerPos.y + this.flight.velocity.y * leadTime,
              playerPos.z + this.flight.velocity.z * leadTime
            );
            _v2.copy(_v1).sub(d.position).normalize();
            _v2.x += (Math.random() - 0.5) * 0.024;
            _v2.y += (Math.random() - 0.5) * 0.024;
            _v2.z += (Math.random() - 0.5) * 0.024;
            _v2.normalize();
            const dmg = d.archetype === 'gunboat' ? 18 : 12;
            this.effects.spawnProjectile(
              d.id,
              false,
              dmg,
              d.position.x + _v2.x * 7,
              d.position.y + _v2.y * 7,
              d.position.z + _v2.z * 7,
              _v2.x,
              _v2.y,
              _v2.z,
              enemyBoltSpeed,
              '#ff4a2e'
            );
            d.fireCooldown = d.archetype === 'gunboat' ? 1.85 : 2.2;
          }
        } else if (d.fireCooldown <= 0 && attackers < 2) {
          attackers++;
          d.telegraphTimer = 0.36;
        }
      }
    }
  }

  private resolveProjectileCollisions() {
    const playerPos = this.playerModel.root.position;

    for (const pr of this.effects.projectiles) {
      if (!pr.active) continue;

      if (pr.isPlayer) {
        // Check hits against AI Combat Drones
        for (const d of this.drones) {
          if (d.koTimer > 0 || d.respawnTimer > 0) continue;
          const dx = pr.x - d.position.x;
          const dy = pr.y - d.position.y;
          const dz = pr.z - d.position.z;
          const hitRadius = d.archetype === 'gunboat' ? 11.5 : 8.5;
          if (dx * dx + dy * dy + dz * dz < hitRadius * hitRadius) {
            pr.active = false;
            d.hitFlashTimer = 0.07;
            let rem = pr.damage;
            const hitShield = d.shield > 0;
            if (d.shield > 0) {
              const abs = Math.min(d.shield, rem);
              d.shield -= abs;
              rem -= abs;
            }
            if (rem > 0) d.hull = Math.max(0, d.hull - rem);

            // Distinct combat impact burst: electric cyan flare on shield vs molten sparks on hull
            if (hitShield && rem === 0) {
              this.effects.spawnExplosion(pr.x, pr.y, pr.z, 10, '#38e8ff', '#b8faff');
            } else {
              this.effects.spawnExplosion(pr.x, pr.y, pr.z, 12, '#ff7b24', '#ffe169');
            }
            this.sound.playHit(hitShield);

            if (d.hull <= 0) {
              d.koTimer = 0.45;
              this.playerKills += 1;
              if (this.playerTeam === 'alpha') this.teamAlphaScore += 1;
              else if (this.playerTeam === 'omega') this.teamOmegaScore += 1;
              const xpGain = d.archetype === 'gunboat' ? 120 : 80;
              const crGain = d.archetype === 'gunboat' ? 110 : 75;
              this.runXpEarned += xpGain;
              this.runCreditsEarned += crGain;
              this.callbacks.onProgressionReward(xpGain, crGain, 1, 0);
              this.pushEvent(`Destroyed ${d.label} (+${xpGain} XP · +${crGain} CR)`, 'kill');
              this.hitstopTimer = 0.04;
              this.cameraShakeTrauma = Math.min(1, this.cameraShakeTrauma + 0.35);
              this.sound.playExplosion();

              // Location-dependent multi-section physical spacecraft breakup with REAL cloned 3D drone wings/tails/engines!
              this.spawnRealModelBreakup(d.model, d.velocity, undefined, 5);
              const droneLiv = LIVERY_SPECS[d.liveryId];
              const droneBreakup = generateSpacecraftBreakupDebris({
                shipId: d.shipId,
                shipPosition: d.position,
                shipVelocity: d.velocity,
                shipQuat: d.quaternion,
                seed: Math.round(this.elapsedTime * 100) + d.id.length * 19,
              });
              for (const piece of droneBreakup) {
                const hex =
                  piece.colorHint === 'accent'
                    ? droneLiv?.emissiveCore || '#ff7b24'
                    : piece.colorHint === 'dark'
                    ? droneLiv?.hullSecondary || '#1e293b'
                    : droneLiv?.hullPrimary || '#cbd5e1';
                this.effects.spawnDetachedHullPiece(
                  piece.position.x,
                  piece.position.y,
                  piece.position.z,
                  piece.velocity.x,
                  piece.velocity.y,
                  piece.velocity.z,
                  piece.angularVelocity.x,
                  piece.angularVelocity.y,
                  piece.angularVelocity.z,
                  piece.scale * 0.55,
                  hex,
                  piece.geometryKind,
                  piece.massKg,
                  piece.dragCoeff
                );
              }
            }
            break;
          }
        }

        // Check hits against Remote Online Players (send authoritative hit claim to server)
        if (pr.active) {
          for (const r of this.remoteShips.values()) {
            if (!r.state.alive) continue;
            const rp = r.model.root.position;
            const dx = pr.x - rp.x;
            const dy = pr.y - rp.y;
            const dz = pr.z - rp.z;
            if (dx * dx + dy * dy + dz * dz < 81) {
              pr.active = false;
              this.effects.spawnExplosion(pr.x, pr.y, pr.z, 9, '#38d9ff', '#ff9838');
              this.sound.playHit(true);
              this.network.send({ type: 'hit', targetId: r.id, damage: pr.damage });
              break;
            }
          }
        }
      } else if (this.phase === 'playing') {
        // Incoming drone or remote projectile hitting local player with 3D localized component damage
        const dx = pr.x - playerPos.x;
        const dy = pr.y - playerPos.y;
        const dz = pr.z - playerPos.z;
        if (dx * dx + dy * dy + dz * dz < 56) {
          pr.active = false;
          this.lastDamagedTime = this.elapsedTime;
          const spec = SHIP_SPECS[this.shipId];
          const hitShieldBefore = this.shield > 0;
          const projDmg = applyProjectileModularDamage({
            state: this.shipDamage,
            shipId: this.shipId,
            hitWorldPoint: { x: pr.x, y: pr.y, z: pr.z },
            shipPosition: this.flight.position,
            shipVelocity: this.flight.velocity,
            shipQuat: this.flight.quaternion,
            rawDamage: pr.damage,
            currentShield: this.shield,
            currentHull: this.hull,
            maxHull: spec.stats.maxHull,
          });
          this.shipDamage = projDmg.nextState;
          this.shield = Math.max(0, this.shield - projDmg.shieldDamage);
          this.hull = Math.max(0, this.hull - projDmg.hullDamage);
          this.syncDetachedPlayerParts(true);

          this.effects.spawnExplosion(pr.x, pr.y, pr.z, 8, '#ff5a36', '#fde047');
          if (projDmg.hullDamage > 0) {
            this.effects.spawnLocalizedSubsystemEffect(
              pr.x,
              pr.y,
              pr.z,
              this.flight.velocity.x,
              this.flight.velocity.y,
              this.flight.velocity.z,
              'impact-sparks',
              0.8
            );
          }
          const liv = LIVERY_SPECS[this.liveryId];
          for (const piece of projDmg.detachedDebris) {
            const hex =
              piece.colorHint === 'accent'
                ? liv?.emissiveCore || '#38e8ff'
                : piece.colorHint === 'dark'
                ? liv?.hullSecondary || '#1e293b'
                : liv?.hullPrimary || '#cbd5e1';
            this.effects.spawnDetachedHullPiece(
              piece.position.x,
              piece.position.y,
              piece.position.z,
              piece.velocity.x,
              piece.velocity.y,
              piece.velocity.z,
              piece.angularVelocity.x,
              piece.angularVelocity.y,
              piece.angularVelocity.z,
              piece.scale * 0.52,
              hex,
              piece.geometryKind,
              piece.massKg,
              piece.dragCoeff
            );
          }

          this.cameraShakeTrauma = Math.min(1, this.cameraShakeTrauma + 0.48);
          this.hitImpactPulse = 1.0;
          this.sound.playHit(hitShieldBefore);
          if (this.hull <= 0) {
            this.handlePlayerDefeat('Hull Breached by Hostile Fire');
          }
        }
      }
    }
  }

  private checkLocationDiscoveries() {
    const pos = this.playerModel.root.position;
    for (const p of this.planetarySystem.planets) {
      if (this.discoveredSet.has(p.id)) continue;
      const dist = pos.distanceTo(_v1.set(p.position[0], p.position[1], p.position[2]));
      if (dist < p.radius + 450) {
        this.discoveredSet.add(p.id);
        this.runXpEarned += 100;
        this.runCreditsEarned += 150;
        this.callbacks.onProgressionReward(100, 150, 0, 0, p.id);
        this.pushEvent(`Discovered ${p.name} (+100 XP · +150 CR)`, 'discovery');
        this.sound.playDiscovery();
      }
    }
    for (const st of UNIVERSE_STATIONS) {
      if (this.discoveredSet.has(st.id)) continue;
      const dist = pos.distanceTo(_v1.set(st.position[0], st.position[1], st.position[2]));
      if (dist < 280) {
        this.discoveredSet.add(st.id);
        this.runXpEarned += 75;
        this.runCreditsEarned += 100;
        this.callbacks.onProgressionReward(75, 100, 0, 0, st.id);
        this.pushEvent(`Discovered ${st.name} (+75 XP · +100 CR)`, 'discovery');
        this.sound.playDiscovery();
      }
    }
  }

  private tick = () => {
    if (this.destroyed) return;

    const nowMs = performance.now();
    const rawDt = Math.max(0.001, (nowMs - this.lastFrameMs) / 1000);
    this.lastFrameMs = nowMs;
    const dt = Math.min(rawDt, 0.05); // Clamped simulation delta

    // Smooth FPS estimator
    this.fpsAvg = this.fpsAvg * 0.92 + (1 / rawDt) * 0.08;

    // Real-time event banners & hitstop decay
    if (this.recentEventTimer > 0) {
      this.recentEventTimer -= dt;
      if (this.recentEventTimer <= 0) this.recentEvent = null;
    }

    const simFrozen = this.phase === 'paused' || this.phase === 'gameover';
    let simDt = simFrozen ? 0 : dt;
    if (this.hitstopTimer > 0) {
      this.hitstopTimer -= dt;
      simDt = 0;
    }

    if (!simFrozen) {
      this.elapsedTime += dt;
      // Record dominant planet/moon position before Keplerian orbital step for Galilean SOI frame coupling
      let domPlanet: (typeof this.planetarySystem.planets)[number] | null = null;
      let prevDomX = 0;
      let prevDomY = 0;
      let prevDomZ = 0;
      let domCoupling = 0;
      if (this.phase === 'playing') {
        for (let i = 0; i < this.planetarySystem.planets.length; i++) {
          const p = this.planetarySystem.planets[i];
          if (p.id === this.flight.nearestPlanetId) {
            domPlanet = p;
            break;
          }
        }
        if (domPlanet) {
          prevDomX = domPlanet.position[0];
          prevDomY = domPlanet.position[1];
          prevDomZ = domPlanet.position[2];
          const dist = Math.hypot(
            this.flight.position.x - prevDomX,
            this.flight.position.y - prevDomY,
            this.flight.position.z - prevDomZ
          );
          const lockRadius = domPlanet.radius * 3.2;
          const outerSoi = domPlanet.radius * 4.5;
          if (dist <= lockRadius) {
            domCoupling = 1.0;
          } else if (dist < outerSoi) {
            const u = (dist - lockRadius) / Math.max(1, outerSoi - lockRadius);
            domCoupling = 1 - u * u * (3 - 2 * u);
          }
        }
      }

      // Advance real Keplerian planetary and lunar orbits around the star and parent planets
      stepOrbitalSystem(this.planetarySystem, this.elapsedTime);

      // Carry spacecraft and camera smoothly inside the dominant planet/moon's co-moving reference frame
      // so approaching, hovering, or landing on a moving planet/moon never causes artificial sideways drift!
      if (domPlanet && domCoupling > 1e-4) {
        const dpx = (domPlanet.position[0] - prevDomX) * domCoupling;
        const dpy = (domPlanet.position[1] - prevDomY) * domCoupling;
        const dpz = (domPlanet.position[2] - prevDomZ) * domCoupling;
        this.flight.position.x += dpx;
        this.flight.position.y += dpy;
        this.flight.position.z += dpz;
        this.camPos.x += dpx;
        this.camPos.y += dpy;
        this.camPos.z += dpz;
        this.camLook.x += dpx;
        this.camLook.y += dpy;
        this.camLook.z += dpz;
        if (this.rapierWorld) {
          this.rapierWorld.teleport(
            this.flight.position,
            this.flight.velocity,
            this.flight.quaternion,
            this.flight.angularVelocity
          );
        }
      }
    }

    // Decay pointer-lock steering smoothly back to center
    this.mouseSteerX *= Math.exp(-5.5 * dt);
    this.mouseSteerY *= Math.exp(-5.5 * dt);

    const spec = SHIP_SPECS[this.shipId];

    if (this.phase === 'title') {
      // Dramatic live 3D Title Showcase: hero ship banking in a sweeping 3/4 silhouette
      // over Aurelia Prime & Astrion Citadel while leaving the left third calm for ASTRION branding.
      const bobY = Math.sin(this.elapsedTime * 1.1) * 0.65;
      const bankZ = -0.24 + Math.sin(this.elapsedTime * 0.68) * 0.1;
      this.playerModel.root.position.set(1.8, 24.4 + bobY, 0);
      this.playerModel.root.rotation.set(0.08, -0.72 + this.titleMouseX * 0.16, bankZ);
      this.playerModel.updateAnimation(this.elapsedTime, 0.72, false, bankZ, 0);

      // Asymmetric right-shifted hero framing
      const orbitAngle = Math.sin(this.elapsedTime * 0.18) * 0.16 + this.titleMouseX * 0.18;
      const desiredCamX = -5.2 + Math.sin(orbitAngle) * 6.5;
      const desiredCamY = 27.8 + Math.sin(this.elapsedTime * 0.35) * 0.8 - this.titleMouseY * 1.3;
      const desiredCamZ = 14.2 + Math.cos(orbitAngle) * 2.4;
      this.camPos.lerp(_v1.set(desiredCamX, desiredCamY, desiredCamZ), 1 - Math.exp(-3.5 * dt));
      this.camLook.lerp(_v2.set(-1.6, 24.0, -8), 1 - Math.exp(-4.0 * dt));
      this.camera.position.copy(this.camPos);
      this.camera.lookAt(this.camLook);
      this.camera.fov = THREE.MathUtils.damp(this.camera.fov, 50, 4, dt);
      this.camera.updateProjectionMatrix();
    } else if (this.phase === 'playing' && simDt > 0) {
      if (this.testTurnOverride) {
        this.testTurnOverride.timer -= simDt;
        if (this.testTurnOverride.timer <= 0) this.testTurnOverride = null;
      }

      if (this.shipDamage.fieldRepairCooldownSec > 0) {
        this.shipDamage = {
          ...this.shipDamage,
          fieldRepairCooldownSec: Math.max(0, this.shipDamage.fieldRepairCooldownSec - simDt),
        };
      }

      const input = this.sampleFlightInput();
      this.crashDamageCooldown = Math.max(0, this.crashDamageCooldown - simDt);
      this.repairBannerCooldown = Math.max(0, this.repairBannerCooldown - simDt);
      this.lavaWarningCooldown = Math.max(0, this.lavaWarningCooldown - simDt);
      this.pressureWarningCooldown = Math.max(0, this.pressureWarningCooldown - simDt);

      // Frame-synchronized deterministic Newtonian sub-stepping (eliminates 1x/2x accumulator quantum jitter!)
      const subSteps = Math.min(3, Math.max(1, Math.ceil(simDt / (1 / 60))));
      const subDt = simDt / subSteps;
      let crashToApply: FlightState['crashEvent'] = null;
      for (let stepIdx = 0; stepIdx < subSteps; stepIdx++) {
        this.flight = stepFlightPhysics(
          this.flight,
          input,
          spec.stats,
          this.planetarySystem.planets,
          subDt,
          this.rapierWorld,
          this.elapsedTime
        );
        if (this.flight.crashEvent && this.flight.crashEvent.damage > 0) {
          crashToApply = this.flight.crashEvent;
        }
      }

      // Sync cruise throttle slider bleed-down when Brake is held
      if (input.brake) {
        this.touchInput.throttleSlider = this.flight.cruiseThrottleSlider;
      }

      // Process real Rapier3D / planetary terrain / ocean / asteroid / station crash impacts!
      if (crashToApply) {
        this.applyCrashImpact(crashToApply);
      }

      // Active volcanic lava thermal radiation damage when skimming over molten magma fissures
      const lavaHazard = this.flight.lavaThermalHazard ?? 0;
      if (lavaHazard > 0.12) {
        this.lastDamagedTime = this.elapsedTime;
        const thermalRate = (8 + lavaHazard * 26) * simDt;
        let rem = thermalRate;
        if (this.shield > 0) {
          const abs = Math.min(this.shield, rem);
          this.shield -= abs;
          rem -= abs;
        }
        if (rem > 0) {
          this.hull = Math.max(1, this.hull - rem);
        }
        const hullPctNow = (this.hull / Math.max(1, spec.stats.maxHull)) * 100;
        this.shipDamage = applyThermalHazardDamage(this.shipDamage, thermalRate * 0.65, hullPctNow);
        if (this.lavaWarningCooldown <= 0) {
          this.lavaWarningCooldown = 3.2;
          this.pushEvent('EXTREME LAVA THERMAL HAZARD · ASCEND IMMEDIATELY', 'warning');
        }
      }

      // Extreme atmospheric ambient/dynamic pressure structural stress (zero damage in normal flight!)
      const pressureDmgPerSec = this.flight.pressureDamagePerSec ?? 0;
      if (pressureDmgPerSec > 0.05) {
        this.lastDamagedTime = this.elapsedTime;
        const pDmg = pressureDmgPerSec * simDt;
        let rem = pDmg;
        if (this.shield > 0) {
          const abs = Math.min(this.shield, rem * 0.65);
          this.shield -= abs;
          rem -= abs;
        }
        if (rem > 0) {
          this.hull = Math.max(1, this.hull - rem);
        }
        const hullPctNow = (this.hull / Math.max(1, spec.stats.maxHull)) * 100;
        this.shipDamage = applyThermalHazardDamage(this.shipDamage, pDmg * 0.45, hullPctNow);
        if (this.pressureWarningCooldown <= 0) {
          this.pressureWarningCooldown = 3.6;
          this.pushEvent('EXTREME ATMOSPHERIC PRESSURE · ASCEND TO REDUCE LOAD', 'warning');
        }
      }

      // Atmospheric entry convective heating damage on vulnerable or compromised windward components
      if (this.flight.reentryHeat > 0.42 && this.flight.structuralHeat) {
        const hullPctNow = (this.hull / Math.max(1, spec.stats.maxHull)) * 100;
        const atmoThermal = applyAtmosphericEntryThermalDamage({
          state: this.shipDamage,
          shipId: this.shipId,
          structuralHeat: this.flight.structuralHeat,
          dt: simDt,
          currentHullPct: hullPctNow,
        });
        if (atmoThermal.thermalHullDamage > 0.001) {
          this.shipDamage = atmoThermal.nextState;
          this.hull = Math.max(1, this.hull - atmoThermal.thermalHullDamage);
          this.syncDetachedPlayerParts(true);
        }
      }

      // Apply pure 6DOF physics transform to outer root (visual banking NEVER alters flight orientation)
      this.playerModel.root.position.set(
        this.flight.position.x,
        this.flight.position.y,
        this.flight.position.z
      );
      this.playerModel.root.quaternion.set(
        this.flight.quaternion.x,
        this.flight.quaternion.y,
        this.flight.quaternion.z,
        this.flight.quaternion.w
      );
      this.playerModel.root.updateMatrixWorld(true);

      // Emit localized 3D component damage effects (electrical arcs, fuel vapor leaks, engine smoke, wing sparks)
      // originating from the exact 3D component locations on the spacecraft!
      if (this.shipDamage.overallStage >= 2 || (this.shipDamage.modules.fuelSystem ?? 100) < 65) {
        this.damageSmokeAccum += simDt;
        const smokeInterval = this.shipDamage.disabled ? 0.045 : 0.075;
        if (this.damageSmokeAccum >= smokeInterval) {
          this.damageSmokeAccum = 0;
          const profile = SHIP_COMPONENT_PROFILES[this.shipId] ?? SHIP_COMPONENT_PROFILES.vanguard;
          const stages = this.shipDamage.moduleStages;

          // 1. Damaged Main/Secondary Engines -> Thick dark engine smoke & unstable ember puffs from aft nozzles
          if (stages.mainEngines >= 2 || stages.secondaryEngines >= 2) {
            const anc = profile.components.mainEngines.localAnchor;
            _v1.set(anc.x, anc.y, anc.z).applyMatrix4(this.playerModel.visualRoot.matrixWorld);
            this.effects.spawnLocalizedSubsystemEffect(
              _v1.x,
              _v1.y,
              _v1.z,
              this.flight.velocity.x,
              this.flight.velocity.y,
              this.flight.velocity.z,
              'engine-smoke',
              stages.mainEngines >= 3 ? 1.1 : 0.7
            );
          }

          // 2. Damaged Electrical Power / Shield Generator / Cockpit -> Pulsing cyan-amber electrical arcs
          if ((stages.electricalPower >= 2 || stages.shieldGenerator >= 2 || stages.cockpit >= 3) && Math.random() < 0.65) {
            const targetMod: ShipModuleId =
              stages.electricalPower >= 2
                ? 'electricalPower'
                : stages.shieldGenerator >= 2
                ? 'shieldGenerator'
                : 'cockpit';
            const anc = profile.components[targetMod].localAnchor;
            _v1.set(anc.x, anc.y, anc.z).applyMatrix4(this.playerModel.visualRoot.matrixWorld);
            this.effects.spawnLocalizedSubsystemEffect(
              _v1.x,
              _v1.y,
              _v1.z,
              this.flight.velocity.x,
              this.flight.velocity.y,
              this.flight.velocity.z,
              'electrical-arc',
              0.85
            );
          }

          // 3. Damaged Fuel System -> Pressurized cryogenic fuel vapor leak stream
          if (stages.fuelSystem >= 2 || (this.shipDamage.modules.fuelSystem ?? 100) < 65) {
            const anc = profile.components.fuelSystem.localAnchor;
            _v1.set(anc.x, anc.y, anc.z).applyMatrix4(this.playerModel.visualRoot.matrixWorld);
            this.effects.spawnLocalizedSubsystemEffect(
              _v1.x,
              _v1.y,
              _v1.z,
              this.flight.velocity.x,
              this.flight.velocity.y,
              this.flight.velocity.z,
              'fuel-vapor',
              0.8
            );
          }

          // 4. Damaged Left or Right Wing -> Localized structural sparks from the damaged wing root/tip
          if ((stages.leftWing >= 3 || stages.rightWing >= 3) && Math.random() < 0.55) {
            const wingMod: ShipModuleId = stages.leftWing >= stages.rightWing ? 'leftWing' : 'rightWing';
            const anc = profile.components[wingMod].localAnchor;
            _v1.set(anc.x, anc.y, anc.z).applyMatrix4(this.playerModel.visualRoot.matrixWorld);
            this.effects.spawnLocalizedSubsystemEffect(
              _v1.x,
              _v1.y,
              _v1.z,
              this.flight.velocity.x,
              this.flight.velocity.y,
              this.flight.velocity.z,
              'impact-sparks',
              0.75
            );
          }
        }
      }

      const speedRatio = THREE.MathUtils.clamp(this.flight.speed / Math.max(1, spec.stats.maxSpeed), 0, 1.45);
      const yawRateNorm = THREE.MathUtils.clamp(
        this.flight.angularVelocity.y / Math.max(0.5, spec.stats.turnRate * 0.9),
        -1,
        1
      );

      // Step decoupled Dynamic Visual Banking (5°–90° calibrated tiers, smooth neutral recovery)
      this.bankingState = stepDynamicBanking(
        this.bankingState,
        {
          yawInput: input.yaw,
          yawRateNorm,
          strafeX: input.strafeX,
          speedRatio,
          isBoosting: this.flight.isBoosting,
          manualRollActive: Math.abs(input.roll) > 0.15,
        },
        simDt
      );
      this.weaponMuzzleFlash = Math.max(0, this.weaponMuzzleFlash - simDt * 15.0);

      // Physical de Laval spooled thruster output (drops to 0 when Brake is held or throttle is 0!)
      const visualThrust = input.brake ? 0 : this.flight.thrusterOutput;
      this.playerModel.updateAnimation(
        this.elapsedTime,
        visualThrust,
        this.flight.isBoosting,
        input.roll - input.strafeX * 0.4,
        input.pitch,
        this.bankingState.angleRad,
        this.weaponMuzzleFlash,
        this.flight.reentryHeat,
        {
          mainSpool: this.flight.thrusterOutput,
          retroSpool: this.flight.retroThrusterOutput,
          plumeExpansionRatio: this.flight.plumeExpansionRatio,
          machDiamondIntensity: this.flight.machDiamondIntensity,
          aoaRad: this.flight.aoaRad,
          sideslipRad: this.flight.sideslipRad,
          structuralHeat: this.flight.structuralHeat,
          airflowDirBody: this.flight.airflowDirBody,
          plasmaColorHex: this.flight.plasmaEntryColor,
          brakeHeld: input.brake,
          damageState: this.shipDamage,
        }
      );

      // Update dynamic Web Audio thruster drone
      this.sound.updateEngine(
        input.brake ? 0 : Math.max(this.flight.thrusterOutput * 0.85, this.flight.speed / spec.stats.maxSpeed),
        this.flight.isBoosting,
        !input.brake
      );

      // Engine exhaust plasma particles + atmospheric re-entry plasma embers
      this.particleAccum += simDt;
      const emitInterval = this.flight.isBoosting ? 0.014 : 0.038;
      if (this.particleAccum >= emitInterval && (visualThrust > 0.12 || this.flight.reentryHeat > 0.22)) {
        this.particleAccum = 0;
        this.playerModel.root.updateMatrixWorld(true);
        const exhaustColor = LIVERY_SPECS[this.liveryId]?.emissiveCore || '#00d8ff';
        if (!input.brake && (visualThrust > 0.12 || this.flight.isBoosting)) {
          const exhaustSpd = this.flight.isBoosting ? 64 : 24 + visualThrust * 28;
          const particleSize = this.flight.isBoosting ? 0.92 : 0.24 + visualThrust * 0.36;
          for (const anchor of this.playerModel.engineAnchors) {
            _v1.copy(anchor).applyMatrix4(this.playerModel.visualRoot.matrixWorld);
            _v2.set(0, 0, 1).applyQuaternion(this.playerModel.root.quaternion);
            this.effects.spawnParticle(
              _v1.x,
              _v1.y,
              _v1.z,
              _v2.x * exhaustSpd + (Math.random() - 0.5) * 3.5,
              _v2.y * exhaustSpd + (Math.random() - 0.5) * 3.5,
              _v2.z * exhaustSpd + (Math.random() - 0.5) * 3.5,
              particleSize,
              this.flight.isBoosting ? 0.36 : 0.20,
              exhaustColor
            );
          }
        }
        // Incandescent plasma embers shedding off windward leading edges along real airflow wake!
        if (this.flight.reentryHeat > 0.22) {
          const af = this.flight.airflowDirBody ?? { x: 0, y: 0, z: -1 };
          // Wake streams opposite to oncoming airflow direction in world space
          _v2.set(-af.x, -af.y, -af.z).applyQuaternion(this.playerModel.root.quaternion).normalize();
          const plasmaHex = this.flight.plasmaEntryColor || '#ff7c2a';
          this.effects.spawnParticle(
            this.flight.position.x - _v2.x * 4.2 + (Math.random() - 0.5) * 4.5,
            this.flight.position.y - _v2.y * 4.2 + (Math.random() - 0.5) * 2.2,
            this.flight.position.z - _v2.z * 4.2 + (Math.random() - 0.5) * 4.5,
            _v2.x * 62 + (Math.random() - 0.5) * 18,
            _v2.y * 62 + (Math.random() - 0.5) * 18,
            _v2.z * 62 + (Math.random() - 0.5) * 18,
            0.85 + this.flight.reentryHeat * 1.15,
            0.22 + Math.random() * 0.16,
            Math.random() > 0.36 ? plasmaHex : '#fff4d2'
          );
        }
      }

      // Safe low-speed planetary touchdown / ground-skim surface dust kickup
      this.touchdownDustAccum += simDt;
      if (this.flight.surfaceTouchdown && this.flight.speed > 4 && this.touchdownDustAccum >= 0.08) {
        this.touchdownDustAccum = 0;
        const p = this.planetManager.getPlanetById(this.flight.nearestPlanetId);
        if (p) {
          _v1.set(
            this.flight.position.x - p.position[0],
            this.flight.position.y - p.position[1],
            this.flight.position.z - p.position[2]
          ).normalize();
          const dustCol =
            p.biome === 'ice'
              ? '#c8f0ff'
              : p.biome === 'volcanic'
              ? '#ff7d3a'
              : p.biome === 'desert'
              ? '#e6b172'
              : p.biome === 'earth-like'
              ? '#d4e9f5'
              : '#9ea6b5';
          this.effects.spawnTouchdownDust(
            this.flight.position.x - _v1.x * 3.5,
            this.flight.position.y - _v1.y * 3.5,
            this.flight.position.z - _v1.z * 3.5,
            _v1.x,
            _v1.y,
            _v1.z,
            dustCol
          );
        }
      }

      // Smooth uninterrupted continuous rapid-fire with clean overheat hysteresis & weapon/power component scaling
      const dmgModsNow = input.damageModifiers ?? computeDamageFlightModifiers(this.shipDamage);
      this.weaponCooldown = Math.max(0, this.weaponCooldown - simDt);
      const coolRate = (this.weaponOverheated ? 42 : 28) * dmgModsNow.weaponCoolingMult;
      this.weaponHeat = Math.max(0, this.weaponHeat - coolRate * simDt);
      if (this.weaponOverheated && this.weaponHeat <= 62) {
        this.weaponOverheated = false;
      }

      const wantsFire =
        this.keys.has('Space') ||
        this.mouseDown ||
        this.touchInput.fire ||
        this.touchInput.fireQueued ||
        this.testFireActive;
      if (wantsFire && this.weaponCooldown <= 0 && !this.weaponOverheated && dmgModsNow.weaponFireRateMult > 0.05) {
        this.touchInput.fireQueued = false;
        this.weaponCooldown = 1 / Math.max(0.5, spec.stats.fireRate * dmgModsNow.weaponFireRateMult);
        this.weaponHeat = Math.min(100, this.weaponHeat + 3.4 / Math.max(0.45, dmgModsNow.weaponCoolingMult));
        if (this.weaponHeat >= 99.5) {
          this.weaponOverheated = true;
          this.pushEvent('CANNONS OVERHEATED · VENTING', 'warning');
        }
        this.firePlayerWeapon();
      }

      // Out-of-combat shield regeneration (modulated by shieldGenerator & electricalPower health)
      // Shield recovery NEVER auto-repairs physical hull or component damage.
      const effectiveMaxShield = Math.round(spec.stats.maxShield * dmgModsNow.shieldCapacityMult);
      if (this.shield > effectiveMaxShield) {
        this.shield = effectiveMaxShield;
      } else if (this.elapsedTime - this.lastDamagedTime > 3.2 && dmgModsNow.shieldRechargeMult > 0.02) {
        this.shield = Math.min(
          effectiveMaxShield,
          this.shield + 20 * dmgModsNow.shieldRechargeMult * simDt
        );
      }

      // Orbital Station Repair Field: flying near Astrion Citadel or Helios Relay restores hull, shields & damaged modules
      const needsStationRepair =
        this.hull < spec.stats.maxHull - 0.5 ||
        this.shield < spec.stats.maxShield - 0.5 ||
        this.shipDamage.overallLevel !== 'NOMINAL';
      if (needsStationRepair) {
        let inRepairField = false;
        for (const st of UNIVERSE_STATIONS) {
          const stDist = this.playerModel.root.position.distanceTo(
            _v1.set(st.position[0], st.position[1], st.position[2])
          );
          if (stDist < 280) {
            inRepairField = true;
            this.hull = Math.min(spec.stats.maxHull, this.hull + 18 * simDt);
            this.shield = Math.min(spec.stats.maxShield, this.shield + 32 * simDt);
            const hullPctNow = (this.hull / Math.max(1, spec.stats.maxHull)) * 100;
            const rep = applyStationRepairTick(this.shipDamage, simDt, hullPctNow);
            this.shipDamage = rep.nextState;
            this.syncDetachedPlayerParts(false);
            if (this.repairBannerCooldown <= 0) {
              this.repairBannerCooldown = 5.0;
              this.pushEvent(`ORBITAL REPAIR FIELD · ${st.name.toUpperCase()}`, 'discovery');
            }
            break;
          }
        }
        if (!inRepairField && this.shipDamage.stationRepairActive) {
          this.shipDamage = { ...this.shipDamage, stationRepairActive: false };
        }
      }

      // Hybrid Dynamic Third-Person Chase Camera (360° flip-free slerp, sharp-turn lag,
      // speed/boost pullback & FOV, combat lock bias, planet/station collision avoidance, touch orbit)
      const reticleLock = this.findReticleTarget();
      const consumeOrbitYaw = this.orbitDeltaYaw;
      const consumeOrbitPitch = this.orbitDeltaPitch;
      this.orbitDeltaYaw = 0;
      this.orbitDeltaPitch = 0;

      this.chaseCamState = stepHybridChaseCamera(
        this.chaseCamState,
        {
          shipPos: this.flight.position,
          shipQuat: this.flight.quaternion,
          shipVel: this.flight.velocity,
          speed: this.flight.speed,
          maxSpeed: spec.stats.maxSpeed,
          boostSpeed: spec.stats.boostSpeed,
          isBoosting: this.flight.isBoosting,
          yawInput: input.yaw,
          pitchInput: input.pitch,
          strafeX: input.strafeX,
          strafeY: input.strafeY,
          turnIntensity: this.bankingState.turnIntensity,
          visualBankRad: this.bankingState.angleRad,
          surfaceAltitude: this.flight.surfaceAltitude,
          atmosphereFactor: this.flight.atmosphereFactor,
          inAtmosphere: this.flight.inAtmosphere,
          lockedTargetPos: reticleLock
            ? { x: reticleLock.worldPos.x, y: reticleLock.worldPos.y, z: reticleLock.worldPos.z }
            : null,
          manualOrbitActive: this.orbitPointerId !== null,
          orbitDeltaYaw: consumeOrbitYaw,
          orbitDeltaPitch: consumeOrbitPitch,
          isCompactViewport: (this.container.clientWidth || window.innerWidth) < 920,
          planets: this.planetarySystem.planets,
          obstacleSpheres: this.cameraObstacles,
        },
        simDt
      );

      this.camPos.set(
        this.chaseCamState.position.x,
        this.chaseCamState.position.y,
        this.chaseCamState.position.z
      );
      this.camLook.set(
        this.chaseCamState.lookAt.x,
        this.chaseCamState.lookAt.y,
        this.chaseCamState.lookAt.z
      );

      // Decaying trauma shake + progressive hull-damage instability shake (transverse harmonic wave, zero Z-axis distance jitter!)
      this.cameraShakeTrauma = Math.max(0, this.cameraShakeTrauma - 2.4 * simDt);
      this.hitImpactPulse = Math.max(0, this.hitImpactPulse - 2.8 * simDt);
      const hullPct = (this.hull / Math.max(1, spec.stats.maxHull)) * 100;
      const dmgFeedback = computeDamageFeedback(hullPct, this.hitImpactPulse);

      if (this.chromaticPass) {
        const hasDamageEffect = dmgFeedback.chromaticOffset > 0.0001 || dmgFeedback.severity > 0.001;
        this.chromaticPass.enabled = hasDamageEffect;
        if (hasDamageEffect) {
          this.chromaticPass.uniforms.uChromaticOffset.value = dmgFeedback.chromaticOffset;
          this.chromaticPass.uniforms.uDamageIntensity.value = dmgFeedback.severity;
          this.chromaticPass.uniforms.uTime.value = this.elapsedTime;
        }
      }

      const atmoBuffet =
        this.flight.reentryHeat > 0.15
          ? this.flight.reentryHeat * 0.16
          : 0;
      const traumaAmp = this.cameraShakeTrauma * this.cameraShakeTrauma * 0.95 + atmoBuffet + dmgFeedback.cameraShakeAmp;
      const waveX = Math.sin(this.elapsedTime * 31.0) * 0.6 + Math.cos(this.elapsedTime * 53.0) * 0.4;
      const waveY = Math.cos(this.elapsedTime * 27.0) * 0.6 + Math.sin(this.elapsedTime * 47.0) * 0.4;
      // Apply shake purely along camera transverse Right & Up axes so longitudinal camera-to-ship distance NEVER glitches!
      _v1.set(1, 0, 0).applyQuaternion(this.playerModel.root.quaternion);
      _v2.set(0, 1, 0).applyQuaternion(this.playerModel.root.quaternion);
      this.camera.position.set(
        this.camPos.x + (_v1.x * waveX + _v2.x * waveY) * traumaAmp,
        this.camPos.y + (_v1.y * waveX + _v2.y * waveY) * traumaAmp,
        this.camPos.z + (_v1.z * waveX + _v2.z * waveY) * traumaAmp
      );
      this.camera.up
        .set(this.chaseCamState.up.x, this.chaseCamState.up.y, this.chaseCamState.up.z)
        .normalize();
      this.camera.lookAt(this.camLook);

      this.camera.fov = this.chaseCamState.fov;
      this.camera.updateProjectionMatrix();

      // Update live 3D predicted orbital & atmospheric trajectory AFTER camera sync so ribbon billboarding is exact
      this.updateOrbitalTrajectoryVisual(simDt);

      // Update location discovery rewards
      this.checkLocationDiscoveries();

      // Broadcast player kinematics over WebSocket at ~18Hz
      this.netEmitAccum += simDt;
      if (this.netEmitAccum >= 0.055) {
        this.netEmitAccum = 0;
        this.network.send({
          type: 'state',
          x: this.flight.position.x,
          y: this.flight.position.y,
          z: this.flight.position.z,
          qx: this.flight.quaternion.x,
          qy: this.flight.quaternion.y,
          qz: this.flight.quaternion.z,
          qw: this.flight.quaternion.w,
          vx: this.flight.velocity.x,
          vy: this.flight.velocity.y,
          vz: this.flight.velocity.z,
          speed: this.flight.speed,
          boosting: this.flight.isBoosting,
        });
      }
    }

    // Interpolate Remote Multiplayer Ships
    if (simDt > 0) {
      const interpAlpha = 1 - Math.exp(-10 * simDt);
      for (const r of this.remoteShips.values()) {
        r.model.root.position.lerp(r.targetPos, interpAlpha);
        r.model.root.quaternion.slerp(r.targetQuat, interpAlpha);
        r.model.updateAnimation(this.elapsedTime, r.state.speed > 40 ? 0.85 : 0.25, r.state.boosting, 0, 0);
      }

      // Update autonomous drones + projectile collisions + pooled velocity-aligned particle/streak/debris effects
      this.updateDrones(simDt);
      const nearestForDebris = this.planetManager.getPlanetById(this.flight.nearestPlanetId);
      const debrisEnv = nearestForDebris
        ? {
            center: {
              x: nearestForDebris.position[0],
              y: nearestForDebris.position[1],
              z: nearestForDebris.position[2],
            },
            radius: nearestForDebris.radius,
            gravity: this.flight.gravityPull,
            airDensityKgM3: this.flight.airDensityKgM3 ?? 0,
          }
        : null;
      this.effects.update(
        simDt,
        this.playerModel.root.position,
        this.playerModel.root.quaternion,
        this.flight.speed,
        this.flight.isBoosting,
        this.flight.velocity,
        this.flight.atmosphereFactor,
        debrisEnv
      );
      this.resolveProjectileCollisions();
    }

    // Update Planets (Frustum-Culled Cube-Sphere Quadtree LOD), Space Stations, Asteroid Fields, Atmosphere Sky
    const nearestPlanet = this.planetManager.getPlanetById(this.flight.nearestPlanetId);
    const atmoColor = nearestPlanet ? _atmoColor.set(nearestPlanet.atmosphereColor) : null;
    if (nearestPlanet) {
      _planetUp
        .set(
          this.camera.position.x - nearestPlanet.position[0],
          this.camera.position.y - nearestPlanet.position[1],
          this.camera.position.z - nearestPlanet.position[2]
        )
        .normalize();
    } else {
      _planetUp.set(0, 1, 0);
    }
    this.spaceEnv.update(
      this.camera.position,
      this.elapsedTime,
      atmoColor,
      this.flight.atmosphereFactor,
      _planetUp,
      {
        cloudImmersion: this.flight.cloudImmersion ?? 0,
        cloudColorHex: this.flight.activeCloudColor ?? undefined,
        visibilityMeters: this.flight.visibilityMeters ?? 999999,
        windVelocity: this.flight.windVelocity,
        cameraQuaternion: this.camera.quaternion,
      }
    );
    this.camera.updateMatrixWorld();
    this.planetManager.update(this.elapsedTime, simDt, this.camera);
    for (const st of this.stations) {
      st.update(this.elapsedTime, this.camera.position);
    }
    this.asteroidFields.update(this.elapsedTime, this.camera.position);

    // Hardware-GPU Adaptive Dynamic Resolution Scaling (preserves full visual quality & 60fps smoothness)
    if (!this.isSoftwareGl) {
      this.drsAccum += rawDt;
      if (this.drsAccum >= 0.65) {
        this.drsAccum = 0;
        const baseDpr = Math.min(window.devicePixelRatio || 1, this.settings.quality === 'LOW' ? 1.25 : 2);
        let nextScale = this.drsScale;
        if (this.fpsAvg < 52 && this.drsScale > 0.78) {
          nextScale = Math.max(0.78, this.drsScale - 0.06);
        } else if (this.fpsAvg > 57 && this.drsScale < 1.0) {
          nextScale = Math.min(1.0, this.drsScale + 0.04);
        }
        if (Math.abs(nextScale - this.drsScale) > 0.01) {
          this.drsScale = nextScale;
          const targetRatio = Math.max(1, baseDpr * this.drsScale);
          this.renderer.setPixelRatio(targetRatio);
          if (this.composer) {
            this.composer.setPixelRatio(targetRatio);
          }
        }
      }
    }

    // Render frame (GPU composer with Bloom vs direct software-WebGL render)
    if (this.composer) {
      this.composer.render();
    } else {
      this.renderer.render(this.scene, this.camera);
    }

    // Emit throttled HUD snapshot at <= 10Hz
    this.hudEmitAccum += rawDt;
    if (this.hudEmitAccum >= 0.1) {
      this.hudEmitAccum = 0;
      this.emitHud();
    }

    this.scheduleNextFrame();
  };

  /**
   * Paces continuous frames with WebGL fenceSync + 80ms breath on software WebGL
   * (SwiftShader / llvmpipe) and full 60Hz+ requestAnimationFrame on real GPUs.
   */
  private scheduleNextFrame() {
    if (this.destroyed) return;
    if (this.isSoftwareGl) {
      const gl = this.renderer.getContext() as WebGL2RenderingContext;
      const sync = gl.fenceSync ? gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0) : null;
      gl.flush();
      const poll = () => {
        if (this.destroyed) return;
        const state = sync ? gl.getSyncParameter(sync, gl.SYNC_STATUS) : gl.SIGNALED;
        if (state === gl.UNSIGNALED) {
          this.frameId = window.setTimeout(poll, 5);
        } else {
          if (sync) gl.deleteSync(sync);
          this.frameId = window.setTimeout(this.tick, 80);
        }
      };
      this.frameId = window.setTimeout(poll, 5);
    } else {
      this.frameId = requestAnimationFrame(this.tick);
    }
  }

  private buildRadarContacts(): RadarContact[] {
    const contacts: RadarContact[] = [];
    const pos = this.playerModel.root.position;
    const invQuat = _q2.copy(this.playerModel.root.quaternion).invert();
    const radarRange = this.radarRange;

    const pushContact = (
      id: string,
      label: string,
      kind: RadarContact['kind'],
      wx: number,
      wy: number,
      wz: number,
      hostile: boolean,
      team?: 'none' | 'alpha' | 'omega'
    ) => {
      _v1.set(wx - pos.x, wy - pos.y, wz - pos.z);
      const dist = _v1.length();
      if (dist > radarRange * 2.5 && kind !== 'planet') return;
      _v1.applyQuaternion(invQuat);
      const rx = THREE.MathUtils.clamp(_v1.x / radarRange, -1, 1);
      const rz = THREE.MathUtils.clamp(_v1.z / radarRange, -1, 1);
      const len = Math.hypot(rx, rz);
      const clampedX = len > 0.94 ? (rx / len) * 0.94 : rx;
      const clampedZ = len > 0.94 ? (rz / len) * 0.94 : rz;
      contacts.push({
        id,
        label,
        kind,
        relX: clampedX,
        relZ: clampedZ,
        relY: THREE.MathUtils.clamp(_v1.y / 500, -1, 1),
        distance: Math.round(dist),
        hostile,
        team,
      });
    };

    for (const p of this.planetarySystem.planets) {
      pushContact(p.id, p.name, 'planet', p.position[0], p.position[1], p.position[2], false);
    }
    for (const s of UNIVERSE_STATIONS) {
      pushContact(s.id, s.name, 'station', s.position[0], s.position[1], s.position[2], false);
    }
    for (const d of this.drones) {
      if (d.koTimer > 0 || d.respawnTimer > 0) continue;
      pushContact(d.id, d.label, 'drone', d.position.x, d.position.y, d.position.z, true, d.team);
    }
    for (const r of this.remoteShips.values()) {
      if (!r.state.alive) continue;
      const hostile =
        this.mode === 'arena-ffa' ||
        (this.mode === 'arena-tdm' && r.state.team !== this.playerTeam);
      pushContact(
        r.id,
        r.state.callsign,
        'player',
        r.model.root.position.x,
        r.model.root.position.y,
        r.model.root.position.z,
        hostile,
        r.state.team
      );
    }

    return contacts;
  }

  private emitHud() {
    const spec = SHIP_SPECS[this.shipId];
    const nearest = this.planetManager.getPlanetById(this.flight.nearestPlanetId);
    const lock = this.phase === 'playing' ? this.findReticleTarget() : null;

    let nearestStationName: string | null = null;
    let nearestStationDist: number | null = null;
    for (const st of UNIVERSE_STATIONS) {
      const d = this.playerModel.root.position.distanceTo(
        _v1.set(st.position[0], st.position[1], st.position[2])
      );
      if (nearestStationDist === null || d < nearestStationDist) {
        nearestStationDist = Math.round(d);
        nearestStationName = st.name;
      }
    }

    const forwardWorld = _v2.copy(_forwardLocal).applyQuaternion(this.playerModel.root.quaternion);
    const headingDeg = Math.round(((Math.atan2(forwardWorld.x, -forwardWorld.z) * 180) / Math.PI + 360) % 360);
    const shieldRecharging =
      this.elapsedTime - this.lastDamagedTime > 3.2 && this.shield < spec.stats.maxShield - 0.5;

    const hullPctNow = (this.hull / Math.max(1, spec.stats.maxHull)) * 100;
    const dmgNow = computeDamageFeedback(hullPctNow, this.hitImpactPulse);

    const snap: HudSnapshot = {
      phase: this.phase,
      mode: this.mode,
      flightMode: this.settings.flightMode ?? 'assisted',
      speed: Math.round(this.flight.speed),
      maxSpeed: spec.stats.maxSpeed,
      throttle: Math.min(1, this.flight.speed / spec.stats.maxSpeed),
      targetThrottle: Math.round(this.touchInput.throttleSlider * 100),
      headingDeg,
      visualBankDeg: Math.round(this.bankingState.angleDeg),
      atmospherePct: Math.round(this.flight.atmosphereFactor * 100),
      reentryHeat: Math.round(this.flight.reentryHeat * 100),
      boostEnergy: Math.round(this.flight.boostEnergy),
      isBoosting: this.flight.isBoosting,
      weaponHeat: Math.round(this.weaponHeat),
      shield: Math.round(this.shield),
      maxShield: spec.stats.maxShield,
      shieldRecharging,
      hull: Math.round(this.hull),
      maxHull: spec.stats.maxHull,
      altitude: Math.round(this.flight.surfaceAltitude),
      nearestPlanet: nearest
        ? {
            id: nearest.id,
            name: nearest.name,
            biome: nearest.biome,
            planetClass: nearest.planetClass,
            isMoon: nearest.isMoon,
            altitude: Math.round(this.flight.surfaceAltitude),
            inAtmosphere: this.flight.inAtmosphere,
            gravityPull: Math.round(this.flight.gravityPull * 10) / 10,
            orbitalState: this.flight.orbitalState,
            circularOrbitSpeed: Math.round(this.flight.circularOrbitSpeed),
            escapeVelocity: Math.round(this.flight.escapeVelocity),
            surfaceTempK: nearest.climate?.meanTempK,
            overOcean: this.flight.overOcean,
            overLava: this.flight.overLava,
            periapsisAlt: this.flight.periapsisAlt,
            apoapsisAlt: this.flight.apoapsisAlt,
            orbitalEccentricity: this.flight.orbitalEccentricity,
            machNumber: this.flight.machNumber,
            surfaceFrictionMu: this.flight.surfaceFrictionMu,
            gearCompressionPct: Math.round((this.flight.gearCompressionRatio ?? 0) * 100),
            pressureAtm: this.flight.pressureAtm,
            dynamicPressureKpa: this.flight.dynamicPressureKpa,
            airDensityKgM3: this.flight.airDensityKgM3,
            ambientTempK: this.flight.ambientTempK,
            windSpeedMs: this.flight.windSpeedMs,
            cloudImmersion: this.flight.cloudImmersion,
            activeCloudLayerName: this.flight.activeCloudLayerName,
            visibilityMeters: this.flight.visibilityMeters,
            atmosphereCategory: this.flight.atmosphereCategory,
            pressureStress: this.flight.pressureStress,
          }
        : null,
      dynamicPressureKpa: this.flight.dynamicPressureKpa,
      cloudImmersion: this.flight.cloudImmersion,
      pressureStress: this.flight.pressureStress,
      nearestStationName,
      nearestStationDist,
      radarContacts: this.buildRadarContacts(),
      radarRange: this.radarRange,
      damageSeverity: dmgNow.severity,
      hitImpact: Number(this.hitImpactPulse.toFixed(3)),
      shipDamage: buildShipDamageHudSnapshot(this.shipDamage),
      systemSeed: this.planetarySystem.seed,
      systemName: this.planetarySystem.name,
      starClass: this.planetarySystem.star.spectralClass,
      onlinePlayers: this.remoteShips.size + 1,
      matchTimeRemaining: Math.round(this.matchTimeRemaining),
      playerKills: this.playerKills,
      playerDeaths: this.playerDeaths,
      teamAlphaScore: this.teamAlphaScore,
      teamOmegaScore: this.teamOmegaScore,
      playerTeam: this.playerTeam,
      targetLockedName: lock ? lock.label : null,
      targetLockedDist: lock ? Math.round(lock.dist) : null,
      targetLockedHullPct: lock ? lock.hullPct : null,
      autoLevel: this.settings.autoLevel,
      connected: this.network.connected,
      fps: Math.round(this.fpsAvg),
      quality: this.settings.quality,
      surfaceWarning: this.flight.surfaceWarning,
      recentEvent: this.recentEvent,
      matchOutcome: this.matchOutcome,
      runXpEarned: this.runXpEarned,
      runCreditsEarned: this.runCreditsEarned,
    };

    this.callbacks.onHudUpdate(snap);
  }

  private createApsisMarkerSprite(label: string, accentHex: string): THREE.Sprite {
    const canvas = document.createElement('canvas');
    canvas.width = 128;
    canvas.height = 64;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.clearRect(0, 0, 128, 64);
      // Outer diamond reticle + crisp label
      ctx.strokeStyle = accentHex;
      ctx.lineWidth = 3;
      ctx.fillStyle = 'rgba(4, 12, 26, 0.84)';
      ctx.beginPath();
      ctx.roundRect(14, 12, 100, 40, 8);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 22px "JetBrains Mono", monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, 64, 33);
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    const mat = new THREE.SpriteMaterial({
      map: tex,
      transparent: true,
      opacity: 0.88,
      depthWrite: false,
      depthTest: false,
      sizeAttenuation: false,
    });
    const sprite = new THREE.Sprite(mat);
    sprite.scale.set(0.052, 0.026, 1);
    sprite.visible = false;
    return sprite;
  }

  private updateOrbitalTrajectoryVisual(dt: number) {
    this.orbitPredictAccum += dt;
    if (this.orbitPredictAccum < 0.016) return;
    this.orbitPredictAccum = 0;

    const nearest = this.planetManager.getPlanetById(this.flight.nearestPlanetId);
    if (
      !nearest ||
      this.flight.speed < 5 ||
      this.flight.surfaceTouchdown ||
      this.flight.surfaceAltitude < 8
    ) {
      this.orbitTrajectoryGroup.visible = false;
      this.lastTrajectorySummary = null;
      return;
    }

    const spec = SHIP_SPECS[this.shipId];
    const dmgMods = computeDamageFlightModifiers(this.shipDamage);

    const pred = predictOrbitalTrajectory3D(
      this.flight.position,
      this.flight.velocity,
      nearest,
      this.planetarySystem.planets,
      this.orbitTrajectoryBuffer,
      this.orbitTrajectoryMaxPoints,
      {
        shipId: this.shipId,
        shipMassTonnes: spec.stats.mass,
        statDragArea: spec.stats.dragArea,
        quaternion: this.flight.quaternion,
        aeroLiftMult: dmgMods.aeroLiftMult,
        aeroDragPenaltyMult: dmgMods.aeroDragPenaltyMult,
        elapsedTime: this.elapsedTime,
        star: this.planetarySystem.star,
        outColorsRGB: this.orbitTrajectoryColorBuffer,
        hullClearanceRadius: 4.2,
      }
    );

    if (pred.pointCount < 3 || pred.regime === 'none') {
      this.orbitTrajectoryGroup.visible = false;
      this.lastTrajectorySummary = null;
      return;
    }

    this.lastTrajectorySummary = {
      regime: pred.regime,
      pointCount: pred.pointCount,
      inAtmospherePrediction: pred.inAtmospherePrediction,
      aerobrakingDetected: pred.aerobrakingDetected,
      timeToImpactSec: pred.timeToImpactSec,
      impactSpeedMs: pred.impactSpeedMs,
      impactBodyId: pred.impactBodyId,
    };

    this.orbitTrajectoryGroup.visible = true;
    const posAttr = this.orbitTrajectoryGeometry.getAttribute('position') as THREE.BufferAttribute;
    posAttr.needsUpdate = true;
    const colorAttr = this.orbitTrajectoryGeometry.getAttribute('color') as THREE.BufferAttribute;
    colorAttr.needsUpdate = true;
    this.orbitTrajectoryGeometry.setDrawRange(0, pred.pointCount);

    // Build camera-facing volumetric ribbon along the predicted trajectory so it stays crisp over bright planets
    const camPos = this.camera.position;
    const nPts = pred.pointCount;
    for (let i = 0; i < nPts; i++) {
      const idx = i * 3;
      const px = this.orbitTrajectoryBuffer[idx];
      const py = this.orbitTrajectoryBuffer[idx + 1];
      const pz = this.orbitTrajectoryBuffer[idx + 2];

      const prevIdx = Math.max(0, i - 1) * 3;
      const nextIdx = Math.min(nPts - 1, i + 1) * 3;
      let tx = this.orbitTrajectoryBuffer[nextIdx] - this.orbitTrajectoryBuffer[prevIdx];
      let ty = this.orbitTrajectoryBuffer[nextIdx + 1] - this.orbitTrajectoryBuffer[prevIdx + 1];
      let tz = this.orbitTrajectoryBuffer[nextIdx + 2] - this.orbitTrajectoryBuffer[prevIdx + 2];
      const tLen = Math.hypot(tx, ty, tz) || 1;
      tx /= tLen;
      ty /= tLen;
      tz /= tLen;

      const vx = camPos.x - px;
      const vy = camPos.y - py;
      const vz = camPos.z - pz;
      const camDist = Math.hypot(vx, vy, vz) || 1;

      // Side vector = normalize(tangent x viewDir)
      let sx = ty * vz - tz * vy;
      let sy = tz * vx - tx * vz;
      let sz = tx * vy - ty * vx;
      const sLen = Math.hypot(sx, sy, sz) || 1;
      sx /= sLen;
      sy /= sLen;
      sz /= sLen;

      // Apparent angular half-width scales sleekly with camera distance and tapers cleanly from ship center
      const taperIn = Math.min(1, i / 3);
      const halfW = Math.max(0.08, Math.min(9.0, camDist * 0.00145)) * taperIn;
      const rIdx = i * 6;
      this.orbitTrajectoryRibbonPositions[rIdx] = px - sx * halfW;
      this.orbitTrajectoryRibbonPositions[rIdx + 1] = py - sy * halfW;
      this.orbitTrajectoryRibbonPositions[rIdx + 2] = pz - sz * halfW;
      this.orbitTrajectoryRibbonPositions[rIdx + 3] = px + sx * halfW;
      this.orbitTrajectoryRibbonPositions[rIdx + 4] = py + sy * halfW;
      this.orbitTrajectoryRibbonPositions[rIdx + 5] = pz + sz * halfW;

      const cr = this.orbitTrajectoryColorBuffer[idx];
      const cg = this.orbitTrajectoryColorBuffer[idx + 1];
      const cb = this.orbitTrajectoryColorBuffer[idx + 2];
      this.orbitTrajectoryRibbonColors[rIdx] = cr;
      this.orbitTrajectoryRibbonColors[rIdx + 1] = cg;
      this.orbitTrajectoryRibbonColors[rIdx + 2] = cb;
      this.orbitTrajectoryRibbonColors[rIdx + 3] = cr;
      this.orbitTrajectoryRibbonColors[rIdx + 4] = cg;
      this.orbitTrajectoryRibbonColors[rIdx + 5] = cb;
    }
    (this.orbitTrajectoryRibbonGeometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
    (this.orbitTrajectoryRibbonGeometry.getAttribute('color') as THREE.BufferAttribute).needsUpdate = true;
    this.orbitTrajectoryRibbonGeometry.setDrawRange(0, Math.max(0, (nPts - 1) * 6));

    // Align 3D Impact Target Ring flush with the planetary surface normal at the exact predicted impact point
    if (pred.impactPosition) {
      const impBody =
        (pred.impactBodyId && this.planetManager.getPlanetById(pred.impactBodyId)) || nearest;
      const ix = pred.impactPosition.x;
      const iy = pred.impactPosition.y;
      const iz = pred.impactPosition.z;
      const nx = ix - impBody.position[0];
      const ny = iy - impBody.position[1];
      const nz = iz - impBody.position[2];
      const nLen = Math.hypot(nx, ny, nz) || 1;
      const upNormal = _v1.set(nx / nLen, ny / nLen, nz / nLen);
      this.impactRingMesh.position.set(
        ix + upNormal.x * 1.4,
        iy + upNormal.y * 1.4,
        iz + upNormal.z * 1.4
      );
      this.impactRingMesh.quaternion.setFromUnitVectors(_v2.set(0, 0, 1), upNormal);
      const ringCamDist = this.camera.position.distanceTo(this.impactRingMesh.position);
      const ringRadius = Math.max(8, Math.min(85, ringCamDist * 0.022));
      this.impactRingMesh.scale.set(ringRadius, ringRadius, 1);
      this.impactRingMesh.visible = true;
    } else {
      this.impactRingMesh.visible = false;
    }

    const updateMarker = (
      sprite: THREE.Sprite,
      pos: { x: number; y: number; z: number } | null,
      minCamDist = 85
    ) => {
      if (!pos) {
        sprite.visible = false;
        return;
      }
      sprite.position.set(pos.x, pos.y, pos.z);
      const camDist = this.camera.position.distanceTo(sprite.position);
      if (camDist < minCamDist) {
        sprite.visible = false;
        return;
      }
      sprite.visible = true;
      sprite.scale.set(0.052, 0.026, 1);
    };

    updateMarker(this.peMarker, pred.pePosition, 95);
    updateMarker(this.apMarker, pred.apPosition, 95);
    updateMarker(this.atmoEntryMarker, pred.atmoEntryPosition, 75);
    updateMarker(this.impactMarker, pred.impactPosition, 26);
  }

  public dispose() {
    this.destroyed = true;
    cancelAnimationFrame(this.frameId);
    clearTimeout(this.frameId);

    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('mousemove', this.onMouseMove);
    window.removeEventListener('mousedown', this.onMouseDown);
    window.removeEventListener('mouseup', this.onMouseUp);
    window.removeEventListener('blur', this.onWindowBlur);
    document.removeEventListener('visibilitychange', this.onVisibilityChange);
    document.removeEventListener('pointerlockchange', this.onPointerLockChange);
    this.renderer.domElement.removeEventListener('pointerdown', this.onCanvasPointerDown);
    this.renderer.domElement.removeEventListener('pointermove', this.onCanvasPointerMove);
    this.renderer.domElement.removeEventListener('pointerup', this.onCanvasPointerUp);
    this.renderer.domElement.removeEventListener('pointercancel', this.onCanvasPointerUp);
    this.renderer.domElement.removeEventListener('contextmenu', this.onCanvasContextMenu);
    this.renderer.domElement.removeEventListener('webglcontextlost', this.onContextLost);
    this.resizeObserver.disconnect();

    this.network.dispose();
    this.sound.dispose();
    this.rapierWorld?.dispose();
    this.rapierWorld = null;
    this.orbitTrajectoryGeometry.dispose();
    this.orbitTrajectoryMaterial.dispose();
    this.orbitTrajectoryRibbonGeometry.dispose();
    this.orbitTrajectoryRibbonMaterial.dispose();
    this.impactRingMesh.geometry.dispose();
    (this.impactRingMesh.material as THREE.Material).dispose();
    this.peMarker.material.map?.dispose();
    this.peMarker.material.dispose();
    this.apMarker.material.map?.dispose();
    this.apMarker.material.dispose();
    this.atmoEntryMarker.material.map?.dispose();
    this.atmoEntryMarker.material.dispose();
    this.impactMarker.material.map?.dispose();
    this.impactMarker.material.dispose();
    this.playerModel.dispose();
    for (const r of this.remoteShips.values()) r.model.dispose();
    for (const d of this.drones) d.model.dispose();
    this.effects.dispose();
    this.planetManager.dispose();
    for (const st of this.stations) st.dispose();
    this.asteroidFields.dispose();
    this.spaceEnv.dispose();
    this.envTexture?.dispose();
    this.composer?.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}

