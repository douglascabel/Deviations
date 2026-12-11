import { useEffect, useMemo } from 'react';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/*
 * Two rubber plants (Ficus elastica) in white lacquered bowls, built procedurally:
 *  - each plant has a few woody stems, with glossy elliptical leaves set along them in a spiral,
 *    young leaves at the tips smaller, more upright and lighter, older ones larger and drooping;
 *  - a leaf texture drawn once (pale midrib, fine parallel side veins, mottling) with a matching
 *    normal map, so the leaves catch the light along their veins;
 *  - the bowls have a rolled rim, a dark plinth and a soil surface with a pebble mulch.
 * Both plants are merged per material, so they cost one draw call per material.
 */

function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const LEAF_TEXTURE = { width: 512, height: 256 };
const SOIL_Y = 0.64;
const BOWL_INNER = 0.585;

/** Leaf colour map and normal map. The texture's x runs base to tip, y across the blade. */
function makeLeafTextures() {
  const { width, height } = LEAF_TEXTURE;
  const random = seeded(7);
  const mid = height / 2;

  const colour = document.createElement('canvas');
  colour.width = width;
  colour.height = height;
  const c = colour.getContext('2d')!;
  const across = c.createLinearGradient(0, 0, 0, height);
  across.addColorStop(0, '#1f3a19');
  across.addColorStop(0.3, '#2c5124');
  across.addColorStop(0.5, '#33602a');
  across.addColorStop(0.7, '#2c5124');
  across.addColorStop(1, '#1f3a19');
  c.fillStyle = across;
  c.fillRect(0, 0, width, height);
  // Slightly paler towards the tip.
  const along = c.createLinearGradient(0, 0, width, 0);
  along.addColorStop(0, 'rgba(20, 30, 10, 0.25)');
  along.addColorStop(0.6, 'rgba(0, 0, 0, 0)');
  along.addColorStop(1, 'rgba(170, 200, 120, 0.12)');
  c.fillStyle = along;
  c.fillRect(0, 0, width, height);
  // Mottling.
  for (let i = 0; i < 2600; i += 1) {
    const light = random() > 0.5;
    c.fillStyle = light ? `rgba(150, 190, 110, ${0.03 + random() * 0.05})` : `rgba(5, 20, 5, ${0.04 + random() * 0.06})`;
    const r = 1 + random() * 5;
    c.beginPath();
    c.ellipse(random() * width, random() * height, r * 1.6, r, 0, 0, Math.PI * 2);
    c.fill();
  }

  const relief = document.createElement('canvas');
  relief.width = width;
  relief.height = height;
  const h = relief.getContext('2d')!;
  h.fillStyle = 'rgb(128,128,128)';
  h.fillRect(0, 0, width, height);

  // Fine side veins, nearly perpendicular to the midrib and curving towards the tip at the margin.
  for (let x = 14; x < width * 0.97; x += 9 + random() * 5) {
    for (const side of [-1, 1]) {
      const endX = x + 26 + random() * 10;
      const path = () => {
        h.beginPath();
        c.beginPath();
        for (const ctx of [c, h]) {
          ctx.moveTo(x, mid);
          ctx.quadraticCurveTo(x + 6, mid + side * height * 0.32, endX, mid + side * height * 0.5);
        }
      };
      path();
      c.strokeStyle = `rgba(140, 180, 95, ${0.05 + random() * 0.05})`;
      c.lineWidth = 1;
      c.stroke();
      h.strokeStyle = 'rgba(110, 110, 110, 0.6)';
      h.lineWidth = 2;
      h.stroke();
    }
  }
  // Midrib: pale, tapering from base to tip, sunk into the upper surface.
  for (let x = 0; x < width; x += 2) {
    const t = x / width;
    const w = 7 * (1 - t) + 1;
    c.fillStyle = `rgba(${178 - t * 40}, ${190 - t * 30}, ${120 - t * 20}, ${0.85 - t * 0.35})`;
    c.fillRect(x, mid - w / 2, 2.5, w);
    h.fillStyle = 'rgb(70,70,70)';
    h.fillRect(x, mid - w / 2, 2.5, w);
  }
  // A narrow pale margin.
  c.strokeStyle = 'rgba(150, 170, 90, 0.35)';
  c.lineWidth = 3;
  c.strokeRect(-2, 1, width + 4, height - 2);

  // Soften the relief, then turn it into a tangent-space normal map.
  const blurred = document.createElement('canvas');
  blurred.width = width;
  blurred.height = height;
  const b = blurred.getContext('2d')!;
  b.filter = 'blur(2px)';
  b.drawImage(relief, 0, 0);
  const source = b.getImageData(0, 0, width, height).data;
  const normal = new Uint8Array(width * height * 4);
  const at = (x: number, y: number) =>
    source[(Math.min(height - 1, Math.max(0, y)) * width + Math.min(width - 1, Math.max(0, x))) * 4] / 255;
  const strength = 2.5;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const nx = (at(x - 1, y) - at(x + 1, y)) * strength;
      const ny = (at(x, y - 1) - at(x, y + 1)) * strength;
      const length = Math.hypot(nx, ny, 1);
      // Canvas rows run top-down while texture v runs bottom-up, so flip the y gradient.
      const offset = ((height - 1 - y) * width + x) * 4;
      normal[offset] = ((nx / length) * 0.5 + 0.5) * 255;
      normal[offset + 1] = ((-ny / length) * 0.5 + 0.5) * 255;
      normal[offset + 2] = ((1 / length) * 0.5 + 0.5) * 255;
      normal[offset + 3] = 255;
    }
  }

  const map = new THREE.CanvasTexture(colour);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;
  const normalMap = new THREE.DataTexture(normal, width, height, THREE.RGBAFormat);
  normalMap.generateMipmaps = true;
  normalMap.minFilter = THREE.LinearMipmapLinearFilter;
  normalMap.magFilter = THREE.LinearFilter;
  normalMap.anisotropy = 8;
  normalMap.needsUpdate = true;
  return { map, normalMap };
}

