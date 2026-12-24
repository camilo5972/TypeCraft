import { doorModel, models, fenceParts } from '../domain/objects.ts';
import { torchParts } from '../domain/torches.ts';
import {
  BARK_TILE,
  END_TILE,
  FLAME_TILE,
  WOOD_TILE,
  PANE_TILE,
  GOLD_TILE,
  BRACKET_TILE,
  tileFor,
} from './atlas.ts';
import { Block, isDoor, isSolid, isTorch, CHUNK_SIZE, WORLD_HEIGHT } from '../domain/blocks.ts';
import { VoxelWorld } from '../domain/terrain.ts';

export const TORCH_RANGE = 6;

function emitsLight(id: number) {
  return id === Block.Campfire || isTorch(id);
}

// Multi-source flood fill through open cells. The strongest light reaches each cell first.
function opaque(id: number) {
  return id < Block.Fence && id !== Block.Glass && isSolid(id);
}
function torchLight(blocks: Uint8Array, width: number, height: number) {
  const light = new Uint8Array(blocks.length);
  const queue: number[] = [];
  for (let i = 0; i < blocks.length; i++) {
    if (emitsLight(blocks[i])) {
      light[i] = TORCH_RANGE;
      queue.push(i);
    }
  }
  const plane = width * height;
  const steps = [-1, 1, -width, width, -plane, plane];
  for (let head = 0; head < queue.length; head++) {
    const cell = queue[head];
    const level = light[cell] - 1;
    if (!level) continue;
    const x = cell % width;
    const y = Math.floor(cell / width) % height;
    for (const step of steps) {
      if ((step === -1 && x === 0) || (step === 1 && x === width - 1)) continue;
      if ((step === -width && y === 0) || (step === width && y === height - 1)) continue;
      const next = cell + step;
      if (next < 0 || next >= blocks.length || light[next]) continue;
      if (opaque(blocks[next])) continue;
      light[next] = level;
      queue.push(next);
    }
  }
  return light;
}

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

