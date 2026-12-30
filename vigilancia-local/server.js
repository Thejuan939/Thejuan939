/**
 * Servidor de Vigilancia Local
 * ------------------------------------------------------------------
 * Hace DOS cosas en un solo proceso:
 *   1) Sirve la PWA (archivos de la carpeta /public) por HTTPS.
 *   2) Actua como servidor de senalizacion WebRTC (WebSocket seguro).
 *
 * Usa HTTPS con un certificado autofirmado (generado solo, sin que
 * instales nada) porque los navegadores solo dan acceso a la camara
 * en contextos seguros (https:// o localhost).
 *
 * Ademas levanta un pequeno servidor HTTP que redirige a HTTPS por
 * comodidad (si alguien entra con http://... lo manda a https://...).
 *
 * El video NUNCA pasa por aqui: una vez que camara y visor se
 * encuentran, el video viaja directo dispositivo->dispositivo.
 * Este servidor solo ayuda en el "apreton de manos" inicial.
 *
 * Funciona igual en Windows (node server.js) y en Termux (node server.js).
 */

import http from 'node:http';
import https from 'node:https';
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { ensureCertificate, getLocalIPs } from './cert.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, 'public');
const PORT = process.env.PORT ? Number(process.env.PORT) : 8443;
// El redirect HTTP escucha un puerto por debajo del de HTTPS.
const HTTP_PORT = process.env.HTTP_PORT ? Number(process.env.HTTP_PORT) : PORT - 1;
// Permite forzar HTTP plano (sin TLS) si alguien lo necesita: NO_HTTPS=1
const USE_HTTPS = process.env.NO_HTTPS !== '1';

// ---------------------------------------------------------------
// Tipos MIME para servir la PWA
// ---------------------------------------------------------------
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json',
};

// ---------------------------------------------------------------
// Manejador de peticiones: entrega los archivos de /public
// ---------------------------------------------------------------
async function requestHandler(req, res) {
  try {
    let urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
    if (urlPath === '/') urlPath = '/index.html';

    // Evita que se escape de la carpeta public (path traversal)
    const safePath = path
      .normalize(urlPath)
      .replace(/^(\.\.(\/|\\|$))+/, '');
    let filePath = path.join(PUBLIC_DIR, safePath);

    if (!filePath.startsWith(PUBLIC_DIR) || !existsSync(filePath)) {
      // Fallback a index.html para rutas de la SPA
      filePath = path.join(PUBLIC_DIR, 'index.html');
    }

    const ext = path.extname(filePath).toLowerCase();
    const data = await readFile(filePath);
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
    });
    res.end(data);
  } catch (err) {
    res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Error del servidor: ' + err.message);
  }
}

// El servidor principal se crea mas abajo (HTTPS o HTTP segun config),
// una vez que tenemos el certificado listo.
let server;

// ---------------------------------------------------------------
// Servidor de senalizacion WebSocket
// ---------------------------------------------------------------
// Modelo: las "camaras" se registran con un id. Los "visores"
// piden la lista y luego negocian WebRTC con cada camara a traves
// de este canal (offer / answer / ICE candidates).
//
// Usamos modo "noServer" y conectamos el upgrade manualmente cuando
// el servidor HTTP/HTTPS ya existe (ver startup() al final).
// ---------------------------------------------------------------
const wss = new WebSocketServer({ noServer: true });

/** @type {Map<string, {ws: import('ws').WebSocket, name: string}>} camaras activas */
const cameras = new Map();
/** @type {Set<import('ws').WebSocket>} visores conectados */
const viewers = new Set();

function send(ws, msg) {
  if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg));
}

function broadcastCameraList() {
  const list = [...cameras.entries()].map(([id, c]) => ({ id, name: c.name }));
  for (const v of viewers) send(v, { type: 'camera-list', cameras: list });
}

