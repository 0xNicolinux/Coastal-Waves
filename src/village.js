// A vila na enseada, o cais com barcos, coqueiros, árvores e o farol.
// Tudo vira uma única malha (cor e material por vértice) e uma textura de
// "uso do solo" que diz ao terreno onde há rua calçada, trilha e casas.
// Os modelos são feitos aqui mesmo, por código: são deste projeto e não
// dependem de arquivos de terceiros.

import { Builder, MAT, addLighthouse, norm } from './geometry.js';
import { BAY_ANGLE, angleDiff } from './island.js';
import { rng, smoothstep, clamp } from './math.js';

const WALL_COLORS = [
  [0.95, 0.93, 0.87], // branco
  [0.95, 0.93, 0.87],
  [0.93, 0.78, 0.38], // amarelo
  [0.47, 0.66, 0.82], // azul
  [0.88, 0.58, 0.56], // rosa
  [0.56, 0.74, 0.55], // verde
  [0.95, 0.66, 0.42], // laranja
  [0.83, 0.85, 0.9], // cinza claro
];
const ROOF_COLORS = [
  [0.62, 0.26, 0.15],
  [0.68, 0.3, 0.17],
  [0.55, 0.22, 0.13],
  [0.6, 0.33, 0.2],
];
const HULL_COLORS = [
  [0.75, 0.12, 0.1],
  [0.1, 0.35, 0.65],
  [0.95, 0.75, 0.2],
  [0.15, 0.55, 0.35],
  [0.92, 0.92, 0.9],
  [0.2, 0.5, 0.75],
];

// Rua da orla, fileiras de casas e ruas de trás, medidas em metros a partir da praia.
const STREETS = [
  [14, 21], // orla
  [33.5, 37.5], // rua de trás 1
  [49.5, 53.5], // rua de trás 2
];
const ROWS = [
  { center: 27.5, depth: 9, span: 0.36 },
  { center: 43.5, depth: 9, span: 0.32 },
  { center: 59.5, depth: 9, span: 0.24 },
];
const VILLAGE_SPAN = 0.38; // metade da largura da vila, em radianos
const PLAZA = { half: 0.055, inner: 21, outer: 52 };
const CHURCH_INLAND = 64;

