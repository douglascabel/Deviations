import { Component, Suspense, useEffect, useMemo, useRef, type ReactNode } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { useGLTF } from '@react-three/drei';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import * as THREE from 'three';

/*
 * A four-engine, swept-wing jetliner of the early-1960s type seen from the TWA terminal.
 * Local axes: nose toward -x, up +y, right wing toward +z. The origin is on the ground beneath the
 * nose-gear/main-gear line, so placing the group on the apron grounds every tyre exactly.
 * The livery is generic (white crown, red cheatline, bare-metal belly) and carries no airline marks.
 */

const LENGTH = 46;
const RADIUS = 1.88;
/** Height of the fuselage centreline above the ground, set by the gear. */
const CENTRELINE = 3.4;
const NOSE_X = -LENGTH / 2;

/** Fuselage radius at distance l from the nose. */
function fuselageRadius(l: number): number {
  if (l <= 7) return RADIUS * Math.sqrt(1 - (1 - l / 7) ** 2.4);
  if (l <= 33) return RADIUS;
  const t = Math.min(1, (l - 33) / 13);
  return Math.max(0.22, RADIUS * (1 - t ** 1.55));
}

/** The tail sweeps upward toward the fin. */
function upsweep(l: number): number {
  return l > 29 ? 1.15 * ((l - 29) / 17) ** 2 : 0;
}

const AROUND = 48;
const ALONG = 92;

function makeFuselageGeometry(): THREE.BufferGeometry {
  const profile: THREE.Vector2[] = [];
  for (let index = 0; index <= ALONG; index += 1) {
    const l = (index / ALONG) * LENGTH;
    profile.push(new THREE.Vector2(index === 0 || index === ALONG ? 0.0001 : fuselageRadius(l), l));
  }
  // Lathe around Y, then lay the Y axis along -x -> +x (nose first).
  const geometry = new THREE.LatheGeometry(profile, AROUND).rotateZ(-Math.PI / 2);
  const position = geometry.attributes.position;
  for (let index = 0; index < position.count; index += 1) {
    const l = position.getX(index);
    position.setX(index, l + NOSE_X);
    position.setY(index, position.getY(index) + upsweep(l));
  }
  geometry.computeVertexNormals();
  return geometry;
}

/**
 * Livery painted in lathe UV space: u runs around the fuselage, v from nose (0) to tail (1).
 * After rotation, elevation e above the side on the +z side sits at u = 1 - e / 2pi, and on the
 * -z side at u = 0.5 + e / 2pi; the crown is u = 0.75 and the belly u = 0.25.
 */
/** Fictional paint schemes (no airline marks), so the jets on the field are not all alike. */
export const LIVERIES = {
  classic: { crown: '#F4F4F0', belly: '#C3C7CA', stripe: '#B3202E', pin: '#B3202E', tail: '#B3202E', engine: '#B9BDBF', bellyTo: -0.05, metal: false, swoosh: false },
  navy: { crown: '#F3F3EF', belly: '#1F2E4D', stripe: '#C8A24A', pin: '#C8A24A', tail: '#1F2E4D', engine: '#1F2E4D', bellyTo: -0.12, metal: false, swoosh: false },
  sunset: { crown: '#F5F4EF', belly: '#E9E7E1', stripe: '#E5672A', pin: '#C2272D', tail: '#E5672A', engine: '#F5F4EF', bellyTo: -0.6, metal: false, swoosh: true },
  teal: { crown: '#F2F3F1', belly: '#B9C0C2', stripe: '#13777A', pin: '#13777A', tail: '#13777A', engine: '#E9ECEB', bellyTo: -0.2, metal: false, swoosh: false },
  silver: { crown: '#D7DADC', belly: '#C3C7CA', stripe: '#1E4F9C', pin: '#1E4F9C', tail: '#1E4F9C', engine: '#C9CDD0', bellyTo: -0.2, metal: true, swoosh: false },
} as const;
export type LiveryName = keyof typeof LIVERIES;

