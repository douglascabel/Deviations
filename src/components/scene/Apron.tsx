import { useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { SERVICE_POINTS } from './Airliner';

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
 * Each vehicle body is built from boxes merged into one geometry per material, so a vehicle costs
 * two or three draw calls. One useFrame drives the whole turnaround. Only parked vehicles cast into
 * the sun's shadow map (it is rendered once); moving ones keep soft contact shadows.
 */

const TURN = 96;

type Box = [w: number, h: number, d: number, x: number, y: number, z: number, rotZ?: number];

function boxes(list: Box[]): THREE.BufferGeometry {
  const merged = mergeGeometries(
    list.map(([w, h, d, x, y, z, rotZ = 0]) => new THREE.BoxGeometry(w, h, d).rotateZ(rotZ).translate(x, y, z)),
  );
  if (!merged) throw new Error('Unable to merge vehicle geometry.');
  return merged;
}

function wheels(positions: [number, number][], radius: number, track: number): THREE.BufferGeometry {
  const list: THREE.BufferGeometry[] = [];
  for (const [x, z] of positions) {
    for (const side of [-1, 1]) {
      list.push(new THREE.CylinderGeometry(radius, radius, 0.28, 12).rotateX(Math.PI / 2).translate(x, radius, z + (side * track) / 2));
    }
  }
  const merged = mergeGeometries(list);
  if (!merged) throw new Error('Unable to merge wheels.');
  return merged;
}

/** Shared geometry and materials for every turnaround in the scene. */
function makeKit() {
  const paint = (color: string, roughness = 0.5) => new THREE.MeshStandardMaterial({ color, roughness, metalness: 0.2 });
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
      yellow: paint('#E2B11E'),
      white: paint('#E6E6E1', 0.45),
      grey: paint('#7A8084', 0.6),
      canvas: paint('#55626E', 0.85),
      dark: paint('#1C1E20', 0.8),
      rubber: paint('#141414', 0.95),
      hose: paint('#202020', 0.7),
      tank: new THREE.MeshStandardMaterial({ color: '#D9DBD8', roughness: 0.3, metalness: 0.6 }),
      bag: paint('#3B4A5E', 0.8),
      vest: new THREE.MeshStandardMaterial({ color: '#F2C21B', roughness: 0.7, emissive: '#3A2C00' }),
      amber,
      blob,
    },
    // Baggage tug: forward is +x.
    tug: boxes([
      [2.4, 0.9, 1.4, 0, 0.75, 0],
      [0.5, 0.9, 1.3, -0.7, 1.55, 0],
      [0.08, 1.2, 0.08, 0.9, 1.6, 0.6],
      [0.08, 1.2, 0.08, 0.9, 1.6, -0.6],
      [1.9, 0.06, 1.4, 0.1, 2.2, 0],
    ]),
    tugWheels: wheels([[0.8, 0], [-0.8, 0]], 0.32, 1.3),
    // Baggage cart: a low bed with a canvas-covered load.
    cartBed: boxes([
      [2.8, 0.25, 1.4, 0, 0.55, 0],
      [0.9, 0.08, 0.08, 1.85, 0.45, 0],
    ]),
    cartLoad: boxes([[2.5, 1.15, 1.3, 0, 1.25, 0]]),
    cartWheels: wheels([[1, 0], [-1, 0]], 0.25, 1.2),
    // Belt loader: forward (+x) end is the top of the belt.
    loaderBody: boxes([
      [6, 0.7, 1.7, -2.5, 0.75, 0],
      [1.4, 1.5, 1.6, -5.0, 1.65, 0],
    ]),
    loaderBelt: boxes([[8.2, 0.22, 0.95, 0, 0, 0]]),
    loaderWheels: wheels([[-0.5, 0], [-4.5, 0]], 0.38, 1.6),
    // Catering truck: cab at -x, lifting box at +x.
    cateringCab: boxes([
      [2.2, 2.3, 2.3, -3.8, 1.55, 0],
      [7.6, 0.5, 2.3, -0.6, 0.65, 0],
    ]),
    cateringBox: boxes([
      [5.2, 2.6, 2.4, 0, 1.3, 0],
      [0.8, 0.12, 2.0, 2.9, 0.1, 0],
    ]),
    cateringWheels: wheels([[-3.6, 0], [1.6, 0]], 0.5, 2.1),
    // Fuel truck: cab at +x, tank behind.
    fuelCab: boxes([
      [2.3, 2.4, 2.4, 3.6, 1.6, 0],
      [9.0, 0.5, 2.3, 0, 0.7, 0],
    ]),
    fuelTank: new THREE.CylinderGeometry(1.15, 1.15, 6.4, 20).rotateZ(Math.PI / 2).translate(-1.0, 2.15, 0),
    fuelWheels: wheels([[3.4, 0], [-1.6, 0], [-3.0, 0]], 0.55, 2.1),
    // Pushback tug with tow bar, and a ground power unit.
    pushback: boxes([
      [5.2, 1.3, 2.8, 0, 0.85, 0],
      [1.4, 0.9, 2.0, -1.4, 1.95, 0],
      [8.8, 0.18, 0.18, 7.0, 0.55, 0],
    ]),
    gpu: boxes([[2.2, 1.4, 1.3, 0, 0.9, 0]]),
    beacon: new THREE.CylinderGeometry(0.14, 0.14, 0.2, 10),
    bag: new THREE.BoxGeometry(0.7, 0.35, 0.5),
    person: new THREE.CapsuleGeometry(0.24, 1.15, 4, 8).translate(0, 0.83, 0),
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
  const crew = useRef<THREE.InstancedMesh>(null);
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
      new THREE.Vector3(9.2, 1.3, 15.5),
      new THREE.Vector3(7.4, 0.15, 15.5),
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
    }

    // Crew pace about their work.
    if (crew.current) {
      crewSpots.forEach((spot, index) => {
        const sway = Math.sin(t * spot.speed + index * 1.7);
        helper.position.set(spot.x + sway * spot.range, 0, spot.z + Math.cos(t * spot.speed * 0.7 + index) * spot.range * 0.4);
        helper.rotation.set(0, sway > 0 ? 0 : Math.PI, 0);
        helper.updateMatrix();
        crew.current!.setMatrixAt(index, helper.matrix);
      });
      crew.current.instanceMatrix.needsUpdate = true;
    }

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
        <mesh geometry={parts.tug} material={m.yellow} />
        <mesh geometry={parts.tugWheels} material={m.rubber} />
        <Beacon y={2.35} index={0} />
        <Blob length={2.4} width={1.4} />
      </group>
      {Array.from({ length: CARTS }, (_, index) => (
        <group key={index} ref={(node) => (carts.current[index] = node)}>
          <mesh geometry={parts.cartBed} material={m.grey} />
          <mesh geometry={parts.cartLoad} material={m.canvas} />
          <mesh geometry={parts.cartWheels} material={m.rubber} />
          <Blob length={2.8} width={1.4} />
        </group>
      ))}

      {/* Belt loader at the forward cargo door, belt rising toward the fuselage. */}
      <group position={[door.x, 0, beltCentre.z]} rotation={[0, Math.PI / 2, 0]}>
        <group position={[0, 0, 0]}>
          <mesh geometry={parts.loaderBody} material={m.white} position={[2.6, 0, 0]} castShadow />
          <mesh geometry={parts.loaderWheels} material={m.rubber} position={[2.6, 0, 0]} />
          <Beacon y={2.55} x={0.2} index={1} />
          <Blob length={7} width={1.8} />
        </group>
        <mesh geometry={parts.loaderBelt} material={m.dark} position={[0, beltCentre.y, 0]} rotation={[0, 0, beltAngle]} />
      </group>
      <instancedMesh ref={bags} args={[parts.bag, m.bag, 6]} frustumCulled={false} />

      {/* Catering truck at the rear service door, box rising to the door sill. */}
      <group position={[rear.x, 0, rear.z + 4.7]} rotation={[0, Math.PI / 2, 0]}>
        <mesh geometry={parts.cateringCab} material={m.white} castShadow />
        <mesh geometry={parts.cateringWheels} material={m.rubber} />
        <group ref={cateringBox} position={[1.7, 1.1, 0]}>
          <mesh geometry={parts.cateringBox} material={m.white} />
        </group>
        <Beacon y={2.85} x={-3.8} index={2} />
        <Blob length={8} width={2.3} />
      </group>

      {/* Fuel truck behind the right wing's trailing edge, clear of the engines and the baggage route. */}
      <group position={[13.4, 0, 15.5]}>
        <mesh geometry={parts.fuelCab} material={m.white} castShadow />
        <mesh geometry={parts.fuelTank} material={m.tank} castShadow />
        <mesh geometry={parts.fuelWheels} material={m.rubber} />
        <Beacon y={2.95} x={3.6} index={0} />
        <Blob length={9} width={2.3} />
      </group>
      <mesh geometry={hose} material={m.hose} />

      {/* Pushback tug hitched to the nose gear, and a ground power unit. */}
      <group position={[SERVICE_POINTS.noseGearX - 11.6, 0, 0]}>
        <mesh geometry={parts.pushback} material={m.yellow} castShadow />
        <Beacon y={2.5} x={-1.4} index={1} />
        <Blob length={5.2} width={2.8} />
      </group>
      <group position={[SERVICE_POINTS.noseGearX - 1.5, 0, -4.2]}>
        <mesh geometry={parts.gpu} material={m.grey} castShadow />
        <Blob length={2.2} width={1.3} />
      </group>

      <instancedMesh ref={crew} args={[parts.person, m.vest, crewSpots.length]} frustumCulled={false} />
    </group>
  );
}
