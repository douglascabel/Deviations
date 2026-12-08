import { useMemo } from 'react';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { addMacroVariation, makeAsphalt, makeGrass, makeSlabs } from './textures';

/*
 * The airfield surface, laid out in world coordinates (the apron level is `y`):
 *  - mown grass everywhere that is not paved;
 *  - the concrete apron in front of the terminal, with service-road lanes and a red equipment line;
 *  - an asphalt taxiway (z = -150) with connectors, and pads under the hangar and the warehouse;
 *  - the runway (z = RUNWAY_Z) with edge stripes, centreline, aiming-point and touchdown markings;
 *  - lead-in lines and stop bars for both parked jets, derived from their actual parking positions.
 * Paint sits a few centimetres up with polygon offset, so it never shimmers against the paving.
 * Large surfaces get world-space macro variation so their textures never visibly repeat.
 */

export const TAXIWAY_Z = -150;
const TAXIWAY_WIDTH = 26;
const RUNWAY_WIDTH = 46;

/** Parked jets as placed in Exterior.tsx: [x, z, heading]. */
export const STANDS: [number, number, number][] = [
  [-34, -62, -0.95],
  [38, -78, -2.3],
];

/** A flat ribbon following a curve, lying on the ground. */
function ribbon(points: THREE.Vector3[], width: number, segments = 64): THREE.BufferGeometry {
  const curve = new THREE.CatmullRomCurve3(points, false, 'centripetal');
  const positions: number[] = [];
  const indices: number[] = [];
  const tangent = new THREE.Vector3();
  const side = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  for (let i = 0; i <= segments; i += 1) {
    const point = curve.getPointAt(i / segments);
    curve.getTangentAt(i / segments, tangent);
    side.crossVectors(up, tangent).normalize().multiplyScalar(width / 2);
    positions.push(point.x + side.x, 0, point.z + side.z, point.x - side.x, 0, point.z - side.z);
  }
  for (let i = 0; i < segments; i += 1) {
    const a = i * 2;
    indices.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

/** A flat rectangle on the ground: centre (x, z), size along x and z, optional yaw. */
function patch(x: number, z: number, sx: number, sz: number, yaw = 0): THREE.BufferGeometry {
  return new THREE.PlaneGeometry(sx, sz).rotateX(-Math.PI / 2).rotateY(yaw).translate(x, 0, z);
}

/** Dashed line along x at a given z. */
function dashes(z: number, x0: number, x1: number, dash: number, gap: number, width: number): THREE.BufferGeometry[] {
  const parts: THREE.BufferGeometry[] = [];
  for (let x = x0; x < x1; x += dash + gap) parts.push(patch(x + dash / 2, z, dash, width));
  return parts;
}

function merge(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const flat = parts.map((part) => (part.index ? part.toNonIndexed() : part));
  // Keep only the attributes every part has (paint ribbons carry no UVs, and need none).
  const shared = Object.keys(flat[0].attributes).filter((name) => flat.every((part) => name in part.attributes));
  for (const part of flat) {
    for (const name of Object.keys(part.attributes)) if (!shared.includes(name)) part.deleteAttribute(name);
  }
  const merged = mergeGeometries(flat);
  if (!merged) throw new Error('Unable to merge ground geometry.');
  return merged;
}

/** World-space UVs (metres / tile) so textures keep a true scale on every patch. */
function worldUv(geometry: THREE.BufferGeometry, tile: number): THREE.BufferGeometry {
  const position = geometry.attributes.position;
  const uv = new Float32Array(position.count * 2);
  for (let i = 0; i < position.count; i += 1) {
    uv[i * 2] = position.getX(i) / tile;
    uv[i * 2 + 1] = position.getZ(i) / tile;
  }
  geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return geometry;
}

/** Lead-in line for a stand: along the aircraft's axis from the nose-gear stop bar, then a turn onto the taxiway. */
function leadIn([x, z, heading]: [number, number, number]): { line: THREE.BufferGeometry; stopBar: THREE.BufferGeometry } {
  // Aircraft frame: nose toward local -x. World direction of the nose and nose-gear position.
  const nose = new THREE.Vector3(-Math.cos(heading), 0, Math.sin(heading));
  const gear = new THREE.Vector3(x, 0, z).addScaledVector(nose, 18.4);
  const ahead = gear.clone().addScaledVector(nose, 25);
  const toward = Math.sign(nose.x) || 1;
  const line = ribbon(
    [
      gear.clone().addScaledVector(nose, -26), // runs back under the aircraft to the tail
      gear,
      ahead,
      new THREE.Vector3(ahead.x + toward * 14, 0, (ahead.z + TAXIWAY_Z) / 2 - 4),
      new THREE.Vector3(ahead.x + toward * 40, 0, TAXIWAY_Z + 1),
      new THREE.Vector3(ahead.x + toward * 70, 0, TAXIWAY_Z),
    ],
    0.3,
    96,
  );
  const stopBar = patch(gear.x, gear.z, 6, 0.45, Math.atan2(nose.x, nose.z));
  return { line, stopBar };
}

export default function Ground({ y, runwayZ }: { y: number; runwayZ: number }) {
  const resources = useMemo(() => {
    const pbr = (set: ReturnType<typeof makeSlabs>, roughness: number, scale: number, strength: number) =>
      addMacroVariation(
        new THREE.MeshStandardMaterial({ map: set.map, normalMap: set.normalMap, roughnessMap: set.roughnessMap, roughness }),
        scale,
        strength,
      );
    const concrete = pbr(makeSlabs([1, 1]), 1, 1 / 45, 0.3);
    const grass = pbr(makeGrass([1, 1]), 1, 1 / 70, 0.45);
    const asphalt = pbr(makeAsphalt([1, 1]), 1, 1 / 55, 0.25);
    const paint = (color: string) =>
      new THREE.MeshStandardMaterial({ color, roughness: 0.75, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });

    const grassField = worldUv(patch(0, -300, 3000, 1400), 9);
    const apron = worldUv(merge([
      patch(0, -66, 520, 124), // terminal apron
      patch(-150, -205, 130, 120, 0.35), // hangar pad
      patch(150, -200, 160, 100, -0.3), // warehouse pad
    ]), 20);
    const taxiway = worldUv(merge([
      patch(0, TAXIWAY_Z, 1800, TAXIWAY_WIDTH),
      ...[-120, 0, 120].map((x) => patch(x, -132.5, 24, 10)), // connectors from the apron
      patch(0, runwayZ, 1700, RUNWAY_WIDTH), // runway
      ...[-260, 260].map((x) => patch(x, (TAXIWAY_Z + runwayZ) / 2, 24, runwayZ - TAXIWAY_Z + 2)), // runway exits
    ]), 6);

    const stands = STANDS.map(leadIn);
    const yellow = merge([
      patch(0, TAXIWAY_Z, 1800, 0.3), // taxiway centreline
      patch(0, TAXIWAY_Z - TAXIWAY_WIDTH / 2 + 0.6, 1800, 0.15),
      patch(0, TAXIWAY_Z - TAXIWAY_WIDTH / 2 + 0.9, 1800, 0.15),
      patch(0, TAXIWAY_Z + TAXIWAY_WIDTH / 2 - 0.6, 1800, 0.15),
      patch(0, TAXIWAY_Z + TAXIWAY_WIDTH / 2 - 0.9, 1800, 0.15),
      ...stands.flatMap(({ line, stopBar }) => [line, stopBar]),
    ]);
    const white = merge([
      // Service road lanes along the terminal.
      ...dashes(-14, -250, 250, 3, 3, 0.15),
      patch(0, -20, 500, 0.15),
      // Runway: edge stripes, centreline dashes, aiming points and touchdown-zone bars.
      patch(0, runwayZ - RUNWAY_WIDTH / 2 + 1, 1700, 0.9),
      patch(0, runwayZ + RUNWAY_WIDTH / 2 - 1, 1700, 0.9),
      ...dashes(runwayZ, -840, 840, 30, 20, 0.9),
      ...[-1, 1].flatMap((side) => [
        patch(150, runwayZ + side * 9, 45, 9),
        ...[260, 300, 340].flatMap((x) => [patch(x, runwayZ + side * 6, 22, 1.8), patch(x, runwayZ + side * 9.5, 22, 1.8)]),
        ...[-180, -220].map((x) => patch(x, runwayZ + side * 7.5, 22, 1.8)),
      ]),
    ]);
    const red = merge([patch(0, -24, 500, 0.25)]);

    return {
      materials: { concrete, grass, asphalt, yellow: paint('#E3B23C'), white: paint('#EDEDE6'), red: paint('#B3262E') },
      geometries: { grassField, apron, taxiway, yellow, white, red },
    };
  }, [runwayZ]);
  const { materials: m, geometries: g } = resources;

  return (
    <group position={[0, y, 0]}>
      <mesh geometry={g.grassField} material={m.grass} position={[0, -0.06, 0]} receiveShadow />
      <mesh geometry={g.apron} material={m.concrete} receiveShadow />
      <mesh geometry={g.taxiway} material={m.asphalt} position={[0, 0.02, 0]} receiveShadow />
      <mesh geometry={g.yellow} material={m.yellow} position={[0, 0.05, 0]} receiveShadow />
      <mesh geometry={g.white} material={m.white} position={[0, 0.05, 0]} receiveShadow />
      <mesh geometry={g.red} material={m.red} position={[0, 0.05, 0]} receiveShadow />
    </group>
  );
}
