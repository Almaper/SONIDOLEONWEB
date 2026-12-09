// Lumentia AR · Sonido León
// Web del público: se ancla a la imagen de calibración proyectada en la fachada (MindAR) y reproduce
// los modelos glTF en el instante de cada cue, con el reloj de Lumentia (MQTT por internet).
// Si se pierde la imagen, el giroscopio mantiene el modelo en su sitio.
//
// Enlace: https://sonidoleon.com/ar/#s=<show>&k=<clave>   (s: carpeta en shows/, k: sala de Lumentia)
//   sin k: modo prueba (el show arranca al anclar; botón Repetir) · &debug=1: datos técnicos
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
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
  const gltf = await loader.loadAsync(BASE + d.archivo);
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
{
  const zee = new THREE.Vector3(0, 0, 1), eu = new THREE.Euler(), q0 = new THREE.Quaternion(), q1 = new THREE.Quaternion(-Math.sqrt(0.5), 0, 0, Math.sqrt(0.5));
  window.addEventListener('deviceorientation', e => {
    if (e.alpha === null) return;
    const D = THREE.MathUtils.DEG2RAD;
    const orient = ((screen.orientation && screen.orientation.angle) || window.orientation || 0) * D;
    eu.set(e.beta * D, e.alpha * D, -e.gamma * D, 'YXZ');
    qDev.setFromEuler(eu); qDev.multiply(q1); qDev.multiply(q0.setFromAxisAngle(zee, -orient));
    hayGiro = true;
  });
}
async function pedirGiro() {
  try { if (typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function') await DeviceOrientationEvent.requestPermission(); } catch (e) {}
}

/* ---------------- AR ---------------- */
let mind = null;
$('bActivar').onclick = () => { const g = pedirGiro(); arrancar(g); };
$('bReintentar').onclick = () => location.reload();

async function arrancar(giro) {
  $('bActivar').disabled = true;
  await giro;
  mind = new MindARThree({ container: $('ar'), imageTargetSrc: targetSrc, maxTrack: 1, uiLoading: 'no', uiScanning: 'no', uiError: 'no',
                           filterMinCF: 0.0001, filterBeta: 0.004, missTolerance: 6, warmupTolerance: 3 });
  const { renderer, scene, camera } = mind;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  scene.add(new THREE.HemisphereLight(0xfff0e0, 0x302020, 1.7 * (cfg.luz ?? 1)));
  const sol = new THREE.DirectionalLight(0xffffff, 1.6 * (cfg.luz ?? 1)); sol.position.set(0.5, 1, 2); scene.add(sol);

  // el «mundo» sigue a la imagen; con ella perdida, al giroscopio
  const world = new THREE.Group(); world.matrixAutoUpdate = false; scene.add(world);
  const m = cfg.marcador || {}; const W = m.ancho_m || 1;
  const content = new THREE.Group();
  content.scale.setScalar(1 / W);
  if (m.centro) content.position.set(-m.centro[0] / W, -m.centro[1] / W, -(m.centro[2] || 0) / W);
  world.add(content);
  for (const k in modelos) content.add(modelos[k].holder);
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
  for (let i = 0; i < nT; i++) anchors.push(mind.addAnchor(i));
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
  renderer.setAnimationLoop(() => {
    const a = anchors.find(x => x.visible);
    if (a) {
      mA.copy(a.group.matrix); qA.copy(qDev);
      world.matrix.copy(mA); world.visible = true;
      if (!anclado) { anclado = true; anclajes++; presencia(); if (MODE === 'prueba' && !visto) empezarPrueba(); }
      visto = true; perdidoDesde = 0;
    } else if (visto) {
      if (anclado) { anclado = false; perdidoDesde = performance.now(); presencia(); }
      if (hayGiro) {                    // la cámara giró desde que se vio la imagen: se gira el mundo al revés
        qd.copy(qDev).invert().multiply(qA);
        world.matrix.makeRotationFromQuaternion(qd).multiply(mA);
      } else world.matrix.copy(mA);
      world.visible = true;
    } else world.visible = false;
    world.matrixWorldNeedsUpdate = true;

    // cues
    const T = showTime();
    const cues = state.cues || cfg.cues || [];
    for (const id in modelos) {
      const M = modelos[id];
      let el = null;
      if (T !== null) for (const c of cues) if (c.m === id && T >= c.t && T - c.t < M.dur) el = T - c.t;
      for (const c of liveCues) if (c.m === id) { const e = (lumNow() - c.at) / 1000; if (e >= 0 && e < M.dur) el = e; }
      M.holder.visible = el !== null;
      if (el !== null) {
        M.mixer.setTime(M.def.bucle ? el : Math.min(el, Math.max(0, M.clipDur - 1e-3)));
        if (el < 0.35 && ultimoFlash !== id + Math.floor((T ?? 0) * 10) && cfg.destello !== false) {
          ultimoFlash = id + Math.floor((T ?? 0) * 10); const f = $('flash'); f.style.transition = 'none'; f.style.opacity = '0.55';
          requestAnimationFrame(() => { f.style.transition = 'opacity .6s'; f.style.opacity = '0'; });
        }
      }
    }

    // textos
    const est = $('hEstado');
    if (anclado) { est.textContent = '✦ Anclado'; est.className = 'chip ok'; $('mira').classList.remove('ver'); }
    else if (visto) { est.textContent = hayGiro ? 'Sigue mirando hacia la torre' : 'Vuelve a apuntar a la torre'; est.className = 'chip gir'; $('mira').classList.toggle('ver', !hayGiro); }
    else { est.textContent = 'Apunta a la imagen de la torre'; est.className = 'chip'; }
    const ct = cuentaTexto(); const ht = $('hTiempo'); ht.style.display = ct ? '' : 'none'; ht.textContent = ct;
    if (DEBUG) {
      const d = $('dbg'); d.style.display = 'block';
      d.textContent = `modo ${MODE}  mqtt ${net?.connected ? 'sí' : 'no'}\nreloj ${clock.ok ? Math.round(clock.off) + ' ms (rtt ' + clock.rtt + ')' : '—'}\n` +
        `show ${state.st} t=${T === null ? '—' : T.toFixed(2)}  seq ${state.seq}\nanclado ${anclado} giro ${hayGiro}`;
    }
    renderer.render(scene, camera);
  });
}

// para pruebas automáticas
window.__lar = { get state() { return state; }, get clock() { return clock; }, get anclado() { return anclado; }, showTime, modelos };
