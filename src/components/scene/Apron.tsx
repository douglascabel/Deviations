import { useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { SERVICE_POINTS } from './Airliner';
import { BeltLoader, Cart, CateringBase, CateringBox, FuelTruck, PowerUnit, Pushback, Scissor, Tug, makeCrewGeometry } from './Vehicles';

/*
 * Ground handling around a parked aircraft, in the aircraft's local frame (nose toward -x, right
 * wing toward +z, ground at y = 0). Positions were checked against the airframe: the belt loader
 * sits ahead of the wing at the forward cargo door, the baggage train's route stays ahead of the
 * engines, the fuel truck parks behind the right wing's trailing edge, and the catering truck
 * stays inboard of the tailplane.
 *
 * A turnaround cycle (TURN seconds) plays out continuously, offset per aircraft:
 *  - the baggage train drives in, waits beside the belt loader while bags ride up the belt, and leaves;
 *  - the catering truck's box rises to the rear door, stays, and lowers;
 *  - the fuel truck stands under the wing with its hose connected;
 *  - ground crew move about the belt loader, and every vehicle has a flashing amber beacon.
 *
 * Vehicles come from Vehicles.tsx (detailed models merged per material). One useFrame drives the
 * whole turnaround. Only parked vehicles cast into the sun's shadow map (it is rendered once);
 * moving ones keep soft contact shadows.
 */

const TURN = 96;

/** Shared geometry and materials for every turnaround in the scene. */
function makeKit() {
  const amber = [0, 1, 2].map(() => new THREE.MeshBasicMaterial({ color: new THREE.Color(2.4, 1.2, 0.1), toneMapped: false }));
  const blob = (() => {
    const canvas = document.createElement('canvas');
    canvas.width = 64;
    canvas.height = 64;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Unable to draw a shadow blob.');
    const gradient = context.createRadialGradient(32, 32, 4, 32, 32, 32);
    gradient.addColorStop(0, 'rgba(0,0,0,0.55)');
    gradient.addColorStop(1, 'rgba(0,0,0,0)');
    context.fillStyle = gradient;
    context.fillRect(0, 0, 64, 64);
    const texture = new THREE.CanvasTexture(canvas);
    return new THREE.MeshBasicMaterial({ map: texture, transparent: true, depthWrite: false });
  })();

  return {
    materials: {
      bag: new THREE.MeshStandardMaterial({ color: '#3B4A5E', roughness: 0.8 }),
      hose: new THREE.MeshStandardMaterial({ color: '#202020', roughness: 0.6 }),
      amber,
      blob,
    },
    beacon: new THREE.CylinderGeometry(0.14, 0.14, 0.2, 10),
    bag: new THREE.BoxGeometry(0.7, 0.35, 0.5),
    blob: new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2).translate(0, 0.03, 0),
  };
}

type Kit = ReturnType<typeof makeKit>;
let sharedKit: Kit | null = null;
const kit = () => (sharedKit ??= makeKit());

/** Closed route for the baggage train; the train waits beside the belt loader at STOP_INDEX. */
const ROUTE = new THREE.CatmullRomCurve3(
  [
    [-70, 0, 45],
    [-40, 0, 13],
    [-24, 0, 12],
    [-9.5, 0, 12.4],
    [-4, 0, 18],
    [-10, 0, 32],
    [-40, 0, 50],
  ].map(([x, y, z]) => new THREE.Vector3(x, y, z)),
  true,
  'catmullrom',
  0.3,
);
const ROUTE_LENGTH = ROUTE.getLength();
/** Arc length at which the tug stops, so the carts line up beside the belt loader. */
const STOP_U = (() => {
  // Find the route parameter closest to the stop point.
  const stop = new THREE.Vector3(-9.5, 0, 12.4);
  let best = 0;
  let distance = Infinity;
  for (let i = 0; i <= 400; i += 1) {
    const u = i / 400;
    const d = ROUTE.getPointAt(u).distanceTo(stop);
    if (d < distance) {
      distance = d;
      best = u;
    }
  }
  return best;
})();
const TRAIN_SPEED = 4.5; // m/s
const CART_SPACING = 3.4;
const CARTS = 3;
const DWELL = 34; // seconds parked at the belt loader

/** Arc-length position of the tug at time t within the cycle, including the dwell. */
function tugU(t: number): { u: number; loading: boolean } {
  const driveTime = ROUTE_LENGTH / TRAIN_SPEED;
  const cycle = driveTime + DWELL;
  const local = ((t % cycle) + cycle) % cycle;
  const arriveAt = STOP_U * driveTime;
  if (local < arriveAt) return { u: local / driveTime, loading: false };
  if (local < arriveAt + DWELL) return { u: STOP_U, loading: true };
  return { u: (local - DWELL) / driveTime, loading: false };
}

