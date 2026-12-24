import { skinId, type Skin } from '../game/multiplayer.ts';
import { open } from '@op-engineering/op-sqlite';
import { createCollection } from '@tanstack/react-db';
import {
  createReactNativeSQLitePersistence,
  persistedCollectionOptions,
} from '@tanstack/react-native-db-sqlite-persistence';
import type { BlockId, PlayerPose, PersistedChunkEdits } from '../domain/blocks.ts';
import { findSpawnPosition, VoxelWorld, type WorldBase } from '../domain/terrain.ts';

export const MAX_WORLDS = 5;

export interface WorldRecord extends PlayerPose {
  id: string;
  name: string;
  seed: number;
  base?: WorldBase;
  layoutVersion?: number;
  createdAt: number;
  lastPlayedAt: number;
  hasStarted: boolean;
  favorites?: BlockId[];
  animals?: string;
}

// Reuse the adapter and its transaction lock across Fast Refresh.
function createPersistence() {
  const sqlite = open({ name: 'typegpu-minecraft.sqlite', location: 'default' });
  let configured = false;
  return createReactNativeSQLitePersistence({
    database: {
      execute: async (sql, params) => {
        if (!configured) {
          await sqlite.execute('PRAGMA busy_timeout = 2500');
          configured = true;
        }
        const args = params
          ? ([...params] as NonNullable<Parameters<typeof sqlite.execute>[1]>)
          : undefined;
        try {
          return await sqlite.execute(sql, args);
        } catch (error) {
          // Retry only lock acquisition, before any transaction work has run.
          if (
            !/^BEGIN IMMEDIATE/i.test(sql.trim()) ||
            !/database is locked|SQLITE_BUSY/i.test(String(error))
          )
            throw error;
          await new Promise<void>((resolve) => setTimeout(resolve, 150));
          return sqlite.execute(sql, args);
        }
      },
    },
  });
}

const runtime = globalThis as typeof globalThis & {
  typeCraftPersistence?: ReturnType<typeof createPersistence>;
};
const persistence = (runtime.typeCraftPersistence ??= createPersistence());

export const worldsCollection = createCollection(
  persistedCollectionOptions<WorldRecord, string>({
    id: 'minecraft-worlds',
    getKey: (world) => world.id,
    persistence,
    schemaVersion: 1,
    compare: (a, b) => b.lastPlayedAt - a.lastPlayedAt,
  }),
);

export const chunksCollection = createCollection(
  persistedCollectionOptions<PersistedChunkEdits, string>({
    id: 'minecraft-world-chunks',
    getKey: (chunk) => chunk.id,
    persistence,
    schemaVersion: 1,
  }),
);

const profiles = createCollection(
  persistedCollectionOptions<{ id: string; nickname: string; skin?: Skin }, string>({
    id: 'typecraft-profile',
    getKey: (profile) => profile.id,
    persistence,
    schemaVersion: 1,
  }),
);
export async function loadProfile() {
  await profiles.preload();
  const profile = profiles.get('local');
  return { nickname: profile?.nickname ?? '', skin: skinId(profile?.skin) };
}
export async function saveProfile(nickname: string, skin: Skin) {
  await profiles.preload();
  const tx = profiles.has('local')
    ? profiles.update('local', (draft) => {
        draft.nickname = nickname;
        draft.skin = skin;
      })
    : profiles.insert({ id: 'local', nickname, skin });
  await tx.when('settled');
}

let ready: Promise<void> | undefined;
let writeQueue = Promise.resolve();

function enqueueWrite<T>(operation: () => Promise<T>): Promise<T> {
  const result = writeQueue.then(operation);
  writeQueue = result.then(
    () => undefined,
    () => undefined,
  );
  return result;
}

export function initializeWorldDatabase() {
  ready ??= worldsCollection
    .preload()
    .then(() => chunksCollection.preload())
    .catch((error: unknown) => {
      ready = undefined;
      throw error;
    });
  return ready;
}

