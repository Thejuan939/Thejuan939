# 📹 Vigilancia Local

Convierte tus **celulares Android y tu PC** en cámaras de vigilancia que se
ven en vivo desde cualquier otro dispositivo, **todo por tu red WiFi local**.
Sin internet, sin la nube, sin apps en las tiendas.

- 🎥 Varias cámaras a la vez (celulares y/o la webcam del PC).
- 🖥️ Visor en grilla desde celular o computador.
- ⚡ Video en vivo con **WebRTC** (baja latencia, directo dispositivo→dispositivo).
- 🔒 El video **nunca** sale de tu red local.
- 🔐 **HTTPS automático** (certificado generado solo) para que el navegador
  permita usar la cámara en la red local.
- 📲 Es una **PWA**: se abre en el navegador, se puede "instalar" como app.

---

## 🧩 ¿Cómo funciona?

Hay un pequeño **servidor de señalización** que solo ayuda a los dispositivos
a encontrarse al inicio. Una vez conectados, **el video viaja directo** entre
la cámara y el visor; el servidor ya no interviene en el video.

Ese servidor puede correr en **tu PC con Windows** o en **un celular con Termux**.
Tú eliges, con el mismo código.

```
   [ Servidor ]  ← PC (Windows) o celular (Termux)
        │  WiFi local
   ┌────┼─────────────┐
 📷cam  📷cam        🖥️/📱 visor
```

---

## 🚀 Opción A: servidor en el PC (Windows) — la más fácil

### Requisitos
1. Instala **Node.js LTS**: https://nodejs.org  (descarga, siguiente-siguiente).

### Encender el servidor
- **Doble clic** en `iniciar.bat`.
  (La primera vez instala dependencias solo; luego arranca directo.)
- La ventana te mostrará direcciones como:
  ```
  https://192.168.1.50:8443
  ```

### Usarlo
1. En cada dispositivo (misma WiFi) abre esa dirección en el navegador.
2. ⚠️ **La primera vez** verás un aviso de "sitio no seguro" (ver sección
   🔐 HTTPS más abajo). Toca **Avanzado → Continuar**. Es tu propia red, es
   seguro. Solo pasa la primera vez por dispositivo.
3. Elige el rol:
   - **📷 Ser cámara** → el dispositivo transmite su cámara.
   - **🖥️ Ver cámaras** → ves todas las cámaras en una grilla.
4. En el PC puedes usar `https://localhost:8443` y también ser cámara (webcam) o visor.

### Apagar el servidor
- Pulsa **Ctrl + C** en la ventana, o simplemente **ciérrala**.
- No queda nada corriendo en segundo plano. No arranca solo con Windows.

---

## 📱 Opción B: servidor en un celular con Termux — sin PC

Ideal cuando no quieres depender de un computador.

### Instalar Termux (una sola vez)
1. Instala **Termux** desde **F-Droid**: https://f-droid.org
   (La versión de Google Play está desactualizada; usa F-Droid.)
2. Abre Termux y ejecuta:
   ```bash
   pkg update && pkg install nodejs
   ```
3. Copia la carpeta del proyecto al celular (por ejemplo con `termux-setup-storage`
   y moviéndola a `~`), o clónala si la tienes en un repositorio.

### Encender el servidor
Dentro de Termux, en la carpeta del proyecto:
```bash
npm install     # solo la primera vez
node server.js
```
Termux mostrará la dirección (ej. `https://192.168.1.77:8443`).
Ábrela en los demás dispositivos de la misma WiFi (acepta el aviso de
"sitio no seguro" la primera vez; ver sección 🔐 HTTPS).

> 💡 Consejo: en Termux ejecuta `termux-wake-lock` para que el celular-servidor
> no suspenda el proceso al apagar la pantalla.

### Apagar el servidor
- **Ctrl + C** en Termux, o cierra la app.

---

## 🎛️ Funciones del modo cámara
- Cambiar entre cámara frontal y trasera (**🔄 Girar**).
- Encender la **🔦 linterna** (si el dispositivo lo permite).
- Ponerle un **nombre** a cada cámara (aparece en el visor).
- Cuenta de visores conectados.
- 🏃 **Detección de movimiento** (ver abajo).
- ⏺️ **Grabación** manual y automática (ver abajo).

