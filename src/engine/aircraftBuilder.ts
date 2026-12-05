/**
 * Fableflight 13-Aircraft 3D Builder & Real FFAC Blender Rig Animator
 * - Loads & caches real `.bin.gz` Blender FFAC meshes (A350, Concorde, F/A-18C, F-22A, SR-71A, F-4E, G650, Starship)
 * - Packs multi-view horizontal `_paint.jpg` sheets into hardware-safe 2D atlases for `createFablePlaneMaterial`
 * - Builds lofted 3D procedural airframes for B747-400, C-130H, Bonanza A36, Cessna 172 RG, Robin DR400
 * - Evaluates authentic Fableflight piece hierarchies, drive curves (`ffSmoothstep`, `ffPulse`), gear doors,
 *   oleo struts, droop noses, slats, thrust reversers, vectoring nozzles, SR-71 spikes/drag chute, and afterburners!
 */

import * as THREE from 'three/webgpu';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { ControlInputs, FlightState, WeatherParams } from '../physics/flightPhysics';
import {
  AircraftId,
  AircraftLivery,
  AircraftProfile,
  PaintProjectionConfig,
  getAircraftProfile,
} from '../core/aircraftProfiles';
import {
  FuselageStation,
  createLoftedFuselageGeometry,
  createLoftedWingGeometry,
  createSweptTailFinGeometry,
} from './aircraftGeometryUtils';
import {
  getFuselageTextureSet,
  getWingTextureSet,
} from './aircraftTextures';
import {
  AtmosphereUniforms,
  createAircraftGlassMaterial,
  createFablePlaneMaterial,
} from './shaders/tslMaterials';
import { CockpitAvionicsRenderer } from './cockpitAvionics';
import { AutopilotState, NavRadioReading } from '../fableflight/autopilot';
import {
  FfacModelData,
  FfacPieceData,
  ffPulse,
  ffSmoothstep,
  fetchFfacModel,
} from '../fableflight/ffacLoader';

export interface FfacPieceRig {
  name: string;
  group: THREE.Group;
  mesh: THREE.Mesh;
  basePos: THREE.Vector3;
  axis: THREE.Vector3;
  stowAngle: number;
  material: THREE.Material;
  animKind:
    | 'fixed'
    | 'flap'
    | 'slat'
    | 'aileron'
    | 'stabilator'
    | 'elevator'
    | 'rudder'
    | 'spoiler'
    | 'speedbrake'
    | 'gearLeg'
    | 'gearMainDoor'
    | 'gearDoor'
    | 'noseFork'
    | 'wheel'
    | 'fan'
    | 'reverser'
    | 'canopy'
    | 'droopNose'
    | 'concordeNose'
    | 'concordeVisor'
    | 'concordeMainStrut'
    | 'nozzlePitch'
    | 'sr71Spike'
    | 'sr71Chute'
    | 'starshipFwdFlap'
    | 'starshipAftFlap'
    | 'starshipGridFin'
    | 'starshipGimbal'
    | 'plume';
  sideSign: number; // -1 left, +1 right, 0 center
  slideAxis: THREE.Vector3;
  isGlass: boolean;
  isPlume: boolean;
}

export interface AircraftRig {
  id: AircraftId | 'custom';
  liveryId: string;
  root: THREE.Group;
  modelRoot: THREE.Group;
  cockpitAnchor: THREE.Object3D;
  cockpitHideMeshes: THREE.Object3D[];
  cockpitShowMeshes: THREE.Object3D[];
  noseCowling: THREE.Object3D | null;
  spinners: THREE.Group[];
  aileronL: THREE.Group | null;
  aileronR: THREE.Group | null;
  flapL: THREE.Group | null;
  flapR: THREE.Group | null;
  spoilerL: THREE.Group | null;
  spoilerR: THREE.Group | null;
  elevator: THREE.Group | null;
  rudder: THREE.Group | null;
  gearNose: THREE.Group | null;
  gearLeft: THREE.Group | null;
  gearRight: THREE.Group | null;
  gearCenterL: THREE.Group | null;
  gearCenterR: THREE.Group | null;
  strobeLights: THREE.Mesh[];
  beaconLights: THREE.Mesh[];
  landingBeams: THREE.Mesh[];
  emissiveFuselageMat: THREE.MeshStandardMaterial | null;
  ffacPieces: FfacPieceRig[];
  ffacSolidMat: THREE.MeshPhysicalNodeMaterial | null;
  glassMat: THREE.MeshPhysicalNodeMaterial | THREE.MeshPhysicalMaterial | null;
  avionics: CockpitAvionicsRenderer | null;
  yokePivot: THREE.Group | null;
  throttleLever: THREE.Group | null;
  pedalL: THREE.Mesh | null;
  pedalR: THREE.Mesh | null;
  gearBaseNoseY: number;
  gearBaseMainY: number;
  setLivery: (liveryId: string) => void;
  readyPromise?: Promise<void>;
  mixer: THREE.AnimationMixer | null;
  isCustomModel: boolean;
  customModelName: string;
  profile: AircraftProfile;
  dispose: () => void;
}

const ffacModelCache = new Map<string, Promise<FfacModelData>>();
const atlasCache = new Map<
  string,
  Promise<{ tex: THREE.CanvasTexture; cols: number; rows: number }>
>();

const _qRot = new THREE.Quaternion();
const _vSlide = new THREE.Vector3();

function loadFfacCached(url: string): Promise<FfacModelData> {
  let p = ffacModelCache.get(url);
  if (!p) {
    p = fetchFfacModel(url);
    ffacModelCache.set(url, p);
  }
  return p;
}

function loadPackedAtlas(
  paint: PaintProjectionConfig,
  isSoftwareGl: boolean,
  maxAnisotropy: number
): Promise<{ tex: THREE.CanvasTexture; cols: number; rows: number }> {
  const key = `${paint.jpgUrl}:${paint.views}:${isSoftwareGl ? 1 : 0}`;
  const cached = atlasCache.get(key);
  if (cached) return cached;

  const p = new Promise<{ tex: THREE.CanvasTexture; cols: number; rows: number }>(
    (resolve, reject) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        const views = paint.views;
        const cols = views === 6 ? 3 : views === 4 ? 2 : views;
        const rows = views === 6 || views === 4 ? 2 : 1;
        const sliceW = Math.max(1, Math.floor(img.width / views));
        const sliceH = Math.max(1, img.height);
        const maxTileW = isSoftwareGl ? 512 : 1360;
        const tileW = Math.min(sliceW, maxTileW);
        const tileH = Math.max(1, Math.round(tileW * (sliceH / sliceW)));

        const canvas = document.createElement('canvas');
        canvas.width = tileW * cols;
        canvas.height = tileH * rows;
        const ctx = canvas.getContext('2d')!;
        for (let k = 0; k < views; k++) {
          const cx = (k % cols) * tileW;
          const cy = Math.floor(k / cols) * tileH;
          ctx.drawImage(img, k * sliceW, 0, sliceW, sliceH, cx, cy, tileW, tileH);
        }

        const tex = new THREE.CanvasTexture(canvas);
        tex.flipY = true;
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.wrapS = THREE.ClampToEdgeWrapping;
        tex.wrapT = THREE.ClampToEdgeWrapping;
        tex.magFilter = THREE.LinearFilter;
        tex.minFilter = THREE.LinearMipmapLinearFilter;
        tex.generateMipmaps = true;
        tex.anisotropy = isSoftwareGl ? 1 : maxAnisotropy;
        tex.needsUpdate = true;
        resolve({ tex, cols, rows });
      };
      img.onerror = () => reject(new Error(`Failed to load paint texture: ${paint.jpgUrl}`));
      img.src = paint.jpgUrl;
    }
  );
  atlasCache.set(key, p);
  return p;
}

interface SharedMaterials {
  hull: THREE.MeshPhysicalMaterial;
  wing: THREE.MeshPhysicalMaterial;
  tailAccent: THREE.MeshPhysicalMaterial;
  chrome: THREE.MeshStandardMaterial;
  darkMetal: THREE.MeshStandardMaterial;
  nacelleAccent: THREE.MeshPhysicalMaterial;
  tire: THREE.MeshStandardMaterial;
  cockpitDark: THREE.MeshStandardMaterial;
  glass: THREE.MeshPhysicalNodeMaterial | THREE.MeshPhysicalMaterial;
  navRed: THREE.MeshBasicMaterial;
  navGreen: THREE.MeshBasicMaterial;
  strobeMat: THREE.MeshBasicMaterial;
  beaconMat: THREE.MeshBasicMaterial;
  landingMat: THREE.MeshBasicMaterial;
}

