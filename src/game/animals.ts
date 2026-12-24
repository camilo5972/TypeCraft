import type { Actor } from './multiplayer.ts';
import { Block, isSolid, WORLD_SIZE, WORLD_HEIGHT, type PlayerPose } from '../domain/blocks.ts';
import type { VoxelWorld } from '../domain/terrain.ts';

export const limits = {
  population: 100,
  detailed: 20,
  near: 24,
  far: 48,
  voices: 4,
  minGroup: 2,
  maxGroup: 5,
};
const defaults = {
  health: 10,
  damage: 2,
  cooldown: 0.8,
  flee: 5,
  lavaDamage: 2,
  regenDelay: 15,
  regenPeriod: 5,
  canSwim: true,
  step: 1,
  drops: [] as string[],
  canRecover: () => true,
};
export const species = {
  pig: { ...defaults, block: Block.Pig, radius: 0.42, height: 0.87, walk: 1.1, run: 3.4 },
  sheep: { ...defaults, block: Block.Sheep, radius: 0.43, height: 1, walk: 1.25, run: 3.7 },
  chicken: {
    ...defaults,
    block: Block.Chicken,
    health: 6,
    radius: 0.31,
    height: 0.82,
    walk: 1.5,
    run: 4.1,
  },
};
export type Sound = 'call' | 'alert' | 'step' | 'graze';
export type Voice = (kind: keyof typeof species, sound: Sound, volume: number) => void;
type Point = { x: number; y: number; z: number };
type Saved = Point & {
  kind: keyof typeof species;
  herd: number;
  hp: number;
  yaw: number;
  recovery: number;
};
type State = 'idle' | 'graze' | 'walk' | 'watch' | 'flee' | 'return' | 'swim';
function wake(data: Saved) {
  return {
    ...data,
    state: 'idle' as State,
    flash: 0,
    fear: 0,
    alert: 0,
    lava: 0,
    gait: 0,
    lift: 0,
    grazing: 0,
    head: 0,
    phase: Math.random() * 6,
    think: Math.random() * 0.35,
    wait: 0,
    sound: 4 + Math.random() * 12,
    foot: 0,
    distance: Infinity,
    target: null as Point | null,
    goal: null as Point | null,
    jump: 0,
    fall: 0,
    elapsed: 0,
    knockX: 0,
    knockZ: 0,
  };
}
export type Animal = ReturnType<typeof wake>;
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.z - b.z);
const directions = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
] as const;

export class Animals {
  all: Animal[] = [];
  active: Animal[] = [];
  private nextHerd = 1;
  private refresh = 0;

  private plans = 0;
  onSound: Voice = () => {};
  onRemoteSound: (id: number, ...voice: Parameters<Voice>) => void = () => {};
  private listener: PlayerPose | undefined;
  private listeners: ReadonlyMap<number, PlayerPose> | undefined;
  onDeath: (animal: Animal, drops: readonly string[]) => void = () => {};
  onDust: (animal: Animal) => void = () => {};
  constructor(
    private world: VoxelWorld,
    saved?: string,
  ) {
    let additions: (keyof typeof species)[] = ['sheep', 'chicken', 'pig'];

    if (saved !== undefined) {
      const data: Saved[] | { animals: Saved[]; version?: number } = JSON.parse(saved);
      // Older snapshots predate chickens (arrays) or pigs (unversioned objects).
      additions = Array.isArray(data)
        ? ['pig', 'chicken']
        : data.version === undefined
          ? ['pig']
          : [];

      const records = Array.isArray(data) ? data : data.animals;
      this.all = records.map(wake);
      for (const a of this.all) this.nextHerd = Math.max(this.nextHerd, a.herd + 1);
    }
    const builds: Point[] = [];
    for (const [key, block] of world.edits) {
      const [x, y, z] = key.split(',').map(Number);
      builds.push({ x, y, z });
      if (block !== Block.Sheep) continue;
      if (saved === undefined) this.spawn(x, y, z, undefined, true);
      world.setBlock(x, y, z, Block.Air);
    }
    if (additions.length && world.base === 'hills')
      this.populate(builds, additions, saved !== undefined);
  }

