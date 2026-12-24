import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { h, reduced } from '../lib/dom.js';
import { buildingIcon, pointIcon } from '../ui/map-icons.js';
import { BUILDING_KINDS, POINT_TYPES, LEVEL_HEIGHT } from '../../shared/kampus.js';

/*
 * 3B kampüs: bina tabanları kat sayısına göre yükseltilir, zemin Avlu'nun riso diliyle bir kez tuvale basılıp
 * doku olarak serilir (kampüs alanı turuncu nokta dokusu, yeşil alanlar, yollar). Binalar türlerinin mürekkebiyle
 * boyanır; seçilen bina tam mürekkep, arama dışında kalanlar soluk.
 *
 * Yalnızca gerektiğinde çizer: kamera kıpırdamıyorsa kare üretilmez (pil ve fan dostu).
 * Bina adları gerçek <button> öğeleri: klavyeyle gezilir, ekran okuyucu okur, tıklanınca bina seçilir.
 *
 * Koordinatlar kampüs ortasına göre metre: x doğu, y yukarı, z güney (Three.js'in sağ el kuralı).
 *
 * İki görünüm var:
 *  - 'real' (gerçekçi): gökyüzü ve ufuk, pencereli cepheler, asfalt/çim/kaldırım dokulu zemin, bina diplerinde
 *    gölge, yeşil alanlarda ağaçlar. Koyu temada gece: pencerelerin bir kısmı yanar.
 *    Ağaçlar ve cephe ayrıntısı temsilidir: OSM'de ağaç ve cephe bilgisi yok, yalnızca bina tabanı ve kat sayısı gerçek.
 *  - 'riso' (çizim): Avlu'nun düz harita diliyle aynı.
 */
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
const canvas = (w, hgt) => { const c = document.createElement('canvas'); c.width = w; c.height = hgt; return c; };
function rng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
function hash(str) { let x = 2166136261; for (let i = 0; i < str.length; i++) { x ^= str.charCodeAt(i); x = Math.imul(x, 16777619); } return x >>> 0; }

// Cephe türleri. Renkler dokuya basılır; seçim ve vurgu malzeme rengiyle (dokuyu çarparak) yapılır.
const GLASS = ['#3d5466', '#486173', '#557081', '#2f4655', '#6a8494'];
const FACADES = {
  krem: { wall: '#e4d9c3', frame: '#f3eee3', type: 'punched' },
  kremBant: { wall: '#e8dfcd', frame: '#d6d0c2', type: 'ribbon' },
  beton: { wall: '#c6c3bc', frame: '#9ea2a5', type: 'ribbon' },
  tugla: { wall: '#a65b42', frame: '#efe8dc', type: 'punched', brick: true },
  beyaz: { wall: '#efede8', frame: '#d4d8da', type: 'punched' },
  cam: { wall: '#6c8594', frame: '#c4ccd1', type: 'curtain' },
};
const FACADE_BY_KIND = {
  saglik: ['beyaz', 'beyaz', 'kremBant'], spor: ['beton', 'kremBant'], teknik: ['beton', 'krem'], konaklama: ['krem', 'tugla'],
  ibadet: ['beyaz'], diger: ['krem', 'krem', 'beton', 'tugla'],
  fakulte: ['krem', 'kremBant', 'beton', 'tugla', 'cam'], arastirma: ['beton', 'cam', 'kremBant'], idari: ['krem', 'beyaz', 'cam'],
  kultur: ['beton', 'cam', 'krem'], yemek: ['kremBant', 'krem'],
};
const ROOF_TINTS = ['#ffffff', '#ececec', '#dcdcdc', '#f2efe9'];
// Kampüs dışındaki kuru toprak deseni: hem zemin dokusunda hem de çevreyi döşeyen düzlemde.
const DIRT = ['#b0a785', ['#9d9470', '#c2b993', '#8f8a66', '#a6a07a'], { seed: 3, r1: 14 }];
const BAY = 3.4, BAYS = 6, FLOORS = 3;          // cephe dokusunun bir karesi: 6 pencere aralığı × 3 kat