function createProceduralMaterials(
  profile: AircraftProfile,
  isSoftwareGl: boolean,
  maxAnisotropy: number,
  atmo?: AtmosphereUniforms
): SharedMaterials {
  const texKey =
    profile.id === 'b747' ? 'a380' : profile.category === 'light' || profile.id === 'c130' ? 'tbm960' : 'a320neo';
  const fuseTex = getFuselageTextureSet(texKey, maxAnisotropy);
  const wingTex = getWingTextureSet(maxAnisotropy);

  const tailHex =
    profile.id === 'c130'
      ? 0x3f6212
      : profile.id === 'dr400'
      ? 0xb91c1c
      : profile.id === 'bonanza'
      ? 0x991b1b
      : profile.id === 'c172'
      ? 0x1d4ed8
      : profile.id === 'sr71'
      ? 0x0f172a
      : profile.id === 'f4'
      ? 0x4d5d2b
      : 0x0f2b4c;

  const accentHex =
    profile.id === 'c130'
      ? 0x65a30d
      : profile.id === 'dr400'
      ? 0xef4444
      : profile.id === 'bonanza'
      ? 0xf59e0b
      : profile.id === 'c172'
      ? 0x3b82f6
      : 0x0284c7;

  const isMatte = profile.id === 'c130' || profile.id === 'sr71';

  return {
    hull: new THREE.MeshPhysicalMaterial({
      color: profile.id === 'sr71' ? 0x1e293b : profile.id === 'c130' ? 0x6b7265 : 0xffffff,
      map: profile.id === 'sr71' || profile.id === 'starship' ? null : fuseTex.map,
      bumpMap: fuseTex.bumpMap,
      bumpScale: 0.015,
      emissive: 0xffffff,
      emissiveMap: profile.category === 'airliner' ? fuseTex.emissiveMap : null,
      emissiveIntensity: 0.35,
      metalness: profile.id === 'starship' ? 0.85 : 0.24,
      roughness: profile.id === 'starship' ? 0.22 : isMatte ? 0.56 : 0.28,
      clearcoat: isMatte ? 0.08 : 0.85,
      clearcoatRoughness: 0.14,
    }),
    wing: new THREE.MeshPhysicalMaterial({
      color: profile.id === 'sr71' ? 0x1e293b : profile.id === 'c130' ? 0x647463 : 0xffffff,
      map: profile.id === 'sr71' || profile.id === 'starship' ? null : wingTex.map,
      bumpMap: wingTex.bumpMap,
      bumpScale: 0.012,
      metalness: 0.24,
      roughness: isMatte ? 0.58 : 0.32,
      clearcoat: isMatte ? 0.08 : 0.72,
      clearcoatRoughness: 0.16,
    }),
    tailAccent: new THREE.MeshPhysicalMaterial({
      color: tailHex,
      metalness: 0.26,
      roughness: isMatte ? 0.55 : 0.3,
      clearcoat: isMatte ? 0.1 : 0.82,
      clearcoatRoughness: 0.14,
    }),
    nacelleAccent: new THREE.MeshPhysicalMaterial({
      color: accentHex,
      metalness: 0.34,
      roughness: isMatte ? 0.48 : 0.26,
      clearcoat: isMatte ? 0.15 : 0.8,
      clearcoatRoughness: 0.14,
    }),
    chrome: new THREE.MeshStandardMaterial({ color: 0xe2e8f0, metalness: 0.9, roughness: 0.16 }),
    darkMetal: new THREE.MeshStandardMaterial({ color: 0x1e293b, metalness: 0.65, roughness: 0.45 }),
    tire: new THREE.MeshStandardMaterial({ color: 0x111827, metalness: 0.05, roughness: 0.9 }),
    cockpitDark: new THREE.MeshStandardMaterial({ color: 0x161e2b, metalness: 0.12, roughness: 0.8 }),
    glass: atmo
      ? createAircraftGlassMaterial(atmo, isSoftwareGl)
      : new THREE.MeshPhysicalMaterial({
          color: 0x7dd3fc,
          metalness: 0.1,
          roughness: 0.06,
          transparent: true,
          opacity: isSoftwareGl ? 0.28 : 0.32,
          depthWrite: false,
        }),
    navRed: new THREE.MeshBasicMaterial({ color: 0xef4444 }),
    navGreen: new THREE.MeshBasicMaterial({ color: 0x22c55e }),
    strobeMat: new THREE.MeshBasicMaterial({ color: 0xf8fafc }),
    beaconMat: new THREE.MeshBasicMaterial({ color: 0xf43f5e }),
    landingMat: new THREE.MeshBasicMaterial({ color: 0xfef9c3 }),
  };
}

function buildTurbofanPod(
  mats: SharedMaterials,
  radius: number,
  length: number,
  pylonAttachY: number,
  pylonAttachZ: number,
  isSoftwareGl: boolean
): { pod: THREE.Group; fanRotor: THREE.Group } {
  const pod = new THREE.Group();
  const pts: THREE.Vector2[] = [
    new THREE.Vector2(radius * 0.72, -length * 0.5),
    new THREE.Vector2(radius * 0.94, -length * 0.42),
    new THREE.Vector2(radius * 1.04, -length * 0.18),
    new THREE.Vector2(radius * 1.02, length * 0.1),
    new THREE.Vector2(radius * 0.88, length * 0.34),
    new THREE.Vector2(radius * 0.72, length * 0.48),
    new THREE.Vector2(radius * 0.68, length * 0.48),
    new THREE.Vector2(radius * 0.76, -length * 0.36),
    new THREE.Vector2(radius * 0.72, -length * 0.5),
  ];
  const cowlGeo = new THREE.LatheGeometry(pts, 24);
  cowlGeo.rotateX(Math.PI * 0.5);
  const cowl = new THREE.Mesh(cowlGeo, mats.nacelleAccent);
  cowl.castShadow = !isSoftwareGl;
  pod.add(cowl);

  const lip = new THREE.Mesh(new THREE.TorusGeometry(radius * 0.82, radius * 0.11, 12, 24), mats.chrome);
  lip.position.z = -length * 0.48;
  pod.add(lip);

  const innerBacking = new THREE.Mesh(
    new THREE.CylinderGeometry(radius * 0.72, radius * 0.66, length * 0.55, 18),
    mats.cockpitDark
  );
  innerBacking.rotation.x = Math.PI * 0.5;
  innerBacking.position.z = -length * 0.05;
  pod.add(innerBacking);

  const fanRotor = new THREE.Group();
  fanRotor.position.z = -length * 0.28;
  const spinnerGeo = new THREE.ConeGeometry(radius * 0.26, radius * 0.46, 14);
  spinnerGeo.rotateX(-Math.PI * 0.5);
  const spinner = new THREE.Mesh(spinnerGeo, mats.darkMetal);
  spinner.position.z = -radius * 0.18;
  fanRotor.add(spinner);

  const bladeGeo = new THREE.BoxGeometry(radius * 0.12, radius * 0.54, radius * 0.03);
  for (let b = 0; b < 14; b++) {
    const wrap = new THREE.Group();
    wrap.rotation.z = (b * Math.PI * 2) / 14;
    const blade = new THREE.Mesh(bladeGeo, mats.chrome);
    blade.position.y = radius * 0.44;
    blade.rotation.y = 0.48;
    wrap.add(blade);
    fanRotor.add(wrap);
  }
  pod.add(fanRotor);

  const coreNozzleGeo = new THREE.CylinderGeometry(radius * 0.46, radius * 0.36, length * 0.28, 16);
  coreNozzleGeo.rotateX(Math.PI * 0.5);
  const coreNozzle = new THREE.Mesh(coreNozzleGeo, mats.darkMetal);
  coreNozzle.position.z = length * 0.5;
  pod.add(coreNozzle);

  const pylonShape = new THREE.Shape();
  pylonShape.moveTo(-length * 0.15, 0);
  pylonShape.lineTo(length * 0.45, 0);
  pylonShape.lineTo(pylonAttachZ + length * 0.4, pylonAttachY);
  pylonShape.lineTo(pylonAttachZ - length * 0.05, pylonAttachY);
  pylonShape.closePath();
  const pylonGeo = new THREE.ExtrudeGeometry(pylonShape, { depth: radius * 0.28, bevelEnabled: false });
  pylonGeo.rotateY(Math.PI * 0.5);
  const pylon = new THREE.Mesh(pylonGeo, mats.wing);
  pylon.position.set(-radius * 0.14, radius * 0.65, 0);
  pod.add(pylon);

  return { pod, fanRotor };
}

function buildPropellerAssembly(
  mats: SharedMaterials,
  radius: number,
  blades: number
): THREE.Group {
  const propeller = new THREE.Group();
  const spinnerGeo = new THREE.ConeGeometry(radius * 0.22, radius * 0.55, 16);
  spinnerGeo.rotateX(-Math.PI * 0.5);
  const spinner = new THREE.Mesh(spinnerGeo, mats.chrome);
  spinner.position.z = -radius * 0.18;
  propeller.add(spinner);

  const bladeGeo = new THREE.BoxGeometry(radius * 0.1, radius * 0.9, 0.025);
  for (let b = 0; b < blades; b++) {
    const wrap = new THREE.Group();
    wrap.rotation.z = (b * Math.PI * 2) / blades;
    const blade = new THREE.Mesh(bladeGeo, mats.darkMetal);
    blade.position.y = radius * 0.48;
    blade.rotation.y = 0.34;
    wrap.add(blade);
    propeller.add(wrap);
  }
  const propDisc = new THREE.Mesh(
    new THREE.RingGeometry(radius * 0.2, radius * 0.96, 28),
    new THREE.MeshBasicMaterial({
      color: 0x94a3b8,
      transparent: true,
      opacity: 0.14,
      side: THREE.DoubleSide,
      depthWrite: false,
    })
  );
  propeller.add(propDisc);
  return propeller;
}

function buildLandingGearBogie(
  mats: SharedMaterials,
  x: number,
  y: number,
  z: number,
  strutLen: number,
  wheelRadius: number,
  wheelsPerRow: 1 | 2,
  rows: 1 | 2,
  isNose: boolean
): THREE.Group {
  const gearGroup = new THREE.Group();
  gearGroup.position.set(x, y, z);

  const strutRadius = isNose ? wheelRadius * 0.22 : wheelRadius * 0.25;
  const strut = new THREE.Mesh(
    new THREE.CylinderGeometry(strutRadius, strutRadius * 0.85, strutLen, 10),
    mats.chrome
  );
  strut.position.y = -strutLen * 0.5;
  gearGroup.add(strut);

  const axleSpacingZ = wheelRadius * 2.25;
  const tireW = wheelRadius * 0.58;
  const trackHalf = wheelsPerRow === 1 ? 0 : wheelRadius * (isNose ? 0.56 : 0.78);
  const tireGeo = new THREE.CylinderGeometry(wheelRadius, wheelRadius, tireW, 14);
  tireGeo.rotateZ(Math.PI * 0.5);
  const hubGeo = new THREE.CylinderGeometry(wheelRadius * 0.52, wheelRadius * 0.52, tireW + 0.03, 12);
  hubGeo.rotateZ(Math.PI * 0.5);

  for (let r = 0; r < rows; r++) {
    const az = (r - (rows - 1) * 0.5) * axleSpacingZ;
    for (let w = 0; w < wheelsPerRow; w++) {
      const wx = wheelsPerRow === 1 ? 0 : w === 0 ? -trackHalf : trackHalf;
      const tire = new THREE.Mesh(tireGeo, mats.tire);
      tire.position.set(wx, -strutLen, az);
      gearGroup.add(tire);
      const hub = new THREE.Mesh(hubGeo, mats.chrome);
      hub.position.set(wx, -strutLen, az);
      gearGroup.add(hub);
    }
  }
  return gearGroup;
}

