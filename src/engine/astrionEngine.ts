import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { LIVERY_SPECS, SHIP_SPECS } from '../../shared/constants/ships';
import {
  SPAWN_POINTS,
  UNIVERSE_ASTEROID_BELTS,
  UNIVERSE_PLANETS,
  UNIVERSE_STATIONS,
} from '../../shared/constants/universe';
import { computeDamageFeedback } from '../../shared/physics/damageFeedback';
import {
  createInitialFlightState,
  stepFlightPhysics,
  type FlightInput,
  type FlightState,
} from '../../shared/physics/flightPhysics';
import type {
  CombatEventBanner,
  GameMode,
  GamePhase,
  GameSettings,
  HudSnapshot,
  LiveryId,
  QualityLevel,
  RadarContact,
  RemotePilotState,
  ShipId,
} from '../../shared/types/game';
import { SoundEngine } from '../audio/soundEngine';
import { MultiplayerClient } from '../multiplayer/networkClient';
import { PlanetManager } from '../planets/planetManager';
import { ShipEffectsSystem } from '../ships/effects/shipEffects';
import { buildSpaceship, type SpaceshipBuildResult } from '../ships/generators/buildSpaceship';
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
        return;
      }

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
      float vig = pow(edgeMask, 1.75) * uDamageIntensity * 0.42 * pulse;
      col = mix(col, vec3(0.88, 0.08, 0.18), vig);
      gl_FragColor = vec4(col, 1.0);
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
  private readonly planetManager: PlanetManager;
  private readonly stations: SpaceStationInstance[] = [];
  private asteroidFields: AsteroidFieldManager;
  private readonly effects: ShipEffectsSystem;
  public readonly sound = new SoundEngine();
  private readonly network: MultiplayerClient;

  // Player state
  private phase: GamePhase = 'title';
  private mode: GameMode = 'open-world';
  private settings: GameSettings;
  private shipId: ShipId = 'vanguard';
  private liveryId: LiveryId = 'astrion-cobalt';
  private callsign = 'VANGUARD-01';
  private playerModel: SpaceshipBuildResult;
  private flight: FlightState;
  private shield = 120;
  private hull = 100;
  private lastDamagedTime = 0;
  private radarRange = 2200;
  private weaponCooldown = 0;
  private weaponHeat = 0;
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

  // Camera & Juice
  private readonly camPos = new THREE.Vector3(0, 26, 22);
  private readonly camLook = new THREE.Vector3(0, 18, -30);
  private cameraShakeTrauma = 0;
  private hitImpactPulse = 0;
  private hitstopTimer = 0;
  private titleMouseX = 0;
  private titleMouseY = 0;
  private eventSeq = 1;
  private recentEvent: CombatEventBanner | null = null;
  private recentEventTimer = 0;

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
    throttleSlider: 0.15,
    boost: false,
    brake: false,
    fire: false,
    fireQueued: false,
  };

  // Loop & Timers
  private frameId = 0;
  private lastFrameMs = performance.now();
  private elapsedTime = 0;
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

    // 1. WebGL2 Renderer with software-WebGL guard & ACES filmic tone mapping
    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isSoftwareGl && initialSettings.quality !== 'LOW',
      powerPreference: 'high-performance',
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

    // 2. Scene, Camera & Space-Tuned PBR Reflection Map
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(64, w / h, 0.5, 22000);

    // Optional GPU Bloom Post-Processing (strictly skipped on software WebGL & LOW quality)
    this.configurePostProcessing(w, h);

    // 3. Space Environment, Space PMREM IBL, Planets, Space Stations, Asteroid Fields
    const maxAniso = this.renderer.capabilities.getMaxAnisotropy();
    this.spaceEnv = createSpaceEnvironment(this.scene, this.settings.quality, this.isSoftwareGl);
    this.envTexture = createSpacePmremEnvironment(this.renderer, this.spaceEnv.sunDirection);
    this.scene.environment = this.envTexture;
    this.planetManager = new PlanetManager(
      UNIVERSE_PLANETS,
      this.spaceEnv.sunDirection,
      this.settings.quality,
      maxAniso
    );
    this.scene.add(this.planetManager.group);

    for (const stCfg of UNIVERSE_STATIONS) {
      const station = buildSpaceStation(stCfg, maxAniso);
      this.stations.push(station);
      this.scene.add(station.group);
    }

    this.asteroidFields = createAsteroidFields(UNIVERSE_ASTEROID_BELTS, this.settings.quality, maxAniso);
    this.scene.add(this.asteroidFields.group);

    // 4. Pooled Ship Visual Effects (Particles, Laser Bolts, Speed Streaks)
    this.effects = new ShipEffectsSystem(this.settings.quality);
    this.scene.add(this.effects.group);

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
      const bloom = new UnrealBloomPass(
        new THREE.Vector2(width, height),
        this.settings.quality === 'HIGH' ? 0.42 : 0.28,
        0.55,
        0.84
      );
      composer.addPass(bloom);
      const chromatic = new ShaderPass(ChromaticDamageShader);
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
      this.matchOutcome = null;
      // Snap camera smoothly behind ship on transition from Title
      const shipPos = _v1.set(this.flight.position.x, this.flight.position.y, this.flight.position.z);
      const shipQuat = _q1.set(
        this.flight.quaternion.x,
        this.flight.quaternion.y,
        this.flight.quaternion.z,
        this.flight.quaternion.w
      );
      this.camPos.copy(shipPos).add(_v2.set(0, 5.2, 16.5).applyQuaternion(shipQuat));
      this.camLook.copy(shipPos).add(_v2.set(0, 1.2, -32).applyQuaternion(shipQuat));
    } else {
      this.keys.clear();
      this.mouseDown = false;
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
    const spec = SHIP_SPECS[this.shipId];
    this.shield = spec.stats.maxShield;
    this.hull = spec.stats.maxHull;
    this.weaponHeat = 0;
    this.touchInput.throttleSlider = 0.15;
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
  }

  public updateSettings(next: GameSettings) {
    const qualityChanged = next.quality !== this.settings.quality;
    const autoLevelChanged = next.autoLevel !== this.settings.autoLevel;
    const mutedChanged = next.muted !== this.settings.muted;
    this.settings = { ...next };
    this.sound.setMuted(next.muted);
    this.sound.setVolume(next.masterVolume);

    if (autoLevelChanged && this.phase === 'playing') {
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

  public warpNearPlanet(planetId: string) {
    const planet = UNIVERSE_PLANETS.find((p) => p.id === planetId);
    if (!planet) return;
    // Place ship cleanly above atmosphere looking across the sunlit horizon
    const offsetDist = planet.radius + 135;
    const px = planet.position[0] + offsetDist * 0.45;
    const py = planet.position[1] + offsetDist * 0.45;
    const pz = planet.position[2] + offsetDist * 0.78;
    this.flight.position = { x: px, y: py, z: pz };
    this.flight.velocity = { x: 0, y: 0, z: -65 };
    this.flight.quaternion = { x: 0, y: 0, z: 0, w: 1 };
    this.pushEvent(`Hyper-Jump Complete · Approaching ${planet.name}`, 'discovery');
    this.sound.playDiscovery();
    this.emitHud();
  }

  public pushEvent(text: string, tone: CombatEventBanner['tone']) {
    this.recentEvent = { id: this.eventSeq++, text, tone };
    this.recentEventTimer = 3.8;
  }

  private handlePlayerDefeat(reason: string) {
    this.playerDeaths += 1;
    this.callbacks.onProgressionReward(0, 0, 0, 1);
    this.effects.spawnExplosion(
      this.flight.position.x,
      this.flight.position.y,
      this.flight.position.z,
      28,
      '#ff6b1a',
      '#38d9ff'
    );
    this.sound.playExplosion();
    this.pushEvent(reason, 'warning');
    if (this.mode === 'open-world') {
      // Quick orbital respawn in open world
      this.respawnPlayer(true);
    } else {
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
  }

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
    } else if (e.buttons & 1 || e.buttons & 2) {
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
    this.mouseSteerX = 0;
    this.mouseSteerY = 0;
  };

  private onVisibilityChange = () => {
    if (document.hidden) {
      this.keys.clear();
      this.mouseDown = false;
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
    if (this.composer) {
      this.composer.setSize(w, h);
    }
    if (this.bloomPass) {
      this.bloomPass.setSize(w, h);
    }
  }

  private sampleFlightInput(): FlightInput {
    const joySens = this.settings.joystickSensitivity ?? 1.0;

    // 1. Longitudinal thrust (Forward / Backward)
    let throttle = 0;
    if (this.keys.has('KeyW')) throttle += 1;
    if (this.keys.has('KeyS')) throttle -= 1;
    if (Math.abs(this.touchInput.moveY) > 0.04) throttle += this.touchInput.moveY;

    // 2. Lateral 6DOF strafing (Left / Right) — decoupled from yaw for true space maneuvering
    let strafeX = 0;
    if (this.keys.has('KeyD')) strafeX += 1;
    if (this.keys.has('KeyA')) strafeX -= 1;
    if (Math.abs(this.touchInput.moveX) > 0.04) strafeX += this.touchInput.moveX;

    // 3. Vertical 6DOF RCS thrusters (Ascend / Descend)
    let strafeY = 0;
    if (this.keys.has('KeyR')) strafeY += 1;
    if (this.keys.has('KeyF')) strafeY -= 1;
    if (Math.abs(this.touchInput.strafeY) > 0.04) strafeY += this.touchInput.strafeY;

    // 4. Yaw rotation (Left / Right)
    let yaw = 0;
    if (this.keys.has('ArrowLeft')) yaw += 1;
    if (this.keys.has('ArrowRight')) yaw -= 1;
    if (Math.abs(this.touchInput.lookX) > 0.04) yaw -= this.touchInput.lookX * joySens;
    yaw -= this.mouseSteerX;

    // 5. Pitch rotation (Up / Down)
    let pitch = 0;
    if (this.keys.has('ArrowUp') || this.keys.has('KeyI')) pitch += 1;
    if (this.keys.has('ArrowDown') || this.keys.has('KeyK')) pitch -= 1;
    if (Math.abs(this.touchInput.lookY) > 0.04) pitch -= this.touchInput.lookY * joySens;
    pitch -= this.mouseSteerY;
    if (this.settings.invertPitch) pitch = -pitch;

    // 6. Roll rotation (Counter-Clockwise / Clockwise)
    let roll = 0;
    if (this.keys.has('KeyQ')) roll += 1;
    if (this.keys.has('KeyE')) roll -= 1;
    if (Math.abs(this.touchInput.roll) > 0.04) roll += this.touchInput.roll;

    const boost = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight') || this.touchInput.boost;
    const brake = this.keys.has('ControlLeft') || this.keys.has('KeyC') || this.touchInput.brake;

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
      inertia: this.settings.flightInertia ?? 0.56,
    };
  }

  private firePlayerWeapon() {
    const spec = SHIP_SPECS[this.shipId];
    const anchors = this.playerModel.weaponAnchors;
    if (anchors.length === 0) return;

    const idx = this.weaponBarrelToggle % anchors.length;
    this.weaponBarrelToggle++;
    const localAnchor = anchors[idx];

    this.playerModel.root.updateMatrixWorld();
    _v1.copy(localAnchor).applyMatrix4(this.playerModel.root.matrixWorld);
    _v2.copy(_forwardLocal).applyQuaternion(this.playerModel.root.quaternion).normalize();

    // Subtle target auto-lead assist when aiming close to a drone or remote pilot
    const lock = this.findReticleTarget();
    if (lock && lock.dist < 950) {
      _v3.copy(lock.worldPos).sub(_v1).normalize();
      if (_v3.dot(_v2) > 0.965) {
        _v2.lerp(_v3, 0.55).normalize();
      }
    }

    const boltColor = LIVERY_SPECS[this.liveryId]?.emissiveCore || '#38d9ff';
    this.effects.spawnProjectile(
      this.network.playerId || 'local',
      true,
      spec.stats.weaponDamage,
      _v1.x,
      _v1.y,
      _v1.z,
      _v2.x,
      _v2.y,
      _v2.z,
      920 + this.flight.speed * 0.5,
      boltColor
    );

    this.sound.playLaser(this.shipId === 'titan');
    this.cameraShakeTrauma = Math.min(0.35, this.cameraShakeTrauma + 0.08);

    this.network.send({
      type: 'fire',
      ox: _v1.x,
      oy: _v1.y,
      oz: _v1.z,
      dx: _v2.x,
      dy: _v2.y,
      dz: _v2.z,
    });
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

      // 3 Distinct Archetype AI Policies
      const distToPlayer = d.position.distanceTo(playerPos);
      const engaged = this.phase === 'playing' && (this.mode !== 'open-world' || distToPlayer < 900);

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
      const cruiseSpeed = d.archetype === 'gunboat' ? 95 : d.archetype === 'flanker' ? 155 : 135;

      const damp = 1 - Math.exp(-2.8 * dt);
      d.velocity.lerp(_v2.multiplyScalar(cruiseSpeed), damp);
      d.position.addScaledVector(d.velocity, dt);

      // Smoothly orient nose along velocity or toward player during attack telegraph
      _v3.copy(d.telegraphTimer > 0 ? playerPos : _v1.copy(d.position).add(d.velocity));
      _m1.lookAt(d.position, _v3, _upLocal);
      _q1.setFromRotationMatrix(_m1);
      d.quaternion.slerp(_q1, 1 - Math.exp(-4.5 * dt));

      d.model.root.position.copy(d.position);
      d.model.root.quaternion.copy(d.quaternion);
      d.model.updateAnimation(this.elapsedTime, 0.85, false, 0, 0);

      // Fair attack token pool (max 2 drones firing concurrently) + 0.45s windup telegraph
      if (engaged && distToPlayer < 620 && this.elapsedTime > 4.0) {
        d.fireCooldown -= dt;
        if (d.telegraphTimer > 0) {
          d.telegraphTimer -= dt;
          d.model.materials.emissiveAccent.emissiveIntensity = 5.5;
          if (d.telegraphTimer <= 0) {
            d.model.materials.emissiveAccent.emissiveIntensity = 1.9;
            // Fire projectile toward player with fair dodgeable spread
            _v2.copy(playerPos).sub(d.position).normalize();
            _v2.x += (Math.random() - 0.5) * 0.06;
            _v2.y += (Math.random() - 0.5) * 0.06;
            _v2.z += (Math.random() - 0.5) * 0.06;
            _v2.normalize();
            const dmg = d.archetype === 'gunboat' ? 14 : 9;
            this.effects.spawnProjectile(
              d.id,
              false,
              dmg,
              d.position.x + _v2.x * 6,
              d.position.y + _v2.y * 6,
              d.position.z + _v2.z * 6,
              _v2.x,
              _v2.y,
              _v2.z,
              580,
              '#ff5a36'
            );
            d.fireCooldown = d.archetype === 'gunboat' ? 2.6 : 3.2;
          }
        } else if (d.fireCooldown <= 0 && attackers < 2) {
          attackers++;
          d.telegraphTimer = 0.42;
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
            if (d.shield > 0) {
              const abs = Math.min(d.shield, rem);
              d.shield -= abs;
              rem -= abs;
            }
            if (rem > 0) d.hull = Math.max(0, d.hull - rem);

            this.effects.spawnExplosion(pr.x, pr.y, pr.z, 8, '#38d9ff', '#ff9838');
            this.sound.playHit(d.shield > 0);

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
        // Incoming drone or remote projectile hitting local player
        const dx = pr.x - playerPos.x;
        const dy = pr.y - playerPos.y;
        const dz = pr.z - playerPos.z;
        if (dx * dx + dy * dy + dz * dz < 56) {
          pr.active = false;
          this.lastDamagedTime = this.elapsedTime;
          let rem = pr.damage;
          if (this.shield > 0) {
            const abs = Math.min(this.shield, rem);
            this.shield -= abs;
            rem -= abs;
          }
          if (rem > 0) {
            this.hull = Math.max(0, this.hull - rem);
          }
          this.effects.spawnExplosion(pr.x, pr.y, pr.z, 8, '#ff5a36', '#fde047');
          this.cameraShakeTrauma = Math.min(1, this.cameraShakeTrauma + 0.48);
          this.hitImpactPulse = 1.0;
          this.sound.playHit(this.shield > 0);
          if (this.hull <= 0) {
            this.handlePlayerDefeat('Hull Breached by Hostile Fire');
          }
        }
      }
    }
  }

  private checkLocationDiscoveries() {
    const pos = this.playerModel.root.position;
    for (const p of UNIVERSE_PLANETS) {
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
      const input = this.sampleFlightInput();
      this.flight = stepFlightPhysics(
        this.flight,
        input,
        spec.stats,
        UNIVERSE_PLANETS,
        simDt
      );

      // Apply ship transform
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
      const speedRatio = THREE.MathUtils.clamp(this.flight.speed / Math.max(1, spec.stats.maxSpeed), 0, 1.35);
      const visualThrust = Math.max(
        0.32,
        Math.abs(input.throttle),
        this.touchInput.throttleSlider,
        speedRatio * 0.9
      );
      this.playerModel.updateAnimation(
        this.elapsedTime,
        visualThrust,
        this.flight.isBoosting,
        input.roll - input.strafeX * 0.45,
        input.pitch
      );

      // Update dynamic Web Audio thruster drone
      this.sound.updateEngine(
        this.flight.speed / spec.stats.maxSpeed,
        this.flight.isBoosting,
        true
      );

      // Engine exhaust plasma particles
      this.particleAccum += simDt;
      const emitInterval = this.flight.isBoosting ? 0.016 : 0.04;
      if (this.particleAccum >= emitInterval && (this.flight.speed > 14 || visualThrust > 0.35)) {
        this.particleAccum = 0;
        this.playerModel.root.updateMatrixWorld();
        const exhaustColor = LIVERY_SPECS[this.liveryId]?.emissiveCore || '#00d8ff';
        for (const anchor of this.playerModel.engineAnchors) {
          _v1.copy(anchor).applyMatrix4(this.playerModel.root.matrixWorld);
          _v2.set(0, 0, 1).applyQuaternion(this.playerModel.root.quaternion);
          this.effects.spawnParticle(
            _v1.x,
            _v1.y,
            _v1.z,
            _v2.x * (this.flight.isBoosting ? 48 : 30) + (Math.random() - 0.5) * 4,
            _v2.y * (this.flight.isBoosting ? 48 : 30) + (Math.random() - 0.5) * 4,
            _v2.z * (this.flight.isBoosting ? 48 : 30) + (Math.random() - 0.5) * 4,
            this.flight.isBoosting ? 0.78 : 0.42,
            this.flight.isBoosting ? 0.34 : 0.22,
            exhaustColor
          );
        }
      }

      // Bleed sustained cruise throttle down when airbrake is held so releasing Brake stays calm
      if (input.brake && this.touchInput.throttleSlider > 0) {
        this.touchInput.throttleSlider = Math.max(0, this.touchInput.throttleSlider - simDt * 1.2);
      }

      // Weapons fire & heat dissipation (handles both held fire and quick single-tap queue)
      this.weaponCooldown = Math.max(0, this.weaponCooldown - simDt);
      this.weaponHeat = Math.max(0, this.weaponHeat - 28 * simDt);
      const wantsFire =
        this.keys.has('Space') ||
        this.mouseDown ||
        this.touchInput.fire ||
        this.touchInput.fireQueued;
      if (wantsFire && this.weaponCooldown <= 0 && this.weaponHeat < 95) {
        this.touchInput.fireQueued = false;
        this.weaponCooldown = 1 / spec.stats.fireRate;
        this.weaponHeat = Math.min(100, this.weaponHeat + 11);
        this.firePlayerWeapon();
      }

      // Shield regeneration when out of combat for 4s
      if (this.elapsedTime - this.lastDamagedTime > 4.0) {
        this.shield = Math.min(spec.stats.maxShield, this.shield + 14 * simDt);
      }

      // Dynamic 6DOF third-person chase camera with velocity pull-back, strafe/turn lead & smooth boost FOV
      const shipPos = this.playerModel.root.position;
      const shipQuat = this.playerModel.root.quaternion;
      const speedT = THREE.MathUtils.clamp(this.flight.speed / spec.stats.boostSpeed, 0, 1);
      const boostBack = (this.flight.isBoosting ? 4.8 : 0) + speedT * 2.2;
      const closeLift = this.flight.surfaceAltitude < 140 ? 1.8 : 0;
      const latOffset = input.yaw * -1.85 + input.strafeX * -1.45;
      const vertOffset = 4.35 + closeLift - input.pitch * 1.15 - input.strafeY * 0.85;
      const desiredOffset = _v1
        .set(latOffset, vertOffset, 14.8 + boostBack)
        .applyQuaternion(shipQuat);
      const desiredCamPos = _v2.copy(shipPos).add(desiredOffset);

      this.camPos.lerp(desiredCamPos, 1 - Math.exp(-8.2 * dt));

      const lookAhead = _v3
        .set(input.yaw * -2.8 + input.strafeX * 1.6, 1.15 + input.pitch * 2.2, -46)
        .applyQuaternion(shipQuat)
        .add(shipPos);
      this.camLook.lerp(lookAhead, 1 - Math.exp(-12.0 * dt));

      // Decaying trauma shake + progressive hull-damage instability shake + boost rumble
      this.cameraShakeTrauma = Math.max(0, this.cameraShakeTrauma - 2.4 * dt);
      this.hitImpactPulse = Math.max(0, this.hitImpactPulse - 2.8 * dt);
      const hullPct = (this.hull / Math.max(1, spec.stats.maxHull)) * 100;
      const dmgFeedback = computeDamageFeedback(hullPct, this.hitImpactPulse);

      if (this.chromaticPass) {
        this.chromaticPass.uniforms.uChromaticOffset.value = dmgFeedback.chromaticOffset;
        this.chromaticPass.uniforms.uDamageIntensity.value = dmgFeedback.severity;
        this.chromaticPass.uniforms.uTime.value = this.elapsedTime;
      }

      const boostRumble = this.flight.isBoosting ? 0.14 : 0;
      const shakeAmt = this.cameraShakeTrauma * this.cameraShakeTrauma * 1.45 + boostRumble;
      const hullShake = dmgFeedback.cameraShakeAmp;
      const hullWaveX = Math.sin(this.elapsedTime * 31.0) * 0.6 + Math.cos(this.elapsedTime * 53.0) * 0.4;
      const hullWaveY = Math.cos(this.elapsedTime * 27.0) * 0.6 + Math.sin(this.elapsedTime * 47.0) * 0.4;
      this.camera.position.set(
        this.camPos.x + (Math.random() - 0.5) * shakeAmt + hullWaveX * hullShake,
        this.camPos.y + (Math.random() - 0.5) * shakeAmt + hullWaveY * hullShake,
        this.camPos.z + (Math.random() - 0.5) * shakeAmt
      );
      this.camera.up.copy(_upLocal).applyQuaternion(shipQuat).normalize();
      this.camera.lookAt(this.camLook);

      const targetFov = 60 + speedT * 17 + (this.flight.isBoosting ? 7 : 0);
      this.camera.fov = THREE.MathUtils.damp(this.camera.fov, targetFov, 5.8, dt);
      this.camera.updateProjectionMatrix();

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

      // Update autonomous drones + projectile collisions + pooled particle effects
      this.updateDrones(simDt);
      this.effects.update(
        simDt,
        this.playerModel.root.position,
        this.playerModel.root.quaternion,
        this.flight.speed,
        this.flight.isBoosting
      );
      this.resolveProjectileCollisions();
    }

    // Update Planets (Frustum-Culled Cube-Sphere Quadtree LOD), Space Stations, Asteroid Fields, Atmosphere Fog
    const nearestPlanet = this.planetManager.getPlanetById(this.flight.nearestPlanetId);
    const atmoColor = nearestPlanet ? _atmoColor.set(nearestPlanet.atmosphereColor) : null;
    this.spaceEnv.update(this.camera.position, this.elapsedTime, atmoColor, this.flight.atmosphereFactor);
    this.camera.updateMatrixWorld();
    this.planetManager.update(this.elapsedTime, simDt, this.camera);
    for (const st of this.stations) {
      st.update(this.elapsedTime, this.camera.position);
    }
    this.asteroidFields.update(this.elapsedTime, this.camera.position);

    // Hardware-GPU Adaptive Dynamic Resolution Scaling (preserves full visual quality & 60fps smoothness)
    if (!this.isSoftwareGl) {
      this.drsAccum += rawDt;
      if (this.drsAccum >= 1.25) {
        this.drsAccum = 0;
        const baseDpr = Math.min(window.devicePixelRatio || 1, this.settings.quality === 'LOW' ? 1.25 : 2);
        let nextScale = this.drsScale;
        if (this.fpsAvg < 46 && this.drsScale > 0.8) {
          nextScale = Math.max(0.8, this.drsScale - 0.06);
        } else if (this.fpsAvg > 56 && this.drsScale < 1.0) {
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

    for (const p of UNIVERSE_PLANETS) {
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
      this.elapsedTime - this.lastDamagedTime > 4.0 && this.shield < spec.stats.maxShield - 0.5;

    const hullPctNow = (this.hull / Math.max(1, spec.stats.maxHull)) * 100;
    const dmgNow = computeDamageFeedback(hullPctNow, this.hitImpactPulse);

    const snap: HudSnapshot = {
      phase: this.phase,
      mode: this.mode,
      speed: Math.round(this.flight.speed),
      maxSpeed: spec.stats.maxSpeed,
      throttle: Math.min(1, this.flight.speed / spec.stats.maxSpeed),
      targetThrottle: Math.round(this.touchInput.throttleSlider * 100),
      headingDeg,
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
            altitude: Math.round(this.flight.surfaceAltitude),
            inAtmosphere: this.flight.inAtmosphere,
            gravityPull: Math.round(this.flight.gravityPull * 10) / 10,
          }
        : null,
      nearestStationName,
      nearestStationDist,
      radarContacts: this.buildRadarContacts(),
      radarRange: this.radarRange,
      damageSeverity: dmgNow.severity,
      hitImpact: Number(this.hitImpactPulse.toFixed(3)),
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
    this.renderer.domElement.removeEventListener('webglcontextlost', this.onContextLost);
    this.resizeObserver.disconnect();

    this.network.dispose();
    this.sound.dispose();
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
