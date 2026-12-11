// Texturas dos materiais: grama, areia, rocha, calçada, terra, reboco, telha,
// madeira, casca, tecido e muro de pedra. Cada material tem três imagens:
//   cor, relevo (normal map) e "extra" (r: altura, g: oclusão, b: rugosidade).
//
// Primeiro todas são desenhadas por código na placa de vídeo (ver
// shaders/materials.js) e guardadas no navegador (IndexedDB); nas visitas
// seguintes o jogo só lê as imagens guardadas. TEXTURE_VERSION muda sempre que
// o desenho de alguma textura mudar, para o jogo gerar tudo de novo.
//
// Depois entram as fotos de assets/textures/<material>/ (cor.jpg, normal.jpg,
// altura.png, ao.jpg, rugosidade.jpg), que tomam o lugar do desenho daquele
// material. A pasta assets/textures/originais/ guarda os pacotes completos
// em 2K e o jogo não lê nada de lá. Ver assets/textures/README.md.

import { Program, createFullscreenTriangle } from './gl.js';
import { BAKE_VS, BAKE_FS } from './shaders/materials.js';

export const TEXTURE_VERSION = 3;

export const MATERIALS = [
  'grama', // 0 chão de grama
  'areia', // 1 praia
  'rocha', // 2 pedras e encostas
  'calcada', // 3 ruas de paralelepípedo
  'terra', // 4 trilha de terra
  'reboco', // 5 paredes das casas e da igreja
  'telhado', // 6 telhas de barro
  'madeira', // 7 cais e barcos
  'casca', // 8 troncos de árvores e coqueiros
  'tecido', // 9 velas das jangadas e roupas
  'muro', // 10 muro de blocos de pedra (base do farol)
];

export const TEXTURE_DIR = 'assets/textures/';
// Pacotes originais completos (2K): ficam guardados, mas o jogo não lê.
const ORIGINALS_DIR = 'originais/';

// Palavras dos nomes de arquivo (em inglês, como vêm dos sites de texturas)
// e o material de cada uma. A ordem importa: "roof_tiles" é telhado e
// "stone_wall" é muro, não rocha.
const KEYWORDS = [
  [/^(roof|rooftiles?|roofing|shingles?)$/, 'telhado'],
  [/^bark$/, 'casca'],
  [/^bricks?$|^brickwall$|^stonewall$|^masonry$/, 'muro'],
  [/^(cobble|cobblestones?|cobbles|paving|pavement|setts?)$/, 'calcada'],
  [/^(plaster|stucco|render|painted)$/, 'reboco'],
  [/^(wood|wooden|planks?|timber|boards?)$/, 'madeira'],
  [/^(sand|beach|dune)$/, 'areia'],
  [/^(grass|lawn|meadow|turf)$/, 'grama'],
  [/^(dirt|soil|mud|ground|earth|gravel)$/, 'terra'],
  [/^(fabric|cloth|canvas|linen|cotton|burlap)$/, 'tecido'],
  [/^(rocks?|rocky|cliff|cliffs|stone|stones|boulders?|granite)$/, 'rocha'],
];

