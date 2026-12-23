import {
  PINK_TILE as pink,
  SNOUT_TILE as rose,
  HOOF_TILE as dark,
  EYE_TILE as eye,
} from './atlas.ts';

// Bounds in sixteenths, using the same head and leg joints as the sheep.
const body = 0,
  head = 1,
  leg = 5;
export const pigParts = [
  [2.5, 4, 1, 13.5, 12, 12, body, pink],
  [3, 5, 10, 13, 13, 15, head, pink],
  [3, 12, 10, 6, 14, 12, head, rose],
  [10, 12, 10, 13, 14, 12, head, rose],
  [4, 9, 15, 5.5, 10.5, 15.2, head, eye],
  [10.5, 9, 15, 12, 10.5, 15.2, head, eye],
  [5, 6, 15, 11, 9, 17, head, rose],
  [6, 7, 17, 7, 8, 17.2, head, dark],
  [9, 7, 17, 10, 8, 17.2, head, dark],
  [7, 8, 0, 9, 9, 1, body, rose],
  [8, 9, 0, 10, 10, 1, body, rose],
  ...[3, 10].flatMap((x) =>
    [2, 9].flatMap((z) => [
      [x, 1, z, x + 3, 4, z + 3, leg, pink],
      [x, 0, z, x + 3, 1, z + 3, leg, dark],
    ]),
  ),
] as const;
