// Ruído 3D que se repete sem emendas, usado para dar forma às nuvens.
// Canal R: forma grande (Perlin misturado com Worley, o "algodão" das nuvens).
// Canal G: detalhe (Worley em três escalas), que corrói as bordas.
// Canal B: Perlin simples, para variação.

import { rng } from './math.js';

function makePerlin(period, rand) {
  const grads = new Float32Array(period * period * period * 3);
  for (let i = 0; i < period ** 3; i++) {
    let x, y, z, l;
    do {
      x = rand() * 2 - 1;
      y = rand() * 2 - 1;
      z = rand() * 2 - 1;
      l = x * x + y * y + z * z;
    } while (l > 1 || l < 1e-4);
    l = Math.sqrt(l);
    grads[i * 3] = x / l;
    grads[i * 3 + 1] = y / l;
    grads[i * 3 + 2] = z / l;
  }
  const fade = (t) => t * t * t * (t * (t * 6 - 15) + 10);
  const P = period;
  return (x, y, z) => {
    const xi = Math.floor(x);
    const yi = Math.floor(y);
    const zi = Math.floor(z);
    const xf = x - xi;
    const yf = y - yi;
    const zf = z - zi;
    const u = fade(xf);
    const v = fade(yf);
    const w = fade(zf);
    let result = 0;
    for (let c = 0; c < 8; c++) {
      const dx = c & 1;
      const dy = (c >> 1) & 1;
      const dz = (c >> 2) & 1;
      const gi = ((((xi + dx) % P + P) % P) + (((yi + dy) % P + P) % P) * P + (((zi + dz) % P + P) % P) * P * P) * 3;
      const d = grads[gi] * (xf - dx) + grads[gi + 1] * (yf - dy) + grads[gi + 2] * (zf - dz);
      result += d * (dx ? u : 1 - u) * (dy ? v : 1 - v) * (dz ? w : 1 - w);
    }
    return result; // aprox. -1..1
  };
}

function makeWorley(cells, rand) {
  const pts = new Float32Array(cells ** 3 * 3);
  for (let i = 0; i < pts.length; i++) pts[i] = rand();
  const C = cells;
  return (x, y, z) => {
    // x, y, z em 0..1 (repete)
    const px = x * C;
    const py = y * C;
    const pz = z * C;
    const cx = Math.floor(px);
    const cy = Math.floor(py);
    const cz = Math.floor(pz);
    let best = 9;
    for (let k = -1; k <= 1; k++) {
      for (let j = -1; j <= 1; j++) {
        for (let i = -1; i <= 1; i++) {
          const ix = cx + i;
          const iy = cy + j;
          const iz = cz + k;
          const wi = (((ix % C) + C) % C) + (((iy % C) + C) % C) * C + (((iz % C) + C) % C) * C * C;
          const dx = ix + pts[wi * 3] - px;
          const dy = iy + pts[wi * 3 + 1] - py;
          const dz = iz + pts[wi * 3 + 2] - pz;
          const d = dx * dx + dy * dy + dz * dz;
          if (d < best) best = d;
        }
      }
    }
    return Math.min(Math.sqrt(best), 1);
  };
}

const remap = (v, a, b, c, d) => c + ((v - a) / (b - a)) * (d - c);

export function generateCloudNoise(size = 64, seed = 3) {
  const rand = rng(seed);
  const perlins = [4, 8, 16, 32].map((p) => makePerlin(p, rand));
  const worleys = [4, 8, 16, 32].map((c) => makeWorley(c, rand));
  const data = new Uint8Array(size * size * size * 4);
  for (let z = 0; z < size; z++) {
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const u = x / size;
        const v = y / size;
        const w = z / size;
        // Perlin em 4 oitavas
        let pn = 0;
        let amp = 0.5;
        for (let o = 0; o < 4; o++) {
          const f = 4 << o;
          pn += amp * perlins[o](u * f, v * f, w * f);
          amp *= 0.5;
        }
        pn = pn * 0.5 + 0.5;
        const wf = (o) => 1 - worleys[o](u, v, w);
        const worleyLow = wf(0) * 0.625 + wf(1) * 0.25 + wf(2) * 0.125;
        const worleyHigh = wf(1) * 0.625 + wf(2) * 0.25 + wf(3) * 0.125;
        // "Perlin-Worley": Perlin com as bordas arredondadas do Worley.
        const shape = Math.min(Math.max(remap(pn, worleyLow - 1, 1, 0, 1), 0), 1);
        const i = (x + y * size + z * size * size) * 4;
        data[i] = Math.round(shape * 255);
        data[i + 1] = Math.round(Math.min(Math.max(worleyHigh, 0), 1) * 255);
        data[i + 2] = Math.round(Math.min(Math.max(pn, 0), 1) * 255);
        data[i + 3] = 255;
      }
    }
  }
  // Estica cada canal para usar a faixa toda (0 a 255).
  for (let ch = 0; ch < 3; ch++) {
    let mn = 255;
    let mx = 0;
    for (let i = ch; i < data.length; i += 4) {
      if (data[i] < mn) mn = data[i];
      if (data[i] > mx) mx = data[i];
    }
    const k = 255 / Math.max(mx - mn, 1);
    for (let i = ch; i < data.length; i += 4) data[i] = Math.round((data[i] - mn) * k);
  }
  return { data, size };
}

export function createCloudNoiseTexture(gl, size = 64) {
  const { data } = generateCloudNoise(size);
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_3D, tex);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA8, size, size, size, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
  gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  for (const wrap of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T, gl.TEXTURE_WRAP_R]) {
    gl.texParameteri(gl.TEXTURE_3D, wrap, gl.REPEAT);
  }
  gl.generateMipmap(gl.TEXTURE_3D);
  return tex;
}