  snapshot() {
    return JSON.stringify({
      version: 2,
      animals: this.all.map(({ kind, herd, x, y, z, hp, yaw, recovery }) => ({
        kind,
        herd,
        x,
        y,
        z,
        hp,
        yaw,
        recovery,
      })),
    });
  }

  spawn(
    x: number,
    y: number,
    z: number,
    herd?: number,
    legacy = false,
    kind: keyof typeof species = 'sheep',
  ) {
    if (!legacy && this.world.getBlock(x, y - 1, z) === Block.Fence) return false;
    const pos = { x: x + 0.5, y, z: z + 0.5 };
    if (!legacy && (this.all.length >= limits.population || this.occupied(pos))) return false;
    const nearby = this.all.find(
      (a) => a.kind === kind && distance(a, pos) < 9 && Math.abs(a.y - y) < 4,
    );
    this.all.push(
      wake({
        ...pos,
        kind,
        herd: herd ?? nearby?.herd ?? this.nextHerd++,
        hp: species[kind].health,
        yaw: Math.random() * Math.PI * 2,
        recovery: 0,
      }),
    );
    this.refresh = 0;
    return true;
  }

  private populate(builds: Point[], kinds: (keyof typeof species)[], migrating: boolean) {
    const attempts = migrating ? kinds.length * 5 : 24;
    // Use different sites from the original herds, leaving room for manual placement.
    const capacity = limits.population - limits.maxGroup;
    let seed = (this.world.seed ^ (migrating ? 0x712af : 0)) >>> 0;
    const random = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    for (let i = 0; i < attempts && this.all.length + limits.minGroup <= capacity; i++) {
      const x = i === 0 ? 128 : 10 + Math.floor(random() * 236);
      const z = i === 0 ? 116 : 10 + Math.floor(random() * 236);
      const size = Math.min(
        capacity - this.all.length,
        limits.minGroup + Math.floor(random() * (limits.maxGroup - limits.minGroup + 1)),
      );
      const sites: Point[] = [];
      for (let attempt = 0; attempt < 24 && sites.length < size; attempt++) {
        const bx = x + Math.floor(random() * 9) - 4,
          bz = z + Math.floor(random() * 9) - 4;
        const y = this.world.surfaceHeight(bx, bz) + 1;
        const pos = { x: bx + 0.5, y, z: bz + 0.5 };
        if (
          this.world.getBlock(bx, y - 1, bz) !== Block.Grass ||
          this.world.getBlock(bx, y, bz) !== Block.Air ||
          this.world.getBlock(bx, y + 1, bz) !== Block.Air ||
          builds.some((b) => distance(pos, b) < 12) ||
          this.all.some((a) => distance(pos, a) < 10) ||
          sites.some((p) => distance(pos, p) < 2)
        )
          continue;
        sites.push(pos);
      }
      if (sites.length < limits.minGroup) continue;
      const herd = this.nextHerd++;
      for (const p of sites)
        this.spawn(p.x - 0.5, p.y, p.z - 0.5, herd, false, kinds[i % kinds.length]);
    }
  }

  occupied(p: Point, except?: Animal) {
    return this.all.some(
      (a) =>
        a !== except &&
        Math.abs(a.y - p.y) < 1 &&
        (distance(a, p) < 0.88 || (a.target && distance(a.target, p) < 0.82)),
    );
  }

  private voice(a: Animal, sound: Sound) {
    const play = (p: PlayerPose | undefined, emit: Voice) => {
      if (!p) return;
      const gain = 1 - Math.hypot(a.x - p.x, a.y - p.y, a.z - p.z) / limits.near;
      if (gain > 0.03) emit(a.kind, sound, gain * gain);
    };
    play(this.listener, this.onSound);
    if (this.listeners)
      for (const [id, p] of this.listeners) play(p, (...args) => this.onRemoteSound(id, ...args));
  }

