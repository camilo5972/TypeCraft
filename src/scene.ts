import type { FixedSynchronizable } from 'react-native-worklets';
import type { Packet, Role, Skin } from './game/multiplayer.ts';
import { createFlock } from './renderer/flock.ts';
import { species, type Voice } from './game/animals.ts';
import { createSky } from './renderer/sky.ts';
import { BlockParticles } from './renderer/blockParticles.ts';
import {
  buildAtlas,
  TILE,
  ATLAS_HEIGHT,
  BRACKET_TILE,
  LAVA_TILE,
  TORCH_TILE,
  WATER_TILE,
  WOOL_TILE,
} from './renderer/atlas.ts';
import type { Frame, Surface } from '@typegpu/kit';
import { AdaptiveResolution } from './renderer/resolution.ts';
import { common, d, std, tgpu, type TgpuBuffer, type TgpuRoot, type VertexFlag } from 'typegpu';
import { mat4 } from 'wgpu-matrix';
import {
  Block,
  isSolid,
  CHUNK_SIZE,
  type PlayerPose,
  type PersistedChunkEdits,
} from './domain/blocks.ts';
import type { ChunkEditSnapshot, WorldBase } from './domain/terrain.ts';
import { VoxelWorld } from './domain/terrain.ts';
import { GameSimulation } from './game/simulation.ts';
import {
  buildTerrainMesh,
  TORCH_RANGE,
  generateTerrainMesh,
  TERRAIN_RENDER_RADIUS,
  type TerrainMeshData,
} from './renderer/terrainMesh.ts';

export type NameTag = { showName: boolean; id: number; x: number; y: number };
export interface SceneOptions {
  cameraInput: { x: FixedSynchronizable<number>; y: FixedSynchronizable<number> } | undefined;
  adaptiveResolution: boolean;
  onTags: (tags: NameTag[]) => void;
  role: Role | undefined;
  playerId: number | undefined;
  skins: Skin[];
  onPacket: (packet: Packet) => void;
  animals: string | undefined;
  worldId: string;
  seed: number;
  base: WorldBase;
  layoutVersion: number;
  hasStarted: boolean;
  chunks: readonly PersistedChunkEdits[];
  player: PlayerPose;
  onTerrainReady: () => void;
  onPlaceAction: (action: ReturnType<GameSimulation['placeAction']>) => void;
  onBlockBroken: () => void;
  onAnimalSound: Voice;
  onLavaPulse: () => void;
  onChunkEdits: (snapshot: ChunkEditSnapshot) => void;
}

const Vertex = d.unstruct({
  positionTile: d.uint16x4,
  normalOcclusion: d.snorm8x4,
  texcoord: d.unorm8x4,
});

