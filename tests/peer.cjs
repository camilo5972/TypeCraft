const { EventEmitter } = require('node:events');
const { randomBytes } = require('node:crypto');
const assert = require('node:assert/strict');
for (const name of ['net', 'os']) {
  require.cache[require.resolve('bare-' + name)] = { exports: require('node:' + name) };
}
const start = require('../peer.js');
const seed = randomBytes(32).toString('hex');
const deadline = setTimeout(() => {
  throw Error('Timeout');
}, 60000);
function channel(onMessage) {
  const ipc = new EventEmitter();
  ipc.write = (data) => {
    const message = data.toString().trim();
    if (message.startsWith('error')) throw Error(message);
    onMessage(message);
  };
  const stop = start({ ipc });
  return {
    send(message) {
      const bytes = Buffer.from(message + '\n');
      ipc.emit('data', bytes.subarray(0, 4));
      ipc.emit('data', bytes.subarray(4));
    },
    stop,
  };
}
const host = channel((line) => {
  if (line.startsWith('invite ')) {
    const [, route, inviteSeed, key] = line.split('-');
    assert.equal(inviteSeed, seed);
    console.log('Listening');
    guest.send(['join', route, inviteSeed, key].join(' '));
  } else if (line === 'connected') host.send('data ' + 'x'.repeat(24576));
  else {
    assert.equal(line, 'data ok');
    clearTimeout(deadline);
    host.stop();
    guest.stop();
    console.log('Direct round trip passed');
  }
});
const guest = channel((line) => {
  if (line === 'connected') return;
  assert.equal(line, 'data ' + 'x'.repeat(24576));
  guest.send('data ok');
});
host.send('host ' + (process.argv.includes('--online') ? 'online' : 'lan') + ' ' + seed);
