import { firstSkinTile, palette } from './skins.ts';
import { Block, isTorch } from '../domain/blocks.ts';

// One 16px tile per material, followed by turf edges and end grain.
export const TILE = 16;
export const TURF = 9;
export const RINGS = 10;
export const TORCH_TILE = 11;
export const WATER_TILE = 12;
export const BRACKET_TILE = 13;
export const LAVA_TILE = 14;
export const CAVE_TILE = 15;
export const WOOL_TILE = 16;
const FACE_TILE = 17;
const LEG_TILE = 18;
export const GOLD_TILE = 19,
  RED_TILE = 20,
  EYE_TILE = 21;
export const WOOD_TILE = 22,
  PANE_TILE = 23;
export const PINK_TILE = 24,
  SNOUT_TILE = 25,
  HOOF_TILE = 26;
// Model tiles use sixteenth-block coordinates, unlike terrain logs and lava.
export const BARK_TILE = 27,
  END_TILE = 28,
  FLAME_TILE = 29;
export const ATLAS_HEIGHT = TILE * (firstSkinTile + palette.length - 1);

const flame = [
  '........r.......',
  '.......rr.......',
  '......ror.......',
  '......roor..r...',
  '...r..roor..r...',
  '...r.rooyr.ro...',
  '...orrooyorro...',
  '..rooooyyooyor..',
  '..royoywyoyyor..',
  '.rooyyywwyyyorr.',
  '.royyywwwwyyyyr.',
  '.royywwwwwwyyor.',
  '..roywwwwwwyor..',
  '...royyyyyyor...',
  '....rooooor.....',
  '.....rrrrr......',
];
const fireColors: Record<string, number> = { r: 0xff4910, o: 0xff9410, y: 0xffeb32, w: 0xffffdb };

export function sheepTile(part: number, normalZ: number) {
  if (part === 1 && normalZ === 1) return FACE_TILE;
  if (part === 2 || part === 3 || part >= 5) return LEG_TILE;
  return WOOL_TILE;
}

export function tileFor(block: number, vertical: number) {
  if (block === Block.Pig) return PINK_TILE;
  if (block >= Block.Fence) return WOOD_TILE;
  if (block === Block.Sheep || block === Block.Chicken) return WOOL_TILE;
  if (isTorch(block)) return TORCH_TILE;
  if (block === Block.CaveRock) return CAVE_TILE;
  if (block === Block.Lava) return LAVA_TILE;
  if (block === Block.Water) return WATER_TILE;
  if (block === 1) return vertical > 0 ? 1 : vertical < 0 ? 2 : TURF;
  return block === 5 && vertical !== 0 ? RINGS : block;
}

// Small repeating motifs keep the pixel clusters coherent across seams.
const grain = [0, 3, 1, 5, 2, 6, 4, 1, 3, 0, 5, 4, 2, 1, 6, 3];
function texel(tile: number, x: number, y: number) {
  if (tile >= firstSkinTile) {
    const color = palette[tile - firstSkinTile];
    const shade = grain[(x >> 1) + (((y >> 1) * 3) % 8)];
    return color - shade * 0x010101;
  }
  if (tile === FLAME_TILE) return fireColors[flame[y][x]] ?? 0;
  if (tile === END_TILE) tile = RINGS;
  if (tile === BARK_TILE) {
    if (y < 2 || y > 13) return 0x48251b;
    return [0x703721, 0x99512b, 0xbd713b, 0x864022][(grain[y] + (x >> 3)) % 4];
  }
  if (tile === WOOD_TILE) tile = Block.Planks;
  if (tile === PANE_TILE) tile = Block.Glass;
  const fine = grain[(x * 5 + grain[y] * 3 + y) & 15];
  const patch = grain[((x >> 1) + grain[y >> 1] * 3) & 15];
  const shade = fine * 3 + patch * 4 - 20;
  let base = 0x905e40;
  let delta = shade;
  const fringe = 3 + (grain[x] % 3);
  if (tile === GOLD_TILE) base = 0xffb537;
  else if (tile === RED_TILE) base = 0xe53531;
  else if (tile === PINK_TILE) {
    base = patch === 0 ? 0xed8984 : 0xffa29b;
    delta = shade * 0.48;
  } else if (tile === SNOUT_TILE) {
    base = 0xe96574;
    delta = shade * 0.4;
  } else if (tile === HOOF_TILE) base = 0x6b3842;
  else if (tile === EYE_TILE) return 0x211b23;
  else if (tile === 1 || (tile === TURF && y < fringe)) {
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
  } else if (tile === TORCH_TILE) {
    base =
      y < 2
        ? 0xfff8a1
        : y < 4
          ? 0xffad24
          : y < 6
            ? 0xf25a18
            : y < 8
              ? 0x432b25
              : x < 6
                ? 0xc18a48
                : 0x88512b;
    delta = fine * 3 - 8;
  } else if (tile === BRACKET_TILE) {
    const rim = x < 2 || x > 13 || y < 2 || y > 13;
    base = rim ? 0x735342 : 0x382e31;
    delta = fine * 2 - 6;
  } else if (tile === WOOL_TILE) {
    base = patch < 2 ? 0xdcd7cb : 0xfaf6ea;
    delta = fine * 2 - 8;
  } else if (tile === LEG_TILE) {
    base = y < 11 ? 0x77574c : 0x342b31;
  } else if (tile === FACE_TILE) {
    base = y < 4 || x < 2 || x > 13 ? 0xfffaed : 0x624b46;
    if (y >= 6 && y <= 8 && (x === 4 || x === 5 || x === 10 || x === 11)) base = 0xfff9d9;
    if (y >= 11 && x >= 5 && x <= 10) base = 0xe99d91;
    if (y === 12 && (x === 6 || x === 9)) base = 0x573535;
    delta = fine - 3;
  } else if (tile === CAVE_TILE) {
    const seam = (y + (x >> 2) + grain[x >> 1]) & 7;
    base = patch < 2 ? 0x343244 : patch < 5 ? 0x555069 : 0x686780;
    if (seam === 0) base = fine > 4 ? 0x9285bf : 0x262638;
    delta = fine * 4 - 12;
  } else if (tile === LAVA_TILE) {
    // Periodic ridges keep the molten seams continuous as the tile scrolls.
    const angle = Math.PI / 8;
    const heat =
      Math.sin(x * angle * 2 + Math.cos(y * angle * 3)) +
      Math.cos(y * angle * 2 + Math.sin(x * angle)) +
      fine * 0.055;
    const ridge = Math.abs(heat);
    base =
      ridge < 0.22
        ? 0xffdc53
        : ridge < 0.55
          ? 0xff9420
          : ridge < 1.1
            ? 0xf14a0a
            : ridge < 1.55
              ? 0xaf260c
              : 0x591c19;
    delta = fine * 4 - 12;
  } else if (tile === WATER_TILE) {
    const ripple = (x + 3 * y) % 16;
    base = y % 5 === 1 && ripple < 6 ? 0x7fe2ee : patch < 3 ? 0x2283bc : 0x269dcc;
    delta = fine * 2 - 6;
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
