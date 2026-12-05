/**
 * High-Resolution Procedural Aviation PBR Texture Generator
 * Produces crisp 1024x512 fuselage liveries, cabin window emissive maps,
 * micro-rivet panel bump maps, wing coroguard textures, and Airbus/Garmin avionics displays.
 */

import * as THREE from 'three/webgpu';
import { AircraftId } from '../core/aircraftProfiles';

export type AircraftTextureStyle = AircraftId | 'a320neo' | 'a380' | 'tbm960';

export interface FuselageTextureSet {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
  emissiveMap: THREE.CanvasTexture;
}

const fuselageTexCache = new Map<string, FuselageTextureSet>();
let wingTexCache: { map: THREE.CanvasTexture; bumpMap: THREE.CanvasTexture } | null = null;
const avionicsTexCache = new Map<string, THREE.CanvasTexture>();

export function getFuselageTextureSet(
  aircraftId: AircraftTextureStyle,
  maxAnisotropy = 4
): FuselageTextureSet {
  const key = `${aircraftId}:${maxAnisotropy}`;
  const cached = fuselageTexCache.get(key);
  if (cached) return cached;

  const W = 1024;
  const H = 512;

  const albedoCanvas = document.createElement('canvas');
  albedoCanvas.width = W;
  albedoCanvas.height = H;
  const ctx = albedoCanvas.getContext('2d')!;

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = W;
  bumpCanvas.height = H;
  const bCtx = bumpCanvas.getContext('2d')!;

  const emissiveCanvas = document.createElement('canvas');
  emissiveCanvas.width = W;
  emissiveCanvas.height = H;
  const eCtx = emissiveCanvas.getContext('2d')!;

  // Base clean aircraft gloss white-pearl skin
  ctx.fillStyle = '#f3f6fa';
  ctx.fillRect(0, 0, W, H);

  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, W, H);

  eCtx.fillStyle = '#000000';
  eCtx.fillRect(0, 0, W, H);

  // Subtle metallic panel seams & station frames across fuselage
  bCtx.strokeStyle = '#626262';
  bCtx.lineWidth = 1;
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.22)';
  ctx.lineWidth = 1;
  for (let x = 32; x < W; x += 28) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, H);
    ctx.stroke();
    bCtx.beginPath();
    bCtx.moveTo(x, 0);
    bCtx.lineTo(x, H);
    bCtx.stroke();
  }
  for (let y = 16; y < H; y += 32) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(W, y);
    ctx.stroke();
    bCtx.beginPath();
    bCtx.moveTo(0, y);
    bCtx.lineTo(W, y);
    bCtx.stroke();
  }

  // Note UV v mapping:
  // y=0 (v=0) bottom belly, y=H*0.25 (v=0.25) starboard (+X), y=H*0.5 (v=0.5) top crown,
  // y=H*0.75 (v=0.75) port (-X), y=H (v=1) bottom belly.

  // Subtle metallic light-grey belly fairing tint (around v=0 and v=1) so tailcone upsweep stays bright & clean
  const bellyColor = aircraftId === 'tbm960' ? '#cbd5e1' : '#dbe3ee';
  ctx.fillStyle = bellyColor;
  ctx.fillRect(0, 0, W, H * 0.085);
  ctx.fillRect(0, H * 0.915, W, H * 0.085);

  // Accent livery stripes along port and starboard flanks
  const accentPrimary = aircraftId === 'tbm960' ? '#d97706' : '#0284c7';
  const accentSecondary = aircraftId === 'tbm960' ? '#fbbf24' : '#38bdf8';

  const drawSideStripe = (yCenter: number, dir: 1 | -1) => {
    // Sleek sweeping cheatline + tail wave
    ctx.fillStyle = accentPrimary;
    ctx.beginPath();
    ctx.moveTo(W * 0.14, yCenter + dir * 10);
    ctx.lineTo(W * 0.76, yCenter + dir * 14);
    ctx.lineTo(W * 0.94, yCenter - dir * 48);
    ctx.lineTo(W * 0.94, yCenter - dir * 24);
    ctx.lineTo(W * 0.76, yCenter + dir * 26);
    ctx.lineTo(W * 0.14, yCenter + dir * 18);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = accentSecondary;
    ctx.fillRect(W * 0.14, yCenter + dir * 6, W * 0.62, 4);
  };

  drawSideStripe(H * 0.25, -1); // Starboard side (belly is toward y=0, crown toward y=H*0.5)
  drawSideStripe(H * 0.75, 1);  // Port side

  // Nose cone tip & authentic Airbus "raccoon" black anti-glare windshield mask
  if (aircraftId === 'a320neo' || aircraftId === 'a380') {
    // Subtle light-grey weather radar radome seam ring near very tip
    ctx.strokeStyle = 'rgba(100, 116, 139, 0.45)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(W * 0.032, 0);
    ctx.lineTo(W * 0.032, H);
    ctx.stroke();

    // Characteristic Airbus NEO black raccoon mask + 6-pane wrap-around windshield
    const wsX = aircraftId === 'a380' ? W * 0.072 : W * 0.084;
    const wsW = aircraftId === 'a380' ? 46 : 48;

    // Anti-glare mask band wrapping cleanly around upper crown brow
    ctx.fillStyle = '#0f172a';
    ctx.beginPath();
    ctx.moveTo(wsX - 8, H * 0.5 - 40);
    ctx.lineTo(wsX + wsW + 8, H * 0.5 - 58);
    ctx.lineTo(wsX + wsW + 8, H * 0.5 + 58);
    ctx.lineTo(wsX - 8, H * 0.5 + 40);
    ctx.closePath();
    ctx.fill();

    const drawWindshieldHalf = (yStart: number, ySign: number) => {
      for (let p = 0; p < 3; p++) {
        const px = wsX + p * (wsW * 0.34);
        const pw = wsW * 0.28;
        const py = yStart + ySign * (p * 11 + 4);
        const ph = 16;
        const topY = ySign < 0 ? py - ph : py;
        ctx.fillStyle = '#0c192f';
        ctx.fillRect(px, topY, pw, ph);
        ctx.strokeStyle = '#94a3b8';
        ctx.lineWidth = 1.4;
        ctx.strokeRect(px, topY, pw, ph);
        ctx.fillStyle = 'rgba(125, 211, 252, 0.42)';
        ctx.fillRect(px + 2, topY + 2, pw - 4, 4);
      }
    };
    drawWindshieldHalf(H * 0.5 - 4, -1);
    drawWindshieldHalf(H * 0.5 + 4, 1);
  } else {
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(0, 0, W * 0.055, H);
    ctx.fillStyle = accentSecondary;
    ctx.fillRect(W * 0.055, 0, 3, H);
  }

  if (aircraftId === 'a320neo' || aircraftId === 'a380') {

    // Passenger Cabin Windows (with warm interior glow on emissiveMap)
    const winStart = W * 0.18;
    const winEnd = W * 0.80;
    const step = aircraftId === 'a380' ? 11 : 13;

    const drawWindowRow = (yPos: number, winH: number) => {
      for (let x = winStart; x < winEnd; x += step) {
        // Leave door gaps at forward, mid, and aft sections
        if (
          Math.abs(x - W * 0.21) < 12 ||
          Math.abs(x - W * 0.48) < 16 ||
          Math.abs(x - W * 0.77) < 12
        ) {
          continue;
        }
        ctx.fillStyle = '#1e293b';
        ctx.fillRect(x, yPos - winH * 0.5, 5, winH);
        ctx.strokeStyle = '#94a3b8';
        ctx.lineWidth = 0.8;
        ctx.strokeRect(x, yPos - winH * 0.5, 5, winH);

        // Warm cabin illumination at night
        eCtx.fillStyle = (Math.floor(x) % 5 === 0) ? '#fde68a' : '#fef3c7';
        eCtx.fillRect(x + 1, yPos - winH * 0.5 + 1, 3, winH - 2);
      }
    };

    if (aircraftId === 'a320neo') {
      drawWindowRow(H * 0.295, 8);
      drawWindowRow(H * 0.705, 8);
    } else {
      // A380-800 Double-Deck Windows (Main deck + Upper deck!)
      drawWindowRow(H * 0.255, 7);
      drawWindowRow(H * 0.345, 7);
      drawWindowRow(H * 0.655, 7);
      drawWindowRow(H * 0.745, 7);
    }

    // Passenger Cabin Doors with silver frames & red emergency markings
    const doorXs = [W * 0.21, W * 0.77];
    for (const dx of doorXs) {
      for (const dy of [H * 0.285, H * 0.715]) {
        ctx.strokeStyle = '#475569';
        ctx.lineWidth = 1.6;
        ctx.strokeRect(dx - 6, dy - 14, 12, 28);
        ctx.fillStyle = '#0f172a';
        ctx.fillRect(dx - 2, dy - 8, 4, 6);
        ctx.fillStyle = '#ef4444';
        ctx.fillRect(dx - 4, dy - 16, 8, 2);
        bCtx.strokeStyle = '#404040';
        bCtx.strokeRect(dx - 6, dy - 14, 12, 28);
      }
    }

    // Crisp FlyByWire / Registration Markings
    ctx.fillStyle = '#0f172a';
    ctx.font = '700 13px "Chakra Petch", sans-serif';
    const reg = aircraftId === 'a380' ? 'F-WWOW · A380X' : 'F-WWFB · A32NX';
    ctx.fillText(reg, W * 0.64, H * 0.23);
    ctx.save();
    ctx.translate(W * 0.73, H * 0.77);
    ctx.scale(-1, -1);
    ctx.fillText(reg, 0, 0);
    ctx.restore();
  } else {
    // TBM-960 cabin windows & registration
    for (let i = 0; i < 4; i++) {
      const wx = W * (0.38 + i * 0.065);
      for (const wy of [H * 0.30, H * 0.70]) {
        ctx.fillStyle = '#0f172a';
        ctx.fillRect(wx, wy - 8, 26, 16);
        ctx.strokeStyle = '#94a3b8';
        ctx.lineWidth = 1.5;
        ctx.strokeRect(wx, wy - 8, 26, 16);
        eCtx.fillStyle = '#fef3c7';
        eCtx.fillRect(wx + 2, wy - 6, 22, 12);
      }
    }
  }

  const map = new THREE.CanvasTexture(albedoCanvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = maxAnisotropy;

  const bumpMap = new THREE.CanvasTexture(bumpCanvas);
  bumpMap.anisotropy = maxAnisotropy;

  const emissiveMap = new THREE.CanvasTexture(emissiveCanvas);
  emissiveMap.colorSpace = THREE.SRGBColorSpace;
  emissiveMap.anisotropy = maxAnisotropy;

  const set = { map, bumpMap, emissiveMap };
  fuselageTexCache.set(key, set);
  return set;
}

