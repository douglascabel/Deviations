import { useMemo } from 'react';
import { Text } from '@react-three/drei';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import labelFont from '@fontsource/jost/files/jost-latin-600-normal.woff?url';

/*
 * Detailed ground-support vehicles. Every vehicle is authored in its own frame (forward +x,
 * ground y = 0, left side +z) with real-world proportions: rounded cab bodies, glazed windscreens
 * and side windows, mirrors, headlamps, grilles, bumpers, fenders, tyres with tread profile and
 * rims, handrails, ladders and hose reels. Parts are collected per material and merged, so a
 * vehicle costs one draw call per material however detailed it is. Geometry is built once and
 * shared between instances.
 */

type Key =
  | 'white'
  | 'yellow'
  | 'stripe'
  | 'blue'
  | 'chrome'
  | 'metal'
  | 'trim'
  | 'rubber'
  | 'rim'
  | 'glass'
  | 'head'
  | 'tail'
  | 'canvas'
  | 'bagA'
  | 'bagB'
  | 'hose';

function materials(): Record<Key, THREE.Material> {
  const paint = (color: string, roughness = 0.32) =>
    new THREE.MeshPhysicalMaterial({ color, roughness, metalness: 0.05, clearcoat: 0.8, clearcoatRoughness: 0.18 });
  return {
    white: paint('#ECEDEA'),
    yellow: paint('#E5B01C'),
    stripe: paint('#C0262D', 0.35),
    blue: paint('#1F4E8C', 0.35),
    chrome: new THREE.MeshStandardMaterial({ color: '#D7DADC', metalness: 1, roughness: 0.16 }),
    metal: new THREE.MeshStandardMaterial({ color: '#4A4F53', metalness: 0.7, roughness: 0.48 }),
    trim: new THREE.MeshStandardMaterial({ color: '#1D1F21', roughness: 0.62 }),
    rubber: new THREE.MeshStandardMaterial({ color: '#161616', roughness: 0.93 }),
    rim: new THREE.MeshStandardMaterial({ color: '#A7ACAF', metalness: 0.85, roughness: 0.32 }),
    glass: new THREE.MeshPhysicalMaterial({
      color: '#0D1519',
      roughness: 0.04,
      metalness: 0.1,
      clearcoat: 1,
      clearcoatRoughness: 0.02,
      envMapIntensity: 1.6,
    }),
    head: new THREE.MeshBasicMaterial({ color: new THREE.Color(1.6, 1.6, 1.45), toneMapped: false }),
    tail: new THREE.MeshBasicMaterial({ color: new THREE.Color(1.3, 0.08, 0.06), toneMapped: false }),
    canvas: new THREE.MeshStandardMaterial({ color: '#4E5C68', roughness: 0.9, side: THREE.DoubleSide }),
    bagA: new THREE.MeshStandardMaterial({ color: '#2E3A4F', roughness: 0.75 }),
    bagB: new THREE.MeshStandardMaterial({ color: '#7A2E2A', roughness: 0.7 }),
    hose: new THREE.MeshStandardMaterial({ color: '#1A1A1A', roughness: 0.55 }),
  };
}

let sharedMaterials: Record<Key, THREE.Material> | null = null;
export const vehicleMaterials = () => (sharedMaterials ??= materials());

/** Collects geometry per material, then merges each group into one geometry. */
class Parts {
  private groups = new Map<Key, THREE.BufferGeometry[]>();

  add(requested: Key, geometry: THREE.BufferGeometry): this {
    // Near-identical finishes share one material (and one draw call): rims with chrome, hose with tyres.
    const key: Key = requested === 'rim' ? 'chrome' : requested === 'hose' ? 'rubber' : requested;
    const flat = geometry.index ? geometry.toNonIndexed() : geometry;
    if (!flat.attributes.normal) flat.computeVertexNormals();
    for (const name of Object.keys(flat.attributes)) if (name !== 'position' && name !== 'normal') flat.deleteAttribute(name);
    const list = this.groups.get(key) ?? [];
    list.push(flat);
    this.groups.set(key, list);
    return this;
  }

