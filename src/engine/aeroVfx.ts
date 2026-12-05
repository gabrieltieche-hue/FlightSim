/**
 * Zero-GC Pooled Aerodynamic & Environmental VFX System:
 *  - High-altitude engine contrails (> 7,600 m MSL)
 *  - Wingtip / LERX condensation ribbons under high AoA / G-load
 *  - Prandtl-Glauert transonic vapor shock cone (Mach 0.96..1.04)
 *  - Touchdown tire smoke bursts & wet-runway water spray mist
 */

import * as THREE from 'three/webgpu';
import { AircraftProfile } from '../core/aircraftProfiles';
import { FlightState, WeatherParams } from '../physics/flightPhysics';

interface ParticleSlot {
  active: boolean;
  age: number;
  maxAge: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  startScale: number;
  endScale: number;
  r: number;
  g: number;
  b: number;
}

const _dummy = new THREE.Object3D();
const _vFwd = new THREE.Vector3();
const _vRight = new THREE.Vector3();
const _vUp = new THREE.Vector3();
const _qAircraft = new THREE.Quaternion();
const _color = new THREE.Color();

export class AeroVfxSystem {
  public readonly group = new THREE.Group();

  private particlesMesh: THREE.InstancedMesh;
  private slots: ParticleSlot[] = [];
  private cursor = 0;

  private transonicCone: THREE.Mesh;
  private transonicMat: THREE.MeshBasicMaterial;

  private prevOnGround = false;
  private emitAccumContrail = 0;
  private emitAccumVortex = 0;
  private emitAccumSpray = 0;
  private isSoftwareGl: boolean;

