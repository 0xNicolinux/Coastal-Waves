// Coastal Waves: junta a simulação do mar, a ilha, a vila, o farol, o céu,
// a chuva e o pós-processamento, além da interface.

import {
  createContext, Program, Mesh, createTexture, createFullscreenTriangle, gridGeometry, createShadowMap,
  createRenderTarget,
} from './gl.js';
import { OceanFFT, defaultCascades } from './ocean-fft.js';
import { generateIsland, packTerrain } from './island.js';
import { beamGeometry, grassTuftGeometry, gullGeometry } from './geometry.js';
import { buildProps, personGeometry } from './village.js';
import { MaterialTextures } from './textures.js';
import { Characters } from './characters.js';
import { Town } from './npc.js';
import { createCloudNoiseTexture } from './noise3d.js';
import { OrbitCamera } from './camera.js';
import { chunkGeometry, visibleRanges } from './culling.js';
import { OceanAudio } from './audio.js';
import { PostProcess } from './post.js';
import { clamp, lerp, smoothstep, vec3, mat4, rng } from './math.js';
import * as S from './shaders/scene.js';

// clouds: largura da imagem das nuvens, passos do raio e passos até o sol.
// rays: passos dos raios de sol (0 desliga). grass: dois anéis de folhas de
// grama em volta da câmera, o de perto denso e fino, o de longe espaçado
// (n tufos por lado, s metros entre tufos, w meia largura da folha).
// people: quantas pessoas no máximo. tex: tamanho das texturas dos materiais.
// pom: passos do relevo com parallax (0 desliga) e até quantos metros usa.
// near: liga a cascata de sombras de perto (180 m em volta do que a câmera olha).
// ao: oclusão de ambiente na tela (quinas e frestas mais escuras).
const QUALITY = {
  baixa: {
    fft: 128, grid: 160, terrain: 256, shadow: 1024, shadowEvery: 0, near: false, ao: false, ssr: 0, dpr: 1, rain: 5000,
    clouds: { width: 240, steps: 18, light: 2 }, rays: 0, tex: 512,
    grass: { near: { n: 56, s: 0.14, w: 0.004 }, far: { n: 64, s: 0.5, w: 0.009 } },
    pom: { steps: 0, dist: 0 }, people: 32, birds: 8, puffs: 6,
  },
  media: {
    fft: 256, grid: 256, terrain: 512, shadow: 2048, shadowEvery: 3, near: true, ao: true, ssr: 16, dpr: 1.5, rain: 12000,
    clouds: { width: 440, steps: 32, light: 4 }, rays: 16, tex: 1024,
    grass: { near: { n: 110, s: 0.11, w: 0.0032 }, far: { n: 130, s: 0.34, w: 0.007 } },
    pom: { steps: 12, dist: 30 }, people: Infinity, birds: 24, puffs: 10,
  },
  alta: {
    fft: 256, grid: 384, terrain: 640, shadow: 2048, shadowEvery: 1, near: true, ao: true, ssr: 32, dpr: 2, rain: 20000,
    clouds: { width: 640, steps: 48, light: 5 }, rays: 24, tex: 1024,
    grass: { near: { n: 150, s: 0.09, w: 0.003 }, far: { n: 180, s: 0.28, w: 0.006 } },
    pom: { steps: 24, dist: 45 }, people: Infinity, birds: 24, puffs: 12,
  },
};
const MAX_RAIN = 20000;
const TERRAIN_MESH_SIZE = 1800;
const SHADOW_HALF = 650;
const NEAR_HALF = 90;

const PRESETS = {
  manha: { hour: 8.5, wind: 7, storm: 0, windAngle: 200 },
  tarde: { hour: 17.6, wind: 9, storm: 0.1, windAngle: 230 },
  noite: { hour: 22.5, wind: 8, storm: 0, windAngle: 210 },
  tempestade: { hour: 15, wind: 19, storm: 1, windAngle: 250 },
};

const settings = {
  hour: 17.6,
  wind: 9,
  windAngle: 230,
  storm: 0.1,
  waveScale: 1,
  choppy: 1,
  timeFlow: false,
  lens: true,     // reflexos e aberração da lente
  sharpen: true,  // nitidez extra no passe final
  dynamicRes: true, // baixa a resolução sozinho quando o quadro pesa
  quality: matchMedia('(pointer: coarse)').matches ? 'baixa' : 'media',
};

// Os ajustes ficam guardados no navegador e voltam na próxima visita.
const SAVE_KEY = 'coastal-waves:ajustes';
try {
  const saved = JSON.parse(globalThis.localStorage.getItem(SAVE_KEY) || '{}');
  for (const k of Object.keys(settings)) {
    if (typeof saved[k] === typeof settings[k]) settings[k] = saved[k];
  }
  if (!['baixa', 'media', 'alta'].includes(settings.quality)) settings.quality = 'media';
} catch { /* sem armazenamento: segue com o padrão */ }
let saveTimer = 0;
function saveSettings() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try { globalThis.localStorage.setItem(SAVE_KEY, JSON.stringify(settings)); } catch { /* sem armazenamento */ }
  }, 400);
}

function showError(message) {
  const el = document.getElementById('error');
  el.hidden = false;
  el.querySelector('p').textContent = message;
  document.getElementById('loading').hidden = true;
  document.body.classList.add('failed');
}

