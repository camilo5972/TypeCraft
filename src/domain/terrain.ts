import {
  Block,
  CHUNK_SIZE,
  WORLD_HEIGHT,
  WORLD_SIZE,
  type BlockId,
  type PersistedChunkEdits,
} from './blocks.ts';

export type WorldBase = 'hills' | 'dungeons';

const DUNGEON_FLOOR = 24;
const DUNGEON_ROOF = 36;
const ROOM_SPACING = 24;

// Each chamber has four exits. Both sides of an exit share the same tunnel curve.
function dungeonClearance(seed: number, x: number, z: number) {
  if (x < 2 || z < 2 || x >= WORLD_SIZE - 2 || z >= WORLD_SIZE - 2) return 0;
  const rx = x - WORLD_SIZE / 2;
  const rz = z - WORLD_SIZE / 2;
  const roomX = Math.round(rx / ROOM_SPACING);
  const roomZ = Math.round(rz / ROOM_SPACING);
  const dx = rx - roomX * ROOM_SPACING;
  const dz = rz - roomZ * ROOM_SPACING;
  const ax = Math.abs(dx);
  const az = Math.abs(dz);
  const room = hash2(seed, roomX, roomZ);
  const hall = (roomX === 0 && roomZ === 0) || room % 3 === 0;
  if (hall && ax <= 7 && az <= 7) {
    if (ax === 5 && az === 5) return 0;
    return ax === 7 || az === 7 ? 5 : 7;
  }
  const rock = valueNoise(seed ^ 0x56d3, x / 4, z / 4);
  const radius = 6 + (room % 4) + rock * 2;
  if (dx * dx + dz * dz <= radius * radius) {
    return Math.max(4, Math.round(9 - (ax + az) * 0.35 + rock * 2));
  }
  const bendX = Math.round(valueNoise(seed, x / 7, roomZ * 8) * 2);
  const bendZ = Math.round(valueNoise(seed ^ 0x7351, roomX * 8, z / 7) * 2);
  if (Math.abs(dz - bendX) <= 2 || Math.abs(dx - bendZ) <= 2) {
    return rock > 0 ? 5 : 4;
  }
  return 0;
}

const COLUMN_HEIGHT = DUNGEON_ROOF - DUNGEON_FLOOR + 1;
const chambers = ['lake', 'bridge', 'guardians', 'cave', 'cave'] as const;

function chamberKind(x: number, z: number, hash: number) {
  if (x === 0 && z === 0) return 'entry';
  if (x === 0 && z === -1) return 'bridge';
  if (x === 1 && z === 0) return 'lake';
  if (x === -1 && z === 0) return 'guardians';
  return chambers[hash % chambers.length];
}

// Two hooded stone guardians face the central aisle, each holding a torch.
function guardian(column: Uint8Array, side: number, forward: number) {
  const width = Math.abs(forward);
  if (width > 2 || side < -2 || side > 1) return;
  column[1] = Block.Stone;
  if (side >= 0) {
    if (width === 1) column.fill(Block.Stone, 2, 4);
    if (width <= 1) column.fill(Block.Stone, 4, 7);
    if (width === 2) column.fill(Block.CaveRock, 4, 6);
    if (width <= 1) column.fill(Block.CaveRock, 7, 9);
    if (side === 0 && width === 1) column[7] = Block.Glass;
    if (width === 0) column[9] = Block.Stone;
  } else if (width === 2 && forward > 0) {
    column[4] = Block.Stone;
    if (side === -2) column[5] = Block.Torch;
  } else if (side === -1 && width === 0) {
    column.fill(Block.Planks, 3, 6);
  }
}