  /** Rounded box centred at (x, y, z). */
  box(key: Key, w: number, h: number, d: number, x: number, y: number, z: number, radius = 0.04, rotation?: THREE.Euler): this {
    const r = Math.min(radius, w / 2.01, h / 2.01, d / 2.01);
    const geometry = r > 0.001 ? new RoundedBoxGeometry(w, h, d, 2, r) : new THREE.BoxGeometry(w, h, d);
    if (rotation) geometry.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(rotation));
    return this.add(key, geometry.translate(x, y, z));
  }

  /** Cylinder with its axis along x, y or z. */
  cylinder(key: Key, r0: number, r1: number, length: number, axis: 'x' | 'y' | 'z', x: number, y: number, z: number, segments = 16): this {
    const geometry = new THREE.CylinderGeometry(r0, r1, length, segments);
    if (axis === 'x') geometry.rotateZ(Math.PI / 2);
    if (axis === 'z') geometry.rotateX(Math.PI / 2);
    return this.add(key, geometry.translate(x, y, z));
  }

  /** A straight tube between two points (handrails, ladder rails, mirror arms). */
  tube(key: Key, from: [number, number, number], to: [number, number, number], radius = 0.025): this {
    const a = new THREE.Vector3(...from);
    const b = new THREE.Vector3(...to);
    const length = a.distanceTo(b);
    const geometry = new THREE.CylinderGeometry(radius, radius, length, 8);
    geometry.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize()));
    return this.add(key, geometry.translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2));
  }

  /** A wheel: tyre with rounded shoulders, rim and hub; axle along z. Dual = twin tyres. */
  wheel(x: number, z: number, radius: number, width: number, dual = false): this {
    const offsets = dual ? [-width * 0.55, width * 0.55] : [0];
    const side = Math.sign(z) || 1;
    for (const offset of offsets) {
      const profile = [
        [radius * 0.64, -width / 2],
        [radius * 0.93, -width / 2],
        [radius, -width * 0.32],
        [radius, width * 0.32],
        [radius * 0.93, width / 2],
        [radius * 0.64, width / 2],
      ].map(([r, y]) => new THREE.Vector2(r, y));
      const tyre = new THREE.LatheGeometry(profile, 28).rotateX(Math.PI / 2).translate(x, radius, z + offset);
      this.add('rubber', tyre);
      this.cylinder('rim', radius * 0.64, radius * 0.64, width * 0.86, 'z', x, radius, z + offset, 20);
    }
    this.cylinder('chrome', radius * 0.22, radius * 0.22, 0.06, 'z', x, radius, z + side * (dual ? width : width / 2), 12);
    return this;
  }

  /**
   * A truck cab: rounded body, raked windscreen, side windows, mirrors on arms, headlamps, grille
   * and bumper. Spans x0..x1 (front at x1), full width w, from y0 to y0 + h.
   */
  cab(paint: Key, x0: number, x1: number, w: number, y0: number, h: number): this {
    const length = x1 - x0;
    this.box(paint, length, h, w, (x0 + x1) / 2, y0 + h / 2, 0, 0.14);
    const glassTop = y0 + h - 0.12;
    const glassBottom = y0 + h * 0.52;
    // Windscreen, slightly raked, proud of the front face.
    this.box('glass', 0.04, glassTop - glassBottom, w - 0.32, x1 + 0.01, (glassTop + glassBottom) / 2, 0, 0.02, new THREE.Euler(0, 0, -0.08));
    // Side windows.
    for (const s of [-1, 1]) {
      this.box('glass', length * 0.62, glassTop - glassBottom - 0.05, 0.03, x0 + length * 0.5, (glassTop + glassBottom) / 2, s * (w / 2 + 0.005), 0.02);
      // Mirror on an arm.
      this.tube('chrome', [x1 - 0.1, glassBottom + 0.25, s * (w / 2)], [x1 + 0.05, glassBottom + 0.3, s * (w / 2 + 0.28)], 0.018);
      this.box('trim', 0.06, 0.32, 0.18, x1 + 0.06, glassBottom + 0.22, s * (w / 2 + 0.3), 0.02);
      // Headlamp and indicator.
      this.box('head', 0.03, 0.14, 0.28, x1 + 0.005, y0 + 0.36, s * (w / 2 - 0.3), 0.02);
      this.box('tail', 0.03, 0.08, 0.12, x1 + 0.005, y0 + 0.36, s * (w / 2 - 0.08), 0.01);
    }
    // Grille and bumper.
    this.box('trim', 0.04, 0.42, w * 0.46, x1 + 0.01, y0 + 0.42, 0, 0.02);
    this.box('trim', 0.22, 0.24, w + 0.06, x1 + 0.06, y0 + 0.02, 0, 0.05);
    // Roof marker lights.
    for (const s of [-0.4, 0, 0.4]) this.box('tail', 0.06, 0.04, 0.08, x1 - 0.1, y0 + h + 0.01, s * w * 0.5, 0.01);
    return this;
  }

  /** Railing along a run, with posts every ~1 m. */
  railing(x0: number, x1: number, y: number, z: number, height: number, key: Key = 'chrome'): this {
    this.tube(key, [x0, y + height, z], [x1, y + height, z]);
    this.tube(key, [x0, y + height * 0.5, z], [x1, y + height * 0.5, z], 0.018);
    const posts = Math.max(2, Math.round(Math.abs(x1 - x0)) + 1);
    for (let i = 0; i < posts; i += 1) {
      const x = x0 + ((x1 - x0) * i) / (posts - 1);
      this.tube(key, [x, y, z], [x, y + height, z]);
    }
    return this;
  }

  /**
   * Mirror everything collected so far across x = 0 (a true mirror: triangle winding is reversed
   * so faces keep pointing outward).
   */
  mirrorX(): this {
    for (const list of this.groups.values()) {
      for (const geometry of list) {
        geometry.scale(-1, 1, 1);
        for (const name of ['position', 'normal']) {
          const attribute = geometry.attributes[name] as THREE.BufferAttribute;
          for (let i = 0; i < attribute.count; i += 3) {
            const [x, y, z] = [attribute.getX(i + 1), attribute.getY(i + 1), attribute.getZ(i + 1)];
            attribute.setXYZ(i + 1, attribute.getX(i + 2), attribute.getY(i + 2), attribute.getZ(i + 2));
            attribute.setXYZ(i + 2, x, y, z);
          }
          attribute.needsUpdate = true;
        }
      }
    }
    return this;
  }

  build(): Partial<Record<Key, THREE.BufferGeometry>> {
    const out: Partial<Record<Key, THREE.BufferGeometry>> = {};
    for (const [key, list] of this.groups) {
      const merged = mergeGeometries(list);
      if (!merged) throw new Error(`Unable to merge vehicle part "${key}".`);
      merged.computeBoundingSphere();
      out[key] = merged;
    }
    return out;
  }
}