export const UVS: readonly (readonly [number, number])[] = [
  [0, 0],
  [0, 1],
  [1, 1],
  [1, 0],
];
export const TRIANGLE_ORDER = [0, 1, 2, 0, 2, 3] as const;
export const FACES: readonly Face[] = [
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
  const padding = world.base === 'dungeons' ? TORCH_RANGE : 1;
  const paddedWidth = width + 2 * padding;
  const paddedDepth = depth + 2 * padding;
  const paddedHeight = WORLD_HEIGHT + 2;
  const blocks = previous?.blocks ?? new Uint8Array(paddedWidth * paddedHeight * paddedDepth);
  const index = (x: number, y: number, z: number) => (z * paddedHeight + y) * paddedWidth + x;

  const changed = new Uint8Array(width * depth);
  if (previous) {
    // The padded layer also holds neighbours used for face visibility and corner shading.
    for (const edit of edits) {
      const x = edit.x - minX;
      const z = edit.z - minZ;
      if (x < -padding || x >= width + padding || z < -padding || z >= depth + padding) continue;
      blocks[index(x + padding, edit.y + 1, z + padding)] = edit.block;
      for (let row = Math.max(0, z - padding); row <= Math.min(depth - 1, z + padding); row++) {
        changed.fill(
          1,
          row * width + Math.max(0, x - padding),
          row * width + Math.min(width, x + padding + 1),
        );
      }
    }
  } else {
    for (let z = -padding; z < depth + padding; z += 1) {
      for (let x = -padding; x < width + padding; x += 1) {
        const worldX = minX + x;
        const worldZ = minZ + z;
        if (worldX < 0 || worldX >= 256 || worldZ < 0 || worldZ >= 256) continue;
        const top = Math.min(WORLD_HEIGHT - 1, world.surfaceHeight(worldX, worldZ) + 8);
        for (let y = 0; y <= top; y += 1) {
          blocks[index(x + padding, y + 1, z + padding)] = world.generatedBlock(worldX, y, worldZ);
        }
      }
      yield;
    }

    // Apply saved changes once, including builds above the natural canopy.
    for (const [key, block] of world.edits) {
      const [worldX, y, worldZ] = key.split(',').map(Number);
      if (
        worldX >= minX - padding &&
        worldX < maxX + padding &&
        worldZ >= minZ - padding &&
        worldZ < maxZ + padding &&
        y >= 0 &&
        y < WORLD_HEIGHT
      ) {
        blocks[index(worldX - minX + padding, y + 1, worldZ - minZ + padding)] = block;
      }
    }
  }

  const light =
    world.base === 'dungeons' ? torchLight(blocks, paddedWidth, paddedHeight) : undefined;
  const offsets = new Uint32Array(width * depth + 1);
  // Mirrors Vertex in scene.ts: xyz + tile, signed normal, UV.
  let bytes = new Uint8Array(
    previous ? previous.vertices.length + edits.length * 72 * VERTEX_BYTES : 4096 * VERTEX_BYTES,
  );
  let words = new Uint16Array(bytes.buffer);
  let cursor = 0;

  function ensureCapacity(extra: number) {
    const required = cursor + extra;
    if (required <= bytes.length) return;
    const next = new Uint8Array(Math.max(required, bytes.length * 2));
    next.set(bytes.subarray(0, cursor));
    bytes = next;
    words = new Uint16Array(next.buffer);
  }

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
        ensureCapacity(end - start);
        bytes.set(previous.vertices.subarray(start, end), cursor);
        cursor += end - start;
        continue;
      }
      for (let y = 0; y < WORLD_HEIGHT; y += 1) {
        const block = blocks[index(x + padding, y + 1, z + padding)];
        if (block === 0) continue;

        const object =
          block === Block.Fence
            ? fenceParts((dx, dz) => blocks[index(x + padding + dx, y + 1, z + padding + dz)])
            : isDoor(block)
              ? doorModel(
                  block,
                  (dx, dz) => blocks[index(x + padding + dx, y + 1, z + padding + dz)],
                )
              : models[block];
        const parts = object ?? torchParts[block];
        for (let partIndex = 0; partIndex < (parts?.length ?? 1); partIndex++) {
          const bounds = parts?.[partIndex];
          for (let faceIndex = 0; faceIndex < FACES.length; faceIndex += 1) {
            const face = FACES[faceIndex];
            const [nx, ny, nz] = face.normal;
            const outside = index(x + padding + nx, y + 1 + ny, z + padding + nz);
            const neighbour = blocks[outside];
            if (!bounds && !isTorch(neighbour) && (neighbour === block || opaque(neighbour)))
              continue;
            const material = object?.[partIndex][6];
            // Only draw the wide faces of the two intersecting flame panels.
            const alongX = bounds && bounds[3] - bounds[0] > bounds[5] - bounds[2];
            if (material === 'fire' && !(alongX ? nz : nx)) continue;
            const tile = object
              ? material === 'fire'
                ? FLAME_TILE
                : material === 'log'
                  ? (alongX ? nx : nz)
                    ? END_TILE
                    : BARK_TILE
                  : material === 'glass'
                    ? PANE_TILE
                    : material === 'metal'
                      ? GOLD_TILE
                      : WOOD_TILE
              : partIndex === 0
                ? tileFor(block, ny)
                : BRACKET_TILE;
            // Each edge samples the padded layer just outside this face.
            const sx = paddedWidth;
            const sz = paddedWidth * paddedHeight;
            const a = nx ? sz : 1;
            const b = ny ? sz : sx;
            const dark = (offset: number) => (opaque(blocks[outside + offset]) ? 0.13 : 0);
            const left = dark(-a),
              right = dark(a),
              low = dark(-b),
              high = dark(b);
            ensureCapacity(6 * VERTEX_BYTES);
            for (const cornerIndex of TRIANGLE_ORDER) {
              const corner = face.corners[cornerIndex];
              const word = cursor / 2;
              words[word] = minX + x + corner[0];
              words[word + 1] = y + corner[1];
              words[word + 2] = minZ + z + corner[2];
              // Model vertices use sixteenths of a block in the same packed buffer.
              if (bounds) {
                words[word] = (minX + x) * 16 + Number(bounds[corner[0] * 3]);
                words[word + 1] = y * 16 + Number(bounds[1 + corner[1] * 3]);
                words[word + 2] = (minZ + z) * 16 + Number(bounds[2 + corner[2] * 3]);
              }
              words[word + 3] = tile;
              const ao =
                1 -
                ((nx ? corner[2] : corner[0]) ? right : left) -
                ((ny ? corner[2] : corner[1]) ? high : low);
              const intensity = Math.round(127 * ao);
              bytes[cursor + 8] = nx * intensity;
              bytes[cursor + 9] = ny * intensity;
              bytes[cursor + 10] = nz * intensity;
              // Warm the vertices shared with a torch, including across chunk edges.
              const edgeA = (nx ? corner[2] : corner[0]) ? a : -a;
              const edgeB = (ny ? corner[2] : corner[1]) ? b : -b;
              if (block === Block.Campfire && material !== 'log') {
                bytes[cursor + 11] = 127;
              } else if (light) {
                const level =
                  light[outside] +
                  light[outside + edgeA] +
                  light[outside + edgeB] +
                  light[outside + edgeA + edgeB];
                bytes[cursor + 11] = Math.round(
                  127 * (isTorch(block) ? 1 : level / (4 * TORCH_RANGE)),
                );
              } else if (
                emitsLight(neighbour) ||
                emitsLight(blocks[outside + edgeA]) ||
                emitsLight(blocks[outside + edgeB]) ||
                emitsLight(blocks[outside + edgeA + edgeB])
              ) {
                bytes[cursor + 11] = 127;
              }
              const [u, v] = UVS[cornerIndex];
              bytes[cursor + 12] = (ny ? u : v) * 255;
              bytes[cursor + 13] = (ny ? v : 1 - u) * 255;
              if (isTorch(block) && partIndex === 0 && ny) bytes[cursor + 13] = ny > 0 ? 0 : 255;
              cursor += VERTEX_BYTES;
            }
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
