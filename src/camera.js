// Câmera orbital com mouse, toque e teclado, com movimento suavizado.

import { clamp, lerp, mat4 } from './math.js';

export class OrbitCamera {
  constructor(canvas, { target = [0, 0, 0], distance = 600, yaw = 0, pitch = 0.2, groundAt = () => 0 }) {
    this.canvas = canvas;
    this.groundAt = groundAt;
    this.goal = { target: [...target], distance, yaw, pitch };
    this.state = { target: [...target], distance, yaw, pitch };
    this.fov = (55 * Math.PI) / 180;
    this.keys = new Set();
    this.pointers = new Map();
    this.lastPinch = null;
    // Inércia: o giro e o arrasto continuam um pouco depois de soltar o dedo.
    this.spin = { yaw: 0, pitch: 0, panX: 0, panY: 0, mode: '' };
    this.lastMove = 0;
    this.bind();
  }

  bind() {
    const c = this.canvas;
    c.addEventListener('contextmenu', (e) => e.preventDefault());
    c.addEventListener('pointerdown', (e) => {
      c.setPointerCapture(e.pointerId);
      this.spin.yaw = this.spin.pitch = this.spin.panX = this.spin.panY = 0;
      this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, button: e.button, shift: e.shiftKey });
    });
    c.addEventListener('pointermove', (e) => {
      const p = this.pointers.get(e.pointerId);
      if (!p) return;
      const dx = e.clientX - p.x;
      const dy = e.clientY - p.y;
      p.x = e.clientX;
      p.y = e.clientY;
      if (this.pointers.size === 1) {
        // Velocidade do gesto, suavizada, para a inércia ao soltar.
        const dt = Math.max((e.timeStamp - this.lastMove) / 1000, 1 / 240);
        this.lastMove = e.timeStamp;
        const k = dt > 0.1 ? 1 : 0.35;
        const sp = this.spin;
        if (p.button === 2 || p.shift) {
          this.pan(dx, dy);
          sp.mode = 'pan';
          sp.panX = lerp(sp.panX, dx / dt, k);
          sp.panY = lerp(sp.panY, dy / dt, k);
        } else {
          this.rotate(dx, dy);
          sp.mode = 'rotate';
          sp.yaw = lerp(sp.yaw, dx / dt, k);
          sp.pitch = lerp(sp.pitch, dy / dt, k);
        }
      } else if (this.pointers.size === 2) {
        const [a, b] = [...this.pointers.values()];
        const dist = Math.hypot(a.x - b.x, a.y - b.y);
        const mid = [(a.x + b.x) / 2, (a.y + b.y) / 2];
        // Ângulo entre os dois dedos: torcer gira a câmera.
        const ang = Math.atan2(b.y - a.y, b.x - a.x);
        if (this.lastPinch) {
          this.zoom(this.lastPinch.dist / Math.max(dist, 1));
          this.pan(mid[0] - this.lastPinch.mid[0], mid[1] - this.lastPinch.mid[1]);
          let twist = ang - this.lastPinch.ang;
          if (twist > Math.PI) twist -= 2 * Math.PI;
          if (twist < -Math.PI) twist += 2 * Math.PI;
          this.goal.yaw -= twist;
        }
        this.lastPinch = { dist, mid, ang };
      }
    });
    const end = (e) => {
      this.pointers.delete(e.pointerId);
      this.lastPinch = null;
      // Só mantém a inércia se o dedo ainda estava se movendo ao soltar.
      if (e.timeStamp - this.lastMove > 90 || this.pointers.size > 0) {
        this.spin.yaw = this.spin.pitch = this.spin.panX = this.spin.panY = 0;
      }
    };
    // Duplo clique: voa até o ponto do chão ou do mar sob o cursor.
    c.addEventListener('dblclick', (e) => {
      const hit = this.pick(e.clientX, e.clientY);
      if (!hit) return;
      this.goal.target = hit;
      this.goal.distance = clamp(this.goal.distance * 0.55, 40, this.goal.distance);
      this.clampTarget();
    });
    c.addEventListener('pointerup', end);
    c.addEventListener('pointercancel', end);
    c.addEventListener('wheel', (e) => {
      e.preventDefault();
      this.zoom(Math.exp(e.deltaY * 0.0012));
    }, { passive: false });
    window.addEventListener('keydown', (e) => {
      if (e.target instanceof HTMLInputElement || e.target.tagName === 'SELECT') return;
      this.shiftHeld = e.shiftKey;
      if (e.key === 'Shift') return;
      this.keys.add(e.key.toLowerCase());
    });
    window.addEventListener('keyup', (e) => {
      this.shiftHeld = e.shiftKey;
      this.keys.delete(e.key.toLowerCase());
    });
    window.addEventListener('blur', () => { this.keys.clear(); this.shiftHeld = false; });
  }

  // Controle de videogame: analógico esquerdo anda, direito gira,
  // gatilhos aproximam e afastam, L1 e R1 giram em passos.
  gamepad(dt) {
    const nav = globalThis.navigator;
    const pads = nav && nav.getGamepads ? nav.getGamepads() : [];
    for (const pad of pads) {
      if (!pad || !pad.connected || pad.axes.length < 4) continue;
      // Zona morta radial, com resposta quadrática para precisão fina.
      const stick = (x, y) => {
        const m = Math.hypot(x, y);
        if (m < 0.15) return [0, 0];
        const k = ((m - 0.15) / 0.85) ** 2 / m;
        return [x * k, y * k];
      };
      const [lx, ly] = stick(pad.axes[0], pad.axes[1]);
      const [rx, ry] = stick(pad.axes[2], pad.axes[3]);
      const btn = (i) => (pad.buttons[i] ? pad.buttons[i].value : 0);
      const boost = btn(10) > 0.5 ? 3 : 1; // apertar o analógico esquerdo corre
      const speed = 900 * dt * boost;
      if (lx || ly) this.pan(-lx * speed, -ly * speed);
      if (rx || ry) this.rotate(-rx * 450 * dt, ry * 350 * dt);
      const zoom = btn(7) - btn(6);
      if (zoom) this.zoom(Math.exp(-zoom * dt * 1.4));
      const turn = btn(5) - btn(4);
      if (turn) this.goal.yaw -= turn * dt * 1.2;
    }
  }

  // Raio da tela até o chão ou o mar; devolve o ponto ou null.
  pick(clientX, clientY) {
    if (!this.invViewProj) return null;
    const r = this.canvas.getBoundingClientRect();
    const x = ((clientX - r.left) / r.width) * 2 - 1;
    const y = 1 - ((clientY - r.top) / r.height) * 2;
    const m = this.invViewProj;
    const un = (z) => {
      const w = m[3] * x + m[7] * y + m[11] * z + m[15];
      return [0, 1, 2].map((i) => (m[i] * x + m[4 + i] * y + m[8 + i] * z + m[12 + i]) / w);
    };
    const a = un(-1);
    const b = un(1);
    const dir = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const len = Math.hypot(...dir);
    for (let i = 0; i < 3; i++) dir[i] /= len;
    const o = this.eye;
    let t = 0;
    let step = 2;
    let prev = 0;
    for (let n = 0; n < 400 && t < 4000; n++) {
      const p = [o[0] + dir[0] * t, o[1] + dir[1] * t, o[2] + dir[2] * t];
      const ground = Math.max(this.groundAt(p[0], p[2]), 0);
      if (p[1] <= ground) {
        // Refina entre o passo anterior e este.
        let lo = prev;
        let hi = t;
        for (let j = 0; j < 8; j++) {
          const mid = (lo + hi) / 2;
          const q = [o[0] + dir[0] * mid, o[1] + dir[1] * mid, o[2] + dir[2] * mid];
          if (q[1] <= Math.max(this.groundAt(q[0], q[2]), 0)) hi = mid; else lo = mid;
        }
        return [o[0] + dir[0] * hi, 0, o[2] + dir[2] * hi];
      }
      prev = t;
      t += step;
      step = Math.min(step * 1.04, 30);
    }
    return null;
  }

  rotate(dx, dy) {
    this.goal.yaw -= dx * 0.005;
    this.goal.pitch = clamp(this.goal.pitch + dy * 0.004, -0.15, 1.45);
  }

  pan(dx, dy) {
    const g = this.goal;
    const s = g.distance * 0.0016;
    const cy = Math.cos(g.yaw);
    const sy = Math.sin(g.yaw);
    // direita da câmera e "para frente" no plano do chão
    g.target[0] += (-dx * cy - dy * sy) * s;
    g.target[2] += (dx * sy - dy * cy) * s;
    this.clampTarget();
  }

  zoom(factor) {
    this.goal.distance = clamp(this.goal.distance * factor, 8, 2600);
  }

  clampTarget() {
    const t = this.goal.target;
    const r = Math.hypot(t[0], t[2]);
    if (r > 1800) {
      t[0] *= 1800 / r;
      t[2] *= 1800 / r;
    }
  }

  flyTo({ target, distance, yaw, pitch }) {
    if (target) this.goal.target = [...target];
    if (distance) this.goal.distance = distance;
    if (yaw !== undefined) this.goal.yaw = yaw;
    if (pitch !== undefined) this.goal.pitch = pitch;
  }

  update(dt) {
    const g = this.goal;
    const k = this.keys;
    // Shift acelera o teclado três vezes.
    const fast = this.shiftHeld ? 3 : 1;
    const speed = g.distance * 0.9 * dt * fast;
    if (k.has('w') || k.has('arrowup')) this.pan(0, speed / (g.distance * 0.0016));
    if (k.has('s') || k.has('arrowdown')) this.pan(0, -speed / (g.distance * 0.0016));
    if (k.has('a') || k.has('arrowleft')) this.pan(speed / (g.distance * 0.0016), 0);
    if (k.has('d') || k.has('arrowright')) this.pan(-speed / (g.distance * 0.0016), 0);
    if (k.has('q')) g.yaw += dt * 0.8 * fast;
    if (k.has('e')) g.yaw -= dt * 0.8 * fast;
    if (k.has('r')) this.zoom(Math.exp(-dt * 1.2 * fast));
    if (k.has('f')) this.zoom(Math.exp(dt * 1.2 * fast));

    this.gamepad(dt);

    // Inércia do gesto, que perde força em menos de meio segundo.
    const sp = this.spin;
    if (this.pointers.size === 0) {
      const lim = 2400;
      if (sp.mode === 'rotate') this.rotate(clamp(sp.yaw, -lim, lim) * dt, clamp(sp.pitch, -lim, lim) * dt);
      else if (sp.mode === 'pan') this.pan(clamp(sp.panX, -lim, lim) * dt, clamp(sp.panY, -lim, lim) * dt);
      const decay = Math.exp(-dt * 7);
      sp.yaw *= decay; sp.pitch *= decay; sp.panX *= decay; sp.panY *= decay;
    }

    // Mantém o alvo na altura do chão ou do mar.
    g.target[1] = Math.max(this.groundAt(g.target[0], g.target[2]), 0) + 2;

    const s = this.state;
    const t = 1 - Math.exp(-dt * 7);
    s.yaw = lerp(s.yaw, g.yaw, t);
    s.pitch = lerp(s.pitch, g.pitch, t);
    s.distance = lerp(s.distance, g.distance, t);
    for (let i = 0; i < 3; i++) s.target[i] = lerp(s.target[i], g.target[i], t);

    const cp = Math.cos(s.pitch);
    const eye = [
      s.target[0] + Math.sin(s.yaw) * cp * s.distance,
      s.target[1] + Math.sin(s.pitch) * s.distance,
      s.target[2] + Math.cos(s.yaw) * cp * s.distance,
    ];
    // Não deixa a câmera entrar no chão nem afundar no mar.
    const floor = Math.max(this.groundAt(eye[0], eye[2]), 0) + 2.5;
    if (eye[1] < floor) eye[1] = floor;
    this.eye = eye;

    const aspect = this.canvas.width / this.canvas.height;
    this.view = mat4.lookAt(eye, s.target, [0, 1, 0]);
    this.proj = mat4.perspective(this.fov, aspect, 1.0, 30000);
    this.viewProj = mat4.multiply(this.proj, this.view);
    this.invViewProj = mat4.invert(this.viewProj);
  }
}
