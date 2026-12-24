const DHT = require('hyperdht');
const SecretStream = require('@hyperswarm/secret-stream');
const net = require('bare-net');
const os = require('bare-os');
const b4a = require('b4a');

const port = 42816;
const local = /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/;
const unavailable = 'Could not connect directly. Check the invite or try another network.';

// All messages are ASCII. Both IPC and sockets can split or combine writes.
function readLines(stream, receive) {
  let buffer = '';
  stream.on('data', (chunk) => {
    buffer += b4a.toString(chunk);
    let end;
    while ((end = buffer.indexOf('\n')) >= 0) {
      if (end > 65536) return stream.destroy();
      const line = buffer.slice(0, end);
      buffer = buffer.slice(end + 1);
      receive(line);
    }
    if (buffer.length > 65536) stream.destroy();
  });
}
function send(stream, line) {
  if (!stream.destroyed) stream.write(b4a.from(line + '\n'));
}

module.exports = function start({ ipc }) {
  let listener, timer, dht;
  let stopped = false,
    hosting = false,
    locked = false,
    capacity = 1,
    token;
  const peers = new Map();
  const pending = new Set();
  function stop() {
    if (stopped) return;
    stopped = true;
    clearInterval(timer);
    for (const socket of [...peers.values(), ...pending]) socket.destroy();
    if (dht) void dht.destroy({ force: true }).catch(() => {});
    else if (listener?.listening) listener.close();
  }
  function finish(reason) {
    if (!stopped) send(ipc, 'error ' + reason);
    stop();
  }
  function attach(socket, expected) {
    socket.on('error', () => socket.destroy());
    if (stopped || locked || pending.size >= capacity + 3) return socket.destroy();
    pending.add(socket);
    socket.on('drain', () => {
      socket.congested = false;
    });
    let id;
    socket.lastSeen = Date.now();
    socket.on('close', () => {
      pending.delete(socket);
      if (stopped) return;
      if (!hosting) return finish(id === undefined ? unavailable : 'The host disconnected.');
      if (peers.get(id) === socket) {
        peers.delete(id);
        send(ipc, 'left ' + id);
      }
    });
    readLines(socket, (line) => {
      if (stopped || socket.destroyed) return;
      socket.lastSeen = Date.now();
      if (id === undefined) {
        // Each guest has a fresh transport identity. Only reveal the invite
        // token after checking the host key on the encrypted stream.
        if (!hosting) {
          if (!socket.remotePublicKey || !b4a.equals(socket.remotePublicKey, expected))
            return socket.destroy();
          if (line === 'typecraft/3') return send(socket, 'join ' + token);
          if (line === 'full') return finish('This room is full or already playing.');
          if (line !== 'ready') return socket.destroy();
          id = 0;
        } else {
          if (line !== 'join ' + token) return socket.destroy();
          if (locked || peers.size >= capacity) return socket.end(b4a.from('full\n'));
          id = 1;
          while (peers.has(id)) id++;
          send(socket, 'ready');
        }
        pending.delete(socket);
        peers.set(id, socket);
        send(ipc, 'connected ' + id);
        return;
      }
      if (line === 'ping') send(socket, 'pong');
      else if (line.startsWith('data ')) send(ipc, 'from ' + id + ' ' + line.slice(5));
      else if (line !== 'pong') socket.destroy();
    });
    if (hosting) send(socket, 'typecraft/3');
  }
  async function connect(command) {
    const [op, mode, seed, key] = command.split(' ');
    hosting = op === 'host';
    token = seed;
    if (hosting) capacity = Number(key) - 1;
    const keys = DHT.keyPair();
    const remote = hosting ? undefined : b4a.from(key, 'hex');
    const invite = (route) => {
      if (!stopped)
        send(ipc, 'invite TC3-' + route + '-' + seed + '-' + b4a.toString(keys.publicKey, 'hex'));
    };
    timer = setInterval(() => {
      const now = Date.now();
      for (const socket of pending) if (now - socket.lastSeen > 45000) socket.destroy();
      for (const socket of peers.values()) {
        if (now - socket.lastSeen > 16000) socket.destroy();
        else send(socket, 'ping');
      }
    }, 3000);
    if (mode === 'online') {
      // DHT nodes handle discovery and hole punching only. Never opt into blind relay.
      dht = new DHT({ ephemeral: true, keyPair: keys });
      dht.on('error', () => finish(unavailable));
      if (!hosting) return attach(dht.connect(remote, { relayThrough: null }), remote);
      listener = dht.createServer(
        {
          relayThrough: null,
          firewall: (_, payload) =>
            locked || !!payload.relayThrough || pending.size >= capacity + 3,
        },
        (socket) => attach(socket, remote),
      );
      const deadline = setTimeout(() => finish('Discovery unavailable. Try Wi-Fi only.'), 45000);
      try {
        await listener.listen(keys);
        invite('online');
      } finally {
        clearTimeout(deadline);
      }
      return;
    }
    if (hosting) {
      const interfaces = os.networkInterfaces();
      const wifi = [...(interfaces.en0 || []), ...(interfaces.wlan0 || [])];
      const ip = wifi.find((entry) => local.test(entry.address))?.address;
      if (!ip) return finish('Connect to a private Wi-Fi network first.');
      listener = net.createServer((socket) =>
        attach(new SecretStream(false, socket, { keyPair: keys }), remote),
      );
      listener.on('error', () => finish('Check local network access.'));
      listener.listen(port, ip, () => invite(ip));
    } else if (net.isIPv4(mode) && local.test(mode)) {
      const socket = net.createConnection(port, mode);
      attach(new SecretStream(true, socket, { keyPair: keys }), remote);
    } else finish('Invalid Wi-Fi invite.');
  }
  readLines(ipc, (line) => {
    if (stopped) return;
    if (line === 'lock') locked = true;
    else if (line.startsWith('drop ')) peers.get(Number(line.slice(5)))?.destroy();
    else if (line.startsWith('to ') || line.startsWith('sample ')) {
      const sample = line.startsWith('sample ');
      const begin = sample ? 7 : 3;
      const end = line.indexOf(' ', begin);
      const socket = peers.get(Number(line.slice(begin, end)));
      if (!socket || socket.destroyed || (sample && socket.congested)) return;
      if (socket.write(b4a.from('data ' + line.slice(end + 1) + '\n')) === false)
        socket.congested = true;
    } else if (!timer) void connect(line).catch(() => finish(unavailable));
  });
  return stop;
};
