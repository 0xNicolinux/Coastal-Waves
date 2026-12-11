// Personagens KayKit Adventurers (CC0, Kay Lousberg) no lugar das pessoas
// feitas por código. Os arquivos em assets/characters/ são gerados por
// tools/build_characters.py a partir do pacote original:
//   personagens.json  tabela de modelos, clipes e onde cada parte está no .bin
//   personagens.bin   vértices, índices e as matrizes dos ossos de cada quadro
//   personagens.png   as 6 texturas, uma embaixo da outra
//
// Cada modelo é desenhado uma vez por quadro, com uma instância por pessoa
// (a mesma lista [x, y, z, direção, tipo, fase, a, b] da vila). A animação
// roda inteira na placa de vídeo: as matrizes vêm de uma textura.

import { rng } from './math.js';

const DIR = 'assets/characters/';
// Ordem dos clipes no shader (u_clips): igual à do personagens.json.
const CLIP_ORDER = ['Parado', 'Parado2', 'Andando', 'Andando2', 'Andando3', 'Mexendo', 'Sentado',
  'Jogando', 'Pegando', 'Usando', 'Correndo'];
// Quantas vezes mais rápido que a animação original os andarilhos caminham.
export const WALK_RATE = 1.3;

function loadImage(url) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`não carregou ${url}`));
    img.src = url;
  });
}

export class Characters {
  constructor(gl, people, agentCount = 0) {
    this.gl = gl;
    this.people = people; // Float32Array, 8 números por pessoa
    this.agentCount = agentCount; // moradores simulados (npc.js), atualizados a cada quadro
    this.agentModels = [];
    this.ready = false;
    this.models = [];
    this.limit = Infinity;
  }

  async load() {
    const [meta, bin, img] = await Promise.all([
      fetch(`${DIR}personagens.json`).then((r) => {
        if (!r.ok) throw new Error(`personagens.json: ${r.status}`);
        return r.json();
      }),
      fetch(`${DIR}personagens.bin`).then((r) => {
        if (!r.ok) throw new Error(`personagens.bin: ${r.status}`);
        return r.arrayBuffer();
      }),
      loadImage(`${DIR}personagens.png`),
    ]);
    this.build(meta, bin, img);
    return meta.models.length;
  }