export function createCampus3D(el, { campus, outline, fence = [], onPick, onPickPoint, onHover, look: look0 = 'real' }) {
  let look = look0 === 'riso' ? 'riso' : 'real';
  // Telefonda dokular ve gölge haritası daha küçük
  // Yazılımsal çizicide (ekran kartı kullanılmıyor) en hafif ayarlarla başla.
  const soft = softwareGL();
  const hi = !soft && !matchMedia('(pointer: coarse)').matches && Math.min(screen.width, screen.height) >= 700;
  const quality = { level: 0, dpr: soft ? 1 : Math.min(hi ? 2 : 1.5, window.devicePixelRatio || 1), shadows: !soft };
  /* ---------- yerel metre ızgarası ---------- */
  const ref = outline?.length ? outline : campus.buildings.flatMap((b) => b.poly);
  let s = Infinity, n = -Infinity, w = Infinity, e = -Infinity;
  for (const [la, lo] of ref) { s = Math.min(s, la); n = Math.max(n, la); w = Math.min(w, lo); e = Math.max(e, lo); }
  const lat0 = (s + n) / 2, lon0 = (w + e) / 2;
  const KX = 111320 * Math.cos((lat0 * Math.PI) / 180), KY = 110574;
  const X = (lo) => (lo - lon0) * KX;
  const Z = (la) => -(la - lat0) * KY;
  const span = { w: (e - w) * KX, h: (n - s) * KY };
  const MARGIN = 140;
  const ground = { w: span.w + MARGIN * 2, h: span.h + MARGIN * 2 };

  /* ---------- sahne ---------- */
  const wrap = h('div.c3d', { 'aria-hidden': 'false' });
  const labelLayer = h('div.c3d-labels');
  const renderer = new THREE.WebGLRenderer({ antialias: !soft, powerPreference: 'high-performance' });
  renderer.setPixelRatio(quality.dpr);
  renderer.shadowMap.enabled = quality.shadows;
  renderer.shadowMap.autoUpdate = false;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.domElement.classList.add('c3d-canvas');
  renderer.domElement.setAttribute('aria-hidden', 'true');
  wrap.append(renderer.domElement, labelLayer);
  el.prepend(wrap);
  // Altta duran 2B harita aynı öğeyi dinliyor: 3B'deki sürükleme ve teker ona ulaşmasın.
  for (const t of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel', 'wheel', 'dblclick']) wrap.addEventListener(t, (ev) => ev.stopPropagation(), { passive: true });

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(38, 1, 2, 12000);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = !reduced();
  controls.dampingFactor = 0.09;
  controls.screenSpacePanning = false;          // kaydırma zemine paralel
  controls.minDistance = 45;
  controls.maxDistance = Math.max(900, Math.max(span.w, span.h) * 2.2);
  controls.minPolarAngle = 0.05;
  controls.maxPolarAngle = 1.36;                 // ufka kadar inmez
  controls.zoomToCursor = true;
  // Harita alışkanlığı: sol tuş / tek parmak kaydırır, sağ tuş / iki parmak döndürür ve eğer.
  controls.mouseButtons = { LEFT: THREE.MOUSE.PAN, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.ROTATE };
  controls.touches = { ONE: THREE.TOUCH.PAN, TWO: THREE.TOUCH.DOLLY_ROTATE };

  let palette = readPalette();
  const hemi = new THREE.HemisphereLight(0xffffff, 0x8a8f99, 2.1);
  const sun = new THREE.DirectionalLight(0xfff4e6, 2.4);
  sun.position.set(-span.w * 0.35, Math.max(span.w, span.h) * 0.7, span.h * 0.55);
  sun.castShadow = true;
  sun.shadow.mapSize.set(hi ? 4096 : 2048, hi ? 4096 : 2048);
  const sc = sun.shadow.camera;
  sc.left = -ground.w / 2; sc.right = ground.w / 2; sc.top = ground.h / 2; sc.bottom = -ground.h / 2; sc.near = 10; sc.far = Math.max(span.w, span.h) * 3;
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.6;
  scene.add(hemi, sun, sun.target);

  /* ---------- zemin ---------- */
  const base = new THREE.Mesh(new THREE.PlaneGeometry(14000, 14000), new THREE.MeshLambertMaterial({ color: palette.paper2 }));
  base.rotation.x = -Math.PI / 2; base.position.y = -0.2; base.receiveShadow = true;
  const aniso = renderer.capabilities.getMaxAnisotropy();
  const groundTex = new THREE.CanvasTexture(paintGround());
  groundTex.colorSpace = THREE.SRGBColorSpace;
  groundTex.anisotropy = aniso;
  let groundReal = null;   // gerçekçi zemin dokusu: temadan bağımsız, ilk gerektiğinde bir kez basılır
  const texCache = new Map();
  let baseReal = null;
  const groundMesh = new THREE.Mesh(new THREE.PlaneGeometry(ground.w, ground.h), new THREE.MeshLambertMaterial({ map: groundTex }));
  groundMesh.rotation.x = -Math.PI / 2; groundMesh.receiveShadow = true;
  scene.add(base, groundMesh);

  /* ---------- gökyüzü ve ufuk (gerçekçi) ---------- */
  const skyU = { top: { value: new THREE.Color() }, horizon: { value: new THREE.Color() } };
  const sky = new THREE.Mesh(new THREE.SphereGeometry(9000, 32, 16), new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false, toneMapped: false, uniforms: skyU,
    vertexShader: 'varying vec3 vP; void main(){ vP = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: 'uniform vec3 top; uniform vec3 horizon; varying vec3 vP; void main(){ float k = pow(clamp(vP.y, 0.0, 1.0), 0.5); gl_FragColor = vec4(mix(horizon, top, k), 1.0);\n#include <colorspace_fragment>\n}',
  }));
  sky.renderOrder = -1; sky.frustumCulled = false;
  // Uzakta pus içinde alçak tepeler: ufuk çizgisi boş kalmasın (temsili; güneyde daha yüksek).
  const hills = new THREE.Group();
  for (const [R, amp, seed] of [[4300, 1, 7], [5800, 1.7, 19]]) {
    const geo = new THREE.CylinderGeometry(R, R, 1, 220, 1, true);
    const pos = geo.attributes.position, r = rng(seed);
    const ph = [r() * 6, r() * 6, r() * 6];
    for (let i = 0; i < pos.count; i++) {
      if (pos.getY(i) < 0) { pos.setY(i, -2); continue; }
      const th = Math.atan2(pos.getX(i), pos.getZ(i));
      const south = (0.5 + 0.5 * Math.cos(th)) ** 2;
      const hgt = amp * (70 + 260 * south + 45 * Math.sin(th * 5 + ph[0]) + 28 * Math.sin(th * 11 + ph[1]) + 14 * Math.sin(th * 23 + ph[2]));
      pos.setY(i, Math.max(20, hgt));
    }
    const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide }));
    m.userData.far = R > 5000;
    hills.add(m);
  }
  scene.add(sky, hills);

  // Kampüs sınırı: turuncu kesik çizgi (çitli yerleşkede çit çizilir)
  let border = null;
  if (outline?.length && !fence?.length) {
    const g = new THREE.BufferGeometry().setFromPoints([...outline, outline[0]].map(([la, lo]) => new THREE.Vector3(X(lo), 0.4, Z(la))));
    border = new THREE.Line(g, new THREE.LineDashedMaterial({ color: palette.orange, dashSize: 7, gapSize: 5 }));
    border.computeLineDistances();
    scene.add(border);
  }

  /* ---------- çit (ör. meslek yüksekokulu): direkler, iki boru, tel örgü; kapıların önü açık ---------- */
  let fenceGroup = null;
  const fenceMats = [];
  if (fence?.length) {
    fenceGroup = new THREE.Group();
    const H = 2.1, POST_GAP = 2.6;
    // Tel örgü: baklava desenli saydam doku
    const c = document.createElement('canvas'); c.width = c.height = 64;
    const g = c.getContext('2d');
    g.strokeStyle = '#fff'; g.lineWidth = 3;
    g.beginPath(); g.moveTo(0, 0); g.lineTo(64, 64); g.moveTo(64, 0); g.lineTo(0, 64); g.stroke();
    const mesh = new THREE.CanvasTexture(c);
    mesh.wrapS = mesh.wrapT = THREE.RepeatWrapping;
    mesh.anisotropy = 4;
    const pos = [], uv = [], idx = [];
    const posts = [], rails = [];
    for (const run of fence) {
      const pts = run.map(([la, lo]) => new THREE.Vector2(X(lo), Z(la)));
      let acc = 0, next = 0;
      for (let i = 0; i < pts.length - 1; i++) {
        const a = pts[i], b = pts[i + 1], len = a.distanceTo(b);
        if (len < 0.05) continue;
        const k = pos.length / 3;
        pos.push(a.x, 0.05, a.y, b.x, 0.05, b.y, b.x, H, b.y, a.x, H, a.y);
        uv.push(acc / 0.9, 0, (acc + len) / 0.9, 0, (acc + len) / 0.9, H / 0.9, acc / 0.9, H / 0.9);
        idx.push(k, k + 1, k + 2, k, k + 2, k + 3);
        rails.push([a, b, len]);
        let d = next;
        for (; d <= len; d += POST_GAP) posts.push(a.clone().lerp(b, d / len));
        next = d - len; acc += len;
      }
      posts.push(pts[pts.length - 1].clone());
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    const netMat = new THREE.MeshStandardMaterial({ map: mesh, alphaMap: mesh, transparent: true, alphaTest: 0.25, side: THREE.DoubleSide, roughness: 0.6, metalness: 0.3, depthWrite: false });
    const metal = new THREE.MeshStandardMaterial({ roughness: 0.5, metalness: 0.45 });
    fenceMats.push(netMat, metal);
    fenceGroup.add(new THREE.Mesh(geo, netMat));
    const postGeo = new THREE.BoxGeometry(0.1, H + 0.15, 0.1);
    postGeo.translate(0, (H + 0.15) / 2, 0);
    const postMesh = new THREE.InstancedMesh(postGeo, metal, posts.length);
    const m4 = new THREE.Matrix4();
    posts.forEach((p, i) => postMesh.setMatrixAt(i, m4.makeTranslation(p.x, 0, p.y)));
    postMesh.castShadow = true;
    const railGeo = new THREE.BoxGeometry(1, 0.06, 0.06);
    const railMesh = new THREE.InstancedMesh(railGeo, metal, rails.length * 2);
    const q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
    rails.forEach(([a, b, len], i) => {
      q.setFromAxisAngle(up, -Math.atan2(b.y - a.y, b.x - a.x));
      for (const [j, y] of [[0, H], [1, 0.25]]) railMesh.setMatrixAt(i * 2 + j, m4.compose(new THREE.Vector3((a.x + b.x) / 2, y, (a.y + b.y) / 2), q, new THREE.Vector3(len, 1, 1)));
    });
    fenceGroup.add(postMesh, railMesh);
    scene.add(fenceGroup);
  }

  /* ---------- binalar ---------- */
  const items = [];   // { b, mesh, edges, height, center: Vector3, label }
  const meshes = [];
  for (const b of campus.buildings) {
    const pts = b.poly.map(([la, lo]) => new THREE.Vector2(X(lo), -Z(la)));
    if (pts.length < 3) continue;
    const height = b.levels * LEVEL_HEIGHT + 0.8;
    const ext = new THREE.ExtrudeGeometry(new THREE.Shape(pts), { depth: height, bevelEnabled: false });
    ext.rotateX(-Math.PI / 2);
    const geo = withParapet(ext, pts, height);
    const riso = new THREE.MeshLambertMaterial({ color: 0xffffff, transparent: true });
    // Gerçekçi: [çatı, duvar, parapet]. ExtrudeGeometry'de grup 0 tabanlar (çatı), grup 1 yan yüzler;
    // grup 2 çatının çevresindeki parapet (withParapet).
    const hb = hash(b.id);
    const kinds = FACADE_BY_KIND[b.kind] || FACADE_BY_KIND.diger;
    // Bilgi dosyasında gerçek cephe ya da duvar rengi yazılıysa o; yoksa türüne göre temsili bir cephe.
    const facName = FACADES[b.facade] ? b.facade : b.levels < 4 && kinds[hb % kinds.length] === 'cam' ? kinds[0] : kinds[hb % kinds.length];
    const fac = facade(facName, b.wallColor);
    const roofTint = new THREE.Color(ROOF_TINTS[(hb >>> 8) % ROOF_TINTS.length]);
    const parapetColor = new THREE.Color(b.wallColor || (facName === 'cam' ? '#b9c0c4' : FACADES[facName].wall));
    const real = [
      new THREE.MeshLambertMaterial({ map: roofTex(), transparent: true }),
      groundShade(new THREE.MeshLambertMaterial({ map: fac.map, emissiveMap: fac.lit, emissive: 0xffffff, emissiveIntensity: 0, transparent: true })),
      groundShade(new THREE.MeshLambertMaterial({ color: parapetColor, side: THREE.DoubleSide, transparent: true })),
    ];
    const mesh = new THREE.Mesh(geo, look === 'real' ? real : riso);
    mesh.castShadow = true; mesh.receiveShadow = true;
    mesh.userData.id = b.id;
    const edges = new THREE.LineSegments(new THREE.EdgesGeometry(geo, 28), new THREE.LineBasicMaterial({ transparent: true }));
    scene.add(mesh, edges);
    const [cla, clo] = b.at;
    const it = { b, mesh, edges, riso, real, roofTint, parapetColor, height, pts, center: new THREE.Vector3(X(clo), 0, Z(cla)), size: Math.sqrt(areaOf(pts)), label: null };
    items.push(it);
    meshes.push(mesh);
  }
  const byId = new Map(items.map((it) => [it.b.id, it]));
  const roofBits = buildRoofBits();
  if (roofBits) scene.add(roofBits);

  let selected = null, hovered = null, filter = null; // filter: Set(id) | null
  let selectedPoint = null;
  function paintBuildings() {
    const paper = new THREE.Color(palette.sheet);
    for (const it of items) {
      const k = BUILDING_KINDS[it.b.kind] || BUILDING_KINDS.diger;
      const ink = new THREE.Color(palette[k.ink] || palette.ink);
      const sel = it.b.id === selected, hov = it.b.id === hovered;
      const dim = filter && !filter.has(it.b.id) && !sel;
      if (look === 'real') {
        // Doku rengi korunur; seçilen bina türünün mürekkebine boyanır, üzerine gelinen hafifçe.
        const tint = sel ? 0.62 : hov ? 0.35 : 0;
        it.real[0].color.copy(it.roofTint).lerp(ink, tint);
        it.real[1].color.set(0xffffff).lerp(ink, tint);
        it.real[2].color.copy(it.parapetColor).lerp(ink, tint);
        for (const m of it.real) { m.opacity = dim ? 0.25 : 1; m.depthWrite = !dim; }
        it.edges.material.color.set(sel ? palette.ink : '#1d1f22');
        it.edges.material.opacity = dim ? 0.04 : sel ? 0.9 : 0.09;
      } else {
        // Adı olmayan binalar kâğıt rengine yakın; adlılar mürekkebin açık tonu; seçili tam mürekkep.
        const mix = sel ? 0 : hov ? 0.25 : it.b.name ? 0.5 : 0.82;
        it.riso.color.copy(ink).lerp(paper, mix);
        it.riso.opacity = dim ? 0.28 : 1;
        it.riso.depthWrite = !dim;
        it.edges.material.color.set(palette.ink);
        it.edges.material.opacity = dim ? 0.12 : sel ? 1 : palette.dark ? 0.5 : 0.38;
      }
      it.mesh.castShadow = !dim;
    }
    // Soluk binaların çatı donanımı gizlenir (örnekler tek tek saydam yapılamaz).
    if (roofBits) {
      roofBits.visible = look === 'real';
      const hide = new THREE.Matrix4().makeScale(0, 0, 0);
      for (const [k, x] of roofBits.userData.owners.entries()) {
        const dim = filter && !filter.has(x.it.b.id) && x.it.b.id !== selected;
        roofBits.setMatrixAt(k, dim ? hide : x.m);
      }
      roofBits.instanceMatrix.needsUpdate = true;
    }
    updateShadows();
  }

  /* ---------- ağaçlar (gerçekçi; temsili) ---------- */
  const trees = plantTrees();
  if (trees) scene.add(trees);

  /* ---------- adlar (DOM) ---------- */
  for (const it of items) {
    if (!it.b.name) continue;
    const k = BUILDING_KINDS[it.b.kind] || BUILDING_KINDS.diger;
    it.label = h('button.c3d-label', { type: 'button', dataset: { ink: k.ink, id: it.b.id }, 'aria-label': `${it.b.name}, ${k.short}` },
      h('span.c3d-dot', { 'aria-hidden': 'true' }, buildingIcon(it.b.kind)), h('span.c3d-name', { 'aria-hidden': 'true' }, it.b.short || it.b.name));
    it.label.addEventListener('click', (ev) => { ev.stopPropagation(); onPick?.(it.b.id); });
    it.label.addEventListener('pointerenter', () => setHover(it.b.id));
    it.label.addEventListener('pointerleave', () => { if (hovered === it.b.id) setHover(null); });
    it.label.addEventListener('focus', () => setHover(it.b.id));
    it.label.addEventListener('blur', () => { if (hovered === it.b.id) setHover(null); });
    labelLayer.append(it.label);
  }
  /* ---------- kampüs noktaları: kapı, güvenlik, acil girişi ---------- */
  // Kapılar: sınır boyunca yan yana araç kapısı (bariyerli) ve yaya kapısı (kanatlı), iki yanında kısa çit.
  // Öteki noktalar: ince bir direk ve üstünde türünün renginde bir küp. Adları bina adları gibi DOM düğmesi.
  const POLE_H = 5.5;
  const pointItems = [];
  const ptPos = (pt) => new THREE.Vector3(X(pt.at[1]), 0, Z(pt.at[0]));
  for (const pt of campus.points || []) {
    const t = POINT_TYPES[pt.type];
    if (!t) continue;
    const pos = ptPos(pt);
    let labelY = POLE_H + 2.6;
    if (pt.type === 'kapi') {
      const gate = buildGate(pos, gateAngle(pos, pt), palette[t.ink] || palette.ink);
      scene.add(gate); pos.copy(gate.position);       // yoldan kaydırıldıysa etiket de onunla gelsin
      labelY = 11;
    } else if (pt.type === 'guvenlik') {
      const booth = buildBooth(pos, gateAngle(pos, pt), palette[t.ink] || palette.ink);
      scene.add(booth); pos.copy(booth.position);
      labelY = 8;
    } else {
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.18, POLE_H, 8), new THREE.MeshLambertMaterial({ color: 0x3a3d42 }));
      pole.position.set(pos.x, POLE_H / 2, pos.z);
      const cap = new THREE.Mesh(new THREE.BoxGeometry(1.8, 1.8, 1.8), new THREE.MeshLambertMaterial({ color: palette[t.ink] || palette.ink }));
      cap.position.set(pos.x, POLE_H + 0.9, pos.z);
      pole.castShadow = cap.castShadow = true;
      scene.add(pole, cap);
    }
    const label = h('button.c3d-label.is-point', { type: 'button', dataset: { ink: t.ink, id: pt.id }, 'aria-label': `${pt.name}, ${t.label}` },
      h('span.c3d-dot', { 'aria-hidden': 'true' }, pointIcon(pt.type)), h('span.c3d-name', { 'aria-hidden': 'true' }, pt.name));
    label.addEventListener('click', (ev) => { ev.stopPropagation(); onPickPoint?.(pt.id); });
    labelLayer.append(label);
    pointItems.push({ pt, pos, labelY, label, hidden: false });
  }

  /**
   * Kapının yönü (radyan, Y ekseni çevresinde): yerel x ekseni kampüs sınırına paralel olsun.
   * En yakın sınır kenarı alınır (30 m içinde); yoksa en yakın yol; o da yoksa doğu-batı.
   * Yakında güvenlik noktası varsa yaya kapısı o tarafa düşecek biçimde çevrilir.
   */
  function gateAngle(pos, pt) {
    const segs = [];
    if (outline?.length > 1) outline.forEach((a, i) => segs.push([a, outline[(i + 1) % outline.length], 30]));
    for (const p of campus.paths) for (let i = 1; i < p.pts.length; i++) segs.push([p.pts[i - 1], p.pts[i], 25]);
    let best = null;
    for (const [a, b, max] of segs) {
      const ax = X(a[1]), az = Z(a[0]), bx = X(b[1]), bz = Z(b[0]);
      const dx = bx - ax, dz = bz - az, L2 = dx * dx + dz * dz;
      if (!L2) continue;
      const k = clamp(((pos.x - ax) * dx + (pos.z - az) * dz) / L2, 0, 1);
      const d = Math.hypot(ax + dx * k - pos.x, az + dz * k - pos.z);
      // Sınır kenarı yoldan önce gelir: ikisi de yakınsa sınır seçilsin.
      const score = d + (max === 30 ? 0 : 15);
      if (d <= max && (!best || score < best.score)) best = { score, ux: dx / Math.sqrt(L2), uz: dz / Math.sqrt(L2) };
    }
    let ux = best ? best.ux : 1, uz = best ? best.uz : 0;
    const guard = (campus.points || []).filter((x) => x.type === 'guvenlik')
      .map((x) => ptPos(x)).find((q) => q.distanceTo(pos) < 40);
    if (guard && (guard.x - pos.x) * ux + (guard.z - pos.z) * uz < 0) { ux = -ux; uz = -uz; }
    // Y çevresinde φ kadar döndürmek (1,0,0)'ı (cosφ, 0, -sinφ)'ye götürür.
    return Math.atan2(-uz, ux);
  }

  /**
   * Nokta araç yolunun (ya da kaldırımının) üstüne düşüyorsa (nx, nz) yönünde, yolun kenarı geçilene dek kaydırır.
   * Elle işaretlenen konum yol kenarındadır; 3B'de yol kaldırımıyla birlikte geniş çizildiği için yolun içinde kalabilir.
   */
  function offRoad(pos, nx, nz) {
    const foot = (p) => ['footway', 'path', 'steps', 'cycleway', 'track', 'pedestrian'].includes(p.kind);
    const roads = campus.paths.filter((p) => !foot(p)).map((p) => ({ w: p.width / 2 + (p.kind === 'service' ? 0.4 : 1.7) + 0.6, pts: p.pts.map(([la, lo]) => [X(lo), Z(la)]) }));
    const clearance = (x, z) => {
      let worst = Infinity;
      for (const r of roads) for (let i = 1; i < r.pts.length; i++) {
        const [ax, az] = r.pts[i - 1], [bx, bz] = r.pts[i], dx = bx - ax, dz = bz - az, L2 = dx * dx + dz * dz || 1;
        const k = clamp(((x - ax) * dx + (z - az) * dz) / L2, 0, 1);
        worst = Math.min(worst, Math.hypot(ax + dx * k - x, az + dz * k - z) - r.w);
      }
      return worst;
    };
    const p = pos.clone();
    for (let i = 0; i < 40 && clearance(p.x, p.z) < 0; i++) { p.x += nx * 0.5; p.z += nz * 0.5; }
    return p;
  }

  /** Güvenlik kulübesi: beyaz duvarlar, dört yanda cam, türünün renginde bant, taşkın düz çatı. */
  function buildBooth(pos, angle, ink) {
    const g = new THREE.Group();
    const add = (geo, color, x, y, z) => { const m = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ color })); m.position.set(x, y, z); m.castShadow = true; m.receiveShadow = true; g.add(m); };
    const W = 2.4, D = 2.4, H = 2.6;
    add(new THREE.BoxGeometry(W, H, D), 0xefede8, 0, H / 2, 0);
    // Camlar: duvardan biraz dışarıda ince koyu levhalar
    for (const [w, d, x, z] of [[W - 0.6, 0.04, 0, D / 2 + 0.01], [W - 0.6, 0.04, 0, -D / 2 - 0.01], [0.04, D - 0.6, W / 2 + 0.01, 0], [0.04, D - 0.6, -W / 2 - 0.01, 0]]) {
      add(new THREE.BoxGeometry(w, 1.0, d), 0x30495a, x, 1.65, z);
    }
    add(new THREE.BoxGeometry(W + 0.02, 0.32, D + 0.02), ink, 0, H - 0.25, 0);
    add(new THREE.BoxGeometry(W + 0.8, 0.18, D + 0.8), 0xd9d6cf, 0, H + 0.09, 0);
    const L = Math.hypot(pos.x, pos.z) || 1;
    const at = offRoad(pos, -pos.x / L, -pos.z / L);   // yoldaysa kampüs ortasına doğru
    g.position.set(at.x, 0, at.z);
    g.rotation.y = angle;
    return g;
  }

  /** Araç ve yaya kapısı; ölçüler metre. Yerel x sınır boyunca, araç kapısı solda, yaya kapısı sağda. */
  function buildGate(pos, angle, ink) {
    const g = new THREE.Group();
    const stone = new THREE.MeshLambertMaterial({ color: 0xcfc9bd });
    const metal = new THREE.MeshLambertMaterial({ color: 0x2c2f34 });
    const accent = new THREE.MeshLambertMaterial({ color: ink });
    const red = new THREE.MeshLambertMaterial({ color: 0xd8322a });
    const white = new THREE.MeshLambertMaterial({ color: 0xf4f1ea });
    const yellow = new THREE.MeshLambertMaterial({ color: 0xf2c230 });
    const box = (w, hgt, d, mat, x, y, z = 0) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, hgt, d), mat); m.position.set(x, y, z); m.castShadow = true; m.receiveShadow = true; g.add(m); return m; };
    const PH = 2.8;                                    // ayak yüksekliği
    const pillar = (x) => { box(0.7, PH, 0.7, stone, x, PH / 2); box(0.84, 0.22, 0.84, accent, x, PH + 0.11); };

    // Araç kapısı: 6 m açıklık, iki ayak arasında kırmızı-beyaz bariyer kolu.
    const VL = -3.35, VR = 3.35;
    pillar(VL); pillar(VR);
    box(0.4, 1.05, 0.4, yellow, VL + 0.6, 0.525, 0.45);               // bariyer gövdesi
    const ARM0 = VL + 0.6, ARM1 = VR - 0.45, SEG = (ARM1 - ARM0) / 7;
    for (let i = 0; i < 7; i++) box(SEG, 0.12, 0.1, i % 2 ? white : red, ARM0 + SEG * (i + 0.5), 0.98, 0.45);
    // Yerde dur çizgisi
    box(ARM1 - ARM0 + 0.4, 0.02, 0.3, white, (ARM0 + ARM1) / 2, 0.01, 1.6);

    // Yaya kapısı: 1.4 m açıklık, üstte kemer kirişi, içe doğru yarı açık demir kanat.
    const PL = VR, PR = VR + 0.7 + 1.4;
    pillar(PR);
    box(PR - PL + 0.7, 0.3, 0.7, stone, (PL + PR) / 2, PH + 0.37);
    box(PR - PL - 0.7, 0.26, 0.08, accent, (PL + PR) / 2, PH + 0.37, 0.36);   // tabela
    const leaf = new THREE.Group();
    const LW = 1.3, LH = 1.9;
    for (const y of [0.12, LH - 0.06]) { const r = new THREE.Mesh(new THREE.BoxGeometry(LW, 0.07, 0.05), metal); r.position.set(LW / 2, y, 0); leaf.add(r); }
    for (let i = 0; i <= 8; i++) { const b = new THREE.Mesh(new THREE.BoxGeometry(0.035, LH - 0.12, 0.035), metal); b.position.set((LW * i) / 8, LH / 2 + 0.03, 0); leaf.add(b); }
    leaf.position.set(PL + 0.38, 0, 0.1);
    leaf.rotation.y = -1.05;                           // kampüs içine doğru açık
    leaf.traverse((o) => { o.castShadow = true; });
    g.add(leaf);

    // İki yanda kısa çit: dikmeler ve iki yatay lama.
    const fence = (x0, x1) => {
      const n = Math.max(1, Math.round(Math.abs(x1 - x0) / 1.6));
      for (let i = 0; i <= n; i++) box(0.08, 1.7, 0.08, metal, x0 + ((x1 - x0) * i) / n, 0.85);
      for (const y of [0.35, 1.55]) box(Math.abs(x1 - x0), 0.06, 0.05, metal, (x0 + x1) / 2, y);
    };
    fence(VL - 0.35, VL - 7);
    fence(PR + 0.35, PR + 6);

    // Kapının ortası noktanın üstüne gelsin.
    const mid = (VL + PR) / 2;
    g.children.forEach((c) => { c.position.x -= mid; });
    g.rotation.y = angle;
    // Yerel +z kampüsün içine baksın (kanat içe açılır, dur çizgisi içeride). Sahnenin ortası kampüsün ortası.
    // Yalnızca z aynalanır; yaya kapısının yanı değişmez.
    let nx = Math.sin(angle), nz = Math.cos(angle);
    if (nx * -pos.x + nz * -pos.z < 0) { g.scale.z = -1; nx = -nx; nz = -nz; }
    const at = offRoad(pos, nx, nz);
    g.position.set(at.x, 0, at.z);
    return g;
  }

  const KIND_RANK = { fakulte: 5, saglik: 4, yemek: 4, idari: 3, kultur: 3, spor: 3, arastirma: 2, konaklama: 2, ibadet: 2, teknik: 0, diger: 0 };
  const labelOrder = () => items.filter((it) => it.label).sort((a, c) =>
    (c.b.id === selected) - (a.b.id === selected) || (c.b.id === hovered) - (a.b.id === hovered)
    || (filter ? (filter.has(c.b.id) - filter.has(a.b.id)) : 0)
    || (KIND_RANK[c.b.kind] - KIND_RANK[a.b.kind]) || c.size - a.size);
  let order = null;
  const v = new THREE.Vector3();
  function layoutLabels() {
    order ||= labelOrder();
    const placed = [];
    const W = size.w, H = size.h;
    // Noktalar önce yerleşir: kapıyı bulmak bina adından önemli. Arama süzgeci açıkken gizli (2B'deki gibi).
    for (const p of pointItems) {
      v.set(p.pos.x, p.labelY, p.pos.z).project(camera);
      const x = (v.x * 0.5 + 0.5) * W, y = (-v.y * 0.5 + 0.5) * H;
      let hide = !!filter || v.z > 1 || x < -40 || x > W + 40 || y < -20 || y > H + 20;
      const box = { x: x - 13, y: y - 13, w: p.pt.name.length * 7 + 34, h: 26 };
      if (!hide && placed.some((o) => box.x < o.x + o.w && box.x + box.w > o.x && box.y < o.y + o.h && box.y + box.h > o.y)) hide = true;
      if (!hide) placed.push(box);
      p.label.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
      if (p.hidden !== hide) { p.hidden = hide; p.label.classList.toggle('is-hidden', hide); p.label.tabIndex = hide ? -1 : 0; }
      p.label.classList.toggle('is-selected', p.pt.id === selectedPoint);
    }
    for (const it of order) {
      v.set(it.center.x, it.height + 2, it.center.z).project(camera);
      // Görüntü kayması (setViewOffset) izdüşüme dahil: NDC doğrudan tuvalin kendisine karşılık gelir.
      const x = (v.x * 0.5 + 0.5) * W, y = (-v.y * 0.5 + 0.5) * H;
      const must = it.b.id === selected || it.b.id === hovered;
      let hide = v.z > 1 || x < -40 || x > W + 40 || y < -20 || y > H + 20;
      if (!hide && filter && !filter.has(it.b.id) && !must) hide = true;
      const bw = (it.b.short || it.b.name).length * 7 + 34, bh = 26;
      const box = { x: x - 13, y: y - bh / 2, w: bw, h: bh };
      if (!hide && !must && placed.some((o) => box.x < o.x + o.w && box.x + box.w > o.x && box.y < o.y + o.h && box.y + box.h > o.y)) hide = true;
      if (!hide) placed.push(box);
      it.label.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
      if (it.hidden !== hide) {
        it.hidden = hide;
        it.label.classList.toggle('is-hidden', hide);
        it.label.tabIndex = hide ? -1 : 0;
      }
      it.label.classList.toggle('is-selected', it.b.id === selected);
      it.label.classList.toggle('is-hover', it.b.id === hovered);
    }
  }

  /* ---------- kamera ---------- */
  const size = { w: 1, h: 1, fullH: 1 };
  let padB = 0;
  function resize() {
    const r = el.getBoundingClientRect();
    size.w = Math.max(1, Math.round(r.width)); size.h = Math.max(1, Math.round(r.height));
    renderer.setSize(size.w, size.h, false);
    renderer.domElement.style.width = size.w + 'px'; renderer.domElement.style.height = size.h + 'px';
    applyOffset();
  }
  // Telefonda alt sayfa haritanın altını örter: görüntünün ortası görünen alanın ortasına kaydırılır.
  function applyOffset() {
    const p = Math.min(padB, size.h * 0.6);
    size.fullH = size.h + p;
    camera.aspect = size.w / size.fullH;
    camera.setViewOffset(size.w, size.fullH, 0, p, size.w, size.h);
    camera.updateProjectionMatrix();
    order = null;
    invalidate();
  }

  const HOME = { polar: 0.92, azim: 0 };
  function homePose() {
    const fov = (camera.fov * Math.PI) / 180;
    const fit = Math.max(span.h, span.w / Math.max(0.6, camera.aspect));
    const dist = clamp((fit / 2 / Math.tan(fov / 2)) * 1.05, 250, controls.maxDistance * 0.9);
    return { target: new THREE.Vector3(0, 0, 0), dist, polar: HOME.polar, azim: HOME.azim };
  }
  function poseTo({ target, dist, polar, azim }) {
    const sinP = Math.sin(polar);
    return new THREE.Vector3(target.x + dist * sinP * Math.sin(azim), target.y + dist * Math.cos(polar), target.z + dist * sinP * Math.cos(azim));
  }
  function currentPose() {
    const off = camera.position.clone().sub(controls.target);
    const sph = new THREE.Spherical().setFromVector3(off);
    return { target: controls.target.clone(), dist: sph.radius, polar: sph.phi, azim: sph.theta };
  }
  let anim = null;
  function fly(to, dur = 900) {
    if (reduced() || dur <= 0) { controls.target.copy(to.target); camera.position.copy(poseTo(to)); anim = null; controls.update(); invalidate(); return; }
    const from = currentPose();
    // En kısa yoldan dön
    let da = to.azim - from.azim;
    while (da > Math.PI) da -= 2 * Math.PI;
    while (da < -Math.PI) da += 2 * Math.PI;
    anim = { from, to: { ...to, azim: from.azim + da }, t0: performance.now(), dur };
    invalidate();
  }
  function stepAnim() {
    const t = clamp((performance.now() - anim.t0) / anim.dur, 0, 1), k = easeInOut(t);
    const a = anim.from, b = anim.to;
    const target = a.target.clone().lerp(b.target, k);
    const pose = { target, dist: a.dist + (b.dist - a.dist) * k, polar: a.polar + (b.polar - a.polar) * k, azim: a.azim + (b.azim - a.azim) * k };
    controls.target.copy(target);
    camera.position.copy(poseTo(pose));
    if (t >= 1) anim = null;
  }
  // Kaydırma kampüsün çevresinde kalsın
  const lim = { x: ground.w / 2, z: ground.h / 2 };
  controls.addEventListener('change', () => {
    const t = controls.target;
    const cx = clamp(t.x, -lim.x, lim.x), cz = clamp(t.z, -lim.z, lim.z);
    if (cx !== t.x || cz !== t.z) { const d = new THREE.Vector3(cx - t.x, 0, cz - t.z); t.add(d); camera.position.add(d); }
    t.y = 0;
    order = null;
    invalidate();
    onCamera?.();
  });

  /* ---------- çizim döngüsü (yalnızca gerektiğinde) ---------- */
  let raf = 0;
  let onCamera = null;
  function frame() {
    raf = 0;
    if (anim) stepAnim();
    const moving = controls.update();
    sky.position.copy(camera.position);
    renderer.render(scene, camera);
    layoutLabels();
    const now = performance.now();
    if (anim || moving) { watchSpeed(now); invalidate(); } else lastT = 0;
  }
  // Kıpırdarken kareler sürekli yavaşsa kaliteyi adım adım düşür: önce çözünürlük, sonra gölge, sonra ağaçlar.
  let lastT = 0, slow = 0, fast = 0;
  function watchSpeed(now) {
    if (lastT) {
      const dt = now - lastT;
      if (dt > 45) { slow++; fast = 0; } else { fast++; slow = Math.max(0, slow - 1); }
      if (slow >= 12 && quality.level < 3) { slow = 0; quality.level++; applyQuality(); }
    }
    lastT = now;
  }
  function applyQuality() {
    const lv = quality.level;
    const dpr = lv >= 1 ? Math.min(1, quality.dpr) : quality.dpr;
    if (renderer.getPixelRatio() !== dpr) { renderer.setPixelRatio(dpr); resize(); }
    const sh = lv < 2 && quality.shadows;
    if (renderer.shadowMap.enabled !== sh) {
      renderer.shadowMap.enabled = sh;
      scene.traverse((o) => { if (o.material) [].concat(o.material).forEach((m) => { m.needsUpdate = true; }); });
    }
    if (trees) trees.visible = look === 'real' && lv < 3;
    updateShadows();
  }
  // Sahne durağan: gölge haritası her karede değil, yalnızca bir şey değişince yeniden çizilir.
  function updateShadows() { renderer.shadowMap.needsUpdate = true; invalidate(); }
  function invalidate() { if (!raf) raf = requestAnimationFrame(frame); }

  /* ---------- seçme ---------- */
  const ray = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  function pick(ev) {
    const r = renderer.domElement.getBoundingClientRect();
    ndc.set(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    const hit = ray.intersectObjects(meshes, false).find((x) => !(filter && !filter.has(x.object.userData.id) && x.object.userData.id !== selected));
    return hit ? hit.object.userData.id : null;
  }
  let down = null;
  const onDown = (ev) => { down = { x: ev.clientX, y: ev.clientY, t: performance.now() }; anim = null; };
  const onUp = (ev) => {
    if (!down) return;
    const moved = Math.hypot(ev.clientX - down.x, ev.clientY - down.y) > 6;
    down = null;
    if (moved || ev.button > 0) return;
    onPick?.(pick(ev));
  };
  let hoverQueued = false, lastMove = null;
  const onMoveHover = (ev) => {
    if (ev.pointerType !== 'mouse' || ev.buttons) return;
    lastMove = ev;
    if (hoverQueued) return;
    hoverQueued = true;
    requestAnimationFrame(() => { hoverQueued = false; if (lastMove) setHover(pick(lastMove)); });
  };
  const onLeave = () => { lastMove = null; setHover(null); };
  const cvs = renderer.domElement;
  cvs.addEventListener('pointerdown', onDown);
  cvs.addEventListener('pointerup', onUp);
  cvs.addEventListener('pointermove', onMoveHover);
  cvs.addEventListener('pointerleave', onLeave);
  cvs.addEventListener('contextmenu', (ev) => ev.preventDefault());

  function setHover(id) {
    if (id === hovered) return;
    hovered = id;
    cvs.style.cursor = id ? 'pointer' : '';
    order = null;
    paintBuildings();
    onHover?.(id);
  }

  /* ---------- klavye: harita alanı odaktayken ---------- */
  function onKey(ev) {
    if (ev.target !== el && ev.target !== cvs) return;
    const p = currentPose();
    const step = p.dist * 0.18;
    const fwd = new THREE.Vector3(-Math.sin(p.azim), 0, -Math.cos(p.azim)), right = new THREE.Vector3(Math.cos(p.azim), 0, -Math.sin(p.azim));
    const pan = { ArrowUp: fwd, ArrowDown: fwd.clone().negate(), ArrowLeft: right.clone().negate(), ArrowRight: right }[ev.key];
    if (pan) { ev.preventDefault(); ev.stopImmediatePropagation(); fly({ ...p, target: p.target.clone().addScaledVector(pan, step) }, 260); return; }
    if (ev.key === '+' || ev.key === '=') { ev.preventDefault(); ev.stopImmediatePropagation(); api.zoomBy(1); }
    if (ev.key === '-' || ev.key === '_') { ev.preventDefault(); ev.stopImmediatePropagation(); api.zoomBy(-1); }
    if (ev.key === 'PageUp' || ev.key === 'PageDown') {
      ev.preventDefault(); ev.stopImmediatePropagation();
      fly({ ...p, polar: clamp(p.polar + (ev.key === 'PageDown' ? 0.16 : -0.16), controls.minPolarAngle, controls.maxPolarAngle) }, 300);
      return;
    }
    if (ev.key === 'q' || ev.key === 'Q') { ev.preventDefault(); api.rotateBy(-1); }
    if (ev.key === 'e' || ev.key === 'E') { ev.preventDefault(); api.rotateBy(1); }
  }
  el.addEventListener('keydown', onKey, true);

  /* ---------- tema ---------- */
  const mq = matchMedia('(prefers-color-scheme: dark)');
  let lastLook = null;
  const onTheme = () => {
    palette = readPalette();
    const real = look === 'real', night = palette.dark;
    if (lastLook !== look) {
      // Ton eşleme değişince gölgelendiriciler yeniden derlenmeli
      renderer.toneMapping = real ? THREE.ACESFilmicToneMapping : THREE.NoToneMapping;
      renderer.toneMappingExposure = real ? (night ? 1.0 : 1.08) : 1;
      scene.traverse((o) => { if (o.material) [].concat(o.material).forEach((m) => { m.needsUpdate = true; }); });
      for (const it of items) it.mesh.material = real ? it.real : it.riso;
      lastLook = look;
    }
    renderer.toneMappingExposure = real ? (night ? 1.0 : 1.08) : 1;
    sky.visible = hills.visible = real;
    if (trees) trees.visible = real && quality.level < 3;
    if (border) { border.visible = !real; border.material.color.set(palette.orange); }
    if (fenceMats.length) {
      // Gerçekçi: galvaniz gri; çizim: mürekkep rengi
      const col = real ? (night ? '#7d8796' : '#8f98a3') : palette.ink;
      for (const m of fenceMats) m.color.set(col);
    }
    controls.maxPolarAngle = real ? 1.47 : 1.36;
    if (real) {
      // Gündüz: açık mavi gök, sıcak güneş. Gece (koyu tema): lacivert gök, ay ışığı, yanan pencereler.
      const top = night ? '#0a1430' : '#4f8fd6', horizon = night ? '#27334f' : '#d9e6ee';
      skyU.top.value.set(top); skyU.horizon.value.set(horizon);
      scene.background = new THREE.Color(horizon);
      scene.fog = new THREE.Fog(horizon, 1600, 7600);
      for (const m of hills.children) m.material.color.set(night ? (m.userData.far ? '#1f2a40' : '#1a2233') : (m.userData.far ? '#a9b8c2' : '#8f9e92'));
      // Kampüs dokusunun dışı da aynı toprak deseniyle döşenir: zemin karesinin kenarı belli olmaz.
      if (!baseReal) {
        const sc = clamp(Math.min(hi ? 4096 : soft ? 1536 : 2048, renderer.capabilities.maxTextureSize) / Math.max(ground.w, ground.h), 0.6, 3.2);
        baseReal = makeTex(mottleTile(...DIRT));
        baseReal.wrapS = baseReal.wrapT = THREE.RepeatWrapping;
        baseReal.repeat.set((14000 * sc) / 256, (14000 * sc) / 256);
      }
      base.material.map = baseReal; base.material.color.set(0xffffff); base.material.needsUpdate = true;
      hemi.color.set(night ? '#6f82b8' : '#dbe9ff'); hemi.groundColor.set(night ? '#1c1a18' : '#80765a');
      hemi.intensity = night ? 0.55 : 1.35;
      sun.color.set(night ? '#a9bcff' : '#fff0d6'); sun.intensity = night ? 0.7 : 3.1;
      groundReal ||= makeTex(paintGroundReal());
      groundMesh.material.map = groundReal;
      for (const it of items) it.real[1].emissiveIntensity = night ? 1.25 : 0;
    } else {
      scene.background = new THREE.Color(palette.paper2);
      scene.fog = new THREE.Fog(palette.paper2, controls.maxDistance * 0.9, controls.maxDistance * 2.4);
      base.material.map = null; base.material.needsUpdate = true;
      base.material.color.set(palette.paper2);
      hemi.color.set(0xffffff); hemi.groundColor.set(0x8a8f99);
      hemi.intensity = palette.dark ? 1.3 : 2.1;
      sun.color.set(0xfff4e6); sun.intensity = palette.dark ? 1.5 : 2.4;
      groundTex.image = paintGround();
      groundTex.needsUpdate = true;
      groundMesh.material.map = groundTex;
    }
    groundMesh.material.needsUpdate = true;
    paintBuildings();
  };
  function makeTex(c, colorSpace = true) {
    const t = new THREE.CanvasTexture(c);
    if (colorSpace) t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = aniso;
    return t;
  }
  mq.addEventListener?.('change', onTheme);
  const themeObs = new MutationObserver(onTheme);
  themeObs.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });

  const ro = new ResizeObserver(resize);
  ro.observe(el);
  resize();
  onTheme();
  fly(homePose(), 0);

  /* ---------- zemin dokusu ---------- */
  function paintGround() {
    const scale = clamp(3072 / Math.max(ground.w, ground.h), 0.6, 2);
    const c = document.createElement('canvas');
    c.width = Math.round(ground.w * scale); c.height = Math.round(ground.h * scale);
    const g = c.getContext('2d');
    const px = (lo) => (X(lo) + ground.w / 2) * scale, py = (la) => (Z(la) + ground.h / 2) * scale;
    const path = (pts, close) => { g.beginPath(); pts.forEach(([la, lo], i) => (i ? g.lineTo(px(lo), py(la)) : g.moveTo(px(lo), py(la)))); if (close) g.closePath(); };
    const dots = (color, step, r) => {
      const t = document.createElement('canvas'); t.width = t.height = step;
      const tg = t.getContext('2d'); tg.fillStyle = color; tg.beginPath(); tg.arc(step / 2, step / 2, r, 0, Math.PI * 2); tg.fill();
      return g.createPattern(t, 'repeat');
    };
    const d = palette.dark;
    g.fillStyle = palette.paper2; g.fillRect(0, 0, c.width, c.height);
    // Kampüs alanı
    if (outline?.length) {
      path(outline, true);
      g.fillStyle = palette.paper; g.fill();
      g.fillStyle = d ? 'rgba(255,108,47,0.08)' : 'rgba(255,108,47,0.07)'; g.fill();
      g.fillStyle = dots(d ? 'rgba(255,108,47,0.35)' : 'rgba(255,108,47,0.4)', Math.round(9 * scale / 1.5), 1.1 * scale / 1.5 + 0.4); g.fill();
    }
    const AREA_STYLE = {
      green: [d ? 'rgba(0,163,108,0.22)' : 'rgba(0,163,108,0.2)', dots(d ? 'rgba(0,163,108,0.55)' : 'rgba(0,163,108,0.5)', 6, 1.4)],
      pitch: [d ? 'rgba(0,163,108,0.35)' : 'rgba(0,163,108,0.32)', null],
      water: [d ? 'rgba(111,139,255,0.45)' : 'rgba(58,91,224,0.32)', dots(d ? 'rgba(111,139,255,0.6)' : 'rgba(58,91,224,0.35)', 7, 1.3)],
      parking: [d ? 'rgba(233,235,230,0.08)' : 'rgba(23,25,30,0.07)', null],
    };
    for (const kind of ['green', 'parking', 'pitch', 'water']) {
      for (const a of campus.areas.filter((x) => x.kind === kind)) {
        path(a.poly, true);
        const [fillC, pat] = AREA_STYLE[kind];
        g.fillStyle = fillC; g.fill();
        if (pat) { g.fillStyle = pat; g.fill(); }
        if (kind === 'pitch') { g.lineWidth = 1.2 * scale; g.strokeStyle = d ? 'rgba(233,235,230,0.35)' : 'rgba(255,255,255,0.85)'; g.stroke(); }
      }
    }
    // Yollar: önce kenar, sonra yol; yaya yolları ince ve kesik
    g.lineJoin = 'round'; g.lineCap = 'round';
    const foot = (p) => ['footway', 'path', 'steps', 'cycleway', 'track'].includes(p.kind);
    for (const pass of [0, 1]) {
      for (const p of campus.paths) {
        if (foot(p)) continue;
        path(p.pts, false);
        g.lineWidth = (p.width + (pass ? 0 : 2.2)) * scale;
        g.strokeStyle = pass ? palette.road : (d ? 'rgba(233,235,230,0.16)' : 'rgba(23,25,30,0.2)');
        g.stroke();
      }
    }
    g.setLineDash([2.5 * scale, 2.5 * scale]);
    for (const p of campus.paths.filter(foot)) {
      path(p.pts, false);
      g.lineWidth = Math.max(1.2, p.width * scale * 0.7);
      g.strokeStyle = d ? 'rgba(233,235,230,0.32)' : 'rgba(23,25,30,0.3)';
      g.stroke();
    }
    g.setLineDash([]);
    return c;
  }

  /* ---------- gerçekçi zemin ---------- */
  /** Kendi içinde kesintisiz tekrarlanan lekeli bir desen (çim, toprak, asfalt…). */
  function mottle(g, base, shades, opts) { return g.createPattern(mottleTile(base, shades, opts), 'repeat'); }
  function mottleTile(base, shades, { tile = 256, n = 260, r0 = 2, r1 = 9, a0 = 0.18, a1 = 0.5, seed = 1 } = {}) {
    const t = canvas(tile, tile), tg = t.getContext('2d'), r = rng(seed);
    tg.fillStyle = base; tg.fillRect(0, 0, tile, tile);
    for (let i = 0; i < n; i++) {
      tg.fillStyle = shades[Math.floor(r() * shades.length)];
      tg.globalAlpha = a0 + r() * (a1 - a0);
      const x = r() * tile, y = r() * tile, rad = r0 + r() * (r1 - r0);
      for (const dx of [-tile, 0, tile]) for (const dy of [-tile, 0, tile]) {
        if (x + dx + rad < 0 || x + dx - rad > tile || y + dy + rad < 0 || y + dy - rad > tile) continue;
        tg.beginPath(); tg.arc(x + dx, y + dy, rad, 0, Math.PI * 2); tg.fill();
      }
    }
    return t;
  }
  function paintGroundReal() {
    const maxPx = Math.min(hi ? 4096 : soft ? 1536 : 2048, renderer.capabilities.maxTextureSize);
    const scale = clamp(maxPx / Math.max(ground.w, ground.h), 0.6, 3.2);
    const c = canvas(Math.round(ground.w * scale), Math.round(ground.h * scale));
    const g = c.getContext('2d');
    const px = (lo) => (X(lo) + ground.w / 2) * scale, py = (la) => (Z(la) + ground.h / 2) * scale;
    const path = (pts, close) => { g.beginPath(); pts.forEach(([la, lo], i) => (i ? g.lineTo(px(lo), py(la)) : g.moveTo(px(lo), py(la)))); if (close) g.closePath(); };
    const m = (v) => Math.max(1, v * scale);   // metre → piksel (en az 1)

    // Kampüs dışı: kuru toprak ve ot (Denizli ovası). Kampüs içi: bakımlı ama her yeri çim olmayan zemin.
    g.fillStyle = mottle(g, ...DIRT);
    g.fillRect(0, 0, c.width, c.height);
    if (outline?.length) {
      path(outline, true);
      g.fillStyle = mottle(g, '#a3a37c', ['#8f9566', '#b3ad8a', '#97a06e', '#c0b796'], { seed: 5, r1: 12 });
      g.fill();
    }
    const style = {
      green: mottle(g, '#6f9548', ['#5c853b', '#80a557', '#678d42', '#8aa860', '#557a36'], { seed: 11, n: 420, r0: 1.5, r1: 7, a1: 0.55 }),
      parking: mottle(g, '#6b6e72', ['#5f6266', '#787b7f', '#63666a'], { seed: 13, n: 500, r0: 0.6, r1: 2.5 }),
      water: '#3f87ab',
    };
    for (const a of campus.areas.filter((x) => x.kind === 'green')) { path(a.poly, true); g.fillStyle = style.green; g.fill(); }
    for (const a of campus.areas.filter((x) => x.kind === 'parking')) {
      path(a.poly, true); g.fillStyle = style.parking; g.fill();
      g.lineWidth = m(0.5); g.strokeStyle = 'rgba(210,205,195,0.8)'; g.stroke();
    }
    for (const a of campus.areas.filter((x) => x.kind === 'pitch')) {
      // Biçilmiş çim şeritleri ve beyaz saha çizgisi
      g.save(); path(a.poly, true); g.clip();
      g.fillStyle = '#4f8a3c'; g.fillRect(0, 0, c.width, c.height);
      const ys = a.poly.map(([la]) => py(la)), y0 = Math.min(...ys), y1 = Math.max(...ys);
      g.fillStyle = 'rgba(255,255,255,0.07)';
      for (let y = y0, i = 0; y < y1; y += m(5), i++) if (i % 2) g.fillRect(0, y, c.width, m(5));
      g.restore();
      path(a.poly, true); g.lineWidth = m(0.3) + 0.6; g.strokeStyle = 'rgba(245,245,240,0.9)'; g.stroke();
    }
    for (const a of campus.areas.filter((x) => x.kind === 'water')) {
      path(a.poly, true); g.fillStyle = style.water; g.fill();
      g.lineWidth = m(1); g.strokeStyle = '#d8dfdf'; g.stroke();
    }

    // Yollar: kaldırım (kenar), asfalt, orta şerit; yaya yolları parke taşı rengi
    g.lineJoin = 'round'; g.lineCap = 'round';
    const foot = (p) => ['footway', 'path', 'steps', 'cycleway', 'track'].includes(p.kind);
    const car = campus.paths.filter((p) => !foot(p));
    const sidewalk = (p) => (['service', 'pedestrian'].includes(p.kind) ? 0.8 : 3.4);
    for (const p of campus.paths.filter(foot)) {
      path(p.pts, false); g.lineWidth = m(p.width + 0.6); g.strokeStyle = 'rgba(120,110,90,0.35)'; g.stroke();
      g.lineWidth = m(p.width); g.strokeStyle = p.kind === 'track' ? '#b9a27c' : '#d6ccb8'; g.stroke();
    }
    for (const p of car) { path(p.pts, false); g.lineWidth = m(p.width + sidewalk(p)); g.strokeStyle = '#c9c4b8'; g.stroke(); }
    const asphalt = mottle(g, '#55585d', ['#4b4e53', '#61646a', '#5a5d61'], { seed: 17, n: 600, r0: 0.5, r1: 2 });
    for (const p of car) { path(p.pts, false); g.lineWidth = m(p.width); g.strokeStyle = p.kind === 'pedestrian' ? '#cfc5b1' : asphalt; g.stroke(); }
    g.setLineDash([m(3), m(6)]); g.lineCap = 'butt';
    for (const p of car.filter((x) => x.width >= 9)) { path(p.pts, false); g.lineWidth = Math.max(1, m(0.18)); g.strokeStyle = 'rgba(240,240,232,0.85)'; g.stroke(); }
    g.setLineDash([]);

    // Bina diplerinde yumuşak gölge (ortam kapanması): binalar zemine "oturur"
    g.save();
    g.shadowColor = 'rgba(20,18,12,0.55)'; g.shadowBlur = m(3.5);
    g.fillStyle = 'rgba(20,18,12,0.55)';
    for (const b of campus.buildings) { path(b.poly, true); g.fill(); }
    g.restore();
    return c;
  }

  /* ---------- cephe ve çatı dokuları ---------- */
  function facade(name, wall = null) {
    const key = `f:${name}:${wall || ''}`;
    if (texCache.has(key)) return texCache.get(key);
    const f = wall ? { ...FACADES[name], wall } : FACADES[name];
    const W = 512, H = 256, bw = W / BAYS, fh = H / FLOORS, kx = bw / BAY, ky = fh / LEVEL_HEIGHT;
    const c = canvas(W, H), g = c.getContext('2d');
    const e = canvas(W, H), ge = e.getContext('2d');
    const r = rng(hash(name));
    g.fillStyle = f.wall; g.fillRect(0, 0, W, H);
    ge.fillStyle = '#000'; ge.fillRect(0, 0, W, H);
    // Sıva lekeleri ya da tuğla dizileri
    if (f.brick) {
      for (let y = 0, row = 0; y < H; y += 3, row++) {
        g.fillStyle = 'rgba(240,225,210,0.22)'; g.fillRect(0, y, W, 1);
        for (let x = (row % 2) * 5; x < W; x += 10) { g.fillStyle = `rgba(${r() < 0.5 ? '60,20,10' : '200,120,90'},${0.08 + r() * 0.12})`; g.fillRect(x, y + 1, 9, 2); }
      }
    } else {
      for (let i = 0; i < 900; i++) { g.fillStyle = `rgba(${r() < 0.5 ? '0,0,0' : '255,255,255'},${0.02 + r() * 0.04})`; g.fillRect(r() * W, r() * H, 1 + r() * 3, 1 + r() * 3); }
    }
    const glass = (x, y, w, hh) => {
      const base = GLASS[Math.floor(r() * GLASS.length)];
      const gr = g.createLinearGradient(0, y, 0, y + hh);
      gr.addColorStop(0, '#9fb4c2'); gr.addColorStop(0.25, base); gr.addColorStop(1, base);
      g.fillStyle = gr; g.fillRect(x, y, w, hh);
      // Bazı pencerelerde perde/stor: daha açık
      if (r() < 0.22) { g.fillStyle = `rgba(230,225,210,${0.35 + r() * 0.3})`; g.fillRect(x, y, w, hh * (0.3 + r() * 0.6)); }
      // Girinti: güneş yukarıdan ve soldan; pencerenin üst ve sol iç kenarına duvarın gölgesi düşer.
      g.fillStyle = 'rgba(0,0,0,0.32)'; g.fillRect(x, y, w, Math.max(2, hh * 0.12)); g.fillRect(x, y, Math.max(2, w * 0.07), hh);
      g.fillStyle = 'rgba(255,255,255,0.12)'; g.fillRect(x, y + hh - 2, w, 2);
      // Gece ışığı
      if (r() < 0.42) { ge.fillStyle = r() < 0.8 ? `rgba(255,${200 + Math.floor(r() * 30)},${130 + Math.floor(r() * 50)},${0.55 + r() * 0.45})` : 'rgba(200,225,255,0.8)'; ge.fillRect(x, y, w, hh); }
    };
    for (let fl = 0; fl < FLOORS; fl++) {
      const top = fl * fh;                                  // tuvalde katın tavanı; pencere 0,9–2,7 m arası
      const wy = top + (LEVEL_HEIGHT - 2.7) * ky, wh = 1.8 * ky;
      if (f.type === 'punched') {
        for (let b = 0; b < BAYS; b++) {
          const ww = 1.6 * kx, wx = b * bw + (bw - ww) / 2;
          g.fillStyle = 'rgba(0,0,0,0.18)'; g.fillRect(wx - 2, wy + wh + 1, ww + 4, 3);  // denizlik gölgesi
          g.fillStyle = f.frame; g.fillRect(wx - 3, wy - 3, ww + 6, wh + 6);
          glass(wx, wy, ww, wh);
          g.fillStyle = f.frame; g.fillRect(wx + ww / 2 - 1, wy, 2, wh);
        }
      } else if (f.type === 'ribbon') {
        const by = top + (LEVEL_HEIGHT - 2.6) * ky, bh = 1.5 * ky;
        g.fillStyle = f.frame; g.fillRect(0, by - 2, W, bh + 4);
        const step = 1.7 * kx;
        for (let x = 0; x < W - 1; x += step) glass(x + 1.5, by, step - 3, bh);
        g.fillStyle = 'rgba(0,0,0,0.12)'; g.fillRect(0, top + fh - 0.35 * ky, W, 0.35 * ky);   // döşeme bandı
      } else {
        const step = 1.7 * kx, gy = top + 0.1 * ky, gh = fh - 0.75 * ky;
        for (let x = 0; x < W - 1; x += step) glass(x + 1, gy, step - 2, gh);
        g.fillStyle = f.wall; g.fillRect(0, top + fh - 0.65 * ky, W, 0.65 * ky);
        g.fillStyle = f.frame;
        for (let x = 0; x < W; x += step) g.fillRect(x - 1, top, 2, fh);
      }
    }
    const tex = { map: makeTex(c), lit: makeTex(e) };
    for (const t of [tex.map, tex.lit]) {
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      // Yan yüzlerin UV'si metre: u = yatay konum, v = 1 − yükseklik. v ters çevrilip kaydırılır ki
      // dokunun bir karesi tam BAYS aralık × FLOORS kat olsun ve zemin katı yerden başlasın.
      t.repeat.set(1 / (BAYS * BAY), -1 / (FLOORS * LEVEL_HEIGHT));
      t.offset.set(0, 1 / (FLOORS * LEVEL_HEIGHT));
    }
    texCache.set(key, tex);
    return tex;
  }
  function roofTex() {
    if (texCache.has('roof')) return texCache.get('roof');
    const c = canvas(256, 256), g = c.getContext('2d');
    g.fillStyle = mottle(g, '#9b9891', ['#8b8882', '#aaa69f', '#93908a', '#b4b0a8'], { seed: 23, n: 900, r0: 0.6, r1: 2.2, a1: 0.6 });
    g.fillRect(0, 0, 256, 256);
    // Su yalıtım levhası ek yerleri
    g.strokeStyle = 'rgba(60,58,54,0.18)'; g.lineWidth = 1;
    for (let x = 0; x < 256; x += 32) { g.beginPath(); g.moveTo(x + 0.5, 0); g.lineTo(x + 0.5, 256); g.stroke(); }
    const t = makeTex(c);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(1 / 14, 1 / 14);
    texCache.set('roof', t);
    return t;
  }

  /* ---------- çatı donanımı ---------- */
  // OSM'de çatı bilgisi yok: üç kat ve üstü binalara merdiven/asansör kulesi, büyük çatılara iklimlendirme
  // kutuları konur (temsili; bina kimliğinden tohumlanır, her açılışta aynı). Hepsi tek bir örneklenmiş çizim.
  function buildRoofBits() {
    const list = [];
    const q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
    for (const it of items) {
      const A = areaOf(it.pts);
      if (A < 90) continue;
      const r = rng(hash(it.b.id) ^ 0x9e3779b9);
      // Kutular binanın en uzun kenarına paralel
      let best = 0, ang = 0;
      for (let i = 0; i < it.pts.length; i++) {
        const a = it.pts[i], c = it.pts[(i + 1) % it.pts.length];
        const L = Math.hypot(c.x - a.x, c.y - a.y);
        if (L > best) { best = L; ang = Math.atan2(c.y - a.y, c.x - a.x); }   // pts.y = −z: dünyada açı aynı
      }
      q.setFromAxisAngle(up, ang);
      const xs = it.pts.map((p) => p.x), ys = it.pts.map((p) => p.y);
      const box = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
      // Rastgele bir iç nokta; merkez kullanılmaz, çünkü bina adı oraya yazılır ve kuleyi örterdi.
      const spot = (margin) => {
        for (let k = 0; k < 40; k++) {
          const x = box[0] + r() * (box[1] - box[0]), y = box[2] + r() * (box[3] - box[2]);
          if (inPts(it.pts, x, y) && edgeDist(it.pts, x, y) > margin) return [x, y];
        }
        return null;
      };
      const put = (x, y, sx, sy, sz, color) => {
        const m = new THREE.Matrix4().compose(new THREE.Vector3(x, it.height, -y), q, new THREE.Vector3(sx, sy, sz));
        list.push({ it, m, color });
      };
      if (it.b.levels >= 3 && A > 220) {
        const sz = clamp(Math.sqrt(A) * 0.16, 3.4, 6.5);
        const at = spot(sz * 0.6 + 0.8);
        if (at) put(at[0], at[1], sz, 2.9, sz * 0.8, it.parapetColor.clone().multiplyScalar(0.9));
      }
      const n = clamp(Math.round(A / 320), 1, 7);
      for (let k = 0; k < n; k++) {
        const at = spot(2.2);
        if (at) put(at[0], at[1], 1.7, 1.1 + r() * 0.4, 1.1, new THREE.Color(r() < 0.5 ? '#c8cacb' : '#a9adb0'));
      }
    }
    if (!list.length) return null;
    const geo = new THREE.BoxGeometry(1, 1, 1); geo.translate(0, 0.5, 0);
    const mesh = new THREE.InstancedMesh(geo, new THREE.MeshLambertMaterial({ color: 0xffffff }), list.length);
    list.forEach((x, k) => { mesh.setMatrixAt(k, x.m); mesh.setColorAt(k, x.color); });
    mesh.castShadow = true; mesh.receiveShadow = true;
    mesh.userData.owners = list;
    return mesh;
  }

  /* ---------- ağaçlar ---------- */
  // OSM'de kampüsteki ağaçlar işli değil: yeşil alanlara, yollardan ve binalardan uzak, tohumlu rastgele dikilir.
  // Her açılışta aynı yerde dururlar.
  function plantTrees() {
    const greens = campus.areas.filter((a) => a.kind === 'green');
    if (!greens.length) return null;
    const CELL = 25, grid = new Map();
    const key = (x, z) => `${Math.floor(x / CELL)},${Math.floor(z / CELL)}`;
    for (const p of campus.paths) {
      const pts = p.pts.map(([la, lo]) => [X(lo), Z(la)]);
      for (let i = 1; i < pts.length; i++) {
        const [ax, az] = pts[i - 1], [bx, bz] = pts[i], pad = p.width / 2 + 1.6;
        for (let gx = Math.floor((Math.min(ax, bx) - pad) / CELL); gx <= Math.floor((Math.max(ax, bx) + pad) / CELL); gx++)
          for (let gz = Math.floor((Math.min(az, bz) - pad) / CELL); gz <= Math.floor((Math.max(az, bz) + pad) / CELL); gz++) {
            const k = `${gx},${gz}`;
            if (!grid.has(k)) grid.set(k, []);
            grid.get(k).push([ax, az, bx, bz, pad]);
          }
      }
    }
    const nearRoad = (x, z) => (grid.get(key(x, z)) || []).some(([ax, az, bx, bz, pad]) => {
      const dx = bx - ax, dz = bz - az, L = dx * dx + dz * dz || 1;
      const t = clamp(((x - ax) * dx + (z - az) * dz) / L, 0, 1);
      return Math.hypot(x - ax - t * dx, z - az - t * dz) < pad;
    });
    const boxes = items.map((it) => {
      const xs = it.pts.map((p) => p.x), zs = it.pts.map((p) => -p.y);
      return { it, x0: Math.min(...xs) - 3, x1: Math.max(...xs) + 3, z0: Math.min(...zs) - 3, z1: Math.max(...zs) + 3 };
    });
    const inBuilding = (x, z) => boxes.some((bx) => x > bx.x0 && x < bx.x1 && z > bx.z0 && z < bx.z1
      && [[0, 0], [2.5, 0], [-2.5, 0], [0, 2.5], [0, -2.5]].some(([ox, oz]) => inPts(bx.it.pts, x + ox, -(z + oz))));
    const others = campus.areas.filter((a) => a.kind !== 'green').map((a) => a.poly.map(([la, lo]) => new THREE.Vector2(X(lo), -Z(la))));

    const r = rng(42), spots = [];
    const per = soft ? 700 : hi ? 200 : 320;    // m² başına bir ağaç
    const cap = soft ? 500 : hi ? 2600 : 1200;
    for (const a of greens) {
      const poly = a.poly.map(([la, lo]) => new THREE.Vector2(X(lo), -Z(la)));
      const area = areaOf(poly);
      if (area < 60) continue;
      const want = Math.min(500, Math.round(area / per));
      const xs = poly.map((p) => p.x), ys = poly.map((p) => p.y);
      const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
      for (let n = 0, tries = 0; n < want && tries < want * 6; tries++) {
        const x = x0 + r() * (x1 - x0), y = y0 + r() * (y1 - y0);
        if (!inPts(poly, x, y)) continue;
        const z = -y;
        if (nearRoad(x, z) || inBuilding(x, z) || others.some((o) => inPts(o, x, y))) continue;
        spots.push([x, z]); n++;
      }
    }
    while (spots.length > cap) spots.splice(Math.floor(r() * spots.length), 1);
    if (!spots.length) return null;

    const group = new THREE.Group();
    const trunkGeo = new THREE.CylinderGeometry(0.16, 0.26, 1, 5); trunkGeo.translate(0, 0.5, 0);
    const roundGeo = new THREE.IcosahedronGeometry(1, 0);
    const coneGeo = new THREE.ConeGeometry(1, 1, 7); coneGeo.translate(0, 0.5, 0);
    const crownMat = new THREE.MeshLambertMaterial({ color: 0xffffff, flatShading: true });
    const kinds = spots.map(() => (r() < 0.28 ? 'cone' : 'round'));
    const nCone = kinds.filter((k) => k === 'cone').length;
    const trunks = new THREE.InstancedMesh(trunkGeo, new THREE.MeshLambertMaterial({ color: '#5a4632' }), spots.length);
    const rounds = new THREE.InstancedMesh(roundGeo, crownMat, Math.max(1, spots.length - nCone));
    const cones = new THREE.InstancedMesh(coneGeo, crownMat, Math.max(1, nCone));
    rounds.count = spots.length - nCone; cones.count = nCone;
    const mtx = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(), pos = new THREE.Vector3(), col = new THREE.Color();
    const GREENS = ['#4c7a33', '#5b8a3c', '#3f6a2e', '#6a8a3e', '#557f36', '#7a9446'];
    let ir = 0, ic = 0;
    spots.forEach(([x, z], i) => {
      const cone = kinds[i] === 'cone';
      const H = cone ? 8 + r() * 7 : 5 + r() * 6;
      const trunkH = cone ? 1.2 : H * 0.42;
      q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), r() * Math.PI * 2);
      trunks.setMatrixAt(i, mtx.compose(pos.set(x, 0, z), q, sc.set(1 + H / 14, trunkH, 1 + H / 14)));
      col.set(GREENS[Math.floor(r() * GREENS.length)]).offsetHSL(0, 0, (r() - 0.5) * 0.06);
      if (cone) {
        const w = 1.1 + r() * 0.7;
        cones.setMatrixAt(ic, mtx.compose(pos.set(x, trunkH * 0.6, z), q, sc.set(w, H - trunkH * 0.6, w)));
        cones.setColorAt(ic++, col.offsetHSL(0, -0.05, -0.05));
      } else {
        const rad = H * (0.32 + r() * 0.12);
        rounds.setMatrixAt(ir, mtx.compose(pos.set(x, trunkH + rad * 0.75, z), q, sc.set(rad, rad * (0.85 + r() * 0.3), rad)));
        rounds.setColorAt(ir++, col);
      }
    });
    for (const m of [trunks, rounds, cones]) { m.castShadow = true; m.receiveShadow = false; m.instanceMatrix.needsUpdate = true; if (m.instanceColor) m.instanceColor.needsUpdate = true; }
    trunks.castShadow = false;
    group.add(trunks, rounds, cones);
    group.userData.count = spots.length;
    return group;
  }

  /* ---------- dış arayüz ---------- */
  const api = {
    el: wrap,
    setSelected(id, { fly: doFly = true } = {}) {
      selected = id;
      if (id) selectedPoint = null;
      order = null;
      paintBuildings();
      if (id && doFly) api.focus(id);
    },
    /** Seçili kampüs noktası (kapı, güvenlik...): etiketi öne çıkar, istenirse kamerayı ona götür. */
    setSelectedPoint(id, { fly: doFly = true } = {}) {
      selectedPoint = id;
      const p = pointItems.find((x) => x.pt.id === id);
      if (p && doFly) { const c = currentPose(); fly({ target: p.pos.clone(), dist: 60, polar: clamp(c.polar, 0.85, 1.1), azim: c.azim }); }
      invalidate();
    },
    hover(id) { setHover(id); },
    setFilter(ids) { filter = ids ? new Set(ids) : null; order = null; paintBuildings(); },
    focus(id) {
      const it = byId.get(id);
      if (!it) return;
      const p = currentPose();
      const dist = clamp(it.size * 2.6 + it.height * 2.2, 120, 520);
      fly({ target: it.center.clone(), dist, polar: clamp(p.polar, 0.6, 1.05), azim: p.azim });
    },
    fitIds(ids) {
      const its = ids.map((id) => byId.get(id)).filter(Boolean);
      if (!its.length) return;
      if (its.length === 1) return api.focus(its[0].b.id);
      const box = new THREE.Box3();
      for (const it of its) box.expandByPoint(it.center);
      const c = box.getCenter(new THREE.Vector3()), sz = box.getSize(new THREE.Vector3());
      const p = currentPose();
      fly({ target: c, dist: clamp(Math.max(sz.x, sz.z) * 1.5 + 160, 180, controls.maxDistance * 0.9), polar: clamp(p.polar, 0.6, 1.05), azim: p.azim });
    },
    home() { fly(homePose()); },
    /** 'real' (gerçekçi) ya da 'riso' (çizim). */
    setLook(l) { const next = l === 'riso' ? 'riso' : 'real'; if (next === look) return; look = next; onTheme(); },
    get look() { return look; },
    zoomBy(dz) { const p = currentPose(); fly({ ...p, dist: clamp(p.dist * (dz > 0 ? 0.62 : 1.6), controls.minDistance, controls.maxDistance) }, 380); },
    rotateBy(dir) { const p = currentPose(); fly({ ...p, azim: p.azim + dir * (Math.PI / 4) }, 520); },
    /** Üstten bakış ile eğik bakış arasında geçiş. */
    toggleTilt() { const p = currentPose(); fly({ ...p, polar: p.polar > 0.35 ? 0.06 : HOME.polar }, 650); },
    north() { const p = currentPose(); fly({ ...p, azim: 0 }, 600); },
    /** Pusula için kameranın yönü (radyan; 0 = kuzeye bakıyor). */
    get heading() { return currentPose().azim; },
    set onCamera(fn) { onCamera = fn; },
    setPadding({ bottom = 0 } = {}) { padB = bottom; applyOffset(); },
    destroy() {
      cancelAnimationFrame(raf);
      ro.disconnect(); themeObs.disconnect(); mq.removeEventListener?.('change', onTheme);
      el.removeEventListener('keydown', onKey, true);
      controls.dispose();
      scene.traverse((o) => { o.geometry?.dispose(); if (o.material) [].concat(o.material).forEach((m) => { m.map?.dispose(); m.emissiveMap?.dispose(); m.dispose(); }); });
      groundTex.dispose(); groundReal?.dispose(); baseReal?.dispose();
      renderer.dispose();
      renderer.forceContextLoss?.();
      wrap.remove();
    },
  };
  return api;

  function readPalette() {
    const cs = getComputedStyle(el);
    const val = (k, d) => cs.getPropertyValue(k).trim() || d;
    const dark = (matchMedia('(prefers-color-scheme: dark)').matches && document.documentElement.dataset.theme !== 'light') || document.documentElement.dataset.theme === 'dark';
    return {
      dark,
      paper: val('--paper', '#eceeea'), paper2: val('--paper-2', '#e2e5e0'), sheet: val('--sheet', '#f6f7f4'),
      ink: val('--ink', '#17191e'), road: val('--map-road', '#fbfbf8'),
      pink: val('--pink', '#ff4fa3'), blue: val('--blue', '#3a5be0'), yellow: val('--yellow', '#ffcf1f'), green: val('--green', '#00a36c'), orange: val('--orange', '#ff6c2f'),
    };
  }
}

