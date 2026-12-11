// Pós-processamento: a cena é desenhada em alta faixa dinâmica (HDR) e só
// no fim vira a imagem da tela. No caminho ela ganha brilho em volta das luzes
// fortes (bloom), controle de exposição, curva de cor de cinema (ACES),
// correção de cor, vinheta e suavização de serrilhado (FXAA).

import { Program, createRenderTarget, createFullscreenTriangle } from './gl.js';

const VS = `#version 300 es
in vec2 a_position;
out vec2 v_uv;
void main() {
  v_uv = a_position * 0.5 + 0.5;
  gl_Position = vec4(a_position, 0.0, 1.0);
}
`;

const HEADER = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 o_color;
`;

// Separa só o que é bem claro (sol, reflexos, lâmpadas) para espalhar depois.
const PREFILTER_FS = `${HEADER}
uniform sampler2D u_src;
uniform vec2 u_texel;
uniform float u_exposure;
uniform float u_threshold;
void main() {
  vec3 c = vec3(0.0);
  c += texture(u_src, v_uv + u_texel * vec2(-1.0, -1.0)).rgb;
  c += texture(u_src, v_uv + u_texel * vec2(1.0, -1.0)).rgb;
  c += texture(u_src, v_uv + u_texel * vec2(-1.0, 1.0)).rgb;
  c += texture(u_src, v_uv + u_texel * vec2(1.0, 1.0)).rgb;
  c *= 0.25 * u_exposure;
  c = min(c, vec3(60.0)); // evita pontos que piscam
  float bright = max(c.r, max(c.g, c.b));
  float knee = u_threshold * 0.5;
  float soft = clamp(bright - u_threshold + knee, 0.0, 2.0 * knee);
  soft = soft * soft / (4.0 * knee + 1e-4);
  float contribution = max(soft, bright - u_threshold) / max(bright, 1e-4);
  o_color = vec4(c * contribution, 1.0);
}
`;

// Reduz a imagem pela metade com um filtro de 13 amostras (sem tremular).
const DOWN_FS = `${HEADER}
uniform sampler2D u_src;
uniform vec2 u_texel;
void main() {
  vec2 t = u_texel;
  vec3 a = texture(u_src, v_uv + t * vec2(-2.0, -2.0)).rgb;
  vec3 b = texture(u_src, v_uv + t * vec2(0.0, -2.0)).rgb;
  vec3 c = texture(u_src, v_uv + t * vec2(2.0, -2.0)).rgb;
  vec3 d = texture(u_src, v_uv + t * vec2(-2.0, 0.0)).rgb;
  vec3 e = texture(u_src, v_uv).rgb;
  vec3 f = texture(u_src, v_uv + t * vec2(2.0, 0.0)).rgb;
  vec3 g = texture(u_src, v_uv + t * vec2(-2.0, 2.0)).rgb;
  vec3 h = texture(u_src, v_uv + t * vec2(0.0, 2.0)).rgb;
  vec3 i = texture(u_src, v_uv + t * vec2(2.0, 2.0)).rgb;
  vec3 j = texture(u_src, v_uv + t * vec2(-1.0, -1.0)).rgb;
  vec3 k = texture(u_src, v_uv + t * vec2(1.0, -1.0)).rgb;
  vec3 l = texture(u_src, v_uv + t * vec2(-1.0, 1.0)).rgb;
  vec3 m = texture(u_src, v_uv + t * vec2(1.0, 1.0)).rgb;
  vec3 col = e * 0.125 + (a + c + g + i) * 0.03125 + (b + d + f + h) * 0.0625 + (j + k + l + m) * 0.125;
  o_color = vec4(col, 1.0);
}
`;

// Aumenta de volta somando as camadas (o brilho se espalha de forma suave).
const UP_FS = `${HEADER}
uniform sampler2D u_src;
uniform vec2 u_texel;
uniform float u_radius;
void main() {
  vec2 t = u_texel * u_radius;
  vec3 col = texture(u_src, v_uv).rgb * 4.0;
  col += (texture(u_src, v_uv + vec2(-t.x, 0.0)).rgb + texture(u_src, v_uv + vec2(t.x, 0.0)).rgb
        + texture(u_src, v_uv + vec2(0.0, -t.y)).rgb + texture(u_src, v_uv + vec2(0.0, t.y)).rgb) * 2.0;
  col += texture(u_src, v_uv + vec2(-t.x, -t.y)).rgb + texture(u_src, v_uv + vec2(t.x, -t.y)).rgb
       + texture(u_src, v_uv + vec2(-t.x, t.y)).rgb + texture(u_src, v_uv + vec2(t.x, t.y)).rgb;
  o_color = vec4(col / 16.0, 1.0);
}
`;

// Oclusão de ambiente na tela (SSAO): nas quinas, frestas, debaixo dos
// beirais e no pé das paredes chega menos luz do céu. Lê a distância de cada
// pixel (guardada no alfa da cena), refaz a posição no mundo e testa 8 pontos
// num disco de 1 m em volta, girado por ruído por pixel. Meia resolução.
const AO_FS = `${HEADER}
uniform sampler2D u_depth;     // alfa: distância até a câmera
uniform mat4 u_invViewProj;
uniform vec3 u_cameraPos;
uniform float u_projScale;     // pixels por metro a 1 m da câmera
vec3 worldAt(ivec2 px, out float d) {
  ivec2 sz = textureSize(u_depth, 0);
  px = clamp(px, ivec2(0), sz - 1);
  d = texelFetch(u_depth, px, 0).a;
  vec2 ndc = (vec2(px) + 0.5) / vec2(sz) * 2.0 - 1.0;
  vec4 h = u_invViewProj * vec4(ndc, 1.0, 1.0);
  return u_cameraPos + normalize(h.xyz / h.w - u_cameraPos) * d;
}
void main() {
  ivec2 sz = textureSize(u_depth, 0);
  ivec2 px = ivec2(v_uv * vec2(sz));
  float d;
  vec3 P = worldAt(px, d);
  if (d <= 0.0 || d > 220.0) { o_color = vec4(1.0, d, 0.0, 1.0); return; }
  float dx, dy;
  vec3 Px = worldAt(px + ivec2(2, 0), dx);
  vec3 Py = worldAt(px + ivec2(0, 2), dy);
  vec3 N = normalize(cross(Py - P, Px - P));
  if (dot(N, u_cameraPos - P) < 0.0) N = -N;
  const float R = 1.0;
  float rpx = clamp(R * u_projScale / d, 3.0, 60.0);
  float rot = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) * 6.2831853;
  float sum = 0.0;
  for (int i = 0; i < 8; i++) {
    float r = sqrt((float(i) + 0.5) / 8.0) * rpx;
    float a = float(i) * 2.3999632 + rot;
    float ds;
    vec3 v = worldAt(px + ivec2(vec2(cos(a), sin(a)) * r), ds) - P;
    float vv = dot(v, v);
    sum += max(dot(v, N) - 0.004 * d, 0.0) / (vv + 0.02) * (1.0 - smoothstep(R * R, 4.0 * R * R, vv));
  }
  float ao = clamp(1.0 - 0.45 * R * sum / 8.0, 0.0, 1.0);
  ao = mix(ao, 1.0, smoothstep(120.0, 220.0, d));
  o_color = vec4(ao, d, 0.0, 1.0);
}
`;

// Junta a oclusão (borrada respeitando as bordas de profundidade) e escurece
// a cena multiplicando. Pixels muito claros (sol direto) escurecem menos.
const AO_APPLY_FS = `${HEADER}
uniform sampler2D u_ao;
uniform sampler2D u_depth;
void main() {
  ivec2 fsz = textureSize(u_depth, 0);
  ivec2 fpx = ivec2(v_uv * vec2(fsz));
  vec4 c = texelFetch(u_depth, fpx, 0);
  ivec2 asz = textureSize(u_ao, 0);
  ivec2 apx = ivec2(v_uv * vec2(asz));
  float tol = 0.05 * c.a + 0.2;
  float sum = 0.0, wsum = 0.0;
  for (int j = -1; j <= 1; j++) {
    for (int i = -1; i <= 1; i++) {
      vec2 s = texelFetch(u_ao, clamp(apx + ivec2(i, j), ivec2(0), asz - 1), 0).rg;
      float w = exp(-abs(s.y - c.a) / tol) * (i == 0 && j == 0 ? 2.0 : 1.0);
      sum += s.x * w;
      wsum += w;
    }
  }
  float ao = wsum > 0.0 ? sum / wsum : 1.0;
  float lum = dot(c.rgb, vec3(0.2126, 0.7152, 0.0722));
  ao = mix(ao, 1.0, smoothstep(0.8, 3.0, lum) * 0.5);
  o_color = vec4(vec3(ao), 1.0);
}
`;

const COMPOSITE_FS = `${HEADER}
uniform sampler2D u_scene;
uniform sampler2D u_bloom;
uniform sampler2D u_rays;      // raios de sol (meia resolução)
uniform float u_raysStrength;
uniform float u_exposure;
uniform float u_bloomStrength;
uniform float u_saturation;
uniform float u_contrast;
uniform vec3 u_tint;
uniform float u_vignette;
uniform float u_time;
uniform float u_lightning;
uniform float u_scotopic;      // 0 de dia, 1 de noite: visão noturna
uniform vec3 u_sunScreen;      // sol na tela (uv) e se está à frente da câmera
uniform vec3 u_sunTint;        // cor e força da luz do sol
uniform float u_aspect;        // largura / altura
uniform float u_lens;          // 1 liga os efeitos de lente, 0 desliga