function stripAccents(text) {
  return text.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

// Descobre material e tipo de imagem pelo caminho, por exemplo
// "rocha/cor.jpg", "rocha/cliff_rocks_08_baseColor_2k.png" ou
// "bark_09_normal_gl_2k.png". Uma pasta com o nome do material em português
// tem prioridade. Tipos: color, normal_gl, normal_dx, height, ao e rough.
// Mapas que o jogo não usa (metal, mapas juntos como "arm") ficam de fora.
export function classifyTexture(path) {
  const none = { layer: -1, kind: '' };
  const clean = stripAccents(String(path)).toLowerCase();
  if (!/\.(jpe?g|png|webp)$/.test(clean)) return none;
  const parts = clean.split('/');
  const file = parts.pop().replace(/\.[a-z]+$/, '');
  const tokens = file.split(/[^a-z0-9]+/).filter(Boolean);

  let kind = '';
  const has = (re) => tokens.some((t) => re.test(t));
  if (/m_ao_h_s|(^|_)(arm|orm|mrao)(_|$)|metal/.test(file)) return none;
  if (/normal_?dx|nor_?dx|normaldirectx|normal_directx/.test(file)) kind = 'normal_dx';
  else if (/normal|(^|_)nor(_|$)|(^|_)nrm(_|$)/.test(file)) kind = 'normal_gl';
  else if (has(/^(height|disp|displacement|bump|altura)$/)) kind = 'height';
  else if (/ambient_?occlusion|occlusion|oclusao/.test(file) || has(/^ao$/)) kind = 'ao';
  else if (has(/^(rough|roughness|rugosidade)$/)) kind = 'rough';
  else if (has(/^(basecolou?r|albedo|diff|diffuse|colou?r|col|base|cor)$/)
    || /base_?colou?r/.test(file)) kind = 'color';
  else if (MATERIALS.includes(file)) kind = 'color';
  if (!kind) return none;

  let layer = -1;
  for (const name of [...parts.reverse(), ...tokens]) {
    const i = MATERIALS.indexOf(name);
    if (i >= 0) {
      layer = i;
      break;
    }
  }
  if (layer < 0) {
    // "Ground054" (ambientCG) vira "ground".
    const words = tokens.map((t) => t.replace(/[0-9]+$/, '')).filter(Boolean);
    const joined = words.join('');
    for (const [re, material] of KEYWORDS) {
      if (words.some((t) => re.test(t)) || re.test(joined)) {
        layer = MATERIALS.indexOf(material);
        break;
      }
    }
  }
  return layer < 0 ? none : { layer, kind };
}

async function readManifest(dir) {
  try {
    const res = await fetch(`${dir}manifest.json`, { cache: 'no-cache' });
    if (!res.ok) return [];
    const list = await res.json();
    return Array.isArray(list) ? list.map(String) : [];
  } catch {
    return [];
  }
}

// Lista os arquivos de assets/textures/ (menos originais/). No GitHub Pages
// pergunta ao próprio GitHub o que há no repositório, então basta soltar os
// arquivos lá. Rodando em outro lugar (ou se o GitHub não responder), usa
// assets/textures/manifest.json.
async function listTextures() {
  const host = typeof location !== 'undefined' ? location.hostname : '';
  if (host.endsWith('.github.io')) {
    const owner = host.slice(0, -'.github.io'.length);
    const first = location.pathname.split('/').filter(Boolean)[0];
    const repo = first && !first.includes('.') ? first : host;
    try {
      const res = await fetch(`https://api.github.com/repos/${owner}/${repo}/git/trees/HEAD?recursive=1`);
      if (res.ok) {
        const tree = await res.json();
        return (tree.tree || [])
          .filter((e) => e.type === 'blob' && e.path.startsWith(TEXTURE_DIR))
          .map((e) => e.path.slice(TEXTURE_DIR.length));
      }
    } catch {
      // segue para o manifest
    }
  }
  return readManifest(TEXTURE_DIR);
}

const srgbToLinear = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);

// ------------------------------------------------------------ cache no navegador
const DB_NAME = 'coastal-waves';
const STORE = 'texturas';

function openDB() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('sem IndexedDB'));
      return;
    }
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function cacheGet(key) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const req = db.transaction(STORE, 'readonly').objectStore(STORE).get(key);
    req.onsuccess = () => resolve(req.result || null);
    req.onerror = () => reject(req.error);
  });
}

async function cachePut(key, value) {
  const db = await openDB();
  await new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    const store = tx.objectStore(STORE);
    store.clear(); // só guarda a versão atual
    store.put(value, key);
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error);
  });
}

function loadImage(url) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

