// Pequenos utilitários de WebGL2: shaders, texturas, framebuffers e malhas.

export function createContext(canvas) {
  const gl = canvas.getContext('webgl2', {
    // A cena é desenhada numa textura HDR e suavizada no pós-processo,
    // então a tela final não precisa de profundidade nem de antisserrilhado.
    antialias: false,
    alpha: false,
    depth: false,
    powerPreference: 'high-performance',
  });
  if (!gl) return null;

  // Precisamos renderizar em texturas de ponto flutuante para a FFT.
  const floatRT = gl.getExtension('EXT_color_buffer_float');
  const halfRT = floatRT ? null : gl.getExtension('EXT_color_buffer_half_float');
  gl.getExtension('OES_texture_float_linear');
  const aniso = gl.getExtension('EXT_texture_filter_anisotropic');

  return {
    gl,
    caps: {
      floatRT: !!floatRT,
      halfRT: !!(floatRT || halfRT),
      aniso: aniso ? { ext: aniso, max: gl.getParameter(aniso.MAX_TEXTURE_MAX_ANISOTROPY_EXT) } : null,
    },
  };
}

function compileShader(gl, type, source, label) {
  const shader = gl.createShader(type);
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(shader);
    const numbered = source
      .split('\n')
      .map((l, i) => `${String(i + 1).padStart(4)}: ${l}`)
      .join('\n');
    console.error(`[${label}] erro no shader:\n${log}\n${numbered}`);
    throw new Error(`Falha ao compilar o shader "${label}": ${log}`);
  }
  return shader;
}

export class Program {
  constructor(gl, vsSource, fsSource, label = 'programa') {
    this.gl = gl;
    this.label = label;
    const vs = compileShader(gl, gl.VERTEX_SHADER, vsSource, `${label}.vert`);
    const fs = compileShader(gl, gl.FRAGMENT_SHADER, fsSource, `${label}.frag`);
    const program = gl.createProgram();
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.bindAttribLocation(program, 0, 'a_position');
    gl.bindAttribLocation(program, 1, 'a_normal');
    gl.bindAttribLocation(program, 2, 'a_extra');
    gl.bindAttribLocation(program, 3, 'a_color');
    gl.bindAttribLocation(program, 4, 'a_instance');
    gl.bindAttribLocation(program, 5, 'a_instance2');
    gl.bindAttribLocation(program, 6, 'a_uv');
    gl.bindAttribLocation(program, 7, 'a_joints');
    gl.bindAttribLocation(program, 8, 'a_weights');
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      const log = gl.getProgramInfoLog(program);
      throw new Error(`Falha ao ligar o programa "${label}": ${log}`);
    }
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    this.program = program;
    this.uniforms = new Map();
    const count = gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < count; i++) {
      const info = gl.getActiveUniform(program, i);
      const name = info.name.replace(/\[0\]$/, '');
      this.uniforms.set(name, { loc: gl.getUniformLocation(program, info.name), type: info.type });
    }
    this.textureUnits = new Map();
  }

  use() {
    this.gl.useProgram(this.program);
    this.nextUnit = 0;
    return this;
  }

  // Define uniforms a partir de um objeto { nome: valor }. Nomes ausentes no
  // shader são ignorados (o compilador remove uniforms não usados).
  set(values) {
    const gl = this.gl;
    for (const name in values) {
      const u = this.uniforms.get(name);
      if (!u) continue;
      const v = values[name];
      switch (u.type) {
        case gl.FLOAT: gl.uniform1f(u.loc, v); break;
        case gl.FLOAT_VEC2: gl.uniform2fv(u.loc, v); break;
        case gl.FLOAT_VEC3: gl.uniform3fv(u.loc, v); break;
        case gl.FLOAT_VEC4: gl.uniform4fv(u.loc, v); break;
        case gl.FLOAT_MAT4: gl.uniformMatrix4fv(u.loc, false, v); break;
        case gl.FLOAT_MAT3: gl.uniformMatrix3fv(u.loc, false, v); break;
        case gl.INT:
        case gl.BOOL: gl.uniform1i(u.loc, v); break;
        case gl.SAMPLER_2D:
        case gl.SAMPLER_2D_SHADOW:
        case gl.SAMPLER_3D:
        case gl.SAMPLER_2D_ARRAY: {
          const unit = this.nextUnit++;
          gl.activeTexture(gl.TEXTURE0 + unit);
          const target = u.type === gl.SAMPLER_2D_ARRAY ? gl.TEXTURE_2D_ARRAY
            : u.type === gl.SAMPLER_3D ? gl.TEXTURE_3D : gl.TEXTURE_2D;
          gl.bindTexture(target, v);
          gl.uniform1i(u.loc, unit);
          break;
        }
        default:
          if (Array.isArray(v) || ArrayBuffer.isView(v)) gl.uniform1fv(u.loc, v);
      }
    }
    return this;
  }
}

