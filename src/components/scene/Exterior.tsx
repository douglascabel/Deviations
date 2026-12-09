import { useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { FLOOR_Y } from './layout';
import Airliner, { AIRLINER_FOOTPRINT, type LiveryName } from './Airliner';
import { Turnaround } from './Apron';
import Facilities, { RUNWAY_Z } from './Facilities';
import Ground, { STANDS } from './Ground';

const APRON_Y = FLOOR_Y - 0.5;

export const SUN_DIRECTION = new THREE.Vector3(-0.45, 0.42, -0.79).normalize();

/** Gradient sky with horizon haze and a soft sun glow. Unfogged, unlit. */
function Sky() {
  const material = useMemo(
    () =>
      new THREE.ShaderMaterial({
        side: THREE.BackSide,
        depthWrite: false,
        fog: false,
        uniforms: {
          uSun: { value: SUN_DIRECTION },
          uZenith: { value: new THREE.Color('#3B74B2') },
          uHorizon: { value: new THREE.Color('#C6D8E3') },
          uGround: { value: new THREE.Color('#B9BDB8') },
        },
        vertexShader: `
          varying vec3 vDirection;
          void main() {
            vDirection = normalize(position);
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }`,
        fragmentShader: `
          uniform vec3 uSun;
          uniform vec3 uZenith;
          uniform vec3 uHorizon;
          uniform vec3 uGround;
          varying vec3 vDirection;
          float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
          float noise(vec2 p) {
            vec2 i = floor(p); vec2 f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f);
            return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
          }
          float fbm(vec2 p) {
            float v = 0.0; float a = 0.5;
            for (int i = 0; i < 4; i++) { v += a * noise(p); p = p * 2.03 + 17.0; a *= 0.5; }
            return v;
          }
          void main() {
            vec3 d = normalize(vDirection);
            float h = d.y;
            vec3 sky = mix(uHorizon, uZenith, pow(clamp(h, 0.0, 1.0), 0.55));
            sky = mix(sky, uGround, smoothstep(0.0, -0.08, h));
            float sun = max(dot(d, uSun), 0.0);
            sky += vec3(1.0, 0.93, 0.8) * (pow(sun, 900.0) * 8.0 + pow(sun, 12.0) * 0.35);
            // Fair-weather cumulus on a flat layer: project the view ray onto it, so clouds shrink and
            // thin out toward the horizon. Lit tops, greyer bases, a silver lining toward the sun.
            if (h > 0.015) {
              vec2 p = d.xz / h * 1.6 + vec2(0.0, 3.0);
              float n = fbm(p * 0.9);
              float cover = smoothstep(0.52, 0.72, n) * smoothstep(0.015, 0.12, h) * (1.0 - smoothstep(0.55, 0.95, h) * 0.6);
              float base = fbm(p * 0.9 + vec2(0.35, 0.2));
              vec3 cloud = mix(vec3(0.74, 0.77, 0.81), vec3(1.02, 1.0, 0.97), smoothstep(0.45, 0.8, base));
              cloud += vec3(0.25, 0.22, 0.18) * pow(sun, 6.0) * (1.0 - cover);
              sky = mix(sky, cloud, cover * 0.92);
            }
            gl_FragColor = vec4(sky, 1.0);
            #include <tonemapping_fragment>
            #include <colorspace_fragment>
          }`,
      }),
    [],
  );
  return (
    <mesh material={material} renderOrder={-1}>
      <sphereGeometry args={[480, 48, 24]} />
    </mesh>
  );
}

/** Soft contact shadow for an aircraft: fuselage and wing footprints as blurred ellipses. */
function makeShadowTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Unable to draw the aircraft shadow.');
  const blob = (cx: number, cy: number, rx: number, ry: number, alpha: number) => {
    context.save();
    context.translate(cx, cy);
    context.scale(rx, ry);
    const gradient = context.createRadialGradient(0, 0, 0, 0, 0, 1);
    gradient.addColorStop(0, `rgba(0, 0, 0, ${alpha})`);
    gradient.addColorStop(1, 'rgba(0, 0, 0, 0)');
    context.fillStyle = gradient;
    context.beginPath();
    context.arc(0, 0, 1, 0, Math.PI * 2);
    context.fill();
    context.restore();
  };
  blob(256, 256, 250, 34, 0.75); // fuselage, along x
  blob(262, 256, 70, 240, 0.55); // wings, along z
  blob(470, 256, 30, 70, 0.4); // tailplane
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

const shadowTexture = makeShadowTexture();

interface AirlinerOnApronProps {
  position: [number, number, number];
  rotation: number;
  /** Ground handling around a parked aircraft; offset staggers the turnarounds. */
  turnaround?: number;
  lights?: boolean;
  livery?: LiveryName;
}

function ParkedAirliner({ position, rotation, turnaround, lights = false, livery }: AirlinerOnApronProps) {
  return (
    <group position={position} rotation={[0, rotation, 0]}>
      <Airliner lights={lights} livery={livery} />
      {turnaround !== undefined ? <Turnaround offset={turnaround} /> : null}
      <mesh position={[0.5, 0.02, 0]} rotation={[-Math.PI / 2, 0, 0]} renderOrder={1}>
        <planeGeometry args={[AIRLINER_FOOTPRINT.length * 1.05, AIRLINER_FOOTPRINT.span * 1.05]} />
        <meshBasicMaterial map={shadowTexture} transparent opacity={0.3} depthWrite={false} />
      </mesh>
    </group>
  );
}

function TaxiingAirliner() {
  const group = useRef<THREE.Group>(null);
  useFrame(({ clock }) => {
    if (!group.current) return;
    // A slow loop along the taxiway, 160 s per pass.
    const t = (clock.elapsedTime / 160) % 1;
    group.current.position.x = 260 - t * 520;
  });
  return (
    <group ref={group} position={[0, 0, 0]}>
      <ParkedAirliner position={[0, APRON_Y, -150]} rotation={0} lights livery="teal" />
    </group>
  );
}

/**
 * Distant horizon: a city skyline far beyond the runway and a tree line along the airfield
 * boundary, each one instanced draw call. Fog turns them into hazy silhouettes.
 */
function Horizon() {
  const { towers, trees } = useMemo(() => {
    const random = (() => {
      let state = 7;
      return () => ((state = (state * 16807) % 2147483647) / 2147483647);
    })();
    const helper = new THREE.Object3D();
    const towerMatrices: THREE.Matrix4[] = [];
    // Skyline: a low, distant cluster with a few taller towers, 780-850 m out, mostly lost in haze.
    for (let i = 0; i < 90; i += 1) {
      const x = -520 + random() * 760;
      const cluster = Math.exp(-((x + 150) ** 2) / (2 * 180 ** 2));
      const height = 10 + random() * 22 + cluster * random() * 70;
      helper.position.set(x, APRON_Y + height / 2, -780 - random() * 70);
      helper.scale.set(8 + random() * 16, height, 8 + random() * 14);
      helper.rotation.set(0, (random() - 0.5) * 0.3, 0);
      helper.updateMatrix();
      towerMatrices.push(helper.matrix.clone());
    }
    const treeMatrices: THREE.Matrix4[] = [];
    // Tree line beyond the runway and along the sides of the field.
    for (let i = 0; i < 260; i += 1) {
      const t = i / 260;
      const x = -900 + t * 1800 + (random() - 0.5) * 8;
      const z = -420 - random() * 25 + Math.sin(t * 9) * 12;
      const height = 9 + random() * 8;
      helper.position.set(x, APRON_Y + height * 0.45, z);
      helper.scale.set(6 + random() * 6, height, 6 + random() * 6);
      helper.rotation.set(0, random() * Math.PI, 0);
      helper.updateMatrix();
      treeMatrices.push(helper.matrix.clone());
    }
    const toMesh = (geometry: THREE.BufferGeometry, material: THREE.Material, matrices: THREE.Matrix4[]) => {
      const mesh = new THREE.InstancedMesh(geometry, material, matrices.length);
      matrices.forEach((matrix, index) => mesh.setMatrixAt(index, matrix));
      mesh.instanceMatrix.needsUpdate = true;
      mesh.computeBoundingSphere();
      return mesh;
    };
    return {
      towers: toMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ color: '#8E9AA3', roughness: 0.6, metalness: 0.3 }), towerMatrices),
      trees: toMesh(new THREE.SphereGeometry(0.5, 8, 6), new THREE.MeshStandardMaterial({ color: '#3F4F33', roughness: 1 }), treeMatrices),
    };
  }, []);
  return (
    <group>
      <primitive object={towers} />
      <primitive object={trees} />
    </group>
  );
}

const STAND_LIVERIES: LiveryName[] = ['navy', 'sunset'];

export default function Exterior() {
  return (
    <group>
      <Sky />
      <Ground y={APRON_Y} runwayZ={RUNWAY_Z} />
      <Horizon />
      {STANDS.map(([x, z, heading], index) => (
        <ParkedAirliner
          key={index}
          position={[x, APRON_Y, z]}
          rotation={heading}
          turnaround={index * 47}
          livery={STAND_LIVERIES[index % STAND_LIVERIES.length]}
        />
      ))}
      <TaxiingAirliner />
      <Facilities apronY={APRON_Y} />
    </group>
  );
}
