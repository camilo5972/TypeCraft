import {
  WORLD_SIZE,
  WORLD_HEIGHT,
  ANIMALS,
  OBJECTS,
  RESOURCES,
  Block,
  type PlayerPose,
  type BlockId,
  type PersistedChunkEdits,
  CHUNK_SIZE,
} from '../domain/blocks.ts';
import type { WorldRecord } from '../storage/worldDatabase.ts';
import type { Animal, Voice } from './animals.ts';

export function cleanNickname(value: unknown) {
  if (typeof value !== 'string') return '';
  const name = value.trim().replace(/ +/g, ' ');
  return /^[\p{L}\p{N}][\p{L}\p{M}\p{N} _.-]{0,15}$/u.test(name) ? name : '';
}
export const skinNames = {
  miner: 'Forge Miner',
  scout: 'Forest Scout',
  guardian: 'Crystal Guardian',
} as const;
export type Skin = keyof typeof skinNames;
export function skinId(value: unknown): Skin {
  return value === 'scout' || value === 'guardian' ? value : 'miner';
}
export const MAX_PLAYERS = 4;
export type Role = 'host' | 'guest';
export const actions = [
  'startBreaking',
  'stopBreaking',
  'startAttacking',
  'stopAttacking',
  'place',
  'door',
] as const;
export type Action = (typeof actions)[number];
export type Edit = {
  x: number;
  y: number;
  z: number;
  block: BlockId;
  byGuest?: boolean;
  author?: number;
};
export type Actor = Pick<
  Animal,
  | 'kind'
  | 'x'
  | 'y'
  | 'z'
  | 'yaw'
  | 'hp'
  | 'phase'
  | 'gait'
  | 'head'
  | 'jump'
  | 'fall'
  | 'grazing'
  | 'flash'
  | 'lift'
> & { id?: number };
export interface Packet {
  connected?: number;
  roster?: number[];
  source?: number;
  target?: number;
  departed?: number;
  players?: { id: number; pose: PlayerPose }[];
  pose: PlayerPose;
  action?: Action;
  edits?: Edit[];
  animals?: Actor[];
  voice?: Parameters<Voice>;
}
export interface SharedWorld {
  world: WorldRecord;
  chunks: PersistedChunkEdits[];
}

function position(p: PlayerPose | Actor | Edit) {
  return (
    [p.x, p.y, p.z].every(Number.isFinite) &&
    p.x >= 0 &&
    p.z >= 0 &&
    p.x < WORLD_SIZE &&
    p.z < WORLD_SIZE &&
    p.y >= 0 &&
    p.y <= WORLD_HEIGHT + 1024
  );
}
function validPose(p: PlayerPose) {
  return (
    position(p) &&
    Number.isFinite(p.yaw) &&
    Number.isFinite(p.pitch) &&
    Math.abs(p.pitch) <= 1.46 &&
    (RESOURCES.includes(p.selectedBlock) ||
      ANIMALS.includes(p.selectedBlock) ||
      OBJECTS.includes(p.selectedBlock))
  );
}
function validActor(a: Actor) {
  return (
    (a.id === undefined || (Number.isSafeInteger(a.id) && a.id > 0)) &&
    ['pig', 'sheep', 'chicken'].includes(a.kind) &&
    position(a) &&
    [a.yaw, a.hp, a.phase, a.gait, a.head, a.jump, a.fall, a.grazing, a.flash, a.lift].every(
      Number.isFinite,
    )
  );
}
// Only the host may publish edits and actors. Guest requests go through the game's raycast.
export function readPacket(line: string, role: Role): Packet {
  const p: Packet = JSON.parse(line);
  if (
    p.connected !== undefined &&
    (role === 'host' ||
      !Number.isInteger(p.connected) ||
      p.connected < 1 ||
      p.connected > MAX_PLAYERS)
  )
    throw Error('Invalid player count');
  if (
    p.roster !== undefined &&
    (role === 'host' ||
      !Array.isArray(p.roster) ||
      p.roster.length !== p.connected ||
      p.roster[0] !== 0 ||
      !p.roster.every(
        (id, i) =>
          Number.isInteger(id) && id >= 0 && id < MAX_PLAYERS && p.roster?.indexOf(id) === i,
      ))
  )
    throw Error('Invalid roster');
  if (p.source !== undefined || p.target !== undefined || p.departed !== undefined) throw Error();
  if (
    p.players !== undefined &&
    (role === 'host' ||
      !Array.isArray(p.players) ||
      p.players.length > MAX_PLAYERS - 1 ||
      !p.players.every(
        (v) => Number.isInteger(v.id) && v.id > 0 && v.id < MAX_PLAYERS && validPose(v.pose),
      ))
  )
    throw Error();
  if (!validPose(p.pose)) throw Error('Invalid position');
  if (role === 'host') {
    if (
      p.edits !== undefined ||
      p.animals !== undefined ||
      p.voice !== undefined ||
      (p.action !== undefined && !actions.includes(p.action))
    )
      throw Error('Invalid input');
  } else if (
    p.action !== undefined ||
    (p.voice !== undefined &&
      (!Array.isArray(p.voice) ||
        p.voice.length !== 3 ||
        !['pig', 'sheep', 'chicken'].includes(p.voice[0]) ||
        !['step', 'alert', 'call', 'graze'].includes(p.voice[1]) ||
        !Number.isFinite(p.voice[2]) ||
        p.voice[2] < 0 ||
        p.voice[2] > 1)) ||
    (p.edits !== undefined &&
      (!Array.isArray(p.edits) ||
        p.edits.length > 256 ||
        !p.edits.every(
          (e) =>
            position(e) &&
            e.y < WORLD_HEIGHT &&
            [e.x, e.y, e.z, e.block].every(Number.isInteger) &&
            e.block >= 0 &&
            e.block <= Block.Campfire,
        ))) ||
    (p.animals !== undefined &&
      (!Array.isArray(p.animals) ||
        p.animals.length > 100 ||
        !p.animals.every(validActor) ||
        new Set(p.animals.map((a, i) => a.id ?? -(i + 1))).size !== p.animals.length))
  )
    throw Error('Invalid update');
  return p;
}

