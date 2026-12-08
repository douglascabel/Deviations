import { useMemo } from 'react';
import { Text } from '@react-three/drei';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import signFont from '@fontsource/jost/files/jost-latin-600-normal.woff?url';
import { BALCONY, FLIGHT_TUBE, FLOOR_Y, SHELL_HALF_WIDTH, wallZ } from './layout';

/*
 * Hall furnishings, in the TWA idiom:
 *  - a sculpted information desk under the board: a stadium-shaped white counter on a recessed
 *    toe-kick, with a red counter top, two screens and brass lettering;
 *  - low pedestal benches with red cushions along the curved glass, each turned to follow the wall;
 *  - planters beside the corner piers;
 *  - gate signs on the balcony parapets, above the flight-tube portals.
 * Positions were checked against the lounges, piers and glass (see layout.ts). Each piece is
 * merged per material.
 */

const DESK = { x: 0, z: -4.6, halfLength: 1.9, radius: 0.75, height: 1.05 };

function stadium(halfLength: number, radius: number): THREE.Shape {
  const shape = new THREE.Shape();
  shape.moveTo(-halfLength, -radius);
  shape.lineTo(halfLength, -radius);
  shape.absarc(halfLength, 0, radius, -Math.PI / 2, Math.PI / 2, false);
  shape.lineTo(-halfLength, radius);
  shape.absarc(-halfLength, 0, radius, Math.PI / 2, (Math.PI * 3) / 2, false);
  return shape;
}

function ring(halfLength: number, radius: number, wall: number): THREE.Shape {
  const outer = stadium(halfLength, radius);
  const inner = stadium(halfLength - wall * 0.2, radius - wall);
  outer.holes.push(new THREE.Path(inner.getPoints(48).reverse()));
  return outer;
}

/** Extrude a plan shape upward from `y0` by `height`, with rounded edges. */
function extrudeUp(shape: THREE.Shape, y0: number, height: number, bevel: number): THREE.BufferGeometry {
  return new THREE.ExtrudeGeometry(shape, {
    depth: height - bevel * 2,
    bevelEnabled: bevel > 0,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 4,
    curveSegments: 32,
  })
    .rotateX(-Math.PI / 2)
    .translate(0, y0 + bevel, 0);
}

function merge(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const flat = parts.map((part) => (part.index ? part.toNonIndexed() : part));
  const names = Object.keys(flat[0].attributes).filter((name) => flat.every((part) => name in part.attributes));
  for (const part of flat) for (const name of Object.keys(part.attributes)) if (!names.includes(name)) part.deleteAttribute(name);
  const merged = mergeGeometries(flat);
  if (!merged) throw new Error('Unable to merge furnishing geometry.');
  return merged;
}

/** A bench: two flared pedestals, a slim seat frame and a red cushion. Local x is its length. */
function makeBench(length: number) {
  const pedestal = new THREE.LatheGeometry(
    [
      [0.001, 0],
      [0.2, 0],
      [0.18, 0.03],
      [0.07, 0.12],
      [0.06, 0.3],
      [0.14, 0.36],
      [0.001, 0.36],
    ].map(([r, y]) => new THREE.Vector2(r, y)),
    24,
  );
  const white = merge([
    pedestal.clone().translate(-length * 0.32, 0, 0),
    pedestal.clone().translate(length * 0.32, 0, 0),
    new THREE.BoxGeometry(length, 0.06, 0.66).translate(0, 0.38, 0),
  ]);
  const cushion = extrudeUp(stadium(length / 2 - 0.3, 0.3), 0.41, 0.1, 0.04);
  return { white, cushion };
}

