import { Block } from './blocks.ts';

// Outward normal from the supporting block to the torch.
export const mounts = [
  { block: Block.Torch, x: 0, y: 1, z: 0 },
  { block: Block.TorchEast, x: 1, y: 0, z: 0 },
  { block: Block.TorchWest, x: -1, y: 0, z: 0 },
  { block: Block.TorchSouth, x: 0, y: 0, z: 1 },
  { block: Block.TorchNorth, x: 0, y: 0, z: -1 },
] as const;

// Bounds in sixteenths of a cell, shared by meshing and picking.
type Box = readonly [number, number, number, number, number, number];
export const torchParts: Record<number, Box[]> = {};
for (const { block, x, z } of mounts) {
  const parts: Box[] = [];
  torchParts[block] = parts;
  if (!x && !z) {
    parts.push([6, 0, 6, 10, 13, 10]);
    continue;
  }
  parts.push([6, 2, 6, 10, 15, 10]);
  function bracket(
    start: number,
    end: number,
    bottom: number,
    top: number,
    halfWidth: number,
  ): Box {
    const lo = x + z > 0 ? start : 16 - end;
    const hi = x + z > 0 ? end : 16 - start;
    return x
      ? [lo, bottom, 8 - halfWidth, hi, top, 8 + halfWidth]
      : [8 - halfWidth, bottom, lo, 8 + halfWidth, top, hi];
  }
  parts.push(bracket(0, 2, 2, 10, 3), bracket(2, 5, 5, 7, 1), bracket(5, 11, 4, 8, 3));
}
