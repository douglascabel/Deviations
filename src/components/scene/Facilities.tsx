import { useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import Airliner from './Airliner';

/*
 * The airfield beyond the apron, sized to be read at a distance through the glass:
 *  - a runway with centreline and edge lights, with one jet taking off and one landing on a loop;
 *  - an arched maintenance hangar with its doors part open and a lit interior holding a tail fin;
 *  - a sawtooth-roofed cargo warehouse with loading docks, ULD containers and a working forklift;
 *  - floodlight masts and the control tower.
 * Static structures are merged per material, so each building is a handful of draw calls.
 */

export const RUNWAY_Z = -300;

function merge(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const merged = mergeGeometries(parts.map((part) => (part.index ? part.toNonIndexed() : part)));
  if (!merged) throw new Error('Unable to merge facility geometry.');
  return merged;
}

const box = (w: number, h: number, d: number, x: number, y: number, z: number) =>
  new THREE.BoxGeometry(w, h, d).translate(x, y, z);

function useFacilityResources() {
  return useMemo(() => {
    const cladding = new THREE.MeshStandardMaterial({ color: '#C9CCC8', roughness: 0.75, metalness: 0.25, side: THREE.DoubleSide });
    const roof = new THREE.MeshStandardMaterial({ color: '#9EA3A3', roughness: 0.6, metalness: 0.4, side: THREE.DoubleSide });
    const dark = new THREE.MeshStandardMaterial({ color: '#2A2E31', roughness: 0.9 });
    const interior = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.25, 1.12, 0.92), toneMapped: false });
    const accent = new THREE.MeshStandardMaterial({ color: '#B3202E', roughness: 0.5 });
    const lamp = new THREE.MeshBasicMaterial({ color: new THREE.Color(2.2, 2.1, 1.8), toneMapped: false });
    const edgeLight = new THREE.MeshBasicMaterial({ color: new THREE.Color(2.0, 1.9, 1.5), toneMapped: false });
    const runway = new THREE.MeshStandardMaterial({ color: '#4E5250', roughness: 0.95 });
    const paint = new THREE.MeshStandardMaterial({ color: '#E8E8E2', roughness: 0.8 });
    const uld = new THREE.MeshStandardMaterial({ color: '#B8BDC0', roughness: 0.5, metalness: 0.6 });
    const forklift = new THREE.MeshStandardMaterial({ color: '#E2B11E', roughness: 0.5 });

    // Maintenance hangar: barrel-vaulted roof over a 96 x 56 m floor, open toward the apron (+z).
    const vault = new THREE.CylinderGeometry(48, 48, 56, 40, 1, true, -Math.PI / 2, Math.PI)
      .rotateX(Math.PI / 2)
      .scale(1, 0.42, 1)
      .translate(0, 16, 0);
    const hangarWalls = merge([
      box(96, 16, 1, 0, 8, -28), // back wall
      box(1, 16, 56, -48, 8, 0),
      box(1, 16, 56, 48, 8, 0),
      box(20, 16, 1, -38, 8, 28.2), // door panels slid to each side
      box(20, 16, 1, 38, 8, 28.2),
      box(96, 4, 1.2, 0, 18, 28.2), // door header
      // Gable ends closing the arched roof, front (above the header) and back.
      new THREE.CircleGeometry(48, 40, 0, Math.PI).scale(1, 0.42, 1).translate(0, 16, 28.2),
      new THREE.CircleGeometry(48, 40, 0, Math.PI).scale(1, 0.42, 1).translate(0, 16, -28),
    ]);
    const hangarAccent = box(96, 1.2, 1.4, 0, 20.6, 28.3);
    const hangarInterior = merge([
      new THREE.PlaneGeometry(94, 15.5).translate(0, 7.9, -27.4), // lit back wall, seen through the doors
      new THREE.PlaneGeometry(96, 56).rotateX(-Math.PI / 2).translate(0, 0.05, 0),
    ]);
    // A tail fin visible through the doors.
    const tailShape = new THREE.Shape([new THREE.Vector2(0, 0), new THREE.Vector2(5.5, 7.5), new THREE.Vector2(8, 7.5), new THREE.Vector2(8.5, 0)]);
    const tail = new THREE.ExtrudeGeometry(tailShape, { depth: 0.4, bevelEnabled: false }).translate(-4, 7, 20);

    // Cargo warehouse: a long shed with a sawtooth roof and a row of loading docks.
    const shed = box(120, 12, 40, 0, 6, 0);
    const teeth = merge(
      Array.from({ length: 10 }, (_, index) => {
        const shape = new THREE.Shape([new THREE.Vector2(0, 0), new THREE.Vector2(12, 0), new THREE.Vector2(12, 4)]);
        return new THREE.ExtrudeGeometry(shape, { depth: 40, bevelEnabled: false }).translate(-60 + index * 12, 12, -20);
      }),
    );
    const docks = merge(Array.from({ length: 8 }, (_, index) => box(6, 5, 0.4, -49 + index * 14, 2.5, 20.1)));
    const litDocks = merge([2, 5].map((index) => new THREE.PlaneGeometry(5.6, 4.6).translate(-49 + index * 14, 2.5, 20.35)));
    const ulds = merge(
      Array.from({ length: 14 }, (_, index) =>
        box(3.2, 2.6, 2.4, -42 + (index % 7) * 4, 1.3, 27 + Math.floor(index / 7) * 3.4),
      ),
    );

    // Floodlight masts around the apron.
    const mastGeometry = merge([new THREE.CylinderGeometry(0.35, 0.6, 30, 10).translate(0, 15, 0), box(5, 1.6, 1.2, 0, 30.8, 0)]);
    const mastLamp = new THREE.PlaneGeometry(4.6, 1.2).translate(0, 30.8, 0.62);

    // Runway: asphalt strip with centreline dashes and edge lights.
    const runwayStrip = new THREE.PlaneGeometry(1600, 46).rotateX(-Math.PI / 2);
    const centreline = merge(
      Array.from({ length: 53 }, (_, index) => new THREE.PlaneGeometry(18, 0.9).rotateX(-Math.PI / 2).translate(-780 + index * 30, 0.02, 0)),
    );
    const edgeLights = merge(
      Array.from({ length: 81 }, (_, index) =>
        [-1, 1].map((side) => new THREE.SphereGeometry(0.35, 6, 4).translate(-800 + index * 20, 0.4, side * 24)),
      ).flat(),
    );

    // Control tower.
    const tower = merge([new THREE.CylinderGeometry(3, 4.2, 40, 16).translate(0, 20, 0), new THREE.CylinderGeometry(8, 7, 1.2, 20).translate(0, 40.6, 0)]);
    const towerCab = new THREE.CylinderGeometry(7.4, 6.4, 5, 20, 1, true).translate(0, 43.6, 0);
    const towerRoof = new THREE.CylinderGeometry(4, 7.8, 1.6, 20).translate(0, 46.9, 0);

    return {
      materials: { cladding, roof, dark, interior, accent, lamp, edgeLight, runway, paint, uld, forklift },
      geometries: { vault, hangarWalls, hangarAccent, hangarInterior, tail, shed, teeth, docks, litDocks, ulds, mastGeometry, mastLamp, runwayStrip, centreline, edgeLights, tower, towerCab, towerRoof },
    };
  }, []);
}