/**
 * Livery painted in lathe UV space: u runs around the fuselage, v from nose (0) to tail (1).
 * After rotation, elevation e (radians above the side line) on the +z side sits at
 * u = 1 - e / 2pi, and on the -z side at u = 0.5 + e / 2pi; the crown is u = 0.75 (e = pi/2).
 */
function makeLiveryTexture(name: LiveryName): THREE.CanvasTexture {
  const scheme = LIVERIES[name];
  const width = 1024;
  const height = 2048;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Unable to paint the airliner livery.');
  const yFor = (l: number) => (1 - l / LENGTH) * height;
  const xFor = (side: 1 | -1, e: number) => (side > 0 ? 1 - e / (Math.PI * 2) : 0.5 + e / (Math.PI * 2)) * width;
  const band = (e0: number, e1: number, l0: number, l1: number, color: string) => {
    context.fillStyle = color;
    for (const side of [1, -1] as const) {
      const [a, b] = [xFor(side, e0), xFor(side, e1)];
      context.fillRect(Math.min(a, b), yFor(l1), Math.abs(b - a), yFor(l0) - yFor(l1));
    }
  };
  /** A polygon given in (l, e) fuselage coordinates, drawn on both sides. */
  const poly = (points: [number, number][], color: string | CanvasGradient) => {
    context.fillStyle = color;
    for (const side of [1, -1] as const) {
      context.beginPath();
      points.forEach(([l, e], index) => (index === 0 ? context.moveTo(xFor(side, e), yFor(l)) : context.lineTo(xFor(side, e), yFor(l))));
      context.closePath();
      context.fill();
    }
  };

  // Crown over the top, belly colour below `bellyTo`.
  context.fillStyle = scheme.belly;
  context.fillRect(0, 0, width, height);
  band(scheme.bellyTo, Math.PI / 2 + 0.001, 0, LENGTH, scheme.crown);
  if (scheme.metal) {
    // Polished panels: faint longitudinal streaks.
    for (let i = 0; i < 260; i += 1) {
      context.fillStyle = `rgba(255, 255, 255, ${0.04 + Math.random() * 0.05})`;
      context.fillRect(Math.random() * width, 0, 1 + Math.random() * 2, height);
    }
  }
  if (scheme.swoosh) {
    // A cheatline that sweeps up toward the tail.
    poly([[3, -0.18], [20, -0.16], [36, 0.12], [44, 0.85], [44, 1.45], [37, 0.75], [20, 0.2], [3, 0.12]], scheme.stripe);
    poly([[4, 0.05], [20, 0.08], [37, 0.6], [42, 1.2], [42, 1.3], [36, 0.68], [20, 0.12], [4, 0.09]], scheme.pin);
  } else {
    band(-0.06, 0.09, 2.2, 43, scheme.stripe);
    band(0.34, 0.37, 6, 40, scheme.pin);
  }

  // Cabin windows.
  context.fillStyle = '#1B2127';
  for (let l = 8.6; l < 36.5; l += 0.54) {
    for (const side of [1, -1] as const) {
      const [a, b] = [xFor(side, 0.15), xFor(side, 0.29)];
      context.beginPath();
      context.roundRect(Math.min(a, b), yFor(l) - 4, Math.abs(b - a), 7, 3);
      context.fill();
    }
  }

  // Flight-deck windscreen. Real windscreens sit at a near-constant height above the fuselage
  // centreline (here 0.8 to 1.25 m), so as the nose narrows toward the front the band climbs in
  // elevation and the front panes meet at the top centreline near the tip. Each pane is sampled
  // from the actual nose radius, three per side, separated by pillars.
  const elevation = (l: number, h: number) => Math.asin(Math.min(1, h / fuselageRadius(l)));
  const pane = (l0: number, l1: number, h0: number, h1: number, cap = Math.PI / 2 - 0.035): [number, number][] => {
    const top: [number, number][] = [];
    const bottom: [number, number][] = [];
    for (let i = 0; i <= 12; i += 1) {
      const l = l1 + ((l0 - l1) * i) / 12;
      bottom.push([l, elevation(l, h0)]);
      top.push([l, Math.min(cap, elevation(l, h1))]);
    }
    return [...bottom, ...top.reverse()];
  };
  poly(pane(1.55, 5.95, 0.72, 1.33, Math.PI / 2 + 0.01), '#1B1F23'); // frame
  const glassTone = '#05080B';
  poly(pane(4.75, 5.8, 0.8, 1.24), glassTone);
  poly(pane(3.45, 4.6, 0.8, 1.25), glassTone);
  poly(pane(1.75, 3.3, 0.8, 1.26), glassTone);
  // A faint sky reflection along the upper glass.
  poly(pane(1.9, 5.7, 1.12, 1.2), 'rgba(190, 210, 225, 0.1)');

  // Door outlines.
  context.strokeStyle = 'rgba(40, 45, 50, 0.55)';
  context.lineWidth = 2;
  for (const l of [6.6, 39.2]) {
    for (const side of [1, -1] as const) {
      const [a, b] = [xFor(side, -0.15), xFor(side, 0.5)];
      context.strokeRect(Math.min(a, b), yFor(l + 0.9), Math.abs(b - a), yFor(l) - yFor(l + 0.9));
    }
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

/** A swept, tapered lifting surface with thickness, built in the x-z plane (span toward +-z). */
function makeSurface(span: number, rootChord: number, tipChord: number, sweep: number, thickness: number, side: 1 | -1) {
  const tipLe = span * Math.tan(sweep);
  const shape = new THREE.Shape();
  shape.moveTo(0, 0);
  shape.lineTo(tipLe, side * span);
  shape.lineTo(tipLe + tipChord, side * span);
  shape.lineTo(rootChord, 0);
  shape.closePath();
  return new THREE.ExtrudeGeometry(shape, {
    depth: thickness,
    bevelEnabled: true,
    bevelThickness: thickness * 0.35,
    bevelSize: thickness * 0.3,
    bevelSegments: 3,
  })
    .rotateX(Math.PI / 2)
    .translate(0, thickness / 2, 0);
}

function makeFin(): THREE.ExtrudeGeometry {
  const height = 7.4;
  const root = 8.4;
  const tip = 2.6;
  const tipLe = height * Math.tan(THREE.MathUtils.degToRad(40));
  const shape = new THREE.Shape();
  shape.moveTo(0, 0);
  shape.lineTo(tipLe, height);
  shape.lineTo(tipLe + tip, height);
  shape.lineTo(root, 0);
  shape.closePath();
  return new THREE.ExtrudeGeometry(shape, {
    depth: 0.3,
    bevelEnabled: true,
    bevelThickness: 0.1,
    bevelSize: 0.08,
    bevelSegments: 3,
  }).translate(0, 0, -0.15);
}

function makeNacelle(): THREE.LatheGeometry {
  const points: [number, number][] = [
    [0.6, 0],
    [0.76, 0.12],
    [0.82, 0.6],
    [0.8, 3.2],
    [0.66, 4.6],
    [0.5, 5.2],
    [0.42, 5.2],
  ];
  return new THREE.LatheGeometry(
    points.map(([r, l]) => new THREE.Vector2(r, l)),
    32,
  ).rotateZ(-Math.PI / 2);
}

const WING = {
  rootX: -6.6,
  rootZ: 1.5,
  span: 20.4,
  rootChord: 9.2,
  tipChord: 2.2,
  sweep: THREE.MathUtils.degToRad(35),
  y: -1.15,
  dihedral: THREE.MathUtils.degToRad(6),
};
const ENGINE_SPANS = [5.8, 11.4];
const WHEEL_RADIUS = 0.58;

function wingLeadingEdge(spanFromRoot: number): { x: number; y: number } {
  return {
    x: WING.rootX + spanFromRoot * Math.tan(WING.sweep),
    y: WING.y + spanFromRoot * Math.tan(WING.dihedral),
  };
}

interface AirlinerResources {
  fuselage: THREE.BufferGeometry;
  wings: THREE.BufferGeometry[];
  stabilisers: THREE.BufferGeometry[];
  fin: THREE.BufferGeometry;
  nacelle: THREE.BufferGeometry;
  gear: { rubber: THREE.BufferGeometry; metal: THREE.BufferGeometry };
  engines: ReturnType<typeof makeEngineGeometry>;
  materials: Record<'metal' | 'fan' | 'exhaust' | 'rubber' | 'gear', THREE.Material>;
}

/** Livery-specific materials (fuselage paint, tail, engine cowlings), built once per scheme. */
const liveryCache = new Map<LiveryName, { paint: THREE.Material; tail: THREE.Material; engine: THREE.Material }>();
function liveryMaterials(name: LiveryName) {
  let entry = liveryCache.get(name);
  if (!entry) {
    const scheme = LIVERIES[name];
    entry = {
      paint: new THREE.MeshPhysicalMaterial({
        map: makeLiveryTexture(name),
        roughness: scheme.metal ? 0.22 : 0.32,
        metalness: scheme.metal ? 0.65 : 0.15,
        clearcoat: 0.6,
        clearcoatRoughness: 0.2,
      }),
      tail: new THREE.MeshPhysicalMaterial({ color: scheme.tail, roughness: 0.35, clearcoat: 0.6 }),
      engine: new THREE.MeshPhysicalMaterial({
        color: scheme.engine,
        metalness: scheme.metal ? 0.8 : 0.35,
        roughness: 0.3,
        clearcoat: 0.4,
        side: THREE.DoubleSide,
      }),
    };
    liveryCache.set(name, entry);
  }
  return entry;
}

let shared: AirlinerResources | null = null;
function resources(): AirlinerResources {
  if (shared) return shared;
  shared = {
    fuselage: makeFuselageGeometry(),
    wings: ([1, -1] as const).map((side) =>
      makeSurface(WING.span, WING.rootChord, WING.tipChord, WING.sweep, 0.42, side),
    ),
    stabilisers: ([1, -1] as const).map((side) => makeSurface(6.6, 4.2, 1.5, THREE.MathUtils.degToRad(35), 0.24, side)),
    fin: makeFin(),
    nacelle: makeNacelle(),
    gear: makeGearGeometry(),
    engines: makeEngineGeometry(),
    materials: {
      metal: new THREE.MeshStandardMaterial({ color: '#C8CCCE', metalness: 0.85, roughness: 0.32 }),
      fan: new THREE.MeshStandardMaterial({ color: '#202428', metalness: 0.6, roughness: 0.4 }),
      exhaust: new THREE.MeshStandardMaterial({ color: '#4A4440', metalness: 0.7, roughness: 0.5 }),
      rubber: new THREE.MeshStandardMaterial({ color: '#151515', roughness: 0.9 }),
      gear: new THREE.MeshStandardMaterial({ color: '#8E9396', metalness: 0.7, roughness: 0.35 }),
    },
  };
  return shared;
}

/** All four engine installations (nacelles, fan faces, exhaust cones, pylons), merged per material. */
function makeEngineGeometry() {
  const nacelles: THREE.BufferGeometry[] = [];
  const fans: THREE.BufferGeometry[] = [];
  const exhausts: THREE.BufferGeometry[] = [];
  const pylons: THREE.BufferGeometry[] = [];
  for (const span of ENGINE_SPANS) {
    for (const side of [1, -1]) {
      const edge = wingLeadingEdge(span);
      const [x, y, z] = [edge.x - 2.4, edge.y - 1.25, side * (WING.rootZ + span)];
      nacelles.push(makeNacelle().translate(x, y, z));
      fans.push(new THREE.CircleGeometry(0.62, 24).rotateY(-Math.PI / 2).translate(x + 0.08, y, z));
      exhausts.push(new THREE.ConeGeometry(0.36, 0.9, 20).rotateZ(-Math.PI / 2).translate(x + 5.5, y, z));
      pylons.push(new THREE.BoxGeometry(3.2, 0.62, 0.2).translate(x + 2.7, y + 0.92, z));
    }
  }
  const merge = (list: THREE.BufferGeometry[]) => {
    const merged = mergeGeometries(list.map((geometry) => (geometry.index ? geometry.toNonIndexed() : geometry)));
    if (!merged) throw new Error('Unable to merge engines.');
    return merged;
  };
  return { nacelles: merge(nacelles), fans: merge(fans), exhausts: merge(exhausts), pylons: merge(pylons) };
}

interface Leg {
  x: number;
  z: number;
  top: number;
  axles: number[];
  wheelZ: number[];
}

const LEGS: Leg[] = [
  { x: NOSE_X + 4.6, z: 0, top: CENTRELINE - RADIUS + 0.4, axles: [0], wheelZ: [-0.3, 0.3] },
  ...([1, -1] as const).map((side) => ({
    x: WING.rootX + 6.4,
    z: side * 3.5,
    top: CENTRELINE + WING.y,
    axles: [-0.75, 0.75],
    wheelZ: [-0.42, 0.42],
  })),
];

/**
 * All landing gear as two merged geometries (tyres; struts, axles and hubs), so a whole aircraft's
 * gear costs two draw calls instead of about forty. Tyres touch y = 0.
 */
function makeGearGeometry(): { rubber: THREE.BufferGeometry; metal: THREE.BufferGeometry } {
  const rubber: THREE.BufferGeometry[] = [];
  const metal: THREE.BufferGeometry[] = [];
  const axleY = WHEEL_RADIUS;
  for (const { x, z, top, axles, wheelZ } of LEGS) {
    const strut = top - axleY - 0.3;
    metal.push(new THREE.CylinderGeometry(0.13, 0.15, strut, 12).translate(x, axleY + 0.3 + strut / 2, z));
    if (axles.length > 1) {
      const length = Math.abs(axles[axles.length - 1] - axles[0]) + 0.3;
      metal.push(new THREE.CylinderGeometry(0.09, 0.09, length, 10).rotateZ(Math.PI / 2).translate(x, axleY + 0.3, z));
    }
    for (const ax of axles) {
      for (const wz of wheelZ) {
        rubber.push(new THREE.CylinderGeometry(WHEEL_RADIUS, WHEEL_RADIUS, 0.36, 24).rotateX(Math.PI / 2).translate(x + ax, axleY, z + wz));
        metal.push(new THREE.CylinderGeometry(WHEEL_RADIUS * 0.55, WHEEL_RADIUS * 0.55, 0.38, 16).rotateX(Math.PI / 2).translate(x + ax, axleY, z + wz));
      }
    }
  }
  const mergedRubber = mergeGeometries(rubber);
  const mergedMetal = mergeGeometries(metal);
  if (!mergedRubber || !mergedMetal) throw new Error('Unable to merge landing gear.');
  return { rubber: mergedRubber, metal: mergedMetal };
}

/**
 * Exterior lights for an aircraft that is moving: a red anti-collision beacon top and bottom
 * (one flash every 1.2 s), red/green navigation lights on the wingtips, and white wingtip strobes
 * (a double flash every 1.4 s). Each aircraft gets its own materials so flashes are not in sync.
 */
interface LightPoints {
  tip: [number, number, number];
  top: [number, number, number];
  bottom: [number, number, number];
}

const PROCEDURAL_LIGHTS: LightPoints = {
  tip: [
    WING.rootX + WING.span * Math.tan(WING.sweep) + WING.tipChord * 0.5,
    CENTRELINE + WING.y + WING.span * Math.tan(WING.dihedral),
    WING.rootZ + WING.span + 0.15,
  ],
  top: [2, CENTRELINE + RADIUS + 0.12, 0],
  bottom: [-4, CENTRELINE - RADIUS - 0.12, 0],
};

function AircraftLights({ points = PROCEDURAL_LIGHTS }: { points?: LightPoints }) {
  const [tipX, tipY, tipZ] = points.tip;
  const phase = useRef(Math.random() * 10);
  const lamp = useMemo(() => new THREE.SphereGeometry(0.22, 10, 8), []);
  const materials = useMemo(
    () => ({
      beacon: new THREE.MeshBasicMaterial({ color: new THREE.Color(3, 0.2, 0.15), toneMapped: false }),
      strobe: new THREE.MeshBasicMaterial({ color: new THREE.Color(4, 4, 4), toneMapped: false }),
      red: new THREE.MeshBasicMaterial({ color: new THREE.Color(2.2, 0.15, 0.1), toneMapped: false }),
      green: new THREE.MeshBasicMaterial({ color: new THREE.Color(0.2, 2.2, 0.6), toneMapped: false }),
    }),
    [],
  );
  const beacons = useRef<THREE.Group>(null);
  const strobes = useRef<THREE.Group>(null);
  useFrame(({ clock }) => {
    const t = clock.elapsedTime + phase.current;
    if (beacons.current) beacons.current.visible = t % 1.2 < 0.14;
    const s = t % 1.4;
    if (strobes.current) strobes.current.visible = s < 0.05 || (s > 0.16 && s < 0.21);
  });
  return (
    <group>
      <group ref={beacons}>
        <mesh geometry={lamp} material={materials.beacon} position={points.top} />
        <mesh geometry={lamp} material={materials.beacon} position={points.bottom} />
      </group>
      <mesh geometry={lamp} material={materials.green} position={[tipX, tipY, tipZ]} />
      <mesh geometry={lamp} material={materials.red} position={[tipX, tipY, -tipZ]} />
      <group ref={strobes}>
        <mesh geometry={lamp} material={materials.strobe} position={[tipX + 0.6, tipY, tipZ]} />
        <mesh geometry={lamp} material={materials.strobe} position={[tipX + 0.6, tipY, -tipZ]} />
      </group>
    </group>
  );
}

type AirlinerProps = JSX.IntrinsicElements['group'] & { lights?: boolean; livery?: LiveryName };

/** The original hand-built jet: used while the 3D model loads, and if it ever fails to load. */
function ProceduralAirliner({ lights = false, livery = 'classic', ...props }: AirlinerProps) {
  const parts = resources();
  const paint = liveryMaterials(livery);
  // Moving aircraft must not cast into the shadow map, which is rendered once and would freeze them.
  const cast = !lights;
  const { materials } = parts;
  const finLength = 33.8;

  return (
    <group {...props}>
      <group position={[0, CENTRELINE, 0]}>
        <mesh geometry={parts.fuselage} material={paint.paint} castShadow={cast} receiveShadow />

        {parts.wings.map((geometry, index) => {
          const side = index === 0 ? 1 : -1;
          return (
            <mesh
              key={side}
              geometry={geometry}
              material={materials.metal}
              position={[WING.rootX, WING.y, side * WING.rootZ]}
              // Positive X rotation would droop a +z wingtip; negate so both tips rise.
              rotation={[-side * WING.dihedral, 0, 0]}
              castShadow={cast}
              receiveShadow
            />
          );
        })}
        {/* Wing-to-body fairing. */}
        <mesh material={materials.metal} position={[WING.rootX + 4.4, WING.y + 0.1, 0]} scale={[5.6, 0.9, 1.65]}>
          <sphereGeometry args={[1, 24, 12]} />
        </mesh>

        {parts.stabilisers.map((geometry, index) => {
          const side = index === 0 ? 1 : -1;
          return (
            <mesh
              key={side}
              geometry={geometry}
              material={materials.metal}
              position={[NOSE_X + 40, upsweep(40) + 0.25, side * 0.5]}
              rotation={[-side * THREE.MathUtils.degToRad(4), 0, 0]}
              castShadow={cast}
            />
          );
        })}
        <mesh geometry={parts.fin} material={paint.tail} position={[NOSE_X + finLength, upsweep(finLength) + 1.0, 0]} castShadow={cast} />

        {/* Four engines on swept pylons, merged per material. */}
        <mesh geometry={parts.engines.nacelles} material={paint.engine} castShadow={cast} />
        <mesh geometry={parts.engines.fans} material={materials.fan} />
        <mesh geometry={parts.engines.exhausts} material={materials.exhaust} />
        <mesh geometry={parts.engines.pylons} material={materials.metal} />
      </group>

      {/* Gear: tyres touch y = 0. */}
      <mesh geometry={parts.gear.rubber} material={materials.rubber} castShadow={cast} />
      <mesh geometry={parts.gear.metal} material={materials.gear} castShadow={cast} />
      {lights ? <AircraftLights /> : null}
    </group>
  );
}

/* ------------------------------------------------------------------ 3D model airliner ---- */

/*
 * "Airplane" by gompirulo (https://sketchfab.com/gompirulo), CC BY 4.0
 * (https://creativecommons.org/licenses/by/4.0/), from
 * https://sketchfab.com/3d-models/airplane-c93fcd7042e3451bb82e03f6cda0ea81.
 * Modified: airline wordmarks and flag removed from its colour texture, textures resized to
 * 1024 px WebP, unused UV set removed; recoloured at runtime into several colourways.
 *
 * In its own frame the model's nose points to -z and its wings run along x. It is recentred,
 * turned 90 degrees about y (nose to -x) and scaled to a 46 m length, with the tyres on y = 0.
 * Service points and light positions below were measured from its geometry in that frame.
 */
const MODEL_URL = `${import.meta.env.BASE_URL}models/airliner.glb`;
const MODEL_SCALE = 54.6;
const MODEL_OFFSET: [number, number, number] = [0.00043, -4.54024, -2.56492];

const MODEL_LIGHTS: LightPoints = {
  tip: [4.6, 3.6, 28.7],
  top: [-2, 6.5, 0],
  bottom: [-4, 1.55, 0],
};

/** Colourways applied to the model's swoosh: hue rotation (degrees) and saturation factor. */
const COLOURWAYS: Record<LiveryName, { hue: number; saturation: number }> = {
  classic: { hue: 0, saturation: 1 },
  navy: { hue: 18, saturation: 0.85 },
  sunset: { hue: 170, saturation: 1 },
  teal: { hue: -42, saturation: 1 },
  silver: { hue: 0, saturation: 0 },
};

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h / 6, s, l];
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  if (s === 0) return [l, l, l];
  const hue = (p: number, q: number, t: number) => {
    const u = (t + 1) % 1;
    if (u < 1 / 6) return p + (q - p) * 6 * u;
    if (u < 1 / 2) return q;
    if (u < 2 / 3) return p + (q - p) * (2 / 3 - u) * 6;
    return p;
  };
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  return [hue(p, q, h + 1 / 3), hue(p, q, h), hue(p, q, h - 1 / 3)];
}

