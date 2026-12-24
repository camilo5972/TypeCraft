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
  let listener, peer, timer, dht;
  let connected = false,
    stopped = false,
    hosting = false;
  let lastActivity = Date.now();
  function stop() {
    if (stopped) return;
    stopped = true;
    clearInterval(timer);
    peer?.destroy();
    if (dht) void dht.destroy({ force: true }).catch(() => {});
    else if (listener?.listening) listener.close();
  }
  function finish(reason) {
    if (!stopped) send(ipc, 'error ' + reason);
    stop();
  }
  function attach(socket, expected) {
    socket.on('error', () => socket.destroy());
    if (stopped || peer) return socket.destroy();
    peer = socket;
    lastActivity = Date.now();
    socket.on('close', () => {
      peer = null;
      if (connected) finish('The other player disconnected.');
      else if (!hosting) finish(unavailable);
    });
    readLines(socket, (line) => {
      if (stopped || socket !== peer) return;
      lastActivity = Date.now();
      if (!connected) {
        if (
          !socket.remotePublicKey ||
          !b4a.equals(socket.remotePublicKey, expected) ||
          line !== (hosting ? 'typecraft/2' : 'ready')
        )
          return socket.destroy();
        if (hosting) send(socket, 'ready');
        connected = true;
        send(ipc, 'connected');
        return;
      }
      if (line === 'ping') send(socket, 'pong');
      else if (line.startsWith('data ')) send(ipc, line);
      else if (line !== 'pong') socket.destroy();
    });
    if (!hosting) send(socket, 'typecraft/2');
  }
  async function connect(command) {
    const [op, mode, seed, key] = command.split(' ');
    hosting = op === 'host';
    const guest = DHT.keyPair(b4a.from(seed, 'hex'));
    const keys = hosting ? DHT.keyPair() : guest;
    const remote = hosting ? guest.publicKey : b4a.from(key, 'hex');
    const invite = (route) => {
      if (!stopped)
        send(ipc, 'invite TC2-' + route + '-' + seed + '-' + b4a.toString(keys.publicKey, 'hex'));
    };
    timer = setInterval(() => {
      if (Date.now() - lastActivity > (connected ? 16000 : 45000)) {
        if (!hosting || connected) return finish(unavailable);
        peer?.destroy();
      }
      if (connected && peer) send(peer, 'ping');
    }, 3000);
    if (mode === 'online') {
      // DHT nodes handle discovery and hole punching only. Never opt into blind relay.
      dht = new DHT({ ephemeral: true, keyPair: keys });
      dht.on('error', () => finish(unavailable));
      if (!hosting) return attach(dht.connect(remote, { relayThrough: null }), remote);
      listener = dht.createServer(
        {
          relayThrough: null,
          firewall: (publicKey, payload) =>
            !!peer || !!payload.relayThrough || !b4a.equals(publicKey, remote),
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
    if (line.startsWith('data ')) {
      if (connected && peer) send(peer, line);
    } else if (!timer) void connect(line).catch(() => finish(unavailable));
  });
  return stop;
};
