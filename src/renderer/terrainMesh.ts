import { tileFor } from './atlas.ts';
import { CHUNK_SIZE, WORLD_HEIGHT } from '../domain/blocks.ts';
import { VoxelWorld } from '../domain/terrain.ts';

export const TERRAIN_RENDER_RADIUS = 2;

export const VERTEX_BYTES = 16;
export interface TerrainMeshData {
  vertices: Uint8Array;
  vertexCount: number;
  blocks: Uint8Array;
  offsets: Uint32Array;
}

type Corner = readonly [number, number, number];
type Face = {
  normal: readonly [number, number, number];
  corners: readonly [Corner, Corner, Corner, Corner];
};

const UVS: readonly (readonly [number, number])[] = [
  [0, 0],
  [0, 1],
  [1, 1],
  [1, 0],
];
const TRIANGLE_ORDER = [0, 1, 2, 0, 2, 3] as const;
const FACES: readonly Face[] = [
  {
    normal: [0, 1, 0],
    corners: [
      [0, 1, 0],
      [0, 1, 1],
      [1, 1, 1],
      [1, 1, 0],
    ],
  },
  {
    normal: [0, -1, 0],
    corners: [
      [0, 0, 1],
      [0, 0, 0],
      [1, 0, 0],
      [1, 0, 1],
    ],
  },
  {
    normal: [0, 0, 1],
    corners: [
      [0, 0, 1],
      [1, 0, 1],
      [1, 1, 1],
      [0, 1, 1],
    ],
  },
  {
    normal: [0, 0, -1],
    corners: [
      [1, 0, 0],
      [0, 0, 0],
      [0, 1, 0],
      [1, 1, 0],
    ],
  },
  {
    normal: [1, 0, 0],
    corners: [
      [1, 0, 1],
      [1, 0, 0],
      [1, 1, 0],
      [1, 1, 1],
    ],
  },
  {
    normal: [-1, 0, 0],
    corners: [
      [0, 0, 0],
      [0, 0, 1],
      [0, 1, 1],
      [0, 1, 0],
    ],
  },
];

export function buildTerrainMesh(
  world: VoxelWorld,
  centerChunkX: number,
  centerChunkZ: number,
  previous?: TerrainMeshData,
  edits: readonly { x: number; y: number; z: number; block: number }[] = [],
): TerrainMeshData {
  const task = generateTerrainMesh(world, centerChunkX, centerChunkZ, previous, edits);
  let step = task.next();
  while (!step.done) step = task.next();
  return step.value;
}

