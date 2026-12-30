/**
 * Vigilancia Local - logica de la PWA
 * ------------------------------------------------------------------
 * Dos roles:
 *   - CAMARA: captura su camara y responde ofertas de los visores.
 *             Ademas detecta movimiento y graba clips localmente.
 *   - VISOR: pide la lista de camaras y abre una conexion WebRTC
 *            con cada una para mostrarlas en una grilla.
 *
 * La senalizacion (quien es quien, offer/answer/ICE) pasa por el
 * WebSocket del servidor. El video va directo entre dispositivos.
 */

import { MotionRecorder } from './motion.js';
import {
  listRecordings, getRecordingBlob, deleteRecording,
  clearRecordings, storageEstimate, formatBytes, formatDuration,
} from './storage.js';
import {
  enableSound, disableSound, isSoundEnabled, playAlert,
  enableNotifications, disableNotifications, isNotifyEnabled, notifyMotion,
} from './alerts.js';

// ---------------------------------------------------------------
// Configuracion WebRTC. En red local no hace falta STUN/TURN;
// los dispositivos se descubren por candidatos de host (LAN).
// ---------------------------------------------------------------
const RTC_CONFIG = { iceServers: [] };

// ---------------------------------------------------------------
// Estado global
// ---------------------------------------------------------------
let ws = null;
let myId = null;
let role = null; // 'camera' | 'viewer'
let reconnectTimer = null;

// --- estado de camara ---
let localStream = null;
let currentFacing = 'environment'; // 'user' | 'environment'
/** @type {Map<string, RTCPeerConnection>} conexiones hacia cada visor */
const cameraPeers = new Map();

// --- estado de visor ---
/** @type {Map<string, {pc: RTCPeerConnection, name: string}>} por cada camara */
const viewerPeers = new Map();

// ---------------------------------------------------------------
// Elementos del DOM
// ---------------------------------------------------------------
const screens = {
  home: document.getElementById('home'),
  camera: document.getElementById('camera'),
  viewer: document.getElementById('viewer'),
  gallery: document.getElementById('gallery'),
};
const connStatus = document.getElementById('conn-status');

// --- estado de deteccion/grabacion (lado camara) ---
let motion = null;        // instancia de MotionRecorder
let wakeLock = null;      // mantiene la pantalla encendida mientras graba
let manualRecording = false;

function showScreen(name) {
  for (const key in screens) screens[key].classList.toggle('active', key === name);
}

// ===============================================================
// Conexion al servidor de senalizacion (WebSocket)
// ===============================================================
function connectWS() {
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  ws = new WebSocket(`${proto}://${location.host}`);

  ws.onopen = () => {
    setStatus('Conectado al servidor', 'ok');
    // Si ya habiamos elegido un rol, nos re-registramos tras reconectar.
    if (role === 'camera') registerCamera();
    if (role === 'viewer') registerViewer();
  };

  ws.onclose = () => {
    setStatus('Sin conexión. Reintentando…', 'err');
    scheduleReconnect();
  };

  ws.onerror = () => setStatus('Error de conexión', 'err');

  ws.onmessage = (ev) => {
    let msg;
    try { msg = JSON.parse(ev.data); } catch { return; }
    handleSignal(msg);
  };
}

function scheduleReconnect() {
  clearTimeout(reconnectTimer);
  reconnectTimer = setTimeout(connectWS, 1500);
}

function setStatus(text, cls = '') {
  if (!connStatus) return;
  connStatus.textContent = text;
  connStatus.className = 'conn-status ' + cls;
}

function sendSignal(msg) {
  if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
}