export default function Furnishings() {
  const resources = useMemo(() => {
    const desk = {
      toe: extrudeUp(stadium(DESK.halfLength - 0.06, DESK.radius - 0.06), 0, 0.12, 0),
      body: extrudeUp(ring(DESK.halfLength, DESK.radius, 0.22), 0.12, DESK.height - 0.12, 0.05),
      top: extrudeUp(ring(DESK.halfLength + 0.04, DESK.radius + 0.04, 0.32), DESK.height, 0.05, 0.015),
      screens: merge(
        [-0.8, 0.8].map((x) =>
          new THREE.BoxGeometry(0.42, 0.28, 0.03).rotateX(-0.25).translate(x, DESK.height + 0.2, -DESK.radius + 0.36),
        ),
      ),
    };
    const bench = makeBench(3.2);
    const benches = [-11, -5.5, 5.5, 11].map((x) => {
      const slope = (2 * x * 2.3) / 14 ** 2; // derivative of wallZ
      return { x, z: wallZ(x) + 1.7, yaw: -Math.atan(slope) };
    });
    const planterGeometry = new THREE.CylinderGeometry(0.62, 0.48, 0.7, 32).translate(0, 0.35, 0);
    const shrub = merge([
      new THREE.IcosahedronGeometry(0.55, 1).translate(0, 1.05, 0),
      new THREE.IcosahedronGeometry(0.4, 1).translate(0.3, 1.25, 0.15),
      new THREE.IcosahedronGeometry(0.38, 1).translate(-0.28, 1.2, -0.1),
    ]);
    return {
      desk,
      bench,
      benches,
      planterGeometry,
      shrub,
      materials: {
        lacquer: new THREE.MeshPhysicalMaterial({ color: '#F4F2EC', roughness: 0.25, clearcoat: 0.6, clearcoatRoughness: 0.15 }),
        toe: new THREE.MeshStandardMaterial({ color: '#2A2526', roughness: 0.8 }),
        counter: new THREE.MeshPhysicalMaterial({ color: '#A3192A', roughness: 0.35, clearcoat: 0.8, clearcoatRoughness: 0.12 }),
        screen: new THREE.MeshStandardMaterial({ color: '#0E1216', roughness: 0.2, metalness: 0.3, emissive: '#1B2A33', emissiveIntensity: 0.6 }),
        cushion: new THREE.MeshPhysicalMaterial({ color: '#B51E30', roughness: 0.8, sheen: 1, sheenColor: new THREE.Color('#FF6B78'), sheenRoughness: 0.5 }),
        planter: new THREE.MeshStandardMaterial({ color: '#EFEDE6', roughness: 0.5 }),
        leaves: new THREE.MeshStandardMaterial({ color: '#3E5A2E', roughness: 0.85, flatShading: true }),
      },
    };
  }, []);
  const { desk, bench, benches, planterGeometry, shrub, materials: m } = resources;

  const portalCentreZ = (FLIGHT_TUBE.z0 + FLIGHT_TUBE.z1) / 2;
  const parapetX = SHELL_HALF_WIDTH - BALCONY.depth - 0.1;
  const signZ = Math.max(BALCONY.z0 + 2.2, portalCentreZ);

  return (
    <group position={[0, FLOOR_Y, 0]}>
      {/* Information desk under the board. */}
      <group position={[DESK.x, 0, DESK.z]}>
        <mesh geometry={desk.toe} material={m.toe} receiveShadow />
        <mesh geometry={desk.body} material={m.lacquer} castShadow receiveShadow />
        <mesh geometry={desk.top} material={m.counter} castShadow receiveShadow />
        <mesh geometry={desk.screens} material={m.screen} />
        <Text
          font={signFont}
          position={[0, 0.66, DESK.radius + 0.012]}
          fontSize={0.13}
          letterSpacing={0.32}
          color="#B08D4A"
          anchorX="center"
          anchorY="middle"
        >
          INFORMATION
        </Text>
      </group>

      {/* Benches along the glass, following its curve. */}
      {benches.map(({ x, z, yaw }) => (
        <group key={x} position={[x, 0, z]} rotation={[0, yaw, 0]}>
          <mesh geometry={bench.white} material={m.lacquer} castShadow receiveShadow />
          <mesh geometry={bench.cushion} material={m.cushion} castShadow receiveShadow />
        </group>
      ))}

      {/* Planters beside the corner piers. */}
      {[-1, 1].map((side) => (
        <group key={side} position={[side * 14.2, 0, -4.2]}>
          <mesh geometry={planterGeometry} material={m.planter} castShadow receiveShadow />
          <mesh geometry={shrub} material={m.leaves} castShadow />
        </group>
      ))}

      {/* Gate signs on the balcony parapets, above the flight-tube portals. */}
      {[
        { side: -1, label: 'GATES 1 – 7' },
        { side: 1, label: 'GATES 8 – 14' },
      ].map(({ side, label }) => (
        <Text
          key={side}
          font={signFont}
          position={[side * parapetX, BALCONY.deckHeight + 0.45, signZ]}
          rotation={[0, (-side * Math.PI) / 2, 0]}
          fontSize={0.36}
          letterSpacing={0.18}
          color="#A3192A"
          anchorX="center"
          anchorY="middle"
        >
          {label}
        </Text>
      ))}
    </group>
  );
}