type Built = Partial<Record<Key, THREE.BufferGeometry>>;
const cache = new Map<string, Built>();
const built = (name: string, make: () => Parts): Built => {
  let value = cache.get(name);
  if (!value) {
    value = make().build();
    cache.set(name, value);
  }
  return value;
};

/** Renders a built vehicle: one mesh per material. */
function Model({ parts, cast = true }: { parts: Built; cast?: boolean }) {
  const m = vehicleMaterials();
  return (
    <>
      {(Object.entries(parts) as [Key, THREE.BufferGeometry][]).map(([key, geometry]) => (
        <mesh
          key={key}
          geometry={geometry}
          material={m[key]}
          castShadow={cast && key !== 'glass' && key !== 'head' && key !== 'tail'}
          receiveShadow={key !== 'head' && key !== 'tail'}
        />
      ))}
    </>
  );
}

/* ---------------------------------------------------------------- aircraft refueller (9 m) ---- */

function makeFuelTruck(): Parts {
  const p = new Parts();
  // Chassis: twin frame rails, cross members, side guards, rear bumper.
  for (const z of [-0.45, 0.45]) p.box('metal', 8.6, 0.28, 0.16, -0.25, 0.95, z, 0.02);
  for (const x of [-4.0, -2.3, -0.6, 1.1, 2.6]) p.box('metal', 0.12, 0.2, 1.0, x, 0.95, 0, 0.02);
  for (const s of [-1, 1]) {
    p.box('trim', 3.0, 0.08, 0.05, 0.3, 0.72, s * 1.18, 0.02); // side under-run guard
    p.box('trim', 3.0, 0.08, 0.05, 0.3, 0.52, s * 1.18, 0.02);
  }
  p.box('trim', 0.18, 0.22, 2.4, -4.55, 0.66, 0, 0.04);
  // Cab.
  p.cab('white', 2.85, 4.55, 2.46, 0.9, 2.15);
  p.box('stripe', 1.6, 0.14, 2.48, 3.7, 1.72, 0, 0.03); // red belt line on the cab
  // Tank: elliptical shell with dished ends.
  const tank = new THREE.CylinderGeometry(1.15, 1.15, 5.9, 40, 1, true).rotateZ(Math.PI / 2).scale(1, 0.88, 1).translate(-0.95, 2.22, 0);
  p.add('white', tank);
  for (const s of [-1, 1]) {
    const dish = new THREE.SphereGeometry(1.15, 32, 16, 0, Math.PI * 2, 0, Math.PI / 2)
      .rotateZ((-s * Math.PI) / 2)
      .scale(0.32, 0.88, 1)
      .translate(-0.95 + s * 2.95, 2.22, 0);
    p.add('white', dish);
  }
  // Red bands around the tank and a stripe along each side.
  for (const x of [-3.4, 1.5]) p.add('stripe', new THREE.CylinderGeometry(1.165, 1.165, 0.16, 40, 1, true).rotateZ(Math.PI / 2).scale(1, 0.88, 1).translate(x, 2.22, 0));
  // Side stripe sits on the shell: at y = 1.95 the elliptical tank is 1.11 m from the centreline.
  for (const s of [-1, 1]) p.box('stripe', 5.6, 0.16, 0.03, -0.95, 1.95, s * 1.115, 0.01);
  // Saddle supports and fenders.
  for (const x of [-3.2, 1.3]) p.box('metal', 0.3, 0.5, 2.0, x, 1.25, 0, 0.04);
  for (const [x, w] of [[3.55, 1.25], [-2.3, 2.6]] as const) {
    for (const s of [-1, 1]) {
      const fender = new THREE.CylinderGeometry(0.66, 0.66, 0.5, 20, 1, true, 0, Math.PI)
        .rotateX(Math.PI / 2)
        .rotateZ(Math.PI / 2)
        .scale(w / 1.32, 1, 1)
        .translate(x, 0.6, s * 1.0);
      p.add('trim', fender);
    }
  }
  // Catwalk on top with handrails, and a ladder up the back.
  p.box('trim', 4.2, 0.06, 0.6, -0.95, 3.22, 0, 0.01);
  for (const s of [-1, 1]) p.railing(-3.0, 1.1, 3.25, s * 0.34, 0.7);
  for (const s of [-1, 1]) p.tube('chrome', [-4.25, 0.9, s * 0.3], [-4.0, 3.2, s * 0.3], 0.025);
  for (let i = 0; i < 7; i += 1) {
    const t = i / 6;
    p.tube('chrome', [-4.25 + t * 0.25, 1.1 + t * 2.0, -0.3], [-4.25 + t * 0.25, 1.1 + t * 2.0, 0.3], 0.018);
  }
  // Rear pumping cabinet with roll-up shutter and a hose reel drum.
  p.box('white', 0.75, 1.5, 2.4, -4.15, 1.7, 0, 0.06);
  for (let i = 0; i < 9; i += 1) p.box('trim', 0.02, 0.02, 2.0, -4.53, 1.05 + i * 0.15, 0, 0);
  // Hose outlet at the foot of the cabinet (the delivery hose runs from here to the wing).
  p.cylinder('chrome', 0.09, 0.09, 0.2, 'x', -4.6, 1.15, 0.6, 12);
  // Tail lamps and reflectors.
  for (const s of [-1, 1]) p.box('tail', 0.04, 0.12, 0.3, -4.66, 0.75, s * 0.95, 0.02);
  // Wheels: steer axle and a twin-tyred tandem.
  for (const s of [-1, 1]) {
    p.wheel(3.55, s * 1.02, 0.55, 0.34);
    p.wheel(-1.65, s * 0.95, 0.55, 0.3, true);
    p.wheel(-2.95, s * 0.95, 0.55, 0.3, true);
  }
  return p;
}