export function buildProps(island, seed = 5) {
  const rand = rng(seed);
  const { shape, heightAt, distanceAt } = island;
  const b = new Builder();

  // Converte (ângulo, metros da praia para dentro) em posição no mapa.
  const coast = (theta) => shape.coastRadius(theta);
  const at = (theta, inland) => {
    const r = coast(theta) - inland;
    return [Math.cos(theta) * r, Math.sin(theta) * r];
  };
  // Ângulo de rotação para o +z local apontar para o mar na direção theta.
  const facingSea = (theta) => Math.atan2(Math.sin(theta), Math.cos(theta)) - Math.PI / 2;

  // Ruas transversais: a cada ~0,085 rad, exceto onde fica a praça.
  const crossStreets = [];
  for (let t = -VILLAGE_SPAN + 0.07; t < VILLAGE_SPAN; t += 0.085) {
    if (Math.abs(t) > PLAZA.half + 0.02) crossStreets.push(BAY_ANGLE + t);
  }
  const arcGap = (theta, center, inland, halfWidth) =>
    Math.abs(angleDiff(theta, center)) * (coast(theta) - inland) < halfWidth;

  const isStreet = (theta, inland) => {
    const dTheta = angleDiff(theta, BAY_ANGLE);
    if (Math.abs(dTheta) > VILLAGE_SPAN + 0.03) return false;
    for (const [a, c] of STREETS) if (inland > a && inland < c) return true;
    if (inland > 10 && inland < 70) {
      for (const t of crossStreets) if (arcGap(theta, t, inland, 2.4)) return true;
    }
    if (Math.abs(dTheta) < PLAZA.half && inland > PLAZA.inner && inland < PLAZA.outer) return true;
    return false;
  };

  // ------------------------------------------------------------------ casas
  const footprints = []; // [x, z, raio] para não pôr árvores em cima

  function house(theta, inland, width, depth, floors, wallColor, roofColor, houseSeed) {
    const [x, z] = at(theta, inland);
    const ang = facingSea(theta);
    // Altura do chão: o ponto mais alto da planta, para a casa não "afundar".
    const cos = Math.cos(ang);
    const sin = Math.sin(ang);
    let gMax = -Infinity;
    let gMin = Infinity;
    for (const [lx, lz] of [[-1, -1], [1, -1], [1, 1], [-1, 1], [0, 0]]) {
      const px = x + (lx * width / 2) * cos - (lz * depth / 2) * sin;
      const pz = z + (lx * width / 2) * sin + (lz * depth / 2) * cos;
      const g = heightAt(px, pz);
      gMax = Math.max(gMax, g);
      gMin = Math.min(gMin, g);
    }
    const floorY = gMax + 0.35;
    const wallH = floors * 3.1 + 0.3;
    b.setTransform(x, floorY, z, ang);
    b.color = wallColor;
    b.aux = houseSeed;
    const x0 = -width / 2;
    const x1 = width / 2;
    const z0 = -depth / 2;
    const z1 = depth / 2;
    b.box(x0, gMin - floorY - 1.0, z0, x1, wallH, z1, MAT.WALL, { vBase: 0, top: false });
    const peak = Math.min(depth * 0.32, 3.2);
    b.gable(x0, x1, z0, z1, wallH, peak, 0.45, MAT.WALL, 0, wallColor, roofColor);
    footprints.push([x, z, Math.hypot(width, depth) / 2 + 1.5]);
    b.setTransform();
  }

  for (let ri = 0; ri < ROWS.length; ri++) {
    const row = ROWS[ri];
    let t = -row.span;
    while (t < row.span) {
      const width = 6.5 + rand() * 3.5;
      const theta = BAY_ANGLE + t;
      const r = coast(theta) - row.center;
      const dt = (width + 1.2) / r;
      const mid = theta + dt / 2;
      const inPlaza = Math.abs(angleDiff(mid, BAY_ANGLE)) < PLAZA.half + 0.02 && row.center < PLAZA.outer + 8;
      const blocked = crossStreets.some((c) => arcGap(mid, c, row.center, width / 2 + 2.6));
      if (!inPlaza && !blocked && rand() > 0.06) {
        const floors = ri === 0 ? (rand() < 0.45 ? 2 : 1) : (rand() < 0.25 ? 2 : 1);
        const wall = WALL_COLORS[Math.floor(rand() * WALL_COLORS.length)];
        const roof = ROOF_COLORS[Math.floor(rand() * ROOF_COLORS.length)];
        house(mid, row.center, width, row.depth - rand() * 1.2, floors, wall, roof, rand());
        t += dt;
      } else {
        t += blocked ? 0.012 : dt;
      }
    }
  }

  // Igreja no fundo da praça, de frente para o mar.
  {
    const theta = BAY_ANGLE;
    const [x, z] = at(theta, CHURCH_INLAND);
    const ang = facingSea(theta);
    const g = Math.max(heightAt(x, z), heightAt(...at(theta, CHURCH_INLAND - 11)), heightAt(...at(theta, CHURCH_INLAND + 11)));
    const floorY = g + 0.6;
    const white = [0.96, 0.95, 0.9];
    const roof = [0.6, 0.26, 0.15];
    b.setTransform(x, floorY, z, ang);
    b.color = white;
    b.aux = 0.77;
    // nave
    b.box(-6, -4, -11, 6, 9, 11, MAT.WALL, { vBase: 0, top: false });
    // telhado com cumeeira no eixo z: gira 90° só a peça do telhado
    b.setTransform(x, floorY, z, ang + Math.PI / 2);
    b.gable(-11, 11, -6, 6, 9, 4.2, 0.5, MAT.WALL, 0, white, roof);
    // torre na frente
    b.setTransform(x, floorY, z, ang);
    b.box(-2.4, -4, 11, 2.4, 19, 15.8, MAT.WALL, { vBase: 0, top: false });
    b.color = roof;
    b.pyramid(-2.4, 2.4, 11, 15.8, 19, 5.5, 0.3);
    b.color = [0.25, 0.25, 0.27];
    b.box(-0.08, 24.4, 13.32, 0.08, 26.4, 13.48, MAT.METAL);
    b.box(-0.6, 25.6, 13.32, 0.6, 25.76, 13.48, MAT.METAL);
    b.setTransform();
    footprints.push([x, z, 16]);
  }

  // ------------------------------------------------------------------ cais e barcos
  const boats = [];
  {
    const theta = BAY_ANGLE + 0.11;
    const ang = facingSea(theta);
    const [x, z] = at(theta, 8);
    const length = 78;
    const deckY = 1.7;
    b.setTransform(x, 0, z, ang);
    b.color = [0.5, 0.38, 0.26];
    b.aux = 0;
    b.box(-1.8, deckY - 0.25, -6, 1.8, deckY, length, MAT.WOOD);
    // plataforma em T na ponta
    b.box(-9, deckY - 0.25, length - 6, 9, deckY, length, MAT.WOOD);
    b.color = [0.33, 0.25, 0.18];
    for (let s = 0; s <= length; s += 6) {
      for (const side of [-1.6, 1.6]) {
        const wx = x + side * Math.cos(ang) - s * Math.sin(ang);
        const wz = z + side * Math.sin(ang) + s * Math.cos(ang);
        const floor = Math.min(heightAt(wx, wz), 0) - 1;
        b.frustum(side, s, floor, deckY - 0.2, 0.18, 0.16, 6, MAT.WOOD);
      }
    }
    for (const side of [-8.5, 8.5]) b.frustum(side, length - 3, -8, deckY - 0.2, 0.2, 0.18, 6, MAT.WOOD);
    // postes de luz no cais
    b.color = [0.12, 0.13, 0.14];
    for (let s = 12; s < length; s += 22) {
      b.frustum(1.6, s, deckY, deckY + 4, 0.07, 0.06, 6, MAT.METAL);
      b.color = [0.9, 0.8, 0.6];
      b.box(1.42, deckY + 4, s - 0.18, 1.78, deckY + 4.4, s + 0.18, MAT.LAMP);
      b.color = [0.12, 0.13, 0.14];
    }
    b.setTransform();
    // barcos amarrados dos dois lados
    for (let i = 0; i < 6; i++) {
      const s = 14 + i * 11 + rand() * 3;
      const side = i % 2 === 0 ? -5.2 : 5.2;
      const lx = x + side * Math.cos(ang) - s * Math.sin(ang);
      const lz = z + side * Math.sin(ang) + s * Math.cos(ang);
      boats.push({ x: lx, z: lz, ang: ang + (rand() - 0.5) * 0.15, len: 6 + rand() * 3 });
    }
  }
  // outros barcos fundeados na enseada
  for (let i = 0; i < 7; i++) {
    const theta = BAY_ANGLE + (rand() - 0.5) * 0.55;
    const [x, z] = at(theta, -(45 + rand() * 90));
    if (heightAt(x, z) > -1.5) continue;
    boats.push({ x, z, ang: rand() * Math.PI * 2, len: 5.5 + rand() * 4 });
  }
  boats.forEach((bt, i) => addBoat(b, bt, HULL_COLORS[i % HULL_COLORS.length]));

  // ------------------------------------------------------------------ farol
  const [lhx, lhy, lhz] = island.lighthouse;
  const lampHeight = addLighthouse(b, lhx, lhy, lhz);
  footprints.push([lhx, lhz, 18]);

  // ------------------------------------------------------------------ uso do solo
  const res = 1024;
  const cell = island.extent / res;
  const mask = new Uint8Array(res * res * 4);
  const lighthousePath = pathPoints(at(BAY_ANGLE - VILLAGE_SPAN + 0.02, 36), [lhx, lhz], island, 24);
  for (let j = 0; j < res; j++) {
    const z = (j + 0.5) * cell - island.extent / 2;
    for (let i = 0; i < res; i++) {
      const x = (i + 0.5) * cell - island.extent / 2;
      const k = (j * res + i) * 4;
      const r = Math.hypot(x, z);
      if (r > 700) continue;
      const theta = Math.atan2(z, x);
      const inland = coast(theta) - r;
      // r: rua calçada
      if (Math.abs(angleDiff(theta, BAY_ANGLE)) < VILLAGE_SPAN + 0.05 && inland > 8 && inland < 80) {
        if (isStreet(theta, inland)) mask[k] = 255;
      }
      // g: trilha de terra até o farol
      let best = 1e9;
      for (let p = 0; p < lighthousePath.length - 1; p++) {
        best = Math.min(best, segDist(x, z, lighthousePath[p], lighthousePath[p + 1]));
      }
      mask[k + 1] = Math.round(255 * (1 - smoothstep(1.2, 2.6, best)));
      // a: perto de construções (sombra de contato no chão)
      let near = 0;
      for (const [fx, fz, fr] of footprints) {
        const d = Math.hypot(x - fx, z - fz);
        if (d < fr + 3) near = Math.max(near, 1 - smoothstep(fr - 3, fr + 3, d));
      }
      mask[k + 3] = Math.round(255 * near);
    }
  }
  const maskAt = (x, z, ch) => {
    const i = clamp(Math.floor((x + island.extent / 2) / cell), 0, res - 1);
    const j = clamp(Math.floor((z + island.extent / 2) / cell), 0, res - 1);
    return mask[(j * res + i) * 4 + ch] / 255;
  };

  // ------------------------------------------------------------------ vegetação
  const occupied = (x, z, pad) => footprints.some(([fx, fz, fr]) => Math.hypot(x - fx, z - fz) < fr + pad)
    || maskAt(x, z, 0) > 0.1 || maskAt(x, z, 1) > 0.2;

  // Coqueiros na faixa de areia em volta da ilha e mais densos na vila.
  let palms = 0;
  for (let tries = 0; tries < 4000 && palms < 170; tries++) {
    const theta = rand() * Math.PI * 2;
    const inland = 9 + rand() * 32;
    const [x, z] = at(theta, inland);
    const d = distanceAt(x, z);
    if (d > -6 || d < -45) continue;
    const nearVillage = Math.abs(angleDiff(theta, BAY_ANGLE)) < VILLAGE_SPAN + 0.1;
    if (!nearVillage && rand() < 0.35) continue;
    if (occupied(x, z, 2)) continue;
    addPalm(b, x, heightAt(x, z), z, rand);
    palms++;
  }
  // Coqueiros enfileirados na orla da vila, do lado da praia.
  for (let t = -VILLAGE_SPAN; t < VILLAGE_SPAN; t += 0.035) {
    const theta = BAY_ANGLE + t + (rand() - 0.5) * 0.01;
    const [x, z] = at(theta, 11.5);
    if (occupied(x, z, 1.5) || rand() < 0.25) continue;
    addPalm(b, x, heightAt(x, z), z, rand);
  }

  // Mata nos morros: árvores arredondadas em manchas.
  let trees = 0;
  for (let tries = 0; tries < 9000 && trees < 420; tries++) {
    const x = (rand() - 0.5) * 1100;
    const z = (rand() - 0.5) * 1100;
    const d = distanceAt(x, z);
    if (d > -42) continue;
    const patch = shape.noise(x / 140 + 7.1, z / 140 - 3.3) + 0.35 * shape.noise(x / 40, z / 40);
    if (patch < -0.02) continue;
    if (occupied(x, z, 4)) continue;
    if (Math.hypot(x - lhx, z - lhz) < 45) continue;
    addTree(b, x, heightAt(x, z), z, rand);
    trees++;
  }

  return {
    geometry: b.build(),
    mask,
    maskRes: res,
    lampHeight,
    villageCenter: at(BAY_ANGLE, 40),
    villageAngle: BAY_ANGLE,
    pier: at(BAY_ANGLE + 0.11, 40),
  };
}

