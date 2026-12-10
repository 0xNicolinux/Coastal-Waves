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

// Curva de tons usada no cinema e em jogos (ACES, ajuste de Stephen Hill).
vec3 aces(vec3 color) {
  const mat3 inputM = mat3(0.59719, 0.07600, 0.02840, 0.35458, 0.90834, 0.13383, 0.04823, 0.01566, 0.83777);
  const mat3 outputM = mat3(1.60475, -0.10208, -0.00327, -0.53108, 1.10813, -0.07276, -0.07367, -0.00605, 1.07602);
  vec3 v = inputM * color;
  vec3 a = v * (v + 0.0245786) - 0.000090537;
  vec3 b = v * (0.983729 * v + 0.4329510) + 0.238081;
  return clamp(outputM * (a / b), 0.0, 1.0);
}

float hash(vec2 p) {
  return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453);
}

void main() {
  vec3 hdr = (texture(u_scene, v_uv).rgb + texture(u_rays, v_uv).rgb * u_raysStrength) * u_exposure;
  hdr += texture(u_bloom, v_uv).rgb * u_bloomStrength;
  hdr *= u_tint;
  hdr *= 1.0 + u_lightning * 0.3;

  vec3 col = aces(hdr);
  // Saturação e contraste.
  float lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
  col = mix(vec3(lum), col, u_saturation);
  col = clamp((col - 0.5) * u_contrast + 0.5, 0.0, 1.0);
  // Vinheta: cantos um pouco mais escuros.
  vec2 d = v_uv - 0.5;
  col *= 1.0 - u_vignette * smoothstep(0.25, 0.85, dot(d, d) * 2.2);
  // Para a tela (gama sRGB) com um pouco de ruído para não formar faixas.
  col = pow(col, vec3(1.0 / 2.2));
  col += (hash(gl_FragCoord.xy + fract(u_time) * 100.0) - 0.5) / 255.0;
  o_color = vec4(col, dot(col, vec3(0.299, 0.587, 0.114)));
}
`;

// FXAA (Timothy Lottes), versão compacta: suaviza bordas serrilhadas.
const FXAA_FS = `${HEADER}
uniform sampler2D u_src;
uniform vec2 u_texel;
uniform float u_enabled;
void main() {
  vec4 center = texture(u_src, v_uv);
  if (u_enabled < 0.5) {
    o_color = vec4(center.rgb, 1.0);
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
    o_color = vec4(center.rgb, 1.0);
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
      [t.hdr, t.copy, t.ldr, t.clouds, t.rays, ...t.bloom].forEach((rt) => rt.dispose());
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
      rays: createRenderTarget(gl, Math.max(1, width >> 1), Math.max(1, height >> 1), hdrOpts),
      bloom,
    };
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
    });
    this.pass(null, this.fxaa, {
      u_src: ldr.color, u_texel: [1 / ldr.width, 1 / ldr.height], u_enabled: params.fxaa ? 1 : 0,
    });
    gl.depthMask(true);
  }
}
