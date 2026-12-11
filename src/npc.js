// Moradores com rotina: cada um tem casa, profissão, amigos e um dia.
// Acordam, saem de casa, vão pescar no cais, fazer feira, olhar as lojas,
// sentar no banco da orla, ver o pôr do sol na praia, juntar na praça à
// noitinha e voltam para casa. No caminho andam pela mão direita, desviam uns
// dos outros e de você, param para conversar quando encontram um amigo e
// cumprimentam quem chega perto. Com chuva, correm para casa.
//
// A simulação roda aqui (CPU) e o resultado vai para a placa de vídeo como
// instâncias do tipo 6: [x, y, z, direção, 6 + 0,4·semente, clipe, início do
// clipe, velocidade da animação (negativa = com vara; 0 = em casa)].

import { rng, clamp } from './math.js';

// Mesma ordem dos clipes em characters.js (CLIP_ORDER).
const C = { PARADO: 0, PARADO2: 1, ANDA: 2, ANDA2: 3, ANDA3: 4, MEXENDO: 5, SENTADO: 6, JOGANDO: 7, PEGANDO: 8, USANDO: 9, CORRENDO: 10 };
const WALK_RATE = 1.3;
const RUN_RATE = 1.0;
const TAU = Math.PI * 2;

const wrapAngle = (a) => ((a + Math.PI) % TAU + TAU) % TAU - Math.PI;
const headingOf = (dx, dz) => Math.atan2(dx, dz);

// O que cada tipo de morador gosta de fazer em cada parte do dia (pesos).
const PROFILES = {
  pescador: {
    manha: { pesca: 6, feira: 1, praia: 1 },
    tarde: { pesca: 3, banco: 2, loja: 1, visita: 1 },
    noite: { praca: 3, banco: 2, visita: 1, porta: 1 },
  },
  comprador: {
    manha: { feira: 4, loja: 3, igreja: 1, visita: 1 },
    tarde: { loja: 2, visita: 2, banco: 1, praia: 1, porta: 1 },
    noite: { praca: 3, igreja: 1, banco: 1, visita: 1, porta: 2 },
  },
  aposentado: {
    manha: { banco: 4, feira: 2, igreja: 2 },
    tarde: { banco: 3, praca: 2, visita: 2, porta: 2 },
    noite: { banco: 2, praca: 3, igreja: 1, porta: 3 },
  },
  jovem: {
    manha: { praia: 4, loja: 1, pesca: 1 },
    tarde: { praia: 4, praca: 2, visita: 1, loja: 1 },
    noite: { praca: 5, praia: 2, banco: 1 },
  },
};
const PROFILE_NAMES = Object.keys(PROFILES);

// Atividades no lugar: animação, direção e quanto tempo ficam (s).
const ACTS = {
  pesca: { dur: [70, 180] },
  feira: { dur: [25, 60] },
  loja: { dur: [20, 50] },
  banco: { dur: [50, 140] },
  praia: { dur: [40, 110] },
  praca: { dur: [45, 120] },
  igreja: { dur: [25, 60] },
  visita: { dur: [30, 80] },
  porta: { dur: [60, 160] }, // na porta de casa, vendo a rua
  abrigo: { dur: [9999, 9999] }, // debaixo de um toldo até a chuva passar
};

class Heap {
  constructor() {
    this.a = [];
  }

  push(id, d) {
    const a = this.a;
    a.push([d, id]);
    let i = a.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (a[p][0] <= a[i][0]) break;
      [a[p], a[i]] = [a[i], a[p]];
      i = p;
    }
  }

  pop() {
    const a = this.a;
    const top = a[0];
    const last = a.pop();
    if (a.length) {
      a[0] = last;
      let i = 0;
      for (;;) {
        const l = i * 2 + 1;
        const r = l + 1;
        let m = i;
        if (l < a.length && a[l][0] < a[m][0]) m = l;
        if (r < a.length && a[r][0] < a[m][0]) m = r;
        if (m === i) break;
        [a[m], a[i]] = [a[i], a[m]];
        i = m;
      }
    }
    return top;
  }

  get size() {
    return this.a.length;
  }
}