function segDist(x, z, a, b) {
  const vx = b[0] - a[0];
  const vz = b[1] - a[1];
  const t = clamp(((x - a[0]) * vx + (z - a[1]) * vz) / (vx * vx + vz * vz || 1), 0, 1);
  return Math.hypot(x - a[0] - vx * t, z - a[1] - vz * t);
}

// Trilha curva entre dois pontos, desviando um pouco do mar.
function pathPoints(from, to, island, steps) {
  const pts = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    let x = from[0] + (to[0] - from[0]) * t;
    let z = from[1] + (to[1] - from[1]) * t;
    const wobble = Math.sin(t * Math.PI * 3) * 14 * Math.sin(t * Math.PI);
    const nx = -(to[1] - from[1]);
    const nz = to[0] - from[0];
    const nl = Math.hypot(nx, nz) || 1;
    x += (nx / nl) * wobble;
    z += (nz / nl) * wobble;
    // se cair perto da água, puxa para o interior
    for (let k = 0; k < 8 && island.distanceAt(x, z) > -22; k++) {
      x *= 0.97;
      z *= 0.97;
    }
    pts.push([x, z]);
  }
  return pts;
}

// Barco de pesca: casco afilado na proa, faixa colorida, pequena cabine.
function addBoat(b, { x, z, ang, len }, color) {
  const first = b.e.length;
  b.setTransform(x, 0, z, ang);
  b.aux = 0;
  const W = len * 0.3;
  const D = len * 0.17;
  const sections = [0, 0.12, 0.45, 0.75, 0.92, 1];
  const halfW = (t) => (t < 0.45 ? 0.85 + 0.15 * (t / 0.45) : Math.cos(((t - 0.45) / 0.55) * Math.PI * 0.5) ** 0.8) * W / 2;
  const top = (t) => D * (1 + 0.25 * smoothstep(0.6, 1, t));
  // perfil da seção: borda, quina, quilha
  const ring = (t) => {
    const w = halfW(t);
    const zz = (t - 0.5) * len;
    return [
      [w, top(t), zz],
      [w * 0.85, D * 0.25, zz],
      [0, -D * 0.25, zz],
      [-w * 0.85, D * 0.25, zz],
      [-w, top(t), zz],
    ];
  };
  for (let s = 0; s < sections.length - 1; s++) {
    const r0 = ring(sections[s]);
    const r1 = ring(sections[s + 1]);
    for (let k = 0; k < 4; k++) {
      b.color = k === 0 || k === 3 ? color : [0.93, 0.92, 0.88];
      if (k === 1 || k === 2) b.color = [0.1, 0.1, 0.12];
      const a0 = r0[k], a1 = r0[k + 1], c0 = r1[k], c1 = r1[k + 1];
      const nn = norm(crossV(subV(c0, a0), subV(a1, a0))); // aponta para fora do casco
      b.tri(a0, c0, a1, nn, nn, nn, MAT.HULL);
      b.tri(a1, c0, c1, nn, nn, nn, MAT.HULL);
    }
    // convés
    b.color = [0.55, 0.42, 0.28];
    const up = [0, 1, 0];
    b.tri(r0[0], r0[4], r1[0], up, up, up, MAT.HULL);
    b.tri(r1[0], r0[4], r1[4], up, up, up, MAT.HULL);
  }
  // espelho de popa
  const rs = ring(0);
  b.color = color;
  const back = [0, 0, -1];
  b.tri(rs[0], rs[1], rs[4], back, back, back, MAT.HULL);
  b.tri(rs[1], rs[3], rs[4], back, back, back, MAT.HULL);
  b.tri(rs[1], rs[2], rs[3], back, back, back, MAT.HULL);
  // cabine
  b.color = [0.94, 0.93, 0.9];
  const cl = len * 0.22;
  b.box(-W * 0.3, D, -len * 0.25, W * 0.3, D + 1.4, -len * 0.25 + cl, MAT.HULL);
  b.color = color;
  b.box(-W * 0.34, D + 1.4, -len * 0.27, W * 0.34, D + 1.5, -len * 0.23 + cl, MAT.HULL);
  // mastro
  b.color = [0.3, 0.25, 0.2];
  b.frustum(0, len * 0.1, D, D + len * 0.55, 0.06, 0.04, 5, MAT.HULL);
  b.setTransform();
  // Nos barcos, u e v guardam o centro do barco: o shader faz o barco subir,
  // descer e inclinar junto com a água naquele ponto.
  for (let k = first; k < b.e.length; k += 4) {
    b.e[k + 1] = x;
    b.e[k + 2] = z;
  }
}

