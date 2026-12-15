import {
  Block,
  CHUNK_SIZE,
  HOTBAR_BLOCKS,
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
  private breakHeld = false;
  private breakTimer = 0;
  private dirtyChunks = new Set<string>();
  private edits: { x: number; y: number; z: number; block: BlockId }[] = [];

  constructor(
    readonly world: VoxelWorld,
    initialPose?: PlayerPose,
  ) {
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

  selectHotbar(index: number) {
    const block = HOTBAR_BLOCKS[index];
    if (block !== undefined) this.pose.selectedBlock = block;
  }

  private breakBlock() {
    const hit = this.raycast();
    if (hit && this.world.getBlock(hit.x, hit.y, hit.z) !== Block.Air) {
      this.edit(hit.x, hit.y, hit.z, Block.Air);
    }
  }

  startBreaking() {
    this.breakBlock();
    this.breakHeld = true;
    this.breakTimer = 0.23;
  }

  stopBreaking() {
    this.breakHeld = false;
  }

  place() {
    const hit = this.raycast();
    if (!hit) return false;
    if (this.intersectsPlayer(hit.placeX, hit.placeY, hit.placeZ)) return false;
    return this.edit(hit.placeX, hit.placeY, hit.placeZ, this.pose.selectedBlock);
  }

  tick(delta: number) {
    const dt = Math.max(0, Math.min(delta, 0.05));
    const speed = this.flying ? 9.5 : 4.6;
    const sin = Math.sin(this.pose.yaw);
    const cos = Math.cos(this.pose.yaw);
    const moveX = (this.input.x * cos + this.input.forward * sin) * speed * dt;
    const moveZ = (this.input.x * sin - this.input.forward * cos) * speed * dt;
    this.moveHorizontal(moveX, moveZ);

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
    } else {
      if (this.jumpBuffer > 0 && this.coyoteTime > 0 && this.verticalVelocity <= 0) {
        this.verticalVelocity = 8.2;
        this.jumpBuffer = 0;
        this.coyoteTime = 0;
      }
      this.verticalVelocity -= 22 * dt;
      this.moveVertical(this.verticalVelocity * dt);
    }

    if (this.breakHeld) {
      this.breakTimer -= dt;
      if (this.breakTimer <= 0) {
        this.breakBlock();
        this.breakTimer = 0.23;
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

  private moveHorizontal(dx: number, dz: number) {
    const nextX = Math.max(0.35, Math.min(WORLD_SIZE - 0.35, this.pose.x + dx));
    if (!this.collides(nextX, this.pose.y, this.pose.z)) this.pose.x = nextX;

    const nextZ = Math.max(0.35, Math.min(WORLD_SIZE - 0.35, this.pose.z + dz));
    if (!this.collides(this.pose.x, this.pose.y, nextZ)) this.pose.z = nextZ;
  }

  private occupiedLayer(x: number, layer: number, z: number) {
    for (let bx = Math.floor(x - HALF_WIDTH); bx <= Math.floor(x + HALF_WIDTH); bx++) {
      for (let bz = Math.floor(z - HALF_WIDTH); bz <= Math.floor(z + HALF_WIDTH); bz++) {
        if (this.world.getBlock(bx, layer, bz) !== Block.Air) return true;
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
      if (this.world.getBlock(x, y, z) !== Block.Air) {
        return {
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
    if (!this.world.setBlock(x, y, z, block)) return false;
    const chunkX = Math.floor(x / CHUNK_SIZE);
    const chunkZ = Math.floor(z / CHUNK_SIZE);
    this.dirtyChunks.add(`${chunkX},${chunkZ}`);
    this.edits.push({ x, y, z, block });
    return true;
  }
}
