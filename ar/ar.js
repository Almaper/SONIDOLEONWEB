// Lumentia AR · Sonido León
// Web del público: se ancla a la imagen de calibración proyectada en la fachada (MindAR) y reproduce
// los modelos glTF en el instante de cada cue, con el reloj de Lumentia (MQTT por internet).
// Si se pierde la imagen, el giroscopio mantiene el modelo en su sitio.
//
// Enlace: https://sonidoleon.com/ar/#s=<show>&k=<clave>   (s: carpeta en shows/, k: sala de Lumentia)
//   sin k: modo prueba (el show arranca al anclar; botón Repetir) · &debug=1: datos técnicos
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { MindARThree } from './lib/mindar/mindar-image-three.prod.js';

const $ = id => document.getElementById(id);
const P = new URLSearchParams(location.hash.slice(1));
const SHOW = (P.get('s') || 'demo-torre').replace(/[^a-z0-9_-]/gi, '');
const KEY = P.get('k') || '';
const DEBUG = P.has('debug');
const BASE = `shows/${SHOW}/`;
const DEFAULT_BROKER = 'wss://broker.emqx.io:8084/mqtt';
const ME = Math.random().toString(36).slice(2, 10);

function pantalla(id) { document.querySelectorAll('.pantalla').forEach(e => e.classList.toggle('ver', e.id === id)); }
function progreso(f, txt) { $('cBarra').style.width = Math.round(f * 100) + '%'; if (txt) $('cTexto').textContent = txt; }
const sleep = ms => new Promise(r => setTimeout(r, ms));
function mmss(s) { s = Math.max(0, Math.ceil(s)); const m = Math.floor(s / 60); return (m < 10 ? '0' : '') + m + ':' + String(s % 60).padStart(2, '0'); }

/* ---------------- reloj y estado del show ---------------- */
const clock = { off: 0, rtt: Infinity, samples: [], ok: false };
function lumNow() { return Date.now() + clock.off; }
// st: 'play' | 'pause' | 'stop'   t0: hora de Lumentia (ms) del segundo 0 del show   pos: segundo (en pausa)
let state = { st: 'stop', t0: 0, pos: 0, seq: -1, cues: null };
let liveCues = [];          // disparos a mano desde Lumentia: {m, at}
function showTime() {
  if (state.st === 'play') return (lumNow() - state.t0) / 1000;
  if (state.st === 'pause') return state.pos;
  return null;
}

/* ---------------- configuración del show ---------------- */
let cfg;
try {
  cfg = await (await fetch(BASE + 'show.json', { cache: 'no-cache' })).json();
} catch (e) {
  $('cTitulo').textContent = 'No encuentro esta experiencia';
  $('cTexto').textContent = 'Revisa el enlace o el código QR.';
  throw e;
}
document.title = (cfg.titulo || 'Lumentia AR') + ' · Sonido León';
$('cTitulo').textContent = cfg.titulo || 'Lumentia AR';
if (cfg.invitacion) $('iTitulo').textContent = cfg.invitacion;
if (cfg.credito) $('iCredito').textContent = cfg.credito;
if (cfg.marcador?.ancho_m && cfg.marcador?.alto_m) $('mira').firstElementChild.style.aspectRatio = cfg.marcador.ancho_m + '/' + cfg.marcador.alto_m;
const MODE = KEY ? 'directo' : (cfg.hora ? 'hora' : 'prueba');
if (MODE === 'hora') state = { st: 'play', t0: Date.parse(cfg.hora), pos: 0, seq: 0, cues: null };

/* ---------------- MQTT (Lumentia) ---------------- */
let net = null;
async function conectar() {
  if (!KEY || !window.mqtt) return;
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode('lumentia-ar|' + KEY)));
  const room = Array.from(h.subarray(0, 12), x => x.toString(16).padStart(2, '0')).join('');
  const T = t => `lumentia-ar/${room}/${t}`;
  const c = mqtt.connect(P.get('b') || cfg.broker || DEFAULT_BROKER, { clientId: 'lar-' + ME, clean: true, reconnectPeriod: 2000, connectTimeout: 8000, keepalive: 30 });
  net = { c, T, connected: false };
  c.on('connect', () => {
    net.connected = true;
    c.subscribe([T('s'), T('c'), T('r/' + ME)]);
    sincronizar(6);
    presencia(true);
  });
  c.on('close', () => { net.connected = false; });
  c.on('message', (topic, buf) => {
    let m; try { m = JSON.parse(buf.toString()); } catch (e) { return; }
    if (topic === T('r/' + ME)) {             // respuesta al ping: a = mi hora al pedir, b = la de Lumentia
      const t3 = Date.now(), rtt = t3 - m.a;
      if (rtt < 0 || rtt > 5000) return;
      clock.samples.push({ rtt, off: m.b - (m.a + t3) / 2 });
      if (clock.samples.length > 12) clock.samples.shift();
      const best = clock.samples.reduce((x, y) => (y.rtt < x.rtt ? y : x));
      clock.off = best.off; clock.rtt = best.rtt; clock.ok = true;
    } else if (topic === T('s')) {
      if (typeof m.seq === 'number' && m.seq < state.seq && m.e === state.e) return;
      state = { st: m.st || 'stop', t0: +m.t0 || 0, pos: +m.pos || 0, seq: m.seq ?? 0, e: m.e, cues: Array.isArray(m.cues) ? m.cues : null };
    } else if (topic === T('c')) {
      if (m && m.m && m.at) { liveCues = liveCues.filter(x => x.m !== m.m); liveCues.push({ m: m.m, at: +m.at }); }
    }
  });
}
async function sincronizar(n) {
  for (let i = 0; i < n && net?.connected; i++) {
    net.c.publish(net.T('q'), JSON.stringify({ i: ME, a: Date.now() }));
    await sleep(220);
  }
}
let anclado = false, anclajes = 0, camara = false;
function presencia() {
  if (!net?.connected) return;
  net.c.publish(net.T('p'), JSON.stringify({ i: ME, a: anclado ? 1 : (anclajes ? 2 : 0), c: camara ? 1 : 0 }));
}
setInterval(presencia, 8000);
setInterval(() => sincronizar(2), 30000);
conectar();

