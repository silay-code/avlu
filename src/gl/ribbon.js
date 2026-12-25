import * as THREE from 'three';
import { posterLayers, posterComposite, POSTER_ASPECT, INKS, PAPER, BLACK } from '../ui/poster.js';
import { h, reduced } from '../lib/dom.js';

/*
 * Afiş ipi: avluya gerilmiş bir ipe mandallarla asılmış etkinlik afişleri.
 * Afişler izleyicinin etrafında içbükey bir yay çizer (avlunun duvarları gibi). Sürükleyince ip
 * hareket eder, afişler kendi doğal frekanslarıyla sallanır ve hız arttıkça riso mürekkep katmanları
 * birbirinden kayar. Fareyle üzerine gelinen afiş öne eğilir, katmanları hizaya girer.
 *
 * Sayfanın dikey kaydırması hiçbir zaman engellenmez: yalnızca yatay sürükleme ve yatay tekerlek kullanılır.
 */

const vert = /* glsl */ `
uniform float uAngle, uR, uZc, uLineY, uSwing, uTilt, uFlutter, uLift, uTime, uShadow, uIdx;
uniform vec2 uSize;
varying vec2 vUv;
varying float vShade;
void main(){
  vUv = uv;
  vec2 size = uSize * (uShadow > 0.5 ? 1.04 : 1.0);
  float lx = position.x * size.x;
  float ly = (position.y - 1.0) * size.y;          // üst kenar 0'da (mandal), aşağı doğru negatif
  float lz = 0.0;
  // Kağıt dalgalanması: alt kısım daha çok oynar
  float hang = clamp(-ly / size.y, 0.0, 1.0);
  lz += sin(position.x * 3.1416 + uTime * 2.2 + uIdx) * uFlutter * size.y * 0.05 * hang;
  lz += (position.x * position.x) * size.x * 0.03;   // hafif kavis
  // Öne-arkaya salınım (x ekseni), mandal etrafında
  float ct = cos(uTilt), st = sin(uTilt);
  vec2 yz = vec2(ly*ct - lz*st, ly*st + lz*ct);
  ly = yz.x; lz = yz.y;
  // Yana salınım (z ekseni)
  float cs = cos(uSwing), ss = sin(uSwing);
  vec2 xy = vec2(lx*cs - ly*ss, lx*ss + ly*cs);
  lx = xy.x; ly = xy.y;
  lz += uLift * size.y * 0.12;
  if (uShadow > 0.5) { lx += size.x*0.03; ly -= size.y*0.025; lz -= size.y*0.06; }
  vShade = -uTilt * 0.6 + uSwing * position.x * 0.5;

  float a = uAngle;
  vec3 P = vec3(uR * sin(a), uLineY, uZc - uR * cos(a));
  vec3 T = vec3(cos(a), 0.0, sin(a));
  vec3 N = vec3(-sin(a), 0.0, cos(a));
  vec3 w = P + T * lx + vec3(0.0, ly, 0.0) + N * lz;
  gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0);
}`;

const frag = /* glsl */ `
uniform sampler2D uTex;
uniform vec3 uInk, uBlack, uPaper;
uniform vec2 uMis;
uniform float uShadow, uFocus;
varying vec2 vUv;
varying float vShade;
float hash(vec2 p){ return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5453); }
void main(){
  if (uShadow > 0.5) {
    vec2 q = abs(vUv - 0.5) * 2.0;
    float d = max(q.x, q.y);
    float a = smoothstep(1.0, 0.72, d) * 0.22 * uFocus;
    gl_FragColor = vec4(0.05, 0.06, 0.09, a);
    return;
  }
  vec2 offA = uMis;
  float A = texture2D(uTex, vUv + offA).r;
  float B = texture2D(uTex, vUv - offA * 0.35).g;
  float g = hash(floor(vUv * 900.0));
  vec3 paper = uPaper * (0.975 + 0.035 * g);
  // Riso: mürekkepler kağıda çarpılarak (multiply) biner; tam kapanmayan grenli doku
  float inkA = A * (0.9 + 0.1 * g);
  vec3 col = paper * mix(vec3(1.0), uInk, inkA) * mix(vec3(1.0), uBlack, B * 0.94);
  col *= 0.95 + 0.07 * vUv.y + vShade * 0.25;
  // Bant: üst kenarın ortasında yarı saydam kağıt bant
  vec2 tp = vec2(abs(vUv.x - 0.5), 1.0 - vUv.y);
  float tape = step(tp.x, 0.09) * step(tp.y, 0.035);
  col = mix(col, col * vec3(0.93, 0.92, 0.86) + vec3(0.03), tape * 0.85);
  gl_FragColor = vec4(col, 1.0);
}`;

