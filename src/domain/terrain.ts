import {
  Block,
  CHUNK_SIZE,
  WORLD_HEIGHT,
  WORLD_SIZE,
  type BlockId,
  type PersistedChunkEdits,
} from './blocks.ts';

export interface ChunkEditSnapshot {
  chunkX: number;
  chunkZ: number;
  edits: string;
}

function hash2(seed: number, x: number, z: number) {
  let value = Math.imul(x, 0x1f123bb5) ^ Math.imul(z, 0x5f356495) ^ seed;
  value = Math.imul(value ^ (value >>> 15), 0x2c1b3c6d);
  value = Math.imul(value ^ (value >>> 12), 0x297a2d39);
  return (value ^ (value >>> 15)) >>> 0;
}

function smooth(value: number) {
  return value * value * (3 - 2 * value);
}

function randomValue(seed: number, x: number, z: number) {
  return (hash2(seed, x, z) / 0xffffffff) * 2 - 1;
}

function valueNoise(seed: number, x: number, z: number) {
  const x0 = Math.floor(x);
  const z0 = Math.floor(z);
  const tx = smooth(x - x0);
  const tz = smooth(z - z0);
  const a = randomValue(seed, x0, z0);
  const b = randomValue(seed, x0 + 1, z0);
  const c = randomValue(seed, x0, z0 + 1);
  const d = randomValue(seed, x0 + 1, z0 + 1);
  const top = a + (b - a) * tx;
  const bottom = c + (d - c) * tx;
  return top + (bottom - top) * tz;
}

export function terrainHeight(seed: number, x: number, z: number) {
  const broad = valueNoise(seed, x / 54, z / 54) * 12;
  const rolling = valueNoise(seed ^ 0x37a5, x / 20, z / 20) * 4;
  return Math.max(12, Math.min(92, Math.round(38 + broad + rolling)));
}

export function findSpawnPosition(world: VoxelWorld) {
  const center = Math.floor(WORLD_SIZE / 2);
  for (let radius = 0; radius <= 8; radius += 1) {
    for (let x = center - radius; x <= center + radius; x += 1) {
      for (let z = center - radius; z <= center + radius; z += 1) {
        if (
          radius > 0 &&
          x !== center - radius &&
          x !== center + radius &&
          z !== center - radius &&
          z !== center + radius
        ) {
          continue;
        }
        const y = world.surfaceHeight(x, z) + 1;
        if (world.getBlock(x, y, z) === Block.Air && world.getBlock(x, y + 1, z) === Block.Air) {
          return { x: x + 0.5, y, z: z + 0.5 };
        }
      }
    }
  }
  return { x: center + 0.5, y: world.surfaceHeight(center, center) + 1, z: center + 0.5 };
}

export class VoxelWorld {
  readonly edits = new Map<string, BlockId>();
  private readonly heightCache = new Int16Array(WORLD_SIZE * WORLD_SIZE);
  private readonly treeCache = new Map<
    number,
    { x: number; z: number; base: number; exists: boolean }
  >();

  constructor(
    readonly worldId: string,
    readonly seed: number,
    chunks: readonly PersistedChunkEdits[] = [],
  ) {
    for (const chunk of chunks) {
      if (chunk.worldId !== worldId) continue;
      this.importChunk(chunk.chunkX, chunk.chunkZ, chunk.edits);
    }
  }

  getBlock(x: number, y: number, z: number): BlockId {
    if (x < 0 || x >= WORLD_SIZE || z < 0 || z >= WORLD_SIZE || y < 0 || y >= WORLD_HEIGHT) {
      return Block.Air;
    }

    const key = this.key(x, y, z);
    if (this.edits.has(key)) return this.edits.get(key) ?? Block.Air;

    const height = this.surfaceHeight(x, z);
    if (y <= height) {
      if (y === height) return Block.Grass;
      if (y >= height - 4) return Block.Dirt;
      return Block.Stone;
    }

    const tree = this.treeBlock(x, y, z);
    return tree;
  }

  surfaceHeight(x: number, z: number) {
    const index = z * WORLD_SIZE + x;
    const cached = this.heightCache[index];
    if (cached !== 0) return cached;
    const height = terrainHeight(this.seed, x, z);
    this.heightCache[index] = height;
    return height;
  }