/* ---------------- navegadores de apps (Instagram, TikTok…) ---------------- */
const inApp = /Instagram|FBAN|FBAV|FB_IAB|Line\/|TikTok|musical_ly|Bytedance|Snapchat|Twitter|LinkedInApp/i.test(navigator.userAgent);
$('bCopiar').onclick = async () => { try { await navigator.clipboard.writeText(location.href); $('bCopiar').textContent = 'Copiado ✓'; } catch (e) {} };

/* ---------------- carga de modelos y marcador ---------------- */
const loader = new GLTFLoader();
loader.setMeshoptDecoder(MeshoptDecoder);
const modelos = {};               // id -> { root, mixer, action, dur, def }
let pasos = (cfg.modelos || []).length + 1, hechos = 0;
const paso = txt => progreso(++hechos / pasos, txt);

async function marcadorSrc() {
  const m = cfg.marcador || {};
  if (m.mind) {
    const r = await fetch(BASE + m.mind, { cache: 'no-cache' });
    if (r.ok) return URL.createObjectURL(await r.blob());
  }
  // sin .mind: se prepara aquí mismo (tarda unos segundos)
  progreso(hechos / pasos, 'Preparando el reconocimiento de la fachada…');
  const { Compiler } = await import('./lib/mindar/mindar-image.prod.js');
  const imgs = await Promise.all((m.imagenes || []).map(src => new Promise((ok, ko) => {
    const im = new Image(); im.crossOrigin = 'anonymous'; im.onload = () => ok(im); im.onerror = ko; im.src = BASE + src;
  })));
  const comp = new Compiler();
  await comp.compileImageTargets(imgs, p => progreso((hechos + p / 100) / pasos));
  return URL.createObjectURL(new Blob([await comp.exportData()]));
}

for (const d of cfg.modelos || []) {
  const gltf = await loader.loadAsync(BASE + d.archivo + (cfg.rev ? '?v=' + cfg.rev : ''));
  const root = gltf.scene;
  root.traverse(o => { if (o.isMesh) { o.frustumCulled = false; if (o.material) o.material.depthWrite = !o.material.transparent; } });
  const holder = new THREE.Group();
  holder.add(root);
  const s = d.escala ?? 1;
  holder.scale.setScalar(s);
  if (d.pos) holder.position.fromArray(d.pos);
  if (d.rot) holder.rotation.set(...d.rot.map(x => THREE.MathUtils.degToRad(x)));
  holder.visible = false;
  const mixer = new THREE.AnimationMixer(root);
  const clip = (d.anim && THREE.AnimationClip.findByName(gltf.animations, d.anim)) || gltf.animations[0];
  let action = null;
  if (clip) {
    action = mixer.clipAction(clip);
    action.setLoop(d.bucle ? THREE.LoopRepeat : THREE.LoopOnce);
    action.clampWhenFinished = true;
    action.play();
  }
  const dur = d.dur > 0 ? d.dur : (clip ? clip.duration : 10);
  modelos[d.id] = { holder, mixer, action, dur, def: d, clipDur: clip ? clip.duration : 0 };
  paso('Cargando ' + (d.nombre || d.id) + '…');
}
const targetSrc = await marcadorSrc();
paso('Listo');

/* ---------------- pantalla de invitación ---------------- */
function cuentaTexto() {
  const t = showTime();
  const first = (state.cues || cfg.cues || []).reduce((a, c) => Math.min(a, c.t), Infinity);
  if (MODE === 'prueba') return '';
  if (t === null) return 'Esperando el inicio del show';
  if (t < 0) return 'Empieza en ' + mmss(-t);
  if (isFinite(first) && t < first) return 'En directo · ' + mmss(first - t);
  return 'En directo';
}
setInterval(() => { const s = cuentaTexto(); $('iCuenta').textContent = s; $('sCuenta').textContent = s; }, 250);
if (inApp) { pantalla('pInApp'); $('bSeguir').onclick = () => pantalla('pInvita'); }
else pantalla('pInvita');
if (MODE === 'prueba') $('iTexto').textContent = 'Modo prueba: apunta a la imagen de la fachada (en la pantalla o impresa) y el dragón saldrá a los pocos segundos.';