function main() {
  const canvas = document.getElementById('scene');
  const ctx = createContext(canvas);
  if (!ctx) {
    showError('Seu navegador não tem suporte a WebGL2. Tente uma versão recente do Chrome, Edge, Firefox ou Safari.');
    return;
  }
  const { gl, caps } = ctx;
  if (!caps.halfRT) {
    showError('Sua placa de vídeo não consegue desenhar em texturas de ponto flutuante, que a simulação do mar precisa.');
    return;
  }

  // ------------------------------------------------------------ cena
  const island = generateIsland();
  const terrainTex = createTexture(gl, {
    width: island.res, height: island.res, internalFormat: gl.RGBA16F, type: gl.FLOAT,
    data: packTerrain(island), filter: gl.LINEAR, wrap: gl.CLAMP_TO_EDGE,
  });

  const props = buildProps(island);
  const groundMask = createTexture(gl, {
    width: props.maskRes, height: props.maskRes, internalFormat: gl.RGBA8, type: gl.UNSIGNED_BYTE,
    data: props.mask, filter: gl.LINEAR, wrap: gl.CLAMP_TO_EDGE,
  });
  if (caps.aniso) {
    gl.texParameterf(gl.TEXTURE_2D, caps.aniso.ext.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(4, caps.aniso.max));
  }

  const progs = {
    sky: new Program(gl, S.SKY_VS, S.SKY_FS, 'céu'),
    skyLut: new Program(gl, S.SKY_VS, S.SKYLUT_FS, 'atmosfera'),
    ocean: new Program(gl, S.OCEAN_VS, S.OCEAN_FS, 'mar'),
    terrain: new Program(gl, S.TERRAIN_VS, S.TERRAIN_FS, 'ilha'),
    props: new Program(gl, S.PROPS_VS, S.PROPS_FS, 'vila'),
    terrainShadow: new Program(gl, S.TERRAIN_VS, S.DEPTH_FS, 'sombra da ilha'),
    propsShadow: new Program(gl, S.PROPS_VS, S.PROPS_DEPTH_FS, 'sombra da vila'),
    beam: new Program(gl, S.BEAM_VS, S.BEAM_FS, 'facho'),
    glow: new Program(gl, S.GLOW_VS, S.GLOW_FS, 'brilho'),
    rain: new Program(gl, S.RAIN_VS, S.RAIN_FS, 'chuva'),
    clouds: new Program(gl, S.SKY_VS, S.CLOUDS_FS, 'nuvens'),
    godrays: new Program(gl, S.SKY_VS, S.GODRAYS_FS, 'raios de sol'),
    grass: new Program(gl, S.GRASS_VS, S.GRASS_FS, 'grama'),
    people: new Program(gl, S.PEOPLE_VS, S.PEOPLE_FS, 'pessoas'),
    peopleShadow: new Program(gl, S.PEOPLE_VS, S.DEPTH_FS, 'sombra das pessoas'),
    chars: new Program(gl, S.CHAR_VS, S.CHAR_FS, 'personagens'),
    birds: new Program(gl, S.BIRD_VS, S.BIRD_FS, 'gaivotas'),
    smoke: new Program(gl, S.SMOKE_VS, S.SMOKE_FS, 'fumaça'),
    charsShadow: new Program(gl, S.CHAR_VS, S.DEPTH_FS, 'sombra dos personagens'),
  };

  // Texturas dos materiais (geradas por código ou lidas do navegador) e o
  // ruído 3D das nuvens.
  const materials = new MaterialTextures(gl, caps, QUALITY[settings.quality].tex);
  materials.init().then((source) => console.info(`Texturas dos materiais: ${source}.`));
  const cloudNoise = createCloudNoiseTexture(gl, 64);

  const fullscreen = createFullscreenTriangle(gl);
  // Barcos em rota (casco 10 ou vela 12 com rota em w) andam no shader.
  const propsChunks = (() => {
    const ex = props.geometry.extras;
    return chunkGeometry(props.geometry, (v) => {
      const mat = Math.round(ex[v * 4]);
      return (mat === 10 || mat === 12) && ex[v * 4 + 3] >= 9.999;
    });
  })();
  const propsMesh = new Mesh(gl, propsChunks.geometry);
  const propsRanges = [];
  const drawProps = (viewProj) => propsMesh.drawRanges(visibleRanges(propsChunks.chunks, viewProj, propsRanges));
  const grassMesh = new Mesh(gl, { ...grassTuftGeometry(), instanceCount: 1 });
  // Personagens KayKit no lugar das pessoas feitas por código. Até carregarem
  // (ou se não carregarem), as pessoas simples continuam aparecendo.
  const town = new Town(props.nav, { heightAt: island.heightAt });
  const characters = new Characters(gl, props.people, town.count);
  characters.load()
    .then((n) => {
      town.setClips(characters.clips, characters.fps);
      console.info(`Personagens: ${n} modelos carregados.`);
    })
    .catch((err) => console.warn('Personagens: ficam as pessoas simples.', err));
  const peopleMesh = (() => {
    const instances = props.people;
    instances.size = 8;
    return new Mesh(gl, { ...personGeometry(), instances });
  })();
  const birdMesh = (() => {
    const instances = props.birds;
    instances.size = 8;
    return new Mesh(gl, { ...gullGeometry(), instances });
  })();
  // Topo das chaminés (até 32) para a fumaça: xyz e uma semente por casa.
  const chimneyCount = Math.min(32, props.chimneys.length / 3);
  const chimneys = new Float32Array(32 * 4);
  for (let i = 0; i < chimneyCount; i++) {
    chimneys.set([props.chimneys[i * 3], props.chimneys[i * 3 + 1], props.chimneys[i * 3 + 2], (i * 0.6180339887) % 1], i * 4);
  }
  const smokeMesh = (() => {
    const positions = new Float32Array([-1, -1, 1, -1, 1, 1, -1, 1]);
    positions.size = 2;
    return new Mesh(gl, { positions, indices: new Uint16Array([0, 1, 2, 0, 2, 3]), instanceCount: 32 * 12 });
  })();
  const beamMesh = new Mesh(gl, beamGeometry());
  const quad = (() => {
    const positions = new Float32Array([-1, -1, 1, -1, 1, 1, -1, 1]);
    positions.size = 2;
    return new Mesh(gl, { positions, indices: new Uint16Array([0, 1, 2, 0, 2, 3]) });
  })();
  // Gotas de chuva: um traço (4 vértices) repetido milhares de vezes, cada um
  // com uma posição aleatória dentro da caixa que acompanha a câmera.
  const rainMesh = (() => {
    const positions = new Float32Array([-1, 0, 1, 0, 1, 1, -1, 1]);
    positions.size = 2;
    const rand = rng(77);
    const instances = new Float32Array(MAX_RAIN * 4);
    for (let i = 0; i < instances.length; i++) instances[i] = rand();
    return new Mesh(gl, { positions, instances, indices: new Uint16Array([0, 1, 2, 0, 2, 3]) });
  })();
  const lampPos = [island.lighthouse[0], island.lighthouse[1] + props.lampHeight, island.lighthouse[2]];
  // Postes acesos: só os 24 mais perto da câmera vão para o shader. Os do fim
  // da lista somem aos poucos conforme a distância, sem acender de repente.
  const lampCount = props.lamps.length / 3;
  const lampUniform = new Float32Array(96);
  const lampOrder = Array.from({ length: lampCount }, (_, i) => i);
  const lampDist = new Float32Array(lampCount);
  function pickLamps(eye) {
    const L = props.lamps;
    for (let i = 0; i < lampCount; i++) {
      const dx = L[i * 3] - eye[0], dy = L[i * 3 + 1] - eye[1], dz = L[i * 3 + 2] - eye[2];
      lampDist[i] = Math.sqrt(dx * dx + dy * dy + dz * dz);
    }
    lampOrder.sort((a, b) => lampDist[a] - lampDist[b]);
    const edge = lampCount > 24 ? lampDist[lampOrder[24]] : Infinity;
    lampUniform.fill(0);
    for (let k = 0; k < Math.min(24, lampCount); k++) {
      const i = lampOrder[k];
      lampUniform.set([L[i * 3], L[i * 3 + 1], L[i * 3 + 2], Math.min(1, (edge - lampDist[i]) / 12)], k * 4);
    }
  }

  const post = new PostProcess(gl);
  const skyLut = createRenderTarget(gl, 128, 64, { internalFormat: gl.RGBA16F, type: gl.HALF_FLOAT });

  let ocean = null;
  let oceanMesh = null;
  let terrainMesh = null;
  let shadowMap = null;
  let nearMap = null;
  let quality = null;
  function applyQuality(name) {
    quality = QUALITY[name];
    characters.setLimit(quality.people);
    ocean = new OceanFFT(gl, caps, { size: quality.fft, cascades: defaultCascades() });
    ocean.choppy = settings.choppy;
    ocean.setWeather(weatherParams());
    oceanMesh = new Mesh(gl, gridGeometry(quality.grid));
    terrainMesh = new Mesh(gl, gridGeometry(quality.terrain));
    if (shadowMap) shadowMap.dispose();
    shadowMap = createShadowMap(gl, quality.shadow);
    if (nearMap) nearMap.dispose();
    nearMap = createShadowMap(gl, quality.near ? quality.shadow : 16);
    shadowState.dirty = true;
    shadowState.near = null;
    resize();
  }

  function weatherParams() {
    return {
      windSpeed: Math.max(settings.wind + settings.storm * 6, 1.5),
      windAngle: (settings.windAngle * Math.PI) / 180,
      swell: 0.3 + settings.storm * 0.3,
    };
  }

  const camera = new OrbitCamera(canvas, {
    ...VIEWS.ilha(),
    groundAt: island.heightAt,
  });

  const audio = new OceanAudio();

  // Resolução dinâmica: mede quanto a placa de vídeo leva por quadro
  // (quando o navegador deixa) ou o tempo entre quadros, e muda a escala
  // da imagem em passos de 10% para ficar perto de 60 fps.
  const drs = {
    scale: 1, min: 0.6, cool: 2, gpuMs: 0, sinceUp: 99, upWait: 2.5, cpuMs: 16.7, queries: [], active: null,
    timer: gl.getExtension('EXT_disjoint_timer_query_webgl2'),
  };
  function drsBegin() {
    if (!drs.timer || drs.active || drs.queries.length > 3) return;
    drs.active = gl.createQuery();
    gl.beginQuery(drs.timer.TIME_ELAPSED_EXT, drs.active);
  }
  function drsEnd() {
    if (!drs.active) return;
    gl.endQuery(drs.timer.TIME_ELAPSED_EXT);
    drs.queries.push(drs.active);
    drs.active = null;
  }
  function drsUpdate(dt) {
    if (drs.timer) {
      const disjoint = gl.getParameter(drs.timer.GPU_DISJOINT_EXT);
      while (drs.queries.length) {
        const q = drs.queries[0];
        if (!gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE)) break;
        const ms = gl.getQueryParameter(q, gl.QUERY_RESULT) / 1e6;
        if (!disjoint && ms > 0) drs.gpuMs = drs.gpuMs ? lerp(drs.gpuMs, ms, 0.12) : ms;
        gl.deleteQuery(q);
        drs.queries.shift();
      }
    }
    drs.cpuMs = lerp(drs.cpuMs, dt * 1000, 0.06);
    drs.cool -= dt;
    drs.sinceUp += dt;
    const before = drs.scale;
    if (!settings.dynamicRes) {
      drs.scale = 1;
    } else if (drs.cool <= 0) {
      const gpu = drs.gpuMs > 0;
      const cost = gpu ? drs.gpuMs : drs.cpuMs;
      const tooSlow = gpu ? 13.5 : 19;
      const roomy = gpu ? 9.5 : 17.3;
      if (drs.upWait < (gpu ? 2.5 : 6)) drs.upWait = gpu ? 2.5 : 6;
      if (cost > tooSlow && drs.scale > drs.min) {
        drs.scale = Math.max(drs.min, Math.round((drs.scale - 0.1) * 10) / 10);
        drs.cool = 1.5;
        // Subiu e logo pesou de novo: espera mais antes de tentar subir.
        drs.upWait = drs.sinceUp < 8 ? Math.min(drs.upWait * 2, 60) : Math.max(drs.upWait * 0.75, gpu ? 2.5 : 6);
      } else if (cost < roomy && drs.scale < 1) {
        drs.scale = Math.min(1, Math.round((drs.scale + 0.1) * 10) / 10);
        drs.cool = drs.upWait;
        drs.sinceUp = 0;
      }
    }
    if (drs.scale !== before) drs.gpuMs = 0;
  }

  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, quality ? quality.dpr : 1) * drs.scale;
    const w = Math.max(1, Math.floor(canvas.clientWidth * dpr));
    const h = Math.max(1, Math.floor(canvas.clientHeight * dpr));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    post.resize(canvas.width, canvas.height, quality ? quality.clouds.width : 320);
  }
  window.addEventListener('resize', resize);

  // ------------------------------------------------------------ ambiente
  let lightning = 0;
  let nextLightning = 4;
  let beamAngle = 0;

  // Cor do sol pela própria atmosfera (a mesma do céu): quanto de cada cor
  // atravessa o ar até aqui. Ao meio-dia é quase branco; baixo, o azul some
  // primeiro, depois o verde, e o sol fica laranja e então vermelho.
  const sunTint = (() => {
    const RG = 6360e3;
    const RT = 6460e3;
    const BR = [5.802e-6, 13.558e-6, 33.1e-6];
    const BO = [0.65e-6, 1.881e-6, 0.085e-6];
    const trans = (sy) => {
      const cy = Math.sqrt(Math.max(0, 1 - sy * sy));
      const p = [0, RG + 50];
      const d = [cy, sy];
      const b = p[1] * d[1];
      const c = p[1] * p[1] - RT * RT;
      const tmax = -b + Math.sqrt(Math.max(b * b - c, 0));
      const od = [0, 0, 0];
      const N = 32;
      for (let i = 0; i < N; i++) {
        const f0 = i / N;
        const f1 = (i + 1) / N;
        const t = tmax * ((f0 + 0.5 / N) ** 2);
        const dtt = tmax * (f1 * f1 - f0 * f0);
        const x = d[0] * t;
        const y = p[1] + d[1] * t;
        const h = Math.hypot(x, y) - RG;
        const dr = Math.exp(-h / 8000);
        const dm = Math.exp(-h / 1200);
        const dO = Math.max(0, 1 - Math.abs(h - 25000) / 15000);
        for (let k = 0; k < 3; k++) od[k] += (BR[k] * dr + 1.8e-6 * dm + BO[k] * dO) * dtt;
      }
      return od.map((v) => Math.exp(-v));
    };
    const zenith = trans(1);
    const cache = new Map();
    return (sy) => {
      const key = Math.round(Math.max(sy, -0.05) * 400);
      if (!cache.has(key)) {
        const t = trans(Math.max(key / 400, 0.0));
        // um pouco quente mesmo ao meio-dia, como o sol de verdade visto daqui
        const warmth = [1, 0.965, 0.9];
        cache.set(key, t.map((v, k) => (v / zenith[k]) * warmth[k]));
      }
      return cache.get(key);
    };
  })();

  function environment(dt) {
    const theta = (settings.hour / 24) * Math.PI * 2 - Math.PI / 2;
    const sunDir = vec3.normalize([Math.cos(theta), Math.sin(theta) * 0.95, -0.35]);
    const moonDir = vec3.normalize([-sunDir[0] * 0.8, Math.max(-sunDir[1], 0.15) + 0.2, 0.45]);
    const sy = sunDir[1];
    const day = smoothstep(-0.12, 0.25, sy);
    const storm = settings.storm;

    const tint = sunTint(sy);
    const warm = [0, 1, 2].map((k) => tint[k] / Math.max(tint[0], 1e-3));
    const sunStrength = 2.6 * smoothstep(-0.03, 0.12, sy) * (1 - storm * 0.85);
    const sunColor = vec3.scale(warm, sunStrength);

    const dayAmb = [0.34, 0.42, 0.54];
    const nightAmb = [0.012, 0.018, 0.035];
    const ambient = [0, 1, 2].map((i) => lerp(nightAmb[i], dayAmb[i], day) * (1 - storm * 0.35));
    const twilight = smoothstep(-0.25, 0, sy) * (1 - smoothstep(0, 0.3, sy));
    ambient[0] += twilight * 0.06;
    ambient[1] += twilight * 0.03;

    // Relâmpagos durante a tempestade.
    lightning = Math.max(0, lightning - dt * 3.5);
    if (storm > 0.55) {
      nextLightning -= dt * storm;
      if (nextLightning <= 0) {
        lightning = 1;
        nextLightning = 3 + Math.random() * 9;
        audio.thunder(Math.random());
      }
    }
    const flicker = lightning > 0 ? lightning * (0.6 + 0.4 * Math.sin(performance.now() * 0.05)) : 0;

    const beamPower = Math.max(1 - smoothstep(-0.06, 0.12, sy), storm * 0.85);
    beamAngle += dt * 0.55;

    for (const i of [0, 1, 2]) ambient[i] += flicker * 0.4;

    // Luzes das casas acendem ao anoitecer (e num dia escuro de tempestade).
    const night = Math.max(1 - smoothstep(-0.1, 0.1, sy), storm * 0.6);
    const rain = smoothstep(0.3, 0.85, storm);
    const windAngle = (settings.windAngle * Math.PI) / 180;

    return {
      u_sunDir: sunDir,
      u_moonDir: moonDir,
      u_sunColor: sunColor,
      u_ambient: ambient,
      u_dayFactor: day,
      u_night: night,
      u_storm: storm,
      u_rain: rain,
      u_lightning: flicker,
      u_windDir: [Math.cos(windAngle), Math.sin(windAngle)],
      u_windSpeed: settings.wind + storm * 6,
      u_fogDensity: 0.00011 + storm * 0.0009 + rain * 0.0006,
      u_lampPos: lampPos,
      u_beamDir: [Math.cos(beamAngle), 0, -Math.sin(beamAngle)],
      u_beamPower: beamPower,
      u_shoreAmp: (0.25 + settings.wind * 0.035 + storm * 0.7) * settings.waveScale,
      u_terrainData: terrainTex,
      u_terrainExtent: island.extent,
      u_groundMask: groundMask,
      u_cloudOn: 1,
      u_cloudCoverage: lerp(0.42, 0.93, storm),
      beamAngle,
      exposure: lerp(3.2, 1.0, day) * (1 + storm * 0.35),
    };
  }

  // Câmera do sol para o mapa de sombras: olha a ilha de cima, na direção da luz.
  const shadowState = { dirty: true, frame: 0, sun: [0, 0, 0], viewProj: null, near: null, nearKey: '' };
  function lightMatrix(sunDir) {
    const eye = vec3.scale(sunDir, 1000);
    const up = Math.abs(sunDir[1]) > 0.99 ? [0, 0, 1] : [0, 1, 0];
    const view = mat4.lookAt(eye, [0, 0, 0], up);
    const proj = mat4.ortho(-SHADOW_HALF, SHADOW_HALF, -SHADOW_HALF, SHADOW_HALF, 300, 1700);
    return mat4.multiply(proj, view);
  }
  // Cascata de perto: mesma direção do sol, mas só NEAR_HALF metros em volta
  // do ponto que a câmera olha. O centro anda de texel em texel no espaço da
  // luz, para a borda das sombras não tremer quando a câmera se move.
  function nearLightMatrix(sunDir, center, size) {
    const eye = vec3.scale(sunDir, 1000);
    const up = Math.abs(sunDir[1]) > 0.99 ? [0, 0, 1] : [0, 1, 0];
    const view = mat4.lookAt(eye, [0, 0, 0], up);
    const texel = (2 * NEAR_HALF) / size;
    const lx = view[0] * center[0] + view[4] * center[1] + view[8] * center[2] + view[12];
    const ly = view[1] * center[0] + view[5] * center[1] + view[9] * center[2] + view[13];
    const lz = view[2] * center[0] + view[6] * center[1] + view[10] * center[2] + view[14];
    const cx = Math.round(lx / texel) * texel, cy = Math.round(ly / texel) * texel;
    const proj = mat4.ortho(cx - NEAR_HALF, cx + NEAR_HALF, cy - NEAR_HALF, cy + NEAR_HALF, -lz - 700, -lz + 700);
    return { viewProj: mat4.multiply(proj, view), key: `${Math.round(lx / texel)},${Math.round(ly / texel)}` };
  }
  function drawShadowMap(map, viewProj, env, oceanTextures, time) {
    gl.bindFramebuffer(gl.FRAMEBUFFER, map.fb);
    gl.viewport(0, 0, map.size, map.size);
    gl.disable(gl.BLEND);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LESS);
    gl.depthMask(true);
    gl.clear(gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.POLYGON_OFFSET_FILL);
    gl.polygonOffset(1.5, 3.0);
    const shadowCommon = { ...env, ...oceanTextures, u_routes: props.routes, u_time: time, u_cameraPos: camera.eye, u_viewProj: viewProj };
    progs.terrainShadow.use().set({ ...shadowCommon, u_meshSize: TERRAIN_MESH_SIZE });
    terrainMesh.draw();
    progs.propsShadow.use().set(shadowCommon);
    drawProps(viewProj);
    if (characters.ready) {
      progs.charsShadow.use().set({ ...shadowCommon, ...characters.uniforms() });
      characters.draw(progs.charsShadow);
    } else {
      progs.peopleShadow.use().set(shadowCommon);
      peopleMesh.draw();
    }
    gl.disable(gl.POLYGON_OFFSET_FILL);
  }

  // ------------------------------------------------------------ interface
  let shotWanted = false;
  const ui = setupUI({
    onShot: () => { shotWanted = true; },
    onWeather: debounce(() => ocean.setWeather(weatherParams()), 120),
    onQuality: (q) => applyQuality(q),
    onChoppy: (v) => { ocean.choppy = v; },
    onSound: async (on) => {
      if (on) await audio.start();
      else audio.stop();
    },
    onView: (view) => camera.flyTo(VIEWS[view](island, lampPos, props)),
  });

  applyQuality(settings.quality);
  document.getElementById('loading').hidden = true;

  // ------------------------------------------------------------ laço principal
  let last = performance.now();
  let time = 0;
  let cloudFrame = 0;
  const prevCloudView = { viewProj: null, eye: null };
  let fpsAcc = 0;
  let fpsFrames = 0;

  function frame(now) {
    const dt = clamp((now - last) / 1000, 0, 0.1);
    last = now;
    time += dt;
    fpsAcc += dt;
    fpsFrames++;
    drsUpdate(dt);
    if (fpsAcc > 0.5) {
      ui.setFps(Math.round(fpsFrames / fpsAcc), drs.scale);
      fpsAcc = 0;
      fpsFrames = 0;
    }
    if (settings.timeFlow) {
      settings.hour = (settings.hour + dt / 20) % 24;
      ui.syncHour();
    }

    resize();
    drsBegin();
    camera.update(dt);
    ocean.update(dt);
    const env = environment(dt);
    town.update(dt, time, settings.hour, env.u_rain, camera.eye);
    characters.setAgents(town.instances);

    const [ex, , ez] = camera.eye;
    const shoreDist = island.distanceAt(ex, ez);
    // Direção da praia mais próxima, no espaço da câmera, para o som.
    const gx = island.distanceAt(ex + 6, ez) - island.distanceAt(ex - 6, ez);
    const gz = island.distanceAt(ex, ez + 6) - island.distanceAt(ex, ez - 6);
    const gl2 = Math.hypot(gx, gz) || 1;
    const toShore = Math.sign(shoreDist) || 1;
    const sx = (-toShore * gx) / gl2;
    const sz = (-toShore * gz) / gl2;
    const yaw = camera.state.yaw;
    const surfPan = (sx * Math.cos(yaw) - sz * Math.sin(yaw)) * smoothstep(5, 60, Math.abs(shoreDist));
    audio.update(dt, {
      surfPan,
      rain: env.u_rain,
      night: env.u_night,
      onLand: smoothstep(0, 40, -shoreDist),
      shoreProximity: 1 - smoothstep(20, 400, Math.abs(shoreDist)),
      wind: settings.wind + settings.storm * 6,
      storm: settings.storm,
      height: camera.eye[1],
    });

    const tex = ocean.textures();
    const oceanTextures = {
      u_disp0: tex[0].disp, u_disp1: tex[1].disp, u_disp2: tex[2].disp,
      u_deriv0: tex[0].deriv, u_deriv1: tex[1].deriv, u_deriv2: tex[2].deriv,
      u_lengths: [tex[0].length, tex[1].length, tex[2].length],
      u_waveScale: settings.waveScale,
    };

    // ---------------------------------------------------------- sombras do sol
    const sunUp = env.u_sunDir[1] > 0.02;
    if (sunUp) {
      const moved = vec3.dot(env.u_sunDir, shadowState.sun) < 0.999995;
      shadowState.frame++;
      const periodic = quality.shadowEvery > 0 && shadowState.frame % quality.shadowEvery === 0;
      if (moved || periodic || shadowState.dirty) {
        shadowState.sun = env.u_sunDir;
        shadowState.viewProj = lightMatrix(env.u_sunDir);
        shadowState.dirty = false;
        drawShadowMap(shadowMap, shadowState.viewProj, env, oceanTextures, time);
      }
      // Cascata de perto: só quando a câmera está perto do chão.
      const nearUse = quality.near && camera.state.distance < 320;
      if (nearUse) {
        const nm = nearLightMatrix(env.u_sunDir, camera.state.target, nearMap.size);
        if (moved || periodic || nm.key !== shadowState.nearKey || !shadowState.near) {
          shadowState.near = nm.viewProj;
          shadowState.nearKey = nm.key;
          drawShadowMap(nearMap, nm.viewProj, env, oceanTextures, time);
        }
      } else {
        shadowState.near = null;
        shadowState.nearKey = '';
      }
    }

    // Atmosfera do quadro: uma textura pequena que o céu, a neblina e os reflexos leem.
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);
    gl.depthMask(false);
    post.pass(skyLut, progs.skyLut, { u_sunDir: env.u_sunDir });

    pickLamps(camera.eye);
    const common = {
      u_lamps: lampUniform,
      ...env,
      u_skyLut: skyLut.color,
      u_routes: props.routes,
      u_routeBoats: props.routeBoats,
      u_time: time,
      u_cameraPos: camera.eye,
      u_viewProj: camera.viewProj,
      u_resolution: [canvas.width, canvas.height],
      u_shadowMap: shadowMap.tex,
      u_lightViewProj: shadowState.viewProj || camera.viewProj,
      u_shadowOn: sunUp && shadowState.viewProj ? 1 : 0,
      u_shadowSize: shadowMap.size,
      u_shadowNear: nearMap.tex,
      u_nearViewProj: shadowState.near || camera.viewProj,
      u_nearOn: sunUp && shadowState.near ? 1 : 0,
      u_cloudNoise: cloudNoise,
      ...materials.uniforms(),
      u_pomSteps: quality.pom.steps,
      u_pomDist: quality.pom.dist,
      u_grassRadius: (quality.grass.far.n * quality.grass.far.s) / 2,
      u_grassNear: (quality.grass.near.n * quality.grass.near.s) / 2,
    };

    // ---------------------------------------------------------- nuvens volumétricas
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);
    gl.depthMask(false);
    post.pass(post.cloudTarget, progs.clouds, {
      ...common,
      u_invViewProj: camera.invViewProj,
      u_steps: quality.clouds.steps,
      u_lightSteps: quality.clouds.light,
      u_frameJitter: (cloudFrame++ * 0.6180339887) % 1,
    });
    const cloudTex = post.resolveClouds({
      invViewProj: camera.invViewProj,
      prevViewProj: prevCloudView.viewProj,
      cameraPos: camera.eye,
      prevCameraPos: prevCloudView.eye,
    });
    prevCloudView.viewProj = Float32Array.from(camera.viewProj);
    prevCloudView.eye = [...camera.eye];

    // ---------------------------------------------------------- cena em HDR
    const target = post.sceneTarget;
    gl.bindFramebuffer(gl.FRAMEBUFFER, target.fb);
    gl.viewport(0, 0, target.width, target.height);
    gl.clearColor(0, 0, 0, S.SKY_DISTANCE);
    gl.depthMask(true);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    // Céu
    gl.disable(gl.DEPTH_TEST);
    gl.depthMask(false);
    gl.disable(gl.BLEND);
    progs.sky.use().set({
      ...common, u_invViewProj: camera.invViewProj, u_clouds: cloudTex, u_cloudsOn: 1,
    });
    fullscreen.draw();

    // Ilha, vila, farol, barcos e plantas
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.depthMask(true);
    progs.terrain.use().set({ ...common, u_meshSize: TERRAIN_MESH_SIZE });
    terrainMesh.draw();
    progs.props.use().set({ ...common, ...oceanTextures });
    drawProps(camera.viewProj);
    if (characters.ready) {
      progs.chars.use().set({ ...common, ...oceanTextures, ...characters.uniforms() });
      characters.draw(progs.chars);
    } else {
      progs.people.use().set({ ...common, ...oceanTextures });
      peopleMesh.draw();
    }
    // Gaivotas sobre a enseada.
    progs.birds.use().set(common);
    birdMesh.draw(Math.min(quality.birds, birdMesh.instanceCount));
    // Grama: anel de perto (denso e fino) e anel de longe (começa onde o outro acaba).
    const { near, far } = quality.grass;
    const nearR = (near.n * near.s) / 2;
    // O anel de perto vai ficando ralo e de folhas mais largas até chegar na
    // densidade do anel de longe, para não aparecer um degrau entre os dois.
    const thinTo = (near.s / far.s) ** 2;
    for (const [ring, inner] of [[near, 0], [far, nearR]]) {
      const isNear = inner === 0;
      progs.grass.use().set({
        ...common, u_gridN: ring.n, u_spacing: ring.s, u_radius: (ring.n * ring.s) / 2, u_inner: inner, u_bladeWidth: ring.w,
        u_thinTo: isNear ? thinTo : 1, u_widthTo: isNear ? far.w / near.w : 1,
      });
      grassMesh.draw(ring.n * ring.n);
    }

    // O mar precisa enxergar o que já foi desenhado (fundo, reflexos).
    post.copyScene();
    if (quality.ao) {
      post.ambientOcclusion({
        invViewProj: camera.invViewProj, cameraPos: camera.eye,
        projScale: camera.proj[5] * canvas.height * 0.25,
      });
      gl.bindFramebuffer(gl.FRAMEBUFFER, post.sceneTarget.fb);
      gl.viewport(0, 0, canvas.width, canvas.height);
    }
    progs.ocean.use().set({
      ...common,
      ...oceanTextures,
      u_scene: post.sceneCopy,
      u_ssrSteps: quality.ssr,
      u_gridNear: quality.grid >= 300 ? 55 : 70,
      u_gridFar: 9000,
      u_gridRes: quality.grid,
    });
    oceanMesh.draw();

    // Facho e brilho do farol (somam luz e mantêm a distância guardada no alfa).
    gl.enable(gl.BLEND);
    gl.depthMask(false);
    if (env.u_beamPower > 0.01) {
      gl.blendFuncSeparate(gl.ONE, gl.ONE, gl.ZERO, gl.ONE);
      progs.beam.use().set({
        u_viewProj: camera.viewProj, u_origin: lampPos, u_angle: env.beamAngle,
        u_cameraPos: camera.eye, u_beamPower: env.u_beamPower, u_storm: env.u_storm, u_rain: env.u_rain,
      });
      beamMesh.draw();
      progs.glow.use().set({
        u_view: camera.view, u_proj: camera.proj, u_origin: lampPos, u_size: 9,
        u_power: env.u_beamPower * 6,
      });
      quad.draw();
    }

    // Fumaça das chaminés (transparente: não escreve profundidade nem mexe no alfa).
    if (chimneyCount > 0) {
      gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE);
      const v = camera.view;
      progs.smoke.use().set({
        ...common, u_chimneys: chimneys, u_puffs: quality.puffs,
        u_camRight: [v[0], v[4], v[8]], u_camUp: [v[1], v[5], v[9]],
      });
      smokeMesh.draw(chimneyCount * quality.puffs);
    }

    // Chuva
    const drops = Math.floor(quality.rain * env.u_rain);
    if (drops > 0) {
      gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE);
      progs.rain.use().set({ ...common, u_projScale: camera.proj[5] });
      rainMesh.draw(drops);
    }
    gl.disable(gl.BLEND);
    gl.depthMask(true);

    // ---------------------------------------------------------- raios de sol
    const raysOn = quality.rays > 0 && common.u_shadowOn > 0 && env.u_sunDir[1] > 0.03;
    if (raysOn) {
      gl.disable(gl.DEPTH_TEST);
      post.pass(post.raysTarget, progs.godrays, {
        ...common,
        u_scene: post.sceneTarget.color,
        u_invViewProj: camera.invViewProj,
        u_steps: quality.rays,
      });
    }

    // ---------------------------------------------------------- imagem final
    const night = env.u_night;
    const storm = settings.storm;
    // Onde o sol cai na tela, para os reflexos da lente.
    const sd = env.u_sunDir;
    const sp = [camera.eye[0] + sd[0] * 5000, camera.eye[1] + sd[1] * 5000, camera.eye[2] + sd[2] * 5000];
    const vp = camera.viewProj;
    const cw = vp[3] * sp[0] + vp[7] * sp[1] + vp[11] * sp[2] + vp[15];
    let sunScreen = [0, 0, 0];
    if (cw > 0 && sd[1] > -0.02) {
      const sx = (vp[0] * sp[0] + vp[4] * sp[1] + vp[8] * sp[2] + vp[12]) / cw;
      const sy2 = (vp[1] * sp[0] + vp[5] * sp[1] + vp[9] * sp[2] + vp[13]) / cw;
      const inside = Math.max(Math.abs(sx), Math.abs(sy2));
      sunScreen = [sx * 0.5 + 0.5, sy2 * 0.5 + 0.5, (1 - smoothstep(0.85, 1.0, inside)) * smoothstep(-0.02, 0.06, sd[1])];
    }
    post.render({
      lens: settings.lens ? 1 : 0,
      sunScreen,
      sunTint: env.u_sunColor,
      exposure: env.exposure,
      bloomThreshold: 1.0,
      bloomStrength: 0.05 + 0.08 * night + 0.03 * storm,
      saturation: lerp(1.08, 0.78, storm) * lerp(1.0, 0.94, night * (1 - storm)),
      contrast: lerp(1.06, 1.02, storm),
      // A noite azulada agora vem da visão noturna (só nas partes escuras).
      tint: [lerp(1.02, 0.98, night), 1.0, lerp(0.97, 1.02, night)],
      scotopic: night,
      sharpen: settings.sharpen ? 0.45 : 0,
      vignette: 0.28,
      time,
      lightning: env.u_lightning,
      fxaa: true,
      raysStrength: raysOn ? 1.0 : 0.0,
    });
    drsEnd();
    if (shotWanted) {
      // Foto: lida logo depois de desenhar, antes do navegador limpar a tela.
      shotWanted = false;
      const stamp = fmtStamp(settings.hour);
      canvas.toBlob((blob) => {
        if (!blob) return;
        const a = document.createElement('a');
        a.href = globalThis.URL.createObjectURL(blob);
        a.download = `coastal-waves-${stamp}.png`;
        a.click();
        setTimeout(() => globalThis.URL.revokeObjectURL(a.href), 2000);
      }, 'image/png');
    }

    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
}