interface CockpitHardware {
  cockpitGroup: THREE.Group;
  avionics: CockpitAvionicsRenderer;
  yokePivot: THREE.Group;
  throttleLever: THREE.Group;
  pedalL: THREE.Mesh;
  pedalR: THREE.Mesh;
}

function buildCockpitGroup(
  mats: SharedMaterials,
  eyePos: THREE.Vector3,
  halfWidth: number,
  profile: AircraftProfile
): CockpitHardware {
  const cockpitGroup = new THREE.Group();
  const zFwd = eyePos.z - 0.82;
  const deckY = eyePos.y - 0.42;
  const cx = eyePos.x;

  const floor = new THREE.Mesh(
    new THREE.BoxGeometry(halfWidth * 1.45, 0.12, 2.2),
    mats.cockpitDark
  );
  floor.position.set(cx, deckY - 0.48, eyePos.z + 0.15);
  cockpitGroup.add(floor);

  const avionics = new CockpitAvionicsRenderer(profile);
  const panelW = Math.min(1.42, Math.max(0.95, halfWidth * 1.32));
  const panel = new THREE.Mesh(
    new THREE.PlaneGeometry(panelW, 0.35),
    avionics.panelMat
  );
  panel.position.set(cx, deckY + 0.08, zFwd);
  panel.rotation.x = -0.22;
  cockpitGroup.add(panel);

  const glareshield = new THREE.Mesh(
    new THREE.BoxGeometry(panelW + 0.1, 0.08, 0.3),
    mats.cockpitDark
  );
  glareshield.position.set(cx, deckY + 0.27, zFwd - 0.04);
  cockpitGroup.add(glareshield);

  // Collimated HUD glass combiner mounted in front of pilot eyePos
  if (avionics.hasHud && avionics.hudMat) {
    const hudFrame = new THREE.Mesh(
      new THREE.BoxGeometry(0.28, 0.025, 0.04),
      mats.darkMetal
    );
    hudFrame.position.set(cx, deckY + 0.32, zFwd + 0.06);
    cockpitGroup.add(hudFrame);

    const hudGlass = new THREE.Mesh(
      new THREE.PlaneGeometry(0.32, 0.32),
      avionics.hudMat
    );
    hudGlass.position.set(cx, eyePos.y - 0.02, zFwd + 0.1);
    hudGlass.rotation.x = -0.14;
    cockpitGroup.add(hudGlass);
  }

  // Animated 3D Control Yoke / Sidestick
  const yokePivot = new THREE.Group();
  yokePivot.position.set(cx, deckY - 0.35, zFwd + 0.38);
  const column = new THREE.Mesh(
    new THREE.CylinderGeometry(0.025, 0.032, 0.36, 10),
    mats.darkMetal
  );
  column.position.y = 0.18;
  yokePivot.add(column);
  const horn = new THREE.Mesh(
    new THREE.TorusGeometry(0.085, 0.016, 8, 16, Math.PI * 1.15),
    mats.cockpitDark
  );
  horn.position.set(0, 0.36, 0.02);
  horn.rotation.z = Math.PI * 0.92;
  yokePivot.add(horn);
  cockpitGroup.add(yokePivot);

  // Animated 3D Throttle Quadrant & Thrust Lever
  const consoleBase = new THREE.Mesh(
    new THREE.BoxGeometry(0.16, 0.26, 0.42),
    mats.cockpitDark
  );
  consoleBase.position.set(cx + 0.3, deckY - 0.18, zFwd + 0.36);
  cockpitGroup.add(consoleBase);

  const throttleLever = new THREE.Group();
  throttleLever.position.set(cx + 0.3, deckY - 0.05, zFwd + 0.36);
  const leverArm = new THREE.Mesh(
    new THREE.BoxGeometry(0.025, 0.16, 0.025),
    mats.chrome
  );
  leverArm.position.y = 0.08;
  const leverKnob = new THREE.Mesh(
    new THREE.CylinderGeometry(0.024, 0.024, 0.09, 10),
    mats.darkMetal
  );
  leverKnob.rotation.z = Math.PI * 0.5;
  leverKnob.position.y = 0.16;
  throttleLever.add(leverArm, leverKnob);
  cockpitGroup.add(throttleLever);

  // Animated Rudder Pedals
  const pedalGeo = new THREE.BoxGeometry(0.09, 0.12, 0.03);
  const pedalL = new THREE.Mesh(pedalGeo, mats.darkMetal);
  const pedalR = new THREE.Mesh(pedalGeo, mats.darkMetal);
  pedalL.position.set(cx - 0.14, deckY - 0.36, zFwd + 0.12);
  pedalR.position.set(cx + 0.14, deckY - 0.36, zFwd + 0.12);
  cockpitGroup.add(pedalL, pedalR);

  // Windshield structural pillars + rain-capable transparent front glass
  for (const px of [cx - halfWidth * 0.62, cx, cx + halfWidth * 0.62]) {
    const pillar = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.68, 0.055), mats.cockpitDark);
    pillar.position.set(px, deckY + 0.54, zFwd - 0.02);
    pillar.rotation.x = 0.52;
    cockpitGroup.add(pillar);
  }
  const windshield = new THREE.Mesh(
    new THREE.PlaneGeometry(panelW + 0.12, 0.72),
    mats.glass
  );
  windshield.position.set(cx, deckY + 0.54, zFwd - 0.03);
  windshield.rotation.x = 0.52;
  cockpitGroup.add(windshield);

  return { cockpitGroup, avionics, yokePivot, throttleLever, pedalL, pedalR };
}

function buildSweptControlSurface(
  mat: THREE.Material,
  xRoot: number,
  yRoot: number,
  teRootZ: number,
  xTip: number,
  yTip: number,
  teTipZ: number,
  chordDepth: number,
  thickness: number
): THREE.Group {
  const pivot = new THREE.Group();
  pivot.position.set((xRoot + xTip) * 0.5, (yRoot + yTip) * 0.5, (teRootZ + teTipZ) * 0.5);
  const dx = Math.abs(xTip - xRoot);
  const dy = yTip - yRoot;
  const dz = teTipZ - teRootZ;
  const spanLen = Math.max(0.2, Math.hypot(dx, dy, dz));
  const sign = xTip >= 0 ? 1 : -1;
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(spanLen, thickness, chordDepth), mat);
  mesh.rotation.order = 'YXZ';
  mesh.rotation.y = -sign * Math.atan2(dz, dx);
  mesh.rotation.z = sign * Math.atan2(dy, Math.hypot(dx, dz));
  mesh.position.set(0, 0, chordDepth * 0.35);
  pivot.add(mesh);
  return pivot;
}

/**
 * Build detailed lofted procedural airframes for B747, C130, Bonanza, C172, DR400
 * AND instant sized silhouettes for FFAC `.bin.gz` aircraft while async load completes.
 */