// Keep database IDs, favorites and local timestamps on the host.
export function shareWorld({ world: w, chunks }: SharedWorld) {
  const { seed, x, y, z, yaw, pitch, hasStarted } = w;
  return JSON.stringify({
    seed,
    x,
    y,
    z,
    yaw,
    pitch,
    hasStarted,
    name: w.name.slice(0, 80),
    base: w.base ?? 'hills',
    layoutVersion: w.layoutVersion ?? 1,
    chunks: chunks.map(({ chunkX, chunkZ, edits }) => ({ chunkX, chunkZ, edits })),
  }).replace(/[^\x20-\x7e]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
}
export function receiveWorld(text: string): SharedWorld {
  const data = JSON.parse(text);
  const { seed, x, y, z, yaw, pitch, name, base, layoutVersion, hasStarted } = data;
  const world: WorldRecord = {
    id: 'guest',
    name,
    seed,
    base,
    layoutVersion,
    createdAt: 0,
    lastPlayedAt: 0,
    hasStarted,
    x,
    y,
    z,
    yaw,
    pitch,
    selectedBlock: Block.Grass,
  };
  const count = WORLD_SIZE / CHUNK_SIZE;
  if (
    !validPose(world) ||
    typeof name !== 'string' ||
    name.length > 80 ||
    typeof hasStarted !== 'boolean' ||
    !Number.isSafeInteger(seed) ||
    !['hills', 'dungeons'].includes(base) ||
    ![1, 2].includes(layoutVersion) ||
    !Array.isArray(data.chunks) ||
    data.chunks.length > count * count
  )
    throw Error('Invalid world');
  const seen = new Set<string>();
  const chunks = data.chunks.map(({ chunkX, chunkZ, edits }: PersistedChunkEdits) => {
    const id = 'guest:' + chunkX + ':' + chunkZ;
    if (
      seen.has(id) ||
      ![chunkX, chunkZ].every((n) => Number.isInteger(n) && n >= 0 && n < count) ||
      typeof edits !== 'string' ||
      !edits.startsWith('{')
    )
      throw Error('Invalid chunk');
    JSON.parse(edits);
    seen.add(id);
    return { id, worldId: world.id, chunkX, chunkZ, edits, updatedAt: 0 };
  });
  return { world, chunks };
}