/*
 * Çatının çevresine parapet: taban çokgeninin her kenarına çatıdan PARAPET yüksekliğinde dikey bir şerit.
 * Ekstrüzyonla aynı geometriye 2. grup olarak eklenir (ayrı nesne değil). Kalınlığı yok; iki yüzlü çizilir,
 * böylece çatıya yukarıdan bakınca karşı kenarın iç yüzü de görünür.
 */
const PARAPET = 0.9;
function withParapet(geo, pts, H) {
  const pos = [], nor = [];
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    const ax = a.x, az = -a.y, bx = b.x, bz = -b.y, dx = bx - ax, dz = bz - az, L = Math.hypot(dx, dz);
    if (L < 0.05) continue;
    let nx = dz / L, nz = -dx / L;
    if (inPts(pts, (ax + bx) / 2 + nx * 0.2, -((az + bz) / 2 + nz * 0.2))) { nx = -nx; nz = -nz; }   // dışa baksın
    const q = [[ax, H, az], [bx, H, bz], [bx, H + PARAPET, bz], [ax, H + PARAPET, az]];
    // Ön yüz dışa baksın: (q1−q0)×(q2−q0) normalle aynı yönde değilse sıra ters çevrilir.
    const order = -dz * nx + dx * nz > 0 ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2];
    for (const k of order) { pos.push(...q[k]); nor.push(nx, 0, nz); }
  }
  const n0 = geo.attributes.position.count, n1 = pos.length / 3;
  const out = new THREE.BufferGeometry();
  const join = (src, add, size) => { const arr = new Float32Array((n0 + n1) * size); arr.set(src.array); arr.set(add, n0 * size); return new THREE.BufferAttribute(arr, size); };
  out.setAttribute('position', join(geo.attributes.position, pos, 3));
  out.setAttribute('normal', join(geo.attributes.normal, nor, 3));
  out.setAttribute('uv', join(geo.attributes.uv, new Array(n1 * 2).fill(0), 2));
  for (const g of geo.groups) out.addGroup(g.start, g.count, g.materialIndex);
  out.addGroup(n0, n1, 2);
  geo.dispose();
  return out;
}