const subV = (a, c) => [a[0] - c[0], a[1] - c[1], a[2] - c[2]];
const crossV = (a, c) => [a[1] * c[2] - a[2] * c[1], a[2] * c[0] - a[0] * c[2], a[0] * c[1] - a[1] * c[0]];

// Coqueiro: tronco curvo e anelado e folhas arqueadas em leque.
function addPalm(b, x, y, z, rand) {
  const height = 8 + rand() * 6;
  const lean = rand() * Math.PI * 2;
  const bend = 1.5 + rand() * 2.5;
  b.setTransform(x, y, z, 0);
  b.aux = rand() * 6.28;
  const segs = 8;
  const point = (t) => [Math.cos(lean) * bend * t * t, height * t, Math.sin(lean) * bend * t * t];
  b.color = [0.45, 0.38, 0.3];
  for (let i = 0; i < segs; i++) {
    const t0 = i / segs;
    const t1 = (i + 1) / segs;
    const p0 = point(t0);
    const p1 = point(t1);
    const r0 = 0.28 - 0.1 * t0;
    const r1 = 0.28 - 0.1 * t1;
    const sides = 6;
    for (let k = 0; k < sides; k++) {
      const a0 = (k / sides) * Math.PI * 2;
      const a1 = ((k + 1) / sides) * Math.PI * 2;
      const n0 = [Math.cos(a0), 0, Math.sin(a0)];
      const n1 = [Math.cos(a1), 0, Math.sin(a1)];
      const v = (p, r, nn) => [p[0] + nn[0] * r, p[1], p[2] + nn[2] * r];
      b.tri(v(p0, r0, n0), v(p1, r1, n0), v(p0, r0, n1), n0, n0, n1, MAT.BARK, [0, p0[1]], [0, p1[1]], [1, p0[1]]);
      b.tri(v(p0, r0, n1), v(p1, r1, n0), v(p1, r1, n1), n1, n0, n1, MAT.BARK, [1, p0[1]], [0, p1[1]], [1, p1[1]]);
    }
  }
  const crown = point(1);
  const leaves = 9 + Math.floor(rand() * 4);
  for (let l = 0; l < leaves; l++) {
    const a = (l / leaves) * Math.PI * 2 + rand() * 0.4;
    const len = 4.2 + rand() * 1.8;
    const rise = 0.4 + rand() * 0.6;
    const dirx = Math.cos(a);
    const dirz = Math.sin(a);
    const sidex = -dirz;
    const sidez = dirx;
    const shade = 0.75 + rand() * 0.35;
    b.color = [0.2 * shade, 0.42 * shade, 0.12 * shade];
    const steps = 6;
    const spine = (t) => [
      crown[0] + dirx * len * t,
      crown[1] + rise * len * t - 1.1 * len * t * t * 0.6,
      crown[2] + dirz * len * t,
    ];
    for (let s = 0; s < steps; s++) {
      const t0 = s / steps;
      const t1 = (s + 1) / steps;
      const w0 = 0.9 * Math.sin(Math.PI * (0.15 + 0.85 * t0));
      const w1 = 0.9 * Math.sin(Math.PI * (0.15 + 0.85 * t1));
      const s0 = spine(t0);
      const s1 = spine(t1);
      // folha em "V": as duas metades caem um pouco para os lados
      for (const side of [-1, 1]) {
        const e0 = [s0[0] + sidex * w0 * side, s0[1] - w0 * 0.35, s0[2] + sidez * w0 * side];
        const e1 = [s1[0] + sidex * w1 * side, s1[1] - w1 * 0.35, s1[2] + sidez * w1 * side];
        const nn = norm([-sidex * side * 0.35, 1, -sidez * side * 0.35]);
        b.tri(s0, s1, e0, nn, nn, nn, MAT.LEAF, [0, t0], [0, t1], [side, t0]);
        b.tri(e0, s1, e1, nn, nn, nn, MAT.LEAF, [side, t0], [0, t1], [side, t1]);
      }
    }
  }
  // cocos
  b.color = [0.35, 0.3, 0.12];
  for (let c = 0; c < 3; c++) {
    const a = rand() * Math.PI * 2;
    b.dome(crown[0] + Math.cos(a) * 0.35, crown[1] - 0.45, crown[2] + Math.sin(a) * 0.35, 0.22, 5, 2, MAT.PLAIN);
  }
  b.setTransform();
}