  hit(a: Animal, player?: PlayerPose) {
    const profile = species[a.kind];
    a.hp -= player ? profile.damage : profile.lavaDamage;
    a.flash = 0.2;
    a.recovery = profile.regenDelay;
    a.fear = profile.flee;
    a.think = 0;
    a.target = null;
    a.goal = null;
    if (player) {
      const scale = 3 / Math.max(0.1, distance(a, player));
      a.knockX = (a.x - player.x) * scale;
      a.knockZ = (a.z - player.z) * scale;
    }
    this.voice(a, 'alert');
    for (const other of this.active)
      if (other !== a && distance(a, other) < 8) {
        other.alert = 2;
        other.think = 0;
      }
    if (a.hp <= 0) {
      this.onDeath(a, profile.drops);
      this.all = this.all.filter((other) => other !== a);
      this.refresh = 0;
    }
  }

  // Knockback and steering can cut diagonally across a corner even on a cardinal route.
  private crossesFence(a: Animal, nx: number, nz: number, y: number) {
    const x = Math.floor(a.x),
      z = Math.floor(a.z);
    const tx = Math.floor(nx),
      tz = Math.floor(nz);
    if (tx === x && tz === z) return false;
    const blocked = (bx: number, bz: number) =>
      this.world.getBlock(bx, y, bz) === Block.Fence ||
      this.world.getBlock(bx, y - 1, bz) === Block.Fence;
    return blocked(tx, tz) || (tx !== x && tz !== z && (blocked(tx, z) || blocked(x, tz)));
  }

  // Find a walkable neighbour with room for the body and the jump arc.
  private neighbour(from: Point, dx: number, dz: number, swimming: boolean) {
    const x = Math.floor(from.x) + dx,
      z = Math.floor(from.z) + dz;
    if (x < 0 || z < 0 || x >= WORLD_SIZE || z >= WORLD_SIZE) return;
    const y = Math.floor(from.y);
    const at = (h: number) => this.world.getBlock(x, h, z);
    if (at(y) === Block.Fence || at(y - 1) === Block.Fence) return;
    let floor = y;
    if (isSolid(at(y))) {
      if (isSolid(this.world.getBlock(Math.floor(from.x), y + 1, Math.floor(from.z)))) return;
      floor++;
    } else if (!isSolid(at(y - 1)) && at(y) !== Block.Water) floor--;
    if (floor <= 0 || floor >= WORLD_HEIGHT - 1 || isSolid(at(floor)) || at(floor) === Block.Lava)
      return;
    const support = at(floor - 1);
    if (support === Block.Lava || support === Block.Fence) return;
    if (!isSolid(support) && !(swimming && at(floor) === Block.Water)) return;
    return { x: x + 0.5, y: floor, z: z + 0.5 };
  }

  private route(a: Animal, goal: Point, swimming: boolean) {
    // Bounded breadth-first search; keep only the first step so edits invalidate no paths.
    const queue = [{ pos: a as Point, first: null as Point | null }];
    const seen = new Set<number>([Math.floor(a.x) * WORLD_SIZE + Math.floor(a.z)]);
    let best = distance(a, goal),
      step: Point | null = null;
    for (let i = 0; i < queue.length && i < 36; i++) {
      const node = queue[i];
      for (const [dx, dz] of directions) {
        const next = this.neighbour(node.pos, dx, dz, swimming);
        if (!next) continue;
        const key = Math.floor(next.x) * WORLD_SIZE + Math.floor(next.z);
        if (seen.has(key) || (!node.first && this.occupied(next, a))) continue;
        seen.add(key);
        const first = node.first ?? next;
        const wet =
          this.world.getBlock(Math.floor(next.x), next.y, Math.floor(next.z)) === Block.Water;
        if (swimming && !wet) return first;
        const score = distance(next, goal) + (wet ? 0.4 : 0);
        if (score < best) {
          best = score;
          step = first;
        }
        if (i === 0 && !swimming && score < distance(a, goal) - 0.72) return first;
        queue.push({ pos: next, first });
      }
    }
    return step;
  }