  setBlock(x: number, y: number, z: number, block: BlockId) {
    if (x < 0 || x >= WORLD_SIZE || z < 0 || z >= WORLD_SIZE || y <= 0 || y >= WORLD_HEIGHT) {
      return false;
    }

    const key = this.key(x, y, z);
    const original = this.generatedBlock(x, y, z);
    if (block === original) this.edits.delete(key);
    else this.edits.set(key, block);
    return true;
  }

  exportChunk(chunkX: number, chunkZ: number): ChunkEditSnapshot {
    const local: Record<string, number> = {};
    const startX = chunkX * CHUNK_SIZE;
    const startZ = chunkZ * CHUNK_SIZE;

    for (const [key, block] of this.edits) {
      const [x, y, z] = key.split(',').map(Number);
      if (Math.floor(x / CHUNK_SIZE) !== chunkX || Math.floor(z / CHUNK_SIZE) !== chunkZ) {
        continue;
      }
      const localX = x - startX;
      const localZ = z - startZ;
      const packed = (y * CHUNK_SIZE + localZ) * CHUNK_SIZE + localX;
      local[String(packed)] = block;
    }

    return { chunkX, chunkZ, edits: JSON.stringify(local) };
  }

  generatedBlock(x: number, y: number, z: number): BlockId {
    const height = this.surfaceHeight(x, z);
    if (y <= height) {
      if (y === height) return Block.Grass;
      if (y >= height - 4) return Block.Dirt;
      return Block.Stone;
    }
    return this.treeBlock(x, y, z);
  }

  private treeBlock(x: number, y: number, z: number): BlockId {
    const cellX = Math.floor(x / 9);
    const cellZ = Math.floor(z / 9);
    const cellKey = cellZ * 29 + cellX;
    let tree = this.treeCache.get(cellKey);
    if (!tree) {
      const treeSeed = hash2(this.seed ^ 0x2d91, cellX, cellZ);
      const treeX = cellX * 9 + 4 + (treeSeed % 3) - 1;
      const treeZ = cellZ * 9 + 4 + ((treeSeed >>> 2) % 3) - 1;
      const exists =
        treeSeed % 7 === 0 &&
        treeX >= 2 &&
        treeX < WORLD_SIZE - 2 &&
        treeZ >= 2 &&
        treeZ < WORLD_SIZE - 2;
      tree = {
        x: treeX,
        z: treeZ,
        base: exists ? this.surfaceHeight(treeX, treeZ) : 0,
        exists,
      };
      this.treeCache.set(cellKey, tree);
    }
    if (!tree.exists) return Block.Air;

    const dx = Math.abs(x - tree.x);
    const dz = Math.abs(z - tree.z);
    if (dx === 0 && dz === 0 && y > tree.base && y <= tree.base + 4) {
      return Block.Log;
    }

    const layer = y - (tree.base + 4);
    if (layer < 0 || layer > 3 || dx > 2 || dz > 2) return Block.Air;
    if (layer === 3) return dx + dz <= 1 ? Block.Leaves : Block.Air;
    if (layer === 2 && dx === 2 && dz === 2) return Block.Air;
    return Block.Leaves;
  }

  private importChunk(chunkX: number, chunkZ: number, serialized: string) {
    let parsed: Record<string, number>;
    try {
      parsed = JSON.parse(serialized) as Record<string, number>;
    } catch {
      return;
    }

    const originX = chunkX * CHUNK_SIZE;
    const originZ = chunkZ * CHUNK_SIZE;
    for (const [packedKey, rawBlock] of Object.entries(parsed)) {
      const packed = Number(packedKey);
      const x = packed % CHUNK_SIZE;
      const z = Math.floor(packed / CHUNK_SIZE) % CHUNK_SIZE;
      const y = Math.floor(packed / (CHUNK_SIZE * CHUNK_SIZE));
      const block = Number(rawBlock);
      if (
        Number.isInteger(packed) &&
        x >= 0 &&
        z >= 0 &&
        y >= 0 &&
        y < WORLD_HEIGHT &&
        block >= Block.Air &&
        block <= Block.Glass
      ) {
        this.edits.set(this.key(originX + x, y, originZ + z), block as BlockId);
      }
    }
  }

  private key(x: number, y: number, z: number) {
    return `${x},${y},${z}`;
  }
}
