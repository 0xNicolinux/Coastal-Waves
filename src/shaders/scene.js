// Shaders da cena: céu, mar, ilha, farol, facho de luz e chuva.

import { NOISE, ENV_UNIFORMS, SKY, SHORE } from './common.js';

const HEADER = `#version 300 es
precision highp float;
precision highp sampler2D;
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
  if (dir.y < 0.0) {
    // abaixo do horizonte (quase nunca visível): neblina
    col = applyFog(col, u_cameraPos + dir * 20000.0);
  }
  o_color = vec4(tonemap(col), 1.0);
}
`;

// ---------------------------------------------------------------- mar

const OCEAN_SAMPLERS = `
uniform sampler2D u_disp0;
uniform sampler2D u_disp1;
uniform sampler2D u_disp2;
uniform sampler2D u_deriv0;
uniform sampler2D u_deriv1;
uniform sampler2D u_deriv2;
uniform vec3 u_lengths;
uniform float u_waveScale;
`;

export const OCEAN_VS = `${HEADER}
${ENV_UNIFORMS}
${OCEAN_SAMPLERS}
${NOISE}
${SHORE}
in vec2 a_position;
uniform mat4 u_viewProj;
uniform float u_gridNear;
uniform float u_gridFar;
uniform float u_gridRes;
out vec3 v_world;
out vec2 v_rest;
out float v_shoreFoam;
out float v_dist;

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
  float depth = max(-ter.r, 0.0);
  // No raso o mar aberto perde força e as ondas da costa assumem.
  float open = mix(0.25, 1.0, smoothstep(0.0, 14.0, depth));

  vec3 disp = vec3(0.0);
  disp += texture(u_disp0, xz / u_lengths.x).xyz;
  disp += texture(u_disp1, xz / u_lengths.y).xyz * (1.0 - smoothstep(600.0, 1400.0, dist));
  disp += texture(u_disp2, xz / u_lengths.z).xyz * (1.0 - smoothstep(120.0, 320.0, dist));
  disp *= u_waveScale * open;

  vec4 shore = shoreWave(xz, u_time);
  disp += shore.xyz;

  v_rest = xz;
  v_shoreFoam = shore.w;
  v_dist = ter.g;
  v_world = vec3(xz.x, 0.0, xz.y) + disp;
  gl_Position = u_viewProj * vec4(v_world, 1.0);
}
`;

export const OCEAN_FS = `${HEADER}
${ENV_UNIFORMS}
${OCEAN_SAMPLERS}
${NOISE}
${SHORE}
in vec3 v_world;
in vec2 v_rest;
in float v_shoreFoam;
in float v_dist;
out vec4 o_color;
${SKY}

void main() {
  vec2 xz = v_rest;
  vec3 V = u_cameraPos - v_world;
  float camDist = length(V);
  V /= camDist;

  vec4 ter = terrainSample(xz);
  float depth = max(v_world.y - ter.r, 0.0);
  float open = mix(0.25, 1.0, smoothstep(0.0, 14.0, max(-ter.r, 0.0))) * u_waveScale;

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

  // Reflexo do céu com Fresnel.
  float NdV = max(dot(N, V), 0.0);
  float fresnel = 0.02 + 0.98 * pow(1.0 - NdV, 5.0);
  vec3 R = reflect(-V, N);
  R.y = abs(R.y);
  vec3 reflection = skyColor(R, 0.0);

  // Cor da água: espalhamento no interior da onda, mais claro onde a crista
  // fica contra o sol e no raso.
  float day = u_dayFactor;
  vec3 deep = vec3(0.004, 0.028, 0.05);
  vec3 scatterCol = vec3(0.03, 0.22, 0.24);
  float waveHeight = max(v_world.y, 0.0);
  float sss = pow(max(dot(V, -u_sunDir), 0.0), 4.0) * (0.5 + waveHeight * 0.35)
            * pow(max(dot(N, -u_sunDir * vec3(1.0, 0.0, 1.0) + vec3(0.0, 0.25, 0.0)), 0.0), 2.0);
  vec3 lightAmount = u_sunColor * max(u_sunDir.y, 0.0) + u_ambient;
  vec3 water = deep * lightAmount + scatterCol * (sss * u_sunColor + 0.12 * lightAmount * waveHeight);

  // Raso: a areia aparece através da água (via transparência) e a cor puxa para o verde-azulado.
  float shallow = 1.0 - smoothstep(0.0, 8.0, depth);
  water = mix(water, vec3(0.06, 0.32, 0.3) * lightAmount, shallow * 0.5);

  vec3 col = mix(water, reflection, fresnel);

  // Brilho do sol e da lua na água.
  vec3 H = normalize(V + u_sunDir);
  float rough = mix(0.08, 0.22, u_storm);
  float spec = pow(max(dot(N, H), 0.0), 2.0 / (rough * rough)) * (1.0 / (rough * 3.0));
  col += u_sunColor * spec * fresnel * 6.0 * step(0.0, u_sunDir.y);
  vec3 Hm = normalize(V + u_moonDir);
  float night = 1.0 - smoothstep(-0.2, 0.05, u_sunDir.y);
  col += vec3(0.5, 0.55, 0.7) * pow(max(dot(N, Hm), 0.0), 300.0) * night * (1.0 - u_storm) * 1.5;

  // Facho do farol sobre o mar.
  col += lighthouseLight(v_world, N) * (0.2 + fresnel);

  // Espuma por cima de tudo.
  vec3 foamCol = vec3(0.9) * (u_sunColor * max(u_sunDir.y, 0.0) * 0.9 + u_ambient * 1.4) + lighthouseLight(v_world, vec3(0.0, 1.0, 0.0));
  col = mix(col, foamCol, foam);

  col = applyFog(col, v_world);
  float alpha = clamp(1.0 - exp(-depth * 0.45), 0.0, 1.0);
  alpha = max(alpha, max(fresnel, foam));
  o_color = vec4(tonemap(col), alpha);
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
out vec3 v_normal;
out float v_dist;

void main() {
  vec2 xz = a_position * u_meshSize;
  float c = u_terrainExtent / 512.0;
  vec4 t = terrainSample(xz);
  float hl = terrainSample(xz - vec2(c, 0.0)).r;
  float hr = terrainSample(xz + vec2(c, 0.0)).r;
  float hb = terrainSample(xz - vec2(0.0, c)).r;
  float hf = terrainSample(xz + vec2(0.0, c)).r;
  v_normal = normalize(vec3(hl - hr, 2.0 * c, hb - hf));
  v_world = vec3(xz.x, t.r, xz.y);
  v_dist = t.g;
  gl_Position = u_viewProj * vec4(v_world, 1.0);
}
`;

