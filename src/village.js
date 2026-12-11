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
// Cor dos frisos, cunhais e cimalhas.
const TRIM_WHITE = [0.95, 0.94, 0.9];
const AWNING_COLORS = [[0.75, 0.12, 0.1], [0.12, 0.38, 0.62], [0.15, 0.5, 0.3], [0.9, 0.55, 0.1]];
const GATE_COLORS = [[0.2, 0.36, 0.55], [0.2, 0.45, 0.3], [0.5, 0.36, 0.24], [0.7, 0.2, 0.15]];
const CLOTH_COLORS = [[0.92, 0.92, 0.9], [0.85, 0.3, 0.25], [0.25, 0.45, 0.75], [0.95, 0.8, 0.3], [0.4, 0.65, 0.45], [0.9, 0.6, 0.7]];
const SIGN_COLORS = [[0.12, 0.3, 0.55], [0.7, 0.15, 0.12], [0.18, 0.45, 0.28], [0.15, 0.15, 0.17]];
const TRIM_COLORS = [TRIM_WHITE, TRIM_WHITE, TRIM_WHITE, [0.2, 0.42, 0.6], [0.25, 0.5, 0.36], [0.85, 0.7, 0.3]];
const CANVAS_COLORS = [[0.2, 0.42, 0.65], [0.85, 0.82, 0.74], [0.7, 0.2, 0.15], [0.25, 0.5, 0.35]];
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
  [65.5, 69.5], // rua de trás 3
];
const ROWS = [
  { center: 27.5, depth: 9, span: 0.36 },
  { center: 43.5, depth: 9, span: 0.32 },
  { center: 59.5, depth: 9, span: 0.3 },
  { center: 75.5, depth: 8.5, span: 0.24 },
];
const VILLAGE_SPAN = 0.38; // metade da largura da vila, em radianos
const PLAZA = { half: 0.055, inner: 21, outer: 52 };
const CHURCH_INLAND = 64;

