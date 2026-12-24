import { skinModels } from './skins.ts';
import { MAX_PLAYERS, type Skin } from '../game/multiplayer.ts';
import type { PlayerPose } from '../domain/blocks.ts';
import { pigParts } from './pig.ts';
import { chickenParts } from './chicken.ts';
import { d, tgpu, std, type TgpuRoot, type TgpuRenderPass, type TgpuUniform } from 'typegpu';
import { sheepParts } from '../domain/sheep.ts';
import { sheepTile } from './atlas.ts';
import { FACES, TRIANGLE_ORDER, UVS } from './terrainMesh.ts';
import { limits, type Animal } from '../game/animals.ts';

const models = [
  { kind: 'sheep', parts: sheepParts, stride: 1 },
  { kind: 'chicken', parts: chickenParts, stride: 1.5 },
  { kind: 'pig', parts: pigParts, stride: 0.9 },
  ...Object.entries(skinModels).map(([skin, parts]) => ({
    kind: 'player' as const,
    parts,
    stride: 1,
    skin,
  })),
] as const;
function buildMesh() {
  const data: number[] = [];
  const parts: readonly (readonly number[])[] = models.flatMap<readonly number[]>((m) => m.parts);
  parts.forEach((bounds, index) => {
    const part = bounds[6] ?? index;
    for (const {
      normal: [nx, ny, nz],
      corners,
    } of FACES) {
      for (const i of TRIANGLE_ORDER) {
        const [x, y, z] = corners[i];
        const [u, v] = UVS[i];
        const tile = bounds[7] ?? sheepTile(part, nz);
        data.push(
          bounds[x * 3] / 16 - 0.5,
          bounds[1 + y * 3] / 16,
          bounds[2 + z * 3] / 16 - 0.5,
          part,
          0.001 + (ny ? u : v) * 0.998,
          tile - 0.999 + (ny ? v : 1 - u) * 0.998,
          0.82 + 0.16 * ny - 0.09 * nx,
          tile,
        );
      }
    }
  });
  return new Float32Array(data);
}

