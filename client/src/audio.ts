// Procedural sound effects with the Web Audio API — no audio files needed.

type V3 = { x: number; y: number; z: number };

export class Sfx {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private noise!: AudioBuffer;
  private volume = 0.7;
  listener = { x: 0, y: 0, z: 0, yaw: 0 };

  /** Must be called from a user gesture. */
  init() {
    if (this.ctx) { void this.ctx.resume(); return; }
    const AC = window.AudioContext || (window as any).webkitAudioContext;
    if (!AC) return;
    this.ctx = new AC();
    const comp = this.ctx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.ratio.value = 4;
    this.master = this.ctx.createGain();
    this.master.gain.value = this.volume;
    this.master.connect(comp).connect(this.ctx.destination);
    const len = this.ctx.sampleRate;
    this.noise = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
  }

  setVolume(v: number) {
    this.volume = v;
    if (this.ctx) this.master.gain.setTargetAtTime(v, this.ctx.currentTime, 0.02);
  }

  /** Output node for a sound, spatialised relative to the listener when `pos` is given. */
  private out(gain: number, pos?: V3): GainNode | null {
    if (!this.ctx) return null;
    const g = this.ctx.createGain();
    g.gain.value = gain;
    if (pos) {
      const dx = pos.x - this.listener.x, dz = pos.z - this.listener.z, dy = pos.y - this.listener.y;
      const dist = Math.hypot(dx, dy, dz);
      g.gain.value = gain / (1 + dist * 0.09);
      const pan = this.ctx.createStereoPanner();
      // listener right vector = (cos yaw, 0, -sin yaw)
      const rx = Math.cos(this.listener.yaw), rz = -Math.sin(this.listener.yaw);
      pan.pan.value = dist > 0.01 ? Math.max(-0.85, Math.min(0.85, (dx * rx + dz * rz) / dist)) : 0;
      g.connect(pan).connect(this.master);
    } else g.connect(this.master);
    return g;
  }

