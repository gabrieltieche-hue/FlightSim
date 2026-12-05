/**
 * Fableflight Minimal Cinema-Grade Flight HUD
 * - >94% unobstructed 3D viewport with crisp carbon-glass corner readouts
 * - Top-Left: Compact airport/aircraft strip + expandable Autopilot MCP popover
 * - Top-Right: Minimal utility rail (SimRate, Radio [Tab], VFR [J], Mute, Pause)
 * - Bottom-Left: Sleek Primary Flight Card (IAS/Mach · 74px Attitude Ball + FPV · ALT/RA/VSI + hairline status)
 * - Bottom-Right: Compact Horizontal Heading Tape + Closest Airport / NAV Guidance
 */

import React, { useState } from 'react';
import {
  Volume2,
  VolumeX,
  Pause,
  Map as MapIcon,
  Radio,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  X,
} from 'lucide-react';
import { TelemetrySnapshot } from '../engine/FlightEngine';
import { getAircraftProfile } from '../core/aircraftProfiles';
import { LocaleLang } from '../fableflight/locales';

interface FlightHUDProps {
  telemetry: TelemetrySnapshot;
  muted: boolean;
  utcHours: number;
  lang: LocaleLang;
  onToggleMute: () => void;
  onPause: () => void;
  onOpenDrawer: (tab: 'flight' | 'map') => void;
  onToggleAp: () => void;
  onToggleAt: () => void;
  onSetApLat: (m: 'hdg' | 'nav' | 'apr' | 'gps') => void;
  onAdjustApHdg: (d: number) => void;
  onAdjustApAlt: (d: number) => void;
  onAdjustApSpd: (d: number) => void;
  onCycleSimRate: () => void;
}

