import { common, d, std, tgpu, type TgpuRenderPass, type TgpuRoot } from 'typegpu';
import { mat4, type Mat4 } from 'wgpu-matrix';

// A seamless, stepped cloud mask. Generate it once, then move the sampling plane.
function cloudMask() {
  const pixels = new Uint8Array(128 * 128);
  for (let y = 0; y < 128; y++) {
    for (let x = 0; x < 128; x++) {
      const u = (x * Math.PI) / 64;
      const v = (y * Math.PI) / 64;
      const density =
        Math.sin(4 * u + Math.cos(7 * v)) +
        Math.cos(6 * v - 2 * u) +
        0.6 * Math.sin(8 * u + 11 * v) +
        0.32 * Math.cos(15 * u - 17 * v);
      pixels[y * 128 + x] = density > 1.5 ? 255 : density > 0.85 ? 200 : density > 0.62 ? 145 : 0;
    }
  }
  return pixels;
}

export function daylightAt(hour: number) {
  const angle = ((hour - 6) * Math.PI) / 12;
  const elevation = Math.sin(angle);
  const day = Math.max(0, Math.min(1, (elevation + 0.15) / 0.5));
  const twilight = Math.max(0, 1 - Math.abs(elevation) / 0.32);
  return {
    sun: d.vec4f(Math.cos(angle), elevation * 0.8, -elevation * 0.6, day),
    horizon: d.vec4f(
      0.07 + day * 0.54 + twilight * 0.65,
      0.1 + day * 0.71 + twilight * 0.15,
      0.2 + day * 0.76 - twilight * 0.09,
      twilight,
    ),
  };
}

export function createSky(root: TgpuRoot, format: GPUTextureFormat, dungeon: boolean) {
  const sunlight = root.createUniform(d.vec4f);
  const horizon = root.createUniform(d.vec4f);
  if (dungeon) return { sunlight, horizon, draw: undefined, destroy: undefined };
  const camera = root.createUniform(d.mat4x4f);
  const basis = mat4.create();
  const mask = root.createTexture({ size: [128, 128], format: 'r8unorm' }).$usage('sampled');
  mask.write(cloudMask());
  const clouds = mask.createView(d.texture2d(d.f32));
  const fragment = tgpu.fragmentFn({ in: { uv: d.vec2f }, out: d.vec4f })(({ uv }) => {
    'use gpu';
    const ray = std.normalize((camera.$ * d.vec4f(uv.x * 2 - 1, 1 - uv.y * 2, 1, 0)).xyz);
    const day = sunlight.$.w;
    const top = std.mix(d.vec3f(0.012, 0.019, 0.068), d.vec3f(0.17, 0.49, 0.9), day);
    let color = std.mix(horizon.$.xyz, top, std.smoothstep(0, 0.78, ray.y));
    const sun = sunlight.$.xyz;
    const distance = std.length(ray - sun);
    const glow = 1 - std.smoothstep(0.03, 0.36, distance);
    color = color + d.vec3f(0.55, 0.32, 0.1) * glow * glow * std.smoothstep(-0.12, 0.03, sun.y);
    if (distance < 0.12 && ray.y > 0) {
      const right = std.normalize(std.cross(sun, d.vec3f(0, 1, 0)));
      const offset = std.abs(d.vec2f(std.dot(ray, right), std.dot(ray, std.cross(right, sun))));
      const edge = std.max(offset.x, offset.y);
      color = std.mix(color, d.vec3f(1, 0.94, 0.64), 1 - std.smoothstep(0.063, 0.067, edge));
      color = std.mix(color, d.vec3f(1, 1, 0.94), 1 - std.smoothstep(0.048, 0.051, edge));
    }
    if (ray.y > 0.04) {
      const plane = ray.xz * (0.12 / ray.y) + (camera.$ * d.vec4f(0, 0, 0, 1)).xy;
      const density = std.textureLoad(clouds.$, d.vec2i(std.fract(plane) * 128), 0).r;
      const shade =
        std.mix(d.vec3f(0.09, 0.12, 0.22), d.vec3f(1, 1, 1), day) +
        d.vec3f(0.5, 0.18, 0.04) * horizon.$.w;
      color = std.mix(
        color,
        shade * (0.64 + 0.36 * density),
        std.smoothstep(0.04, 0.22, ray.y) * std.min(density * 1.4, 0.94),
      );
    }
    return d.vec4f(color, 1);
  });
  const pipeline = root.createRenderPipeline({
    vertex: common.fullScreenTriangle,
    fragment,
    targets: { format },
    depthStencil: { format: 'depth24plus', depthWriteEnabled: false, depthCompare: 'always' },
  });
  let lastSecond = -1;
  return {
    sunlight,
    horizon,
    draw(pass: TgpuRenderPass, view: Mat4, projection: Mat4, eye: Float32Array) {
      const now = Date.now();
      const second = Math.floor(now / 1000);
      if (second !== lastSecond) {
        const local = new Date(now);
        const sky = daylightAt(
          local.getHours() + local.getMinutes() / 60 + local.getSeconds() / 3600,
        );
        sunlight.write(sky.sun);
        horizon.write(sky.horizon);
        lastSecond = second;
      }
      // Invert the camera rotation and projection scale without translating the sun.
      for (let i = 0; i < 3; i++) {
        basis[i] = view[i * 4] / projection[0];
        basis[4 + i] = view[i * 4 + 1] / projection[5];
        basis[8 + i] = -view[i * 4 + 2];
      }
      basis[12] = eye[0] / 512 + (now % 240000) / 240000;
      basis[13] = eye[2] / 512;
      camera.write(basis);
      pipeline.with(pass).draw(3);
    },
    destroy() {
      mask.destroy();
    },
  };
}
