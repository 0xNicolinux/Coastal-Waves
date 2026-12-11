// Shaders da cena: céu, mar, ilha, construções e vegetação, facho de luz e chuva.
// Todos escrevem luz linear (HDR) no RGB e a distância até a câmera no alfa;
// o mar usa essa distância para saber quanta água há na frente do fundo e
// para achar reflexos na tela.

import {
  NOISE, ENV_UNIFORMS, SKY, SHADOW, SHORE, OCEAN_SAMPLERS, MATERIAL_TEXTURES, CLOUDS,
} from './common.js';

const HEADER = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
`;

export const SKY_DISTANCE = 60000.0;

// Fragmento vazio para o passe de sombras (só a profundidade importa).
export const DEPTH_FS = `${HEADER}
void main() {}
`;

// ---------------------------------------------------------------- céu

export const SKY_VS = `#version 300 es
in vec2 a_position;
out vec2 v_ndc;
void main() {
  v_ndc = a_position;
  gl_Position = vec4(a_position, 1.0, 1.0);
}
`;

// Atmosfera física (espalhamento de Rayleigh, Mie e absorção do ozônio),
// calculada uma vez por quadro numa textura pequena: x = ângulo em volta do
// sol (0 a 180°), y = altura acima do horizonte (mais linhas perto dele).
// Quem desenha o céu, a neblina e os reflexos só lê essa textura. Inclui a
// sombra da Terra no crepúsculo e um termo simples de espalhamento múltiplo.
export const SKYLUT_FS = `${HEADER}
uniform vec3 u_sunDir;
in vec2 v_ndc;
out vec4 o_color;
const float RG = 6360e3;
const float RT = 6460e3;
const vec3 BETA_R = vec3(5.802e-6, 13.558e-6, 33.1e-6);
const float BETA_MS = 1.6e-6;
const float BETA_ME = 1.8e-6;
const vec3 BETA_O = vec3(0.65e-6, 1.881e-6, 0.085e-6);
const float MIE_G = 0.8;

vec3 density(float h) {
  return vec3(exp(-h / 8000.0), exp(-h / 1200.0), max(0.0, 1.0 - abs(h - 25000.0) / 15000.0));
}
vec3 extinction(vec3 d) {
  return BETA_R * d.x + BETA_ME * d.y + BETA_O * d.z;
}
float toTop(vec3 p, vec3 d) {
  float b = dot(p, d);
  float c = dot(p, p) - RT * RT;
  return -b + sqrt(max(b * b - c, 0.0));
}
bool hitsGround(vec3 p, vec3 d) {
  float b = dot(p, d);
  float c = dot(p, p) - RG * RG;
  float disc = b * b - c;
  return disc > 0.0 && -b - sqrt(disc) > 0.0;
}

void main() {
  vec2 uv = v_ndc * 0.5 + 0.5;
  float phi = uv.x * 3.14159265;
  float e = uv.y * uv.y * 1.5707963;
  float se = asin(clamp(u_sunDir.y, -1.0, 1.0));
  vec3 d = vec3(cos(e) * cos(phi), sin(e), cos(e) * sin(phi));
  vec3 L = vec3(cos(se), sin(se), 0.0);
  vec3 p0 = vec3(0.0, RG + 50.0, 0.0);
  float tmax = toTop(p0, d);
  float mu = dot(d, L);
  float pR = 3.0 / (16.0 * 3.14159265) * (1.0 + mu * mu);
  float g2 = MIE_G * MIE_G;
  float pM = 3.0 / (8.0 * 3.14159265) * ((1.0 - g2) * (1.0 + mu * mu)) / ((2.0 + g2) * pow(1.0 + g2 - 2.0 * MIE_G * mu, 1.5));
  float msK = 0.05 * clamp(sin(se) * 4.0 + 0.6, 0.0, 1.0);
  vec3 od = vec3(0.0);
  vec3 acc = vec3(0.0);
  const int N = 24;
  for (int i = 0; i < N; i++) {
    float f0 = float(i) / float(N);
    float f1 = float(i + 1) / float(N);
    float t = tmax * (f0 + 0.5 / float(N)) * (f0 + 0.5 / float(N));
    float dt = tmax * (f1 * f1 - f0 * f0);
    vec3 p = p0 + d * t;
    vec3 dn = density(length(p) - RG);
    vec3 ext = extinction(dn);
    od += ext * dt * 0.5;
    // luz do sol até esse ponto
    float tl = toTop(p, L);
    vec3 odl = vec3(0.0);
    for (int j = 0; j < 6; j++) {
      vec3 q = p + L * (tl * (float(j) + 0.5) / 6.0);
      odl += extinction(density(length(q) - RG)) * (tl / 6.0);
    }
    vec3 Tl = hitsGround(p, L) ? vec3(0.0) : exp(-odl);
    vec3 Tv = exp(-od);
    vec3 sc = BETA_R * dn.x;
    float sm = BETA_MS * dn.y;
    acc += Tv * (Tl * (sc * pR + sm * pM) + (sc + sm) * msK * exp(-odl * 0.5)) * dt;
    od += ext * dt * 0.5;
  }
  o_color = vec4(acc * 12.0 * vec3(0.95, 0.98, 1.06), 1.0);
}
`;

export const SKY_FS = `${HEADER}
${ENV_UNIFORMS}
uniform mat4 u_invViewProj;
uniform sampler2D u_clouds;   // nuvens volumétricas: rgb = luz, a = quanto do céu passa
uniform float u_cloudsOn;
in vec2 v_ndc;
out vec4 o_color;
${NOISE}
${SKY}
void main() {
  vec4 p = u_invViewProj * vec4(v_ndc, 1.0, 1.0);
  vec3 dir = normalize(p.xyz / p.w - u_cameraPos);
  vec3 col;
  if (u_cloudsOn > 0.5) {
    vec4 c = texture(u_clouds, v_ndc * 0.5 + 0.5);
    col = skyBase(dir, 1.0, 0.0) * c.a + c.rgb;
  } else {
    col = skyColor(dir, 1.0);
  }
  if (dir.y < 0.02) {
    // perto e abaixo do horizonte: neblina do mar ao longe
    col = mix(col, fogColor(dir), smoothstep(0.02, -0.02, dir.y));
  }
  o_color = vec4(col, ${SKY_DISTANCE.toFixed(1)});
}
`;

// Nuvens volumétricas por ray marching, desenhadas numa imagem menor que a
// tela. Para cada pixel o raio atravessa a camada de nuvens; em cada passo
// mede a densidade e quanta luz do sol chega ali (outro raio curto em direção
// ao sol). Guarda a luz espalhada (rgb) e a transparência que sobra (a).
export const CLOUDS_FS = `${HEADER}
precision highp sampler3D;
${ENV_UNIFORMS}
uniform mat4 u_invViewProj;
uniform float u_steps;
uniform float u_lightSteps;
uniform float u_frameJitter;
uniform sampler2D u_skyLut;
in vec2 v_ndc;
out vec4 o_color;
${NOISE}
${CLOUDS}

float henyeyGreenstein(float c, float g) {
  float g2 = g * g;
  return (1.0 - g2) / (12.566 * pow(max(1.0 + g2 - 2.0 * g * c, 1e-4), 1.5));
}

void main() {
  vec4 p = u_invViewProj * vec4(v_ndc, 1.0, 1.0);
  vec3 dir = normalize(p.xyz / p.w - u_cameraPos);
  if (dir.y < 0.015) {
    o_color = vec4(0.0, 0.0, 0.0, 1.0);
    return;
  }
  float t0 = max((CLOUD_BOTTOM - u_cameraPos.y) / dir.y, 0.0);
  float t1 = (CLOUD_TOP - u_cameraPos.y) / dir.y;
  t1 = min(t1, t0 + 14000.0);
  float dt = (t1 - t0) / u_steps;
  // Deslocamento por pixel para não formar faixas (ruído de gradiente
  // intercalado), mudando a cada quadro para a média temporal apagar o grão.
  float jitter = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))) + u_frameJitter);

  float cosA = dot(dir, u_sunDir);
  float phase = mix(henyeyGreenstein(cosA, 0.65), henyeyGreenstein(cosA, -0.2), 0.35);
  // Luz da lua à noite.
  vec3 moon = vec3(0.05, 0.06, 0.09) * (1.0 - u_dayFactor);
  vec3 flash = vec3(0.8, 0.85, 1.0) * u_lightning * 2.0;
  float extinction = 0.011 * (1.0 + u_storm * 0.8);
  float lightStep = 140.0;
  // Luz do céu: o topo da nuvem recebe o azul do zênite (da atmosfera do quadro);
  // a base recebe o reflexo mais fraco e esverdeado do mar.
  vec3 skyTop = texture(u_skyLut, vec2(0.5, 1.0)).rgb;
  vec3 ambTop = mix(u_ambient * 2.1, skyTop * 2.4 + u_ambient * 0.6, u_dayFactor * (1.0 - u_storm * 0.7));
  vec3 ambBottom = u_ambient * vec3(0.8, 0.95, 0.95);
  // Pó (powder): onde a nuvem é fina, a luz que entra quase não se espalha para
  // cá; dá os vincos escuros entre as "couves-flor". Some olhando para o sol.
  float powderAmt = 0.4 * (1.0 - max(cosA, 0.0));

  float T = 1.0;
  vec3 L = vec3(0.0);
  for (int i = 0; i < 64; i++) {
    if (float(i) >= u_steps || T < 0.02) break;
    vec3 pos = u_cameraPos + dir * (t0 + (float(i) + jitter) * dt);
    float d = cloudDensity(pos, true);
    if (d > 0.002) {
      // Quanto de nuvem há entre este ponto e o sol.
      float od = 0.0;
      for (int j = 0; j < 6; j++) {
        if (float(j) >= u_lightSteps) break;
        float s = lightStep * (float(j) + 0.5) * (1.0 + float(j) * 0.8);
        od += cloudDensity(pos + u_sunDir * s, false) * lightStep * (1.0 + float(j) * 0.8);
      }
      od *= extinction;
      // Luz direta: Beer mais um termo suave que imita o espalhamento múltiplo
      // (pesos do World Turtle, de crossps, licença MIT; não passa de 1).
      float direct = exp(-od * 0.9) * 0.85 + 0.15 * exp(-od * 0.12);
      direct *= mix(1.0, 1.0 - exp(-d * 6.0), powderAmt);
      float hf = clamp((pos.y - CLOUD_BOTTOM) / (CLOUD_TOP - CLOUD_BOTTOM), 0.0, 1.0);
      vec3 lum = u_sunColor * (0.35 + 3.8 * phase) * direct
               + mix(ambBottom, ambTop, hf) + moon * (0.45 + 0.55 * hf)
               + flash;
      float sigma = d * extinction;
      float stepT = exp(-sigma * dt);
      L += T * lum * (1.0 - stepT);
      T *= stepT;
    }
  }
  // As nuvens bem longe somem na névoa do horizonte.
  float fade = exp(-t0 * 0.000045) * smoothstep(0.015, 0.08, dir.y);
  o_color = vec4(L * fade, mix(1.0, T, fade));
}
`;

// Raios de sol (god rays): o raio de cada pixel anda pelo ar até o que está
// na frente e soma a luz do sol espalhada pela névoa nos trechos que não estão
// na sombra do terreno, das casas ou das nuvens. Feito em meia resolução.
export const GODRAYS_FS = `${HEADER}
precision highp sampler3D;
${ENV_UNIFORMS}
${SHADOW}
${CLOUDS}
uniform sampler2D u_scene;   // alfa: distância até a câmera
uniform mat4 u_invViewProj;
uniform float u_steps;
in vec2 v_ndc;
out vec4 o_color;

float sunVisible(vec3 p) {
  vec4 lp = u_lightViewProj * vec4(p, 1.0);
  vec3 s = lp.xyz / lp.w * 0.5 + 0.5;
  if (s.x <= 0.0 || s.y <= 0.0 || s.x >= 1.0 || s.y >= 1.0 || s.z >= 1.0) return 1.0;
  return texture(u_shadowMap, vec3(s.xy, s.z - 0.0008));
}

void main() {
  vec4 p = u_invViewProj * vec4(v_ndc, 1.0, 1.0);
  vec3 dir = normalize(p.xyz / p.w - u_cameraPos);
  float dist = texture(u_scene, v_ndc * 0.5 + 0.5).a;
  float maxD = min(dist, 1400.0);
  float stepLen = maxD / u_steps;
  float jitter = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  float acc = 0.0;
  for (int i = 0; i < 32; i++) {
    if (float(i) >= u_steps) break;
    vec3 pos = u_cameraPos + dir * ((float(i) + jitter) * stepLen);
    float density = exp(-max(pos.y, 0.0) * 0.006);
    acc += sunVisible(pos) * cloudShadow(pos) * density * stepLen;
  }
  float c = max(dot(dir, u_sunDir), 0.0);
  float phase = 0.08 + 0.9 * pow(c, 6.0) + 2.5 * pow(c, 60.0);
  float haze = 0.00012 + u_fogDensity * 0.35 + u_rain * 0.0002;
  o_color = vec4(u_sunColor * acc * haze * phase, 1.0);
}
`;

// ---------------------------------------------------------------- mar

export const OCEAN_VS = `${HEADER}
${ENV_UNIFORMS}
${NOISE}
${SHORE}
${OCEAN_SAMPLERS}
in vec2 a_position;
uniform mat4 u_viewProj;
uniform float u_gridNear;
uniform float u_gridFar;
uniform float u_gridRes;
out vec3 v_world;
out vec2 v_rest;
out float v_shoreFoam;

void main() {
  vec2 p = a_position * 2.0;
  float r = max(abs(p.x), abs(p.y));
  // Malha mais densa perto da câmera e cada vez mais espaçada até o horizonte.
  float scale = u_gridNear + u_gridFar * r * r * r;
  float snap = 2.0 * u_gridNear / u_gridRes;
  vec2 center = floor(u_cameraPos.xz / snap) * snap;
  vec2 xz = center + p * scale;

  float dist = length(xz - u_cameraPos.xz);
  vec4 ter = terrainSample(xz);
  float open = openSea(ter.r);

  vec3 disp = vec3(0.0);
  disp += texture(u_disp0, xz / u_lengths.x).xyz;
  disp += texture(u_disp1, xz / u_lengths.y).xyz * (1.0 - smoothstep(600.0, 1400.0, dist));
  disp += texture(u_disp2, xz / u_lengths.z).xyz * (1.0 - smoothstep(120.0, 320.0, dist));
  disp *= u_waveScale * open;

  vec4 shore = shoreWave(xz, u_time);
  disp += shore.xyz;

  v_rest = xz;
  v_shoreFoam = shore.w;
  v_world = vec3(xz.x, 0.0, xz.y) + disp;
  gl_Position = u_viewProj * vec4(v_world, 1.0);
}
`;

export const OCEAN_FS = `${HEADER}
${ENV_UNIFORMS}
${NOISE}
${SHORE}
${OCEAN_SAMPLERS}
${SHADOW}
${CLOUDS}
uniform sampler2D u_scene;      // cena sem o mar: cor (rgb) e distância (a)
uniform vec2 u_resolution;
uniform mat4 u_viewProj;
uniform float u_ssrSteps;
uniform vec4 u_routes[4];     // centro (x, z), velocidade angular, adernamento
uniform vec4 u_routeBoats[4]; // onde o barco começa (x, z), comprimento, a motor
in vec3 v_world;
in vec2 v_rest;
in float v_shoreFoam;
out vec4 o_color;
${SKY}

