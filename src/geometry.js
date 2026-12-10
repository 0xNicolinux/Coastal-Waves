// Geometria do farol, da casa do faroleiro e do facho de luz, montada por código.

// Materiais (atributo a_extra):
// 0 torre listrada, 1 galeria escura, 2 vidro da lanterna, 3 cúpula vermelha,
// 4 parede da casa, 5 telhado, 6 base de pedra
export const MATERIAL = { TOWER: 0, METAL: 1, GLASS: 2, DOME: 3, WALL: 4, ROOF: 5, STONE: 6 };

class Builder {
  constructor() {
    this.p = [];
    this.n = [];
    this.m = [];
  }

  tri(a, b, c, na, nb, nc, mat) {
    this.p.push(...a, ...b, ...c);
    this.n.push(...na, ...nb, ...nc);
    this.m.push(mat, mat, mat);
  }

  // Tronco de cone com normais suaves (r0 embaixo, r1 em cima).
  frustum(cx, cz, y0, y1, r0, r1, seg, mat, capTop = false) {
    const slope = (r0 - r1) / (y1 - y0);
    for (let i = 0; i < seg; i++) {
      const a0 = (i / seg) * Math.PI * 2;
      const a1 = ((i + 1) / seg) * Math.PI * 2;
      const c0 = Math.cos(a0), s0 = Math.sin(a0), c1 = Math.cos(a1), s1 = Math.sin(a1);
      const n0 = norm([c0, slope, s0]);
      const n1 = norm([c1, slope, s1]);
      const b0 = [cx + c0 * r0, y0, cz + s0 * r0];
      const b1 = [cx + c1 * r0, y0, cz + s1 * r0];
      const t0 = [cx + c0 * r1, y1, cz + s0 * r1];
      const t1 = [cx + c1 * r1, y1, cz + s1 * r1];
      this.tri(b0, t0, b1, n0, n0, n1, mat);
      this.tri(b1, t0, t1, n1, n0, n1, mat);
      if (capTop) {
        this.tri([cx, y1, cz], t1, t0, [0, 1, 0], [0, 1, 0], [0, 1, 0], mat);
      }
    }
  }

  disk(cx, cz, y, r, seg, mat, down = false) {
    for (let i = 0; i < seg; i++) {
      const a0 = (i / seg) * Math.PI * 2;
      const a1 = ((i + 1) / seg) * Math.PI * 2;
      const p0 = [cx + Math.cos(a0) * r, y, cz + Math.sin(a0) * r];
      const p1 = [cx + Math.cos(a1) * r, y, cz + Math.sin(a1) * r];
      const nn = down ? [0, -1, 0] : [0, 1, 0];
      if (down) this.tri([cx, y, cz], p0, p1, nn, nn, nn, mat);
      else this.tri([cx, y, cz], p1, p0, nn, nn, nn, mat);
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
        const P = (n) => [cx + n[0] * r, cy + n[1] * r, cz + n[2] * r];
        this.tri(P(n00), P(n01), P(n10), n00, n01, n10, mat);
        this.tri(P(n10), P(n01), P(n11), n10, n01, n11, mat);
      }
    }
  }

  box(x0, y0, z0, x1, y1, z1, mat) {
    const faces = [
      [[1, 0, 0], [[x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [x1, y0, z1]]],
      [[-1, 0, 0], [[x0, y0, z1], [x0, y1, z1], [x0, y1, z0], [x0, y0, z0]]],
      [[0, 0, 1], [[x1, y0, z1], [x1, y1, z1], [x0, y1, z1], [x0, y0, z1]]],
      [[0, 0, -1], [[x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [x1, y0, z0]]],
    ];
    for (const [nn, q] of faces) {
      this.tri(q[0], q[1], q[2], nn, nn, nn, mat);
      this.tri(q[0], q[2], q[3], nn, nn, nn, mat);
    }
  }

  // Telhado de duas águas ao longo do eixo X.
  gable(x0, x1, z0, z1, y, peak, mat) {
    const zm = (z0 + z1) / 2;
    const n0 = norm([0, zm - z0, -peak]);
    const n1 = norm([0, z1 - zm, peak]);
    const top0 = [x0, y + peak, zm];
    const top1 = [x1, y + peak, zm];
    this.tri([x0, y, z0], top0, [x1, y, z0], n0, n0, n0, mat);
    this.tri([x1, y, z0], top0, top1, n0, n0, n0, mat);
    this.tri([x1, y, z1], top1, [x0, y, z1], n1, n1, n1, mat);
    this.tri([x0, y, z1], top1, top0, n1, n1, n1, mat);
    // empenas
    this.tri([x0, y, z1], top0, [x0, y, z0], [-1, 0, 0], [-1, 0, 0], [-1, 0, 0], mat - 1);
    this.tri([x1, y, z0], top1, [x1, y, z1], [1, 0, 0], [1, 0, 0], [1, 0, 0], mat - 1);
  }

  build() {
    const positions = new Float32Array(this.p);
    const normals = new Float32Array(this.n);
    const extras = new Float32Array(this.m);
    extras.size = 1;
    return { positions, normals, extras };
  }
}

function norm(v) {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
}

// Farol com origem na base da torre. Retorna também a altura da lâmpada.
export function lighthouseGeometry() {
  const b = new Builder();
  const seg = 28;
  b.frustum(0, 0, -6, 1.2, 6.2, 5.6, seg, MATERIAL.STONE, true);
  b.frustum(0, 0, 1.2, 24, 4.4, 2.9, seg, MATERIAL.TOWER);
  b.disk(0, 0, 24, 4.1, seg, MATERIAL.METAL, true);
  b.frustum(0, 0, 24, 24.5, 4.1, 4.1, seg, MATERIAL.METAL, true);
  // grade da galeria
  b.frustum(0, 0, 24.5, 25.5, 4.0, 4.0, seg, MATERIAL.METAL);
  b.frustum(0, 0, 24.5, 25.5, 3.9, 3.9, seg, MATERIAL.METAL);
  b.frustum(0, 0, 24.5, 25.2, 2.6, 2.6, seg, MATERIAL.METAL);
  b.frustum(0, 0, 25.2, 28.4, 2.4, 2.4, seg, MATERIAL.GLASS);
  b.frustum(0, 0, 28.4, 28.8, 2.8, 2.8, seg, MATERIAL.METAL, true);
  b.dome(0, 28.8, 0, 2.5, seg, 6, MATERIAL.DOME);
  b.frustum(0, 0, 31.2, 32.4, 0.25, 0.05, 8, MATERIAL.METAL);

  // Casa do faroleiro ao lado.
  const hx = 9;
  const hz = -3;
  b.box(hx - 4, -5, hz - 3.5, hx + 5, 3.8, hz + 3.5, MATERIAL.WALL);
  b.gable(hx - 4.4, hx + 5.4, hz - 3.9, hz + 3.9, 3.8, 2.6, MATERIAL.ROOF);

  return { ...b.build(), lampHeight: 26.8 };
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