/** A forklift shuttling containers between the stack and an open dock. */
function Forklift({ material }: { material: THREE.Material }) {
  const group = useRef<THREE.Group>(null);
  const load = useRef<THREE.Mesh>(null);
  const geometry = useMemo(
    () => merge([box(3, 1.4, 1.6, 0, 1.0, 0), box(0.2, 3.2, 1.4, 1.7, 1.9, 0), box(1.2, 0.12, 1.2, 2.4, 0.5, 0), box(1.2, 0.12, 0.12, -0.3, 2.6, 0)]),
    [],
  );
  useFrame(({ clock }) => {
    if (!group.current) return;
    // 24 s loop: drive from the stack to the dock (carrying), back (empty), with pauses.
    const t = clock.elapsedTime % 24;
    const out = THREE.MathUtils.smoothstep(t, 1, 8);
    const back = THREE.MathUtils.smoothstep(t, 13, 20);
    const progress = out - back;
    group.current.position.set(-12 + progress * 24, 0, 29);
    group.current.rotation.y = t > 10.5 && t < 21 ? Math.PI : 0;
    if (load.current) load.current.visible = t < 10.5;
  });
  return (
    <group ref={group}>
      <mesh geometry={geometry} material={material} />
      <mesh ref={load} position={[2.4, 1.7, 0]}>
        <boxGeometry args={[2.4, 2.2, 2]} />
        <meshStandardMaterial color="#B8BDC0" roughness={0.5} metalness={0.6} />
      </mesh>
    </group>
  );
}

