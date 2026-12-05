/**
 * Real-Time 3D Cockpit Avionics & Collimated HUD Renderer (30 Hz CanvasTexture)
 * Draws live PFD (artificial horizon, tapes, flight director), ND/HSI (VOR/ILS/GPS),
 * ECAM engine/systems pages, and collimated green HUD combiners across the 13-aircraft fleet.
 */

import * as THREE from 'three/webgpu';
import { texture } from 'three/tsl';
import { AircraftProfile } from '../core/aircraftProfiles';
import { AutopilotState, NavRadioReading } from '../fableflight/autopilot';
import { FlightState, WeatherParams } from '../physics/flightPhysics';

const HUD_ENABLED_IDS = new Set(['fa18', 'f22', 'f4', 'concorde', 'a350', 'sr71']);

export class CockpitAvionicsRenderer {
  public readonly panelCanvas: HTMLCanvasElement;
  public readonly panelCtx: CanvasRenderingContext2D;
  public readonly panelTex: THREE.CanvasTexture;
  public readonly panelMat: THREE.MeshStandardNodeMaterial;

  public readonly hudCanvas: HTMLCanvasElement | null = null;
  public readonly hudCtx: CanvasRenderingContext2D | null = null;
  public readonly hudTex: THREE.CanvasTexture | null = null;
  public readonly hudMat: THREE.MeshBasicMaterial | null = null;
  public readonly hasHud: boolean;

  private lastUpdateSec = -10;
  private profile: AircraftProfile;