const tangent = new THREE.Vector3();
const point = new THREE.Vector3();

function placeOnRoute(object: THREE.Object3D, u: number) {
  const wrapped = ((u % 1) + 1) % 1;
  ROUTE.getPointAt(wrapped, point);
  ROUTE.getTangentAt(wrapped, tangent);
  object.position.copy(point);
  object.rotation.set(0, Math.atan2(-tangent.z, tangent.x), 0);
}

function Beacon({ y, index = 0, x = 0 }: { y: number; index?: number; x?: number }) {
  const parts = kit();
  return <mesh geometry={parts.beacon} material={parts.materials.amber[index % 3]} position={[x, y, 0]} />;
}

function Blob({ length, width }: { length: number; width: number }) {
  const parts = kit();
  return <mesh geometry={parts.blob} material={parts.materials.blob} scale={[length * 1.3, 1, width * 1.6]} renderOrder={1} />;
}

export function Turnaround({ offset = 0 }: { offset?: number }) {
  const parts = kit();
  const { materials: m } = parts;
  const tug = useRef<THREE.Group>(null);
  const carts = useRef<(THREE.Group | null)[]>([]);
  const bags = useRef<THREE.InstancedMesh>(null);
  const cateringBox = useRef<THREE.Group>(null);
  const scissor = useRef<THREE.Group>(null);
  const crew = useRef<(THREE.InstancedMesh | null)[]>([]);
  const crewGeometry = useMemo(makeCrewGeometry, []);
  const helper = useMemo(() => new THREE.Object3D(), []);

  const door = SERVICE_POINTS.forwardCargoDoor;
  // Belt loader: top of the belt at the door, belt rising toward the aircraft (-z in aircraft frame).
  const beltLength = 8.2;
  const beltBase = { y: 0.95, z: door.z + Math.sqrt(beltLength ** 2 - (door.y - 0.95) ** 2) };
  const beltAngle = Math.asin((door.y - 0.95) / beltLength);
  const beltCentre = { y: (door.y + beltBase.y) / 2, z: (door.z + beltBase.z) / 2 };

  const rear = SERVICE_POINTS.rearServiceDoor;
  const fuel = SERVICE_POINTS.refuelPoint;
  const hose = useMemo(() => {
    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(8.82, 1.15, 16.1), // outlet at the foot of the refueller's rear cabinet
      new THREE.Vector3(8.2, 0.2, 15.9),
      new THREE.Vector3(7.0, 0.15, 15.5),
      new THREE.Vector3(5.4, 0.9, 15.5),
      new THREE.Vector3(fuel.x, fuel.y, fuel.z),
    ]);
    return new THREE.TubeGeometry(curve, 24, 0.07, 6, false);
  }, [fuel.x, fuel.y, fuel.z]);

  const crewSpots = useMemo(
    () => [
      { x: door.x - 1.5, z: beltBase.z + 1.2, range: 1.6, speed: 0.7 },
      { x: door.x + 1.8, z: beltBase.z + 0.6, range: 1.2, speed: 0.9 },
      { x: 7.5, z: 17.6, range: 0.8, speed: 0.4 }, // refuelling operator
      { x: SERVICE_POINTS.noseGearX - 9, z: 2.6, range: 0.6, speed: 0.3 }, // pushback driver
      { x: rear.x - 2.5, z: 7.4, range: 1.4, speed: 0.6 },
    ],
    [beltBase.z, door.x, rear.x],
  );

  useFrame(({ clock }) => {
    const t = clock.elapsedTime + offset;

    // Baggage train.
    const { u, loading } = tugU(t);
    if (tug.current) placeOnRoute(tug.current, u);
    carts.current.forEach((cart, index) => {
      if (cart) placeOnRoute(cart, u - ((index + 1) * CART_SPACING) / ROUTE_LENGTH);
    });

    // Bags ride up the belt only while the train is parked beside it.
    if (bags.current) {
      bags.current.visible = loading;
      if (loading) {
        for (let i = 0; i < 6; i += 1) {
          const along = ((t * 0.9 + i * (beltLength / 6)) % beltLength) / beltLength;
          helper.position.set(door.x, beltBase.y + 0.3 + along * (door.y - beltBase.y), beltBase.z + along * (door.z - beltBase.z));
          helper.rotation.set(beltAngle, 0, 0);
          helper.updateMatrix();
          bags.current.setMatrixAt(i, helper.matrix);
        }
        bags.current.instanceMatrix.needsUpdate = true;
      }
    }

    // Catering box: lowered, rising, at the door, lowering (cycle TURN seconds).
    if (cateringBox.current) {
      const phase = ((t % TURN) + TURN) % TURN / TURN;
      const lift = THREE.MathUtils.smoothstep(phase, 0.1, 0.25) - THREE.MathUtils.smoothstep(phase, 0.65, 0.8);
      cateringBox.current.position.y = 1.1 + lift * (rear.y - 1.15);
      if (scissor.current) scissor.current.scale.y = Math.max(0.05, cateringBox.current.position.y - 1.05);
    }

    // Crew pace about their work.
    crewSpots.forEach((spot, index) => {
      const sway = Math.sin(t * spot.speed + index * 1.7);
      helper.position.set(spot.x + sway * spot.range, 0, spot.z + Math.cos(t * spot.speed * 0.7 + index) * spot.range * 0.4);
      helper.rotation.set(0, Math.cos(t * spot.speed + index * 1.7) > 0 ? 0 : Math.PI, 0);
      helper.updateMatrix();
      for (const mesh of crew.current) mesh?.setMatrixAt(index, helper.matrix);
    });
    for (const mesh of crew.current) if (mesh) mesh.instanceMatrix.needsUpdate = true;

    // Amber beacons rotate: approximate with staggered flashes.
    m.amber.forEach((material, index) => {
      const on = (t * 1.6 + index / 3) % 1 < 0.35;
      material.color.setRGB(on ? 2.4 : 0.25, on ? 1.2 : 0.12, on ? 0.1 : 0.02);
    });
  });

  return (
    <group>
      {/* Baggage train. */}
      <group ref={tug}>
        <Tug />
        <Beacon y={2.2} x={-0.4} index={0} />
        <Blob length={2.4} width={1.4} />
      </group>
      {Array.from({ length: CARTS }, (_, index) => (
        <group key={index} ref={(node) => (carts.current[index] = node)}>
          <Cart />
          <Blob length={2.8} width={1.4} />
        </group>
      ))}

      {/* Belt loader at the forward cargo door, belt rising toward the fuselage. */}
      <group position={[door.x, 0, beltCentre.z]} rotation={[0, Math.PI / 2, 0]}>
        <BeltLoader beltY={beltCentre.y} beltAngle={beltAngle} />
        <Beacon y={2.45} x={-2.3} index={1} />
        <Blob length={7} width={1.8} />
      </group>
      <instancedMesh ref={bags} args={[parts.bag, m.bag, 6]} frustumCulled={false} />

      {/* Catering truck at the rear service door: scissor lift raises the box to the door sill. */}
      <group position={[rear.x, 0, rear.z + 4.7]} rotation={[0, Math.PI / 2, 0]}>
        <CateringBase />
        <group ref={scissor} position={[1.7, 1.05, 0]}>
          <Scissor height={1} />
        </group>
        <group ref={cateringBox} position={[1.7, 1.1, 0]}>
          <CateringBox />
        </group>
        <Beacon y={3.12} x={-3.8} index={2} />
        <Blob length={8} width={2.3} />
      </group>

      {/* Refueller behind the right wing's trailing edge, clear of the engines and the baggage route. */}
      <group position={[13.4, 0, 15.5]}>
        <FuelTruck />
        <Beacon y={3.17} x={3.7} index={0} />
        <Blob length={9.4} width={2.5} />
      </group>
      <mesh geometry={hose} material={m.hose} />

      {/* Pushback tug hitched to the nose gear, and a ground power unit. */}
      <group position={[SERVICE_POINTS.noseGearX - 11.6, 0, 0]}>
        <Pushback />
        <Beacon y={2.32} x={-1.4} index={1} />
        <Blob length={5.2} width={2.8} />
      </group>
      <group position={[SERVICE_POINTS.noseGearX - 1.5, 0, -4.2]}>
        <PowerUnit />
        <Blob length={2.2} width={1.3} />
      </group>

      {/* Ground crew in hi-vis: one instanced mesh per material, sharing matrices. */}
      {crewGeometry.parts.map(({ geometry, material }, index) => (
        <instancedMesh
          key={index}
          ref={(node) => (crew.current[index] = node)}
          args={[geometry, material, crewSpots.length]}
          frustumCulled={false}
        />
      ))}
    </group>
  );
}
