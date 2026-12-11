// Som gerado na hora com Web Audio: arrebentação, vento, chuva e trovões.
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
    // Compressor no fim da mistura: trovão perto não estoura e o mar
    // calmo não some.
    this.comp = ctx.createDynamicsCompressor();
    this.comp.threshold.value = -16;
    this.comp.knee.value = 10;
    this.comp.ratio.value = 4;
    this.comp.attack.value = 0.008;
    this.comp.release.value = 0.35;
    this.master.connect(this.comp).connect(ctx.destination);
    // Eco de céu aberto, curto e escuro, usado pelo trovão.
    this.verb = ctx.createConvolver();
    this.verb.buffer = this.impulse(3.2, 2.4);
    this.verbGain = ctx.createGain();
    this.verbGain.gain.value = 0.55;
    this.verb.connect(this.verbGain).connect(this.master);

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
    // A arrebentação vem do lado da praia mais próxima.
    this.surfPan = ctx.createStereoPanner();
    surfSrc.connect(this.surfFilter).connect(this.surfGain).connect(this.surfPan).connect(this.master);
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
    hissSrc.connect(this.hissFilter).connect(this.hissGain).connect(this.surfPan);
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

    // Chuva: chiado largo e agudo mais estalos de gotas espalhados.
    const rainSrc = ctx.createBufferSource();
    rainSrc.buffer = white;
    rainSrc.loop = true;
    rainSrc.playbackRate.value = 0.83;
    const rainHp = ctx.createBiquadFilter();
    rainHp.type = 'highpass';
    rainHp.frequency.value = 900;
    this.rainShelf = ctx.createBiquadFilter();
    this.rainShelf.type = 'lowpass';
    this.rainShelf.frequency.value = 9000;
    this.rainGain = ctx.createGain();
    this.rainGain.gain.value = 0;
    rainSrc.connect(rainHp).connect(this.rainShelf).connect(this.rainGain).connect(this.master);
    rainSrc.start();
    const dropSrc = ctx.createBufferSource();
    dropSrc.buffer = this.dropBuffer(3);
    dropSrc.loop = true;
    const dropBp = ctx.createBiquadFilter();
    dropBp.type = 'bandpass';
    dropBp.frequency.value = 3200;
    dropBp.Q.value = 0.8;
    this.dropGain = ctx.createGain();
    this.dropGain.gain.value = 0;
    dropSrc.connect(dropBp).connect(this.dropGain).connect(this.master);
    dropSrc.start();

    this.brown = brown;
  }

  // Resposta de impulso: ruído estéreo com queda exponencial.
  impulse(seconds, decay) {
    const ctx = this.ctx;
    const len = Math.floor(ctx.sampleRate * seconds);
    const buf = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      let lp = 0;
      for (let i = 0; i < len; i++) {
        const t = i / len;
        lp += ((Math.random() * 2 - 1) - lp) * (0.35 - 0.3 * t); // fica mais escuro no fim
        d[i] = lp * Math.pow(1 - t, decay);
      }
    }
    return buf;
  }

  // Estalos curtos de gotas, cada um com altura e volume diferentes.
  dropBuffer(seconds) {
    const ctx = this.ctx;
    const len = Math.floor(ctx.sampleRate * seconds);
    const buf = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      const drops = seconds * 220;
      for (let n = 0; n < drops; n++) {
        const at = Math.floor(Math.random() * len);
        const amp = 0.15 + Math.random() * 0.6;
        const freq = 1800 + Math.random() * 4200;
        const dur = Math.floor(ctx.sampleRate * (0.004 + Math.random() * 0.01));
        for (let i = 0; i < dur && at + i < len; i++) {
          const env = Math.exp(-i / (dur * 0.25));
          d[at + i] += amp * env * Math.sin((2 * Math.PI * freq * i) / ctx.sampleRate);
        }
      }
    }
    return buf;
  }

  // distance 0 é em cima, 1 é longe. Perto vem o estalo seco; longe só o
  // ronco grave, mais tarde e abafado, como na vida real.
  thunder(distance = 0.5) {
    if (!this.enabled) return;
    const ctx = this.ctx;
    const t = ctx.currentTime + 0.2 + distance * 3;
    const pan = ctx.createStereoPanner();
    pan.pan.value = Math.random() * 1.6 - 0.8;
    pan.connect(this.master);
    pan.connect(this.verb);

    if (distance < 0.45) {
      const crack = ctx.createBufferSource();
      crack.buffer = this.brown;
      crack.playbackRate.value = 1.8;
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = 500;
      const cg = ctx.createGain();
      cg.gain.setValueAtTime(0, t);
      cg.gain.linearRampToValueAtTime(1.4 * (1 - distance * 2), t + 0.01);
      cg.gain.exponentialRampToValueAtTime(0.001, t + 0.6);
      crack.connect(hp).connect(cg).connect(pan);
      crack.start(t, Math.random() * 3);
      crack.stop(t + 0.7);
    }

    const src = ctx.createBufferSource();
    src.buffer = this.brown;
    src.playbackRate.value = 0.35;
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    const top = 1400 - distance * 1000;
    f.frequency.setValueAtTime(top, t);
    f.frequency.exponentialRampToValueAtTime(90, t + 4.5);
    const g = ctx.createGain();
    const peak = 1.6 * (1 - distance * 0.6);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(peak, t + 0.05 + distance * 0.4);
    // Dois ou três rolos do ronco, como o som batendo nas nuvens.
    const rolls = 2 + Math.floor(Math.random() * 2);
    let at = t;
    for (let i = 1; i <= rolls; i++) {
      at += 0.9 + Math.random() * 0.6;
      g.gain.linearRampToValueAtTime(peak * (0.35 + Math.random() * 0.25) / i, at - 0.2);
      g.gain.linearRampToValueAtTime(peak * (0.7 - i * 0.12), at);
    }
    g.gain.exponentialRampToValueAtTime(0.001, t + 6);
    src.connect(f).connect(g).connect(pan);
    src.start(t, Math.random() * 3);
    src.stop(t + 6.5);
    // Abaixa o mar e o vento um instante quando o trovão chega.
    this.duck = Math.max(this.duck || 0, 0.5 * (1 - distance));
    this.duckAt = t;
  }

  // shoreProximity: 0 longe da praia, 1 em cima dela.
  // surfPan: -1 a praia está à esquerda, 1 à direita. rain: 0 a 1.
  update(dt, { shoreProximity, wind, storm, height, surfPan = 0, rain = 0 }) {
    if (!this.ctx || !this.enabled) return;
    const now = this.ctx.currentTime;
    let duck = 1;
    if (this.duck && now >= this.duckAt) {
      duck = 1 - this.duck;
      this.duck = Math.max(0, this.duck - dt * 0.4);
    }
    this.surfPhase += dt;
    const wave = Math.pow(0.5 + 0.5 * Math.sin(this.surfPhase * 0.75), 3);
    const swell = 0.25 + 0.75 * wave;
    const nearSurf = shoreProximity * (0.4 + 0.6 * Math.min(wind / 15, 1) + storm * 0.5);
    const openSea = 0.12 + Math.min(wind / 25, 1) * 0.25;
    const altitude = 1 / (1 + Math.max(height, 0) / 150);
    const surf = (nearSurf * swell + openSea) * altitude;
    this.surfGain.gain.setTargetAtTime(surf * 0.9 * duck, now, 0.15);
    this.surfPan.pan.setTargetAtTime(Math.max(-0.85, Math.min(0.85, surfPan)), now, 0.25);
    this.surfFilter.frequency.setTargetAtTime(350 + 900 * wave * shoreProximity, now, 0.2);
    this.hissGain.gain.setTargetAtTime(nearSurf * wave * 0.12 * altitude, now, 0.1);
    const gust = 0.6 + 0.4 * Math.sin(this.surfPhase * 0.31) * Math.sin(this.surfPhase * 0.17);
    this.windGain.gain.setTargetAtTime((Math.min(wind / 25, 1) * 0.35 + storm * 0.4) * gust * duck, now, 0.4);
    // Chuva: mais forte perto do chão; do alto vira um chiado distante.
    const near = 0.35 + 0.65 * altitude;
    this.rainGain.gain.setTargetAtTime(rain * 0.22 * near, now, 0.5);
    this.dropGain.gain.setTargetAtTime(rain * 0.3 * near * near, now, 0.5);
    this.rainShelf.frequency.setTargetAtTime(3500 + 6500 * near, now, 0.5);
    this.windFilter.frequency.setTargetAtTime(250 + wind * 25 * gust, now, 0.4);
  }
}
