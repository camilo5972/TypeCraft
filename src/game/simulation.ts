import type { Action, Packet, Role, Edit } from './multiplayer.ts';
import {
  doorAxis,
  doorModel,
  doorBase,
  toggleDoor,
  models,
  fenceParts,
  walls,
} from '../domain/objects.ts';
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
  readonly players = new Map<number, PlayerPose>();
  private remotes = new Map<
    number,
    { controller: GameSimulation; lastInput: number; actionBudget: number }
  >();
  private slot = 0;
  private occupants() {
    const root = this.owner ?? this;
    return [root.pose, ...root.players.values()];
  }
  private poseTimer = 0;
  private actorTimer = 0;
  role: Role | undefined;
  publish: (packet: Packet) => void = () => {};
  private attackTarget: Animal | undefined;
  private attackDelay = 0;
  private breakHeld = false;
  private breakTimer = 0;
  private dirtyChunks = new Set<string>();
  private edits: (Edit & { previous: BlockId })[] = [];

  constructor(
    readonly world: VoxelWorld,
    initialPose?: PlayerPose,
    savedAnimals?: string,
    private owner?: GameSimulation,
  ) {
    this.animals = owner?.animals ?? new Animals(world, savedAnimals);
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

  connect(role: Role, publish: (packet: Packet) => void, slot = 1) {
    this.role = role;
    this.publish = publish;
    if (role === 'host')
      this.animals.onRemoteSound = (target, ...voice) =>
        this.publish({ pose: this.snapshot(), voice, target });
    if (role === 'guest') {
      this.slot = slot;
      // Spawn alongside the host if there is headroom and a safe floor.
      const offsets = [
        [2, 0],
        [-2, 0],
        [0, 2],
        [0, -2],
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ];
      for (let i = 0; i < offsets.length; i++) {
        const [dx, dz] = offsets[(slot - 1 + i) % offsets.length];
        const x = this.pose.x + dx,
          z = this.pose.z + dz,
          y = this.pose.y;
        if (
          x < 0.35 ||
          x > WORLD_SIZE - 0.35 ||
          z < 0.35 ||
          z > WORLD_SIZE - 0.35 ||
          this.collides(x, y, z) ||
          !this.collides(x, y - 0.08, z)
        )
          continue;
        this.pose.x = x;
        this.pose.z = z;
        break;
      }
    }
  }

  disconnect() {
    this.players.clear();
    this.remotes.clear();
    this.role = undefined;
    this.publish = () => {};
  }

  command(action: Action) {
    if (this.role === 'guest') {
      this.publish({ pose: this.snapshot(), action });
      return;
    }
    switch (action) {
      case 'startBreaking':
        this.startBreaking();
        break;
      case 'stopBreaking':
        this.stopBreaking();
        break;
      case 'startAttacking':
        this.startAttacking();
        break;
      case 'stopAttacking':
        this.stopAttacking();
        break;
      case 'door':
        this.place(true);
        break;
      case 'place':
        this.place();
        break;
    }
  }

  receive(packet: Packet) {
    if (!this.role) return;
    if (packet.departed !== undefined) {
      this.remotes.delete(packet.departed);
      this.players.delete(packet.departed);
      this.poseTimer = 0;
      return;
    }
    const id = this.role === 'host' ? (packet.source ?? 1) : 0;
    if (packet.players) this.players.clear();
    this.players.set(id, packet.pose);
    for (const player of packet.players ?? [])
      if (player.id !== this.slot) this.players.set(player.id, player.pose);
    if (this.role === 'guest') {
      if (packet.voice) this.animals.onSound(...packet.voice);
      if (packet.animals) this.animals.sync(packet.animals, this.pose);
      for (const e of packet.edits ?? []) {
        if (this.world.getBlock(e.x, e.y, e.z) !== e.block)
          this.edit(e.x, e.y, e.z, e.block, e.author === this.slot);
      }
      return;
    }
    let remote = this.remotes.get(id);
    if (!remote) {
      const controller = new GameSimulation(this.world, packet.pose, undefined, this);
      controller.slot = id;
      remote = { controller, lastInput: 0, actionBudget: 4 };
      this.remotes.set(id, remote);
    }
    remote.controller.pose = packet.pose;
    remote.lastInput = 0;
    const action = packet.action;
    if (!action) return;
    if (action !== 'stopBreaking' && action !== 'stopAttacking') {
      if (remote.actionBudget < 1) return;
      remote.actionBudget--;
    }
    remote.controller.command(action);
  }

  private broadcast(dt: number, edits: Edit[]) {
    this.poseTimer -= dt;
    this.actorTimer -= dt;
    if (this.poseTimer > 0 && !edits.length) return;
    this.poseTimer = 0.08;
    const packet: Packet = { pose: this.snapshot() };
    if (this.role === 'host') {
      const actorsDue = this.actorTimer <= 0;
      if (actorsDue) this.actorTimer = 0.18;
      // Serialize shared state once, including edits for guests still loading.
      packet.players = Array.from(this.players, ([id, pose]) => ({ id, pose }));
      if (edits.length) packet.edits = edits;
      this.publish(packet);
      if (actorsDue)
        for (const [target, listener] of this.players)
          this.publish({ pose: packet.pose, target, animals: this.animals.nearby(listener) });
      return;
    }
    this.publish(packet);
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

  private aim(hit = this.raycast()) {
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

  placeAction(): 'Open' | 'Close' | 'Place' {
    const hit = this.raycast();
    if (!hit) return 'Place';
    const id = this.world.getBlock(hit.x, hit.y, hit.z);
    if (!isDoor(id) || this.aim(hit).animal) return 'Place';
    return id >= Block.OpenDoor ? 'Close' : 'Open';
  }

  private toggleEntrance(hit: RayHit, support: BlockId) {
    const base = doorBase(support);
    const y = hit.y - (support === base ? 0 : 1);
    const next = toggleDoor(base) as BlockId;
    const [dx, dz] = doorAxis(base);
    const leaves = [{ x: hit.x, z: hit.z }];
    for (const sign of [-1, 1]) {
      const x = hit.x + sign * dx,
        z = hit.z + sign * dz;
      const id = this.world.getBlock(x, y, z);
      if (id === base || id === next) {
        leaves.push({ x, z });
        break;
      }
    }
    // Validate both leaves before changing either half.
    for (const { x, z } of leaves) {
      const id = this.world.getBlock(x, y, z);
      if ((id !== base && id !== next) || this.world.getBlock(x, y + 1, z) !== id + 2) return false;
      if (
        this.occupants().some(
          (p) =>
            p &&
            p.y < y + 2 &&
            p.y + PLAYER_HEIGHT > y &&
            this.touchesPanel(next, x, y, z, p.x, p.z),
        )
      )
        return false;
      if (next < Block.OpenDoor && this.animals.occupied({ x: x + 0.5, y, z: z + 0.5 }))
        return false;
    }
    for (const { x, z } of leaves) {
      this.edit(x, y + 1, z, (next + 2) as BlockId);
      this.edit(x, y, z, next);
    }
    return true;
  }

  place(expectDoor = false) {
    const { hit, animal } = this.aim();
    if (animal || !hit) return false;
    const support = this.world.getBlock(hit.x, hit.y, hit.z);
    if (isDoor(support)) return this.toggleEntrance(hit, support);
    if (expectDoor) return false;
    if (support === Block.Campfire || isTorch(support) || ANIMALS.includes(support)) return false;
    if (isTorch(this.world.getBlock(hit.placeX, hit.placeY - 1, hit.placeZ))) return false;
    if (this.world.getBlock(hit.placeX, hit.placeY, hit.placeZ) !== Block.Air) return false;
    if (this.intersectsPlayer(hit.placeX, hit.placeY, hit.placeZ)) return false;
    if (this.animals.occupied({ x: hit.placeX + 0.5, y: hit.placeY, z: hit.placeZ + 0.5 }))
      return false;
    let block = this.pose.selectedBlock;
    if (block === Block.Campfire && (hit.placeY !== hit.y + 1 || !isSolid(support))) return false;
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

    if (this.role === 'guest')
      this.animals.animateGuest(Math.max(0, Math.min(delta, 0.1)), this.pose);
    else this.animals.tick(dt, this.pose, this.players);
    for (const remote of this.remotes.values()) {
      remote.actionBudget = Math.min(4, remote.actionBudget + dt * 12);
      remote.lastInput += dt;
      if (remote.lastInput > 0.75) {
        remote.controller.stopBreaking();
        remote.controller.stopAttacking();
      }
      remote.controller.tickActions(dt);
    }
    this.tickActions(dt);
    const changes = { chunks: [...this.dirtyChunks], edits: this.edits };
    this.dirtyChunks.clear();
    if (this.edits.length) this.edits = [];
    if (this.role) this.broadcast(dt, changes.edits);
    return changes;
  }

  private tickActions(dt: number) {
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

  private touchesPanel(block: BlockId, bx: number, by: number, bz: number, x: number, z: number) {
    const parts = isDoor(block)
      ? doorModel(block, (dx, dz) => this.world.getBlock(bx + dx, by, bz + dz))
      : models[block];
    return parts.some(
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
          if (this.touchesPanel(block, bx, layer, bz, x, z)) return true;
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
          : isDoor(block)
            ? doorModel(block, (dx, dz) => this.world.getBlock(x + dx, y, z + dz))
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
    return this.occupants().some(
      (p) =>
        p &&
        Math.abs(x + 0.5 - p.x) < 0.8 &&
        Math.abs(z + 0.5 - p.z) < 0.8 &&
        y + 1 > p.y + EPSILON &&
        y < p.y + PLAYER_HEIGHT - EPSILON,
    );
  }

  private edit(
    x: number,
    y: number,
    z: number,
    block: BlockId,
    byGuest = false,
    author = 0,
  ): boolean {
    if (this.owner) return this.owner.edit(x, y, z, block, true, this.slot);
    const previous = this.world.getBlock(x, y, z);
    if (!this.world.setBlock(x, y, z, block)) return false;
    const chunkX = Math.floor(x / CHUNK_SIZE);
    const chunkZ = Math.floor(z / CHUNK_SIZE);
    this.dirtyChunks.add(`${chunkX},${chunkZ}`);
    this.edits.push({ x, y, z, block, previous, byGuest, author });
    // The host already included dependent blocks in this batch.
    if (this.role === 'guest') return true;
    if (block === Block.Air && isDoor(previous)) {
      const base = doorBase(previous);
      const otherY = y + (previous === base ? 1 : -1);
      if (this.world.getBlock(x, otherY, z) === (previous === base ? base + 2 : base))
        this.edit(x, otherY, z, Block.Air, byGuest, author);
    }
    if (block === Block.Air && isSolid(previous)) {
      const above = this.world.getBlock(x, y + 1, z);
      if (
        above === Block.Campfire ||
        above === Block.Door ||
        above === Block.DoorX ||
        above === Block.OpenDoor ||
        above === Block.OpenDoorX
      )
        this.edit(x, y + 1, z, Block.Air, byGuest, author);
      walls.forEach(([dx, dz], i) => {
        if (this.world.getBlock(x - dx, y, z - dz) === Block.Ladder + i)
          this.edit(x - dx, y, z - dz, Block.Air, byGuest, author);
      });
      for (const mount of mounts) {
        const tx = x + mount.x,
          ty = y + mount.y,
          tz = z + mount.z;
        if (this.world.getBlock(tx, ty, tz) === mount.block)
          this.edit(tx, ty, tz, Block.Air, byGuest, author);
      }
    }
    return true;
  }
}
