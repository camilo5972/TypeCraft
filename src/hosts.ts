import { createScene, type SceneOptions } from './scene.ts';
import type { TgpuRoot } from 'typegpu';
import type { Surface } from '@typegpu/kit';

export const createSceneOnWorker = (root: TgpuRoot, surface: Surface, options: SceneOptions) => {
  'worklet';
  return createScene(root, surface, options);
};