export function* generateTerrainMesh(
  world: VoxelWorld,
  centerChunkX: number,
  centerChunkZ: number,
  previous?: TerrainMeshData,
  edits: readonly { x: number; y: number; z: number; block: number }[] = [],
): Generator<void, TerrainMeshData> {
  const minX = Math.max(0, centerChunkX * CHUNK_SIZE);
  const minZ = Math.max(0, centerChunkZ * CHUNK_SIZE);
  const maxX = Math.min(256, (centerChunkX + 1) * CHUNK_SIZE);
  const maxZ = Math.min(256, (centerChunkZ + 1) * CHUNK_SIZE);
  const width = maxX - minX;
  const depth = maxZ - minZ;
  const paddedWidth = width + 2;
  const paddedDepth = depth + 2;
  const paddedHeight = WORLD_HEIGHT + 2;
  const blocks = previous?.blocks ?? new Uint8Array(paddedWidth * paddedHeight * paddedDepth);
  const index = (x: number, y: number, z: number) => (z * paddedHeight + y) * paddedWidth + x;

  const changed = new Uint8Array(width * depth);
  if (previous) {
    // The padded layer also holds neighbours used for face visibility and corner shading.
    for (const edit of edits) {
      const x = edit.x - minX;
      const z = edit.z - minZ;
      if (x < -1 || x > width || z < -1 || z > depth) continue;
      blocks[index(x + 1, edit.y + 1, z + 1)] = edit.block;
      for (let row = Math.max(0, z - 1); row <= Math.min(depth - 1, z + 1); row++) {
        changed.fill(1, row * width + Math.max(0, x - 1), row * width + Math.min(width, x + 2));
      }
    }
  } else {
    for (let z = -1; z <= depth; z += 1) {
      for (let x = -1; x <= width; x += 1) {
        const worldX = minX + x;
        const worldZ = minZ + z;
        if (worldX < 0 || worldX >= 256 || worldZ < 0 || worldZ >= 256) continue;
        const top = Math.min(WORLD_HEIGHT - 1, world.surfaceHeight(worldX, worldZ) + 8);
        for (let y = 0; y <= top; y += 1) {
          blocks[index(x + 1, y + 1, z + 1)] = world.generatedBlock(worldX, y, worldZ);
        }
      }
      yield;
    }

    // Apply saved changes once, including builds above the natural canopy.
    for (const [key, block] of world.edits) {
      const [worldX, y, worldZ] = key.split(',').map(Number);
      if (
        worldX >= minX - 1 &&
        worldX <= maxX &&
        worldZ >= minZ - 1 &&
        worldZ <= maxZ &&
        y >= 0 &&
        y < WORLD_HEIGHT
      ) {
        blocks[index(worldX - minX + 1, y + 1, worldZ - minZ + 1)] = block;
      }
    }
  }

  const offsets = new Uint32Array(width * depth + 1);
  // Mirrors Vertex in scene.ts: xyz + tile, signed normal, UV.
  let bytes = new Uint8Array(
    previous ? previous.vertices.length + edits.length * 72 * VERTEX_BYTES : 4096 * VERTEX_BYTES,
  );
  let words = new Uint16Array(bytes.buffer);
  let cursor = 0;

  for (let z = 0; z < depth; z += 1) {
    for (let x = 0; x < width; x += 1) {
      const column = z * width + x;
      offsets[column] = cursor;
      if (previous && !changed[column]) {
        const start = previous.offsets[column];
        while (x + 1 < width && !changed[z * width + x + 1]) {
          x++;
          offsets[z * width + x] = cursor + previous.offsets[z * width + x] - start;
        }
        const end = previous.offsets[z * width + x + 1];
        bytes.set(previous.vertices.subarray(start, end), cursor);
        cursor += end - start;
        continue;
      }
      for (let y = 0; y < WORLD_HEIGHT; y += 1) {
        const block = blocks[index(x + 1, y + 1, z + 1)];
        if (block === 0) continue;

        for (let faceIndex = 0; faceIndex < FACES.length; faceIndex += 1) {
          const face = FACES[faceIndex];
          const [nx, ny, nz] = face.normal;
          const outside = index(x + 1 + nx, y + 1 + ny, z + 1 + nz);
          const neighbour = blocks[outside];
          if (neighbour !== 0 && (neighbour !== 8 || block === 8)) continue;
          const tile = tileFor(block, ny);
          // Each edge samples the padded layer just outside this face.
          const sx = paddedWidth;
          const sz = paddedWidth * paddedHeight;
          const a = nx ? sz : 1;
          const b = ny ? sz : sx;
          const dark = (offset: number) =>
            blocks[outside + offset] && blocks[outside + offset] !== 8 ? 0.13 : 0;
          const left = dark(-a),
            right = dark(a),
            low = dark(-b),
            high = dark(b);
          if (cursor + 6 * VERTEX_BYTES > bytes.length) {
            const next = new Uint8Array(bytes.length * 2);
            next.set(bytes);
            bytes = next;
            words = new Uint16Array(next.buffer);
          }
          for (const cornerIndex of TRIANGLE_ORDER) {
            const corner = face.corners[cornerIndex];
            const word = cursor / 2;
            words[word] = minX + x + corner[0];
            words[word + 1] = y + corner[1];
            words[word + 2] = minZ + z + corner[2];
            words[word + 3] = tile;
            const ao =
              1 -
              ((nx ? corner[2] : corner[0]) ? right : left) -
              ((ny ? corner[2] : corner[1]) ? high : low);
            const intensity = Math.round(127 * ao);
            bytes[cursor + 8] = nx * intensity;
            bytes[cursor + 9] = ny * intensity;
            bytes[cursor + 10] = nz * intensity;
            const [u, v] = UVS[cornerIndex];
            bytes[cursor + 12] = (ny ? u : v) * 255;
            bytes[cursor + 13] = (ny ? v : 1 - u) * 255;
            cursor += VERTEX_BYTES;
          }
        }
      }
    }
    yield;
  }

  offsets[width * depth] = cursor;
  return {
    blocks,
    offsets,
    vertices: previous ? bytes.subarray(0, cursor) : bytes.slice(0, cursor),
    vertexCount: cursor / VERTEX_BYTES,
  };
}