/** Aircraft refueller with JET A-1 markings. Forward is +x; footprint 9.4 x 2.5 m. */
export function FuelTruck() {
  const parts = useMemo(() => built('fuel', makeFuelTruck), []);
  return (
    <group>
      <Model parts={parts} />
      {[-1, 1].map((s) => (
        <group key={s} position={[-0.95, 2.42, s * 1.16]} rotation={[0, s > 0 ? 0 : Math.PI, 0]}>
          <Text font={labelFont} fontSize={0.42} letterSpacing={0.06} color="#B5212A" anchorX="center" anchorY="middle">
            JET A-1
          </Text>
          <Text font={labelFont} position={[0, -0.36, 0]} fontSize={0.1} letterSpacing={0.12} color="#2B2B2B" anchorX="center" anchorY="middle">
            FLAMMABLE · NO SMOKING · NO OPEN FLAMES
          </Text>
        </group>
      ))}
      {/* UN 1863 hazard plate on the rear. */}
      <mesh position={[-4.535, 2.05, 0]} rotation={[0, -Math.PI / 2, Math.PI / 4]}>
        <planeGeometry args={[0.36, 0.36]} />
        <meshStandardMaterial color="#C0262D" roughness={0.5} />
      </mesh>
      <Text font={labelFont} position={[-4.54, 2.05, 0]} rotation={[0, -Math.PI / 2, 0]} fontSize={0.08} color="#FFFFFF" anchorX="center" anchorY="middle">
        1863
      </Text>
    </group>
  );
}

