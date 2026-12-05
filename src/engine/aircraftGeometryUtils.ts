/**
 * Parametric Aviation Geometry Lofting Utilities
 * Builds genuine supercritical airfoil wings, double-bubble/oval lofted fuselages,
 * swept airfoil stabilizers, sharklets, and turbofan cowlings with zero primitive boxiness.
 */

import * as THREE from 'three/webgpu';

export interface AirfoilStation {
  spanX: number; // Spanwise coordinate (signed, meters)
  leZ: number; // Leading edge Z coordinate (meters, negative = forward)
  y: number; // Vertical dihedral/height coordinate (meters)
  chord: number; // Local chord length (meters)
  thicknessRatio: number; // Max thickness / chord (e.g. 0.13)
  camber?: number; // Airfoil camber (e.g. 0.025)
  twistRad?: number; // Spanwise washout twist (radians)
}

/**
 * Evaluate a closed NACA-style supercritical airfoil profile at parameter s in [0, 1].
 * s=0 -> trailing edge, s=0.5 -> leading edge, s=1 -> trailing edge.
 */
export function sampleSupercriticalAirfoil(
  s: number,
  thicknessRatio: number,
  camber = 0.022
): { xNorm: number; yNorm: number } {
  const isUpper = s <= 0.5;
  // Cosine spacing concentrates vertices cleanly around the rounded leading edge
  const theta = (isUpper ? 1 - s * 2 : (s - 0.5) * 2) * Math.PI;
  const xc = 0.5 * (1 - Math.cos(theta)); // [0 at LE .. 1 at TE]

  // Standard NACA 4-digit thickness distribution (closed TE)
  const yt =
    5 *
    thicknessRatio *
    (0.2969 * Math.sqrt(Math.max(0, xc)) -
      0.126 * xc -
      0.3516 * xc * xc +
      0.2843 * xc * xc * xc -
      0.1036 * xc * xc * xc * xc);

  // Subtle supercritical camber (rear-loaded aft camber)
  const yc = camber * (4 * xc * (1 - xc) + 0.35 * Math.sin(Math.PI * xc * xc));
  const yNorm = isUpper ? yc + yt : yc - yt * 0.85;

  return { xNorm: xc, yNorm };
}

/**
 * Loft a smooth multi-station airfoil wing or tailplane into an indexed BufferGeometry.
 */