export async function createScene(root: TgpuRoot, surface: Surface, options: SceneOptions) {
  const world = new VoxelWorld(
    options.worldId,
    options.seed,
    options.chunks,
    options.base,
    options.layoutVersion,
  );
  const game = new GameSimulation(
    world,
    options.hasStarted ? options.player : undefined,
    options.role === 'guest' ? '{"version":2,"animals":[]}' : options.animals,
  );
  if (options.role) game.connect(options.role, options.onPacket, options.playerId);
  let centerChunkX = Math.floor(game.pose.x / 16);
  let centerChunkZ = Math.floor(game.pose.z / 16);

  const dungeon = world.base === 'dungeons';
  const sky = createSky(root, surface.format, dungeon);
  const { sunlight, horizon } = sky;
  const vertexLayout = tgpu.vertexLayout(d.disarrayOf(Vertex));
  const viewProjection = root.createUniform(d.mat4x4f);
  const torchIntensity = root.createUniform(d.f32, 1);
  let torchPhase = 0;
  const liquidPhase = root.createUniform(d.f32, 0);
  let liquidTime = 0;
  const atlas = root
    .createTexture({ size: [TILE, ATLAS_HEIGHT], format: 'rgba8unorm' })
    .$usage('sampled');
  atlas.write(buildAtlas());
  const tiles = atlas.createView(d.texture2d(d.f32));
  const vertex = tgpu.vertexFn({
    in: {
      positionTile: d.vec4u,
      normalOcclusion: d.vec4f,
      texcoord: d.vec4f,
    },
    out: {
      position: d.builtin.position,
      tint: d.vec3f,
      uv: d.vec3f,
      depth: d.f32,
    },
  })(({ positionTile, normalOcclusion, texcoord }) => {
    'use gpu';
    let position = d.vec3f(positionTile.xyz);
    if (
      positionTile.w === TORCH_TILE ||
      positionTile.w === BRACKET_TILE ||
      positionTile.w >= WOOL_TILE
    )
      position = position * 0.0625;
    const material = d.f32(positionTile.w);
    const normal = normalOcclusion.xyz;
    const uv = texcoord.xy;
    const clip = viewProjection.$ * d.vec4f(position, 1);
    // The length of the packed normal carries corner occlusion.
    const ambient = std.length(normal);
    const sun = std.max(std.dot(normal, d.vec3f(-0.46, 0.82, 0.34)), 0);
    let tint = d.vec3f(0.62, 0.68, 0.77) * ambient + d.vec3f(0.51, 0.42, 0.29) * sun;
    if (dungeon) {
      const light = normalOcclusion.w * torchIntensity.$;
      tint =
        d.vec3f(0.16, 0.18, 0.27) * ambient +
        d.vec3f(0.09, 0.09, 0.12) * sun +
        d.vec3f(1.65, 1.02, 0.47) * light;
    } else {
      const day = sunlight.$.w;
      const direct = std.max(std.dot(normal, sunlight.$.xyz), 0);
      const ambientColor = std.mix(d.vec3f(0.24, 0.29, 0.46), d.vec3f(0.62, 0.68, 0.77), day);
      const sunColor = std.mix(d.vec3f(0.51, 0.42, 0.29), d.vec3f(0.83, 0.36, 0.12), horizon.$.w);
      tint = ambientColor * ambient + sunColor * direct * day;
      tint = tint + d.vec3f(0.48, 0.24, 0.06) * normalOcclusion.w * torchIntensity.$;
    }
    if (positionTile.w === TORCH_TILE && uv.y < 0.375) {
      tint = d.vec3f(1.35, 1.2, 1) * (0.5 + 0.5 * torchIntensity.$);
    }
    let atlasUV = d.vec2f(0.001 + uv.x * 0.998, material - 0.999 + uv.y * 0.998);
    let liquidRow = d.f32(0);
    if (positionTile.w === WATER_TILE) {
      // Shared world coordinates keep ripples in phase across chunk boundaries.
      const phase = liquidPhase.$ * 2;
      const swell = std.sin(position.x * 1.7 + position.z * 0.9 - phase * 3);
      const ripple = std.sin(position.z * 2.3 - position.x * 0.7 + position.y + phase * 5);
      const drift = phase / 6.2831853;
      liquidRow = d.f32(WATER_TILE - 1);
      atlasUV = d.vec2f(uv.x - drift + ripple * 0.075, uv.y + drift + swell * 0.095);
      const glint = std.max(0, (swell + ripple) * 0.5);
      tint = tint + d.vec3f(0.38, 0.26, 0.18) * glint * glint;
    } else if (positionTile.w === LAVA_TILE) {
      const phase = liquidPhase.$;
      const flow = std.sin(position.x * 1.4 + position.z * 1.8 + phase * 3);
      const heat = std.cos(position.y * 2.1 + position.z - position.x - phase * 5);
      liquidRow = d.f32(LAVA_TILE - 1);
      atlasUV = d.vec2f(uv.x + flow * 0.12, uv.y - phase / 6.2831853 + heat * 0.08);
      tint = d.vec3f(1.08, 0.96, 0.85) + d.vec3f(0.08, 0.16, 0.12) * heat;
    }
    return {
      position: clip,
      tint,
      uv: d.vec3f(atlasUV, liquidRow),
      depth: clip.w,
    };
  });

  const fragment = tgpu.fragmentFn({
    in: { tint: d.vec3f, uv: d.vec3f, depth: d.f32 },
    out: d.vec4f,
  })(({ tint, uv, depth }) => {
    'use gpu';
    // The atlas row stays constant while the animated coordinates wrap.
    let sampleUV = d.vec2f(uv.xy);
    if (uv.z > 0.5) {
      sampleUV = std.fract(uv.xy) + d.vec2f(0, std.round(uv.z));
    }
    const pixel = std.textureLoad(tiles.$, d.vec2i(sampleUV * 16), 0);
    if (pixel.a < 0.5) {
      std.discard();
    }
    if (dungeon) {
      const haze = std.smoothstep(5, 24, depth);
      return d.vec4f(std.mix(pixel.rgb * tint, d.vec3f(0.018, 0.016, 0.045), haze), 1);
    }
    const mist = std.smoothstep(13, 39, depth);
    return d.vec4f(std.mix(pixel.rgb * tint, horizon.$.xyz, mist), 1);
  });

  const pipeline = root.createRenderPipeline({
    vertex,
    fragment,
    attribs: { ...vertexLayout.attrib },
    targets: { format: surface.format },
    depthStencil: {
      format: 'depth24plus',
      depthWriteEnabled: true,
      depthCompare: 'less',
    },
    primitive: { cullMode: 'back' },
  });

  const particles = new BlockParticles();
  const flock = createFlock(root, surface.format, viewProjection, tiles);
  game.animals.onSound = options.onAnimalSound;
  game.animals.onDeath = (a) => particles.emit(a.x - 0.5, a.y, a.z - 0.5, species[a.kind].block);
  game.animals.onDust = (a) => particles.emit(a.x - 0.5, a.y, a.z - 0.5, Block.Dirt, true);
  const particleLayout = tgpu.vertexLayout(
    d.disarrayOf(
      d.unstruct({
        center: d.float32x4,
        offsetUV: d.float32x4,
      }),
    ),
  );
  const particleBuffer = root
    .createBuffer(particleLayout.schemaForCount(particles.capacity))
    .$usage('vertex');
  const particleVertex = tgpu.vertexFn({
    in: { center: d.vec4f, offsetUV: d.vec4f },
    out: { position: d.builtin.position, tint: d.vec3f, uv: d.vec3f, depth: d.f32 },
  })(({ center, offsetUV }) => {
    'use gpu';
    const clip = viewProjection.$ * d.vec4f(center.xyz, 1);
    return {
      position: clip + d.vec4f(offsetUV.xy, 0, 0),
      tint: d.vec3f(center.w),
      uv: d.vec3f(offsetUV.zw, 0),
      depth: clip.w,
    };
  });
  const particlePipeline = root.createRenderPipeline({
    vertex: particleVertex,
    fragment,
    attribs: { ...particleLayout.attrib },
    targets: { format: surface.format },
    depthStencil: { format: 'depth24plus', depthWriteEnabled: true, depthCompare: 'less' },
  });

  const damageOpacity = root.createUniform(d.f32, 0);
  const pulsePeriod = 0.85;
  let action: ReturnType<GameSimulation['placeAction']> = 'Place';
  const nearbyPlayers = new Set<number>();
  let tagTimer = 0;
  let hadTags = false;
  function updateTags(dt: number) {
    if (!game.players.size && !hadTags) return;
    tagTimer -= dt;
    if (tagTimer > 0) return;
    tagTimer = 1 / 20;
    for (const id of nearbyPlayers) if (!game.players.has(id)) nearbyPlayers.delete(id);
    const tags: NameTag[] = [];
    const m = viewProjectionArray;
    for (const [id, p] of game.players) {
      const { x, z } = p,
        y = p.y + 1.96;
      const dx = x - eye[0],
        dy = p.y + 1.62 - eye[1],
        dz = z - eye[2];
      const distance = Math.hypot(dx, dy, dz);
      // Separate thresholds keep labels stable while walking near the boundary.
      if (distance <= 10) nearbyPlayers.add(id);
      else if (distance >= 12) nearbyPlayers.delete(id);
      const w = m[3] * x + m[7] * y + m[11] * z + m[15];
      if (distance > 32 || w < 0.1) continue;
      const u = 0.5 + (0.5 * (m[0] * x + m[4] * y + m[8] * z + m[12])) / w;
      const v = 0.5 - (0.5 * (m[1] * x + m[5] * y + m[9] * z + m[13])) / w;
      if (u < 0 || u > 1 || v < 0 || v > 1) continue;
      let blocked = false;
      for (let step = 0.25; step < distance; step += 0.4) {
        const t = step / distance;
        const block = world.getBlock(
          Math.floor(eye[0] + dx * t),
          Math.floor(eye[1] + dy * t),
          Math.floor(eye[2] + dz * t),
        );
        if (isSolid(block) && block !== Block.Glass) {
          blocked = true;
          break;
        }
      }
      if (!blocked) tags.push({ id, x: u, y: v, showName: nearbyPlayers.has(id) });
    }
    if (tags.length || hadTags) options.onTags(tags);
    hadTags = tags.length > 0;
  }
  let actionTimer = 0;
  let contactTime: number | undefined;
  let damageAlpha = 0;
  const damageFragment = tgpu.fragmentFn({
    in: { uv: d.vec2f },
    out: d.vec4f,
  })(({ uv }) => {
    'use gpu';
    const edge = std.abs(uv * 2 - 1);
    const squared = edge * edge;
    const radius = std.dot(squared, squared);
    const halo = std.smoothstep(0.08, 1.35, radius);
    return d.vec4f(1, 0.055, 0.012, halo * damageOpacity.$);
  });
  const damagePipeline = root.createRenderPipeline({
    vertex: common.fullScreenTriangle,
    fragment: damageFragment,
    targets: {
      format: surface.format,
      blend: {
        color: { srcFactor: 'src-alpha', dstFactor: 'one-minus-src-alpha' },
        alpha: { srcFactor: 'zero', dstFactor: 'one' },
      },
    },
    depthStencil: { format: 'depth24plus', depthWriteEnabled: false, depthCompare: 'always' },
  });

  const view = mat4.create();
  const projection = mat4.create();
  const viewProjectionArray = mat4.create();
  const eye = new Float32Array(3);
  const target = new Float32Array(3);
  const up = new Float32Array([0, 1, 0]);
  let depthTexture: GPUTexture | undefined;
  let depthView: GPUTextureView | undefined;
  let depthWidth = 0;
  let depthHeight = 0;
  type VertexArray = ReturnType<typeof vertexLayout.schemaForCount>;
  let vertexCount = 0;

  const visibleChunks = new Map<string, TerrainMeshData>();
  const nearbyChunks = new Map<string, TerrainMeshData>();
  const chunkBuffers = new Map<
    string,
    {
      buffer: TgpuBuffer<VertexArray> & VertexFlag;
      capacity: number;
      vertexCount: number;
      mesh: TerrainMeshData;
    }
  >();
  const dirtyMeshKeys = new Set<string>();
  const chunkPositions = new Map<string, { x: number; z: number }>();
  let prefetchQueue: string[] = [];
  let prefetchJob: { key: string; generator: ReturnType<typeof generateTerrainMesh> } | undefined;

  function chunkPosition(key: string) {
    let position = chunkPositions.get(key);
    if (position) return position;

    const separator = key.indexOf(',');
    position = {
      x: Number(key.slice(0, separator)),
      z: Number(key.slice(separator + 1)),
    };
    chunkPositions.set(key, position);
    return position;
  }

  function chunkIntersectsCamera(key: string, directionX: number, directionZ: number) {
    const horizontalLength = Math.hypot(directionX, directionZ);
    if (horizontalLength < 0.0001) return true;

    const forwardX = directionX / horizontalLength;
    const forwardZ = directionZ / horizontalLength;
    const rightX = -forwardZ;
    const rightZ = forwardX;
    const position = chunkPosition(key);
    const dx = (position.x + 0.5) * CHUNK_SIZE - game.pose.x;
    const dz = (position.z + 0.5) * CHUNK_SIZE - game.pose.z;
    const forward = dx * forwardX + dz * forwardZ;
    const lateral = dx * rightX + dz * rightZ;
    const halfExtent = (CHUNK_SIZE / 2) * (Math.abs(forwardX) + Math.abs(forwardZ));
    const farthestForward = forward + halfExtent;

    if (farthestForward <= 0) return false;
    return Math.abs(lateral) <= farthestForward * 1.5 + halfExtent;
  }

  function desiredChunkKeys(radius = TERRAIN_RENDER_RADIUS) {
    const keys = new Set<string>();
    for (let z = centerChunkZ - radius; z <= centerChunkZ + radius; z += 1) {
      for (let x = centerChunkX - radius; x <= centerChunkX + radius; x += 1) {
        if (x >= 0 && x < 16 && z >= 0 && z < 16) keys.add(`${x},${z}`);
      }
    }
    return keys;
  }

  function movementDirection() {
    const inputX = game.input.x;
    const inputForward = game.input.forward;
    const sin = Math.sin(game.pose.yaw);
    const cos = Math.cos(game.pose.yaw);
    let directionX = inputX * cos + inputForward * sin;
    let directionZ = inputX * sin - inputForward * cos;
    if (Math.hypot(directionX, directionZ) < 0.1) {
      directionX = Math.sin(game.pose.yaw);
      directionZ = -Math.cos(game.pose.yaw);
    }
    const magnitude = Math.hypot(directionX, directionZ) || 1;
    return { x: directionX / magnitude, z: directionZ / magnitude };
  }

  function warmChunkKeys() {
    const visible = desiredChunkKeys();
    const outer = desiredChunkKeys(TERRAIN_RENDER_RADIUS + 1);
    const direction = movementDirection();
    const candidates = [...outer]
      .filter((key) => !visible.has(key))
      .map((key) => {
        const [x, z] = key.split(',').map(Number);
        const score = (x - centerChunkX) * direction.x + (z - centerChunkZ) * direction.z;
        return { key, score };
      })
      .filter(({ score }) => score >= TERRAIN_RENDER_RADIUS + 0.5);
    // Hermes on the supported iOS runtime does not provide Array#toSorted.
    // oxlint-disable-next-line unicorn/no-array-sort -- This array is newly allocated here.
    candidates.sort((left, right) => right.score - left.score);
    return new Set(candidates.slice(0, 5).map(({ key }) => key));
  }

  function releaseChunkBuffer(key: string) {
    chunkBuffers.get(key)?.buffer.destroy();
    chunkBuffers.delete(key);
  }

  function uploadChunkMesh(key: string, mesh: TerrainMeshData) {
    if (!mesh.vertexCount) {
      releaseChunkBuffer(key);
      return;
    }

    let gpuMesh = chunkBuffers.get(key);
    let shouldUpload = false;
    if (!gpuMesh || gpuMesh.capacity < mesh.vertexCount) {
      releaseChunkBuffer(key);
      const capacity = Math.ceil(mesh.vertexCount / 512) * 512;
      gpuMesh = {
        buffer: root.createBuffer(vertexLayout.schemaForCount(capacity)).$usage('vertex'),
        capacity,
        vertexCount: mesh.vertexCount,
        mesh,
      };
      chunkBuffers.set(key, gpuMesh);
      shouldUpload = true;
    } else if (gpuMesh.mesh !== mesh) {
      gpuMesh.vertexCount = mesh.vertexCount;
      gpuMesh.mesh = mesh;
      shouldUpload = true;
    }

    if (shouldUpload) root.device.queue.writeBuffer(gpuMesh.buffer.buffer, 0, mesh.vertices);
  }

  function refreshPrefetchQueue() {
    const visible = desiredChunkKeys();
    const outer = desiredChunkKeys(TERRAIN_RENDER_RADIUS + 1);
    for (const key of nearbyChunks.keys()) {
      if (!outer.has(key) || visible.has(key)) {
        nearbyChunks.delete(key);
        if (!visibleChunks.has(key)) releaseChunkBuffer(key);
      }
    }
    const direction = movementDirection();
    const candidates = [...outer].filter(
      (key) =>
        key !== prefetchJob?.key &&
        (dirtyMeshKeys.has(key) || (!visibleChunks.has(key) && !nearbyChunks.has(key))),
    );
    const prioritizedCandidates = candidates.map((key) => {
      const [x, z] = key.split(',').map(Number);
      const dx = x - centerChunkX;
      const dz = z - centerChunkZ;
      return {
        key,
        score:
          (visible.has(key) ? 1000 : 0) +
          (dirtyMeshKeys.has(key) ? 100 : 0) +
          dx * direction.x +
          dz * direction.z,
      };
    });
    // Hermes on the supported iOS runtime does not provide Array#toSorted.
    prefetchQueue = prioritizedCandidates
      // oxlint-disable-next-line unicorn/no-array-sort -- This array is newly allocated here.
      .sort((left, right) => right.score - left.score)
      .map(({ key }) => key);
  }

  function prefetchNearbyChunks(budgetMs: number) {
    // Bound mesh work per frame so chunk generation leaves the scene worker time to render.
    const deadline = performance.now() + budgetMs;
    let visibleMeshesChanged = false;
    while (performance.now() < deadline) {
      if (!prefetchJob) {
        const key = prefetchQueue.shift();
        if (!key) break;
        const [chunkX, chunkZ] = key.split(',').map(Number);
        prefetchJob = {
          key,
          generator: generateTerrainMesh(world, chunkX, chunkZ),
        };
      }
      const job = prefetchJob;
      const result = job.generator.next();
      if (result.done) {
        const visible = desiredChunkKeys();
        const outer = desiredChunkKeys(TERRAIN_RENDER_RADIUS + 1);
        if (outer.has(job.key)) {
          if (visible.has(job.key)) {
            visibleChunks.set(job.key, result.value);
            visibleMeshesChanged = true;
          } else {
            nearbyChunks.set(job.key, result.value);
            if (warmChunkKeys().has(job.key)) uploadChunkMesh(job.key, result.value);
          }
          dirtyMeshKeys.delete(job.key);
        } else {
          releaseChunkBuffer(job.key);
        }
        prefetchJob = undefined;
        // The queue already contains each pending chunk once. Rebuild only on edits or travel.
        if (starting && visibleChunks.size === initialCount) break;
      }
    }
    if (visibleMeshesChanged) uploadVisibleTerrain();
  }

  function uploadVisibleTerrain() {
    vertexCount = 0;
    for (const [key, mesh] of visibleChunks) {
      vertexCount += mesh.vertexCount;
      uploadChunkMesh(key, mesh);
    }
  }

  function rebuildVisibleChunks() {
    const desired = desiredChunkKeys();
    const outer = desiredChunkKeys(TERRAIN_RENDER_RADIUS + 1);
    const warm = warmChunkKeys();
    const keepGpuBuffers = new Set([...desired, ...warm]);

    for (const key of visibleChunks.keys()) {
      if (desired.has(key)) continue;
      const mesh = visibleChunks.get(key);
      if (mesh && outer.has(key) && !dirtyMeshKeys.has(key)) {
        nearbyChunks.set(key, mesh);
      }
      visibleChunks.delete(key);
    }

    for (const key of desired) {
      if (visibleChunks.has(key)) continue;
      const cached = nearbyChunks.get(key);
      if (cached && !dirtyMeshKeys.has(key)) {
        visibleChunks.set(key, cached);
        nearbyChunks.delete(key);
      } else {
        nearbyChunks.delete(key);
      }
    }

    for (const key of chunkBuffers.keys()) {
      if (!keepGpuBuffers.has(key)) releaseChunkBuffer(key);
    }
    refreshPrefetchQueue();
    uploadVisibleTerrain();
  }

  function rebuildChangedChunks(edits: ReturnType<GameSimulation['tick']>['edits']) {
    const affected = new Set<string>();
    const radius = dungeon ? TORCH_RANGE : 1;
    for (const { x, z } of edits) {
      for (
        let cx = Math.floor((x - radius) / CHUNK_SIZE);
        cx <= Math.floor((x + radius) / CHUNK_SIZE);
        cx++
      ) {
        for (
          let cz = Math.floor((z - radius) / CHUNK_SIZE);
          cz <= Math.floor((z + radius) / CHUNK_SIZE);
          cz++
        ) {
          affected.add(`${cx},${cz}`);
        }
      }
    }
    for (const key of affected) {
      if (prefetchJob?.key === key) prefetchJob = undefined;
      const mesh = visibleChunks.get(key);
      if (mesh) {
        const { x, z } = chunkPosition(key);
        const updated = buildTerrainMesh(world, x, z, mesh, edits);
        visibleChunks.set(key, updated);
        vertexCount += updated.vertexCount - mesh.vertexCount;
        uploadChunkMesh(key, updated);
      } else {
        nearbyChunks.delete(key);
        releaseChunkBuffer(key);
        dirtyMeshKeys.add(key);
      }
    }
    if (dirtyMeshKeys.size) refreshPrefetchQueue();
  }

  function updateCamera(aspect: number) {
    const direction = game.direction();
    eye[0] = game.pose.x;
    eye[1] = game.pose.y + 1.62;
    eye[2] = game.pose.z;
    target[0] = eye[0] + direction.x;
    target[1] = eye[1] + direction.y;
    target[2] = eye[2] + direction.z;
    mat4.lookAt(eye, target, up, view);
    mat4.perspective(Math.PI / 3, aspect, 0.08, 220, projection);
    mat4.multiply(projection, view, viewProjectionArray);
    viewProjection.write(viewProjectionArray);
    return direction;
  }

  function ensureDepthTexture(width: number, height: number) {
    if (width <= 0 || height <= 0) return;
    if (depthTexture && depthWidth === width && depthHeight === height) return;
    depthTexture?.destroy();
    depthTexture = root.device.createTexture({
      size: [width, height],
      format: 'depth24plus',
      usage: GPUTextureUsage.RENDER_ATTACHMENT,
    });
    depthView = depthTexture.createView();
    depthWidth = width;
    depthHeight = height;
  }

  const initialCount = desiredChunkKeys().size;
  const resolution = options.adaptiveResolution ? new AdaptiveResolution() : undefined;
  const input = options.cameraInput;
  let lastX = input?.x.getDirty() ?? 0,
    lastY = input?.y.getDirty() ?? 0;
  let starting = true;
  rebuildVisibleChunks();

  return {
    game,
    frame(frame: Frame) {
      if (starting) {
        prefetchNearbyChunks(10);
        if (visibleChunks.size < initialCount) return;
      }
      if (input) {
        const x = input.x.getDirty(),
          y = input.y.getDirty();
        if (x !== lastX || y !== lastY) game.look(x - lastX, y - lastY);
        lastX = x;
        lastY = y;
      }
      const changes = game.tick(starting ? 0 : frame.dt);
      actionTimer -= frame.dt;
      if (actionTimer <= 0 || changes.edits.length) {
        actionTimer = 0.08;
        const current = game.placeAction();
        if (current !== action) {
          action = current;
          options.onPlaceAction(action);
        }
      }
      torchPhase = (torchPhase + (frame.dt * 2 * Math.PI) / 1.6) % (2 * Math.PI);
      liquidTime = (liquidTime + frame.dt) % 24;
      liquidPhase.write((liquidTime * Math.PI) / 12);
      torchIntensity.write(1 + 0.32 * Math.sin(torchPhase));
      if (changes.chunks.length > 0) {
        if (options.role !== 'guest')
          for (const dirty of changes.chunks) {
            const [chunkX, chunkZ] = dirty.split(',').map(Number);
            const snapshot = world.exportChunk(chunkX, chunkZ);
            options.onChunkEdits(snapshot);
          }
        // A support block and its attached torch can break together.
        if (
          changes.edits.some(
            (edit) => edit.block === Block.Air && edit.byGuest === (options.role === 'guest'),
          )
        )
          options.onBlockBroken();
        for (const edit of changes.edits) {
          if (edit.block === Block.Air) particles.emit(edit.x, edit.y, edit.z, edit.previous);
        }
        rebuildChangedChunks(changes.edits);
      }

      const nextChunkX = Math.floor(game.pose.x / 16);
      const nextChunkZ = Math.floor(game.pose.z / 16);
      if (nextChunkX !== centerChunkX || nextChunkZ !== centerChunkZ) {
        centerChunkX = nextChunkX;
        centerChunkZ = nextChunkZ;
        rebuildVisibleChunks();
      }
      if (!starting) prefetchNearbyChunks(1.25);

      // Resize before acquiring the color view so depth and color always match.
      const ratio = starting ? undefined : resolution?.sample(frame.dt);
      if (
        ratio !== undefined &&
        'setMaxPixelRatio' in surface &&
        typeof surface.setMaxPixelRatio === 'function'
      ) {
        surface.setMaxPixelRatio(ratio);
        if (__DEV__) console.log('[TypeCraft] Scene ratio', surface.pixelRatio);
      }
      const colorView = surface.view(frame);
      const width = surface.width;
      const height = surface.height;
      if (width <= 0 || height <= 0) return;
      ensureDepthTexture(width, height);
      if (!depthView) return;
      const cameraDirection = updateCamera(width / height);
      updateTags(frame.dt);

      const pass = frame.encoder.beginRenderPass({
        colorAttachments: {
          view: colorView,
          clearValue: dungeon
            ? { r: 0.018, g: 0.016, b: 0.045, a: 1 }
            : { r: 0.61, g: 0.81, b: 0.96, a: 1 },
          loadOp: 'clear',
          storeOp: 'store',
        },
        depthStencilAttachment: {
          view: depthView,
          depthClearValue: 1,
          depthLoadOp: 'clear',
          depthStoreOp: 'store',
        },
      });
      sky.draw?.(pass, view, projection, eye);
      if (vertexCount > 0) {
        for (const [key, mesh] of visibleChunks) {
          if (!chunkIntersectsCamera(key, cameraDirection.x, cameraDirection.z)) continue;
          const gpuMesh = chunkBuffers.get(key);
          if (gpuMesh && mesh.vertexCount > 0) {
            pipeline.with(vertexLayout, gpuMesh.buffer).with(pass).draw(gpuMesh.vertexCount);
          }
        }
      }
      flock.draw(
        pass,
        game.animals.active,
        viewProjectionArray,
        dungeon ? 0.68 : 1,
        game.players,
        options.skins,
        frame.dt,
      );
      const count = particles.update(frame.dt, projection[0], projection[5]);
      if (count > 0) {
        root.device.queue.writeBuffer(particleBuffer.buffer, 0, particles.vertices, 0, count * 8);
        particlePipeline.with(particleLayout, particleBuffer).with(pass).draw(count);
      }
      if (game.feetTouchLava()) {
        const elapsed = contactTime === undefined ? 0 : contactTime + frame.dt;
        if (contactTime === undefined || elapsed >= pulsePeriod) options.onLavaPulse();
        contactTime = elapsed % pulsePeriod;
        damageAlpha = 0.53 + 0.24 * Math.cos((contactTime * 2 * Math.PI) / pulsePeriod);
      } else {
        contactTime = undefined;
        damageAlpha = Math.max(0, damageAlpha - frame.dt * 3.5);
      }
      if (damageAlpha > 0) {
        damageOpacity.write(damageAlpha);
        damagePipeline.with(pass).draw(3);
      }
      pass.end();
      if (starting) {
        frame.afterSubmit(() => {
          starting = false;
          options.onTerrainReady();
        });
      }
    },
    destroy() {
      sky.destroy?.();
      flock.destroy();
      particleBuffer.destroy();
      atlas.destroy();
      for (const gpuMesh of chunkBuffers.values()) gpuMesh.buffer.destroy();
      depthTexture?.destroy();
      depthView = undefined;
    },
  };
}