export function getWingTextureSet(maxAnisotropy = 4): {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
} {
  if (wingTexCache) return wingTexCache;
  const W = 512;
  const H = 512;

  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d')!;

  const bCanvas = document.createElement('canvas');
  bCanvas.width = W;
  bCanvas.height = H;
  const bCtx = bCanvas.getContext('2d')!;

  // Airbus light-grey composite wing finish
  ctx.fillStyle = '#e5ebf2';
  ctx.fillRect(0, 0, W, H);
  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, W, H);

  // Coroguard central walk box (subtle medium grey anti-slip area)
  ctx.fillStyle = '#cbd5e1';
  ctx.fillRect(0, H * 0.14, W * 0.55, H * 0.24);
  ctx.fillRect(0, H * 0.62, W * 0.55, H * 0.24);

  // Leading-edge bright aluminum anti-ice strip (around s=0.5 -> H*0.5)
  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(0, H * 0.45, W, H * 0.10);

  // Panel seams & ribs
  ctx.strokeStyle = 'rgba(100, 116, 139, 0.26)';
  ctx.lineWidth = 1;
  bCtx.strokeStyle = '#5c5c5c';
  bCtx.lineWidth = 1.2;
  for (let x = 24; x < W; x += 36) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, H);
    ctx.stroke();
    bCtx.beginPath();
    bCtx.moveTo(x, 0);
    bCtx.lineTo(x, H);
    bCtx.stroke();
  }
  for (let y = 32; y < H; y += 64) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(W, y);
    ctx.stroke();
    bCtx.beginPath();
    bCtx.moveTo(0, y);
    bCtx.lineTo(W, y);
    bCtx.stroke();
  }

  // Red "NO STEP" boundary stripe
  ctx.strokeStyle = 'rgba(220, 38, 38, 0.55)';
  ctx.lineWidth = 2;
  ctx.strokeRect(8, H * 0.14, W * 0.54, H * 0.24);

  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = maxAnisotropy;

  const bumpMap = new THREE.CanvasTexture(bCanvas);
  bumpMap.anisotropy = maxAnisotropy;

  wingTexCache = { map, bumpMap };
  return wingTexCache;
}