  constructor(isSoftwareGl: boolean) {
    this.isSoftwareGl = isSoftwareGl;
    const poolSize = isSoftwareGl ? 64 : 260;

    const geo = new THREE.IcosahedronGeometry(1.0, 1);
    const mat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
    });

    this.particlesMesh = new THREE.InstancedMesh(geo, mat, poolSize);
    this.particlesMesh.frustumCulled = false;
    this.particlesMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.group.add(this.particlesMesh);

    for (let i = 0; i < poolSize; i++) {
      this.slots.push({
        active: false,
        age: 0,
        maxAge: 1,
        x: 0,
        y: 0,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        startScale: 1,
        endScale: 2,
        r: 1,
        g: 1,
        b: 1,
      });
      _dummy.scale.setScalar(0);
      _dummy.updateMatrix();
      this.particlesMesh.setMatrixAt(i, _dummy.matrix);
      this.particlesMesh.setColorAt(i, _color.setRGB(1, 1, 1));
    }

    // Prandtl-Glauert transonic condensation shock cone
    const coneGeo = new THREE.ConeGeometry(8.5, 11.0, 28, 1, true);
    coneGeo.rotateX(Math.PI * 0.5);
    this.transonicMat = new THREE.MeshBasicMaterial({
      color: 0xf1f5f9,
      transparent: true,
      opacity: 0.0,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.transonicCone = new THREE.Mesh(coneGeo, this.transonicMat);
    this.transonicCone.visible = false;
    this.group.add(this.transonicCone);
  }

  private spawnParticle(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    startScale: number,
    endScale: number,
    maxAge: number,
    r: number,
    g: number,
    b: number
  ): void {
    const slot = this.slots[this.cursor];
    this.cursor = (this.cursor + 1) % this.slots.length;
    slot.active = true;
    slot.age = 0;
    slot.maxAge = maxAge;
    slot.x = x;
    slot.y = y;
    slot.z = z;
    slot.vx = vx;
    slot.vy = vy;
    slot.vz = vz;
    slot.startScale = startScale;
    slot.endScale = endScale;
    slot.r = r;
    slot.g = g;
    slot.b = b;
  }

  public notifyOriginShift(dx: number, dz: number): void {
    for (let i = 0; i < this.slots.length; i++) {
      if (this.slots[i].active) {
        this.slots[i].x -= dx;
        this.slots[i].z -= dz;
      }
    }
  }

  public reset(onGround: boolean): void {
    this.prevOnGround = onGround;
    for (let i = 0; i < this.slots.length; i++) {
      this.slots[i].active = false;
      _dummy.scale.setScalar(0);
      _dummy.updateMatrix();
      this.particlesMesh.setMatrixAt(i, _dummy.matrix);
    }
    this.particlesMesh.instanceMatrix.needsUpdate = true;
    this.transonicCone.visible = false;
  }

  public update(
    state: FlightState,
    profile: AircraftProfile,
    weather: WeatherParams,
    dt: number,
    nightFactor: number
  ): void {
    const p = state.pos;
    _qAircraft.set(state.quat.x, state.quat.y, state.quat.z, state.quat.w);
    _vFwd.set(0, 0, -1).applyQuaternion(_qAircraft);
    _vRight.set(1, 0, 0).applyQuaternion(_qAircraft);
    _vUp.set(0, 1, 0).applyQuaternion(_qAircraft);

    const span = profile.specs.wingspanM;
    const brightness = 0.96 - nightFactor * 0.72;

    // 1. Prandtl-Glauert transonic condensation cone (Mach 0.955 .. 1.045)
    if (!this.isSoftwareGl && state.mach >= 0.955 && state.mach <= 1.045) {
      const distMach = Math.abs(state.mach - 1.0) / 0.045;
      const coneAlpha = (1 - distMach * distMach) * 0.34;
      this.transonicCone.visible = coneAlpha > 0.02;
      this.transonicMat.opacity = coneAlpha;
      const scaleS = Math.max(0.75, span * 0.068);
      this.transonicCone.scale.set(scaleS, scaleS, scaleS);
      this.transonicCone.position.set(p.x, p.y, p.z).addScaledVector(_vFwd, -span * 0.05);
      this.transonicCone.quaternion.copy(_qAircraft);
    } else {
      this.transonicCone.visible = false;
    }

    // 2. High-altitude ice contrails (> 7,600 m)
    if (!this.isSoftwareGl && p.y > 7600 && state.throttle > 0.25) {
      this.emitAccumContrail += dt;
      if (this.emitAccumContrail >= 0.045) {
        this.emitAccumContrail = 0;
        const engOffsets =
          profile.engineCount >= 4
            ? [-span * 0.31, -span * 0.17, span * 0.17, span * 0.31]
            : profile.engineCount >= 2
            ? [-span * 0.18, span * 0.18]
            : [0];
        const aftDist = Math.max(4.5, span * 0.28);
        for (let i = 0; i < engOffsets.length; i++) {
          const sx = p.x + _vRight.x * engOffsets[i] - _vFwd.x * aftDist;
          const sy = p.y + _vRight.y * engOffsets[i] - _vFwd.y * aftDist;
          const sz = p.z + _vRight.z * engOffsets[i] - _vFwd.z * aftDist;
          this.spawnParticle(
            sx,
            sy,
            sz,
            (Math.random() - 0.5) * 0.9,
            (Math.random() - 0.5) * 0.4,
            (Math.random() - 0.5) * 0.9,
            Math.max(0.45, span * 0.022),
            Math.max(2.6, span * 0.14),
            4.8,
            brightness,
            brightness,
            Math.min(1, brightness * 1.04)
          );
        }
      }
    }

    // 3. Wingtip / LERX condensation vortices under high G or high AoA
    const highLoad = Math.abs(state.gForce) > 2.1 || (state.aoaDeg > 12.5 && state.iasKnots > 70);
    if (!this.isSoftwareGl && !state.onGround && highLoad && p.y < 12000) {
      this.emitAccumVortex += dt;
      if (this.emitAccumVortex >= 0.025) {
        this.emitAccumVortex = 0;
        const tipX = span * 0.485;
        for (const side of [-1, 1]) {
          const sx = p.x + _vRight.x * (side * tipX) - _vFwd.x * (span * 0.12);
          const sy = p.y + _vRight.y * (side * tipX) - _vFwd.y * (span * 0.12);
          const sz = p.z + _vRight.z * (side * tipX) - _vFwd.z * (span * 0.12);
          this.spawnParticle(
            sx,
            sy,
            sz,
            (Math.random() - 0.5) * 0.5,
            0.2,
            (Math.random() - 0.5) * 0.5,
            0.22,
            0.95,
            1.15,
            brightness,
            brightness,
            brightness
          );
        }
      }
    }

    // 4. Touchdown tire smoke bursts
    if (!this.prevOnGround && state.onGround && state.iasKnots > 25) {
      const gearDist = profile.specs.gearHeightM;
      const trackHalf = Math.max(1.2, span * 0.12);
      const count = this.isSoftwareGl ? 6 : 16;
      for (let i = 0; i < count; i++) {
        const side = i % 2 === 0 ? -1 : 1;
        const gx = p.x + _vRight.x * (side * trackHalf) - _vUp.x * gearDist;
        const gy = p.y - gearDist + 0.3;
        const gz = p.z + _vRight.z * (side * trackHalf) - _vUp.z * gearDist;
        this.spawnParticle(
          gx + (Math.random() - 0.5) * 1.2,
          gy,
          gz + (Math.random() - 0.5) * 1.2,
          (Math.random() - 0.5) * 4.5,
          1.2 + Math.random() * 2.2,
          (Math.random() - 0.5) * 4.5,
          0.55,
          2.6,
          1.4,
          brightness * 0.9,
          brightness * 0.9,
          brightness * 0.92
        );
      }
    }

    // 5. Wet runway spray mist when rolling fast in rain
    const groundSpd = Math.hypot(state.vel.x, state.vel.z);
    if (state.onGround && weather.rainIntensity > 0.15 && groundSpd > 12) {
      this.emitAccumSpray += dt;
      if (this.emitAccumSpray >= 0.04) {
        this.emitAccumSpray = 0;
        const gearDist = profile.specs.gearHeightM;
        const trackHalf = Math.max(1.2, span * 0.12);
        for (const side of [-1, 1]) {
          const gx = p.x + _vRight.x * (side * trackHalf) - _vFwd.x * 1.5;
          const gy = p.y - gearDist + 0.45;
          const gz = p.z + _vRight.z * (side * trackHalf) - _vFwd.z * 1.5;
          this.spawnParticle(
            gx,
            gy,
            gz,
            side * 1.6 + (Math.random() - 0.5) * 1.4,
            1.4 + Math.random() * 1.4,
            (Math.random() - 0.5) * 1.4,
            0.35,
            1.65,
            0.75,
            brightness * 0.78,
            brightness * 0.85,
            brightness * 0.95
          );
        }
      }
    }
    this.prevOnGround = state.onGround;

    // Integrate active pooled particles (Zero GC)
    let dirty = false;
    for (let i = 0; i < this.slots.length; i++) {
      const s = this.slots[i];
      if (!s.active) continue;
      dirty = true;
      s.age += dt;
      if (s.age >= s.maxAge) {
        s.active = false;
        _dummy.scale.setScalar(0);
        _dummy.updateMatrix();
        this.particlesMesh.setMatrixAt(i, _dummy.matrix);
        continue;
      }

      const life = s.age / s.maxAge;
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      s.z += s.vz * dt;
      const scale = s.startScale + (s.endScale - s.startScale) * life;
      // Smooth shrink near end of life so opaque instanced alpha reads smoothly
      const fadeScale = scale * (life > 0.65 ? Math.max(0.01, (1 - life) / 0.35) : 1.0);
      _dummy.position.set(s.x, s.y, s.z);
      _dummy.scale.setScalar(fadeScale);
      _dummy.updateMatrix();
      this.particlesMesh.setMatrixAt(i, _dummy.matrix);
      _color.setRGB(s.r, s.g, s.b);
      this.particlesMesh.setColorAt(i, _color);
    }

    if (dirty) {
      this.particlesMesh.instanceMatrix.needsUpdate = true;
      if (this.particlesMesh.instanceColor) {
        this.particlesMesh.instanceColor.needsUpdate = true;
      }
    }
  }

  public dispose(): void {
    this.particlesMesh.geometry.dispose();
    (this.particlesMesh.material as THREE.Material).dispose();
    this.transonicCone.geometry.dispose();
    this.transonicMat.dispose();
  }
}
