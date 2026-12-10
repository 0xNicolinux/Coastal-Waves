// Gera a ilha (mapa de altura), a distância até a costa e a posição do farol.
// Tudo é calculado na hora, sem arquivos de textura ou modelos para baixar.

import { rng, smoothstep } from './math.js';

export const TERRAIN_EXTENT = 2400; // metros cobertos pelo mapa de dados
export const TERRAIN_RES = 512;

function makeValueNoise(seed) {
  const rand = rng(seed);
  const size = 256;
  const table = new Float32Array(size * size);
  for (let i = 0; i < table.length; i++) table[i] = rand();
  const at = (x, y) => table[((y & 255) << 8) | (x & 255)];
  return (x, y) => {
    const xi = Math.floor(x);
    const yi = Math.floor(y);
    const xf = x - xi;
    const yf = y - yi;
    const u = xf * xf * (3 - 2 * xf);
    const v = yf * yf * (3 - 2 * yf);
    const a = at(xi, yi);
    const b = at(xi + 1, yi);
    const c = at(xi, yi + 1);
    const d = at(xi + 1, yi + 1);
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
  };
}

function fbm(noise, x, y, octaves = 5) {
  let s = 0;
  let a = 0.5;
  let f = 1;
  for (let i = 0; i < octaves; i++) {
    s += a * noise(x * f + i * 31.7, y * f - i * 17.3);
    f *= 2.07;
    a *= 0.5;
  }
  return s;
}

// Ponto do promontório onde fica o farol.
const HEADLAND = [330, -150];

function islandHeight(x, z, noise) {
  const r = Math.hypot(x, z * 1.22);
  const ang = Math.atan2(z, x);
  const coastNoise = fbm(noise, Math.cos(ang) * 1.7 + 5, Math.sin(ang) * 1.7 + 5, 4);
  const coastR = 300 * (0.78 + 0.55 * coastNoise);
  let land = 1 - r / coastR;

  // Promontório rochoso a leste, com encosta íngreme.
  const hx = x - HEADLAND[0];
  const hz = z - HEADLAND[1];
  const hd = Math.hypot(hx, hz);
  const head = Math.exp(-(hd * hd) / (95 * 95));
  land = Math.max(land, 0.9 - hd / 115);

  const detail = fbm(noise, x * 0.006, z * 0.006, 5);
  if (land > 0) {
    // Praia suave perto da água, morros no interior.
    const beach = smoothstep(0, 0.12, land);
    const hills = 70 * Math.pow(land, 1.25) * (0.55 + 0.9 * detail);
    const cliff = head * 26 * smoothstep(0.02, 0.2, land);
    return 2.2 * beach + hills * beach + cliff;
  }
  // Fundo do mar: plataforma rasa perto da costa que afunda aos poucos.
  const off = -land;
  const shelf = 1.2 + 9 * smoothstep(0, 0.25, off) + 50 * smoothstep(0.15, 1.6, off);
  return -shelf * (0.9 + 0.2 * detail);
}

// Transformada de distância euclidiana exata (Felzenszwalb & Huttenlocher).
function edt1d(f, n, d, v, z) {
  let k = 0;
  v[0] = 0;
  z[0] = -Infinity;
  z[1] = Infinity;
  for (let q = 1; q < n; q++) {
    let s = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
    while (s <= z[k]) {
      k--;
      s = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
    }
    k++;
    v[k] = q;
    z[k] = s;
    z[k + 1] = Infinity;
  }
  k = 0;
  for (let q = 0; q < n; q++) {
    while (z[k + 1] < q) k++;
    d[q] = (q - v[k]) * (q - v[k]) + f[v[k]];
  }
}

function edt2d(mask, n) {
  const INF = 1e20;
  const grid = new Float64Array(n * n);
  for (let i = 0; i < n * n; i++) grid[i] = mask[i] ? 0 : INF;
  const f = new Float64Array(n);
  const d = new Float64Array(n);
  const v = new Int32Array(n);
  const z = new Float64Array(n + 1);
  for (let x = 0; x < n; x++) {
    for (let y = 0; y < n; y++) f[y] = grid[y * n + x];
    edt1d(f, n, d, v, z);
    for (let y = 0; y < n; y++) grid[y * n + x] = d[y];
  }
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) f[x] = grid[y * n + x];
    edt1d(f, n, d, v, z);
    for (let x = 0; x < n; x++) grid[y * n + x] = Math.sqrt(d[x]);
  }
  return grid;
}

