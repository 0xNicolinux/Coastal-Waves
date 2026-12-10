// Simulação do mar aberto por FFT (método de Tessendorf) em várias escalas.
//
// Cada "cascata" simula um pedaço de mar de L metros que se repete no espaço.
// Juntando três tamanhos diferentes (ondulações longas, médias e marolas),
// o mar fica rico em detalhes sem repetição visível.

import { Program, createTexture, createFramebuffer, createFullscreenTriangle } from './gl.js';
import { rng, gaussianPair } from './math.js';

const G = 9.81;
const LOOP_PERIOD = 400; // segundos até o padrão se repetir exatamente

const VS_FULLSCREEN = `#version 300 es
in vec2 a_position;
void main() { gl_Position = vec4(a_position, 0.0, 1.0); }
`;

// Evolui o espectro no tempo e monta 4 sinais complexos empacotados em 2 texturas.
const FS_EVOLVE = `#version 300 es
precision highp float;
uniform sampler2D u_h0;
uniform float u_time;
uniform float u_size;
uniform float u_length;
uniform float u_choppy;
layout(location = 0) out vec4 o_fft0;
layout(location = 1) out vec4 o_fft1;

const float PI = 3.14159265359;

vec2 cmul(vec2 a, vec2 b) { return vec2(a.x * b.x - a.y * b.y, a.x * b.y + a.y * b.x); }
vec2 timesI(vec2 c) { return vec2(-c.y, c.x); }

void main() {
  ivec2 coord = ivec2(gl_FragCoord.xy);
  vec2 nm = vec2(coord);
  nm -= u_size * step(u_size * 0.5, nm);
  vec2 k = 2.0 * PI * nm / u_length;
  float kl = length(k);
  float w0 = 2.0 * PI / ${LOOP_PERIOD.toFixed(1)};
  float w = floor(sqrt(9.81 * kl) / w0) * w0;

  vec4 h0 = texelFetch(u_h0, coord, 0);
  vec2 e = vec2(cos(w * u_time), sin(w * u_time));
  // e^{-iwt} no termo de k faz a onda andar no sentido de k (a favor do vento).
  vec2 h = cmul(h0.xy, vec2(e.x, -e.y)) + cmul(h0.zw, e);

  float invK = kl > 1e-6 ? 1.0 / kl : 0.0;
  vec2 kn = k * invK;

  // Deslocamento horizontal (cristas mais pontudas) e suas derivadas.
  vec2 dx = cmul(vec2(0.0, kn.x), h) * u_choppy;
  vec2 dz = cmul(vec2(0.0, kn.y), h) * u_choppy;
  vec2 dhdx = cmul(vec2(0.0, k.x), h);
  vec2 dhdz = cmul(vec2(0.0, k.y), h);
  vec2 dxdx = -h * (k.x * k.x * invK) * u_choppy;
  vec2 dzdz = -h * (k.y * k.y * invK) * u_choppy;
  vec2 dxdz = -h * (k.x * k.y * invK) * u_choppy;

  // Dois campos reais por canal complexo: a + i*b.
  o_fft0 = vec4(dx + timesI(h), dz + timesI(dxdz));
  o_fft1 = vec4(dhdx + timesI(dhdz), dxdx + timesI(dzdz));
}
`;

// Um passo da FFT inversa de Stockham (radix 2), nas linhas ou nas colunas.
const FS_FFT = `#version 300 es
precision highp float;
uniform sampler2D u_in0;
uniform sampler2D u_in1;
uniform float u_size;
uniform float u_subSize;
uniform int u_horizontal;
layout(location = 0) out vec4 o_out0;
layout(location = 1) out vec4 o_out1;

const float PI = 3.14159265359;
vec2 cmul(vec2 a, vec2 b) { return vec2(a.x * b.x - a.y * b.y, a.x * b.y + a.y * b.x); }

void main() {
  ivec2 coord = ivec2(gl_FragCoord.xy);
  float index = float(u_horizontal == 1 ? coord.x : coord.y);
  float halfSub = u_subSize * 0.5;
  float evenIndex = floor(index / u_subSize) * halfSub + mod(index, halfSub);
  float oddIndex = evenIndex + u_size * 0.5;
  ivec2 ce = u_horizontal == 1 ? ivec2(int(evenIndex), coord.y) : ivec2(coord.x, int(evenIndex));
  ivec2 co = u_horizontal == 1 ? ivec2(int(oddIndex), coord.y) : ivec2(coord.x, int(oddIndex));
  float arg = 2.0 * PI * index / u_subSize;
  vec2 tw = vec2(cos(arg), sin(arg));
  vec4 e0 = texelFetch(u_in0, ce, 0);
  vec4 d0 = texelFetch(u_in0, co, 0);
  vec4 e1 = texelFetch(u_in1, ce, 0);
  vec4 d1 = texelFetch(u_in1, co, 0);
  o_out0 = vec4(e0.xy + cmul(tw, d0.xy), e0.zw + cmul(tw, d0.zw));
  o_out1 = vec4(e1.xy + cmul(tw, d1.xy), e1.zw + cmul(tw, d1.zw));
}
`;

