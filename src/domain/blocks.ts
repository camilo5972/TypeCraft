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
  Torch: 9,
  Water: 10,
  TorchEast: 11,
  TorchWest: 12,
  TorchSouth: 13,
  TorchNorth: 14,
  Lava: 15,
  CaveRock: 16,
  Sheep: 17,
  Chicken: 18,
  Pig: 34,
  Campfire: 35,
  Fence: 19,
  Window: 20,
  WindowX: 21,
  Door: 22,
  DoorX: 23,
  DoorTop: 24,
  DoorTopX: 25,
  OpenDoor: 26,
  OpenDoorX: 27,
  OpenDoorTop: 28,
  OpenDoorTopX: 29,
  Ladder: 30,
  LadderEast: 31,
  LadderSouth: 32,
  LadderWest: 33,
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

export const RESOURCES: readonly BlockId[] = [
  ...HOTBAR_BLOCKS,
  Block.Torch,
  Block.Water,
  Block.Lava,
  Block.CaveRock,
];

export const ANIMALS: readonly BlockId[] = [Block.Sheep, Block.Chicken, Block.Pig];

export const OBJECTS: readonly BlockId[] = [
  Block.Fence,
  Block.Door,
  Block.Window,
  Block.Ladder,
  Block.Campfire,
];
export function isDoor(block: number) {
  return block >= Block.Door && block <= Block.OpenDoorTopX;
}
export function isLadder(block: number) {
  return block >= Block.Ladder && block <= Block.LadderWest;
}
export function isTorch(block: number) {
  return block === Block.Torch || (block >= Block.TorchEast && block <= Block.TorchNorth);
}

export function isSolid(block: number) {
  return (
    block !== Block.Air &&
    !isLadder(block) &&
    !(isDoor(block) && block >= Block.OpenDoor) &&
    !isTorch(block) &&
    block !== Block.Campfire &&
    block !== Block.Water &&
    block !== Block.Lava &&
    block !== Block.Sheep &&
    block !== Block.Chicken &&
    block !== Block.Pig
  );
}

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
  [Block.Torch]: 'Torch',
  [Block.TorchEast]: 'Torch',
  [Block.TorchWest]: 'Torch',
  [Block.TorchSouth]: 'Torch',
  [Block.TorchNorth]: 'Torch',
  [Block.Water]: 'Water',
  [Block.Lava]: 'Lava',
  [Block.CaveRock]: 'Cave Rock',
  [Block.Sheep]: 'Sheep',
  [Block.Chicken]: 'Chicken',
  [Block.Pig]: 'Pig',
  [Block.Campfire]: 'Campfire',
  [Block.Fence]: 'Fence',
  [Block.Window]: 'Window',
  [Block.WindowX]: 'Window',
  [Block.Door]: 'Door',
  [Block.DoorX]: 'Door',
  [Block.DoorTop]: 'Door',
  [Block.DoorTopX]: 'Door',
  [Block.OpenDoor]: 'Door',
  [Block.OpenDoorX]: 'Door',
  [Block.OpenDoorTop]: 'Door',
  [Block.OpenDoorTopX]: 'Door',
  [Block.Ladder]: 'Ladder',
  [Block.LadderEast]: 'Ladder',
  [Block.LadderSouth]: 'Ladder',
  [Block.LadderWest]: 'Ladder',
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
