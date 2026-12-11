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
  const people = []; // [x, y, z, direção, tipo, fase, a, b]
  const headingOf = (dx, dz) => Math.atan2(dx, dz); // direção em que a pessoa olha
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
    // Pescadores na ponta do cais (em T) olhando para o mar, e dois na lateral.
    const pierPoint = (lx, ls) => [x + lx * Math.cos(ang) - ls * Math.sin(ang), z + lx * Math.sin(ang) + ls * Math.cos(ang)];
    const seaward = headingOf(-Math.sin(ang), Math.cos(ang));
    const sideways = headingOf(Math.cos(ang), Math.sin(ang));
    for (const lx of [-7.5, -3.5, 2.5, 6.8]) {
      const [px, pz] = pierPoint(lx, length - 0.7);
      people.push([px, deckY, pz, seaward + (rand() - 0.5) * 0.3, 1, rand(), 0, 0]);
    }
    for (const [lx, ls, h] of [[1.3, 40, sideways], [-1.3, 58, sideways + Math.PI]]) {
      const [px, pz] = pierPoint(lx, ls);
      people.push([px, deckY, pz, h, 1, rand(), 0, 0]);
    }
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
  boats.forEach((bt, i) => {
    const boat = addBoat(b, bt, HULL_COLORS[i % HULL_COLORS.length]);
    // Metade dos barcos fundeados tem um pescador sentado no banco.
    if (i >= 6 && rand() < 0.6) {
      const along = -0.1 * boat.len;
      const px = boat.x - Math.sin(boat.ang) * along;
      const pz = boat.z + Math.cos(boat.ang) * along;
      people.push([px, boat.seatY, pz, -boat.ang + Math.PI / 2 * (rand() < 0.5 ? 1 : -1), 2, rand(), boat.x, boat.z]);
    }
  });
  // Jangadas velejando e fundeadas na enseada, cada uma com seu jangadeiro.
  const SAILS = [[0.92, 0.9, 0.84], [0.95, 0.93, 0.88], [0.85, 0.35, 0.2], [0.3, 0.5, 0.75], [0.93, 0.8, 0.45]];
  let jangadas = 0;
  for (let tries = 0; tries < 60 && jangadas < 5; tries++) {
    const theta = BAY_ANGLE + (rand() - 0.5) * 0.9;
    const [jx, jz] = at(theta, -(70 + rand() * 260));
    if (heightAt(jx, jz) > -2) continue;
    if (boats.some((bt) => Math.hypot(bt.x - jx, bt.z - jz) < 18)) continue;
    const jang = addJangada(b, { x: jx, z: jz, ang: rand() * Math.PI * 2, len: 5.2 + rand() * 1.3 }, SAILS[jangadas % SAILS.length]);
    boats.push({ x: jx, z: jz, ang: jang.ang, len: jang.len });
    const along = -0.3 * jang.len;
    people.push([jx - Math.sin(jang.ang) * along, jang.seatY - 0.3, jz + Math.cos(jang.ang) * along,
      -jang.ang + (rand() - 0.5) * 0.6, 2, rand(), jx, jz]);
    jangadas++;
  }

  // Gente andando pela rua da orla, pela praça e pela areia.
  const walk = (theta, inland, lengthM, dirSign = 1) => {
    const [wx, wz] = at(theta, inland);
    const [nx, nz] = at(theta + 0.002 * dirSign, inland);
    people.push([wx, 0, wz, headingOf(nx - wx, nz - wz), 0, rand(), lengthM, 0]);
  };
  for (let i = 0; i < 16; i++) {
    const theta = BAY_ANGLE + (rand() * 2 - 1) * (VILLAGE_SPAN - 0.12);
    walk(theta, 15.2 + rand() * 4.6, 14 + rand() * 26, rand() < 0.5 ? 1 : -1);
  }
  for (let i = 0; i < 5; i++) {
    const theta = BAY_ANGLE + (rand() - 0.5) * PLAZA.half * 1.4;
    const [wx, wz] = at(theta, PLAZA.inner + 3 + rand() * 20);
    const a = rand() * Math.PI * 2;
    people.push([wx, 0, wz, a, 0, rand(), 4 + rand() * 6, 0]);
  }
  for (let i = 0; i < 7; i++) {
    const theta = BAY_ANGLE + (rand() * 2 - 1) * (VILLAGE_SPAN + 0.25);
    walk(theta, 2.5 + rand() * 5, 20 + rand() * 40, rand() < 0.5 ? 1 : -1);
  }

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
      // b: quanta grama cresce aqui (longe da praia, em chão pouco inclinado,
      // fora das ruas, da trilha e do pé das casas)
      if (inland > 10) {
        const e = 2;
        const gx = (heightAt(x + e, z) - heightAt(x - e, z)) / (2 * e);
        const gz = (heightAt(x, z + e) - heightAt(x, z - e)) / (2 * e);
        const slope = 1 - 1 / Math.sqrt(1 + gx * gx + gz * gz);
        const wobble = shape.noise(x / 55 + 3.3, z / 55 - 1.7) * 8 + shape.noise(x / 13, z / 13) * 3;
        let grass = smoothstep(16, 30, inland + wobble) * (1 - smoothstep(0.35, 0.55, slope));
        grass *= (1 - mask[k] / 255) * (1 - mask[k + 1] / 255) * (1 - near * 0.85);
        grass *= 0.75 + 0.25 * (shape.noise(x / 24 - 5.1, z / 24 + 2.2) * 0.5 + 0.5);
        mask[k + 2] = Math.round(255 * clamp(grass, 0, 1));
      }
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
    people: new Float32Array(people.flat()),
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