/** A copy of the colour texture with its saturated (livery) pixels recoloured; greys untouched. */
function recolour(source: THREE.Texture, hueDegrees: number, saturation: number): THREE.Texture {
  const image = source.image as CanvasImageSource & { width: number; height: number };
  const canvas = document.createElement('canvas');
  canvas.width = image.width;
  canvas.height = image.height;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) return source;
  context.drawImage(image, 0, 0);
  const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
  const data = pixels.data;
  const shift = hueDegrees / 360;
  for (let i = 0; i < data.length; i += 4) {
    const [h, s, l] = rgbToHsl(data[i] / 255, data[i + 1] / 255, data[i + 2] / 255);
    if (s < 0.18) continue;
    const [r, g, b] = hslToRgb((h + shift + 1) % 1, s * saturation, saturation === 0 ? l * 0.95 + 0.04 : l);
    data[i] = r * 255;
    data[i + 1] = g * 255;
    data[i + 2] = b * 255;
  }
  context.putImageData(pixels, 0, 0);
  const texture = new THREE.CanvasTexture(canvas);
  texture.flipY = source.flipY;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = source.wrapS;
  texture.wrapT = source.wrapT;
  texture.anisotropy = 8;
  return texture;
}

const modelMaterials = new Map<LiveryName, THREE.Material>();
function modelMaterial(base: THREE.MeshStandardMaterial, livery: LiveryName): THREE.Material {
  let material = modelMaterials.get(livery);
  if (!material) {
    const { hue, saturation } = COLOURWAYS[livery];
    const variant = base.clone();
    if (base.map && (hue !== 0 || saturation !== 1)) variant.map = recolour(base.map, hue, saturation);
    variant.envMapIntensity = 1.1;
    if (livery === 'silver') {
      variant.metalness = 0.55;
      variant.roughness = 0.35;
    }
    material = variant;
    modelMaterials.set(livery, material);
  }
  return material;
}