export class MaterialTextures {
  constructor(gl, caps, size = 1024) {
    this.gl = gl;
    this.size = size;
    this.levels = Math.floor(Math.log2(size)) + 1;
    this.bits = 0;
    this.avg = new Float32Array(MATERIALS.length * 3).fill(0.5);
    this.source = 'nenhuma';
    const make = (format) => {
      const tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D_ARRAY, tex);
      gl.texStorage3D(gl.TEXTURE_2D_ARRAY, this.levels, format, size, size, MATERIALS.length);
      gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_S, gl.REPEAT);
      gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_T, gl.REPEAT);
      if (caps.aniso) {
        gl.texParameterf(gl.TEXTURE_2D_ARRAY, caps.aniso.ext.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(8, caps.aniso.max));
      }
      return tex;
    };
    // A cor fica em sRGB: a placa de vídeo converte para luz linear ao ler.
    this.color = make(gl.SRGB8_ALPHA8);
    this.normal = make(gl.RGBA8);
    this.extra = make(gl.RGBA8);
    this.fb = gl.createFramebuffer();
  }

  get cacheKey() {
    return `v${TEXTURE_VERSION}-${this.size}`;
  }

  // Prepara as texturas: do cache do navegador ou gerando agora. Depois
  // procura fotos opcionais. Nunca falha: no pior caso o shader usa os
  // materiais simples desenhados direto nele.
  async init() {
    let fromCache = false;
    try {
      fromCache = await this.loadFromCache();
    } catch (err) {
      console.warn('Texturas: não deu para ler o cache do navegador.', err);
    }
    if (!fromCache) {
      this.bake();
      this.saveToCache().catch((err) => console.warn('Texturas: não deu para guardar no navegador.', err));
    }
    try {
      await this.loadPhotos();
    } catch (err) {
      console.warn('Texturas: erro ao ler as fotos opcionais.', err);
    }
    return this.source;
  }

  attach(layer, level = 0) {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fb);
    gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, this.color, level, layer);
    gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT1, this.normal, level, layer);
    gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT2, this.extra, level, layer);
    gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1, gl.COLOR_ATTACHMENT2]);
  }

  // Desenha as texturas de todos os materiais na placa de vídeo.
  bake() {
    const gl = this.gl;
    const program = new Program(gl, BAKE_VS, BAKE_FS, 'texturas');
    const triangle = createFullscreenTriangle(gl);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);
    gl.viewport(0, 0, this.size, this.size);
    program.use();
    for (let layer = 0; layer < MATERIALS.length; layer++) {
      this.attach(layer);
      program.set({ u_layer: layer, u_texel: 1 / this.size });
      triangle.draw();
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.deleteProgram(program.program);
    this.finish();
    this.source = 'geradas agora';
  }

  // Gera as reduções (mipmaps) e mede a cor média de cada material.
  finish() {
    const gl = this.gl;
    for (const tex of [this.color, this.normal, this.extra]) {
      gl.bindTexture(gl.TEXTURE_2D_ARRAY, tex);
      gl.generateMipmap(gl.TEXTURE_2D_ARRAY);
    }
    const px = new Uint8Array(4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fb);
    this.detachExtras();
    for (let layer = 0; layer < MATERIALS.length; layer++) {
      // O último nível tem 1×1 pixel: é a média da textura inteira.
      gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, this.color, this.levels - 1, layer);
      gl.readBuffer(gl.COLOR_ATTACHMENT0);
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
      for (let k = 0; k < 3; k++) this.avg[layer * 3 + k] = Math.max(srgbToLinear(px[k] / 255), 0.02);
      this.bits |= (1 << layer) | (1 << (layer + 16));
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  detachExtras() {
    const gl = this.gl;
    gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT1, null, 0, 0);
    gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT2, null, 0, 0);
    gl.drawBuffers([gl.COLOR_ATTACHMENT0]);
  }

  get arrays() {
    return [this.color, this.normal, this.extra];
  }

  // Lê uma camada (0 cor, 1 relevo, 2 extra) para um canvas.
  readLayer(layer, which) {
    const gl = this.gl;
    const { size } = this;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fb);
    this.detachExtras();
    gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, this.arrays[which], 0, layer);
    gl.readBuffer(gl.COLOR_ATTACHMENT0);
    const data = new Uint8ClampedArray(size * size * 4);
    gl.readPixels(0, 0, size, size, gl.RGBA, gl.UNSIGNED_BYTE, data);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    canvas.getContext('2d').putImageData(new ImageData(data, size, size), 0, 0);
    return canvas;
  }

  async saveToCache() {
    const blobs = [];
    for (let layer = 0; layer < MATERIALS.length; layer++) {
      for (let which = 0; which < 3; which++) {
        const canvas = this.readLayer(layer, which);
        // Relevo e extra sem perdas (PNG); cor em WebP, bem menor (o navegador usa PNG se não tiver WebP).
        const blob = await new Promise((resolve) => canvas.toBlob(resolve, which ? 'image/png' : 'image/webp', 0.92));
        if (!blob) throw new Error('não deu para comprimir a textura');
        blobs.push(blob);
        // Respira entre uma imagem e outra para não travar a animação.
        await new Promise((r) => setTimeout(r, 0));
      }
    }
    await cachePut(this.cacheKey, blobs);
  }

  async loadFromCache() {
    const blobs = await cacheGet(this.cacheKey);
    if (!blobs || blobs.length !== MATERIALS.length * 3) return false;
    const images = await Promise.all(blobs.map((b) => createImageBitmap(b, {
      premultiplyAlpha: 'none', colorSpaceConversion: 'none',
    })));
    const gl = this.gl;
    images.forEach((img, i) => {
      const layer = Math.floor(i / 3);
      gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.arrays[i % 3]);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
      gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, layer, this.size, this.size, 1, gl.RGBA, gl.UNSIGNED_BYTE, img);
      img.close();
    });
    this.finish();
    this.source = 'do navegador';
    return true;
  }

  // Fotos dos materiais, de assets/textures/<material>/. A versão "1k" (leve,
  // para a internet) ganha das outras; depois vale a primeira em ordem
  // alfabética. O relevo OpenGL vale mais que o DirectX.
  async loadPhotos() {
    const light = (path) => (/(^|[^a-z0-9])1k([^a-z0-9]|$)/i.test(path) ? 0 : 1);
    const files = (await listTextures())
      .filter((path) => !path.startsWith(ORIGINALS_DIR))
      .map((path) => ({ ...classifyTexture(path), path }))
      .filter((t) => t.layer >= 0)
      .sort((a, b) => light(a.path) - light(b.path) || a.path.localeCompare(b.path));
    const found = new Map(); // "camada:tipo" -> arquivo
    for (const t of files) {
      const key = `${t.layer}:${t.kind}`;
      if (!found.has(key)) found.set(key, { ...t, url: TEXTURE_DIR + t.path.split('/').map(encodeURIComponent).join('/') });
    }
    for (const t of [...found.values()]) {
      if (t.kind === 'normal_dx' && found.has(`${t.layer}:normal_gl`)) found.delete(`${t.layer}:normal_dx`);
    }

    const gl = this.gl;
    const { size } = this;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    const draw = async (t) => {
      const img = await loadImage(t.url);
      if (!img) {
        console.warn(`Texturas: não deu para abrir ${t.url}`);
        return null;
      }
      ctx.clearRect(0, 0, size, size);
      ctx.drawImage(img, 0, 0, size, size);
      console.info(`Texturas: ${MATERIALS[t.layer]} (${t.kind}) ← ${t.url}`);
      return ctx.getImageData(0, 0, size, size);
    };
    const upload = (tex, layer, source) => {
      gl.bindTexture(gl.TEXTURE_2D_ARRAY, tex);
      gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      // Fotos vêm com o topo na primeira linha; vira para o "para cima" da
      // imagem ser +v, como nos mapas de relevo no formato OpenGL.
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
      gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, layer, size, size, 1, gl.RGBA, gl.UNSIGNED_BYTE, source);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    };

    let count = 0;
    for (const layer of new Set([...found.values()].map((t) => t.layer))) {
      const get = (kind) => found.get(`${layer}:${kind}`);
      const color = get('color') ? await draw(get('color')) : null;
      if (color) {
        upload(this.color, layer, color);
        count++;
      }
      const normalFile = get('normal_gl') || get('normal_dx');
      const normal = normalFile ? await draw(normalFile) : null;
      if (normal) {
        if (normalFile.kind === 'normal_dx') {
          // Relevo no formato DirectX: o verde fica invertido.
          for (let i = 1; i < normal.data.length; i += 4) normal.data[i] = 255 - normal.data[i];
        }
        upload(this.normal, layer, normal);
        count++;
      }
      // Extra: altura (r), oclusão (g) e rugosidade (b), cada uma de um arquivo.
      const height = get('height') ? await draw(get('height')) : null;
      const ao = get('ao') ? await draw(get('ao')) : null;
      const rough = get('rough') ? await draw(get('rough')) : null;
      if (!color && !height && !ao && !rough) continue;
      const n = size * size;
      const h = new Float32Array(n);
      // Sem mapa de altura, usa o claro e escuro da foto (o escuro fica fundo).
      const hs = height || color;
      if (hs) {
        for (let i = 0; i < n; i++) h[i] = hs.data[i * 4] * 0.3 + hs.data[i * 4 + 1] * 0.59 + hs.data[i * 4 + 2] * 0.11;
      }
      // Estica a altura para usar de 0 a 1 (cada pacote vem numa faixa).
      let lo = Infinity;
      let hi = -Infinity;
      for (let i = 0; i < n; i++) {
        lo = Math.min(lo, h[i]);
        hi = Math.max(hi, h[i]);
      }
      const span = hi - lo > 1 ? 255 / (hi - lo) : 0;
      const out = new ImageData(size, size);
      const d = out.data;
      for (let i = 0; i < n; i++) {
        d[i * 4] = hs ? (h[i] - lo) * span : 128;
        d[i * 4 + 1] = ao ? ao.data[i * 4] : 255;
        d[i * 4 + 2] = rough ? rough.data[i * 4] : 200;
        d[i * 4 + 3] = 255;
      }
      upload(this.extra, layer, out);
      count++;
    }
    if (count > 0) {
      this.finish();
      this.source += ` + ${count} foto(s)`;
    }
  }

  uniforms() {
    return {
      u_matColor: this.color, u_matNormal: this.normal, u_matExtra: this.extra, u_texBits: this.bits, u_texAvg: this.avg,
    };
  }
}