export function createFlock(
  root: TgpuRoot,
  format: GPUTextureFormat,
  viewProjection: TgpuUniform<typeof d.mat4x4f>,
  tiles: { readonly $: d.Infer<ReturnType<typeof d.texture2d>> },
) {
  const shape = tgpu.vertexLayout(
    d.disarrayOf(d.unstruct({ local: d.float32x4, material: d.float32x4 })),
  );
  const layout = tgpu.vertexLayout(
    d.disarrayOf(d.unstruct({ pose: d.float32x4, motion: d.float32x4, expression: d.float32x4 })),
    'instance',
  );
  const data = buildMesh();
  const batches = models.map((model) => ({
    kind: model.kind,
    skin: 'skin' in model ? model.skin : undefined,
    stride: model.stride,
    vertices: model.parts.length * FACES.length * TRIANGLE_ORDER.length,
    count: 0,
  }));
  const mesh = root.createBuffer(shape.schemaForCount(data.length / 8)).$usage('vertex');
  root.device.queue.writeBuffer(mesh.buffer, 0, data);
  const actors = root
    .createBuffer(layout.schemaForCount(limits.population + MAX_PLAYERS - 1))
    .$usage('vertex');
  const records = new Float32Array((limits.population + MAX_PLAYERS - 1) * 12);
  const vertex = tgpu.vertexFn({
    in: { local: d.vec4f, material: d.vec4f, pose: d.vec4f, motion: d.vec4f, expression: d.vec4f },
    out: { position: d.builtin.position, uv: d.vec2f, shade: d.vec3f, blink: d.f32 },
  })(({ local, material, pose, motion, expression }) => {
    'use gpu';
    let x = d.f32(local.x);
    let y = d.f32(local.y);
    let z = d.f32(local.z);
    const part = local.w;
    if (part <= -4) {
      // Rigid cuboids rotate around the shoulder or hip, including trim and boots.
      if (part < -4) {
        const leg = part <= -7;
        const pivot = std.select(d.f32(18.5), d.f32(9), leg) / 16;
        const side = std.select(d.f32(1), d.f32(-1), part === -6 || part === -8);
        const sine = std.select(expression.x, motion.x, leg) * side;
        const cosine = std.select(expression.y, motion.y, leg);
        y = pivot + (local.y - pivot) * cosine + local.z * sine;
        z = local.z * cosine - (local.y - pivot) * sine;
      }
    } else if (part === -1) {
      const peck = expression.x * (0.78 + 0.22 * std.sin(expression.y * 15));
      const angle = motion.z;
      x = local.x * std.cos(angle) - (local.z - 0.18) * std.sin(angle);
      z = 0.18 + (local.z - 0.18) * std.cos(angle) + local.x * std.sin(angle) + 0.13 * peck;
      y = y - 0.43 * peck + 0.025 * motion.y * std.sin(motion.x * 2);
    } else if (part === -2) {
      const stride = std.sin(motion.x) * motion.y * std.sign(x);
      z = z + stride * (0.19 - y) * 0.6;
      y = y + std.max(0, stride) * 0.055;
    } else if (part === -3) {
      const flap = motion.w * (0.8 + 0.65 * std.sin(expression.y * 28));
      const lateral = std.abs(local.x) - 0.1875;
      x = std.sign(local.x) * (0.1875 + lateral * std.cos(flap) + (0.47 - local.y) * std.sin(flap));
      y = 0.47 + lateral * std.sin(flap) - (0.47 - local.y) * std.cos(flap);
    } else if (part >= 5) {
      const swing =
        std.sin(motion.x) * motion.y * std.sign(x * z) * 0.55 + motion.w * std.sign(z) * 0.35;
      z = z + (0.25 - y) * std.sin(swing);
      y = 0.25 - (0.25 - y) * std.cos(swing);
    } else if (part >= 1 && part <= 3) {
      const angle = motion.z;
      x = local.x * std.cos(angle) + (local.z - 0.25) * std.sin(angle);
      z = 0.25 + (local.z - 0.25) * std.cos(angle) - local.x * std.sin(angle);
      y = y - expression.x * 0.39;
    } else {
      y = y + 0.014 * std.sin(expression.y * 3.5) * y;
    }
    const c = std.cos(pose.w);
    const s = std.sin(pose.w);
    const world = pose.xyz + d.vec3f(c * x + s * z, y + motion.w * 0.12, c * z - s * x);
    const blink = std.select(
      d.f32(0),
      d.f32(1),
      material.w === 17 && std.fract(expression.y * 0.23) < 0.032,
    );
    const shade = std.mix(
      d.vec3f(material.z * expression.w),
      d.vec3f(1.8, 0.18, 0.13),
      expression.z,
    );
    return { position: viewProjection.$ * d.vec4f(world, 1), uv: material.xy, shade, blink };
  });
  const fragment = tgpu.fragmentFn({
    in: { uv: d.vec2f, shade: d.vec3f, blink: d.f32 },
    out: d.vec4f,
  })(({ uv, shade, blink }) => {
    'use gpu';
    let sample = d.vec2f(uv);
    if (blink > 0.5 && std.fract(uv.y) > 0.35 && std.fract(uv.y) < 0.59)
      sample = d.vec2f(uv.x, 16.62);
    const texel = std.textureLoad(tiles.$, d.vec2i(sample * 16), 0);
    return d.vec4f(texel.rgb * shade, 1);
  });
  const pipeline = root.createRenderPipeline({
    vertex,
    fragment,
    attribs: { ...shape.attrib, ...layout.attrib },
    targets: { format },
    depthStencil: { format: 'depth24plus', depthWriteEnabled: true, depthCompare: 'less' },
    primitive: { cullMode: 'back' },
  });
  const displays = new Map<number, PlayerPose & { phase: number; gait: number }>();
  return {
    draw(
      pass: TgpuRenderPass,
      animals: Animal[],
      camera: ArrayLike<number>,
      brightness: number,
      players: ReadonlyMap<number, PlayerPose>,
      skins: readonly Skin[],
      dt: number,
    ) {
      let n = 0;
      for (const batch of batches) {
        const { kind, stride } = batch;
        const start = n;
        if (kind === 'player') {
          for (const id of displays.keys()) if (!players.has(id)) displays.delete(id);
          for (const [id, other] of players) {
            if ((skins[id] ?? 'miner') !== batch.skin) continue;
            let display = displays.get(id);
            if (!display) {
              display = { ...other, phase: 0, gait: 0 };
              displays.set(id, display);
            }
            const previousX = display.x,
              previousZ = display.z;
            const blend = 1 - Math.exp(-dt * 20);
            for (const axis of ['x', 'y', 'z'] as const)
              display[axis] += (other[axis] - display[axis]) * blend;
            const { x, y, z } = display;
            // Advance by rendered travel, limiting bursts from network corrections.
            const distance = Math.min(Math.hypot(x - previousX, z - previousZ), 6 * dt);
            const effort = Math.min(1, distance / Math.max(0.001, dt * 2.5));
            display.gait += (effort - display.gait) * (1 - Math.exp(-dt * 12));
            display.phase = (display.phase + (distance * Math.PI) / 0.92) % (2 * Math.PI);
            const step = Math.sin(display.phase) * display.gait;
            const leg = step * 0.65;
            const arm = -Math.sin(display.phase - 0.16) * display.gait * 0.48;
            const bob = 0.025 * display.gait * Math.cos(2 * display.phase);
            records.set(
              [
                x,
                y + bob,
                z,
                Math.PI - other.yaw,
                Math.sin(leg),
                Math.cos(leg),
                0,
                0,
                Math.sin(arm),
                Math.cos(arm),
                0,
                brightness,
              ],
              n,
            );
            n += 12;
          }
        } else {
          for (const a of animals) {
            if (a.kind !== kind) continue;
            if (a.hp <= 0 || a.distance > 36 || n >= limits.population * 12) continue;
            // Conservative clip bounds for the whole animal, including lift and moving limbs.
            const y = a.y + a.lift + 0.5;
            const w = camera[3] * a.x + camera[7] * y + camera[11] * a.z + camera[15];
            if (w < -2) continue;
            const u = camera[0] * a.x + camera[4] * y + camera[8] * a.z + camera[12];
            const v = camera[1] * a.x + camera[5] * y + camera[9] * a.z + camera[13];
            if (Math.abs(u) > w + 4 || Math.abs(v) > w + 4) continue;
            records[n++] = a.x;
            records[n++] = a.y + a.lift;
            records[n++] = a.z;
            records[n++] = a.yaw;
            records[n++] = a.phase * stride * (a.gait > 2 ? 15 : 8);
            records[n++] = Math.min(1, a.gait);
            records[n++] = Math.max(-0.8, Math.min(0.8, a.head));
            records[n++] = a.jump || Math.min(1, a.fall / 5);
            records[n++] =
              kind === 'pig' ? a.grazing * (0.73 + 0.07 * Math.sin(a.phase * 9)) : a.grazing;
            records[n++] = a.phase;
            records[n++] = a.flash * 5;
            records[n++] = brightness;
          }
        }
        // Only records written to the instance buffer advance the next model's offset.
        batch.count = (n - start) / 12;
      }
      if (!n) return;
      root.device.queue.writeBuffer(actors.buffer, 0, records, 0, n);
      const bound = pipeline.with(shape, mesh).with(layout, actors).with(pass);
      let vertexStart = 0,
        instanceStart = 0;
      for (const { vertices, count } of batches) {
        if (count) bound.draw(vertices, count, vertexStart, instanceStart);
        vertexStart += vertices;
        instanceStart += count;
      }
    },
    destroy() {
      mesh.destroy();
      actors.destroy();
    },
  };
}
