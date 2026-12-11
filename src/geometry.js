// Montagem de geometria por código: um construtor de triângulos com cor e
// material por vértice, o farol e o facho de luz.

// Materiais (primeiro valor do atributo a_extra). Os outros três valores são
// coordenadas de textura (u, v) e um número livre (semente, fase etc.).
export const MAT = {
  PLAIN: 0, // cor lisa
  WALL: 1, // parede com janelas, porta e rodapé
  ROOF: 2, // telhado de telha de barro
  TOWER: 3, // torre do farol, listrada
  LAMP: 4, // vidro da lanterna, acende à noite
  METAL: 5,
  STONE: 6,
  WOOD: 7, // tábuas
  LEAF: 8, // folha de coqueiro, balança com o vento
  BARK: 9, // tronco
  HULL: 10, // casco de barco, balança na água
  CANOPY: 11, // copa de árvore
  SAIL: 12, // vela de pano: tremula; u, v guardam o centro do barco, w a folga
  LEAVES: 13, // cartão de folhas da copa: o shader desenha as folhas e recorta o resto
  CLOTH: 14, // roupa no varal: balança com o vento (v = 0 em cima, 1 embaixo)
};

export class Builder {
  constructor() {
    this.p = [];
    this.n = [];
    this.c = [];
    this.e = [];
    this.color = [0.8, 0.8, 0.8];
    this.aux = 0;
    // Transformação atual: rotação em Y, escala uniforme e translação.
    this.cos = 1;
    this.sin = 0;
    this.scale = 1;
    this.tx = 0;
    this.ty = 0;
    this.tz = 0;
  }

  setTransform(x = 0, y = 0, z = 0, angle = 0, scale = 1) {
    this.tx = x;
    this.ty = y;
    this.tz = z;
    this.cos = Math.cos(angle);
    this.sin = Math.sin(angle);
    this.scale = scale;
    return this;
  }

  // Rotação em Y: (x, z) -> (x cos - z sin, x sin + z cos)
  xf(p) {
    const s = this.scale;
    return [
      this.tx + (p[0] * this.cos - p[2] * this.sin) * s,
      this.ty + p[1] * s,
      this.tz + (p[0] * this.sin + p[2] * this.cos) * s,
    ];
  }

  xn(n) {
    return [n[0] * this.cos - n[2] * this.sin, n[1], n[0] * this.sin + n[2] * this.cos];
  }

  vertex(p, n, mat, u = 0, v = 0) {
    const q = this.xf(p);
    const m = this.xn(n);
    this.p.push(q[0], q[1], q[2]);
    this.n.push(m[0], m[1], m[2]);
    this.c.push(this.color[0], this.color[1], this.color[2]);
    this.e.push(mat, u, v, this.aux);
  }

  // Triângulo com normais por vértice e uv opcionais ([u, v] por vértice).
  tri(a, b, c, na, nb, nc, mat, ua = [0, 0], ub = [0, 0], uc = [0, 0]) {
    this.vertex(a, na, mat, ua[0], ua[1]);
    this.vertex(b, nb, mat, ub[0], ub[1]);
    this.vertex(c, nc, mat, uc[0], uc[1]);
  }

  // Quadrilátero plano a-b-c-d; a normal é (d - a) × (b - a). uv em metros.
  quad(a, b, c, d, mat, uv = null) {
    const nn = norm(cross(sub(d, a), sub(b, a)));
    const t = uv || [[0, 0], [1, 0], [1, 1], [0, 1]];
    this.tri(a, b, c, nn, nn, nn, mat, t[0], t[1], t[2]);
    this.tri(a, c, d, nn, nn, nn, mat, t[0], t[2], t[3]);
  }