// Desempacota o resultado e acumula espuma onde a superfície "dobra" (Jacobiano < 1).
const FS_COMBINE = `#version 300 es
precision highp float;
uniform sampler2D u_fft0;
uniform sampler2D u_fft1;
uniform sampler2D u_prevDisp;
uniform float u_dt;
uniform float u_foamBias;
uniform float u_foamDecay;
layout(location = 0) out vec4 o_disp;
layout(location = 1) out vec4 o_deriv;

void main() {
  ivec2 coord = ivec2(gl_FragCoord.xy);
  vec4 a = texelFetch(u_fft0, coord, 0);
  vec4 b = texelFetch(u_fft1, coord, 0);
  float dx = a.x, h = a.y, dz = a.z, dxdz = a.w;
  float dhdx = b.x, dhdz = b.y, dxdx = b.z, dzdz = b.w;
  float jacobian = (1.0 + dxdx) * (1.0 + dzdz) - dxdz * dxdz;
  float prevFoam = texelFetch(u_prevDisp, coord, 0).w;
  float newFoam = clamp((u_foamBias - jacobian) * 2.0, 0.0, 1.0);
  float foam = max(prevFoam * exp(-u_dt * u_foamDecay), newFoam);
  o_disp = vec4(dx, h, dz, foam);
  o_deriv = vec4(dhdx, dhdz, dxdx, dzdz);
}
`;

// Espectro JONSWAP com espalhamento direcional.
function jonswap(omega, windSpeed, fetch) {
  const alpha = 0.076 * Math.pow((windSpeed * windSpeed) / (fetch * G), 0.22);
  const wp = 22 * Math.pow((G * G) / (windSpeed * fetch), 1 / 3);
  const gamma = 3.3;
  const sigma = omega <= wp ? 0.07 : 0.09;
  const r = Math.exp(-((omega - wp) ** 2) / (2 * sigma * sigma * wp * wp));
  return (alpha * G * G / omega ** 5) * Math.exp(-1.25 * (wp / omega) ** 4) * gamma ** r;
}

function directional(theta, windAngle, swell) {
  let d = theta - windAngle;
  d = Math.atan2(Math.sin(d), Math.cos(d));
  // Ondas a favor do vento dominam; um pouco de energia vai para os lados.
  const s = 6 + 10 * swell;
  const c = Math.cos(d / 2);
  const spread = Math.pow(Math.abs(c), 2 * s);
  // Normalização aproximada do cos^2s(θ/2).
  const norm = Math.exp(lgamma(s + 1) * 2 - lgamma(2 * s + 1)) * Math.pow(2, 2 * s) / (2 * Math.PI);
  return spread * norm;
}

function lgamma(x) {
  // Aproximação de Stirling, suficiente para s >= 1.
  return (x - 0.5) * Math.log(x) - x + 0.5 * Math.log(2 * Math.PI) + 1 / (12 * x);
}

export class OceanFFT {
  constructor(gl, caps, { size = 256, cascades }) {
    this.gl = gl;
    this.size = size;
    this.cascadeDefs = cascades;
    this.time = 0;
    this.choppy = 1.0;

    const fftFormat = caps.floatRT && size > 128 ? gl.RGBA32F : gl.RGBA16F;
    this.fftFormat = fftFormat;

    this.triangle = createFullscreenTriangle(gl);
    this.evolveProg = new Program(gl, VS_FULLSCREEN, FS_EVOLVE, 'ocean.evolve');
    this.fftProg = new Program(gl, VS_FULLSCREEN, FS_FFT, 'ocean.fft');
    this.combineProg = new Program(gl, VS_FULLSCREEN, FS_COMBINE, 'ocean.combine');

    const nearest = { width: size, height: size, filter: gl.NEAREST, wrap: gl.REPEAT };
    this.cascades = cascades.map((def) => {
      const h0 = createTexture(gl, { ...nearest, internalFormat: gl.RGBA32F, type: gl.FLOAT });
      const pp = [0, 1].map(() => {
        const t0 = createTexture(gl, { ...nearest, internalFormat: fftFormat, type: gl.FLOAT });
        const t1 = createTexture(gl, { ...nearest, internalFormat: fftFormat, type: gl.FLOAT });
        return { t0, t1, fb: createFramebuffer(gl, [t0, t1]) };
      });
      const out = [0, 1].map(() => {
        const opts = { width: size, height: size, internalFormat: gl.RGBA16F, type: gl.FLOAT,
          filter: gl.LINEAR, wrap: gl.REPEAT, mipmaps: true,
          data: new Float32Array(size * size * 4) };
        const disp = createTexture(gl, opts);
        const deriv = createTexture(gl, opts);
        return { disp, deriv, fb: createFramebuffer(gl, [disp, deriv]) };
      });
      return { ...def, h0, pp, out, current: 0 };
    });
  }