export function generateIsland(seed = 7) {
  const n = TERRAIN_RES;
  const cell = TERRAIN_EXTENT / n;
  const noise = makeValueNoise(seed);
  const height = new Float32Array(n * n);
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const x = (i + 0.5) * cell - TERRAIN_EXTENT / 2;
      const z = (j + 0.5) * cell - TERRAIN_EXTENT / 2;
      height[j * n + i] = islandHeight(x, z, noise);
    }
  }

  // Distância com sinal até a linha da costa: positiva no mar, negativa em terra.
  const land = new Uint8Array(n * n);
  const water = new Uint8Array(n * n);
  for (let i = 0; i < n * n; i++) {
    land[i] = height[i] > 0 ? 1 : 0;
    water[i] = land[i] ? 0 : 1;
  }
  const toLand = edt2d(land, n);
  const toWater = edt2d(water, n);
  const dist = new Float32Array(n * n);
  for (let i = 0; i < n * n; i++) {
    dist[i] = (land[i] ? -(toWater[i] - 0.5) : toLand[i] - 0.5) * cell;
  }

  // Gradiente suavizado da distância: aponta da costa para o mar.
  let gx = new Float32Array(n * n);
  let gz = new Float32Array(n * n);
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const l = dist[j * n + Math.max(i - 1, 0)];
      const r = dist[j * n + Math.min(i + 1, n - 1)];
      const b = dist[Math.max(j - 1, 0) * n + i];
      const t = dist[Math.min(j + 1, n - 1) * n + i];
      gx[j * n + i] = r - l;
      gz[j * n + i] = t - b;
    }
  }
  for (let pass = 0; pass < 6; pass++) {
    const nx = new Float32Array(n * n);
    const nz = new Float32Array(n * n);
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) {
        let sx = 0;
        let sz = 0;
        for (let dj = -1; dj <= 1; dj++) {
          for (let di = -1; di <= 1; di++) {
            const ii = Math.min(n - 1, Math.max(0, i + di));
            const jj = Math.min(n - 1, Math.max(0, j + dj));
            sx += gx[jj * n + ii];
            sz += gz[jj * n + ii];
          }
        }
        nx[j * n + i] = sx;
        nz[j * n + i] = sz;
      }
    }
    gx = nx;
    gz = nz;
  }

  const data = new Float32Array(n * n * 4);
  for (let i = 0; i < n * n; i++) {
    const l = Math.hypot(gx[i], gz[i]) || 1;
    data[i * 4] = height[i];
    data[i * 4 + 1] = dist[i];
    data[i * 4 + 2] = gx[i] / l;
    data[i * 4 + 3] = gz[i] / l;
  }

  const sample = (arr, x, z) => {
    const fx = (x + TERRAIN_EXTENT / 2) / cell - 0.5;
    const fz = (z + TERRAIN_EXTENT / 2) / cell - 0.5;
    const i = Math.floor(fx);
    const j = Math.floor(fz);
    if (i < 0 || j < 0 || i >= n - 1 || j >= n - 1) return null;
    const tx = fx - i;
    const tz = fz - j;
    const a = arr[j * n + i];
    const b = arr[j * n + i + 1];
    const c = arr[(j + 1) * n + i];
    const d = arr[(j + 1) * n + i + 1];
    return (a * (1 - tx) + b * tx) * (1 - tz) + (c * (1 - tx) + d * tx) * tz;
  };
  const heightAt = (x, z) => sample(height, x, z) ?? -60;
  const distanceAt = (x, z) => sample(dist, x, z) ?? 2000;

  // O farol fica no ponto mais alto do promontório.
  let best = { h: -Infinity, x: HEADLAND[0], z: HEADLAND[1] };
  for (let dz = -70; dz <= 70; dz += 5) {
    for (let dx = -70; dx <= 70; dx += 5) {
      const x = HEADLAND[0] + dx;
      const z = HEADLAND[1] + dz;
      const h = heightAt(x, z);
      if (distanceAt(x, z) < -14 && h > best.h) best = { h, x, z };
    }
  }
  const lighthouse = [best.x, best.h, best.z];

  return { data, heightAt, distanceAt, lighthouse, res: n, extent: TERRAIN_EXTENT };
}