  build(meta, bin, img) {
    const gl = this.gl;
    this.fps = meta.fps;
    this.clips = new Float32Array(CLIP_ORDER.length * 4);
    CLIP_ORDER.forEach((name, i) => {
      const c = meta.clips[name];
      this.clips.set([c.start, c.frames, c.speed, 0], i * 4);
    });

    // Matrizes dos ossos: 3 texels (linhas de uma 3x4) por osso, um quadro por linha.
    const anim = meta.animation;
    const width = anim.joints * 3;
    const half = new Uint16Array(bin, anim.offset, anim.frames * width * 4);
    this.animTex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.animTex);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, width, anim.frames, 0, gl.RGBA, gl.HALF_FLOAT, half);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

    // As 6 texturas viram as camadas de uma textura em array.
    const size = meta.textureSize;
    const layers = meta.models.length;
    this.colorTex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.colorTex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.texImage3D(gl.TEXTURE_2D_ARRAY, 0, gl.SRGB8_ALPHA8, size, size, layers, 0, gl.RGBA, gl.UNSIGNED_BYTE, img);
    gl.generateMipmap(gl.TEXTURE_2D_ARRAY);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

    // Cada pessoa ganha um modelo fixo (sempre o mesmo a cada visita).
    const count = this.people.length / 8;
    const rand = rng(4242);
    const perModel = meta.models.map(() => []);
    for (let i = 0; i < count; i++) {
      const m = Math.floor(rand() * layers) % layers;
      perModel[m].push(i);
    }

    this.total = count;
    this.models = meta.models.map((m, index) => {
      const ids = perModel[index];
      const instances = new Float32Array(ids.length * 8);
      ids.forEach((id, k) => instances.set(this.people.subarray(id * 8, id * 8 + 8), k * 8));
      return { index, count: ids.length, ...this.createVao(m, bin, instances) };
    });
    // Moradores: cada um com um modelo fixo, num buffer que muda a cada quadro.
    const agentPer = meta.models.map(() => []);
    for (let i = 0; i < this.agentCount; i++) agentPer[Math.floor(rand() * layers) % layers].push(i);
    this.agentModels = meta.models.map((m, index) => {
      const ids = agentPer[index];
      const data = new Float32Array(Math.max(1, ids.length) * 8);
      return { index, ids, data, count: ids.length, ...this.createVao(m, bin, data, gl.DYNAMIC_DRAW) };
    });
    this.ready = true;
  }

  // Copia as instâncias dos moradores (8 números cada) para a placa.
  setAgents(all) {
    if (!this.ready) return;
    const gl = this.gl;
    for (const m of this.agentModels) {
      if (!m.count) continue;
      m.ids.forEach((id, k) => m.data.set(all.subarray(id * 8, id * 8 + 8), k * 8));
      gl.bindBuffer(gl.ARRAY_BUFFER, m.inst);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, m.data);
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
  }

  createVao(m, bin, instances, usage = this.gl.STATIC_DRAW) {
    const gl = this.gl;
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    const n = m.vertices;
    const attrib = (loc, data, size, type, normalized, integer = false) => {
      const buf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(loc);
      if (integer) gl.vertexAttribIPointer(loc, size, type, 0, 0);
      else gl.vertexAttribPointer(loc, size, type, normalized, 0, 0);
      return buf;
    };
    attrib(0, new Float32Array(bin, m.position, n * 3), 3, gl.FLOAT, false);
    attrib(1, new Int8Array(bin, m.normal, n * 4), 4, gl.BYTE, true);
    attrib(6, new Uint16Array(bin, m.uv, n * 2), 2, gl.UNSIGNED_SHORT, true);
    // Índices dos ossos como float (0..22 cabe exato) para não precisar de ivec.
    attrib(7, new Uint8Array(bin, m.joints, n * 4), 4, gl.UNSIGNED_BYTE, false);
    attrib(8, new Uint8Array(bin, m.weights, n * 4), 4, gl.UNSIGNED_BYTE, true);

    const ibuf = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibuf);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(bin, m.index, m.indices), gl.STATIC_DRAW);

    const inst = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, inst);
    gl.bufferData(gl.ARRAY_BUFFER, instances.length ? instances : new Float32Array(8), usage);
    gl.enableVertexAttribArray(4);
    gl.vertexAttribPointer(4, 4, gl.FLOAT, false, 32, 0);
    gl.vertexAttribDivisor(4, 1);
    gl.enableVertexAttribArray(5);
    gl.vertexAttribPointer(5, 4, gl.FLOAT, false, 32, 16);
    gl.vertexAttribDivisor(5, 1);
    gl.bindVertexArray(null);
    return { vao, inst, indexCount: m.indices };
  }

  // Máximo de pessoas na tela (no celular, em "Baixa", menos gente).
  setLimit(limit) {
    this.limit = limit;
  }

  uniforms() {
    return { u_animTex: this.animTex, u_charTex: this.colorTex, u_clips: this.clips, u_fps: this.fps, u_walkRate: WALK_RATE };
  }

  // Desenha todos os modelos com o programa já em uso. Os uniforms comuns já
  // devem estar definidos; aqui só muda o modelo.
  draw(program) {
    if (!this.ready) return;
    const gl = this.gl;
    const share = Math.min(1, this.limit / Math.max(1, this.total + this.agentCount));
    for (const m of this.models) {
      const n = Math.ceil(m.count * share);
      if (n === 0) continue;
      program.set({ u_model: m.index });
      gl.bindVertexArray(m.vao);
      gl.drawElementsInstanced(gl.TRIANGLES, m.indexCount, gl.UNSIGNED_SHORT, 0, n);
    }
    for (const m of this.agentModels) {
      const n = Math.ceil(m.count * share);
      if (n === 0) continue;
      program.set({ u_model: m.index });
      gl.bindVertexArray(m.vao);
      gl.drawElementsInstanced(gl.TRIANGLES, m.indexCount, gl.UNSIGNED_SHORT, 0, n);
    }
    gl.bindVertexArray(null);
  }
}
