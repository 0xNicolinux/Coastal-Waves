// Som gerado na hora com Web Audio: arrebentação, vento e trovões.
// Nenhum arquivo de áudio é baixado.

function noiseBuffer(ctx, seconds, brown = false) {
  const len = Math.floor(ctx.sampleRate * seconds);
  const buf = ctx.createBuffer(2, len, ctx.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    let last = 0;
    for (let i = 0; i < len; i++) {
      const w = Math.random() * 2 - 1;
      if (brown) {
        last = (last + 0.02 * w) / 1.02;
        d[i] = last * 3.5;
      } else {
        d[i] = w;
      }
    }
  }
  return buf;
}

export class OceanAudio {
  constructor() {
    this.ctx = null;
    this.enabled = false;
    this.surfPhase = Math.random() * 10;
  }

  async start() {
    if (!this.ctx) this.build();
    await this.ctx.resume();
    this.enabled = true;
    this.master.gain.setTargetAtTime(0.9, this.ctx.currentTime, 0.5);
  }

  stop() {
    if (!this.ctx) return;
    this.enabled = false;
    this.master.gain.setTargetAtTime(0, this.ctx.currentTime, 0.3);
  }

  build() {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    this.ctx = ctx;
    this.master = ctx.createGain();
    this.master.gain.value = 0;
    this.master.connect(ctx.destination);

    const brown = noiseBuffer(ctx, 6, true);
    const white = noiseBuffer(ctx, 4, false);

    // Arrebentação: ruído grave com volume que sobe e desce como as ondas.
    const surfSrc = ctx.createBufferSource();
    surfSrc.buffer = brown;
    surfSrc.loop = true;
    this.surfFilter = ctx.createBiquadFilter();
    this.surfFilter.type = 'lowpass';
    this.surfFilter.frequency.value = 600;
    this.surfGain = ctx.createGain();
    this.surfGain.gain.value = 0;
    surfSrc.connect(this.surfFilter).connect(this.surfGain).connect(this.master);
    surfSrc.start();

    // Chiado da espuma: ruído agudo que acompanha a quebra.
    const hissSrc = ctx.createBufferSource();
    hissSrc.buffer = white;
    hissSrc.loop = true;
    this.hissFilter = ctx.createBiquadFilter();
    this.hissFilter.type = 'bandpass';
    this.hissFilter.frequency.value = 2500;
    this.hissFilter.Q.value = 0.6;
    this.hissGain = ctx.createGain();
    this.hissGain.gain.value = 0;
    hissSrc.connect(this.hissFilter).connect(this.hissGain).connect(this.master);
    hissSrc.start();

    // Vento: ruído filtrado que oscila devagar.
    const windSrc = ctx.createBufferSource();
    windSrc.buffer = white;
    windSrc.loop = true;
    windSrc.playbackRate.value = 0.5;
    this.windFilter = ctx.createBiquadFilter();
    this.windFilter.type = 'bandpass';
    this.windFilter.frequency.value = 400;
    this.windFilter.Q.value = 1.5;
    this.windGain = ctx.createGain();
    this.windGain.gain.value = 0;
    windSrc.connect(this.windFilter).connect(this.windGain).connect(this.master);
    windSrc.start();

    this.brown = brown;
  }

  thunder(distance = 0.5) {
    if (!this.enabled) return;
    const ctx = this.ctx;
    const t = ctx.currentTime + 0.3 + distance * 2.5;
    const src = ctx.createBufferSource();
    src.buffer = this.brown;
    src.playbackRate.value = 0.35;
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.setValueAtTime(900, t);
    f.frequency.exponentialRampToValueAtTime(120, t + 4);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(1.6 * (1 - distance * 0.6), t + 0.08);
    g.gain.exponentialRampToValueAtTime(0.001, t + 5);
    src.connect(f).connect(g).connect(this.master);
    src.start(t, Math.random() * 3);
    src.stop(t + 5.5);
  }

  // shoreProximity: 0 longe da praia, 1 em cima dela.
  update(dt, { shoreProximity, wind, storm, height }) {
    if (!this.ctx || !this.enabled) return;
    const now = this.ctx.currentTime;
    this.surfPhase += dt;
    const wave = Math.pow(0.5 + 0.5 * Math.sin(this.surfPhase * 0.75), 3);
    const swell = 0.25 + 0.75 * wave;
    const nearSurf = shoreProximity * (0.4 + 0.6 * Math.min(wind / 15, 1) + storm * 0.5);
    const openSea = 0.12 + Math.min(wind / 25, 1) * 0.25;
    const altitude = 1 / (1 + Math.max(height, 0) / 150);
    const surf = (nearSurf * swell + openSea) * altitude;
    this.surfGain.gain.setTargetAtTime(surf * 0.9, now, 0.15);
    this.surfFilter.frequency.setTargetAtTime(350 + 900 * wave * shoreProximity, now, 0.2);
    this.hissGain.gain.setTargetAtTime(nearSurf * wave * 0.12 * altitude, now, 0.1);
    const gust = 0.6 + 0.4 * Math.sin(this.surfPhase * 0.31) * Math.sin(this.surfPhase * 0.17);
    this.windGain.gain.setTargetAtTime((Math.min(wind / 25, 1) * 0.35 + storm * 0.4) * gust, now, 0.4);
    this.windFilter.frequency.setTargetAtTime(250 + wind * 25 * gust, now, 0.4);
  }
}