// Esteira dos barcos que velejam: o "V" de Kelvin (19,5° para cada lado), as
// ondas transversais dentro dele e a trilha de espuma logo atrás do casco.
// As rotas são círculos, então tudo é medido ao longo do arco (atrás = arco
// percorrido, lado = distância ao círculo), e a esteira acompanha a curva.
// Devolve (espuma, inclinação x, inclinação z).
vec3 boatWakes(vec2 p) {
  vec3 acc = vec3(0.0);
  for (int i = 0; i < 4; i++) {
    vec4 R = u_routes[i];
    vec4 B = u_routeBoats[i];
    if (B.z <= 0.0 || abs(R.z) < 1e-5) continue;
    vec2 d0 = B.xy - R.xy;
    float rad = length(d0);
    vec2 q = p - R.xy;
    float rr = length(q);
    float lat = rr - rad;
    if (abs(lat) > 70.0) continue;
    float dir = sign(R.z);
    float a0 = atan(d0.y, d0.x) + R.z * u_time;
    float dA = atan(q.y, q.x) - a0;
    dA = mod(dA + 3.14159265, 6.2831853) - 3.14159265;
    float s = -dA * dir * rad + B.z * 0.5; // metros desde a proa, para trás
    if (s < 0.0 || s > 160.0) continue;
    float speed = abs(R.z) * rad;
    float motor = B.w;
    float life = exp(-s / mix(38.0, 75.0, motor));
    float strength = clamp(speed / 4.0, 0.35, 1.2);
    float al = abs(lat);
    float sl = lat < 0.0 ? -1.0 : 1.0;

    // braços do V
    float armX = s * 0.354 + B.z * 0.1;
    float width = 0.5 + s * 0.045;
    float off = (al - armX) / width;
    float arm = exp(-off * off);
    float dArm = arm * (-2.0 * off / width) * sl;
    float ph = al * 2.3 - s * 1.3;
    float A = 0.1 * life * strength;
    float dhLat = A * (dArm * cos(ph) - arm * sin(ph) * 2.3 * sl);
    float dhS = A * arm * sin(ph) * 1.3;

    // ondas transversais (comprimento 2·pi·v²/g) dentro do V
    float k = 9.81 / max(speed * speed, 1.0);
    float inside = smoothstep(armX + width, armX - width * 2.0, al) * smoothstep(0.0, 4.0, s);
    float Bt = 0.05 * life * strength;
    dhS += -Bt * inside * k * sin(k * s);

    // trilha de espuma: a água remexida pelo casco (e pela hélice)
    float tw = B.z * 0.18 + 0.3 + s * mix(0.03, 0.05, motor);
    float trail = exp(-pow(lat / tw, 2.0)) * smoothstep(0.0, B.z * 0.6, s);
    float churn = 0.55 + 0.45 * vnoise(vec2(s * 0.7, lat * 1.3) + float(i) * 7.0);
    float foam = trail * life * mix(0.55, 1.1, motor) * churn
               + arm * life * 0.55 * strength * (0.5 + 0.5 * cos(ph))
               + exp(-pow(s / (B.z * 0.25 + 0.5), 2.0)) * exp(-pow(lat / (B.z * 0.2), 2.0)) * 0.8 * strength; // espuma da proa

    vec2 nr = q / max(rr, 1e-3);
    vec2 back = -dir * vec2(-nr.y, nr.x); // sentido em que s cresce
    acc.x += foam;
    acc.yz += nr * dhLat + back * dhS;
  }
  return acc;
}

// Espuma rendada: células de Voronoi; nas bordas a espuma fica, no meio abre
// buraco. Quanto mais espuma, mais as bordas engrossam e fecham os buracos.
float foamCells(vec2 p) {
  vec2 c = floor(p);
  vec2 f = fract(p);
  float f1 = 8.0;
  float f2 = 8.0;
  for (int j = -1; j <= 1; j++) {
    for (int i = -1; i <= 1; i++) {
      vec2 o = vec2(float(i), float(j));
      vec2 r = o + hash22(c + o) - f;
      float d = dot(r, r);
      if (d < f1) {
        f2 = f1;
        f1 = d;
      } else if (d < f2) {
        f2 = d;
      }
    }
  }
  return sqrt(f2) - sqrt(f1);
}

// Gotas de chuva caindo na água: anéis que se abrem e somem.
vec2 rainRipples(vec2 p, float t) {
  vec2 slope = vec2(0.0);
  for (int layer = 0; layer < 2; layer++) {
    float scale = layer == 0 ? 1.7 : 2.6;
    vec2 q = p * scale + float(layer) * 13.1;
    vec2 cell = floor(q);
    for (int j = -1; j <= 1; j++) {
      for (int i = -1; i <= 1; i++) {
        vec2 c = cell + vec2(float(i), float(j));
        vec2 rnd = hash22(c);
        vec2 center = c + 0.2 + rnd * 0.6;
        float phase = fract(t * (1.1 + 0.4 * rnd.y) + rnd.x);
        vec2 d = q - center;
        float r = length(d);
        float w = r - phase * 0.9;
        float envelope = (1.0 - phase) * (1.0 - phase) * (1.0 - smoothstep(0.0, 0.2, abs(w)));
        slope += d / max(r, 1e-3) * sin(w * 38.0) * envelope;
      }
    }
  }
  return slope * 0.22;
}

// Reflexo na tela: anda ao longo do raio refletido até bater em algo já desenhado.
vec4 screenReflection(vec3 origin, vec3 R, float camDist) {
  if (u_ssrSteps < 1.0) return vec4(0.0);
  float t = 1.0;
  float prevT = 0.0;
  for (int i = 0; i < 48; i++) {
    if (float(i) >= u_ssrSteps) break;
    vec3 P = origin + R * t;
    vec4 clip = u_viewProj * vec4(P, 1.0);
    if (clip.w <= 0.1) break;
    vec2 uv = clip.xy / clip.w * 0.5 + 0.5;
    if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) break;
    float rayDist = length(P - u_cameraPos);
    float sceneDist = texture(u_scene, uv).a;
    if (sceneDist < rayDist && rayDist - sceneDist < (t - prevT) * 1.5 + 2.0) {
      // Refina o ponto de contato com uma busca binária curta.
      float a = prevT;
      float b = t;
      for (int k = 0; k < 5; k++) {
        float m = 0.5 * (a + b);
        vec3 Pm = origin + R * m;
        vec4 cm = u_viewProj * vec4(Pm, 1.0);
        vec2 um = cm.xy / cm.w * 0.5 + 0.5;
        if (texture(u_scene, um).a < length(Pm - u_cameraPos)) b = m; else a = m;
      }
      vec3 Ph = origin + R * b;
      vec4 ch = u_viewProj * vec4(Ph, 1.0);
      vec2 uh = ch.xy / ch.w * 0.5 + 0.5;
      vec2 edge = smoothstep(vec2(0.0), vec2(0.08), uh) * (1.0 - smoothstep(vec2(0.92), vec2(1.0), uh));
      float fade = edge.x * edge.y * (1.0 - smoothstep(0.6, 1.0, float(i) / u_ssrSteps));
      return vec4(texture(u_scene, uh).rgb, fade);
    }
    prevT = t;
    t = t * 1.32 + 0.6;
  }
  return vec4(0.0);
}

void main() {
  vec2 xz = v_rest;
  vec3 V = u_cameraPos - v_world;
  float camDist = length(V);
  V /= camDist;

  vec4 ter = terrainSample(xz);
  float open = openSea(ter.r) * u_waveScale;

  // Inclinação somada das três escalas.
  vec4 d0 = texture(u_deriv0, xz / u_lengths.x);
  vec4 d1 = texture(u_deriv1, xz / u_lengths.y);
  vec4 d2 = texture(u_deriv2, xz / u_lengths.z);
  float fade2 = 1.0 - smoothstep(250.0, 900.0, camDist);
  vec2 slope = d0.xy + d1.xy + d2.xy * fade2;
  vec2 stretch = d0.zw + d1.zw + d2.zw * fade2;
  slope = slope * open / (1.0 + stretch * open);

  // Inclinação das ondas da costa, por diferença finita.
  float e = 0.6;
  float hc = shoreWave(xz, u_time).y;
  float hx = shoreWave(xz + vec2(e, 0.0), u_time).y;
  float hz = shoreWave(xz + vec2(0.0, e), u_time).y;
  slope += vec2(hx - hc, hz - hc) / e;

  // Marolinhas de vento (ondas capilares) bem de perto, arrastadas pelo vento.
  if (camDist < 70.0) {
    float cf = (1.0 - smoothstep(25.0, 70.0, camDist)) * clamp(u_windSpeed / 10.0, 0.25, 1.4) * (1.0 - u_rain * 0.5);
    vec2 wd = u_windDir * u_time;
    vec2 p1 = xz * 2.6 + wd * 0.9;
    vec2 p2 = mat2(0.8, -0.6, 0.6, 0.8) * xz * 6.3 + wd * 1.7;
    float n1 = vnoise(p1);
    float n2 = vnoise(p2);
    vec2 g = vec2(vnoise(p1 + vec2(0.07, 0.0)) - n1, vnoise(p1 + vec2(0.0, 0.07)) - n1) / 0.07 * 2.6
           + vec2(vnoise(p2 + vec2(0.07, 0.0)) - n2, vnoise(p2 + vec2(0.0, 0.07)) - n2) / 0.07 * 6.3 * 0.45;
    slope += g * 0.006 * cf;
  }

  // Esteira dos barcos.
  vec3 wake = camDist < 900.0 ? boatWakes(xz) : vec3(0.0);
  slope += wake.yz;

  // Gotas de chuva por perto.
  if (u_rain > 0.01 && camDist < 90.0) {
    slope += rainRipples(xz, u_time) * u_rain * (1.0 - smoothstep(40.0, 90.0, camDist));
  }

  vec3 N = normalize(vec3(-slope.x, 1.0, -slope.y));
  // Ao longe a superfície parece mais lisa: evita brilho serrilhado.
  N = normalize(mix(N, vec3(0.0, 1.0, 0.0), smoothstep(800.0, 6000.0, camDist) * 0.6));

  // Espuma: onde a onda "dobra", nas cristas que quebram e na beira da praia.
  float foamFFT = texture(u_disp0, xz / u_lengths.x).w * 0.5
                + texture(u_disp1, xz / u_lengths.y).w * 0.8
                + texture(u_disp2, xz / u_lengths.z).w * 0.4 * fade2;
  foamFFT *= open * smoothstep(0.0, 0.6, u_waveScale);
  float foamTex = fbm(xz * 0.35 + vec2(u_time * 0.05, 0.0)) * 0.7 + fbm(xz * 1.7 - u_time * 0.08) * 0.3;
  // Espuma de contato: onde a água encosta em pilar, casco, pedra ou areia.
  float behind0 = texture(u_scene, gl_FragCoord.xy / u_resolution).a;
  float gap = max(behind0 - camDist, 0.0);
  float contact = (1.0 - smoothstep(0.0, 1.1, gap)) * (1.0 - smoothstep(120.0, 260.0, camDist))
                * (0.45 + 0.55 * vnoise(xz * 2.2 + vec2(u_time * 0.6, -u_time * 0.4)));
  float raw = max(max(clamp(foamFFT * 1.4, 0.0, 1.0), v_shoreFoam), max(wake.x, contact * 0.9));
  float coverage = smoothstep(0.25, 0.85, raw * (0.6 + foamTex * 0.8));
  float foam = coverage;
  if (coverage > 0.003 && camDist < 260.0) {
    vec2 drift = vec2(u_time * 0.07, u_time * 0.04);
    float cells = min(foamCells(xz * 0.9 + drift), foamCells(xz * 2.3 - drift * 1.7 + 5.3) * 0.8);
    float lace = 1.0 - smoothstep(coverage * 0.5, coverage * 0.5 + 0.09, cells);
    float laced = clamp(lace * smoothstep(0.0, 0.35, coverage) + coverage * coverage * 0.35, 0.0, 1.0);
    foam = mix(laced, coverage, smoothstep(70.0, 260.0, camDist));
  }

  float shadow = sunShadow(v_world, vec3(0.0, 1.0, 0.0)) * cloudShadow(v_world);
  vec3 lightAmount = u_sunColor * max(u_sunDir.y, 0.0) * (0.35 + 0.65 * shadow) + u_ambient;

  // ---------------------------------------------------------- refração
  // O que está atrás da água (fundo, pedras, pilares), entortado pelas ondas.
  vec2 screenUV = gl_FragCoord.xy / u_resolution;
  float behind = texture(u_scene, screenUV).a;
  float thickness = max(behind - camDist, 0.0);
  vec2 offset = N.xz * 0.05 * clamp(thickness * 0.25, 0.0, 1.0) * (1.0 - smoothstep(80.0, 400.0, camDist));
  vec4 refr = texture(u_scene, screenUV + offset);
  if (refr.a < camDist) {
    refr = texture(u_scene, screenUV);
  } else {
    thickness = refr.a - camDist;
  }
  thickness = min(thickness, 400.0);
  // Água tropical: o vermelho some rápido, o verde-azulado atravessa mais.
  vec3 absorb = vec3(0.32, 0.075, 0.05) * (1.0 + u_storm * 2.0);
  vec3 transmit = exp(-absorb * thickness);
  vec3 deep = mix(vec3(0.004, 0.032, 0.05), vec3(0.02, 0.05, 0.055), u_storm);
  float scatterAmount = 1.0 - exp(-thickness * 0.09);
  vec3 water = refr.rgb * transmit + deep * lightAmount * scatterAmount;

  // Luz atravessando a crista das ondas contra o sol.
  float waveHeight = max(v_world.y, 0.0);
  float sss = pow(max(dot(V, -u_sunDir), 0.0), 4.0) * (0.5 + waveHeight * 0.35)
            * pow(max(dot(N, -u_sunDir * vec3(1.0, 0.0, 1.0) + vec3(0.0, 0.25, 0.0)), 0.0), 2.0);
  water += vec3(0.03, 0.22, 0.2) * (sss * u_sunColor * shadow + 0.1 * lightAmount * waveHeight);
  // Bolhas logo abaixo da espuma deixam a água mais clara e esverdeada.
  water += vec3(0.05, 0.16, 0.14) * lightAmount * coverage * 0.6;

  // ---------------------------------------------------------- reflexo
  float NdV = max(dot(N, V), 0.0);
  float fresnel = 0.02 + 0.98 * pow(1.0 - NdV, 5.0);
  vec3 R = reflect(-V, N);
  R.y = abs(R.y);
  vec3 reflection = skyColor(R, 0.0);
  vec4 ssr = screenReflection(v_world + vec3(0.0, 0.05, 0.0), R, camDist);
  reflection = mix(reflection, ssr.rgb, ssr.a);

  vec3 col = mix(water, reflection, fresnel);

  // Brilho do sol e da lua na água.
  // Brilho do sol com microfacetas (GGX + Smith + Fresnel no meio-vetor). Ao longe
  // as ondinhas que a malha não mostra viram rugosidade: o caminho de brilho alarga
  // em vez de cintilar.
  vec3 H = normalize(V + u_sunDir);
  float rough0 = mix(0.08, 0.22, u_storm);
  float rough = sqrt(rough0 * rough0 + min(camDist * 3.5e-5, 0.07));
  float a2 = rough * rough * rough * rough;
  float NdH = max(dot(N, H), 0.0);
  float NdL = max(dot(N, u_sunDir), 0.0);
  float NdVs = max(NdV, 1e-3);
  float dd = NdH * NdH * (a2 - 1.0) + 1.0;
  float D = a2 / (3.14159265 * dd * dd);
  float kG = rough * rough * 0.5;
  float G = NdL / (NdL * (1.0 - kG) + kG) * NdVs / (NdVs * (1.0 - kG) + kG);
  float Fh = 0.02 + 0.98 * pow(1.0 - max(dot(V, H), 0.0), 5.0);
  // teto nas faíscas para não piscar com o bloom
  float spec = min(D * G * Fh / (4.0 * NdVs + 1e-4), 20.0);
  col += u_sunColor * spec * 1.6 * step(0.0, u_sunDir.y) * shadow;
  vec3 Hm = normalize(V + u_moonDir);
  float night = 1.0 - smoothstep(-0.2, 0.05, u_sunDir.y);
  col += vec3(0.5, 0.55, 0.7) * pow(max(dot(N, Hm), 0.0), 300.0) * night * (1.0 - u_storm) * 1.5;

  // Facho do farol sobre o mar.
  col += lighthouseLight(v_world, N) * (0.2 + fresnel);
  // Lâmpadas do cais e da orla refletidas nas ondas.
  col += lampGlints(v_world, N, V) * 6.0;

  // Espuma por cima de tudo.
  vec3 foamCol = vec3(0.9) * (u_sunColor * max(u_sunDir.y, 0.0) * (0.3 + 0.7 * shadow) + u_ambient * 1.4)
               + lighthouseLight(v_world, vec3(0.0, 1.0, 0.0));
  col = mix(col, foamCol, foam);

  col = applyFog(col, v_world);
  o_color = vec4(col, camDist);
}
`;

// ---------------------------------------------------------------- ilha

export const TERRAIN_VS = `${HEADER}
${ENV_UNIFORMS}
${NOISE}
${SHORE}
in vec2 a_position;
uniform mat4 u_viewProj;
uniform float u_meshSize;
out vec3 v_world;