export class Town {
  constructor(nav, { count = 34, seed = 77, heightAt = () => 0 } = {}) {
    this.nav = nav;
    this.heightAt = heightAt;
    this.rand = rng(seed);
    this.clipSpeed = new Array(11).fill(1.1);
    this.clipLen = new Array(11).fill(1.5);
    const rand = this.rand;
    const n = Math.min(count, nav.homes.length * 2);
    this.count = n;
    this.instances = new Float32Array(n * 8);
    this.agents = [];
    this.byKind = {};
    nav.pois.forEach((p, i) => (this.byKind[p.kind] ||= []).push(i));
    this.poiBusy = new Map(); // lugar ocupado por quem
    this.shelterUse = new Map(); // quantos debaixo de cada toldo
    this.rain = 0;
    // Casas: até dois moradores por casa, espalhados pela vila.
    const homeOrder = nav.homes.map((_, i) => i).sort(() => rand() - 0.5);
    for (let i = 0; i < n; i++) {
      const profile = PROFILE_NAMES[Math.floor(rand() * PROFILE_NAMES.length)];
      const walkClip = profile === 'aposentado' ? C.ANDA3 : (rand() < 0.5 ? C.ANDA : C.ANDA2);
      this.agents.push({
        id: i,
        seed: rand(),
        home: homeOrder[i % homeOrder.length],
        profile,
        walkClip,
        pace: profile === 'aposentado' ? 0.85 : (profile === 'jovem' ? 1.08 : 0.95 + rand() * 0.1),
        lane: 0.7 + rand() * 0.6, // mão direita da rua
        wake: 5.5 + rand() * 2.5,
        sleep: profile === 'jovem' ? 22.5 + rand() * 1.5 : 20.5 + rand() * 1.5,
        friends: [],
        state: 'home',
        pos: [0, 0, 0],
        heading: rand() * TAU,
        path: [],
        pathIdx: 0,
        target: null,
        timer: rand() * 20,
        clip: C.PARADO,
        t0: 0,
        rate: 0,
        rod: false,
        act: null,
        partner: -1,
        chatCool: 10 + rand() * 30,
        greetCool: 0,
        check: rand() * 4,
        idleTimer: 0,
      });
    }
    // Cada um tem 2 a 4 amigos (vizinhos de rua têm mais chance).
    for (const a of this.agents) {
      const ha = nav.homes[a.home];
      const others = this.agents.filter((o) => o !== a)
        .map((o) => ({ o, d: Math.hypot(nav.homes[o.home].x - ha.x, nav.homes[o.home].z - ha.z) + rand() * 120 }))
        .sort((p, q) => p.d - q.d);
      for (const { o } of others.slice(0, 2 + Math.floor(rand() * 3))) {
        if (!a.friends.includes(o.id)) a.friends.push(o.id);
        if (!o.friends.includes(a.id)) o.friends.push(a.id);
      }
    }
    this.started = false;
    this.hourRate = 0;
  }

  // Velocidade a pé de cada clipe (m/s) e duração, vindas dos personagens.
  setClips(clips, fps) {
    for (let i = 0; i < 11; i++) {
      if (clips[i * 4 + 2] > 0) this.clipSpeed[i] = clips[i * 4 + 2];
      if (clips[i * 4 + 1] > 0) this.clipLen[i] = clips[i * 4 + 1] / fps;
    }
  }

  period(hour) {
    if (hour < 11.5) return 'manha';
    if (hour < 17.2) return 'tarde';
    return 'noite';
  }

  // O que o morador quer fazer agora.
  wants(a, hour, rain) {
    if (rain > 0.35) return 'casa';
    // Com o relógio correndo, quem mora longe sai mais cedo para chegar na hora.
    let early = 0;
    if (this.hourRate > 0 && a.state !== 'home') {
      const h = this.nav.homes[a.home];
      early = Math.min(3, (Math.hypot(h.x - a.pos[0], h.z - a.pos[2]) * 1.3 / 1.4) * this.hourRate);
    }
    if (hour < a.wake || hour >= a.sleep - early) return 'casa';
    if (hour > 11.8 && hour < 12.8 && a.seed < 0.5) return 'casa'; // almoço
    return null;
  }

