/**
 * Subtle Ultra-Low-Altitude Wind-Blown Field Grass Scatter
 * Removed bulky low-poly dodecahedron boulders/bushes so real satellite orthophoto &
 * authentic Blender EBAW scenery remain 100% photographic and realistic.
 */

import * as THREE from 'three/webgpu';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import {
  AtmosphereUniforms,
  createGrassScatterMaterial,
} from '../engine/shaders/tslMaterials';
import type { WorldTerrainManager } from './WorldTerrainManager';

const MAX_GRASS = 1800;
const CELL_SIZE_M = 20;
const GRID_HALF_CELLS = 10;

const _obj = new THREE.Object3D();
const _col = new THREE.Color();

function worldHash(ix: number, iz: number, salt: number): number {
  let n = Math.imul(ix, 374761393) + Math.imul(iz, 668265263) + Math.imul(salt, 1442695041);
  n = (n ^ (n >>> 13)) * 1274126177;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

function buildGrassTuftGeometry(): THREE.BufferGeometry {
  const blades = 4;
  const parts: THREE.BufferGeometry[] = [];
  for (let b = 0; b < blades; b++) {
    const angle = (b * Math.PI) / blades + (b % 2) * 0.25;
    const w = 0.22;
    const h = 0.42 + (b % 2) * 0.14;
    const lean = 0.14;

    const positions = new Float32Array([
      -w * 0.5, 0, 0,
      w * 0.5, 0, 0,
      w * 0.25, h * 0.55, lean * 0.35,
      -w * 0.25, h * 0.55, lean * 0.35,
      0, h, lean,
    ]);
    const colors = new Float32Array([
      0.16, 0.24, 0.09,
      0.16, 0.24, 0.09,
      0.28, 0.40, 0.14,
      0.28, 0.40, 0.14,
      0.40, 0.52, 0.20,
    ]);
    const indices = [0, 1, 2, 0, 2, 3, 3, 2, 4];

    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    g.setIndex(indices);
    const nonIdx = g.toNonIndexed();
    nonIdx.rotateY(angle);
    nonIdx.computeVertexNormals();
    parts.push(nonIdx);
    g.dispose();
  }
  return mergeGeometries(parts, false)!;
}

export class GroundDetailScatter {
  public readonly group = new THREE.Group();
  private grassGeo: THREE.BufferGeometry;
  private grassMat: THREE.MeshStandardNodeMaterial;
  private grassMesh: THREE.InstancedMesh;
  private isSoftwareGl: boolean;
  private lastCellX = Number.NaN;
  private lastCellZ = Number.NaN;
  private lastTileCount = -1;
  private worldShiftAccumX = 0;
  private worldShiftAccumZ = 0;

  constructor(atmo: AtmosphereUniforms, isSoftwareGl: boolean) {
    this.isSoftwareGl = isSoftwareGl;
    this.grassGeo = buildGrassTuftGeometry();
    this.grassMat = createGrassScatterMaterial(atmo);

    this.grassMesh = new THREE.InstancedMesh(this.grassGeo, this.grassMat, MAX_GRASS);
    this.grassMesh.count = 0;
    this.grassMesh.frustumCulled = false;
    this.grassMesh.castShadow = false;
    this.grassMesh.receiveShadow = !isSoftwareGl;
    this.grassMesh.setColorAt(0, _col.setRGB(1, 1, 1));
    if (this.grassMesh.instanceColor) this.grassMesh.instanceColor.needsUpdate = true;

    this.group.add(this.grassMesh);
  }

  public notifyOriginShift(dx: number, dz: number): void {
    this.worldShiftAccumX += dx;
    this.worldShiftAccumZ += dz;
    this.lastCellX = Number.NaN;
  }

  public forceRebuild(): void {
    this.lastCellX = Number.NaN;
  }

  public update(
    camX: number,
    camZ: number,
    cameraAglM: number,
    terrain: WorldTerrainManager,
    lookFwdX = 0,
    lookFwdZ = 0
  ): void {
    // Only render delicate close-up meadow grass right beside low approaches (<110m AGL)
    if (cameraAglM > 110) {
      this.group.visible = false;
      return;
    }
    this.group.visible = true;

    const aheadM = Math.min(110, Math.max(20, cameraAglM * 0.55));
    const focusX = camX + lookFwdX * aheadM;
    const focusZ = camZ + lookFwdZ * aheadM;

    const absX = focusX + this.worldShiftAccumX;
    const absZ = focusZ + this.worldShiftAccumZ;
    const centerCX = Math.round(absX / CELL_SIZE_M);
    const centerCZ = Math.round(absZ / CELL_SIZE_M);

    if (
      centerCX === this.lastCellX &&
      centerCZ === this.lastCellZ &&
      terrain.loadedTileCount === this.lastTileCount
    ) {
      return;
    }
    this.lastCellX = centerCX;
    this.lastCellZ = centerCZ;
    this.lastTileCount = terrain.loadedTileCount;

    const halfCells = this.isSoftwareGl ? 6 : GRID_HALF_CELLS;
    let grassCount = 0;

    for (let dz = -halfCells; dz <= halfCells; dz++) {
      const cz = centerCZ + dz;
      const localBaseZ = cz * CELL_SIZE_M - this.worldShiftAccumZ;

      for (let dx = -halfCells; dx <= halfCells; dx++) {
        const cx = centerCX + dx;
        const distCells = Math.hypot(dx, dz);
        if (distCells > halfCells + 0.5) continue;

        const localBaseX = cx * CELL_SIZE_M - this.worldShiftAccumX;
        const info = terrain.sampleSurfaceInfo(localBaseX, localBaseZ);
        if (info.nearRunway || info.elevMSL <= 0.3 || info.elevMSL > 2200 || info.slope > 0.22) {
          continue;
        }

        const perCell = distCells <= 5 ? 6 : 2;
        for (let k = 0; k < perCell && grassCount < MAX_GRASS; k++) {
          const jx = (worldHash(cx, cz, 101 + k * 3) - 0.5) * CELL_SIZE_M;
          const jz = (worldHash(cx, cz, 203 + k * 5) - 0.5) * CELL_SIZE_M;
          const py = info.y + jx * info.dhdx + jz * info.dhdz;
          if (py - info.y + info.elevMSL <= 0.35) continue;

          const s = 0.85 + worldHash(cx, cz, 307 + k) * 0.75;
          const yaw = worldHash(cx, cz, 409 + k) * Math.PI * 2;
          _obj.position.set(localBaseX + jx, py - 0.04, localBaseZ + jz);
          _obj.rotation.set(0, yaw, 0);
          _obj.scale.set(s, s, s);
          _obj.updateMatrix();
          this.grassMesh.setMatrixAt(grassCount, _obj.matrix);

          const tint = worldHash(cx, cz, 509 + k);
          _col.setRGB(0.48 + tint * 0.26, 0.64 + tint * 0.22, 0.32 + tint * 0.16);
          this.grassMesh.setColorAt(grassCount, _col);
          grassCount++;
        }
      }
    }

    this.grassMesh.count = grassCount;
    this.grassMesh.instanceMatrix.needsUpdate = true;
    if (this.grassMesh.instanceColor) this.grassMesh.instanceColor.needsUpdate = true;
  }

  public dispose(): void {
    this.grassGeo.dispose();
    this.grassMat.dispose();
    this.grassMesh.dispose();
  }
}