// ===============================================================
// Enrutado de mensajes de senalizacion
// ===============================================================
function handleSignal(msg) {
  switch (msg.type) {
    case 'welcome':
      myId = msg.id;
      break;

    // ---- visor recibe/actualiza la lista de camaras ----
    case 'camera-list':
      if (role === 'viewer') updateCameraGrid(msg.cameras);
      break;

    // ---- visor recibe aviso de movimiento de una camara ----
    case 'motion-event':
      if (role === 'viewer') onViewerMotionEvent(msg);
      break;

    // ---- camara recibe una oferta de un visor ----
    case 'offer':
      if (role === 'camera') onCameraReceivesOffer(msg);
      break;

    // ---- visor recibe la respuesta de una camara ----
    case 'answer':
      if (role === 'viewer') onViewerReceivesAnswer(msg);
      break;

    // ---- ICE candidates en ambos sentidos ----
    case 'ice-candidate':
      onIceCandidate(msg);
      break;
  }
}

// ===============================================================
// ROL CAMARA
// ===============================================================
async function startCamera() {
  role = 'camera';
  showScreen('camera');
  await openLocalStream();
  if (!localStream) return; // fallo de permisos -> ya volvio a home
  setupMotionRecorder();
  registerCamera();
  refreshGalleryCount();
}

// ---------------------------------------------------------------
// Deteccion de movimiento + grabacion (instancia por sesion de camara)
// ---------------------------------------------------------------
function setupMotionRecorder() {
  const stage = document.getElementById('camera-stage');
  const stateEl = document.getElementById('motion-state');
  const meter = document.getElementById('motion-meter');
  const meterFill = document.getElementById('motion-meter-fill');
  const recBadge = document.getElementById('rec-badge');

  motion = new MotionRecorder({
    stream: localStream,
    getCameraName,
    callbacks: {
      onLevel: (lvl) => { meterFill.style.width = Math.round(lvl * 100) + '%'; },
      onMotionStart: () => {
        stage.classList.add('motion-alert');
        stateEl.textContent = '¡Movimiento detectado!';
        stateEl.className = 'motion-sub detecting';
        // Avisar a los visores conectados
        sendSignal({ type: 'motion-event', state: 'start' });
      },
      onMotionEnd: () => {
        stage.classList.remove('motion-alert');
        stateEl.textContent = 'Activa · vigilando';
        sendSignal({ type: 'motion-event', state: 'end' });
        stateEl.className = 'motion-sub active';
      },
      onRecordingStart: () => {
        recBadge.hidden = false;
        acquireWakeLock();
      },
      onRecordingStop: (meta) => {
        if (!manualRecording) recBadge.hidden = true;
        if (meta) refreshGalleryCount();
        if (!motion || (!motion.motionActive && !manualRecording)) releaseWakeLock();
      },
    },
  });
  // Estado inicial de la UI del panel
  meter.hidden = true;
  recBadge.hidden = true;
  document.getElementById('motion-toggle').checked = false;
  document.getElementById('sensitivity-row').hidden = true;
  stateEl.textContent = 'Desactivada';
  stateEl.className = 'motion-sub';
  const btnRec = document.getElementById('btn-record');
  btnRec.textContent = '⏺ Grabar';
  btnRec.classList.remove('recording');
  // Aplicar sensibilidad inicial de la UI
  motion.setSensitivity(document.getElementById('sensitivity').value);
}

async function openLocalStream() {
  stopLocalStream();
  try {
    localStream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: currentFacing, width: { ideal: 1280 }, height: { ideal: 720 } },
      audio: true,
    });
  } catch (err) {
    // Reintento sin audio por si el dispositivo no tiene microfono disponible
    try {
      localStream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: currentFacing },
        audio: false,
      });
    } catch (e2) {
      alert('No se pudo acceder a la cámara: ' + e2.message +
        '\n\nRevisa los permisos del navegador.');
      goHome();
      return;
    }
  }
  document.getElementById('local-video').srcObject = localStream;
  document.getElementById('cam-indicator').classList.add('live');

  // Si ya hay visores conectados, actualiza sus pistas con el nuevo stream
  for (const pc of cameraPeers.values()) replaceTracks(pc, localStream);

  // Si la deteccion/grabacion ya existe, pasale el nuevo stream
  if (motion) motion.setStream(localStream);
}