  private env(g: GainNode, attack: number, decay: number, peak = 1) {
    const t = this.ctx!.currentTime;
    g.gain.cancelScheduledValues(t);
    const base = g.gain.value * peak;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, base), t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay);
  }

  private noiseBurst(dest: AudioNode, type: BiquadFilterType, freq: number, q: number, dur: number, offset = 0) {
    const ctx = this.ctx!;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const f = ctx.createBiquadFilter();
    f.type = type; f.frequency.value = freq; f.Q.value = q;
    src.connect(f).connect(dest);
    src.start(ctx.currentTime, Math.random() * 0.5 + offset, dur);
    return f;
  }

  private tone(dest: AudioNode, type: OscillatorType, f0: number, f1: number, dur: number, delay = 0) {
    const ctx = this.ctx!;
    const o = ctx.createOscillator();
    o.type = type;
    const t = ctx.currentTime + delay;
    o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(Math.max(1, f1), t + dur);
    o.connect(dest);
    o.start(t);
    o.stop(t + dur + 0.02);
  }

  carbine(pos?: V3) {
    const g = this.out(0.55, pos); if (!g) return;
    this.env(g, 0.002, 0.11);
    this.noiseBurst(g, 'bandpass', 2400 + Math.random() * 400, 0.9, 0.12);
    const g2 = this.out(0.5, pos)!; this.env(g2, 0.002, 0.09);
    this.tone(g2, 'square', 190, 60, 0.09);
  }

  lancer(pos?: V3) {
    const g = this.out(0.45, pos); if (!g) return;
    this.env(g, 0.005, 0.5);
    this.tone(g, 'sawtooth', 1400, 90, 0.5);
    const g2 = this.out(0.35, pos)!; this.env(g2, 0.002, 0.35);
    this.tone(g2, 'sine', 2600, 300, 0.3);
    const g3 = this.out(0.5, pos)!; this.env(g3, 0.003, 0.25);
    this.noiseBurst(g3, 'highpass', 3000, 0.6, 0.25);
  }

  dryFire() {
    const g = this.out(0.25); if (!g) return;
    this.env(g, 0.001, 0.04);
    this.tone(g, 'square', 900, 700, 0.04);
  }

  hitmarker(head: boolean) {
    const g = this.out(0.3); if (!g) return;
    this.env(g, 0.001, 0.06);
    this.tone(g, 'triangle', head ? 2600 : 1700, head ? 2200 : 1500, 0.06);
  }

  killConfirm() {
    const g = this.out(0.35); if (!g) return;
    this.env(g, 0.005, 0.45);
    this.tone(g, 'triangle', 880, 880, 0.12);
    this.tone(g, 'triangle', 1320, 1320, 0.3, 0.1);
  }

  shieldHit() {
    const g = this.out(0.35); if (!g) return;
    this.env(g, 0.002, 0.15);
    this.noiseBurst(g, 'bandpass', 5200, 2, 0.15);
  }

  healthHit() {
    const g = this.out(0.55); if (!g) return;
    this.env(g, 0.002, 0.18);
    this.tone(g, 'sine', 140, 50, 0.18);
    const g2 = this.out(0.25)!; this.env(g2, 0.002, 0.08);
    this.noiseBurst(g2, 'lowpass', 900, 1, 0.08);
  }

  shieldBreak() {
    const g = this.out(0.5); if (!g) return;
    this.env(g, 0.002, 0.6);
    this.tone(g, 'sawtooth', 1800, 120, 0.6);
    const g2 = this.out(0.4)!; this.env(g2, 0.002, 0.4);
    this.noiseBurst(g2, 'highpass', 4000, 0.5, 0.4);
  }

  shieldRecharge() {
    const g = this.out(0.22); if (!g) return;
    const t = this.ctx!.currentTime;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.22, t + 0.5);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 1.2);
    this.tone(g, 'sine', 220, 880, 1.2);
    this.tone(g, 'triangle', 330, 1320, 1.2);
  }

  reload() {
    const g = this.out(0.3); if (!g) return;
    this.env(g, 0.001, 0.05);
    this.tone(g, 'square', 600, 300, 0.05);
    const g2 = this.out(0.3)!;
    const t = this.ctx!.currentTime + 0.35;
    g2.gain.setValueAtTime(0.0001, this.ctx!.currentTime);
    g2.gain.setValueAtTime(0.3, t);
    g2.gain.exponentialRampToValueAtTime(0.0001, t + 0.06);
    this.tone(g2, 'square', 900, 500, 0.06, 0.35);
  }

  weaponSwitch() {
    const g = this.out(0.25); if (!g) return;
    this.env(g, 0.001, 0.08);
    this.noiseBurst(g, 'bandpass', 1500, 3, 0.08);
  }

  footstep(sprint: boolean) {
    const g = this.out(sprint ? 0.16 : 0.1); if (!g) return;
    this.env(g, 0.002, 0.07);
    this.noiseBurst(g, 'lowpass', 500 + Math.random() * 200, 1, 0.07);
  }

  land() {
    const g = this.out(0.25); if (!g) return;
    this.env(g, 0.002, 0.12);
    this.noiseBurst(g, 'lowpass', 300, 1, 0.12);
  }

  death(pos?: V3) {
    const g = this.out(0.45, pos); if (!g) return;
    this.env(g, 0.005, 0.8);
    this.tone(g, 'sawtooth', 320, 40, 0.8);
    const g2 = this.out(0.4, pos)!; this.env(g2, 0.002, 0.5);
    this.noiseBurst(g2, 'bandpass', 900, 0.7, 0.5);
  }

  spawn() {
    const g = this.out(0.25); if (!g) return;
    this.env(g, 0.02, 0.6);
    this.tone(g, 'sine', 300, 1200, 0.6);
  }

  ui() {
    const g = this.out(0.15); if (!g) return;
    this.env(g, 0.001, 0.05);
    this.tone(g, 'sine', 1200, 1000, 0.05);
  }
}
