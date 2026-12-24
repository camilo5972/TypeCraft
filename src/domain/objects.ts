import { Block, isDoor, isSolid } from './blocks.ts';

// Boxes in sixteenths of a cell, shared by the mesh and interaction ray.
export type Part = readonly [
  number,
  number,
  number,
  number,
  number,
  number,
  ('glass' | 'metal' | 'log' | 'fire' | undefined)?,
];
export const models: Record<number, Part[]> = {};
function swap([x, y, z, X, Y, Z, m]: Part): Part {
  return [z, y, x, Z, Y, X, m];
}
models[Block.Campfire] = [
  [1, 0, 2, 15, 3, 5, 'log'],
  [1, 0, 11, 15, 3, 14, 'log'],
  [2, 3, 1, 5, 6, 15, 'log'],
  [11, 3, 1, 14, 6, 15, 'log'],
  [1, 4, 7, 15, 16, 9, 'fire'],
  [7, 4, 1, 9, 16, 15, 'fire'],
];
const windowParts: Part[] = [
  [0, 0, 6, 2, 16, 10],
  [14, 0, 6, 16, 16, 10],
  [2, 0, 6, 14, 2, 10],
  [2, 14, 6, 14, 16, 10],
  [7, 2, 6, 9, 14, 10],
  [2, 7, 6, 7, 9, 10],
  [9, 7, 6, 14, 9, 10],
];
for (const x of [2, 9])
  for (const y of [2, 9]) windowParts.push([x, y, 7, x + 5, y + 5, 9, 'glass']);
models[Block.Window] = windowParts;
models[Block.WindowX] = windowParts.map(swap);
export function doorBase(id: number) {
  return isDoor(id) ? id - ((id - Block.Door) & 2) : id;
}
export function toggleDoor(id: number) {
  return id >= Block.OpenDoor ? id - 4 : id + 4;
}
const mirrored: Record<number, Part[]> = {};
for (let id: number = Block.Door; id <= Block.OpenDoorTopX; id++) {
  const upper = doorBase(id) !== id;
  const parts: Part[] = [
    [0, 0, 6, 3, 16, 10],
    [13, 0, 6, 16, 16, 10],
  ];
  if (upper)
    parts.push(
      [3, 0, 6, 13, 3, 10],
      [3, 13, 6, 13, 16, 10],
      [3, 3, 7, 13, 13, 9, 'glass'],
      [7, 3, 6, 9, 13, 10],
    );
  else
    parts.push(
      [3, 0, 7, 13, 16, 9],
      [3, 0, 6, 13, 3, 10],
      [3, 13, 6, 13, 16, 10],
      [11, 11, 4, 13, 13, 12, 'metal'],
    );
  const panel =
    id < Block.OpenDoor
      ? parts
      : parts.map(([x, y, z, X, Y, Z, m]): Part => [
          Math.max(0, Math.floor((z - 6) / 2)),
          y,
          x,
          Math.ceil((Z - 6) / 2),
          Y,
          X,
          m,
        ]);
  const across = (id - Block.Door) % 2;
  models[id] = across ? panel.map(swap) : panel;
  const opposite = panel.map(([x, y, z, X, Y, Z, m]): Part => [16 - X, y, z, 16 - x, Y, Z, m]);
  mirrored[id] = across ? opposite.map(swap) : opposite;
}
// Direction points from the ladder to its supporting wall.
export const walls = [
  [0, -1],
  [1, 0],
  [0, 1],
  [-1, 0],
] as const;
walls.forEach(([dx, dz], i) => {
  const parts: Part[] = [
    [2, 0, 0, 4, 16, 3],
    [12, 0, 0, 14, 16, 3],
  ];
  for (let y = 1; y < 16; y += 4) parts.push([4, y, 1, 12, y + 2, 3]);
  models[Block.Ladder + i] = parts.map(([x, y, z, X, Y, Z]) => {
    const box: Part = dx + dz > 0 ? [x, y, 16 - Z, X, Y, 16 - z] : [x, y, z, X, Y, Z];
    return dx ? swap(box) : box;
  });
});
const fences = Array.from({ length: 16 }, (_, mask) => {
  const parts: Part[] = [[6, 0, 6, 10, 16, 10]];
  walls.forEach(([dx, dz], i) => {
    if (!(mask & (1 << i))) return;
    for (const y of [4, 11]) {
      const rail: Part = dx + dz > 0 ? [7, y, 10, 9, y + 3, 16] : [7, y, 0, 9, y + 3, 6];
      parts.push(dx ? swap(rail) : rail);
    }
  });
  return parts;
});
export function fenceParts(at: (dx: number, dz: number) => number) {
  let mask = 0;
  walls.forEach(([dx, dz], i) => {
    const b = at(dx, dz);
    if (isSolid(b) || isDoor(b)) mask |= 1 << i;
  });
  return fences[mask];
}

// The positive-side leaf hinges on the outer edge, including in existing worlds.
export function doorAxis(id: number) {
  return (id - Block.Door) % 2 ? ([0, 1] as const) : ([1, 0] as const);
}
export function doorModel(id: number, at: (dx: number, dz: number) => number) {
  const [dx, dz] = doorAxis(id);
  const left = at(-dx, -dz);
  return isDoor(left) && (left - Block.Door) % 4 === (id - Block.Door) % 4
    ? mirrored[id]
    : models[id];
}
