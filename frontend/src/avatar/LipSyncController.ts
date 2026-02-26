import { VRMExpressionPresetName, type VRM } from "@pixiv/three-vrm";
import type { BackendViseme } from "../network/types";

type VisemeTarget = {
  a: number;
  i: number;
  u: number;
  e: number;
  o: number;
};

const initialTarget = (): VisemeTarget => ({ a: 0, i: 0, u: 0, e: 0, o: 0 });

const blendshapeMap: Record<keyof VisemeTarget, VRMExpressionPresetName> = {
  a: "aa",
  i: "ih",
  u: "ou",
  e: "ee",
  o: "oh"
};

const phonemeMap: Record<string, keyof VisemeTarget> = {
  a: "a",
  i: "i",
  u: "u",
  e: "e",
  o: "o"
};

export class LipSyncController {
  private readonly smoothFactor = 0.24;
  private activeVisemes: BackendViseme[] = [];
  private values = initialTarget();

  setVisemes(visemes: BackendViseme[]): void {
    this.activeVisemes = visemes;
  }

  reset(): void {
    this.values = initialTarget();
    this.activeVisemes = [];
  }

  update(vrm: VRM | null, currentTimeSec: number, fallbackAmplitude = 0): void {
    if (!vrm?.expressionManager) return;

    const target = initialTarget();
    if (this.activeVisemes.length > 0) {
      for (const viseme of this.activeVisemes) {
        if (currentTimeSec >= viseme.start && currentTimeSec <= viseme.end) {
          const key = phonemeMap[viseme.phoneme];
          if (key) {
            target[key] = 1;
          }
        }
      }
    } else {
      target.a = fallbackAmplitude;
    }

    (Object.keys(this.values) as (keyof VisemeTarget)[]).forEach((key) => {
      const current = this.values[key];
      const next = current + (target[key] - current) * this.smoothFactor;
      this.values[key] = Math.abs(next) < 0.001 ? 0 : next;
      vrm.expressionManager?.setValue(blendshapeMap[key], this.values[key]);
    });
  }
}