void main() {
  vec2 xz = a_position * u_meshSize;
  vec4 t = terrainSample(xz);
  v_world = vec3(xz.x, t.r, xz.y);
  gl_Position = u_viewProj * vec4(v_world, 1.0);
}
`;

// Cor do gramado num ponto, usada pelo chão e pelas folhas para os dois
// combinarem: verdes naturais em manchas grandes, partes mais secas e as
// falhas de terra com borda quebrada. Só ruído barato (roda em cada folha).
const GRASS_FIELD = `
float grassMacro(vec2 xz, float f) {
  return vnoise(xz * f) * 0.65 + vnoise(xz * f * 2.7 + 11.0) * 0.35;
}
vec3 grassFieldColor(vec2 xz) {
  float m1 = grassMacro(xz, 0.05);
  float m2 = grassMacro(xz + 31.0, 0.013);
  float m3 = vnoise(xz * 0.7 + 5.0);
  vec3 fresh = vec3(0.056, 0.106, 0.032);
  vec3 olive = vec3(0.08, 0.1, 0.038);
  vec3 dry = vec3(0.16, 0.14, 0.07);
  vec3 c = mix(fresh, olive, smoothstep(0.3, 0.72, m1));
  c = mix(c, dry, smoothstep(0.55, 0.85, m2) * 0.5);
  return c * (0.85 + 0.3 * m3);
}
float grassBare(vec2 xz) {
  float n = grassMacro(xz + 3.0, 0.11) + (vnoise(xz * 1.7) - 0.5) * 0.2;
  return smoothstep(0.74, 0.86, n);
}
`;

// Cáusticas: a rede de linhas de luz que as ondas desenham no fundo. Duas
// camadas de células que se mexem; a luz junta onde as bordas se cruzam.
const CAUSTICS = `
float causticLayer(vec2 p, float t) {
  vec2 c = floor(p);
  vec2 f = fract(p);
  float f1 = 8.0;
  float f2 = 8.0;
  for (int j = -1; j <= 1; j++) {
    for (int i = -1; i <= 1; i++) {
      vec2 o = vec2(float(i), float(j));
      vec2 h = hash22(c + o);
      vec2 r = o + 0.5 + 0.42 * sin(t * (0.6 + 0.5 * h) + 6.2831 * h) - f;
      float d = dot(r, r);
      if (d < f1) {
        f2 = f1;
        f1 = d;
      } else if (d < f2) {
        f2 = d;
      }
    }
  }
  return sqrt(f2) - sqrt(f1);
}
float causticNet(vec2 p, float t) {
  vec2 w = vec2(vnoise(p * 0.7 + t * 0.15), vnoise(p * 0.7 - t * 0.13 + 4.1));
  float a = causticLayer(p + w, t);
  float b = causticLayer(p * 1.6 - w * 1.3 + 7.7, t * 1.3);
  // linhas finas da primeira camada, mais fortes onde cruzam a segunda
  return exp(-a * 11.0) * (0.5 + 1.6 * exp(-b * 7.0)) + exp(-b * 16.0) * 0.35;
}
`;

export const TERRAIN_FS = `${HEADER}
${ENV_UNIFORMS}
${NOISE}
${SHORE}
${SHADOW}
${MATERIAL_TEXTURES}
${CLOUDS}
${GRASS_FIELD}
${CAUSTICS}
uniform sampler2D u_groundMask; // r: calçamento, g: trilha, a: perto de casas
uniform float u_grassRadius;    // até onde há folhas de grama de verdade
uniform float u_grassNear;      // até onde vai o anel denso de folhas
in vec3 v_world;
out vec4 o_color;
${SKY}

// Escala (metros por repetição) e profundidade do relevo (em uv) de cada chão.
const float SAND_SCALE = 1.8;  // ondinhas de ~20 cm
const float GRASS_SCALE = 2.0;
const float ROCK_SCALE = 5.0;
const float DIRT_SCALE = 2.5;
const float PAVE_SCALE = 2.5;

// Uma camada de chão já com relevo: soma cor, relevo e extra com o peso w.
// Contra a repetição: lê a foto duas vezes (a segunda girada, menor e
// deslocada) e mistura as duas com um ruído que não se repete, mantendo o
// contraste; e uma terceira leitura bem maior dá manchas de claro e escuro.
// Na grama só vale o claro e escuro da foto: a cor vem do gramado
// (grassFieldColor), a mesma das folhas de verdade.
void groundLayer(int layer, float scale, float w, vec2 p, vec2 dx, vec2 dy, float detailFade,
                 inout vec3 albedo, inout vec3 tn, inout vec3 ex) {
  if (w < 0.002) return;
  const mat2 R = mat2(0.6, -0.8, 0.8, 0.6);
  vec2 uv = p / scale;
  vec2 gx = dx / scale;
  vec2 gy = dy / scale;
  vec2 uv2 = R * uv * 0.83 + vec2(0.31, 0.67);
  vec2 gx2 = R * gx * 0.83;
  vec2 gy2 = R * gy * 0.83;
  float m = smoothstep(0.2, 0.8, vnoise(uv * 1.37 + 4.0) * 0.7 + vnoise(uv * 3.1) * 0.3);
  float keep = inversesqrt(m * m + (1.0 - m) * (1.0 - m));
  vec3 avg = u_texAvg[layer];
  vec3 c = avg + (mix(texColorG(layer, uv, gx, gy), texColorG(layer, uv2, gx2, gy2), m) - avg) * keep;
  vec2 uv3 = R * uv * 0.19 + 0.37;
  float lb = dot(texColorG(layer, uv3, R * gx * 0.19, R * gy * 0.19), vec3(0.333));
  c = max(c, 0.0) * clamp(mix(1.0, lb / max(dot(avg, vec3(0.333)), 0.02), 0.5), 0.6, 1.5);
  if (layer == 0) {
    const vec3 LUMA = vec3(0.2126, 0.7152, 0.0722);
    float detail = clamp(pow(dot(c, LUMA) / max(dot(avg, LUMA), 0.02), 0.55), 0.7, 1.32);
    c = grassFieldColor(p) * mix(1.0, detail, detailFade);
  }
  albedo += c * w;
  vec3 na = texNormalG(layer, uv, gx, gy);
  vec3 nb = texNormalG(layer, uv2, gx2, gy2);
  nb.xy = transpose(R) * nb.xy; // de volta para a direção da primeira leitura
  tn += normalize(mix(na, nb, m)) * w;
  ex += mix(texExtraG(layer, uv, gx, gy), texExtraG(layer, uv2, gx2, gy2), m) * w;
}

// Calçamento de pedras (paralelepípedos) com rejunte, desenhado por código.
vec3 cobble(vec2 p, out float mortar) {
  vec2 q = p * vec2(2.6, 3.4);
  float row = floor(q.y);
  q.x += mod(row, 2.0) * 0.5;
  vec2 cell = floor(q);
  vec2 f = fract(q);
  float edge = min(min(f.x, 1.0 - f.x) / 2.6 * 3.4, min(f.y, 1.0 - f.y));
  mortar = 1.0 - smoothstep(0.03, 0.09, edge);
  float h = hash12(cell);
  vec3 stone = mix(vec3(0.42, 0.4, 0.37), vec3(0.58, 0.55, 0.5), h);
  stone *= 0.85 + 0.3 * vnoise(p * 6.0);
  return mix(stone, vec3(0.27, 0.25, 0.22), mortar);
}

