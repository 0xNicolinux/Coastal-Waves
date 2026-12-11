// Texturas feitas por código: cada material (grama, areia, rocha, calçada,
// terra, reboco, telha, madeira, casca e tecido) é desenhado uma vez, quando
// o jogo abre, numa textura que se repete sem emenda. O mesmo desenho dá a
// cor e a altura de cada ponto; da altura sai o mapa de relevo (normal map).
// Depois disso o jogo só lê as texturas prontas, o que é leve até no celular.
//
// Técnicas: ruído de valor periódico com várias oitavas (fBm), células de
// Voronoi, distorção de domínio e padrões de tijolo, telha, tábua e trama.

export const BAKE_VS = `#version 300 es
in vec2 a_position;
out vec2 v_uv;
void main() {
  v_uv = a_position * 0.5 + 0.5;
  gl_Position = vec4(a_position, 0.0, 1.0);
}
`;

export const BAKE_FS = `#version 300 es
precision highp float;
precision highp int;
in vec2 v_uv;
layout(location = 0) out vec4 o_albedo;
layout(location = 1) out vec4 o_normal;
layout(location = 2) out vec4 o_extra; // r: altura, g: oclusão, b: rugosidade
uniform int u_layer;
uniform float u_texel;

const float TAU = 6.2831853;

float hash(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
vec2 hash2(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.xx + p3.yz) * p3.zy);
}

// Ruído que se repete a cada "per" células (p já está em células).
float pnoise(vec2 p, vec2 per) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  vec2 i0 = mod(i, per);
  vec2 i1 = mod(i + 1.0, per);
  float a = hash(i0);
  float b = hash(vec2(i1.x, i0.y));
  float c = hash(vec2(i0.x, i1.y));
  float d = hash(i1);
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

// Várias oitavas de ruído; freq é inteira para a textura repetir sem emenda.
float pfbm(vec2 uv, vec2 freq, int octaves) {
  float s = 0.0;
  float a = 0.5;
  float w = 0.0;
  for (int i = 0; i < 6; i++) {
    if (i >= octaves) break;
    s += a * pnoise(uv * freq + vec2(float(i) * 17.31, float(i) * 9.73), freq);
    w += a;
    freq *= 2.0;
    a *= 0.5;
  }
  return s / w;
}

// Células de Voronoi periódicas: distância à 1ª e à 2ª semente e um número por célula.
vec3 pvoronoi(vec2 p, vec2 per) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  float f1 = 8.0;
  float f2 = 8.0;
  float id = 0.0;
  for (int y = -1; y <= 1; y++) {
    for (int x = -1; x <= 1; x++) {
      vec2 g = vec2(float(x), float(y));
      vec2 c = mod(i + g, per);
      vec2 r = g + hash2(c) - f;
      float d = dot(r, r);
      if (d < f1) {
        f2 = f1;
        f1 = d;
        id = hash(c + 3.7);
      } else if (d < f2) {
        f2 = d;
      }
    }
  }
  return vec3(sqrt(f1), sqrt(f2), id);
}

// ---------------------------------------------------------------- materiais
// Cada um devolve a cor (luz linear) e a altura (0 a 1) num ponto uv do ladrilho.

void grama(vec2 uv, out vec3 col, out float h) {
  // ladrilho de 3 m: tufos, folhas finas em várias direções e manchas secas
  float clump = pfbm(uv, vec2(6.0), 4);
  float b1 = pnoise(vec2((uv.x + uv.y) * 90.0, (uv.y - uv.x) * 7.0), vec2(90.0, 7.0));
  float b2 = pnoise(vec2((uv.x - uv.y) * 90.0, (uv.x + uv.y) * 7.0) + 5.3, vec2(90.0, 7.0));
  float b3 = pnoise(vec2(uv.x * 110.0, uv.y * 9.0) + 11.1, vec2(110.0, 9.0));
  float b4 = pnoise(vec2(uv.x * 8.0, uv.y * 120.0) + 2.7, vec2(8.0, 120.0));
  float blades = smoothstep(0.5, 1.0, max(max(b1, b2), max(b3, b4)));
  float fine = pnoise(uv * 240.0, vec2(240.0));
  h = clump * 0.35 + blades * 0.55 + fine * 0.1;
  vec3 dark = vec3(0.035, 0.075, 0.02);
  vec3 mid = vec3(0.12, 0.23, 0.05);
  vec3 light = vec3(0.3, 0.42, 0.1);
  col = mix(dark, mid, smoothstep(0.1, 0.6, h));
  col = mix(col, light, blades * smoothstep(0.35, 0.9, clump + fine * 0.3) * 0.75);
  float dry = smoothstep(0.55, 0.75, pfbm(uv + 0.37, vec2(4.0), 3));
  col = mix(col, vec3(0.42, 0.35, 0.15) * (0.7 + 0.6 * blades), dry * 0.5);
  // pontinhos de terra entre as folhas
  col = mix(col, vec3(0.16, 0.11, 0.06), (1.0 - smoothstep(0.0, 0.25, h)) * 0.6);
}

void areia(vec2 uv, out vec3 col, out float h) {
  // ladrilho de 4 m: marcas de vento, grãos, conchinhas
  float warp = pfbm(uv, vec2(5.0), 3);
  float rip = 0.5 + 0.5 * sin(TAU * (uv.x * 9.0 + uv.y * 4.0) + warp * 5.0);
  float grain = pnoise(uv * 512.0, vec2(512.0));
  float g2 = pnoise(uv * 180.0 + 3.0, vec2(180.0));
  vec3 v = pvoronoi(uv * 40.0, vec2(40.0));
  float shell = (1.0 - smoothstep(0.02, 0.09, v.x)) * step(0.88, v.z);
  h = rip * 0.4 + warp * 0.3 + grain * 0.15 + g2 * 0.15 + shell * 0.3;
  col = vec3(0.78, 0.66, 0.46) * (0.82 + 0.2 * warp) * (0.9 + 0.2 * grain) * (0.94 + 0.08 * rip);
  col *= 1.0 - 0.35 * step(0.92, pnoise(uv * 300.0 + 7.0, vec2(300.0)));
  col = mix(col, vec3(0.92, 0.88, 0.8), shell * 0.8);
}

void rocha(vec2 uv, out vec3 col, out float h) {
  // ladrilho de 6 m: blocos rachados, veios e liquens
  vec2 w = vec2(pfbm(uv, vec2(4.0), 3), pfbm(uv + 0.31, vec2(4.0), 3)) - 0.5;
  vec3 v1 = pvoronoi(uv * 6.0 + w * 1.5, vec2(6.0));
  vec3 v2 = pvoronoi(uv * 17.0 + 1.3 + w * 3.0, vec2(17.0));
  float crack = smoothstep(0.0, 0.08, v1.y - v1.x);
  float crack2 = smoothstep(0.0, 0.05, v2.y - v2.x);
  float f = pfbm(uv, vec2(8.0), 5);
  float ridge = 1.0 - abs(pfbm(uv + 0.5, vec2(4.0), 4) * 2.0 - 1.0);
  h = (f * 0.5 + ridge * 0.3 + 0.2 * v1.z) * mix(0.3, 1.0, crack) * mix(0.75, 1.0, crack2);
  col = mix(vec3(0.17, 0.16, 0.14), vec3(0.42, 0.39, 0.34), f);
  col *= (0.8 + 0.3 * v1.z) * mix(0.45, 1.0, crack) * mix(0.75, 1.0, crack2);
  float lichen = smoothstep(0.62, 0.76, pfbm(uv + 2.1, vec2(10.0), 4));
  col = mix(col, vec3(0.36, 0.37, 0.2), lichen * 0.5);
}

void calcada(vec2 uv, out vec3 col, out float h) {
  // ladrilho de 2,5 m: paralelepípedos em fiadas desencontradas
  vec2 q = uv * vec2(10.0, 8.0);
  float row = floor(q.y);
  q.x += mod(row, 2.0) * 0.5;
  vec2 cell = vec2(mod(floor(q.x), 10.0), row);
  vec2 f = fract(q);
  vec2 d = min(f, 1.0 - f);
  float jitter = (pnoise(uv * 60.0, vec2(60.0)) - 0.5) * 0.014;
  float e = min(d.x * 0.25, d.y * 0.3125) + jitter;
  float stone = smoothstep(0.003, 0.02, e);
  float sid = hash(cell + 0.5);
  float bump = sqrt(clamp(e / 0.06, 0.0, 1.0));
  float detail = pnoise(uv * 140.0, vec2(140.0));
  h = mix(0.0, bump * (0.8 + 0.2 * sid) + detail * 0.12, stone);
  vec3 sc = mix(vec3(0.24, 0.23, 0.21), vec3(0.47, 0.44, 0.39), sid);
  sc *= 0.8 + 0.3 * pfbm(uv + sid, vec2(20.0), 3);
  sc *= 0.9 + 0.15 * detail;
  vec3 joint = vec3(0.2, 0.17, 0.12) * (0.8 + 0.4 * pnoise(uv * 200.0, vec2(200.0)));
  // capim crescendo em algumas juntas
  float weed = smoothstep(0.6, 0.8, pfbm(uv + 4.4, vec2(6.0), 3)) * (1.0 - stone);
  joint = mix(joint, vec3(0.1, 0.18, 0.05), weed);
  col = mix(joint, sc, stone);
}

void terra(vec2 uv, out vec3 col, out float h) {
  // ladrilho de 3 m: chão batido com pedrinhas
  float f = pfbm(uv, vec2(6.0), 5);
  vec3 v = pvoronoi(uv * 28.0, vec2(28.0));
  float peb = smoothstep(0.34, 0.14, v.x) * step(0.55, v.z);
  h = f * 0.6 + peb * 0.5 * (0.5 + 0.5 * v.z) + pnoise(uv * 200.0, vec2(200.0)) * 0.1;
  col = mix(vec3(0.16, 0.1, 0.055), vec3(0.32, 0.22, 0.13), f);
  col *= 0.85 + 0.3 * pnoise(uv * 90.0, vec2(90.0));
  col = mix(col, vec3(0.36, 0.33, 0.28) * (0.7 + 0.5 * v.z), peb);
}

void reboco(vec2 uv, out vec3 col, out float h) {
  // ladrilho de 2 m: reboco pintado, marcas de desempenadeira, trincas finas
  float f = pfbm(uv, vec2(8.0), 5);
  float trowel = pnoise(vec2((uv.x + uv.y) * 14.0, (uv.y - uv.x) * 4.0), vec2(14.0, 4.0));
  vec3 vc = pvoronoi(uv * 5.0, vec2(5.0));
  float crack = (1.0 - smoothstep(0.0, 0.012, vc.y - vc.x)) * smoothstep(0.62, 0.8, pfbm(uv + 3.3, vec2(4.0), 3));
  float pores = pnoise(uv * 300.0, vec2(300.0));
  h = f * 0.4 + trowel * 0.3 + pores * 0.3 - crack * 0.6;
  col = vec3(0.8) * (0.9 + 0.1 * f) * (0.96 + 0.04 * trowel) * (0.97 + 0.03 * pores);
  col *= 1.0 - crack * 0.5;
  col *= 1.0 - 0.12 * smoothstep(0.5, 0.8, pfbm(uv + 7.0, vec2(3.0), 4));
}

void telhado(vec2 uv, out vec3 col, out float h) {
  // ladrilho de 1,6 m: telha colonial, capa e canal, fiadas sobrepostas
  vec2 q = uv * vec2(8.0, 4.0);
  float ci = floor(q.x);
  float row = floor(q.y);
  vec2 f = fract(q);
  float across = sin(f.x * 3.14159);
  bool capa = mod(ci, 2.0) > 0.5;
  float shape = capa ? 0.55 + 0.45 * across : 0.45 - 0.35 * across;
  float lip = smoothstep(0.0, 0.14, f.y);
  float tid = hash(vec2(ci, row) + 1.7);
  h = shape * (0.8 + 0.2 * f.y) * mix(0.6, 1.0, lip);
  col = mix(vec3(0.4, 0.13, 0.055), vec3(0.6, 0.26, 0.11), tid);
  col *= (0.72 + 0.28 * shape) * mix(0.45, 1.0, lip);
  col *= 0.9 + 0.2 * pnoise(uv * 120.0, vec2(120.0));
  float grime = smoothstep(0.55, 0.8, pfbm(uv, vec2(5.0), 4)) * (capa ? 0.6 : 1.0);
  col = mix(col, vec3(0.14, 0.15, 0.09), grime * 0.4);
}

void madeira(vec2 uv, out vec3 col, out float h) {
  // ladrilho de 1,5 m: seis tábuas com veios, emendas e frestas
  float pv = uv.y * 6.0;
  float pi = floor(pv);
  float pf = fract(pv);
  float off = hash(vec2(pi, 3.1));
  float ju = fract(uv.x - off);
  float joint = min(ju, 1.0 - ju);
  float gap = smoothstep(0.0, 0.05, min(pf, 1.0 - pf)) * smoothstep(0.0, 0.004, joint);
  float grain = 0.5 + 0.5 * sin(TAU * (pv * 5.0 + 2.0 * pfbm(uv + pi * 0.37, vec2(2.0, 12.0), 4)));
  float fibers = pnoise(vec2(uv.x * 20.0, uv.y * 300.0), vec2(20.0, 300.0));
  float knot = smoothstep(0.12, 0.0, pvoronoi(uv * vec2(4.0, 6.0) + 0.7, vec2(4.0, 6.0)).x) * step(0.7, hash(vec2(pi, 9.0)));
  h = gap * (0.6 + 0.2 * grain + 0.2 * fibers - knot * 0.2);
  float plankTone = 0.8 + 0.35 * hash(vec2(pi, 7.0));
  col = mix(vec3(0.17, 0.11, 0.06), vec3(0.42, 0.3, 0.18), grain * 0.6 + fibers * 0.4) * plankTone;
  col = mix(col, vec3(0.1, 0.06, 0.03), knot * 0.7);
  float weathered = smoothstep(0.4, 0.8, pfbm(uv + 5.0, vec2(4.0), 3));
  col = mix(col, vec3(0.32, 0.31, 0.29) * (0.7 + 0.4 * fibers), weathered * 0.35);
  col *= mix(0.2, 1.0, gap);
}

void casca(vec2 uv, out vec3 col, out float h) {
  // casca: sulcos verticais compridos e placas
  vec3 v = pvoronoi(vec2(uv.x * 10.0, uv.y * 3.0) + pfbm(uv, vec2(6.0, 3.0), 3) * 0.8, vec2(10.0, 3.0));
  float fiss = smoothstep(0.0, 0.18, v.y - v.x);
  float f = pfbm(uv, vec2(8.0, 4.0), 5);
  float str = pnoise(vec2(uv.x * 60.0, uv.y * 6.0), vec2(60.0, 6.0));
  h = fiss * (0.55 + 0.3 * f + 0.15 * str);
  col = mix(vec3(0.07, 0.055, 0.04), vec3(0.3, 0.25, 0.2), h) * (0.85 + 0.3 * pnoise(uv * vec2(60.0, 30.0), vec2(60.0, 30.0)));
  col = mix(col, vec3(0.16, 0.2, 0.08), smoothstep(0.62, 0.8, pfbm(uv + 1.9, vec2(5.0), 3)) * 0.4);
}

void tecido(vec2 uv, out vec3 col, out float h) {
  // ladrilho de 1,4 m: trama simples de algodão grosso
  vec2 t = uv * 120.0;
  vec2 ft = fract(t);
  vec2 it = floor(t);
  float over = mod(it.x + it.y, 2.0);
  float warpT = sin(ft.x * 3.14159);
  float weftT = sin(ft.y * 3.14159);
  h = mix(warpT * 0.8 + 0.2 * weftT, weftT * 0.8 + 0.2 * warpT, over);
  float slub = pnoise(vec2(uv.x * 240.0, uv.y * 8.0), vec2(240.0, 8.0));
  col = vec3(0.78, 0.74, 0.66) * (0.85 + 0.15 * h) * (0.92 + 0.08 * slub) * (0.93 + 0.07 * pfbm(uv, vec2(6.0), 3));
}

void material(vec2 uv, out vec3 col, out float h) {
  if (u_layer == 0) grama(uv, col, h);
  else if (u_layer == 1) areia(uv, col, h);
  else if (u_layer == 2) rocha(uv, col, h);
  else if (u_layer == 3) calcada(uv, col, h);
  else if (u_layer == 4) terra(uv, col, h);
  else if (u_layer == 5) reboco(uv, col, h);
  else if (u_layer == 6) telhado(uv, col, h);
  else if (u_layer == 7) madeira(uv, col, h);
  else if (u_layer == 8) casca(uv, col, h);
  else if (u_layer == 9) tecido(uv, col, h);
  // muro de pedra: o mesmo desenho dos paralelepípedos, mais escuro
  else { calcada(uv, col, h); col *= 0.8; }
}

// Força do relevo de cada material.
float bumpStrength() {
  float s[11] = float[11](2.5, 1.5, 3.0, 3.0, 2.5, 1.0, 3.0, 2.0, 4.0, 1.5, 3.0);
  return s[u_layer];
}

void main() {
  vec2 uv = v_uv;
  vec3 col;
  float h;
  float hx;
  float hy;
  vec3 unused;
  material(uv, col, h);
  material(fract(uv + vec2(u_texel, 0.0)), unused, hx);
  material(fract(uv + vec2(0.0, u_texel)), unused, hy);
  float k = bumpStrength() * 0.004 / u_texel;
  vec3 n = normalize(vec3(-(hx - h) * k, -(hy - h) * k, 1.0));
  o_albedo = vec4(clamp(col, 0.0, 1.0), 1.0);
  o_normal = vec4(n * 0.5 + 0.5, 1.0);
  float rough[11] = float[11](0.85, 0.9, 0.7, 0.75, 0.9, 0.85, 0.65, 0.75, 0.9, 0.95, 0.8);
  float hc = clamp(h, 0.0, 1.0);
  // Frestas e fundos ficam mais escuros (oclusão) e um pouco mais ásperos.
  o_extra = vec4(hc, mix(0.45, 1.0, smoothstep(0.0, 0.55, hc)), clamp(rough[u_layer] + (0.5 - hc) * 0.1, 0.0, 1.0), 1.0);
}
`;
