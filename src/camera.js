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
    this.bind();
  }

  bind() {
    const c = this.canvas;
    c.addEventListener('contextmenu', (e) => e.preventDefault());
    c.addEventListener('pointerdown', (e) => {
      c.setPointerCapture(e.pointerId);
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
        if (p.button === 2 || p.shift) this.pan(dx, dy);
        else this.rotate(dx, dy);
      } else if (this.pointers.size === 2) {
        const [a, b] = [...this.pointers.values()];
        const dist = Math.hypot(a.x - b.x, a.y - b.y);
        const mid = [(a.x + b.x) / 2, (a.y + b.y) / 2];
        if (this.lastPinch) {
          this.zoom(this.lastPinch.dist / Math.max(dist, 1));
          this.pan(mid[0] - this.lastPinch.mid[0], mid[1] - this.lastPinch.mid[1]);
        }
        this.lastPinch = { dist, mid };
      }
    });
    const end = (e) => {
      this.pointers.delete(e.pointerId);
      this.lastPinch = null;
    };
    c.addEventListener('pointerup', end);
    c.addEventListener('pointercancel', end);
    c.addEventListener('wheel', (e) => {
      e.preventDefault();
      this.zoom(Math.exp(e.deltaY * 0.0012));
    }, { passive: false });
    window.addEventListener('keydown', (e) => {
      if (e.target instanceof HTMLInputElement) return;
      this.keys.add(e.key.toLowerCase());
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.key.toLowerCase()));
    window.addEventListener('blur', () => this.keys.clear());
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
    const speed = g.distance * 0.9 * dt;
    if (k.has('w') || k.has('arrowup')) this.pan(0, speed / (g.distance * 0.0016));
    if (k.has('s') || k.has('arrowdown')) this.pan(0, -speed / (g.distance * 0.0016));
    if (k.has('a') || k.has('arrowleft')) this.pan(speed / (g.distance * 0.0016), 0);
    if (k.has('d') || k.has('arrowright')) this.pan(-speed / (g.distance * 0.0016), 0);
    if (k.has('q')) g.yaw += dt * 0.8;
    if (k.has('e')) g.yaw -= dt * 0.8;
    if (k.has('r')) this.zoom(Math.exp(-dt * 1.2));
    if (k.has('f')) this.zoom(Math.exp(dt * 1.2));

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