function buildProceduralAirframe(
  profile: AircraftProfile,
  liveryId: string,
  isSoftwareGl: boolean,
  maxAnisotropy: number,
  atmo?: AtmosphereUniforms
): AircraftRig {
  const mats = createProceduralMaterials(profile, isSoftwareGl, maxAnisotropy, atmo);
  const root = new THREE.Group();
  const modelRoot = new THREE.Group();
  root.add(modelRoot);

  const spinners: THREE.Group[] = [];
  const strobeLights: THREE.Mesh[] = [];
  const landingBeams: THREE.Mesh[] = [];
  const eyePos = new THREE.Vector3(...profile.eyePos);

  const span = profile.specs.wingspanM;
  const halfSpan = span * 0.5;
  const isLight = profile.category === 'light';
  const isHighWing = profile.id === 'c172' || profile.id === 'c130';
  const isRocket = profile.engineType === 'rocket';

  const halfLen =
    profile.id === 'starship'
      ? 58
      : profile.id === 'b747'
      ? 35.3
      : profile.id === 'a350'
      ? 33.4
      : profile.id === 'concorde'
      ? 30.8
      : profile.id === 'sr71'
      ? 16.4
      : profile.id === 'g650'
      ? 15.2
      : profile.id === 'c130'
      ? 14.9
      : profile.category === 'fighter'
      ? 9.2
      : profile.id === 'dr400'
      ? 3.65
      : 4.3;
  const fuseRad =
    profile.id === 'starship'
      ? 4.5
      : profile.id === 'b747'
      ? 3.25
      : profile.id === 'a350'
      ? 2.98
      : profile.id === 'concorde'
      ? 1.45
      : profile.id === 'g650'
      ? 1.3
      : profile.id === 'c130'
      ? 2.15
      : profile.category === 'fighter'
      ? 0.98
      : 0.65;

  const fuseStations: FuselageStation[] = isRocket
    ? [
        { z: -58, rx: 0.05, ryTop: 0.05, ryBot: 0.05, centerY: 0 },
        { z: -48, rx: 4.5, ryTop: 4.5, ryBot: 4.5, centerY: 0 },
        { z: 55, rx: 4.5, ryTop: 4.5, ryBot: 4.5, centerY: 0 },
        { z: 58, rx: 4.2, ryTop: 4.2, ryBot: 4.2, centerY: 0 },
      ]
    : profile.id === 'b747'
    ? [
        { z: -35.3, rx: 0.04, ryTop: 0.04, ryBot: 0.04, centerY: -0.65 },
        { z: -33.2, rx: 1.5, ryTop: 1.65, ryBot: 1.2, centerY: -0.2 },
        { z: -29.0, rx: 2.7, ryTop: 4.45, ryBot: 2.8, centerY: 0.25, upperFlatten: 0.08 },
        { z: -15.0, rx: 3.25, ryTop: 4.5, ryBot: 3.1, centerY: 0.28 },
        { z: -5.0, rx: 3.25, ryTop: 3.35, ryBot: 3.1, centerY: 0.1 },
        { z: 16.0, rx: 3.25, ryTop: 3.35, ryBot: 3.1, centerY: 0.1 },
        { z: 31.0, rx: 1.2, ryTop: 1.35, ryBot: 1.1, centerY: 0.6 },
        { z: 35.3, rx: 0.15, ryTop: 0.2, ryBot: 0.18, centerY: 0.9 },
      ]
    : profile.id === 'c130'
    ? [
        { z: -14.9, rx: 0.1, ryTop: 0.12, ryBot: 0.12, centerY: -0.55 },
        { z: -13.2, rx: 1.35, ryTop: 1.35, ryBot: 1.05, centerY: -0.25 },
        { z: -9.5, rx: 2.15, ryTop: 2.15, ryBot: 1.85, centerY: 0.0 },
        { z: 4.5, rx: 2.15, ryTop: 2.15, ryBot: 1.85, centerY: 0.0 },
        { z: 11.2, rx: 1.25, ryTop: 1.55, ryBot: 0.65, centerY: 0.72 }, // Rear cargo ramp upsweep
        { z: 14.9, rx: 0.24, ryTop: 0.35, ryBot: 0.22, centerY: 1.25 },
      ]
    : [
        { z: -halfLen, rx: isLight ? 0.24 : 0.04, ryTop: isLight ? 0.22 : 0.04, ryBot: isLight ? 0.22 : 0.04, centerY: -fuseRad * 0.16 },
        { z: -halfLen * 0.85, rx: fuseRad * 0.65, ryTop: fuseRad * 0.68, ryBot: fuseRad * 0.6, centerY: -fuseRad * 0.06 },
        { z: -halfLen * 0.52, rx: fuseRad, ryTop: fuseRad * 1.12, ryBot: fuseRad * 0.96, centerY: 0.04 },
        { z: halfLen * 0.32, rx: fuseRad, ryTop: fuseRad * 1.04, ryBot: fuseRad * 0.94, centerY: 0 },
        { z: halfLen * 0.82, rx: fuseRad * 0.42, ryTop: fuseRad * 0.48, ryBot: fuseRad * 0.4, centerY: fuseRad * 0.18 },
        { z: halfLen, rx: 0.08, ryTop: 0.1, ryBot: 0.08, centerY: fuseRad * 0.25 },
      ];

  const fuselage = new THREE.Mesh(createLoftedFuselageGeometry(fuseStations, 28), mats.hull);
  fuselage.castShadow = !isSoftwareGl;
  fuselage.receiveShadow = !isSoftwareGl;
  modelRoot.add(fuselage);

  // Airframe-specific sculptural details (canopies, windows, sponsons, struts)
  if (profile.id === 'b747') {
    const upperGlass = new THREE.Mesh(
      new THREE.CylinderGeometry(2.05, 2.35, 1.1, 16, 1, true, -0.75, 1.5),
      mats.glass
    );
    upperGlass.rotation.y = Math.PI;
    upperGlass.rotation.z = 0;
    upperGlass.position.set(0, 3.05, -28.8);
    modelRoot.add(upperGlass);
  } else if (profile.id === 'c130') {
    // Signature twin C-130 main gear fuselage sponsons & dorsal fin fillet
    for (const side of [-1, 1] as const) {
      const sponson = new THREE.Mesh(
        new THREE.CapsuleGeometry(0.65, 5.2, 6, 12),
        mats.hull
      );
      sponson.rotation.x = Math.PI * 0.5;
      sponson.position.set(side * 2.15, -1.05, 0.2);
      modelRoot.add(sponson);
    }
    const flightDeckGlass = new THREE.Mesh(
      new THREE.BoxGeometry(2.1, 0.65, 1.3),
      mats.glass
    );
    flightDeckGlass.position.set(0, 0.95, -11.4);
    flightDeckGlass.rotation.x = -0.35;
    modelRoot.add(flightDeckGlass);
  } else if (isLight) {
    // Greenhouse canopy & side cabin windows for Bonanza, C172, DR400
    const canopyGeo =
      profile.id === 'dr400'
        ? new THREE.SphereGeometry(fuseRad * 0.94, 18, 12, 0, Math.PI * 2, 0, Math.PI * 0.56)
        : new THREE.CylinderGeometry(fuseRad * 0.85, fuseRad * 0.98, 1.75, 16, 1, false, 0, Math.PI);
    if (profile.id !== 'dr400') {
      canopyGeo.rotateZ(Math.PI * 0.5);
      canopyGeo.rotateY(Math.PI * 0.5);
    } else {
      canopyGeo.scale(1.0, 0.92, 1.65);
    }
    const canopyMesh = new THREE.Mesh(canopyGeo, mats.glass);
    canopyMesh.position.set(0, fuseRad * 0.58, -0.35);
    modelRoot.add(canopyMesh);
  }

  const wingY = isHighWing ? fuseRad * 0.72 : -fuseRad * 0.42;
  const sweepZ =
    profile.category === 'supersonic'
      ? halfSpan * 1.15
      : profile.category === 'fighter'
      ? halfSpan * 0.55
      : profile.category === 'airliner' || profile.id === 'g650'
      ? halfSpan * 0.42
      : profile.id === 'c130'
      ? halfSpan * 0.08
      : halfSpan * 0.05;

  const wingSides: Array<{
    aileronPivot: THREE.Group;
    flapPivot: THREE.Group;
    spoilerPivot: THREE.Group | null;
  }> = [];

  for (const side of [-1, 1] as const) {
    const rootChord =
      profile.category === 'supersonic'
        ? halfLen * 0.95
        : profile.category === 'fighter'
        ? halfLen * 0.5
        : profile.id === 'c130'
        ? 4.15
        : fuseRad * 2.8;
    const tipChord =
      profile.category === 'supersonic'
        ? rootChord * 0.18
        : profile.id === 'c130'
        ? rootChord * 0.52
        : rootChord * 0.35;

    // DR400 uses Robin's iconic cranked Jodel outer-panel dihedral!
    const midY = profile.id === 'dr400' ? wingY + 0.04 : wingY + (isHighWing ? 0.12 : 0.45);
    const tipY = profile.id === 'dr400' ? wingY + 0.62 : wingY + (isHighWing ? 0.22 : 0.95);

    const wStations = [
      { spanX: side * (fuseRad * 0.7), leZ: -rootChord * 0.45, y: wingY, chord: rootChord, thicknessRatio: 0.13 },
      { spanX: side * halfSpan * 0.55, leZ: -rootChord * 0.45 + sweepZ * 0.55, y: midY, chord: (rootChord + tipChord) * 0.5, thicknessRatio: 0.11 },
      { spanX: side * halfSpan, leZ: -rootChord * 0.45 + sweepZ, y: tipY, chord: tipChord, thicknessRatio: 0.09 },
    ];
    const wingMesh = new THREE.Mesh(createLoftedWingGeometry(wStations, 18), mats.wing);
    wingMesh.castShadow = !isSoftwareGl;
    wingMesh.receiveShadow = !isSoftwareGl;
    modelRoot.add(wingMesh);

    // Cessna 172 high-wing V-strut bracing
    if (profile.id === 'c172') {
      const strutLen = Math.hypot(halfSpan * 0.48, wingY + 0.25);
      const strut = new THREE.Mesh(
        new THREE.CylinderGeometry(0.032, 0.032, strutLen, 8),
        mats.hull
      );
      strut.position.set(side * halfSpan * 0.26, wingY * 0.25, -0.05);
      strut.rotation.z = side * -1.06;
      modelRoot.add(strut);
    }

    if (profile.engineCount >= 2 && !isRocket && profile.category !== 'fighter') {
      const podCount = profile.engineCount === 4 ? 2 : 1;
      for (let e = 0; e < podCount; e++) {
        const frac = e === 0 ? 0.34 : 0.62;
        const ex = side * halfSpan * frac;
        const ez = -rootChord * 0.45 + sweepZ * frac - 0.5;
        const ey = wingY + frac * 0.5 - fuseRad * 0.52;
        if (profile.engineType === 'turboprop') {
          const nac = new THREE.Mesh(
            new THREE.CylinderGeometry(0.45, 0.36, 3.6, 14),
            mats.nacelleAccent
          );
          nac.rotation.x = Math.PI * 0.5;
          nac.position.set(ex, wingY + 0.05, ez + 0.5);
          modelRoot.add(nac);
          const prop = buildPropellerAssembly(mats, 1.95, 4);
          prop.position.set(ex, wingY + 0.05, ez - 1.35);
          modelRoot.add(prop);
          spinners.push(prop);
        } else {
          const { pod, fanRotor } = buildTurbofanPod(
            mats,
            fuseRad * 0.38,
            fuseRad * 1.45,
            fuseRad * 0.42,
            0.3,
            isSoftwareGl
          );
          pod.position.set(ex, ey, ez);
          modelRoot.add(pod);
          spinners.push(fanRotor);
        }
      }
    }

    const nav = new THREE.Mesh(
      new THREE.SphereGeometry(isLight ? 0.08 : 0.18, 8, 8),
      side === -1 ? mats.navRed : mats.navGreen
    );
    nav.position.set(side * halfSpan, tipY, -rootChord * 0.45 + sweepZ + tipChord * 0.3);
    modelRoot.add(nav);

    const aileronPivot = buildSweptControlSurface(
      mats.wing,
      side * halfSpan * 0.56, midY, -rootChord * 0.45 + sweepZ * 0.56 + rootChord * 0.55,
      side * halfSpan * 0.95, tipY - 0.1, -rootChord * 0.45 + sweepZ * 0.95 + tipChord * 0.95,
      tipChord * 0.35, 0.08
    );
    const flapPivot = buildSweptControlSurface(
      mats.wing,
      side * fuseRad * 1.1, wingY + 0.05, rootChord * 0.45,
      side * halfSpan * 0.54, midY, -rootChord * 0.45 + sweepZ * 0.54 + rootChord * 0.55,
      rootChord * 0.28, 0.1
    );
    modelRoot.add(aileronPivot, flapPivot);
    wingSides.push({ aileronPivot, flapPivot, spoilerPivot: null });
  }

  if (profile.engineType === 'piston') {
    const prop = buildPropellerAssembly(mats, 0.95, 3);
    prop.position.set(0, -fuseRad * 0.12, -halfLen - 0.1);
    modelRoot.add(prop);
    spinners.push(prop);
  }

  // Empennage
  const tailZ = halfLen * 0.72;
  const tailH = Math.max(1.5, halfSpan * 0.22);
  const vFinGeo = createSweptTailFinGeometry(
    [
      { y: fuseRad * 0.5, leZ: tailZ - halfLen * 0.18, chord: halfLen * 0.24, thicknessRatio: 0.1 },
      { y: tailH, leZ: tailZ, chord: halfLen * 0.1, thicknessRatio: 0.09 },
    ],
    14
  );
  modelRoot.add(new THREE.Mesh(vFinGeo, mats.tailAccent));

  const rudder = new THREE.Group();
  rudder.position.set(0, tailH * 0.55, tailZ + halfLen * 0.09);
  rudder.add(new THREE.Mesh(new THREE.BoxGeometry(0.1, tailH * 0.7, halfLen * 0.05), mats.nacelleAccent));
  modelRoot.add(rudder);

  const hStabY = profile.id === 'g650' || profile.id === 'b747' ? tailH * 0.85 : fuseRad * 0.35;
  for (const side of [-1, 1] as const) {
    modelRoot.add(
      new THREE.Mesh(
        createLoftedWingGeometry(
          [
            { spanX: side * 0.3, leZ: tailZ - halfLen * 0.08, y: hStabY, chord: halfLen * 0.15, thicknessRatio: 0.09, camber: 0 },
            { spanX: side * halfSpan * 0.34, leZ: tailZ + halfLen * 0.04, y: hStabY + 0.15, chord: halfLen * 0.07, thicknessRatio: 0.08, camber: 0 },
          ],
          12
        ),
        mats.wing
      )
    );
  }
  const elevator = new THREE.Group();
  elevator.position.set(0, hStabY, tailZ + halfLen * 0.1);
  elevator.add(new THREE.Mesh(new THREE.BoxGeometry(halfSpan * 0.6, 0.08, halfLen * 0.04), mats.wing));
  modelRoot.add(elevator);

  // Landing gear scaled accurately to specs.gearHeightM
  const gearBaseY = -fuseRad * 0.45;
  const gLen = Math.max(0.75, profile.specs.gearHeightM - fuseRad * 0.45);
  const gearNose = buildLandingGearBogie(mats, 0, gearBaseY, -halfLen * 0.62, gLen, isLight ? 0.19 : 0.35, isLight ? 1 : 2, 1, true);
  const gearLeft = buildLandingGearBogie(mats, -Math.max(1.2, halfSpan * 0.14), gearBaseY, 0.2, gLen, isLight ? 0.22 : 0.46, isLight ? 1 : 2, profile.id === 'b747' ? 2 : 1, false);
  const gearRight = buildLandingGearBogie(mats, Math.max(1.2, halfSpan * 0.14), gearBaseY, 0.2, gLen, isLight ? 0.22 : 0.46, isLight ? 1 : 2, profile.id === 'b747' ? 2 : 1, false);
  modelRoot.add(gearNose, gearLeft, gearRight);

  // Wheel spats on fixed-gear DR400 & C172
  if (profile.id === 'dr400' || profile.id === 'c172') {
    for (const g of [gearNose, gearLeft, gearRight]) {
      const spat = new THREE.Mesh(new THREE.CapsuleGeometry(0.16, 0.38, 6, 10), mats.hull);
      spat.rotation.x = Math.PI * 0.5;
      spat.position.set(0, -gLen, 0);
      g.add(spat);
    }
  }

  let gearCenterL: THREE.Group | null = null;
  let gearCenterR: THREE.Group | null = null;
  if (profile.id === 'b747') {
    gearCenterL = buildLandingGearBogie(mats, -1.5, gearBaseY, 1.4, gLen, 0.44, 2, 2, false);
    gearCenterR = buildLandingGearBogie(mats, 1.5, gearBaseY, 1.4, gLen, 0.44, 2, 2, false);
    modelRoot.add(gearCenterL, gearCenterR);
  }

  const tailStrobe = new THREE.Mesh(new THREE.SphereGeometry(isLight ? 0.08 : 0.16, 8, 8), mats.strobeMat);
  tailStrobe.position.set(0, tailH + 0.1, tailZ + halfLen * 0.1);
  modelRoot.add(tailStrobe);
  strobeLights.push(tailStrobe);

  const cockpitHw = buildCockpitGroup(mats, eyePos, Math.max(0.55, fuseRad * 0.45), profile);
  modelRoot.add(cockpitHw.cockpitGroup);

  const cockpitAnchor = new THREE.Object3D();
  cockpitAnchor.position.copy(eyePos);
  modelRoot.add(cockpitAnchor);

  return {
    id: profile.id,
    liveryId,
    root,
    modelRoot,
    cockpitAnchor,
    cockpitHideMeshes: [fuselage],
    cockpitShowMeshes: [cockpitHw.cockpitGroup],
    noseCowling: null,
    spinners,
    aileronL: wingSides[0].aileronPivot,
    aileronR: wingSides[1].aileronPivot,
    flapL: wingSides[0].flapPivot,
    flapR: wingSides[1].flapPivot,
    spoilerL: null,
    spoilerR: null,
    elevator,
    rudder,
    gearNose,
    gearLeft,
    gearRight,
    gearCenterL,
    gearCenterR,
    strobeLights,
    beaconLights: [],
    landingBeams,
    emissiveFuselageMat: mats.hull,
    ffacPieces: [],
    ffacSolidMat: null,
    glassMat: mats.glass,
    avionics: cockpitHw.avionics,
    yokePivot: cockpitHw.yokePivot,
    throttleLever: cockpitHw.throttleLever,
    pedalL: cockpitHw.pedalL,
    pedalR: cockpitHw.pedalR,
    gearBaseNoseY: gearBaseY,
    gearBaseMainY: gearBaseY,
    setLivery: () => {},
    mixer: null,
    isCustomModel: false,
    customModelName: profile.name,
    profile,
    dispose: () => {
      mats.hull.dispose();
      mats.wing.dispose();
      mats.glass.dispose();
      cockpitHw.avionics.dispose();
    },
  };
}