export function createTexture(gl, {
  width, height, internalFormat, format = gl.RGBA, type = gl.FLOAT,
  data = null, filter = gl.LINEAR, wrap = gl.REPEAT, mipmaps = false,
}) {
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  gl.texImage2D(gl.TEXTURE_2D, 0, internalFormat, width, height, 0, format, type, data);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER,
    mipmaps ? gl.LINEAR_MIPMAP_LINEAR : filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap);
  if (mipmaps) gl.generateMipmap(gl.TEXTURE_2D);
  tex.width = width;
  tex.height = height;
  return tex;
}

export function createFramebuffer(gl, textures) {
  const fb = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
  const attachments = textures.map((t, i) => {
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, gl.TEXTURE_2D, t, 0);
    return gl.COLOR_ATTACHMENT0 + i;
  });
  gl.drawBuffers(attachments);
  const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  if (status !== gl.FRAMEBUFFER_COMPLETE) {
    throw new Error(`Framebuffer incompleto (0x${status.toString(16)})`);
  }
  fb.width = textures[0].width;
  fb.height = textures[0].height;
  return fb;
}

// Malha indexada com atributos opcionais. Atributos: posição (0), normal (1),
// extra (2), cor (3) e, para instâncias, um vec4 por instância (4).
export class Mesh {
  constructor(gl, {
    positions, normals = null, extras = null, colors = null,
    instances = null, instanceCount = 0, indices = null, mode = gl.TRIANGLES,
  }) {
    this.gl = gl;
    this.mode = mode;
    this.vao = gl.createVertexArray();
    gl.bindVertexArray(this.vao);
    const attrib = (loc, data, size, divisor = 0) => {
      const buf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, size, gl.FLOAT, false, 0, 0);
      if (divisor) gl.vertexAttribDivisor(loc, divisor);
    };
    attrib(0, positions, positions.size || 3);
    if (normals) attrib(1, normals, 3);
    if (extras) attrib(2, extras, extras.size || 1);
    if (colors) attrib(3, colors, colors.size || 3);
    if (instances) {
      // Um ou dois vec4 por instância (instances.size = 4 ou 8).
      const size = instances.size || 4;
      const buf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.bufferData(gl.ARRAY_BUFFER, instances, gl.STATIC_DRAW);
      for (let k = 0; k < size / 4; k++) {
        gl.enableVertexAttribArray(4 + k);
        gl.vertexAttribPointer(4 + k, 4, gl.FLOAT, false, size * 4, k * 16);
        gl.vertexAttribDivisor(4 + k, 1);
      }
      this.instanceCount = instances.length / size;
    } else {
      // Malha instanciada sem dados por instância (o shader usa gl_InstanceID).
      this.instanceCount = instanceCount;
    }
    if (indices) {
      const ibo = gl.createBuffer();
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);
      this.indexType = indices instanceof Uint32Array ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT;
      this.count = indices.length;
    } else {
      this.count = positions.length / (positions.size || 3);
    }
    this.indexed = !!indices;
    gl.bindVertexArray(null);
  }

  // Desenha só algumas faixas [início, quantidade] de uma malha simples.
  drawRanges(ranges) {
    const gl = this.gl;
    gl.bindVertexArray(this.vao);
    for (const [first, count] of ranges) gl.drawArrays(this.mode, first, count);
    gl.bindVertexArray(null);
  }

  // instances: quantas instâncias desenhar (padrão: todas, ou nenhuma se a malha não for instanciada).
  draw(instances = this.instanceCount) {
    const gl = this.gl;
    gl.bindVertexArray(this.vao);
    if (this.instanceCount) {
      if (instances > 0) {
        if (this.indexed) gl.drawElementsInstanced(this.mode, this.count, this.indexType, 0, instances);
        else gl.drawArraysInstanced(this.mode, 0, this.count, instances);
      }
    } else if (this.indexed) {
      gl.drawElements(this.mode, this.count, this.indexType, 0);
    } else {
      gl.drawArrays(this.mode, 0, this.count);
    }
    gl.bindVertexArray(null);
  }
}