void main() {
  vec2 xz = v_world.xz;
  float h = v_world.y;
  float camDist = length(u_cameraPos - v_world);
  vec2 dxz = dFdx(xz);
  vec2 dyz = dFdy(xz);

  // Normal por pixel a partir do mapa de altura (sombreamento suave).
  float c = u_terrainExtent / 1024.0;
  float hl = terrainSample(xz - vec2(c, 0.0)).r;
  float hr = terrainSample(xz + vec2(c, 0.0)).r;
  float hb = terrainSample(xz - vec2(0.0, c)).r;
  float hf = terrainSample(xz + vec2(0.0, c)).r;
  vec3 N = normalize(vec3(hl - hr, 2.0 * c, hb - hf));
  float slope = 1.0 - N.y;
  float dist = terrainSample(xz).g;

  vec4 mask = texture(u_groundMask, xz / u_terrainExtent + 0.5);
  float detailFade = 1.0 - smoothstep(60.0, 260.0, camDist);
  float n1 = fbm(xz * 0.03);
  float n2 = fbm(xz * 0.35);
  float n3 = vnoise(xz * 2.3);

  // Quanto de cada material há neste ponto.
  float inland = -dist; // metros terra adentro a partir da linha d'água
  float grassMask = smoothstep(14.0, 30.0, inland + (n1 - 0.5) * 18.0) * (1.0 - smoothstep(0.3, 0.5, slope + n2 * 0.1));
  float rockMask = smoothstep(0.42, 0.6, slope + (n1 - 0.5) * 0.25);
  float rest = 1.0 - mask.r;
  float wPave = mask.r;
  float wDirt = rest * mask.g * 0.9;
  rest *= 1.0 - mask.g * 0.9;
  float wRock = rest * rockMask;
  rest *= 1.0 - rockMask;
  float wGrass = rest * grassMask;
  float wSand = rest * (1.0 - grassMask);

  vec3 Ngeo = N; // normal do terreno, sem o relevo das fotos (para a sombra)
  vec3 V = normalize(u_cameraPos - v_world);
  vec3 Tg = normalize(vec3(1.0, 0.0, 0.0) - N * N.x);
  vec3 Bg = cross(Tg, N);
  float reliefFade = 1.0 - smoothstep(90.0, 320.0, camDist);
  vec3 albedo;
  vec3 ex = vec3(0.5, 1.0, 0.85);
  float pomShadow = 1.0;
  float mortar = 0.0;

  if ((u_texBits & 0x1F) == 0x1F) {
    // Mistura pela altura de cada foto: na divisa entre dois chãos aparece o
    // que for mais alto em cada ponto (grama entre as pedras do calçamento,
    // rocha saindo da areia, areia acumulada nas frestas), em vez de uma
    // transparência uniforme. HB é a largura da faixa de transição.
    {
      const float HB = 0.18;
      float hS = wSand > 0.002 ? texExtraG(1, xz / SAND_SCALE, dxz / SAND_SCALE, dyz / SAND_SCALE).r : 0.0;
      float hG = wGrass > 0.002 ? texExtraG(0, xz / GRASS_SCALE, dxz / GRASS_SCALE, dyz / GRASS_SCALE).r : 0.0;
      float hR = wRock > 0.002 ? texExtraG(2, xz / ROCK_SCALE, dxz / ROCK_SCALE, dyz / ROCK_SCALE).r : 0.0;
      float hD = wDirt > 0.002 ? texExtraG(4, xz / DIRT_SCALE, dxz / DIRT_SCALE, dyz / DIRT_SCALE).r : 0.0;
      float hP = wPave > 0.002 ? texExtraG(3, xz / PAVE_SCALE, dxz / PAVE_SCALE, dyz / PAVE_SCALE).r : 0.0;
      // De longe a transição volta a ser suave (a foto vira média e cintila).
      float k = mix(1.0, 0.25, detailFade);
      float top = max(max(max(hS * k + wSand, hG * k + wGrass), max(hR * k + wRock, hD * k + wDirt)), hP * k + wPave) - HB;
      wSand = wSand > 0.002 ? max(hS * k + wSand - top, 0.0) : 0.0;
      wGrass = wGrass > 0.002 ? max(hG * k + wGrass - top, 0.0) : 0.0;
      wRock = wRock > 0.002 ? max(hR * k + wRock - top, 0.0) : 0.0;
      wDirt = wDirt > 0.002 ? max(hD * k + wDirt - top, 0.0) : 0.0;
      wPave = wPave > 0.002 ? max(hP * k + wPave - top, 0.0) : 0.0;
      float wn = 1.0 / max(wSand + wGrass + wRock + wDirt + wPave, 1e-4);
      wSand *= wn; wGrass *= wn; wRock *= wn; wDirt *= wn; wPave *= wn;
    }
    // Parallax só na camada que domina este ponto (é a que o olho percebe).
    float wMax = max(max(max(wSand, wGrass), max(wRock, wDirt)), wPave);
    int dom = 1;
    float domScale = SAND_SCALE;
    float domDepth = 0.01;
    if (wGrass == wMax) { dom = 0; domScale = GRASS_SCALE; domDepth = 0.008; }
    else if (wRock == wMax) { dom = 2; domScale = ROCK_SCALE; domDepth = 0.03; }
    else if (wDirt == wMax) { dom = 4; domScale = DIRT_SCALE; domDepth = 0.012; }
    else if (wPave == wMax) { dom = 3; domScale = PAVE_SCALE; domDepth = 0.03; }
    float pomFade = (1.0 - smoothstep(u_pomDist * 0.6, u_pomDist, camDist)) * smoothstep(0.45, 0.8, wMax);
    vec2 p = xz;
    if (u_pomSteps > 0 && pomFade > 0.001) {
      vec2 uv = xz / domScale;
      vec3 vts = vec3(dot(V, Tg), dot(V, Bg), dot(V, N));
      vec2 puv = parallaxUV(dom, uv, vts, domDepth * pomFade, u_pomSteps, dxz / domScale, dyz / domScale);
      p = xz + (puv - uv) * domScale;
      vec3 lts = vec3(dot(u_sunDir, Tg), dot(u_sunDir, Bg), dot(u_sunDir, N));
      pomShadow = mix(1.0, parallaxShadow(dom, puv, lts, domDepth * pomFade, dxz / domScale, dyz / domScale), pomFade);
    }

    // Cor, relevo e extra de cada chão misturados pelo peso.
    albedo = vec3(0.0);
    vec3 tn = vec3(0.0, 0.0, 1e-3);
    ex = vec3(0.0);
    groundLayer(1, SAND_SCALE, wSand, p, dxz, dyz, detailFade, albedo, tn, ex);
    groundLayer(0, GRASS_SCALE, wGrass, p, dxz, dyz, detailFade, albedo, tn, ex);
    groundLayer(2, ROCK_SCALE, wRock, p, dxz, dyz, detailFade, albedo, tn, ex);
    groundLayer(4, DIRT_SCALE, wDirt, p, dxz, dyz, detailFade, albedo, tn, ex);
    groundLayer(3, PAVE_SCALE, wPave, p, dxz, dyz, detailFade, albedo, tn, ex);
    float wSum = wSand + wGrass + wRock + wDirt + wPave;
    albedo /= max(wSum, 1e-3);
    ex /= max(wSum, 1e-3);

    // Variação grande (manchas de cor no terreno) para a repetição sumir de longe.
    albedo *= 0.86 + 0.28 * n1;
    // Falhas de terra no meio da grama (as folhas também somem ali).
    float patches = grassBare(xz) * 0.85 * wGrass;
    // terra escura de gramado (só o claro e escuro da foto da terra)
    vec3 soilTex = texColorG(4, p / DIRT_SCALE, dxz / DIRT_SCALE, dyz / DIRT_SCALE);
    vec3 soil = vec3(0.1, 0.075, 0.048) * clamp(dot(soilTex, vec3(0.333)) / max(dot(u_texAvg[4], vec3(0.333)), 0.02), 0.6, 1.4);
    albedo = mix(albedo, soil, patches);
    // Debaixo das folhas o chão é palha e sombra: mais escuro e pardo.
    float under = wGrass * (1.0 - patches) * (1.0 - smoothstep(u_grassRadius * 0.7, u_grassRadius, camDist));
    // (menos onde só há o anel de folhas espaçado, para não fazer uma faixa escura)
    albedo *= mix(vec3(1.0), vec3(0.55, 0.5, 0.42), under * mix(0.85, 0.4, smoothstep(u_grassNear * 0.6, u_grassNear, camDist)));
    // Onde as folhas acabam, o gramado visto de longe tem o tom médio delas
    // (pontas claras e frestas escuras), não o do chão liso.
    albedo *= mix(vec3(1.0), vec3(0.78, 0.8, 0.78), wGrass * (1.0 - patches) * smoothstep(u_grassRadius * 0.6, u_grassRadius, camDist));
    // Rajadas visíveis no gramado de longe: manchas mais claras que andam com
    // o vento pelos morros (as folhas deitam e mostram o lado claro).
    albedo *= 1.0 + 0.32 * wGrass * (1.0 - patches) * (windGust(xz, u_time, u_windDir, u_windSpeed) - 0.4)
      * smoothstep(u_grassRadius * 0.5, u_grassRadius, camDist) * (0.4 + min(u_windSpeed * 0.06 + u_storm * 0.4, 0.6));
    // Fundo das frestas mais escuro.
    albedo *= mix(1.0, cavity(ex.r), reliefFade);

    N = groundNormal(N, normalize(tn), mix(0.6, 1.4, reliefFade));
  } else {
    // Sem texturas ainda (primeiros instantes): cores simples desenhadas aqui.
    float ripple = sin(dot(xz, vec2(0.83, 0.55)) * 3.1 + n2 * 6.0) * 0.5 + 0.5;
    vec3 sand = vec3(0.86, 0.77, 0.6) * (0.88 + 0.12 * n2 + 0.06 * (ripple - 0.5) * detailFade);
    vec3 dirt = vec3(0.42, 0.32, 0.22) * (0.85 + 0.25 * n2);
    vec3 grass = grassFieldColor(xz) * (0.92 + 0.16 * n3 * detailFade);
    grass = mix(grass, dirt * 0.6, grassBare(xz) * 0.85);
    vec3 rock = mix(vec3(0.36, 0.34, 0.31), vec3(0.5, 0.47, 0.42), n2) * (0.85 + 0.3 * n3 * detailFade);
    vec3 paving = mix(vec3(0.47, 0.45, 0.41), cobble(xz, mortar), detailFade);
    albedo = sand * wSand + grass * wGrass + rock * wRock + dirt * wDirt + paving * wPave;
  }

  // Areia molhada perto da água e espuma que sobe e desce na praia.
  float reach = 2.5 + 4.0 * (0.5 + 0.5 * sin(u_time * 0.55 + vnoise(xz * 0.02) * 6.0)) * (0.5 + u_shoreAmp);
  float wet = (1.0 - smoothstep(reach, reach + 8.0, inland)) * (1.0 - wRock * 0.5);
  // Na chuva tudo fica molhado (mais escuro e brilhante).
  wet = max(wet, u_rain * 0.75 * (1.0 - mortar * 0.3));
  albedo *= mix(1.0, 0.6, wet);
  float swashBand = (1.0 - smoothstep(reach - 1.2, reach, inland)) * smoothstep(-2.0, 0.5, inland);
  float swash = swashBand * smoothstep(0.35, 0.7, n2 * 0.6 + fbm(xz * 0.9 + u_time * 0.3) * 0.6);

  // Iluminação: sol com sombra (do mapa de sombras, das nuvens e do próprio
  // relevo), céu atenuado pela oclusão e brilho que depende da rugosidade.
  float shadow = sunShadow(v_world, Ngeo) * cloudShadow(v_world) * pomShadow;
  float occl = mix(1.0, ex.g, reliefFade);
  float ao = (1.0 - mask.a * 0.35) * occl;
  float ndl = max(dot(N, u_sunDir), 0.0) * mix(1.0, ex.g, 0.35 * reliefFade);
  float rough = clamp(mix(ex.b, 0.22, wet), 0.08, 1.0);
  vec3 col = albedo * (u_sunColor * ndl * shadow + u_ambient * (0.55 + 0.45 * N.y) * ao);
  col += u_sunColor * ggxSpec(N, V, u_sunDir, rough, 0.04) * shadow * occl;
  {
    // Reflexo do céu no chão (areia molhada e calçada na chuva brilham).
    vec3 R = reflect(-V, N);
    R.y = abs(R.y) * 0.85 + 0.15;
    vec3 env = mix(skyEnv(normalize(R)), u_ambient * 1.6, smoothstep(0.2, 0.85, rough));
    col += env * envBRDFApprox(0.04, rough, max(dot(N, V), 1e-3)) * occl * ao * mix(0.35, 1.0, shadow);
  }
  col += albedo * lighthouseLight(v_world, N);
  col += streetLights(v_world, N, V, rough, albedo) * occl;
  // Luz das janelas no chão perto das casas, à noite.
  col += albedo * vec3(1.0, 0.62, 0.3) * mask.a * u_night * 0.12;

  // Debaixo d'água: cáusticas (o mar cuida da cor da água por cima).
  float under = 1.0 - smoothstep(-0.6, 0.2, h);
  if (under > 0.0) {
    float depth = max(-h, 0.0);
    // A luz entra pela superfície inclinada do sol: quanto mais fundo, mais desloca.
    vec2 cp = (xz + u_sunDir.xz / max(u_sunDir.y, 0.2) * depth) * 0.32;
    float cd = length(v_world - u_cameraPos);
    vec3 caustic;
    if (cd < 70.0) {
      // separação de cor: cada canal refrata um tiquinho diferente
      vec2 cs = u_sunDir.xz * 0.012 * (1.0 + depth * 0.4);
      caustic = vec3(causticNet(cp - cs, u_time), causticNet(cp, u_time), causticNet(cp + cs, u_time));
    } else {
      caustic = vec3(causticNet(cp, u_time));
    }
    // fica borrada e fraca no fundo, e some no raso onde a onda arrebenta
    caustic *= exp(-depth * 0.1) * smoothstep(0.0, 0.5, depth) * (1.0 - swash);
    col += albedo * u_sunColor * caustic * under * max(u_sunDir.y, 0.0) * shadow * 3.4;
  }
  col = mix(col, vec3(0.9) * (u_sunColor * max(u_sunDir.y, 0.0) + u_ambient * 1.4), swash * (1.0 - under));

  col = applyFog(col, v_world);
  o_color = vec4(col, camDist);
}
`;

// ---------------------------------------------------------------- casas, farol, barcos e plantas

// Folhas desenhadas por código num cartão da copa: duas grades de 5x5
// células, deslocadas meia célula, com uma folha pontuda em cada célula
// (posição e ângulo sorteados). 1 dentro de uma folha, 0 fora (o resto do
// cartão é recortado). Só duas contas por pixel; perto da borda do
// cartão há menos folhas, para não aparecer a quina do quadrado.
// Rotas dos barcos que velejam: cada um gira em volta de um ponto no mar.
// Usado pelos barcos (PROPS_VS) e por quem vai sentado neles (CHAR_VS).
const ROUTES = `
uniform vec4 u_routes[4]; // centro (x, z), velocidade angular (rad/s), adernamento
float routeAngle(int r) { return u_routes[r - 1].z * u_time; }
vec2 routeMove(vec2 p, int r) {
  vec4 R = u_routes[r - 1];
  float a = R.z * u_time;
  float c = cos(a);
  float s = sin(a);
  vec2 d = p - R.xy;
  return R.xy + vec2(d.x * c - d.y * s, d.x * s + d.y * c);
}
`;

const LEAF_MASK = `
float leafMask(vec2 uv, float seed) {
  for (int g = 0; g < 3; g++) {
    vec2 q = uv * 5.0 + vec2(float(g) * 0.5, float(g) * 0.33);
    vec2 cell = floor(q);
    vec2 h = hash22(cell + seed * 1.37 + float(g) * 17.0);
    // menos folhas perto da borda: o cartão fica redondo e irregular, sem quina
    float rc = length((cell + 0.5 - vec2(float(g) * 0.5, float(g) * 0.33)) / 5.0 - 0.5);
    if (hash12(cell + seed * 3.1 + float(g)) > 1.0 - smoothstep(0.22, 0.5, rc)) continue;
    vec2 f = q - cell - 0.5 - (h - 0.5) * 0.3;
    float a = hash12(cell * 1.7 + seed + float(g) * 5.0) * 6.2831853;
    vec2 r = vec2(cos(a) * f.x + sin(a) * f.y, -sin(a) * f.x + cos(a) * f.y);
    float t = r.y / 0.44;
    float w = 0.22 * sqrt(max(1.0 - t * t, 0.0)) * (1.0 - 0.35 * t);
    if (abs(t) < 1.0 && abs(r.x) < w) return 1.0;
  }
  return 0.0;
}
`;

// Sombra da vila: só a profundidade, mas os cartões de folhas recortam as folhas.
export const PROPS_DEPTH_FS = `${HEADER}
${NOISE}
${LEAF_MASK}
in vec4 v_extra;
flat in int v_mat;
void main() {
  if (v_mat == 13 && leafMask(v_extra.yz, v_extra.w) < 0.5) discard;
}
`;

export const PROPS_VS = `${HEADER}
${ENV_UNIFORMS}
${NOISE}
${SHORE}
${OCEAN_SAMPLERS}
${ROUTES}
in vec3 a_position;
in vec3 a_normal;
in vec3 a_color;
in vec4 a_extra; // material, u, v, livre
uniform mat4 u_viewProj;
out vec3 v_world;
out vec3 v_normal;
out vec3 v_color;
out vec4 v_extra;
out vec3 v_rest; // posição antes do balanço na água (para as texturas não "escorregarem")
flat out int v_mat;

void main() {
  int mat = int(a_extra.x + 0.5);
  vec3 p = a_position;
  v_rest = a_position;
  vec3 n = a_normal;
  float gust = 0.35 + u_windSpeed * 0.05 + u_storm * 0.8;
  vec2 wind = u_windDir;
  if (mat == 8 || mat == 11 || mat == 13 || mat == 14) {
    // A rajada que passa pela grama passa também pelas copas e varais.
    gust *= 0.55 + 0.9 * windGust(a_position.xz, u_time, wind, u_windSpeed);
  }

  if (mat == 8) {
    // Folha de coqueiro: balança mais na ponta.
    float t = a_extra.z;
    float phase = a_extra.w + p.x * 0.05 + p.z * 0.05;
    float sway = sin(u_time * (1.3 + gust * 0.6) + phase) * 0.5 + 0.5;
    p.xz += wind * t * t * gust * (0.6 + 0.8 * sway);
    p.y += sin(u_time * 3.1 + phase * 2.0 + t * 4.0) * 0.12 * t * gust;
  } else if (mat == 13) {
    // Cartões de folhas: a copa toda balança devagar e cada cartão treme.
    float phase = p.x * 0.03 + p.z * 0.02;
    p.xz += wind * 0.05 * gust * (0.6 + 0.4 * sin(u_time * 1.1 + phase));
    p += n * sin(u_time * (2.5 + gust) + a_extra.w) * 0.04 * gust;
  } else if (mat == 14) {
    // Roupa no varal: presa em cima, a barra solta vai com o vento e treme.
    float t = a_extra.z;
    float phase = a_extra.w * 6.283 + p.x * 0.3 + p.z * 0.3;
    float sway = sin(u_time * (1.6 + gust) + phase) * 0.5 + 0.5;
    p.xz += wind * t * gust * 0.35 * (0.4 + 0.6 * sway);
    p += n * sin(u_time * (4.0 + gust * 3.0) + phase + t * 3.0) * 0.05 * t * (0.5 + gust);
  } else if (mat == 11) {
    // Copas das árvores balançam um pouco, mais em cima.
    float phase = a_extra.w + p.x * 0.03;
    p.xz += wind * (a_extra.z + 2.0) * 0.035 * gust * (0.6 + 0.4 * sin(u_time * 1.1 + phase));
  }
  // Barcos: em w vai a rota (dezenas) e, nas velas, a folga do pano (0 a 1).
  int route = 0;
  float slack = a_extra.w;
  if (mat == 10 || mat == 12) {
    route = int(floor(a_extra.w / 10.0 + 1e-3));
    slack = a_extra.w - float(route) * 10.0;
  }
  if (mat == 12) {
    // Vela de jangada: tremula com o vento, mais na borda solta.
    float flap = sin(u_time * (3.5 + gust * 2.5) + p.y * 1.1 + p.x * 0.6 + p.z * 0.6);
    p += n * flap * 0.1 * slack * (0.5 + gust);
  }
  if (mat == 10 || mat == 12) {
    // Barco: sobe, desce e inclina com a água no seu centro (guardado em u, v).
    // Os que velejam andam pela rota (giram em volta de um ponto no mar).
    vec2 c = a_extra.yz;
    if (route > 0) {
      float a = routeAngle(route);
      p.xz = routeMove(p.xz, route);
      c = routeMove(c, route);
      float ca = cos(a);
      float sa = sin(a);
      n.xz = vec2(n.x * ca - n.z * sa, n.x * sa + n.z * ca);
    }
    // Inclinação pelas ondas medida numa base do tamanho de um barco, com
    // um balanço próprio de cada barco (bordo a bordo) por cima.
    float h0 = seaHeight(c);
    float hx = seaHeight(c + vec2(2.5, 0.0));
    float hz = seaHeight(c + vec2(0.0, 2.5));
    float hx2 = seaHeight(c - vec2(2.5, 0.0));
    float hz2 = seaHeight(c - vec2(0.0, 2.5));
    vec2 g = vec2(hx - hx2, hz - hz2) / 5.0;
    float bseed = hash12(floor(c * 0.37));
    float rollA = bseed * 6.2831853;
    vec2 rollDir = vec2(cos(rollA), sin(rollA));
    float roll = sin(u_time * (0.9 + 0.5 * bseed) + bseed * 20.0) * (0.035 + 0.05 * u_storm);
    g += rollDir * roll;
    // Quem veleja aderna para sotavento, mais com rajada.
    if (route > 0) g -= wind * u_routes[route - 1].w * (0.75 + 0.25 * min(gust, 1.6));
    vec2 off = p.xz - c;
    float yl = p.y;
    p.y += (h0 + (hx + hz + hx2 + hz2) * 0.25) * 0.5 + dot(off, g);
    // Gira de verdade (ângulo pequeno): mastro e casaria inclinam junto.
    p.xz -= g * yl;
    n = normalize(vec3(n.x - g.x * n.y, n.y + dot(n.xz, g), n.z - g.y * n.y));
  }

  v_world = p;
  v_normal = n;
  v_color = a_color;
  v_extra = a_extra;
  v_mat = mat;
  gl_Position = u_viewProj * vec4(p, 1.0);
}
`;

export const PROPS_FS = `${HEADER}
${ENV_UNIFORMS}
${NOISE}
${SHADOW}
${MATERIAL_TEXTURES}
${CLOUDS}
${LEAF_MASK}
in vec3 v_world;
in vec3 v_normal;
in vec3 v_color;
in vec4 v_extra;
in vec3 v_rest;
flat in int v_mat;
out vec4 o_color;
${SKY}