function classifyFfacPiece(
  aircraftId: AircraftId,
  piece: FfacPieceData
): {
  animKind: FfacPieceRig['animKind'];
  sideSign: number;
  isGlass: boolean;
  isPlume: boolean;
} {
  const n = piece.name.toLowerCase();
  const sideSign = n.startsWith('left') ? -1 : n.startsWith('right') ? 1 : 0;
  const isGlass =
    n === 'windshield' ||
    n === 'canopy' ||
    n === 'cabin windows' ||
    n === 'visor';
  const isPlume =
    n === 'afterburner' || n === 'booster plume' || n === 'ship plume';

  if (isPlume) return { animKind: 'plume', sideSign: 0, isGlass: false, isPlume: true };
  if (n.endsWith('fan')) return { animKind: 'fan', sideSign, isGlass: false, isPlume: false };
  if (n.endsWith('reverser')) return { animKind: 'reverser', sideSign, isGlass: false, isPlume: false };
  if (n === 'door 1l' || n === 'entry door') return { animKind: 'canopy', sideSign: 0, isGlass: false, isPlume: false };
  if (n === 'nose' && aircraftId === 'concorde') return { animKind: 'concordeNose', sideSign: 0, isGlass: false, isPlume: false };
  if (n.startsWith('visor') && aircraftId === 'concorde') return { animKind: 'concordeVisor', sideSign: 0, isGlass: n === 'visor', isPlume: false };
  if (n.endsWith('droop nose')) return { animKind: 'droopNose', sideSign, isGlass: false, isPlume: false };
  if (n.includes('slat') || n.endsWith('le flap')) return { animKind: 'slat', sideSign, isGlass: false, isPlume: false };
  if (n.endsWith('forward flap') && aircraftId === 'starship') return { animKind: 'starshipFwdFlap', sideSign, isGlass: false, isPlume: false };
  if (n.endsWith('aft flap') && aircraftId === 'starship') return { animKind: 'starshipAftFlap', sideSign, isGlass: false, isPlume: false };
  if (n.includes('grid fin') && aircraftId === 'starship') return { animKind: 'starshipGridFin', sideSign, isGlass: false, isPlume: false };
  if (n === 'booster centre engines' || n === 'ship sea level engines') return { animKind: 'starshipGimbal', sideSign: 0, isGlass: false, isPlume: false };
  if (n.endsWith('flap')) return { animKind: 'flap', sideSign, isGlass: false, isPlume: false };
  if (n.endsWith('aileron') || n.endsWith('elevon')) return { animKind: 'aileron', sideSign, isGlass: false, isPlume: false };
  if (n.endsWith('stabilator')) return { animKind: 'stabilator', sideSign, isGlass: false, isPlume: false };
  if (n.endsWith('elevator')) return { animKind: 'elevator', sideSign, isGlass: false, isPlume: false };
  if (n.endsWith('rudder') || (aircraftId === 'sr71' && n.endsWith('fin'))) {
    return { animKind: 'rudder', sideSign, isGlass: false, isPlume: false };
  }
  if (n.includes('spoiler')) return { animKind: 'spoiler', sideSign, isGlass: false, isPlume: false };
  if (n.endsWith('speedbrake')) return { animKind: 'speedbrake', sideSign, isGlass: false, isPlume: false };
  if (n.endsWith('nozzle') && aircraftId === 'f22') return { animKind: 'nozzlePitch', sideSign, isGlass: false, isPlume: false };
  if (n.endsWith('spike') && aircraftId === 'sr71') return { animKind: 'sr71Spike', sideSign, isGlass: false, isPlume: false };
  if (n === 'drag chute') return { animKind: 'sr71Chute', sideSign: 0, isGlass: false, isPlume: false };
  if (n.endsWith(' leg') || (n.endsWith('main strut') && aircraftId !== 'concorde')) {
    return { animKind: 'gearLeg', sideSign, isGlass: false, isPlume: false };
  }
  if (n.endsWith('main strut') && aircraftId === 'concorde') {
    return { animKind: 'concordeMainStrut', sideSign, isGlass: false, isPlume: false };
  }
  if (n.endsWith('main door') || n.endsWith('main gear door') || (aircraftId === 'g650' && n.endsWith('nose gear door') && !n.includes('aft'))) {
    return { animKind: 'gearMainDoor', sideSign, isGlass: false, isPlume: false };
  }
  if (n.endsWith(' door') || n.endsWith(' gear door')) {
    return { animKind: 'gearDoor', sideSign, isGlass: false, isPlume: false };
  }
  if (n === 'nose fork') return { animKind: 'noseFork', sideSign: 0, isGlass: false, isPlume: false };
  if (n.includes('wheel')) return { animKind: 'wheel', sideSign, isGlass: false, isPlume: false };
  return { animKind: 'fixed', sideSign, isGlass, isPlume };
}

