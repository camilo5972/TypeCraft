import worker from 'expo-bare-kit/workers/peer';
import b4a from 'b4a';
import { getRandomValues } from 'expo-crypto';
import {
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
  return 'host ' + (online ? 'online' : 'lan') + ' ' + seed;
}
export class Match {
  private ipc: Channel | undefined;
  private pending = '';
  private snapshot = '';
  private offset = 0;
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
      play: (game: SharedWorld, match: Match) => void;
      error: (reason: string) => void;
    },
  ) {
    this.role = shared ? 'host' : 'guest';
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
    if (line === 'connected') {
      this.events.syncing();
      this.deadline = setTimeout(() => this.fail('World transfer timed out.'), 90000);
      if (this.shared) {
        this.snapshot = shareWorld(this.shared);
        if (this.snapshot.length > maxSnapshot)
          return this.fail('This world is too large to share.');
        this.sendPart();
      }
      return;
    }
    if (!line.startsWith('data ')) throw Error();
    const body = line.slice(5);
    if (this.started) {
      const packet = readPacket(body, this.role);
      if (this.receive) this.receive(packet);
      else if (this.queued.length < 512) this.queued.push(packet);
      else this.fail('World took too long to load.');
      return;
    }
    if (this.role === 'guest') {
      if (body.startsWith('part ')) {
        this.snapshot += body.slice(5);
        if (this.snapshot.length > maxSnapshot) throw Error();
        this.write('data next');
        return;
      }
      if (body !== 'end') throw Error();
      this.shared = receiveWorld(this.snapshot);
      this.write('data loaded');
    } else {
      if (body === 'next' && this.offset <= this.snapshot.length) return this.sendPart();
      if (body !== 'loaded' || this.offset <= this.snapshot.length) throw Error();
    }
    if (!this.shared) throw Error();
    this.started = true;
    clearTimeout(this.deadline);
    this.snapshot = '';
    this.events.play(this.shared, this);
  }
  // Bound outstanding bytes even when a large save is sent over mobile data.
  private sendPart() {
    const part = this.snapshot.slice(this.offset, this.offset + sliceSize);
    this.offset += part.length || 1;
    this.write(part ? 'data part ' + part : 'data end');
  }
  send(packet: Packet) {
    if (this.started && !this.closed) this.write('data ' + JSON.stringify(packet));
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
