/**
 * Procedural International Airport Runway, ICAO Markings, Concrete Apron,
 * Barrel-Vault Hangar, Control Tower, PAPI & Sequenced Approach Lighting (ALS).
 * Positioned in local Floating-Origin ENU coordinates with zero Z-fighting.
 */

import * as THREE from 'three/webgpu';
import { vec3 } from 'three/tsl';
import { AirportDef } from '../core/airports';
import { DEG2RAD, GeoCoord, geodeticToLocalScene } from '../core/geodesy';

function formatRunwayCode(hdgDeg: number): string {
  const num = Math.round(((hdgDeg % 360) + 360) % 360 / 10) % 36;
  return String(num === 0 ? 36 : num).padStart(2, '0');
}

function createRunwayAsphaltTexture(runwayHeadingDeg: number): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 2048;
  const ctx = canvas.getContext('2d')!;

  // Dark weathered grooved asphalt base
  ctx.fillStyle = '#252a33';
  ctx.fillRect(0, 0, 1024, 2048);

  // Subtle concrete slab joint seams & aggregate wear
  ctx.strokeStyle = 'rgba(18, 22, 28, 0.45)';
  ctx.lineWidth = 2;
  for (let y = 0; y < 2048; y += 64) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(1024, y);
    ctx.stroke();
  }
  for (let x = 0; x < 1024; x += 128) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, 2048);
    ctx.stroke();
  }

  for (let i = 0; i < 16000; i++) {
    const x = Math.random() * 1024;
    const y = Math.random() * 2048;
    const v = 28 + Math.floor(Math.random() * 32);
    ctx.fillStyle = `rgb(${v},${v + 2},${v + 5})`;
    ctx.fillRect(x, y, 2, 2);
  }

  // Runway side edge stripes
  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(36, 24, 18, 2000);
  ctx.fillRect(970, 24, 18, 2000);

  // Yellow chevrons on blast pad edges
  ctx.fillStyle = '#eab308';
  for (let x = 120; x < 900; x += 120) {
    ctx.fillRect(x, 8, 56, 8);
    ctx.fillRect(x, 2032, 56, 8);
  }

  // Threshold piano keys (both ends)
  ctx.fillStyle = '#f8fafc';
  for (let i = 0; i < 8; i++) {
    const x = 112 + i * 104;
    ctx.fillRect(x, 42, 48, 168);
    ctx.fillRect(x, 1838, 48, 168);
  }

  // Painted ICAO Runway Designator Numbers
  const southCode = formatRunwayCode(runwayHeadingDeg);
  const northCode = formatRunwayCode(runwayHeadingDeg + 180);

  ctx.save();
  ctx.fillStyle = '#f8fafc';
  ctx.font = 'bold 132px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  // Bottom end (approach threshold) reads upright facing North (-Z)
  ctx.fillText(southCode, 512, 1730);

  // Top end rotated 180 deg for opposite approach
  ctx.translate(512, 318);
  ctx.rotate(Math.PI);
  ctx.fillText(northCode, 0, 0);
  ctx.restore();

  // Centerline dashed markings
  ctx.fillStyle = '#f8fafc';
  for (let y = 410; y < 1630; y += 108) {
    ctx.fillRect(500, y, 24, 62);
  }

  // Touchdown zone bars (3 pairs)
  for (const ty of [480, 610, 740, 1270, 1400, 1530]) {
    for (const bx of [220, 266, 728, 774]) {
      ctx.fillRect(bx, ty, 28, 84);
    }
  }

  // Aiming point blocks
  ctx.fillRect(216, 440, 72, 180);
  ctx.fillRect(736, 440, 72, 180);
  ctx.fillRect(216, 1428, 72, 180);
  ctx.fillRect(736, 1428, 72, 180);

  // Heavy rubber tire skid marks near touchdown zones
  const skidGrad1 = ctx.createLinearGradient(0, 390, 0, 820);
  skidGrad1.addColorStop(0, 'rgba(10, 12, 16, 0.05)');
  skidGrad1.addColorStop(0.25, 'rgba(10, 12, 16, 0.52)');
  skidGrad1.addColorStop(1, 'rgba(10, 12, 16, 0.04)');
  ctx.fillStyle = skidGrad1;
  ctx.fillRect(410, 390, 56, 430);
  ctx.fillRect(558, 390, 56, 430);

  const skidGrad2 = ctx.createLinearGradient(0, 1220, 0, 1650);
  skidGrad2.addColorStop(0, 'rgba(10, 12, 16, 0.04)');
  skidGrad2.addColorStop(0.75, 'rgba(10, 12, 16, 0.52)');
  skidGrad2.addColorStop(1, 'rgba(10, 12, 16, 0.05)');
  ctx.fillStyle = skidGrad2;
  ctx.fillRect(410, 1220, 56, 430);
  ctx.fillRect(558, 1220, 56, 430);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