function getFfacParentName(pieceName: string, aircraftId: AircraftId): string | null {
  if (pieceName === 'nose fork') return 'nose leg';
  if (pieceName === 'nose wheel') return 'nose fork';
  if (pieceName === 'left main oleo' || pieceName === 'left main strut') return 'left main leg';
  if (pieceName === 'right main oleo' || pieceName === 'right main strut') return 'right main leg';
  if (pieceName === 'left main bogie') return aircraftId === 'concorde' ? 'left main strut' : 'left main oleo';
  if (pieceName === 'right main bogie') return aircraftId === 'concorde' ? 'right main strut' : 'right main oleo';
  if (pieceName === 'left main front wheels' || pieceName === 'left main rear wheels') return 'left main bogie';
  if (pieceName === 'right main front wheels' || pieceName === 'right main rear wheels') return 'right main bogie';
  if (pieceName === 'left main wheel' || pieceName === 'left rear main wheel') {
    if (aircraftId === 'concorde') return 'left main bogie';
    if (aircraftId === 'fa18') return 'left main strut';
    if (aircraftId === 'g650') return 'left main oleo';
    return 'left main leg';
  }
  if (pieceName === 'right main wheel' || pieceName === 'right rear main wheel') {
    if (aircraftId === 'concorde') return 'right main bogie';
    if (aircraftId === 'fa18') return 'right main strut';
    if (aircraftId === 'g650') return 'right main oleo';
    return 'right main leg';
  }
  if ((pieceName === 'visor' || pieceName === 'visor frame') && aircraftId === 'concorde') {
    return 'nose';
  }
  return null;
}

