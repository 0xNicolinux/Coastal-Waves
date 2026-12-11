// Recorte por pedaços: a vila e a mata são uma malha só, com centenas de
// milhares de triângulos. Aqui eles são reordenados em quadrados do chão,
// e a cada quadro só se desenham os quadrados que a câmera (ou a luz das
// sombras) enxerga. Os barcos que velejam mudam de lugar no shader e por
// isso ficam num grupo que sempre é desenhado.

const CELL = 96; // metros de lado de cada quadrado
const PAD = 4; // folga para balanço do vento e das ondas

// moving(i): o vértice i se move para longe do lugar (barco em rota).
export function chunkGeometry(geom, moving) {
  const { positions, normals, colors, extras } = geom;
  const tris = positions.length / 9;
  const keyOf = new Int32Array(tris);
  const groups = new Map();
  for (let t = 0; t < tris; t++) {
    const v = t * 3;
    let key;
    if (moving(v)) {
      key = -1;
    } else {
      const cx = (positions[v * 3] + positions[v * 3 + 3] + positions[v * 3 + 6]) / 3;
      const cz = (positions[v * 3 + 2] + positions[v * 3 + 5] + positions[v * 3 + 8]) / 3;
      key = (Math.floor(cx / CELL) + 512) * 1024 + (Math.floor(cz / CELL) + 512);
    }
    keyOf[t] = key;
    groups.set(key, (groups.get(key) || 0) + 1);
  }
  const keys = [...groups.keys()].sort((a, b) => a - b); // -1 (barcos) primeiro
  const start = new Map();
  let at = 0;
  const chunks = [];
  for (const k of keys) {
    start.set(k, at);
    const count = groups.get(k);
    chunks.push({ key: k, start: at * 3, count: count * 3, always: k === -1,
      min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] });
    at += count;
  }
  const byKey = new Map(chunks.map((c) => [c.key, c]));
  const out = {
    positions: new Float32Array(positions.length),
    normals: new Float32Array(normals.length),
    colors: new Float32Array(colors.length),
    extras: new Float32Array(extras.length),
  };
  out.extras.size = extras.size || 4;
  const fill = new Map(start);
  for (let t = 0; t < tris; t++) {
    const k = keyOf[t];
    const dst = fill.get(k);
    fill.set(k, dst + 1);
    out.positions.set(positions.subarray(t * 9, t * 9 + 9), dst * 9);
    out.normals.set(normals.subarray(t * 9, t * 9 + 9), dst * 9);
    out.colors.set(colors.subarray(t * 9, t * 9 + 9), dst * 9);
    out.extras.set(extras.subarray(t * 12, t * 12 + 12), dst * 12);
    const c = byKey.get(k);
    for (let j = 0; j < 3; j++) {
      for (let a = 0; a < 3; a++) {
        const val = positions[t * 9 + j * 3 + a];
        if (val < c.min[a]) c.min[a] = val;
        if (val > c.max[a]) c.max[a] = val;
      }
    }
  }
  for (const c of chunks) {
    for (let a = 0; a < 3; a++) {
      c.min[a] -= PAD;
      c.max[a] += PAD;
    }
  }
  return { geometry: out, chunks };
}

// Os seis planos do volume de visão de uma matriz viewProj (coluna a coluna).
function frustumPlanes(m) {
  const r = (i) => [m[i], m[4 + i], m[8 + i], m[12 + i]];
  const [r0, r1, r2, r3] = [r(0), r(1), r(2), r(3)];
  const planes = [];
  for (const [row, sgn] of [[r0, 1], [r0, -1], [r1, 1], [r1, -1], [r2, 1], [r2, -1]]) {
    planes.push([r3[0] + sgn * row[0], r3[1] + sgn * row[1], r3[2] + sgn * row[2], r3[3] + sgn * row[3]]);
  }
  return planes;
}

function boxVisible(planes, min, max) {
  for (const p of planes) {
    // Canto da caixa mais à frente deste plano.
    const x = p[0] >= 0 ? max[0] : min[0];
    const y = p[1] >= 0 ? max[1] : min[1];
    const z = p[2] >= 0 ? max[2] : min[2];
    if (p[0] * x + p[1] * y + p[2] * z + p[3] < 0) return false;
  }
  return true;
}

// Faixas [início, quantidade] contíguas dos pedaços visíveis, já unidas.
export function visibleRanges(chunks, viewProj, out = []) {
  out.length = 0;
  const planes = frustumPlanes(viewProj);
  let open = null;
  for (const c of chunks) {
    if (c.always || boxVisible(planes, c.min, c.max)) {
      if (open && open[0] + open[1] === c.start) open[1] += c.count;
      else {
        open = [c.start, c.count];
        out.push(open);
      }
    } else {
      open = null;
    }
  }
  return out;
}