// Barco de pesca de madeira: casco aberto com bojo arredondado, borda
// (alcatrifa) mais alta na proa, faixa colorida, fundo escuro, bancos,
// assoalho, motor de popa e, nos maiores, uma casaria.
function addBoat(b, { x, z, ang, len }, color) {
  const first = b.e.length;
  b.setTransform(x, 0, z, ang);
  b.aux = 0;
  const W = len * 0.32;
  const D = len * 0.15;
  const N = 14;
  const stations = Array.from({ length: N + 1 }, (_, i) => i / N);
  // meia largura ao longo do comprimento (t = 0 popa, t = 1 proa)
  const halfW = (t) => {
    if (t < 0.5) return (0.78 + 0.22 * Math.sin((t / 0.5) * Math.PI * 0.5)) * W / 2;
    return Math.cos(((t - 0.5) / 0.5) * Math.PI * 0.5) ** 0.75 * W / 2 + 0.02;
  };
  const sheer = (t) => D * (1 + 0.35 * smoothstep(0.55, 1, t) + 0.08 * (1 - smoothstep(0, 0.2, t)));
  const keel = (t) => -D * 0.35 * (1 - 0.6 * smoothstep(0.75, 1, t));
  // Perfil de cada seção, da borda de um lado à do outro (7 pontos, bojo redondo).
  const PROFILE = [[1, 1], [0.99, 0.62], [0.93, 0.3], [0.76, 0.05], [0.5, -0.4], [0.22, -0.8], [0, -1]];
  const ring = (t, shrink = 1) => {
    const w = halfW(t) * shrink;
    const top = sheer(t);
    const bot = keel(t);
    const zz = (t - 0.5) * len;
    const side = PROFILE.map(([fx, fy]) => [w * fx, bot + (top - bot) * (fy * 0.5 + 0.5), zz]);
    const other = side.slice(0, -1).reverse().map(([px, py, pz]) => [-px, py, pz]);
    return [...side, ...other]; // 13 pontos
  };
  const white = [0.92, 0.91, 0.87];
  const bottomPaint = [0.08, 0.09, 0.1];
  const inside = [0.5, 0.38, 0.25];
  const bandColor = (k) => {
    // 0-1 e 11-12: faixa colorida; 2-3 e 9-10: branco; o resto, fundo escuro
    const j = Math.min(k, 11 - k);
    if (j <= 0) return color;
    if (j <= 2) return white;
    return bottomPaint;
  };
  for (let s = 0; s < N; s++) {
    const r0 = ring(stations[s]);
    const r1 = ring(stations[s + 1]);
    const i0 = ring(stations[s], 0.9);
    const i1 = ring(stations[s + 1], 0.9);
    for (let k = 0; k < 12; k++) {
      const a0 = r0[k], a1 = r0[k + 1], c0 = r1[k], c1 = r1[k + 1];
      const nn = norm(crossV(subV(c0, a0), subV(a1, a0)));
      b.color = bandColor(k);
      b.tri(a0, c0, a1, nn, nn, nn, MAT.HULL);
      b.tri(a1, c0, c1, nn, nn, nn, MAT.HULL);
      // lado de dentro (madeira à vista), só acima do assoalho
      if (k < 3 || k > 8) {
        const ia0 = i0[k], ia1 = i0[k + 1], ic0 = i1[k], ic1 = i1[k + 1];
        const ni = norm(crossV(subV(ia1, ia0), subV(ic0, ia0)));
        b.color = inside;
        b.tri(ia0, ia1, ic0, ni, ni, ni, MAT.HULL);
        b.tri(ia1, ic1, ic0, ni, ni, ni, MAT.HULL);
      }
    }
    // borda (alcatrifa) ligando o casco de fora ao de dentro
    b.color = color;
    const up = [0, 1, 0];
    for (const k of [0, 12]) {
      b.tri(r0[k], r1[k], i0[k], up, up, up, MAT.HULL);
      b.tri(i0[k], r1[k], i1[k], up, up, up, MAT.HULL);
    }
    // assoalho
    b.color = [0.42, 0.31, 0.2];
    const fl = (r, side) => [r[side][0] * 0.95, D * 0.33, r[side][2]];
    b.tri(fl(i0, 3), fl(i0, 9), fl(i1, 3), up, up, up, MAT.HULL);
    b.tri(fl(i1, 3), fl(i0, 9), fl(i1, 9), up, up, up, MAT.HULL);
  }
  // espelho de popa
  const rs = ring(0);
  b.color = color;
  const back = [0, 0, -1];
  for (let k = 1; k < 12; k++) {
    if (k === 6) continue;
    b.tri(rs[6], rs[k], rs[k + 1], back, back, back, MAT.HULL);
  }
  b.tri(rs[6], rs[0], rs[1], back, back, back, MAT.HULL);
  // bancos
  b.color = [0.45, 0.33, 0.21];
  for (const t of [0.32, 0.58]) {
    const w = halfW(t) * 0.88;
    const zz = (t - 0.5) * len;
    b.box(-w, D * 0.62, zz - 0.14, w, D * 0.7, zz + 0.14, MAT.HULL);
  }
  // motor de popa
  b.color = [0.12, 0.12, 0.13];
  const mz = -len / 2 - 0.12;
  b.box(-0.17, D * 0.9, mz - 0.45, 0.17, D * 0.9 + 0.42, mz, MAT.HULL);
  b.color = [0.85, 0.84, 0.8];
  b.box(-0.16, D * 0.9 + 0.42, mz - 0.44, 0.16, D * 0.9 + 0.5, mz - 0.01, MAT.HULL);
  b.color = [0.2, 0.2, 0.21];
  b.beam([0, D * 0.9, mz - 0.25], [0, keel(0) - 0.25, mz - 0.25], 0.05, 5, MAT.HULL);
  // rede enrolada e boias laranja no assoalho
  b.color = [0.3, 0.33, 0.28];
  b.dome(0.1, D * 0.33, len * 0.08, Math.min(0.55, W * 0.28), 7, 2, MAT.HULL);
  b.color = [0.95, 0.4, 0.06];
  b.dome(-W * 0.22, D * 0.33, -len * 0.05, 0.18, 6, 3, MAT.HULL);
  b.dome(W * 0.2, D * 0.33, len * 0.2, 0.16, 6, 3, MAT.HULL);
  if (len > 7.5) {
    // casaria pequena e mastro
    b.color = [0.94, 0.93, 0.9];
    const cl = len * 0.2;
    b.box(-W * 0.3, D * 0.6, -len * 0.22, W * 0.3, D + 1.35, -len * 0.22 + cl, MAT.HULL);
    b.color = color;
    b.box(-W * 0.34, D + 1.35, -len * 0.24, W * 0.34, D + 1.45, -len * 0.2 + cl, MAT.HULL);
    b.color = [0.1, 0.12, 0.14];
    b.box(-W * 0.31, D + 0.6, -len * 0.22 + cl - 0.02, W * 0.31, D + 1.1, -len * 0.22 + cl + 0.01, MAT.HULL);
    b.color = [0.3, 0.25, 0.2];
    b.beam([0, D + 1.45, -len * 0.1], [0, D + len * 0.6, -len * 0.1], 0.06, 5, MAT.HULL, 0.035);
  }
  b.setTransform();
  // Nos barcos, u e v guardam o centro do barco: o shader faz o barco subir,
  // descer e inclinar junto com a água naquele ponto.
  for (let k = first; k < b.e.length; k += 4) {
    b.e[k + 1] = x;
    b.e[k + 2] = z;
  }
  return { x, z, ang, len, seatY: D * 0.66 };
}