/* ----------------------------------------------------------------------- baggage tractor ---- */

function makeTug(): Parts {
  const p = new Parts();
  p.box('metal', 2.4, 0.22, 1.25, 0, 0.42, 0, 0.03); // frame
  p.box('yellow', 1.0, 0.62, 1.32, 0.68, 0.84, 0, 0.12); // engine hood
  p.box('yellow', 1.3, 0.36, 1.32, -0.45, 0.72, 0, 0.08); // rear deck
  p.box('trim', 0.42, 0.12, 0.46, -0.35, 0.96, 0, 0.04); // seat
  p.box('trim', 0.1, 0.42, 0.46, -0.58, 1.2, 0, 0.04); // seat back
  p.tube('trim', [0.05, 0.95, 0], [0.2, 1.35, 0], 0.03); // steering column
  p.add('trim', new THREE.TorusGeometry(0.17, 0.02, 6, 20).rotateY(Math.PI / 2).rotateZ(-0.6).translate(0.22, 1.38, 0));
  // Roll cage and canopy.
  for (const [x, s] of [[0.15, 1], [0.15, -1], [-0.95, 1], [-0.95, -1]] as const) p.tube('metal', [x, 0.9, s * 0.6], [x, 2.05, s * 0.6], 0.035);
  p.box('yellow', 1.35, 0.06, 1.3, -0.4, 2.08, 0, 0.03);
  p.tube('chrome', [0.95, 1.1, -0.5], [0.95, 1.9, -0.5], 0.035); // exhaust stack
  for (const s of [-1, 1]) p.box('head', 0.03, 0.1, 0.18, 1.19, 0.92, s * 0.45, 0.02);
  p.box('trim', 0.14, 0.18, 1.36, 1.2, 0.55, 0, 0.04); // bumper
  p.box('metal', 0.3, 0.12, 0.12, -1.32, 0.5, 0, 0.02); // hitch
  for (const s of [-1, 1]) {
    p.wheel(0.75, s * 0.62, 0.34, 0.26);
    p.wheel(-0.75, s * 0.62, 0.34, 0.26);
  }
  return p;
}

export function Tug() {
  const parts = useMemo(() => built('tug', makeTug), []);
  return <Model parts={parts} cast={false} />;
}

/* ------------------------------------------------------------------------- baggage cart ---- */