/* ---------------- giroscopio ---------------- */
const qDev = new THREE.Quaternion(); let hayGiro = false;
const SEG = P.get('seg') || 'mixto';              // mixto: giroscopio + cámara · camara: solo la cámara (para comparar)
const LAT = (parseFloat(P.get('lat')) || 100) / 1000;   // retraso de la cámara respecto al giroscopio (s)
const histQ = [];                                  // [{t, q}] últimos ~0,5 s
function qEn(t) {                                  // giro del móvil en el instante t (el más cercano guardado)
  let best = null;
  for (let i = histQ.length - 1; i >= 0; i--) { if (histQ[i].t <= t) { best = histQ[i]; break; } }
  return (best || histQ[0] || { q: qDev }).q;
}
{
  const zee = new THREE.Vector3(0, 0, 1), eu = new THREE.Euler(), q0 = new THREE.Quaternion(), q1 = new THREE.Quaternion(-Math.sqrt(0.5), 0, 0, Math.sqrt(0.5));
  window.addEventListener('deviceorientation', e => {
    if (e.alpha === null) return;
    const D = THREE.MathUtils.DEG2RAD;
    const orient = ((screen.orientation && screen.orientation.angle) || window.orientation || 0) * D;
    eu.set(e.beta * D, e.alpha * D, -e.gamma * D, 'YXZ');
    qDev.setFromEuler(eu); qDev.multiply(q1); qDev.multiply(q0.setFromAxisAngle(zee, -orient));
    hayGiro = true;
    const now = performance.now() / 1000;
    histQ.push({ t: now, q: qDev.clone() });
    while (histQ.length && histQ[0].t < now - 0.6) histQ.shift();
  });
}
async function pedirGiro() {
  try { if (typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function') await DeviceOrientationEvent.requestPermission(); } catch (e) {}
}

/* ---------------- fuego: planos con textura que miran a la cámara (funciona igual en iPhone y Android) ---------------- */
function fuego(e, W) {
  const N = Math.min(e.particulas || 700, 900);
  const geo = new THREE.InstancedBufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0], 3));
  geo.setIndex([0, 1, 2, 0, 2, 3]);
  const iPos = new Float32Array(N * 3), iCol = new Float32Array(N * 3), iSize = new Float32Array(N), iAlpha = new Float32Array(N);
  geo.setAttribute('iPos', new THREE.InstancedBufferAttribute(iPos, 3).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('iCol', new THREE.InstancedBufferAttribute(iCol, 3).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('iSize', new THREE.InstancedBufferAttribute(iSize, 1).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('iAlpha', new THREE.InstancedBufferAttribute(iAlpha, 1).setUsage(THREE.DynamicDrawUsage));
  geo.instanceCount = N;
  const mat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, depthTest: true,
    // mezcla «premultiplicada» normal: el color nunca pasa de la opacidad (lo que exige Safari)
    blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
    blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
    uniforms: {},
    vertexShader: `attribute vec3 iPos; attribute vec3 iCol; attribute float iSize; attribute float iAlpha;
      varying vec2 vUv; varying vec3 vC; varying float vA;
      void main(){ vUv = position.xy; vC = iCol; vA = iAlpha;
        vec4 mv = modelViewMatrix * vec4(iPos, 1.0);
        float sc = length(modelViewMatrix[0].xyz);   // metros -> unidades de la cámara (MindAR no usa metros)
        mv.xy += position.xy * iSize * sc;            // siempre de cara a la cámara
        gl_Position = projectionMatrix * mv; }`,
    fragmentShader: `varying vec2 vUv; varying vec3 vC; varying float vA;
      void main(){ float d = length(vUv) * 2.0; float a = clamp(1.0 - d, 0.0, 1.0); a = a * a * vA;
        if (a < 0.003) discard; gl_FragColor = vec4(vC * a, a); }`
  });
  const mesh = new THREE.Mesh(geo, mat); mesh.frustumCulled = false; mesh.renderOrder = 5;
  const vel = new Float32Array(N * 3), age = new Float32Array(N).fill(99), life = new Float32Array(N).fill(1);
  let next = 0, acc = 0;
  const speed = e.velocidad || 22, spread = e.apertura || 0.25, rate = e.ritmo || 380;
  const tmp = new THREE.Vector3(), a1 = new THREE.Vector3(), a2 = new THREE.Vector3();
  function update(dt, o, d) {
    if (o) {
      acc += rate * dt;
      a1.set(1, 0, 0).cross(d); if (a1.lengthSq() < 1e-4) a1.set(0, 1, 0).cross(d); a1.normalize(); a2.copy(d).cross(a1);
      while (acc >= 1) {
        acc -= 1; const i = next; next = (next + 1) % N;
        const r = Math.sqrt(Math.random()) * spread, th = Math.random() * Math.PI * 2;
        tmp.copy(d).addScaledVector(a1, Math.cos(th) * r).addScaledVector(a2, Math.sin(th) * r).normalize();
        const v = speed * (0.7 + Math.random() * 0.5);
        vel[i * 3] = tmp.x * v; vel[i * 3 + 1] = tmp.y * v; vel[i * 3 + 2] = tmp.z * v;
        iPos[i * 3] = o.x; iPos[i * 3 + 1] = o.y; iPos[i * 3 + 2] = o.z;
        age[i] = Math.random() * 0.02; life[i] = 0.7 + Math.random() * 0.5;
      }
    }
    for (let i = 0; i < N; i++) {
      if (age[i] > life[i]) { iAlpha[i] = 0; iSize[i] = 0; continue; }
      age[i] += dt; const k = Math.min(1, age[i] / life[i]);
      const f = 1 - 0.7 * dt;
      vel[i * 3] *= f; vel[i * 3 + 1] = vel[i * 3 + 1] * f + 1.5 * dt; vel[i * 3 + 2] *= f;
      iPos[i * 3] += vel[i * 3] * dt; iPos[i * 3 + 1] += vel[i * 3 + 1] * dt; iPos[i * 3 + 2] += vel[i * 3 + 2] * dt;
      // amarillo casi blanco -> naranja -> rojo -> humo oscuro
      let r, g, b;
      if (k < 0.35) { r = 1; g = 0.95 - k * 0.6; b = 0.6 - k * 1.5; }
      else if (k < 0.75) { r = 1; g = 0.74 - (k - 0.35) * 1.1; b = 0.08; }
      else { r = 1 - (k - 0.75) * 1.6; g = 0.3 - (k - 0.75) * 0.8; b = 0.06; }
      iCol[i * 3] = Math.max(0, r); iCol[i * 3 + 1] = Math.max(0, g); iCol[i * 3 + 2] = Math.max(0, b);
      iAlpha[i] = (k < 0.06 ? k / 0.06 : 1 - Math.pow(k, 2)) * 0.5;
      iSize[i] = 0.5 + k * 3.2;
    }
    for (const n of ['iPos', 'iCol', 'iSize', 'iAlpha']) geo.attributes[n].needsUpdate = true;
  }
  function stats() { let n = 0, m = 0; for (let i = 0; i < N; i++) if (age[i] <= life[i]) { n++; m = Math.max(m, Math.hypot(vel[i*3], vel[i*3+1], vel[i*3+2])); } return { vivas: n, velMax: m, acc }; }
  return { points: mesh, update };
}

