/**
 * Aero Horizon 3D Flight Engine
 * Orchestrates WebGPU/WebGL2 rendering, TSL atmosphere & volumetric clouds,
 * Floating-Origin ENU world streaming, 6-DoF physics, FlyByWire fleet switching,
 * camera rigs, and unified zero-GC render loops.
 */

import * as THREE from 'three/webgpu';
import { CSMShadowNode } from 'three/addons/csm/CSMShadowNode.js';
import {
  QualityConfig,
  QualityPresetId,
  loadSavedQualityPreset,
  resolveQualityConfig,
  saveQualityPreset,
} from './qualityPresets';
import { FlightRenderPipeline } from './renderPipeline';
import { createDynamicIblScene, createPhysicalSkyMaterial } from './shaders/atmosphere';
import {
  VolumetricCloudController,
  createVolumetricCloudSystem,
} from './shaders/volumetricClouds';
import {
  GeoCoord,
  computeSunDirectionENU,
  geodeticToLocalScene,
  localSceneToGeodetic,
} from '../core/geodesy';
import { AirportDef, TeleportTarget, getAirportByIcao } from '../core/airports';
import { AircraftId, getAircraftProfile } from '../core/aircraftProfiles';
import {
  ControlInputs,
  FlightState,
  GroundContactSample,
  WeatherParams,
  createInitialFlightState,
  stepFlightPhysics,
} from '../physics/flightPhysics';
import {
  AtmosphereUniforms,
  createAtmosphereUniforms,
  createCloudLayerMaterial,
  createOceanMaterial,
  getCloudNoiseTexture,
} from './shaders/tslMaterials';
import {
  AircraftRig,
  buildAircraftById,
  loadCustomGLBAircraft,
  updateAircraftRig,
} from './aircraftBuilder';
import { AeroVfxSystem } from './aeroVfx';
import { RunwayVisual, buildAirportRunway } from './runwayBuilder';
import { WorldTerrainManager } from '../world/WorldTerrainManager';
import { GroundDetailScatter } from '../world/GroundDetailScatter';
import { LiveTrafficManager, TrafficContact } from '../world/LiveTrafficManager';
import { sampleProceduralElevation, setActiveDynamicAirport } from '../world/proceduralFallback';
import { FlightAudioEngine } from '../audio/flightAudio';
import { EbawSceneryManager, WindTurbineManager } from '../fableflight/sceneryBuilder';
import {
  GlobalAirport,
  GlobalWorldDb,
  NavaidStation,
  findNearestNavaids,
  globalAirportToAirportDef,
  loadGlobalWorldDb,
} from '../fableflight/worldDb';
import {
  ApLatMode,
  ApVertMode,
  AutopilotState,
  NavRadioReading,
  computeNavReading,
  createAutopilotState,
  stepAutopilot,
} from '../fableflight/autopilot';
import {
  AtcController,
  AtcMessage,
  TunedFrequency,
  buildAtcFrequencyList,
} from '../fableflight/atc';
import { FlightTracker, LandingRecord } from '../fableflight/flightLog';
import { ChallengeDef } from '../fableflight/challenges';
import { LocaleLang } from '../fableflight/locales';

export type SimPhase = 'title' | 'playing' | 'paused' | 'gameover';
export type CameraMode = 'chase' | 'cockpit' | 'orbit' | 'flyby';

export interface TelemetrySnapshot {
  iasKnots: number;
  tasKnots: number;
  mach: number;
  altFt: number;
  aglFt: number;
  headingDeg: number;
  pitchDeg: number;
  rollDeg: number;
  vsFpm: number;
  aoaDeg: number;
  gForce: number;
  throttlePct: number;
  flapsIndex: number;
  gearDown: boolean;
  brakes: boolean;
  parkingBrake: boolean;
  airbrake: boolean;
  afterburner: boolean;
  reverser: boolean;
  canopy: boolean;
  fuelPct: number;
  simRate: number;
  stalled: boolean;
  onGround: boolean;
  lat: number;
  lon: number;
  distanceKm: number;
  maxAltFt: number;
  flightTimeSec: number;
  backendLabel: string;
  dataSourceLabel: string;
  loadedTiles: number;
  aircraftId: AircraftId | 'custom';
  aircraftName: string;
  liveryId: string;
  nearestAirportIcao: string;
  nearestAirportDistKm: number;
  nearestAirportBearingDeg: number;
  ap: AutopilotState;
  nav: NavRadioReading;
  atcFreqLabel: string;
  atcPhase: string;
  atcSubtitle: AtcMessage | null;
  replayActive: boolean;
  replayPlaying: boolean;
  replayProgress: number;
  replayDurationSec: number;
  qualityPreset: QualityPresetId;
  resolvedQualityId: QualityConfig['id'];
  trafficContacts: TrafficContact[];
}

export interface FlightEngineCallbacks {
  onTelemetry: (t: TelemetrySnapshot) => void;
  onPhaseChange: (phase: SimPhase) => void;
  onCameraModeChange: (mode: CameraMode) => void;
  onToast: (msg: string) => void;
  onLanding?: (record: LandingRecord) => void;
  onDrawerHotkey?: (tab: 'flight' | 'map') => void;
  onWorldDbLoaded?: (db: GlobalWorldDb) => void;
}

// Reusable scratch math objects (zero GC in render loop)
const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _upVec = new THREE.Vector3(0, 1, 0);
const _q1 = new THREE.Quaternion();
const _q2 = new THREE.Quaternion();
const _q3 = new THREE.Quaternion();
const _euler = new THREE.Euler();
const _rainDummy = new THREE.Object3D();

export function detectSoftwareWebGL(): boolean {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) ?? '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

export class FlightEngine {
  private container: HTMLElement;
  private callbacks: FlightEngineCallbacks;
  public readonly isSoftwareGl: boolean;

  private renderer!: THREE.WebGPURenderer;
  private renderPipeline: FlightRenderPipeline | null = null;
  private csmShadowNode: CSMShadowNode | null = null;
  private isWebGPUBackend = false;
  private requestedQuality: QualityPresetId = loadSavedQualityPreset();
  private qualityConfig!: QualityConfig;
  private lastCsmFov = 60;
  private contextLost = false;
  private scene!: THREE.Scene;
  private camera!: THREE.PerspectiveCamera;
  private atmo!: AtmosphereUniforms;

  private sunLight!: THREE.DirectionalLight;
  private hemiLight!: THREE.HemisphereLight;
  private skyMesh!: THREE.Mesh;
  private cloudMesh!: THREE.Mesh;
  private fastCloudMat!: THREE.MeshBasicNodeMaterial;
  private volClouds: VolumetricCloudController | null = null;
  private iblPmrem: THREE.PMREMGenerator | null = null;
  private iblHelper: { scene: THREE.Scene; dispose: () => void } | null = null;
  private lastIblKey = '';
  private lastIblBakeMs = 0;
  private oceanMesh!: THREE.Mesh;
  private rainMesh!: THREE.InstancedMesh;
  private rainPositions!: Float32Array;

  private terrain!: WorldTerrainManager;
  private groundScatter!: GroundDetailScatter;
  private ebawScenery: EbawSceneryManager | null = null;
  private windTurbines: WindTurbineManager | null = null;
  private aircraft!: AircraftRig;
  private aeroVfx!: AeroVfxSystem;
  private liveTraffic!: LiveTrafficManager;
  private activeAircraftId: AircraftId;
  private activeLiveryId = '';
  private maxAnisotropy = 4;
  private runway: RunwayVisual | null = null;
  private audio = new FlightAudioEngine();

  private worldDb: GlobalWorldDb | null = null;
  private ap: AutopilotState = createAutopilotState();
  private atc = new AtcController();
  private tracker = new FlightTracker();
  private tunedNavaid: NavaidStation | null = null;
  private gpsTargetLat = 0;
  private gpsTargetLon = 0;
  private currentLang: LocaleLang = 'fr';
  private simRate = 1;

  private afterburnerOn = false;
  private reverserOn = false;
  private canopyOpen = false;
  private parkingBrakeOn = false;

  private replayBuffer: Array<{
    t: number;
    state: FlightState;
  }> = [];
  private replayAccumSec = 0;
  private replayActive = false;
  private replayPlaying = false;
  private replayIndex = 0;

  private currentAirport: AirportDef;
  private startOnRunwayFlag = false;
  private flightState!: FlightState;
  private weather: WeatherParams = {
    utcHours: 14.5,
    cloudCoverage: 0.36,
    windSpeedKt: 12,
    windDirDeg: 250,
    turbulence: 0.18,
    rainIntensity: 0,
  };

  private phase: SimPhase = 'title';
  private cameraMode: CameraMode = 'chase';
  private mouseYokeEnabled = false;
  private backendLabel = 'WebGPU';

  // Camera state
  private camOrbitYaw = 0;
  private camOrbitPitch = 0.22;
  private camOrbitDist = 46;
  private isDraggingCam = false;
  private activePointers = new Map<number, { x: number; y: number }>();
  private lastPinchDist = 0;
  private userDraggedInTitle = false;
  private mouseNdcX = 0;
  private mouseNdcY = 0;
  private smoothedChaseQuat = new THREE.Quaternion();
  private smoothedCamPos = new THREE.Vector3(0, 400, 46);
  private smoothedCamTarget = new THREE.Vector3(0, 390, 0);
  private flybyAnchor = new THREE.Vector3(120, 420, -450);

  // Input state
  private keys = new Set<string>();
  private pendingGearToggle = false;
  private pendingFlapsDelta = 0;

  // Loop timing
  private disposed = false;
  private rafId = 0;
  private timerId = 0;
  private teleportPumpId = 0;
  private lastTimeMs = 0;
  private elapsedSec = 0;
  private lastHudEmitMs = 0;
  private lastTileCheckMs = 0;
  private titleStartTime = 0;
  private loggedRenderError = false;

  constructor(
    container: HTMLElement,
    initialAirportIcao: string,
    callbacks: FlightEngineCallbacks,
    initialAircraftId: AircraftId = 'a350',
    initialStartOnRunway = false
  ) {
    this.container = container;
    this.callbacks = callbacks;
    this.isSoftwareGl = detectSoftwareWebGL();
    this.currentAirport = getAirportByIcao(initialAirportIcao);
    setActiveDynamicAirport(this.currentAirport);
    const prof = getAircraftProfile(initialAircraftId);
    this.activeAircraftId = prof.id;
    this.activeLiveryId = prof.liveries[0]?.id ?? '';
    this.camOrbitDist = prof.chaseDistanceM;
    this.startOnRunwayFlag = initialStartOnRunway;
  }

  public async init(): Promise<void> {
    const width = this.container.clientWidth || window.innerWidth;
    const height = this.container.clientHeight || window.innerHeight;

    this.scene = new THREE.Scene();

    this.camera = new THREE.PerspectiveCamera(60, width / height, 0.25, 160000);

    this.renderer = new THREE.WebGPURenderer({
      antialias: false,
      reversedDepthBuffer: true,
      forceWebGL: this.isSoftwareGl,
      powerPreference: 'high-performance',
    });
    this.renderer.setSize(width, height);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.04;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;

    await this.renderer.init();
    this.isWebGPUBackend =
      (this.renderer.backend as { isWebGPUBackend?: boolean })?.isWebGPUBackend === true;
    this.qualityConfig = resolveQualityConfig(
      this.requestedQuality,
      this.isSoftwareGl,
      this.isWebGPUBackend
    );
    this.renderer.setPixelRatio(
      this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, this.qualityConfig.pixelRatioCap)
    );
    this.renderer.shadowMap.enabled = this.qualityConfig.shadowsEnabled;