function ModelAirliner({ lights = false, livery = 'classic', ...props }: AirlinerProps) {
  const { scene } = useGLTF(MODEL_URL);
  const instance = useMemo(() => {
    const copy = scene.clone(true);
    copy.traverse((object) => {
      const mesh = object as THREE.Mesh;
      if (!mesh.isMesh) return;
      mesh.material = modelMaterial(mesh.material as THREE.MeshStandardMaterial, livery);
      // Moving aircraft must not cast into the once-rendered shadow map.
      mesh.castShadow = !lights;
      mesh.receiveShadow = true;
    });
    return copy;
  }, [scene, livery, lights]);
  // The sun's shadow map is rendered once (StaticShadows); the model arrives later, so ask for one
  // more shadow render now that a static jet exists.
  const gl = useThree((state) => state.gl);
  useEffect(() => {
    if (!lights) gl.shadowMap.needsUpdate = true;
  }, [gl, instance, lights]);
  return (
    <group {...props}>
      <group rotation={[0, Math.PI / 2, 0]} scale={MODEL_SCALE}>
        <primitive object={instance} position={MODEL_OFFSET} />
      </group>
      {lights ? <AircraftLights points={MODEL_LIGHTS} /> : null}
    </group>
  );
}

/** Falls back to the hand-built jet if the model cannot be loaded. */
class ModelBoundary extends Component<{ fallback: ReactNode; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(error: unknown) {
    console.warn('Airliner model unavailable; using the procedural jet.', error);
  }
  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

/** A jetliner: the 3D model, with the procedural jet shown while it loads or if it fails. */
export default function Airliner(props: AirlinerProps) {
  const fallback = <ProceduralAirliner {...props} />;
  return (
    <ModelBoundary fallback={fallback}>
      <Suspense fallback={fallback}>
        <ModelAirliner {...props} />
      </Suspense>
    </ModelBoundary>
  );
}

useGLTF.preload(MODEL_URL);

/** Footprint of the model airliner (for contact shadows). */
export const AIRLINER_FOOTPRINT = { length: 46, span: 57.8 };

/**
 * Service points in the aircraft's local frame (nose toward -x, wings along z, ground y = 0),
 * measured from the model's fuselage and wing cross-sections, so ground vehicles meet the
 * airframe where they work without touching it.
 */
export const SERVICE_POINTS = {
  noseGearX: -17.3,
  // Forward cargo door: the skin at sill height (2.2 m) is 1.62 m from the centreline.
  forwardCargoDoor: { x: -13, y: 2.2, z: 1.75 },
  // Aft service door, ahead of where the tail sweeps up; skin at 3.4 m height is 1.87 m out.
  rearServiceDoor: { x: 12.5, y: 3.5, z: 1.95 },
  // Under the wing at 15.5 m span (chord -0.9..3.5 m, underside about 3.3 m).
  refuelPoint: { x: 1.5, y: 3.25, z: 15.5 },
};
