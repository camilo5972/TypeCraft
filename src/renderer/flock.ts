import type { PlayerPose } from '../domain/blocks.ts';
import { pigParts } from './pig.ts';
import { chickenParts } from './chicken.ts';
import { d, tgpu, std, type TgpuRoot, type TgpuRenderPass, type TgpuUniform } from 'typegpu';
import { sheepParts } from '../domain/sheep.ts';
import { sheepTile, RED_TILE, GOLD_TILE, EYE_TILE, WOOL_TILE, HOOF_TILE } from './atlas.ts';
import { FACES, TRIANGLE_ORDER, UVS } from './terrainMesh.ts';
import { limits, type Animal } from '../game/animals.ts';

// A red expedition jacket, gold helmet and a dark visor, in sixteenths of a block.
const explorer = [
  [4, 10, 6, 12, 21, 10, 0, RED_TILE],
  [4, 10, 5.9, 12, 12, 10.1, 0, EYE_TILE],
  [4, 21, 4, 12, 29, 12, 0, GOLD_TILE],
  [4.5, 23, 12, 11.5, 26, 12.3, 0, EYE_TILE],
  [5, 25, 12.3, 7, 26, 12.4, 0, WOOL_TILE],
  [5, 13, 4, 11, 20, 6, 0, HOOF_TILE],
  [1, 12, 6, 4, 21, 10, 0, RED_TILE],
  [12, 12, 6, 15, 21, 10, 0, RED_TILE],
  [1, 10, 6, 4, 12, 10, 0, GOLD_TILE],
  [12, 10, 6, 15, 12, 10, 0, GOLD_TILE],
  [4, 2, 6, 7.9, 10, 10, 0, HOOF_TILE],
  [8.1, 2, 6, 12, 10, 10, 0, HOOF_TILE],
  [4, 0, 6, 7.9, 2, 11, 0, EYE_TILE],
  [8.1, 0, 6, 12, 2, 11, 0, EYE_TILE],
] as const;
const models = [
  { kind: 'sheep', parts: sheepParts, stride: 1 },
  { kind: 'chicken', parts: chickenParts, stride: 1.5 },
  { kind: 'pig', parts: pigParts, stride: 0.9 },
  { kind: 'player', parts: explorer, stride: 1 },
] as const;
function model() {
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
  const data = model();
  const batches = models.map(({ kind, parts, stride }) => ({
    kind,
    stride,
    vertices: parts.length * FACES.length * TRIANGLE_ORDER.length,
    count: 0,
  }));
  const mesh = root.createBuffer(shape.schemaForCount(data.length / 8)).$usage('vertex');
  root.device.queue.writeBuffer(mesh.buffer, 0, data);
  const actors = root.createBuffer(layout.schemaForCount(limits.population + 1)).$usage('vertex');
  const records = new Float32Array((limits.population + 1) * 12);
  const vertex = tgpu.vertexFn({
    in: { local: d.vec4f, material: d.vec4f, pose: d.vec4f, motion: d.vec4f, expression: d.vec4f },
    out: { position: d.builtin.position, uv: d.vec2f, shade: d.vec3f, blink: d.f32 },
  })(({ local, material, pose, motion, expression }) => {
    'use gpu';
    let x = d.f32(local.x);
    let y = d.f32(local.y);
    let z = d.f32(local.z);
    const part = local.w;
    if (part === -1) {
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
  let display: PlayerPose | undefined;
  return {
    draw(
      pass: TgpuRenderPass,
      animals: Animal[],
      brightness: number,
      other: PlayerPose | undefined,
      dt: number,
    ) {
      let n = 0;
      for (const batch of batches) {
        const { kind, stride } = batch;
        batch.count = 0;
        if (kind === 'player') {
          if (!other) {
            display = undefined;
            continue;
          }
          display ??= { ...other };
          const blend = 1 - Math.exp(-dt * 20);
          for (const axis of ['x', 'y', 'z'] as const)
            display[axis] += (other[axis] - display[axis]) * blend;
          const { x, y, z } = display;
          batch.count = 1;
          records.set([x, y, z, Math.PI - other.yaw, 0, 0, 0, 0, 0, 0, 0, brightness], n);
          n += 12;
          continue;
        }
        for (const a of animals) {
          if (a.kind !== kind) continue;
          if (a.hp <= 0 || a.distance > 36 || n >= limits.population * 12) continue;
          batch.count++;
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