export function buildProps(island, seed = 5) {
  const rand = rng(seed);
  const { shape, heightAt, distanceAt } = island;
  const b = new Builder();
  const lamps = []; // posição no mapa de cada lâmpada (luz pontual à noite)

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
    if (inland > 10 && inland < 82) {
      for (const t of crossStreets) if (arcGap(theta, t, inland, 2.4)) return true;
    }
    if (Math.abs(dTheta) < PLAZA.half && inland > PLAZA.inner && inland < PLAZA.outer) return true;
    return false;
  };

  // ------------------------------------------------------------------ casas
  const footprints = []; // [x, z, raio] para não pôr árvores em cima

  const chimneys = []; // topo das chaminés (de onde sai fumaça)
  const houses = []; // casas feitas, para muros e postes
  const hrandHouse = rng(seed + 202);

  // Paredes de uma caixa com w diferente na frente/fundos e nas laterais
  // (w >= 2 deixa a parede sem janelas). uv em metros, v a partir do piso.
  function wallBox(x0, y0, z0, x1, y1, z1, auxFB, auxSide, top = false, auxLeft = auxSide) {
    const w = x1 - x0;
    const d = z1 - z0;
    const uv = (len) => [[0, y0], [len, y0], [len, y1], [0, y1]];
    b.aux = auxFB;
    b.quad([x1, y0, z1], [x0, y0, z1], [x0, y1, z1], [x1, y1, z1], MAT.WALL, uv(w));
    b.quad([x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], MAT.WALL, uv(w));
    b.aux = auxSide;
    b.quad([x1, y0, z0], [x1, y0, z1], [x1, y1, z1], [x1, y1, z0], MAT.WALL, uv(d));
    b.aux = auxLeft;
    b.quad([x0, y0, z1], [x0, y0, z0], [x0, y1, z0], [x0, y1, z1], MAT.WALL, uv(d));
    if (top) b.quad([x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1], MAT.WALL, [[0, 0], [w, 0], [w, d], [0, d]]);
  }

  // Polígono plano virado para "out"; uv calculado por ponto.
  function face(pts, out, mat, uvOf) {
    const n = norm(cross3(sub3(pts[1], pts[0]), sub3(pts[2], pts[0])));
    const flip = n[0] * out[0] + n[1] * out[1] + n[2] * out[2] < 0;
    const q = flip ? [...pts].reverse() : pts;
    const nn = flip ? [-n[0], -n[1], -n[2]] : n;
    for (let i = 1; i + 1 < q.length; i++) {
      b.tri(q[0], q[i], q[i + 1], nn, nn, nn, mat, uvOf(q[0]), uvOf(q[i]), uvOf(q[i + 1]));
    }
  }

  // Telhado de duas águas com cumeeira em x e beirais separados (frente +z,
  // fundos, laterais). As empenas usam o w dado (cegas nas geminadas).
  function roofGable(x0, x1, z0, z1, y, peak, ohF, ohB, ohS, wallColor, roofColor, gableAux, gableAuxLeft = gableAux) {
    const zm = (z0 + z1) / 2;
    const half = (z1 - z0) / 2;
    const s = peak / half;
    b.color = wallColor;
    b.aux = gableAuxLeft;
    b.tri([x0, y, z1], [x0, y + peak, zm], [x0, y, z0], [-1, 0, 0], [-1, 0, 0], [-1, 0, 0], MAT.WALL, [z1 - z0, y], [half, y + peak], [0, y]);
    b.aux = gableAux;
    b.tri([x1, y, z0], [x1, y + peak, zm], [x1, y, z1], [1, 0, 0], [1, 0, 0], [1, 0, 0], MAT.WALL, [0, y], [half, y + peak], [z1 - z0, y]);
    b.color = roofColor;
    const ex0 = x0 - ohS;
    const ex1 = x1 + ohS;
    const top = y + peak;
    const eF = [z1 + ohF, y - ohF * s];
    const eB = [z0 - ohB, y - ohB * s];
    const slope = (zz, yy) => Math.hypot(zz - zm, yy - top);
    face([[ex0, eF[1], eF[0]], [ex1, eF[1], eF[0]], [ex1, top, zm], [ex0, top, zm]], [0, 1, 1], MAT.ROOF,
      (p) => [p[0] - ex0, slope(eF[0], eF[1]) - slope(p[2], p[1])]);
    face([[ex0, eB[1], eB[0]], [ex1, eB[1], eB[0]], [ex1, top, zm], [ex0, top, zm]], [0, 1, -1], MAT.ROOF,
      (p) => [p[0] - ex0, slope(eB[0], eB[1]) - slope(p[2], p[1])]);
    // forro do beiral visto de baixo
    b.color = [0.42, 0.31, 0.21];
    face([[ex0, eF[1] - 0.04, eF[0]], [ex1, eF[1] - 0.04, eF[0]], [ex1, eB[1] - 0.04, eB[0]], [ex0, eB[1] - 0.04, eB[0]]],
      [0, -1, 0], MAT.WOOD, (p) => [p[0], p[2]]);
  }

  // Telhado de quatro águas (cumeeira curta em x, tacaniças nas pontas).
  function roofHip(x0, x1, z0, z1, y, peak, oh, roofColor) {
    const zm = (z0 + z1) / 2;
    const half = (z1 - z0) / 2;
    const s = peak / half;
    const ex0 = x0 - oh;
    const ex1 = x1 + oh;
    const ez0 = z0 - oh;
    const ez1 = z1 + oh;
    const ey = y - oh * s;
    const top = y + peak;
    const hh = half + oh;
    let r0 = ex0 + hh;
    let r1 = ex1 - hh;
    if (r0 > r1) r0 = r1 = (x0 + x1) / 2;
    const R0 = [r0, top, zm];
    const R1 = [r1, top, zm];
    const sl = Math.hypot(hh, peak + oh * s);
    b.color = roofColor;
    const along = (dir) => (p) => [p[0] * dir[1] - p[2] * dir[0], sl * (p[1] - ey) / (top - ey)];
    face([[ex0, ey, ez1], [ex1, ey, ez1], R1, R0], [0, 1, 1], MAT.ROOF, along([0, 1]));
    face([[ex1, ey, ez0], [ex0, ey, ez0], R0, R1], [0, 1, -1], MAT.ROOF, along([0, -1]));
    face([[ex1, ey, ez1], [ex1, ey, ez0], R1], [1, 1, 0], MAT.ROOF, along([1, 0]));
    face([[ex0, ey, ez0], [ex0, ey, ez1], R0], [-1, 1, 0], MAT.ROOF, along([-1, 0]));
    b.color = [0.42, 0.31, 0.21];
    face([[ex0, ey - 0.04, ez1], [ex1, ey - 0.04, ez1], [ex1, ey - 0.04, ez0], [ex0, ey - 0.04, ez0]], [0, -1, 0], MAT.WOOD,
      (p) => [p[0], p[2]]);
  }

  // Varal no quintal: dois mourões, um fio caído e roupas que balançam.
  function clothesline(h) {
    const crand = rng(Math.floor(h.seed * 1e6) + 7);
    const cos = Math.cos(h.ang);
    const sin = Math.sin(h.ang);
    const lz = -h.depth / 2 - 2.6;
    const ends = [-2.8, 2.8].map((lx) => {
      const wx = h.x + lx * cos - lz * sin;
      const wz = h.z + lx * sin + lz * cos;
      return [lx, heightAt(wx, wz)];
    });
    b.setTransform(h.x, 0, h.z, h.ang);
    b.aux = 0;
    b.color = [0.42, 0.33, 0.24];
    for (const [lx, g] of ends) b.frustum(lx, lz, g - 0.4, g + 1.95, 0.06, 0.05, 5, MAT.WOOD);
    const lineAt = (lx) => {
      const u = (lx + 2.8) / 5.6;
      return ends[0][1] + (ends[1][1] - ends[0][1]) * u + 1.9 - 0.22 * 4 * u * (1 - u);
    };
    b.color = [0.85, 0.85, 0.82];
    for (let k = 0; k < 8; k++) {
      const xa = -2.8 + 0.7 * k;
      const xb = xa + 0.7;
      b.beam([xa, lineAt(xa), lz], [xb, lineAt(xb), lz], 0.008, 3, MAT.PLAIN);
    }
    let lx = -2.5;
    while (lx < 2.2) {
      const w = 0.45 + crand() * 0.45;
      const hgt = 0.45 + crand() * 0.5;
      if (lx + w > 2.6) break;
      b.color = CLOTH_COLORS[Math.floor(crand() * CLOTH_COLORS.length)];
      b.aux = crand();
      const yA = lineAt(lx);
      const yB = lineAt(lx + w);
      const n = [0, 0, 1];
      // Duas tiras por peça, para a barra poder ondular.
      const mid = 0.5;
      b.vertex([lx, yA, lz], n, MAT.CLOTH, 0, 0);
      b.vertex([lx + w, yB, lz], n, MAT.CLOTH, 0, 0);
      b.vertex([lx + w, yB - hgt * mid, lz], n, MAT.CLOTH, 0, mid);
      b.vertex([lx, yA, lz], n, MAT.CLOTH, 0, 0);
      b.vertex([lx + w, yB - hgt * mid, lz], n, MAT.CLOTH, 0, mid);
      b.vertex([lx, yA - hgt * mid, lz], n, MAT.CLOTH, 0, mid);
      b.vertex([lx, yA - hgt * mid, lz], n, MAT.CLOTH, 0, mid);
      b.vertex([lx + w, yB - hgt * mid, lz], n, MAT.CLOTH, 0, mid);
      b.vertex([lx + w, yB - hgt, lz], n, MAT.CLOTH, 0, 1);
      b.vertex([lx, yA - hgt * mid, lz], n, MAT.CLOTH, 0, mid);
      b.vertex([lx + w, yB - hgt, lz], n, MAT.CLOTH, 0, 1);
      b.vertex([lx, yA - hgt, lz], n, MAT.CLOTH, 0, 1);
      lx += w + 0.12 + crand() * 0.25;
    }
    b.aux = 0;
    b.setTransform();
  }

  function house(theta, inland, width, depth, floors, wallColor, roofColor, houseSeed, opts = {}) {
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
    const x0 = -width / 2;
    const x1 = width / 2;
    const z0 = -depth / 2;
    const z1 = depth / 2;
    const style = opts.style || 'gable';
    // Paredes cegas (sem janelas) nas laterais das casas geminadas: w >= 2.
    // +x encosta na casa anterior da fileira, -x na seguinte.
    const sideAux = opts.joinPrev ? houseSeed + 2 : houseSeed;
    const leftAux = opts.joinNext ? houseSeed + 2 : houseSeed;
    const attached = opts.joinPrev || opts.joinNext;
    b.color = wallColor;
    wallBox(x0, gMin - floorY - 1.0, z0, x1, wallH, z1, houseSeed, sideAux, false, leftAux);
    const trim = opts.trim || TRIM_WHITE;
    const ohSide = attached ? 0.02 : 0.45;
    let peak = Math.min(depth * 0.32, 3.2);
    let roofTop = wallH + peak;
    if (style === 'plat') {
      // Platibanda: a fachada sobe e esconde o telhado (comum no Nordeste).
      const plat = 1.0 + rand() * 0.5;
      peak = Math.min(plat - 0.15, depth * 0.14);
      b.aux = houseSeed + 2;
      b.color = wallColor;
      wallBox(x0, wallH, z1 - 0.22, x1, wallH + plat, z1, houseSeed + 2, houseSeed + 2, true);
      roofGable(x0, x1, z0, z1 - 0.22, wallH, peak, -0.02, 0.4, attached ? 0 : 0.3, wallColor, roofColor, sideAux, leftAux);
      b.color = trim;
      // cimalha no topo, friso na altura do forro e pilastras nas pontas
      b.box(x0 - 0.06, wallH + plat - 0.04, z1 - 0.3, x1 + 0.06, wallH + plat + 0.12, z1 + 0.14, MAT.PLAIN);
      b.box(x0, wallH - 0.08, z1, x1, wallH + 0.14, z1 + 0.09, MAT.PLAIN);
      for (const px of [x0, x1 - 0.3]) b.box(px, 0, z1, px + 0.3, wallH + plat - 0.04, z1 + 0.07, MAT.PLAIN);
      if (width > 7.5) {
        const pm = (rand() - 0.5) * 0.4;
        b.box(pm - 0.6, wallH + plat + 0.12, z1 - 0.2, pm + 0.6, wallH + plat + 0.42, z1 + 0.04, MAT.PLAIN);
      }
      roofTop = wallH + plat;
    } else if (style === 'hip') {
      roofHip(x0, x1, z0, z1, wallH, peak * 0.85, 0.5, roofColor);
      b.color = trim;
      b.box(x0 - 0.05, wallH - 0.2, z1, x1 + 0.05, wallH, z1 + 0.08, MAT.PLAIN);
      roofTop = wallH + peak * 0.85;
    } else {
      roofGable(x0, x1, z0, z1, wallH, peak, 0.45, 0.45, ohSide, wallColor, roofColor, sideAux, leftAux);
    }
    if (style !== 'plat') {
      // cunhais (pilastras de canto) na fachada
      b.color = trim;
      for (const px of [x0, x1 - 0.28]) b.box(px, 0, z1, px + 0.28, wallH - 0.02, z1 + 0.06, MAT.PLAIN);
    }
    // Caixa d'água azul em cima de uma base de alvenaria.
    if (opts.tank) {
      const tx = (rand() - 0.5) * width * 0.4;
      const tz = z0 + 1.6;
      const baseTop = roofTop + 0.15;
      b.color = wallColor;
      b.aux = houseSeed + 2;
      b.box(tx - 0.75, wallH - 0.3, tz - 0.75, tx + 0.75, baseTop, tz + 0.75, MAT.WALL, { vBase: 0 });
      b.color = [0.16, 0.36, 0.62];
      b.frustum(tx, tz, baseTop, baseTop + 0.85, 0.58, 0.68, 12, MAT.PLAIN);
      b.color = [0.13, 0.3, 0.55];
      b.frustum(tx, tz, baseTop + 0.85, baseTop + 0.98, 0.7, 0.5, 12, MAT.PLAIN, true);
    }
    b.aux = houseSeed;
    // Varanda na frente (lado do mar): piso de tábuas, esteios e telhadinho.
    if (opts.porch) {
      const pw = width * (0.55 + rand() * 0.3);
      const pd = 1.7;
      const px0 = -pw / 2 + (rand() - 0.5) * (width - pw) * 0.6;
      const px1 = px0 + pw;
      b.color = [0.42, 0.31, 0.21];
      b.box(px0, gMin - floorY - 0.6, z1, px1, 0.02, z1 + pd, MAT.WOOD);
      b.color = [0.93, 0.92, 0.88];
      const posts = Math.max(2, Math.round(pw / 2.4) + 1);
      for (let i = 0; i < posts; i++) {
        const tx = px0 + 0.15 + (pw - 0.3) * (i / (posts - 1));
        b.box(tx - 0.08, 0, z1 + pd - 0.24, tx + 0.08, 2.55, z1 + pd - 0.08, MAT.PLAIN);
      }
      // guarda-corpo baixo entre os esteios do meio
      b.box(px0 + 0.1, 0.85, z1 + pd - 0.2, px1 - 0.1, 0.93, z1 + pd - 0.12, MAT.PLAIN);
      b.color = roofColor;
      b.quad([px0 - 0.2, 2.62, z1 + pd + 0.3], [px1 + 0.2, 2.62, z1 + pd + 0.3], [px1 + 0.2, 2.95, z1], [px0 - 0.2, 2.95, z1],
        MAT.ROOF, [[0, 0], [pw + 0.4, 0], [pw + 0.4, pd + 0.3], [0, pd + 0.3]]);
      b.color = [0.42, 0.31, 0.21];
      b.quad([px1 + 0.2, 2.6, z1 + pd + 0.3], [px0 - 0.2, 2.6, z1 + pd + 0.3], [px0 - 0.2, 2.93, z1], [px1 + 0.2, 2.93, z1], MAT.WOOD);
    }
    // Chaminé (fogão a lenha) numa das águas, saindo acima da cumeeira.
    if (opts.chimney) {
      const cx = (rand() < 0.5 ? -1 : 1) * width * (0.18 + rand() * 0.15);
      const cz = -depth * 0.12;
      b.aux = 0; // muro de blocos (w = 1 seria pedra solta)
      b.color = [0.7, 0.66, 0.6];
      b.box(cx - 0.32, wallH - 0.5, cz - 0.32, cx + 0.32, roofTop + 0.7, cz + 0.32, MAT.STONE);
      b.color = [0.3, 0.28, 0.26];
      b.box(cx - 0.38, roofTop + 0.7, cz - 0.38, cx + 0.38, roofTop + 0.85, cz + 0.38, MAT.STONE);
      chimneys.push(b.xf([cx, roofTop + 0.9, cz]));
    }
    // Loja: toldo listrado e letreiro em parte das casas de platibanda da frente.
    if (opts.shop) {
      const aw = Math.min(width - 0.8, 3.2 + hrandHouse() * 1.6);
      const ax0 = -aw / 2 + (hrandHouse() - 0.5) * Math.max(0, width - aw - 0.6);
      const stripes = Math.max(4, Math.round(aw / 0.36));
      const colA = AWNING_COLORS[Math.floor(hrandHouse() * AWNING_COLORS.length)];
      const colB = [0.95, 0.94, 0.9];
      const out = 1.3;
      for (let i = 0; i < stripes; i++) {
        const sx0 = ax0 + (aw * i) / stripes;
        const sx1 = ax0 + (aw * (i + 1)) / stripes;
        b.color = i % 2 === 0 ? colA : colB;
        b.aux = 0;
        b.quad([sx0, 2.15, z1 + out], [sx1, 2.15, z1 + out], [sx1, 2.75, z1 + 0.02], [sx0, 2.75, z1 + 0.02], MAT.PLAIN);
        b.quad([sx1, 1.88, z1 + out], [sx0, 1.88, z1 + out], [sx0, 2.15, z1 + out], [sx1, 2.15, z1 + out], MAT.PLAIN);
      }
      b.color = [0.2, 0.2, 0.22];
      for (const sx of [ax0 + 0.05, ax0 + aw - 0.05]) b.beam([sx, 2.7, z1], [sx, 2.15, z1 + out], 0.025, 4, MAT.METAL);
      // letreiro pintado acima do toldo
      b.color = SIGN_COLORS[Math.floor(hrandHouse() * SIGN_COLORS.length)];
      b.box(ax0 + 0.2, 2.85, z1, ax0 + aw - 0.2, 3.25, z1 + 0.06, MAT.PLAIN);
      b.color = [0.95, 0.94, 0.9];
      b.box(ax0 + 0.45, 3.0, z1 + 0.06, ax0 + aw - 0.45, 3.1, z1 + 0.075, MAT.PLAIN);
    }
    houses.push({ x, z, ang, theta, inland, width, depth, floorY, wallH, wallColor, seed: houseSeed, row: opts.row ?? -1, shop: !!opts.shop });
    footprints.push([x, z, Math.hypot(width, depth + (opts.porch ? 3.4 : 0)) / 2 + 1.5]);
    b.setTransform();
  }

  // Fileiras: nas duas da frente as casas são geminadas (parede com parede,
  // de vez em quando um beco); atrás ficam soltas, com quintal entre elas.
  const hrand = rng(seed + 101);
  const pickStyle = (ri) => {
    const r = hrand();
    if (ri === 0) return r < 0.45 ? 'plat' : (r < 0.6 ? 'hip' : 'gable');
    if (ri === 1) return r < 0.35 ? 'plat' : (r < 0.55 ? 'hip' : 'gable');
    return r < 0.12 ? 'plat' : (r < 0.45 ? 'hip' : 'gable');
  };
  for (let ri = 0; ri < ROWS.length; ri++) {
    const row = ROWS[ri];
    const attachedRow = ri < 2;
    let t = -row.span;
    let prevGap = 1; // folga depois da casa anterior (0 = encostada)
    while (t < row.span) {
      const width = attachedRow ? 5 + rand() * 3.5 : 6.5 + rand() * 3.5;
      const gap = attachedRow ? (hrand() < 0.12 ? 1.6 : 0) : 1.2 + hrand() * 2.5;
      const theta = BAY_ANGLE + t;
      const r = coast(theta) - row.center;
      const dt = (width + gap) / r;
      const mid = theta + (width / 2) / r;
      const inPlaza = Math.abs(angleDiff(mid, BAY_ANGLE)) < PLAZA.half + 0.02 && row.center < CHURCH_INLAND + 20;
      const blocked = crossStreets.some((c) => arcGap(mid, c, row.center, width / 2 + 2.6));
      // Existe lugar para outra casa logo depois desta?
      const nextMid = theta + (width + gap + 3) / r;
      const nextFree = nextMid < BAY_ANGLE + row.span
        && !(Math.abs(angleDiff(nextMid, BAY_ANGLE)) < PLAZA.half + 0.02 && row.center < CHURCH_INLAND + 20)
        && !crossStreets.some((c) => arcGap(nextMid, c, row.center, 5.6));
      if (!inPlaza && !blocked && rand() > 0.04) {
        const floors = ri === 0 ? (rand() < 0.45 ? 2 : 1) : (rand() < 0.25 ? 2 : 1);
        const wall = WALL_COLORS[Math.floor(rand() * WALL_COLORS.length)];
        const roof = ROOF_COLORS[Math.floor(rand() * ROOF_COLORS.length)];
        const style = pickStyle(ri);
        const opts = {
          porch: style !== 'plat' && (ri === 0 ? rand() < 0.55 : rand() < 0.2),
          chimney: style !== 'plat' && rand() < 0.45,
          style,
          joinPrev: attachedRow && prevGap === 0,
          joinNext: attachedRow && gap === 0 && nextFree,
          trim: TRIM_COLORS[Math.floor(hrand() * TRIM_COLORS.length)],
          tank: hrand() < (style === 'plat' ? 0.6 : 0.25),
          shop: style === 'plat' && ri < 2 && hrand() < (ri === 0 ? 0.6 : 0.3),
          row: ri,
        };
        // Geminadas: fundo igual para a rua ficar alinhada; soltas variam.
        const depth = attachedRow ? row.depth - 0.4 : row.depth - rand() * 1.2;
        house(mid, row.center, width, depth, floors, wall, roof, rand(), opts);
        t += dt;
        prevGap = opts.joinNext ? 0 : 1;
      } else {
        t += blocked ? 0.012 : dt;
        prevGap = 1;
      }
    }
  }

  // Muros baixos com portão entre as casas soltas das fileiras de trás.
  {
    const mrand = rng(seed + 303);
    const PIECE = 2.2;
    for (const ri of [2, 3]) {
      const row = ROWS[ri];
      const list = houses.filter((h) => h.row === ri).sort((a, c) => a.theta - c.theta);
      const inlandWall = row.center - row.depth / 2 + 0.12;
      for (let i = 0; i + 1 < list.length; i++) {
        const A = list[i];
        const B = list[i + 1];
        const rA = coast(A.theta) - inlandWall;
        const t0 = A.theta + (A.width / 2 + 0.05) / rA;
        const t1 = B.theta - (B.width / 2 + 0.05) / rA;
        const len = (t1 - t0) * rA;
        if (len < 0.6 || len > 6) continue;
        if (crossStreets.some((c) => arcGap((t0 + t1) / 2, c, inlandWall, len / 2 + 2))) continue;
        const color = mrand() < 0.5 ? A.wallColor : B.wallColor;
        const blank = 2 + ((A.seed * 7.3) % 1);
        const gate = len >= 2.4 ? [len / 2 - 0.6, len / 2 + 0.6] : null;
        const n = Math.max(1, Math.round(len / PIECE));
        for (let k = 0; k < n; k++) {
          // Peças curtas seguindo o chão; o portão fica no meio do vão.
          const k0 = (len * k) / n;
          const k1 = (len * (k + 1)) / n;
          const pieces = [];
          if (gate && k1 > gate[0] && k0 < gate[1]) {
            if (k0 < gate[0]) pieces.push([k0, gate[0]]);
            if (k1 > gate[1]) pieces.push([gate[1], k1]);
          } else pieces.push([k0, k1]);
          for (const [s0, s1] of pieces) {
            const th = t0 + ((s0 + s1) / 2) / rA;
            const [x, z] = at(th, inlandWall);
            const g = heightAt(x, z);
            const half = (s1 - s0) / 2 + 0.01;
            b.setTransform(x, g, z, facingSea(th));
            b.color = color;
            wallBox(-half, -0.7, -0.1, half, 1.35, 0.1, blank, blank, false);
            b.color = TRIM_WHITE;
            b.aux = 0;
            b.box(-half - 0.02, 1.35, -0.14, half + 0.02, 1.45, 0.14, MAT.PLAIN);
          }
        }
        if (gate) {
          // Pilares e portão de ripas de madeira.
          const th = t0 + (len / 2) / rA;
          const [x, z] = at(th, inlandWall);
          const g = heightAt(x, z);
          b.setTransform(x, g, z, facingSea(th));
          b.color = color;
          b.aux = blank;
          for (const px of [-0.6, 0.6]) {
            wallBox(px - 0.16, -0.7, -0.16, px + 0.16, 1.6, 0.16, blank, blank, false);
            b.color = TRIM_WHITE;
            b.aux = 0;
            b.box(px - 0.2, 1.6, -0.2, px + 0.2, 1.7, 0.2, MAT.PLAIN);
            b.color = color;
          }
          b.color = GATE_COLORS[Math.floor(mrand() * GATE_COLORS.length)];
          b.aux = 0;
          const open = mrand() < 0.3 ? 0.7 : 0;
          const hx = -0.44;
          const dx = Math.cos(open);
          const dz = Math.sin(open);
          for (let r = 0; r < 6; r++) {
            const a0 = 0.03 + r * 0.15;
            const a1 = a0 + 0.11;
            b.quad([hx + dx * a0, 0.05, dz * a0], [hx + dx * a1, 0.05, dz * a1], [hx + dx * a1, 1.15, dz * a1], [hx + dx * a0, 1.15, dz * a0], MAT.WOOD);
          }
          b.box(hx, 0.25, -0.03, hx + 0.88 * dx + 0.01, 0.35, 0.03 + 0.88 * dz, MAT.WOOD);
          b.box(hx, 0.85, -0.03, hx + 0.88 * dx + 0.01, 0.95, 0.03 + 0.88 * dz, MAT.WOOD);
        }
      }
    }
    b.setTransform();
  }

  // Postes de madeira com cruzeta, luminária e fios caídos ao longo das ruas de trás.
  {
    const prand = rng(seed + 404);
    const H = 7.4;
    const WIRES = [-0.65, 0, 0.65];
    const STEP = 0.06;
    for (let si = 1; si < STREETS.length; si++) {
      const inland = STREETS[si][0] + 0.35;
      const span = ROWS[si - 1].span + 0.02;
      let prev = null;
      let count = 0;
      for (let t = -span; t <= span + 1e-6; t += STEP) {
        const th = BAY_ANGLE + t;
        const inPlaza = Math.abs(angleDiff(th, BAY_ANGLE)) < PLAZA.half + 0.015 && inland > PLAZA.inner && inland < PLAZA.outer;
        const onCross = crossStreets.some((c) => arcGap(th, c, inland, 3.2));
        if (inPlaza || onCross) { prev = null; continue; }
        const [x, z] = at(th, inland);
        const g = heightAt(x, z);
        const ang = facingSea(th);
        b.setTransform(x, g, z, ang);
        b.aux = 0;
        b.color = [0.36, 0.3, 0.24];
        b.frustum(0, 0, -0.8, H, 0.15, 0.11, 6, MAT.WOOD);
        b.box(-0.07, H - 0.45, -0.95, 0.07, H - 0.33, 0.95, MAT.WOOD);
        b.color = [0.85, 0.85, 0.82];
        for (const wz of WIRES) b.box(-0.03, H - 0.33, wz - 0.03, 0.03, H - 0.22, wz + 0.03, MAT.PLAIN);
        if (count % 2 === 0) {
          // Braço da luminária virado para a rua.
          b.color = [0.2, 0.2, 0.22];
          b.beam([0, H - 1.6, -0.05], [0, H - 1.25, -1.6], 0.035, 4, MAT.METAL);
          b.box(-0.16, H - 1.38, -1.85, 0.16, H - 1.22, -1.45, MAT.METAL);
          b.color = [0.95, 0.85, 0.65];
          b.box(-0.12, H - 1.42, -1.8, 0.12, H - 1.38, -1.5, MAT.LAMP);
          lamps.push(b.xf([0, H - 1.5, -1.65]));
        }
        if (prand() < 0.15) {
          b.color = [0.5, 0.52, 0.54];
          b.frustum(0, 0.32, H - 2.6, H - 1.7, 0.24, 0.24, 8, MAT.METAL);
        }
        const tops = WIRES.map((wz) => [x - Math.sin(ang) * wz, g + H - 0.2, z + Math.cos(ang) * wz]);
        if (prev) {
          b.setTransform();
          b.color = [0.08, 0.08, 0.09];
          for (let w = 0; w < WIRES.length; w++) {
            const a = prev[w];
            const c = tops[w];
            const d = Math.hypot(c[0] - a[0], c[2] - a[2]);
            const sag = 0.3 + d * 0.012;
            let last = a;
            const SEG = 6;
            for (let k = 1; k <= SEG; k++) {
              const u = k / SEG;
              const p = [a[0] + (c[0] - a[0]) * u, a[1] + (c[1] - a[1]) * u - sag * 4 * u * (1 - u), a[2] + (c[2] - a[2]) * u];
              b.beam(last, p, 0.012, 3, MAT.METAL);
              last = p;
            }
          }
        }
        prev = tops;
        count++;
      }
    }
    b.setTransform();
  }

  // Sítios no morro atrás da vila: casa, cerca em volta do terreiro e pés de fruta.
  const yards = []; // [x, z, ângulo, meia largura, meia profundidade] para cercar depois
  {
    let sitios = 0;
    for (let tries = 0; tries < 400 && sitios < 16; tries++) {
      const theta = BAY_ANGLE + (rand() * 2 - 1) * 0.75;
      const inland = 95 + rand() * 170;
      const [x, z] = at(theta, inland);
      if (distanceAt(x, z) > -60) continue;
      const e = 6;
      const gx = (heightAt(x + e, z) - heightAt(x - e, z)) / (2 * e);
      const gz = (heightAt(x, z + e) - heightAt(x, z - e)) / (2 * e);
      if (Math.hypot(gx, gz) > 0.22) continue;
      if (footprints.some(([fx, fz, fr]) => Math.hypot(x - fx, z - fz) < fr + 30)) continue;
      if (Math.hypot(x - island.lighthouse[0], z - island.lighthouse[2]) < 50) continue;
      const wall = WALL_COLORS[Math.floor(rand() * WALL_COLORS.length)];
      const roof = ROOF_COLORS[Math.floor(rand() * ROOF_COLORS.length)];
      const tw = theta + (rand() - 0.5) * 0.3;
      house(tw, inland, 6 + rand() * 2.5, 6.5 + rand() * 1.5, 1, wall, roof, rand(),
        { porch: rand() < 0.6, chimney: rand() < 0.75, style: hrand() < 0.5 ? 'hip' : 'gable', tank: hrand() < 0.3 });
      yards.push([x, z, facingSea(tw), 8 + rand() * 4, 8 + rand() * 4]);
      if (hrand() < 0.75) clothesline(houses[houses.length - 1]);
      sitios++;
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
  const moorings = []; // cabos dos barcos até o cais: [ponta no barco, cabeço]
  const brand = rng(seed + 505);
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
      lamps.push(b.xf([1.6, deckY + 3.9, s]));
      b.color = [0.12, 0.13, 0.14];
    }
    // Caixotes, barris e cestos de peixe espalhados pelo cais.
    for (const [lx, ls, kind] of [[-1.15, 18, 0], [-1.2, 19.1, 0], [-1.1, 33, 1], [-1.25, 47, 0], [-1.2, 48.1, 1],
      [-0.9, 64, 2], [-7.6, length - 4.5, 1], [-6.6, length - 4.3, 1], [7.4, length - 4.6, 0], [7.5, length - 3.5, 2]]) {
      if (kind === 0) {
        b.color = [0.55, 0.42, 0.28].map((c) => c * (0.85 + rand() * 0.25));
        const sz = 0.32 + rand() * 0.1;
        b.box(lx - sz, deckY, ls - sz, lx + sz, deckY + sz * 1.5, ls + sz, MAT.WOOD);
      } else if (kind === 1) {
        b.color = [0.38, 0.27, 0.18];
        b.frustum(lx, ls, deckY, deckY + 0.85, 0.3, 0.3, 9, MAT.WOOD, true);
        b.color = [0.2, 0.2, 0.22];
        b.frustum(lx, ls, deckY + 0.2, deckY + 0.26, 0.315, 0.315, 9, MAT.METAL);
        b.frustum(lx, ls, deckY + 0.6, deckY + 0.66, 0.315, 0.315, 9, MAT.METAL);
      } else {
        b.color = [0.62, 0.5, 0.3];
        b.frustum(lx, ls, deckY, deckY + 0.45, 0.32, 0.4, 9, MAT.PLAIN, true);
      }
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
      const bt = { x: lx, z: lz, ang: ang + (rand() - 0.5) * 0.15, len: 6 + rand() * 3, fenders: true };
      boats.push(bt);
      // Cabos de proa e de popa até cabeços na beira do cais.
      const edge = Math.sign(side) * 1.75;
      for (const end of [1, -1]) {
        const along = end * bt.len * 0.42;
        const bx = bt.x - Math.sin(bt.ang) * along;
        const bz = bt.z + Math.cos(bt.ang) * along;
        const [qx, qz] = pierPoint(edge, s + end * (bt.len * 0.55 + 1.2));
        moorings.push([[bx, bt.len * 0.2, bz], [qx, deckY + 0.35, qz]]);
      }
    }
  }
  // outros barcos fundeados na enseada
  for (let i = 0; i < 7; i++) {
    const theta = BAY_ANGLE + (rand() - 0.5) * 0.55;
    const [x, z] = at(theta, -(45 + rand() * 90));
    if (heightAt(x, z) > -1.5) continue;
    // Longe dos outros barcos e da ponta do cais, para não encavalar.
    if (boats.some((bt) => Math.hypot(bt.x - x, bt.z - z) < 14)) {
      rand();
      rand();
      continue;
    }
    boats.push({ x, z, ang: rand() * Math.PI * 2, len: 5.5 + rand() * 4 });
  }
  boats.forEach((bt, i) => {
    if (i >= 6) bt.anchor = true;
    bt.canopy = bt.len < 7.5 && brand() < 0.45;
    bt.canvas = CANVAS_COLORS[Math.floor(brand() * CANVAS_COLORS.length)];
    const boat = addBoat(b, bt, HULL_COLORS[i % HULL_COLORS.length]);
    // Metade dos barcos fundeados tem um pescador sentado no banco.
    if (i >= 6 && rand() < 0.6) {
      const along = -0.1 * boat.len;
      const px = boat.x - Math.sin(boat.ang) * along;
      const pz = boat.z + Math.cos(boat.ang) * along;
      people.push([px, boat.seatY, pz, -boat.ang + Math.PI / 2 * (rand() < 0.5 ? 1 : -1), 2, rand(), boat.x, boat.z]);
    }
  });
  // Cabos de amarração (um pouco caídos) e cabeços de ferro no cais.
  b.setTransform();
  b.aux = 0;
  for (const [a, c] of moorings) {
    b.color = [0.12, 0.12, 0.13];
    b.frustum(c[0], c[2], c[1] - 0.37, c[1] + 0.02, 0.1, 0.08, 6, MAT.METAL);
    b.color = [0.78, 0.72, 0.58];
    let last = a;
    const SEG = 6;
    for (let k = 1; k <= SEG; k++) {
      const u = k / SEG;
      const p = [a[0] + (c[0] - a[0]) * u, a[1] + (c[1] - a[1]) * u - 0.45 * 4 * u * (1 - u), a[2] + (c[2] - a[2]) * u];
      b.beam(last, p, 0.018, 3, MAT.PLAIN);
      last = p;
    }
  }
  // Rotas de quem veleja: círculos em volta de pontos no mar, conferidos para
  // ficar sempre em água funda, longe do cais e dos barcos parados.
  const routes = [];
  const pierTip = at(BAY_ANGLE + 0.11, -70);
  const circleOk = (cx, cz, r) => {
    for (let i = 0; i < 72; i++) {
      const a = (i / 72) * Math.PI * 2;
      const px = cx + Math.cos(a) * r;
      const pz = cz + Math.sin(a) * r;
      if (heightAt(px, pz) > -3) return false;
      if (Math.hypot(px - pierTip[0], pz - pierTip[1]) < 35) return false;
      if (boats.some((bt) => Math.hypot(bt.x - px, bt.z - pz) < 14)) return false;
    }
    return true;
  };
  const addRoute = (speed, heel = 0) => {
    for (let tries = 0; tries < 80; tries++) {
      const theta = BAY_ANGLE + (rand() - 0.5) * 0.5;
      const [cx, cz] = at(theta, -(200 + rand() * 120));
      const r = 70 + rand() * 90;
      if (!circleOk(cx, cz, r)) continue;
      const dir = rand() < 0.5 ? 1 : -1;
      const phi = rand() * Math.PI * 2;
      routes.push({ cx, cz, r, heel, w: (dir * speed) / r, x: cx + Math.cos(phi) * r, z: cz + Math.sin(phi) * r, ang: phi + (dir > 0 ? 0 : Math.PI) });
      return routes.length;
    }
    return 0;
  };
  // Marca a rota nos vértices do barco recém-feito (dezenas do campo w).
  const tagRoute = (first, route) => {
    for (let k = first; k < b.e.length; k += 4) b.e[k + 3] += route * 10;
  };

  // Jangadas: três velejando em volta da enseada e algumas fundeadas.
  const SAILS = [[0.92, 0.9, 0.84], [0.95, 0.93, 0.88], [0.85, 0.35, 0.2], [0.3, 0.5, 0.75], [0.93, 0.8, 0.45]];
  const jangadeiro = (jang, route) => {
    const along = -0.3 * jang.len;
    people.push([jang.x - Math.sin(jang.ang) * along, jang.seatY - 0.3, jang.z + Math.cos(jang.ang) * along,
      -jang.ang + (rand() - 0.5) * 0.6, 2, rand() + route * 10, jang.x, jang.z]);
  };
  for (let i = 0; i < 3; i++) {
    const route = addRoute(2.4 + rand() * 1.2, 0.11);
    if (!route) break;
    const R = routes[route - 1];
    const first = b.e.length;
    const jang = addJangada(b, { x: R.x, z: R.z, ang: R.ang, len: 5.2 + rand() * 1.3 }, SAILS[i % SAILS.length]);
    R.len = jang.len;
    tagRoute(first, route);
    jangadeiro(jang, route);
  }
  // Um barco a motor fazendo a volta mais depressa, com o piloto na popa.
  {
    const route = addRoute(4.2);
    if (route) {
      const R = routes[route - 1];
      const first = b.e.length;
      const boat = addBoat(b, { x: R.x, z: R.z, ang: R.ang, len: 6.5 }, HULL_COLORS[1]);
      R.len = boat.len;
      R.motor = 1;
      tagRoute(first, route);
      const along = -0.32 * boat.len;
      people.push([boat.x - Math.sin(boat.ang) * along, boat.seatY, boat.z + Math.cos(boat.ang) * along,
        -boat.ang, 2, rand() + route * 10, boat.x, boat.z]);
    }
  }
  let jangadas = 0;
  for (let tries = 0; tries < 60 && jangadas < 3; tries++) {
    const theta = BAY_ANGLE + (rand() - 0.5) * 0.9;
    const [jx, jz] = at(theta, -(70 + rand() * 200));
    if (heightAt(jx, jz) > -2) continue;
    if (boats.some((bt) => Math.hypot(bt.x - jx, bt.z - jz) < 18)) continue;
    if (routes.some((R) => Math.abs(Math.hypot(R.cx - jx, R.cz - jz) - R.r) < 16)) continue;
    const jang = addJangada(b, { x: jx, z: jz, ang: rand() * Math.PI * 2, len: 5.2 + rand() * 1.3 }, SAILS[(jangadas + 3) % SAILS.length]);
    boats.push({ x: jx, z: jz, ang: jang.ang, len: jang.len });
    jangadeiro(jang, 0);
    jangadas++;
  }

  // Gente andando pela rua da orla, pela praça e pela areia.
  const walk = (theta, inland, lengthM, dirSign = 1) => {
    const [wx, wz] = at(theta, inland);
    const [nx, nz] = at(theta + 0.002 * dirSign, inland);
    people.push([wx, 0, wz, headingOf(nx - wx, nz - wz), 0, rand(), lengthM, 0]);
  };
  // Na rua e na praça andam agora os moradores com rotina (npc.js); aqui só
  // se gastam os mesmos sorteios de antes para o resto da vila não mudar.
  for (let i = 0; i < 16 * 5 + 5 * 5; i++) rand();
  for (let i = 0; i < 7; i++) {
    const theta = BAY_ANGLE + (rand() * 2 - 1) * (VILLAGE_SPAN + 0.25);
    walk(theta, 2.5 + rand() * 5, 20 + rand() * 40, rand() < 0.5 ? 1 : -1);
  }

  // ------------------------------------------------------------------ orla e praça
  // Postes de luz e bancos na beira da rua da orla, virados para o mar.
  const benches = []; // [x, y do assento, z, direção]
  for (let t = -VILLAGE_SPAN + 0.02; t < VILLAGE_SPAN; t += 0.03) {
    const theta = BAY_ANGLE + t;
    if (Math.abs(angleDiff(theta, BAY_ANGLE + 0.11)) < 0.02) continue; // entrada do cais
    const [x, z] = at(theta, 13.9);
    b.setTransform(x, heightAt(x, z), z, facingSea(theta));
    b.aux = 0;
    b.color = [0.12, 0.13, 0.14];
    b.frustum(0, 0, -0.3, 4.3, 0.09, 0.06, 6, MAT.METAL);
    b.beam([0, 4.2, 0], [0, 4.35, 0.75], 0.04, 4, MAT.METAL);
    b.color = [0.95, 0.85, 0.6];
    b.box(-0.17, 3.95, 0.6, 0.17, 4.3, 0.95, MAT.LAMP);
    lamps.push(b.xf([0, 3.85, 0.78]));
    // banco entre um poste e outro
    const [bx, bz] = at(theta + 0.015, 12.9);
    if (rand() < 0.7) {
      benches.push([bx, heightAt(bx, bz) + 0.48, bz, headingOf(Math.cos(theta + 0.015), Math.sin(theta + 0.015))]);
      b.setTransform(bx, heightAt(bx, bz), bz, facingSea(theta + 0.015));
      b.color = [0.45, 0.32, 0.2];
      b.box(-0.9, 0.42, -0.22, 0.9, 0.48, 0.22, MAT.WOOD);
      b.box(-0.9, 0.55, -0.27, 0.9, 0.85, -0.22, MAT.WOOD);
      b.color = [0.15, 0.15, 0.16];
      for (const sx of [-0.75, 0.75]) b.box(sx - 0.04, -0.2, -0.22, sx + 0.04, 0.42, 0.2, MAT.METAL);
    }
  }
  b.setTransform();

  // Feira na praça: barracas de lona dos dois lados, com o feirante atrás.
  const stalls = [];
  const STALL_COLORS = [[0.85, 0.25, 0.18], [0.2, 0.45, 0.75], [0.95, 0.75, 0.2], [0.25, 0.6, 0.35], [0.92, 0.9, 0.85]];
  const GOODS = [[0.9, 0.5, 0.1], [0.85, 0.15, 0.1], [0.95, 0.85, 0.2], [0.35, 0.6, 0.2], [0.6, 0.35, 0.55], [0.8, 0.8, 0.78]];
  let stallN = 0;
  for (const side of [-1, 1]) {
    for (let inland = PLAZA.inner + 5; inland < PLAZA.outer - 4; inland += 6.5) {
      const theta = BAY_ANGLE + side * 0.034;
      const [x, z] = at(theta, inland);
      const y = heightAt(x, z);
      const ang = side > 0 ? theta + Math.PI : theta; // frente da barraca para o meio da praça
      b.setTransform(x, y, z, ang);
      b.aux = 0;
      b.color = [0.35, 0.27, 0.2];
      for (const [px, pz] of [[-1.4, -1], [1.4, -1], [-1.4, 1], [1.4, 1]]) {
        b.box(px - 0.05, -0.2, pz - 0.05, px + 0.05, pz > 0 ? 2.3 : 2.6, pz + 0.05, MAT.WOOD);
      }
      b.color = [0.5, 0.38, 0.26];
      b.box(-1.4, 0.8, 0.3, 1.4, 0.9, 1.05, MAT.WOOD);
      b.box(-1.35, 0, 0.95, 1.35, 0.8, 1.0, MAT.WOOD);
      // mercadoria em montinhos
      for (let g = 0; g < 5; g++) {
        b.color = GOODS[Math.floor(rand() * GOODS.length)];
        const gx = -1.1 + g * 0.55;
        b.dome(gx, 0.9, 0.68, 0.22, 6, 2, MAT.PLAIN);
      }
      // lona listrada
      const c0 = STALL_COLORS[stallN % STALL_COLORS.length];
      for (let k = 0; k < 6; k++) {
        b.color = k % 2 === 0 ? c0 : [0.95, 0.94, 0.9];
        const xa = -1.6 + k * (3.2 / 6);
        const xb = xa + 3.2 / 6;
        b.quad([xa, 2.3, 1.35], [xb, 2.3, 1.35], [xb, 2.65, -1.2], [xa, 2.65, -1.2], MAT.PLAIN);
        b.quad([xb, 2.29, 1.35], [xa, 2.29, 1.35], [xa, 2.64, -1.2], [xb, 2.64, -1.2], MAT.PLAIN);
      }
      b.setTransform();
      // feirante atrás da mesa, olhando para a frente da barraca
      const fx = x + Math.sin(ang) * 0.4;
      const fz = z - Math.cos(ang) * 0.4;
      people.push([fx, 0, fz, headingOf(-Math.sin(ang), Math.cos(ang)), 4, rand(), 0, 0]);
      footprints.push([x, z, 2.2]);
      stalls.push([x + -Math.sin(ang) * 2.0, z + Math.cos(ang) * 2.0, headingOf(Math.sin(ang), -Math.cos(ang))]);
      stallN++;
    }
  }

  // Varais de rede secando na areia, perto dos barcos.
  for (let i = 0; i < 6; i++) {
    const theta = BAY_ANGLE + (rand() - 0.5) * 0.6;
    const [x, z] = at(theta, 5 + rand() * 3);
    if (Math.abs(angleDiff(theta, BAY_ANGLE + 0.11)) < 0.03) continue;
    const y = heightAt(x, z);
    const ang = facingSea(theta) + Math.PI / 2 + (rand() - 0.5) * 0.4;
    b.setTransform(x, y, z, ang);
    b.aux = 0;
    const w = 2.5 + rand() * 1.5;
    b.color = [0.36, 0.28, 0.2];
    for (const sx of [-w / 2, w / 2]) b.frustum(sx, 0, -0.3, 1.8, 0.05, 0.04, 5, MAT.WOOD);
    b.beam([-w / 2 - 0.1, 1.75, 0], [w / 2 + 0.1, 1.75, 0], 0.035, 4, MAT.WOOD);
    // a rede pendurada: dois panos caindo do varal, um pouco abertos
    b.color = rand() < 0.5 ? [0.2, 0.32, 0.36] : [0.45, 0.25, 0.18];
    const hang = 1.1 + rand() * 0.4;
    for (const dz of [0.18, -0.18]) {
      b.quad([-w / 2 + 0.1, 1.74, 0], [w / 2 - 0.1, 1.74, 0], [w / 2 - 0.25, 1.74 - hang, dz], [-w / 2 + 0.25, 1.74 - hang, dz], MAT.PLAIN);
      b.quad([w / 2 - 0.1, 1.74, 0], [-w / 2 + 0.1, 1.74, 0], [-w / 2 + 0.25, 1.74 - hang, dz], [w / 2 - 0.25, 1.74 - hang, dz], MAT.PLAIN);
    }
    b.setTransform();
  }

  // Rodas de conversa na orla e na praça, cada um virado para o meio da roda.
  const circle = (theta, inland, n) => {
    const [cx, cz] = at(theta, inland);
    const a0 = rand() * Math.PI * 2;
    for (let k = 0; k < n; k++) {
      const a = a0 + (k / n) * Math.PI * 2 + (rand() - 0.5) * 0.4;
      const px = cx + Math.cos(a) * 0.85;
      const pz = cz + Math.sin(a) * 0.85;
      people.push([px, 0, pz, headingOf(cx - px, cz - pz), 3, rand(), 0, 0]);
    }
  };
  circle(BAY_ANGLE + 0.012, PLAZA.inner + 14, 3);
  circle(BAY_ANGLE - 0.018, PLAZA.inner + 24, 2);
  for (let i = 0; i < 4; i++) circle(BAY_ANGLE + (rand() * 2 - 1) * (VILLAGE_SPAN - 0.08), 16 + rand() * 4, 2 + Math.floor(rand() * 2));
  // Pescadores de tarrafa com os pés na água, virados para o mar.
  for (let i = 0; i < 4; i++) {
    const theta = BAY_ANGLE + (rand() * 2 - 1) * (VILLAGE_SPAN + 0.15);
    if (Math.abs(angleDiff(theta, BAY_ANGLE + 0.11)) < 0.03) continue;
    const [px, pz] = at(theta, -0.5 - rand() * 1.5);
    people.push([px, 0, pz, headingOf(Math.cos(theta), Math.sin(theta)) + (rand() - 0.5) * 0.4, 5, rand(), 0, 0]);
  }
  // Mais gente nas ruas de trás.
  for (let i = 0; i < 8; i++) {
    const theta = BAY_ANGLE + (rand() * 2 - 1) * (ROWS[1].span - 0.06);
    const street = STREETS[1 + (i % 2)];
    walk(theta, (street[0] + street[1]) / 2 + (rand() - 0.5) * 2, 12 + rand() * 18, rand() < 0.5 ? 1 : -1);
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
      if (Math.abs(angleDiff(theta, BAY_ANGLE)) < VILLAGE_SPAN + 0.05 && inland > 8 && inland < 90) {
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

  // Moitas: na borda da mata, nos quintais e no pé dos morros.
  let bushes = 0;
  for (let tries = 0; tries < 8000 && bushes < 360; tries++) {
    const x = (rand() - 0.5) * 1100;
    const z = (rand() - 0.5) * 1100;
    const d = distanceAt(x, z);
    if (d > -14) continue;
    const patch = shape.noise(x / 140 + 7.1, z / 140 - 3.3) + 0.35 * shape.noise(x / 40, z / 40);
    if (patch < -0.25 && rand() < 0.7) continue;
    if (occupied(x, z, 1.5)) continue;
    addBush(b, x, heightAt(x, z), z, rand);
    bushes++;
  }
  // Pedras: na beira da água em volta da ilha e soltas nos morros.
  let rocks = 0;
  for (let tries = 0; tries < 6000 && rocks < 140; tries++) {
    const theta = rand() * Math.PI * 2;
    const beach = rand() < 0.65;
    const inland = beach ? -2 + rand() * 8 : 30 + rand() * 200;
    const [x, z] = at(theta, inland);
    if (beach && Math.abs(angleDiff(theta, BAY_ANGLE)) < VILLAGE_SPAN + 0.1) continue; // praia da vila limpa
    if (occupied(x, z, 2)) continue;
    addRock(b, x, heightAt(x, z), z, (beach ? 0.4 : 0.6) + rand() * (beach ? 1.1 : 1.6), rand);
    rocks++;
  }
  // Cerca de estacas em volta dos sítios, com uma abertura na frente, e pés de fruta no quintal.
  for (const [x, z, ang, hw, hd] of yards) {
    const c = Math.cos(ang);
    const s = Math.sin(ang);
    const P = (lx, lz) => [x + lx * c - lz * s, z + lx * s + lz * c];
    const corners = [[-hw, -hd], [hw, -hd], [hw, hd], [1.6, hd], [-1.6, hd], [-hw, hd], [-hw, -hd]];
    for (let k = 0; k < corners.length - 1; k++) {
      if (k === 3) continue; // porteira
      const [ax, az] = corners[k];
      const [bx, bz] = corners[k + 1];
      const n = Math.max(1, Math.round(Math.hypot(bx - ax, bz - az) / 2.5));
      let prev = null;
      for (let i = 0; i <= n; i++) {
        const [px, pz] = P(ax + (bx - ax) * (i / n), az + (bz - az) * (i / n));
        const py = heightAt(px, pz);
        b.setTransform(px, py, pz, 0);
        b.color = [0.4, 0.31, 0.22];
        b.frustum(0, 0, -0.3, 1.05, 0.06, 0.05, 5, MAT.WOOD);
        b.setTransform();
        if (prev) {
          b.color = [0.42, 0.33, 0.23];
          for (const hy of [0.45, 0.9]) b.beam([prev[0], prev[1] + hy, prev[2]], [px, py + hy, pz], 0.03, 4, MAT.WOOD);
        }
        prev = [px, py, pz];
      }
    }
    for (let k = 0; k < 2; k++) {
      const [tx, tz] = P((rand() < 0.5 ? -1 : 1) * hw * (0.45 + rand() * 0.35), -hd * (0.3 + rand() * 0.5));
      addTree(b, tx, heightAt(tx, tz), tz, rand, 0.6);
    }
  }

  // Cerca de estacas e arame ao longo da trilha do farol.
  b.aux = 0;
  for (let p = 2; p < lighthousePath.length - 2; p++) {
    const [ax, az] = lighthousePath[p];
    const [cx, cz] = lighthousePath[p + 1];
    const len = Math.hypot(cx - ax, cz - az);
    const nx = -(cz - az) / len;
    const nz = (cx - ax) / len;
    const posts = Math.max(1, Math.round(len / 3));
    let prev = null;
    for (let k = 0; k <= posts; k++) {
      const t = k / posts;
      const px = ax + (cx - ax) * t + nx * 2.1;
      const pz = az + (cz - az) * t + nz * 2.1;
      const py = heightAt(px, pz);
      b.setTransform(px, py, pz, 0);
      b.color = [0.35, 0.28, 0.2];
      b.frustum(0, 0, -0.3, 1.15, 0.06, 0.05, 5, MAT.WOOD);
      b.setTransform();
      if (prev) {
        b.color = [0.3, 0.3, 0.3];
        for (const hy of [0.55, 0.95]) b.beam([prev[0], prev[1] + hy, prev[2]], [px, py + hy, pz], 0.012, 3, MAT.METAL);
      }
      prev = [px, py, pz];
    }
  }

  // Gaivotas sobre a enseada e a praia: [centro xyz, raio, vel. angular, fase, fase das asas, tamanho].
  const birds = [];
  for (let i = 0; i < 24; i++) {
    const theta = BAY_ANGLE + (rand() - 0.5) * 0.8;
    const [x, z] = at(theta, -(rand() * 170 - 25));
    const r = 12 + rand() * 40;
    const speed = 7 + rand() * 4;
    birds.push([x, 14 + rand() * 30, z, r, (rand() < 0.5 ? -1 : 1) * speed / r, rand() * 6.28, rand(), 0.85 + rand() * 0.3]);
  }

  // ------------------------------------------------------------------ caminhos
  // Grafo das ruas para os moradores: nós no meio de cada rua, nas
  // transversais, na praça, no cais e nas descidas para a praia; e os lugares
  // aonde eles vão (casa, cais, feira, lojas, bancos, praia, praça, igreja).
  const nav = { nodes: [], adj: [], pois: [], homes: [] };
  {
    const addNode = (x, z, y = 0) => {
      nav.nodes.push([x, y, z]);
      nav.adj.push([]);
      return nav.nodes.length - 1;
    };
    const link = (a, c) => {
      if (a < 0 || c < 0 || a === c) return;
      nav.adj[a].push(c);
      nav.adj[c].push(a);
    };
    const STEP = 0.012;
    const pierTheta = BAY_ANGLE + 0.11;
    const spans = [VILLAGE_SPAN, ROWS[0].span, ROWS[1].span, ROWS[2].span];
    const mids = STREETS.map(([a, c]) => (a + c) / 2);
    const street = []; // por rua: [{ th, id }] em ordem de ângulo
    for (let si = 0; si < STREETS.length; si++) {
      const inland = mids[si];
      const ths = [];
      for (let t = -spans[si]; t <= spans[si] + 1e-6; t += STEP) ths.push(BAY_ANGLE + t);
      for (const c of crossStreets) if (Math.abs(angleDiff(c, BAY_ANGLE)) <= spans[si]) ths.push(c);
      ths.push(BAY_ANGLE);
      if (si === 0) ths.push(pierTheta);
      ths.sort((p, q) => p - q);
      const list = [];
      for (const th of ths) {
        if (list.length && Math.abs(th - list[list.length - 1].th) < 0.003) continue;
        // a igreja fecha as ruas de trás no meio da vila
        const r = coast(th) - inland;
        if (si >= 2 && Math.abs(angleDiff(th, BAY_ANGLE)) * r < 9) {
          list.push({ th, id: -1 });
          continue;
        }
        const [x, z] = at(th, inland);
        list.push({ th, id: addNode(x, z) });
      }
      for (let k = 1; k < list.length; k++) link(list[k - 1].id, list[k].id);
      street.push(list);
    }
    const nodeAt = (si, th) => {
      const hit = street[si].find((n) => Math.abs(n.th - th) < 0.002);
      return hit ? hit.id : -1;
    };
    const radial = (th, from, to, a, c) => {
      // liga dois nós numa mesma direção, com nós no meio a cada ~4 m
      const n = Math.max(1, Math.round(Math.abs(to - from) / 4));
      let prev = a;
      for (let k = 1; k < n; k++) {
        const [x, z] = at(th, from + ((to - from) * k) / n);
        const id = addNode(x, z);
        link(prev, id);
        prev = id;
      }
      link(prev, c);
    };
    // transversais
    for (const c of crossStreets) {
      for (let si = 0; si + 1 < STREETS.length; si++) {
        const a = nodeAt(si, c);
        const d = nodeAt(si + 1, c);
        if (a >= 0 && d >= 0) radial(c, mids[si], mids[si + 1], a, d);
      }
    }
    // praça: do calçadão até a porta da igreja
    const churchDoor = addNode(...at(BAY_ANGLE, CHURCH_INLAND - 17));
    radial(BAY_ANGLE, mids[0], mids[1], nodeAt(0, BAY_ANGLE), nodeAt(1, BAY_ANGLE));
    radial(BAY_ANGLE, mids[1], CHURCH_INLAND - 17, nodeAt(1, BAY_ANGLE), churchDoor);
    nav.pois.push({ kind: 'igreja', x: at(BAY_ANGLE, CHURCH_INLAND - 16.5)[0], y: 0, z: at(BAY_ANGLE, CHURCH_INLAND - 16.5)[1],
      h: headingOf(-Math.cos(BAY_ANGLE), -Math.sin(BAY_ANGLE)), node: churchDoor });
    // cais: da rua da orla até a ponta, sobre o deck
    {
      const ang = facingSea(pierTheta);
      const [px, pz] = at(pierTheta, 8);
      const pp = (lx, ls) => [px + lx * Math.cos(ang) - ls * Math.sin(ang), pz + lx * Math.sin(ang) + ls * Math.cos(ang)];
      let prev = nodeAt(0, pierTheta);
      for (const ls of [-5, 0]) {
        const [x, z] = pp(0, ls);
        const id = addNode(x, z, ls < 0 ? 0 : 1.7);
        link(prev, id);
        prev = id;
      }
      const deck = [];
      for (let ls = 6; ls <= 72; ls += 6) {
        const [x, z] = pp(0, ls);
        const id = addNode(x, z, 1.7);
        link(prev, id);
        prev = id;
        deck.push([ls, id]);
      }
      // lugares de pescar dos dois lados do cais (longe dos pescadores fixos)
      const seaH = headingOf(-Math.sin(ang), Math.cos(ang));
      for (const [ls, id] of deck) {
        if (ls < 24) continue;
        for (const side of [-1, 1]) {
          const [x, z] = pp(side * 1.45, ls + 2);
          nav.pois.push({ kind: 'pesca', x, y: 1.7, z, h: headingOf(side * Math.cos(ang), side * Math.sin(ang)), node: id });
        }
      }
      const tip = deck[deck.length - 1][1];
      for (const lx of [-5.5, 0.5, 4.8]) {
        const [x, z] = pp(lx, 76.6);
        nav.pois.push({ kind: 'pesca', x, y: 1.7, z, h: seaH, node: tip });
      }
    }
    // descidas para a praia, entre um poste e o banco
    for (let t = -VILLAGE_SPAN + 0.02; t < VILLAGE_SPAN; t += 0.06) {
      const th = BAY_ANGLE + t + 0.006;
      if (Math.abs(angleDiff(th, pierTheta)) < 0.025) continue;
      const near = street[0].reduce((best, n) => (Math.abs(n.th - th) < Math.abs(best.th - th) ? n : best));
      const [sx, sz] = at(th, 12);
      const step = addNode(sx, sz);
      link(near.id, step);
      const [bx, bz] = at(th, 6);
      const sand = addNode(bx, bz);
      link(step, sand);
      for (let k = 0; k < 2; k++) {
        const [x, z] = at(th + (k - 0.5) * 0.006, 2.5 + k * 1.5);
        nav.pois.push({ kind: 'praia', x, y: 0, z, h: headingOf(Math.cos(th), Math.sin(th)), node: sand });
      }
    }
    // Liga um lugar ao nó mais perto.
    const nearest = (x, z) => {
      let best = -1;
      let bd = Infinity;
      nav.nodes.forEach(([nx, , nz], i) => {
        const d = (nx - x) ** 2 + (nz - z) ** 2;
        if (d < bd && nav.adj[i].length) {
          bd = d;
          best = i;
        }
      });
      return best;
    };
    for (const [x, y, z, h] of benches) nav.pois.push({ kind: 'banco', x, y, z, h, node: nearest(x, z) });
    for (const [x, z, h] of stalls) nav.pois.push({ kind: 'feira', x, y: 0, z, h, node: nearest(x, z) });
    for (let k = 0; k < 8; k++) {
      const th = BAY_ANGLE + (k % 2 ? 1 : -1) * (0.004 + 0.006 * (k >> 1));
      const [x, z] = at(th, PLAZA.inner + 1.5 + (k % 3) * 1.6);
      nav.pois.push({ kind: 'praca', x, y: 0, z, h: 0, node: nearest(x, z) });
    }
    for (const h of houses) {
      if (h.row < 0) continue;
      const [x, z] = at(h.theta, h.inland - h.depth / 2 - 0.35);
      const node = nearest(x, z);
      const face = headingOf(-Math.cos(h.theta), -Math.sin(h.theta));
      nav.homes.push({ x, y: 0, z, h: face, node, shop: h.shop });
      if (h.shop) {
        const [sx, sz] = at(h.theta, h.inland - h.depth / 2 - 1.0);
        nav.pois.push({ kind: 'loja', x: sx, y: 0, z: sz, h: face, node });
      }
    }
  }

  return {
    birds: new Float32Array(birds.flat()),
    geometry: b.build(),
    people: new Float32Array(people.flat()),
    mask,
    maskRes: res,
    lampHeight,
    lamps: new Float32Array(lamps.flat()),
    nav,
    houses,
    routes: new Float32Array(Array.from({ length: 16 }, (_, i) => {
      const R = routes[i >> 2];
      return R ? [R.cx, R.cz, R.w, R.heel][i & 3] : 0;
    })),
    // Para a esteira na água: onde cada barco começa, comprimento e se é a motor.
    routeBoats: new Float32Array(Array.from({ length: 16 }, (_, i) => {
      const R = routes[i >> 2];
      return R ? [R.x, R.z, R.len || 0, R.motor || 0][i & 3] : 0;
    })),
    chimneys: new Float32Array(chimneys.flat()),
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
function addBoat(b, { x, z, ang, len, fenders = false, anchor = false, canopy = false, canvas = [0.85, 0.82, 0.74] }, color) {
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
    // Flâmula no topo do mastro, tremulando (pano solto na ponta).
    const fy = D + len * 0.6 - 0.05;
    const fz = -len * 0.1 - 0.03;
    b.color = [0.9, 0.15, 0.12];
    const fl = [0, 0, 1];
    b.aux = 0;
    b.vertex([0, fy, fz], fl, MAT.SAIL, 0, 0);
    b.vertex([0, fy - 0.32, fz], fl, MAT.SAIL, 0, 0);
    b.aux = 1;
    b.vertex([0.02, fy - 0.16, fz - 0.75], fl, MAT.SAIL, 0, 0);
    b.aux = 0;
  }
  // Verdugo: friso de madeira ao longo da borda, dos dois lados.
  b.color = [color[0] * 0.55, color[1] * 0.55, color[2] * 0.55];
  for (const k of [0, 12]) {
    const sx = k === 0 ? 1 : -1;
    let last = null;
    for (let s = 0; s <= N; s++) {
      const t = stations[s];
      const p = ring(t)[k];
      const q = [p[0] + sx * 0.035, p[1] - 0.06, p[2]];
      if (last) b.beam(last, q, 0.04, 4, MAT.HULL);
      last = q;
    }
  }
  // Roda de proa: a peça de madeira que fecha a proa e sobe acima da borda.
  b.color = [0.36, 0.27, 0.18];
  b.beam([0, keel(1) + 0.02, len / 2 + 0.03], [0, sheer(1) + 0.22, len / 2 + 0.1], 0.05, 5, MAT.HULL, 0.04);
  if (fenders) {
    // Pneus velhos pendurados de defensa, dos dois lados.
    b.color = [0.07, 0.07, 0.08];
    for (const sx of [1, -1]) {
      for (const t of [0.3, 0.55]) {
        const hw = halfW(t) + 0.02;
        const zz = (t - 0.5) * len;
        b.beam([sx * hw, D * 0.35, zz], [sx * (hw + 0.13), D * 0.35, zz], 0.2, 8, MAT.HULL);
        b.color = [0.78, 0.72, 0.58];
        b.beam([sx * (hw + 0.06), D * 0.55, zz], [sx * (hw - 0.02), sheer(t) + 0.02, zz], 0.012, 3, MAT.HULL);
        b.color = [0.07, 0.07, 0.08];
      }
    }
  }
  if (anchor) {
    // Cabo da âncora saindo da proa e entrando na água.
    b.color = [0.78, 0.72, 0.58];
    b.beam([0, sheer(1) + 0.1, len / 2 + 0.05], [0, -3.5, len / 2 + 4.5], 0.018, 3, MAT.HULL);
  }
  if (canopy && len <= 7.5) {
    // Toldo de lona sobre quatro varas, para o sol do meio-dia.
    const zA = -len * 0.3;
    const zB = len * 0.08;
    const hw = halfW(0.35) * 0.82;
    const top = D + 1.55;
    b.color = [0.55, 0.55, 0.57];
    for (const sx of [-hw, hw]) for (const zz of [zA, zB]) b.beam([sx, D * 0.66, zz], [sx, top, zz], 0.025, 4, MAT.HULL);
    b.color = canvas;
    const sag = 0.08;
    b.quad([-hw - 0.05, top, zA - 0.1], [hw + 0.05, top, zA - 0.1], [hw + 0.05, top - sag, (zA + zB) / 2], [-hw - 0.05, top - sag, (zA + zB) / 2], MAT.HULL);
    b.quad([-hw - 0.05, top - sag, (zA + zB) / 2], [hw + 0.05, top - sag, (zA + zB) / 2], [hw + 0.05, top, zB + 0.1], [-hw - 0.05, top, zB + 0.1], MAT.HULL);
    for (const sx of [-1, 1]) {
      const xe = sx * (hw + 0.05);
      b.quad([xe, top, zA - 0.1], [xe, top - 0.22, zA - 0.1], [xe, top - 0.22 - sag, (zA + zB) / 2], [xe, top - sag, (zA + zB) / 2], MAT.HULL);
      b.quad([xe, top - sag, (zA + zB) / 2], [xe, top - 0.22 - sag, (zA + zB) / 2], [xe, top - 0.22, zB + 0.1], [xe, top, zB + 0.1], MAT.HULL);
    }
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
  // Leme de tábua na popa e a cana que o mestre segura.
  b.color = [0.4, 0.3, 0.2];
  b.box(-0.03, -0.85, -len / 2 - 0.55, 0.03, deck + 0.25, -len / 2 - 0.12, MAT.HULL);
  b.beam([0, deck + 0.2, -len / 2 - 0.15], [0.05, deck + 0.45, -len * 0.3], 0.03, 4, MAT.HULL);
  // Samburá (cesto de peixe) e a pedra da poita amarrada no banco.
  b.color = [0.62, 0.5, 0.3];
  b.frustum(0.32, -len * 0.05, deck, deck + 0.38, 0.16, 0.2, 7, MAT.HULL);
  b.color = [0.45, 0.44, 0.42];
  b.dome(-0.35, deck, len * 0.3, 0.16, 6, 3, MAT.HULL);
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

const sub3 = (a, c) => [a[0] - c[0], a[1] - c[1], a[2] - c[2]];
const cross3 = (a, c) => [a[1] * c[2] - a[2] * c[1], a[2] * c[0] - a[0] * c[2], a[0] * c[1] - a[1] * c[0]];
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
function addTree(b, x, y, z, rand, scale = 1) {
  const h = 2.2 + rand() * 2.0; // altura do tronco até a copa
  b.setTransform(x, y, z, rand() * 6.28, scale);
  b.aux = rand() * 6.28;
  b.color = [0.25, 0.2, 0.15];
  b.frustum(0, 0, -0.5, h * 0.75, 0.26, 0.16, 7, MAT.BARK);
  // Algumas árvores estão floridas: ipê-amarelo, ipê-rosa ou flamboyant. A
  // escolha vem da posição (não do sorteio), para o resto do mapa não mudar.
  const ph = (k) => { const v = Math.sin(x * 12.9898 + z * 78.233 + k * 37.719) * 43758.5453; return v - Math.floor(v); };
  const bloom = ph(1) < (scale < 1 ? 0.25 : 0.09);
  const FLOWERS = [[0.5, 0.36, 0.03], [0.36, 0.11, 0.26], [0.45, 0.06, 0.03]];
  const flower = FLOWERS[Math.floor(ph(2) * 3) % 3];
  let cardNo = 0;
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
    const cards = Math.round(24 + r * 17);
    for (let i = 0; i < cards; i++) {
      // Ponto no cacho, mais perto da superfície que do centro.
      let d = [rand() * 2 - 1, rand() * 2 - 1, rand() * 2 - 1];
      const len = Math.hypot(d[0], d[1], d[2]) || 1;
      d = d.map((v) => v / len);
      const t = 0.3 + 0.6 * Math.pow(rand(), 0.55);
      const p = [c[0] + d[0] * r * t, c[1] + d[1] * r * t * 0.8, c[2] + d[2] * r * t];
      // Normal da copa inteira (bola achatada) neste ponto.
      const o = [p[0] - crown[0], (p[1] - crown[1]) * 1.3, p[2] - crown[2]];
      const ol = Math.hypot(o[0], o[1], o[2]) || 1;
      const nrm = [o[0] / ol, o[1] / ol, o[2] / ol];
      // Mais escuro por dentro e por baixo da copa.
      const inner = Math.min(1, ol / (crownR * 1.3));
      const shade = (0.45 + 0.55 * inner) * (0.8 + 0.25 * (nrm[1] * 0.5 + 0.5)) * (0.85 + rand() * 0.3);
      b.color = [base[0] * shade, base[1] * shade, base[2] * shade];
      // Árvore florida: a maior parte dos cartões vira cacho de flor, mais
      // clara por fora.
      cardNo++;
      if (bloom && ph(10 + cardNo) < 0.78) {
        const fs = (0.6 + 0.4 * inner) * (0.85 + 0.3 * ph(500 + cardNo));
        b.color = [flower[0] * fs, flower[1] * fs, flower[2] * fs];
      }
      // Cartão com orientação qualquer.
      const size = 0.85 + rand() * 0.5;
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


// Moita: bola achatada de cartões de folhas, rente ao chão.
function addBush(b, x, y, z, rand) {
  b.setTransform(x, y, z, rand() * 6.28);
  const r = 0.6 + rand() * 0.8;
  const base = [0.05 + 0.03 * rand(), 0.09 + 0.035 * rand(), 0.03 + 0.012 * rand()];
  const cards = Math.round(10 + r * 10);
  for (let i = 0; i < cards; i++) {
    let d = [rand() * 2 - 1, rand() * 0.9, rand() * 2 - 1];
    const len = Math.hypot(d[0], d[1], d[2]) || 1;
    d = d.map((v) => v / len);
    const t = 0.35 + 0.6 * Math.pow(rand(), 0.6);
    const p = [d[0] * r * t, r * 0.45 + d[1] * r * t * 0.7, d[2] * r * t];
    const nrm = norm([d[0], d[1] + 0.4, d[2]]);
    const shade = (0.55 + 0.45 * t) * (0.85 + rand() * 0.3);
    b.color = [base[0] * shade, base[1] * shade, base[2] * shade];
    const size = 0.55 + rand() * 0.35;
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
  b.aux = 0;
  b.setTransform();
}

// Pedra: meia esfera achatada e deformada, meio enterrada.
function addRock(b, x, y, z, size, rand) {
  b.setTransform(x, y - size * 0.25, z, rand() * 6.28);
  b.aux = 1; // pedra solta: o shader usa a textura de rocha
  const g = 0.45 + rand() * 0.15;
  b.color = [g, g * 0.97, g * 0.92];
  const first = b.p.length;
  b.dome(0, 0, 0, size, 7, 3, MAT.STONE);
  // deforma cada ponto pela sua direção (mesmo deslocamento nos vértices repetidos)
  const sy = 0.55 + rand() * 0.35;
  const k1 = rand() * 6.28;
  const k2 = rand() * 6.28;
  for (let i = first; i < b.p.length; i += 3) {
    const dx = b.p[i] - x;
    const dy = b.p[i + 1] - (y - size * 0.25);
    const dz = b.p[i + 2] - z;
    const a = Math.atan2(dz, dx);
    const f = 1 + 0.18 * Math.sin(a * 3 + k1) + 0.1 * Math.sin(a * 5 + k2 + dy);
    b.p[i] = x + dx * f;
    b.p[i + 1] = y - size * 0.25 + dy * sy * f;
    b.p[i + 2] = z + dz * f;
  }
  b.aux = 0;
  b.setTransform();
}