/* ---------------- AR ---------------- */
let mind = null;
$('bActivar').onclick = () => {
  // pantalla completa: tiene que pedirse en el mismo toque (en iPhone Safari no existe: se ignora)
  try { const el = document.documentElement; (el.requestFullscreen || el.webkitRequestFullscreen)?.call(el, { navigationUI: 'hide' })?.catch?.(() => {}); } catch (e) {}
  try { screen.orientation?.lock?.('portrait').catch(() => {}); } catch (e) {}
  const g = pedirGiro(); arrancar(g);
};
$('bReintentar').onclick = () => location.reload();

async function arrancar(giro) {
  $('bActivar').disabled = true;
  await giro;
  mind = new MindARThree({ container: $('ar'), imageTargetSrc: targetSrc, maxTrack: 1, uiLoading: 'no', uiScanning: 'no', uiError: 'no',
                           filterMinCF: 0.0001, filterBeta: 0.01, missTolerance: 8, warmupTolerance: 3 });
  const { renderer, scene, camera } = mind;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;

  // el «mundo» sigue a la imagen; con ella perdida, al giroscopio
  const world = new THREE.Group(); world.matrixAutoUpdate = false; scene.add(world);
  const m = cfg.marcador || {}; const W = m.ancho_m || 1;
  const content = new THREE.Group();
  content.scale.setScalar(1 / W);
  if (m.centro) content.position.set(-m.centro[0] / W, -m.centro[1] / W, -(m.centro[2] || 0) / W);
  world.add(content);
  for (const k in modelos) content.add(modelos[k].holder);
  // luz: de noche, solo desde abajo (los focos de la plaza), cálida; un poco de cielo para que no sea negro del todo
  // (va dentro de la fachada: «abajo» es abajo en la plaza, gire como gire el móvil)
  const LZ = cfg.luz ?? 1;
  content.add(new THREE.HemisphereLight(0x22304a, 0x000000, 0.35 * LZ));
  for (const [pos, col, int] of (cfg.luces || [[[-8, -16, 14], 0xffc890, 3.4], [[9, -16, 8], 0xffa860, 2.4], [[0, -12, -6], 0xff8a40, 1.2]])) {
    const l = new THREE.DirectionalLight(col, int * LZ);
    l.position.set(...pos); l.target.position.set(0, 2, 0);
    content.add(l); content.add(l.target);
  }
  // efectos de cada modelo: fuego (partículas desde un hueso de la boca) y luces que se encienden un rato
  for (const id in modelos) {
    const M = modelos[id];
    M.fx = (M.def.efectos || []).map(e => {
      if (e.tipo === 'fuego') {
        const bone = M.holder.getObjectByName(THREE.PropertyBinding.sanitizeNodeName(e.hueso || '')) || null;
        const head = M.holder.getObjectByName(THREE.PropertyBinding.sanitizeNodeName(e.cabeza || '')) || (bone && bone.parent && bone.parent.parent) || null;
        const f = fuego(e, W); content.add(f.points);
        const luz = new THREE.PointLight(0xff8a30, 0, (e.alcance || 18) / W, 0); content.add(luz);
        return { e, kind: 'fuego', bone, head, f, luz };
      }
      if (e.tipo === 'luz') {
        const luz = new THREE.PointLight(new THREE.Color(e.color || '#ff7a2a'), 0, (e.alcance || 14) / W, 0);
        luz.position.fromArray(e.pos || [0, 0, 0]); content.add(luz);
        return { e, kind: 'luz', luz };
      }
      return null;
    }).filter(Boolean);
  }
  // oclusor: la fachada tapa lo que está detrás (salvo los huecos: puerta, ventanas…)
  if (cfg.oclusor !== false && m.alto_m) {
    const hw = W / 2, hh = m.alto_m / 2, c = m.centro || [0, 0, 0];
    const sh = new THREE.Shape([new THREE.Vector2(c[0] - hw, c[1] - hh), new THREE.Vector2(c[0] + hw, c[1] - hh), new THREE.Vector2(c[0] + hw, c[1] + hh), new THREE.Vector2(c[0] - hw, c[1] + hh)]);
    for (const h of cfg.oclusor?.huecos || []) {
      const p = new THREE.Path(); const x0 = h.x - h.w / 2, x1 = h.x + h.w / 2, y0 = h.y - h.h / 2, y1 = h.y + h.h / 2;
      p.moveTo(x0, y0); p.lineTo(x1, y0);
      if (h.arco) { const r = h.w / 2; p.lineTo(x1, y1 - r); p.absarc(h.x, y1 - r, r, 0, Math.PI, false); }
      else { p.lineTo(x1, y1); p.lineTo(x0, y1); }
      p.lineTo(x0, y0); sh.holes.push(p);
    }
    const occ = new THREE.Mesh(new THREE.ShapeGeometry(sh, 24), new THREE.MeshBasicMaterial({ colorWrite: false, side: THREE.DoubleSide }));
    occ.position.z = c[2] || 0; occ.renderOrder = -1;
    content.add(occ);
  }

  const anchors = [];
  const nT = Math.max(1, (m.imagenes || []).length || m.objetivos || 1);
  // cada vez que la cámara reconoce la torre (en cualquiera de sus imágenes: calibración, limpia, noche, fuego, dorada)
  // se guarda la medida y cómo estaba girado el móvil en ese momento
  const medida = { M: new THREE.Matrix4(), q: new THREE.Quaternion(), nueva: false };
  let activo = null;
  for (let i = 0; i < nT; i++) {
    const an = mind.addAnchor(i);
    an.onTargetFound = () => { if (activo === null) activo = i; };
    an.onTargetLost = () => { if (activo === i) activo = null; };
    an.onTargetUpdate = () => { if (an.visible && (activo === null || activo === i)) { activo = i; medida.M.copy(an.group.matrix); medida.q.copy(qEn(performance.now() / 1000 - LAT)); medida.nueva = true; } };
    anchors.push(an);
  }
  const mA = new THREE.Matrix4(), qA = new THREE.Quaternion(), tmp = new THREE.Matrix4(), qd = new THREE.Quaternion();
  let visto = false, perdidoDesde = 0;

  try { await mind.start(); }
  catch (e) { console.error(e); pantalla('pSinCamara'); return; }
  if (!mind.video || !mind.video.srcObject) { pantalla('pSinCamara'); return; }
  camara = true; presencia();
  pantalla(''); $('hud').classList.add('ver'); $('hudAbajo').classList.add('ver'); $('mira').classList.add('ver');
  if (MODE === 'prueba') { $('bRepetir').style.display = ''; $('bRepetir').onclick = () => empezarPrueba(); }

  function empezarPrueba() {
    const first = (cfg.cues || []).reduce((a, c) => Math.min(a, c.t), Infinity);
    const t = isFinite(first) ? first - 2.5 : 0;
    state = { st: 'play', t0: Date.now() - t * 1000, pos: 0, seq: 0, cues: null };
  }

  let ultimoFlash = -1;
  // suavizado: la posición del mundo (el reconocimiento tiembla un poco) y el tiempo de la animación (sin saltos)
  const mT = new THREE.Matrix4(), pS = new THREE.Vector3(), qS = new THREE.Quaternion(), sS = new THREE.Vector3();
  const pT = new THREE.Vector3(), qT = new THREE.Quaternion(), sT = new THREE.Vector3();
  let suave = false, tAnim = null, tPrev = performance.now();
  function suavizar(M) {
    M.decompose(pT, qT, sT);
    if (!suave || pT.distanceTo(pS) > 0.6) { pS.copy(pT); qS.copy(qT); sS.copy(sT); suave = true; }
    else { pS.lerp(pT, 0.3); qS.slerp(qT, 0.3); sS.lerp(sT, 0.3); }
    world.matrix.compose(pS, qS, sS);
  }
  function tiempoSuave(T) {
    const now = performance.now(), dt = Math.min(0.2, (now - tPrev) / 1000); tPrev = now;
    if (T === null) { tAnim = null; return null; }
    if (state.st !== 'play' || tAnim === null || Math.abs(T - tAnim) > 0.4) tAnim = T;
    else { tAnim += dt; tAnim += (T - tAnim) * 0.04; }      // avanza con el reloj del móvil y se corrige poco a poco
    return tAnim;
  }
  // Seguimiento como las apps de AR: el giroscopio mueve la escena al instante (sin temblor ni retraso) y cada
  // reconocimiento de la cámara corrige la posición poco a poco. Sin imagen, sigue con el giroscopio.
  const E = new THREE.Matrix4(), qPrev = new THREE.Quaternion(), Rg = new THREE.Matrix4(), Mm = new THREE.Matrix4();
  const pE = new THREE.Vector3(), qE = new THREE.Quaternion(), sE = new THREE.Vector3();
  let hayE = false, velGiro = 0; const qPrevCam = new THREE.Quaternion();
  renderer.setAnimationLoop(() => {
    const a = anchors.find(x => x.visible);
    // 1) predicción con el giroscopio: lo que ha girado el móvil desde el fotograma anterior
    const giro = hayGiro && SEG !== 'camara';
    const nowF = performance.now(), dtF = Math.max(0.001, (nowF - (window.__tF || nowF)) / 1000); window.__tF = nowF;
    const wGiro = hayGiro ? THREE.MathUtils.radToDeg(qDev.angleTo(qPrev)) / dtF : 90;   // grados/s
    velGiro = velGiro * 0.8 + wGiro * 0.2;
    if (hayE && giro) {
      qd.copy(qDev).invert().multiply(qPrev);
      E.premultiply(Rg.makeRotationFromQuaternion(qd));
    }
    qPrev.copy(qDev);
    // 2) corrección con la cámara (la medida, llevada al giro de ahora)
    if (medida.nueva) {
      medida.nueva = false;
      Mm.copy(medida.M);
      if (giro) Mm.premultiply(Rg.makeRotationFromQuaternion(qd.copy(qDev).invert().multiply(medida.q)));
      Mm.decompose(pT, qT, sT);
      if (!hayE) { E.copy(Mm); hayE = true; }
      else {
        E.decompose(pE, qE, sE);
        const lejos = pE.distanceTo(pT) > 0.5 || qE.angleTo(qT) > 0.6;
        // móvil quieto: corrección muy suave (quita el temblor); moviéndose: más rápida (el giroscopio ya va bien)
        // zona muerta: si la diferencia es pequeña (temblor del reconocimiento) no se corrige; si es mayor, despacio
        const dp = pE.distanceTo(pT), da = qE.angleTo(qT);
        const err = Math.max(dp / 0.015, da / THREE.MathUtils.degToRad(0.9));   // 1 = en el límite
        const mov = THREE.MathUtils.clamp(velGiro / 45, 0, 1);
        let k = err < 1 ? 0 : Math.min(1, (err - 1) * 0.04) * (giro ? 1 : 2);
        if (!giro) k = Math.max(k, 0.03);
        k = Math.min(0.35, k + mov * 0.05);
        if (lejos) k = 1;
        pE.lerp(pT, k); qE.slerp(qT, k); sE.lerp(sT, k);
        E.compose(pE, qE, sE);
      }
    }
    if (a) {
      if (!anclado) { anclado = true; anclajes++; presencia(); if (MODE === 'prueba' && !visto) empezarPrueba(); }
      visto = true; perdidoDesde = 0;
    } else if (visto && anclado) { anclado = false; perdidoDesde = performance.now(); presencia(); }
    if (hayE && !a && SEG === 'camara' && hayGiro) {        // modo cámara: sin imagen, el giroscopio lo mantiene
      qd.copy(qDev).invert().multiply(qPrevCam); E.premultiply(Rg.makeRotationFromQuaternion(qd));
    }
    qPrevCam.copy(qDev);
    if (hayE) { world.matrix.copy(E); world.visible = true; } else world.visible = false;
    world.matrixWorldNeedsUpdate = true;

    // cues
    const T = tiempoSuave(showTime());
    const cues = state.cues || cfg.cues || [];
    for (const id in modelos) {
      const M = modelos[id];
      let el = null;
      if (T !== null) for (const c of cues) if (c.m === id && T >= c.t && T - c.t < M.dur) el = T - c.t;
      for (const c of liveCues) if (c.m === id) { const e = (lumNow() - c.at) / 1000; if (e >= 0 && e < M.dur) el = e; }
      M.holder.visible = el !== null;
      M.el = el;
      if (el !== null) {
        M.mixer.setTime(M.def.bucle ? el : Math.min(el, Math.max(0, M.clipDur - 1e-3)));
        M.holder.updateMatrixWorld(true);
        if (el < 0.35 && ultimoFlash !== id + Math.floor((T ?? 0) * 10) && cfg.destello !== false) {
          ultimoFlash = id + Math.floor((T ?? 0) * 10); const f = $('flash'); f.style.transition = 'none'; f.style.opacity = '0.55';
          requestAnimationFrame(() => { f.style.transition = 'opacity .6s'; f.style.opacity = '0'; });
        }
      }
    }

    // efectos (fuego, luces)
    let fuegoActivo = false;
    const now = performance.now() / 1000, dt = Math.min(0.1, now - (window.__ultT || now)); window.__ultT = now;
    for (const id in modelos) {
      const M = modelos[id];
      const el = M.holder.visible ? M.el : null;
      for (const x of M.fx || []) {
        const on = el !== null && el >= x.e.desde && el <= x.e.hasta;
        if (x.kind === 'luz') {
          const k = on ? Math.max(0, 1 - (el - x.e.desde) / Math.max(0.1, x.e.hasta - x.e.desde)) : 0;
          x.luz.intensity = (x.e.intensidad || 6) * k * (0.85 + 0.15 * Math.sin(now * 40));
        } else if (x.kind === 'fuego') {
          let o = null, d = null;
          if (on && x.bone) {
            o = content.worldToLocal(x.bone.getWorldPosition(new THREE.Vector3()));
            const h = x.head ? content.worldToLocal(x.head.getWorldPosition(new THREE.Vector3())) : o.clone().add(new THREE.Vector3(0, 0, -1));
            // hacia donde mira el dragón (y un poco hacia donde apunta la cabeza)
            const fw = new THREE.Vector3(0, 0, 1).transformDirection(M.holder.children[0].getObjectByName('dragon')?.matrixWorld || M.holder.matrixWorld);
            const fwL = content.worldToLocal(fw.clone().add(content.getWorldPosition(new THREE.Vector3()))).normalize();
            d = o.clone().sub(h).normalize().multiplyScalar(0.3).add(fwL.multiplyScalar(0.7)).normalize();
            if (x.e.objetivo) d.multiplyScalar(0.15).add(new THREE.Vector3(...x.e.objetivo).sub(o).normalize().multiplyScalar(0.85)).normalize();   // hacia el público
            if (x.e.bajar) d.y -= x.e.bajar; d.normalize();
          }
          const px = renderer.getDrawingBufferSize(new THREE.Vector2()).y;
          x.f.update(dt, on ? o : null, d, px * 0.5 / Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2) / W);
          x.luz.intensity = on ? (x.e.luz ?? 5) * (0.75 + 0.25 * Math.sin(now * 31) * Math.sin(now * 17)) : 0;
          fuegoActivo = fuegoActivo || on;
          if (o) x.luz.position.copy(o).addScaledVector(d, 2.5);
        }
      }
    }

    const fl = $('flash');
    if (fuegoActivo) { fl.style.transition = 'none'; fl.style.background = '#ff7a1a'; fl.style.opacity = String(0.10 + 0.08 * Math.sin(now * 23) * Math.sin(now * 9)); fl.dataset.fuego = '1'; }
    else if (fl.dataset.fuego) { fl.dataset.fuego = ''; fl.style.transition = 'opacity .5s'; fl.style.opacity = '0'; setTimeout(() => { fl.style.background = ''; }, 600); }

    // textos
    const est = $('hEstado');
    if (anclado) { est.textContent = '✦ Anclado'; est.className = 'chip ok'; $('mira').classList.remove('ver'); }
    else if (visto) { est.textContent = hayGiro ? 'Sigue mirando hacia la torre' : 'Vuelve a apuntar a la torre'; est.className = 'chip gir'; $('mira').classList.toggle('ver', !hayGiro); }
    else { est.textContent = 'Apunta a la imagen de la torre'; est.className = 'chip'; }
    const ct = cuentaTexto(); const ht = $('hTiempo'); ht.style.display = ct ? '' : 'none'; ht.textContent = ct;
    if (DEBUG) {
      const d = $('dbg'); d.style.display = 'block';
      d.textContent = `modo ${MODE}  mqtt ${net?.connected ? 'sí' : 'no'}\nreloj ${clock.ok ? Math.round(clock.off) + ' ms (rtt ' + clock.rtt + ')' : '—'}\n` +
        `show ${state.st} t=${T === null ? '—' : T.toFixed(2)}  seq ${state.seq}\nanclado ${anclado} giro ${hayGiro} seg ${SEG} lat ${LAT * 1000}`;
    }
    renderer.render(scene, camera);
    // (justo después de dibujar: el lienzo aún tiene la imagen)
    const fo = cfg.foto || {};
    if (T !== null && fo.t !== undefined && !foto.hecha && T >= fo.t && T < fo.t + 2) hacerFoto(renderer, mind);
    const fin = fo.mostrar ?? finDelShow();
    if (foto.hecha && !foto.vista && T !== null && T >= fin) enseñarFoto();
  });
}