function stopLocalStream() {
  if (localStream) {
    localStream.getTracks().forEach((t) => t.stop());
    localStream = null;
  }
}

function registerCamera() {
  const name = getCameraName();
  sendSignal({ type: 'register-camera', name });
}

function getCameraName() {
  const input = document.getElementById('cam-name');
  if (input && input.value.trim()) return input.value.trim();
  const auto = 'Cámara ' + (myId ? myId.slice(0, 4) : '');
  if (input && !input.value) input.placeholder = auto;
  return auto;
}

// Un visor pidio conectarse -> creamos una conexion y respondemos
async function onCameraReceivesOffer(msg) {
  const viewerId = msg.from;
  let pc = cameraPeers.get(viewerId);
  if (!pc) {
    pc = createCameraPeer(viewerId);
    cameraPeers.set(viewerId, pc);
  }
  await pc.setRemoteDescription(new RTCSessionDescription(msg.offer));
  const answer = await pc.createAnswer();
  await pc.setLocalDescription(answer);
  sendSignal({ type: 'answer', to: viewerId, answer });
  updateViewerCount();
}

function createCameraPeer(viewerId) {
  const pc = new RTCPeerConnection(RTC_CONFIG);
  if (localStream) {
    localStream.getTracks().forEach((t) => pc.addTrack(t, localStream));
  }
  pc.onicecandidate = (e) => {
    if (e.candidate) {
      sendSignal({ type: 'ice-candidate', to: viewerId, candidate: e.candidate });
    }
  };
  pc.onconnectionstatechange = () => {
    if (['failed', 'closed', 'disconnected'].includes(pc.connectionState)) {
      pc.close();
      cameraPeers.delete(viewerId);
      updateViewerCount();
    }
  };
  return pc;
}

function replaceTracks(pc, stream) {
  const senders = pc.getSenders();
  for (const track of stream.getTracks()) {
    const sender = senders.find((s) => s.track && s.track.kind === track.kind);
    if (sender) sender.replaceTrack(track);
    else pc.addTrack(track, stream);
  }
}

function updateViewerCount() {
  const el = document.getElementById('cam-viewers');
  const n = cameraPeers.size;
  el.textContent = n === 0 ? 'Sin visores conectados'
    : n === 1 ? '1 visor conectado' : `${n} visores conectados`;
}

// --- Controles de camara ---
async function flipCamera() {
  currentFacing = currentFacing === 'environment' ? 'user' : 'environment';
  await openLocalStream();
}

async function toggleTorch() {
  if (!localStream) return;
  const track = localStream.getVideoTracks()[0];
  const caps = track.getCapabilities ? track.getCapabilities() : {};
  if (!caps.torch) {
    alert('Este dispositivo/cámara no permite controlar la linterna.');
    return;
  }
  const on = !track._torchOn;
  try {
    await track.applyConstraints({ advanced: [{ torch: on }] });
    track._torchOn = on;
  } catch (e) {
    alert('No se pudo cambiar la linterna: ' + e.message);
  }
}

async function stopCameraRole() {
  if (motion) { await motion.disable(); motion = null; }
  manualRecording = false;
  releaseWakeLock();
  for (const pc of cameraPeers.values()) pc.close();
  cameraPeers.clear();
  stopLocalStream();
  document.getElementById('cam-indicator').classList.remove('live');
  document.getElementById('rec-badge').hidden = true;
  goHome();
}

// ---------------------------------------------------------------
// Controles de deteccion y grabacion (UI)
// ---------------------------------------------------------------
async function onMotionToggle(e) {
  if (!motion) return;
  const on = e.target.checked;
  const stateEl = document.getElementById('motion-state');
  const meter = document.getElementById('motion-meter');
  const sensRow = document.getElementById('sensitivity-row');

  if (on) {
    await motion.enable();
    stateEl.textContent = 'Activa · vigilando';
    stateEl.className = 'motion-sub active';
    meter.hidden = false;
    sensRow.hidden = false;
    acquireWakeLock(); // mantener pantalla viva para que no se pause
  } else {
    await motion.disable();
    stateEl.textContent = 'Desactivada';
    stateEl.className = 'motion-sub';
    meter.hidden = true;
    sensRow.hidden = true;
    document.getElementById('camera-stage').classList.remove('motion-alert');
    if (!manualRecording) { releaseWakeLock(); document.getElementById('rec-badge').hidden = true; }
    refreshGalleryCount();
  }
}

