// Coastal Waves: junta a simulação do mar, a ilha, o farol, o céu e a interface.

import { createContext, Program, Mesh, createTexture, createFullscreenTriangle, gridGeometry } from './gl.js';
import { OceanFFT, defaultCascades } from './ocean-fft.js';
import { generateIsland } from './island.js';
import { lighthouseGeometry, beamGeometry } from './geometry.js';
import { OrbitCamera } from './camera.js';
import { OceanAudio } from './audio.js';
import { clamp, lerp, smoothstep, vec3 } from './math.js';
import * as S from './shaders/scene.js';

const QUALITY = {
  baixa: { fft: 128, grid: 160, dpr: 1 },
  media: { fft: 256, grid: 256, dpr: 1.5 },
  alta: { fft: 256, grid: 384, dpr: 2 },
};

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
  quality: matchMedia('(pointer: coarse)').matches ? 'baixa' : 'media',
};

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
    data: island.data, filter: gl.LINEAR, wrap: gl.CLAMP_TO_EDGE,
  });

  const progs = {
    sky: new Program(gl, S.SKY_VS, S.SKY_FS, 'céu'),
    ocean: new Program(gl, S.OCEAN_VS, S.OCEAN_FS, 'mar'),
    terrain: new Program(gl, S.TERRAIN_VS, S.TERRAIN_FS, 'ilha'),
    lighthouse: new Program(gl, S.LIGHTHOUSE_VS, S.LIGHTHOUSE_FS, 'farol'),
    beam: new Program(gl, S.BEAM_VS, S.BEAM_FS, 'facho'),
    glow: new Program(gl, S.GLOW_VS, S.GLOW_FS, 'brilho'),
    rain: new Program(gl, S.SKY_VS, S.RAIN_FS, 'chuva'),
  };

  const fullscreen = createFullscreenTriangle(gl);
  const terrainMesh = new Mesh(gl, gridGeometry(320));
  const lh = lighthouseGeometry();
  const lighthouseMesh = new Mesh(gl, lh);
  const beamMesh = new Mesh(gl, beamGeometry());
  const quad = (() => {
    const positions = new Float32Array([-1, -1, 1, -1, 1, 1, -1, 1]);
    positions.size = 2;
    return new Mesh(gl, { positions, indices: new Uint16Array([0, 1, 2, 0, 2, 3]) });
  })();
  const lampPos = [island.lighthouse[0], island.lighthouse[1] + lh.lampHeight, island.lighthouse[2]];

  let ocean = null;
  let oceanMesh = null;
  let quality = null;
  function applyQuality(name) {
    quality = QUALITY[name];
    ocean = new OceanFFT(gl, caps, { size: quality.fft, cascades: defaultCascades() });
    ocean.choppy = settings.choppy;
    ocean.setWeather(weatherParams());
    oceanMesh = new Mesh(gl, gridGeometry(quality.grid));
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
    target: [180, 0, -60],
    distance: 720,
    yaw: 2.35,
    pitch: 0.16,
    groundAt: island.heightAt,
  });

  const audio = new OceanAudio();

  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, quality ? quality.dpr : 1);
    const w = Math.floor(canvas.clientWidth * dpr);
    const h = Math.floor(canvas.clientHeight * dpr);
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
  }
  window.addEventListener('resize', resize);

  // ------------------------------------------------------------ ambiente
  let lightning = 0;
  let nextLightning = 4;
  let beamAngle = 0;

  function environment(dt) {
    const theta = (settings.hour / 24) * Math.PI * 2 - Math.PI / 2;
    const sunDir = vec3.normalize([Math.cos(theta), Math.sin(theta) * 0.95, -0.35]);
    const moonDir = vec3.normalize([-sunDir[0] * 0.8, Math.max(-sunDir[1], 0.15) + 0.2, 0.45]);
    const sy = sunDir[1];
    const day = smoothstep(-0.12, 0.25, sy);
    const storm = settings.storm;

    const low = smoothstep(-0.02, 0.35, sy);
    const warm = [1.0, lerp(0.45, 0.95, low), lerp(0.2, 0.86, low)];
    const sunStrength = 2.6 * smoothstep(-0.03, 0.12, sy) * (1 - storm * 0.85);
    const sunColor = vec3.scale(warm, sunStrength);

    const dayAmb = [0.24, 0.3, 0.4];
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

    return {
      u_sunDir: sunDir,
      u_moonDir: moonDir,
      u_sunColor: sunColor,
      u_ambient: ambient,
      u_dayFactor: day,
      u_storm: storm,
      u_lightning: flicker,
      u_windDir: [Math.cos((settings.windAngle * Math.PI) / 180), Math.sin((settings.windAngle * Math.PI) / 180)],
      u_exposure: lerp(3.2, 1.0, day) * (1 + storm * 0.35),
      u_fogDensity: 0.00011 + storm * 0.0009,
      u_lampPos: lampPos,
      u_beamDir: [Math.cos(beamAngle), 0, -Math.sin(beamAngle)],
      u_beamPower: beamPower,
      u_shoreAmp: (0.25 + settings.wind * 0.035 + storm * 0.7) * settings.waveScale,
      u_terrainData: terrainTex,
      u_terrainExtent: island.extent,
      beamAngle,
    };
  }

  // ------------------------------------------------------------ interface
  const ui = setupUI({
    onWeather: debounce(() => ocean.setWeather(weatherParams()), 120),
    onQuality: (q) => applyQuality(q),
    onChoppy: (v) => { ocean.choppy = v; },
    onSound: async (on) => {
      if (on) await audio.start();
      else audio.stop();
    },
    onView: (view) => camera.flyTo(VIEWS[view](island, lampPos)),
  });

  applyQuality(settings.quality);
  document.getElementById('loading').hidden = true;

  // ------------------------------------------------------------ laço principal
  let last = performance.now();
  let time = 0;
  let fpsAcc = 0;
  let fpsFrames = 0;

  function frame(now) {
    const dt = clamp((now - last) / 1000, 0, 0.1);
    last = now;
    time += dt;
    fpsAcc += dt;
    fpsFrames++;
    if (fpsAcc > 0.5) {
      ui.setFps(Math.round(fpsFrames / fpsAcc));
      fpsAcc = 0;
      fpsFrames = 0;
    }
    if (settings.timeFlow) {
      settings.hour = (settings.hour + dt / 20) % 24;
      ui.syncHour();
    }

    resize();
    camera.update(dt);
    ocean.update(dt);
    const env = environment(dt);

    const shoreDist = island.distanceAt(camera.eye[0], camera.eye[2]);
    audio.update(dt, {
      shoreProximity: 1 - smoothstep(20, 400, Math.abs(shoreDist)),
      wind: settings.wind + settings.storm * 6,
      storm: settings.storm,
      height: camera.eye[1],
    });

    const common = {
      ...env,
      u_time: time,
      u_cameraPos: camera.eye,
      u_viewProj: camera.viewProj,
    };

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clearColor(0, 0, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    // Céu
    gl.disable(gl.DEPTH_TEST);
    gl.depthMask(false);
    gl.disable(gl.BLEND);
    progs.sky.use().set({ ...common, u_invViewProj: camera.invViewProj });
    fullscreen.draw();

    // Ilha e farol
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.depthMask(true);
    progs.terrain.use().set({ ...common, u_meshSize: 1400 });
    terrainMesh.draw();
    progs.lighthouse.use().set({ ...common, u_origin: island.lighthouse });
    lighthouseMesh.draw();

    // Mar
    const tex = ocean.textures();
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    progs.ocean.use().set({
      ...common,
      u_disp0: tex[0].disp, u_disp1: tex[1].disp, u_disp2: tex[2].disp,
      u_deriv0: tex[0].deriv, u_deriv1: tex[1].deriv, u_deriv2: tex[2].deriv,
      u_lengths: [tex[0].length, tex[1].length, tex[2].length],
      u_waveScale: settings.waveScale,
      u_gridNear: quality.grid >= 300 ? 55 : 70,
      u_gridFar: 9000,
      u_gridRes: quality.grid,
    });
    oceanMesh.draw();

    // Facho e brilho do farol
    if (env.u_beamPower > 0.01) {
      gl.blendFunc(gl.ONE, gl.ONE);
      gl.depthMask(false);
      progs.beam.use().set({
        u_viewProj: camera.viewProj, u_origin: lampPos, u_angle: env.beamAngle,
        u_cameraPos: camera.eye, u_beamPower: env.u_beamPower, u_storm: env.u_storm,
        u_exposure: env.u_exposure,
      });
      beamMesh.draw();
      progs.glow.use().set({
        u_view: camera.view, u_proj: camera.proj, u_origin: lampPos, u_size: 9,
        u_power: env.u_beamPower * 1.2,
      });
      quad.draw();
    }

    // Chuva
    if (settings.storm > 0.3) {
      gl.disable(gl.DEPTH_TEST);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      progs.rain.use().set({
        u_resolution: [canvas.width, canvas.height], u_time: time,
        u_rain: smoothstep(0.3, 1, settings.storm), u_lightning: env.u_lightning,
      });
      fullscreen.draw();
    }
    gl.depthMask(true);
    gl.disable(gl.BLEND);

    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
}

// Pontos de vista prontos.
const VIEWS = {
  ilha: () => ({ target: [100, 0, -20], distance: 900, yaw: 2.2, pitch: 0.32 }),
  praia: (island) => {
    // procura um trecho de praia a oeste da ilha
    let x = -150;
    while (x > -600 && island.heightAt(x, 40) > 0.5) x -= 5;
    return { target: [x + 10, 0, 40], distance: 60, yaw: -1.3, pitch: 0.08 };
  },
  farol: (island, lamp) => ({ target: [lamp[0], 0, lamp[2]], distance: 160, yaw: 1.2, pitch: 0.25 }),
  marAberto: () => ({ target: [900, 0, 700], distance: 120, yaw: 0.6, pitch: 0.06 }),
};

function debounce(fn, ms) {
  let t = null;
  return (...args) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...args), ms);
  };
}

function setupUI({ onWeather, onQuality, onChoppy, onSound, onView }) {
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

  $('timeFlow').checked = settings.timeFlow;
  $('timeFlow').addEventListener('change', (e) => { settings.timeFlow = e.target.checked; });

  const quality = $('quality');
  quality.value = settings.quality;
  quality.addEventListener('change', () => {
    settings.quality = quality.value;
    onQuality(quality.value);
  });

  for (const btn of document.querySelectorAll('[data-preset]')) {
    btn.addEventListener('click', () => {
      Object.assign(settings, PRESETS[btn.dataset.preset]);
      syncHour();
      syncWind();
      syncAngle();
      syncStorm();
      onWeather();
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

  const fps = $('fps');
  return {
    setFps: (v) => { fps.textContent = `${v} fps`; },
    syncHour,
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