async function hydrateFfacRig(
  rig: AircraftRig,
  profile: AircraftProfile,
  modelUrl: string,
  paintCfg: PaintProjectionConfig | undefined,
  nightFactorUniform: AtmosphereUniforms['uNightFactor'],
  atmo: AtmosphereUniforms | undefined,
  isSoftwareGl: boolean,
  maxAnisotropy: number,
  isStale: () => boolean,
  onHydrated?: () => void
): Promise<void> {
  const model = await loadFfacCached(modelUrl);
  if (isStale()) return;

  let atlasInfo: { tex: THREE.CanvasTexture; cols: number; rows: number } | null = null;
  if (paintCfg) {
    try {
      atlasInfo = await loadPackedAtlas(paintCfg, isSoftwareGl, maxAnisotropy);
    } catch {
      atlasInfo = null;
    }
  }
  if (isStale()) return;

  rig.avionics?.dispose();
  while (rig.modelRoot.children.length > 0) {
    rig.modelRoot.remove(rig.modelRoot.children[0]);
  }
  rig.cockpitHideMeshes = [];
  rig.cockpitShowMeshes = [];
  rig.spinners = [];
  rig.aileronL = null;
  rig.aileronR = null;
  rig.flapL = null;
  rig.flapR = null;
  rig.spoilerL = null;
  rig.spoilerR = null;
  rig.elevator = null;
  rig.rudder = null;
  rig.gearNose = null;
  rig.gearLeft = null;
  rig.gearRight = null;
  rig.gearCenterL = null;
  rig.gearCenterR = null;

  const hasUv = Boolean(model.pieces[0]?.uvs);
  const solidMat = createFablePlaneMaterial({
    paintAtlasTex: atlasInfo?.tex ?? null,
    cols: atlasInfo?.cols ?? 1,
    rows: atlasInfo?.rows ?? 1,
    views: paintCfg?.views ?? 1,
    span: paintCfg?.span ?? 20,
    length: paintCfg?.length ?? 20,
    centreX: paintCfg?.centre?.[0] ?? 0,
    centreZ: paintCfg?.centre?.[1] ?? 0,
    hasUv,
    nightFactorUniform,
    rainIntensityUniform: atmo?.uRainIntensity,
    isSoftwareGl,
  });
  rig.ffacSolidMat = solidMat;

  const glassMat = atmo
    ? createAircraftGlassMaterial(atmo, isSoftwareGl)
    : new THREE.MeshPhysicalMaterial({
        color: 0x7dd3fc,
        metalness: 0.14,
        roughness: 0.06,
        transparent: true,
        opacity: isSoftwareGl ? 0.3 : 0.34,
        depthWrite: false,
      });
  rig.glassMat = glassMat;

  const plumeMat = new THREE.MeshBasicMaterial({
    color: 0xfb923c,
    transparent: true,
    opacity: 0.75,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });

  const groupMap = new Map<string, { group: THREE.Group; pivot: THREE.Vector3 }>();
  const ffacPieces: FfacPieceRig[] = [];
  const cgZ = profile.cgOffsetZ || 0;

  for (const p of model.pieces) {
    const nv = p.vertexCount;
    if (nv === 0 || p.indices.length === 0) continue;

    const piv = new THREE.Vector3(p.pivot[0], p.pivot[1], p.pivot[2] - cgZ);
    const axisRaw = new THREE.Vector3(p.axis[0], p.axis[1], p.axis[2]);
    const slideAxis = axisRaw.clone();
    const axis = axisRaw.lengthSq() > 1e-8 ? axisRaw.clone().normalize() : new THREE.Vector3(1, 0, 0);

    // Body-space coordinates (before subtracting pivot so triplanar projection stays exact!)
    const bodyPos = new Float32Array(p.positions.length);
    const localPos = new Float32Array(p.positions.length);
    for (let i = 0; i < nv; i++) {
      const bx = p.positions[i * 3];
      const by = p.positions[i * 3 + 1];
      const bz = p.positions[i * 3 + 2] - cgZ;
      bodyPos[i * 3] = bx;
      bodyPos[i * 3 + 1] = by;
      bodyPos[i * 3 + 2] = bz;
      localPos[i * 3] = bx - piv.x;
      localPos[i * 3 + 1] = by - piv.y;
      localPos[i * 3 + 2] = bz - piv.z;
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(localPos, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(p.normals, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(p.colors, 3));
    geo.setAttribute('aBodyPos', new THREE.BufferAttribute(bodyPos, 3));
    geo.setAttribute('aBodyNrm', new THREE.BufferAttribute(p.normals, 3));
    geo.setAttribute('aFfacMat', new THREE.BufferAttribute(p.mats, 4));
    if (p.uvs) {
      geo.setAttribute('uv', new THREE.BufferAttribute(p.uvs, 2));
    }
    geo.setIndex(new THREE.BufferAttribute(p.indices, 1));

    const cls = classifyFfacPiece(profile.id, p);
    const mat = cls.isPlume ? plumeMat : cls.isGlass ? glassMat : solidMat;
    const mesh = new THREE.Mesh(geo, mat);
    mesh.castShadow = !isSoftwareGl && !cls.isGlass && !cls.isPlume;
    mesh.receiveShadow = !isSoftwareGl && !cls.isPlume;
    if (cls.isGlass || cls.isPlume) mesh.renderOrder = 4;

    const grp = new THREE.Group();
    grp.add(mesh);
    groupMap.set(p.name, { group: grp, pivot: piv });

    // Hide forward nose skin / canopy in 1st-person cockpit view
    const lname = p.name.toLowerCase();
    if (
      lname === 'radome' ||
      lname === 'nose section' ||
      lname === 'windshield' ||
      lname === 'canopy' ||
      lname === 'fuselage'
    ) {
      rig.cockpitHideMeshes.push(mesh);
    }

    ffacPieces.push({
      name: p.name,
      group: grp,
      mesh,
      basePos: new THREE.Vector3(),
      axis,
      stowAngle: p.angle,
      material: mat,
      animKind: cls.animKind,
      sideSign: cls.sideSign,
      slideAxis,
      isGlass: cls.isGlass,
      isPlume: cls.isPlume,
    });
  }

  // Attach parent-child hierarchy cleanly using relative pivot offsets
  for (const item of ffacPieces) {
    const parentName = getFfacParentName(item.name, profile.id);
    const parentEntry = parentName ? groupMap.get(parentName) : undefined;
    const selfEntry = groupMap.get(item.name)!;
    if (parentEntry) {
      item.basePos.copy(selfEntry.pivot).sub(parentEntry.pivot);
      item.group.position.copy(item.basePos);
      parentEntry.group.add(item.group);
    } else {
      item.basePos.copy(selfEntry.pivot);
      item.group.position.copy(item.basePos);
      rig.modelRoot.add(item.group);
    }
  }

  // Re-attach dynamic 3D cockpit displays, HUD, yoke/throttle/pedals + anchor
  const procMats = createProceduralMaterials(profile, isSoftwareGl, maxAnisotropy, atmo);
  const eyePos = new THREE.Vector3(...profile.eyePos);
  const cockpitHw = buildCockpitGroup(procMats, eyePos, 0.85, profile);
  rig.modelRoot.add(cockpitHw.cockpitGroup);
  rig.cockpitShowMeshes.push(cockpitHw.cockpitGroup);
  rig.avionics = cockpitHw.avionics;
  rig.yokePivot = cockpitHw.yokePivot;
  rig.throttleLever = cockpitHw.throttleLever;
  rig.pedalL = cockpitHw.pedalL;
  rig.pedalR = cockpitHw.pedalR;

  rig.cockpitAnchor.position.copy(eyePos);
  rig.modelRoot.add(rig.cockpitAnchor);

  rig.ffacPieces = ffacPieces;
  onHydrated?.();
}

export function buildAircraftById(
  id: AircraftId,
  isSoftwareGl: boolean,
  maxAnisotropy = 4,
  nightFactorUniform?: AtmosphereUniforms['uNightFactor'],
  liveryId?: string,
  onHydrated?: () => void,
  atmo?: AtmosphereUniforms
): AircraftRig {
  const profile = getAircraftProfile(id);
  const chosenLivery: AircraftLivery =
    (liveryId && profile.liveries.find((l) => l.id === liveryId)) || profile.liveries[0];
  const rig = buildProceduralAirframe(profile, chosenLivery.id, isSoftwareGl, maxAnisotropy, atmo);
  const activePaint = chosenLivery.paint ?? profile.paint;
  const effectiveNight = atmo?.uNightFactor ?? nightFactorUniform;

  if (profile.modelUrl && effectiveNight) {
    let rigDisposed = false;
    let hydrateGen = 0;
    const origDispose = rig.dispose;
    rig.dispose = () => {
      rigDisposed = true;
      origDispose();
    };
    const startHydrate = (paint: PaintProjectionConfig | undefined): Promise<void> => {
      const gen = ++hydrateGen;
      return hydrateFfacRig(
        rig,
        profile,
        profile.modelUrl!,
        paint,
        effectiveNight,
        atmo,
        isSoftwareGl,
        maxAnisotropy,
        () => rigDisposed || gen !== hydrateGen,
        onHydrated
      ).catch((err) => {
        console.warn(`[Fableflight] Failed to hydrate ${profile.id}:`, err);
      });
    };
    rig.readyPromise = startHydrate(activePaint);
    rig.setLivery = (nextLiveryId: string) => {
      const nextLiv = profile.liveries.find((l) => l.id === nextLiveryId) ?? profile.liveries[0];
      rig.liveryId = nextLiv.id;
      const nextPaint = nextLiv.paint ?? profile.paint;
      if (rig.ffacPieces.length === 0) {
        void startHydrate(nextPaint);
        return;
      }
      const gen = ++hydrateGen;
      void (async () => {
        const model = await loadFfacCached(profile.modelUrl!);
        if (rigDisposed || gen !== hydrateGen) return;
        let atlasInfo: { tex: THREE.CanvasTexture; cols: number; rows: number } | null = null;
        if (nextPaint) {
          try {
            atlasInfo = await loadPackedAtlas(nextPaint, isSoftwareGl, maxAnisotropy);
          } catch {
            atlasInfo = null;
          }
        }
        if (rigDisposed || gen !== hydrateGen) return;
        const hasUv = Boolean(model.pieces[0]?.uvs);
        const nextMat = createFablePlaneMaterial({
          paintAtlasTex: atlasInfo?.tex ?? null,
          cols: atlasInfo?.cols ?? 1,
          rows: atlasInfo?.rows ?? 1,
          views: nextPaint?.views ?? 1,
          span: nextPaint?.span ?? 20,
          length: nextPaint?.length ?? 20,
          centreX: nextPaint?.centre?.[0] ?? 0,
          centreZ: nextPaint?.centre?.[1] ?? 0,
          hasUv,
          nightFactorUniform: effectiveNight,
          rainIntensityUniform: atmo?.uRainIntensity,
          isSoftwareGl,
        });
        const oldMat = rig.ffacSolidMat;
        rig.ffacSolidMat = nextMat;
        for (let i = 0; i < rig.ffacPieces.length; i++) {
          const piece = rig.ffacPieces[i];
          if (!piece.isGlass && !piece.isPlume) {
            piece.material = nextMat;
            piece.mesh.material = nextMat;
          }
        }
        oldMat?.dispose();
        onHydrated?.();
      })();
    };
  } else {
    rig.readyPromise = Promise.resolve();
  }

  return rig;
}

export function buildDefaultAircraft(
  isSoftwareGl: boolean,
  maxAnisotropy = 4,
  nightFactorUniform?: AtmosphereUniforms['uNightFactor']
): AircraftRig {
  return buildAircraftById('a350', isSoftwareGl, maxAnisotropy, nightFactorUniform);
}

/**
 * Update either the real FFAC piece hierarchy OR the procedural airframe rig smoothly with zero GC.
 */
export function updateAircraftRig(
  rig: AircraftRig,
  state: FlightState,
  inputs: ControlInputs,
  elapsedSec: number,
  dt: number,
  nightFactor = 0,
  cockpitContext?: {
    inCockpit: boolean;
    ap?: AutopilotState;
    nav?: NavRadioReading;
    weather?: WeatherParams;
  }
): void {
  rig.root.position.set(state.pos.x, state.pos.y, state.pos.z);
  rig.root.quaternion.set(state.quat.x, state.quat.y, state.quat.z, state.quat.w);

  if (rig.mixer) {
    rig.mixer.update(dt);
  }

  // Aeroelastic wing flex & wet-windshield uniforms
  if (rig.ffacSolidMat?.userData.uWingFlex) {
    const targetFlex =
      (state.onGround ? -0.14 : 0.18 + (state.gForce - 1.0) * 0.45) *
      Math.max(0.25, rig.profile.specs.wingspanM * 0.028);
    rig.ffacSolidMat.userData.uWingFlex.value = targetFlex;
  }
  if (rig.glassMat?.userData.uAirspeedKt) {
    rig.glassMat.userData.uAirspeedKt.value = state.iasKnots;
    const raining = (cockpitContext?.weather?.rainIntensity ?? 0) > 0.12 && state.iasKnots < 180;
    rig.glassMat.userData.uWiperPhase.value = raining ? elapsedSec * 4.5 : -1.5;
  }

  // Interactive 3D cockpit hardware & live 30 Hz glass avionics / HUD
  if (rig.yokePivot) {
    rig.yokePivot.rotation.x = -inputs.pitch * 0.24;
    rig.yokePivot.rotation.z = -inputs.roll * 0.55;
  }
  if (rig.throttleLever) {
    rig.throttleLever.rotation.x = (0.5 - state.throttle) * 0.72;
  }
  if (rig.pedalL && rig.pedalR) {
    rig.pedalL.position.z = rig.pedalL.position.z * 0 + (rig.cockpitAnchor.position.z - 0.7) + inputs.yaw * 0.06;
    rig.pedalR.position.z = (rig.cockpitAnchor.position.z - 0.7) - inputs.yaw * 0.06;
  }
  if (rig.avionics && cockpitContext?.inCockpit) {
    rig.avionics.update(
      elapsedSec,
      state,
      cockpitContext.ap,
      cockpitContext.nav,
      cockpitContext.weather
    );
  }

  if (rig.ffacPieces.length > 0) {
    const g = state.gearDeploy;
    const f = state.flapsDeploy;
    const sl = state.slatsDeploy;
    const sp = state.airbrake;
    const rev = state.reverser;
    const ab = state.afterburner;

    for (let i = 0; i < rig.ffacPieces.length; i++) {
      const p = rig.ffacPieces[i];
      let angle = 0;
      let slideDist = 0;
      let oleoLiftY = 0;
      let visible = true;

      switch (p.animKind) {
        case 'fan':
          angle = -state.propAngle;
          break;
        case 'flap':
          angle = f * (p.stowAngle > 0.05 ? p.stowAngle : 0.65);
          break;
        case 'slat':
          angle = sl * (p.stowAngle > 0.05 ? p.stowAngle : -0.5);
          break;
        case 'droopNose':
          angle = sl * p.stowAngle;
          break;
        case 'concordeNose':
          angle = p.stowAngle * ffSmoothstep(0.28, 1.0, f);
          break;
        case 'concordeVisor':
          slideDist = p.stowAngle * ffSmoothstep(0.02, 0.26, f);
          break;
        case 'aileron':
          angle = p.sideSign * inputs.roll * 0.42 + f * 0.08;
          break;
        case 'stabilator':
          angle = -inputs.pitch * 0.42 + p.sideSign * inputs.roll * 0.1;
          break;
        case 'elevator':
          angle = -inputs.pitch * 0.42;
          break;
        case 'rudder':
          angle = inputs.yaw * 0.48;
          break;
        case 'spoiler':
          angle = sp * (p.stowAngle || 0.85) + (inputs.roll * p.sideSign > 0.2 ? Math.abs(inputs.roll) * 0.4 : 0);
          break;
        case 'speedbrake':
          angle = sp * (rig.id === 'fa18' ? -1.1 : 0.85);
          break;
        case 'reverser':
          slideDist = rev * p.stowAngle;
          break;
        case 'canopy':
          if (rig.id === 'a350') {
            slideDist = state.canopy * p.stowAngle;
          } else {
            angle = state.canopy * (p.stowAngle || 1.2);
          }
          break;
        case 'gearLeg':
          angle = p.stowAngle * (1 - ffSmoothstep(0.15, 0.85, g));
          visible = g > 0.02;
          if (g > 0.92 && p.name.toLowerCase().includes('oleo')) {
            const comp = p.sideSign < 0 ? state.gearCompressL : p.sideSign > 0 ? state.gearCompressR : state.gearCompressNose;
            oleoLiftY = comp * 0.22;
          }
          break;
        case 'concordeMainStrut':
          slideDist = p.stowAngle * (1 - ffSmoothstep(0.15, 0.85, g));
          visible = g > 0.02;
          if (g > 0.92) {
            oleoLiftY = (p.sideSign < 0 ? state.gearCompressL : state.gearCompressR) * 0.22;
          }
          break;
        case 'gearMainDoor':
          angle = p.stowAngle * (1 - ffPulse(0.0, 0.18, 0.88, 1.0, g));
          break;
        case 'gearDoor':
          angle = p.stowAngle * (1 - ffSmoothstep(0.0, 0.2, g));
          break;
        case 'noseFork':
          angle = state.steerRad;
          if (g > 0.92) {
            oleoLiftY = state.gearCompressNose * 0.2;
          }
          break;
        case 'wheel':
          angle = -state.wheelAngle;
          break;
        case 'nozzlePitch':
          angle = -inputs.pitch * 0.35;
          break;
        case 'sr71Spike':
          slideDist = 0.66 * ffSmoothstep(1.6, 3.2, state.mach);
          break;
        case 'sr71Chute':
          visible = state.onGround && sp > 0.15;
          slideDist = visible ? (sp - 1) * 14 : -15;
          break;
        case 'starshipFwdFlap':
          angle = 0.5 - inputs.pitch * 0.45 - p.sideSign * inputs.roll * 0.25;
          break;
        case 'starshipAftFlap':
          angle = 0.5 + inputs.pitch * 0.45 - p.sideSign * inputs.roll * 0.25;
          break;
        case 'starshipGridFin':
          angle = inputs.roll * 0.35;
          break;
        case 'starshipGimbal':
          angle = -inputs.pitch * 0.15;
          break;
        case 'plume': {
          const active =
            rig.id === 'starship' ? state.throttle > 0.08 : ab > 0.06 || state.throttle > 0.88;
          visible = active;
          if (active) {
            const amp = rig.id === 'starship' ? state.throttle : Math.max(ab, (state.throttle - 0.85) * 4);
            const flicker = 0.92 + Math.sin(elapsedSec * 48) * 0.08;
            p.group.scale.set(0.95 + amp * 0.25, 0.95 + amp * 0.25, Math.max(0.25, amp) * flicker);
          }
          break;
        }
        default:
          break;
      }

      p.group.visible = visible;
      if (angle !== 0) {
        _qRot.setFromAxisAngle(p.axis, angle);
        p.group.quaternion.copy(_qRot);
      } else {
        p.group.quaternion.identity();
      }
      if (slideDist !== 0) {
        _vSlide.copy(p.slideAxis).multiplyScalar(slideDist);
        p.group.position.copy(p.basePos).add(_vSlide);
      } else {
        p.group.position.copy(p.basePos);
      }
      if (oleoLiftY !== 0) {
        p.group.position.y += oleoLiftY;
      }
    }
  } else {
    // Procedural aircraft update
    for (let i = 0; i < rig.spinners.length; i++) {
      rig.spinners[i].rotation.z = state.propAngle * (i % 2 === 0 ? 1 : -1);
    }
    if (rig.aileronL && rig.aileronR) {
      rig.aileronL.rotation.x = inputs.roll * 0.42;
      rig.aileronR.rotation.x = -inputs.roll * 0.42;
    }
    if (rig.flapL && rig.flapR) {
      rig.flapL.rotation.x = state.flapsDeploy * 0.62;
      rig.flapR.rotation.x = state.flapsDeploy * 0.62;
    }
    if (rig.elevator) rig.elevator.rotation.x = -inputs.pitch * 0.4;
    if (rig.rudder) rig.rudder.rotation.y = inputs.yaw * 0.42;

    const retractFactor = 1 - state.gearDeploy;
    const gearVisible = state.gearDeploy > 0.05;
    if (rig.gearNose) {
      rig.gearNose.rotation.x = retractFactor * 1.45;
      rig.gearNose.rotation.y = state.steerRad;
      rig.gearNose.position.y = rig.gearBaseNoseY + state.gearCompressNose * 0.24;
      rig.gearNose.visible = gearVisible;
    }
    if (rig.gearLeft && rig.gearRight) {
      rig.gearLeft.rotation.z = -retractFactor * 1.45;
      rig.gearRight.rotation.z = retractFactor * 1.45;
      rig.gearLeft.position.y = rig.gearBaseMainY + state.gearCompressL * 0.24;
      rig.gearRight.position.y = rig.gearBaseMainY + state.gearCompressR * 0.24;
      rig.gearLeft.visible = gearVisible;
      rig.gearRight.visible = gearVisible;
    }
    if (rig.gearCenterL && rig.gearCenterR) {
      rig.gearCenterL.rotation.z = -retractFactor * 1.45;
      rig.gearCenterR.rotation.z = retractFactor * 1.45;
      rig.gearCenterL.position.y = rig.gearBaseMainY + state.gearCompressL * 0.24;
      rig.gearCenterR.position.y = rig.gearBaseMainY + state.gearCompressR * 0.24;
      rig.gearCenterL.visible = gearVisible;
      rig.gearCenterR.visible = gearVisible;
    }

    const pulse = elapsedSec % 1.2;
    const strobeOn = pulse < 0.07 || (pulse > 0.15 && pulse < 0.22);
    for (let i = 0; i < rig.strobeLights.length; i++) {
      rig.strobeLights[i].visible = strobeOn;
    }
    if (rig.emissiveFuselageMat) {
      rig.emissiveFuselageMat.emissiveIntensity = 0.2 + nightFactor * 1.45;
    }
  }
}

/**
 * Load any user-dropped .glb / .gltf file directly in browser memory.
 */
export async function loadCustomGLBAircraft(
  file: File,
  isSoftwareGl: boolean
): Promise<AircraftRig> {
  const buffer = await file.arrayBuffer();
  const loader = new GLTFLoader();
  const dracoLoader = new DRACOLoader();
  dracoLoader.setDecoderPath('https://www.gstatic.com/draco/versioned/decoders/1.5.6/');
  loader.setDRACOLoader(dracoLoader);

  const gltf = await new Promise<{ scene: THREE.Group; animations: THREE.AnimationClip[] }>(
    (resolve, reject) => {
      loader.parse(buffer, '', resolve, reject);
    }
  );

  const root = new THREE.Group();
  const modelRoot = new THREE.Group();
  root.add(modelRoot);

  const rawScene = gltf.scene;
  rawScene.traverse((child) => {
    if ((child as THREE.Mesh).isMesh) {
      const mesh = child as THREE.Mesh;
      mesh.castShadow = !isSoftwareGl;
      mesh.receiveShadow = !isSoftwareGl;
    }
  });

  const box = new THREE.Box3().setFromObject(rawScene);
  const center = box.getCenter(new THREE.Vector3());
  const size = box.getSize(new THREE.Vector3());
  const maxSpan = Math.max(size.x, size.z, 0.1);
  const scale = 32.0 / maxSpan;

  rawScene.position.sub(center);
  rawScene.scale.setScalar(scale);
  modelRoot.add(rawScene);

  const cockpitAnchor = new THREE.Object3D();
  cockpitAnchor.position.set(0, Math.max(0.8, size.y * scale * 0.25), -size.z * scale * 0.22);
  modelRoot.add(cockpitAnchor);

  let mixer: THREE.AnimationMixer | null = null;
  if (gltf.animations && gltf.animations.length > 0) {
    mixer = new THREE.AnimationMixer(rawScene);
    gltf.animations.forEach((clip) => mixer!.clipAction(clip).play());
  }

  return {
    id: 'custom',
    liveryId: 'custom',
    root,
    modelRoot,
    cockpitAnchor,
    cockpitHideMeshes: [],
    cockpitShowMeshes: [],
    noseCowling: null,
    spinners: [],
    aileronL: null,
    aileronR: null,
    flapL: null,
    flapR: null,
    spoilerL: null,
    spoilerR: null,
    elevator: null,
    rudder: null,
    gearNose: null,
    gearLeft: null,
    gearRight: null,
    gearCenterL: null,
    gearCenterR: null,
    strobeLights: [],
    beaconLights: [],
    landingBeams: [],
    emissiveFuselageMat: null,
    ffacPieces: [],
    ffacSolidMat: null,
    glassMat: null,
    avionics: null,
    yokePivot: null,
    throttleLever: null,
    pedalL: null,
    pedalR: null,
    gearBaseNoseY: 0,
    gearBaseMainY: 0,
    setLivery: () => {},
    mixer,
    isCustomModel: true,
    customModelName: file.name.replace(/\.(glb|gltf)$/i, ''),
    profile: getAircraftProfile('a350'),
    dispose: () => {},
  };
}