  // Recalcula o espectro inicial (feito na CPU, só quando o vento muda).
  setWeather({ windSpeed, windAngle, swell = 0.3, seed = 1337 }) {
    const gl = this.gl;
    const N = this.size;
    const fetch = 120000; // pista de vento em metros
    for (let c = 0; c < this.cascades.length; c++) {
      const cas = this.cascades[c];
      const rand = rng(seed + c * 7919);
      const L = cas.length;
      const dk = (2 * Math.PI) / L;
      const amp = new Float32Array(N * N * 2);
      for (let j = 0; j < N; j++) {
        for (let i = 0; i < N; i++) {
          const [g1, g2] = gaussianPair(rand);
          const n = i < N / 2 ? i : i - N;
          const m = j < N / 2 ? j : j - N;
          const kx = n * dk;
          const kz = m * dk;
          const k = Math.hypot(kx, kz);
          let a = 0;
          if (k >= cas.kMin && k < cas.kMax && k > 1e-6) {
            const omega = Math.sqrt(G * k);
            const dOmegaDk = G / (2 * omega);
            const theta = Math.atan2(kz, kx);
            const s = jonswap(omega, windSpeed, fetch) * directional(theta, windAngle, swell) * dOmegaDk / k;
            // Atenua ondinhas muito curtas para evitar serrilhado.
            const damp = Math.exp(-(k * k) * 0.0004);
            a = Math.sqrt((s * dk * dk) / 2) * damp;
          }
          const idx = (j * N + i) * 2;
          amp[idx] = (g1 * a) / Math.SQRT2;
          amp[idx + 1] = (g2 * a) / Math.SQRT2;
        }
      }
      const data = new Float32Array(N * N * 4);
      for (let j = 0; j < N; j++) {
        for (let i = 0; i < N; i++) {
          const idx = (j * N + i) * 2;
          const mi = (N - i) % N;
          const mj = (N - j) % N;
          const midx = (mj * N + mi) * 2;
          const o = (j * N + i) * 4;
          data[o] = amp[idx];
          data[o + 1] = amp[idx + 1];
          data[o + 2] = amp[midx]; // conj(h0(-k))
          data[o + 3] = -amp[midx + 1];
        }
      }
      gl.bindTexture(gl.TEXTURE_2D, cas.h0);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, N, N, gl.RGBA, gl.FLOAT, data);
    }
  }

  update(dt) {
    const gl = this.gl;
    this.time = (this.time + dt) % LOOP_PERIOD;
    const N = this.size;
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);
    gl.viewport(0, 0, N, N);

    for (const cas of this.cascades) {
      // 1) evolução no tempo
      let src = cas.pp[0];
      let dst = cas.pp[1];
      gl.bindFramebuffer(gl.FRAMEBUFFER, src.fb);
      this.evolveProg.use().set({
        u_h0: cas.h0, u_time: this.time, u_size: N, u_length: cas.length, u_choppy: this.choppy,
      });
      this.triangle.draw();

      // 2) FFT inversa: linhas e depois colunas
      this.fftProg.use();
      for (let horizontal = 1; horizontal >= 0; horizontal--) {
        for (let sub = 2; sub <= N; sub *= 2) {
          gl.bindFramebuffer(gl.FRAMEBUFFER, dst.fb);
          this.fftProg.use().set({
            u_in0: src.t0, u_in1: src.t1, u_size: N, u_subSize: sub, u_horizontal: horizontal,
          });
          this.triangle.draw();
          [src, dst] = [dst, src];
        }
      }

      // 3) desempacota e acumula espuma
      const prev = cas.out[cas.current];
      const next = cas.out[1 - cas.current];
      gl.bindFramebuffer(gl.FRAMEBUFFER, next.fb);
      this.combineProg.use().set({
        u_fft0: src.t0, u_fft1: src.t1, u_prevDisp: prev.disp,
        u_dt: dt, u_foamBias: cas.foamBias, u_foamDecay: cas.foamDecay,
      });
      this.triangle.draw();
      cas.current = 1 - cas.current;

      gl.bindTexture(gl.TEXTURE_2D, next.disp);
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.bindTexture(gl.TEXTURE_2D, next.deriv);
      gl.generateMipmap(gl.TEXTURE_2D);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  textures() {
    return this.cascades.map((c) => ({
      disp: c.out[c.current].disp,
      deriv: c.out[c.current].deriv,
      length: c.length,
    }));
  }
}

// Divide o espectro entre as três escalas sem contar a mesma onda duas vezes.
export function defaultCascades() {
  const L = [320, 48, 9];
  const boundary = (l) => (2 * Math.PI / l) * 6;
  return [
    { length: L[0], kMin: 0.0001, kMax: boundary(L[1]), foamBias: 0.85, foamDecay: 0.35 },
    { length: L[1], kMin: boundary(L[1]), kMax: boundary(L[2]), foamBias: 0.75, foamDecay: 0.6 },
    { length: L[2], kMin: boundary(L[2]), kMax: 1e9, foamBias: 0.6, foamDecay: 1.2 },
  ];
}
