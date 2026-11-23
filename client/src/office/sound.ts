// Synthesized 16-bit Cozy Stardew x Kairosoft WebAudio SFX (zero external audio files)

class StudioSoundEngine {
  private ctx: AudioContext | null = null;
  private muted: boolean;

  constructor() {
    this.muted = localStorage.getItem('ciel-sfx-muted') === '1';
  }

  isMuted(): boolean {
    return this.muted;
  }

  setMuted(next: boolean): void {
    this.muted = next;
    localStorage.setItem('ciel-sfx-muted', next ? '1' : '0');
  }

  private ensureContext(): AudioContext | null {
    if (this.muted) return null;
    if (typeof window === 'undefined') return null;
    if (!this.ctx) {
      const AudioCtor = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtor) return null;
      this.ctx = new AudioCtor();
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  private playTone(
    freq: number,
    duration: number,
    type: OscillatorType = 'triangle',
    gainPeak = 0.045,
    delay = 0,
    slideTo?: number,
  ): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const start = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, start);
    if (slideTo) {
      osc.frequency.exponentialRampToValueAtTime(slideTo, start + duration);
    }
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.linearRampToValueAtTime(gainPeak, start + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(start);
    osc.stop(start + duration + 0.02);
  }

  playClick(): void {
    this.playTone(520, 0.055, 'triangle', 0.035, 0, 680);
  }

  playPingPong(): void {
    this.playTone(740 + Math.random() * 90, 0.045, 'square', 0.016, 0, 480);
  }

  playPurr(): void {
    // Cozy warm cat purr chirp
    this.playTone(390, 0.11, 'sine', 0.045, 0, 560);
    this.playTone(460, 0.14, 'triangle', 0.035, 0.1, 640);
  }

  playCoffee(): void {
    this.playTone(440, 0.08, 'sine', 0.03, 0, 523);
    this.playTone(659, 0.1, 'sine', 0.03, 0.08);
  }

  playStageComplete(): void {
    // Upbeat Kairosoft 3-note arpeggio chime
    this.playTone(523.25, 0.1, 'triangle', 0.045, 0);
    this.playTone(659.25, 0.1, 'triangle', 0.045, 0.08);
    this.playTone(783.99, 0.16, 'triangle', 0.05, 0.16);
  }

  playApprovalBell(): void {
    // Warm two-tone reception brass bell when Stage 5 awaits approval
    this.playTone(698.46, 0.22, 'sine', 0.055, 0);
    this.playTone(880, 0.34, 'sine', 0.055, 0.16);
  }

  playLimitAlert(): void {
    this.playTone(440, 0.14, 'triangle', 0.045, 0);
    this.playTone(349.23, 0.22, 'triangle', 0.045, 0.14);
  }
}

export const studioSound = new StudioSoundEngine();
