const { EventEmitter } = require('node:events');
const { getRandomValues } = require('node:crypto');
const assert = require('node:assert/strict');
for (const name of ['net', 'os']) {
  require.cache[require.resolve('bare-' + name)] = { exports: require('node:' + name) };
}
const start = require('../peer.js');

// Use real encrypted sockets with a local adapter for the native IPC bridge.
const fs = require('node:fs');
const ts = require('typescript');
const worker = {
  async start() {
    const ipc = new EventEmitter(),
      bridge = new EventEmitter();
    const stop = start({ ipc: bridge });

    bridge.write = (data) => queueMicrotask(() => ipc.emit('data', data));
    ipc.write = (data) => {
      bridge.emit('data', data.subarray(0, 4));
      bridge.emit('data', data.subarray(4));
    };
    ipc.destroy = stop;
    return { ipc };
  },
};
function load(file) {
  const code = ts.transpileModule(fs.readFileSync(require.resolve(file), 'utf8'), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
  }).outputText;
  const result = {};
  const imports = {
    'expo-bare-kit/workers/peer': worker,
    'expo-crypto': { getRandomValues },
    './game/multiplayer.ts': protocol,
  };
  new Function('require', 'exports', code)(
    (name) => imports[name] ?? require('node:module').createRequire(require.resolve(file))(name),
    result,
  );
  return result;
}
let protocol;
protocol = load('../src/game/multiplayer.ts');
if (process.argv.includes('--eight')) protocol.MAX_PLAYERS = 8;
const { Match, hostCommand } = load('../src/Match.ts');
const { joinCommand } = load('../src/invite.ts');
const count = protocol.MAX_PLAYERS;
const pose = { x: 12, y: 22, z: 25, pitch: 0, yaw: 0, selectedBlock: 1 };
const game = { world: { ...pose, seed: 123, name: 'Room', hasStarted: true }, chunks: [] };
const online = process.argv.includes('--online');
const deadline = setTimeout(() => {
  throw Error('Room timeout');
}, 65000);
let guests = [],
  playing = 0,
  joined = 0,
  received = 0,
  started = false;
const fail = (reason) => {
  throw Error(reason);
};
assert.equal(protocol.cleanNickname('  Andrés  M '), 'Andrés M');
assert.equal(protocol.cleanNickname('bad\nname'), '');
assert.equal(protocol.cleanNickname('12345678901234567'), '');
const host = new Match(game, {
  nickname: 'Andrés',
  skin: 'guardian',
  invite(code) {
    currentInvite = code;
    for (let i = 1; i < count; i++) {
      const guest = new Match(undefined, {
        skin: i === 1 ? 'scout' : 'miner',
        nickname: i === 1 ? 'Andrés' : 'Guest ' + i,
        lobby(ids, self) {
          assert(ids.includes(self));
          assert(ids.length <= count);
        },
        syncing() {
          assert(started);
        },
        play(snapshot) {
          assert.equal(snapshot.world.seed, 123);
          assert.equal(guest.getCount(), count);
          assert.deepEqual(guest.names, host.names);
          assert.deepEqual(guest.skins, host.skins);
          assert.equal(guest.skins[0], 'guardian');
          assert.equal(guest.skins[guest.playerId], i === 1 ? 'scout' : 'miner');
          assert.equal(guest.names[0], 'Andrés #1');
          assert.equal(new Set(guest.names).size, count);
          playing++;
          guest.listen((packet) => {
            assert.equal(packet.pose.x, 12);
            assert.deepEqual(guest.getPlayers(), host.getPlayers());
            if (packet.connected === count - 1) {
              assert(!guest.getPlayers().includes(guests[0].playerId));
              if (++remaining === count - 2) finish();
              return;
            }
            if (++received === count - 1) guests[0].close();
          });
          guest.send({ pose });
        },
        error: fail,
      });
      guests.push(guest);
      void guest.start(joinCommand(code));
    }
  },
  lobby(ids) {
    if (ids.length !== count) return;
    assert.equal(playing, 0);
    const extra = new Match(undefined, {
      lobby() {
        throw Error('Over capacity');
      },
      error(reason) {
        assert.match(reason, /full/);
        started = true;
        host.beginGame();
      },
    });
    void extra.start(joinCommand(currentInvite));
  },
  syncing() {
    assert(started);
  },
  play() {
    const ids = new Set();
    host.listen((packet) => {
      if (packet.departed) {
        assert.equal(host.getCount(), count - 1);
        assert.equal(received, count - 1);
        assert.equal(playing, count - 1);
        host.send({ pose });
        return;
      }
      ids.add(packet.source);
      if (++joined === count - 1) {
        assert.equal(ids.size, count - 1);
        host.send({ pose });
      }
    });
  },
  error: fail,
});
let currentInvite;
void host.start(hostCommand(online));

let remaining = 0;
function finish() {
  clearTimeout(deadline);
  for (const guest of guests) guest.close();
  host.close();
  console.log(count + ' players passed: lobby, capacity, start, sync, routing and departure');
}