function onSensitivityChange(e) {
  const v = e.target.value;
  document.getElementById('sensitivity-val').textContent = v;
  if (motion) motion.setSensitivity(v);
}

async function toggleManualRecording() {
  if (!motion) return;
  const btn = document.getElementById('btn-record');
  if (!manualRecording) {
    manualRecording = true;
    motion.startManual();
    btn.textContent = '⏹ Detener';
    btn.classList.add('recording');
    document.getElementById('rec-badge').hidden = false;
    acquireWakeLock();
  } else {
    manualRecording = false;
    await motion.stopManual();
    btn.textContent = '⏺ Grabar';
    btn.classList.remove('recording');
    if (!motion.motionActive) document.getElementById('rec-badge').hidden = true;
    if (!motion.enabled) releaseWakeLock();
    refreshGalleryCount();
  }
}

// ---------------------------------------------------------------
// Wake Lock: evita que la pantalla se apague (y el navegador pause
// la grabacion) mientras se vigila/graba.
// ---------------------------------------------------------------
async function acquireWakeLock() {
  if (wakeLock || !('wakeLock' in navigator)) return;
  try {
    wakeLock = await navigator.wakeLock.request('screen');
    wakeLock.addEventListener('release', () => { wakeLock = null; });
  } catch { /* algunos navegadores lo bloquean; no es critico */ }
}
function releaseWakeLock() {
  if (wakeLock) { try { wakeLock.release(); } catch {} wakeLock = null; }
}
// Re-adquirir el wake lock si la pestana vuelve a primer plano
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && role === 'camera' &&
      (manualRecording || (motion && motion.enabled))) {
    acquireWakeLock();
  }
});

// ---------------------------------------------------------------
// Galeria de grabaciones
// ---------------------------------------------------------------
async function refreshGalleryCount() {
  try {
    const recs = await listRecordings();
    const badge = document.getElementById('gallery-count');
    badge.textContent = String(recs.length);
    badge.hidden = recs.length === 0;
  } catch {}
}

async function openGallery() {
  showScreen('gallery');
  await renderGallery();
}

async function renderGallery() {
  const listEl = document.getElementById('gallery-list');
  const emptyEl = document.getElementById('gallery-empty');
  const infoEl = document.getElementById('gallery-info');
  listEl.innerHTML = '';

  const recs = await listRecordings();
  emptyEl.style.display = recs.length === 0 ? 'block' : 'none';

  const est = await storageEstimate();
  infoEl.textContent = recs.length === 0
    ? ''
    : `${recs.length} clip(s) · ${formatBytes(recs.reduce((a, r) => a + r.size, 0))} usados` +
      (est.quota ? ` de ~${formatBytes(est.quota)} disponibles` : '');

  for (const rec of recs) {
    const el = document.createElement('div');
    el.className = 'clip';
    const when = new Date(rec.createdAt);
    const triggerLabel = rec.trigger === 'motion' ? 'movimiento' : 'manual';
    el.innerHTML = `
      <span class="clip-icon">🎬</span>
      <div class="clip-info">
        <div class="clip-name">${escapeHtml(rec.name)}</div>
        <div class="clip-meta">
          ${when.toLocaleString()} · ${formatDuration(rec.durationMs)} · ${formatBytes(rec.size)}
          <span class="clip-trigger ${rec.trigger}">${triggerLabel}</span>
        </div>
      </div>`;
    el.addEventListener('click', () => openPlayer(rec));
    listEl.appendChild(el);
  }
}

// ---------------------------------------------------------------
// Reproductor modal
// ---------------------------------------------------------------
let currentClip = null;
let currentObjectUrl = null;

