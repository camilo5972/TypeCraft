import { WOOL_TILE, GOLD_TILE, RED_TILE, EYE_TILE } from './atlas.ts';

// Bounds in sixteenths, followed by the animation group and atlas tile.
const body = 0,
  head = -1,
  leg = -2,
  wing = -3;
export const chickenParts = [
  [5, 3, 3, 11, 8, 11, body, WOOL_TILE],
  [6, 6, 2, 10, 9, 4, body, WOOL_TILE],
  [5, 7, 9, 11, 12, 13, head, WOOL_TILE],
  [7, 12, 9, 9, 13, 13, head, RED_TILE],
  [7, 13, 10, 9, 14, 11, head, RED_TILE],
  [6, 9, 13, 10, 10.5, 15, head, GOLD_TILE],
  [7, 7, 13, 9, 9, 14, head, RED_TILE],
  [5.4, 10, 12.9, 6.5, 11.2, 13.1, head, EYE_TILE],
  [9.5, 10, 12.9, 10.6, 11.2, 13.1, head, EYE_TILE],
  [3.5, 4, 4, 5, 7.5, 10, wing, WOOL_TILE],
  [11, 4, 4, 12.5, 7.5, 10, wing, WOOL_TILE],
  [6, 0, 7, 7, 3, 8, leg, GOLD_TILE],
  [9, 0, 7, 10, 3, 8, leg, GOLD_TILE],
  [5.5, 0, 7, 7.5, 0.7, 10, leg, GOLD_TILE],
  [8.5, 0, 7, 10.5, 0.7, 10, leg, GOLD_TILE],
] as const;