function makeCart(): Parts {
  const p = new Parts();
  p.box('metal', 2.7, 0.12, 1.3, 0, 0.52, 0, 0.02); // bed
  for (const [x, s] of [[1.3, 1], [1.3, -1], [-1.3, 1], [-1.3, -1]] as const) p.tube('metal', [x, 0.58, s * 0.62], [x, 1.95, s * 0.62], 0.03);
  p.box('canvas', 2.75, 0.06, 1.36, 0, 1.97, 0, 0.02); // canopy
  p.box('canvas', 0.03, 1.3, 1.25, -1.33, 1.28, 0, 0); // closed rear
  p.box('canvas', 2.6, 1.3, 0.03, 0, 1.28, -0.64, 0); // closed side
  p.box('canvas', 2.6, 0.32, 0.03, 0, 1.8, 0.64, 0); // open side: curtain rolled up
  // Bags stacked inside, visible on the open side.
  const random = (() => {
    let s = 3;
    return () => ((s = (s * 16807) % 2147483647) / 2147483647);
  })();
  for (let layer = 0; layer < 2; layer += 1) {
    for (let i = 0; i < 5; i += 1) {
      const w = 0.42 + random() * 0.14;
      p.box(random() > 0.5 ? 'bagA' : 'bagB', w, 0.3 + random() * 0.1, 0.55 + random() * 0.2, -1.05 + i * 0.52, 0.76 + layer * 0.4, 0.05 + (random() - 0.5) * 0.2, 0.05);
    }
  }
  p.tube('metal', [1.35, 0.5, 0], [2.1, 0.42, 0], 0.035); // tow bar
  for (const s of [-1, 1]) {
    p.wheel(0.95, s * 0.6, 0.25, 0.18);
    p.wheel(-0.95, s * 0.6, 0.25, 0.18);
  }
  return p;
}

export function Cart() {
  const parts = useMemo(() => built('cart', makeCart), []);
  return <Model parts={parts} cast={false} />;
}

/* -------------------------------------------------------------------------- belt loader ---- */

function makeLoaderChassis(): Parts {
  const p = new Parts();
  p.box('white', 6.0, 0.55, 1.7, -2.5, 0.78, 0, 0.1);
  p.box('trim', 6.1, 0.12, 1.74, -2.5, 0.48, 0, 0.03);
  // Open operator station with a small windscreen.
  p.box('white', 1.2, 0.6, 1.5, -4.9, 1.35, 0, 0.08);
  p.box('trim', 0.5, 0.12, 0.5, -5.0, 1.72, 0, 0.04);
  p.box('trim', 0.1, 0.45, 0.5, -5.25, 1.95, 0, 0.04);
  p.box('glass', 0.03, 0.5, 1.1, -4.3, 2.0, 0, 0.02, new THREE.Euler(0, 0, -0.25));
  for (const s of [-1, 1]) p.box('head', 0.03, 0.1, 0.18, -5.52, 1.2, s * 0.55, 0.02);
  // Belt lifting struts.
  for (const s of [-1, 1]) p.tube('chrome', [-1.0, 1.0, s * 0.55], [0.0, 1.7, s * 0.55], 0.05);
  for (const s of [-1, 1]) {
    p.wheel(-0.5, s * 0.86, 0.38, 0.26);
    p.wheel(-4.5, s * 0.86, 0.38, 0.26);
  }
  return p;
}

function makeBelt(): Parts {
  const p = new Parts();
  p.box('rubber', 8.2, 0.06, 0.8, 0, 0.1, 0, 0.02); // belt surface
  for (const s of [-1, 1]) {
    p.box('yellow', 8.3, 0.22, 0.06, 0, 0.1, s * 0.45, 0.02); // side frame
    p.railing(-3.6, 3.6, 0.2, s * 0.45, 0.55, 'yellow');
  }
  for (let i = 0; i < 12; i += 1) p.cylinder('metal', 0.05, 0.05, 0.84, 'z', -4.0 + i * 0.73, 0.02, 0, 8); // rollers
  return p;
}