// Jangada do Nordeste: troncos amarrados, banco, mastro e vela triangular.
function addJangada(b, { x, z, ang, len }, sailColor) {
  const first = b.e.length;
  b.setTransform(x, 0, z, ang);
  b.aux = 0;
  const logs = 6;
  const r = 0.15;
  b.color = [0.55, 0.42, 0.28];
  for (let i = 0; i < logs; i++) {
    const lx = (i - (logs - 1) / 2) * r * 1.9;
    const front = len / 2 - Math.abs(lx) * 0.6;
    b.beam([lx, 0.06, -len / 2], [lx, 0.06 + 0.15 * (1 - Math.abs(lx)), front], r, 7, MAT.HULL, r * 0.8);
  }
  const deck = 0.22;
  b.color = [0.47, 0.35, 0.22];
  b.box(-0.55, deck, -len * 0.3, 0.55, deck + 0.35, -len * 0.3 + 0.35, MAT.HULL); // banco do mestre
  b.box(-0.6, deck, len * 0.12, 0.6, deck + 0.08, len * 0.12 + 0.4, MAT.HULL); // banco de vela
  // mastro, levemente inclinado para trás, e retranca
  const mastFoot = [0, deck, len * 0.18];
  const mastTop = [0, deck + len * 1.05, len * 0.1];
  b.color = [0.32, 0.25, 0.18];
  b.beam(mastFoot, mastTop, 0.07, 6, MAT.HULL, 0.04);
  const boomFoot = [0, deck + 0.9, len * 0.17];
  const boomEnd = [0.15, deck + 0.75, -len * 0.42];
  b.beam(boomFoot, boomEnd, 0.04, 5, MAT.HULL);
  b.setTransform();
  for (let k = first; k < b.e.length; k += 4) {
    b.e[k + 1] = x;
    b.e[k + 2] = z;
  }

  // Vela: triângulo entre o mastro e a ponta da retranca, com barriga do vento.
  const sailFirst = b.e.length;
  b.setTransform(x, 0, z, ang);
  b.color = sailColor;
  const A = [mastFoot[0], boomFoot[1], mastFoot[2] - 0.02];
  const B = mastTop;
  const C = boomEnd;
  const steps = 7;
  const point = (i, j) => {
    // grade de triângulos: i anda do mastro para a ponta da retranca, j sobe o mastro
    const u = i / steps;
    const v = j / steps;
    const w0 = 1 - u - v;
    const p = [0, 1, 2].map((k) => A[k] + (C[k] - A[k]) * u + (B[k] - A[k]) * v);
    p[0] += 27 * u * v * Math.max(w0, 0) * len * 0.05 + u * len * 0.03;
    return { p, w: u };
  };
  const nrm = (p0, p1, p2) => norm(crossV(subV(p1.p, p0.p), subV(p2.p, p0.p)));
  for (let i = 0; i < steps; i++) {
    for (let j = 0; j < steps - i; j++) {
      const p00 = point(i, j);
      const p10 = point(i + 1, j);
      const p01 = point(i, j + 1);
      const quad = [[p00, p10, p01]];
      if (j < steps - i - 1) quad.push([p10, point(i + 1, j + 1), p01]);
      for (const [q0, q1, q2] of quad) {
        const n = nrm(q0, q1, q2);
        for (const q of [q0, q1, q2]) {
          b.aux = q.w;
          b.vertex(q.p, n, MAT.SAIL, 0, 0);
        }
      }
    }
  }
  b.aux = 0;
  b.setTransform();
  for (let k = sailFirst; k < b.e.length; k += 4) {
    b.e[k + 1] = x;
    b.e[k + 2] = z;
  }
  return { x, z, ang, len, seatY: deck + 0.35 };
}

