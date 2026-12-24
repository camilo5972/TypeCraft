// Cuboids in sixteenths of a block. Positive Z faces the player preview.
export const palette = [
  0x171725, 0x43251e, 0x88502e, 0xffb526, 0xffef95, 0xcc2724, 0x881618, 0x344224, 0x63882c,
  0x91ba39, 0xe99c65, 0x252547, 0x48476d, 0x9997b6, 0x592878, 0x31faff, 0xc3ffff, 0x40205b,
  0x10798e, 0x393140,
];
export const firstSkinTile = 30;
function avatar(kind: 'miner' | 'scout' | 'guardian') {
  const scout = kind === 'scout',
    guard = kind === 'guardian';
  const coat = guard ? 11 : scout ? 8 : 5,
    trim = guard ? 13 : scout ? 9 : 3;
  const parts: number[][] = [];
  // Vertex part IDs shared with the avatar branch in flock.ts.
  const torso = -4,
    leftArm = -5,
    rightArm = -6,
    leftLeg = -7,
    rightLeg = -8;
  let joint = torso;
  function box(
    color: number,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    depth: number,
  ) {
    parts.push([x, y, z, x + w, y + h, z + depth, joint, firstSkinTile + color]);
  }
  // Tunic, belt, buckle and sleeves
  box(coat, 4, 9, 5.5, 8, 11, 5);
  box(guard ? 12 : 1, 3.9, 11, 5.35, 8.2, 1.6, 5.3);
  box(trim, 6.8, 10.85, 10.65, 2.4, 1.9, 0.4);
  box(guard ? 11 : 1, 7.4, 11.3, 11.05, 1.2, 1, 0.2);
  for (const side of [0, 1]) {
    const x = 1 + 11 * side,
      leg = 4 + 4.1 * side;
    joint = side ? rightArm : leftArm;
    box(coat, x, 12, 6, 3, 8, 4);
    box(trim, x - 0.1, 11.5, 5.9, 3.2, 1.4, 4.2);
    box(guard ? 11 : scout ? 10 : 3, x, 10, 6, 3, 1.5, 4);
    joint = side ? rightLeg : leftLeg;
    box(guard ? 12 : scout ? 1 : 19, leg, 3, 6, 3.9, 6, 4);
    box(guard ? 11 : 1, leg, 0, 5.8, 3.9, 3, 5);
    box(guard ? 13 : 2, leg, 3, 5.7, 3.9, 0.85, 4.7);
    joint = side ? rightArm : leftArm;
    if (guard) {
      box(12, x - 0.4, 17, 5.5, 3.8, 3.4, 5);
      box(13, x - 0.6, 16.6, 5.3, 4.2, 1, 5.4);
      box(15, x, 11.1, 10.1, 3, 0.8, 0.25);
    }
  }
  joint = torso;
  if (!guard) {
    box(2, 4.5, 13, 3, 7, 6, 2.5);
    box(1, 4.3, 17, 2.7, 7.4, 1.6, 2.8);
    for (let i = 0; i < 7; i++) box(1, 4 + i, 18.5 - i * 0.92, 10.52, 1.12, 1.8, 0.35 + i * 0.01);
    box(2, 9.7, 11.5, 10.7, 2.3, 2.5, 1);
  }
  if (scout) {
    box(7, 3.4, 20, 3.5, 9.2, 9.2, 9);
    box(10, 4.4, 20, 12.5, 7.2, 7, 0.4);
    box(1, 4.35, 26, 12.91, 7.3, 1.5, 0.3);
    box(1, 9, 25, 12.91, 2.6, 1, 0.3);
    box(8, 3.2, 27.5, 3.4, 9.6, 2, 10);
    box(9, 3.2, 28.7, 13.4, 9.6, 0.8, 0.2);
    for (const x of [3.2, 11.5]) box(8, x, 20, 4, 1.3, 7.5, 9.3);
    for (const x of [5.7, 9.3]) box(0, x, 22.3, 12.91, 1, 2.2, 0.25);
    box(3, 3.4, 19, 4.6, 9.2, 2, 8.8);
    box(4, 3.4, 20, 13.4, 9.2, 0.55, 0.1);
    box(3, 9.6, 15.6, 11.1, 1.7, 3.5, 1.5);
  } else if (guard) {
    box(17, 3.5, 5, 3.8, 9, 15, 1.5);
    for (const x of [3, 11.5]) box(14, x, 4, 3.4, 1.5, 16, 2);
    box(11, 3.5, 20, 3.5, 9, 9, 9);
    box(0, 4.1, 21, 12.5, 7.8, 6, 0.35);
    box(12, 3.5, 20, 12.5, 9, 1, 0.6);
    box(13, 3, 27, 3.4, 10, 1.4, 10);
    for (const x of [5.2, 9.3]) box(15, x, 23, 12.9, 1.5, 2, 0.2);
    for (const y of [15, 26.5]) {
      const z = y === 15 ? 10.55 : 13.4;
      box(13, 6, y, z, 4, 4, 0.45);
      box(18, 6.5, y + 0.5, z + 0.45, 3, 3, 0.3);
      box(15, 7, y + 1, z + 0.75, 2, 2, 0.25);
      box(16, 7, y + 2.3, z + 1, 0.7, 0.7, 0.1);
    }
  } else {
    box(3, 3.8, 20, 4, 8.4, 8.6, 8.4);
    box(0, 4, 22, 12.4, 8, 3.9, 0.4);
    box(16, 4.5, 24.4, 12.8, 2, 1, 0.1);
    box(3, 2.7, 26, 3, 10.6, 1.3, 11);
    box(3, 4.4, 28.6, 4.5, 7.2, 1, 7);
    box(2, 6.2, 26.7, 12.4, 3.6, 3.4, 1.7);
    box(4, 6.8, 27.3, 14.1, 2.4, 2.2, 0.25);
    box(6, 6, 17, 10.5, 4, 3, 0.2);
    box(3, 6.2, 15.8, 11, 1.5, 1.5, 0.15);
  }
  return parts;
}
export const skinModels = {
  miner: avatar('miner'),
  scout: avatar('scout'),
  guardian: avatar('guardian'),
};