  private decide(a: Animal, player: PlayerPose, wet: boolean) {
    let x = 0,
      z = 0,
      count = 0,
      repelX = 0,
      repelZ = 0;
    for (const b of this.all) {
      if (b === a || b.hp <= 0 || Math.abs(b.y - a.y) > 5) continue;
      const gap = distance(a, b);
      if (gap < 1.7) {
        repelX += a.x - b.x;
        repelZ += a.z - b.z;
      }
      if (b.herd !== a.herd) continue;
      x += b.x + Math.sin(b.yaw) * b.gait;
      z += b.z + Math.cos(b.yaw) * b.gait;
      count++;
    }
    const center = { x: x / (count || 1), z: z / (count || 1), y: a.y };
    const angle = Math.atan2(a.x - player.x, a.z - player.z);
    const away = (r: number) => ({
      x: a.x + Math.sin(angle) * r,
      y: a.y,
      z: a.z + Math.cos(angle) * r,
    });
    a.head = 0;
    if (wet || a.fear > 0 || a.distance < 2.5) {
      if (a.state !== 'flee' && a.state !== 'swim') a.target = null;
      a.wait = 0;
      a.state = wet ? 'swim' : 'flee';
      a.goal = away(a.fear > 0 ? 7 : 3);
    } else if (a.alert > 0 || (a.distance < 5 && !(count && distance(a, center) > 5))) {
      a.state = 'watch';
      a.head = Math.atan2(Math.sin(angle + Math.PI - a.yaw), Math.cos(angle + Math.PI - a.yaw));
      a.target = null;
      a.goal = null;
      a.wait = 0;
      return;
    } else if (count && distance(a, center) > 5) {
      a.state = 'return';
      a.goal = center;
      a.wait = 0;
    } else if (Math.hypot(repelX, repelZ) > 0.1) {
      a.state = 'walk';
      a.goal = { x: a.x + repelX * 2, y: a.y, z: a.z + repelZ * 2 };
    } else if (a.wait <= 0) {
      a.wait = 2 + Math.random() * 4;
      if (Math.random() < 0.46) {
        const grass =
          this.world.getBlock(Math.floor(a.x), Math.floor(a.y) - 1, Math.floor(a.z)) ===
          Block.Grass;
        a.state = grass ? 'graze' : 'idle';
        if (grass) this.voice(a, 'graze');
        a.goal = null;
      } else {
        const heading = Math.random() * Math.PI * 2;
        a.state = 'walk';
        a.goal = { x: a.x + 4 * Math.sin(heading), y: a.y, z: a.z + 4 * Math.cos(heading) };
      }
    }
    if (a.goal && !a.target) {
      a.target = this.route(a, a.goal, wet);
      if (!a.target) {
        a.wait = 0;
        a.goal = null;
      }
    }
  }

