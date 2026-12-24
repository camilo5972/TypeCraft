import assert from 'node:assert/strict';
import { AdaptiveResolution } from '../src/renderer/resolution.ts';

const controller = new AdaptiveResolution();
function sample(fps, seconds) {
  const changes = [];
  for (let i = 0; i < fps * seconds; i++) {
    const ratio = controller.sample(1 / fps);
    if (ratio !== undefined) changes.push(ratio);
  }
  return changes;
}
assert.deepEqual(sample(60, 8), []);
assert.deepEqual(sample(30, 12), [1.375, 1.25, 1.125, 1]);
assert.deepEqual(sample(56, 8), []);
assert.deepEqual(sample(60, 4), []);
assert.deepEqual(sample(60, 24), [1.125, 1.25, 1.375, 1.5]);
controller.sample(0.1);
assert.deepEqual(sample(60, 3), []);
console.log('Adaptive resolution bounds, recovery and frame spikes passed');
