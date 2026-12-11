// Trechos de GLSL compartilhados: ruído, céu, neblina, sombras e ondas na costa.
// Todos os materiais trabalham em luz linear (HDR); a exposição, o brilho
// (bloom), o tonemapping e o antisserrilhado ficam no pós-processo.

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
vec2 hash22(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.xx + p3.yz) * p3.zy);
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
// Rajadas de vento: manchas de ruído que andam pelo mapa na direção do
// vento, mais umas faixas regulares. 0 é calmaria, 1 o meio da rajada. A
// grama, o chão gramado de longe, os coqueiros, as copas e as roupas no
// varal leem o mesmo campo, então a rajada atravessa tudo junto.
float windGust(vec2 xz, float t, vec2 dir, float speed) {
  vec2 q = xz * 0.012 - dir * t * (0.05 + speed * 0.008);
  float g = vnoise(q) * 0.7 + vnoise(q * 2.1 + 7.0) * 0.3;
  float band = sin(dot(xz, dir) * 0.09 - t * (1.1 + speed * 0.1)) * 0.5 + 0.5;
  return clamp(smoothstep(0.35, 0.75, g) * 0.8 + band * 0.2, 0.0, 1.0);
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
float fbm3(vec2 p) {
  float s = 0.0;
  float a = 0.5;
  mat2 r = mat2(0.8, -0.6, 0.6, 0.8);
  for (int i = 0; i < 3; i++) {
    s += a * vnoise(p);
    p = r * p * 2.03 + 17.1;
    a *= 0.5;
  }
  return s / 0.875;
}
`;

// Uniforms de ambiente usados por todos os materiais.
export const ENV_UNIFORMS = /* glsl */ `
uniform vec3 u_sunDir;      // direção para o sol
uniform vec3 u_moonDir;     // direção para a lua
uniform vec3 u_sunColor;    // cor e intensidade da luz direta
uniform vec3 u_ambient;     // luz ambiente do céu
uniform float u_dayFactor;  // 0 noite, 1 dia
uniform float u_night;      // 0 de dia, 1 de noite (luzes acesas)
uniform float u_storm;      // 0 tempo bom, 1 tempestade
uniform float u_rain;       // 0 sem chuva, 1 chuva forte
uniform float u_time;
uniform float u_lightning;  // clarão de relâmpago
uniform vec2 u_windDir;
uniform float u_windSpeed;
uniform vec3 u_cameraPos;
uniform float u_fogDensity;
uniform vec3 u_lampPos;      // lâmpada do farol
uniform vec3 u_beamDir;      // direção horizontal do facho
uniform float u_beamPower;   // 0 de dia, 1 de noite
uniform vec4 u_lamps[24];    // postes acesos mais perto da câmera: posição e força
`;

export const SKY = /* glsl */ `
float cloudCover(vec3 dir) {
  if (dir.y <= 0.0) return 0.0;
  vec2 p = dir.xz / (dir.y + 0.12) * 1.3 + u_windDir * u_time * 0.004;
  float n = fbm(p) * 0.65 + fbm(p * 3.1 + 4.0) * 0.35;
  float cover = mix(0.38, 0.95, u_storm);
  return smoothstep(1.0 - cover, 1.0 - cover + 0.35, n) * smoothstep(0.0, 0.18, dir.y);
}

uniform sampler2D u_skyLut; // atmosfera física deste quadro (veja SKYLUT_FS)

vec3 skyGradient(vec3 dir) {
  float y = clamp(dir.y, 0.0, 1.0);
  vec2 h = dir.xz;
  vec2 sh = u_sunDir.xz;
  float lh = length(h);
  float ls = length(sh);
  float c = (lh > 1e-4 && ls > 1e-4) ? dot(h / lh, sh / ls) : 1.0;
  float phi = acos(clamp(c, -1.0, 1.0)) / 3.14159265;
  float v = sqrt(asin(y) / 1.5707963);
  vec3 col = texture(u_skyLut, vec2(phi, v)).rgb;
  // Noite: um céu escuro e azulado (luar e brilho do ar), que a física sozinha não dá.
  float day = smoothstep(-0.12, 0.25, u_sunDir.y);
  float g = pow(1.0 - y, 5.0);
  col += mix(vec3(0.004, 0.009, 0.025), vec3(0.02, 0.035, 0.07), g) * (1.0 - day);
  return col;
}

// Céu numa direção. clouds: cobertura das nuvens planas (0 quando as
// nuvens volumétricas são desenhadas por cima).
vec3 skyBase(vec3 dir, float sunDisk, float clouds) {
  dir = normalize(dir);
  vec3 d = vec3(dir.x, max(dir.y, 0.0), dir.z);
  vec3 col = skyGradient(d);
  float night = 1.0 - smoothstep(-0.2, 0.05, u_sunDir.y);

  // Céu noturno: Via Láctea e estrelas de brilhos e cores diferentes.
  if (night > 0.0 && dir.y > 0.0) {
    float clear = night * (1.0 - clouds) * smoothstep(0.0, 0.25, dir.y);
    // Via Láctea: uma faixa num grande círculo inclinado, com nuvens de poeira escura.
    vec3 gal = normalize(vec3(0.42, 0.55, 0.72));
    float band = exp(-pow(dot(dir, gal) / 0.2, 2.0));
    vec2 gp = vec2(atan(dir.z, dir.x) * 3.0, dot(dir, gal) * 9.0);
    float dust = smoothstep(0.38, 0.72, fbm(gp * 1.7 + 3.0));
    float glow = band * (0.55 + 0.45 * fbm(gp * 0.9)) * (1.0 - dust * 0.75);
    col += vec3(0.11, 0.1, 0.13) * glow * clear * 0.35;
    // estrelas: muitas fracas, poucas fortes; na faixa há mais
    vec3 sp = floor(dir * 520.0);
    float s = hash13(sp);
    float s2 = hash13(sp + 17.0);
    float limit = 0.9965 - band * 0.004;
    float mag = smoothstep(limit, 1.0, s);
    vec3 starCol = mix(vec3(1.0, 0.78, 0.6), vec3(0.75, 0.85, 1.0), s2);
    // cintila mais perto do horizonte, onde a luz atravessa mais ar
    float twinkle = 1.0 - (0.25 + 0.5 * (1.0 - dir.y)) * (0.5 + 0.5 * sin(u_time * (2.0 + 4.0 * s2) + s * 90.0));
    col += starCol * pow(mag, 1.6) * twinkle * clear * 4.0;
  }

  // Lua: disco com fase (lado aceso voltado para o sol), mares escuros e borda
  // mais apagada, mais o halo em volta.
  float md = dot(dir, u_moonDir);
  if (md > 0.9994) {
    vec3 right = normalize(cross(u_moonDir, vec3(0.0, 1.0, 0.0)));
    vec3 upv = cross(right, u_moonDir);
    vec2 lp = vec2(dot(dir, right), dot(dir, upv)) / 0.0285;
    float r2 = dot(lp, lp);
    if (r2 < 1.0) {
      float z = sqrt(1.0 - r2);
      vec3 n = right * lp.x + upv * lp.y - u_moonDir * z;
      float lit = smoothstep(-0.05, 0.12, dot(n, u_sunDir));
      float maria = 0.72 + 0.28 * smoothstep(0.35, 0.6, fbm(lp * 2.2 + 11.0));
      float edge = smoothstep(1.0, 0.96, r2);
      float limb = 0.75 + 0.25 * z;
      vec3 moonCol = vec3(0.9, 0.92, 1.0) * maria * limb * (0.04 + 0.96 * lit) * 2.2;
      col = mix(col, col + moonCol * night, edge * (1.0 - clouds * 0.9));
    }
  }
  col += vec3(0.25, 0.3, 0.45) * pow(max(md, 0.0), 200.0) * night * 0.6;
  col += vec3(0.4, 0.42, 0.5) * pow(max(md, 0.0), 4000.0) * night * 0.5 * (1.0 - clouds * 0.6);

  // Sol
  float sd = dot(dir, u_sunDir);
  float sun = smoothstep(0.9996, 0.99985, sd) * sunDisk;
  col += u_sunColor * sun * 14.0 * (1.0 - clouds);

  // Arco-íris: com chuva e o sol atrás de quem olha. O primário fica a 42° do
  // ponto oposto ao sol (vermelho por fora); o secundário, a 51°, mais fraco e
  // com as cores trocadas. Entre os dois o céu fica um pouco mais escuro.
  if (u_rain > 0.05 && u_sunDir.y > -0.02 && dir.y > -0.05) {
    float ang = degrees(acos(clamp(dot(dir, -u_sunDir), -1.0, 1.0)));
    vec3 bow = vec3(0.0);
    bow += vec3(1.0, 0.25, 0.1) * exp(-pow((ang - 42.2) / 0.6, 2.0));
    bow += vec3(0.95, 0.75, 0.1) * exp(-pow((ang - 41.4) / 0.6, 2.0));
    bow += vec3(0.2, 0.9, 0.25) * exp(-pow((ang - 40.7) / 0.6, 2.0));
    bow += vec3(0.15, 0.35, 1.0) * exp(-pow((ang - 40.0) / 0.6, 2.0));
    bow += vec3(0.45, 0.15, 0.8) * exp(-pow((ang - 39.4) / 0.6, 2.0)) * 0.7;
    vec3 bow2 = vec3(1.0, 0.25, 0.1) * exp(-pow((ang - 50.4) / 0.9, 2.0))
              + vec3(0.2, 0.9, 0.25) * exp(-pow((ang - 51.6) / 0.9, 2.0))
              + vec3(0.15, 0.35, 1.0) * exp(-pow((ang - 52.8) / 0.9, 2.0));
    float dark = smoothstep(41.0, 43.0, ang) * smoothstep(51.0, 49.0, ang);
    float rainLit = smoothstep(0.05, 0.4, u_rain) * (1.0 - u_storm * 0.6) * (1.0 - clouds * 0.7);
    vec3 sunLight = u_sunColor * smoothstep(-0.02, 0.08, u_sunDir.y);
    col = col * (1.0 - dark * 0.18 * rainLit) + (bow + bow2 * 0.4) * sunLight * 0.3 * rainLit * smoothstep(-0.05, 0.05, dir.y);
  }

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

vec3 skyColor(vec3 dir, float sunDisk) {
  return skyBase(dir, sunDisk, cloudCover(normalize(dir)));
}

// Céu barato para reflexos borrados (especular do ambiente): só o degradê,
// acinzentado na tempestade, sem nuvens, estrelas nem sol.
vec3 skyEnv(vec3 dir) {
  vec3 col = skyGradient(vec3(dir.x, max(dir.y, 0.0), dir.z));
  float lum = dot(col, vec3(0.299, 0.587, 0.114));
  return mix(col, vec3(lum) * vec3(0.75, 0.8, 0.88), u_storm * 0.65);
}

vec3 fogColor(vec3 dir) {
  vec3 fogCol = skyGradient(vec3(dir.x, clamp(dir.y, 0.02, 1.0), dir.z));
  float lum = dot(fogCol, vec3(0.299, 0.587, 0.114));
  fogCol = mix(fogCol, vec3(lum) * vec3(0.75, 0.8, 0.88), u_storm * 0.7);
  // contra o sol baixo o horizonte fica muito claro: segura para a neblina não lavar a ilha
  float peak = max(max(fogCol.r, fogCol.g), fogCol.b);
  fogCol *= peak > 1.8 ? 1.8 / peak * (1.0 + log(peak / 1.8) * 0.3) : 1.0;
  // Na chuva a neblina fica mais clara e acinzentada (cortina de chuva ao longe).
  fogCol = mix(fogCol, vec3(lum * 1.1) * vec3(0.8, 0.84, 0.9), u_rain * 0.35);
  fogCol += vec3(0.6, 0.65, 0.8) * u_lightning * 0.4;
  return fogCol;
}

vec3 applyFog(vec3 col, vec3 worldPos) {
  vec3 v = worldPos - u_cameraPos;
  float dist = length(v);
  vec3 dir = v / max(dist, 1e-4);
  // Neblina mais densa perto do mar (decai com a altura).
  float heightFalloff = exp(-max(worldPos.y, 0.0) * 0.004);
  float fog = 1.0 - exp(-dist * u_fogDensity * mix(0.6, 1.0, heightFalloff));
  return mix(col, fogColor(dir), fog);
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

// GGX para as lâmpadas (o ggxSpec dos materiais vem depois neste arquivo).
float lampSpec(vec3 N, vec3 V, vec3 L, float rough, float f0) {
  vec3 H = normalize(V + L);
  float ndl = max(dot(N, L), 0.0);
  float ndv = max(dot(N, V), 1e-3);
  float ndh = max(dot(N, H), 0.0);
  float a2 = rough * rough * rough * rough;
  float d = ndh * ndh * (a2 - 1.0) + 1.0;
  float k = rough * rough * 0.5;
  float vis = 1.0 / ((ndl * (1.0 - k) + k) * (ndv * (1.0 - k) + k));
  float F = f0 + (1.0 - f0) * pow(1.0 - max(dot(V, H), 0.0), 5.0);
  return min(a2 / (3.14159265 * d * d) * vis * F * 0.25 * ndl, 8.0);
}
// Postes da vila à noite: luzes pontuais com queda pelo inverso do quadrado e
// uma janela suave no raio de 18 m, como nos motores atuais. A cúpula da
// luminária joga a luz para baixo. O brilho GGX faz o reflexo alongado das
// lâmpadas no chão molhado. Devolve a luz já multiplicada pela cor da
// superfície (albedo) mais o brilho.
vec3 streetLights(vec3 p, vec3 N, vec3 V, float rough, vec3 albedo) {
  if (u_night <= 0.01) return vec3(0.0);
  vec3 sum = vec3(0.0);
  for (int i = 0; i < 24; i++) {
    vec4 L = u_lamps[i];
    if (L.w <= 0.0) continue;
    vec3 d = L.xyz - p;
    float d2 = dot(d, d);
    if (d2 > 324.0) continue;
    vec3 l = d * inversesqrt(max(d2, 1e-4));
    float win = 1.0 - (d2 * d2) / (324.0 * 324.0);
    float att = win * win / (d2 + 1.0);
    float down = mix(0.12, 1.0, smoothstep(-0.25, 0.35, l.y));
    vec3 rad = vec3(1.0, 0.68, 0.38) * 9.0 * L.w * att * down;
    sum += rad * (albedo * max(dot(N, l), 0.0) + lampSpec(N, V, l, rough, 0.04));
  }
  return sum * u_night;
}
// Reflexo das lâmpadas na água: sem janela de raio, porque o ponto da água
// que espelha a lâmpada pode estar longe dela. Faixas douradas que tremem
// com as ondas, como no cais à noite.
vec3 lampGlints(vec3 p, vec3 N, vec3 V) {
  if (u_night <= 0.01) return vec3(0.0);
  vec3 sum = vec3(0.0);
  for (int i = 0; i < 24; i++) {
    vec4 L = u_lamps[i];
    if (L.w <= 0.0) continue;
    vec3 d = L.xyz - p;
    float d2 = dot(d, d);
    if (d2 > 40000.0) continue;
    vec3 l = d * inversesqrt(max(d2, 1e-4));
    sum += vec3(1.0, 0.68, 0.38) * 9.0 * L.w / (d2 + 1.0) * lampSpec(N, V, l, 0.14, 0.02);
  }
  return sum * u_night;
}
`;

// Sombras do sol a partir do mapa de profundidade, com filtro em disco.
export const SHADOW = /* glsl */ `
uniform highp sampler2DShadow u_shadowMap;
uniform mat4 u_lightViewProj;
uniform float u_shadowOn;
uniform float u_shadowSize;
// Cascata de perto: um segundo mapa de sombras que cobre só 180 m em volta
// do ponto que a câmera olha, sete vezes mais fino que o mapa da ilha toda.
uniform highp sampler2DShadow u_shadowNear;
uniform mat4 u_nearViewProj;
uniform float u_nearOn;

// 12 amostras num disco de Vogel girado por um ruído de gradiente por pixel
// (o mesmo truque dos motores atuais): a borda da sombra fica macia e sem os
// degraus quadrados do filtro em grade. Cada amostra já compara 2×2 no
// hardware. radius é o raio do disco em texels.
float shadowDisk(highp sampler2DShadow map, vec3 s, float radius, float bias) {
  float texel = 1.0 / u_shadowSize;
  float rot = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) * 6.2831853;
  float cr = cos(rot), sr = sin(rot);
  float sum = 0.0;
  for (int i = 0; i < 12; i++) {
    float r = sqrt((float(i) + 0.5) / 12.0) * radius;
    float a = float(i) * 2.3999632;
    vec2 o = vec2(cos(a), sin(a)) * r;
    o = vec2(o.x * cr - o.y * sr, o.x * sr + o.y * cr);
    sum += texture(map, vec3(s.xy + o * texel, s.z - bias));
  }
  return sum / 12.0;
}

float sunShadow(vec3 p, vec3 n) {
  if (u_shadowOn < 0.5) return 1.0;
  float nearW = 0.0, nearS = 1.0;
  if (u_nearOn > 0.5) {
    vec4 ln = u_nearViewProj * vec4(p + n * 0.1, 1.0);
    vec3 sn = ln.xyz / ln.w * 0.5 + 0.5;
    vec2 en = min(sn.xy, 1.0 - sn.xy);
    nearW = smoothstep(0.0, 0.12, min(en.x, en.y)) * step(sn.z, 1.0);
    if (nearW > 0.0) nearS = shadowDisk(u_shadowNear, sn, 2.4, 0.00012);
    if (nearW >= 1.0) return nearS;
  }
  vec4 lp = u_lightViewProj * vec4(p + n * 0.35, 1.0);
  vec3 s = lp.xyz / lp.w * 0.5 + 0.5;
  float far = 1.0;
  if (s.x > 0.0 && s.y > 0.0 && s.x < 1.0 && s.y < 1.0 && s.z < 1.0) {
    // Perto da borda do mapa de sombras a sombra some aos poucos, sem corte reto.
    vec2 e = min(s.xy, 1.0 - s.xy);
    far = mix(1.0, shadowDisk(u_shadowMap, s, 1.9, 0.0004), smoothstep(0.0, 0.04, min(e.x, e.y)));
  }
  return mix(far, nearS, nearW);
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

// Amostras das três escalas de ondas (FFT).
export const OCEAN_SAMPLERS = /* glsl */ `
uniform sampler2D u_disp0;
uniform sampler2D u_disp1;
uniform sampler2D u_disp2;
uniform sampler2D u_deriv0;
uniform sampler2D u_deriv1;
uniform sampler2D u_deriv2;
uniform vec3 u_lengths;
uniform float u_waveScale;

// Força do mar aberto: no raso ele perde força e as ondas da costa assumem.
float openSea(float terrainHeight) {
  return mix(0.25, 1.0, smoothstep(0.0, 14.0, max(-terrainHeight, 0.0)));
}

// Altura aproximada da superfície num ponto (para os barcos boiarem).
float seaHeight(vec2 xz) {
  vec4 ter = terrainSample(xz);
  float h = texture(u_disp0, xz / u_lengths.x).y + texture(u_disp1, xz / u_lengths.y).y;
  return h * u_waveScale * openSea(ter.r) + shoreWave(xz, u_time).y;
}
`;

// Fotos de materiais (pilhas de texturas) e mapa de relevo.
// Camadas: 0 grama, 1 areia, 2 rocha, 3 calçada, 4 terra, 5 reboco,
// 6 telhado, 7 madeira, 8 casca, 9 tecido, 10 muro (ver src/textures.js).
export const MATERIAL_TEXTURES = /* glsl */ `
uniform highp sampler2DArray u_matColor;
uniform highp sampler2DArray u_matNormal;
uniform highp sampler2DArray u_matExtra; // r: altura, g: oclusão, b: rugosidade
uniform int u_texBits;
uniform int u_pomSteps;    // passos do relevo com parallax (0 desliga)
uniform float u_pomDist;   // até que distância da câmera usa o parallax
uniform vec3 u_texAvg[11];

bool texOn(int layer) { return (u_texBits & (1 << layer)) != 0; }
bool normOn(int layer) { return (u_texBits & (1 << (layer + 16))) != 0; }

vec3 texColor(int layer, vec2 uv) {
  return texture(u_matColor, vec3(uv, float(layer))).rgb;
}
// Mesma foto em duas escalas misturadas, para a repetição não aparecer de longe.
vec3 texColorNoTile(int layer, vec2 uv) {
  vec3 a = texture(u_matColor, vec3(uv, float(layer))).rgb;
  vec2 uv2 = mat2(0.8, -0.6, 0.6, 0.8) * uv * 0.21 + 0.37;
  float lb = dot(texture(u_matColor, vec3(uv2, float(layer))).rgb, vec3(0.333));
  float avg = max(dot(u_texAvg[layer], vec3(0.333)), 0.02);
  return a * clamp(mix(1.0, lb / avg, 0.6), 0.55, 1.6);
}
// Foto usada como "detalhe" sobre uma cor (paredes pintadas, cascos).
vec3 texTint(int layer, vec2 uv, vec3 color) {
  return color * texColor(layer, uv) / max(u_texAvg[layer], vec3(0.02));
}
// Relevo no espaço da superfície (x, y) e força (z).
vec3 texNormal(int layer, vec2 uv) {
  if (!normOn(layer)) return vec3(0.0, 0.0, 1.0);
  return texture(u_matNormal, vec3(uv, float(layer))).xyz * 2.0 - 1.0;
}
// Aplica o relevo usando as derivadas da tela (funciona com qualquer uv).
vec3 perturbNormal(vec3 N, vec3 p, vec2 uv, vec3 tn, float strength) {
  vec3 dp1 = dFdx(p);
  vec3 dp2 = dFdy(p);
  vec2 duv1 = dFdx(uv);
  vec2 duv2 = dFdy(uv);
  vec3 dp2perp = cross(dp2, N);
  vec3 dp1perp = cross(N, dp1);
  vec3 T = dp2perp * duv1.x + dp1perp * duv2.x;
  vec3 B = dp2perp * duv1.y + dp1perp * duv2.y;
  float invmax = inversesqrt(max(max(dot(T, T), dot(B, B)), 1e-20));
  tn.xy *= strength;
  return normalize(mat3(T * invmax, B * invmax, N) * tn);
}
// uv de projeção plana pelo eixo dominante da normal (para peças sem uv próprio).
vec2 planarUV(vec3 p, vec3 n) {
  vec3 a = abs(n);
  if (a.y > max(a.x, a.z)) return p.xz;
  return a.x > a.z ? p.zy : p.xy;
}
// Relevo para o chão, mapeado de cima (x, z).
vec3 groundNormal(vec3 N, vec3 tn, float strength) {
  vec3 T = normalize(vec3(1.0, 0.0, 0.0) - N * N.x);
  vec3 B = cross(T, N);
  tn.xy *= strength;
  return normalize(T * tn.x + B * tn.y + N * tn.z);
}

// ---- Versões com derivadas explícitas (depois do parallax o uv "pula" e a
// placa de vídeo erraria a redução da textura nas bordas).
vec3 texColorG(int layer, vec2 uv, vec2 dx, vec2 dy) {
  return textureGrad(u_matColor, vec3(uv, float(layer)), dx, dy).rgb;
}
vec3 texColorNoTileG(int layer, vec2 uv, vec2 dx, vec2 dy) {
  vec3 a = texColorG(layer, uv, dx, dy);
  mat2 r = mat2(0.8, -0.6, 0.6, 0.8) * 0.21;
  float lb = dot(texColorG(layer, r * uv + 0.37, r * dx, r * dy), vec3(0.333));
  float avg = max(dot(u_texAvg[layer], vec3(0.333)), 0.02);
  return a * clamp(mix(1.0, lb / avg, 0.6), 0.55, 1.6);
}
vec3 texNormalG(int layer, vec2 uv, vec2 dx, vec2 dy) {
  if (!normOn(layer)) return vec3(0.0, 0.0, 1.0);
  return textureGrad(u_matNormal, vec3(uv, float(layer)), dx, dy).xyz * 2.0 - 1.0;
}
vec3 texExtraG(int layer, vec2 uv, vec2 dx, vec2 dy) {
  return textureGrad(u_matExtra, vec3(uv, float(layer)), dx, dy).rgb;
}

// Parallax occlusion mapping: anda pelo mapa de altura na direção da câmera
// até "bater" no relevo e devolve o uv do ponto que o olho realmente vê.
// viewTS é a direção da câmera no espaço da textura (x: u, y: v, z: para fora);
// depth é a profundidade máxima do relevo em unidades de uv.
vec2 parallaxUV(int layer, vec2 uv, vec3 viewTS, float depth, int steps, vec2 dx, vec2 dy) {
  if (steps <= 0 || depth <= 0.0) return uv;
  // Olhando de lado precisa de mais passos.
  float n = mix(float(steps), float(steps) * 0.4, clamp(viewTS.z, 0.0, 1.0));
  float stepDepth = 1.0 / n;
  vec2 delta = viewTS.xy / max(viewTS.z, 0.2) * depth / n;
  vec2 cur = uv;
  float layerDepth = 0.0;
  float mapDepth = 1.0 - texExtraG(layer, cur, dx, dy).r;
  for (int i = 0; i < 64; i++) {
    if (float(i) >= n || layerDepth >= mapDepth) break;
    cur -= delta;
    layerDepth += stepDepth;
    mapDepth = 1.0 - texExtraG(layer, cur, dx, dy).r;
  }
  // Refina entre o último passo acima e o primeiro abaixo da superfície.
  vec2 prev = cur + delta;
  float after = mapDepth - layerDepth;
  float before = (1.0 - texExtraG(layer, prev, dx, dy).r) - (layerDepth - stepDepth);
  float w = after / min(after - before, -1e-4);
  return mix(cur, prev, clamp(w, 0.0, 1.0));
}

// Sombra que o próprio relevo faz (uma pedra sobre a outra), na direção do sol.
float parallaxShadow(int layer, vec2 uv, vec3 lightTS, float depth, vec2 dx, vec2 dy) {
  if (lightTS.z <= 0.0) return 0.0;
  float h0 = texExtraG(layer, uv, dx, dy).r;
  float lit = 1.0;
  for (int i = 1; i <= 6; i++) {
    float hr = h0 + (1.0 - h0) * float(i) / 6.0;
    vec2 p = uv + lightTS.xy / max(lightTS.z, 0.15) * depth * (hr - h0);
    float hs = texExtraG(layer, p, dx, dy).r;
    lit = min(lit, 1.0 - clamp((hs - hr) * 6.0 * (1.0 - float(i) / 7.0), 0.0, 1.0));
  }
  return lit;
}

// Base da superfície tirada das derivadas da tela (serve para qualquer uv).
mat3 cotangentFrame(vec3 N, vec3 p, vec2 uv) {
  vec3 dp1 = dFdx(p);
  vec3 dp2 = dFdy(p);
  vec2 duv1 = dFdx(uv);
  vec2 duv2 = dFdy(uv);
  vec3 dp2perp = cross(dp2, N);
  vec3 dp1perp = cross(N, dp1);
  vec3 T = dp2perp * duv1.x + dp1perp * duv2.x;
  vec3 B = dp2perp * duv1.y + dp1perp * duv2.y;
  float invmax = inversesqrt(max(max(dot(T, T), dot(B, B)), 1e-20));
  return mat3(T * invmax, B * invmax, N);
}

// Superfície de uma foto com relevo numa peça (parede, telhado, madeira...).
struct Relief {
  vec2 uv;      // uv já deslocado pelo parallax
  vec2 dx;
  vec2 dy;
  mat3 tbn;
  vec3 ex;      // altura, oclusão, rugosidade
  float shadow; // sombra do próprio relevo
};

Relief relief(int layer, vec2 uv, vec3 N, vec3 p, vec3 V, float depth, float fade) {
  Relief r;
  r.dx = dFdx(uv);
  r.dy = dFdy(uv);
  r.tbn = cotangentFrame(N, p, uv);
  r.uv = uv;
  r.shadow = 1.0;
  if (u_pomSteps > 0 && fade > 0.001) {
    vec3 T = normalize(r.tbn[0]);
    vec3 B = normalize(r.tbn[1]);
    vec3 vts = vec3(dot(V, T), dot(V, B), dot(V, N));
    r.uv = parallaxUV(layer, uv, vts, depth * fade, u_pomSteps, r.dx, r.dy);
    vec3 lts = vec3(dot(u_sunDir, T), dot(u_sunDir, B), dot(u_sunDir, N));
    r.shadow = mix(1.0, parallaxShadow(layer, r.uv, lts, depth * fade, r.dx, r.dy), fade);
  }
  r.ex = texExtraG(layer, r.uv, r.dx, r.dy);
  return r;
}
vec3 reliefTint(int layer, Relief r, vec3 color) {
  return color * texColorG(layer, r.uv, r.dx, r.dy) / max(u_texAvg[layer], vec3(0.02));
}
vec3 reliefNormal(int layer, Relief r, float strength) {
  vec3 tn = texNormalG(layer, r.uv, r.dx, r.dy);
  tn.xy *= strength;
  return normalize(r.tbn * tn);
}
// Brilho do sol no modelo GGX: rough 0 é espelho, 1 é fosco. Já inclui N·L.
float ggxSpec(vec3 N, vec3 V, vec3 L, float rough, float f0) {
  vec3 H = normalize(V + L);
  float ndl = max(dot(N, L), 0.0);
  float ndv = max(dot(N, V), 1e-3);
  float ndh = max(dot(N, H), 0.0);
  float a = rough * rough;
  float a2 = a * a;
  float d = ndh * ndh * (a2 - 1.0) + 1.0;
  float D = a2 / (3.14159265 * d * d);
  float k = a * 0.5;
  float vis = 1.0 / ((ndl * (1.0 - k) + k) * (ndv * (1.0 - k) + k));
  float F = f0 + (1.0 - f0) * pow(1.0 - max(dot(V, H), 0.0), 5.0);
  return min(D * vis * F * 0.25 * ndl, 8.0);
}
// BRDF de ambiente pré-integrada (aproximação analítica de Karis para o
// "split-sum"): quanto do céu refletido chega ao olho, pela aspereza e pelo
// ângulo de visão. f0 é a refletância de frente (0,04 para não-metais).
float envBRDFApprox(float f0, float rough, float ndv) {
  const vec4 c0 = vec4(-1.0, -0.0275, -0.572, 0.022);
  const vec4 c1 = vec4(1.0, 0.0425, 1.04, -0.04);
  vec4 r = rough * c0 + c1;
  float a004 = min(r.x * r.x, exp2(-9.28 * ndv)) * r.x + r.y;
  vec2 AB = vec2(-1.04, 1.04) * a004 + r.zw;
  return f0 * AB.x + AB.y;
}
// Fundo das frestas mais escuro (complementa a oclusão do mapa).
float cavity(float h) {
  return mix(0.72, 1.0, smoothstep(0.0, 0.55, h));
}
`;

// Nuvens volumétricas: uma camada de 1500 m a 3400 m de altura, com forma
// tirada de um ruído 3D. Usado pelo céu, pelas sombras das nuvens no chão e
// no mar, e pelos raios de sol.
export const CLOUDS = /* glsl */ `
uniform highp sampler3D u_cloudNoise;
uniform float u_cloudOn;
uniform float u_cloudCoverage;

const float CLOUD_BOTTOM = 1500.0;
const float CLOUD_TOP = 3400.0;

float cloudRemap(float v, float a, float b, float c, float d) {
  return c + (v - a) / (b - a) * (d - c);
}

vec3 cloudOffset() {
  return vec3(u_windDir.x, 0.0, u_windDir.y) * u_time * (6.0 + u_windSpeed * 0.8);
}

// Densidade da nuvem num ponto (0 = céu limpo). detail liga a erosão fina.
float cloudDensity(vec3 p, bool detail) {
  float hf = (p.y - CLOUD_BOTTOM) / (CLOUD_TOP - CLOUD_BOTTOM);
  if (hf <= 0.0 || hf >= 1.0) return 0.0;
  vec3 q = p + cloudOffset();
  float base = texture(u_cloudNoise, q / 7000.0).r;
  // Base reta e topo arredondado (cúmulos); na tempestade a camada fica mais alta e cheia.
  float bottom = smoothstep(0.0, 0.12, hf);
  float top = 1.0 - smoothstep(mix(0.35, 0.75, u_storm), 1.0, hf);
  float big = texture(u_cloudNoise, q / 26000.0 + 0.3).b;
  float cov = clamp(u_cloudCoverage + (big - 0.5) * 0.35, 0.0, 1.0);
  float d = cloudRemap(base * bottom * top, 1.0 - cov, 1.0, 0.0, 1.0);
  if (d <= 0.0) return 0.0;
  if (detail) {
    float det = texture(u_cloudNoise, q / 1300.0 + vec3(0.0, u_time * 0.0015, 0.0)).g;
    d = cloudRemap(d, det * mix(0.45, 0.25, hf), 1.0, 0.0, 1.0);
  }
  return clamp(d, 0.0, 1.0);
}

// Quanto da luz do sol passa pelas nuvens até um ponto do chão ou do mar.
float cloudShadow(vec3 p) {
  if (u_cloudOn < 0.5 || u_sunDir.y <= 0.03) return 1.0;
  vec3 q = p + u_sunDir * ((2100.0 - p.y) / u_sunDir.y);
  float d = cloudDensity(q, false);
  return mix(0.25, 1.0, exp(-d * 5.0));
}
`;