export function createLoftedWingGeometry(
  stations: AirfoilStation[],
  profilePoints = 24
): THREE.BufferGeometry {
  const numStations = stations.length;
  const ringVerts = profilePoints + 1;
  const totalVerts = numStations * ringVerts + 2; // +2 for root/tip end-cap centers

  const positions = new Float32Array(totalVerts * 3);
  const uvs = new Float32Array(totalVerts * 2);

  for (let si = 0; si < numStations; si++) {
    const st = stations[si];
    const twist = st.twistRad ?? 0;
    const cosT = Math.cos(twist);
    const sinT = Math.sin(twist);
    const uSpan = si / Math.max(1, numStations - 1);

    for (let pi = 0; pi < ringVerts; pi++) {
      const s = pi / profilePoints;
      const { xNorm, yNorm } = sampleSupercriticalAirfoil(
        s,
        st.thicknessRatio,
        st.camber ?? 0.022
      );
      const localZ = xNorm * st.chord;
      const localY = yNorm * st.chord;
      // Rotate chord around quarter-chord by twist
      const pivotZ = 0.25 * st.chord;
      const dz = localZ - pivotZ;
      const rotZ = dz * cosT - localY * sinT + pivotZ;
      const rotY = dz * sinT + localY * cosT;

      const vIdx = si * ringVerts + pi;
      positions[vIdx * 3] = st.spanX;
      positions[vIdx * 3 + 1] = st.y + rotY;
      positions[vIdx * 3 + 2] = st.leZ + rotZ;

      uvs[vIdx * 2] = uSpan;
      uvs[vIdx * 2 + 1] = s;
    }
  }

  const indices: number[] = [];
  const flipWinding =
    stations[stations.length - 1].spanX < stations[0].spanX;

  for (let si = 0; si < numStations - 1; si++) {
    const r0 = si * ringVerts;
    const r1 = (si + 1) * ringVerts;
    for (let pi = 0; pi < profilePoints; pi++) {
      const a = r0 + pi;
      const b = r0 + pi + 1;
      const c = r1 + pi;
      const d = r1 + pi + 1;
      if (flipWinding) {
        indices.push(a, b, c, b, d, c);
      } else {
        indices.push(a, c, b, b, c, d);
      }
    }
  }

  // Cap root and tip ends cleanly
  const capTipCenterIdx = numStations * ringVerts;
  const lastSt = stations[numStations - 1];
  positions[capTipCenterIdx * 3] = lastSt.spanX;
  positions[capTipCenterIdx * 3 + 1] = lastSt.y;
  positions[capTipCenterIdx * 3 + 2] = lastSt.leZ + lastSt.chord * 0.45;
  uvs[capTipCenterIdx * 2] = 1;
  uvs[capTipCenterIdx * 2 + 1] = 0.5;

  const tipRingStart = (numStations - 1) * ringVerts;
  for (let pi = 0; pi < profilePoints; pi++) {
    const a = tipRingStart + pi;
    const b = tipRingStart + pi + 1;
    if (flipWinding) {
      indices.push(a, capTipCenterIdx, b);
    } else {
      indices.push(a, b, capTipCenterIdx);
    }
  }

  const capRootCenterIdx = capTipCenterIdx + 1;
  const firstSt = stations[0];
  positions[capRootCenterIdx * 3] = firstSt.spanX;
  positions[capRootCenterIdx * 3 + 1] = firstSt.y;
  positions[capRootCenterIdx * 3 + 2] = firstSt.leZ + firstSt.chord * 0.45;
  uvs[capRootCenterIdx * 2] = 0;
  uvs[capRootCenterIdx * 2 + 1] = 0.5;

  for (let pi = 0; pi < profilePoints; pi++) {
    const a = pi;
    const b = pi + 1;
    if (flipWinding) {
      indices.push(a, b, capRootCenterIdx);
    } else {
      indices.push(a, capRootCenterIdx, b);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

export interface FuselageStation {
  z: number; // Longitudinal station (negative = nose, positive = tail)
  rx: number; // Half-width (meters)
  ryTop: number; // Upper lobe radius (meters)
  ryBot: number; // Lower lobe radius (meters)
  centerY: number; // Vertical centerline offset (nose droop / tail upsweep)
  upperFlatten?: number; // Subtle crown/cheek flattening [0..0.3]
}

/**
 * Loft an elliptical / double-bubble pressurized aircraft fuselage along Z.
 * Generates clean cylindrical UV coordinates:
 *   u = longitudinal [0 nose .. 1 tail]
 *   v = circumferential [0 bottom -> 0.25 right -> 0.5 top -> 0.75 left -> 1 bottom]
 */
export function createLoftedFuselageGeometry(
  stations: FuselageStation[],
  radialSegments = 36
): THREE.BufferGeometry {
  const numStations = stations.length;
  const ringVerts = radialSegments + 1;
  const totalVerts = numStations * ringVerts;

  const positions = new Float32Array(totalVerts * 3);
  const uvs = new Float32Array(totalVerts * 2);

  const zMin = stations[0].z;
  const zMax = stations[numStations - 1].z;
  const zLen = Math.max(0.01, zMax - zMin);

  for (let si = 0; si < numStations; si++) {
    const st = stations[si];
    const uLong = (st.z - zMin) / zLen;
    const flat = st.upperFlatten ?? 0;

    for (let ri = 0; ri <= radialSegments; ri++) {
      const vFrac = ri / radialSegments;
      // Angle starts at bottom (-Y) -> right (+X) -> top (+Y) -> left (-X) -> bottom
      const angle = vFrac * Math.PI * 2;
      const sinA = Math.sin(angle); // +1 at right (+X), -1 at left (-X)
      const cosA = -Math.cos(angle); // -1 at bottom, +1 at top

      const ry = cosA >= 0 ? st.ryTop : st.ryBot;
      let px = sinA * st.rx;
      let py = cosA * ry;

      // Subtle double-bubble waist pinching or cockpit brow sculpt
      if (flat > 0 && cosA > 0.15) {
        py *= 1.0 - flat * Math.pow(cosA, 2.0) * 0.45;
        px *= 1.0 + flat * 0.12 * (1 - cosA);
      }

      const idx = si * ringVerts + ri;
      positions[idx * 3] = px;
      positions[idx * 3 + 1] = st.centerY + py;
      positions[idx * 3 + 2] = st.z;

      uvs[idx * 2] = uLong;
      uvs[idx * 2 + 1] = vFrac;
    }
  }

  const indices: number[] = [];
  for (let si = 0; si < numStations - 1; si++) {
    const r0 = si * ringVerts;
    const r1 = (si + 1) * ringVerts;
    for (let ri = 0; ri < radialSegments; ri++) {
      const a = r0 + ri;
      const b = r0 + ri + 1;
      const c = r1 + ri;
      const d = r1 + ri + 1;
      indices.push(a, b, c, b, d, c);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Loft a swept vertical tail fin (airfoil cross-section along Y).
 */
export function createSweptTailFinGeometry(
  stations: Array<{
    y: number;
    leZ: number;
    chord: number;
    thicknessRatio: number;
  }>,
  profilePoints = 20
): THREE.BufferGeometry {
  const numStations = stations.length;
  const ringVerts = profilePoints + 1;
  const totalVerts = numStations * ringVerts + 1;

  const positions = new Float32Array(totalVerts * 3);
  const uvs = new Float32Array(totalVerts * 2);

  for (let si = 0; si < numStations; si++) {
    const st = stations[si];
    const uSpan = si / Math.max(1, numStations - 1);
    for (let pi = 0; pi < ringVerts; pi++) {
      const s = pi / profilePoints;
      const { xNorm, yNorm } = sampleSupercriticalAirfoil(s, st.thicknessRatio, 0.0);
      const idx = si * ringVerts + pi;
      positions[idx * 3] = yNorm * st.chord;
      positions[idx * 3 + 1] = st.y;
      positions[idx * 3 + 2] = st.leZ + xNorm * st.chord;
      uvs[idx * 2] = uSpan;
      uvs[idx * 2 + 1] = s;
    }
  }

  const indices: number[] = [];
  for (let si = 0; si < numStations - 1; si++) {
    const r0 = si * ringVerts;
    const r1 = (si + 1) * ringVerts;
    for (let pi = 0; pi < profilePoints; pi++) {
      const a = r0 + pi;
      const b = r0 + pi + 1;
      const c = r1 + pi;
      const d = r1 + pi + 1;
      indices.push(a, c, b, b, c, d);
    }
  }

  // Cap top tip
  const capIdx = numStations * ringVerts;
  const topSt = stations[numStations - 1];
  positions[capIdx * 3] = 0;
  positions[capIdx * 3 + 1] = topSt.y;
  positions[capIdx * 3 + 2] = topSt.leZ + topSt.chord * 0.48;
  uvs[capIdx * 2] = 1;
  uvs[capIdx * 2 + 1] = 0.5;
  const topStart = (numStations - 1) * ringVerts;
  for (let pi = 0; pi < profilePoints; pi++) {
    indices.push(topStart + pi, topStart + pi + 1, capIdx);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}
