/**
 * Live ADS-B Air Traffic Manager (via Express /api/adsb proxy -> adsb.lol)
 * + Deterministic Local AI Circuit/Cruise Fallback when offline or rate-limited.
 * Interpolates 3D traffic aircraft smoothly in Floating-Origin ENU space and feeds VFR Radar contacts.
 */

import * as THREE from 'three/webgpu';
import { DEG2RAD, GeoCoord, geodeticToLocalScene, localSceneToGeodetic } from '../core/geodesy';

export interface TrafficContact {
  id: string;
  callsign: string;
  lat: number;
  lon: number;
  altFt: number;
  hdgDeg: number;
  gsKt: number;
  isLive: boolean;
}

interface TrafficAgent {
  id: string;
  callsign: string;
  x: number;
  y: number;
  z: number;
  hdgDeg: number;
  gsKt: number;
  isLive: boolean;
  mesh: THREE.Group;
  strobe: THREE.Mesh;
}

const MAX_TRAFFIC_PLANES = 20;

export class LiveTrafficManager {
  public readonly group = new THREE.Group();

  private agents: TrafficAgent[] = [];
  private isSoftwareGl: boolean;
  private lastFetchMs = -20000;
  private fetching = false;
  private sharedGeoFuselages: THREE.BufferGeometry[] = [];
  private sharedMats: THREE.Material[] = [];

  constructor(isSoftwareGl: boolean) {
    this.isSoftwareGl = isSoftwareGl;
    this.buildSharedPool();
  }

  private buildSharedPool(): void {
    const fuseGeo = new THREE.CapsuleGeometry(1.75, 24.0, 4, 8);
    fuseGeo.rotateX(Math.PI * 0.5);
    const wingGeo = new THREE.BoxGeometry(30.0, 0.32, 3.8);
    const tailGeo = new THREE.BoxGeometry(0.32, 4.8, 3.2);
    const hStabGeo = new THREE.BoxGeometry(10.5, 0.25, 2.2);
    const beaconGeo = new THREE.SphereGeometry(0.42, 6, 6);

    const bodyMat = new THREE.MeshStandardMaterial({
      color: 0xe2e8f0,
      roughness: 0.35,
      metalness: 0.25,
    });
    const wingMat = new THREE.MeshStandardMaterial({
      color: 0x0284c7,
      roughness: 0.4,
      metalness: 0.2,
    });
    const redMat = new THREE.MeshBasicMaterial({ color: 0xef4444 });
    const greenMat = new THREE.MeshBasicMaterial({ color: 0x22c55e });
    const strobeMat = new THREE.MeshBasicMaterial({ color: 0xffffff });

    this.sharedGeoFuselages.push(fuseGeo, wingGeo, tailGeo, hStabGeo, beaconGeo);
    this.sharedMats.push(bodyMat, wingMat, redMat, greenMat, strobeMat);

    const count = this.isSoftwareGl ? 6 : MAX_TRAFFIC_PLANES;
    for (let i = 0; i < count; i++) {
      const plane = new THREE.Group();
      plane.visible = false;

      const fuse = new THREE.Mesh(fuseGeo, bodyMat);
      const wings = new THREE.Mesh(wingGeo, bodyMat);
      wings.position.set(0, -0.3, 1.5);
      const tail = new THREE.Mesh(tailGeo, wingMat);
      tail.position.set(0, 2.5, 11.2);
      const hStab = new THREE.Mesh(hStabGeo, bodyMat);
      hStab.position.set(0, 0.4, 11.4);

      const navL = new THREE.Mesh(beaconGeo, redMat);
      navL.position.set(-15.0, -0.2, 2.2);
      const navR = new THREE.Mesh(beaconGeo, greenMat);
      navR.position.set(15.0, -0.2, 2.2);
      const strobe = new THREE.Mesh(beaconGeo, strobeMat);
      strobe.position.set(0, 5.0, 12.2);

      plane.add(fuse, wings, tail, hStab, navL, navR, strobe);
      this.group.add(plane);

      this.agents.push({
        id: `pool-${i}`,
        callsign: `FB${100 + i}`,
        x: 0,
        y: 1200,
        z: 0,
        hdgDeg: (i * 47) % 360,
        gsKt: 240,
        isLive: false,
        mesh: plane,
        strobe,
      });
    }
  }

  public notifyOriginShift(dx: number, dz: number): void {
    for (let i = 0; i < this.agents.length; i++) {
      if (this.agents[i].mesh.visible) {
        this.agents[i].x -= dx;
        this.agents[i].z -= dz;
      }
    }
  }

