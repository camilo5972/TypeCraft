import { Block, type BlockId } from '../domain/blocks.ts';
import { TILE, tileFor } from './atlas.ts';

const BURST = 16;
const MAX_PARTICLES = BURST * 4;
const CORNERS = [
  [-1, -1],
  [1, -1],
  [1, 1],
  [-1, -1],
  [1, 1],
  [-1, 1],
] as const;

interface Chip {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  radius: number;
  brightness: number;
  u: number;
  v: number;
  span: number;
}

export class BlockParticles {
  readonly capacity = MAX_PARTICLES * CORNERS.length;
  readonly vertices = new Float32Array(this.capacity * 8);
  private chips: Chip[] = [];

  emit(x: number, y: number, z: number, block: BlockId, dust = false) {
    if (block === Block.Air) return;
    const count = dust ? 2 : BURST;
    if (this.chips.length + count > MAX_PARTICLES) this.chips.splice(0, count);
    for (let i = 0; i < count; i++) {
      const angle = ((i + Math.random()) * Math.PI * 2) / count;
      const dx = Math.cos(angle);
      const dz = Math.sin(angle);
      const speed = dust ? 0.4 : 0.8 + Math.random() * 1.8;
      const height = Math.random();
      const tile = tileFor(block, height > 0.65 ? 1 : 0);
      // Sample an opaque rim pixel for glass so every fragment stays square.
      const glass = block === Block.Glass;
      const u = glass ? (i % 2) * 15 : Math.floor(Math.random() * 13);
      const v = glass ? Math.floor(Math.random() * 16) : Math.floor(Math.random() * 13);
      this.chips.push({
        x: x + 0.5 + dx * 0.32,
        y: dust ? y + 0.03 : y + 0.12 + height * 0.76,
        z: z + 0.5 + dz * 0.32,
        vx: dx * speed,
        vy: dust ? 1.1 : 0.6 + Math.random() * 2.6,
        vz: dz * speed,
        life: dust ? 0.19 : 0.32 + Math.random() * 0.24,
        radius: 0.035 + Math.random() * 0.045,
        brightness: 0.76 + Math.random() * 0.28,
        u: (u + (glass ? 0.5 : 2)) / TILE,
        v: tile - 1 + (v + (glass ? 0.5 : 2)) / TILE,
        span: glass ? 0 : 1.99 / TILE,
      });
    }
  }

  update(delta: number, scaleX: number, scaleY: number) {
    const dt = Math.min(delta, 0.05);
    let cursor = 0;
    const data = this.vertices;
    for (let i = this.chips.length - 1; i >= 0; i--) {
      const chip = this.chips[i];
      chip.life -= dt;
      if (chip.life <= 0) {
        this.chips.splice(i, 1);
        continue;
      }
      chip.vy -= 13 * dt;
      chip.x += chip.vx * dt;
      chip.y += chip.vy * dt;
      chip.z += chip.vz * dt;
      const radius = chip.radius * Math.min(1, chip.life / 0.16);
      for (const [x, y] of CORNERS) {
        data[cursor++] = chip.x;
        data[cursor++] = chip.y;
        data[cursor++] = chip.z;
        data[cursor++] = chip.brightness;
        data[cursor++] = x * radius * scaleX;
        data[cursor++] = y * radius * scaleY;
        data[cursor++] = chip.u + x * chip.span;
        data[cursor++] = chip.v - y * chip.span;
      }
    }
    return cursor / 8;
  }
}
