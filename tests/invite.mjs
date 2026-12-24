import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { prepareZXingModule, readBarcodes } from 'zxing-wasm/reader';
import { inviteLink, inviteQr, joinCommand } from '../src/invite.ts';

const resolve = createRequire(import.meta.url).resolve;
prepareZXingModule({
  overrides: { wasmBinary: readFileSync(resolve('zxing-wasm/reader/zxing_reader.wasm')) },
});
const seed = randomBytes(32).toString('hex');
const key = randomBytes(32).toString('hex');
const code = (route) => 'TC2-' + route + '-' + seed + '-' + key;
for (const route of ['online', '192.168.100.254', '10.0.0.1', '172.16.0.2']) {
  const raw = code(route);
  const link = inviteLink(raw);
  const url = new URL(link);
  assert.equal(url.protocol, 'typecraft:');
  assert.equal(url.host, 'join');
  const png = Buffer.from(inviteQr(link).split(',')[1], 'base64');
  const [result] = await readBarcodes(png, { formats: ['QRCode'] });
  assert.equal(result?.text, link);
  assert.equal(joinCommand(raw), 'join ' + route + ' ' + seed + ' ' + key);
  assert.equal(joinCommand(' ' + result.text + '\n'), joinCommand(raw));
}
for (const input of [
  code('127.0.0.1'),
  code('10.0.0.999'),
  code('172.32.0.1'),
  code('192.168.01.1'),
  code('8.8.8.8'),
  inviteLink(''),
  inviteLink(code('online').slice(1)),
  'https://join/' + code('online'),
  'typecraft://host/' + code('online'),
  inviteLink(code('online')) + '?other=1',
  inviteLink(code('online')) + '\nother',
])
  assert.equal(joinCommand(input), undefined);
console.log('Online and local QR codes, links, manual invitations and malformed input passed.');