  constructor(profile: AircraftProfile) {
    this.profile = profile;
    this.hasHud = HUD_ENABLED_IDS.has(profile.id);

    this.panelCanvas = document.createElement('canvas');
    this.panelCanvas.width = 1024;
    this.panelCanvas.height = 320;
    this.panelCtx = this.panelCanvas.getContext('2d')!;
    this.panelTex = new THREE.CanvasTexture(this.panelCanvas);
    this.panelTex.colorSpace = THREE.SRGBColorSpace;
    this.panelTex.anisotropy = 4;

    this.panelMat = new THREE.MeshStandardNodeMaterial();
    this.panelMat.roughness = 0.28;
    this.panelMat.metalness = 0.0;
    const texNode = texture(this.panelTex);
    this.panelMat.colorNode = texNode.rgb;
    // Emissive glass cockpit screens stay crisp in dusk/night without triggering bloom threshold
    this.panelMat.emissiveNode = texNode.rgb.mul(0.85);

    if (this.hasHud) {
      this.hudCanvas = document.createElement('canvas');
      this.hudCanvas.width = 512;
      this.hudCanvas.height = 512;
      this.hudCtx = this.hudCanvas.getContext('2d')!;
      this.hudTex = new THREE.CanvasTexture(this.hudCanvas);
      this.hudTex.colorSpace = THREE.SRGBColorSpace;
      this.hudMat = new THREE.MeshBasicMaterial({
        map: this.hudTex,
        transparent: true,
        opacity: 0.92,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
    }
  }

  public update(
    elapsedSec: number,
    state: FlightState,
    ap?: AutopilotState,
    nav?: NavRadioReading,
    weather?: WeatherParams,
    force = false
  ): void {
    // 30 Hz throttle
    if (!force && elapsedSec - this.lastUpdateSec < 1 / 30) return;
    this.lastUpdateSec = elapsedSec;

    this.drawPanelDisplays(state, ap, nav, weather);
    this.panelTex.needsUpdate = true;

    if (this.hasHud && this.hudCtx && this.hudTex) {
      this.drawCollimatedHud(state, ap, nav);
      this.hudTex.needsUpdate = true;
    }
  }

  private drawPanelDisplays(
    state: FlightState,
    ap?: AutopilotState,
    nav?: NavRadioReading,
    weather?: WeatherParams
  ): void {
    const ctx = this.panelCtx;
    const W = 1024;
    const H = 320;
    ctx.fillStyle = '#070b12';
    ctx.fillRect(0, 0, W, H);

    const isLight = this.profile.category === 'light';
    if (isLight) {
      this.drawPfd(18, 18, 320, 284, state, ap, nav);
      this.drawNd(356, 18, 320, 284, state, ap, nav, weather);
      this.drawEcam(694, 18, 312, 284, state);
    } else {
      this.drawPfd(14, 18, 240, 284, state, ap, nav);
      this.drawNd(268, 18, 240, 284, state, ap, nav, weather);
      this.drawEcam(522, 18, 248, 284, state);
      this.drawSystemsPage(784, 18, 226, 284, state, ap);
    }
  }

  private drawPfd(
    x: number,
    y: number,
    w: number,
    h: number,
    state: FlightState,
    ap?: AutopilotState,
    nav?: NavRadioReading
  ): void {
    const ctx = this.panelCtx;
    ctx.save();
    ctx.fillStyle = '#090f1c';
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 3;
    ctx.fillRect(x, y, w, h);
    ctx.strokeRect(x, y, w, h);

    // Top FMA Bar
    ctx.fillStyle = '#111827';
    ctx.fillRect(x + 6, y + 6, w - 12, 24);
    ctx.font = 'bold 11px monospace';
    ctx.fillStyle = ap?.at ? '#4ade80' : '#94a3b8';
    ctx.fillText(ap?.at ? 'A/THR' : 'MAN', x + 12, y + 22);
    ctx.fillStyle = ap?.on ? '#4ade80' : '#fbbf24';
    ctx.fillText(
      ap?.on ? `${ap.vert.toUpperCase()} | ${ap.lat.toUpperCase()}` : 'MANUAL FLT',
      x + 66,
      y + 22
    );
    ctx.fillStyle = ap?.on ? '#38bdf8' : '#64748b';
    ctx.fillText(ap?.on ? 'AP1' : 'FD', x + w - 34, y + 22);

    // Attitude Horizon Ball (clipped)
    const hx = x + 46;
    const hy = y + 38;
    const hw = w - 96;
    const hh = h - 78;
    const cx = hx + hw * 0.5;
    const cy = hy + hh * 0.5;

    ctx.save();
    ctx.beginPath();
    ctx.rect(hx, hy, hw, hh);
    ctx.clip();

    ctx.translate(cx, cy);
    ctx.rotate((-state.rollDeg * Math.PI) / 180);
    const pitchPx = state.pitchDeg * 3.2;

    ctx.fillStyle = '#0284c7';
    ctx.fillRect(-hw, -hh * 1.5 + pitchPx, hw * 2, hh * 1.5);
    ctx.fillStyle = '#78350f';
    ctx.fillRect(-hw, pitchPx, hw * 2, hh * 1.5);

    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(-hw, pitchPx);
    ctx.lineTo(hw, pitchPx);
    ctx.stroke();

    // Pitch ladder ticks
    ctx.font = '9px monospace';
    ctx.fillStyle = '#f8fafc';
    ctx.strokeStyle = '#e2e8f0';
    ctx.lineWidth = 1.4;
    for (let deg = -30; deg <= 30; deg += 10) {
      if (deg === 0) continue;
      const py = pitchPx - deg * 3.2;
      ctx.beginPath();
      ctx.moveTo(-18, py);
      ctx.lineTo(18, py);
      ctx.stroke();
      ctx.fillText(String(Math.abs(deg)), 22, py + 3);
    }

    // Flight Director cross
    if (ap) {
      const fdX = Math.max(-hw * 0.4, Math.min(hw * 0.4, (ap.fdRollDeg - state.rollDeg) * 1.4));
      const fdY = Math.max(-hh * 0.4, Math.min(hh * 0.4, (state.pitchDeg - ap.fdPitchDeg) * 2.8));
      ctx.strokeStyle = '#4ade80';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(fdX - 24, fdY);
      ctx.lineTo(fdX + 24, fdY);
      ctx.moveTo(fdX, fdY - 24);
      ctx.lineTo(fdX, fdY + 24);
      ctx.stroke();
    }
    ctx.restore();

    // Fixed yellow aircraft boresight symbol
    ctx.strokeStyle = '#fbbf24';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(cx - 22, cy);
    ctx.lineTo(cx - 7, cy);
    ctx.lineTo(cx - 7, cy + 6);
    ctx.moveTo(cx + 22, cy);
    ctx.lineTo(cx + 7, cy);
    ctx.lineTo(cx + 7, cy + 6);
    ctx.stroke();
    ctx.fillStyle = '#fbbf24';
    ctx.fillRect(cx - 2, cy - 2, 4, 4);

    // ILS Localizer / Glideslope deviation scales
    if (nav?.station) {
      const locX = cx + Math.max(-1, Math.min(1, nav.cdiDots / 2.5)) * (hw * 0.36);
      ctx.fillStyle = '#e879f9';
      ctx.fillRect(locX - 4, hy + hh - 10, 8, 6);
      if (nav.isIls) {
        const gsY = cy - Math.max(-1, Math.min(1, nav.gsDots / 2.5)) * (hh * 0.36);
        ctx.fillRect(hx + hw - 10, gsY - 4, 6, 8);
      }
    }

    // Speed tape (left)
    const ias = Math.round(state.iasKnots);
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(x + 6, hy, 36, hh);
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 1;
    ctx.strokeRect(x + 6, hy, 36, hh);
    ctx.fillStyle = '#fbbf24';
    ctx.fillRect(x + 6, cy - 11, 36, 22);
    ctx.fillStyle = '#090f1c';
    ctx.font = 'bold 12px monospace';
    ctx.fillText(String(ias).padStart(3, ' '), x + 10, cy + 4);
    ctx.fillStyle = '#38bdf8';
    ctx.font = '10px monospace';
    ctx.fillText(`M${state.mach.toFixed(2)}`, x + 7, hy + hh + 16);

    // Altitude tape (right)
    const altFt = Math.round(state.pos.y * 3.28084);
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(x + w - 48, hy, 42, hh);
    ctx.strokeRect(x + w - 48, hy, 42, hh);
    ctx.fillStyle = '#22c55e';
    ctx.fillRect(x + w - 48, cy - 11, 42, 22);
    ctx.fillStyle = '#090f1c';
    ctx.font = 'bold 11px monospace';
    ctx.fillText(String(altFt).slice(0, 5), x + w - 46, cy + 4);

    // VSI readout
    const vs = Math.round(state.vsFpm);
    ctx.fillStyle = vs < -1200 ? '#f59e0b' : '#4ade80';
    ctx.font = '10px monospace';
    ctx.fillText(`${vs >= 0 ? '+' : ''}${vs}`, x + w - 47, hy + hh + 16);

    // Bottom heading strip
    ctx.fillStyle = '#111827';
    ctx.fillRect(hx, hy + hh + 6, hw, 22);
    ctx.fillStyle = '#f8fafc';
    ctx.font = 'bold 11px monospace';
    ctx.fillText(`HDG ${String(Math.round(state.headingDeg) % 360).padStart(3, '0')}°`, cx - 32, hy + hh + 21);

    if (state.stalled) {
      ctx.fillStyle = '#ef4444';
      ctx.font = 'bold 13px monospace';
      ctx.fillText('STALL', cx - 20, hy + 20);
    }
    ctx.restore();
  }

  private drawNd(
    x: number,
    y: number,
    w: number,
    h: number,
    state: FlightState,
    ap?: AutopilotState,
    nav?: NavRadioReading,
    weather?: WeatherParams
  ): void {
    const ctx = this.panelCtx;
    ctx.save();
    ctx.fillStyle = '#070b14';
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 3;
    ctx.fillRect(x, y, w, h);
    ctx.strokeRect(x, y, w, h);

    // Top-left Wind / GS telemetry
    ctx.font = '11px monospace';
    ctx.fillStyle = '#38bdf8';
    ctx.fillText(`TAS ${Math.round(state.tasKnots)}kt`, x + 12, y + 22);
    if (weather) {
      ctx.fillStyle = '#4ade80';
      ctx.fillText(
        `WND ${String(Math.round(weather.windDirDeg)).padStart(3, '0')}/${Math.round(weather.windSpeedKt)}`,
        x + w - 102,
        y + 22
      );
    }

    const cx = x + w * 0.5;
    const cy = y + h * 0.64;
    const radius = Math.min(w, h) * 0.36;

    // Range rings
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 1.2;
    for (const r of [radius * 0.45, radius * 0.85, radius * 1.15]) {
      ctx.beginPath();
      ctx.arc(cx, cy, r, Math.PI * 1.08, Math.PI * 1.92);
      ctx.stroke();
    }

    // Compass rose ticks rotated by heading
    const hdgRad = (state.headingDeg * Math.PI) / 180;
    ctx.font = '10px monospace';
    for (let deg = 0; deg < 360; deg += 30) {
      const rel = ((deg - state.headingDeg + 540) % 360) - 180;
      if (Math.abs(rel) > 68) continue;
      const a = (rel * Math.PI) / 180 - Math.PI * 0.5;
      const rx = cx + Math.cos(a) * radius * 1.15;
      const ry = cy + Math.sin(a) * radius * 1.15;
      ctx.fillStyle = '#cbd5e1';
      ctx.fillText(String(deg / 10).padStart(2, '0'), rx - 6, ry - 4);
    }

    // Selected heading bug line
    if (ap) {
      const relBug = ((ap.hdgBugDeg - state.headingDeg + 540) % 360) - 180;
      const ba = (relBug * Math.PI) / 180 - Math.PI * 0.5;
      ctx.strokeStyle = '#38bdf8';
      ctx.setLineDash([4, 4]);
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx + Math.cos(ba) * radius * 1.15, cy + Math.sin(ba) * radius * 1.15);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // NAV station bearing pointer
    if (nav?.station) {
      const relNav = ((nav.bearingDeg - state.headingDeg + 540) % 360) - 180;
      const na = (relNav * Math.PI) / 180 - Math.PI * 0.5;
      ctx.strokeStyle = '#e879f9';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx + Math.cos(na) * radius * 0.95, cy + Math.sin(na) * radius * 0.95);
      ctx.stroke();

      ctx.fillStyle = '#e879f9';
      ctx.font = '10px monospace';
      ctx.fillText(`${nav.station.ident} ${nav.distNm.toFixed(1)}NM`, x + 12, y + h - 14);
    } else if (ap?.gpsTargetIcao) {
      const relGps = ((ap.gpsTrackDeg - state.headingDeg + 540) % 360) - 180;
      const ga = (relGps * Math.PI) / 180 - Math.PI * 0.5;
      ctx.strokeStyle = '#22c55e';
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx + Math.cos(ga) * radius * 1.0, cy + Math.sin(ga) * radius * 1.0);
      ctx.stroke();
      ctx.fillStyle = '#22c55e';
      ctx.fillText(`DCT ${ap.gpsTargetIcao}`, x + 12, y + h - 14);
    }

    // Aircraft triangle
    ctx.strokeStyle = '#fbbf24';
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.moveTo(cx, cy - 12);
    ctx.lineTo(cx, cy + 10);
    ctx.moveTo(cx - 12, cy);
    ctx.lineTo(cx + 12, cy);
    ctx.stroke();
    void hdgRad;
    ctx.restore();
  }