  pickActivity(a, hour) {
    const w = PROFILES[a.profile][this.period(hour)];
    // um pouco de casa de vez em quando, para entrar e sair gente
    const entries = Object.entries({ ...w, casa: 0.6 });
    let total = 0;
    for (const [, v] of entries) total += v;
    let r = this.rand() * total;
    for (const [k, v] of entries) {
      r -= v;
      if (r <= 0) return k;
    }
    return 'banco';
  }

  // Escolhe um lugar livre do tipo, preferindo os perto de onde está.
  pickPoi(a, kind) {
    const nav = this.nav;
    if (kind === 'porta') {
      const h = nav.homes[a.home];
      const out = h.h + Math.PI;
      return { kind, x: h.x + Math.sin(out) * 0.5, y: h.y, z: h.z + Math.cos(out) * 0.5, h: out, node: h.node };
    }
    if (kind === 'visita') {
      const fid = a.friends[Math.floor(this.rand() * a.friends.length)];
      if (fid === undefined) return null;
      const h = nav.homes[this.agents[fid].home];
      return { kind, x: h.x, y: h.y, z: h.z, h: h.h, node: h.node, key: `v${fid}` };
    }
    const list = this.byKind[kind];
    if (!list || !list.length) return null;
    let best = null;
    let bw = -1;
    for (const i of list) {
      const p = nav.pois[i];
      const busy = this.poiBusy.get(i);
      if (busy !== undefined && busy !== a.id && kind !== 'praca') continue;
      const d = Math.hypot(p.x - a.pos[0], p.z - a.pos[2]);
      const wgt = this.rand() / (1 + d / 90);
      if (wgt > bw) {
        bw = wgt;
        best = i;
      }
    }
    if (best === null) return null;
    return { ...nav.pois[best], key: best };
  }

  release(a) {
    for (const [k, v] of this.poiBusy) if (v === a.id) this.poiBusy.delete(k);
    if (a.target && a.target.kind === 'abrigo' && a.target.shelter !== undefined) {
      const u = (this.shelterUse.get(a.target.shelter) || 1) - 1;
      this.shelterUse.set(a.target.shelter, Math.max(0, u));
      a.target.shelter = undefined;
    }
  }

  // Caminho mais curto no grafo das ruas (Dijkstra).
  route(from, to) {
    const { nodes, adj } = this.nav;
    if (from === to) return [to];
    const dist = new Float64Array(nodes.length).fill(Infinity);
    const prev = new Int32Array(nodes.length).fill(-1);
    const heap = new Heap();
    dist[from] = 0;
    heap.push(from, 0);
    while (heap.size) {
      const [d, u] = heap.pop();
      if (u === to) break;
      if (d > dist[u]) continue;
      const [ux, , uz] = nodes[u];
      for (const v of adj[u]) {
        const nd = d + Math.hypot(nodes[v][0] - ux, nodes[v][2] - uz);
        if (nd < dist[v]) {
          dist[v] = nd;
          prev[v] = u;
          heap.push(v, nd);
        }
      }
    }
    if (prev[to] < 0) return [];
    const path = [];
    for (let v = to; v >= 0; v = prev[v]) path.push(v);
    return path.reverse();
  }

  nearestNode(x, z) {
    let best = 0;
    let bd = Infinity;
    this.nav.nodes.forEach(([nx, , nz], i) => {
      const d = (nx - x) ** 2 + (nz - z) ** 2;
      if (d < bd) {
        bd = d;
        best = i;
      }
    });
    return best;
  }

