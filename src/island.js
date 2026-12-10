// Gera a ilha: relevo suave, praias largas, uma enseada para a vila e um
// promontório baixo para o farol. Também calcula a distância até a costa,
// usada pelas ondas que chegam à praia. Tudo é feito na hora, sem downloads.

import { rng, smoothstep, clamp } from './math.js';

export const TERRAIN_EXTENT = 2400; // metros cobertos pelo mapa de dados
export const TERRAIN_RES = 1024;

// Ângulos (em radianos, a partir do eixo +X, sentido de +Z) dos lugares da ilha.
export const BAY_ANGLE = 0.78; // enseada da vila, a sudeste
export const HEADLAND_ANGLE = -0.42; // ponta do farol, a leste

// Ruído de gradiente (Perlin) 2D com semente: suave, sem o "quadriculado" do ruído de valor.
function makePerlin(seed) {
  const rand = rng(seed);
  const perm = new Uint8Array(512);
  const p = new Uint8Array(256);
  for (let i = 0; i < 256; i++) p[i] = i;
  for (let i = 255; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [p[i], p[j]] = [p[j], p[i]];
  }
  for (let i = 0; i < 512; i++) perm[i] = p[i & 255];
  const gx = new Float32Array(256);
  const gy = new Float32Array(256);
  for (let i = 0; i < 256; i++) {
    const a = rand() * Math.PI * 2;
    gx[i] = Math.cos(a);
    gy[i] = Math.sin(a);
  }
  const fade = (t) => t * t * t * (t * (t * 6 - 15) + 10);
  return (x, y) => {
    const xi = Math.floor(x);
    const yi = Math.floor(y);
    const xf = x - xi;
    const yf = y - yi;
    const X = xi & 255;
    const Y = yi & 255;
    const g = (ix, iy, dx, dy) => {
      const h = perm[perm[ix] + iy];
      return gx[h] * dx + gy[h] * dy;
    };
    const n00 = g(X, Y, xf, yf);
    const n10 = g(X + 1, Y, xf - 1, yf);
    const n01 = g(X, Y + 1, xf, yf - 1);
    const n11 = g(X + 1, Y + 1, xf - 1, yf - 1);
    const u = fade(xf);
    const v = fade(yf);
    const a = n00 + (n10 - n00) * u;
    const b = n01 + (n11 - n01) * u;
    return a + (b - a) * v; // aproximadamente em [-0,7, 0,7]
  };
}

function fbm(noise, x, y, octaves) {
  let s = 0;
  let a = 0.5;
  let f = 1;
  for (let i = 0; i < octaves; i++) {
    s += a * noise(x * f + i * 19.1, y * f - i * 7.7);
    f *= 2.0;
    a *= 0.5;
  }
  return s;
}

// Diferença angular em (-π, π].
export function angleDiff(a, b) {
  let d = a - b;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d <= -Math.PI) d += Math.PI * 2;
  return d;
}