  private drawEcam(x: number, y: number, w: number, h: number, state: FlightState): void {
    const ctx = this.panelCtx;
    ctx.save();
    ctx.fillStyle = '#070b14';
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 3;
    ctx.fillRect(x, y, w, h);
    ctx.strokeRect(x, y, w, h);

    ctx.fillStyle = '#38bdf8';
    ctx.font = 'bold 11px monospace';
    ctx.fillText('E/WD · N1 % / THRUST', x + 12, y + 22);

    const engCount = Math.min(4, Math.max(1, this.profile.engineCount));
    const n1Pct = Math.min(108, Math.round(state.rpm * 100 + state.afterburner * 8));
    const spacing = w / (engCount + 1);
    const gaugeR = engCount >= 3 ? 20 : 25;

    for (let i = 0; i < engCount; i++) {
      const gx = x + spacing * (i + 1);
      const gy = y + 80;
      ctx.strokeStyle = '#475569';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(gx, gy, gaugeR, Math.PI * 0.75, Math.PI * 2.15);
      ctx.stroke();

      const frac = Math.min(1, n1Pct / 108);
      const needleAng = Math.PI * 0.75 + frac * Math.PI * 1.4;
      ctx.strokeStyle = state.afterburner > 0.3 ? '#fb923c' : '#4ade80';
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.moveTo(gx, gy);
      ctx.lineTo(gx + Math.cos(needleAng) * (gaugeR - 2), gy + Math.sin(needleAng) * (gaugeR - 2));
      ctx.stroke();

      ctx.fillStyle = '#f8fafc';
      ctx.font = 'bold 12px monospace';
      ctx.fillText(`${n1Pct}`, gx - 12, gy + gaugeR + 12);
    }

    // Fuel + Status grid
    const maxFuel = this.profile.specs.fuelKg ?? 5000;
    const fuelPct = Math.round((state.fuelRemainingKg / Math.max(1, maxFuel)) * 100);
    ctx.fillStyle = '#cbd5e1';
    ctx.font = '11px monospace';
    ctx.fillText(`FUEL: ${Math.round(state.fuelRemainingKg)} kg (${fuelPct}%)`, x + 14, y + 158);
    ctx.fillText(`AOA: ${state.aoaDeg.toFixed(1)}°   G: ${state.gForce.toFixed(1)}`, x + 14, y + 180);

    // Flaps bar
    const flapStr = `FLAPS ${state.flapsIndex}/3`;
    ctx.fillStyle = state.flapsIndex > 0 ? '#38bdf8' : '#4ade80';
    ctx.fillText(flapStr, x + 14, y + 212);

    // Gear lights
    ctx.fillStyle = state.gearDown ? '#22c55e' : '#64748b';
    ctx.fillRect(x + 14, y + 228, 72, 22);
    ctx.fillStyle = '#070b14';
    ctx.font = 'bold 11px monospace';
    ctx.fillText(state.gearDown ? 'GEAR DN' : 'GEAR UP', x + 22, y + 243);

    // Brakes / Reverser / Speedbrake tags
    ctx.fillStyle = state.airbrake > 0.2 ? '#fbbf24' : '#475569';
    ctx.fillText('SPD BRK', x + 100, y + 243);
    if (state.parkingBrake) {
      ctx.fillStyle = '#ef4444';
      ctx.fillText('PARK BRK', x + 166, y + 243);
    } else if (state.reverser > 0.2) {
      ctx.fillStyle = '#fbbf24';
      ctx.fillText('REV', x + 166, y + 243);
    }

    ctx.restore();
  }

