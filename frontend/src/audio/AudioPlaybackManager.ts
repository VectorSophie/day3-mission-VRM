import type { BackendViseme } from "../network/types";

type TickHandler = (timeSec: number, fallbackAmplitude: number) => void;

export class AudioPlaybackManager {
  private readonly context: AudioContext;
  private readonly analyser: AnalyserNode;
  private source: AudioBufferSourceNode | null = null;
  private startAt = 0;
  private rafId = 0;
  private visemes: BackendViseme[] = [];

  constructor(private readonly onTick: TickHandler, private readonly onEnd: () => void) {
    this.context = new AudioContext();
    this.analyser = this.context.createAnalyser();
    this.analyser.fftSize = 2048;
    this.analyser.connect(this.context.destination);
  }

  async playFromUrl(url: string, visemes: BackendViseme[]): Promise<void> {
    const response = await fetch(url);
    const buffer = await response.arrayBuffer();
    await this.playFromArrayBuffer(buffer, visemes);
  }

  async playFromArrayBuffer(arrayBuffer: ArrayBuffer, visemes: BackendViseme[]): Promise<void> {
    this.stop();
    if (this.context.state === "suspended") {
      await this.context.resume();
    }

    const decoded = await this.context.decodeAudioData(arrayBuffer.slice(0));
    const source = this.context.createBufferSource();
    source.buffer = decoded;
    source.connect(this.analyser);
    source.start();

    this.source = source;
    this.startAt = this.context.currentTime;
    this.visemes = visemes;
    source.onended = () => {
      this.stop(false);
      this.onEnd();
    };

    this.tick();
  }

  stop(triggerEnd = true): void {
    if (this.source) {
      this.source.onended = null;
      this.source.stop();
      this.source.disconnect();
      this.source = null;
    }
    cancelAnimationFrame(this.rafId);
    this.onTick(0, 0);
    if (triggerEnd) {
      this.onEnd();
    }
  }

  private tick = (): void => {
    if (!this.source) return;

    const now = this.context.currentTime - this.startAt;
    const amp = this.readAmplitude();
    const fallback = this.visemes.length === 0 ? amp : 0;
    this.onTick(now, fallback);

    this.rafId = requestAnimationFrame(this.tick);
  };

  private readAmplitude(): number {
    const data = new Float32Array(this.analyser.fftSize);
    this.analyser.getFloatTimeDomainData(data);
    let peak = 0;
    for (let i = 0; i < data.length; i += 1) {
      peak = Math.max(peak, Math.abs(data[i]));
    }
    const cooked = 1 / (1 + Math.exp(-45 * peak + 5));
    return cooked < 0.1 ? 0 : cooked;
  }
}