async function openPlayer(rec) {
  currentClip = rec;
  const blob = await getRecordingBlob(rec.id);
  if (!blob) { alert('No se encontró el archivo de esta grabación.'); return; }
  if (currentObjectUrl) URL.revokeObjectURL(currentObjectUrl);
  currentObjectUrl = URL.createObjectURL(blob);
  const video = document.getElementById('player-video');
  video.src = currentObjectUrl;
  document.getElementById('player-modal').hidden = false;
  video.play().catch(() => {});
}

function closePlayer() {
  const video = document.getElementById('player-video');
  video.pause();
  video.removeAttribute('src');
  video.load();
  if (currentObjectUrl) { URL.revokeObjectURL(currentObjectUrl); currentObjectUrl = null; }
  document.getElementById('player-modal').hidden = true;
  currentClip = null;
}

async function downloadCurrentClip() {
  if (!currentClip) return;
  const blob = await getRecordingBlob(currentClip.id);
  if (!blob) return;
  const url = URL.createObjectURL(blob);
  const ext = (currentClip.mime || '').includes('mp4') ? 'mp4' : 'webm';
  const a = document.createElement('a');
  a.href = url;
  a.download = currentClip.name + '.' + ext;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

async function deleteCurrentClip() {
  if (!currentClip) return;
  if (!confirm('¿Borrar esta grabación? No se puede deshacer.')) return;
  await deleteRecording(currentClip.id);
  closePlayer();
  await renderGallery();
  await refreshGalleryCount();
}

async function clearAllClips() {
  const recs = await listRecordings();
  if (recs.length === 0) return;
  if (!confirm(`¿Borrar las ${recs.length} grabaciones? No se puede deshacer.`)) return;
  await clearRecordings();
  await renderGallery();
  await refreshGalleryCount();
}

// ===============================================================
// ROL VISOR
// ===============================================================
function startViewer() {
  role = 'viewer';
  showScreen('viewer');
  document.getElementById('alert-banner').hidden = true;
  // Reflejar estado actual de los toggles de alerta
  const sBtn = document.getElementById('btn-sound');
  sBtn.textContent = isSoundEnabled() ? '🔔' : '🔕';
  sBtn.classList.toggle('on', isSoundEnabled());
  document.getElementById('btn-notify').classList.toggle('on', isNotifyEnabled());
  registerViewer();
}

function registerViewer() {
  sendSignal({ type: 'register-viewer' });
}

// Recibimos la lista de camaras: creamos tiles nuevos y quitamos los que ya no estan
function updateCameraGrid(cameras) {
  const grid = document.getElementById('grid');
  const empty = document.getElementById('empty-grid');
  const ids = new Set(cameras.map((c) => c.id));

  // Quitar camaras que se fueron
  for (const [id, entry] of viewerPeers) {
    if (!ids.has(id)) {
      entry.pc.close();
      viewerPeers.delete(id);
      document.getElementById('tile-' + id)?.remove();
    }
  }

  // Agregar camaras nuevas
  for (const cam of cameras) {
    if (!viewerPeers.has(cam.id)) connectToCamera(cam);
  }

  empty.style.display = cameras.length === 0 ? 'block' : 'none';
  document.getElementById('viewer-count').textContent = String(cameras.length);
}

async function connectToCamera(cam) {
  const pc = new RTCPeerConnection(RTC_CONFIG);
  viewerPeers.set(cam.id, { pc, name: cam.name });

  const tile = createTile(cam);

  // Queremos recibir, no enviar
  pc.addTransceiver('video', { direction: 'recvonly' });
  pc.addTransceiver('audio', { direction: 'recvonly' });

  pc.ontrack = (e) => {
    const video = tile.querySelector('video');
    if (video.srcObject !== e.streams[0]) {
      video.srcObject = e.streams[0];
      tile.querySelector('.tile-status')?.remove();
    }
  };

  pc.onicecandidate = (e) => {
    if (e.candidate) {
      sendSignal({ type: 'ice-candidate', to: cam.id, candidate: e.candidate });
    }
  };

  pc.onconnectionstatechange = () => {
    const status = tile.querySelector('.tile-status');
    if (pc.connectionState === 'connected' && status) status.remove();
    if (['failed', 'disconnected'].includes(pc.connectionState)) {
      setTileStatus(tile, 'Reconectando…');
    }
  };

  const offer = await pc.createOffer();
  await pc.setLocalDescription(offer);
  sendSignal({ type: 'offer', to: cam.id, offer });
}

function createTile(cam) {
  const grid = document.getElementById('grid');
  const tile = document.createElement('div');
  tile.className = 'tile';
  tile.id = 'tile-' + cam.id;
  tile.innerHTML = `
    <video autoplay playsinline></video>
    <div class="tile-status">Conectando…</div>
    <span class="tile-label">${escapeHtml(cam.name)}</span>
    <span class="tile-motion-flag">● Movimiento</span>
    <span class="tile-lastmotion" hidden></span>
    <button class="tile-fs" title="Pantalla completa">⛶</button>
  `;
  tile.querySelector('.tile-fs').addEventListener('click', () => {
    const v = tile.querySelector('video');
    if (v.requestFullscreen) v.requestFullscreen();
    else if (v.webkitEnterFullscreen) v.webkitEnterFullscreen();
  });
  grid.appendChild(tile);
  return tile;
}

function setTileStatus(tile, text) {
  let s = tile.querySelector('.tile-status');
  if (!s) {
    s = document.createElement('div');
    s.className = 'tile-status';
    tile.appendChild(s);
  }
  s.textContent = text;
}

async function onViewerReceivesAnswer(msg) {
  const entry = viewerPeers.get(msg.from);
  if (entry) await entry.pc.setRemoteDescription(new RTCSessionDescription(msg.answer));
}

function stopViewerRole() {
  for (const { pc } of viewerPeers.values()) pc.close();
  viewerPeers.clear();
  for (const t of motionTimers.values()) clearTimeout(t);
  motionTimers.clear();
  document.getElementById('grid').innerHTML = '';
  document.getElementById('alert-banner').hidden = true;
  goHome();
}

// ---------------------------------------------------------------
// Alertas de movimiento (lado visor)
// ---------------------------------------------------------------
/** Agrupa avisos: ultimo instante notificado por camara (anti-spam). */
const lastNotified = new Map();
/** Timers para quitar el resaltado si no llega el 'end'. */
const motionTimers = new Map();
const NOTIFY_COOLDOWN_MS = 15000; // no repetir sonido/notif. por la misma cam antes de 15s

function onViewerMotionEvent(msg) {
  const tile = document.getElementById('tile-' + msg.cameraId);

  if (msg.state === 'end') {
    if (tile) tile.classList.remove('motion');
    const t = motionTimers.get(msg.cameraId);
    if (t) { clearTimeout(t); motionTimers.delete(msg.cameraId); }
    return;
  }

  // state === 'start'
  if (tile) {
    tile.classList.add('motion');
    const stamp = new Date(msg.at || Date.now()).toLocaleTimeString();
    const last = tile.querySelector('.tile-lastmotion');
    if (last) { last.hidden = false; last.textContent = 'Últ. mov.: ' + stamp; }

    // Seguridad: si no llega el 'end', quitar el resaltado tras 12s
    const prev = motionTimers.get(msg.cameraId);
    if (prev) clearTimeout(prev);
    motionTimers.set(msg.cameraId, setTimeout(() => {
      tile.classList.remove('motion');
      motionTimers.delete(msg.cameraId);
    }, 12000));
  }

  // Banner superior
  const banner = document.getElementById('alert-banner');
  banner.hidden = false;
  banner.textContent = `Movimiento en “${msg.name}” · ${new Date(msg.at || Date.now()).toLocaleTimeString()}`;

  // Anti-spam para sonido y notificaciones
  const now = Date.now();
  const prevTs = lastNotified.get(msg.cameraId) || 0;
  if (now - prevTs >= NOTIFY_COOLDOWN_MS) {
    lastNotified.set(msg.cameraId, now);
    playAlert();
    notifyMotion(msg.name, msg.at);
  }
}

// --- Controles de alerta en la barra del visor ---
function toggleSound() {
  const btn = document.getElementById('btn-sound');
  if (isSoundEnabled()) {
    disableSound();
    btn.textContent = '🔕';
    btn.classList.remove('on');
    btn.title = 'Sonido de alerta: desactivado';
  } else {
    const okAudio = enableSound(); // requiere gesto del usuario (este click)
    if (okAudio) {
      btn.textContent = '🔔';
      btn.classList.add('on');
      btn.title = 'Sonido de alerta: activado';
    } else {
      alert('Este navegador no permite reproducir sonido.');
    }
  }
}

async function toggleNotify() {
  const btn = document.getElementById('btn-notify');
  if (isNotifyEnabled()) {
    disableNotifications();
    btn.classList.remove('on');
    btn.title = 'Notificaciones: desactivadas';
    return;
  }
  const perm = await enableNotifications();
  if (perm === 'granted') {
    btn.classList.add('on');
    btn.title = 'Notificaciones: activadas';
  } else if (perm === 'denied') {
    alert('El navegador bloqueó las notificaciones. Actívalas en los permisos del sitio.');
  } else if (perm === 'unsupported') {
    alert('Este navegador no soporta notificaciones.');
  }
}

// ===============================================================
// ICE candidates (comun a ambos roles)
// ===============================================================
function onIceCandidate(msg) {
  const cand = new RTCIceCandidate(msg.candidate);
  if (role === 'camera') {
    cameraPeers.get(msg.from)?.addIceCandidate(cand).catch(() => {});
  } else if (role === 'viewer') {
    viewerPeers.get(msg.from)?.pc.addIceCandidate(cand).catch(() => {});
  }
}

// ===============================================================
// Navegacion y utilidades
// ===============================================================
function goHome() {
  role = null;
  showScreen('home');
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));
}