## 🏃 Detección de movimiento y grabación

Estas funciones viven en la **cámara**, así que **graban aunque nadie esté mirando**.

### Cómo funciona
- La cámara analiza su propio video comparando fotogramas: si cambia un
  porcentaje de la imagen, considera que **hay movimiento**.
- Al detectar movimiento, **graba un clip automáticamente**:
  - Incluye ~3 segundos **previos** al movimiento (buffer de pre-grabación),
    para no perder el inicio de la acción.
  - Sigue grabando mientras haya movimiento **+ 5 segundos de margen**.
- Los clips se guardan **dentro de la app, en el teléfono-cámara** (IndexedDB).
  Persisten aunque cierres el navegador.

### Controles (modo cámara)
- **Interruptor “Detección de movimiento”**: actívalo para empezar a vigilar.
  Aparece una barra que muestra el nivel de movimiento en tiempo real y, al
  detectarlo, un borde rojo + estado “¡Movimiento detectado!”.
- **Sensibilidad** (1–100): más alta = detecta movimientos más sutiles.
  Si tienes falsas alarmas (sombras, cambios de luz), **bájala**.
- **⏺ Grabar**: graba manualmente cuando quieras (sin depender del movimiento).
- **🎞️ Clips**: abre la **galería** de grabaciones.

### Galería de grabaciones
- Lista todos los clips guardados (nombre, fecha, duración, tamaño y si fue
  por **movimiento** o **manual**).
- Toca un clip para **reproducirlo**.
- Desde el reproductor: **⬇️ Descargar** (lo baja como `.webm` a Descargas) o
  **🗑️ Borrar**.
- **Borrar todo** para liberar espacio.

### ⚠️ Límites importantes (son del navegador, no del código)
- **Pantalla encendida**: para que la grabación no se pause, la app usa
  *Wake Lock* para mantener la pantalla activa. Mantén la PWA en **primer
  plano** en el teléfono-cámara. Si el navegador manda la pestaña a segundo
  plano, puede pausar la captura.
- **Almacenamiento**: los clips se guardan en el navegador (IndexedDB). El
  espacio depende del dispositivo (de cientos de MB a varios GB). Revisa el
  uso en la galería y borra clips viejos cuando haga falta.
- Para vigilancia **24/7 real en segundo plano** o guardado directo a la
  galería del sistema, se necesitaría una **app nativa** (fuera del alcance de
  una PWA). Esta versión cubre muy bien sesiones de vigilancia con el teléfono
  dedicado y la pantalla encendida.

## 🖥️ Funciones del visor
- Grilla automática con todas las cámaras disponibles.
- Se actualiza sola cuando entra o sale una cámara.
- **Pantalla completa** por cámara (botón ⛶).
- 🔔 **Alertas de movimiento** (ver abajo).

## 🔔 Alertas de movimiento en el visor

Cuando una cámara (con detección activada) detecta movimiento, **avisa al
visor en tiempo real** a través del canal de señalización. El visor reacciona:

- 🔴 **Resalta el recuadro** de esa cámara (borde rojo + etiqueta “Movimiento”)
  y muestra la **hora** del último movimiento.
- 📢 Muestra un **banner** arriba indicando qué cámara y a qué hora.
- 🔊 **Sonido de alerta** (si lo activas con el botón 🔕/🔔 de la barra).
- 🔔 **Notificación del navegador** (si la activas con el botón 🔔), útil cuando
  el visor está minimizado o en otra pestaña.

### Controles (barra del visor)
- **🔕 / 🔔 Sonido**: actívalo tocándolo una vez (los navegadores exigen una
  interacción del usuario antes de permitir audio). El sonido se genera sin
  archivos (Web Audio).
- **🔔 Notificaciones**: pide permiso al navegador. Solo notifica cuando la
  pestaña **no** está visible (para no duplicar el aviso que ya ves en pantalla).

### Anti-spam
Si una cámara detecta movimiento continuo, el visor **no te bombardea**: el
sonido y la notificación se repiten como máximo **una vez cada 15 s por
cámara**. El resaltado visual sí sigue el movimiento en vivo.