/** Soil with bark and grit, as a small colour map. */
function makeSoilTexture() {
  const size = 256;
  const random = seeded(11);
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const c = canvas.getContext('2d')!;
  c.fillStyle = '#2a1e16';
  c.fillRect(0, 0, size, size);
  for (let i = 0; i < 1800; i += 1) {
    const tone = 20 + random() * 50;
    c.fillStyle = `rgba(${tone + 18}, ${tone + 8}, ${tone}, ${0.35 + random() * 0.5})`;
    c.fillRect(random() * size, random() * size, 1 + random() * 3, 1 + random() * 2);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

/** One leaf in local space: blade along +x (length 1), width along z, upper surface facing +y. */
function makeLeafTemplate(): THREE.BufferGeometry {
  const segmentsU = 12;
  const segmentsV = 6;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  for (let i = 0; i <= segmentsU; i += 1) {
    const u = i / segmentsU;
    // Elliptical blade with a short pointed tip.
    const profile = Math.pow(Math.sin(Math.PI * Math.pow(u, 0.82)), 0.75) * (u > 0.9 ? 1 - (u - 0.9) * 2.5 : 1);
    for (let j = 0; j <= segmentsV; j += 1) {
      const v = (j / segmentsV) * 2 - 1;
      const halfWidth = 0.26 * profile;
      const z = v * halfWidth;
      // Blade folds up slightly from the midrib and curls its margins down a little.
      const y = Math.abs(v) * halfWidth * 0.35 - v * v * halfWidth * 0.18;
      positions.push(u, y, z);
      uvs.push(u, j / segmentsV);
    }
  }
  const row = segmentsV + 1;
  for (let i = 0; i < segmentsU; i += 1) {
    for (let j = 0; j < segmentsV; j += 1) {
      const a = i * row + j;
      const b = a + row;
      indices.push(a, a + 1, b, b, a + 1, b + 1);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  return geometry;
}

/** Bend the template: droop along its length (metres, at the tip) and a twist (radians at the tip). */
function bentLeaf(template: THREE.BufferGeometry, droop: number, twist: number): THREE.BufferGeometry {
  const leaf = template.clone();
  const position = leaf.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < position.count; i += 1) {
    const u = position.getX(i);
    const y = position.getY(i);
    const z = position.getZ(i);
    const angle = twist * u;
    position.setXYZ(i, u, y * Math.cos(angle) - z * Math.sin(angle) - droop * u * u, y * Math.sin(angle) + z * Math.cos(angle));
  }
  leaf.computeVertexNormals();
  return leaf;
}

function tube(points: THREE.Vector3[], radius: number, radialSegments = 6): THREE.BufferGeometry {
  const curve = new THREE.CatmullRomCurve3(points);
  return new THREE.TubeGeometry(curve, Math.max(4, points.length * 4), radius, radialSegments, false);
}

/** A cylinder between two points. */
function segment(from: THREE.Vector3, to: THREE.Vector3, radius: number): THREE.BufferGeometry {
  const direction = to.clone().sub(from);
  const geometry = new THREE.CylinderGeometry(radius * 0.8, radius, direction.length(), 5, 1, true);
  geometry.translate(0, direction.length() / 2, 0);
  geometry.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction.normalize()));
  return geometry.translate(from.x, from.y, from.z);
}

function withColour(geometry: THREE.BufferGeometry, colour: (u: number) => THREE.Color): THREE.BufferGeometry {
  const uv = geometry.attributes.uv as THREE.BufferAttribute;
  const colours = new Float32Array(uv.count * 3);
  for (let i = 0; i < uv.count; i += 1) colour(uv.getX(i)).toArray(colours, i * 3);
  geometry.setAttribute('color', new THREE.BufferAttribute(colours, 3));
  return geometry;
}

function merge(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const flat = parts.map((part) => (part.index ? part.toNonIndexed() : part));
  const names = Object.keys(flat[0].attributes).filter((name) => flat.every((part) => name in part.attributes));
  for (const part of flat) for (const name of Object.keys(part.attributes)) if (!names.includes(name)) part.deleteAttribute(name);
  const merged = mergeGeometries(flat);
  if (!merged) throw new Error('Unable to merge plant geometry.');
  return merged;
}

const YOUNG = new THREE.Color('#a9c46e');
const OLD = new THREE.Color('#e6f0dc');
const SHADE = new THREE.Color('#7f8f78');

/** Stems and leaves of one plant, in the plant's local space (origin at the bowl's base). */
function growPlant(seed: number, template: THREE.BufferGeometry) {
  const random = seeded(seed);
  const leaves: THREE.BufferGeometry[] = [];
  const wood: THREE.BufferGeometry[] = [];
  const stems = 6;
  for (let s = 0; s < stems; s += 1) {
    const base = new THREE.Vector3((random() - 0.5) * 0.26, SOIL_Y - 0.05, (random() - 0.5) * 0.26);
    const lean = (s / stems) * Math.PI * 2 + random() * 0.8;
    const leanAmount = 0.2 + random() * 0.25;
    const height = 1.45 + random() * 0.6 - (s === 0 ? -0.2 : s * 0.07);
    const points = Array.from({ length: 6 }, (_, k) => {
      const t = k / 5;
      return new THREE.Vector3(
        base.x + Math.cos(lean) * leanAmount * t * t + (random() - 0.5) * 0.03,
        base.y + height * t,
        base.z + Math.sin(lean) * leanAmount * t * t + (random() - 0.5) * 0.03,
      );
    });
    const curve = new THREE.CatmullRomCurve3(points);
    wood.push(tube(points, 0.011 + (s === 0 ? 0.004 : 0)));

    const count = 17 + Math.floor(random() * 6);
    let azimuth = random() * Math.PI * 2;
    for (let n = 0; n < count; n += 1) {
      const t = 0.22 + (0.78 * n) / (count - 1);
      const age = 1 - t; // 0 at the tip (youngest), larger lower down
      const node = curve.getPointAt(Math.min(1, t));
      azimuth += 2.4 + (random() - 0.5) * 0.3; // close to the golden angle
      const outward = new THREE.Vector3(Math.cos(azimuth), 0, Math.sin(azimuth));

      const petiole = 0.03 + age * 0.06;
      const leafBase = node.clone().addScaledVector(outward, petiole).add(new THREE.Vector3(0, petiole * 0.4, 0));
      wood.push(segment(node, leafBase, 0.006));

      const tipYoung = t > 0.96;
      const length = tipYoung ? 0.16 : 0.28 + age * 0.24 + random() * 0.07;
      const pitch = tipYoung ? 0.95 : 0.6 - age * 0.85 + (random() - 0.5) * 0.3;
      const droop = tipYoung ? 0 : (0.03 + age * 0.1) / length;
      const leaf = bentLeaf(template, droop, (random() - 0.5) * 0.5);
      const matrix = new THREE.Matrix4()
        .makeTranslation(leafBase.x, leafBase.y, leafBase.z)
        .multiply(new THREE.Matrix4().makeRotationY(-azimuth))
        .multiply(new THREE.Matrix4().makeRotationZ(pitch))
        .multiply(new THREE.Matrix4().makeRotationX((random() - 0.5) * 0.5))
        .multiply(new THREE.Matrix4().makeScale(length, length, length * (0.95 + random() * 0.15)));
      leaf.applyMatrix4(matrix);

      // Young leaves are paler and yellower; lower, inner leaves sit in shade.
      const tint = OLD.clone().lerp(YOUNG, Math.max(0, 1 - age * 5)).lerp(SHADE, Math.max(0, age - 0.35) * 0.6);
      tint.multiplyScalar(0.88 + random() * 0.18);
      leaves.push(withColour(leaf, (u) => tint.clone().multiplyScalar(0.8 + 0.2 * Math.min(1, u * 2))));
    }
  }
  return { leaves, wood };
}

function makeBowl() {
  const profile = [
    [0.001, 0.035],
    [0.4, 0.035],
    [0.44, 0.06],
    [0.52, 0.3],
    [0.6, 0.6],
    [0.63, 0.68],
    [0.645, 0.71],
    [0.635, 0.735],
    [0.61, 0.74],
    [0.592, 0.725],
    [BOWL_INNER, 0.69],
    [BOWL_INNER - 0.03, SOIL_Y - 0.04],
    [0.001, SOIL_Y - 0.04],
  ].map(([r, y]) => new THREE.Vector2(r, y));
  const bowl = new THREE.LatheGeometry(profile, 48);
  bowl.computeVertexNormals();
  const plinth = new THREE.LatheGeometry(
    [
      [0.001, 0],
      [0.38, 0],
      [0.39, 0.01],
      [0.37, 0.04],
      [0.001, 0.04],
    ].map(([r, y]) => new THREE.Vector2(r, y)),
    40,
  );
  const soil = new THREE.CircleGeometry(BOWL_INNER - 0.005, 40).rotateX(-Math.PI / 2).translate(0, SOIL_Y, 0);
  return { bowl, plinth, soil };
}

function makeMulch(seed: number) {
  const random = seeded(seed);
  const stones: THREE.BufferGeometry[] = [];
  const stone = new THREE.DodecahedronGeometry(1, 0);
  for (let i = 0; i < 90; i += 1) {
    const radius = Math.sqrt(random()) * (BOWL_INNER - 0.04);
    const angle = random() * Math.PI * 2;
    const size = 0.008 + random() * 0.014;
    const piece = stone
      .clone()
      .scale(size * (1 + random() * 0.6), size * 0.6, size)
      .rotateY(random() * Math.PI)
      .translate(Math.cos(angle) * radius, SOIL_Y + size * 0.25, Math.sin(angle) * radius);
    const grey = 0.12 + random() * 0.16;
    const colour = new THREE.Color(grey * 1.25, grey, grey * 0.8);
    stones.push(withColour(piece, () => colour));
  }
  return stones;
}

export default function Plants({ positions }: { positions: [number, number, number][] }) {
  const resources = useMemo(() => {
    const template = makeLeafTemplate();
    const { map, normalMap } = makeLeafTextures();
    const leaves: THREE.BufferGeometry[] = [];
    const wood: THREE.BufferGeometry[] = [];
    const bowls: THREE.BufferGeometry[] = [];
    const plinths: THREE.BufferGeometry[] = [];
    const soils: THREE.BufferGeometry[] = [];
    const mulch: THREE.BufferGeometry[] = [];
    const parts = makeBowl();
    positions.forEach(([x, y, z], index) => {
      const plant = growPlant(101 + index * 37, template);
      const yaw = index * 1.9;
      const place = (geometry: THREE.BufferGeometry) => geometry.rotateY(yaw).translate(x, y, z);
      leaves.push(...plant.leaves.map(place));
      wood.push(...plant.wood.map(place));
      bowls.push(place(parts.bowl.clone()));
      plinths.push(place(parts.plinth.clone()));
      soils.push(place(parts.soil.clone()));
      mulch.push(...makeMulch(5 + index).map(place));
    });
    return {
      geometry: {
        leaves: merge(leaves),
        wood: merge(wood),
        bowl: merge(bowls),
        plinth: merge(plinths),
        soil: merge(soils),
        mulch: merge(mulch),
      },
      materials: {
        leaves: new THREE.MeshPhysicalMaterial({
          map,
          normalMap,
          normalScale: new THREE.Vector2(0.8, 0.8),
          vertexColors: true,
          roughness: 0.5,
          clearcoat: 0.18,
          clearcoatRoughness: 0.35,
          envMapIntensity: 0.7,
          side: THREE.DoubleSide,
        }),
        wood: new THREE.MeshStandardMaterial({ color: '#4f5636', roughness: 0.7 }),
        bowl: new THREE.MeshPhysicalMaterial({ color: '#F4F2EC', roughness: 0.25, clearcoat: 0.6, clearcoatRoughness: 0.15 }),
        plinth: new THREE.MeshStandardMaterial({ color: '#2A2526', roughness: 0.6 }),
        soil: new THREE.MeshStandardMaterial({ map: makeSoilTexture(), roughness: 0.95 }),
        mulch: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8 }),
      },
      textures: [map, normalMap],
    };
    // Positions are fixed for the life of the scene.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(
    () => () => {
      Object.values(resources.geometry).forEach((geometry) => geometry.dispose());
      Object.values(resources.materials).forEach((material) => {
        material.map?.dispose();
        material.dispose();
      });
      resources.textures.forEach((texture) => texture.dispose());
    },
    [resources],
  );

  const { geometry: g, materials: m } = resources;
  return (
    <group>
      <mesh geometry={g.plinth} material={m.plinth} receiveShadow />
      <mesh geometry={g.bowl} material={m.bowl} castShadow receiveShadow />
      <mesh geometry={g.soil} material={m.soil} receiveShadow />
      <mesh geometry={g.mulch} material={m.mulch} receiveShadow />
      <mesh geometry={g.wood} material={m.wood} castShadow />
      <mesh geometry={g.leaves} material={m.leaves} castShadow receiveShadow />
    </group>
  );
}
