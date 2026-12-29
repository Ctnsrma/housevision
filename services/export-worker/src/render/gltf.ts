import { buildModel, type Box } from '@housevision/design-engine';
import { DISCLAIMER, dateLine, versionLine, type Snapshot } from './snapshot.js';

/**
 * FR-EXP-18: the 3D model as glTF 2.0 (one .gltf file, buffer embedded). The boxes are the viewer's own model
 * (design-engine buildModel), so the export matches what the user saw. glTF is in metres with y up; the plot's front
 * faces +z, as in the viewer.
 */
const M_PER_FT = 0.3048;

// The 24 corners of a unit box: 4 per face, so each face has its own normal; counter-clockwise seen from outside.
const FACES: { n: [number, number, number]; c: [number, number, number][] }[] = [
  { n: [1, 0, 0], c: [[1, -1, -1], [1, 1, -1], [1, 1, 1], [1, -1, 1]] },
  { n: [-1, 0, 0], c: [[-1, -1, 1], [-1, 1, 1], [-1, 1, -1], [-1, -1, -1]] },
  { n: [0, 1, 0], c: [[-1, 1, 1], [1, 1, 1], [1, 1, -1], [-1, 1, -1]] },
  { n: [0, -1, 0], c: [[-1, -1, -1], [1, -1, -1], [1, -1, 1], [-1, -1, 1]] },
  { n: [0, 0, 1], c: [[-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1]] },
  { n: [0, 0, -1], c: [[1, -1, -1], [-1, -1, -1], [-1, 1, -1], [1, 1, -1]] },
];

function srgbToLinear(c: number) { return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }
function colorFactor(hex: string): [number, number, number, number] {
  const h = hex.replace('#', '');
  const [r, g, b] = [0, 2, 4].map(i => srgbToLinear(parseInt(h.slice(i, i + 2), 16) / 255));
  return [r, g, b, 1];
}

export function modelGltf(s: Snapshot): Buffer {
  const model = buildModel(s.version.layout, { roof: true, items: true });
  // One primitive per level, kind and colour: few draw calls, and the parts stay separable in a 3D tool.
  const groups = new Map<string, Box[]>();
  for (const b of model.boxes) {
    const key = `${b.level}|${b.kind}|${b.color}`;
    const list = groups.get(key);
    if (list) list.push(b); else groups.set(key, [b]);
  }
  const materials: { name: string; pbrMetallicRoughness: { baseColorFactor: number[]; metallicFactor: number; roughnessFactor: number } }[] = [];
  const materialIndex = new Map<string, number>();
  const chunks: Buffer[] = [];
  let byteOffset = 0;
  const bufferViews: object[] = [], accessors: object[] = [];
  const meshesByLevel = new Map<number, object[]>();

  const addView = (buf: Buffer, target: number) => {
    const pad = (4 - (buf.length % 4)) % 4;
    chunks.push(buf, Buffer.alloc(pad));
    bufferViews.push({ buffer: 0, byteOffset, byteLength: buf.length, target });
    byteOffset += buf.length + pad;
    return bufferViews.length - 1;
  };

  for (const [key, boxes] of groups) {
    const [levelS, kind, color] = key.split('|');
    const pos = new Float32Array(boxes.length * 24 * 3), nor = new Float32Array(boxes.length * 24 * 3);
    const idx = new Uint32Array(boxes.length * 36);
    const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
    boxes.forEach((b, bi) => {
      let v = bi * 24;
      FACES.forEach((f, fi) => {
        f.c.forEach((corner, ci) => {
          const p = [0, 1, 2].map(a => (b.center[a] + (corner[a] * b.size[a]) / 2) * M_PER_FT);
          pos.set(p, (v + ci) * 3);
          nor.set(f.n, (v + ci) * 3);
          p.forEach((x, a) => { min[a] = Math.min(min[a], x); max[a] = Math.max(max[a], x); });
        });
        const o = bi * 36 + fi * 6;
        idx.set([v, v + 1, v + 2, v, v + 2, v + 3], o); // counter-clockwise seen from outside (glTF front faces)
        v += 4;
      });
    });
    if (!materialIndex.has(color)) {
      materialIndex.set(color, materials.length);
      materials.push({ name: color, pbrMetallicRoughness: { baseColorFactor: colorFactor(color), metallicFactor: 0, roughnessFactor: 0.9 } });
    }
    const posView = addView(Buffer.from(pos.buffer), 34962), norView = addView(Buffer.from(nor.buffer), 34962), idxView = addView(Buffer.from(idx.buffer), 34963);
    accessors.push({ bufferView: posView, componentType: 5126, count: boxes.length * 24, type: 'VEC3', min, max });
    accessors.push({ bufferView: norView, componentType: 5126, count: boxes.length * 24, type: 'VEC3' });
    accessors.push({ bufferView: idxView, componentType: 5125, count: boxes.length * 36, type: 'SCALAR' });
    const a = accessors.length;
    const level = Number(levelS);
    const list = meshesByLevel.get(level) ?? [];
    list.push({ attributes: { POSITION: a - 3, NORMAL: a - 2 }, indices: a - 1, material: materialIndex.get(color), extras: { kind } });
    meshesByLevel.set(level, list);
  }

  const levels = [...meshesByLevel.keys()].sort((a, b) => a - b);
  const meshes = levels.map(l => ({ name: `Level ${l}`, primitives: meshesByLevel.get(l) }));
  const buffer = Buffer.concat(chunks);
  const gltf = {
    asset: {
      version: '2.0', generator: 'HouseVision export-worker',
      copyright: `${s.project.name}. ${DISCLAIMER}`,
      extras: { project: s.project.name, version: versionLine(s), exported: dateLine(s), units: 'metres', disclaimer: DISCLAIMER, indicativeDimensions: true },
    },
    scene: 0,
    scenes: [{ name: s.project.name, nodes: levels.map((_, i) => i) }],
    nodes: levels.map((l, i) => ({ name: l === 0 ? 'Ground floor' : `Floor ${l}`, mesh: i })),
    meshes, materials, accessors, bufferViews,
    buffers: [{ byteLength: buffer.length, uri: `data:application/octet-stream;base64,${buffer.toString('base64')}` }],
  };
  return Buffer.from(JSON.stringify(gltf), 'utf8');
}