const lineFrag = /* glsl */ `uniform vec3 uColor; void main(){ gl_FragColor = vec4(uColor, 0.85); }`;
const lineVert = /* glsl */ `void main(){ gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0); }`;

const v3 = (rgb) => new THREE.Vector3(rgb[0] / 255, rgb[1] / 255, rgb[2] / 255);

function webglOK() {
  try { const c = document.createElement('canvas'); return !!(c.getContext('webgl2') || c.getContext('webgl')); } catch { return false; }
}

export function createRibbon(container, events, opts = {}) {
  if (!events.length) return null;
  if (!webglOK() || reduced()) return new FlatRibbon(container, events, opts);
  try { return new GLRibbon(container, events, opts); }
  catch (e) { console.warn('WebGL şeridi başlatılamadı, düz görünüm kullanılıyor.', e); return new FlatRibbon(container, events, opts); }
}

/**
 * Afiş çizmek pahalıdır (~0,1 sn). İlk birkaçı hemen, gerisi aralara nefes koyarak birer birer çizilir; sıradaki her
 * zaman o an öndeki afişe en yakın olandır. Döndürdüğü işlev kuyruğu durdurur.
 */
const EAGER = 3;
function drawQueue(n, current, draw) {
  const left = new Set(Array.from({ length: n }, (_, i) => i));
  const next = () => {
    const c = current();
    let best = -1;
    for (const i of left) if (best < 0 || Math.abs(i - c) < Math.abs(best - c)) best = i;
    left.delete(best);
    draw(best);
  };
  for (let k = 0; k < EAGER && left.size; k++) next();
  let timer = 0;
  const step = () => { if (!left.size) return; next(); timer = setTimeout(step, 30); };
  timer = setTimeout(step, 120);
  return () => clearTimeout(timer);
}

class GLRibbon {
  constructor(container, events, { onOpen, onChange, onHover, start = 0 } = {}) {
    this.el = container;
    this.events = events;
    this.onOpen = onOpen; this.onChange = onChange; this.onHover = onHover;
    this.N = events.length;
    this.target = start; this.current = start; this.vel = 0; this.time = 0;
    this.mouse = { x: -1, y: -1, inside: false };
    this.hovered = -1;
    this.lastIndex = -1;
    this.running = true;
    this.mobile = matchMedia('(pointer: coarse)').matches;

    this.canvas = h('canvas.ribbon-canvas', { 'aria-hidden': 'true' });
    container.append(this.canvas);
    this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
    this.renderer.setClearColor(0, 0);
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(30, 1, 0.1, 200);
    this.D = 10;

    const geo = new THREE.PlaneGeometry(1, 1, 10, 14);
    geo.translate(0, 0.5, 0); // y: 0..1, sonra şeyderde üstten asılır
    this.shared = {
      uR: { value: 16 }, uZc: { value: 6 }, uLineY: { value: 1.5 }, uSize: { value: new THREE.Vector2(2, 2.8) }, uTime: { value: 0 },
      uPaper: { value: v3(PAPER) }, uBlack: { value: v3(BLACK) },
    };
    const maxAniso = this.renderer.capabilities.getMaxAnisotropy();
    // Sırası gelmemiş afiş boş kâğıt olarak asılı durur (iki mürekkep kanalı da 0).
    this.blank = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);
    this.blank.needsUpdate = true;
    this.items = events.map((ev, i) => {
      const own = (shadow) => ({
        ...this.shared,
        uTex: { value: this.blank }, uInk: { value: v3(INKS[ev.art?.ink] || INKS.pink) },
        uAngle: { value: 0 }, uSwing: { value: 0 }, uTilt: { value: 0 }, uFlutter: { value: 0 }, uLift: { value: 0 },
        uMis: { value: new THREE.Vector2(0.002, 0.001) }, uShadow: { value: shadow ? 1 : 0 }, uFocus: { value: 1 }, uIdx: { value: i },
      });
      const mk = (shadow) => {
        const m = new THREE.Mesh(geo, new THREE.ShaderMaterial({ vertexShader: vert, fragmentShader: frag, uniforms: own(shadow), transparent: shadow, depthWrite: !shadow }));
        m.frustumCulled = false;
        m.renderOrder = shadow ? 0 : 1;
        this.scene.add(m);
        return m;
      };
      const shadow = mk(true), poster = mk(false);
      for (const k of ['uAngle', 'uSwing', 'uTilt', 'uFlutter', 'uLift']) shadow.material.uniforms[k] = poster.material.uniforms[k];
      return { ev, i, poster, shadow, u: poster.material.uniforms, swing: 0, swingV: 0, k: 9 + (i % 5) * 1.7, lift: 0, mis: 0.002 };
    });

