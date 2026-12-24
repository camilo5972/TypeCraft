import { writeFileSync, mkdirSync } from 'node:fs';
import { encode } from 'fast-png';
import { skinModels, palette, firstSkinTile } from '../src/renderer/skins.ts';
// Orthographic rays through the same cuboids used in the player mesh.
const folder = new URL('../assets/skins/', import.meta.url);
mkdirSync(folder, { recursive: true });
const width = 120,
  height = 192;
for (const [name, boxes] of Object.entries(skinModels)) {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 3)
    for (let x = 0; x < width; x += 3) {
      const origin = [(x + 1.5) / 6 - 2, 31.5 - (y + 1.5) / 6, 8];
      const direction = [0.34, 0.14, 1];
      let depth = -Infinity,
        color = 0,
        shade = 1;
      for (const box of boxes) {
        let near = -Infinity,
          far = Infinity,
          face = 0;
        for (let axis = 0; axis < 3; axis++) {
          near = Math.max(near, (box[axis] - origin[axis]) / direction[axis]);
          const edge = (box[axis + 3] - origin[axis]) / direction[axis];
          if (edge < far) {
            far = edge;
            face = axis;
          }
        }
        if (near >= far || far <= depth) continue;
        depth = far;
        color = palette[box[7] - firstSkinTile];
        shade = [0.7, 1.13, 1][face] - ((x * 19 + y * 31) % 7) / 120;
      }
      if (!color) continue;
      for (let j = 0; j < 3; j++)
        for (let i = 0; i < 3; i++) {
          const index = ((y + j) * width + x + i) * 4;
          for (let c = 0; c < 3; c++)
            data[index + c] = Math.min(255, ((color >> (16 - c * 8)) & 255) * shade);
          data[index + 3] = 255;
        }
    }
  writeFileSync(
    new URL(name + '.png', folder),
    encode({ width, height, data, channels: 4, depth: 8 }),
  );
}