/** Belt loader. The chassis rises toward +x; the belt is a separate model so it can be inclined. */
export function BeltLoader({ beltY, beltAngle }: { beltY: number; beltAngle: number }) {
  const chassis = useMemo(() => built('loader', makeLoaderChassis), []);
  const belt = useMemo(() => built('belt', makeBelt), []);
  return (
    <group>
      <group position={[2.6, 0, 0]}>
        <Model parts={chassis} />
      </group>
      <group position={[0, beltY, 0]} rotation={[0, 0, beltAngle]}>
        <Model parts={belt} />
      </group>
    </group>
  );
}

/* ---------------------------------------------------------------------- catering truck ---- */

function makeCateringBase(): Parts {
  // The cab faces -x on this truck (it backs its box up to the aircraft): author it facing +x,
  // then mirror it, before adding the symmetric chassis.
  const p = new Parts().cab('white', 2.65, 4.95, 2.4, 0.85, 2.15).mirrorX();
  for (const z of [-0.45, 0.45]) p.box('metal', 7.6, 0.26, 0.16, -0.6, 0.9, z, 0.02);
  p.box('trim', 7.7, 0.1, 2.3, -0.6, 0.72, 0, 0.03);
  for (const s of [-1, 1]) {
    p.wheel(-3.6, s * 1.0, 0.52, 0.32);
    p.wheel(1.6, s * 0.95, 0.52, 0.3, true);
  }
  return p;
}

function makeCateringBox(): Parts {
  const p = new Parts();
  p.box('white', 5.2, 2.6, 2.4, 0, 1.3, 0, 0.08);
  p.box('blue', 5.22, 0.28, 2.42, 0, 0.55, 0, 0.03);
  // Roller shutter on the front, facing the aircraft door.
  for (let i = 0; i < 12; i += 1) p.box('trim', 0.02, 0.02, 1.6, 2.61, 0.5 + i * 0.16, 0, 0);
  // Fold-out bridge platform with railings.
  p.box('metal', 0.9, 0.08, 2.0, 3.05, 0.08, 0, 0.02);
  for (const s of [-1, 1]) p.railing(2.65, 3.45, 0.1, s * 0.98, 1.0);
  return p;
}

function makeScissor(): Parts {
  const p = new Parts();
  // Crossed scissor arms on both sides, modelled for a 1 m lift; scaled in y with the lift height.
  for (const s of [-1, 1]) {
    // Span kept within the chassis (box centre at +1.7, chassis ends at +3.2).
    p.tube('metal', [-1.4, 0, s * 0.9], [1.4, 1, s * 0.9], 0.07);
    p.tube('metal', [-1.4, 1, s * 0.9], [1.4, 0, s * 0.9], 0.07);
  }
  return p;
}

export function CateringBase() {
  const parts = useMemo(() => built('catering-base', makeCateringBase), []);
  return (
    <Model parts={parts} />
  );
}

export function CateringBox() {
  const parts = useMemo(() => built('catering-box', makeCateringBox), []);
  return <Model parts={parts} cast={false} />;
}

/** Scissor lift between the chassis (y = 0) and the box, `height` metres tall. */
export function Scissor({ height }: { height: number }) {
  const parts = useMemo(() => built('scissor', makeScissor), []);
  return (
    <group scale={[1, Math.max(0.05, height), 1]}>
      <Model parts={parts} cast={false} />
    </group>
  );
}

/* ------------------------------------------------------------------ pushback and power ---- */

function makePushback(): Parts {
  const p = new Parts();
  p.box('yellow', 5.2, 1.0, 2.8, 0, 0.82, 0, 0.18);
  p.box('trim', 5.3, 0.16, 2.86, 0, 0.36, 0, 0.05);
  // Raised cab with glazing all round.
  p.box('yellow', 1.4, 0.18, 1.8, -1.4, 1.42, 0, 0.05);
  p.box('glass', 1.3, 0.62, 1.7, -1.4, 1.83, 0, 0.06);
  p.box('yellow', 1.45, 0.1, 1.85, -1.4, 2.19, 0, 0.04);
  for (const s of [-1, 1]) {
    p.box('trim', 0.2, 0.5, 0.5, 2.62, 0.8, s * 0.9, 0.06); // push pads
    p.box('head', 0.03, 0.12, 0.25, 2.6, 1.05, s * 1.1, 0.02);
    p.wheel(1.7, s * 1.25, 0.48, 0.38);
    p.wheel(-1.7, s * 1.25, 0.48, 0.38);
  }
  p.tube('metal', [2.6, 0.55, 0], [11.4, 0.55, 0], 0.09); // tow bar to the nose gear
  return p;
}

