import { doorBase, toggleDoor, models, fenceParts, walls } from '../domain/objects.ts';
import { Animals, species, type Animal } from './animals.ts';
import { mounts, torchParts } from '../domain/torches.ts';
import {
  Block,
  ANIMALS,
  WORLD_HEIGHT,
  isDoor,
  isLadder,
  CHUNK_SIZE,
  HOTBAR_BLOCKS,
  isSolid,
  isTorch,
  WORLD_SIZE,
  type BlockId,
  type PlayerPose,
} from '../domain/blocks.ts';
import { findSpawnPosition, VoxelWorld } from '../domain/terrain.ts';

const HALF_WIDTH = 0.27;
const PLAYER_HEIGHT = 1.8;
const EPSILON = 0.00001;

export interface MovementInput {
  x: number;
  forward: number;
}

export interface RayHit {
  distance: number;
  x: number;
  y: number;
  z: number;
  placeX: number;
  placeY: number;
  placeZ: number;
}

export class GameSimulation {
  input: MovementInput = { x: 0, forward: 0 };
  pose: PlayerPose;
  flying = false;
  private jumpBuffer = 0;
  private coyoteTime = 0;
  private verticalVelocity = 0;
  private flyVertical = 0;
  readonly animals: Animals;
  private attackTarget: Animal | undefined;
  private attackDelay = 0;
  private breakHeld = false;
  private breakTimer = 0;
  private dirtyChunks = new Set<string>();
  private edits: { x: number; y: number; z: number; block: BlockId; previous: BlockId }[] = [];

  constructor(
    readonly world: VoxelWorld,
    initialPose?: PlayerPose,
    savedAnimals?: string,
  ) {
    this.animals = new Animals(world, savedAnimals);
    let x: number;
    let y: number;
    let z: number;
    if (initialPose && initialPose.y > 0) {
      x = initialPose.x;
      y = initialPose.y;
      z = initialPose.z;
    } else {
      const spawn = findSpawnPosition(world);
      x = spawn.x;
      y = spawn.y;
      z = spawn.z;
    }
    this.pose = {
      x,
      y,
      z,
      yaw: initialPose?.yaw ?? 0,
      pitch: initialPose?.pitch ?? 0,
      selectedBlock: initialPose?.selectedBlock ?? Block.Grass,
    };
  }

  setMovement(x: number, forward: number) {
    this.input = { x, forward };
  }

  look(dx: number, dy: number) {
    this.pose.yaw -= dx * 0.0048;
    this.pose.pitch = Math.max(-1.45, Math.min(1.45, this.pose.pitch + dy * 0.0042));
  }

  requestJump() {
    this.jumpBuffer = 0.14;
  }

  setFlyVertical(direction: number) {
    this.flyVertical = Math.max(-1, Math.min(1, direction));
  }

  toggleFlight() {
    this.flying = !this.flying;
    this.verticalVelocity = 0;
  }

  selectBlock(block: BlockId) {
    if (block !== Block.Air) this.pose.selectedBlock = block;
  }

  selectHotbar(index: number) {
    const block = HOTBAR_BLOCKS[index];
    if (block !== undefined) this.pose.selectedBlock = block;
  }

  private aim() {
    const hit = this.raycast();
    const dir = this.direction();
    const origin = [this.pose.x, this.pose.y + 1.58, this.pose.z];
    const direction = [dir.x, dir.y, dir.z];
    let nearest = hit?.distance ?? 5.5;
    let animal: Animal | undefined;
    for (const a of this.animals.all) {
      if (a.hp <= 0 || Math.abs(a.x - origin[0]) > 6 || Math.abs(a.z - origin[2]) > 6) continue;
      let near = 0,
        far = nearest;
      const { radius, height } = species[a.kind];
      const min = [a.x - radius, a.y, a.z - radius];
      const max = [a.x + radius, a.y + height, a.z + radius];
      for (let i = 0; i < 3; i++) {
        if (Math.abs(direction[i]) < 0.00001) {
          if (origin[i] < min[i] || origin[i] > max[i]) far = -1;
        } else {
          const lo = (min[i] - origin[i]) / direction[i],
            hi = (max[i] - origin[i]) / direction[i];
          near = Math.max(near, Math.min(lo, hi));
          far = Math.min(far, Math.max(lo, hi));
        }
      }
      if (near < far) {
        nearest = near;
        animal = a;
      }
    }
    return { animal, hit };
  }

  private useBreak() {
    const { animal, hit } = this.aim();
    if (!animal && hit) this.edit(hit.x, hit.y, hit.z, Block.Air);
    this.breakTimer = 0.23;
  }

  startBreaking() {
    this.breakHeld = true;
    this.useBreak();
  }

  stopBreaking() {
    this.breakHeld = false;
  }