  // Caixa com uv em metros: u ao longo da face, v na altura a partir de vBase.
  box(x0, y0, z0, x1, y1, z1, mat, { vBase = y0, top = true, bottom = false } = {}) {
    const v0 = y0 - vBase;
    const v1 = y1 - vBase;
    const w = x1 - x0;
    const d = z1 - z0;
    // frente (+z), direita (+x), fundos (-z), esquerda (-x)
    this.quad([x1, y0, z1], [x0, y0, z1], [x0, y1, z1], [x1, y1, z1], mat, [[0, v0], [w, v0], [w, v1], [0, v1]]);
    this.quad([x1, y0, z0], [x1, y0, z1], [x1, y1, z1], [x1, y1, z0], mat, [[0, v0], [d, v0], [d, v1], [0, v1]]);
    this.quad([x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], mat, [[0, v0], [w, v0], [w, v1], [0, v1]]);
    this.quad([x0, y0, z1], [x0, y0, z0], [x0, y1, z0], [x0, y1, z1], mat, [[0, v0], [d, v0], [d, v1], [0, v1]]);
    if (top) this.quad([x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1], mat, [[0, 0], [w, 0], [w, d], [0, d]]);
    if (bottom) this.quad([x0, y0, z0], [x0, y0, z1], [x1, y0, z1], [x1, y0, z0], mat);
  }

  // Tronco de cone com normais suaves (r0 embaixo, r1 em cima). v = altura.
  frustum(cx, cz, y0, y1, r0, r1, seg, mat, capTop = false) {
    const slope = (r0 - r1) / (y1 - y0);
    for (let i = 0; i < seg; i++) {
      const a0 = (i / seg) * Math.PI * 2;
      const a1 = ((i + 1) / seg) * Math.PI * 2;
      const c0 = Math.cos(a0), s0 = Math.sin(a0), c1 = Math.cos(a1), s1 = Math.sin(a1);
      const n0 = norm([c0, slope, s0]);
      const n1 = norm([c1, slope, s1]);
      const u0 = (i / seg) * Math.PI * 2 * r0;
      const u1 = ((i + 1) / seg) * Math.PI * 2 * r0;
      const b0 = [cx + c0 * r0, y0, cz + s0 * r0];
      const b1 = [cx + c1 * r0, y0, cz + s1 * r0];
      const t0 = [cx + c0 * r1, y1, cz + s0 * r1];
      const t1 = [cx + c1 * r1, y1, cz + s1 * r1];
      this.tri(b0, t0, b1, n0, n0, n1, mat, [u0, y0], [u0, y1], [u1, y0]);
      this.tri(b1, t0, t1, n1, n0, n1, mat, [u1, y0], [u0, y1], [u1, y1]);
      if (capTop) {
        this.tri([cx, y1, cz], t1, t0, [0, 1, 0], [0, 1, 0], [0, 1, 0], mat, [0, y1], [0, y1], [0, y1]);
      }
    }
  }