  private populateLocalAiTraffic(origin: GeoCoord): void {
    const callsigns = ['AFR421', 'BAW892', 'DLH310', 'BEL714', 'KLM108', 'RYR55P'];
    const count = Math.min(6, this.agents.length);
    for (let i = 0; i < this.agents.length; i++) {
      const ag = this.agents[i];
      if (i >= count) {
        ag.mesh.visible = false;
        continue;
      }
      const angle = (i / count) * Math.PI * 2 + 0.4;
      const distM = 5500 + i * 2800;
      ag.id = `ai-${i}`;
      ag.callsign = callsigns[i % callsigns.length];
      ag.x = Math.cos(angle) * distM;
      ag.z = Math.sin(angle) * distM;
      ag.y = 850 + (i % 4) * 550 - origin.alt;
      ag.hdgDeg = ((i * 65 + 40) % 360 + 360) % 360;
      ag.gsKt = 195 + (i % 3) * 55;
      ag.isLive = false;
      ag.mesh.visible = true;
    }
  }

  private async pollAdsb(lat: number, lon: number, origin: GeoCoord): Promise<void> {
    if (this.fetching) return;
    this.fetching = true;
    try {
      const resp = await fetch(`/api/adsb?lat=${lat.toFixed(3)}&lon=${lon.toFixed(3)}`, {
        signal: AbortSignal.timeout(4500),
      });
      if (!resp.ok) {
        this.populateLocalAiTraffic(origin);
        return;
      }
      const data = (await resp.json()) as {
        source: string;
        aircraft?: Array<{
          hex: string;
          callsign: string;
          lat: number;
          lon: number;
          altFt: number;
          gsKt: number;
          trackDeg: number;
        }>;
      };
      const list = Array.isArray(data.aircraft) ? data.aircraft : [];
      if (data.source === 'fallback' || list.length === 0) {
        this.populateLocalAiTraffic(origin);
        return;
      }

      for (let i = 0; i < this.agents.length; i++) {
        const ag = this.agents[i];
        const src = list[i];
        if (!src) {
          ag.mesh.visible = false;
          continue;
        }
        const altM = Math.max(120, src.altFt * 0.3048);
        const pos = geodeticToLocalScene(
          { lat: src.lat, lon: src.lon, alt: altM },
          origin
        );
        ag.id = src.hex;
        ag.callsign = src.callsign;
        ag.x = pos.x;
        ag.y = pos.y;
        ag.z = pos.z;
        ag.hdgDeg = src.trackDeg;
        ag.gsKt = Math.max(60, src.gsKt);
        ag.isLive = true;
        ag.mesh.visible = true;
      }
    } catch {
      this.populateLocalAiTraffic(origin);
    } finally {
      this.fetching = false;
    }
  }

  public update(
    lat: number,
    lon: number,
    origin: GeoCoord,
    dt: number,
    elapsedSec: number,
    enabled: boolean
  ): void {
    if (!enabled) {
      for (let i = 0; i < this.agents.length; i++) {
        this.agents[i].mesh.visible = false;
      }
      return;
    }

    const nowMs = performance.now();
    if (!this.isSoftwareGl && nowMs - this.lastFetchMs > 12000) {
      this.lastFetchMs = nowMs;
      void this.pollAdsb(lat, lon, origin);
    } else if (this.isSoftwareGl && this.lastFetchMs < 0) {
      this.lastFetchMs = nowMs;
      this.populateLocalAiTraffic(origin);
    }

    const strobeOn = (elapsedSec % 1.4) < 0.08;
    for (let i = 0; i < this.agents.length; i++) {
      const ag = this.agents[i];
      if (!ag.mesh.visible) continue;

      const spdMs = ag.gsKt * 0.514444;
      const rad = ag.hdgDeg * DEG2RAD;
      ag.x += Math.sin(rad) * spdMs * dt;
      ag.z -= Math.cos(rad) * spdMs * dt;

      // Wrap distant AI loopers cleanly back inside 30 km ring
      if (!ag.isLive && Math.hypot(ag.x, ag.z) > 32000) {
        ag.x = -ag.x * 0.7;
        ag.z = -ag.z * 0.7;
      }

      ag.mesh.position.set(ag.x, ag.y, ag.z);
      ag.mesh.rotation.y = -rad;
      ag.strobe.visible = strobeOn;
    }
  }

  public getRadarContacts(origin: GeoCoord): TrafficContact[] {
    const out: TrafficContact[] = [];
    for (let i = 0; i < this.agents.length; i++) {
      const ag = this.agents[i];
      if (!ag.mesh.visible) continue;
      const geo = localSceneToGeodetic({ x: ag.x, y: ag.y, z: ag.z }, origin);
      out.push({
        id: ag.id,
        callsign: ag.callsign,
        lat: geo.lat,
        lon: geo.lon,
        altFt: Math.round((ag.y + origin.alt) * 3.28084),
        hdgDeg: Math.round(ag.hdgDeg) % 360,
        gsKt: Math.round(ag.gsKt),
        isLive: ag.isLive,
      });
    }
    return out;
  }

  public dispose(): void {
    for (const g of this.sharedGeoFuselages) g.dispose();
    for (const m of this.sharedMats) m.dispose();
  }
}
