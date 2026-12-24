import worker from 'expo-bare-kit/workers/peer';
import b4a from 'b4a';
import { getRandomValues } from 'expo-crypto';
import {
  MAX_PLAYERS,
  skinId,
  type Skin,
  cleanNickname,
  readPacket,
  shareWorld,
  receiveWorld,
  type SharedWorld,
  type Role,
  type Packet,
} from './game/multiplayer.ts';

type Channel = Awaited<ReturnType<typeof worker.start>>['ipc'];
const maxSnapshot = 8 * 1024 * 1024;
const sliceSize = 24000;

export function hostCommand(online: boolean) {
  const seed = b4a.toString(getRandomValues(new Uint8Array(32)), 'hex');
  return 'host ' + (online ? 'online' : 'lan') + ' ' + seed + ' ' + MAX_PLAYERS;
}
export class Match {
  private ipc: Channel | undefined;
  private pending = '';
  private snapshot = '';
  private offsets = new Map<number, number>();
  private syncing = false;
  playerId = 0;
  private connected = [0];
  getPlayers = () => this.connected;
  private observers = new Set<() => void>();
  getCount = () => this.connected.length;
  observeCount = (notify: () => void) => {
    this.observers.add(notify);
    return () => {
      this.observers.delete(notify);
    };
  };
  private updateRoster(ids: number[]) {
    if (ids.length === this.connected.length && ids.every((id, i) => this.connected[i] === id))
      return;
    this.connected = ids;
    for (const notify of this.observers) notify();
  }
  private requested = new Map<number, string>();
  names: string[] = [];
  skins: Skin[] = [];
  private roster() {
    const ids = [0, ...this.offsets.keys()];
    const base = ids.map((id) => this.requested.get(id) || 'Player ' + (id + 1));
    this.names = [];
    ids.forEach((id, index) => {
      const name = base[index];
      this.names[id] = base.some((n, i) => i !== index && n.toLowerCase() === name.toLowerCase())
        ? name + ' #' + (id + 1)
        : name;
    });
    if (!this.syncing) this.events.lobby(ids, 0, this.names);
    const labels = ids.map((id) => encodeURIComponent(this.names[id]));
    for (const id of this.offsets.keys())
      this.to(
        id,
        'room ' + JSON.stringify([id, ids, labels, ids.map((slot) => skinId(this.skins[slot]))]),
      );
  }
  private to(id: number, body: string) {
    this.write('to ' + id + ' ' + body);
  }
  beginGame() {
    if (!this.shared || this.syncing || !this.offsets.size || this.closed) return;
    this.snapshot = shareWorld(this.shared);
    if (this.snapshot.length > maxSnapshot) return this.fail('This world is too large to share.');
    this.write('lock');
    this.startSync();
    for (const id of this.offsets.keys()) this.sendPart(id);
  }
  private startSync() {
    this.syncing = true;
    this.events.syncing();
    this.deadline = setTimeout(() => this.fail('World transfer timed out.'), 90000);
  }
  private launch() {
    if (!this.shared || this.started) return;
    if (this.role === 'host') {
      if (!this.offsets.size) return this.fail('All guests left.');
      for (const offset of this.offsets.values()) if (offset !== -1) return;
      for (const id of this.offsets.keys()) this.to(id, 'play');
    }
    this.started = true;
    clearTimeout(this.deadline);
    this.snapshot = '';
    this.events.play(this.shared, this);
  }
  private deliver(packet: Packet) {
    if (this.receive) this.receive(packet);
    else if (this.queued.length < 512) this.queued.push(packet);
    else this.fail('World took too long to load.');
  }
  private started = false;
  private closed = false;
  private queued: Packet[] = [];
  private receive: ((packet: Packet) => void) | undefined;
  private deadline: ReturnType<typeof setTimeout> | undefined;
  readonly role: Role;
  constructor(
    private shared: SharedWorld | undefined,
    private events: {
      invite: (code: string) => void;
      syncing: () => void;
      nickname?: string;
      skin?: Skin;
      lobby: (ids: number[], self: number, names: string[]) => void;
      play: (game: SharedWorld, match: Match) => void;
      error: (reason: string) => void;
    },
  ) {
    this.role = shared ? 'host' : 'guest';
    this.skins[0] = skinId(events.skin);
    this.requested.set(0, cleanNickname(events.nickname));
  }
  async start(command: string) {
    try {
      const { ipc } = await worker.start({ timeout: 15000 });
      ipc.on('error', () => this.fail('Network worker stopped.'));
      if (this.closed) {
        ipc.destroy();
        return;
      }
      this.ipc = ipc;
      ipc.on('close', () => this.fail('Connection closed.'));
      ipc.on('data', (chunk) => {
        if (this.closed) return;
        this.pending += b4a.toString(chunk as Uint8Array);
        const lines = this.pending.split('\n');
        this.pending = lines.pop() ?? '';
        try {
          for (const line of lines) if (!this.closed) this.handle(line);
        } catch {
          this.fail('Incompatible or incomplete world data.');
        }
      });
      this.write(command);
    } catch {
      this.fail('Could not start multiplayer.');
    }
  }
  private write(line: string) {
    if (!this.closed) this.ipc?.write(b4a.from(line + '\n'));
  }
  private handle(line: string) {
    if (line.startsWith('error ')) return this.fail(line.slice(6));
    if (line.startsWith('invite ')) return this.events.invite(line.slice(7));
    const first = line.indexOf(' ');
    const end = line.indexOf(' ', first + 1);
    const id = Number(line.slice(first + 1, end < 0 ? undefined : end));
    if (line.startsWith('connected ')) {
      if (this.role === 'host') {
        if (this.syncing) return this.write('drop ' + id);
        this.offsets.set(id, 0);
        this.updateRoster([0, ...this.offsets.keys()]);
        this.roster();
      }
      return;
    }
    if (line.startsWith('left ')) {
      if (!this.offsets.delete(id)) return;
      this.updateRoster([0, ...this.offsets.keys()]);
      this.requested.delete(id);
      delete this.skins[id];
      if (this.started && this.shared) this.deliver({ pose: this.shared.world, departed: id });
      else if (this.syncing) this.launch();
      else this.roster();
      return;
    }
    if (!line.startsWith('from ')) throw Error();
    const body = line.slice(end + 1);
    if (this.role === 'host') {
      if (!this.offsets.has(id)) return;
      try {
        if (this.started) {
          const packet = readPacket(body, 'host');
          this.deliver({ ...packet, source: id });
          return;
        }
        if (body.startsWith('name ') && !this.requested.has(id) && body.length <= 200) {
          const [name, skin] = body.slice(5).split(' ');
          this.requested.set(id, cleanNickname(decodeURIComponent(name)));
          this.skins[id] = skinId(skin);
          return this.roster();
        }
        const offset = this.offsets.get(id);
        if (offset === undefined) return;
        if (this.syncing && offset >= 0) {
          if (body === 'next' && offset <= this.snapshot.length) return this.sendPart(id);
          if (body === 'loaded' && offset > this.snapshot.length) {
            this.offsets.set(id, -1);
            return this.launch();
          }
        }
        this.write('drop ' + id);
      } catch {
        this.write('drop ' + id);
      }
      return;
    }
    if (this.started) {
      const packet = readPacket(body, 'guest');
      if (packet.roster) {
        if (!packet.roster.includes(this.playerId)) throw Error();
        this.updateRoster(packet.roster);
      } else if (packet.players && packet.connected === packet.players.length + 1)
        this.updateRoster([0, ...packet.players.map((player) => player.id)]);
      return this.deliver(packet);
    }
    if (body.startsWith('room ')) {
      const [self, ids, labels, skins] = JSON.parse(body.slice(5));
      if (
        !Array.isArray(ids) ||
        ids.length > MAX_PLAYERS ||
        !ids.includes(self) ||
        !ids.includes(0) ||
        !self ||
        new Set(ids).size !== ids.length ||
        !ids.every((i) => Number.isInteger(i) && i >= 0 && i < MAX_PLAYERS)
      )
        throw Error();
      if (this.playerId && this.playerId !== self) throw Error();
      if (!this.playerId && labels) {
        const name = encodeURIComponent(this.requested.get(0) ?? '');
        if (Array.isArray(skins)) this.to(0, 'name ' + name + ' ' + this.skins[0]);
        else if (name) this.to(0, 'name ' + name);
      }
      this.skins = [];
      this.updateRoster(ids);
      this.playerId = self;
      this.names = [];
      ids.forEach((slot: number, i: number) => {
        this.skins[slot] = skinId(skins?.[i]);
        const value = decodeURIComponent(labels?.[i] ?? '');
        const name = cleanNickname(value.replace(/ #\d+$/, ''));
        this.names[slot] =
          name && value === name + ' #' + (slot + 1) ? value : name || 'Player ' + (slot + 1);
      });
      if (!this.syncing) this.events.lobby(ids, self, this.names);
      return;
    }
    if (!this.playerId) throw Error();
    if (body.startsWith('part ') && !this.shared) {
      if (!this.syncing) this.startSync();
      this.snapshot += body.slice(5);
      if (this.snapshot.length > maxSnapshot) throw Error();
      this.to(0, 'next');
    } else if (body === 'end' && this.syncing && !this.shared) {
      this.shared = receiveWorld(this.snapshot);
      this.to(0, 'loaded');
    } else if (body === 'play' && this.shared) this.launch();
    else throw Error();
  }
  private sendPart(id: number) {
    const offset = this.offsets.get(id);
    if (offset === undefined) return;
    const part = this.snapshot.slice(offset, offset + sliceSize);
    this.offsets.set(id, offset + (part.length || 1));
    this.to(id, part ? 'part ' + part : 'end');
  }
  send(packet: Packet) {
    if (!this.started || this.closed) return;
    const { target, ...payload } = packet;
    if (this.role === 'host' && target === undefined) {
      payload.connected = this.connected.length;
      payload.roster = this.connected;
    }
    const body = JSON.stringify(payload);
    // A newer pose or animal sample can replace a stale one. Never skip edits or input actions.
    const sendTo = (id: number) => {
      if (packet.edits || packet.action) this.to(id, body);
      else this.write('sample ' + id + ' ' + body);
    };
    if (this.role === 'guest') sendTo(0);
    else if (target !== undefined) sendTo(target);
    else for (const id of this.offsets.keys()) sendTo(id);
  }
  listen(receive: (packet: Packet) => void) {
    this.receive = receive;
    for (const p of this.queued) receive(p);
    this.queued = [];
    return () => {
      this.receive = undefined;
    };
  }
  private fail(reason: string) {
    if (this.closed) return;
    this.close();
    this.events.error(reason);
  }
  close() {
    this.closed = true;
    clearTimeout(this.deadline);
    this.ipc?.destroy();
    this.ipc = undefined;
    this.receive = undefined;
    this.queued = [];
  }
}