// Uma pessoa em pé, de frente para +z, com os pés em y = 0. Cada parte do
// corpo vai com seu número no lugar do material (0 cabeça, 1 tronco,
// 2 braço esquerdo, 3 braço direito, 4 e 5 pernas, 6 chapéu, 7 vara de pesca).
export function personGeometry() {
  const b = new Builder();
  b.color = [1, 1, 1];
  b.box(-0.1, 1.5, -0.105, 0.1, 1.73, 0.11, 0); // cabeça
  b.box(-0.045, 1.44, -0.05, 0.045, 1.52, 0.05, 0); // pescoço
  b.box(-0.2, 0.9, -0.11, 0.2, 1.46, 0.12, 1); // tronco
  b.box(0.205, 0.74, -0.055, 0.3, 1.43, 0.055, 2); // braço esquerdo
  b.box(-0.3, 0.74, -0.055, -0.205, 1.43, 0.055, 3); // braço direito
  for (const [side, part] of [[1, 4], [-1, 5]]) {
    const x0 = side > 0 ? 0.02 : -0.18;
    b.box(x0, 0.07, -0.08, x0 + 0.16, 0.93, 0.08, part);
    b.box(x0 + 0.01, 0, -0.07, x0 + 0.15, 0.08, 0.17, part); // pé
  }
  b.frustum(0, 0, 1.69, 1.71, 0.25, 0.25, 10, 6, true); // aba do chapéu
  b.frustum(0, 0, 1.71, 1.84, 0.13, 0.11, 10, 6, true);
  // Vara de pesca: desenhada já na posição final (braço erguido) e girada de
  // volta para a posição do braço em repouso; o shader gira o braço e a vara juntos.
  const shoulder = [0, 1.42, 0];
  const armUp = -1.15;
  const rot = (p, a) => {
    const c = Math.cos(a);
    const s = Math.sin(a);
    const v = [p[0] - shoulder[0], p[1] - shoulder[1], p[2] - shoulder[2]];
    return [shoulder[0] + v[0], shoulder[1] + v[1] * c - v[2] * s, shoulder[2] + v[1] * s + v[2] * c];
  };
  const hand = rot([-0.25, 0.76, 0], armUp);
  const tip = [hand[0] - 0.1, hand[1] + 1.6, hand[2] + 2.2];
  const butt = [hand[0], hand[1] - 0.25, hand[2] - 0.3];
  b.beam(rot(butt, -armUp), rot(tip, -armUp), 0.022, 4, 7, 0.006);
  const g = b.build();
  return g;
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

// Árvore: tronco que se abre em galhos, cada galho com um cacho de folhas.
// As folhas são cartões (quadrados) espalhados nos cachos; o shader desenha
// várias folhas em cada um e recorta o resto, e a normal de cada cartão
// aponta para fora da copa inteira, para a copa ter luz e sombra macias
// como uma bola de folhas. A cor já leva a sombra de dentro da copa.
function addTree(b, x, y, z, rand) {
  const h = 2.2 + rand() * 2.0; // altura do tronco até a copa
  b.setTransform(x, y, z, rand() * 6.28);
  b.aux = rand() * 6.28;
  b.color = [0.25, 0.2, 0.15];
  b.frustum(0, 0, -0.5, h * 0.75, 0.26, 0.16, 7, MAT.BARK);
  // Cor da árvore: verde natural, umas mais escuras, outras mais amareladas.
  const hue = rand();
  const base = [0.05 + 0.03 * hue, 0.095 + 0.03 * rand(), 0.03 + 0.012 * rand()];
  const crownR = 2.2 + rand() * 1.6;
  const crown = [0, h + crownR * 0.55, 0];
  const clusters = 4 + Math.floor(rand() * 3);
  const centers = [];
  for (let k = 0; k < clusters; k++) {
    const a = (k / clusters) * Math.PI * 2 + rand() * 0.8;
    const out = k === 0 ? 0 : crownR * (0.45 + rand() * 0.25);
    const c = [Math.cos(a) * out, crown[1] + (k === 0 ? crownR * 0.35 : (rand() - 0.35) * crownR * 0.6), Math.sin(a) * out];
    centers.push([c, crownR * (0.55 + rand() * 0.2)]);
    // Galho do tronco até o cacho.
    const from = [0, h * (0.55 + rand() * 0.2), 0];
    b.color = [0.25, 0.2, 0.15];
    b.beam(from, [c[0] * 0.8, c[1] - 0.3, c[2] * 0.8], 0.12, 5, MAT.BARK, 0.04);
  }
  for (const [c, r] of centers) {
    const cards = Math.round(16 + r * 13);
    for (let i = 0; i < cards; i++) {
      // Ponto no cacho, mais perto da superfície que do centro.
      let d = [rand() * 2 - 1, rand() * 2 - 1, rand() * 2 - 1];
      const len = Math.hypot(d[0], d[1], d[2]) || 1;
      d = d.map((v) => v / len);
      const t = 0.35 + 0.65 * Math.pow(rand(), 0.45);
      const p = [c[0] + d[0] * r * t, c[1] + d[1] * r * t * 0.8, c[2] + d[2] * r * t];
      // Normal da copa inteira (bola achatada) neste ponto.
      const o = [p[0] - crown[0], (p[1] - crown[1]) * 1.3, p[2] - crown[2]];
      const ol = Math.hypot(o[0], o[1], o[2]) || 1;
      const nrm = [o[0] / ol, o[1] / ol, o[2] / ol];
      // Mais escuro por dentro e por baixo da copa.
      const inner = Math.min(1, ol / (crownR * 1.3));
      const shade = (0.45 + 0.55 * inner) * (0.8 + 0.25 * (nrm[1] * 0.5 + 0.5)) * (0.85 + rand() * 0.3);
      b.color = [base[0] * shade, base[1] * shade, base[2] * shade];
      // Cartão com orientação qualquer.
      const size = 0.8 + rand() * 0.45;
      const ax = norm([rand() * 2 - 1, rand() * 2 - 1, rand() * 2 - 1]);
      let ay = norm([rand() * 2 - 1, rand() * 2 - 1, rand() * 2 - 1]);
      const dt = ax[0] * ay[0] + ax[1] * ay[1] + ax[2] * ay[2];
      ay = norm([ay[0] - ax[0] * dt, ay[1] - ax[1] * dt, ay[2] - ax[2] * dt]);
      const q = (u, v) => [p[0] + (ax[0] * (u - 0.5) + ay[0] * (v - 0.5)) * size,
        p[1] + (ax[1] * (u - 0.5) + ay[1] * (v - 0.5)) * size,
        p[2] + (ax[2] * (u - 0.5) + ay[2] * (v - 0.5)) * size];
      b.aux = rand() * 100;
      b.tri(q(0, 0), q(1, 0), q(1, 1), nrm, nrm, nrm, MAT.LEAVES, [0, 0], [1, 0], [1, 1]);
      b.tri(q(0, 0), q(1, 1), q(0, 1), nrm, nrm, nrm, MAT.LEAVES, [0, 0], [1, 1], [0, 1]);
    }
  }
  b.aux = 0;
  b.setTransform();
}