  startAttacking() {
    // A held attack must never transfer to another animal crossing the reticle.
    this.attackTarget = this.aim().animal;
    if (this.attackTarget && this.attackDelay <= 0) this.strike(this.attackTarget);
  }

  private strike(animal: Animal) {
    this.animals.hit(animal, this.pose);
    this.attackDelay = species[animal.kind].cooldown;
    if (animal.hp <= 0) this.stopAttacking();
  }

  stopAttacking() {
    this.attackTarget = undefined;
  }

  place() {
    const { hit, animal } = this.aim();
    if (animal || !hit) return false;
    const support = this.world.getBlock(hit.x, hit.y, hit.z);
    if (isDoor(support)) {
      const base = doorBase(support);
      const y = hit.y - (support === base ? 0 : 1);
      const next = toggleDoor(base) as BlockId;
      if (
        this.world.getBlock(hit.x, y, hit.z) !== base ||
        this.world.getBlock(hit.x, y + 1, hit.z) !== base + 2
      )
        return false;
      if (
        (this.pose.y < y + 2 &&
          this.pose.y + PLAYER_HEIGHT > y &&
          this.touchesPanel(next, hit.x, hit.z, this.pose.x, this.pose.z)) ||
        this.animals.occupied({ x: hit.x + 0.5, y, z: hit.z + 0.5 })
      )
        return false;
      this.edit(hit.x, y + 1, hit.z, (next + 2) as BlockId);
      return this.edit(hit.x, y, hit.z, next);
    }
    if (isTorch(support) || ANIMALS.includes(support)) return false;
    if (isTorch(this.world.getBlock(hit.placeX, hit.placeY - 1, hit.placeZ))) return false;
    if (this.world.getBlock(hit.placeX, hit.placeY, hit.placeZ) !== Block.Air) return false;
    if (this.intersectsPlayer(hit.placeX, hit.placeY, hit.placeZ)) return false;
    if (this.animals.occupied({ x: hit.placeX + 0.5, y: hit.placeY, z: hit.placeZ + 0.5 }))
      return false;
    let block = this.pose.selectedBlock;
    if (ANIMALS.includes(block)) {
      if (!isSolid(this.world.getBlock(hit.placeX, hit.placeY - 1, hit.placeZ))) return false;
      const kind = (Object.keys(species) as (keyof typeof species)[]).find(
        (k) => species[k].block === block,
      );
      return (
        kind !== undefined &&
        this.animals.spawn(hit.placeX, hit.placeY, hit.placeZ, undefined, false, kind)
      );
    }
    const { placeX: x, placeY: y, placeZ: z } = hit;
    const across = Math.abs(Math.sin(this.pose.yaw)) > Math.abs(Math.cos(this.pose.yaw));
    if (block === Block.Window && across) block = Block.WindowX;
    if (block === Block.Door) {
      const floor = this.world.getBlock(x, y - 1, z);
      if (
        y <= 0 ||
        y + 1 >= WORLD_HEIGHT ||
        !isSolid(floor) ||
        floor >= Block.Fence ||
        this.world.getBlock(x, y + 1, z) !== Block.Air ||
        this.intersectsPlayer(x, y + 1, z) ||
        this.animals.occupied({ x: x + 0.5, y: y + 1, z: z + 0.5 })
      )
        return false;
      block = across ? Block.DoorX : Block.Door;
      if (!this.edit(x, y, z, block)) return false;
      return this.edit(x, y + 1, z, (block + 2) as BlockId);
    }
    if (block === Block.Ladder) {
      if (!isSolid(support) || support >= Block.Fence) return false;
      const side = walls.findIndex(([dx, dz]) => hit.x === x + dx && hit.z === z + dz);
      if (side < 0) return false;
      block = (Block.Ladder + side) as BlockId;
    }
    if (block === Block.Torch) {
      if (!isSolid(support)) return false;
      const mount = mounts.find((m) => hit.x + m.x === x && hit.y + m.y === y && hit.z + m.z === z);
      if (!mount) return false;
      block = mount.block;
    }
    return this.edit(hit.placeX, hit.placeY, hit.placeZ, block);
  }