// ===============================================================
// Listeners de UI
// ===============================================================
document.getElementById('btn-camera').addEventListener('click', startCamera);
document.getElementById('btn-viewer').addEventListener('click', startViewer);
document.getElementById('btn-flip').addEventListener('click', flipCamera);
document.getElementById('btn-torch').addEventListener('click', toggleTorch);
document.getElementById('btn-stop').addEventListener('click', stopCameraRole);
document.getElementById('cam-name').addEventListener('change', registerCamera);

// Deteccion de movimiento y grabacion
document.getElementById('motion-toggle').addEventListener('change', onMotionToggle);
document.getElementById('sensitivity').addEventListener('input', onSensitivityChange);
document.getElementById('btn-record').addEventListener('click', toggleManualRecording);

// Alertas del visor
document.getElementById('btn-sound').addEventListener('click', toggleSound);
document.getElementById('btn-notify').addEventListener('click', toggleNotify);

// Galeria
document.getElementById('btn-gallery').addEventListener('click', openGallery);
document.getElementById('gallery-back').addEventListener('click', () => showScreen('camera'));
document.getElementById('gallery-clear').addEventListener('click', clearAllClips);
document.getElementById('player-close').addEventListener('click', closePlayer);
document.getElementById('player-download').addEventListener('click', downloadCurrentClip);
document.getElementById('player-delete').addEventListener('click', deleteCurrentClip);
document.getElementById('player-modal').addEventListener('click', (e) => {
  if (e.target.id === 'player-modal') closePlayer();
});

document.querySelectorAll('[data-back]').forEach((b) =>
  b.addEventListener('click', () => {
    if (role === 'camera') stopCameraRole();
    else if (role === 'viewer') stopViewerRole();
    else goHome();
  })
);

// Registrar el service worker (PWA instalable / offline shell)
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js').catch(() => {});
}

// Arrancar la conexion al servidor
connectWS();
