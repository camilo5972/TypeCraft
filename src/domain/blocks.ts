export const CHUNK_SIZE = 16;
export const WORLD_SIZE = 256;
export const WORLD_HEIGHT = 128;

export const Block = {
  Air: 0,
  Grass: 1,
  Dirt: 2,
  Stone: 3,
  Sand: 4,
  Log: 5,
  Planks: 6,
  Leaves: 7,
  Glass: 8,
} as const;

export type BlockId = (typeof Block)[keyof typeof Block];

export const HOTBAR_BLOCKS: readonly BlockId[] = [
  Block.Grass,
  Block.Dirt,
  Block.Stone,
  Block.Sand,
  Block.Log,
  Block.Planks,
  Block.Leaves,
  Block.Glass,
];

export const BLOCK_NAMES: Record<BlockId, string> = {
  [Block.Air]: 'Air',
  [Block.Grass]: 'Grass',
  [Block.Dirt]: 'Dirt',
  [Block.Stone]: 'Stone',
  [Block.Sand]: 'Sand',
  [Block.Log]: 'Log',
  [Block.Planks]: 'Planks',
  [Block.Leaves]: 'Leaves',
  [Block.Glass]: 'Glass',
};

export interface PlayerPose {
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  selectedBlock: BlockId;
}

export interface PersistedChunkEdits {
  id: string;
  worldId: string;
  chunkX: number;
  chunkZ: number;
  edits: string;
  updatedAt: number;
}

export function chunkId(worldId: string, chunkX: number, chunkZ: number) {
  return `${worldId}:${chunkX}:${chunkZ}`;
}
