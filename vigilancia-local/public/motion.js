/**
 * motion.js - Deteccion de movimiento + grabacion automatica
 * ------------------------------------------------------------------
 * Corre en el LADO CAMARA. Analiza el propio video de la camara y,
 * cuando detecta movimiento, graba un clip con MediaRecorder y lo
 * guarda en IndexedDB (storage.js). Funciona aunque nadie mire.
 *
 * Deteccion: dibuja el video en un canvas pequeno (eficiente),
 * compara el fotograma actual con el anterior y mide el % de pixeles
 * que cambiaron. Si supera la sensibilidad -> hay movimiento.
 *
 * Grabacion: mantiene un buffer continuo (pre-grabacion) para no
 * perder el instante en que empieza el movimiento, y sigue grabando
 * mientras haya movimiento + un margen final.
 */

import { saveRecording } from './storage.js';

export class MotionRecorder {
  /**
   * @param {object} opts
   * @param {MediaStream} opts.stream  stream de la camara
   * @param {() => string} opts.getCameraName  nombre actual de la camara
   * @param {object} [opts.callbacks]
   *   onMotionStart, onMotionEnd, onRecordingStart, onRecordingStop(meta), onLevel(level)
   */
  constructor({ stream, getCameraName, callbacks = {} }) {
    this.stream = stream;
    this.getCameraName = getCameraName || (() => 'camara');
    this.cb = callbacks;

    // --- parametros ajustables ---
    this.sensitivity = 25;      // 1..100: mayor = detecta cambios mas pequenos
    this.analysisFps = 8;       // cuadros por segundo a analizar
    this.marginMs = 5000;       // seguir grabando tras el ultimo movimiento
    this.preRecordMs = 3000;    // buffer previo (ms) antes del movimiento
    this.minClipMs = 2000;      // descarta clips demasiado cortos

    // --- estado interno ---
    this.enabled = false;
    this.motionActive = false;
    this.lastMotionTs = 0;
    this._raf = null;
    this._timer = null;
    this._prevFrame = null;

    // canvas de analisis (pequeno para eficiencia)
    this.W = 64;
    this.H = 48;
    this.canvas = document.createElement('canvas');
    this.canvas.width = this.W;
    this.canvas.height = this.H;
    this.ctx = this.canvas.getContext('2d', { willReadFrequently: true });

    // video oculto que alimenta el canvas de analisis
    this.video = document.createElement('video');
    this.video.muted = true;
    this.video.playsInline = true;
    this.video.srcObject = stream;

    // --- grabacion ---
    this.recorder = null;
    this.recording = false;
    this.recordStartTs = 0;
    this.chunks = [];
    this.mime = pickMime();

    // buffer de pre-grabacion rodante
    this.preRecorder = null;
    this.preChunks = [];
  }

  /** Actualiza el stream (p. ej. al girar la camara). */
  setStream(stream) {
    this.stream = stream;
    this.video.srcObject = stream;
    if (this.enabled) {
      this._restartPreBuffer();
    }
  }

  /** Enciende la deteccion de movimiento. */
  async enable() {
    if (this.enabled) return;
    this.enabled = true;
    try { await this.video.play(); } catch {}
    this._startPreBuffer();
    this._prevFrame = null;
    this._loop();
  }

  /** Apaga la deteccion (y detiene cualquier grabacion en curso). */
  async disable() {
    this.enabled = false;
    cancelAnimationFrame(this._raf);
    clearTimeout(this._timer);
    if (this.recording) await this._stopRecording();
    this._stopPreBuffer();
    this.motionActive = false;
  }

  setSensitivity(v) {
    this.sensitivity = Math.min(100, Math.max(1, Number(v) || 25));
  }

  // -------------------------------------------------------------
  // Bucle de analisis de movimiento
  // -------------------------------------------------------------
  _loop() {
    if (!this.enabled) return;
    const interval = 1000 / this.analysisFps;
    this._timer = setTimeout(() => {
      this._raf = requestAnimationFrame(() => {
        this._analyzeFrame();
        this._loop();
      });
    }, interval);
  }

  _analyzeFrame() {
    if (this.video.readyState < 2) return; // sin datos aun
    this.ctx.drawImage(this.video, 0, 0, this.W, this.H);
    const frame = this.ctx.getImageData(0, 0, this.W, this.H).data;

    if (!this._prevFrame) {
      this._prevFrame = frame.slice(0);
      return;
    }

    // Umbral por pixel: convertimos sensibilidad (1..100) a un delta
    // de luminancia. Mas sensibilidad -> umbral mas bajo.
    // Rango util: sensibilidad 1 -> ~63 (solo cambios grandes),
    //             sensibilidad 100 -> ~3 (cambios muy sutiles).
    const pixelThreshold = 63 - (this.sensitivity - 1) * (60 / 99);
    let changed = 0;
    const total = this.W * this.H;

    for (let i = 0; i < frame.length; i += 4) {
      // luminancia aproximada
      const lum = (frame[i] * 299 + frame[i + 1] * 587 + frame[i + 2] * 114) / 1000;
      const plum = (this._prevFrame[i] * 299 + this._prevFrame[i + 1] * 587 + this._prevFrame[i + 2] * 114) / 1000;
      if (Math.abs(lum - plum) > pixelThreshold) changed++;
    }

    this._prevFrame.set(frame);

    const ratio = changed / total; // 0..1 proporcion de pixeles que cambiaron
    const level = Math.min(1, ratio * 6); // nivel visual 0..1
    if (this.cb.onLevel) this.cb.onLevel(level);

    // Se considera movimiento si cambio mas del ~2.5% de la imagen
    const isMotion = ratio > 0.025;

    if (isMotion) {
      this.lastMotionTs = Date.now();
      if (!this.motionActive) {
        this.motionActive = true;
        this.cb.onMotionStart && this.cb.onMotionStart();
        this._startRecording('motion');
      }
    } else if (this.motionActive) {
      // Fin del movimiento tras el margen configurado
      if (Date.now() - this.lastMotionTs > this.marginMs) {
        this.motionActive = false;
        this.cb.onMotionEnd && this.cb.onMotionEnd();
        this._stopRecording();
      }
    }
  }