// Pontos de vista prontos.
const VIEWS = {
  ilha: () => ({ target: [60, 0, 40], distance: 1050, yaw: 0.95, pitch: 0.3 }),
  vila: (island, lamp, props) => {
    const [x, z] = props.villageCenter;
    // Olha a vila do mar, de frente para a enseada.
    const yaw = Math.atan2(Math.cos(props.villageAngle), Math.sin(props.villageAngle));
    return { target: [x, 0, z], distance: 150, yaw, pitch: 0.2 };
  },
  praia: (island) => {
    // procura um trecho de praia a oeste da ilha
    let x = -150;
    while (x > -800 && island.heightAt(x, 40) > 0.5) x -= 5;
    return { target: [x + 12, 0, 40], distance: 60, yaw: -1.35, pitch: 0.08 };
  },
  farol: (island, lamp) => ({ target: [lamp[0], 0, lamp[2]], distance: 170, yaw: 1.75, pitch: 0.22 }),
  marAberto: () => ({ target: [1100, 0, 900], distance: 120, yaw: 0.6, pitch: 0.06 }),
};
function debounce(fn, ms) {
  let t = null;
  return (...args) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...args), ms);
  };
}

function fmtStamp(h) {
  const hh = Math.floor(h);
  const mm = Math.floor((h - hh) * 60);
  return `${String(hh).padStart(2, '0')}h${String(mm).padStart(2, '0')}`;
}