/* ---------------- foto para redes ---------------- */
const foto = { hecha: false, vista: false, blob: null, url: '' };
function finDelShow() {
  let f = 0;
  for (const c of state.cues || cfg.cues || []) { const M = modelos[c.m]; f = Math.max(f, c.t + (M ? M.dur : 0)); }
  return f + 1;
}
function hacerFoto(renderer, mind) {
  foto.hecha = true;
  try {
    const cv = renderer.domElement, w = cv.width, h = cv.height, k = w / cv.clientWidth;
    const out = document.createElement('canvas'); out.width = w; out.height = h;
    const g = out.getContext('2d');
    const v = mind.video;
    if (v) g.drawImage(v, (parseFloat(v.style.left) || 0) * k, (parseFloat(v.style.top) || 0) * k, parseFloat(v.style.width) * k, parseFloat(v.style.height) * k);
    g.drawImage(cv, 0, 0);
    marco(g, w, h);
    out.toBlob(b => { foto.blob = b; foto.url = URL.createObjectURL(b); }, 'image/jpeg', 0.9);
  } catch (e) { console.warn('foto', e); foto.hecha = false; }
}
function marco(g, w, h) {
  const u = w / 1080;
  const grd = g.createLinearGradient(0, h * 0.68, 0, h);
  grd.addColorStop(0, 'rgba(0,0,0,0)'); grd.addColorStop(1, 'rgba(0,0,0,0.85)');
  g.fillStyle = grd; g.fillRect(0, h * 0.68, w, h * 0.32);
  g.strokeStyle = 'rgba(255,198,90,0.85)'; g.lineWidth = 6 * u; g.strokeRect(24 * u, 24 * u, w - 48 * u, h - 48 * u);
  g.fillStyle = '#fff'; g.textAlign = 'left'; g.textBaseline = 'alphabetic';
  g.font = `700 ${78 * u}px system-ui, -apple-system, Segoe UI, Roboto, sans-serif`;
  g.fillText(cfg.titulo || 'Lumentia AR', 64 * u, h - 230 * u, w - 128 * u);
  g.fillStyle = '#ffc65a'; g.font = `600 ${46 * u}px system-ui, -apple-system, Segoe UI, Roboto, sans-serif`;
  g.fillText(cfg.hashtag || '', 64 * u, h - 160 * u, w - 128 * u);
  g.fillStyle = 'rgba(255,255,255,0.8)'; g.font = `400 ${34 * u}px system-ui, -apple-system, Segoe UI, Roboto, sans-serif`;
  const fecha = new Date().toLocaleDateString('es-ES', { day: 'numeric', month: 'long', year: 'numeric' });
  g.fillText((cfg.lugar ? cfg.lugar + ' · ' : '') + fecha, 64 * u, h - 104 * u, w - 128 * u);
  g.textAlign = 'right'; g.fillStyle = 'rgba(80,205,240,0.9)'; g.font = `600 ${28 * u}px system-ui, -apple-system, Segoe UI, Roboto, sans-serif`;
  g.fillText('Sonido León · Lumentia AR', w - 64 * u, h - 60 * u);
}
function enseñarFoto() {
  if (!foto.url) return;
  foto.vista = true;
  $('fImg').src = foto.url;
  pantalla('pFoto');
}
$('bCompartir').onclick = async () => {
  if (!foto.blob) return;
  const file = new File([foto.blob], 'lumentia-ar.jpg', { type: 'image/jpeg' });
  try {
    if (navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file], title: cfg.titulo || 'Lumentia AR', text: cfg.hashtag || '' }); return; }
  } catch (e) { if (e && e.name === 'AbortError') return; }
  $('bGuardar').click();
};
$('bGuardar').onclick = () => { const a = document.createElement('a'); a.href = foto.url; a.download = 'lumentia-ar.jpg'; document.body.appendChild(a); a.click(); a.remove(); };
$('bCerrarFoto').onclick = () => pantalla('');

// para pruebas automáticas
window.__lar = { foto, enseñarFoto, saltar(t, pausa) { if (DEBUG) state = pausa ? { st: 'pause', t0: 0, pos: t, seq: state.seq + 1, cues: state.cues } : { st: 'play', t0: lumNow() - t * 1000, pos: 0, seq: state.seq + 1, cues: state.cues }; }, get state() { return state; }, get clock() { return clock; }, get anclado() { return anclado; }, showTime, modelos };