  tick(delta: number) {
    const dt = Math.max(0, Math.min(delta, 0.05));
    const speed = this.flying ? 9.5 : 4.6;
    const sin = Math.sin(this.pose.yaw);
    const cos = Math.cos(this.pose.yaw);
    const moveX = (this.input.x * cos + this.input.forward * sin) * speed * dt;
    const moveZ = (this.input.x * sin - this.input.forward * cos) * speed * dt;
    this.moveHorizontal(moveX, moveZ);
    const ladder = this.flying ? undefined : this.ladderAtPlayer();

    if (this.jumpBuffer > 0) this.jumpBuffer = Math.max(0, this.jumpBuffer - dt);
    if (
      !this.flying &&
      this.verticalVelocity <= 0 &&
      this.collides(this.pose.x, this.pose.y - 0.05, this.pose.z)
    ) {
      this.coyoteTime = 0.12;
    } else {
      this.coyoteTime = Math.max(0, this.coyoteTime - dt);
    }

    if (this.flying) {
      this.moveVertical(this.flyVertical * speed * dt);
    } else if (ladder && !this.jumpBuffer) {
      const pushing = moveX * ladder[0] + moveZ * ladder[1] > 0.001;
      this.verticalVelocity = 0;
      this.moveVertical((pushing ? 3.4 : -1.7) * dt);
    } else {
      if (this.jumpBuffer > 0 && this.coyoteTime > 0 && this.verticalVelocity <= 0) {
        this.verticalVelocity = 8.2;
        this.jumpBuffer = 0;
        this.coyoteTime = 0;
      }
      this.verticalVelocity -= 22 * dt;
      this.moveVertical(this.verticalVelocity * dt);
    }

    this.animals.tick(dt, this.pose);
    this.attackDelay = Math.max(0, this.attackDelay - dt);
    if (this.attackTarget && this.attackDelay <= 0) {
      if (this.attackTarget.hp > 0 && this.aim().animal === this.attackTarget)
        this.strike(this.attackTarget);
      else this.stopAttacking();
    }
    if (this.breakHeld) {
      this.breakTimer -= dt;
      if (this.breakTimer <= 0) {
        this.useBreak();
      }
    }

    const changes = { chunks: [...this.dirtyChunks], edits: this.edits };
    this.dirtyChunks.clear();
    if (this.edits.length) this.edits = [];
    return changes;
  }

  direction() {
    const pitchCos = Math.cos(this.pose.pitch);
    return {
      x: Math.sin(this.pose.yaw) * pitchCos,
      y: Math.sin(this.pose.pitch),
      z: -Math.cos(this.pose.yaw) * pitchCos,
    };
  }

  snapshot() {
    return { ...this.pose };
  }

  private ladderAtPlayer() {
    const { x, y, z } = this.pose;
    const bx = Math.floor(x),
      bz = Math.floor(z);
    for (let by = Math.floor(y); by <= Math.floor(y + 1.4); by++) {
      const block = this.world.getBlock(bx, by, bz);
      if (!isLadder(block)) continue;
      const wall = walls[block - Block.Ladder];
      if ((x - bx - 0.5) * wall[0] + (z - bz - 0.5) * wall[1] >= 0.03) return wall;
    }
    return undefined;
  }

  private moveHorizontal(dx: number, dz: number) {
    const nextX = Math.max(0.35, Math.min(WORLD_SIZE - 0.35, this.pose.x + dx));
    if (!this.collides(nextX, this.pose.y, this.pose.z)) this.pose.x = nextX;

    const nextZ = Math.max(0.35, Math.min(WORLD_SIZE - 0.35, this.pose.z + dz));
    if (!this.collides(this.pose.x, this.pose.y, nextZ)) this.pose.z = nextZ;
  }

  feetTouchLava() {
    const { x, y, z } = this.pose;
    const minY = Math.floor(y - EPSILON);
    const maxY = Math.floor(y);
    for (
      let bx = Math.floor(x - HALF_WIDTH + EPSILON);
      bx <= Math.floor(x + HALF_WIDTH - EPSILON);
      bx++
    ) {
      for (
        let bz = Math.floor(z - HALF_WIDTH + EPSILON);
        bz <= Math.floor(z + HALF_WIDTH - EPSILON);
        bz++
      ) {
        for (let by = minY; by <= maxY; by++) {
          if (this.world.getBlock(bx, by, bz) === Block.Lava) return true;
        }
      }
    }
    return false;
  }

  private touchesPanel(block: BlockId, bx: number, bz: number, x: number, z: number) {
    return models[block].some(
      ([x0, , z0, x1, , z1]) =>
        x + HALF_WIDTH > bx + x0 / 16 &&
        x - HALF_WIDTH < bx + x1 / 16 &&
        z + HALF_WIDTH > bz + z0 / 16 &&
        z - HALF_WIDTH < bz + z1 / 16,
    );
  }

  private occupiedLayer(x: number, layer: number, z: number) {
    for (let bx = Math.floor(x - HALF_WIDTH); bx <= Math.floor(x + HALF_WIDTH); bx++) {
      for (let bz = Math.floor(z - HALF_WIDTH); bz <= Math.floor(z + HALF_WIDTH); bz++) {
        const block = this.world.getBlock(bx, layer, bz);
        if (isDoor(block) || block === Block.Window || block === Block.WindowX) {
          if (this.touchesPanel(block, bx, bz, x, z)) return true;
        } else if (isSolid(block)) return true;
      }
    }
    return false;
  }