void main() {
  vec3 N = normalize(v_normal);
  vec3 V = normalize(u_cameraPos - v_world);
  float camDist = length(u_cameraPos - v_world);
  vec3 albedo = v_color;
  vec3 emissive = vec3(0.0);
  float gloss = 16.0;
  float specAmount = 0.06;
  float translucency = 0.0;
  float ao = 1.0;
  vec2 uv = v_extra.yz;
  float seed = v_extra.w;
  bool twoSided = false;
  // Fotos com relevo: sombra do próprio relevo, oclusão e rugosidade (-1: sem foto).
  float pomShadow = 1.0;
  float occl = 1.0;
  float rough = -1.0;
  float pomFade = 1.0 - smoothstep(u_pomDist * 0.5, u_pomDist, camDist);
  vec3 Ngeo = N;
  // Luz que embrulha o lado de trás (folhagem: luz que passa entre as folhas).
  float wrapLight = 0.0;

  if (v_mat == 1) {
    // Parede rebocada, com janelas, portas, venezianas e barrado.
    float wallH = 0.5; // altura do relevo do reboco (0 a 1)
    if (texOn(5)) {
      // cada casa lê o reboco de um trecho diferente da foto (não se repete de casa em casa)
      vec2 wOff = hash22(vec2(fract(seed) * 71.0, 3.3)) * 7.0;
      Relief r = relief(5, uv * 0.5 + wOff, N, v_world, V, 0.006, pomFade);
      wallH = r.ex.r;
      albedo = reliefTint(5, r, albedo) * cavity(r.ex.r);
      N = reliefNormal(5, r, 1.3);
      pomShadow = r.shadow;
      occl = r.ex.g;
      rough = r.ex.b;
    } else {
      albedo *= 0.9 + 0.16 * fbm3(v_world.xz * 1.3 + v_world.y * 0.9);
    }
    float fl = floor(uv.y / 3.1);
    float fv = uv.y - fl * 3.1;
    float cellU = floor(uv.x / 2.7);
    float fu = (fract(uv.x / 2.7) - 0.5) * 2.7;
    float wseed = fract(seed);
    // Desgaste do reboco (cada casa com o seu grau, de nova a bem gasta):
    float age = hash12(vec2(wseed * 13.1, 9.7));
    vec2 wq = vec2(uv.x, uv.y);
    // umidade que sobe do chão, com borda irregular e esverdeada embaixo
    float dampTop = 0.5 + 0.9 * age + 0.45 * (fbm3(wq * vec2(0.9, 0.5) + wseed * 31.0) - 0.5);
    float damp = 1.0 - smoothstep(dampTop - 0.45, dampTop + (wallH - 0.5) * 0.3, uv.y);
    albedo = mix(albedo, albedo * mix(vec3(0.7, 0.68, 0.6), vec3(0.55, 0.64, 0.48), 1.0 - smoothstep(0.0, 0.6, uv.y)), damp * (0.4 + 0.45 * age));
    // pintura descascada mostrando o reboco cru por baixo (mais perto do chão e dos cantos)
    float peelN = fbm3(wq * 2.6 + wseed * 57.0) + (wallH - 0.5) * 0.25 + damp * 0.1 - uv.y * 0.015;
    float peelT = 0.84 - age * 0.07;
    float peel = smoothstep(peelT, peelT + 0.02, peelN) * step(0.3, age);
    float peelRim = smoothstep(peelT - 0.025, peelT, peelN) * (1.0 - peel) * step(0.3, age);
    albedo *= 1.0 - 0.35 * peelRim;
    albedo = mix(albedo, vec3(0.7, 0.67, 0.6) * (0.85 + 0.3 * wallH), peel);
    // sujeira de vento e maresia: manchas grandes e suaves
    albedo *= 1.0 - 0.12 * age * smoothstep(0.45, 0.8, fbm3(wq * 0.35 + wseed * 7.0));
    // w >= 2: parede cega (lateral de casa geminada, platibanda, base da caixa d'água)
    float openings = 1.0 - step(1.5, seed);
    float cellSeed = hash12(vec2(cellU, fl) + wseed * 91.0);
    bool door = fl < 0.5 && cellSeed < 0.32;
    float halfW = door ? 0.6 : 0.5;
    float y0 = door ? 0.0 : 0.95;
    float y1 = door ? 2.35 : 2.3;
    float inWin = step(abs(fu), halfW) * step(y0, fv) * step(fv, y1) * step(0.0, uv.y) * openings;
    // moldura branca em volta
    float frame = step(abs(fu), halfW + 0.12) * step(y0 - 0.12, fv) * step(fv, y1 + 0.12) * step(0.0, uv.y) * (1.0 - inWin) * openings;
    albedo = mix(albedo, vec3(0.93, 0.92, 0.88), frame);
    // venezianas coloridas ao lado das janelas em algumas casas
    float shutterColor = hash12(vec2(wseed * 17.0, 3.0));
    vec3 shutter = mix(vec3(0.12, 0.35, 0.25), vec3(0.15, 0.3, 0.5), step(0.5, shutterColor));
    float shutterMask = step(halfW + 0.12, abs(fu)) * step(abs(fu), halfW + 0.7) * step(y0, fv) * step(fv, y1)
                      * step(0.4, wseed) * (door ? 0.0 : 1.0) * step(0.0, uv.y) * openings;
    float slats = 0.8 + 0.2 * step(0.5, fract(fv * 9.0));
    albedo = mix(albedo, shutter * slats, shutterMask);
    // escorridos de chuva debaixo do peitoril das janelas
    float below = y0 - fv;
    float streak = step(0.0, below) * (1.0 - smoothstep(0.2, 1.4 + age, below)) * step(abs(fu), halfW + 0.1)
                 * smoothstep(0.35, 0.75, vnoise(vec2(fu * 11.0 + cellU * 7.0, below * 0.6)))
                 * openings * (door ? 0.0 : 1.0) * step(0.0, uv.y);
    albedo *= 1.0 - streak * (0.12 + 0.18 * age);
    // barrado mais escuro embaixo (só em parte das casas; a borda segue a umidade)
    float plinth = (1.0 - smoothstep(0.55, 0.6, uv.y)) * step(0.35, wseed);
    albedo = mix(albedo, albedo * vec3(0.55, 0.53, 0.5), plinth);
    if (inWin > 0.5) {
      if (door) {
        albedo = vec3(0.32, 0.2, 0.12) * (0.85 + 0.15 * step(0.5, fract(fu * 3.0)));
        specAmount = 0.02;
      } else {
        // vidro escuro com reflexo do céu; aceso à noite em parte das casas
        albedo = vec3(0.04, 0.05, 0.06);
        vec3 R = reflect(-V, N);
        emissive += skyColor(R, 0.0) * 0.25 * (1.0 - u_night * 0.6);
        float lit = step(hash12(vec2(cellU * 3.1, fl * 7.7) + fract(seed) * 53.0), 0.6);
        float flicker = 0.92 + 0.08 * sin(u_time * 2.0 + cellSeed * 40.0);
        emissive += vec3(1.0, 0.62, 0.3) * 2.2 * lit * u_night * flicker;
        specAmount = 0.5;
        gloss = 200.0;
      }
      ao = 0.7;
    }
  } else if (v_mat == 2) {
    // Telha de barro: foto, se houver, ou fileiras desenhadas por código.
    if (texOn(6)) {
      // ~12 telhas de 18 cm por repetição
      vec2 rOff = hash22(vec2(fract(seed) * 53.0, 8.1)) * 5.0;
      Relief r = relief(6, uv / 2.2 + rOff, N, v_world, V, 0.022, pomFade);
      albedo = reliefTint(6, r, albedo) * cavity(r.ex.r);
      albedo = mix(albedo, vec3(0.2, 0.22, 0.14), smoothstep(0.6, 0.85, fbm3(v_world.xz * 0.6)) * 0.25);
      N = reliefNormal(6, r, 1.4);
      pomShadow = r.shadow;
      occl = r.ex.g;
      rough = r.ex.b;
    } else {
    vec2 q = uv * vec2(1.0 / 0.24, 1.0 / 0.36);
    float row = floor(q.y);
    q.x += mod(row, 2.0) * 0.5;
    float tileSeed = hash12(floor(q));
    float across = fract(q.x);
    float along = fract(q.y);
    float bulge = sin(across * 3.14159);
    albedo *= (0.78 + 0.3 * tileSeed) * (0.75 + 0.25 * bulge) * (0.7 + 0.3 * smoothstep(0.0, 0.25, along));
    // limo e sujeira
    albedo = mix(albedo, vec3(0.2, 0.22, 0.14), smoothstep(0.55, 0.8, fbm3(v_world.xz * 0.6)) * 0.35);
    N = normalize(N + (across - 0.5) * 0.4 * normalize(cross(N, vec3(0.0, 1.0, 0.0)) + 1e-4));
    specAmount = 0.05;
    }
    // Liquens amarelo-acinzentados e escorridos escuros perto do beiral (v = 0
    // no beiral), onde a água da chuva pinga e a telha demora a secar.
    float eave = 1.0 - smoothstep(0.0, 1.6, uv.y);
    float lichen = smoothstep(0.58, 0.78, fbm3(v_world.xz * 1.4 + 3.0) + 0.15 * eave);
    albedo = mix(albedo, vec3(0.5, 0.5, 0.38) * (0.8 + 0.4 * vnoise(v_world.xz * 9.0)), lichen * (0.3 + 0.45 * eave));
    float rstreak = smoothstep(0.55, 0.85, vnoise(vec2(uv.x * 2.2, uv.y * 0.2)));
    albedo *= 1.0 - 0.3 * rstreak * (1.0 - smoothstep(0.0, 3.5, uv.y));
  } else if (v_mat == 3) {
    // Torre do farol: faixas vermelhas e brancas.
    float band = step(0.5, fract((uv.y - 1.2) / 5.7));
    albedo = mix(vec3(0.92, 0.91, 0.87), vec3(0.62, 0.08, 0.06), band);
    albedo *= 0.88 + 0.12 * fbm3(vec2(uv.x * 2.0, uv.y * 0.8));
    specAmount = 0.12;
  } else if (v_mat == 4) {
    // Vidro da lanterna e lâmpadas do cais: acendem à noite.
    float isLighthouse = step(20.0, v_world.y - u_lampPos.y + 30.0) * step(distance(v_world.xz, u_lampPos.xz), 6.0);
    emissive = mix(vec3(1.0, 0.82, 0.55) * 4.0, vec3(1.0, 0.86, 0.6) * 9.0, isLighthouse) * max(u_night, isLighthouse * u_beamPower);
    specAmount = 0.6;
    gloss = 120.0;
  } else if (v_mat == 5) {
    specAmount = 0.35;
    gloss = 60.0;
  } else if (v_mat == 6) {
    if (seed > 0.5 && texOn(2)) {
      // Pedra solta (w = 1): a mesma rocha das encostas, em blocos de ~70 cm.
      Relief r = relief(2, planarUV(v_world, N) / 2.2, N, v_world, V, 0.02, pomFade);
      albedo = reliefTint(2, r, albedo) * cavity(r.ex.r);
      N = reliefNormal(2, r, 1.3);
      pomShadow = r.shadow;
      occl = r.ex.g;
      rough = r.ex.b;
    } else if (texOn(10)) {
      // Base do farol e chaminés: muro de blocos de ~30 cm (6 por fiada).
      Relief r = relief(10, planarUV(v_world, N) / 1.8, N, v_world, V, 0.016, pomFade);
      albedo = reliefTint(10, r, albedo) * cavity(r.ex.r);
      N = reliefNormal(10, r, 1.4);
      pomShadow = r.shadow;
      occl = r.ex.g;
      rough = r.ex.b;
    } else if (texOn(2)) {
      vec2 suv = planarUV(v_world, N) / 2.0;
      albedo = texTint(2, suv, albedo);
      N = perturbNormal(N, v_world, suv, texNormal(2, suv), 1.0);
    } else {
      albedo *= 0.75 + 0.5 * vnoise(v_world.xz * 2.0 + v_world.yy * 1.5);
    }
  } else if (v_mat == 7) {
    // Madeira: tábuas com frestas.
    if (texOn(7)) {
      Relief r = relief(7, uv / 1.5, N, v_world, V, 0.008, pomFade);
      albedo = reliefTint(7, r, albedo) * cavity(r.ex.r);
      N = reliefNormal(7, r, 1.3);
      pomShadow = r.shadow;
      occl = r.ex.g;
      rough = r.ex.b;
    } else {
    float plank = fract(uv.y / 0.28);
    albedo *= (0.8 + 0.3 * hash12(vec2(floor(uv.y / 0.28), 1.0))) * (1.0 - 0.6 * (1.0 - smoothstep(0.0, 0.06, plank)));
    albedo *= 0.9 + 0.2 * vnoise(vec2(uv.x * 0.8, uv.y * 12.0));
    }
    // Madeira na beira do mar: limo verde-escuro e cracas onde a maré cobre,
    // faixa molhada logo acima e tábuas de cima desbotadas pelo sol e pelo sal.
    float wl = v_world.y + 0.15; // altura acima do nível médio do mar
    float slime = 1.0 - smoothstep(0.1, 0.55 + 0.25 * vnoise(v_world.xz * 3.0 + v_world.y), wl);
    float wetBand = 1.0 - smoothstep(0.4, 1.3, wl);
    albedo = mix(albedo, albedo * 0.62, wetBand * (1.0 - slime));
    albedo = mix(albedo, vec3(0.06, 0.09, 0.05) * (0.7 + 0.6 * vnoise(v_world.xz * 14.0 + v_world.y * 9.0)), slime * 0.85);
    float bleach = smoothstep(0.7, 0.95, N.y) * (0.35 + 0.4 * vnoise(v_world.xz * 0.7));
    albedo = mix(albedo, vec3(dot(albedo, vec3(0.333))) * 1.25, bleach * 0.5);
    if (slime > 0.3) { specAmount = 0.3; gloss = 60.0; rough = min(rough < 0.0 ? 0.35 : rough, 0.35); }
  } else if (v_mat == 8) {
    // Folha de coqueiro: dois lados, deixa a luz passar, pontas amareladas.
    twoSided = true;
    translucency = 0.55;
    albedo = mix(albedo, albedo * vec3(1.5, 1.3, 0.6), smoothstep(0.6, 1.0, uv.y) * 0.5);
    albedo *= 0.85 + 0.3 * step(0.5, fract(uv.y * 26.0 + abs(uv.x) * 0.3));
    specAmount = 0.12;
    gloss = 30.0;
  } else if (v_mat == 9) {
    if (texOn(8)) {
      // casca com sulcos de ~10 cm (u dá a volta do tronco em metros)
      Relief r = relief(8, vec2(uv.x / 0.6, uv.y / 0.75), N, v_world, V, 0.025, pomFade);
      albedo = reliefTint(8, r, albedo) * cavity(r.ex.r);
      N = reliefNormal(8, r, 1.5);
      pomShadow = r.shadow;
      occl = r.ex.g;
      rough = r.ex.b;
    } else {
      albedo *= 0.75 + 0.35 * step(0.35, fract(uv.y * 2.4));
    }
  } else if (v_mat == 10) {
    specAmount = 0.15;
    gloss = 40.0;
    // Casco: tábuas pintadas (foto de madeira tingida com a cor da tinta).
    if (texOn(7)) {
      vec2 huv = planarUV(v_rest, N) / 1.2;
      albedo = texTint(7, huv, albedo) * 0.6 + albedo * 0.4;
      N = perturbNormal(N, v_world, huv, texNormal(7, huv), 0.8);
    }
    // Altura no barco (posição antes do balanço): o casco flutua em y = 0.
    float hy = v_rest.y;
    float bseed = hash12(floor(v_extra.yz * 0.37));
    float side = 1.0 - abs(N.y);
    // Costuras das tábuas do costado, levemente onduladas.
    float plank = hy / 0.165 + 0.08 * sin(dot(v_rest.xz, vec2(0.7, 0.5)) * 1.3);
    float dSeam = abs(fract(plank + 0.5) - 0.5) * 0.165;
    float seam = (1.0 - smoothstep(0.003, 0.009, dSeam)) * side;
    albedo *= 1.0 - 0.3 * seam;
    // Tinta gasta: lascas que mostram a madeira, mais na borda e na proa.
    float wearZone = smoothstep(0.15, 0.75, hy) * 0.6 + 0.4;
    // fbm3 só aceita vec2: a altura entra somada ao plano do casco.
    float chips = fbm3(v_rest.xz * 7.0 + v_rest.y * 10.0 + bseed * 31.0);
    float chipMask = smoothstep(0.7, 0.73, chips + 0.14 * wearZone - 0.1 - 0.06 * (bseed - 0.5)) * side;
    vec3 bareWood = vec3(0.42, 0.32, 0.22) * (0.8 + 0.3 * vnoise(v_rest.xz * 9.0 + hy * 30.0));
    albedo = mix(albedo, bareWood, chipMask * 0.85);
    // Escorridos de ferrugem e de sujeira descendo da borda.
    float streak = vnoise(vec2(dot(v_rest.xz, vec2(1.7, 2.3)) * 3.0 + bseed * 9.0, 0.5));
    float streakMask = smoothstep(0.62, 0.85, streak) * smoothstep(0.05, 0.5, hy) * side;
    albedo = mix(albedo, albedo * vec3(0.72, 0.55, 0.42), streakMask * 0.45);
    // Linha d'água: limo verde e cracas embaixo, faixa molhada logo acima.
    float foul = 1.0 - smoothstep(-0.02, 0.1 + 0.05 * vnoise(v_rest.xz * 4.0), hy);
    vec3 algae = mix(vec3(0.16, 0.22, 0.1), vec3(0.3, 0.32, 0.18), vnoise(v_rest.xz * 11.0 + hy * 7.0));
    float barnacle = step(0.78, vnoise(v_rest.xz * 38.0 + hy * 41.0)) * foul;
    albedo = mix(albedo, algae, foul * 0.85 * side);
    albedo = mix(albedo, vec3(0.75, 0.72, 0.66), barnacle * 0.7);
    float wetBand = (1.0 - smoothstep(0.0, 0.35, hy)) * side;
    albedo *= 1.0 - 0.25 * wetBand;
    // sal seco por cima da faixa molhada
    albedo = mix(albedo, vec3(0.8, 0.79, 0.74), smoothstep(0.3, 0.45, hy) * (1.0 - smoothstep(0.45, 0.7, hy)) * 0.18 * side);
    // Tinta de barco é brilhante; madeira à vista, limo e lascas são foscos.
    rough = mix(0.32, 0.8, max(chipMask, foul));
    rough = mix(rough, 0.18, wetBand * (1.0 - foul));
    specAmount = mix(0.25, 0.05, max(chipMask, foul));
  } else if (v_mat == 11) {
    // Copa: tufos de folhas e luz atravessando nas bordas.
    translucency = 0.35;
    float clumps = fbm3(v_world.xz * 0.9 + v_world.y * 0.7);
    albedo *= 0.7 + 0.55 * clumps;
    ao = 0.65 + 0.35 * clamp(uv.y * 0.5 + 0.5, 0.0, 1.0);
    N = normalize(N + (vec3(vnoise(v_world.xz * 1.7), vnoise(v_world.zy * 1.7), vnoise(v_world.xy * 1.7)) - 0.5) * 0.8);
  } else if (v_mat == 13) {
    // Cartão de folhas: só as folhas ficam, o resto é recortado. A normal
    // vem da copa inteira (iluminação macia de "bola de folhas").
    if (leafMask(uv, seed) < 0.5) discard;
    // Copa: a luz passa entre as folhas e se espalha, então o lado da
    // sombra recebe bem mais luz do céu e do sol filtrado que uma parede.
    translucency = 0.5;
    wrapLight = 0.9;
    ao = 1.5;
    emissive = albedo * u_sunColor * 0.1 * cloudShadow(v_world);
    albedo *= 0.85 + 0.3 * hash12(vec2(seed, 7.7));
    albedo = mix(albedo, albedo * vec3(1.3, 1.25, 0.8), hash12(vec2(seed, 2.3)) * 0.35);
    specAmount = 0.1;
    gloss = 24.0;
  } else if (v_mat == 12 || v_mat == 14) {
    // Vela de pano e roupa no varal: dois lados e deixam passar um pouco de luz.
    twoSided = true;
    translucency = 0.45;
    if (texOn(9)) albedo = texTint(9, planarUV(v_rest, N) / 0.7, albedo);
    else albedo *= 0.9 + 0.1 * vnoise(v_rest.xy * 3.0 + v_rest.zz);
    specAmount = 0.03;
    if (v_mat == 12) {
      // Vela de jangada: panos costurados, ripas atravessadas, remendos e
      // a barra de baixo encardida de sal e de mão.
      float vy = v_rest.y;
      float panel = abs(fract(vy / 0.42 + 0.5) - 0.5) * 0.42;
      albedo *= 1.0 - 0.18 * (1.0 - smoothstep(0.004, 0.012, panel));
      float batten = abs(fract(vy / 1.26 + 0.25) - 0.5) * 1.26;
      albedo = mix(albedo, vec3(0.35, 0.27, 0.19), (1.0 - smoothstep(0.02, 0.035, batten)) * 0.85);
      vec2 pc = floor(v_rest.xz * 1.3 + vec2(vy * 1.7, vy * 0.9));
      float patchMask = step(0.93, hash12(pc + 7.0));
      albedo *= mix(1.0, 0.82 + 0.25 * hash12(pc + 3.0), patchMask);
      float grime = 1.0 - smoothstep(0.6, 1.8, vy);
      albedo *= 1.0 - 0.22 * grime * (0.6 + 0.4 * vnoise(v_rest.xz * 5.0 + vy * 3.0));
    }
  }

  if (twoSided && dot(Ngeo, V) < 0.0) Ngeo = -Ngeo;
  if (twoSided && dot(N, V) < 0.0) N = -N;

  // Chuva: tudo molhado fica mais escuro e brilha mais.
  float wet = u_rain * (v_mat == 8 || v_mat == 11 || v_mat == 12 || v_mat == 14 ? 0.4 : 0.8);
  albedo *= 1.0 - wet * 0.3;
  specAmount = mix(specAmount, max(specAmount, 0.35), wet);
  gloss = mix(gloss, max(gloss, 60.0), wet);

  float shadow = sunShadow(v_world, Ngeo) * cloudShadow(v_world) * pomShadow;
  float ndl = max((dot(N, u_sunDir) + wrapLight) / (1.0 + wrapLight), 0.0);
  vec3 col = albedo * (u_sunColor * ndl * shadow * mix(1.0, occl, 0.35) + u_ambient * (0.6 + 0.4 * N.y) * ao * occl);
  if (rough >= 0.0) {
    // Foto com mapa de rugosidade: brilho físico (GGX).
    col += u_sunColor * ggxSpec(N, V, u_sunDir, clamp(mix(rough, 0.25, wet), 0.08, 1.0), 0.04) * shadow * occl;
  } else {
    vec3 H = normalize(V + u_sunDir);
    float spec = pow(max(dot(N, H), 0.0), gloss) * specAmount * (gloss + 8.0) / 32.0;
    col += u_sunColor * spec * shadow * ndl;
  }
  // Reflexo do céu (especular do ambiente): o céu na direção refletida, mais
  // borrado e mais fraco quanto mais áspera a superfície, pesado pela BRDF de
  // ambiente e apagado nas frestas e na sombra. Deixa a madeira molhada, as
  // telhas na chuva e as bordas das paredes com o brilho do céu.
  {
    float rr = rough >= 0.0 ? clamp(mix(rough, 0.25, wet), 0.08, 1.0)
      : clamp(mix(0.9, sqrt(2.0 / (gloss + 2.0)), smoothstep(0.02, 0.4, specAmount)), 0.08, 1.0);
    vec3 R = reflect(-V, N);
    R.y = abs(R.y) * 0.85 + 0.15;
    vec3 env = mix(skyEnv(normalize(R)), u_ambient * 1.6, smoothstep(0.2, 0.85, rr));
    float specOcc = occl * min(ao, 1.0) * mix(0.35, 1.0, shadow);
    float foliage = (v_mat == 11 || v_mat == 13) ? 0.3 : 1.0;
    col += env * envBRDFApprox(0.04, rr, max(dot(N, V), 1e-3)) * specOcc * foliage;
    col += streetLights(v_world, N, V, rr, albedo) * occl;
  }
  // Luz atravessando folhas contra o sol.
  float back = pow(max(dot(-V, u_sunDir), 0.0), 3.0) * 0.7 + max(dot(-N, u_sunDir), 0.0) * 0.3;
  col += albedo * u_sunColor * back * translucency * shadow;
  col += albedo * lighthouseLight(v_world, N);
  col += emissive;

  col = applyFog(col, v_world);
  o_color = vec4(col, camDist);
}
`;

// ---------------------------------------------------------------- facho e brilho

export const BEAM_VS = `${HEADER}
in vec3 a_position;
in vec3 a_normal;
in float a_extra;
uniform mat4 u_viewProj;
uniform vec3 u_origin;
uniform float u_angle;
out vec3 v_world;
out vec3 v_normal;
out float v_t;
void main() {
  float c = cos(u_angle), s = sin(u_angle);
  mat3 rot = mat3(c, 0.0, -s, 0.0, 1.0, 0.0, s, 0.0, c);
  vec3 p = rot * a_position;
  p.y -= length(a_position.x) * 0.012; // leve inclinação para baixo
  v_world = p + u_origin;
  v_normal = rot * a_normal;
  v_t = a_extra;
  gl_Position = u_viewProj * vec4(v_world, 1.0);
}
`;

export const BEAM_FS = `${HEADER}
uniform vec3 u_cameraPos;
uniform float u_beamPower;
uniform float u_storm;
uniform float u_rain;
in vec3 v_world;
in vec3 v_normal;
in float v_t;
out vec4 o_color;
void main() {
  vec3 V = normalize(u_cameraPos - v_world);
  float edge = pow(abs(dot(normalize(v_normal), V)), 1.5);
  float along = pow(1.0 - v_t, 2.2);
  // O facho aparece mais com umidade e chuva no ar.
  float haze = 0.3 + 0.5 * u_storm + 0.4 * u_rain;
  float a = edge * along * u_beamPower * haze * 0.18;
  o_color = vec4(vec3(1.0, 0.88, 0.62) * a, 0.0);
}
`;

export const GLOW_VS = `${HEADER}
in vec2 a_position;
uniform mat4 u_view;
uniform mat4 u_proj;
uniform vec3 u_origin;
uniform float u_size;
out vec2 v_uv;
void main() {
  v_uv = a_position;
  vec4 viewPos = u_view * vec4(u_origin, 1.0);
  viewPos.xy += a_position * u_size;
  viewPos.z += 4.0; // um pouco à frente do vidro para não ser cortado
  gl_Position = u_proj * viewPos;
}
`;

export const GLOW_FS = `${HEADER}
uniform float u_power;
in vec2 v_uv;
out vec4 o_color;
void main() {
  float r = length(v_uv);
  float g = exp(-r * r * 9.0) + 0.25 * exp(-r * 3.0);
  g *= 1.0 - smoothstep(0.8, 1.0, r);
  o_color = vec4(vec3(1.0, 0.85, 0.6) * g * u_power, 0.0);
}
`;

// ---------------------------------------------------------------- chuva
// Cada gota é um traço fino no mundo 3D (não um desenho colado na tela):
// cai rápido, inclina com o vento, some atrás das coisas e acende quando o
// facho do farol ou um relâmpago passa por ela.

export const RAIN_VS = `${HEADER}
${ENV_UNIFORMS}
in vec2 a_position;  // x: lado (-1, 1); y: 0 na cauda, 1 na cabeça
in vec4 a_instance;  // posição aleatória (xyz) e variação (w)
uniform mat4 u_viewProj;
uniform vec2 u_resolution;
uniform float u_projScale;
out float v_alpha;
out float v_along;
out vec3 v_world;