// Reflexos internos da lente quando o sol aparece: fantasmas coloridos na
// linha que vai do sol ao centro da tela, um anel em volta do centro e um
// brilho em estrela no próprio sol. O quanto do sol se vê é medido pelo
// brilho dos pixels dele, então casas, morros e nuvens tampam o reflexo.
vec3 lensFlare(vec2 uv) {
  if (u_sunScreen.z <= 0.0) return vec3(0.0);
  vec2 sp = u_sunScreen.xy;
  float vis = 0.0;
  for (int i = 0; i < 5; i++) {
    vec2 o = i == 0 ? vec2(0.0) : vec2(i == 1 ? 1.0 : i == 2 ? -1.0 : 0.0, i == 3 ? 1.0 : i == 4 ? -1.0 : 0.0) * 0.004;
    vec3 c = texture(u_scene, sp + o).rgb;
    vis += smoothstep(3.0, 12.0, dot(c, vec3(0.2126, 0.7152, 0.0722)) / max(dot(u_sunTint, vec3(0.2126, 0.7152, 0.0722)), 1e-3));
  }
  vis *= 0.2 * u_sunScreen.z;
  if (vis <= 0.001) return vec3(0.0);
  vec2 asp = vec2(u_aspect, 1.0);
  vec2 toC = 0.5 - sp;
  vec3 f = vec3(0.0);
  // fantasmas: posição ao longo da linha, raio, cor
  const int GN = 5;
  float gt[GN] = float[](0.45, 0.8, 1.25, 1.6, 2.1);
  float gr[GN] = float[](0.03, 0.06, 0.02, 0.09, 0.05);
  vec3 gc[GN] = vec3[](vec3(0.6, 0.8, 1.0), vec3(0.4, 1.0, 0.6), vec3(1.0, 0.6, 0.3), vec3(0.5, 0.5, 1.0), vec3(1.0, 0.8, 0.5));
  for (int i = 0; i < GN; i++) {
    vec2 c = sp + toC * gt[i];
    float d = length((uv - c) * asp);
    f += gc[i] * (1.0 - smoothstep(gr[i] * 0.7, gr[i], d)) * 0.35 + gc[i] * exp(-d * d / (gr[i] * gr[i] * 2.0)) * 0.15;
  }
  // anel colorido em volta do centro, mais forte com o sol perto do meio
  float rc = length((uv - 0.5) * asp);
  float ring = exp(-pow((rc - 0.42) / 0.025, 2.0));
  f += vec3(1.0, 0.75, 0.55) * ring * 0.25 * (1.0 - smoothstep(0.0, 0.6, length(toC * asp)));
  // estrela e faixa horizontal no sol
  vec2 dv = (uv - sp) * asp;
  float ds = length(dv);
  float ang = atan(dv.y, dv.x);
  float star = pow(abs(cos(ang * 3.0)), 30.0) * exp(-ds * 14.0) * 1.2;
  float streak = exp(-abs(dv.y) * 180.0) * exp(-abs(dv.x) * 4.0) * 0.5;
  f += vec3(1.0, 0.9, 0.8) * (star + streak) + vec3(1.0, 0.85, 0.7) * exp(-ds * 6.0) * 0.25;
  return f * u_sunTint * vis * 0.06;
}