  private update(a: Animal, dt: number, player: PlayerPose, detailed: boolean) {
    const profile = species[a.kind];
    const x = Math.floor(a.x),
      z = Math.floor(a.z),
      y = Math.floor(a.y + 0.001);
    const block = this.world.getBlock(x, y, z);
    const wet = block === Block.Water && profile.canSwim;
    const below = this.world.getBlock(x, y - 1, z);
    a.phase += dt;
    a.grazing +=
      ((a.state === 'graze' ? 0.9 + 0.1 * Math.sin(a.phase * 5) : 0) - a.grazing) *
      Math.min(1, dt * 6);
    a.lift *= Math.exp(-9 * dt);
    a.jump *= Math.exp(-7 * dt);
    a.flash = Math.max(0, a.flash - dt);
    a.fear = Math.max(0, a.fear - dt);
    a.alert = Math.max(0, a.alert - dt);
    a.wait -= dt;
    a.think -= dt;
    a.sound -= dt;
    a.foot -= dt;
    const hot = block === Block.Lava || below === Block.Lava;
    if (hot) {
      a.lava += dt;
      if (a.lava >= 1) {
        a.lava -= 1;
        this.hit(a);
        if (a.hp <= 0) return;
      }
    } else {
      a.lava = 0;
      if (a.hp < profile.health && profile.canRecover()) {
        a.recovery -= dt;
        if (a.recovery <= 0) {
          a.hp++;
          a.recovery = profile.regenPeriod;
        }
      }
    }
    if (a.sound <= 0) {
      this.voice(a, 'call');
      a.sound = 8 + Math.random() * 15;
    }
    if (a.think <= 0 && this.plans > 0) {
      this.plans--;
      this.decide(a, player, hot || (wet && !isSolid(below)));
      a.think = (detailed ? 0.22 : 0.8) + Math.random() * 0.12;
    }
    if (Math.abs(a.knockX) + Math.abs(a.knockZ) > 0.05) {
      const nx = a.x + a.knockX * dt,
        nz = a.z + a.knockZ * dt;
      if (
        nx > 0 &&
        nz > 0 &&
        nx < WORLD_SIZE &&
        nz < WORLD_SIZE &&
        !this.crossesFence(a, nx, nz, y) &&
        !isSolid(this.world.getBlock(Math.floor(nx), y, Math.floor(nz)))
      ) {
        a.x = nx;
        a.z = nz;
      }
      a.knockX *= Math.exp(-6 * dt);
      a.knockZ *= Math.exp(-6 * dt);
    }
    if (wet && this.world.getBlock(x, y + 1, z) === Block.Water) {
      a.y += dt * 2;
      a.target = null;
      a.fall = 0;
      return;
    }
    if (!isSolid(below) && !wet && a.y > 1) {
      a.fall += dt * 18;
      a.y = Math.max(1, y - 1, a.y - a.fall * dt);
      if (isSolid(this.world.getBlock(x, Math.floor(a.y), z))) a.y = y;
      return;
    }
    a.fall = 0;
    if (!isSolid(block)) a.y = y;
    if (wet) a.lift = 0.12 + 0.05 * Math.sin(a.phase * 4);
    const target = a.target;
    a.gait = 0;
    if (!target) return;
    const gap = distance(a, target);
    const speed = (a.fear > 0 ? profile.run : profile.walk) * (wet ? 0.6 : 1);
    const t = Math.min(1, (speed * dt) / Math.max(0.001, gap));
    const nx = a.x + (target.x - a.x) * t,
      nz = a.z + (target.z - a.z) * t;
    const dest = this.world.getBlock(Math.floor(target.x), target.y, Math.floor(target.z));
    if (
      this.crossesFence(a, nx, nz, y) ||
      this.world.getBlock(Math.floor(target.x), target.y - 1, Math.floor(target.z)) ===
        Block.Fence ||
      isSolid(dest) ||
      dest === Block.Lava ||
      target.y > y + profile.step
    ) {
      a.target = null;
      a.think = 0;
      return;
    }
    a.yaw = Math.atan2(target.x - a.x, target.z - a.z);
    a.gait = speed;
    if (target.y > y) {
      a.jump = Math.min(1, 2 * (1 - gap));
      a.lift = a.jump;
    }
    a.x = nx;
    a.z = nz;
    if (Math.floor(nx) === Math.floor(target.x) && Math.floor(nz) === Math.floor(target.z)) {
      if (target.y !== y) a.lift += y - target.y;
      a.y = target.y;
    }
    if (t === 1) {
      a.target = null;
      a.think = 0;
      a.jump = 0;
      a.lift = 0;
    }
    if (a.foot <= 0) {
      this.voice(a, 'step');
      if (speed > 2 && detailed) this.onDust(a);
      a.foot = 0.55 / speed;
    }
  }

  // Session IDs stay stable as animals enter and leave each guest's view.
  private actorIds = new WeakMap<Animal, number>();
  private nextActorId = 1;
  private previews = new Map<number, { view: Animal; target: Animal }>();
  private sinceSync = 0;