/*
 * Duvarların dibi koyulaşır (ortam kapanması, zemin katı boyunca) ve 50 cm'lik bir subasman bandı çıkar: gölge haritası kapalıyken
 * (yazılımsal çizici) de bina zemine oturur. Işıklandırmadan önce yüzey rengini çarpar; gece ışıkları etkilenmez.
 */
function groundShade(m) {
  m.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying float vGroundY;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvGroundY = (modelMatrix * vec4(transformed, 1.0)).y;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vGroundY;')
      .replace('#include <map_fragment>', '#include <map_fragment>\ndiffuseColor.rgb *= mix(0.55, 1.0, smoothstep(0.0, 5.0, vGroundY)) * (vGroundY < 0.5 ? 0.8 : 1.0);');
  };
  m.customProgramCacheKey = () => 'groundShade';
  return m;
}

/** Noktanın (çokgen düzleminde) en yakın kenara uzaklığı. */
function edgeDist(pts, x, y) {
  let d = Infinity;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const a = pts[j], b = pts[i], dx = b.x - a.x, dy = b.y - a.y, L2 = dx * dx + dy * dy;
    const t = L2 ? clamp(((x - a.x) * dx + (y - a.y) * dy) / L2, 0, 1) : 0;
    d = Math.min(d, Math.hypot(x - a.x - t * dx, y - a.y - t * dy));
  }
  return d;
}

function areaOf(pts) {
  let a = 0;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) a += pts[j].x * pts[i].y - pts[i].x * pts[j].y;
  return Math.abs(a / 2);
}

/** Nokta çokgenin içinde mi (Vector2 dizisi, aynı düzlem). */
function inPts(pts, x, y) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const a = pts[i], b = pts[j];
    if ((a.y > y) !== (b.y > y) && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

/** WebGL ekran kartı yerine işlemciyle mi çiziliyor? (SwiftShader, Microsoft Basic Render Driver, llvmpipe…) */
let softCache = null;
function softwareGL() {
  if (softCache !== null) return softCache;
  softCache = false;
  try {
    const gl = document.createElement('canvas').getContext('webgl2') || document.createElement('canvas').getContext('webgl');
    const ext = gl?.getExtension('WEBGL_debug_renderer_info');
    const name = ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : '';
    softCache = /swiftshader|basic render|llvmpipe|softpipe|software/i.test(name);
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
  } catch { /* bilinmiyor: donanım say */ }
  return softCache;
}