export function getCockpitAvionicsTexture(aircraftId: AircraftTextureStyle): THREE.CanvasTexture {
  const cached = avionicsTexCache.get(aircraftId);
  if (cached) return cached;

  const W = 1024;
  const H = 320;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#090e17';
  ctx.fillRect(0, 0, W, H);

  const drawPFD = (x: number, y: number, w: number, h: number) => {
    ctx.fillStyle = '#0b1120';
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 4;
    ctx.fillRect(x, y, w, h);
    ctx.strokeRect(x, y, w, h);

    // FMA top bar
    ctx.fillStyle = '#111827';
    ctx.fillRect(x + 8, y + 8, w - 16, 22);
    ctx.fillStyle = '#22c55e';
    ctx.font = 'bold 11px monospace';
    ctx.fillText('MAN FLX  |  ALT CRZ  |  NAV', x + 16, y + 23);

    // Horizon
    const hx = x + 46;
    const hy = y + 36;
    const hw = w - 92;
    const hh = h - 54;
    ctx.fillStyle = '#0284c7';
    ctx.fillRect(hx, hy, hw, hh * 0.52);
    ctx.fillStyle = '#78350f';
    ctx.fillRect(hx, hy + hh * 0.52, hw, hh * 0.48);
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(hx, hy + hh * 0.52);
    ctx.lineTo(hx + hw, hy + hh * 0.52);
    ctx.stroke();

    // Pitch bars & Airbus yellow flight director cross
    ctx.strokeStyle = '#22c55e';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(hx + hw * 0.5, hy + 20);
    ctx.lineTo(hx + hw * 0.5, hy + hh - 20);
    ctx.moveTo(hx + 16, hy + hh * 0.52);
    ctx.lineTo(hx + hw - 16, hy + hh * 0.52);
    ctx.stroke();

    ctx.strokeStyle = '#fbbf24';
    ctx.lineWidth = 3;
    ctx.strokeRect(hx + hw * 0.5 - 4, hy + hh * 0.52 - 4, 8, 8);

    // Speed & Alt tapes
    ctx.fillStyle = '#1e293b';
    ctx.fillRect(x + 8, hy, 32, hh);
    ctx.fillRect(x + w - 42, hy, 34, hh);
    ctx.fillStyle = '#38bdf8';
    ctx.font = '10px monospace';
    ctx.fillText('250', x + 12, hy + hh * 0.52);
    ctx.fillStyle = '#4ade80';
    ctx.fillText('FL180', x + w - 40, hy + hh * 0.52);
  };

  const drawND = (x: number, y: number, w: number, h: number) => {
    ctx.fillStyle = '#070b14';
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 4;
    ctx.fillRect(x, y, w, h);
    ctx.strokeRect(x, y, w, h);

    const cx = x + w * 0.5;
    const cy = y + h * 0.72;
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 1.5;
    for (const r of [46, 86, 126]) {
      ctx.beginPath();
      ctx.arc(cx, cy, r, Math.PI * 1.12, Math.PI * 1.88);
      ctx.stroke();
    }
    // Green flight plan route line
    ctx.strokeStyle = '#22c55e';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + 16, cy - 68);
    ctx.lineTo(cx - 12, cy - 130);
    ctx.stroke();
    // Amber aircraft symbol
    ctx.strokeStyle = '#fbbf24';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(cx, cy - 10);
    ctx.lineTo(cx, cy + 8);
    ctx.moveTo(cx - 12, cy);
    ctx.lineTo(cx + 12, cy);
    ctx.stroke();
  };

  const drawECAM = (x: number, y: number, w: number, h: number, engines: number) => {
    ctx.fillStyle = '#070b14';
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 4;
    ctx.fillRect(x, y, w, h);
    ctx.strokeRect(x, y, w, h);

    ctx.fillStyle = '#38bdf8';
    ctx.font = 'bold 12px monospace';
    ctx.fillText('E/WD · N1 %  /  EGT °C', x + 16, y + 26);

    const spacing = w / (engines + 1);
    for (let i = 0; i < engines; i++) {
      const gx = x + spacing * (i + 1);
      const gy = y + 92;
      ctx.strokeStyle = '#94a3b8';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(gx, gy, 24, Math.PI * 0.75, Math.PI * 2.15);
      ctx.stroke();

      ctx.strokeStyle = '#22c55e';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(gx, gy);
      ctx.lineTo(gx + 16, gy - 12);
      ctx.stroke();

      ctx.fillStyle = '#22c55e';
      ctx.font = 'bold 13px monospace';
      ctx.fillText('84.2', gx - 16, gy + 22);
    }

    // Flaps / Gear status footer
    ctx.fillStyle = '#22c55e';
    ctx.font = '12px monospace';
    ctx.fillText('FLAPS  0      GEAR  UP      BRK  OK', x + 18, y + h - 22);
  };

  if (aircraftId === 'tbm960') {
    drawPFD(24, 24, 300, 272);
    drawND(356, 24, 312, 272);
    drawECAM(700, 24, 300, 272, 1);
  } else {
    const engines = aircraftId === 'a380' ? 4 : 2;
    drawPFD(18, 26, 224, 268);
    drawND(256, 26, 224, 268);
    drawECAM(502, 26, 250, 268, engines);
    drawND(774, 26, 232, 268);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  avionicsTexCache.set(aircraftId, tex);
  return tex;
}