  // Manda o morador para um lugar (ou para casa).
  goTo(a, poi, time, running = false) {
    // Pescador leva a vara na ida e na volta do cais.
    a.rod = poi.kind === 'pesca' || (a.state === 'act' && a.act === 'pesca') || (a.rod && a.state !== 'home');
    this.release(a);
    const start = a.state === 'home' ? this.nav.homes[a.home].node : this.nearestNode(a.pos[0], a.pos[2]);
    if (a.state === 'home') {
      const h = this.nav.homes[a.home];
      a.pos = [h.x, h.y, h.z];
      a.heading = wrapAngle(h.h + Math.PI);
    }
    a.path = this.route(start, poi.node);
    a.pathIdx = 0;
    a.target = poi;
    a.state = 'walk';
    a.running = running;
    a.partner = -1;
    if (poi.key !== undefined && typeof poi.key === 'number') this.poiBusy.set(poi.key, a.id);
    this.setClip(a, running ? C.CORRENDO : a.walkClip, time, running ? RUN_RATE : WALK_RATE * a.pace);
  }

  goHome(a, time, running) {
    const h = this.nav.homes[a.home];
    this.goTo(a, { kind: 'casa', x: h.x, y: h.y, z: h.z, h: h.h, node: h.node }, time, running);
  }

  // Um toldo de loja ou a porta da igreja, se for bem mais perto que a casa.
  pickShelter(a) {
    const nav = this.nav;
    const h = nav.homes[a.home];
    const dHome = Math.hypot(h.x - a.pos[0], h.z - a.pos[2]);
    if (dHome < 45) return null;
    let best = null;
    let bd = dHome * 0.5;
    for (const kind of ['loja', 'igreja']) {
      for (const i of this.byKind[kind] || []) {
        const p = nav.pois[i];
        const d = Math.hypot(p.x - a.pos[0], p.z - a.pos[2]);
        const used = this.shelterUse.get(i) || 0;
        if (d < bd && used < (kind === 'igreja' ? 6 : 3)) {
          bd = d;
          best = i;
        }
      }
    }
    if (best === null) return null;
    const p = nav.pois[best];
    const used = this.shelterUse.get(best) || 0;
    this.shelterUse.set(best, used + 1);
    // lado a lado debaixo do toldo, olhando a chuva
    const out = p.h + Math.PI;
    const side = (used - 1) * 0.85 + (this.rand() - 0.5) * 0.2;
    const back = p.kind === 'igreja' ? 0.6 : 0.3;
    return {
      kind: 'abrigo', shelter: best, node: p.node, y: p.y, h: out,
      x: p.x + Math.cos(out) * side - Math.sin(out) * back,
      z: p.z - Math.sin(out) * side - Math.cos(out) * back,
    };
  }

  setClip(a, clip, time, rate = 1) {
    if (a.clip !== clip || a.rate !== rate) {
      a.clip = clip;
      a.t0 = time;
      a.rate = rate;
    }
  }

  // Põe cada morador onde ele estaria nessa hora, sem caminhar até lá.
  start(time, hour, rain) {
    for (const a of this.agents) {
      const h = this.nav.homes[a.home];
      a.pos = [h.x, h.y, h.z];
      const want = this.wants(a, hour, rain);
      const kind = want || this.pickActivity(a, hour);
      if (kind === 'casa') {
        a.state = 'home';
        a.timer = 10 + this.rand() * 60;
        continue;
      }
      const poi = this.pickPoi(a, kind);
      if (!poi) {
        a.state = 'home';
        continue;
      }
      if (typeof poi.key === 'number') this.poiBusy.set(poi.key, a.id);
      a.target = poi;
      a.pos = [poi.x, poi.y, poi.z];
      this.beginAct(a, time, 0.3 + this.rand() * 0.7);
    }
    this.started = true;
  }

  beginAct(a, time, fraction = 1) {
    const t = a.target;
    const spec = ACTS[t.kind] || ACTS.praca;
    if (a.laneBase !== undefined) a.lane = a.laneBase;
    a.state = 'act';
    a.act = t.kind;
    a.heading = t.h;
    a.timer = (spec.dur[0] + this.rand() * (spec.dur[1] - spec.dur[0])) * fraction;
    a.idleTimer = 0;
    a.rod = t.kind === 'pesca';
    this.setClip(a, t.kind === 'banco' ? C.SENTADO : C.PARADO, time);
  }