  // Cilindro (ou cone, se r1 for diferente de r0) entre dois pontos quaisquer.
  // u dá a volta (em metros), v vai ao longo do eixo (em metros).
  beam(a, c, r0, seg, mat, r1 = r0) {
    const axis = sub(c, a);
    const len = Math.hypot(axis[0], axis[1], axis[2]) || 1;
    const d = [axis[0] / len, axis[1] / len, axis[2] / len];
    const ref = Math.abs(d[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
    const e1 = norm(cross(d, ref));
    const e2 = cross(d, e1);
    const slope = (r0 - r1) / len;
    const ring = (i, r, base) => {
      const ang = (i / seg) * Math.PI * 2;
      const cs = Math.cos(ang);
      const sn = Math.sin(ang);
      const dir = [e1[0] * cs + e2[0] * sn, e1[1] * cs + e2[1] * sn, e1[2] * cs + e2[2] * sn];
      const pos = [base[0] + dir[0] * r, base[1] + dir[1] * r, base[2] + dir[2] * r];
      const n = norm([dir[0] + d[0] * slope, dir[1] + d[1] * slope, dir[2] + d[2] * slope]);
      return { pos, n, u: (i / seg) * Math.PI * 2 * r0 };
    };
    for (let i = 0; i < seg; i++) {
      const p0 = ring(i, r0, a);
      const p1 = ring(i + 1, r0, a);
      const q0 = ring(i, r1, c);
      const q1 = ring(i + 1, r1, c);
      this.tri(p0.pos, q0.pos, p1.pos, p0.n, q0.n, p1.n, mat, [p0.u, 0], [q0.u, len], [p1.u, 0]);
      this.tri(p1.pos, q0.pos, q1.pos, p1.n, q0.n, q1.n, mat, [p1.u, 0], [q0.u, len], [p1.u, len]);
    }
  }

  disk(cx, cz, y, r, seg, mat, down = false) {
    for (let i = 0; i < seg; i++) {
      const a0 = (i / seg) * Math.PI * 2;
      const a1 = ((i + 1) / seg) * Math.PI * 2;
      const p0 = [cx + Math.cos(a0) * r, y, cz + Math.sin(a0) * r];
      const p1 = [cx + Math.cos(a1) * r, y, cz + Math.sin(a1) * r];
      const nn = down ? [0, -1, 0] : [0, 1, 0];
      if (down) this.tri([cx, y, cz], p0, p1, nn, nn, nn, mat, [0, y], [0, y], [0, y]);
      else this.tri([cx, y, cz], p1, p0, nn, nn, nn, mat, [0, y], [0, y], [0, y]);
    }
  }

  dome(cx, cy, cz, r, seg, rings, mat) {
    for (let j = 0; j < rings; j++) {
      const v0 = (j / rings) * Math.PI * 0.5;
      const v1 = ((j + 1) / rings) * Math.PI * 0.5;
      for (let i = 0; i < seg; i++) {
        const a0 = (i / seg) * Math.PI * 2;
        const a1 = ((i + 1) / seg) * Math.PI * 2;
        const pt = (a, v) => [Math.cos(a) * Math.cos(v), Math.sin(v), Math.sin(a) * Math.cos(v)];
        const n00 = pt(a0, v0), n10 = pt(a1, v0), n01 = pt(a0, v1), n11 = pt(a1, v1);
        const P = (nn) => [cx + nn[0] * r, cy + nn[1] * r, cz + nn[2] * r];
        const V = (nn) => [0, cy + nn[1] * r];
        this.tri(P(n00), P(n01), P(n10), n00, n01, n10, mat, V(n00), V(n01), V(n10));
        this.tri(P(n10), P(n01), P(n11), n10, n01, n11, mat, V(n10), V(n01), V(n11));
      }
    }
  }

  // Telhado de duas águas ao longo do eixo X, com beiral. As empenas usam
  // wallMat; as águas usam o material de telhado com uv (ao longo, subindo).
  gable(x0, x1, z0, z1, y, peak, overhang, wallMat, vBase, wallColor, roofColor) {
    const zm = (z0 + z1) / 2;
    const half = (z1 - z0) / 2;
    const slopeLen = Math.hypot(half + overhang, peak + overhang * (peak / half));
    // Empenas (triângulos de parede).
    const saved = this.color;
    this.color = wallColor;
    const top0 = [x0, y + peak, zm];
    const top1 = [x1, y + peak, zm];
    const vb = y - vBase;
    this.tri([x0, y, z1], top0, [x0, y, z0], [-1, 0, 0], [-1, 0, 0], [-1, 0, 0], wallMat,
      [z1 - z0, vb], [half, vb + peak], [0, vb]);
    this.tri([x1, y, z0], top1, [x1, y, z1], [1, 0, 0], [1, 0, 0], [1, 0, 0], wallMat,
      [0, vb], [half, vb + peak], [z1 - z0, vb]);
    // Águas do telhado, com beiral.
    this.color = roofColor;
    const drop = overhang * (peak / half);
    const ex0 = x0 - overhang;
    const ex1 = x1 + overhang;
    const ridge0 = [ex0, y + peak, zm];
    const ridge1 = [ex1, y + peak, zm];
    const eaveF0 = [ex0, y - drop, z0 - overhang];
    const eaveF1 = [ex1, y - drop, z0 - overhang];
    const eaveB0 = [ex0, y - drop, z1 + overhang];
    const eaveB1 = [ex1, y - drop, z1 + overhang];
    const L = ex1 - ex0;
    this.quad(eaveF0, eaveF1, ridge1, ridge0, MAT.ROOF, [[0, 0], [L, 0], [L, slopeLen], [0, slopeLen]]);
    this.quad(eaveB1, eaveB0, ridge0, ridge1, MAT.ROOF, [[0, 0], [L, 0], [L, slopeLen], [0, slopeLen]]);
    // Parte de baixo do beiral, para não ver através do telhado.
    this.quad(eaveF1, eaveF0, [ex0, y - drop + 0.05, z0], [ex1, y - drop + 0.05, z0], MAT.WOOD);
    this.quad(eaveB0, eaveB1, [ex1, y - drop + 0.05, z1], [ex0, y - drop + 0.05, z1], MAT.WOOD);
    this.color = saved;
  }

  // Telhado de quatro águas em pirâmide (torres e casas pequenas).
  pyramid(x0, x1, z0, z1, y, peak, overhang) {
    const cx = (x0 + x1) / 2;
    const cz = (z0 + z1) / 2;
    const top = [cx, y + peak, cz];
    const a = [x0 - overhang, y, z0 - overhang];
    const b = [x1 + overhang, y, z0 - overhang];
    const c = [x1 + overhang, y, z1 + overhang];
    const d = [x0 - overhang, y, z1 + overhang];
    const side = (p, q) => {
      const n = norm(cross(sub(q, p), sub(top, p)));
      const len = Math.hypot(q[0] - p[0], q[2] - p[2]);
      const h = Math.hypot(peak, (z1 - z0) / 2 + overhang);
      this.tri(p, q, top, n, n, n, MAT.ROOF, [0, 0], [len, 0], [len / 2, h]);
    };
    side(b, a);
    side(c, b);
    side(d, c);
    side(a, d);
  }

  build() {
    const positions = new Float32Array(this.p);
    const normals = new Float32Array(this.n);
    const colors = new Float32Array(this.c);
    const extras = new Float32Array(this.e);
    extras.size = 4;
    return { positions, normals, colors, extras };
  }
}

export function norm(v) {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
}
export const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const cross = (a, b) => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];

// Farol e casa do faroleiro, com a base em (x, y, z). Retorna a altura da lâmpada.
export function addLighthouse(b, x, y, z) {
  b.setTransform(x, y, z, 0.4);
  b.aux = 0;
  const seg = 32;
  b.color = [0.55, 0.53, 0.5];
  b.frustum(0, 0, -6, 1.2, 6.2, 5.6, seg, MAT.STONE, true);
  b.color = [0.92, 0.92, 0.88];
  b.frustum(0, 0, 1.2, 24, 4.4, 2.9, seg, MAT.TOWER);
  b.color = [0.07, 0.08, 0.09];
  b.disk(0, 0, 24, 4.1, seg, MAT.METAL, true);
  b.frustum(0, 0, 24, 24.5, 4.1, 4.1, seg, MAT.METAL, true);
  // Grade da galeria: postes finos e corrimão.
  for (let i = 0; i < 24; i++) {
    const a = (i / 24) * Math.PI * 2;
    b.frustum(Math.cos(a) * 3.95, Math.sin(a) * 3.95, 24.5, 25.6, 0.05, 0.05, 4, MAT.METAL);
  }
  b.frustum(0, 0, 25.5, 25.65, 4.0, 4.0, seg, MAT.METAL);
  b.frustum(0, 0, 24.5, 25.2, 2.6, 2.6, seg, MAT.METAL);
  b.color = [0.06, 0.08, 0.09];
  b.frustum(0, 0, 25.2, 28.4, 2.4, 2.4, seg, MAT.LAMP);
  b.color = [0.07, 0.08, 0.09];
  b.frustum(0, 0, 28.4, 28.8, 2.8, 2.8, seg, MAT.METAL, true);
  b.color = [0.55, 0.07, 0.05];
  b.dome(0, 28.8, 0, 2.5, seg, 8, MAT.METAL);
  b.color = [0.07, 0.08, 0.09];
  b.frustum(0, 0, 31.2, 32.4, 0.25, 0.05, 8, MAT.METAL);

  // Casa do faroleiro.
  const wall = [0.93, 0.91, 0.84];
  const roof = [0.62, 0.25, 0.14];
  b.color = wall;
  b.aux = 0.37;
  b.box(5, -5, -3.5, 14, 3.4, 3.5, MAT.WALL, { vBase: 0, top: false });
  b.gable(5, 14, -3.5, 3.5, 3.4, 2.4, 0.5, MAT.WALL, 0, wall, roof);
  b.setTransform();
  return 26.8;
}

// Dois cones opostos que formam o facho. Atributo extra: 0 no vértice, 1 na ponta.
export function beamGeometry(length = 900, radius = 70, seg = 24) {
  const p = [];
  const n = [];
  const e = [];
  for (const dir of [1, -1]) {
    for (let i = 0; i < seg; i++) {
      const a0 = (i / seg) * Math.PI * 2;
      const a1 = ((i + 1) / seg) * Math.PI * 2;
      const r = (a) => [dir * length, Math.cos(a) * radius, Math.sin(a) * radius];
      const nn = (a) => norm([dir * (radius / length), Math.cos(a), Math.sin(a)]);
      p.push(0, 0, 0, ...r(a0), ...r(a1));
      n.push(...nn((a0 + a1) / 2), ...nn(a0), ...nn(a1));
      e.push(0, 1, 1);
    }
  }
  const extras = new Float32Array(e);
  extras.size = 1;
  return { positions: new Float32Array(p), normals: new Float32Array(n), extras };
}

// Um tufo de grama: sete folhas com três segmentos cada e uma ponta.
// Posição: x = lado da folha (-1 a 1), y = altura relativa (0 a 1),
// z = qual folha. O shader da grama dá forma, tamanho e vento.
export function grassTuftGeometry(blades = 7, segments = 3) {
  const pos = [];
  const idx = [];
  for (let k = 0; k < blades; k++) {
    const start = pos.length / 3;
    for (let s = 0; s < segments; s++) {
      const y = s / segments;
      pos.push(-1, y, k, 1, y, k);
    }
    pos.push(0, 1, k);
    for (let s = 0; s < segments - 1; s++) {
      const a = start + s * 2;
      idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
    const last = start + (segments - 1) * 2;
    idx.push(last, last + 1, last + 2);
  }
  return { positions: new Float32Array(pos), indices: new Uint16Array(idx) };
}

// Gaivota pequena e simples: corpo, cabeça, cauda e duas asas em dois trechos.
// O "extra" de cada vértice diz onde ele está na envergadura (-1 a 1), para o
// shader dobrar as asas. Comprimento ~1 (o shader multiplica pelo tamanho).
export function gullGeometry() {
  const p = [];
  const e = [];
  const c = [];
  const WHITE = [0.92, 0.92, 0.9];
  const GRAY = [0.62, 0.64, 0.67];
  const BLACK = [0.08, 0.08, 0.09];
  const YELLOW = [0.9, 0.7, 0.2];
  const tri = (a, b, d, col, ea = 0, eb = 0, ed = 0) => {
    for (const [v, ex] of [[a, ea], [b, eb], [d, ed]]) {
      p.push(...v);
      e.push(ex);
      c.push(...col);
    }
  };
  const both = (a, b, d, col, ea, eb, ed) => {
    tri(a, b, d, col, ea, eb, ed);
    tri(a, d, b, col, ea, ed, eb);
  };
  // corpo: losango alongado (+z é a frente)
  const nose = [0, 0.02, 0.5];
  const tail = [0, 0.02, -0.5];
  const top = [0, 0.1, 0];
  const bot = [0, -0.07, 0];
  const l = [-0.09, 0, 0.05];
  const r = [0.09, 0, 0.05];
  for (const [a, b] of [[l, top], [top, r], [r, bot], [bot, l]]) {
    both(nose, a, b, WHITE, 0, 0, 0);
    both(tail, a, b, WHITE, 0, 0, 0);
  }
  both([0, 0.02, 0.5], [0.02, 0.0, 0.62], [-0.02, 0.0, 0.62], YELLOW, 0, 0, 0);
  // asas: trecho de dentro (cinza) e ponta (preta)
  for (const s of [-1, 1]) {
    const root0 = [s * 0.06, 0.04, 0.16];
    const root1 = [s * 0.06, 0.04, -0.1];
    const mid0 = [s * 0.5, 0.05, 0.12];
    const mid1 = [s * 0.5, 0.05, -0.14];
    const tip = [s * 0.95, 0.04, -0.12];
    const tip0 = [s * 0.8, 0.05, 0.04];
    both(root0, mid0, mid1, GRAY, 0.05 * s, 0.5 * s, 0.5 * s);
    both(root0, mid1, root1, GRAY, 0.05 * s, 0.5 * s, 0.05 * s);
    both(mid0, tip0, mid1, GRAY, 0.5 * s, 0.8 * s, 0.5 * s);
    both(tip0, tip, mid1, BLACK, 0.8 * s, 1.0 * s, 0.5 * s);
  }
  const extras = new Float32Array(e);
  extras.size = 1;
  return { positions: new Float32Array(p), extras, colors: new Float32Array(c) };
}