export function makeShape(seed = 11) {
  const noise = makePerlin(seed);
  const bump = (theta, center, width) => {
    const d = angleDiff(theta, center) / width;
    return Math.exp(-d * d);
  };

  // Raio da costa em cada direção.
  const coastRadius = (theta) => {
    const c = Math.cos(theta);
    const s = Math.sin(theta);
    let r = 430
      + 55 * Math.cos(2 * theta - 0.7)
      + 30 * Math.sin(3 * theta + 1.3)
      + 40 * fbm(noise, c * 1.3 + 3, s * 1.3 + 3, 3);
    r -= 125 * bump(theta, BAY_ANGLE, 0.3); // enseada
    r += 105 * bump(theta, HEADLAND_ANGLE, 0.14); // ponta do farol
    return r;
  };

  const height = (x, z) => {
    const r = Math.hypot(x, z);
    const theta = Math.atan2(z, x);
    const R = coastRadius(theta);
    const inland = R - r; // metros terra adentro, medidos na direção do centro
    // Perto do centro todas as direções se encontram: os efeitos por ângulo somem ali.
    const radial = smoothstep(60, 260, r);
    const bay = bump(theta, BAY_ANGLE, 0.38) * radial;
    const head = bump(theta, HEADLAND_ANGLE, 0.2) * radial;

    if (inland < 0) {
      // Fundo de areia: raso e claro perto da praia, descendo devagar.
      const off = -inland;
      const shelf = 1.2 * smoothstep(0, 12, off) + 9 * smoothstep(0, 140, off) + 50 * smoothstep(90, 800, off);
      const ripple = 0.6 * fbm(noise, x / 70, z / 70, 3);
      return -(shelf * (1 - 0.35 * bay) + ripple * smoothstep(0, 60, off));
    }

    // Praia: sobe devagar até ~2,5 m ao longo de uns 40 m (mais curta na ponta rochosa).
    const beachWidth = 42 - 30 * head;
    const beach = 2.5 * smoothstep(0, beachWidth, inland);

    // Morros baixos e arredondados no interior.
    const hillHeight = (34 + 16 * fbm(noise, x / 380, z / 380, 2)) * (1 - 0.5 * bay);
    // Usa a fração do raio (e não metros) para o centro da ilha não ficar com uma "costura".
    const land = 1 - r / R;
    const hills = hillHeight * Math.pow(smoothstep(0.05, 0.8, land), 1.5) * smoothstep(beachWidth * 0.5, beachWidth * 2, inland);
    const roll = 1.6 * fbm(noise, x / 110, z / 110, 3) * smoothstep(20, 90, inland);

    // Colina do farol, perto da ponta.
    const tipR = coastRadius(HEADLAND_ANGLE);
    const kx = x - Math.cos(HEADLAND_ANGLE) * (tipR - 70);
    const kz = z - Math.sin(HEADLAND_ANGLE) * (tipR - 70);
    const knoll = 18 * Math.exp(-(kx * kx + kz * kz) / (80 * 80)) * smoothstep(4, 60, inland);

    return beach + hills + roll + knoll;
  };

  return { height, coastRadius, noise };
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

// Desfoque de caixa separável, feito no lugar (usado para suavizar o gradiente).
function boxBlur(arr, n, radius) {
  const tmp = new Float32Array(n * n);
  const w = 1 / (2 * radius + 1);
  for (let j = 0; j < n; j++) {
    const row = j * n;
    let acc = 0;
    for (let i = -radius; i <= radius; i++) acc += arr[row + clamp(i, 0, n - 1)];
    for (let i = 0; i < n; i++) {
      tmp[row + i] = acc * w;
      acc += arr[row + Math.min(i + radius + 1, n - 1)] - arr[row + Math.max(i - radius, 0)];
    }
  }
  for (let i = 0; i < n; i++) {
    let acc = 0;
    for (let j = -radius; j <= radius; j++) acc += tmp[clamp(j, 0, n - 1) * n + i];
    for (let j = 0; j < n; j++) {
      arr[j * n + i] = acc * w;
      acc += tmp[Math.min(j + radius + 1, n - 1) * n + i] - tmp[Math.max(j - radius, 0) * n + i];
    }
  }
}

export function generateIsland(seed = 11) {
  const n = TERRAIN_RES;
  const cell = TERRAIN_EXTENT / n;
  const shape = makeShape(seed);
  const height = new Float32Array(n * n);
  for (let j = 0; j < n; j++) {
    const z = (j + 0.5) * cell - TERRAIN_EXTENT / 2;
    for (let i = 0; i < n; i++) {
      const x = (i + 0.5) * cell - TERRAIN_EXTENT / 2;
      height[j * n + i] = shape.height(x, z);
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
  const gx = new Float32Array(n * n);
  const gz = new Float32Array(n * n);
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      gx[j * n + i] = dist[j * n + Math.min(i + 1, n - 1)] - dist[j * n + Math.max(i - 1, 0)];
      gz[j * n + i] = dist[Math.min(j + 1, n - 1) * n + i] - dist[Math.max(j - 1, 0) * n + i];
    }
  }
  boxBlur(gx, n, 6);
  boxBlur(gz, n, 6);
  boxBlur(gx, n, 6);
  boxBlur(gz, n, 6);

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

  // O farol fica no alto da colina perto da ponta.
  const tipR = shape.coastRadius(HEADLAND_ANGLE);
  const cx = Math.cos(HEADLAND_ANGLE) * (tipR - 70);
  const cz = Math.sin(HEADLAND_ANGLE) * (tipR - 70);
  let best = { h: -Infinity, x: cx, z: cz };
  for (let dz = -50; dz <= 50; dz += 2) {
    for (let dx = -50; dx <= 50; dx += 2) {
      const x = cx + dx;
      const z = cz + dz;
      const h = heightAt(x, z);
      if (distanceAt(x, z) < -18 && h > best.h) best = { h, x, z };
    }
  }

  return {
    height, dist, gx, gz,
    heightAt, distanceAt,
    shape,
    lighthouse: [best.x, best.h, best.z],
    res: n,
    extent: TERRAIN_EXTENT,
    cell,
  };
}

// Junta altura, distância e direção para o mar numa textura RGBA (float).
export function packTerrain(island) {
  const { height, dist, gx, gz, res } = island;
  const data = new Float32Array(res * res * 4);
  for (let i = 0; i < res * res; i++) {
    const l = Math.hypot(gx[i], gz[i]) || 1;
    data[i * 4] = height[i];
    data[i * 4 + 1] = dist[i];
    data[i * 4 + 2] = gx[i] / l;
    data[i * 4 + 3] = gz[i] / l;
  }
  return data;
}