export function Pushback() {
  const parts = useMemo(() => built('pushback', makePushback), []);
  return <Model parts={parts} />;
}

function makeGpu(): Parts {
  const p = new Parts();
  p.box('white', 2.1, 1.1, 1.2, 0, 1.0, 0, 0.08);
  p.box('blue', 2.12, 0.14, 1.22, 0, 0.62, 0, 0.03);
  for (let i = 0; i < 8; i += 1) p.box('trim', 0.02, 0.6, 0.06, -0.7 + i * 0.2, 1.1, 0.61, 0); // vents
  p.cylinder('stripe', 0.22, 0.22, 0.4, 'x', 1.15, 1.1, 0, 16); // cable reel
  p.tube('metal', [1.05, 0.4, 0], [1.75, 0.3, 0], 0.03);
  for (const s of [-1, 1]) {
    p.wheel(0.7, s * 0.62, 0.22, 0.14);
    p.wheel(-0.7, s * 0.62, 0.22, 0.14);
  }
  return p;
}

export function PowerUnit() {
  const parts = useMemo(() => built('gpu', makeGpu), []);
  return <Model parts={parts} />;
}

/* ---------------------------------------------------------------------------- ground crew ---- */

/** A ground-crew figure in hi-vis, as separate geometries per material for instancing. */
export function makeCrewGeometry() {
  const legs = mergeGeometries([
    new THREE.CapsuleGeometry(0.075, 0.72, 3, 8).translate(0, 0.46, 0.1),
    new THREE.CapsuleGeometry(0.075, 0.72, 3, 8).translate(0, 0.46, -0.1),
    new THREE.BoxGeometry(0.22, 0.1, 0.12).translate(0.04, 0.05, 0.1),
    new THREE.BoxGeometry(0.22, 0.1, 0.12).translate(0.04, 0.05, -0.1),
  ].map((g) => g.toNonIndexed()));
  const vest = mergeGeometries([
    new THREE.CapsuleGeometry(0.19, 0.42, 4, 12).scale(0.75, 1, 1).translate(0, 1.22, 0),
    new THREE.CapsuleGeometry(0.06, 0.5, 3, 8).rotateX(0.12).translate(0, 1.18, 0.28),
    new THREE.CapsuleGeometry(0.06, 0.5, 3, 8).rotateX(-0.12).translate(0, 1.18, -0.28),
  ].map((g) => g.toNonIndexed()));
  const bands = mergeGeometries([
    new THREE.CylinderGeometry(0.205, 0.205, 0.05, 16, 1, true).scale(0.75, 1, 1).translate(0, 1.1, 0),
    new THREE.CylinderGeometry(0.205, 0.205, 0.05, 16, 1, true).scale(0.75, 1, 1).translate(0, 1.3, 0),
  ].map((g) => g.toNonIndexed()));
  const head = new THREE.SphereGeometry(0.11, 12, 10).translate(0.01, 1.66, 0);
  const helmet = new THREE.SphereGeometry(0.125, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2).translate(0.01, 1.7, 0);
  if (!legs || !vest || !bands) throw new Error('Unable to build crew geometry.');
  return {
    parts: [
      { geometry: legs, material: new THREE.MeshStandardMaterial({ color: '#23272E', roughness: 0.85 }) },
      { geometry: vest, material: new THREE.MeshStandardMaterial({ color: '#E9C21C', roughness: 0.7, emissive: '#3A2C00' }) },
      { geometry: bands, material: new THREE.MeshStandardMaterial({ color: '#D9DDE0', roughness: 0.3, metalness: 0.4, side: THREE.DoubleSide }) },
      { geometry: head, material: new THREE.MeshStandardMaterial({ color: '#B98A6A', roughness: 0.7 }) },
      { geometry: helmet, material: new THREE.MeshStandardMaterial({ color: '#F2F2EE', roughness: 0.4 }) },
    ],
  };
}
