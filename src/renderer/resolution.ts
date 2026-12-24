// Drawing-buffer pixels per layout point. React Native draws the HUD separately.
export const maxSceneRatio = 1.5;
const ratios = [1, 1.125, 1.25, 1.375, maxSceneRatio];

export class AdaptiveResolution {
  private level = ratios.length - 1;
  private elapsed = 0;
  private frames = 0;
  private fast = 0;
  private slow = 0;
  private settling = 1;

  sample(dt: number) {
    if (!(dt > 0)) return;
    if (this.settling > 0) {
      this.settling -= dt;
      return;
    }
    this.elapsed += dt;
    this.frames++;
    if (this.elapsed < 1) return;
    const fps = this.frames / this.elapsed;
    this.frames = this.elapsed = 0;
    // Allow occasional dropped frames. Require more headroom to restore detail.
    this.slow = fps < 54 ? this.slow + 1 : 0;
    this.fast = fps > 58 ? this.fast + 1 : 0;
    if (this.level > 0 && (fps < 42 || this.slow >= 2)) this.level--;
    else if (this.level < ratios.length - 1 && this.fast >= 5) this.level++;
    else return;
    this.fast = this.slow = 0;
    this.settling = 0.5;
    return ratios[this.level];
  }
}