    this.stopDrawing = drawQueue(this.N, () => this.current, (i) => {
      const it = this.items[i];
      const tex = new THREE.CanvasTexture(posterLayers(it.ev, this.mobile ? 480 : 640).packed);
      tex.anisotropy = Math.min(4, maxAniso);
      it.tex = it.u.uTex.value = it.shadow.material.uniforms.uTex.value = tex;
    });

    // İp: kameraya bakan ince bir şerit; her karede mandal noktalarından yeniden hesaplanır.
    this.lineSegs = 220;
    const lg = new THREE.BufferGeometry();
    lg.setAttribute('position', new THREE.BufferAttribute(new Float32Array((this.lineSegs + 1) * 2 * 3), 3));
    const idx = [];
    for (let i = 0; i < this.lineSegs; i++) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
    lg.setIndex(idx);
    this.line = new THREE.Mesh(lg, new THREE.ShaderMaterial({ vertexShader: lineVert, fragmentShader: lineFrag, uniforms: { uColor: { value: v3(BLACK) } }, transparent: true, side: THREE.DoubleSide }));
    this.line.frustumCulled = false;
    this.scene.add(this.line);

    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(container);
    this.io = new IntersectionObserver(([e]) => { this.visible = e.isIntersecting; }, { rootMargin: '100px' });
    this.io.observe(container);
    this.visible = true;
    this.onVis = () => { if (!document.hidden) this.clock.getDelta(); };
    document.addEventListener('visibilitychange', this.onVis);
    this.resize();
    this.bind();
    this.clock = new THREE.Clock();
    this.renderer.setAnimationLoop(() => this.tick());
  }

  resize() {
    const r = this.el.getBoundingClientRect();
    const w = Math.max(1, r.width), hgt = Math.max(1, r.height);
    this.w = w; this.h = hgt;
    this.renderer.setPixelRatio(Math.min(devicePixelRatio || 1, this.mobile ? 1.5 : 2));
    this.renderer.setSize(w, hgt, false);
    this.camera.aspect = w / hgt;
    this.camera.updateProjectionMatrix();
    const Hv = 2 * this.D * Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2));
    const Wv = Hv * this.camera.aspect;
    let ph = Hv * 0.74, pw = ph * POSTER_ASPECT;
    if (pw > Wv * 0.62) { pw = Wv * 0.62; ph = pw / POSTER_ASPECT; }
    this.pw = pw; this.ph = ph;
    this.spacing = pw * 1.16;
    this.R = this.D * 1.7;
    this.step = this.spacing / this.R;
    this.pxPerUnit = w / Wv;
    const s = this.shared;
    s.uSize.value.set(pw, ph);
    s.uR.value = this.R;
    s.uZc.value = this.R - this.D;
    s.uLineY.value = Hv * 0.5 - Hv * 0.1;
    this.camera.position.set(0, 0, 0);
  }

  bind() {
    const el = this.el;
    let drag = null;
    this.onWheel = (e) => {
      // Yalnızca yatay hareket: dikey tekerlek sayfayı kaydırmaya devam eder.
      if (Math.abs(e.deltaX) <= Math.abs(e.deltaY) * 1.2) return;
      e.preventDefault();
      this.target = this.clamp(this.target + e.deltaX / (this.spacing * this.pxPerUnit));
      clearTimeout(this.snapT);
      this.snapT = setTimeout(() => (this.target = Math.round(this.target)), 160);
    };
    el.addEventListener('wheel', this.onWheel, { passive: false });
    // İmleç konumu her işaretçi olayında güncellenir. Dokunmatik ekranda kısa bir dokunuş
    // pointermove üretmeden biter; konum yalnızca pointermove'da yazılsaydı dokunuş yanlış afişe ya da hiçbir yere düşerdi.
    const setPointer = (e) => {
      const r = el.getBoundingClientRect();
      this.mouse = { x: e.clientX - r.left, y: e.clientY - r.top, inside: e.pointerType === 'mouse' };
    };
    el.addEventListener('pointerdown', (e) => {
      if (e.button > 0) return;
      setPointer(e);
      drag = { id: e.pointerId, x: e.clientX, y: e.clientY, start: this.target, last: e.clientX, t: performance.now(), v: 0, moved: 0, axis: null };
    });
    el.addEventListener('pointermove', (e) => {
      setPointer(e);
      if (!drag || drag.id !== e.pointerId) return;
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      if (!drag.axis && Math.hypot(dx, dy) > 6) {
        drag.axis = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y';
        if (drag.axis === 'x') el.setPointerCapture(e.pointerId);
      }
      if (drag.axis !== 'x') return;
      drag.moved = Math.max(drag.moved, Math.abs(dx));
      const now = performance.now(), dt = Math.max(1, now - drag.t);
      drag.v = drag.v * 0.6 + ((e.clientX - drag.last) / dt) * 400;
      drag.last = e.clientX; drag.t = now;
      this.target = this.clamp(drag.start - dx / (this.spacing * this.pxPerUnit), 0.35);
      this.dragging = true;
      el.classList.add('is-dragging');
    });
    const end = (e) => {
      if (!drag || drag.id !== e.pointerId) return;
      if (e.type === 'pointerup') setPointer(e);
      if (drag.axis === 'x') {
        this.target = Math.round(this.clamp(this.target - (drag.v * 0.4) / (this.spacing * this.pxPerUnit)));
      } else if (!drag.axis && e.type === 'pointerup') {
        const hit = this.pick(this.mouse.x, this.mouse.y);
        if (hit) {
          if (Math.abs(hit.p) < 0.5) this.onOpen?.(hit.item.ev);
          else this.target = this.clamp(Math.round(this.target + hit.p));
        }
      }
      drag = null; this.dragging = false;
      el.classList.remove('is-dragging');
    };
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
    el.addEventListener('pointerleave', () => { this.mouse.inside = false; });
  }

  clamp(v, over = 0) { return Math.max(-over, Math.min(this.N - 1 + over, v)); }
  goTo(i) { this.target = this.clamp(i); }
  get index() { return Math.max(0, Math.min(this.N - 1, Math.round(this.current))); }

  cornerScreen(item) {
    const p = item.i - this.current;
    const a = p * this.step;
    const s = this.shared;
    const pts = [[-0.5, 0], [0.5, 0], [0.5, -1], [-0.5, -1]].map(([x, y]) => {
      const lx = x * this.pw, ly = y * this.ph;
      const v = new THREE.Vector3(this.R * Math.sin(a) + Math.cos(a) * lx, s.uLineY.value + ly, s.uZc.value - this.R * Math.cos(a) + Math.sin(a) * lx);
      v.project(this.camera);
      return [(v.x * 0.5 + 0.5) * this.w, (-v.y * 0.5 + 0.5) * this.h, v.z];
    });
    return { pts, p };
  }

  pick(x, y) {
    let best = null;
    for (const it of this.items) {
      const { pts, p } = this.cornerScreen(it);
      if (Math.abs(p) > 3 || pts.some((q) => q[2] > 1)) continue;
      const xs = pts.map((q) => q[0]), ys = pts.map((q) => q[1]);
      if (x >= Math.min(...xs) && x <= Math.max(...xs) && y >= Math.min(...ys) && y <= Math.max(...ys)) {
        if (!best || Math.abs(p) < Math.abs(best.p)) best = { item: it, p };
      }
    }
    return best;
  }

  updateLine() {
    const pos = this.line.geometry.attributes.position.array;
    const s = this.shared;
    const from = -1.5 - this.current, to = this.N + 0.5 - this.current; // ip, ilk ve son afişin biraz ötesine uzanır
    const thick = this.ph * 0.004;
    for (let i = 0; i <= this.lineSegs; i++) {
      const u = from + (to - from) * (i / this.lineSegs); // afiş biriminde konum
      const a = u * this.step;
      const frac = u - Math.floor(u);                     // iki mandal arası sarkma
      const sag = Math.sin(frac * Math.PI) * this.ph * 0.035 * (1 + Math.min(Math.abs(this.vel), 1.5) * 0.4);
      const x = this.R * Math.sin(a), z = s.uZc.value - this.R * Math.cos(a) - 0.02;
      const y = s.uLineY.value + this.ph * 0.012 - sag;
      pos.set([x, y + thick, z, x, y - thick, z], i * 6);
    }
    this.line.geometry.attributes.position.needsUpdate = true;
  }

  tick() {
    if (!this.running) return;
    const dt = Math.min(this.clock.getDelta(), 1 / 30);
    if (!this.visible || document.hidden) return;
    this.time += dt;
    const prev = this.current;
    if (!this.dragging && (this.target < 0 || this.target > this.N - 1)) this.target = this.clamp(Math.round(this.target));
    this.current += (this.target - this.current) * (1 - Math.exp(-dt * (this.dragging ? 14 : 6)));
    const v = (this.current - prev) / Math.max(dt, 1e-3);
    this.vel += (THREE.MathUtils.clamp(v * 0.4, -2, 2) - this.vel) * Math.min(1, dt * 8);
    this.shared.uTime.value = this.time;

    // Kamera: imleçle çok hafif bakış
    const mx = this.mouse.inside && !this.mobile ? this.mouse.x / this.w - 0.5 : 0;
    const my = this.mouse.inside && !this.mobile ? this.mouse.y / this.h - 0.5 : 0;
    this.camera.rotation.y += ((-mx * 0.05) - this.camera.rotation.y) * Math.min(1, dt * 3);
    this.camera.rotation.x += ((-my * 0.03) - this.camera.rotation.x) * Math.min(1, dt * 3);

    const hit = this.mouse.inside && !this.dragging && !this.mobile ? this.pick(this.mouse.x, this.mouse.y) : null;
    const hi = hit ? hit.item.i : -1;
    if (hi !== this.hovered) {
      this.hovered = hi;
      this.el.style.cursor = hit ? 'pointer' : '';
      this.onHover?.(hit ? hit.item.ev : null, hit ? Math.abs(hit.p) < 0.5 : false);
    }

    for (const it of this.items) {
      const p = it.i - this.current;
      it.u.uAngle.value = p * this.step;
      const vis = Math.abs(p) < 4.5;
      it.poster.visible = it.shadow.visible = vis;
      if (!vis) continue;
      // Sarkaç: hedef açı hıza ve rüzgâra bağlı; her afişin kendi doğal frekansı var
      const wind = Math.sin(this.time * 0.8 + it.i * 1.7) * 0.012 + Math.sin(this.time * 1.9 + it.i) * 0.005;
      const tgt = THREE.MathUtils.clamp(-this.vel * 0.22, -0.4, 0.4) + wind;
      const acc = it.k * (tgt - it.swing) - 2.2 * it.swingV;
      it.swingV += acc * dt;
      it.swing += it.swingV * dt;
      it.u.uSwing.value = it.swing;
      const isHover = it.i === hi;
      it.lift += ((isHover ? 1 : 0) - it.lift) * Math.min(1, dt * 7);
      it.u.uLift.value = it.lift;
      it.u.uTilt.value = -Math.abs(this.vel) * 0.18 - it.lift * 0.08 + Math.sin(this.time * 0.6 + it.i) * 0.015;
      it.u.uFlutter.value = Math.min(Math.abs(this.vel), 1.5) + 0.15;
      const mis = (0.0018 + Math.min(Math.abs(this.vel) * 0.012, 0.022)) * (1 - it.lift);
      it.mis += (mis - it.mis) * Math.min(1, dt * 10);
      it.u.uMis.value.set(it.mis * Math.sign(this.vel || 1), it.mis * 0.4);
      it.shadow.material.uniforms.uFocus.value = 1 - Math.min(Math.abs(p), 3) * 0.2;
    }
    this.updateLine();

    const idx = this.index;
    if (idx !== this.lastIndex) { this.lastIndex = idx; this.onChange?.(idx); }
    this.renderer.render(this.scene, this.camera);
  }

  get progress() { return this.current; }

  destroy() {
    this.running = false;
    this.stopDrawing();
    this.renderer.setAnimationLoop(null);
    this.ro.disconnect(); this.io.disconnect();
    document.removeEventListener('visibilitychange', this.onVis);
    for (const it of this.items) { it.tex?.dispose(); it.poster.material.dispose(); it.shadow.material.dispose(); }
    this.blank.dispose();
    this.renderer.dispose();
    // Tarayıcılar aynı anda açık WebGL bağlamı sayısını sınırlar; bağlamı hemen bırak.
    this.renderer.forceContextLoss();
    this.canvas.remove();
  }
}

