// One 16px tile per material, followed by turf edges and end grain.
export const TILE = 16;
export const TURF = 9;
export const RINGS = 10;
export const ATLAS_HEIGHT = TILE * RINGS;

export function tileFor(block: number, vertical: number) {
  if (block === 1) return vertical > 0 ? 1 : vertical < 0 ? 2 : TURF;
  return block === 5 && vertical !== 0 ? RINGS : block;
}

// Small repeating motifs keep the pixel clusters coherent across seams.
const grain = [0, 3, 1, 5, 2, 6, 4, 1, 3, 0, 5, 4, 2, 1, 6, 3];
function texel(tile: number, x: number, y: number) {
  const fine = grain[(x * 5 + grain[y] * 3 + y) & 15];
  const patch = grain[((x >> 1) + grain[y >> 1] * 3) & 15];
  const shade = fine * 3 + patch * 4 - 20;
  let base = 0x905e40;
  let delta = shade;
  const fringe = 3 + (grain[x] % 3);
  if (tile === 1 || (tile === TURF && y < fringe)) {
    base = patch < 2 ? 0x6fa53f : 0x87be48;
    if (tile === TURF) delta -= y * 5;
    if (fine === 6 && patch > 3) delta += 16;
  } else if (tile === 2 || tile === TURF) {
    if (fine === 0 && patch > 3) base = 0xb49374;
    if (tile === TURF && y === fringe) delta -= 32;
  } else if (tile === 3) {
    base = 0x90939b;
    delta = shade + grain[(y * 3 + (x >> 2)) & 15] * 3 - 10;
    if (y % 6 === 2 && patch === 1) delta -= 19;
  } else if (tile === 4) {
    base = 0xefda9d;
    delta = shade * 0.5 + (fine === 0 ? -10 : 0);
  } else if (tile === 5) {
    base = 0x815035;
    delta = grain[x] * 9 - 29 + fine * 2 - (patch === 0 ? 19 : 0);
  } else if (tile === 6) {
    base = 0xd89a58;
    const seam = (x + (y >> 2) * 7) & 15;
    delta = y % 4 === 3 ? -56 : seam === 0 ? -40 : y % 4 === 0 ? 16 : shade * 0.6;
  } else if (tile === 7) {
    base = patch < 2 ? 0x235b3c : patch < 5 ? 0x39813e : 0x66a442;
    delta = fine * 6 - 17;
  } else if (tile === 8) {
    if (
      x * y !== 0 &&
      x !== 15 &&
      y !== 15 &&
      !(x + y === 6 || (x + y === 9 && x < 5) || x + y === 25)
    )
      return 0;
    base = x === 15 || y === 15 ? 0x67acbd : 0xd9fcff;
    delta = 0;
  } else if (tile === RINGS) {
    const r = Math.max(Math.abs(x - 7.5), Math.abs(y - 7.5));
    base = r > 6 ? 0x75472d : r % 2 < 1 ? 0xb87a42 : 0xe1ae68;
    delta = shade * 0.45;
  }
  const channel = (shift: number) => Math.max(0, Math.min(255, ((base >> shift) & 255) + delta));
  return (channel(16) << 16) | (channel(8) << 8) | Math.floor(channel(0));
}

export function buildAtlas() {
  const pixels = new Uint8Array(TILE * ATLAS_HEIGHT * 4);
  for (let row = 0; row < ATLAS_HEIGHT; row++) {
    for (let x = 0; x < TILE; x++) {
      const c = texel(1 + (row >> 4), x, row & 15);
      const i = (row * TILE + x) * 4;
      pixels[i] = c >> 16;
      pixels[i + 1] = c >> 8;
      pixels[i + 2] = c;
      pixels[i + 3] = c ? 255 : 0;
    }
  }
  return pixels;
}
