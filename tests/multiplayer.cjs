const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
require.extensions['.ts'] = (mod, file) => {
  // oxlint-disable-next-line no-underscore-dangle -- Node's CommonJS compilation hook.
  mod._compile(
    ts.transpileModule(fs.readFileSync(file, 'utf8'), {
      compilerOptions: {
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.CommonJS,
        ignoreDeprecations: '6.0',
      },
    }).outputText,
    file,
  );
};
const { GameSimulation } = require('../src/game/simulation.ts');
const { VoxelWorld } = require('../src/domain/terrain.ts');
const { readPacket, shareWorld, receiveWorld } = require('../src/game/multiplayer.ts');
const { Block } = require('../src/domain/blocks.ts');

const pose = { x: 128.5, y: 25, z: 128.5, yaw: 0, pitch: -0.84, selectedBlock: 1 };
const world = {
  ...pose,
  id: 'host-local',
  name: 'Cañón 🏔',
  seed: 987,
  hasStarted: true,
  base: 'dungeons',
  layoutVersion: 2,
  favorites: [1, 2],
};
const source = new VoxelWorld(world.id, world.seed, [], world.base, world.layoutVersion);
source.setBlock(129, 26, 130, Block.Campfire);
const encoded = shareWorld({ world, chunks: [source.exportChunk(8, 8)] });
assert(!encoded.includes(world.id));
assert(!encoded.includes('favorites'));
assert.match(encoded, /^[\x20-\x7e]+$/);
const shared = receiveWorld(encoded);
assert.equal(shared.world.name, world.name);
assert.throws(() => receiveWorld(encoded.replace('dungeons', 'invalid')));
const target = new VoxelWorld(
  shared.world.id,
  shared.world.seed,
  shared.chunks,
  shared.world.base,
  shared.world.layoutVersion,
);
assert.equal(target.getBlock(129, 26, 130), Block.Campfire);
const host = new GameSimulation(source, pose);
const guest = new GameSimulation(target, shared.world);
const inputs = [];
host.connect('host', (p) =>
  guest.receive(readPacket(JSON.stringify({ ...p, target: undefined }), 'guest')),
);
guest.connect('guest', (p) => inputs.push(readPacket(JSON.stringify(p), 'host')));
function update(frames = 1) {
  let changes;
  for (let i = 0; i < frames; i++) {
    guest.tick(0.04);
    for (const p of inputs.splice(0)) host.receive(p);
    changes = host.tick(0.04);
    assert.deepEqual(source.edits, target.edits);
  }
  return changes;
}
update(5);
assert.notEqual(host.pose.x, guest.pose.x);
assert.equal(host.players.get(1).x, guest.pose.x);
assert.equal(guest.players.get(0).x, host.pose.x);
guest.command('place');
assert.equal(target.edits.size, 1);
const placed = update();
assert.equal(placed.edits[0].block, Block.Grass);
assert.equal(placed.chunks.length, 1);
assert.equal(placed.edits[0].byGuest, true);
update(5);
guest.command('startBreaking');
guest.command('stopBreaking');
assert.equal(update().edits[0].block, Block.Air);
update(5);
// Transport can deliver several commands together after a stalled frame.
guest.command('place');
guest.command('startBreaking');
guest.command('stopBreaking');
assert.deepEqual(
  update().edits.map((e) => e.block),
  [Block.Grass, Block.Air],
);
update(5);
host.selectBlock(Block.Door);
host.command('place');
assert.equal(update().edits.length, 2);
host.command('door');
assert.equal(update().edits[0].block, Block.OpenDoorTop);
guest.selectBlock(Block.Pig);
guest.command('place');
update(8);
assert.equal(host.animals.all[0].kind, 'pig');
assert.equal(guest.animals.all[0].kind, 'pig');
// Guest rendering advances between host packets without moving gameplay targets.
const pig = host.animals.nearby(guest.pose)[0];
assert(pig.id > 0);
const view = guest.animals.active[0];
const startPhase = view.phase;
guest.receive({
  pose,
  animals: [
    { ...pig, id: pig.id + 1 },
    { ...pig, x: pig.x + 0.5, gait: 1 },
  ],
});
assert.equal(guest.animals.active[1], view);
const startX = view.x;
guest.tick(1 / 60);
assert(view.phase > startPhase);
assert(view.x > startX && view.x < pig.x + 0.5);
assert.equal(guest.animals.all[1].x, pig.x + 0.5);
const clockBeforeSlowFrame = view.phase;
guest.tick(0.085);
assert(view.phase - clockBeforeSlowFrame >= 0.08);
const midX = view.x;
guest.tick(1 / 60);
assert(view.x > midX);
guest.receive({ pose, animals: [pig] });
assert.equal(guest.animals.active[0], view);
assert.equal(guest.animals.active.length, 1);
assert.throws(() => readPacket(JSON.stringify({ pose, animals: [pig, pig] }), 'guest'));
let sound;
guest.animals.onSound = (...args) => {
  sound = args;
};
host.animals.onRemoteSound(1, 'pig', 'call', 0.75);
assert.deepEqual(sound, ['pig', 'call', 0.75]);
assert.throws(() => readPacket(JSON.stringify({ pose, voice: ['pig', 'call', 3] }), 'guest'));
guest.setMovement(1, 0);
const initialX = guest.pose.x;
update(8);
guest.setMovement(0, 0);
assert(guest.pose.x > initialX);
update(4);
assert.equal(host.players.get(1).x, guest.pose.x);