const vec3 BOX = vec3(64.0, 44.0, 64.0);

void main() {
  float speed = 8.5 + a_instance.w * 3.5;
  vec3 vel = vec3(u_windDir.x, 0.0, u_windDir.y) * (2.0 + u_windSpeed * 0.45) + vec3(0.0, -speed, 0.0);
  vec3 p = a_instance.xyz * BOX + vel * u_time;
  // Caixa de gotas que acompanha a câmera, sem as gotas "andarem" junto com ela.
  p = mod(p - u_cameraPos + BOX * 0.5, BOX) - BOX * 0.5 + u_cameraPos;

  // Traço do tamanho do movimento em ~1/30 s (desfoque de movimento).
  vec3 tail = p - vel * 0.04;
  vec4 ch = u_viewProj * vec4(p, 1.0);
  vec4 ct = u_viewProj * vec4(tail, 1.0);
  if (ch.w < 0.3 || ct.w < 0.3) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    v_alpha = 0.0;
    v_along = 0.0;
    v_world = p;
    return;
  }
  vec4 c = mix(ct, ch, a_position.y);
  float aspect = u_resolution.x / u_resolution.y;
  vec2 d = ch.xy / ch.w - ct.xy / ct.w;
  d.x *= aspect;
  vec2 dir = normalize(d + vec2(0.0, 1e-5));
  vec2 perp = vec2(-dir.y, dir.x);
  perp.x /= aspect;
  float pixel = 2.0 / u_resolution.y;
  float worldWidth = 0.012 * u_projScale / c.w;
  float width = max(worldWidth, pixel * 0.7);
  c.xy += perp * a_position.x * width * c.w;
  gl_Position = c;

  float dist = length(p - u_cameraPos);
  float coverage = clamp(worldWidth / (pixel * 0.7), 0.15, 1.0);
  v_alpha = coverage * (1.0 - smoothstep(18.0, 31.0, dist)) * smoothstep(0.8, 2.5, dist);
  v_along = a_position.y;
  v_world = p;
}
`;

export const RAIN_FS = `${HEADER}
${ENV_UNIFORMS}
in float v_alpha;
in float v_along;
in vec3 v_world;
out vec4 o_color;
${NOISE}
${SKY}
void main() {
  float a = v_alpha * smoothstep(0.0, 0.6, v_along) * 0.42;
  vec3 light = u_ambient * 1.6 + u_sunColor * 0.12 + vec3(0.85, 0.9, 1.0) * u_lightning * 2.5;
  light += lighthouseLight(v_world, normalize(u_lampPos - v_world)) * 1.4;
  o_color = vec4(light * 1.2, a);
}
`;

// ---------------------------------------------------------------- grama

// Tufos de grama em volta da câmera. Não há dados por tufo: o número da
// instância (gl_InstanceID) vira uma célula de uma grade presa ao mundo, e a
// textura de uso do solo (canal b) diz quanta grama cresce ali.

// Folhas de grama de verdade perto da câmera, em dois anéis: um denso e
// fininho logo em volta (u_inner = 0) e outro mais espaçado até mais longe,
// que começa onde o primeiro acaba. Cada instância é um tufo; as folhas se
// espalham pela célula toda para o gramado ficar uniforme, sem moitas.
export const GRASS_VS = `${HEADER}
${ENV_UNIFORMS}
${NOISE}
${SHORE}
${GRASS_FIELD}
// a_position: x lado da folha (-1 a 1), y altura relativa (0 a 1), z qual folha do tufo
in vec3 a_position;
uniform mat4 u_viewProj;
uniform sampler2D u_groundMask;
uniform int u_gridN;
uniform float u_spacing;
uniform float u_radius;     // até onde vai este anel
uniform float u_inner;      // onde ele começa
uniform float u_bladeWidth; // meia largura da folha na base (m)
uniform float u_thinTo;     // fração de folhas que sobra na borda (anel de perto)
uniform float u_widthTo;    // quanto a folha alarga até a borda (anel de perto)
out vec3 v_world;
out vec3 v_normal;
out vec3 v_color;
out float v_t;
out float v_gust;

