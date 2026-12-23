/**
 * cert.js - Certificado HTTPS autofirmado para la red local
 * ------------------------------------------------------------------
 * Los navegadores solo permiten el acceso a la camara en contextos
 * seguros (https:// o localhost). Para usar la IP local necesitamos
 * HTTPS. Como no hay un dominio publico ni autoridad certificadora,
 * generamos un certificado AUTOFIRMADO valido para localhost y para
 * las IPs locales del equipo.
 *
 * El certificado se genera con la libreria "selfsigned" (JavaScript
 * puro, NO requiere tener OpenSSL instalado) y se guarda en la
 * carpeta ./certs para reutilizarlo entre reinicios.
 *
 * La primera vez, cada dispositivo vera un aviso de "sitio no seguro":
 * es normal con certificados autofirmados. Al ser tu propia red local,
 * aceptas el aviso una vez por dispositivo y listo.
 */

import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import os from 'node:os';
import selfsigned from 'selfsigned';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CERT_DIR = path.join(__dirname, 'certs');
const KEY_PATH = path.join(CERT_DIR, 'key.pem');
const CERT_PATH = path.join(CERT_DIR, 'cert.pem');
const META_PATH = path.join(CERT_DIR, 'ips.json');

/** Devuelve las IPv4 locales (no internas) del equipo. */
export function getLocalIPs() {
  const nets = os.networkInterfaces();
  const ips = [];
  for (const name of Object.keys(nets)) {
    for (const net of nets[name] || []) {
      if (net.family === 'IPv4' && !net.internal) ips.push(net.address);
    }
  }
  return ips;
}

/**
 * Obtiene un certificado valido (key + cert en PEM). Si ya existe uno
 * guardado y cubre las IPs actuales, lo reutiliza; si no, genera uno
 * nuevo. Devuelve { key, cert, regenerated }.
 */
export async function ensureCertificate() {
  const ips = getLocalIPs();

  // Reutilizar si ya existe y cubre las IPs actuales
  if (existsSync(KEY_PATH) && existsSync(CERT_PATH) && existsSync(META_PATH)) {
    try {
      const savedIps = JSON.parse(await readFile(META_PATH, 'utf8'));
      const coversAll = ips.every((ip) => savedIps.includes(ip));
      if (coversAll) {
        const [key, cert] = await Promise.all([
          readFile(KEY_PATH, 'utf8'),
          readFile(CERT_PATH, 'utf8'),
        ]);
        return { key, cert, regenerated: false };
      }
    } catch {
      // si algo falla al leer, regeneramos
    }
  }

  // Generar uno nuevo
  const { key, cert } = await generateCertificate(ips);
  await mkdir(CERT_DIR, { recursive: true });
  await Promise.all([
    writeFile(KEY_PATH, key),
    writeFile(CERT_PATH, cert),
    writeFile(META_PATH, JSON.stringify(ips)),
  ]);
  return { key, cert, regenerated: true };
}

/** Genera un certificado autofirmado con SANs para localhost + IPs locales. */
async function generateCertificate(ips) {
  const attrs = [{ name: 'commonName', value: 'Vigilancia Local' }];

  const altNames = [
    { type: 2, value: 'localhost' }, // DNS
    { type: 7, ip: '127.0.0.1' },    // IPv4 loopback
    { type: 7, ip: '::1' },          // IPv6 loopback
  ];
  for (const ip of ips) altNames.push({ type: 7, ip });

  const pems = await selfsigned.generate(attrs, {
    keyType: 'rsa',
    keySize: 2048,
    algorithm: 'sha256',
    // ~10 anos de validez para no tener que regenerar seguido
    notBeforeDate: new Date(),
    notAfterDate: new Date(Date.now() + 10 * 365 * 24 * 60 * 60 * 1000),
    extensions: [
      { name: 'basicConstraints', cA: false },
      {
        name: 'keyUsage',
        digitalSignature: true,
        keyEncipherment: true,
      },
      {
        name: 'extKeyUsage',
        serverAuth: true,
      },
      { name: 'subjectAltName', altNames },
    ],
  });

  return { key: pems.private, cert: pems.cert };
}