host.command('startBreaking');
host.command('stopBreaking');
const broken = update().edits;
assert(broken.every((e) => !e.byGuest));
assert.deepEqual(target.edits, source.edits);

assert.throws(() => readPacket(JSON.stringify({ pose, edits: placed.edits }), 'host'));
assert.throws(() => readPacket(JSON.stringify({ pose, action: 'edit' }), 'host'));
assert.throws(() =>
  readPacket(JSON.stringify({ pose: { ...pose, selectedBlock: Block.OpenDoor } }), 'host'),
);
assert.throws(() => readPacket(JSON.stringify({ pose: { ...pose, x: -5 } }), 'guest'));
host.disconnect();
assert.equal(host.players.get(1), undefined);
console.log('Shared world, movement, authority, blocks, doors, animals and disconnect passed.');

// One authoritative simulation with three independently routed controllers.
const room = new GameSimulation(source, pose);
const clients = [1, 2, 3].map((id) => {
  const sim = new GameSimulation(new VoxelWorld('guest' + id, world.seed, [], world.base, 2), pose);
  sim.connect(
    'guest',
    (packet) => room.receive({ ...readPacket(JSON.stringify(packet), 'host'), source: id }),
    id,
  );
  return sim;
});
room.connect('host', ({ target: recipient, ...packet }) => {
  clients.forEach((client, i) => {
    if (recipient === undefined || recipient === i + 1)
      client.receive(readPacket(JSON.stringify(packet), 'guest'));
  });
});
for (const client of clients) client.tick(0.04);
room.tick(0.04);
assert.equal(room.players.size, 3);
clients.forEach((client, i) => {
  assert.equal(client.players.size, 3);
  assert(!client.players.has(i + 1));
  assert(client.players.has(0));
});
assert.throws(() => readPacket(JSON.stringify({ pose, source: 1 }), 'host'));
assert.throws(() => readPacket(JSON.stringify({ pose, players: [] }), 'host'));
room.receive({ pose, departed: 2 });
room.tick(0.1);
assert.equal(room.players.size, 2);
assert(!clients[0].players.has(2));
assert(clients[2].players.has(1));
console.log('Four-player visibility, identity and departure passed');

// Exercise actual draw offsets with a recording GPU queue and offscreen animals.
{
  const { createFlock } = require('../src/renderer/flock.ts');
  const draws = [];
  let written = 0;
  const pipeline = {
    with() {
      return this;
    },
    draw(...args) {
      draws.push(args);
    },
  };
  const root = {
    createBuffer() {
      return {
        $usage() {
          return this;
        },
        destroy() {},
      };
    },
    device: {
      queue: {
        writeBuffer(_buffer, _offset, _data, _start, count) {
          written = count / 12;
        },
      },
    },
    createRenderPipeline() {
      return pipeline;
    },
  };
  const flock = createFlock(root, 'rgba8unorm', {}, {});
  const camera = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  const players = new Map([
    [0, pose],
    [1, pose],
    [2, pose],
  ]);
  const skins = ['miner', 'scout', 'guardian'];
  function render(animals) {
    draws.length = 0;
    flock.draw({}, animals, camera, 1, players, skins, 1 / 60);
    assert.equal(
      draws.reduce((sum, d) => sum + d[1], 0),
      written,
    );
    return draws.slice(-3);
  }
  const reference = render([]);
  assert.equal(reference.length, 3);
  const hidden = ['sheep', 'chicken', 'pig'].map((kind) => ({
    ...pig,
    kind,
    x: 12,
    y: 0,
    z: 0,
    hp: 1,
    distance: 12,
    lift: 0,
  }));
  assert.deepEqual(render(hidden), reference);
  const visible = { ...hidden[0], x: 0 };
  assert.deepEqual(
    render([visible, ...hidden]),
    reference.map(([vertices, count, start, index]) => [vertices, count, start, index + 1]),
  );
  assert.deepEqual(render(hidden), reference);
  flock.destroy();
  console.log('Player skins retain correct GPU offsets when animals leave the camera');
}