> Requiere que la cámara tenga la **detección de movimiento activada**. Si una
> cámara no la tiene encendida, simplemente no emite alertas.

---

## ❓ Problemas comunes

**No veo ninguna cámara en el visor**
- Verifica que todos los dispositivos estén en la **misma red WiFi**.
- Que la cámara haya dado **permiso de cámara** en el navegador.
- Algunas redes WiFi públicas aíslan los dispositivos entre sí ("AP isolation").
  Usa tu WiFi de casa o un punto de acceso propio.

**El navegador no me deja usar la cámara / me sale "sitio no seguro"**
- Es el comportamiento normal del certificado autofirmado. Mira la sección
  **🔐 HTTPS y el aviso de seguridad** justo abajo.
- Asegúrate de entrar por **`https://`** (no `http://`). Si entras por `http`,
  el servidor te redirige automáticamente a `https`.

**Quiero cambiar el puerto**
- Define la variable `PORT` antes de arrancar (HTTPS):
  - Windows (PowerShell): `$env:PORT=9443; node server.js`
  - Termux/Linux: `PORT=9443 node server.js`
- El redirect HTTP usa `PORT - 1` por defecto (ajústalo con `HTTP_PORT`).

---

## 🔐 HTTPS y el aviso de seguridad

Por seguridad, los navegadores solo dan acceso a la cámara en **contextos
seguros** (`https://` o `localhost`). Por eso el servidor usa **HTTPS**.

Como no hay un dominio público ni una autoridad certificadora, el servidor
**genera un certificado autofirmado automáticamente** la primera vez (no
tienes que instalar nada; ni siquiera OpenSSL). El certificado cubre
`localhost` y las **IPs locales** de tu equipo, y se guarda en `./certs`
para reutilizarse.

### El aviso "La conexión no es privada" / "Sitio no seguro"
Es **normal y esperado** con certificados autofirmados. Al ser **tu propia
red local**, es seguro continuar. Una vez por dispositivo:

- **Chrome / Edge (Android y PC):** toca **Configuración avanzada** →
  **Continuar a … (no seguro)**. (En algunas versiones de Chrome, si no
  aparece el enlace, escribe `thisisunsafe` con el aviso en pantalla.)
- **Firefox:** **Avanzado** → **Aceptar el riesgo y continuar**.

Después de aceptarlo, la cámara funciona con normalidad.

### ¿Quieres evitar el aviso por completo? (opcional, avanzado)
Puedes usar **[mkcert](https://github.com/FiloSottile/mkcert)** para crear un
certificado de confianza local:
1. Instala mkcert y ejecuta `mkcert -install` una vez en el PC.
2. Genera el certificado para tus IPs:
   `mkcert -key-file certs/key.pem -cert-file certs/cert.pem localhost 127.0.0.1 192.168.1.50`
3. Arranca el servidor: detecta y usa esos `certs/` sin regenerarlos.

(En los celulares tendrías que instalar la CA raíz de mkcert para que
desaparezca el aviso ahí también. Para uso casero, aceptar el aviso una vez
suele ser más que suficiente.)

### Forzar HTTP sin TLS (no recomendado)
Si por algún motivo necesitas HTTP plano: `NO_HTTPS=1 node server.js`.
Pero entonces la cámara solo funcionará en `localhost`, no en las IPs de red.

---

## 📁 Estructura del proyecto

```
.
├── server.js              # Servidor HTTPS + señalización WebRTC (Windows/Termux)
├── cert.js                # Genera/reutiliza el certificado HTTPS autofirmado
├── package.json
├── iniciar.bat            # Doble clic para arrancar en Windows
├── README.md
├── certs/                 # Certificado autogenerado (no se versiona)
└── public/                # La PWA (lo que se abre en el navegador)
    ├── index.html
    ├── styles.css
    ├── app.js             # Lógica de cámara, visor y WebRTC
    ├── motion.js          # Detección de movimiento + grabación
    ├── storage.js         # Almacenamiento de clips (IndexedDB)
    ├── alerts.js          # Sonido + notificaciones de alerta (visor)
    ├── sw.js              # Service worker (PWA)
    ├── manifest.webmanifest
    └── icon.svg
```

---

Hecho para funcionar en tu red local. 🏠📡