  // -------------------------------------------------------------
  // Buffer de pre-grabacion (rodante). Mantiene siempre los
  // ultimos ~preRecordMs de video para anteponerlos al clip.
  // -------------------------------------------------------------
  _startPreBuffer() {
    this._stopPreBuffer();
    if (!window.MediaRecorder) return;
    try {
      this.preRecorder = new MediaRecorder(this.stream, { mimeType: this.mime });
    } catch {
      try { this.preRecorder = new MediaRecorder(this.stream); } catch { return; }
    }
    this.preChunks = [];
    this.preRecorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) {
        this.preChunks.push({ ts: Date.now(), data: e.data });
        // conservar solo lo necesario del buffer previo
        const cutoff = Date.now() - this.preRecordMs - 1000;
        while (this.preChunks.length > 1 && this.preChunks[0].ts < cutoff) {
          this.preChunks.shift();
        }
      }
    };
    // timeslice pequeno para granularidad del buffer previo
    this.preRecorder.start(500);
  }

  _restartPreBuffer() {
    if (this.enabled) this._startPreBuffer();
  }

  _stopPreBuffer() {
    if (this.preRecorder && this.preRecorder.state !== 'inactive') {
      try { this.preRecorder.stop(); } catch {}
    }
    this.preRecorder = null;
    this.preChunks = [];
  }

  // -------------------------------------------------------------
  // Grabacion principal
  // -------------------------------------------------------------
  /** Inicia grabacion. trigger: 'motion' | 'manual' */
  _startRecording(trigger) {
    if (this.recording || !window.MediaRecorder) return;
    this.recording = true;
    this.recordStartTs = Date.now();
    this.trigger = trigger;

    // Arrancamos del buffer previo para no perder el inicio
    this.chunks = this.preChunks.map((c) => c.data);

    try {
      this.recorder = new MediaRecorder(this.stream, { mimeType: this.mime });
    } catch {
      this.recorder = new MediaRecorder(this.stream);
    }
    this.recorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) this.chunks.push(e.data);
    };
    this.recorder.onstop = () => this._finalizeRecording();
    this.recorder.start(1000);
    this.cb.onRecordingStart && this.cb.onRecordingStart(trigger);
  }

  _stopRecording() {
    if (!this.recording) return Promise.resolve();
    return new Promise((resolve) => {
      this._finalizeResolve = resolve;
      if (this.recorder && this.recorder.state !== 'inactive') {
        try { this.recorder.stop(); } catch { this._finalizeRecording(); }
      } else {
        this._finalizeRecording();
      }
    });
  }

  async _finalizeRecording() {
    if (!this.recording) return;
    this.recording = false;
    const durationMs = Date.now() - this.recordStartTs + this.preRecordMs;
    const blob = new Blob(this.chunks, { type: this.mime });
    this.chunks = [];

    let meta = null;
    // Descartar clips demasiado cortos o vacios
    if (blob.size > 0 && (Date.now() - this.recordStartTs) >= this.minClipMs) {
      try {
        meta = await saveRecording({
          blob,
          mime: this.mime,
          durationMs,
          trigger: this.trigger,
          cameraName: this.getCameraName(),
        });
      } catch (e) {
        console.error('No se pudo guardar la grabacion:', e);
      }
    }
    this.cb.onRecordingStop && this.cb.onRecordingStop(meta);
    if (this._finalizeResolve) { this._finalizeResolve(meta); this._finalizeResolve = null; }
  }

  // -------------------------------------------------------------
  // Grabacion manual (boton)
  // -------------------------------------------------------------
  startManual() {
    if (!this.preRecorder) this._startPreBuffer();
    this._startRecording('manual');
  }
  stopManual() {
    return this._stopRecording();
  }
  get isRecording() { return this.recording; }
}

// Elige un contenedor/codec soportado por el navegador
function pickMime() {
  const candidates = [
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=vp8,opus',
    'video/webm;codecs=vp8',
    'video/webm',
    'video/mp4',
  ];
  if (window.MediaRecorder && MediaRecorder.isTypeSupported) {
    for (const c of candidates) {
      if (MediaRecorder.isTypeSupported(c)) return c;
    }
  }
  return 'video/webm';
}