function setupUI({ onWeather, onQuality, onChoppy, onSound, onView, onShot }) {
  const $ = (id) => document.getElementById(id);
  const bindRange = (id, key, fmt, after) => {
    const input = $(id);
    const out = $(`${id}-out`);
    const sync = () => {
      input.value = settings[key];
      out.textContent = fmt(settings[key]);
    };
    input.addEventListener('input', () => {
      settings[key] = parseFloat(input.value);
      out.textContent = fmt(settings[key]);
      if (after) after(settings[key]);
      saveSettings();
    });
    sync();
    return sync;
  };

  const fmtHour = (h) => {
    const hh = Math.floor(h);
    const mm = Math.floor((h - hh) * 60);
    return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
  };
  const syncHour = bindRange('hour', 'hour', fmtHour);
  const syncWind = bindRange('wind', 'wind', (v) => `${Math.round(v * 3.6)} km/h`, onWeather);
  const syncAngle = bindRange('windAngle', 'windAngle', (v) => `${Math.round(v)}°`, onWeather);
  const syncStorm = bindRange('storm', 'storm', (v) => `${Math.round(v * 100)}%`, onWeather);
  bindRange('waveScale', 'waveScale', (v) => `${v.toFixed(1)}×`);
  bindRange('choppy', 'choppy', (v) => v.toFixed(1), onChoppy);

  for (const key of ['lens', 'sharpen', 'dynamicRes']) {
    const box = $(key);
    box.checked = settings[key];
    box.addEventListener('change', () => { settings[key] = box.checked; saveSettings(); });
  }
  $('shot').addEventListener('click', onShot);
  const help = $('help');
  const toggleHelp = (show = help.hidden) => { help.hidden = !show; };
  $('helpBtn').addEventListener('click', () => toggleHelp());
  $('timeFlow').checked = settings.timeFlow;
  $('timeFlow').addEventListener('change', (e) => { settings.timeFlow = e.target.checked; saveSettings(); });

  const quality = $('quality');
  quality.value = settings.quality;
  quality.addEventListener('change', () => {
    settings.quality = quality.value;
    onQuality(quality.value);
    saveSettings();
  });

  for (const btn of document.querySelectorAll('[data-preset]')) {
    btn.addEventListener('click', () => {
      Object.assign(settings, PRESETS[btn.dataset.preset]);
      syncHour();
      syncWind();
      syncAngle();
      syncStorm();
      onWeather();
      saveSettings();
      for (const b of document.querySelectorAll('[data-preset]')) b.setAttribute('aria-pressed', String(b === btn));
    });
  }
  for (const btn of document.querySelectorAll('[data-view]')) {
    btn.addEventListener('click', () => onView(btn.dataset.view));
  }

  const sound = $('sound');
  let soundOn = false;
  sound.addEventListener('click', async () => {
    soundOn = !soundOn;
    sound.textContent = soundOn ? 'Som: ligado' : 'Som: desligado';
    sound.setAttribute('aria-pressed', String(soundOn));
    await onSound(soundOn);
  });

  const panel = $('panel');
  $('toggle').addEventListener('click', () => {
    const open = panel.classList.toggle('closed');
    $('toggle').setAttribute('aria-expanded', String(!open));
  });
  if (matchMedia('(max-width: 640px)').matches) panel.classList.add('closed');

  // Modo foto: a tecla H (ou o botão) esconde toda a interface.
  const photo = $('photo');
  const setPhoto = (on) => {
    document.body.classList.toggle('photo', on);
    photo.setAttribute('aria-pressed', String(on));
  };
  photo.addEventListener('click', () => setPhoto(true));
  window.addEventListener('keydown', (e) => {
    if (e.target instanceof HTMLInputElement || e.target.tagName === 'SELECT') return;
    if (e.key === 'h' || e.key === 'H') setPhoto(!document.body.classList.contains('photo'));
    else if (e.key === 'p' || e.key === 'P') onShot();
    else if (e.key === '?') toggleHelp();
    else if (e.key === 'Escape') { setPhoto(false); toggleHelp(false); }
  });

  // Relógio no canto: hora do jogo e o tempo que faz.
  const clock = $('clock');
  const weatherWord = () => {
    if (settings.storm > 0.6) return 'Tempestade';
    if (settings.storm > 0.3) return 'Chuvoso';
    if (settings.storm > 0.15) return 'Nublado';
    const h = settings.hour;
    return h < 5 || h >= 19 ? 'Noite clara' : 'Céu aberto';
  };
  let lastClock = '';
  const updateClock = () => {
    const text = `${fmtHour(settings.hour)} · ${weatherWord()} · vento ${Math.round(settings.wind * 3.6)} km/h`;
    if (text !== lastClock) { clock.textContent = text; lastClock = text; }
  };
  updateClock();

  const fps = $('fps');
  return {
    setFps: (v, scale = 1) => {
      fps.textContent = scale < 1 ? `${v} fps · ${Math.round(scale * 100)}%` : `${v} fps`;
      fps.title = scale < 1 ? 'Resolução reduzida para manter o jogo fluido' : '';
      updateClock();
    },
    syncHour: () => { syncHour(); updateClock(); },
  };
}

// Deixa a mensagem de carregamento aparecer antes de gerar a ilha.
setTimeout(() => {
  try {
    main();
  } catch (err) {
    console.error(err);
    showError(`Algo deu errado ao iniciar a simulação: ${err.message}`);
  }
}, 30);