/**
 * One jet using the runway on a 110 s loop: a take-off roll and climb-out toward -x, a gap, then a
 * landing in the same direction with touchdown, roll-out and turn-off.
 */
function RunwayTraffic({ apronY }: { apronY: number }) {
  const plane = useRef<THREE.Group>(null);
  useFrame(({ clock }) => {
    const node = plane.current;
    if (!node) return;
    const t = clock.elapsedTime % 110;
    let x = 0;
    let y = 0;
    let pitch = 0;
    let visible = true;
    if (t < 26) {
      // Take-off roll: constant acceleration over 620 m.
      const a = (2 * 620) / 26 ** 2;
      x = 300 - 0.5 * a * t * t;
    } else if (t < 46) {
      // Rotate and climb out at take-off speed.
      const v = ((2 * 620) / 26 ** 2) * 26;
      const s = t - 26;
      x = 300 - 620 - v * s;
      y = 7 * s + 0.4 * s * s;
      pitch = Math.min(0.2, s * 0.08);
    } else if (t < 56) {
      visible = false;
    } else if (t < 84) {
      // Approach on a shallow glide path, touching down at x = 120.
      const s = t - 56;
      x = 120 + 75 * (28 - s);
      y = (28 - s) * 3.4;
      pitch = 0.06;
    } else if (t < 104) {
      // Roll-out: decelerate from 75 m/s to a stop over 750 m.
      const s = t - 84;
      x = 120 - (75 * s - (75 / 40) * s * s);
      pitch = s < 1.5 ? 0.06 * (1 - s / 1.5) : 0;
    } else {
      visible = false;
    }
    node.visible = visible;
    node.position.set(x, apronY + y, RUNWAY_Z);
    // Nose points to -x; nose-up pitch is a negative rotation about z.
    node.rotation.set(0, 0, -pitch);
  });
  return (
    <group ref={plane}>
      <Airliner lights />
    </group>
  );
}

export default function Facilities({ apronY }: { apronY: number }) {
  const { materials: m, geometries: g } = useFacilityResources();
  return (
    <group>
      {/* Runway and its traffic. */}
      <group position={[0, apronY + 0.03, RUNWAY_Z]}>
        <mesh geometry={g.runwayStrip} material={m.runway} receiveShadow />
        <mesh geometry={g.centreline} material={m.paint} />
        <mesh geometry={g.edgeLights} material={m.edgeLight} />
      </group>
      <RunwayTraffic apronY={apronY} />

      {/* Maintenance hangar, west of the apron, doors open toward the terminal. */}
      <group position={[-150, apronY, -210]} rotation={[0, 0.35, 0]}>
        <mesh geometry={g.vault} material={m.roof} />
        <mesh geometry={g.hangarWalls} material={m.cladding} />
        <mesh geometry={g.hangarAccent} material={m.accent} />
        <mesh geometry={g.hangarInterior} material={m.interior} />
        <mesh geometry={g.tail} material={m.accent} />
      </group>

      {/* Cargo warehouse, east of the apron, with docks, containers and a forklift. */}
      <group position={[150, apronY, -205]} rotation={[0, -0.3, 0]}>
        <mesh geometry={g.shed} material={m.cladding} />
        <mesh geometry={g.teeth} material={m.roof} />
        <mesh geometry={g.docks} material={m.dark} />
        <mesh geometry={g.litDocks} material={m.interior} />
        <mesh geometry={g.ulds} material={m.uld} />
        <Forklift material={m.forklift} />
      </group>

      {/* Floodlight masts. */}
      {[
        [-75, -55],
        [75, -60],
        [-20, -118],
        [110, -130],
      ].map(([x, z]) => (
        <group key={`${x}:${z}`} position={[x, apronY, z]} rotation={[0, Math.atan2(-x, 30 - z), 0]}>
          <mesh geometry={g.mastGeometry} material={m.roof} />
          <mesh geometry={g.mastLamp} material={m.lamp} />
        </group>
      ))}

      {/* Control tower. */}
      <group position={[-235, apronY, -345]}>
        <mesh geometry={g.tower} material={m.cladding} />
        <mesh geometry={g.towerCab}>
          <meshStandardMaterial color="#5E7B86" roughness={0.1} metalness={0.6} side={THREE.DoubleSide} />
        </mesh>
        <mesh geometry={g.towerRoof} material={m.dark} />
      </group>
    </group>
  );
}
