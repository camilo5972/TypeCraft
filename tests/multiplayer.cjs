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
host.connect('host', (p) => guest.receive(readPacket(JSON.stringify(p), 'guest')));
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
assert.equal(host.other.x, guest.pose.x);
assert.equal(guest.other.x, host.pose.x);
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
let sound;
guest.animals.onSound = (...args) => {
  sound = args;
};
host.animals.onRemoteSound('pig', 'call', 0.75);
assert.deepEqual(sound, ['pig', 'call', 0.75]);
assert.throws(() => readPacket(JSON.stringify({ pose, voice: ['pig', 'call', 3] }), 'guest'));
guest.setMovement(1, 0);
const initialX = guest.pose.x;
update(8);
guest.setMovement(0, 0);
assert(guest.pose.x > initialX);
update(4);
assert.equal(host.other.x, guest.pose.x);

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
assert.equal(host.other, undefined);
console.log('Shared world, movement, authority, blocks, doors, animals and disconnect passed.');