  private drawSystemsPage(
    x: number,
    y: number,
    w: number,
    h: number,
    state: FlightState,
    ap?: AutopilotState
  ): void {
    const ctx = this.panelCtx;
    ctx.save();
    ctx.fillStyle = '#070b14';
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 3;
    ctx.fillRect(x, y, w, h);
    ctx.strokeRect(x, y, w, h);

    ctx.fillStyle = '#38bdf8';
    ctx.font = 'bold 11px monospace';
    ctx.fillText('FLT CTL / OLEO', x + 12, y + 22);

    ctx.fillStyle = '#cbd5e1';
    ctx.font = '11px monospace';
    ctx.fillText(`ROLL:  ${state.rollDeg.toFixed(1)}°`, x + 14, y + 54);
    ctx.fillText(`PITCH: ${state.pitchDeg.toFixed(1)}°`, x + 14, y + 74);
    ctx.fillText(`SLIP:  ${state.sideslipDeg.toFixed(1)}°`, x + 14, y + 94);
    ctx.fillText(`AGL:   ${Math.round(state.aglM * 3.28084)} ft`, x + 14, y + 114);

    // 3-Point Oleo Strut Bars
    const drawOleo = (label: string, comp: number, ox: number, oy: number) => {
      ctx.fillStyle = '#94a3b8';
      ctx.fillText(label, ox, oy);
      ctx.strokeStyle = '#475569';
      ctx.strokeRect(ox, oy + 6, 48, 12);
      ctx.fillStyle = comp > 0.05 ? '#22c55e' : '#334155';
      ctx.fillRect(ox + 2, oy + 8, Math.round(comp * 44), 8);
    };
    drawOleo('NOSE', state.gearCompressNose, x + 88, y + 140);
    drawOleo('LEFT', state.gearCompressL, x + 18, y + 184);
    drawOleo('RIGHT', state.gearCompressR, x + 144, y + 184);

    if (ap) {
      ctx.fillStyle = ap.on ? '#4ade80' : '#94a3b8';
      ctx.fillText(`AP TGT: ${ap.altTargetFt}ft`, x + 14, y + 244);
      ctx.fillText(`SPD TGT: ${ap.spdTargetKt}kt`, x + 14, y + 264);
    }
    ctx.restore();
  }