  update(dt, time, hour, rain, eye) {
    this.rain = rain;
    this.hour = hour;
    if (!this.started) this.start(time, hour, rain);
    // Quantas horas do jogo passam por segundo (0 com o relógio parado; ignora saltos do controle).
    if (this.lastHour !== undefined && dt > 0) {
      let dh = hour - this.lastHour;
      if (dh < -12) dh += 24;
      const r = dh >= 0 && dh < 0.5 ? dh / dt : this.hourRate;
      this.hourRate += (r - this.hourRate) * Math.min(1, dt * 2);
      if (this.hourRate < 1e-4) this.hourRate = 0;
    }
    this.lastHour = hour;
    const agents = this.agents;
    // Você está andando pela vila? (câmera perto do chão)
    const near = !!eye && eye[1] - Math.max(0, this.heightAt(eye[0], eye[2])) < 4;
    for (const a of agents) {
      a.chatCool -= dt;
      a.greetCool -= dt;
      a.check -= dt;
      const want = this.wants(a, hour, rain);
      // De tempos em tempos confere se ainda faz sentido estar onde está.
      if (a.check <= 0) {
        a.check = 3 + this.rand() * 2;
        const headingHome = a.state === 'walk' && a.target && a.target.kind === 'casa';
        const sheltering = (a.state === 'act' && a.act === 'abrigo') || (a.state === 'walk' && a.target && a.target.kind === 'abrigo');
        if (rain > 0.35 && a.state !== 'home' && !sheltering && (!headingHome || !a.running)) {
          // Longe de casa: corre para debaixo do toldo mais perto; perto: corre para casa.
          const shelter = this.pickShelter(a);
          if (shelter) this.goTo(a, shelter, time, a.profile !== 'aposentado');
          else if (!headingHome) this.goHome(a, time, a.profile !== 'aposentado');
          else if (a.profile !== 'aposentado') {
            a.running = true;
            this.setClip(a, C.CORRENDO, time, RUN_RATE);
          }
        } else if (sheltering) {
          // espera a chuva passar
        } else if (want === 'casa' && a.state !== 'home' && !headingHome) {
          this.goHome(a, time, rain > 0.35 && a.profile !== 'aposentado');
        } else if (want === 'casa' && headingHome && rain > 0.35 && !a.running && a.profile !== 'aposentado') {
          a.running = true;
          this.setClip(a, C.CORRENDO, time, RUN_RATE);
        }
      }
      if (a.state === 'home') {
        a.timer -= dt;
        if (a.timer <= 0) {
          a.timer = 15 + this.rand() * 40;
          if (!want) {
            const kind = this.pickActivity(a, hour);
            const poi = kind !== 'casa' && this.pickPoi(a, kind);
            // Não sai se a ida e a volta não cabem antes da hora de dormir.
            const trip = poi ? (Math.hypot(poi.x - a.pos[0], poi.z - a.pos[2]) * 2.6 / 1.4) * this.hourRate : 0;
            if (poi && hour + trip < a.sleep) this.goTo(a, poi, time);
          }
        }
      } else if (a.state === 'walk') {
        this.walk(a, dt, time, eye, near);
      } else if (a.state === 'act') {
        this.doAct(a, dt, time, hour, eye, near);
      } else if (a.state === 'chat') {
        this.chat(a, dt, time);
      } else if (a.state === 'greet') {
        a.timer -= dt;
        if (eye) a.heading = this.turn(a.heading, headingOf(eye[0] - a.pos[0], eye[2] - a.pos[2]), dt, 5);
        if (a.timer <= 0) {
          a.state = 'walk';
          this.setClip(a, a.running ? C.CORRENDO : a.walkClip, time, a.running ? RUN_RATE : WALK_RATE * a.pace);
        }
      }
    }
    this.meetings();
    this.write();
  }

