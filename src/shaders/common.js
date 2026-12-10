// Trechos de GLSL compartilhados: ruído, céu, neblina, ondas na costa e tonemapping.

export const NOISE = /* glsl */ `
float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
float hash13(vec3 p3) {
  p3 = fract(p3 * 0.1031);
  p3 += dot(p3, p3.zyx + 31.32);
  return fract((p3.x + p3.y) * p3.z);
}
float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = hash12(i);
  float b = hash12(i + vec2(1.0, 0.0));
  float c = hash12(i + vec2(0.0, 1.0));
  float d = hash12(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}
float fbm(vec2 p) {
  float s = 0.0;
  float a = 0.5;
  mat2 r = mat2(0.8, -0.6, 0.6, 0.8);
  for (int i = 0; i < 5; i++) {
    s += a * vnoise(p);
    p = r * p * 2.03 + 17.1;
    a *= 0.5;
  }
  return s;
}
`;

// Uniforms de ambiente usados por todos os materiais.
export const ENV_UNIFORMS = /* glsl */ `
uniform vec3 u_sunDir;      // direção para o sol
uniform vec3 u_moonDir;     // direção para a lua
uniform vec3 u_sunColor;    // cor e intensidade da luz direta
uniform vec3 u_ambient;     // luz ambiente do céu
uniform float u_dayFactor;  // 0 noite, 1 dia
uniform float u_storm;      // 0 tempo bom, 1 tempestade
uniform float u_time;
uniform float u_lightning;  // clarão de relâmpago
uniform vec2 u_windDir;
uniform vec3 u_cameraPos;
uniform float u_exposure;
uniform float u_fogDensity;
uniform vec3 u_lampPos;      // lâmpada do farol
uniform vec3 u_beamDir;      // direção horizontal do facho
uniform float u_beamPower;   // 0 de dia, 1 de noite
`;

export const SKY = /* glsl */ `
float cloudCover(vec3 dir) {
  if (dir.y <= 0.0) return 0.0;
  vec2 p = dir.xz / (dir.y + 0.12) * 1.3 + u_windDir * u_time * 0.004;
  float n = fbm(p) * 0.65 + fbm(p * 3.1 + 4.0) * 0.35;
  float cover = mix(0.38, 0.95, u_storm);
  return smoothstep(1.0 - cover, 1.0 - cover + 0.35, n) * smoothstep(0.0, 0.18, dir.y);
}

vec3 skyGradient(vec3 dir) {
  float sunH = u_sunDir.y;
  float day = smoothstep(-0.12, 0.25, sunH);
  float twilight = smoothstep(-0.28, -0.02, sunH) * (1.0 - smoothstep(0.02, 0.4, sunH));
  float y = max(dir.y, 0.0);
  vec3 zenith = mix(vec3(0.004, 0.009, 0.025), vec3(0.16, 0.36, 0.78), day);
  vec3 horizon = mix(vec3(0.02, 0.035, 0.07), vec3(0.6, 0.74, 0.9), day);
  float g = pow(1.0 - y, 5.0);
  vec3 col = mix(zenith, horizon, g);
  float sd = max(dot(dir, u_sunDir), 0.0);
  vec3 sunset = vec3(1.0, 0.42, 0.14);
  col += sunset * twilight * (pow(sd, 5.0) * 1.2 + 0.35 * g);
  col += vec3(1.0, 0.85, 0.6) * day * pow(sd, 24.0) * 0.35;
  return col;
}

vec3 skyColor(vec3 dir, float sunDisk) {
  dir = normalize(dir);
  vec3 d = vec3(dir.x, max(dir.y, 0.0), dir.z);
  vec3 col = skyGradient(d);
  float night = 1.0 - smoothstep(-0.2, 0.05, u_sunDir.y);
  float clouds = cloudCover(dir);

  // Estrelas
  if (night > 0.0 && dir.y > 0.0) {
    vec3 sp = floor(dir * 420.0);
    float s = hash13(sp);
    float twinkle = 0.6 + 0.4 * sin(u_time * 3.0 + s * 80.0);
    col += vec3(0.9, 0.95, 1.0) * step(0.9975, s) * twinkle * night * (1.0 - clouds) * 1.5 * smoothstep(0.0, 0.2, dir.y);
  }

  // Lua
  float md = dot(dir, u_moonDir);
  float moon = smoothstep(0.99955, 0.9997, md);
  col += vec3(0.9, 0.92, 1.0) * moon * 2.0 * night * (1.0 - clouds * 0.9);
  col += vec3(0.25, 0.3, 0.45) * pow(max(md, 0.0), 200.0) * night * 0.6;

  // Sol
  float sd = dot(dir, u_sunDir);
  float sun = smoothstep(0.9996, 0.99985, sd) * sunDisk;
  col += u_sunColor * sun * 12.0 * (1.0 - clouds);

  // Nuvens iluminadas pelo sol (ou pela lua à noite)
  if (clouds > 0.0) {
    float day = smoothstep(-0.12, 0.25, u_sunDir.y);
    float lit = pow(max(dot(dir, u_sunDir), 0.0), 3.0);
    vec3 cloudCol = mix(vec3(0.02, 0.025, 0.04), vec3(0.95, 0.96, 1.0), day);
    cloudCol += vec3(1.0, 0.5, 0.25) * lit * (1.0 - day) * smoothstep(-0.25, 0.0, u_sunDir.y) * 0.9;
    cloudCol = mix(cloudCol, cloudCol * vec3(0.38, 0.4, 0.44), u_storm);
    col = mix(col, cloudCol, clouds * 0.92);
  }

  // Céu fechado na tempestade
  float lum = dot(col, vec3(0.299, 0.587, 0.114));
  col = mix(col, vec3(lum) * vec3(0.75, 0.8, 0.88), u_storm * 0.65);
  col += vec3(0.75, 0.8, 1.0) * u_lightning * (0.25 + 0.75 * clouds);
  return col;
}

vec3 applyFog(vec3 col, vec3 worldPos) {
  vec3 v = worldPos - u_cameraPos;
  float dist = length(v);
  vec3 dir = v / max(dist, 1e-4);
  float fog = 1.0 - exp(-dist * u_fogDensity);
  vec3 fogCol = skyGradient(vec3(dir.x, 0.02, dir.z));
  float lum = dot(fogCol, vec3(0.299, 0.587, 0.114));
  fogCol = mix(fogCol, vec3(lum) * vec3(0.75, 0.8, 0.88), u_storm * 0.7);
  fogCol += vec3(0.6, 0.65, 0.8) * u_lightning * 0.4;
  return mix(col, fogCol, fog);
}

// Luz do farol: um facho que gira e ilumina o que estiver na frente dele.
vec3 lighthouseLight(vec3 worldPos, vec3 n) {
  if (u_beamPower <= 0.0) return vec3(0.0);
  vec3 toP = worldPos - u_lampPos;
  float dist = length(toP);
  vec3 dir = toP / max(dist, 1e-3);
  vec2 hdir = normalize(dir.xz + 1e-5);
  float a = max(dot(hdir, u_beamDir.xz), max(dot(hdir, -u_beamDir.xz), 0.0));
  float beam = pow(a, 260.0);
  float falloff = 1.0 / (1.0 + dist * dist * 0.00002);
  float ndl = max(dot(n, -dir), 0.0) * 0.7 + 0.3;
  return vec3(1.0, 0.88, 0.62) * beam * falloff * ndl * u_beamPower * 2.5;
}

vec3 tonemap(vec3 c) {
  c *= u_exposure;
  // ACES (aproximação de Narkowicz)
  c = clamp((c * (2.51 * c + 0.03)) / (c * (2.43 * c + 0.59) + 0.14), 0.0, 1.0);
  return pow(c, vec3(1.0 / 2.2));
}
`;

