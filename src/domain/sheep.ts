// Sixteenths of a cell, shared by the renderer and the targeting ray.
export const sheepParts = [
  [2, 4, 1, 14, 13, 12], // fleece
  [4, 7, 11, 12, 15, 16], // head
  [2, 11, 12, 4, 13, 14],
  [12, 11, 12, 14, 13, 14], // ears
  [6, 7, 0, 10, 10, 1], // tail
  [3, 0, 2, 6, 4, 5],
  [10, 0, 2, 13, 4, 5],
  [3, 0, 8, 6, 4, 11],
  [10, 0, 8, 13, 4, 11],
] as const;