  nearby(player: PlayerPose): Actor[] {
    return this.all
      .filter((a) => distance(a, player) < 40)
      .map((a) => {
        let id = this.actorIds.get(a);
        if (id === undefined) {
          id = this.nextActorId++;
          this.actorIds.set(a, id);
        }
        const { kind, x, y, z, yaw, hp, phase, gait, head, jump, fall, grazing, flash, lift } = a;
        return { id, kind, x, y, z, yaw, hp, phase, gait, head, jump, fall, grazing, flash, lift };
      });
  }

  sync(actors: Actor[], player: PlayerPose) {
    const next = new Map<number, { view: Animal; target: Animal }>();
    this.sinceSync = 0;
    // Reuse the two copies per animal, even when the host changes their order.
    this.all.length = this.active.length = actors.length;
    for (let i = 0; i < actors.length; i++) {
      const a = actors[i];
      const key = a.id ?? -(i + 1);
      let pair = this.previews.get(key);
      if (!pair || pair.view.kind !== a.kind) {
        const target = {
          ...wake({ ...a, herd: 0, recovery: 0 }),
          ...a,
          distance: distance(a, player),
        };
        pair = { target, view: { ...target } };
      } else {
        const { target, view } = pair;
        Object.assign(target, a);
        target.distance = distance(a, player);
        if (distance(view, a) >= 3 || Math.abs(view.y - a.y) >= 3) Object.assign(view, target);
        view.hp = a.hp;
        view.flash = a.flash;
      }
      next.set(key, pair);
      this.all[i] = pair.target;
      this.active[i] = pair.view;
    }
    this.previews = next;
  }

  animateGuest(dt: number, player: PlayerPose) {
    this.sinceSync += dt;
    const blend = 1 - Math.exp(-dt * 12);
    for (let i = 0; i < this.active.length; i++) {
      const view = this.active[i],
        target = this.all[i];
      view.x += (target.x - view.x) * blend;
      view.y += (target.y - view.y) * blend;
      view.z += (target.z - view.z) * blend;
      view.head += (target.head - view.head) * blend;
      view.jump += (target.jump - view.jump) * blend;
      view.fall += (target.fall - view.fall) * blend;
      view.grazing += (target.grazing - view.grazing) * blend;
      view.lift += (target.lift - view.lift) * blend;
      const turn = target.yaw - view.yaw;
      view.yaw +=
        (Math.abs(turn) <= Math.PI ? turn : Math.atan2(Math.sin(turn), Math.cos(turn))) * blend;
      view.distance = distance(view, player);
      view.flash = Math.max(0, view.flash - dt);
      // Free-run the animation clock, correcting drift without rewinding on late packets.
      const drift = target.phase + this.sinceSync - view.phase;
      view.phase += dt * (1 + Math.max(-0.2, Math.min(0.2, drift)));
      view.gait += ((this.sinceSync < 0.45 ? target.gait : 0) - view.gait) * blend;
    }
  }

  tick(dt: number, player: PlayerPose, others?: ReadonlyMap<number, PlayerPose>) {
    this.listener = player;
    this.listeners = others;
    this.refresh -= dt;
    if (this.refresh <= 0) {
      this.active = this.all.filter((a) => {
        a.distance = Math.hypot(a.x - player.x, a.z - player.z, a.y - player.y);
        if (others)
          for (const other of others.values())
            a.distance = Math.min(
              a.distance,
              Math.hypot(a.x - other.x, a.z - other.z, a.y - other.y),
            );
        return a.distance <= limits.far;
      });
      this.active.sort((a, b) => a.distance - b.distance);
      this.refresh = 0.35;
    }
    this.plans = 2;

    for (let i = 0; i < this.active.length; i++) {
      const a = this.active[i];
      if (a.hp <= 0) continue;
      const detailed = i < limits.detailed && a.distance <= limits.near;
      a.elapsed += dt;
      if (!detailed && a.elapsed < 0.2) continue;
      let closest = player;
      if (others)
        for (const other of others.values())
          if (distance(a, other) < distance(a, closest)) closest = other;
      this.update(a, a.elapsed, closest, detailed);
      a.elapsed = 0;
    }
  }
}
