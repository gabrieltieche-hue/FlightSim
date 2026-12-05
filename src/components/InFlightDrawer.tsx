/**
 * Fableflight `[Tab]` In-Flight Drawer & `[J]` Live VFR Radar Map
 * Tabs: Radio & ATC · NAV1 & GPS · Carte VFR · Checklists · Replay 90s
 */

import React, { useEffect, useRef, useState } from 'react';
import {
  X,
  Radio,
  Compass,
  Map as MapIcon,
  CheckSquare,
  RotateCcw,
  Play,
  Pause,
  Navigation,
} from 'lucide-react';
import { TelemetrySnapshot } from '../engine/FlightEngine';
import { AtcMessage, TunedFrequency } from '../fableflight/atc';
import { ChecklistPhase, getAircraftChecklists } from '../fableflight/challenges';
import { LocaleLang } from '../fableflight/locales';
import {
  GlobalAirport,
  GlobalWorldDb,
  NavaidStation,
  findNearestGlobalAirports,
  findNearestNavaids,
  globalAirportToAirportDef,
} from '../fableflight/worldDb';
import { TeleportTarget } from '../core/airports';

export type DrawerTab = 'atc' | 'nav' | 'map' | 'checklists' | 'replay';

interface InFlightDrawerProps {
  open: boolean;
  activeTab: DrawerTab;
  onChangeTab: (tab: DrawerTab) => void;
  onClose: () => void;
  lang: LocaleLang;
  telemetry: TelemetrySnapshot;
  worldDb: GlobalWorldDb | null;
  atcFrequencies: TunedFrequency[];
  atcMessages: AtcMessage[];
  onTuneFreq: (f: TunedFrequency) => void;
  onAtcRequest: (action: 'atis' | 'takeoff' | 'landing' | 'vectors') => void;
  onTuneNavaid: (station: NavaidStation) => void;
  onSetGpsDirect: (icao: string, lat: number, lon: number) => void;
  onAdjustObs: (delta: number) => void;
  onTeleport: (target: TeleportTarget) => void;
  onEnterReplay: () => void;
  onExitReplay: () => void;
  onToggleReplayPlay: (playing: boolean) => void;
  onSeekReplay: (norm: number) => void;
}