export const TERRAIN_FS = `${HEADER}
${ENV_UNIFORMS}
${NOISE}
${SHORE}
in vec3 v_world;
in vec3 v_normal;
in float v_dist;
out vec4 o_color;
${SKY}

void main() {
  vec3 N = normalize(v_normal);
  vec2 xz = v_world.xz;
  float h = v_world.y;
  float slope = 1.0 - N.y;
  float n1 = fbm(xz * 0.05);
  float n2 = fbm(xz * 0.4);

  vec3 sand = vec3(0.78, 0.69, 0.5) * (0.85 + 0.3 * n2);
  vec3 grass = mix(vec3(0.16, 0.27, 0.08), vec3(0.3, 0.36, 0.13), n1) * (0.8 + 0.4 * n2);
  vec3 rock = mix(vec3(0.33, 0.31, 0.29), vec3(0.45, 0.42, 0.38), n2);

  vec3 albedo = sand;
  float grassMask = smoothstep(3.5, 7.0, h + n1 * 4.0) * (1.0 - smoothstep(0.25, 0.45, slope + n2 * 0.1));
  albedo = mix(albedo, grass, grassMask);
  float rockMask = smoothstep(0.38, 0.6, slope + (n1 - 0.5) * 0.25);
  albedo = mix(albedo, rock, rockMask);

  // Areia molhada perto da água e espuma que sobe e desce na praia.
  float inland = -v_dist; // metros terra adentro a partir da linha d'água
  float reach = 2.5 + 4.0 * (0.5 + 0.5 * sin(u_time * 0.55 + vnoise(xz * 0.02) * 6.0)) * (0.5 + u_shoreAmp);
  float wet = (1.0 - smoothstep(reach, reach + 8.0, inland)) * (1.0 - rockMask * 0.5);
  albedo *= mix(1.0, 0.55, wet);
  float swashBand = (1.0 - smoothstep(reach - 1.2, reach, inland)) * smoothstep(-2.0, 0.5, inland);
  float swash = swashBand * smoothstep(0.35, 0.7, n2 * 0.6 + fbm(xz * 0.9 + u_time * 0.3) * 0.6);

  // Debaixo d'água: cáusticas e luz azulada que diminui com a profundidade.
  float under = 1.0 - smoothstep(-0.6, 0.2, h);
  float depth = max(-h, 0.0);
  vec2 cp = xz * 0.25;
  float caustic = pow(1.0 - abs(sin(cp.x + sin(cp.y * 1.3 + u_time * 0.9) * 1.2 + u_time * 0.4)
                     * sin(cp.y + sin(cp.x * 1.1 - u_time * 0.7) * 1.2)), 6.0);

  float ndl = max(dot(N, u_sunDir), 0.0);
  vec3 light = u_sunColor * ndl + u_ambient * (0.55 + 0.45 * N.y);
  light += u_sunColor * caustic * under * exp(-depth * 0.15) * max(u_sunDir.y, 0.0) * 1.2;
  vec3 col = albedo * light;
  col += albedo * lighthouseLight(v_world, N);
  col = mix(col, vec3(0.9) * (u_sunColor * max(u_sunDir.y, 0.0) + u_ambient * 1.4), swash * (1.0 - under));
  col *= mix(vec3(1.0), vec3(0.35, 0.75, 0.8) * exp(-depth * 0.08), under);

  col = applyFog(col, v_world);
  o_color = vec4(tonemap(col), 1.0);
}
`;

// ---------------------------------------------------------------- farol