// Triângulo que cobre a tela inteira, usado nos passes da FFT e de pós-processo.
export function createFullscreenTriangle(gl) {
  const positions = new Float32Array([-1, -1, 3, -1, -1, 3]);
  positions.size = 2;
  return new Mesh(gl, { positions, indices: null });
}

// Grade regular no plano XZ, de -0.5 a 0.5, com (n+1)×(n+1) vértices.
export function gridGeometry(n) {
  const verts = (n + 1) * (n + 1);
  const positions = new Float32Array(verts * 2);
  positions.size = 2;
  let p = 0;
  for (let j = 0; j <= n; j++) {
    for (let i = 0; i <= n; i++) {
      positions[p++] = i / n - 0.5;
      positions[p++] = j / n - 0.5;
    }
  }
  const indices = new Uint32Array(n * n * 6);
  let q = 0;
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const a = j * (n + 1) + i;
      const b = a + 1;
      const c = a + (n + 1);
      const d = c + 1;
      // Alterna a diagonal para evitar padrões direcionais.
      if ((i + j) % 2 === 0) {
        indices[q++] = a; indices[q++] = c; indices[q++] = b;
        indices[q++] = b; indices[q++] = c; indices[q++] = d;
      } else {
        indices[q++] = a; indices[q++] = c; indices[q++] = d;
        indices[q++] = a; indices[q++] = d; indices[q++] = b;
      }
    }
  }
  return { positions, indices };
}

// Alvo de renderização com uma textura de cor e, opcionalmente, profundidade.
export function createRenderTarget(gl, width, height, {
  internalFormat, format = gl.RGBA, type = gl.HALF_FLOAT, depth = false, filter = gl.LINEAR,
}) {
  const color = createTexture(gl, {
    width, height, internalFormat, format, type, filter, wrap: gl.CLAMP_TO_EDGE,
  });
  const fb = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, color, 0);
  let depthBuffer = null;
  if (depth) {
    depthBuffer = gl.createRenderbuffer();
    gl.bindRenderbuffer(gl.RENDERBUFFER, depthBuffer);
    gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, width, height);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depthBuffer);
  }
  const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  if (status !== gl.FRAMEBUFFER_COMPLETE) {
    throw new Error(`Alvo de renderização incompleto (0x${status.toString(16)})`);
  }
  return {
    fb, color, width, height,
    dispose() {
      gl.deleteFramebuffer(fb);
      gl.deleteTexture(color);
      if (depthBuffer) gl.deleteRenderbuffer(depthBuffer);
    },
  };
}

// Mapa de sombras: só profundidade, lido no shader com comparação (sampler2DShadow).
export function createShadowMap(gl, size) {
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT24, size, size);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL);
  const fb = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, tex, 0);
  gl.drawBuffers([gl.NONE]);
  gl.readBuffer(gl.NONE);
  const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  if (status !== gl.FRAMEBUFFER_COMPLETE) {
    throw new Error(`Mapa de sombras incompleto (0x${status.toString(16)})`);
  }
  return {
    fb, tex, size,
    dispose() {
      gl.deleteFramebuffer(fb);
      gl.deleteTexture(tex);
    },
  };
}