function formatUtcClock(hours: number): string {
  const wrapped = ((hours % 24) + 24) % 24;
  const h = Math.floor(wrapped);
  const m = Math.floor((wrapped - h) * 60);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}Z`;
}

function shortestAngleDiff(a: number, b: number): number {
  return ((a - b + 540) % 360) - 180;
}

const PITCH_BARS = [-20, -10, 10, 20];
const HEADING_TICKS = Array.from({ length: 72 }, (_, idx) => idx * 5);

export const FlightHUD: React.FC<FlightHUDProps> = ({
  telemetry,
  muted,
  utcHours,
  lang,
  onToggleMute,
  onPause,
  onOpenDrawer,
  onToggleAp,
  onToggleAt,
  onSetApLat,
  onAdjustApHdg,
  onAdjustApAlt,
  onAdjustApSpd,
  onCycleSimRate,
}) => {
  const [apMenuOpen, setApMenuOpen] = useState(false);

  const profile =
    telemetry.aircraftId !== 'custom' ? getAircraftProfile(telemetry.aircraftId) : null;
  const flapsDeg = profile?.flapNotchesDeg[telemetry.flapsIndex] ?? telemetry.flapsIndex * 10;

  const { ap, nav } = telemetry;

  // Compact Attitude Ball geometry (radius 35 around center 37,37; 1.45 px/deg)
  const pitchOffsetPx = Math.max(-28, Math.min(28, telemetry.pitchDeg * 1.45));
  const rollDeg = telemetry.rollDeg;
  const fpvDy = Math.max(-20, Math.min(20, telemetry.aoaDeg * 1.45));
  const fpvDx = Math.max(-10, Math.min(10, telemetry.rollDeg * 0.16));
  const fdPitchOffset = Math.max(-18, Math.min(18, (ap.fdPitchDeg - telemetry.pitchDeg) * 1.45));
  const fdRollOffset = Math.max(-18, Math.min(18, (ap.fdRollDeg - telemetry.rollDeg) * 0.5));

  const hdgDiffToBug = shortestAngleDiff(ap.hdgBugDeg, telemetry.headingDeg);
  const bugX = 72 + Math.max(-68, Math.min(68, hdgDiffToBug * 2.1));

  return (
    <div className="fixed inset-0 z-10 pointer-events-none flex flex-col justify-between p-3 md:p-4">
      {/* Top Minimal Strip */}
      <div className="w-full flex items-start justify-between gap-2">
        {/* Top-Left: Location · Aircraft · Expandable Autopilot */}
        <div className="relative pointer-events-auto flex flex-col items-start gap-1.5">
          <div
            className="h-8 px-2.5 rounded-lg border border-white/10 flex items-center gap-2 text-[11px] font-mono-tabular shadow-lg"
            style={{ backgroundColor: 'rgba(6, 10, 18, 0.72)' }}
          >
            <span className="font-display font-bold text-amber-400 text-[12px] tracking-wider">
              {telemetry.nearestAirportIcao}
            </span>
            <span className="text-slate-500 hidden sm:inline">·</span>
            <span className="text-slate-200 font-medium hidden sm:inline truncate max-w-[140px]">
              {telemetry.aircraftName}
            </span>
            <span className="text-slate-600 hidden lg:inline">·</span>
            <span className="text-slate-400 hidden lg:inline">{formatUtcClock(utcHours)}</span>

            <span className="h-3.5 w-px bg-white/12" aria-hidden="true" />

            <button
              type="button"
              tabIndex={-1}
              onClick={(e) => {
                e.currentTarget.blur();
                onToggleAp();
              }}
              className={`px-2 py-0.5 rounded text-[10px] font-bold tracking-wider cursor-pointer transition-colors ${
                ap.on
                  ? 'bg-emerald-400 text-slate-950'
                  : 'bg-white/8 text-slate-300 hover:bg-white/15 hover:text-white'
              }`}
            >
              {lang === 'fr' ? 'PA' : 'AP'}
            </button>

            {ap.on && (
              <span className="text-[10px] text-emerald-300 hidden md:inline">
                {String(ap.hdgBugDeg).padStart(3, '0')}° · {ap.altTargetFt}ft
              </span>
            )}

            <button
              type="button"
              tabIndex={-1}
              aria-label={lang === 'fr' ? 'Réglages pilote automatique' : 'Autopilot settings'}
              onClick={(e) => {
                e.currentTarget.blur();
                setApMenuOpen((prev) => !prev);
              }}
              className={`p-1 rounded cursor-pointer transition-colors ${
                apMenuOpen
                  ? 'bg-amber-400 text-slate-950'
                  : 'text-slate-400 hover:text-white hover:bg-white/10'
              }`}
            >
              <ChevronDown
                className={`w-3.5 h-3.5 transition-transform ${apMenuOpen ? 'rotate-180' : ''}`}
              />
            </button>
          </div>

          {/* Expandable Autopilot MCP Popover */}
          {apMenuOpen && (
            <div
              className="w-[300px] rounded-xl border border-white/14 p-3 shadow-2xl text-[11px] font-mono-tabular space-y-2.5"
              style={{ backgroundColor: 'rgba(6, 10, 18, 0.92)' }}
            >
              <div className="flex items-center justify-between border-b border-white/10 pb-1.5">
                <span className="font-display font-semibold text-amber-400 uppercase tracking-wider text-[10px]">
                  {lang === 'fr' ? 'Pilote Automatique (MCP)' : 'Autopilot MCP'}
                </span>
                <button
                  type="button"
                  tabIndex={-1}
                  aria-label="Fermer PA"
                  onClick={() => setApMenuOpen(false)}
                  className="text-slate-400 hover:text-white cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>

              <div className="flex items-center justify-between gap-1.5">
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    tabIndex={-1}
                    onClick={(e) => {
                      e.currentTarget.blur();
                      onToggleAp();
                    }}
                    className={`px-2 py-1 rounded text-[10px] font-bold cursor-pointer ${
                      ap.on
                        ? 'bg-emerald-400 text-slate-950'
                        : 'bg-slate-800 text-slate-300 hover:text-white'
                    }`}
                  >
                    {lang === 'fr' ? 'PA' : 'AP'}
                  </button>
                  <button
                    type="button"
                    tabIndex={-1}
                    onClick={(e) => {
                      e.currentTarget.blur();
                      onToggleAt();
                    }}
                    className={`px-2 py-1 rounded text-[10px] font-bold cursor-pointer ${
                      ap.at
                        ? 'bg-sky-400 text-slate-950'
                        : 'bg-slate-800 text-slate-300 hover:text-white'
                    }`}
                  >
                    A/T
                  </button>
                </div>

                <div className="flex items-center bg-black/40 rounded p-0.5 border border-white/10">
                  {(['hdg', 'nav', 'apr', 'gps'] as const).map((mode) => (
                    <button
                      key={mode}
                      type="button"
                      tabIndex={-1}
                      onClick={(e) => {
                        e.currentTarget.blur();
                        onSetApLat(mode);
                      }}
                      className={`px-1.5 py-0.5 rounded text-[9.5px] uppercase cursor-pointer ${
                        ap.lat === mode
                          ? 'bg-fuchsia-400 text-slate-950 font-bold'
                          : 'text-slate-400 hover:text-slate-100'
                      }`}
                    >
                      {mode}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-3 gap-1.5">
                <div className="flex items-center justify-between rounded bg-black/45 border border-white/10 h-7 px-1">
                  <button
                    type="button"
                    tabIndex={-1}
                    aria-label="Cap PA -5"
                    onClick={(e) => {
                      e.currentTarget.blur();
                      onAdjustApHdg(-5);
                    }}
                    className="p-0.5 text-slate-400 hover:text-white cursor-pointer"
                  >
                    <ChevronLeft className="w-3 h-3" />
                  </button>
                  <div className="text-center leading-tight">
                    <div className="text-[8px] text-slate-500">HDG</div>
                    <div className="text-fuchsia-300 font-semibold">
                      {String(ap.hdgBugDeg).padStart(3, '0')}°
                    </div>
                  </div>
                  <button
                    type="button"
                    tabIndex={-1}
                    aria-label="Cap PA +5"
                    onClick={(e) => {
                      e.currentTarget.blur();
                      onAdjustApHdg(5);
                    }}
                    className="p-0.5 text-slate-400 hover:text-white cursor-pointer"
                  >
                    <ChevronRight className="w-3 h-3" />
                  </button>
                </div>

                <div className="flex items-center justify-between rounded bg-black/45 border border-white/10 h-7 px-1">
                  <button
                    type="button"
                    tabIndex={-1}
                    aria-label="Altitude PA -500"
                    onClick={(e) => {
                      e.currentTarget.blur();
                      onAdjustApAlt(-500);
                    }}
                    className="p-0.5 text-slate-400 hover:text-white cursor-pointer"
                  >
                    <ChevronLeft className="w-3 h-3" />
                  </button>
                  <div className="text-center leading-tight">
                    <div className="text-[8px] text-slate-500">ALT</div>
                    <div className="text-sky-300 font-semibold">{ap.altTargetFt}</div>
                  </div>
                  <button
                    type="button"
                    tabIndex={-1}
                    aria-label="Altitude PA +500"
                    onClick={(e) => {
                      e.currentTarget.blur();
                      onAdjustApAlt(500);
                    }}
                    className="p-0.5 text-slate-400 hover:text-white cursor-pointer"
                  >
                    <ChevronRight className="w-3 h-3" />
                  </button>
                </div>

                <div className="flex items-center justify-between rounded bg-black/45 border border-white/10 h-7 px-1">
                  <button
                    type="button"
                    tabIndex={-1}
                    aria-label="Vitesse PA -10"
                    onClick={(e) => {
                      e.currentTarget.blur();
                      onAdjustApSpd(-10);
                    }}
                    className="p-0.5 text-slate-400 hover:text-white cursor-pointer"
                  >
                    <ChevronLeft className="w-3 h-3" />
                  </button>
                  <div className="text-center leading-tight">
                    <div className="text-[8px] text-slate-500">SPD</div>
                    <div className="text-emerald-300 font-semibold">{ap.spdTargetKt}</div>
                  </div>
                  <button
                    type="button"
                    tabIndex={-1}
                    aria-label="Vitesse PA +10"
                    onClick={(e) => {
                      e.currentTarget.blur();
                      onAdjustApSpd(10);
                    }}
                    className="p-0.5 text-slate-400 hover:text-white cursor-pointer"
                  >
                    <ChevronRight className="w-3 h-3" />
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Top-Right: Whisper-Thin Utility Rail */}
        <div
          className="pointer-events-auto h-8 px-1 rounded-lg border border-white/10 flex items-center gap-0.5 text-[11px] font-medium shadow-lg shrink-0"
          style={{ backgroundColor: 'rgba(6, 10, 18, 0.72)' }}
        >
          <button
            type="button"
            tabIndex={-1}
            onClick={(e) => {
              e.currentTarget.blur();
              onCycleSimRate();
            }}
            className={`px-2 h-6 rounded font-mono-tabular font-semibold cursor-pointer transition-colors whitespace-nowrap ${
              telemetry.simRate > 1
                ? 'bg-amber-400/20 text-amber-300'
                : 'text-slate-300 hover:bg-white/10 hover:text-white'
            }`}
          >
            {telemetry.simRate}x
          </button>

          <span className="h-3.5 w-px bg-white/10 mx-0.5" aria-hidden="true" />

          <button
            type="button"
            tabIndex={-1}
            aria-label="Menu vol et radio [Tab]"
            onClick={(e) => {
              e.currentTarget.blur();
              onOpenDrawer('flight');
            }}
            className="px-2 h-6 rounded flex items-center gap-1.5 text-slate-200 hover:bg-white/10 hover:text-white transition-colors cursor-pointer whitespace-nowrap"
          >
            <Radio className="w-3.5 h-3.5 text-amber-400" />
            <span className="hidden sm:inline">
              {lang === 'fr' ? 'Radio' : 'Flight'}
            </span>
          </button>

          <button
            type="button"
            tabIndex={-1}
            aria-label="Carte VFR [J]"
            onClick={(e) => {
              e.currentTarget.blur();
              onOpenDrawer('map');
            }}
            className="px-2 h-6 rounded flex items-center gap-1.5 text-slate-200 hover:bg-white/10 hover:text-white transition-colors cursor-pointer whitespace-nowrap"
          >
            <MapIcon className="w-3.5 h-3.5 text-sky-400" />
            <span className="hidden sm:inline">VFR</span>
          </button>

          <span className="h-3.5 w-px bg-white/10 mx-0.5" aria-hidden="true" />

          <button
            type="button"
            tabIndex={-1}
            aria-label={muted ? 'Activer le son' : 'Couper le son'}
            onClick={(e) => {
              e.currentTarget.blur();
              onToggleMute();
            }}
            className="w-6 h-6 rounded flex items-center justify-center text-slate-300 hover:bg-white/10 hover:text-white transition-colors cursor-pointer"
          >
            {muted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
          </button>

          <button
            type="button"
            tabIndex={-1}
            aria-label="Mettre en pause"
            onClick={(e) => {
              e.currentTarget.blur();
              onPause();
            }}
            className="w-6 h-6 rounded flex items-center justify-center text-slate-300 hover:bg-white/10 hover:text-white transition-colors cursor-pointer"
          >
            <Pause className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Center Minimal Alert & ATC Subtitle Strip */}
      <div className="flex flex-col items-center gap-1.5">
        {telemetry.replayActive && (
          <div
            className="px-3.5 py-1 rounded border border-sky-400/70 text-sky-200 font-display font-bold text-[11px] tracking-widest uppercase"
            style={{ backgroundColor: 'rgba(6, 10, 18, 0.85)' }}
          >
            REPLAY · {Math.round(telemetry.replayProgress * 100)}%
          </div>
        )}
        {telemetry.atcSubtitle && (
          <div
            className="max-w-lg px-3.5 py-1.5 rounded-lg border border-sky-400/35 text-xs text-slate-100 text-center shadow-lg"
            style={{ backgroundColor: 'rgba(6, 10, 18, 0.86)' }}
          >
            <span className="font-mono-tabular font-bold text-sky-300 mr-2">
              [{telemetry.atcSubtitle.sender}]
            </span>
            <span>{telemetry.atcSubtitle.text}</span>
          </div>
        )}
        {telemetry.stalled && (
          <div className="px-4 py-1.5 rounded bg-red-600/95 border border-red-300 text-white font-display font-bold text-xs tracking-widest uppercase">
            STALL · {lang === 'fr' ? 'DÉCROCHAGE' : 'STALL WARNING'}
          </div>
        )}
        {!telemetry.stalled &&
          !telemetry.onGround &&
          !telemetry.gearDown &&
          telemetry.aglFt < 800 &&
          telemetry.vsFpm < -120 && (
            <div
              className="px-3.5 py-1 rounded border border-amber-400/70 text-amber-300 font-display font-semibold text-[11px] tracking-widest uppercase"
              style={{ backgroundColor: 'rgba(6, 10, 18, 0.85)' }}
            >
              {lang === 'fr' ? 'TRAIN RENTRÉ · [G]' : 'GEAR UP · [G]'}
            </div>
          )}
        {!telemetry.stalled &&
          telemetry.onGround &&
          telemetry.iasKnots < 10 &&
          telemetry.throttlePct < 10 && (
            <div
              className="px-3.5 py-1 rounded border border-white/15 text-slate-200 font-display font-medium text-[11px] tracking-wider"
              style={{ backgroundColor: 'rgba(6, 10, 18, 0.8)' }}
            >
              {telemetry.parkingBrake
                ? lang === 'fr'
                  ? 'FREIN DE PARC [B] · [MAJ] GAZ'
                  : 'PARKING BRAKE [B] · [SHIFT] THROTTLE'
                : lang === 'fr'
                  ? 'SUR PISTE · MAINTENEZ [MAJ] POUR DÉCOLLER'
                  : 'ON RUNWAY · HOLD [SHIFT] FOR TAKEOFF'}
            </div>
          )}
      </div>

      {/* Bottom Whisper-Thin Corner Instruments */}
      <div className="flex items-end justify-between gap-4">
        {/* Bottom-Left: Sleek Primary Flight Card (~228px) */}
        <div
          className="rounded-xl border border-white/10 px-3 py-2 shadow-xl font-mono-tabular"
          style={{ backgroundColor: 'rgba(6, 10, 18, 0.72)' }}
        >
          <div className="flex items-center gap-3">
            {/* Airspeed Readout */}
            <div className="w-[54px] text-left">
              <div className="text-[9px] uppercase tracking-wider text-slate-400">IAS</div>
              <div className="text-[20px] font-bold leading-none text-slate-50">
                {telemetry.iasKnots}
              </div>
              <div className="text-[9.5px] text-sky-300 mt-0.5">
                M {telemetry.mach.toFixed(2)}
              </div>
            </div>

            {/* Compact 72x72 Attitude Ball + FPV */}
            <svg
              width="72"
              height="72"
              viewBox="0 0 74 74"
              className="block shrink-0"
              aria-label="Attitude Indicator"
            >
              <defs>
                <clipPath id="mini-adi-clip">
                  <circle cx="37" cy="37" r="34" />
                </clipPath>
                <linearGradient id="mini-sky-grad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#075985" />
                  <stop offset="100%" stopColor="#0ea5e9" />
                </linearGradient>
                <linearGradient id="mini-gnd-grad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#924a18" />
                  <stop offset="100%" stopColor="#3d1905" />
                </linearGradient>
              </defs>

              <g clipPath="url(#mini-adi-clip)">
                <g transform={`translate(37, 37) rotate(${-rollDeg}) translate(0, ${pitchOffsetPx})`}>
                  <rect x="-80" y="-120" width="160" height="120" fill="url(#mini-sky-grad)" />
                  <rect x="-80" y="0" width="160" height="120" fill="url(#mini-gnd-grad)" />
                  <line x1="-80" y1="0" x2="80" y2="0" stroke="#f8fafc" strokeWidth="1.2" />
                  {PITCH_BARS.map((deg) => {
                    const py = -deg * 1.45;
                    return (
                      <line
                        key={deg}
                        x1="-10"
                        y1={py}
                        x2="10"
                        y2={py}
                        stroke="#f8fafc"
                        strokeWidth="0.9"
                        strokeDasharray={deg < 0 ? '2.5 1.8' : undefined}
                        opacity="0.85"
                      />
                    );
                  })}
                </g>

                {/* Flight Path Vector (FPV) */}
                <g transform={`translate(${37 + fpvDx}, ${37 + fpvDy})`} opacity="0.95">
                  <circle cx="0" cy="0" r="2.8" fill="none" stroke="#34d399" strokeWidth="1.3" />
                  <line x1="-8" y1="0" x2="-2.8" y2="0" stroke="#34d399" strokeWidth="1.3" />
                  <line x1="2.8" y1="0" x2="8" y2="0" stroke="#34d399" strokeWidth="1.3" />
                  <line x1="0" y1="-2.8" x2="0" y2="-6" stroke="#34d399" strokeWidth="1.3" />
                </g>

                {/* Flight Director Crossbars when PA active */}
                {ap.on && (
                  <g opacity="0.9">
                    <line
                      x1="23"
                      y1={37 - fdPitchOffset}
                      x2="51"
                      y2={37 - fdPitchOffset}
                      stroke="#e879f9"
                      strokeWidth="1.5"
                    />
                    <line
                      x1={37 + fdRollOffset}
                      y1="23"
                      x2={37 + fdRollOffset}
                      y2="51"
                      stroke="#e879f9"
                      strokeWidth="1.5"
                    />
                  </g>
                )}

                {/* Aircraft Center Reference */}
                <path
                  d="M 21 37 H 31 V 40 M 53 37 H 43 V 40"
                  stroke="#fbbf24"
                  strokeWidth="1.8"
                  fill="none"
                />
                <circle cx="37" cy="37" r="1.4" fill="#fbbf24" />
              </g>

              <circle
                cx="37"
                cy="37"
                r="34"
                fill="none"
                stroke="rgba(255,255,255,0.22)"
                strokeWidth="1"
              />
              <polygon points="37,4.5 34.5,8.5 39.5,8.5" fill="#fbbf24" />
            </svg>

            {/* Altitude & VSI Readout */}
            <div className="w-[62px] text-right">
              <div className="text-[9px] uppercase tracking-wider text-slate-400">ALT</div>
              <div className="text-[20px] font-bold leading-none text-slate-50">
                {telemetry.altFt}
              </div>
              <div
                className={`text-[9.5px] mt-0.5 font-semibold ${
                  telemetry.aglFt < 500
                    ? 'text-amber-400'
                    : telemetry.vsFpm >= -50
                      ? 'text-emerald-400'
                      : 'text-amber-300'
                }`}
              >
                {telemetry.aglFt < 500
                  ? `RA ${telemetry.aglFt}`
                  : `${telemetry.vsFpm >= 0 ? '+' : ''}${telemetry.vsFpm}`}
              </div>
            </div>
          </div>

          {/* Single Quiet Hairline Status Line */}
          <div className="mt-1.5 pt-1 border-t border-white/10 flex items-center justify-between gap-2 text-[9.5px] text-slate-300">
            <div className="flex items-center gap-2">
              <span>
                {lang === 'fr' ? 'GAZ' : 'THR'}{' '}
                <strong className="text-slate-100">{telemetry.throttlePct}%</strong>
              </span>
              <span>
                {lang === 'fr' ? 'VOL' : 'FLP'}{' '}
                <strong className="text-slate-100">{flapsDeg}°</strong>
              </span>
              <span className={telemetry.gearDown ? 'text-emerald-400 font-semibold' : 'text-slate-400'}>
                {telemetry.gearDown ? (lang === 'fr' ? 'TRAIN' : 'GEAR') : 'UP'}
              </span>
            </div>
            {(telemetry.afterburner ||
              telemetry.reverser ||
              telemetry.airbrake ||
              telemetry.parkingBrake ||
              telemetry.canopy) && (
              <div className="flex items-center gap-1">
                {telemetry.afterburner && (
                  <span className="text-orange-400 font-bold">AB</span>
                )}
                {telemetry.reverser && (
                  <span className="text-amber-300 font-bold">REV</span>
                )}
                {telemetry.airbrake && (
                  <span className="text-sky-300 font-bold">BRK</span>
                )}
                {telemetry.parkingBrake && (
                  <span className="text-red-400 font-bold">PARK</span>
                )}
                {telemetry.canopy && (
                  <span className="text-violet-300 font-bold">DOOR</span>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Bottom-Right: Sleek Horizontal Heading Tape + Airport/NAV Guidance (~166px) */}
        <div
          className="rounded-xl border border-white/10 px-2.5 py-2 shadow-xl font-mono-tabular flex flex-col items-center gap-1"
          style={{ backgroundColor: 'rgba(6, 10, 18, 0.72)' }}
        >
          <div className="w-[144px] flex items-center justify-between text-[9.5px]">
            <span className="text-slate-400">HDG</span>
            <span className="text-amber-300 font-bold text-[12px] leading-none">
              {String(telemetry.headingDeg).padStart(3, '0')}°
            </span>
            <span className="text-fuchsia-300 text-[9px]">
              {ap.on ? `${String(ap.hdgBugDeg).padStart(3, '0')}°` : ''}
            </span>
          </div>

          <svg
            width="144"
            height="26"
            viewBox="0 0 144 26"
            className="block"
            aria-label="Heading Tape"
          >
            <line x1="0" y1="2" x2="144" y2="2" stroke="rgba(255,255,255,0.16)" strokeWidth="1" />
            {HEADING_TICKS.map((deg) => {
              const diff = shortestAngleDiff(deg, telemetry.headingDeg);
              if (Math.abs(diff) > 34) return null;
              const x = 72 + diff * 2.1;
              const isMajor = deg % 15 === 0;
              const label =
                deg === 0
                  ? 'N'
                  : deg === 90
                    ? 'E'
                    : deg === 180
                      ? 'S'
                      : deg === 270
                        ? lang === 'fr'
                          ? 'O'
                          : 'W'
                        : deg % 30 === 0
                          ? String(deg / 10).padStart(2, '0')
                          : '';
              return (
                <g key={deg} transform={`translate(${x}, 0)`}>
                  <line
                    x1="0"
                    y1="2"
                    x2="0"
                    y2={isMajor ? '9' : '6'}
                    stroke={isMajor ? '#e2e8f0' : '#64748b'}
                    strokeWidth={isMajor ? '1.2' : '0.8'}
                  />
                  {label && (
                    <text
                      x="0"
                      y="20"
                      textAnchor="middle"
                      fill={deg === 0 ? '#fbbf24' : '#cbd5e1'}
                      fontSize="8.5"
                      fontWeight={deg % 90 === 0 ? '700' : '600'}
                    >
                      {label}
                    </text>
                  )}
                </g>
              );
            })}
            {/* Magenta Heading Bug */}
            <polygon points={`${bugX},2 ${bugX - 3},7 ${bugX + 3},7`} fill="#e879f9" />
            {/* Center Lubber Line */}
            <polygon points="72,2 69,6 75,6" fill="#fbbf24" />
          </svg>

          {nav.station && nav.toFlag !== 'OFF' && (
            <div className="w-[144px] h-2 flex items-center justify-center">
              <div className="relative w-full h-0.5 bg-slate-700 rounded">
                <div
                  className={`absolute top-1/2 -translate-y-1/2 w-2 h-2 rotate-45 ${
                    nav.isIls ? 'bg-fuchsia-400' : 'bg-sky-400'
                  }`}
                  style={{
                    left: `calc(50% + ${Math.max(-2, Math.min(2, nav.cdiDots)) * 22}% - 4px)`,
                  }}
                />
              </div>
            </div>
          )}

          <div className="w-[144px] flex items-center justify-between text-[9.5px] text-slate-300 border-t border-white/10 pt-1">
            <span className={nav.station ? 'text-fuchsia-300 font-semibold' : 'text-emerald-300 font-semibold'}>
              {nav.station
                ? `${nav.station.ident} ${nav.distNm.toFixed(1)}NM`
                : `${telemetry.nearestAirportIcao} ${telemetry.nearestAirportDistKm}km`}
            </span>
            <span className="text-slate-400">
              {String(Math.round(telemetry.nearestAirportBearingDeg)).padStart(3, '0')}°
            </span>
          </div>
        </div>
      </div>
    </div>
  );
};