// Ondas que chegam à praia: ficam mais altas no raso, inclinam e quebram.
export const SHORE = /* glsl */ `
uniform sampler2D u_terrainData; // r: altura, g: distância até a costa, ba: direção para o mar
uniform float u_terrainExtent;
uniform float u_shoreAmp;

vec4 terrainSample(vec2 xz) {
  vec2 uv = xz / u_terrainExtent + 0.5;
  if (any(lessThan(uv, vec2(0.0))) || any(greaterThan(uv, vec2(1.0)))) {
    return vec4(-60.0, 2000.0, normalize(xz + 1e-3));
  }
  return texture(u_terrainData, uv);
}

float shorePhase(float d) {
  return 6.2831853 * pow(max(d, 0.0) + 2.0, 0.78) / 9.0;
}

// Retorna (deslocamento x, altura, deslocamento z, espuma).
vec4 shoreWave(vec2 xz, float t) {
  vec4 ter = terrainSample(xz);
  float d = ter.g;
  if (d > 190.0 || d < -12.0) return vec4(0.0);
  vec2 toShore = -normalize(ter.ba + 1e-5);
  float phase = shorePhase(d) + t * 1.15;
  // Variação ao longo da costa para as ondas não parecerem anéis perfeitos.
  float along = vnoise(xz * 0.012 + vec2(t * 0.015, 0.0));
  float set = 0.55 + 0.45 * sin(t * 0.21 + along * 6.0);
  float grow = 1.0 + 1.4 * (1.0 - smoothstep(0.0, 70.0, d));
  float breakZone = smoothstep(-6.0, 9.0, d);
  float far = 1.0 - smoothstep(110.0, 185.0, d);
  float amp = u_shoreAmp * grow * breakZone * far * set * (0.6 + 0.8 * along);
  float s = 0.5 + 0.5 * sin(phase);
  float crest = pow(s, 3.0);
  float h = amp * (crest * 2.0 - 0.5);
  // A crista se inclina para a praia antes de quebrar.
  float lean = amp * 0.9 * pow(s, 5.0) * (1.0 - smoothstep(5.0, 40.0, d));
  vec2 disp = toShore * lean;
  float foam = smoothstep(0.7, 0.98, s) * (1.0 - smoothstep(3.0, 26.0, d)) * set;
  foam += (1.0 - smoothstep(-3.0, 4.0, d)) * 0.6;
  return vec4(disp.x, h, disp.y, clamp(foam, 0.0, 1.0));
}
`;