  turn(h, goal, dt, speed = 4) {
    const d = wrapAngle(goal - h);
    return wrapAngle(h + clamp(d, -speed * dt, speed * dt));
  }

  walk(a, dt, time, eye, near) {
    const { nodes } = this.nav;
    const t = a.target;
    const last = a.pathIdx >= a.path.length;
    // Ponto a seguir: o próximo nó, deslocado para a mão direita; no fim, o lugar.
    let gx;
    let gz;
    let gy;
    if (!last) {
      const nd = nodes[a.path[a.pathIdx]];
      gx = nd[0];
      gz = nd[2];
      gy = nd[1];
      const pv = a.pathIdx > 0 ? nodes[a.path[a.pathIdx - 1]] : [a.pos[0], a.pos[1], a.pos[2]];
      const sx = gx - pv[0];
      const sz = gz - pv[2];
      const sl = Math.hypot(sx, sz);
      if (sl > 0.5 && a.pathIdx < a.path.length - 1) {
        // direita de quem anda: (cos, -sin) do rumo
        gx += (sz / sl) * a.lane;
        gz += (-sx / sl) * a.lane;
      }
    } else {
      gx = t.x;
      gz = t.z;
      gy = t.y;
    }
    let dx = gx - a.pos[0];
    let dz = gz - a.pos[2];
    const dist = Math.hypot(dx, dz);
    if (dist < (last ? 0.25 : 1.1)) {
      if (!last) {
        a.pathIdx++;
      } else if (t.kind === 'casa') {
        a.state = 'home';
        a.timer = 20 + this.rand() * 60;
        a.rod = false;
        this.release(a);
      } else {
        a.pos[0] = t.x;
        a.pos[2] = t.z;
        a.pos[1] = t.y;
        this.beginAct(a, time);
      }
      return;
    }
    const speed = this.clipSpeed[a.clip] * a.rate;
    dx /= dist;
    dz /= dist;
    // Desvia de quem está perto (e de você), sem sair muito do rumo.
    let px = 0;
    let pz = 0;
    for (const o of this.agents) {
      if (o === a || o.state === 'home') continue;
      const ox = a.pos[0] - o.pos[0];
      const oz = a.pos[2] - o.pos[2];
      const d2 = ox * ox + oz * oz;
      if (d2 < 1.0 && d2 > 1e-4) {
        const d = Math.sqrt(d2);
        px += (ox / d) * (1 - d);
        pz += (oz / d) * (1 - d);
      }
    }
    if (eye && near) {
      const ox = a.pos[0] - eye[0];
      const oz = a.pos[2] - eye[2];
      const d = Math.hypot(ox, oz);
      if (d < 1.8 && d > 1e-3) {
        px += (ox / d) * (1.8 - d) * 1.5;
        pz += (oz / d) * (1.8 - d) * 1.5;
      }
      // Cumprimenta quem chega perto (uma vez a cada tanto).
      if (d < 3.2 && a.greetCool <= 0 && !a.running) {
        a.greetCool = 45 + this.rand() * 30;
        a.state = 'greet';
        a.timer = 2.2;
        this.setClip(a, C.MEXENDO, time);
        return;
      }
    }
    let vx = dx * speed + px * 1.4;
    let vz = dz * speed + pz * 1.4;
    const vl = Math.hypot(vx, vz);
    if (vl > speed * 1.1) {
      vx *= (speed * 1.1) / vl;
      vz *= (speed * 1.1) / vl;
    }
    const step = Math.min(1, dist / Math.max(1e-3, Math.hypot(vx, vz) * dt));
    a.pos[0] += vx * dt * step;
    a.pos[2] += vz * dt * step;
    a.pos[1] += (gy - a.pos[1]) * Math.min(1, dt * 1.5);
    a.heading = this.turn(a.heading, headingOf(vx, vz), dt, 5);
  }