/** WebGL yoksa ya da hareket azaltılmışsa: yatay kaydırılan basılı afiş dizisi. */
class FlatRibbon {
  constructor(container, events, { onOpen, onChange, start = 0 } = {}) {
    this.el = container;
    this.N = events.length;
    container.classList.add('is-flat');
    this.track = h('div.flat-track');
    this.cards = events.map((ev, i) => {
      const b = h('button.flat-poster', { type: 'button', 'aria-label': `${ev.title} ayrıntıları`, onClick: () => onOpen?.(ev) });
      b.append(h('canvas', { width: 360, height: Math.round(360 / POSTER_ASPECT), style: { background: `rgb(${PAPER.join(',')})` } }));
      this.track.append(b);
      return b;
    });
    container.append(this.track);
    this.current = start;
    this.stopDrawing = drawQueue(this.N, () => this.current, (i) => this.cards[i].firstChild.replaceWith(posterComposite(events[i], 360)));
    let t = 0;
    this.track.addEventListener('scroll', () => {
      cancelAnimationFrame(t);
      t = requestAnimationFrame(() => {
        const w = this.cards[0].offsetWidth + 16;
        const i = Math.round(this.track.scrollLeft / w);
        this.current = this.track.scrollLeft / w;
        if (i !== this.last) { this.last = i; onChange?.(i); }
      });
    }, { passive: true });
    this.current = 0;
    this.last = 0;
    onChange?.(0);
    if (start) this.goTo(start);
  }
  goTo(i) { this.cards[i]?.scrollIntoView({ behavior: reduced() ? 'auto' : 'smooth', inline: 'start', block: 'nearest' }); }
  get index() { return Math.max(0, Math.min(this.N - 1, this.last ?? 0)); }
  get progress() { return this.current; }
  destroy() { this.stopDrawing(); this.track.remove(); this.el.classList.remove('is-flat'); }
}
