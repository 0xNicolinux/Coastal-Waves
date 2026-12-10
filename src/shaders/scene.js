// Shaders da cena: céu, mar, ilha, construções e vegetação, facho de luz e chuva.
// Todos escrevem luz linear (HDR) no RGB e a distância até a câmera no alfa;
// o mar usa essa distância para saber quanta água há na frente do fundo e
// para achar reflexos na tela.

import { NOISE, ENV_UNIFORMS, SKY, SHADOW, SHORE, OCEAN_SAMPLERS } from './common.js';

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

export const SKY_FS = `${HEADER}
${ENV_UNIFORMS}
uniform mat4 u_invViewProj;
in vec2 v_ndc;
out vec4 o_color;
${NOISE}
${SKY}
void main() {
  vec4 p = u_invViewProj * vec4(v_ndc, 1.0, 1.0);
  vec3 dir = normalize(p.xyz / p.w - u_cameraPos);
  vec3 col = skyColor(dir, 1.0);
  if (dir.y < 0.02) {
    // perto e abaixo do horizonte: neblina do mar ao longe
    col = mix(col, fogColor(dir), smoothstep(0.02, -0.02, dir.y));
  }
  o_color = vec4(col, ${SKY_DISTANCE.toFixed(1)});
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
uniform sampler2D u_scene;      // cena sem o mar: cor (rgb) e distância (a)
uniform vec2 u_resolution;
uniform mat4 u_viewProj;
uniform float u_ssrSteps;
in vec3 v_world;
in vec2 v_rest;
in float v_shoreFoam;
out vec4 o_color;
${SKY}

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
  float foam = clamp(foamFFT * 1.4, 0.0, 1.0);
  foam = max(foam, v_shoreFoam);
  foam = smoothstep(0.35, 0.75, foam * (0.6 + foamTex * 0.8));

  float shadow = sunShadow(v_world, vec3(0.0, 1.0, 0.0));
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
  vec3 H = normalize(V + u_sunDir);
  float rough = mix(0.07, 0.22, u_storm);
  float spec = pow(max(dot(N, H), 0.0), 2.0 / (rough * rough)) * (1.0 / (rough * 3.0));
  col += u_sunColor * spec * fresnel * 7.0 * step(0.0, u_sunDir.y) * shadow;
  vec3 Hm = normalize(V + u_moonDir);
  float night = 1.0 - smoothstep(-0.2, 0.05, u_sunDir.y);
  col += vec3(0.5, 0.55, 0.7) * pow(max(dot(N, Hm), 0.0), 300.0) * night * (1.0 - u_storm) * 1.5;

  // Facho do farol sobre o mar.
  col += lighthouseLight(v_world, N) * (0.2 + fresnel);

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

export const TERRAIN_FS = `${HEADER}
${ENV_UNIFORMS}
${NOISE}
${SHORE}
${SHADOW}
uniform sampler2D u_groundMask; // r: calçamento, g: trilha, a: perto de casas
in vec3 v_world;
out vec4 o_color;
${SKY}