function createRunwayBumpTexture(): THREE.CanvasTexture {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  const data = img.data;
  for (let y = 0; y < size; y++) {
    // Transverse anti-skid runway rain grooves every 4px
    const groove = y % 4 === 0 ? -36 : 10;
    for (let x = 0; x < size; x++) {
      const h = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453;
      const grain = (h - Math.floor(h) - 0.5) * 64;
      const v = Math.max(0, Math.min(255, Math.round(128 + groove + grain)));
      const idx = (y * size + x) * 4;
      data[idx] = v;
      data[idx + 1] = v;
      data[idx + 2] = v;
      data[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const bump = new THREE.CanvasTexture(canvas);
  bump.wrapS = THREE.RepeatWrapping;
  bump.wrapT = THREE.RepeatWrapping;
  bump.repeat.set(8, 120);
  bump.anisotropy = 8;
  return bump;
}

export interface RunwayVisual {
  group: THREE.Group;
  lightsGroup: THREE.Group;
  rabbitMeshes: THREE.Mesh[];
}

export function buildAirportRunway(
  airport: AirportDef,
  origin: GeoCoord,
  groundElevM: number
): RunwayVisual {
  const group = new THREE.Group();
  const localPos = geodeticToLocalScene(
    { lat: airport.lat, lon: airport.lon, alt: groundElevM },
    origin
  );
  group.position.set(localPos.x, localPos.y + 0.35, localPos.z);
  group.rotation.y = -airport.runwayHeadingDeg * DEG2RAD;

  const length = airport.runwayLengthM;
  const width = airport.runwayWidthM;

  // Engineered concrete/gravel embankment base so alpine runways stay cleanly above local terrain facets
  const embankment = new THREE.Mesh(
    new THREE.BoxGeometry(width + 18, 3.2, length + 32),
    new THREE.MeshStandardMaterial({ color: 0x3b424d, roughness: 0.94, metalness: 0.04 })
  );
  embankment.position.set(0, -1.65, 0);
  embankment.receiveShadow = true;
  group.add(embankment);

  // Main Runway Deck
  const tex = createRunwayAsphaltTexture(airport.runwayHeadingDeg);
  const bumpTex = createRunwayBumpTexture();
  const rwyGeo = new THREE.PlaneGeometry(width, length);
  rwyGeo.rotateX(-Math.PI * 0.5);
  const rwyMat = new THREE.MeshStandardMaterial({
    map: tex,
    bumpMap: bumpTex,
    bumpScale: 0.045,
    roughness: 0.86,
    metalness: 0.04,
  });
  const rwyMesh = new THREE.Mesh(rwyGeo, rwyMat);
  rwyMesh.position.y = 0.02;
  rwyMesh.receiveShadow = true;
  group.add(rwyMesh);

  // Skip generic procedural apron/tower/hangar when airport uses handcrafted 3D scenery (e.g. EBAW)
  if (!airport.hasCustomScenery) {
  // Paved Concrete Terminal Apron & Taxiway Connector
  const apronMat = new THREE.MeshStandardMaterial({
    color: 0x475569,
    roughness: 0.90,
    metalness: 0.05,
  });
  const taxiway = new THREE.Mesh(new THREE.PlaneGeometry(82, 22), apronMat);
  taxiway.rotation.x = -Math.PI * 0.5;
  taxiway.position.set(width * 0.5 + 38, -0.01, -length * 0.05);
  taxiway.receiveShadow = true;
  group.add(taxiway);

  const apron = new THREE.Mesh(new THREE.PlaneGeometry(110, 175), apronMat);
  apron.rotation.x = -Math.PI * 0.5;
  apron.position.set(width * 0.5 + 115, -0.01, 5);
  apron.receiveShadow = true;
  group.add(apron);

  // Architectural ATC Control Tower (podium + flared concrete shaft + observation catwalk + angled glass cab + radar dome)
  const towerMat = new THREE.MeshStandardMaterial({
    color: 0xdbe2ea,
    roughness: 0.58,
    metalness: 0.14,
  });
  const darkTrimMat = new THREE.MeshStandardMaterial({
    color: 0x334155,
    roughness: 0.5,
    metalness: 0.45,
  });
  const glassMat = new THREE.MeshStandardMaterial({
    color: 0x38bdf8,
    emissive: 0x0ea5e9,
    emissiveIntensity: 0.45,
    roughness: 0.12,
    metalness: 0.75,
  });

  const towerGroup = new THREE.Group();
  towerGroup.position.set(width * 0.5 + 95, 0, -length * 0.10);

  const podium = new THREE.Mesh(new THREE.BoxGeometry(20, 6, 16), towerMat);
  podium.position.y = 3;
  towerGroup.add(podium);

  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(4.0, 5.4, 30, 12), towerMat);
  shaft.position.y = 18;
  towerGroup.add(shaft);

  const catwalk = new THREE.Mesh(new THREE.CylinderGeometry(7.8, 7.0, 1.4, 16), darkTrimMat);
  catwalk.position.y = 33.2;
  towerGroup.add(catwalk);

  const cab = new THREE.Mesh(new THREE.CylinderGeometry(8.6, 6.6, 5.6, 12), glassMat);
  cab.position.y = 36.6;
  towerGroup.add(cab);

  const roof = new THREE.Mesh(new THREE.CylinderGeometry(8.8, 9.2, 1.2, 12), darkTrimMat);
  roof.position.y = 40.0;
  towerGroup.add(roof);

  const radome = new THREE.Mesh(new THREE.SphereGeometry(2.1, 14, 10), towerMat);
  radome.position.y = 42.1;
  towerGroup.add(radome);

  group.add(towerGroup);

  // Barrel-Vault Aviation Hangar with Open Bay & Illuminated Interior
  const hangarGroup = new THREE.Group();
  hangarGroup.position.set(width * 0.5 + 128, 0, 46);

  const hangarWalls = new THREE.Mesh(
    new THREE.BoxGeometry(46, 12, 40),
    new THREE.MeshStandardMaterial({ color: 0x64748b, roughness: 0.65, metalness: 0.32 })
  );
  hangarWalls.position.y = 6;
  hangarGroup.add(hangarWalls);

  const hangarRoofGeo = new THREE.CylinderGeometry(20.5, 20.5, 46.5, 16, 1, false, 0, Math.PI);
  hangarRoofGeo.rotateZ(Math.PI * 0.5);
  hangarRoofGeo.scale(1.0, 0.32, 1.0);
  const hangarRoof = new THREE.Mesh(hangarRoofGeo, towerMat);
  hangarRoof.position.y = 12;
  hangarGroup.add(hangarRoof);

  const hangarBay = new THREE.Mesh(
    new THREE.PlaneGeometry(30, 9.5),
    new THREE.MeshBasicMaterial({ color: 0xfef08a })
  );
  hangarBay.rotation.y = -Math.PI * 0.5;
  hangarBay.position.set(-23.08, 4.8, 0);
  hangarGroup.add(hangarBay);

  group.add(hangarGroup);
  }

  // Runway Edge + Threshold + PAPI + ALS Approach Lighting (InstancedMesh)
  const lightsGroup = new THREE.Group();
  const edgeCount = Math.max(14, Math.floor(length / 55));
  const bulbGeo = new THREE.SphereGeometry(0.62, 6, 6);
  const makeEmissiveBulbMat = (r: number, g: number, b: number) => {
    const m = new THREE.MeshStandardNodeMaterial();
    m.roughness = 0.85;
    m.metalness = 0.0;
    m.colorNode = vec3(r * 0.35, g * 0.35, b * 0.35);
    m.emissiveNode = vec3(r, g, b);
    return m;
  };
  const whiteBulbMat = makeEmissiveBulbMat(2.2, 2.05, 1.35);
  const greenBulbMat = makeEmissiveBulbMat(0.45, 2.2, 0.85);
  const redBulbMat = makeEmissiveBulbMat(2.3, 0.42, 0.32);
  const amberBulbMat = makeEmissiveBulbMat(2.1, 1.55, 0.3);

  const edgeLights = new THREE.InstancedMesh(bulbGeo, whiteBulbMat, edgeCount * 2);
  const dummy = new THREE.Object3D();
  let idx = 0;
  for (let i = 0; i < edgeCount; i++) {
    const z = -length * 0.48 + (i / (edgeCount - 1)) * (length * 0.96);
    dummy.position.set(-width * 0.52, 0.45, z);
    dummy.updateMatrix();
    edgeLights.setMatrixAt(idx++, dummy.matrix);

    dummy.position.set(width * 0.52, 0.45, z);
    dummy.updateMatrix();
    edgeLights.setMatrixAt(idx++, dummy.matrix);
  }
  edgeLights.instanceMatrix.needsUpdate = true;
  edgeLights.computeBoundingSphere();
  lightsGroup.add(edgeLights);

  // Taxiway connector green centerline & amber hold-short lights on generic airports
  if (!airport.hasCustomScenery) {
    const twyLights = new THREE.InstancedMesh(bulbGeo, greenBulbMat, 8);
    for (let i = 0; i < 8; i++) {
      dummy.position.set(width * 0.5 + 8 + i * 9.5, 0.35, -length * 0.05);
      dummy.updateMatrix();
      twyLights.setMatrixAt(i, dummy.matrix);
    }
    twyLights.instanceMatrix.needsUpdate = true;
    lightsGroup.add(twyLights);

    const holdBar = new THREE.InstancedMesh(bulbGeo, amberBulbMat, 4);
    for (let i = 0; i < 4; i++) {
      dummy.position.set(width * 0.5 + 14, 0.42, -length * 0.05 - 9 + i * 6);
      dummy.updateMatrix();
      holdBar.setMatrixAt(i, dummy.matrix);
    }
    holdBar.instanceMatrix.needsUpdate = true;
    lightsGroup.add(holdBar);
  }

  // Threshold green lights & end red lights
  const thrLights = new THREE.InstancedMesh(bulbGeo, greenBulbMat, 8);
  const endLights = new THREE.InstancedMesh(bulbGeo, redBulbMat, 8);
  for (let i = 0; i < 8; i++) {
    const lx = -width * 0.42 + (i / 7) * (width * 0.84);
    dummy.position.set(lx, 0.45, length * 0.5);
    dummy.updateMatrix();
    thrLights.setMatrixAt(i, dummy.matrix);

    dummy.position.set(lx, 0.45, -length * 0.5);
    dummy.updateMatrix();
    endLights.setMatrixAt(i, dummy.matrix);
  }
  thrLights.instanceMatrix.needsUpdate = true;
  endLights.instanceMatrix.needsUpdate = true;
  lightsGroup.add(thrLights, endLights);

  // ALS Approach Light System crossbars extending 300m before threshold (+Z side)
  const alsCount = 10 * 3;
  const alsLights = new THREE.InstancedMesh(bulbGeo, whiteBulbMat, alsCount);
  let alsIdx = 0;
  for (let row = 1; row <= 10; row++) {
    const z = length * 0.5 + row * 30;
    for (const ox of [-4.2, 0, 4.2]) {
      dummy.position.set(ox, 0.55, z);
      dummy.updateMatrix();
      alsLights.setMatrixAt(alsIdx++, dummy.matrix);
    }
  }
  alsLights.instanceMatrix.needsUpdate = true;
  lightsGroup.add(alsLights);

  // Sequenced High-Intensity Approach "Rabbit" Flasher Bulbs (10 down to 1 toward threshold)
  const rabbitMeshes: THREE.Mesh[] = [];
  const rabbitGeo = new THREE.SphereGeometry(0.95, 8, 8);
  const rabbitMat = makeEmissiveBulbMat(3.4, 3.6, 4.0);
  for (let row = 10; row >= 1; row--) {
    const rabbit = new THREE.Mesh(rabbitGeo, rabbitMat);
    rabbit.position.set(0, 0.9, length * 0.5 + row * 30);
    rabbit.visible = false;
    lightsGroup.add(rabbit);
    rabbitMeshes.push(rabbit);
  }

  // PAPI 4-light precision approach path indicator (left side)
  for (let p = 0; p < 4; p++) {
    const papi = new THREE.Mesh(
      new THREE.SphereGeometry(0.95, 8, 8),
      p < 2 ? redBulbMat : whiteBulbMat
    );
    papi.position.set(-width * 0.5 - 12 - p * 4.5, 0.75, length * 0.34);
    lightsGroup.add(papi);
  }

  group.add(lightsGroup);
  return { group, lightsGroup, rabbitMeshes };
}