function buildDungeonColumn(seed: number, x: number, z: number, column: Uint8Array) {
  column.fill(Block.CaveRock);
  if (x < 2 || z < 2 || x >= WORLD_SIZE - 2 || z >= WORLD_SIZE - 2) return;
  const rx = Math.round((x - WORLD_SIZE / 2) / ROOM_SPACING);
  const rz = Math.round((z - WORLD_SIZE / 2) / ROOM_SPACING);
  const dx = x - WORLD_SIZE / 2 - rx * ROOM_SPACING;
  const dz = z - WORLD_SIZE / 2 - rz * ROOM_SPACING;
  const ax = Math.abs(dx);
  const az = Math.abs(dz);
  const hash = hash2(seed, rx, rz);
  const kind = chamberKind(rx, rz, hash);
  const noise = valueNoise(seed ^ 0x7ac3, x / 4, z / 4);
  let clearance = dungeonClearance(seed, x, z);
  if (kind === 'guardians' && ax <= 9 && az <= 8) {
    clearance = ax >= 8 ? 7 : 11;
  } else if (kind === 'bridge' && ax <= 9 && az <= 8) {
    clearance = 10 - Math.floor(ax / 3) + Math.round(noise);
  } else if (kind === 'lake' && dx * dx + dz * dz <= 100 + 14 * noise) {
    clearance = Math.max(5, Math.round(10 - (ax + az) / 4 + noise));
  }
  if (!clearance) return;
  column.fill(Block.Air, 1, clearance + 1);
  if (kind === 'bridge') {
    // A level deck joins both banks. The stone rim leaves three walkable lanes.
    if (az <= 4 && ax <= 7) {
      column[0] = ax <= 1 ? Block.Planks : ax === 2 ? Block.Stone : Block.Lava;
      if (ax === 2) {
        column[1] = Block.Stone;
        if (az === 4 || az === 0) column[2] = Block.Torch;
      }
    }
    if (ax === 3 && az === 5) column.fill(Block.Stone, 1, 6);
    if (ax <= 3 && az === 5) column[6] = Block.Stone;
    if (ax === 7 && az === 5) column[1] = Block.Torch;
  } else if (kind === 'lake') {
    const shore = (dx - 1) ** 2 + dz * dz * 1.4;
    if (shore < 40 + 12 * noise) column[0] = Block.Water;
    if (ax === 5 && az === 5) column[1] = Block.Torch;
    if (dx === 5 && dz === 0) column.fill(Block.Water, 1, clearance + 1);
    if (ax === 1 && dz === 0) column[0] = Block.Stone;
  } else if (kind === 'guardians') {
    guardian(column, ax - 5, az - 4);
    if (ax === 2 && az === 7) column[1] = Block.Torch;
  } else if (ax === 4 && az === 5) {
    column[1] = Block.Torch;
  }
}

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
  if (world.base === 'dungeons') {
    return { x: center + 0.5, y: DUNGEON_FLOOR + 1, z: center + 0.5 };
  }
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
  private readonly dungeonColumns?: Uint8Array;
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
    readonly base: WorldBase = 'hills',
    layoutVersion = 2,
  ) {
    if (base === 'dungeons' && layoutVersion >= 2) {
      this.dungeonColumns = new Uint8Array(WORLD_SIZE * WORLD_SIZE * COLUMN_HEIGHT);
    }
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

    return this.generatedBlock(x, y, z);
  }

  surfaceHeight(x: number, z: number) {
    if (this.base === 'dungeons') return DUNGEON_ROOF;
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
    if (this.base === 'dungeons') {
      if (y > DUNGEON_ROOF) return Block.Air;
      if (y < DUNGEON_FLOOR) return Block.CaveRock;
      if (this.dungeonColumns) {
        const start = (z * WORLD_SIZE + x) * COLUMN_HEIGHT;
        // The floor is always solid or liquid, so zero means not generated yet.
        if (!this.dungeonColumns[start]) {
          buildDungeonColumn(
            this.seed,
            x,
            z,
            this.dungeonColumns.subarray(start, start + COLUMN_HEIGHT),
          );
        }
        return this.dungeonColumns[start + y - DUNGEON_FLOOR] as BlockId;
      }
      if (y === DUNGEON_FLOOR) return Block.CaveRock;
      // Store clearance plus one so a solid column can also be cached.
      const index = z * WORLD_SIZE + x;
      if (!this.heightCache[index]) this.heightCache[index] = dungeonClearance(this.seed, x, z) + 1;
      if (y - DUNGEON_FLOOR >= this.heightCache[index]) return Block.CaveRock;
      if (y === DUNGEON_FLOOR + 1) {
        const dx = Math.abs((x - WORLD_SIZE / 2) % ROOM_SPACING);
        const dz = Math.abs((z - WORLD_SIZE / 2) % ROOM_SPACING);
        if ((dx === 4 || dx === ROOM_SPACING - 4) && (dz === 5 || dz === ROOM_SPACING - 5))
          return Block.Torch;
      }
      return Block.Air;
    }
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
        Number.isInteger(block) &&
        block >= Block.Air &&
        (block <= Block.LadderWest || block === Block.Campfire)
      ) {
        this.edits.set(this.key(originX + x, y, originZ + z), block as BlockId);
      }
    }
  }

  private key(x: number, y: number, z: number) {
    return `${x},${y},${z}`;
  }
}