// Calçamento de pedras (paralelepípedos) com rejunte.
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

  // Areia com marcas de vento.
  float ripple = sin(dot(xz, vec2(0.83, 0.55)) * 3.1 + n2 * 6.0) * 0.5 + 0.5;
  vec3 sand = vec3(0.86, 0.77, 0.6) * (0.88 + 0.12 * n2 + 0.06 * (ripple - 0.5) * detailFade);
  // Grama tropical com manchas de terra.
  vec3 grassA = vec3(0.19, 0.33, 0.1);
  vec3 grassB = vec3(0.33, 0.42, 0.15);
  vec3 grass = mix(grassA, grassB, smoothstep(0.35, 0.65, n1)) * (0.82 + 0.3 * n2) * (0.92 + 0.16 * n3 * detailFade);
  vec3 dirt = vec3(0.42, 0.32, 0.22) * (0.85 + 0.25 * n2);
  grass = mix(grass, dirt, smoothstep(0.62, 0.75, fbm(xz * 0.08 + 3.0)) * 0.6);
  vec3 rock = mix(vec3(0.36, 0.34, 0.31), vec3(0.5, 0.47, 0.42), n2) * (0.85 + 0.3 * n3 * detailFade);

  vec3 albedo = sand;
  float inland = -dist; // metros terra adentro a partir da linha d'água
  float grassMask = smoothstep(14.0, 30.0, inland + (n1 - 0.5) * 18.0) * (1.0 - smoothstep(0.3, 0.5, slope + n2 * 0.1));
  albedo = mix(albedo, grass, grassMask);
  float rockMask = smoothstep(0.42, 0.6, slope + (n1 - 0.5) * 0.25);
  albedo = mix(albedo, rock, rockMask);

  // Trilha de terra e ruas calçadas da vila.
  albedo = mix(albedo, dirt * vec3(1.05, 1.0, 0.95), mask.g * 0.9);
  float mortar = 0.0;
  vec3 paving = cobble(xz, mortar);
  paving = mix(vec3(0.47, 0.45, 0.41), paving, detailFade);
  albedo = mix(albedo, paving, mask.r);

  // Areia molhada perto da água e espuma que sobe e desce na praia.
  float reach = 2.5 + 4.0 * (0.5 + 0.5 * sin(u_time * 0.55 + vnoise(xz * 0.02) * 6.0)) * (0.5 + u_shoreAmp);
  float wet = (1.0 - smoothstep(reach, reach + 8.0, inland)) * (1.0 - rockMask * 0.5);
  // Na chuva tudo fica molhado (mais escuro e brilhante).
  wet = max(wet, u_rain * 0.75 * (1.0 - mortar * 0.3));
  albedo *= mix(1.0, 0.6, wet);
  float swashBand = (1.0 - smoothstep(reach - 1.2, reach, inland)) * smoothstep(-2.0, 0.5, inland);
  float swash = swashBand * smoothstep(0.35, 0.7, n2 * 0.6 + fbm(xz * 0.9 + u_time * 0.3) * 0.6);

  // Iluminação.
  float shadow = sunShadow(v_world, N);
  float ao = 1.0 - mask.a * 0.35;
  float ndl = max(dot(N, u_sunDir), 0.0);
  vec3 V = normalize(u_cameraPos - v_world);
  vec3 H = normalize(V + u_sunDir);
  float gloss = mix(8.0, 80.0, wet);
  float spec = pow(max(dot(N, H), 0.0), gloss) * mix(0.02, 0.5, wet) * ndl;
  vec3 col = albedo * (u_sunColor * ndl * shadow + u_ambient * (0.55 + 0.45 * N.y) * ao);
  col += u_sunColor * spec * shadow;
  col += albedo * lighthouseLight(v_world, N);
  // Luz das janelas no chão perto das casas, à noite.
  col += albedo * vec3(1.0, 0.62, 0.3) * mask.a * u_night * 0.12;

  // Debaixo d'água: cáusticas (o mar cuida da cor da água por cima).
  float under = 1.0 - smoothstep(-0.6, 0.2, h);
  if (under > 0.0) {
    float depth = max(-h, 0.0);
    vec2 cp = xz * 0.25;
    float caustic = pow(1.0 - abs(sin(cp.x + sin(cp.y * 1.3 + u_time * 0.9) * 1.2 + u_time * 0.4)
                       * sin(cp.y + sin(cp.x * 1.1 - u_time * 0.7) * 1.2)), 6.0);
    col += albedo * u_sunColor * caustic * under * exp(-depth * 0.12) * max(u_sunDir.y, 0.0) * shadow * 1.6;
  }
  col = mix(col, vec3(0.9) * (u_sunColor * max(u_sunDir.y, 0.0) + u_ambient * 1.4), swash * (1.0 - under));

  col = applyFog(col, v_world);
  o_color = vec4(col, camDist);
}
`;

// ---------------------------------------------------------------- casas, farol, barcos e plantas

export const PROPS_VS = `${HEADER}
${ENV_UNIFORMS}
${NOISE}
${SHORE}
${OCEAN_SAMPLERS}
in vec3 a_position;
in vec3 a_normal;
in vec3 a_color;
in vec4 a_extra; // material, u, v, livre
uniform mat4 u_viewProj;
out vec3 v_world;
out vec3 v_normal;
out vec3 v_color;
out vec4 v_extra;
flat out int v_mat;