export const InFlightDrawer: React.FC<InFlightDrawerProps> = ({
  open,
  activeTab,
  onChangeTab,
  onClose,
  lang,
  telemetry,
  worldDb,
  atcFrequencies,
  atcMessages,
  onTuneFreq,
  onAtcRequest,
  onTuneNavaid,
  onSetGpsDirect,
  onAdjustObs,
  onTeleport,
  onEnterReplay,
  onExitReplay,
  onToggleReplayPlay,
  onSeekReplay,
}) => {
  const [checkedIds, setCheckedIds] = useState<Record<string, boolean>>({});
  const [mapRangeKm, setMapRangeKm] = useState<number>(60);
  const [selectedMapApt, setSelectedMapApt] = useState<GlobalAirport | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const nearbyAirports = worldDb
    ? findNearestGlobalAirports(worldDb, telemetry.lat, telemetry.lon, mapRangeKm, 28)
    : [];
  const nearbyNavaids = worldDb
    ? findNearestNavaids(worldDb, telemetry.lat, telemetry.lon, 220, 16)
    : [];

  const checklists: ChecklistPhase[] = getAircraftChecklists(
    telemetry.aircraftId === 'custom' ? 'c172' : telemetry.aircraftId
  );

  // Render crisp interactive VFR radar canvas when Map tab open
  useEffect(() => {
    if (!open || activeTab !== 'map') return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const w = canvas.width;
    const h = canvas.height;
    const cx = w * 0.5;
    const cy = h * 0.5;
    const scalePxPerKm = (Math.min(w, h) * 0.44) / mapRangeKm;
    const cosLat = Math.max(0.1, Math.cos((telemetry.lat * Math.PI) / 180));

    ctx.fillStyle = '#050a14';
    ctx.fillRect(0, 0, w, h);

    // Concentric range rings
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.16)';
    ctx.lineWidth = 1;
    for (const frac of [0.33, 0.66, 1.0]) {
      ctx.beginPath();
      ctx.arc(cx, cy, mapRangeKm * frac * scalePxPerKm, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = 'rgba(148, 163, 184, 0.65)';
      ctx.font = '10px "IBM Plex Mono", monospace';
      ctx.fillText(
        `${Math.round(mapRangeKm * frac)} km`,
        cx + 4,
        cy - mapRangeKm * frac * scalePxPerKm + 11
      );
    }

    // Crosshairs
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.12)';
    ctx.beginPath();
    ctx.moveTo(cx, 8);
    ctx.lineTo(cx, h - 8);
    ctx.moveTo(8, cy);
    ctx.lineTo(w - 8, cy);
    ctx.stroke();

    // Tuned VOR/ILS navaid & OBS line
    if (telemetry.nav.station) {
      const st = telemetry.nav.station;
      const dxKm = (st.lon - telemetry.lon) * 111.32 * cosLat;
      const dyKm = (st.lat - telemetry.lat) * 111.132;
      const sx = cx + dxKm * scalePxPerKm;
      const sy = cy - dyKm * scalePxPerKm;

      ctx.strokeStyle = 'rgba(232, 121, 249, 0.65)';
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(sx, sy);
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.fillStyle = '#e879f9';
      ctx.beginPath();
      ctx.arc(sx, sy, 4, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillText(`${st.ident}`, sx + 6, sy + 3);
    }

    // Nearby OurAirports icons & runway orientation ticks
    for (const { airport } of nearbyAirports) {
      const dxKm = (airport.lon - telemetry.lon) * 111.32 * cosLat;
      const dyKm = (airport.lat - telemetry.lat) * 111.132;
      const ax = cx + dxKm * scalePxPerKm;
      const ay = cy - dyKm * scalePxPerKm;

      const isMajor = airport.kind >= 1;
      const isTarget = telemetry.ap.gpsTargetIcao === airport.ident;
      ctx.strokeStyle = isTarget ? '#fbbf24' : isMajor ? '#38bdf8' : '#64748b';
      ctx.lineWidth = isMajor ? 2 : 1.2;

      const rwy = airport.rwys[0];
      if (rwy) {
        const rad = (rwy.headingDeg * Math.PI) / 180;
        const lenPx = Math.max(4, Math.min(14, (rwy.lengthM / 1000) * scalePxPerKm * 1.6));
        ctx.beginPath();
        ctx.moveTo(ax - Math.sin(rad) * lenPx, ay + Math.cos(rad) * lenPx);
        ctx.lineTo(ax + Math.sin(rad) * lenPx, ay - Math.cos(rad) * lenPx);
        ctx.stroke();
      } else {
        ctx.beginPath();
        ctx.arc(ax, ay, 3, 0, Math.PI * 2);
        ctx.stroke();
      }

      ctx.fillStyle = isTarget ? '#fbbf24' : isMajor ? '#e2e8f0' : '#94a3b8';
      ctx.font = isMajor ? 'bold 10px "IBM Plex Mono", monospace' : '9px "IBM Plex Mono", monospace';
      ctx.fillText(airport.ident, ax + 6, ay - 3);
    }

    // Live ADS-B & AI air traffic targets
    for (const ac of telemetry.trafficContacts ?? []) {
      const dxKm = (ac.lon - telemetry.lon) * 111.32 * cosLat;
      const dyKm = (ac.lat - telemetry.lat) * 111.132;
      const tx = cx + dxKm * scalePxPerKm;
      const ty = cy - dyKm * scalePxPerKm;
      if (tx < 8 || tx > w - 8 || ty < 8 || ty > h - 8) continue;

      const tHdg = (ac.hdgDeg * Math.PI) / 180;
      ctx.strokeStyle = ac.isLive ? '#22d3ee' : '#34d399';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(tx, ty);
      ctx.lineTo(tx + Math.sin(tHdg) * 12, ty - Math.cos(tHdg) * 12);
      ctx.stroke();

      ctx.fillStyle = ac.isLive ? '#22d3ee' : '#34d399';
      ctx.beginPath();
      ctx.moveTo(tx, ty - 4);
      ctx.lineTo(tx + 4, ty);
      ctx.lineTo(tx, ty + 4);
      ctx.lineTo(tx - 4, ty);
      ctx.closePath();
      ctx.fill();

      ctx.font = '9px "IBM Plex Mono", monospace';
      ctx.fillText(`${ac.callsign} ${Math.round(ac.altFt / 100)}`, tx + 6, ty + 3);
    }

    // Aircraft Heading Vector & Triangle
    const hdgRad = (telemetry.headingDeg * Math.PI) / 180;
    ctx.strokeStyle = 'rgba(251, 191, 36, 0.7)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + Math.sin(hdgRad) * 44, cy - Math.cos(hdgRad) * 44);
    ctx.stroke();

    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(hdgRad);
    ctx.fillStyle = '#fbbf24';
    ctx.beginPath();
    ctx.moveTo(0, -8);
    ctx.lineTo(6, 7);
    ctx.lineTo(0, 4);
    ctx.lineTo(-6, 7);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }, [open, activeTab, telemetry, nearbyAirports, mapRangeKm]);

  if (!open) return null;

  const tabs: Array<{ id: DrawerTab; labelFr: string; labelEn: string; icon: React.ReactNode }> = [
    { id: 'atc', labelFr: 'Radio & ATC', labelEn: 'Radio & ATC', icon: <Radio className="w-3.5 h-3.5" /> },
    { id: 'nav', labelFr: 'NAV & GPS', labelEn: 'NAV & GPS', icon: <Compass className="w-3.5 h-3.5" /> },
    { id: 'map', labelFr: 'Carte VFR', labelEn: 'VFR Map', icon: <MapIcon className="w-3.5 h-3.5" /> },
    { id: 'checklists', labelFr: 'Checklists', labelEn: 'Checklists', icon: <CheckSquare className="w-3.5 h-3.5" /> },
    { id: 'replay', labelFr: 'Replay 90s', labelEn: 'Replay 90s', icon: <RotateCcw className="w-3.5 h-3.5" /> },
  ];

  return (
    <div
      className="fixed inset-0 z-30 flex items-center justify-center p-4"
      style={{ backgroundColor: 'rgba(4, 8, 16, 0.62)' }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={lang === 'fr' ? 'Menu de vol & Radio' : 'Flight Drawer & Radio'}
        className="w-full max-w-3xl max-h-[84vh] flex flex-col rounded-xl border border-white/15 shadow-2xl overflow-hidden"
        style={{ backgroundColor: 'rgba(7, 11, 20, 0.96)' }}
      >
        {/* Header + Tabs */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-b border-white/10">
          <div className="flex flex-wrap items-center gap-1.5">
            {tabs.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => onChangeTab(t.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1.5 cursor-pointer transition-colors ${
                  activeTab === t.id
                    ? 'bg-amber-500 text-slate-950 font-semibold'
                    : 'bg-slate-800/80 text-slate-300 hover:text-white'
                }`}
              >
                {t.icon}
                <span>{lang === 'fr' ? t.labelFr : t.labelEn}</span>
              </button>
            ))}
          </div>
          <button
            type="button"
            aria-label={lang === 'fr' ? 'Fermer' : 'Close'}
            onClick={onClose}
            className="p-1.5 rounded-lg bg-slate-800 text-slate-300 hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-4 overflow-y-auto ff-scroll flex-1">
          {activeTab === 'atc' && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <h3 className="text-xs font-display font-bold uppercase tracking-wider text-amber-400 mb-2">
                  {lang === 'fr' ? 'Messages & Transmissions' : 'ATC Transmissions'}
                </h3>
                <div className="flex flex-wrap gap-1.5 mb-3">
                  <button
                    type="button"
                    onClick={() => onAtcRequest('atis')}
                    className="px-2.5 py-1.5 rounded bg-sky-500/20 border border-sky-400/50 text-sky-200 text-xs hover:bg-sky-500/30 cursor-pointer"
                  >
                    {lang === 'fr' ? 'Écouter ATIS' : 'Request ATIS'}
                  </button>
                  <button
                    type="button"
                    onClick={() => onAtcRequest('takeoff')}
                    className="px-2.5 py-1.5 rounded bg-amber-500/20 border border-amber-400/50 text-amber-200 text-xs hover:bg-amber-500/30 cursor-pointer"
                  >
                    {lang === 'fr' ? 'Autorisation décollage' : 'Request Takeoff'}
                  </button>
                  <button
                    type="button"
                    onClick={() => onAtcRequest('vectors')}
                    className="px-2.5 py-1.5 rounded bg-emerald-500/20 border border-emerald-400/50 text-emerald-200 text-xs hover:bg-emerald-500/30 cursor-pointer"
                  >
                    {lang === 'fr' ? 'Guidage approche' : 'Approach Vectors'}
                  </button>
                  <button
                    type="button"
                    onClick={() => onAtcRequest('landing')}
                    className="px-2.5 py-1.5 rounded bg-violet-500/20 border border-violet-400/50 text-violet-200 text-xs hover:bg-violet-500/30 cursor-pointer"
                  >
                    {lang === 'fr' ? 'Autorisation atterrissage' : 'Request Landing'}
                  </button>
                </div>

                <div className="h-56 overflow-y-auto ff-scroll space-y-2 rounded-lg border border-white/10 bg-slate-950/70 p-2.5">
                  {atcMessages.length === 0 && (
                    <p className="text-xs text-slate-500 text-center mt-10">
                      {lang === 'fr'
                        ? 'Contactez la tour ou écoutez l’ATIS pour recevoir les clairances.'
                        : 'Contact tower or ATIS to receive live clearances.'}
                    </p>
                  )}
                  {[...atcMessages].reverse().map((m) => (
                    <div
                      key={m.id}
                      className={`p-2 rounded text-xs ${
                        m.kind === 'pilot'
                          ? 'bg-amber-500/10 border border-amber-400/20 text-amber-100'
                          : 'bg-slate-900 border border-white/8 text-slate-200'
                      }`}
                    >
                      <div className="font-mono-tabular text-[10px] text-sky-400 mb-0.5">
                        {m.sender} · {m.freqMhz.toFixed(3)} MHz
                      </div>
                      <div>{m.text}</div>
                    </div>
                  ))}
                </div>
              </div>

              <div>
                <h3 className="text-xs font-display font-bold uppercase tracking-wider text-amber-400 mb-2">
                  COM1 · {telemetry.atcFreqLabel}
                </h3>
                <div className="h-64 overflow-y-auto ff-scroll space-y-1.5">
                  {atcFrequencies.map((f) => {
                    const active = telemetry.atcFreqLabel.includes(f.mhz.toFixed(3));
                    return (
                      <button
                        key={`${f.ident}-${f.mhz}`}
                        type="button"
                        onClick={() => onTuneFreq(f)}
                        className={`w-full text-left px-3 py-2 rounded-lg border flex items-center justify-between text-xs cursor-pointer ${
                          active
                            ? 'bg-sky-500/20 border-sky-400 text-slate-50'
                            : 'bg-slate-900/70 border-white/8 text-slate-300 hover:border-white/20'
                        }`}
                      >
                        <span className="truncate pr-2">{f.label}</span>
                        <span className="font-mono-tabular text-sky-300 shrink-0">
                          {f.mhz.toFixed(3)}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {activeTab === 'nav' && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-lg bg-slate-900/70 border border-white/10 text-xs">
                <div>
                  <span className="text-slate-400 mr-2">NAV1 :</span>
                  <span className="font-mono-tabular font-bold text-fuchsia-300">
                    {telemetry.nav.station
                      ? `${telemetry.nav.station.kind} ${telemetry.nav.station.ident} (${telemetry.nav.distNm.toFixed(1)} NM · BRG ${String(Math.round(telemetry.nav.bearingDeg)).padStart(3, '0')}°)`
                      : lang === 'fr'
                        ? 'Aucune balise accordée'
                        : 'No station tuned'}
                  </span>
                </div>
                <div className="flex items-center gap-1.5 font-mono-tabular">
                  <button
                    type="button"
                    onClick={() => onAdjustObs(-5)}
                    className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 cursor-pointer"
                  >
                    OBS -5°
                  </button>
                  <span className="px-2 text-amber-300">
                    OBS {String(telemetry.ap.obsDeg).padStart(3, '0')}°
                  </span>
                  <button
                    type="button"
                    onClick={() => onAdjustObs(5)}
                    className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 cursor-pointer"
                  >
                    OBS +5°
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-64 overflow-y-auto ff-scroll">
                {nearbyNavaids.map(({ station, distKm, bearingDeg }) => {
                  const tuned =
                    telemetry.nav.station?.ident === station.ident &&
                    telemetry.nav.station?.kind === station.kind;
                  const freqStr =
                    station.kind === 'VOR'
                      ? `${(station.freqKhz / 1000).toFixed(2)} MHz`
                      : station.kind === 'NDB'
                        ? `${station.freqKhz} kHz`
                        : `RWY ${station.ident}`;
                  return (
                    <button
                      key={`${station.kind}-${station.ident}-${station.lat.toFixed(2)}`}
                      type="button"
                      onClick={() => onTuneNavaid(station)}
                      className={`text-left px-3 py-2 rounded-lg border text-xs cursor-pointer ${
                        tuned
                          ? 'bg-fuchsia-500/20 border-fuchsia-400 text-slate-50'
                          : 'bg-slate-900/70 border-white/8 text-slate-300 hover:border-white/25'
                      }`}
                    >
                      <div className="flex items-center justify-between font-mono-tabular">
                        <span className="font-bold text-slate-100">
                          {station.kind} {station.ident}
                        </span>
                        <span className="text-sky-300">{freqStr}</span>
                      </div>
                      <div className="text-[11px] text-slate-400 flex justify-between mt-0.5">
                        <span className="truncate pr-2">{station.name}</span>
                        <span className="font-mono-tabular shrink-0">
                          {Math.round(distKm)} km · {String(Math.round(bearingDeg)).padStart(3, '0')}°
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {activeTab === 'map' && (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div className="md:col-span-2 flex flex-col gap-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-mono-tabular text-sky-300">
                    LAT {telemetry.lat.toFixed(3)}° · LON {telemetry.lon.toFixed(3)}° · HDG{' '}
                    {String(telemetry.headingDeg).padStart(3, '0')}°
                  </span>
                  <div className="flex items-center gap-1">
                    {[25, 60, 140].map((r) => (
                      <button
                        key={r}
                        type="button"
                        onClick={() => setMapRangeKm(r)}
                        className={`px-2 py-0.5 rounded text-[11px] cursor-pointer ${
                          mapRangeKm === r
                            ? 'bg-sky-500 text-slate-950 font-bold'
                            : 'bg-slate-800 text-slate-300'
                        }`}
                      >
                        {r} km
                      </button>
                    ))}
                  </div>
                </div>
                <canvas
                  ref={canvasRef}
                  width={460}
                  height={300}
                  className="w-full h-64 rounded-lg border border-white/12 bg-slate-950"
                />
              </div>

              <div className="flex flex-col gap-2">
                <h4 className="text-[11px] font-display uppercase tracking-wider text-amber-400">
                  {lang === 'fr' ? 'Aéroports à proximité' : 'Nearby Airfields'}
                </h4>
                <div className="h-52 overflow-y-auto ff-scroll space-y-1">
                  {nearbyAirports.map(({ airport, distKm, bearingDeg }) => (
                    <button
                      key={airport.ident}
                      type="button"
                      onClick={() => setSelectedMapApt(airport)}
                      className={`w-full text-left px-2.5 py-1.5 rounded border text-xs cursor-pointer ${
                        selectedMapApt?.ident === airport.ident
                          ? 'bg-amber-500/20 border-amber-400 text-slate-50'
                          : 'bg-slate-900/70 border-white/8 text-slate-300 hover:border-white/25'
                      }`}
                    >
                      <div className="flex justify-between font-mono-tabular">
                        <span className="font-bold">{airport.ident}</span>
                        <span>
                          {distKm.toFixed(1)} km · {Math.round(bearingDeg)}°
                        </span>
                      </div>
                      <div className="text-[10px] text-slate-400 truncate">{airport.name}</div>
                    </button>
                  ))}
                </div>
                {selectedMapApt && (
                  <div className="flex gap-1.5 pt-1">
                    <button
                      type="button"
                      onClick={() => {
                        onSetGpsDirect(selectedMapApt.ident, selectedMapApt.lat, selectedMapApt.lon);
                        onClose();
                      }}
                      className="flex-1 py-1.5 px-2 rounded bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-xs flex items-center justify-center gap-1 cursor-pointer"
                    >
                      <Navigation className="w-3 h-3" />
                      GPS Direct
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        onTeleport({
                          type: 'airport',
                          airport: globalAirportToAirportDef(selectedMapApt),
                        });
                        onClose();
                      }}
                      className="flex-1 py-1.5 px-2 rounded bg-sky-500 hover:bg-sky-400 text-slate-950 font-semibold text-xs cursor-pointer"
                    >
                      {lang === 'fr' ? 'Téléporter' : 'Teleport'}
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}

          {activeTab === 'checklists' && (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              {checklists.map((phase) => (
                <div
                  key={phase.titleEn}
                  className="p-3 rounded-lg border border-white/10 bg-slate-900/60 space-y-2"
                >
                  <h4 className="font-display text-xs font-bold uppercase tracking-wider text-amber-400">
                    {lang === 'fr' ? phase.titleFr : phase.titleEn}
                  </h4>
                  <div className="space-y-1.5">
                    {phase.items.map((item) => {
                      const k = `${phase.titleEn}:${item.id}`;
                      const checked = Boolean(checkedIds[k]);
                      return (
                        <label
                          key={k}
                          className={`flex items-start gap-2 text-xs cursor-pointer ${
                            checked ? 'text-emerald-400 line-through' : 'text-slate-200'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) =>
                              setCheckedIds((prev) => ({ ...prev, [k]: e.target.checked }))
                            }
                            className="mt-0.5 accent-emerald-500"
                          />
                          <span>{lang === 'fr' ? item.labelFr : item.labelEn}</span>
                        </label>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}

          {activeTab === 'replay' && (
            <div className="space-y-4 py-2">
              <div className="flex flex-wrap items-center justify-between gap-3 p-4 rounded-lg border border-white/10 bg-slate-900/70">
                <div>
                  <h3 className="font-display text-base font-bold text-slate-100">
                    {lang === 'fr' ? 'Enregistreur de vol (90 dernières secondes)' : 'Flight Replay (Last 90s)'}
                  </h3>
                  <p className="text-xs text-slate-400 mt-0.5">
                    {lang === 'fr'
                      ? `Durée capturée : ${telemetry.replayDurationSec} s · Changez librement de caméra pendant le replay.`
                      : `Captured buffer: ${telemetry.replayDurationSec} s · Freely change camera views during replay.`}
                  </p>
                </div>
                {!telemetry.replayActive ? (
                  <button
                    type="button"
                    onClick={onEnterReplay}
                    className="px-4 py-2 rounded-lg bg-sky-500 hover:bg-sky-400 text-slate-950 font-semibold text-xs flex items-center gap-1.5 cursor-pointer"
                  >
                    <Play className="w-3.5 h-3.5" />
                    <span>{lang === 'fr' ? 'Lancer Replay' : 'Enter Replay'}</span>
                  </button>
                ) : (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => onToggleReplayPlay(!telemetry.replayPlaying)}
                      className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-100 text-xs flex items-center gap-1 cursor-pointer"
                    >
                      {telemetry.replayPlaying ? (
                        <Pause className="w-3.5 h-3.5" />
                      ) : (
                        <Play className="w-3.5 h-3.5" />
                      )}
                      <span>{telemetry.replayPlaying ? 'Pause' : 'Lire'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        onExitReplay();
                        onClose();
                      }}
                      className="px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-xs cursor-pointer"
                    >
                      {lang === 'fr' ? 'Revenir au direct' : 'Exit Replay'}
                    </button>
                  </div>
                )}
              </div>

              {telemetry.replayActive && (
                <div className="px-2">
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.005}
                    value={telemetry.replayProgress}
                    onChange={(e) => onSeekReplay(parseFloat(e.target.value))}
                    aria-label="Curseur Replay"
                    className="aero-slider w-full"
                  />
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