export const LIGHTHOUSE_VS = `${HEADER}
in vec3 a_position;
in vec3 a_normal;
in float a_extra;
uniform mat4 u_viewProj;
uniform vec3 u_origin;
out vec3 v_world;
out vec3 v_normal;
out vec3 v_local;
flat out int v_mat;
void main() {
  v_local = a_position;
  v_world = a_position + u_origin;
  v_normal = a_normal;
  v_mat = int(a_extra + 0.5);
  gl_Position = u_viewProj * vec4(v_world, 1.0);
}
`;

export const LIGHTHOUSE_FS = `${HEADER}
${ENV_UNIFORMS}
in vec3 v_world;
in vec3 v_normal;
in vec3 v_local;
flat in int v_mat;
out vec4 o_color;
${NOISE}
${SKY}
void main() {
  vec3 N = normalize(v_normal);
  vec3 V = normalize(u_cameraPos - v_world);
  vec3 albedo = vec3(0.8);
  float shininess = 16.0;
  vec3 emissive = vec3(0.0);
  if (v_mat == 0) {
    float band = step(0.5, fract(v_local.y / 5.6));
    albedo = mix(vec3(0.9, 0.9, 0.86), vec3(0.62, 0.08, 0.06), band);
  } else if (v_mat == 1) {
    albedo = vec3(0.08, 0.09, 0.1);
    shininess = 40.0;
  } else if (v_mat == 2) {
    albedo = vec3(0.05, 0.07, 0.08);
    shininess = 120.0;
    emissive = vec3(1.0, 0.86, 0.55) * u_beamPower * 6.0;
  } else if (v_mat == 3) {
    albedo = vec3(0.55, 0.07, 0.05);
    shininess = 30.0;
  } else if (v_mat == 4) {
    albedo = vec3(0.86, 0.83, 0.76);
  } else if (v_mat == 5) {
    albedo = vec3(0.36, 0.12, 0.08);
  } else {
    albedo = vec3(0.42, 0.4, 0.37) * (0.8 + 0.4 * vnoise(v_local.xy * 2.0 + v_local.zz));
  }
  float ndl = max(dot(N, u_sunDir), 0.0);
  vec3 H = normalize(V + u_sunDir);
  float spec = pow(max(dot(N, H), 0.0), shininess) * 0.25;
  vec3 col = albedo * (u_sunColor * ndl + u_ambient * (0.6 + 0.4 * N.y)) + u_sunColor * spec * ndl;
  col += emissive;
  // Janela acesa da casa à noite.
  if (v_mat == 4 && abs(v_local.y - 1.6) < 0.7 && abs(fract(v_local.x * 0.3) - 0.5) < 0.12) {
    col = mix(col, vec3(1.0, 0.7, 0.35) * 1.5, u_beamPower);
  }
  col = applyFog(col, v_world);
  o_color = vec4(tonemap(col), 1.0);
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
uniform float u_exposure;
in vec3 v_world;
in vec3 v_normal;
in float v_t;
out vec4 o_color;
void main() {
  vec3 V = normalize(u_cameraPos - v_world);
  float edge = pow(abs(dot(normalize(v_normal), V)), 1.5);
  float along = pow(1.0 - v_t, 2.2);
  float haze = 0.35 + 0.65 * u_storm;
  float a = edge * along * u_beamPower * haze * 0.55;
  vec3 col = vec3(1.0, 0.88, 0.62) * a * u_exposure * 0.5;
  o_color = vec4(col, 1.0);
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
  o_color = vec4(vec3(1.0, 0.85, 0.6) * g * u_power, 1.0);
}
`;

// ---------------------------------------------------------------- chuva

export const RAIN_FS = `${HEADER}
uniform vec2 u_resolution;
uniform float u_time;
uniform float u_rain;
uniform float u_lightning;
in vec2 v_ndc;
out vec4 o_color;
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float layer(vec2 uv, float scale, float speed, float slant) {
  uv *= scale;
  uv.y += u_time * speed;
  uv.x += uv.y * slant;
  vec2 cell = floor(uv * vec2(1.0, 0.12));
  vec2 f = fract(uv * vec2(1.0, 0.12));
  float h = hash(cell);
  if (h > u_rain * 0.6) return 0.0;
  float x = abs(f.x - 0.5 - (h - 0.5) * 0.6);
  float streak = (1.0 - smoothstep(0.0, 0.035, x)) * smoothstep(0.0, 0.25, f.y) * (1.0 - smoothstep(0.6, 1.0, f.y));
  return streak;
}
void main() {
  vec2 uv = v_ndc * 0.5 + 0.5;
  uv.x *= u_resolution.x / u_resolution.y;
  float r = layer(uv, 60.0, 3.2, 0.12) * 0.5 + layer(uv + 3.1, 38.0, 2.4, 0.12) * 0.35 + layer(uv + 7.7, 90.0, 4.0, 0.12) * 0.25;
  vec3 col = vec3(0.7, 0.75, 0.82) * r * (0.35 + u_lightning);
  o_color = vec4(col, r * 0.5 * u_rain);
}
`;