  private drawCollimatedHud(
    state: FlightState,
    ap?: AutopilotState,
    nav?: NavRadioReading
  ): void {
    const ctx = this.hudCtx!;
    const W = 512;
    const H = 512;
    ctx.clearRect(0, 0, W, H);

    const cx = W * 0.5;
    const cy = H * 0.5;
    const pxPerDeg = 9.0;

    ctx.strokeStyle = '#34d399';
    ctx.fillStyle = '#34d399';
    ctx.lineWidth = 2.2;
    ctx.font = 'bold 17px monospace';

    // Heading Tape (Top)
    const hdg = Math.round(state.headingDeg) % 360;
    ctx.strokeRect(cx - 34, 24, 68, 28);
    ctx.fillText(String(hdg).padStart(3, '0'), cx - 16, 44);
    ctx.beginPath();
    ctx.moveTo(cx - 120, 62);
    ctx.lineTo(cx + 120, 62);
    ctx.stroke();

    // Airspeed Box (Left) & Altitude Box (Right)
    ctx.strokeRect(24, cy - 18, 86, 36);
    ctx.fillText(`${Math.round(state.iasKnots)}`, 40, cy + 6);
    ctx.strokeRect(W - 118, cy - 18, 94, 36);
    ctx.fillText(`${Math.round(state.pos.y * 3.28084)}`, W - 108, cy + 6);

    // Pitch Ladder + Flight Path Vector (FPV)
    ctx.save();
    ctx.beginPath();
    ctx.rect(115, 72, W - 230, H - 144);
    ctx.clip();

    ctx.translate(cx, cy);
    ctx.rotate((-state.rollDeg * Math.PI) / 180);
    const horizonY = state.pitchDeg * pxPerDeg;

    // Horizon line
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(-135, horizonY);
    ctx.lineTo(-28, horizonY);
    ctx.moveTo(28, horizonY);
    ctx.lineTo(135, horizonY);
    ctx.stroke();

    // Pitch rungs every 10°
    ctx.font = 'bold 13px monospace';
    for (let deg = -30; deg <= 40; deg += 10) {
      if (deg === 0) continue;
      const py = horizonY - deg * pxPerDeg;
      ctx.beginPath();
      if (deg < 0) ctx.setLineDash([7, 5]);
      ctx.moveTo(-58, py);
      ctx.lineTo(-22, py);
      ctx.lineTo(-22, py + (deg > 0 ? 7 : -7));
      ctx.moveTo(58, py);
      ctx.lineTo(22, py);
      ctx.lineTo(22, py + (deg > 0 ? 7 : -7));
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillText(String(deg), 64, py + 4);
    }

    // Flight Path Vector (FPV / Velocity Vector) derived from AoA & sideslip
    const fpvX = Math.max(-110, Math.min(110, state.sideslipDeg * pxPerDeg));
    const fpvY = Math.max(-110, Math.min(110, state.aoaDeg * pxPerDeg));
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.arc(fpvX, fpvY, 10, 0, Math.PI * 2);
    ctx.moveTo(fpvX - 24, fpvY);
    ctx.lineTo(fpvX - 10, fpvY);
    ctx.moveTo(fpvX + 10, fpvY);
    ctx.lineTo(fpvX + 24, fpvY);
    ctx.moveTo(fpvX, fpvY - 10);
    ctx.lineTo(fpvX, fpvY - 20);
    ctx.stroke();

    ctx.restore();

    // Fixed boresight waterline
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(cx - 12, cy);
    ctx.lineTo(cx - 4, cy);
    ctx.lineTo(cx, cy + 5);
    ctx.lineTo(cx + 4, cy);
    ctx.lineTo(cx + 12, cy);
    ctx.stroke();

    // Bottom Left Mach / AoA / G
    ctx.font = 'bold 14px monospace';
    ctx.fillText(`M ${state.mach.toFixed(2)}`, 26, H - 64);
    ctx.fillText(`α ${state.aoaDeg.toFixed(1)}°`, 26, H - 44);
    ctx.fillText(`G ${state.gForce.toFixed(1)}`, 26, H - 24);

    // Bottom Right AP / Nav
    if (nav?.station) {
      ctx.fillText(`${nav.station.ident} ${nav.distNm.toFixed(1)}NM`, W - 138, H - 44);
    }
    if (ap?.on) {
      ctx.fillText(`AP ${ap.lat.toUpperCase()}`, W - 138, H - 24);
    }
  }

  public dispose(): void {
    this.panelTex.dispose();
    this.panelMat.dispose();
    this.hudTex?.dispose();
    this.hudMat?.dispose();
  }
}