void main() {
  int mat = int(a_extra.x + 0.5);
  vec3 p = a_position;
  vec3 n = a_normal;
  float gust = 0.35 + u_windSpeed * 0.05 + u_storm * 0.8;
  vec2 wind = u_windDir;

  if (mat == 8) {
    // Folha de coqueiro: balança mais na ponta.
    float t = a_extra.z;
    float phase = a_extra.w + p.x * 0.05 + p.z * 0.05;
    float sway = sin(u_time * (1.3 + gust * 0.6) + phase) * 0.5 + 0.5;
    p.xz += wind * t * t * gust * (0.6 + 0.8 * sway);
    p.y += sin(u_time * 3.1 + phase * 2.0 + t * 4.0) * 0.12 * t * gust;
  } else if (mat == 11) {
    // Copas das árvores balançam um pouco, mais em cima.
    float phase = a_extra.w + p.x * 0.03;
    p.xz += wind * (a_extra.z + 2.0) * 0.035 * gust * (0.6 + 0.4 * sin(u_time * 1.1 + phase));
  } else if (mat == 10) {
    // Barco: sobe, desce e inclina com a água no seu centro (guardado em u, v).
    vec2 c = a_extra.yz;
    float h0 = seaHeight(c);
    float hx = seaHeight(c + vec2(1.5, 0.0));
    float hz = seaHeight(c + vec2(0.0, 1.5));
    vec2 g = vec2(hx - h0, hz - h0) / 1.5;
    vec2 off = p.xz - c;
    p.y += h0 + dot(off, g);
    n = normalize(n + vec3(-g.x, 0.0, -g.y) * n.y);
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
in vec3 v_world;
in vec3 v_normal;
in vec3 v_color;
in vec4 v_extra;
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

  if (v_mat == 1) {
    // Parede rebocada, com janelas, portas, venezianas e barrado.
    albedo *= 0.9 + 0.16 * fbm3(v_world.xz * 1.3 + v_world.y * 0.9);
    float fl = floor(uv.y / 3.1);
    float fv = uv.y - fl * 3.1;
    float cellU = floor(uv.x / 2.7);
    float fu = (fract(uv.x / 2.7) - 0.5) * 2.7;
    float cellSeed = hash12(vec2(cellU, fl) + seed * 91.0);
    bool door = fl < 0.5 && cellSeed < 0.32;
    float halfW = door ? 0.6 : 0.5;
    float y0 = door ? 0.0 : 0.95;
    float y1 = door ? 2.35 : 2.3;
    float inWin = step(abs(fu), halfW) * step(y0, fv) * step(fv, y1) * step(0.0, uv.y);
    // moldura branca em volta
    float frame = step(abs(fu), halfW + 0.12) * step(y0 - 0.12, fv) * step(fv, y1 + 0.12) * step(0.0, uv.y) * (1.0 - inWin);
    albedo = mix(albedo, vec3(0.93, 0.92, 0.88), frame);
    // venezianas coloridas ao lado das janelas em algumas casas
    float shutterColor = hash12(vec2(seed * 17.0, 3.0));
    vec3 shutter = mix(vec3(0.12, 0.35, 0.25), vec3(0.15, 0.3, 0.5), step(0.5, shutterColor));
    float shutterMask = step(halfW + 0.12, abs(fu)) * step(abs(fu), halfW + 0.7) * step(y0, fv) * step(fv, y1)
                      * step(0.4, seed) * (door ? 0.0 : 1.0) * step(0.0, uv.y);
    float slats = 0.8 + 0.2 * step(0.5, fract(fv * 9.0));
    albedo = mix(albedo, shutter * slats, shutterMask);
    // barrado mais escuro embaixo
    float plinth = 1.0 - smoothstep(0.55, 0.6, uv.y);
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
        float lit = step(hash12(vec2(cellU * 3.1, fl * 7.7) + seed * 53.0), 0.6);
        float flicker = 0.92 + 0.08 * sin(u_time * 2.0 + cellSeed * 40.0);
        emissive += vec3(1.0, 0.62, 0.3) * 2.2 * lit * u_night * flicker;
        specAmount = 0.5;
        gloss = 200.0;
      }
      ao = 0.7;
    }
  } else if (v_mat == 2) {
    // Telha de barro: fileiras sobrepostas com a "barriga" de cada telha.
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
    albedo *= 0.75 + 0.5 * vnoise(v_world.xz * 2.0 + v_world.yy * 1.5);
  } else if (v_mat == 7) {
    // Madeira: tábuas com frestas.
    float plank = fract(uv.y / 0.28);
    albedo *= (0.8 + 0.3 * hash12(vec2(floor(uv.y / 0.28), 1.0))) * (1.0 - 0.6 * (1.0 - smoothstep(0.0, 0.06, plank)));
    albedo *= 0.9 + 0.2 * vnoise(vec2(uv.x * 0.8, uv.y * 12.0));
  } else if (v_mat == 8) {
    // Folha de coqueiro: dois lados, deixa a luz passar, pontas amareladas.
    twoSided = true;
    translucency = 0.55;
    albedo = mix(albedo, albedo * vec3(1.5, 1.3, 0.6), smoothstep(0.6, 1.0, uv.y) * 0.5);
    albedo *= 0.85 + 0.3 * step(0.5, fract(uv.y * 26.0 + abs(uv.x) * 0.3));
    specAmount = 0.12;
    gloss = 30.0;
  } else if (v_mat == 9) {
    albedo *= 0.75 + 0.35 * step(0.35, fract(uv.y * 2.4));
  } else if (v_mat == 10) {
    specAmount = 0.15;
    gloss = 40.0;
    // casco sujo de sal perto da água
    albedo = mix(albedo, vec3(0.75, 0.75, 0.7), (1.0 - smoothstep(-0.2, 0.3, v_world.y)) * 0.25);
  } else if (v_mat == 11) {
    // Copa: tufos de folhas e luz atravessando nas bordas.
    translucency = 0.35;
    float clumps = fbm3(v_world.xz * 0.9 + v_world.y * 0.7);
    albedo *= 0.7 + 0.55 * clumps;
    ao = 0.65 + 0.35 * clamp(uv.y * 0.5 + 0.5, 0.0, 1.0);
    N = normalize(N + (vec3(vnoise(v_world.xz * 1.7), vnoise(v_world.zy * 1.7), vnoise(v_world.xy * 1.7)) - 0.5) * 0.8);
  }

  if (twoSided && dot(N, V) < 0.0) N = -N;

  // Chuva: tudo molhado fica mais escuro e brilha mais.
  float wet = u_rain * (v_mat == 8 || v_mat == 11 ? 0.4 : 0.8);
  albedo *= 1.0 - wet * 0.3;
  specAmount = mix(specAmount, max(specAmount, 0.35), wet);
  gloss = mix(gloss, max(gloss, 60.0), wet);

  float shadow = sunShadow(v_world, N);
  float ndl = max(dot(N, u_sunDir), 0.0);
  vec3 H = normalize(V + u_sunDir);
  float spec = pow(max(dot(N, H), 0.0), gloss) * specAmount * (gloss + 8.0) / 32.0;
  vec3 col = albedo * (u_sunColor * ndl * shadow + u_ambient * (0.6 + 0.4 * N.y) * ao);
  col += u_sunColor * spec * shadow * ndl;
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