    this.backendLabel = this.isWebGPUBackend ? 'WebGPU' : this.isSoftwareGl ? 'WebGL2 (SW)' : 'WebGL2';
    this.maxAnisotropy = this.qualityConfig.anisotropy;

    this.container.style.touchAction = 'none';
    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    this.renderer.domElement.style.touchAction = 'none';
    this.container.appendChild(this.renderer.domElement);

    this.atmo = createAtmosphereUniforms();

    try {
      this.iblPmrem = new THREE.PMREMGenerator(this.renderer);
      this.iblHelper = createDynamicIblScene(this.atmo);
      this.refreshDynamicIbl(true);
    } catch {
      // Fallback if PMREM unavailable
    }

    this.hemiLight = new THREE.HemisphereLight(0xaad0f5, 0x384234, 0.36);
    this.scene.add(this.hemiLight);

    this.sunLight = new THREE.DirectionalLight(0xfff4de, 2.15);
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);
    this.configureShadows(this.qualityConfig);

    this.renderPipeline = new FlightRenderPipeline(
      this.renderer,
      this.scene,
      this.camera,
      this.qualityConfig
    );

    // Physical Rayleigh/Mie/Ozone Sky Dome
    this.skyMesh = new THREE.Mesh(
      new THREE.SphereGeometry(95000, 32, 20),
      createPhysicalSkyMaterial(this.atmo)
    );
    this.skyMesh.frustumCulled = false;
    this.scene.add(this.skyMesh);

    // Volumetric 3D Cloud System (with fast2d fallback on Low / Software GL)
    this.fastCloudMat = createCloudLayerMaterial(this.atmo, this.isSoftwareGl);
    if (!this.isSoftwareGl) {
      this.volClouds = createVolumetricCloudSystem(
        this.atmo,
        getCloudNoiseTexture(),
        Math.max(16, this.qualityConfig.volumetricCloudSteps)
      );
    }
    this.cloudMesh = new THREE.Mesh(
      new THREE.SphereGeometry(88000, 32, 20),
      this.qualityConfig.volumetricClouds && this.volClouds
        ? this.volClouds.material
        : this.fastCloudMat
    );
    this.cloudMesh.frustumCulled = false;
    this.cloudMesh.renderOrder = 2;
    this.scene.add(this.cloudMesh);

    // Global Ocean Plane (MSL)
    const oceanGeo = new THREE.PlaneGeometry(180000, 180000, 1, 1);
    oceanGeo.rotateX(-Math.PI * 0.5);
    this.oceanMesh = new THREE.Mesh(oceanGeo, createOceanMaterial(this.atmo));
    this.oceanMesh.receiveShadow = false;
    this.scene.add(this.oceanMesh);

    // Pooled Rain Particle Streaks
    const rainCount = this.isSoftwareGl ? 120 : 420;
    const rainGeo = new THREE.BoxGeometry(0.03, 1.8, 0.03);
    const rainMat = new THREE.MeshBasicMaterial({
      color: 0xcbd5e1,
      transparent: true,
      opacity: 0.45,
    });
    this.rainMesh = new THREE.InstancedMesh(rainGeo, rainMat, rainCount);
    this.rainMesh.frustumCulled = false;
    this.rainMesh.visible = false;
    this.rainPositions = new Float32Array(rainCount * 3);
    for (let i = 0; i < rainCount; i++) {
      this.rainPositions[i * 3] = (Math.random() - 0.5) * 90;
      this.rainPositions[i * 3 + 1] = (Math.random() - 0.5) * 50;
      this.rainPositions[i * 3 + 2] = (Math.random() - 0.5) * 90;
    }
    this.scene.add(this.rainMesh);

    // World Terrain & Active FlyByWire Aircraft
    const origin: GeoCoord = {
      lat: this.currentAirport.lat,
      lon: this.currentAirport.lon,
      alt: 0,
    };
    this.terrain = new WorldTerrainManager(origin, this.atmo, this.isSoftwareGl);
    this.terrain.setQualityLimits(
      this.qualityConfig.maxBuildingDistM,
      this.qualityConfig.maxTreeInstances
    );
    this.scene.add(this.terrain.group);

    this.groundScatter = new GroundDetailScatter(this.atmo, this.isSoftwareGl);
    this.scene.add(this.groundScatter.group);

    this.ebawScenery = new EbawSceneryManager(
      origin,
      this.isSoftwareGl,
      this.maxAnisotropy,
      (lx, lz) => this.terrain.sampleLocalGroundY(lx, lz)
    );
    this.scene.add(this.ebawScenery.group);

    this.windTurbines = new WindTurbineManager(this.isSoftwareGl);
    this.scene.add(this.windTurbines.group);

    this.aeroVfx = new AeroVfxSystem(this.isSoftwareGl);
    this.scene.add(this.aeroVfx.group);

    this.liveTraffic = new LiveTrafficManager(this.isSoftwareGl);
    this.scene.add(this.liveTraffic.group);

    const onHydrated = () => {
      if (this.disposed) return;
      this.syncAircraftCockpitVisibility();
      if (this.flightState) {
        updateAircraftRig(
          this.aircraft,
          this.flightState,
          this.sampleInputs(),
          this.elapsedSec,
          0.016,
          this.atmo.uNightFactor.value,
          {
            inCockpit: this.phase !== 'title' && this.cameraMode === 'cockpit',
            ap: this.ap,
            weather: this.weather,
          }
        );
      }
      if (this.isSoftwareGl && this.renderer) {
        this.renderCurrentFrame();
      }
    };

    this.aircraft = buildAircraftById(
      this.activeAircraftId,
      this.isSoftwareGl,
      this.maxAnisotropy,
      this.atmo.uNightFactor,
      this.activeLiveryId,
      onHydrated,
      this.atmo
    );
    this.activeLiveryId = this.aircraft.liveryId;
    this.audio.setEngineType(this.aircraft.profile.engineType);
    this.updateShadowFrustum();
    this.scene.add(this.aircraft.root);

    this.spawnAtAirport(this.currentAirport, this.startOnRunwayFlag);

    // Kick off EBAW scenery preload immediately & await initial aircraft + first terrain ring (<=1.8s cap)
    const initGeo = localSceneToGeodetic(this.flightState.pos, this.terrain.getOrigin());
    this.ebawScenery.update(initGeo.lat, initGeo.lon, origin, 0);

    const tilePump = window.setInterval(() => {
      this.terrain?.flushReadyTiles(48);
    }, 50);
    await Promise.race([
      Promise.all([
        this.aircraft.readyPromise ?? Promise.resolve(),
        Math.hypot((initGeo.lat - 51.19) * 111, (initGeo.lon - 4.4631) * 70) <= 38
          ? this.ebawScenery.waitForInitialLoad(2200)
          : Promise.resolve(),
        this.terrain.waitForInitialTiles(3500),
      ]),
      new Promise<void>((resolve) => setTimeout(resolve, 3650)),
    ]);
    window.clearInterval(tilePump);
    this.terrain.flushReadyTiles(64);
    if (this.terrain.hasBootstrap()) {
      this.startTeleportTilePump();
    }

    // Lazy background load of 30k+ OurAirports / Navaids / Frequencies
    void loadGlobalWorldDb()
      .then((db) => {
        if (this.disposed) return;
        this.worldDb = db;
        this.autoSelectNearestIls();
        this.callbacks.onWorldDbLoaded?.(db);
      })
      .catch(() => {
        // Non-fatal fallback
      });

    this.bindEvents();

    this.lastTimeMs = performance.now();
    this.titleStartTime = this.lastTimeMs;
    this.syncAircraftCockpitVisibility();
    updateAircraftRig(
      this.aircraft,
      this.flightState,
      { pitch: 0, roll: 0, yaw: 0, throttleDelta: 0, brakes: false, airbrake: false },
      0,
      0.016,
      this.atmo.uNightFactor.value
    );
    this.updateAtmosphere(initGeo.lat, initGeo.lon);
    this.ebawScenery.update(initGeo.lat, initGeo.lon, this.terrain.getOrigin(), this.atmo.uNightFactor.value);
    this.updateCamera(0.016);
    this.skyMesh.position.copy(this.camera.position);
    this.cloudMesh.position.copy(this.camera.position);
    const initOceanY = Math.min(-origin.alt - 2.6, -origin.alt + this.currentAirport.elevationM - 3.0);
    this.oceanMesh.position.set(this.camera.position.x, initOceanY, this.camera.position.z);
    this.renderCurrentFrame();

    this.scheduleNextFrame();
  }

  private configureShadows(config: QualityConfig): void {
    if (!this.sunLight) return;
    if (this.csmShadowNode) {
      this.csmShadowNode.dispose();
      this.csmShadowNode = null;
      this.sunLight.shadow.shadowNode = undefined;
    }

    const enabled = config.shadowsEnabled && !this.isSoftwareGl;
    this.renderer.shadowMap.enabled = enabled;
    this.sunLight.castShadow = enabled;
    if (!enabled) return;

    this.sunLight.shadow.mapSize.set(config.shadowMapSize, config.shadowMapSize);
    this.sunLight.shadow.camera.near = 1;
    this.sunLight.shadow.camera.far = config.shadowMaxFar;
    this.sunLight.shadow.bias = -0.00025;
    this.sunLight.shadow.normalBias = 0.025;

    if (config.csmCascades >= 2) {
      const csm = new CSMShadowNode(this.sunLight, {
        cascades: config.csmCascades,
        maxFar: config.shadowMaxFar,
        mode: 'practical',
        lightMargin: 240,
      });
      csm.fade = true;
      this.csmShadowNode = csm;
      this.sunLight.shadow.shadowNode = csm;
    }
  }

  private renderCurrentFrame(): void {
    if (!this.renderer || this.contextLost) return;
    try {
      if (this.renderPipeline) {
        this.renderPipeline.render();
      } else {
        this.renderer.render(this.scene, this.camera);
      }
    } catch (err) {
      if (!this.loggedRenderError) {
        this.loggedRenderError = true;
        console.error('[FlightEngine] render error:', err);
      }
    }
  }

  public setQualityPreset(preset: QualityPresetId): void {
    this.requestedQuality = preset;
    saveQualityPreset(preset);
    if (!this.renderer) return;

    const nextConfig = resolveQualityConfig(
      preset,
      this.isSoftwareGl,
      this.isWebGPUBackend
    );
    this.qualityConfig = nextConfig;
    this.maxAnisotropy = nextConfig.anisotropy;
    this.renderer.setPixelRatio(
      this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, nextConfig.pixelRatioCap)
    );
    this.configureShadows(nextConfig);
    if (this.cloudMesh) {
      if (nextConfig.volumetricClouds && this.volClouds) {
        this.volClouds.uSteps.value = nextConfig.volumetricCloudSteps;
        this.cloudMesh.material = this.volClouds.material;
      } else {
        this.cloudMesh.material = this.fastCloudMat;
      }
    }
    this.terrain?.setQualityLimits(
      nextConfig.maxBuildingDistM,
      nextConfig.maxTreeInstances
    );
    this.renderPipeline?.rebuild(nextConfig);
    this.emitTelemetry(true);
  }

  private refreshDynamicIbl(force = false): void {
    if (!this.iblPmrem || !this.iblHelper || !this.atmo) return;
    if (this.isSoftwareGl && !force) return;

    const now = performance.now();
    if (!force && now - this.lastIblBakeMs < 1400) return;

    const key = [
      Math.round(this.atmo.uSunDir.value.y * 18),
      Math.round(this.atmo.uCloudCoverage.value * 10),
      Math.round(this.atmo.uNightFactor.value * 10),
    ].join(':');
    if (!force && key === this.lastIblKey) return;

    this.lastIblKey = key;
    this.lastIblBakeMs = now;
    try {
      const prevEnv = this.scene.environment;
      const rt = this.iblPmrem.fromScene(this.iblHelper.scene, 0.025);
      this.scene.environment = rt.texture;
      if (prevEnv && prevEnv !== rt.texture) {
        prevEnv.dispose();
      }
    } catch {
      // Ignore transient PMREM error
    }
  }

  public getQualityPreset(): QualityPresetId {
    return this.requestedQuality;
  }

  private updateShadowFrustum(): void {
    if (this.isSoftwareGl || !this.sunLight || !this.aircraft || this.csmShadowNode) return;
    const span = Math.max(40, this.aircraft.profile.specs.wingspanM * 1.15);
    this.sunLight.shadow.camera.left = -span;
    this.sunLight.shadow.camera.right = span;
    this.sunLight.shadow.camera.top = span;
    this.sunLight.shadow.camera.bottom = -span;
    this.sunLight.shadow.camera.updateProjectionMatrix();
  }

  public setAircraftProfile(id: AircraftId): void {
    const profile = getAircraftProfile(id);
    this.activeAircraftId = profile.id;
    this.activeLiveryId = profile.liveries[0]?.id ?? '';
    this.afterburnerOn = false;
    this.reverserOn = false;
    this.canopyOpen = false;
    if (!this.aircraft) return;

    this.scene.remove(this.aircraft.root);
    this.aircraft.dispose();
    const onHydrated = () => {
      if (this.disposed) return;
      this.syncAircraftCockpitVisibility();
      if (this.flightState) {
        updateAircraftRig(
          this.aircraft,
          this.flightState,
          this.sampleInputs(),
          this.elapsedSec,
          0.016,
          this.atmo.uNightFactor.value
        );
      }
      if (this.isSoftwareGl && this.renderer) {
        try {
          this.renderer.render(this.scene, this.camera);
        } catch {
          // Ignore transient draw error
        }
      }
    };
    this.aircraft = buildAircraftById(
      profile.id,
      this.isSoftwareGl,
      this.maxAnisotropy,
      this.atmo.uNightFactor,
      this.activeLiveryId,
      onHydrated,
      this.atmo
    );
    this.scene.add(this.aircraft.root);
    this.audio.setEngineType(profile.engineType);
    this.camOrbitDist = profile.chaseDistanceM;
    this.updateShadowFrustum();

    if (this.phase === 'title') {
      this.spawnAtAirport(this.currentAirport, this.startOnRunwayFlag);
      this.syncAircraftCockpitVisibility();
    } else if (this.flightState) {
      const groundY = this.terrain.sampleLocalGroundY(
        this.flightState.pos.x,
        this.flightState.pos.z
      );
      if (this.flightState.onGround) {
        this.flightState = {
          ...this.flightState,
          pos: { ...this.flightState.pos, y: groundY + profile.specs.gearHeightM },
          aglM: profile.specs.gearHeightM,
        };
      } else if (this.flightState.iasKnots < profile.approachSpeedKt + 20) {
        this.flightState = createInitialFlightState(
          this.flightState.pos,
          this.flightState.headingDeg,
          profile.cruiseSpeedKt,
          false,
          profile.specs
        );
      }
      this.syncAircraftCockpitVisibility();
      this.snapCameraBehindAircraft();
      updateAircraftRig(
        this.aircraft,
        this.flightState,
        { pitch: 0, roll: 0, yaw: 0, throttleDelta: 0, brakes: false, airbrake: false },
        this.elapsedSec,
        0.016,
        this.atmo.uNightFactor.value
      );
      this.updateCamera(0.016);
      if (this.isSoftwareGl && this.renderer) {
        this.renderCurrentFrame();
      }
      this.emitTelemetry(true);
    }

    this.callbacks.onToast(`Appareil : ${profile.name}`);
  }

  public setLivery(liveryId: string): void {
    this.activeLiveryId = liveryId;
    this.aircraft?.setLivery(liveryId);
    this.emitTelemetry(true);
  }

  public setLanguage(lang: LocaleLang): void {
    this.currentLang = lang;
  }

  public getWorldDb(): GlobalWorldDb | null {
    return this.worldDb;
  }

  public playMenuCue(): void {
    void this.audio.playMenuCue();
  }

  public spawnAtGlobalAirport(
    apt: GlobalAirport,
    runwayIdent?: string,
    startOnRunway = false
  ): void {
    const def = globalAirportToAirportDef(apt, runwayIdent);
    this.spawnAtAirport(def, startOnRunway);
  }

  public launchChallenge(ch: ChallengeDef): void {
    const prof = getAircraftProfile(ch.aircraft);
    if (this.activeAircraftId !== prof.id) {
      this.setAircraftProfile(prof.id);
    }
    const baseApt = this.worldDb?.byIdent.get(ch.airportIcao);
    const ap = baseApt
      ? globalAirportToAirportDef(baseApt, ch.runway)
      : getAirportByIcao(ch.airportIcao);
    const windDir = (ap.runwayHeadingDeg + ch.windRelDeg + 360) % 360;
    this.setWeather({
      utcHours: ch.hour,
      windSpeedKt: ch.windKt,
      windDirDeg: windDir,
      gusts: ch.gusts,
      turbulence: Math.min(1, ch.gusts + ch.windKt / 45),
      cloudCoverage: ch.clouds,
      rainIntensity: ch.rain,
    } as Partial<WeatherParams>);
    this.spawnAtAirport(ap, false);
    this.setPhase('playing');
  }

  private autoSelectNearestIls(): void {
    if (!this.worldDb) return;
    const nearby = findNearestNavaids(
      this.worldDb,
      this.currentAirport.lat,
      this.currentAirport.lon,
      80,
      12
    );
    const ils =
      nearby.find(
        (n) => n.station.kind === 'ILS' && n.station.name === this.currentAirport.icao
      ) ?? nearby[0];
    this.tunedNavaid = ils?.station ?? null;
    if (this.tunedNavaid?.courseDeg !== undefined) {
      this.ap.obsDeg = Math.round(this.tunedNavaid.courseDeg);
    }
  }

  public spawnAtAirport(airport: AirportDef, startOnRunway = false): void {
    this.currentAirport = airport;
    setActiveDynamicAirport(airport);
    this.startOnRunwayFlag = startOnRunway;
    this.afterburnerOn = false;
    this.reverserOn = false;
    this.canopyOpen = false;
    this.parkingBrakeOn = startOnRunway;
    this.replayActive = false;
    this.replayPlaying = false;
    this.replayBuffer = [];

    const origin: GeoCoord = { lat: airport.lat, lon: airport.lon, alt: 0 };
    this.terrain.resetForTeleport(origin);
    this.terrain.updateAroundPosition(airport.lat, airport.lon);
    this.startTeleportTilePump();
    this.groundScatter?.forceRebuild();

    if (this.runway) {
      this.scene.remove(this.runway.group);
      this.runway = null;
    }

    const profile = this.aircraft.profile;
    const groundElevM = airport.elevationM;
    this.runway = buildAirportRunway(airport, origin, groundElevM);
    this.scene.add(this.runway.group);

    const approachHeadingRad = (airport.runwayHeadingDeg * Math.PI) / 180;
    const backDist = startOnRunway ? airport.runwayLengthM * 0.4 : 1850;
    const spawnX = -Math.sin(approachHeadingRad) * backDist;
    const spawnZ = Math.cos(approachHeadingRad) * backDist;

    const minAgl = profile.specs.wingspanM > 30 ? 460 : airport.spawnAltAglM;
    const spawnTerrainElevM = startOnRunway
      ? groundElevM
      : this.terrain.sampleSurfaceInfo(spawnX, spawnZ).elevMSL;
    const spawnAlt = startOnRunway
      ? groundElevM + 0.35 + profile.specs.gearHeightM
      : Math.max(groundElevM + minAgl, spawnTerrainElevM + Math.max(260, minAgl * 0.65));

    const spawnSpeedKt = startOnRunway
      ? 0
      : Math.max(airport.spawnSpeedKt, profile.approachSpeedKt + 25);

    this.flightState = createInitialFlightState(
      { x: spawnX, y: spawnAlt, z: spawnZ },
      airport.runwayHeadingDeg,
      spawnSpeedKt,
      startOnRunway,
      profile.specs
    );
    this.flightState.parkingBrake = this.parkingBrakeOn;

    this.ap = createAutopilotState(
      airport.runwayHeadingDeg,
      Math.round(spawnAlt * 3.28084),
      Math.max(120, spawnSpeedKt || profile.cruiseSpeedKt)
    );
    const rwyId = String(Math.round(airport.runwayHeadingDeg / 10)).padStart(2, '0');
    const freqs = this.worldDb?.frequenciesByIdent.get(airport.icao);
    this.atc.reset(airport.icao, profile.shortName.replace(/[^A-Z0-9]/gi, '').slice(0, 6) || 'FABLE', startOnRunway, freqs);
    if (!startOnRunway && rwyId) {
      this.autoSelectNearestIls();
    } else {
      this.autoSelectNearestIls();
    }
    this.tracker.reset(startOnRunway);

    this.camOrbitYaw = 0;
    this.camOrbitPitch = this.cameraMode === 'cockpit' ? 0 : 0.18;
    this.camOrbitDist = profile.chaseDistanceM;
    this.userDraggedInTitle = false;
    this.aeroVfx?.reset(startOnRunway);
    this.snapCameraBehindAircraft();
    this.syncAircraftCockpitVisibility();
    updateAircraftRig(
      this.aircraft,
      this.flightState,
      { pitch: 0, roll: 0, yaw: 0, throttleDelta: 0, brakes: false, airbrake: false },
      this.elapsedSec,
      0.016,
      this.atmo.uNightFactor.value
    );
    const curGeo = localSceneToGeodetic(this.flightState.pos, this.terrain.getOrigin());
    this.updateAtmosphere(curGeo.lat, curGeo.lon);
    this.updateCamera(0.016);
    const spawnCamGroundY = this.terrain.sampleLocalGroundY(
      this.camera.position.x,
      this.camera.position.z
    );
    this.groundScatter?.update(
      this.camera.position.x,
      this.camera.position.z,
      this.camera.position.y - spawnCamGroundY,
      this.terrain
    );
    this.skyMesh.position.copy(this.camera.position);
    this.cloudMesh.position.copy(this.camera.position);
    const spawnOceanY = Math.min(-origin.alt - 2.6, -origin.alt + airport.elevationM - 3.0);
    this.oceanMesh.position.set(this.camera.position.x, spawnOceanY, this.camera.position.z);
    this.ebawScenery?.update(
      curGeo.lat,
      curGeo.lon,
      origin,
      this.atmo.uNightFactor.value
    );
    this.windTurbines?.update(
      curGeo.lat,
      curGeo.lon,
      origin,
      this.weather.windDirDeg,
      this.weather.windSpeedKt,
      this.atmo.uNightFactor.value,
      this.elapsedSec,
      0.016,
      (lx, lz) => this.terrain.sampleLocalGroundY(lx, lz)
    );
    if (this.isSoftwareGl && this.renderer) {
      this.renderCurrentFrame();
    }
    this.emitTelemetry(true);
  }

  public teleportTo(target: TeleportTarget): void {
    if (target.type === 'airport') {
      this.spawnAtAirport(target.airport, false);
      this.callbacks.onToast(`Téléportation vers ${target.airport.icao} · ${target.airport.name}`);
      return;
    }

    const { lat, lon, label } = target;
    const origin: GeoCoord = { lat, lon, alt: 0 };
    this.terrain.resetForTeleport(origin);
    this.terrain.updateAroundPosition(lat, lon);
    this.startTeleportTilePump();
    this.groundScatter?.forceRebuild();

    if (this.runway) {
      this.scene.remove(this.runway.group);
      this.runway = null;
    }

    const groundElevM = sampleProceduralElevation(lat, lon);
    const profile = this.aircraft.profile;
    this.flightState = createInitialFlightState(
      { x: 0, y: Math.max(480, groundElevM + 580), z: 0 },
      0,
      profile.cruiseSpeedKt,
      false,
      profile.specs
    );
    this.camOrbitYaw = 0;
    this.camOrbitPitch = this.cameraMode === 'cockpit' ? 0 : 0.18;
    this.camOrbitDist = profile.chaseDistanceM;
    this.userDraggedInTitle = false;
    this.aeroVfx?.reset(false);
    this.snapCameraBehindAircraft();
    this.syncAircraftCockpitVisibility();
    updateAircraftRig(
      this.aircraft,
      this.flightState,
      { pitch: 0, roll: 0, yaw: 0, throttleDelta: 0, brakes: false, airbrake: false },
      this.elapsedSec,
      0.016,
      this.atmo.uNightFactor.value
    );
    this.updateAtmosphere(lat, lon);
    this.updateCamera(0.016);
    const teleCamGroundY = this.terrain.sampleLocalGroundY(
      this.camera.position.x,
      this.camera.position.z
    );
    this.groundScatter?.update(
      this.camera.position.x,
      this.camera.position.z,
      this.camera.position.y - teleCamGroundY,
      this.terrain
    );
    this.skyMesh.position.copy(this.camera.position);
    this.cloudMesh.position.copy(this.camera.position);
    this.oceanMesh.position.set(this.camera.position.x, -origin.alt - 2.6, this.camera.position.z);
    if (this.isSoftwareGl && this.renderer) {
      this.renderCurrentFrame();
    }
    this.emitTelemetry(true);
    this.callbacks.onToast(`Téléportation GPS · ${label}`);
  }

  public async importGLBFile(file: File): Promise<void> {
    try {
      this.callbacks.onToast(`Chargement du modèle ${file.name}...`);
      const newRig = await loadCustomGLBAircraft(file, this.isSoftwareGl);
      this.scene.remove(this.aircraft.root);
      this.aircraft = newRig;
      this.scene.add(this.aircraft.root);
      this.camOrbitDist = newRig.profile.chaseDistanceM;
      this.syncAircraftCockpitVisibility();
      this.updateShadowFrustum();
      updateAircraftRig(
        this.aircraft,
        this.flightState,
        this.sampleInputs(),
        this.elapsedSec,
        0.016,
        this.atmo.uNightFactor.value
      );
      this.callbacks.onToast(`Avion personnalisé chargé : ${newRig.customModelName}`);
      this.emitTelemetry(true);
    } catch {
      this.callbacks.onToast(`Impossible de lire ${file.name}. Vérifiez le format .glb/.gltf.`);
    }
  }

  public resetDefaultAircraft(): void {
    this.setAircraftProfile('a350');
  }

  public setSimRate(rate: number): void {
    this.simRate = Math.max(1, Math.min(8, rate));
    this.emitTelemetry(true);
  }

  public triggerAfterburnerToggle(): void {
    if (!this.aircraft?.profile.hasAfterburner) return;
    this.afterburnerOn = !this.afterburnerOn;
    if (this.afterburnerOn && this.flightState) {
      this.flightState.throttle = 1.0;
    }
    this.emitTelemetry(true);
  }

  public triggerReverserToggle(): void {
    if (!this.aircraft?.profile.hasReverser) return;
    this.reverserOn = !this.reverserOn;
    this.emitTelemetry(true);
  }

  public triggerCanopyToggle(): void {
    if (!this.aircraft?.profile.hasCanopy) return;
    this.canopyOpen = !this.canopyOpen;
    this.emitTelemetry(true);
  }

  public triggerParkingBrakeToggle(): void {
    this.parkingBrakeOn = !this.parkingBrakeOn;
    this.emitTelemetry(true);
  }

  // Autopilot & NAV / ATC Controls
  public toggleAutopilot(): void {
    if (this.flightState.onGround) {
      this.callbacks.onToast('Le pilote automatique ne fonctionne qu’en vol');
      return;
    }
    this.ap.on = !this.ap.on;
    this.ap.disconnectReason = null;
    if (this.ap.on) {
      this.ap.hdgBugDeg = Math.round(this.flightState.headingDeg) % 360;
      this.ap.altTargetFt = Math.round((this.flightState.pos.y * 3.28084) / 100) * 100;
      this.ap.spdTargetKt = Math.max(95, Math.round(this.flightState.iasKnots));
    }
    this.emitTelemetry(true);
  }

  public toggleAutothrottle(): void {
    this.ap.at = !this.ap.at;
    if (this.ap.at) {
      this.ap.spdTargetKt = Math.max(95, Math.round(this.flightState.iasKnots));
    }
    this.emitTelemetry(true);
  }

  public setApLatMode(lat: ApLatMode): void {
    this.ap.lat = lat;
    if (lat === 'apr') this.ap.vert = 'gs';
    this.emitTelemetry(true);
  }

  public setApVertMode(vert: ApVertMode): void {
    this.ap.vert = vert;
    this.emitTelemetry(true);
  }

  public adjustApHeading(delta: number): void {
    this.ap.hdgBugDeg = ((this.ap.hdgBugDeg + delta) % 360 + 360) % 360;
    this.emitTelemetry(true);
  }

  public adjustApAlt(deltaFt: number): void {
    this.ap.altTargetFt = Math.max(500, Math.min(65000, this.ap.altTargetFt + deltaFt));
    this.ap.altCap = false;
    this.emitTelemetry(true);
  }

  public adjustApVs(deltaFpm: number): void {
    this.ap.vsTargetFpm = Math.max(-4500, Math.min(4500, this.ap.vsTargetFpm + deltaFpm));
    this.ap.vert = 'vs';
    this.emitTelemetry(true);
  }

  public adjustApSpeed(deltaKt: number): void {
    this.ap.spdTargetKt = Math.max(70, Math.min(900, this.ap.spdTargetKt + deltaKt));
    this.emitTelemetry(true);
  }

  public adjustObs(deltaDeg: number): void {
    this.ap.obsDeg = ((this.ap.obsDeg + deltaDeg) % 360 + 360) % 360;
    this.emitTelemetry(true);
  }

  public tuneNavaid(station: NavaidStation | null): void {
    this.tunedNavaid = station;
    if (station?.courseDeg !== undefined) {
      this.ap.obsDeg = Math.round(station.courseDeg);
    }
    this.emitTelemetry(true);
  }

  public setGpsDirect(icao: string, lat: number, lon: number): void {
    this.ap.gpsTargetIcao = icao;
    this.gpsTargetLat = lat;
    this.gpsTargetLon = lon;
    this.ap.lat = 'gps';
    this.emitTelemetry(true);
  }

  public getAtcMessages(): AtcMessage[] {
    return this.atc.messages;
  }

  public getAtcFrequencies(): TunedFrequency[] {
    const geo = localSceneToGeodetic(this.flightState.pos, this.terrain.getOrigin());
    return buildAtcFrequencyList(geo.lat, geo.lon, this.worldDb, this.currentAirport.icao);
  }

  public tuneAtcFrequency(freq: TunedFrequency): void {
    this.atc.tuneFrequency(freq);
    this.emitTelemetry(true);
  }

  public requestAtcAction(
    action: 'atis' | 'takeoff' | 'landing' | 'vectors',
    lang: LocaleLang
  ): void {
    const icao = this.currentAirport.icao;
    const rwy = String(Math.round(this.currentAirport.runwayHeadingDeg / 10)).padStart(2, '0');
    const qnh = 1013;
    const origin = this.terrain.getOrigin();
    const rwyLocal = geodeticToLocalScene(
      { lat: this.currentAirport.lat, lon: this.currentAirport.lon, alt: 0 },
      origin
    );
    const dx = rwyLocal.x - this.flightState.pos.x;
    const dz = rwyLocal.z - this.flightState.pos.z;
    const distKm = Math.hypot(dx, dz) / 1000;
    const bearingDeg = ((Math.atan2(dx, -dz) * 180) / Math.PI + 360) % 360;

    if (action === 'atis') {
      this.atc.requestAtis(
        icao,
        this.weather.windDirDeg,
        this.weather.windSpeedKt,
        qnh,
        rwy,
        this.weather.cloudCoverage,
        this.elapsedSec,
        lang
      );
    } else if (action === 'takeoff') {
      this.atc.requestTakeoffClearance(
        icao,
        rwy,
        this.weather.windDirDeg,
        this.weather.windSpeedKt,
        this.elapsedSec,
        lang
      );
    } else if (action === 'landing') {
      this.atc.requestLandingClearance(
        icao,
        rwy,
        this.weather.windDirDeg,
        this.weather.windSpeedKt,
        qnh,
        this.elapsedSec,
        lang
      );
    } else if (action === 'vectors') {
      this.atc.requestVfrVectors(
        icao,
        bearingDeg,
        distKm,
        this.currentAirport.runwayHeadingDeg,
        this.elapsedSec,
        lang
      );
    }
    this.emitTelemetry(true);
  }

  // 90-second Replay Scrubber Controls
  public enterReplay(): void {
    if (this.replayBuffer.length < 2) {
      this.callbacks.onToast('Replay disponible après quelques secondes de vol');
      return;
    }
    this.replayActive = true;
    this.replayPlaying = true;
    this.replayIndex = 0;
    this.emitTelemetry(true);
  }

  public setReplayPlaying(playing: boolean): void {
    if (!this.replayActive) return;
    this.replayPlaying = playing;
    this.emitTelemetry(true);
  }

  public seekReplay(norm01: number): void {
    if (!this.replayActive || this.replayBuffer.length === 0) return;
    const idx = Math.max(
      0,
      Math.min(this.replayBuffer.length - 1, Math.round(norm01 * (this.replayBuffer.length - 1)))
    );
    this.replayIndex = idx;
    this.flightState = { ...this.replayBuffer[idx].state };
    this.emitTelemetry(true);
  }

  public exitReplay(): void {
    if (!this.replayActive) return;
    this.replayActive = false;
    this.replayPlaying = false;
    if (this.replayBuffer.length > 0) {
      this.flightState = { ...this.replayBuffer[this.replayBuffer.length - 1].state };
    }
    this.emitTelemetry(true);
  }

  private syncAircraftCockpitVisibility(): void {
    if (!this.aircraft) return;
    const inCockpit = this.phase !== 'title' && this.cameraMode === 'cockpit';
    for (const m of this.aircraft.cockpitHideMeshes) {
      m.visible = !inCockpit;
    }
    for (const m of this.aircraft.cockpitShowMeshes) {
      m.visible = inCockpit;
    }
    if (this.aircraft.noseCowling) {
      this.aircraft.noseCowling.visible = inCockpit;
    }
  }

  public setPhase(phase: SimPhase): void {
    this.phase = phase;
    document.body.dataset.state = phase;
    this.callbacks.onPhaseChange(phase);
    this.syncAircraftCockpitVisibility();

    if (phase === 'playing') {
      const hasActivation =
        typeof navigator === 'undefined' ||
        !('userActivation' in navigator) ||
        navigator.userActivation.hasBeenActive;
      if (hasActivation) {
        this.audio.initAndStart();
      }
      this.keys.clear();
      this.camOrbitYaw = 0;
      this.camOrbitPitch = this.cameraMode === 'cockpit' ? 0 : 0.18;
      this.camOrbitDist = this.aircraft.profile.chaseDistanceM;
      this.userDraggedInTitle = false;
      this.snapCameraBehindAircraft();
      this.updateCamera(0.016);
      if (this.camera) {
        const origin = this.terrain.getOrigin();
        this.skyMesh?.position.copy(this.camera.position);
        this.cloudMesh?.position.copy(this.camera.position);
        this.oceanMesh?.position.set(this.camera.position.x, -origin.alt - 1.9, this.camera.position.z);
      }
      if (this.isSoftwareGl && this.renderer) {
        this.renderCurrentFrame();
      }
    } else {
      this.audio.pause();
      this.keys.clear();
      document.exitPointerLock?.();
    }
  }

  public setCameraMode(mode: CameraMode): void {
    this.cameraMode = mode;
    this.audio.setCockpitView(mode === 'cockpit');
    if (mode === 'cockpit') {
      this.camOrbitYaw = 0;
      this.camOrbitPitch = 0;
    } else if (mode === 'chase') {
      this.camOrbitYaw = 0;
      this.camOrbitPitch = 0.18;
    }
    this.syncAircraftCockpitVisibility();
    this.callbacks.onCameraModeChange(mode);
    if (mode === 'flyby') {
      this.resetFlybyAnchor();
    }
    if (this.aircraft) {
      this.aircraft.root.updateMatrixWorld(true);
      this.updateCamera(0.016);
      if (this.isSoftwareGl && this.renderer) {
        this.renderCurrentFrame();
      }
    }
  }

  public cycleCameraMode(): void {
    const order: CameraMode[] = ['chase', 'cockpit', 'orbit', 'flyby'];
    const next = order[(order.indexOf(this.cameraMode) + 1) % order.length];
    this.setCameraMode(next);
  }

  public setWeather(partial: Partial<WeatherParams>): void {
    this.weather = { ...this.weather, ...partial };
  }

  public getWeather(): WeatherParams {
    return { ...this.weather };
  }

  public setMuted(muted: boolean): void {
    this.audio.setMuted(muted);
  }

  public isMuted(): boolean {
    return this.audio.isMuted();
  }

  public setMouseYokeEnabled(enabled: boolean): void {
    this.mouseYokeEnabled = enabled;
  }

  public triggerGearToggle(): void {
    this.pendingGearToggle = true;
  }

  public triggerFlapsDelta(delta: number): void {
    this.pendingFlapsDelta += delta;
  }

  public setThrottleDirect(val: number): void {
    this.flightState.throttle = Math.max(0, Math.min(1, val));
  }

  public restartCurrentFlight(onRunway = false): void {
    this.spawnAtAirport(this.currentAirport, onRunway);
    this.setPhase('playing');
  }

  private resetFlybyAnchor(): void {
    _v1.set(0, 0, -1).applyQuaternion(this.aircraft.root.quaternion);
    _v2.set(1, 0, 0).applyQuaternion(this.aircraft.root.quaternion);
    const offsetSide = Math.max(55, this.aircraft.profile.specs.wingspanM * 1.4);
    this.flybyAnchor
      .copy(this.aircraft.root.position)
      .addScaledVector(_v1, 450)
      .addScaledVector(_v2, offsetSide);
    this.flybyAnchor.y += Math.max(18, this.aircraft.profile.chaseHeightM * 1.4);
  }

  private snapCameraBehindAircraft(): void {
    const p = this.flightState.pos;
    const q = this.flightState.quat;
    const profile = this.aircraft.profile;
    _q1.set(q.x, q.y, q.z, q.w);
    this.smoothedChaseQuat.copy(_q1);
    _v1.set(0, profile.chaseHeightM, profile.chaseDistanceM).applyQuaternion(_q1);
    this.smoothedCamPos.set(p.x + _v1.x, p.y + _v1.y, p.z + _v1.z);
    this.smoothedCamTarget.set(p.x, p.y + profile.specs.gearHeightM * 0.45, p.z);
    this.camera.position.copy(this.smoothedCamPos);
    this.camera.lookAt(this.smoothedCamTarget);
    if (this.cameraMode !== 'cockpit') {
      this.camera.fov = 60;
      this.camera.updateProjectionMatrix();
    }
  }

  private sampleInputs(): ControlInputs {
    let pitch = 0;
    let roll = 0;
    let yaw = 0;
    let throttleDelta = 0;

    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) pitch += 1;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) pitch -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) roll += 1;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) roll -= 1;
    if (this.keys.has('KeyE')) yaw += 1;
    if (this.keys.has('KeyQ')) yaw -= 1;
    if (this.keys.has('ShiftLeft') || this.keys.has('ShiftRight')) throttleDelta += 1;
    if (this.keys.has('ControlLeft') || this.keys.has('ControlRight')) throttleDelta -= 1;

    if (this.mouseYokeEnabled && !this.isDraggingCam) {
      roll += Math.max(-1, Math.min(1, this.mouseNdcX * 1.4));
      pitch += Math.max(-1, Math.min(1, this.mouseNdcY * 1.4));
    }

    let throttleDirect: number | undefined;
    if (typeof navigator !== 'undefined' && navigator.getGamepads) {
      const pads = navigator.getGamepads();
      for (const pad of pads) {
        if (!pad) continue;
        const dead = (v: number) => (Math.abs(v) < 0.08 ? 0 : v);
        if (pad.axes.length >= 2) {
          roll += dead(pad.axes[0]);
          pitch += dead(pad.axes[1]);
        }
        if (pad.axes.length >= 3) yaw += dead(pad.axes[2]);
        if (pad.axes.length >= 4) {
          throttleDirect = Math.max(0, Math.min(1, (1 - pad.axes[3]) * 0.5));
        }
        if (pad.buttons[0]?.pressed) this.pendingGearToggle = true;
        break;
      }
    }

    const gearToggle = this.pendingGearToggle;
    this.pendingGearToggle = false;
    const flapsDelta = this.pendingFlapsDelta;
    this.pendingFlapsDelta = 0;

    return {
      pitch: Math.max(-1, Math.min(1, pitch)),
      roll: Math.max(-1, Math.min(1, roll)),
      yaw: Math.max(-1, Math.min(1, yaw)),
      throttleDelta,
      throttleDirect,
      flapsNotchDelta: flapsDelta,
      toggleGear: gearToggle,
      brakes: this.keys.has('KeyB'),
      airbrake: this.keys.has('Space') || this.keys.has('Slash'),
      afterburner: this.afterburnerOn,
      reverser: this.reverserOn,
      canopyOpen: this.canopyOpen,
      parkingBrake: this.parkingBrakeOn,
    };
  }

  private updateAtmosphere(originLat: number, originLon: number): void {
    const sunDir = computeSunDirectionENU(this.weather.utcHours, originLat, originLon);
    this.atmo.uSunDir.value.set(sunDir.x, sunDir.y, sunDir.z).normalize();

    const sunElev = sunDir.y;
    const nightFactor = Math.max(0, Math.min(1, (0.04 - sunElev) / 0.18));
    const twilightFactor = Math.max(0, Math.min(1, 1 - Math.abs(sunElev) / 0.22));

    this.atmo.uNightFactor.value = nightFactor;
    this.atmo.uCloudCoverage.value = this.weather.cloudCoverage;
    this.atmo.uRainIntensity.value = this.weather.rainIntensity;

    this.atmo.uSunColor.value.setRGB(
      1.0,
      0.96 - twilightFactor * 0.36,
      0.88 - twilightFactor * 0.55
    );
    this.sunLight.color.copy(this.atmo.uSunColor.value);
    this.sunLight.intensity = Math.max(
      0.08,
      (1 - nightFactor) * 2.15 * (1 - this.weather.cloudCoverage * 0.40)
    );
    this.hemiLight.intensity = 0.14 + (1 - nightFactor) * 0.36;

    const ap = this.flightState.pos;
    this.sunLight.position.set(
      ap.x + sunDir.x * 160,
      ap.y + Math.max(30, sunDir.y * 160),
      ap.z + sunDir.z * 160
    );
    this.sunLight.target.position.set(ap.x, ap.y, ap.z);

    const dayFogR = 0.56;
    const dayFogG = 0.76;
    const dayFogB = 0.94;
    const duskMix = twilightFactor * (1 - nightFactor);
    const storm =
      Math.min(1, this.weather.cloudCoverage * 0.32 + this.weather.rainIntensity * 0.35) *
      (1 - nightFactor);
    let hr = (dayFogR * (1 - duskMix) + 0.92 * duskMix) * (1 - nightFactor) + 0.04 * nightFactor;
    let hg = (dayFogG * (1 - duskMix) + 0.46 * duskMix) * (1 - nightFactor) + 0.06 * nightFactor;
    let hb = (dayFogB * (1 - duskMix) + 0.24 * duskMix) * (1 - nightFactor) + 0.12 * nightFactor;
    hr = hr * (1 - storm) + 0.42 * storm;
    hg = hg * (1 - storm) + 0.46 * storm;
    hb = hb * (1 - storm) + 0.52 * storm;
    this.atmo.uHorizonColor.value.setRGB(hr, hg, hb);
    this.refreshDynamicIbl(false);
  }

  private updateRain(dt: number): void {
    const intensity = this.weather.rainIntensity;
    this.rainMesh.visible = intensity > 0.05 && this.phase === 'playing';
    if (!this.rainMesh.visible) return;

    const count = Math.floor(this.rainMesh.count * intensity);
    const camPos = this.camera.position;

    for (let i = 0; i < this.rainMesh.count; i++) {
      if (i >= count) {
        _rainDummy.scale.set(0, 0, 0);
        _rainDummy.updateMatrix();
        this.rainMesh.setMatrixAt(i, _rainDummy.matrix);
        continue;
      }
      const idx = i * 3;
      this.rainPositions[idx + 1] -= 38 * dt;
      if (this.rainPositions[idx + 1] < -25) {
        this.rainPositions[idx + 1] = 25;
      }
      _rainDummy.position.set(
        camPos.x + this.rainPositions[idx],
        camPos.y + this.rainPositions[idx + 1],
        camPos.z + this.rainPositions[idx + 2]
      );
      _rainDummy.scale.set(1, 1, 1);
      _rainDummy.updateMatrix();
      this.rainMesh.setMatrixAt(i, _rainDummy.matrix);
    }
    this.rainMesh.instanceMatrix.needsUpdate = true;
  }

  private updateCamera(dt: number): void {
    const p = this.flightState.pos;
    const q = this.flightState.quat;
    const profile = this.aircraft.profile;
    _q1.set(q.x, q.y, q.z, q.w);

    if (this.phase === 'title') {
      if (this.userDraggedInTitle) {
        const r = this.camOrbitDist;
        const ox = Math.sin(this.camOrbitYaw) * Math.cos(this.camOrbitPitch) * r;
        const oy = Math.sin(this.camOrbitPitch) * r;
        const oz = Math.cos(this.camOrbitYaw) * Math.cos(this.camOrbitPitch) * r;
        const camGround = this.terrain.sampleLocalGroundY(p.x + ox, p.z + oz);
        this.camera.position.set(p.x + ox, Math.max(camGround + 2.0, p.y + oy), p.z + oz);
        this.camera.lookAt(p.x, p.y + 0.8, p.z);
        return;
      }
      const t = (performance.now() - this.titleStartTime) * 0.00022;
      const radius = profile.titleRadiusM;
      const cx = p.x + Math.cos(t) * radius;
      const cz = p.z + Math.sin(t) * radius;
      const cy = p.y + profile.chaseHeightM * 0.9 + Math.sin(t * 1.7) * (radius * 0.07);
      this.camera.position.set(cx, cy, cz);
      _v1.set(p.x - cx, p.y - cy, p.z - cz).normalize();
      _v2.crossVectors(_v1, _upVec).normalize();
      this.camera.lookAt(p.x - _v2.x * (radius * 0.2), p.y + 0.8, p.z - _v2.z * (radius * 0.2));
      return;
    }

    if (this.cameraMode === 'cockpit') {
      this.aircraft.root.updateMatrixWorld(true);
      this.aircraft.cockpitAnchor.getWorldPosition(_v1);
      this.aircraft.cockpitAnchor.getWorldQuaternion(_q2);
      _euler.set(-0.11 + this.camOrbitPitch * 0.6, -this.camOrbitYaw * 0.9, 0, 'YXZ');
      _q3.setFromEuler(_euler);
      _q2.multiply(_q3);
      this.camera.position.copy(_v1);
      this.camera.quaternion.copy(_q2);
      this.camera.fov = 78;
      this.camera.updateProjectionMatrix();
      return;
    }

    const targetFov = 58 + Math.min(14, (this.flightState.iasKnots - 90) * 0.065);
    if (Math.abs(this.camera.fov - targetFov) > 0.1) {
      this.camera.fov += (targetFov - this.camera.fov) * Math.min(1, 4 * dt);
      this.camera.updateProjectionMatrix();
      if (this.csmShadowNode && Math.abs(this.camera.fov - this.lastCsmFov) > 1.5) {
        this.lastCsmFov = this.camera.fov;
        this.csmShadowNode.updateFrustums();
      }
    }

    if (this.cameraMode === 'flyby') {
      const dist = _v1.set(p.x, p.y, p.z).distanceTo(this.flybyAnchor);
      if (dist > 950) this.resetFlybyAnchor();
      this.camera.position.copy(this.flybyAnchor);
      this.camera.lookAt(p.x, p.y, p.z);
      return;
    }

    if (this.cameraMode === 'orbit') {
      const r = this.camOrbitDist;
      const ox = Math.sin(this.camOrbitYaw) * Math.cos(this.camOrbitPitch) * r;
      const oy = Math.sin(this.camOrbitPitch) * r;
      const oz = Math.cos(this.camOrbitYaw) * Math.cos(this.camOrbitPitch) * r;
      const camGround = this.terrain.sampleSurfaceInfo(p.x + ox, p.z + oz).y;
      this.camera.position.set(p.x + ox, Math.max(camGround + 3.2, p.y + oy), p.z + oz);
      this.camera.lookAt(p.x, p.y + 0.8, p.z);
      return;
    }

    // Zero-GC smooth External Chase Cam scaled cleanly to active airframe dimensions
    const dampRot = 1 - Math.exp(-8.5 * dt);
    this.smoothedChaseQuat.slerp(_q1, dampRot);
    _euler.set(this.camOrbitPitch * 0.85, -this.camOrbitYaw, 0, 'YXZ');
    _q3.setFromEuler(_euler);
    _q2.copy(this.smoothedChaseQuat).multiply(_q3);

    const chaseDist = Math.max(12, this.camOrbitDist * 0.92);
    _v1.set(0, profile.chaseHeightM * 0.65, chaseDist).applyQuaternion(_q2);
    _v2.set(p.x + _v1.x, p.y + _v1.y, p.z + _v1.z);

    const camGround = Math.max(
      this.terrain.sampleSurfaceInfo(_v2.x, _v2.z).y,
      this.terrain.sampleSurfaceInfo((p.x + _v2.x) * 0.5, (p.z + _v2.z) * 0.5).y
    );
    if (_v2.y < camGround + 3.5) _v2.y = camGround + 3.5;

    this.smoothedCamPos.copy(_v2);
    this.smoothedCamTarget.set(p.x, p.y + profile.specs.gearHeightM * 0.45, p.z);
    this.camera.position.copy(this.smoothedCamPos);
    this.camera.lookAt(this.smoothedCamTarget);
  }

  private checkFloatingOriginShift(): void {
    const p = this.flightState.pos;
    if (Math.hypot(p.x, p.z) < 2800) return;

    const currentOrigin = this.terrain.getOrigin();
    const newGeo = localSceneToGeodetic({ x: p.x, y: 0, z: p.z }, currentOrigin);
    const newOrigin: GeoCoord = { lat: newGeo.lat, lon: newGeo.lon, alt: 0 };

    const shift = geodeticToLocalScene(
      { lat: newOrigin.lat, lon: newOrigin.lon, alt: 0 },
      currentOrigin
    );

    this.flightState.pos.x -= shift.x;
    this.flightState.pos.z -= shift.z;
    this.smoothedCamPos.x -= shift.x;
    this.smoothedCamPos.z -= shift.z;
    this.smoothedCamTarget.x -= shift.x;
    this.smoothedCamTarget.z -= shift.z;
    this.flybyAnchor.x -= shift.x;
    this.flybyAnchor.z -= shift.z;

    this.terrain.recenterOrigin(newOrigin);
    this.groundScatter?.notifyOriginShift(shift.x, shift.z);
    this.aeroVfx?.notifyOriginShift(shift.x, shift.z);
    this.liveTraffic?.notifyOriginShift(shift.x, shift.z);
    if (this.runway) {
      const rwyGround = this.currentAirport.elevationM;
      const rwyPos = geodeticToLocalScene(
        { lat: this.currentAirport.lat, lon: this.currentAirport.lon, alt: rwyGround },
        newOrigin
      );
      this.runway.group.position.set(rwyPos.x, rwyPos.y + 0.35, rwyPos.z);
    }
  }

  private emitTelemetry(force = false): void {
    const now = performance.now();
    if (!force && now - this.lastHudEmitMs < 100) return;
    this.lastHudEmitMs = now;

    const origin = this.terrain.getOrigin();
    const geo = localSceneToGeodetic(this.flightState.pos, origin);

    const rwyLocal = geodeticToLocalScene(
      { lat: this.currentAirport.lat, lon: this.currentAirport.lon, alt: 0 },
      origin
    );
    const dx = rwyLocal.x - this.flightState.pos.x;
    const dz = rwyLocal.z - this.flightState.pos.z;
    const distKm = Math.hypot(dx, dz) / 1000;
    const bearingDeg = ((Math.atan2(dx, -dz) * 180) / Math.PI + 360) % 360;

    const altFt = Math.round(this.flightState.pos.y * 3.28084);
    const navReading = computeNavReading(geo.lat, geo.lon, altFt, this.ap.obsDeg, this.tunedNavaid);
    const maxFuel = this.aircraft.profile.specs.fuelKg ?? 5000;
    const replayLen = this.replayBuffer.length;
    const replayDurationSec =
      replayLen >= 2 ? Number((this.replayBuffer[replayLen - 1].t - this.replayBuffer[0].t).toFixed(1)) : 0;

    this.callbacks.onTelemetry({
      iasKnots: Math.round(this.flightState.iasKnots),
      tasKnots: Math.round(this.flightState.tasKnots),
      mach: Number(this.flightState.mach.toFixed(2)),
      altFt,
      aglFt: Math.round(this.flightState.aglM * 3.28084),
      headingDeg: Math.round(this.flightState.headingDeg) % 360,
      pitchDeg: Number(this.flightState.pitchDeg.toFixed(1)),
      rollDeg: Number(this.flightState.rollDeg.toFixed(1)),
      vsFpm: Math.round(this.flightState.vsFpm),
      aoaDeg: Number(this.flightState.aoaDeg.toFixed(1)),
      gForce: Number(this.flightState.gForce.toFixed(1)),
      throttlePct: Math.round(this.flightState.throttle * 100),
      flapsIndex: this.flightState.flapsIndex,
      gearDown: this.flightState.gearDown,
      brakes: this.flightState.brakes > 0.5,
      parkingBrake: this.flightState.parkingBrake,
      airbrake: this.flightState.airbrake > 0.35,
      afterburner: this.flightState.afterburner > 0.35,
      reverser: this.flightState.reverser > 0.35,
      canopy: this.flightState.canopy > 0.35,
      fuelPct: Math.round((this.flightState.fuelRemainingKg / Math.max(1, maxFuel)) * 100),
      simRate: this.simRate,
      stalled: this.flightState.stalled,
      onGround: this.flightState.onGround,
      lat: Number(geo.lat.toFixed(4)),
      lon: Number(geo.lon.toFixed(4)),
      distanceKm: Number(distKm.toFixed(1)),
      maxAltFt: Math.round(this.flightState.maxAltM * 3.28084),
      flightTimeSec: Math.round(this.flightState.flightTimeSec),
      backendLabel: this.backendLabel,
      dataSourceLabel: this.terrain.activeProviderLabel,
      loadedTiles: this.terrain.loadedTileCount,
      aircraftId: this.aircraft.id,
      aircraftName: this.aircraft.customModelName,
      liveryId: this.activeLiveryId,
      nearestAirportIcao: this.currentAirport.icao,
      nearestAirportDistKm: Number(distKm.toFixed(1)),
      nearestAirportBearingDeg: Math.round(bearingDeg) % 360,
      ap: { ...this.ap },
      nav: navReading,
      atcFreqLabel: `${this.atc.activeFreq.ident} ${this.atc.activeFreq.kind} ${this.atc.activeFreq.mhz.toFixed(3)}`,
      atcPhase: this.atc.phase,
      atcSubtitle: this.atc.getActiveSubtitle(this.elapsedSec),
      replayActive: this.replayActive,
      replayPlaying: this.replayPlaying,
      replayProgress: replayLen > 1 ? this.replayIndex / (replayLen - 1) : 1,
      replayDurationSec,
      qualityPreset: this.requestedQuality,
      resolvedQualityId: this.qualityConfig?.id ?? 'high',
      trafficContacts: this.liveTraffic?.getRadarContacts(origin) ?? [],
    });
  }

  private stepSimulation(dt: number): void {
    const origin = this.terrain.getOrigin();
    const specs = this.aircraft.profile.specs;

    if (this.phase === 'title') {
      const inputs: ControlInputs = {
        pitch: 0,
        roll: 0,
        yaw: 0,
        throttleDelta: 0,
        brakes: this.startOnRunwayFlag,
        airbrake: false,
      };
      const groundY = this.terrain.sampleLocalGroundY(
        this.flightState.pos.x,
        this.flightState.pos.z
      );
      const subSteps = Math.max(1, Math.min(4, Math.ceil(dt / (1 / 60))));
      const subDt = dt / subSteps;
      if (this.startOnRunwayFlag) {
        this.flightState = {
          ...this.flightState,
          pos: { ...this.flightState.pos, y: groundY + specs.gearHeightM },
          vel: { x: 0, y: 0, z: 0 },
          aglM: specs.gearHeightM,
          iasKnots: 0,
          tasKnots: 0,
          onGround: true,
        };
      } else {
        for (let s = 0; s < subSteps; s++) {
          this.flightState = stepFlightPhysics(
            this.flightState,
            inputs,
            this.weather,
            groundY,
            this.flightState.pos.y,
            subDt,
            specs
          );
          if (this.flightState.aglM < 320) {
            this.flightState.pos.y = groundY + 320;
            this.flightState.vel.y = Math.max(0, this.flightState.vel.y);
          }
        }
      }
      updateAircraftRig(
        this.aircraft,
        this.flightState,
        inputs,
        this.elapsedSec,
        dt,
        this.atmo.uNightFactor.value
      );
    } else if (this.phase === 'playing') {
      if (this.replayActive) {
        if (this.replayPlaying && this.replayBuffer.length > 0) {
          this.replayIndex = (this.replayIndex + 1) % this.replayBuffer.length;
          this.flightState = { ...this.replayBuffer[this.replayIndex].state };
        }
        updateAircraftRig(
          this.aircraft,
          this.flightState,
          { pitch: 0, roll: 0, yaw: 0, throttleDelta: 0, brakes: false, airbrake: false },
          this.elapsedSec,
          dt,
          this.atmo.uNightFactor.value
        );
      } else {
        const rawInputs = this.sampleInputs();
        const curGeoPre = localSceneToGeodetic(this.flightState.pos, origin);

        // Update GPS direct track if GPS AP active
        if (this.ap.gpsTargetIcao) {
          const gpsDest = geodeticToLocalScene(
            { lat: this.gpsTargetLat, lon: this.gpsTargetLon, alt: 0 },
            origin
          );
          const gx = gpsDest.x - this.flightState.pos.x;
          const gz = gpsDest.z - this.flightState.pos.z;
          this.ap.gpsTrackDeg = ((Math.atan2(gx, -gz) * 180) / Math.PI + 360) % 360;
        }

        const altFtPre = this.flightState.pos.y * 3.28084;
        const navPre = computeNavReading(
          curGeoPre.lat,
          curGeoPre.lon,
          altFtPre,
          this.ap.obsDeg,
          this.tunedNavaid
        );
        const effRate = this.flightState.aglM < 80 ? 1 : this.simRate;
        const effDt = dt * effRate;

        const apOut = stepAutopilot(
          this.ap,
          this.flightState,
          altFtPre,
          navPre,
          effDt,
          rawInputs.pitch,
          rawInputs.roll,
          this.aircraft.profile.approachSpeedKt
        );
        if (apOut.disconnectReason && !apOut.engaged) {
          this.callbacks.onToast(`Pilote auto coupé : ${apOut.disconnectReason}`);
        }

        const inputs: ControlInputs = apOut.engaged
          ? {
              ...rawInputs,
              pitch: apOut.pitchCmd ?? rawInputs.pitch,
              roll: apOut.rollCmd ?? rawInputs.roll,
              throttleDirect: apOut.throttleCmd ?? rawInputs.throttleDirect,
            }
          : rawInputs;

        const centerGroundY = this.terrain.sampleLocalGroundY(
          this.flightState.pos.x,
          this.flightState.pos.z
        );
        const groundSample = this.buildGroundContactSample(centerGroundY);
        const subSteps = Math.max(1, Math.min(12, Math.ceil(effDt / (1 / 60))));
        const subDt = effDt / subSteps;
        for (let s = 0; s < subSteps; s++) {
          this.flightState = stepFlightPhysics(
            this.flightState,
            s === 0 ? inputs : { ...inputs, toggleGear: false, flapsNotchDelta: 0 },
            this.weather,
            centerGroundY,
            this.flightState.pos.y,
            subDt,
            specs,
            groundSample
          );
          if (this.flightState.crashed) break;
        }
        updateAircraftRig(
          this.aircraft,
          this.flightState,
          inputs,
          this.elapsedSec,
          dt,
          this.atmo.uNightFactor.value,
          {
            inCockpit: this.cameraMode === 'cockpit',
            ap: this.ap,
            nav: navPre,
            weather: this.weather,
          }
        );
        this.audio.update(this.flightState, dt);

        // ATC phase progression + Touchdown tracker
        const rwyLocal = geodeticToLocalScene(
          { lat: this.currentAirport.lat, lon: this.currentAirport.lon, alt: 0 },
          origin
        );
        const distKmNow =
          Math.hypot(rwyLocal.x - this.flightState.pos.x, rwyLocal.z - this.flightState.pos.z) / 1000;
        const rwyIdent = String(Math.round(this.currentAirport.runwayHeadingDeg / 10)).padStart(2, '0');
        this.atc.autoStep(
          this.flightState,
          this.currentAirport.icao,
          distKmNow,
          rwyIdent,
          this.weather.windDirDeg,
          this.weather.windSpeedKt,
          this.elapsedSec,
          this.currentLang
        );

        const landing = this.tracker.update(
          this.flightState,
          curGeoPre.lat,
          curGeoPre.lon,
          this.currentAirport,
          this.aircraft.id,
          effDt
        );
        if (landing) {
          this.callbacks.onLanding?.(landing);
        }

        // Record into 90s circular replay buffer every ~0.15s
        this.replayAccumSec += dt;
        if (this.replayAccumSec >= 0.15) {
          this.replayAccumSec = 0;
          this.replayBuffer.push({
            t: this.elapsedSec,
            state: {
              ...this.flightState,
              pos: { ...this.flightState.pos },
              vel: { ...this.flightState.vel },
              quat: { ...this.flightState.quat },
              angVel: { ...this.flightState.angVel },
            },
          });
          if (this.replayBuffer.length > 600) {
            this.replayBuffer.shift();
          }
        }

        if (this.flightState.crashed) {
          this.emitTelemetry(true);
          this.setPhase('gameover');
        }
      }
    }

    this.skyMesh.position.copy(this.camera.position);
    this.cloudMesh.position.copy(this.camera.position);
    const simOceanY = Math.min(-origin.alt - 2.6, -origin.alt + this.currentAirport.elevationM - 3.0);
    this.oceanMesh.position.set(this.camera.position.x, simOceanY, this.camera.position.z);

    const windRad = (this.weather.windDirDeg * Math.PI) / 180;
    const wSpd = (0.3 + this.weather.windSpeedKt * 0.04) * dt;
    this.atmo.uWindOffset.value.x += Math.sin(windRad) * wSpd;
    this.atmo.uWindOffset.value.y += -Math.cos(windRad) * wSpd;

    this.checkFloatingOriginShift();
    const latestOrigin = this.terrain.getOrigin();
    const curGeo = localSceneToGeodetic(this.flightState.pos, latestOrigin);
    const nowMs = performance.now();
    if (nowMs - this.lastTileCheckMs > 450) {
      this.lastTileCheckMs = nowMs;
      this.terrain.updateAroundPosition(curGeo.lat, curGeo.lon);
    }
    this.terrain.flushReadyTiles(this.isSoftwareGl ? 24 : 36);
    this.updateAtmosphere(curGeo.lat, curGeo.lon);

    this.ebawScenery?.update(
      curGeo.lat,
      curGeo.lon,
      latestOrigin,
      this.atmo.uNightFactor.value
    );
    this.windTurbines?.update(
      curGeo.lat,
      curGeo.lon,
      latestOrigin,
      this.weather.windDirDeg,
      this.weather.windSpeedKt,
      this.atmo.uNightFactor.value,
      this.elapsedSec,
      dt,
      (lx, lz) => this.terrain.sampleLocalGroundY(lx, lz)
    );

    this.updateCamera(dt);
    const camGroundY = this.terrain.sampleLocalGroundY(
      this.camera.position.x,
      this.camera.position.z
    );
    const camAgl = this.camera.position.y - camGroundY;
    this.camera.getWorldDirection(_v1);
    const fwdLen = Math.hypot(_v1.x, _v1.z);
    const lookFwdX = fwdLen > 1e-4 ? _v1.x / fwdLen : 0;
    const lookFwdZ = fwdLen > 1e-4 ? _v1.z / fwdLen : -1;
    this.groundScatter.update(
      this.camera.position.x,
      this.camera.position.z,
      camAgl,
      this.terrain,
      lookFwdX,
      lookFwdZ
    );
    this.aeroVfx?.update(
      this.flightState,
      this.aircraft.profile,
      this.weather,
      dt,
      this.atmo.uNightFactor.value
    );
    this.liveTraffic?.update(
      curGeo.lat,
      curGeo.lon,
      latestOrigin,
      dt,
      this.elapsedSec,
      this.phase === 'playing'
    );
    if (this.runway?.rabbitMeshes.length) {
      const rLen = this.runway.rabbitMeshes.length;
      const activeIdx = Math.floor((this.elapsedSec * 12) % rLen);
      for (let i = 0; i < rLen; i++) {
        this.runway.rabbitMeshes[i].visible = i === activeIdx;
      }
    }
    this.updateRain(dt);
    this.emitTelemetry(false);
  }

  private buildGroundContactSample(centerY: number): GroundContactSample {
    const p = this.flightState.pos;
    const q = this.flightState.quat;
    const span = this.aircraft.profile.specs.wingspanM;
    const wheelbaseM = Math.max(3.4, Math.min(26, span * 0.42));
    const trackM = Math.max(2.1, Math.min(12, span * 0.18));

    let noseY = centerY;
    let leftY = centerY;
    let rightY = centerY;
    const agl = p.y - centerY;

    if (agl < 45) {
      _q1.set(q.x, q.y, q.z, q.w);
      _v1.set(0, 0, -1).applyQuaternion(_q1);
      _v2.set(1, 0, 0).applyQuaternion(_q1);
      noseY = this.terrain.sampleLocalGroundY(p.x + _v1.x * wheelbaseM * 0.6, p.z + _v1.z * wheelbaseM * 0.6);
      const mainX = p.x - _v1.x * wheelbaseM * 0.4;
      const mainZ = p.z - _v1.z * wheelbaseM * 0.4;
      leftY = this.terrain.sampleLocalGroundY(mainX - _v2.x * trackM * 0.5, mainZ - _v2.z * trackM * 0.5);
      rightY = this.terrain.sampleLocalGroundY(mainX + _v2.x * trackM * 0.5, mainZ + _v2.z * trackM * 0.5);
    }

    let ridgeLiftMs = 0;
    let terrainTurbulence = 0;
    if (!this.flightState.onGround && agl < 750 && this.weather.windSpeedKt > 3) {
      const ePx = this.terrain.sampleSurfaceInfo(p.x + 28, p.z).elevMSL;
      const eNx = this.terrain.sampleSurfaceInfo(p.x - 28, p.z).elevMSL;
      const ePz = this.terrain.sampleSurfaceInfo(p.x, p.z + 28).elevMSL;
      const eNz = this.terrain.sampleSurfaceInfo(p.x, p.z - 28).elevMSL;
      const gradX = (ePx - eNx) / 56;
      const gradZ = (ePz - eNz) / 56;
      const slopeMag = Math.hypot(gradX, gradZ);

      const windToRad = ((this.weather.windDirDeg + 180) * Math.PI) / 180;
      const windMs = this.weather.windSpeedKt * 0.514444;
      const wx = Math.sin(windToRad) * windMs;
      const wz = -Math.cos(windToRad) * windMs;
      const aglFade = Math.max(0, 1 - agl / 750);
      ridgeLiftMs = Math.max(-5.5, Math.min(6.5, (wx * gradX + wz * gradZ) * 0.85 * aglFade));
      terrainTurbulence = Math.min(1.1, slopeMag * (windMs / 18) * aglFade);
    }

    return {
      centerY,
      noseY,
      leftY,
      rightY,
      wheelbaseM,
      trackM,
      ridgeLiftMs,
      terrainTurbulence,
    };
  }

  private afterDraw(cb: () => void): void {
    if (this.disposed) return;
    const backendGl = (this.renderer.backend as { gl?: WebGL2RenderingContext })?.gl;
    const gl =
      backendGl ??
      (this.renderer.domElement.getContext('webgl2') as WebGL2RenderingContext | null);

    if (!gl || typeof gl.fenceSync !== 'function') {
      this.timerId = window.setTimeout(cb, 100);
      return;
    }

    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    if (!sync) {
      this.timerId = window.setTimeout(cb, 100);
      return;
    }

    const poll = () => {
      if (this.disposed) {
        gl.deleteSync(sync);
        return;
      }
      const state = gl.getSyncParameter(sync, gl.SYNC_STATUS);
      if (state === gl.UNSIGNALED) {
        this.timerId = window.setTimeout(poll, 14);
      } else {
        gl.deleteSync(sync);
        this.timerId = window.setTimeout(cb, 120);
      }
    };
    this.timerId = window.setTimeout(poll, 14);
  }

  private startTeleportTilePump(): void {
    if (this.teleportPumpId) {
      window.clearInterval(this.teleportPumpId);
      this.teleportPumpId = 0;
    }
    const startedMs = performance.now();
    this.teleportPumpId = window.setInterval(() => {
      if (this.disposed) {
        window.clearInterval(this.teleportPumpId);
        this.teleportPumpId = 0;
        return;
      }
      this.terrain?.flushReadyTiles(48);
      if (!this.terrain?.hasBootstrap() || performance.now() - startedMs > 6000) {
        window.clearInterval(this.teleportPumpId);
        this.teleportPumpId = 0;
        this.emitTelemetry(true);
      }
    }, 70);
  }

  private scheduleNextFrame(): void {
    if (this.disposed) return;
    if (this.isSoftwareGl) {
      this.afterDraw(() => this.tick());
    } else {
      this.rafId = requestAnimationFrame(() => this.tick());
    }
  }

  private tick(): void {
    if (this.disposed) return;

    const now = performance.now();
    const rawDt = (now - this.lastTimeMs) / 1000;
    this.lastTimeMs = now;
    const dt = Math.min(Math.max(rawDt, 0.001), 0.05);
    this.elapsedSec += dt;

    this.stepSimulation(dt);
    this.renderPipeline?.updateExposure(
      this.atmo.uSunDir.value.y,
      this.atmo.uNightFactor.value,
      this.weather.cloudCoverage,
      this.cameraMode === 'cockpit',
      dt
    );
    this.renderCurrentFrame();

    this.scheduleNextFrame();
  }

  private onKeyDown = (e: KeyboardEvent) => {
    if (
      e.target instanceof HTMLInputElement ||
      e.target instanceof HTMLTextAreaElement
    ) {
      return;
    }

    if (e.code === 'Escape' || e.code === 'KeyP') {
      if (this.phase === 'playing') {
        this.setPhase('paused');
        return;
      } else if (this.phase === 'paused') {
        this.setPhase('playing');
        return;
      }
    }

    if (this.phase === 'playing') {
      this.audio.initAndStart();
      if (e.code === 'KeyC' && !e.repeat) {
        this.cycleCameraMode();
      } else if (e.code === 'KeyG' && !e.repeat) {
        this.pendingGearToggle = true;
      } else if (e.code === 'KeyF' && !e.repeat) {
        this.pendingFlapsDelta += e.shiftKey ? -1 : 1;
      } else if (e.code === 'KeyM' && !e.repeat) {
        this.setMuted(!this.isMuted());
      } else if (e.code === 'KeyT' && !e.repeat) {
        this.triggerAfterburnerToggle();
      } else if (e.code === 'KeyZ' && !e.repeat) {
        this.triggerReverserToggle();
      } else if (e.code === 'KeyK' && !e.repeat) {
        this.triggerCanopyToggle();
      } else if (e.code === 'KeyB' && !e.repeat && this.flightState.onGround && this.flightState.iasKnots < 18) {
        this.triggerParkingBrakeToggle();
      } else if (e.code === 'Tab' && !e.repeat) {
        e.preventDefault();
        this.callbacks.onDrawerHotkey?.('flight');
      } else if (e.code === 'KeyJ' && !e.repeat) {
        this.callbacks.onDrawerHotkey?.('map');
      }
    }

    this.keys.add(e.code);
  };

  private onKeyUp = (e: KeyboardEvent) => {
    this.keys.delete(e.code);
  };

  private onBlur = () => {
    this.keys.clear();
    this.isDraggingCam = false;
    this.activePointers.clear();
    this.lastPinchDist = 0;
  };

  private onPointerDown = (e: PointerEvent) => {
    if (e.pointerType === 'mouse' && e.button !== 0 && e.button !== 1 && e.button !== 2) {
      return;
    }
    this.activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    try {
      this.renderer.domElement.setPointerCapture?.(e.pointerId);
    } catch {
      // Ignore synthetic rejections
    }
    this.isDraggingCam = true;
    if (this.activePointers.size === 2) {
      const pts = Array.from(this.activePointers.values());
      this.lastPinchDist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
    }
  };

  private onPointerMove = (e: PointerEvent) => {
    const rect = this.renderer.domElement.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      this.mouseNdcX = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      this.mouseNdcY = ((e.clientY - rect.top) / rect.height) * 2 - 1;
    }
    if (!this.activePointers.has(e.pointerId)) return;

    const prev = this.activePointers.get(e.pointerId)!;
    const dx = e.clientX - prev.x;
    const dy = e.clientY - prev.y;
    this.activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (this.activePointers.size >= 2) {
      const pts = Array.from(this.activePointers.values());
      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      if (this.lastPinchDist > 0) {
        this.camOrbitDist = Math.max(
          10,
          Math.min(180, this.camOrbitDist - (dist - this.lastPinchDist) * 0.14)
        );
      }
      this.lastPinchDist = dist;
      return;
    }

    const yawSens = e.pointerType === 'touch' ? 0.009 : 0.0065;
    const pitchSens = e.pointerType === 'touch' ? 0.007 : 0.0055;
    this.camOrbitYaw += dx * yawSens;
    this.camOrbitPitch = Math.max(-0.45, Math.min(1.35, this.camOrbitPitch + dy * pitchSens));
    if (this.phase === 'title' && (Math.abs(dx) > 1 || Math.abs(dy) > 1)) {
      this.userDraggedInTitle = true;
    }
  };

  private onPointerUp = (e: PointerEvent) => {
    this.activePointers.delete(e.pointerId);
    if (this.renderer.domElement.hasPointerCapture?.(e.pointerId)) {
      try {
        this.renderer.domElement.releasePointerCapture(e.pointerId);
      } catch {
        // Ignore already released capture
      }
    }
    if (this.activePointers.size < 2) {
      this.lastPinchDist = 0;
    }
    this.isDraggingCam = this.activePointers.size > 0;
  };

  private onDoubleClick = () => {
    this.camOrbitYaw = 0;
    this.camOrbitPitch = this.cameraMode === 'cockpit' ? 0 : 0.22;
    this.camOrbitDist = this.aircraft.profile.chaseDistanceM;
    this.userDraggedInTitle = false;
  };

  private onWheel = (e: WheelEvent) => {
    this.camOrbitDist = Math.max(10, Math.min(180, this.camOrbitDist + e.deltaY * 0.04));
  };

  private onContextLost = (e: Event) => {
    e.preventDefault();
    this.contextLost = true;
    this.callbacks.onToast('Contexte GPU interrompu — récupération en cours...');
  };

  private onContextRestored = () => {
    this.contextLost = false;
    this.renderPipeline?.rebuild(this.qualityConfig);
    this.configureShadows(this.qualityConfig);
    this.callbacks.onToast('Contexte GPU restauré');
  };

  private onResize = () => {
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    this.csmShadowNode?.updateFrustums();
  };

  private bindEvents(): void {
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onBlur);
    window.addEventListener('resize', this.onResize);
    const el = this.renderer.domElement;
    el.addEventListener('webglcontextlost', this.onContextLost);
    el.addEventListener('webglcontextrestored', this.onContextRestored);
    el.addEventListener('pointerdown', this.onPointerDown);
    window.addEventListener('pointermove', this.onPointerMove);
    window.addEventListener('pointerup', this.onPointerUp);
    window.addEventListener('pointercancel', this.onPointerUp);
    el.addEventListener('dblclick', this.onDoubleClick);
    el.addEventListener('wheel', this.onWheel, { passive: true });
  }

  public dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.rafId);
    clearTimeout(this.timerId);
    if (this.teleportPumpId) {
      window.clearInterval(this.teleportPumpId);
      this.teleportPumpId = 0;
    }

    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.onBlur);
    window.removeEventListener('resize', this.onResize);
    window.removeEventListener('pointermove', this.onPointerMove);
    window.removeEventListener('pointerup', this.onPointerUp);
    window.removeEventListener('pointercancel', this.onPointerUp);
    const el = this.renderer?.domElement;
    if (el) {
      el.removeEventListener('webglcontextlost', this.onContextLost);
      el.removeEventListener('webglcontextrestored', this.onContextRestored);
    }

    this.csmShadowNode?.dispose();
    this.renderPipeline?.dispose();
    this.iblHelper?.dispose();
    this.iblPmrem?.dispose();
    this.scene.environment?.dispose();
    this.terrain.dispose();
    this.groundScatter?.dispose();
    this.ebawScenery?.dispose();
    this.windTurbines?.dispose();
    this.aeroVfx?.dispose();
    this.liveTraffic?.dispose();
    this.aircraft?.dispose();
    this.audio.dispose();
    this.renderer.dispose();
    if (this.renderer.domElement.parentElement === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