wss.on('connection', (ws) => {
  ws.id = Math.random().toString(36).slice(2, 10);
  ws.role = null;

  send(ws, { type: 'welcome', id: ws.id });

  ws.on('message', (raw) => {
    let msg;
    try {
      msg = JSON.parse(raw.toString());
    } catch {
      return;
    }

    switch (msg.type) {
      // --- Una camara se registra ---
      case 'register-camera': {
        ws.role = 'camera';
        cameras.set(ws.id, { ws, name: msg.name || 'Camara' });
        send(ws, { type: 'registered', id: ws.id });
        broadcastCameraList();
        break;
      }

      // --- Un visor se registra y pide la lista ---
      case 'register-viewer': {
        ws.role = 'viewer';
        viewers.add(ws);
        const list = [...cameras.entries()].map(([id, c]) => ({
          id,
          name: c.name,
        }));
        send(ws, { type: 'camera-list', cameras: list });
        break;
      }

      // --- Senalizacion WebRTC: reenvio dirigido por 'to' ---
      case 'offer':
      case 'answer':
      case 'ice-candidate': {
        const target =
          cameras.get(msg.to)?.ws ||
          [...viewers].find((v) => v.id === msg.to);
        if (target) {
          send(target, { ...msg, from: ws.id });
        }
        break;
      }

      // --- Evento de movimiento: la camara avisa, se reenvia a visores ---
      case 'motion-event': {
        if (ws.role !== 'camera') break;
        const cam = cameras.get(ws.id);
        const payload = {
          type: 'motion-event',
          cameraId: ws.id,
          name: cam ? cam.name : 'Cámara',
          state: msg.state === 'end' ? 'end' : 'start', // 'start' | 'end'
          at: Date.now(),
        };
        for (const v of viewers) send(v, payload);
        break;
      }

      default:
        break;
    }
  });

  ws.on('close', () => {
    if (ws.role === 'camera') {
      cameras.delete(ws.id);
      broadcastCameraList();
    } else if (ws.role === 'viewer') {
      viewers.delete(ws);
    }
  });
});

// ---------------------------------------------------------------
// Arranque del servidor.
// ---------------------------------------------------------------
async function startup() {
  const scheme = USE_HTTPS ? 'https' : 'http';
  let certInfo = null;

  if (USE_HTTPS) {
    try {
      certInfo = await ensureCertificate();
      server = https.createServer({ key: certInfo.key, cert: certInfo.cert }, requestHandler);
    } catch (err) {
      console.error('\n  No se pudo preparar el certificado HTTPS:', err.message);
      console.error('  Arrancando en HTTP plano como respaldo.\n');
      server = http.createServer(requestHandler);
    }
  } else {
    server = http.createServer(requestHandler);
  }

  // Conectar el WebSocket de senalizacion al servidor
  server.on('upgrade', (req, socket, head) => {
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
  });

  server.listen(PORT, '0.0.0.0', () => {
    printBanner(scheme, certInfo);
  });

  server.on('error', (err) => {
    if (err.code === 'EADDRINUSE') {
      console.error(`\n  [ERROR] El puerto ${PORT} ya esta en uso.`);
      console.error('  Cambialo con la variable PORT. Ej:');
      console.error('    Windows (PowerShell): $env:PORT=9443; node server.js');
      console.error('    Termux/Linux:         PORT=9443 node server.js\n');
      process.exit(1);
    }
    throw err;
  });

  // Redirect HTTP -> HTTPS (solo si usamos HTTPS y hay un puerto HTTP valido)
  if (USE_HTTPS && HTTP_PORT > 0 && HTTP_PORT !== PORT) {
    const redirector = http.createServer((req, res) => {
      const host = (req.headers.host || '').split(':')[0] || 'localhost';
      res.writeHead(301, { Location: `https://${host}:${PORT}${req.url || '/'}` });
      res.end();
    });
    redirector.on('error', () => { /* el redirect es opcional; ignorar errores */ });
    redirector.listen(HTTP_PORT, '0.0.0.0');
  }
}

function printBanner(scheme, certInfo) {
  const ips = getLocalIPs();
  console.log('\n==================================================');
  console.log('  VIGILANCIA LOCAL - servidor encendido');
  console.log('==================================================');
  if (scheme === 'https') {
    if (certInfo && certInfo.regenerated) {
      console.log('\n  Se genero un certificado HTTPS nuevo (carpeta ./certs).');
    }
    console.log('\n  La PRIMERA vez, cada dispositivo mostrara un aviso de');
    console.log('  "sitio no seguro". Es normal (certificado propio de tu');
    console.log('  red). Acepta/continua una vez y quedara funcionando.');
  }
  console.log('\n  Abre esta direccion en cada dispositivo (misma WiFi):\n');
  if (ips.length === 0) {
    console.log(`     ${scheme}://localhost:${PORT}`);
  } else {
    for (const ip of ips) {
      console.log(`     ${scheme}://${ip}:${PORT}`);
    }
  }
  console.log(`\n  En el PC tambien puedes usar: ${scheme}://localhost:${PORT}`);
  if (scheme === 'https' && HTTP_PORT > 0 && HTTP_PORT !== PORT) {
    console.log(`  (Si entras por http://...:${HTTP_PORT} te redirige a https automaticamente.)`);
  }
  console.log('\n  Para APAGAR el servidor: pulsa Ctrl + C');
  console.log('==================================================\n');
}

startup();