// Árvore da mata: tronco curto e copa feita de algumas "bolhas" irregulares.
const ICO = (() => {
  const t = (1 + Math.sqrt(5)) / 2;
  let v = [[-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0], [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t],
    [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1]].map(norm);
  let f = [[0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2],
    [10, 7, 6], [7, 1, 8], [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11],
    [6, 2, 10], [8, 6, 7], [9, 8, 1]];
  // uma subdivisão
  const cache = new Map();
  const mid = (a, c) => {
    const key = a < c ? `${a}_${c}` : `${c}_${a}`;
    if (!cache.has(key)) {
      v.push(norm([(v[a][0] + v[c][0]) / 2, (v[a][1] + v[c][1]) / 2, (v[a][2] + v[c][2]) / 2]));
      cache.set(key, v.length - 1);
    }
    return cache.get(key);
  };
  const nf = [];
  for (const [a, c, d] of f) {
    const ab = mid(a, c), bc = mid(c, d), ca = mid(d, a);
    nf.push([a, ab, ca], [c, bc, ab], [d, ca, bc], [ab, bc, ca]);
  }
  f = nf;
  return { v, f };
})();

function addTree(b, x, y, z, rand) {
  const h = 3 + rand() * 4;
  b.setTransform(x, y, z, rand() * 6.28);
  b.aux = rand() * 6.28;
  b.color = [0.3, 0.24, 0.18];
  b.frustum(0, 0, -0.5, h, 0.35, 0.22, 6, MAT.BARK);
  const blobs = 2 + Math.floor(rand() * 2);
  const base = [0.12 + rand() * 0.08, 0.26 + rand() * 0.12, 0.08 + rand() * 0.05];
  for (let k = 0; k < blobs; k++) {
    const r = 2.4 + rand() * 2.2;
    const cx = (rand() - 0.5) * 3;
    const cz = (rand() - 0.5) * 3;
    const cy = h + r * 0.55 + rand() * 1.5;
    const shade = 0.8 + rand() * 0.35;
    b.color = [base[0] * shade, base[1] * shade, base[2] * shade];
    const jitter = ICO.v.map(() => 0.85 + rand() * 0.3);
    for (const [i0, i1, i2] of ICO.f) {
      const P = (i) => [cx + ICO.v[i][0] * r * jitter[i], cy + ICO.v[i][1] * r * 0.85 * jitter[i], cz + ICO.v[i][2] * r * jitter[i]];
      b.tri(P(i0), P(i1), P(i2), ICO.v[i0], ICO.v[i1], ICO.v[i2], MAT.CANOPY,
        [0, ICO.v[i0][1]], [0, ICO.v[i1][1]], [0, ICO.v[i2][1]]);
    }
  }
  b.setTransform();
}
