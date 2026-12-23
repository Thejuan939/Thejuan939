/**
 * alerts.js - Sonido y notificaciones de alerta (lado VISOR)
 * ------------------------------------------------------------------
 * - Sonido: un "beep" sintetizado con la Web Audio API (sin archivos).
 * - Notificaciones: usa la API Notification del navegador (opcional,
 *   requiere permiso del usuario).
 *
 * Los navegadores exigen una interaccion del usuario antes de permitir
 * audio; por eso el visor tiene botones para activar sonido/avisos.
 */

let audioCtx = null;
let soundEnabled = false;
let notifyEnabled = false;

/** Debe llamarse desde un gesto del usuario (click) para desbloquear audio. */
export function enableSound() {
  if (!audioCtx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return false;
    audioCtx = new AC();
  }
  if (audioCtx.state === 'suspended') audioCtx.resume();
  soundEnabled = true;
  // beep corto de confirmacion
  beep(880, 0.08, 0.15);
  return true;
}

export function disableSound() {
  soundEnabled = false;
}

export function isSoundEnabled() {
  return soundEnabled;
}

/** Reproduce el sonido de alerta (dos tonos). */
export function playAlert() {
  if (!soundEnabled || !audioCtx) return;
  if (audioCtx.state === 'suspended') audioCtx.resume();
  beep(740, 0.12, 0.25, 0);
  beep(988, 0.12, 0.25, 0.14);
}

/**
 * Genera un tono.
 * @param {number} freq  frecuencia Hz
 * @param {number} dur   duracion en segundos
 * @param {number} vol   volumen 0..1
 * @param {number} delay retardo en segundos
 */
function beep(freq, dur, vol = 0.2, delay = 0) {
  if (!audioCtx) return;
  const t0 = audioCtx.currentTime + delay;
  const osc = audioCtx.createOscillator();
  const gain = audioCtx.createGain();
  osc.type = 'sine';
  osc.frequency.value = freq;
  // envolvente suave para evitar "clicks"
  gain.gain.setValueAtTime(0, t0);
  gain.gain.linearRampToValueAtTime(vol, t0 + 0.01);
  gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  osc.connect(gain).connect(audioCtx.destination);
  osc.start(t0);
  osc.stop(t0 + dur + 0.02);
}

// ---------------------------------------------------------------
// Notificaciones del navegador
// ---------------------------------------------------------------
export async function enableNotifications() {
  if (!('Notification' in window)) return 'unsupported';
  let perm = Notification.permission;
  if (perm === 'default') perm = await Notification.requestPermission();
  notifyEnabled = perm === 'granted';
  return perm; // 'granted' | 'denied' | 'unsupported'
}

export function disableNotifications() {
  notifyEnabled = false;
}

export function isNotifyEnabled() {
  return notifyEnabled && ('Notification' in window) && Notification.permission === 'granted';
}

/** Muestra una notificacion (si estan activas y el permiso concedido). */
export function notifyMotion(cameraName, at) {
  if (!isNotifyEnabled()) return;
  // Evitar notificar si la pestana ya esta visible y enfocada
  if (document.visibilityState === 'visible') return;
  try {
    const time = new Date(at || Date.now()).toLocaleTimeString();
    const n = new Notification('Movimiento detectado', {
      body: `${cameraName} · ${time}`,
      tag: 'motion-' + cameraName, // agrupa por camara
      renotify: true,
      icon: '/icon.svg',
    });
    n.onclick = () => { window.focus(); n.close(); };
  } catch { /* algunos navegadores limitan Notification fuera de SW */ }
}