  doAct(a, dt, time, hour, eye, near) {
    a.timer -= dt;
    a.idleTimer -= dt;
    const kind = a.act;
    const t = a.target;
    // Ciclo da animação de cada atividade.
    if (a.idleTimer <= 0) {
      const r = this.rand();
      if (kind === 'pesca') {
        if (a.clip !== C.JOGANDO && r < 0.45) {
          this.setClip(a, C.JOGANDO, time);
          a.idleTimer = this.clipLen[C.JOGANDO];
        } else {
          this.setClip(a, r < 0.7 ? C.PARADO : C.PARADO2, time);
          a.idleTimer = 6 + this.rand() * 10;
        }
      } else if (kind === 'feira' || kind === 'loja') {
        const c = r < 0.45 ? C.USANDO : (r < 0.7 ? C.PEGANDO : C.PARADO2);
        this.setClip(a, c, time);
        a.idleTimer = c === C.PARADO2 ? 3 + this.rand() * 4 : this.clipLen[c] * (1 + Math.floor(this.rand() * 2));
      } else if (kind === 'banco') {
        this.setClip(a, C.SENTADO, time);
        a.idleTimer = 10;
      } else if (kind === 'praca' || kind === 'visita' || kind === 'porta') {
        const c = r < 0.4 ? C.MEXENDO : (r < 0.7 ? C.PARADO : C.PARADO2);
        this.setClip(a, c, time);
        a.idleTimer = c === C.MEXENDO ? this.clipLen[c] : 2.5 + this.rand() * 4;
      } else {
        this.setClip(a, r < 0.5 ? C.PARADO : C.PARADO2, time);
        a.idleTimer = 5 + this.rand() * 8;
      }
    }
    // Direção: para o lugar; na praça, vira para quem está perto (roda de conversa);
    // se você chega perto, olha para você.
    let goal = t.h;
    if (kind === 'praca') {
      let best = null;
      let bd = 3.5;
      for (const o of this.agents) {
        if (o === a || o.state !== 'act' || o.act !== 'praca') continue;
        const d = Math.hypot(o.pos[0] - a.pos[0], o.pos[2] - a.pos[2]);
        if (d < bd) {
          bd = d;
          best = o;
        }
      }
      goal = best ? headingOf(best.pos[0] - a.pos[0], best.pos[2] - a.pos[2]) : t.h + Math.sin(time * 0.1 + a.seed * 9) * 1.2;
    } else if (kind === 'praia') {
      goal = t.h + Math.sin(time * 0.07 + a.seed * 13) * 0.5;
    } else if (kind === 'porta') {
      // Da porta, acompanha com os olhos quem passa na rua.
      let best = null;
      let bd = 7;
      for (const o of this.agents) {
        if (o === a || o.state === 'home') continue;
        const d = Math.hypot(o.pos[0] - a.pos[0], o.pos[2] - a.pos[2]);
        if (d < bd) {
          bd = d;
          best = o;
        }
      }
      const look = best ? headingOf(best.pos[0] - a.pos[0], best.pos[2] - a.pos[2]) : t.h;
      // não vira de costas para a rua
      goal = t.h + clamp(wrapAngle(look - t.h), -1.4, 1.4);
    }
    if (eye && near && kind !== 'banco' && kind !== 'pesca') {
      const d = Math.hypot(eye[0] - a.pos[0], eye[2] - a.pos[2]);
      if (d < 4.5) goal = headingOf(eye[0] - a.pos[0], eye[2] - a.pos[2]);
    }
    a.heading = this.turn(a.heading, goal, dt, kind === 'banco' ? 0 : 2.5);
    if (kind === 'abrigo') {
      // Passou a chuva: segue o dia (ou vai para casa).
      if (this.rain < 0.2) a.timer = 0;
    }
    if (a.timer <= 0) {
      const want = this.wants(a, hour, 0);
      if (want === 'casa') {
        this.goHome(a, time, false);
        return;
      }
      // Quem pescou quase sempre passa em casa para largar a vara e o peixe.
      if (kind === 'pesca' && this.rand() < 0.7) {
        this.goHome(a, time, false);
        return;
      }
      const next = this.pickActivity(a, hour);
      const poi = next !== 'casa' && this.pickPoi(a, next);
      if (poi) this.goTo(a, poi, time);
      else this.goHome(a, time, false);
    }
  }