// Curva de tons no estilo ACES (aproximação de Krzysztof Narkowicz), canal a
// canal. A versão com matrizes de cor jogava verdes escuros para preto puro
// e deixava a grama verde-limão; esta guarda o tom das cores escuras.
vec3 aces(vec3 color) {
  vec3 x = color * 0.5;
  // (0.08 no lugar de 0.03: sombras menos esmagadas no preto)
  return clamp(x * (2.51 * x + 0.08) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}

float hash(vec2 p) {
  return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453);
}

void main() {
  // Raios de sol com um borrão leve (apaga o pontilhado do raio em meia resolução).
  vec2 rt = 1.5 / vec2(textureSize(u_rays, 0));
  vec3 rays = texture(u_rays, v_uv).rgb * 0.4
            + (texture(u_rays, v_uv + vec2(rt.x, rt.y)).rgb + texture(u_rays, v_uv - vec2(rt.x, rt.y)).rgb
             + texture(u_rays, v_uv + vec2(rt.x, -rt.y)).rgb + texture(u_rays, v_uv - vec2(rt.x, -rt.y)).rgb) * 0.15;
  // Aberração cromática da lente, bem leve: só nos cantos o vermelho e o
  // azul se afastam um pixel ou dois do centro.
  vec2 dc = v_uv - 0.5;
  vec2 ca = dc * dot(dc, dc) * 0.006 * u_lens;
  vec3 scene = vec3(texture(u_scene, v_uv + ca).r, texture(u_scene, v_uv).g, texture(u_scene, v_uv - ca).b);
  // Visão noturna (efeito Purkinje): no escuro o olho enxerga com os
  // bastonetes, que veem sem cor e puxado para o azul. Só o que está escuro
  // muda; a luz quente dos postes e das janelas continua quente.
  float lumPre = dot(scene, vec3(0.2126, 0.7152, 0.0722));
  float rods = dot(scene, vec3(0.05, 0.53, 0.42));
  float scot = u_scotopic * (1.0 - smoothstep(0.004, 0.045, lumPre)) * 0.7;
  scene = mix(scene, rods * vec3(0.62, 0.8, 1.18), scot);
  vec3 hdr = (scene + rays * u_raysStrength + lensFlare(v_uv) * u_lens) * u_exposure;
  hdr += texture(u_bloom, v_uv).rgb * u_bloomStrength;
  hdr *= u_tint;
  hdr *= 1.0 + u_lightning * 0.3;

  // Para a tela (gama sRGB). Saturação e contraste vêm depois, no espaço da
  // tela: feitos antes, em luz linear, tiravam uns 3% de tudo e apagavam o
  // azul e o vermelho das cores escuras (verde puro na grama e nas folhas).
  vec3 lin = aces(hdr);
  // Sombras levemente frias e luzes levemente quentes (ideia do World Turtle,
  // de crossps, licença MIT): devolve um pouco de azul às sombras.
  float l0 = dot(lin, vec3(0.2126, 0.7152, 0.0722));
  lin += vec3(-0.004, 0.002, 0.012) * (1.0 - smoothstep(0.0, 0.38, l0));
  lin *= mix(vec3(1.0), vec3(1.035, 1.0, 0.945), smoothstep(0.22, 0.9, l0));
  vec3 col = pow(max(lin, 0.0), vec3(1.0 / 2.2));
  float lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
  col = max(mix(vec3(lum), col, u_saturation), 0.0);
  col = clamp((col - 0.5) * u_contrast + 0.5, 0.0, 1.0);
  // Vinheta: cantos um pouco mais escuros.
  vec2 d = v_uv - 0.5;
  col *= 1.0 - u_vignette * smoothstep(0.25, 0.85, dot(d, d) * 2.2);
  // Um pouco de ruído para não formar faixas.
  col += (hash(gl_FragCoord.xy + fract(u_time) * 100.0) - 0.5) / 255.0;
  o_color = vec4(col, dot(col, vec3(0.299, 0.587, 0.114)));
}
`;

// FXAA (Timothy Lottes), versão compacta: suaviza bordas serrilhadas.
const FXAA_FS = `${HEADER}
uniform sampler2D u_src;
uniform vec2 u_texel;
uniform float u_enabled;
uniform float u_sharpen;   // 0 desliga, 1 máximo
// Nitidez adaptativa ao contraste (a ideia do CAS da AMD): realça o detalhe
// das texturas que o FXAA e a filtragem amaciam, mais onde o contraste é
// baixo e quase nada onde já é forte, sem criar halos.
vec3 sharpen(vec3 c) {
  vec3 n = texture(u_src, v_uv + vec2(0.0, -u_texel.y)).rgb;
  vec3 s = texture(u_src, v_uv + vec2(0.0, u_texel.y)).rgb;
  vec3 e = texture(u_src, v_uv + vec2(u_texel.x, 0.0)).rgb;
  vec3 w = texture(u_src, v_uv + vec2(-u_texel.x, 0.0)).rgb;
  vec3 mn = min(c, min(min(n, s), min(e, w)));
  vec3 mx = max(c, max(max(n, s), max(e, w)));
  vec3 amp = sqrt(clamp(min(mn, 1.0 - mx) / max(mx, 1e-4), 0.0, 1.0));
  vec3 wt = -amp / mix(8.0, 5.0, u_sharpen);
  return clamp((c + (n + s + e + w) * wt) / (1.0 + 4.0 * wt), 0.0, 1.0);
}
void main() {
  vec4 center = texture(u_src, v_uv);
  if (u_enabled < 0.5) {
    o_color = vec4(u_sharpen > 0.0 ? sharpen(center.rgb) : center.rgb, 1.0);
    return;
  }
  float lumaM = center.a;
  float lumaNW = texture(u_src, v_uv + vec2(-1.0, -1.0) * u_texel).a;
  float lumaNE = texture(u_src, v_uv + vec2(1.0, -1.0) * u_texel).a;
  float lumaSW = texture(u_src, v_uv + vec2(-1.0, 1.0) * u_texel).a;
  float lumaSE = texture(u_src, v_uv + vec2(1.0, 1.0) * u_texel).a;
  float lumaMin = min(lumaM, min(min(lumaNW, lumaNE), min(lumaSW, lumaSE)));
  float lumaMax = max(lumaM, max(max(lumaNW, lumaNE), max(lumaSW, lumaSE)));
  if (lumaMax - lumaMin < max(0.0312, lumaMax * 0.125)) {
    o_color = vec4(u_sharpen > 0.0 ? sharpen(center.rgb) : center.rgb, 1.0);
    return;
  }
  vec2 dir = vec2(-((lumaNW + lumaNE) - (lumaSW + lumaSE)), (lumaNW + lumaSW) - (lumaNE + lumaSE));
  float reduce = max((lumaNW + lumaNE + lumaSW + lumaSE) * 0.03125, 1.0 / 128.0);
  float scale = 1.0 / (min(abs(dir.x), abs(dir.y)) + reduce);
  dir = clamp(dir * scale, vec2(-8.0), vec2(8.0)) * u_texel;
  vec3 a = 0.5 * (texture(u_src, v_uv + dir * (1.0 / 3.0 - 0.5)).rgb + texture(u_src, v_uv + dir * (2.0 / 3.0 - 0.5)).rgb);
  vec3 b = a * 0.5 + 0.25 * (texture(u_src, v_uv - dir * 0.5).rgb + texture(u_src, v_uv + dir * 0.5).rgb);
  float lumaB = dot(b, vec3(0.299, 0.587, 0.114));
  o_color = vec4((lumaB < lumaMin || lumaB > lumaMax) ? a : b, 1.0);
}
`;

// Nuvens sem granulado: cada quadro o raio das nuvens começa num ponto
// diferente; aqui o resultado novo é suavizado e somado aos quadros
// anteriores (reprojetados pela direção do olhar, já que as nuvens estão
// longe). O histórico é limitado à faixa dos vizinhos para não deixar rastro.
const CLOUD_RESOLVE_FS = `${HEADER}
uniform sampler2D u_raw;
uniform sampler2D u_hist;
uniform vec2 u_texel;
uniform mat4 u_invViewProj;
uniform mat4 u_prevViewProj;
uniform vec3 u_cameraPos;
uniform vec3 u_prevCameraPos;
uniform float u_blend;
void main() {
  vec4 sum = vec4(0.0);
  vec4 lo = vec4(1e9);
  vec4 hi = vec4(-1e9);
  for (int j = -1; j <= 1; j++) {
    for (int i = -1; i <= 1; i++) {
      vec4 s = texture(u_raw, v_uv + vec2(float(i), float(j)) * u_texel);
      float w = (i == 0 ? 2.0 : 1.0) * (j == 0 ? 2.0 : 1.0);
      sum += s * w;
      lo = min(lo, s);
      hi = max(hi, s);
    }
  }
  vec4 cur = sum / 16.0;
  vec4 p = u_invViewProj * vec4(v_uv * 2.0 - 1.0, 1.0, 1.0);
  vec3 dir = normalize(p.xyz / p.w - u_cameraPos);
  vec4 q = u_prevViewProj * vec4(u_prevCameraPos + dir * 4000.0, 1.0);
  vec2 puv = q.xy / q.w * 0.5 + 0.5;
  bool inside = q.w > 0.0 && all(greaterThanEqual(puv, vec2(0.0))) && all(lessThanEqual(puv, vec2(1.0)));
  float a = inside ? u_blend : 1.0;
  vec4 h = clamp(texture(u_hist, puv), lo, hi);
  o_color = mix(h, cur, a);
}
`;

const BLOOM_LEVELS = 5;

export class PostProcess {
  constructor(gl) {
    this.gl = gl;
    this.triangle = createFullscreenTriangle(gl);
    this.prefilter = new Program(gl, VS, PREFILTER_FS, 'pós.prefiltro');
    this.down = new Program(gl, VS, DOWN_FS, 'pós.reduz');
    this.up = new Program(gl, VS, UP_FS, 'pós.amplia');
    this.composite = new Program(gl, VS, COMPOSITE_FS, 'pós.cor');
    this.fxaa = new Program(gl, VS, FXAA_FS, 'pós.fxaa');
    this.cloudResolve = new Program(gl, VS, CLOUD_RESOLVE_FS, 'pós.nuvens');
    this.aoProg = new Program(gl, VS, AO_FS, 'pós.oclusão');
    this.aoApply = new Program(gl, VS, AO_APPLY_FS, 'pós.oclusão.aplica');
    this.cloudIndex = 0;
    this.cloudHistoryValid = false;
    this.width = 0;
    this.height = 0;
    this.targets = null;
  }

  // Cria (ou recria, quando a janela ou a qualidade muda) as texturas
  // intermediárias. cloudWidth: largura da imagem das nuvens.
  resize(width, height, cloudWidth = 320) {
    const cw = Math.max(16, Math.min(cloudWidth, width));
    if (width === this.width && height === this.height && cw === this.cloudWidth) return;
    const gl = this.gl;
    if (this.targets) {
      const t = this.targets;
      [t.hdr, t.copy, t.ldr, t.clouds, ...t.cloudHist, t.rays, t.ao, ...t.bloom].forEach((rt) => rt.dispose());
    }
    this.width = width;
    this.height = height;
    this.cloudWidth = cw;
    const hdrOpts = { internalFormat: gl.RGBA16F, type: gl.HALF_FLOAT };
    const bloom = [];
    let w = Math.max(1, width >> 1);
    let h = Math.max(1, height >> 1);
    for (let i = 0; i < BLOOM_LEVELS; i++) {
      bloom.push(createRenderTarget(gl, w, h, hdrOpts));
      w = Math.max(1, w >> 1);
      h = Math.max(1, h >> 1);
    }
    const ch = Math.max(8, Math.round((cw * height) / width));
    this.targets = {
      hdr: createRenderTarget(gl, width, height, { ...hdrOpts, depth: true }),
      copy: createRenderTarget(gl, width, height, hdrOpts),
      ldr: createRenderTarget(gl, width, height, {
        internalFormat: gl.RGBA8, type: gl.UNSIGNED_BYTE,
      }),
      clouds: createRenderTarget(gl, cw, ch, hdrOpts),
      cloudHist: [createRenderTarget(gl, cw, ch, hdrOpts), createRenderTarget(gl, cw, ch, hdrOpts)],
      rays: createRenderTarget(gl, Math.max(1, width >> 1), Math.max(1, height >> 1), hdrOpts),
      ao: createRenderTarget(gl, Math.max(1, width >> 1), Math.max(1, height >> 1), { ...hdrOpts, filter: gl.NEAREST }),
      bloom,
    };
    this.cloudHistoryValid = false;
    // Começa sem raios de sol (preto) até o primeiro passe.
    this.clear(this.targets.rays, [0, 0, 0, 1]);
  }

  clear(target, color) {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, target.fb);
    gl.viewport(0, 0, target.width, target.height);
    gl.clearColor(color[0], color[1], color[2], color[3]);
    gl.clear(gl.COLOR_BUFFER_BIT);
  }

  get cloudTarget() {
    return this.targets.clouds;
  }

  // Junta as nuvens deste quadro com as dos anteriores. Devolve a textura final.
  resolveClouds({ invViewProj, prevViewProj, cameraPos, prevCameraPos, reset }) {
    const { clouds, cloudHist } = this.targets;
    const src = cloudHist[this.cloudIndex];
    this.cloudIndex = 1 - this.cloudIndex;
    const dst = cloudHist[this.cloudIndex];
    const fresh = reset || !this.cloudHistoryValid || !prevViewProj;
    this.pass(dst, this.cloudResolve, {
      u_raw: clouds.color,
      u_hist: src.color,
      u_texel: [1 / clouds.width, 1 / clouds.height],
      u_invViewProj: invViewProj,
      u_prevViewProj: prevViewProj || invViewProj,
      u_cameraPos: cameraPos,
      u_prevCameraPos: prevCameraPos || cameraPos,
      u_blend: fresh ? 1 : 0.14,
    });
    this.cloudHistoryValid = true;
    return dst.color;
  }

  get raysTarget() {
    return this.targets.rays;
  }

  get sceneTarget() {
    return this.targets.hdr;
  }

  get sceneCopy() {
    return this.targets.copy.color;
  }

  // Copia a cena opaca para o mar poder ver o que está atrás dele e refletir.
  copyScene() {
    const gl = this.gl;
    const { hdr, copy } = this.targets;
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, hdr.fb);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, copy.fb);
    gl.blitFramebuffer(0, 0, this.width, this.height, 0, 0, this.width, this.height, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, hdr.fb);
  }

  // Oclusão de ambiente: chamar logo depois de copyScene (lê a cópia e
  // escurece a cena original). projScale: pixels por metro a 1 m.
  ambientOcclusion({ invViewProj, cameraPos, projScale }) {
    const gl = this.gl;
    const { hdr, copy, ao } = this.targets;
    const depthOn = gl.isEnabled(gl.DEPTH_TEST);
    const depthWrite = gl.getParameter(gl.DEPTH_WRITEMASK);
    const blendOn = gl.isEnabled(gl.BLEND);
    gl.disable(gl.DEPTH_TEST);
    gl.depthMask(false);
    gl.disable(gl.BLEND);
    this.pass(ao, this.aoProg, {
      u_depth: copy.color, u_invViewProj: invViewProj, u_cameraPos: cameraPos, u_projScale: projScale,
    });
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.DST_COLOR, gl.ZERO);
    gl.colorMask(true, true, true, false);
    this.pass(hdr, this.aoApply, { u_ao: ao.color, u_depth: copy.color });
    gl.colorMask(true, true, true, true);
    if (!blendOn) gl.disable(gl.BLEND);
    if (depthOn) gl.enable(gl.DEPTH_TEST);
    gl.depthMask(depthWrite);
  }

  pass(target, program, uniforms) {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, target ? target.fb : null);
    gl.viewport(0, 0, target ? target.width : this.width, target ? target.height : this.height);
    program.use().set(uniforms);
    this.triangle.draw();
  }

  render(params) {
    const gl = this.gl;
    const { hdr, ldr, bloom } = this.targets;
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);
    gl.depthMask(false);

    // Bloom: separa as luzes fortes, reduz em várias escalas e soma de volta.
    this.pass(bloom[0], this.prefilter, {
      u_src: hdr.color, u_texel: [1 / hdr.width, 1 / hdr.height],
      u_exposure: params.exposure, u_threshold: params.bloomThreshold,
    });
    for (let i = 1; i < bloom.length; i++) {
      const src = bloom[i - 1];
      this.pass(bloom[i], this.down, { u_src: src.color, u_texel: [1 / src.width, 1 / src.height] });
    }
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
    for (let i = bloom.length - 1; i > 0; i--) {
      const src = bloom[i];
      this.pass(bloom[i - 1], this.up, { u_src: src.color, u_texel: [1 / src.width, 1 / src.height], u_radius: 1.0 });
    }
    gl.disable(gl.BLEND);

    this.pass(ldr, this.composite, {
      u_scene: hdr.color,
      u_bloom: bloom[0].color,
      u_rays: this.targets.rays.color,
      u_raysStrength: params.raysStrength || 0,
      u_exposure: params.exposure,
      u_bloomStrength: params.bloomStrength,
      u_saturation: params.saturation,
      u_contrast: params.contrast,
      u_tint: params.tint,
      u_vignette: params.vignette,
      u_time: params.time,
      u_lightning: params.lightning,
      u_scotopic: params.scotopic || 0,
      u_sunScreen: params.sunScreen || [0, 0, 0],
      u_sunTint: params.sunTint || [0, 0, 0],
      u_aspect: this.width / Math.max(1, this.height),
      u_lens: params.lens ?? 1,
    });
    this.pass(null, this.fxaa, {
      u_src: ldr.color, u_texel: [1 / ldr.width, 1 / ldr.height], u_enabled: params.fxaa ? 1 : 0, u_sharpen: params.sharpen || 0,
    });
    gl.depthMask(true);
  }
}
