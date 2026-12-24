import b4a from 'b4a';
import { encode } from 'fast-png';
import { toQR } from 'toqr';

export const invitePrefix = 'typecraft://join/';
export function inviteLink(code: string) {
  return invitePrefix + code;
}

// The scanner and the text field accept the same single-use invitation.
export function joinCommand(invite: string) {
  const text = invite.trim();
  const code = text.startsWith(invitePrefix) ? text.slice(invitePrefix.length) : text;
  const match = /^TC2-(online|(?:\d{1,3}\.){3}\d{1,3})-([a-f0-9]{64})-([a-f0-9]{64})$/.exec(code);
  if (!match) return;
  const [, route, seed, key] = match;
  if (route !== 'online') {
    const parts = route.split('.').map(Number);
    const [a, b] = parts;
    if (
      parts.join('.') !== route ||
      parts.some((n) => n > 255) ||
      !(a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31))
    )
      return;
  }
  return 'join ' + route + ' ' + seed + ' ' + key;
}

export function inviteQr(invite: string) {
  const modules = toQR(invite, 0); // Medium error correction.
  const side = Math.sqrt(modules.length);
  const margin = 4;
  const scale = 8;
  const width = (side + 2 * margin) * scale;
  const data = new Uint8Array(width * width).fill(255);
  for (let y = 0; y < side; y++) {
    for (let x = 0; x < side; x++) {
      if (!modules[y * side + x]) continue;
      const start = ((y + margin) * width + x + margin) * scale;
      for (let i = 0; i < scale; i++) data.fill(0, start + i * width, start + i * width + scale);
    }
  }
  const png = encode({ width, height: width, channels: 1, depth: 8, data });
  return 'data:image/png;base64,' + b4a.toString(png, 'base64');
}