  // Amigos que se cruzam param para conversar um pouco.
  meetings() {
    const list = this.agents;
    for (const a of list) {
      if (a.state !== 'walk' || a.chatCool > 0 || a.running) continue;
      for (const id of a.friends) {
        const o = list[id];
        if (o.state !== 'walk' || o.chatCool > 0 || o.running) continue;
        const d = Math.hypot(o.pos[0] - a.pos[0], o.pos[2] - a.pos[2]);
        if (d > 2.6) continue;
        const dur = 6 + this.rand() * 8;
        for (const [p, q] of [[a, o], [o, a]]) {
          p.state = 'chat';
          p.partner = q.id;
          p.timer = dur;
          p.idleTimer = 0;
          p.chatCool = 70 + this.rand() * 60;
        }
        a.talking = true;
        o.talking = false;
        break;
      }
    }
  }

  chat(a, dt, time) {
    const o = this.agents[a.partner];
    a.timer -= dt;
    a.idleTimer -= dt;
    if (o) {
      const dx = o.pos[0] - a.pos[0];
      const dz = o.pos[2] - a.pos[2];
      const d = Math.hypot(dx, dz);
      a.heading = this.turn(a.heading, headingOf(dx, dz), dt, 4);
      // fica a uma distância de conversa
      if (d < 0.9 && d > 1e-3) {
        a.pos[0] -= (dx / d) * (0.9 - d) * dt * 2;
        a.pos[2] -= (dz / d) * (0.9 - d) * dt * 2;
      }
    }
    if (a.idleTimer <= 0) {
      // um fala, o outro escuta, e trocam
      a.talking = !a.talking;
      this.setClip(a, a.talking ? C.MEXENDO : (a.seed < 0.5 ? C.PARADO : C.PARADO2), time);
      a.idleTimer = a.talking ? this.clipLen[C.MEXENDO] * (1 + Math.floor(this.rand() * 2)) : 2 + this.rand() * 2.5;
    }
    if (a.timer <= 0) {
      const goingHome = (p) => p.target && p.target.kind === 'casa';
      // Às vezes resolvem ir juntos para algum lugar ("bora pra praça?").
      if (o && a.id < o.id && o.state === 'chat' && !goingHome(a) && !goingHome(o) && this.rand() < 0.35 && this.hour !== undefined) {
        const period = this.period(this.hour);
        const kind = period === 'manha' ? (this.rand() < 0.5 ? 'feira' : 'banco') : (period === 'tarde' ? 'praia' : 'praca');
        const poi = this.pickPoi(a, kind);
        if (poi) {
          this.goTo(a, poi, time);
          const side = kind === 'banco' ? 0.6 : 0.9;
          const r = poi.h + Math.PI / 2;
          this.goTo(o, { ...poi, key: undefined, x: poi.x + Math.sin(r) * side, z: poi.z + Math.cos(r) * side }, time);
          // lado a lado, no passo do mais lento
          const pace = Math.min(a.pace, o.pace);
          o.laneBase ??= o.lane;
          o.lane = (a.laneBase ?? a.lane) + 0.75;
          for (const p of [a, o]) {
            p.partner = -1;
            this.setClip(p, p.walkClip, time, WALK_RATE * pace);
          }
          return;
        }
      }
      a.state = 'walk';
      a.partner = -1;
      this.setClip(a, a.walkClip, time, WALK_RATE * a.pace);
    }
  }

  write() {
    const out = this.instances;
    this.agents.forEach((a, i) => {
      const o = i * 8;
      out[o] = a.pos[0];
      out[o + 1] = a.pos[1];
      out[o + 2] = a.pos[2];
      out[o + 3] = a.heading;
      out[o + 4] = 6 + 0.4 * a.seed;
      out[o + 5] = a.clip;
      out[o + 6] = a.t0;
      out[o + 7] = a.state === 'home' ? 0 : (a.rod ? -a.rate : a.rate);
    });
  }
}