void main() {
  int n = u_gridN;
  int iz = gl_InstanceID / n;
  int ix = gl_InstanceID - iz * n;
  vec2 cell = floor(u_cameraPos.xz / u_spacing) + vec2(float(ix - n / 2), float(iz - n / 2));
  vec2 base = (cell + 0.5) * u_spacing;
  float camD = distance(base, u_cameraPos.xz);
  vec4 ter = terrainSample(base);
  float density = texture(u_groundMask, base / u_terrainExtent + 0.5).b * (1.0 - grassBare(base));
  // O anel de perto fica ralo até a densidade do de longe; nas bordas as
  // folhas afundam no chão, que tem a mesma cor.
  float edge = smoothstep(u_radius * 0.35, u_radius * 0.95, camD);
  float thin = mix(1.0, u_thinTo, edge);
  float grow = (1.0 - smoothstep(u_radius * (u_thinTo < 1.0 ? 0.9 : 0.7), u_radius, camD))
             * (u_inner > 0.0 ? smoothstep(u_inner * 0.8, u_inner, camD) : 1.0);
  v_world = vec3(0.0);
  v_normal = vec3(0.0, 1.0, 0.0);
  v_color = vec3(0.0);
  v_t = 0.0;
  v_gust = 0.0;
  float k = a_position.z;
  vec2 bseed = cell + k * 7.31;
  if (hash12(bseed + 5.1) > density * 1.1 || hash12(bseed + 12.3) > thin || grow <= 0.0 || ter.r < 0.4) {
    // folha sem grama: todos os vértices fora da tela
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  vec2 root = (cell + hash22(bseed + 0.7)) * u_spacing;
  ter = terrainSample(root);
  float ang = hash12(bseed + 4.4) * 6.2831853;
  vec2 side = vec2(cos(ang), sin(ang));      // largura da folha
  vec2 face = vec2(-side.y, side.x);         // para onde a folha olha e se curva
  if (hash12(bseed + 2.9) < 0.5) face = -face;
  // Manchas de grama mais alta e mais baixa, e cada folha do seu tamanho.
  float tallMacro = 0.6 + 0.8 * grassMacro(root, 0.09);
  float tall = (0.08 + 0.2 * hash12(bseed + 9.1)) * tallMacro;
  // Flores do campo em manchas: algumas folhas viram uma haste com flor na
  // ponta (branca, amarela ou lilás).
  float flowerPatch = smoothstep(0.55, 0.8, grassMacro(root + 50.0, 0.04));
  bool flower = hash12(bseed + 21.7) < 0.05 * flowerPatch;
  float height = tall * (0.55 + 0.45 * density) * smoothstep(0.0, 1.0, grow) * (flower ? 1.25 : 1.0);
  float y = a_position.y;
  // Afina até a ponta. Longe, nunca menos que uns 0,7 pixel (senão pisca).
  float taper = 1.0 - pow(y, 1.6) * 0.95;
  if (flower) taper = mix(0.35, 3.2, smoothstep(0.78, 0.92, y)) * (1.0 - smoothstep(0.93, 1.0, y) * 0.7);
  float width = max(u_bladeWidth * mix(1.0, u_widthTo, edge) * (0.7 + 0.6 * hash12(bseed + 2.1)), camD * 0.0006) * taper;
  // Folha curva (arco que cresce com a altura) e vento: rajadas que passam
  // pelo campo e um tremor de cada folha.
  float curl = (0.15 + 0.6 * hash12(bseed + 1.7)) * height;
  float gustWave = windGust(root, u_time, u_windDir, u_windSpeed) * 1.3;
  float flutter = sin(u_time * (3.0 + hash12(bseed) * 3.0) + hash12(bseed) * 20.0) * 0.2;
  float wind = (0.12 + u_windSpeed * 0.02 + u_storm * 0.3) * (0.3 + gustWave + flutter);
  vec2 bend = face * curl + u_windDir * wind * height;
  float bendAmt = length(bend);
  vec2 bendDir = bend / max(bendAmt, 1e-5);
  // Ponto ao longo de um arco: anda para o lado e desce conforme dobra.
  float theta = bendAmt / max(height, 0.01) * y * 1.2;
  vec2 dispXZ = bendDir * height * (1.0 - cos(theta)) / max(theta, 1e-3) * y;
  float lift = height * y * (theta > 1e-3 ? sin(theta) / theta : 1.0);
  vec2 xz = root + side * a_position.x * width + dispXZ;
  vec3 p = vec3(xz.x, ter.r + lift, xz.y);
  v_world = p;
  // Normal arredondada (a folha é côncava) e inclinada com a curva.
  vec3 up = normalize(vec3(bendDir.x * sin(theta), cos(theta), bendDir.y * sin(theta)));
  vec3 fn = vec3(bendDir.x, 0.0, bendDir.y);
  fn = normalize(fn - up * dot(fn, up) + 1e-4);
  v_normal = normalize(fn + vec3(side.x, 0.0, side.y) * a_position.x * 0.5 + up * 0.2);
  // Cor: a do gramado neste ponto, escura na raiz e clara na ponta, com
  // cada folha um pouco diferente e algumas secas.
  vec3 field = grassFieldColor(root);
  float tone = hash12(bseed + 8.8);
  vec3 tip = field * mix(vec3(1.15, 1.2, 1.1), vec3(1.45, 1.4, 1.1), tone);
  tip = mix(tip, vec3(0.2, 0.17, 0.08), step(0.94, hash12(bseed + 6.6)) * 0.8);
  vec3 rootCol = field * vec3(0.45, 0.5, 0.45);
  v_color = mix(rootCol, tip, smoothstep(0.0, 0.7, y)) * (0.9 + 0.2 * hash12(bseed + 3.8));
  if (flower) {
    float fk = hash12(bseed + 31.3);
    vec3 petal = fk < 0.45 ? vec3(0.75, 0.74, 0.68) : fk < 0.8 ? vec3(0.7, 0.5, 0.04) : vec3(0.42, 0.25, 0.6);
    v_color = mix(v_color, petal, smoothstep(0.8, 0.88, y));
  }
  v_t = y;
  v_gust = gustWave / 1.3;
  gl_Position = u_viewProj * vec4(p, 1.0);
}
`;
export const GRASS_FS = `${HEADER}
${ENV_UNIFORMS}
${NOISE}
${SHADOW}
${CLOUDS}
in vec3 v_world;
in vec3 v_normal;
in vec3 v_color;
in float v_t;
in float v_gust;
out vec4 o_color;
${SKY}

void main() {
  vec3 V = normalize(u_cameraPos - v_world);
  vec3 N = normalize(v_normal);
  if (dot(N, V) < 0.0) N = -N;
  // A luz de um gramado vem quase toda "de cima": a normal da folha puxa
  // para o alto, e a luz embrulha um pouco o lado de trás (folha fina).
  vec3 Nl = normalize(mix(N, vec3(0.0, 1.0, 0.0), 0.55));
  float shadow = sunShadow(v_world, vec3(0.0, 1.0, 0.0)) * cloudShadow(v_world);
  float wrap = clamp((dot(Nl, u_sunDir) + 0.35) / 1.35, 0.0, 1.0);
  // Perto do chão as folhas ficam na sombra das outras.
  float ao = mix(0.3, 1.0, pow(v_t, 0.6));
  // Contra o sol a luz atravessa a folha (verde-amarelada e clara).
  float trans = (max(dot(-N, u_sunDir), 0.0) * 0.45 + pow(max(dot(-V, u_sunDir), 0.0), 3.0) * 0.5) * v_t;
  // Na rajada as folhas deitam e mostram o lado mais claro e brilhante.
  vec3 albedo = v_color * (1.0 - u_rain * 0.25) * (1.0 + v_gust * v_t * 0.22);
  vec3 col = albedo * (u_sunColor * (wrap * ao + trans * vec3(0.9, 1.0, 0.7)) * shadow
                       + u_ambient * ao * (0.6 + 0.4 * Nl.y));
  vec3 H = normalize(V + u_sunDir);
  col += u_sunColor * pow(max(dot(N, H), 0.0), 40.0) * (0.05 + u_rain * 0.3) * shadow * v_t;
  col += albedo * lighthouseLight(v_world, Nl);
  col += streetLights(v_world, Nl, V, 0.7, albedo) * ao;
  col = applyFog(col, v_world);
  o_color = vec4(col, length(u_cameraPos - v_world));
}
`;

// ---------------------------------------------------------------- pessoas

// Moradores e pescadores. Uma malha de pessoa (cada parte do corpo marcada em
// a_extra.x) repetida por instância. a_instance: posição e direção;
// a_instance2: tipo (0 andando, 1 pescando no cais, 2 sentado num barco),
// fase da animação e dois números do tipo (comprimento do passeio ou centro
// do barco). Braços e pernas giram nos ombros e quadris no próprio shader.
export const PEOPLE_VS = `${HEADER}
${ENV_UNIFORMS}
${NOISE}
${SHORE}
${OCEAN_SAMPLERS}
${ROUTES}
in vec3 a_position;
in vec3 a_normal;
in vec4 a_extra;
in vec4 a_instance;
in vec4 a_instance2;
uniform mat4 u_viewProj;
out vec3 v_world;
out vec3 v_normal;
out vec3 v_color;
out vec3 v_local;
flat out int v_part;

const vec3 SKINS[4] = vec3[4](vec3(0.5, 0.31, 0.2), vec3(0.3, 0.17, 0.1), vec3(0.68, 0.47, 0.34), vec3(0.17, 0.09, 0.05));
const vec3 SHIRTS[6] = vec3[6](vec3(0.8, 0.8, 0.78), vec3(0.6, 0.08, 0.06), vec3(0.08, 0.2, 0.5),
                               vec3(0.85, 0.6, 0.08), vec3(0.1, 0.4, 0.2), vec3(0.85, 0.35, 0.08));
const vec3 PANTS[4] = vec3[4](vec3(0.05, 0.07, 0.16), vec3(0.42, 0.36, 0.24), vec3(0.2, 0.2, 0.21), vec3(0.75, 0.73, 0.68));

vec3 rotX(vec3 v, float a) {
  float c = cos(a);
  float s = sin(a);
  return vec3(v.x, v.y * c - v.z * s, v.y * s + v.z * c);
}
vec3 rotY(vec3 v, float a) {
  float c = cos(a);
  float s = sin(a);
  return vec3(v.x * c + v.z * s, v.y, -v.x * s + v.z * c);
}

void main() {
  int part = int(a_extra.x + 0.5);
  float type = a_instance2.x;
  float ph = a_instance2.y;
  int route = int(floor(ph / 10.0 + 1e-3));
  ph -= float(route) * 10.0;
  float seed = fract(ph * 7.13 + a_instance.x * 0.013 + a_instance.z * 0.007);
  vec3 p = a_position;
  vec3 n = a_normal;
  float heading = a_instance.w;
  vec3 base = a_instance.xyz;
  float legA = 0.0;
  float armL = 0.0;
  float armR = 0.0;
  float lower = 0.0;
  float lean = 0.0;

  if (type < 0.5) {
    // Andando pela orla, de um lado para o outro.
    float L = a_instance2.z;
    float speed = 1.0 + 0.4 * seed;
    float cyc = fract(u_time * speed / (2.0 * L) + ph);
    float s = cyc < 0.5 ? cyc * 2.0 * L : (2.0 - cyc * 2.0) * L;
    base.xz += vec2(sin(heading), cos(heading)) * s;
    if (cyc >= 0.5) heading += 3.14159265;
    float w = u_time * speed * 4.4 + ph * 6.2831853;
    legA = sin(w) * 0.45;
    armL = -sin(w) * 0.35;
    armR = sin(w) * 0.35;
    base.y = terrainSample(base.xz).r + abs(cos(w)) * 0.03;
    if (part == 7) p = vec3(0.0); // quem passeia não leva vara
  } else if (type < 1.5 || type > 2.5) {
    // Pescador em pé no cais, segurando a vara (e quem conversa ou trabalha).
    armR = -1.15 + 0.06 * sin(u_time * 0.9 + ph * 6.0);
    armL = -0.85 + 0.05 * sin(u_time * 0.9 + ph * 6.0);
  } else {
    // Sentado no barco: sobe e desce com a água no centro do barco.
    vec2 c = a_instance2.zw;
    if (route > 0) {
      base.xz = routeMove(base.xz, route);
      c = routeMove(c, route);
      heading -= routeAngle(route);
    }
    float h0 = seaHeight(c);
    float hx = seaHeight(c + vec2(1.5, 0.0));
    float hz = seaHeight(c + vec2(0.0, 1.5));
    vec2 g = vec2(hx - h0, hz - h0) / 1.5;
    base.y += h0 + dot(base.xz - c, g);
    legA = -1.45;
    lower = 0.5;
    lean = 0.18;
    armR = -1.05 + 0.06 * sin(u_time * 0.8 + ph * 6.0);
    armL = -0.8 + 0.05 * sin(u_time * 0.8 + ph * 6.0);
  }
  // Nem todo mundo usa chapéu.
  if (part == 6 && type < 0.5 && seed < 0.45) p = vec3(0.0);

  vec3 hip = vec3(0.0, 0.92, 0.0);
  vec3 shoulder = vec3(0.0, 1.42, 0.0);
  if (part == 4 || part == 5) {
    float a = part == 4 ? legA : (type < 0.5 ? -legA : legA);
    p = hip + rotX(p - hip, a);
    n = rotX(n, a);
  } else {
    if (part == 2) {
      p = shoulder + rotX(p - shoulder, armL);
      n = rotX(n, armL);
    } else if (part == 3 || part == 7) {
      p = shoulder + rotX(p - shoulder, armR);
      n = rotX(n, armR);
    }
    p = hip + rotX(p - hip, lean);
    n = rotX(n, lean);
  }
  p.y -= lower;
  p *= 0.92 + 0.16 * fract(seed * 13.7);
  v_local = p;
  v_world = base + rotY(p, heading);
  v_normal = rotY(n, heading);
  v_part = part;

  vec3 col = vec3(0.5);
  if (part == 0 || part == 2 || part == 3) col = SKINS[int(seed * 3.99)];
  else if (part == 1) col = SHIRTS[int(fract(seed * 5.31) * 5.99)];
  else if (part == 4 || part == 5) col = PANTS[int(fract(seed * 3.77) * 3.99)];
  else if (part == 6) col = vec3(0.62, 0.5, 0.28);
  else if (part == 7) col = vec3(0.12, 0.08, 0.05);
  v_color = col;
  gl_Position = u_viewProj * vec4(v_world, 1.0);
}
`;

export const PEOPLE_FS = `${HEADER}
${ENV_UNIFORMS}
${NOISE}
${SHADOW}
${MATERIAL_TEXTURES}
${CLOUDS}
in vec3 v_world;
in vec3 v_normal;
in vec3 v_color;
in vec3 v_local;
flat in int v_part;
out vec4 o_color;
${SKY}

void main() {
  vec3 N = normalize(v_normal);
  vec3 V = normalize(u_cameraPos - v_world);
  vec3 albedo = v_color;
  // Roupas e chapéu de pano/palha com a textura de tecido.
  bool cloth = v_part == 1 || v_part == 4 || v_part == 5 || v_part == 6;
  // (a textura é lida fora do if da parte, para as derivadas da tela valerem)
  if (texOn(9)) {
    vec3 clothCol = texTint(9, planarUV(v_local, N) * 2.0, albedo);
    if (cloth) albedo = clothCol;
  }
  float spec = v_part == 0 || v_part == 2 || v_part == 3 ? 0.12 : 0.03;
  albedo *= 1.0 - u_rain * 0.2;
  float shadow = sunShadow(v_world, N) * cloudShadow(v_world);
  float ndl = max(dot(N, u_sunDir), 0.0);
  vec3 H = normalize(V + u_sunDir);
  vec3 col = albedo * (u_sunColor * ndl * shadow + u_ambient * (0.6 + 0.4 * N.y));
  col += u_sunColor * pow(max(dot(N, H), 0.0), 24.0) * spec * shadow * ndl;
  col += albedo * lighthouseLight(v_world, N);
  col += streetLights(v_world, N, V, 0.6, albedo);
  col = applyFog(col, v_world);
  o_color = vec4(col, length(u_cameraPos - v_world));
}
`;

// ------------------------------------------------------------ personagens KayKit
// Malha com ossos (skinning): cada vértice segue até 4 ossos. As matrizes dos
// ossos de cada quadro de animação vêm prontas numa textura (ver
// tools/build_characters.py): 3 texels por osso, uma linha por quadro.
// Por instância: a_instance = (x, y, z, direção), a_instance2 = (tipo, fase, a, b)
// com tipo 0 andando, 1 pescador em pé, 2 sentado no barco.
export const CHAR_VS = `${HEADER}
${ENV_UNIFORMS}
${NOISE}
${SHORE}
${OCEAN_SAMPLERS}
${ROUTES}
in vec3 a_position;
in vec4 a_normal;
in vec2 a_uv;
in vec4 a_joints;
in vec4 a_weights;
in vec4 a_instance;
in vec4 a_instance2;
uniform mat4 u_viewProj;
uniform highp sampler2D u_animTex;
uniform vec4 u_clips[11];  // início, quadros, velocidade a pé (m/s), 0
uniform float u_fps;
uniform float u_walkRate;
out vec3 v_world;
out vec3 v_normal;
out vec2 v_uv;
out float v_rod;

// Clipes (mesma ordem de CLIP_ORDER em characters.js)
const int PARADO = 0;
const int PARADO2 = 1;
const int MEXENDO = 5;
const int SENTADO = 6;
const int JOGANDO = 7;
const int PEGANDO = 8;
const int USANDO = 9;
const int CORRENDO = 10;

mat4 bone(int j, int f) {
  vec4 r0 = texelFetch(u_animTex, ivec2(j * 3, f), 0);
  vec4 r1 = texelFetch(u_animTex, ivec2(j * 3 + 1, f), 0);
  vec4 r2 = texelFetch(u_animTex, ivec2(j * 3 + 2, f), 0);
  return mat4(vec4(r0.x, r1.x, r2.x, 0.0), vec4(r0.y, r1.y, r2.y, 0.0),
              vec4(r0.z, r1.z, r2.z, 0.0), vec4(r0.w, r1.w, r2.w, 1.0));
}
mat4 skinAt(ivec4 j, vec4 w, int f) {
  return bone(j.x, f) * w.x + bone(j.y, f) * w.y + bone(j.z, f) * w.z + bone(j.w, f) * w.w;
}
vec3 rotY(vec3 v, float a) {
  float c = cos(a);
  float s = sin(a);
  return vec3(v.x * c + v.z * s, v.y, -v.x * s + v.z * c);
}
float clipLen(int c) { return u_clips[c].y / u_fps; }

void main() {
  float type = a_instance2.x;
  float ph = a_instance2.y;
  int route = int(floor(ph / 10.0 + 1e-3));
  ph -= float(route) * 10.0;
  float seed = fract(ph * 7.13 + a_instance.x * 0.013 + a_instance.z * 0.007);
  vec3 base = a_instance.xyz;
  float heading = a_instance.w;
  int clip = PARADO;
  float rate = 1.0;
  float tClip = u_time + ph * 20.0; // tempo dentro do clipe (s)
  bool rod = false;
  // Quem fica em casa: à noite e na chuva boa parte some da rua, cada um numa hora.
  float stayHome = 0.0;

  if (type < 0.5) {
    // Andarilho: anda um trecho, para um pouco para olhar em volta e segue,
    // ida e volta pelo caminho. Uns poucos correm (sem parar).
    bool runner = seed < 0.1;
    clip = runner ? CORRENDO : 2 + int(fract(seed * 3.7) * 2.99);
    rate = u_walkRate;
    float speed = u_clips[clip].z * rate;
    float L = a_instance2.z;
    float walkT = 6.0 + 10.0 * fract(seed * 11.3);
    float pauseT = runner ? 0.0 : 2.0 + 5.0 * fract(seed * 5.3);
    float P = walkT + pauseT;
    float tt = u_time + ph * P * 4.0;
    float k = floor(tt / P);
    float lt = tt - k * P;
    float dist = (k * walkT + min(lt, walkT)) * speed;
    float cyc = fract(dist / (2.0 * L));
    float sAlong = cyc < 0.5 ? cyc * 2.0 * L : (2.0 - cyc * 2.0) * L;
    base.xz += vec2(sin(heading), cos(heading)) * sAlong;
    if (cyc >= 0.5) heading += 3.14159265;
    if (lt > walkT) {
      // parado: respira ou olha em volta (vira um pouco)
      clip = fract(seed * 9.1) < 0.5 ? PARADO : PARADO2;
      rate = 1.0;
      tClip = lt - walkT;
      heading += sin(lt * 0.7 + seed * 6.0) * 0.6 * smoothstep(0.0, 1.0, lt - walkT);
    } else {
      tClip = lt + ph * 3.0;
    }
    base.y = terrainSample(base.xz).r;
    stayHome = max(u_night * 0.7, u_rain * 0.85);
  } else if (type < 1.5) {
    // Pescador no cais: parado com a vara e, de tempos em tempos, lança a linha.
    rod = true;
    float P = 9.0 + 8.0 * seed;
    float lt = mod(u_time + ph * P, P);
    if (lt < clipLen(JOGANDO)) {
      clip = JOGANDO;
      tClip = lt;
    } else {
      clip = seed < 0.6 ? PARADO : PARADO2;
    }
    stayHome = u_rain > 0.6 ? 0.8 : 0.0;
  } else if (type < 2.5) {
    // Sentado no barco: sobe e desce com a água no centro do barco, que pode
    // estar velejando numa rota.
    clip = SENTADO;
    rod = true;
    vec2 c = a_instance2.zw;
    if (route > 0) {
      base.xz = routeMove(base.xz, route);
      c = routeMove(c, route);
      heading -= routeAngle(route);
      rod = false;
    }
    float h0 = seaHeight(c);
    float hx = seaHeight(c + vec2(1.5, 0.0));
    float hz = seaHeight(c + vec2(0.0, 1.5));
    vec2 g = vec2(hx - h0, hz - h0) / 1.5;
    base.y += h0 + dot(base.xz - c, g);
  } else if (type < 3.5) {
    // Conversando em roda: parado, e de vez em quando gesticula.
    float P = 6.0 + 6.0 * seed;
    float lt = mod(u_time + ph * P, P);
    if (lt < clipLen(MEXENDO) * 1.0 && fract(seed * 3.3) < 0.8) {
      clip = MEXENDO;
      tClip = lt;
    } else {
      clip = fract(seed * 5.7) < 0.5 ? PARADO : PARADO2;
    }
    base.y = terrainSample(base.xz).r;
    stayHome = max(u_night * 0.6, u_rain * 0.9);
  } else if (type < 4.5) {
    // Na barraca da feira: mexe nas coisas, pega, arruma. Fecha à noite.
    float P = clipLen(USANDO) * 2.0 + clipLen(PEGANDO) + 3.0;
    float lt = mod(u_time + ph * P, P);
    if (lt < clipLen(USANDO) * 2.0) { clip = USANDO; tClip = lt; }
    else if (lt < clipLen(USANDO) * 2.0 + clipLen(PEGANDO)) { clip = PEGANDO; tClip = lt - clipLen(USANDO) * 2.0; }
    else clip = PARADO;
    base.y = terrainSample(base.xz).r;
    stayHome = max(u_night * 0.9, u_rain * 0.7);
  } else if (type < 5.5) {
    // Pescador de rede na beira da praia: lança a tarrafa, espera e puxa.
    float P = clipLen(JOGANDO) + 4.0 + clipLen(PEGANDO) * 2.0 + 2.0;
    float lt = mod(u_time + ph * P, P);
    if (lt < clipLen(JOGANDO)) { clip = JOGANDO; tClip = lt; }
    else if (lt < clipLen(JOGANDO) + 4.0) clip = PARADO2;
    else if (lt < clipLen(JOGANDO) + 4.0 + clipLen(PEGANDO) * 2.0) { clip = PEGANDO; tClip = lt - clipLen(JOGANDO) - 4.0; }
    else clip = PARADO;
    base.y = terrainSample(base.xz).r;
    stayHome = max(u_night * 0.8, u_rain * 0.8);
  } else {
    // Morador com rotina (npc.js): lugar, direção e clipe já vêm prontos.
    seed = clamp((type - 6.0) / 0.4, 0.0, 0.999);
    clip = int(a_instance2.y + 0.5);
    tClip = u_time - a_instance2.z;
    rate = abs(a_instance2.w);
    rod = a_instance2.w < 0.0;
    base.y = max(terrainSample(base.xz).r, a_instance.y);
    if (rate < 1e-4) stayHome = 2.0; // em casa
  }

  if (fract(seed * 17.7) < stayHome) {
    // foi para casa: todos os vértices fora da tela
    v_world = vec3(0.0);
    v_normal = vec3(0.0, 1.0, 0.0);
    v_uv = vec2(0.0);
    v_rod = 0.0;
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }

  vec4 cl = u_clips[clip];
  float fr = fract(tClip * rate * u_fps / cl.y) * cl.y;
  float fi = floor(fr);
  int f0 = int(cl.x + fi);
  int f1 = int(cl.x + mod(fi + 1.0, cl.y));
  ivec4 j = ivec4(a_joints + 0.5);
  mat4 M = skinAt(j, a_weights, f0) * (1.0 - (fr - fi)) + skinAt(j, a_weights, f1) * (fr - fi);
  vec3 p = (M * vec4(a_position, 1.0)).xyz;
  vec3 n = mat3(M) * a_normal.xyz;
  v_rod = a_uv.x < 0.25 ? 1.0 : 0.0;
  // Só os pescadores levam a vara.
  if (v_rod > 0.5 && !rod) p = vec3(0.0);
  p *= 0.94 + 0.12 * fract(seed * 13.7);
  v_world = base + rotY(p, heading);
  v_normal = rotY(n, heading);
  v_uv = a_uv * 3.0 - 1.0;
  gl_Position = u_viewProj * vec4(v_world, 1.0);
}
`;

export const CHAR_FS = `${HEADER}
${ENV_UNIFORMS}
${NOISE}
${SHADOW}
${CLOUDS}
uniform highp sampler2DArray u_charTex;
uniform int u_model;
in vec3 v_world;
in vec3 v_normal;
in vec2 v_uv;
in float v_rod;
out vec4 o_color;
${SKY}

void main() {
  vec3 N = normalize(v_normal);
  vec3 V = normalize(u_cameraPos - v_world);
  vec3 albedo = texture(u_charTex, vec3(v_uv, float(u_model))).rgb;
  if (v_rod > 0.5) albedo = vec3(0.16, 0.1, 0.05);
  albedo *= 1.0 - u_rain * 0.2;
  float shadow = sunShadow(v_world, N) * cloudShadow(v_world);
  float ndl = max(dot(N, u_sunDir), 0.0);
  // Contorno claro contra o céu, para os bonecos se destacarem de longe.
  float rim = pow(1.0 - max(dot(N, V), 0.0), 3.0) * 0.25;
  vec3 H = normalize(V + u_sunDir);
  vec3 col = albedo * (u_sunColor * ndl * shadow + u_ambient * (0.65 + 0.35 * N.y) + u_ambient * rim);
  col += u_sunColor * pow(max(dot(N, H), 0.0), 32.0) * (0.06 + u_rain * 0.3) * shadow * ndl;
  col += albedo * lighthouseLight(v_world, N);
  col += streetLights(v_world, N, V, mix(0.6, 0.3, u_rain), albedo);
  col = applyFog(col, v_world);
  o_color = vec4(col, length(u_cameraPos - v_world));
}
`;

// ---------------------------------------------------------------- gaivotas
// Cada gaivota voa em círculo sobre a enseada, batendo as asas e planando.
// a_extra: lado e posição ao longo da asa (-1 ponta esquerda, 0 corpo, 1 ponta direita).
// a_instance = centro do círculo (xyz) e raio; a_instance2 = (velocidade angular, fase, fase das asas, tamanho).
export const BIRD_VS = `${HEADER}
${ENV_UNIFORMS}
in vec3 a_position;
in float a_extra;
in vec3 a_color;
in vec4 a_instance;
in vec4 a_instance2;
uniform mat4 u_viewProj;
out vec3 v_world;
out vec3 v_color;
out float v_up;

void main() {
  float w = a_instance2.x;
  float phi = a_instance2.y + w * u_time;
  // Bate as asas por uns segundos e plana outros tantos.
  float glide = smoothstep(-0.2, 0.4, sin(u_time * 0.35 + a_instance2.z * 3.0));
  float flap = sin(u_time * 9.0 + a_instance2.z * 6.28) * (1.0 - glide);
  vec3 p = a_position * a_instance2.w;
  float span = abs(a_extra);
  p.y += (flap * 0.75 + glide * 0.18) * span * span * a_instance2.w + flap * 0.12 * span * a_instance2.w;
  // inclina para dentro da curva
  float bank = -0.35 * sign(w);
  float cb = cos(bank);
  float sb = sin(bank);
  p.xy = vec2(p.x * cb - p.y * sb, p.x * sb + p.y * cb);
  float a = phi + (w > 0.0 ? 0.0 : 3.14159265);
  float c = cos(a);
  float s = sin(a);
  vec3 world = vec3(p.x * c - p.z * s, p.y, p.x * s + p.z * c);
  vec3 center = a_instance.xyz + vec3(cos(phi), 0.0, sin(phi)) * a_instance.w;
  center.y += sin(phi * 2.0 + a_instance2.z * 5.0) * 2.5;
  v_world = center + world;
  v_color = a_color;
  v_up = 0.6 + 0.4 * (1.0 - span) + flap * 0.2;
  gl_Position = u_viewProj * vec4(v_world, 1.0);
}
`;

export const BIRD_FS = `${HEADER}
${ENV_UNIFORMS}
${NOISE}
in vec3 v_world;
in vec3 v_color;
in float v_up;
out vec4 o_color;
${SKY}
void main() {
  vec3 col = v_color * (u_sunColor * (0.35 + 0.5 * max(u_sunDir.y, 0.0)) * v_up + u_ambient * 1.3);
  col += v_color * lighthouseLight(v_world, normalize(u_lampPos - v_world)) * 0.6;
  col = applyFog(col, v_world);
  o_color = vec4(col, length(u_cameraPos - v_world));
}
`;

// ---------------------------------------------------------------- fumaça das chaminés
// Baforadas que sobem e o vento leva. Não há dados por instância: o número da
// instância diz de qual chaminé (u_chimneys) e qual baforada da fila.
export const SMOKE_VS = `${HEADER}
${ENV_UNIFORMS}
in vec2 a_position; // canto do cartão (-1..1)
uniform mat4 u_viewProj;
uniform vec4 u_chimneys[32]; // topo da chaminé (xyz) e semente
uniform int u_puffs;
uniform vec3 u_camRight;
uniform vec3 u_camUp;
out vec2 v_uv;
out float v_alpha;
out vec3 v_world;
out float v_seed;

void main() {
  int ci = gl_InstanceID / u_puffs;
  int k = gl_InstanceID - ci * u_puffs;
  vec4 ch = u_chimneys[ci];
  float life = 9.0;
  float age = fract(u_time / life + float(k) / float(u_puffs) + ch.w);
  // Cada casa acende o fogão numa hora; à noite e no frio da chuva, mais casas.
  float slot = floor(u_time / life + float(k) / float(u_puffs) + ch.w);
  float on = step(fract(ch.w * 13.7 + floor(slot / 14.0) * 0.371), 0.45 + 0.35 * max(u_night, u_rain));
  vec3 wind = vec3(u_windDir.x, 0.0, u_windDir.y) * (0.8 + u_windSpeed * 0.35);
  float seed = fract(sin(float(gl_InstanceID) * 12.9898 + ch.w * 78.233) * 43758.5453);
  vec3 p = ch.xyz + vec3(0.0, age * (5.0 - min(u_windSpeed, 10.0) * 0.25), 0.0) + wind * age * age * 4.5;
  p.xz += vec2(sin(age * 5.0 + seed * 6.28), cos(age * 4.0 + seed * 9.0)) * age * 0.7;
  float size = (0.35 + age * 2.4) * (0.8 + seed * 0.4);
  p += (u_camRight * a_position.x + u_camUp * a_position.y) * size;
  v_world = p;
  v_uv = a_position;
  v_seed = seed;
  v_alpha = on * smoothstep(0.0, 0.08, age) * (1.0 - age) * (1.0 - u_rain * 0.4);
  gl_Position = on > 0.5 ? u_viewProj * vec4(p, 1.0) : vec4(2.0, 2.0, 2.0, 1.0);
}
`;

export const SMOKE_FS = `${HEADER}
${ENV_UNIFORMS}
${NOISE}
in vec2 v_uv;
in float v_alpha;
in vec3 v_world;
in float v_seed;
out vec4 o_color;
${SKY}
void main() {
  float r = length(v_uv);
  float n = vnoise(v_uv * 2.2 + v_seed * 17.0 + u_time * 0.15) * 0.5 + 0.5;
  float a = smoothstep(1.0, 0.25, r + (n - 0.5) * 0.6) * v_alpha * 0.32;
  if (a < 0.003) discard;
  vec3 col = vec3(0.78, 0.77, 0.75) * (u_ambient * 1.5 + u_sunColor * 0.45 * (0.6 + 0.4 * v_uv.y));
  col += lighthouseLight(v_world, normalize(u_lampPos - v_world)) * 0.4;
  col = applyFog(col, v_world);
  o_color = vec4(col, a);
}
`;