export async function listWorlds() {
  await initializeWorldDatabase();
  return [...worldsCollection.values()]
    .map((world) => ({ ...world }))
    .sort((a, b) => b.lastPlayedAt - a.lastPlayedAt);
}

export function createWorld(name: string, seed: number, base: WorldBase = 'hills') {
  return enqueueWrite(async () => {
    await initializeWorldDatabase();
    if (worldsCollection.size >= MAX_WORLDS) {
      throw new Error('You already have 5 worlds. Delete one to create another.');
    }

    const now = Date.now();
    const id = `world-${now.toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    const spawn = findSpawnPosition(new VoxelWorld(id, seed, [], base));
    const world: WorldRecord = {
      id,
      name: name.trim() || 'New World',
      seed,
      base,
      layoutVersion: 2,
      createdAt: now,
      lastPlayedAt: now,
      hasStarted: false,
      ...spawn,
      yaw: 0,
      pitch: 0,
      selectedBlock: 1,
    };
    const tx = worldsCollection.insert(world);
    await tx.when('settled');
    return world;
  });
}

export function markWorldPlayed(worldId: string) {
  return enqueueWrite(async () => {
    await initializeWorldDatabase();
    if (!worldsCollection.has(worldId)) return;
    const tx = worldsCollection.update(worldId, (draft) => {
      draft.lastPlayedAt = Date.now();
    });
    await tx.when('settled');
  });
}

export function saveFavorites(worldId: string, favorites: BlockId[]) {
  return enqueueWrite(async () => {
    await initializeWorldDatabase();
    if (!worldsCollection.has(worldId)) return;
    const tx = worldsCollection.update(worldId, (draft) => {
      draft.favorites = [...favorites];
    });
    await tx.when('settled');
  });
}

export function savePlayerPose(worldId: string, pose: PlayerPose, animals: string) {
  return enqueueWrite(async () => {
    await initializeWorldDatabase();
    if (!worldsCollection.has(worldId)) return;
    const tx = worldsCollection.update(worldId, (draft) => {
      draft.animals = animals;
      draft.x = pose.x;
      draft.y = pose.y;
      draft.z = pose.z;
      draft.yaw = pose.yaw;
      draft.pitch = pose.pitch;
      draft.selectedBlock = pose.selectedBlock;
      draft.lastPlayedAt = Date.now();
      draft.hasStarted = true;
    });
    await tx.when('settled');
  });
}

export async function listWorldChunks(worldId: string) {
  await initializeWorldDatabase();
  await writeQueue;
  return [...chunksCollection.values()]
    .filter((chunk) => chunk.worldId === worldId)
    .map((chunk) => ({ ...chunk }));
}

export function saveChunkEdits(worldId: string, chunkX: number, chunkZ: number, edits: string) {
  return enqueueWrite(async () => {
    await initializeWorldDatabase();
    if (!worldsCollection.has(worldId)) return;
    const id = `${worldId}:${chunkX}:${chunkZ}`;
    const existing = chunksCollection.get(id);
    const updatedAt = Date.now();
    if (existing) {
      const tx = chunksCollection.update(id, (draft) => {
        draft.edits = edits;
        draft.updatedAt = updatedAt;
      });
      await tx.when('settled');
      return;
    }

    const tx = chunksCollection.insert({
      id,
      worldId,
      chunkX,
      chunkZ,
      edits,
      updatedAt,
    });
    await tx.when('settled');
  });
}

export function deleteWorld(worldId: string) {
  return enqueueWrite(async () => {
    await initializeWorldDatabase();

    const chunks = [...chunksCollection.values()].filter((chunk) => chunk.worldId === worldId);
    if (chunks.length > 0) {
      const chunkTx = chunksCollection.delete(chunks.map((chunk) => chunk.id));
      await chunkTx.when('settled');
    }
    if (worldsCollection.has(worldId)) {
      const worldTx = worldsCollection.delete(worldId);
      await worldTx.when('settled');
    }
  });
}