  private collides(x: number, y: number, z: number) {
    const top = Math.floor(y + PLAYER_HEIGHT - EPSILON);
    for (let layer = Math.floor(y + EPSILON); layer <= top; layer++) {
      if (this.occupiedLayer(x, layer, z)) return true;
    }
    return false;
  }

  private moveVertical(dy: number) {
    if (!dy) return;
    const { x, y, z } = this.pose;
    const next = y + dy;
    // Only the leading face can hit a new layer. Sweep every crossed block.
    if (dy < 0) {
      for (
        let layer = Math.floor(y + EPSILON) - 1;
        layer >= Math.max(0, Math.floor(next));
        layer--
      ) {
        if (this.occupiedLayer(x, layer, z)) {
          this.pose.y = layer + 1;
          this.verticalVelocity = 0;
          return;
        }
      }
    } else {
      for (
        let layer = Math.ceil(y + PLAYER_HEIGHT - EPSILON);
        layer < next + PLAYER_HEIGHT;
        layer++
      ) {
        if (this.occupiedLayer(x, layer, z)) {
          this.pose.y = layer - PLAYER_HEIGHT;
          this.verticalVelocity = 0;
          return;
        }
      }
    }
    this.pose.y = Math.max(1, next);
  }

  private raycast(distance = 5.5): RayHit | undefined {
    const direction = this.direction();
    const originX = this.pose.x;
    const originY = this.pose.y + 1.58;
    const originZ = this.pose.z;
    let lastX = Math.floor(originX);
    let lastY = Math.floor(originY);
    let lastZ = Math.floor(originZ);
    const step = 0.055;

    for (let t = 0; t <= distance; t += step) {
      const x = Math.floor(originX + direction.x * t);
      const y = Math.floor(originY + direction.y * t);
      const z = Math.floor(originZ + direction.z * t);
      const block = this.world.getBlock(x, y, z);
      const parts =
        block === Block.Fence
          ? fenceParts((dx, dz) => this.world.getBlock(x + dx, y, z + dz))
          : (models[block] ?? torchParts[block]);
      if (parts) {
        const dx = (originX + direction.x * t - x) * 16;
        const dy = (originY + direction.y * t - y) * 16;
        const dz = (originZ + direction.z * t - z) * 16;
        if (
          !parts.some(
            ([x0, y0, z0, x1, y1, z1]) =>
              dx >= x0 && dx <= x1 && dy >= y0 && dy <= y1 && dz >= z0 && dz <= z1,
          )
        )
          continue;
      }
      if (block !== Block.Air) {
        return {
          distance: t,
          x,
          y,
          z,
          placeX: lastX,
          placeY: lastY,
          placeZ: lastZ,
        };
      }
      lastX = x;
      lastY = y;
      lastZ = z;
    }
    return undefined;
  }

  private intersectsPlayer(x: number, y: number, z: number) {
    return (
      Math.abs(x + 0.5 - this.pose.x) < 0.8 &&
      Math.abs(z + 0.5 - this.pose.z) < 0.8 &&
      y + 1 > this.pose.y + EPSILON &&
      y < this.pose.y + PLAYER_HEIGHT - EPSILON
    );
  }

  private edit(x: number, y: number, z: number, block: BlockId) {
    const previous = this.world.getBlock(x, y, z);
    if (!this.world.setBlock(x, y, z, block)) return false;
    const chunkX = Math.floor(x / CHUNK_SIZE);
    const chunkZ = Math.floor(z / CHUNK_SIZE);
    this.dirtyChunks.add(`${chunkX},${chunkZ}`);
    this.edits.push({ x, y, z, block, previous });
    if (block === Block.Air && isDoor(previous)) {
      const base = doorBase(previous);
      const otherY = y + (previous === base ? 1 : -1);
      if (this.world.getBlock(x, otherY, z) === (previous === base ? base + 2 : base))
        this.edit(x, otherY, z, Block.Air);
    }
    if (block === Block.Air && isSolid(previous)) {
      const above = this.world.getBlock(x, y + 1, z);
      if (
        above === Block.Door ||
        above === Block.DoorX ||
        above === Block.OpenDoor ||
        above === Block.OpenDoorX
      )
        this.edit(x, y + 1, z, Block.Air);
      walls.forEach(([dx, dz], i) => {
        if (this.world.getBlock(x - dx, y, z - dz) === Block.Ladder + i)
          this.edit(x - dx, y, z - dz, Block.Air);
      });
      for (const mount of mounts) {
        const tx = x + mount.x,
          ty = y + mount.y,
          tz = z + mount.z;
        if (this.world.getBlock(tx, ty, tz) === mount.block) this.edit(tx, ty, tz, Block.Air);
      }
    }
    return true;
  }
}
