# NotiRelay

App Android (Kotlin) que **reenvía las notificaciones de un celular a otro por la red WiFi local**, con descubrimiento automático de dispositivos (no hay que escribir IPs).

Un mismo APK hace los dos roles:

- **Receptor** — muestra en este celular las notificaciones que le llegan del otro.
- **Emisor** — captura las notificaciones de este celular y las envía al receptor.

Transportes disponibles:

- **WiFi** (red local, descubrimiento automático con NSD).
- **Bluetooth** clásico (RFCOMM) entre dispositivos emparejados.

Funciones extra:

- **Filtro de apps** (lado emisor): elige qué apps reenviar.
- **Historial** (lado receptor): últimas 200 notificaciones recibidas.

## Cómo funciona

```
┌─────────────────────────┐              ┌─────────────────────────┐
│   Celular A (EMISOR)     │              │  Celular B (RECEPTOR)    │
│                          │   WiFi local │                          │
│ NotificationListener     │   (NSD +     │  ServerSocket + NSD      │
│  Service  ───────────────┼── sockets ──>┼──> re-publica como       │
│  captura notificaciones  │   TCP/JSON)  │    notificación local     │
└─────────────────────────┘              └─────────────────────────┘
```

- El **receptor** abre un socket TCP en un puerto libre y lo anuncia por **NSD**
  (Network Service Discovery / mDNS) con el tipo `_notirelay._tcp.`.
- El **emisor** descubre automáticamente al receptor en la misma red, se conecta y
  le envía cada notificación como una línea JSON.
- La capa de transporte está detrás de la interfaz [`Transport`](app/src/main/java/com/example/notirelay/transport/Transport.kt),
  con dos implementaciones: `WifiTransport` (NSD + TCP) y `BluetoothTransport` (RFCOMM).

### Transporte Bluetooth

- Usa Bluetooth **clásico RFCOMM** (sockets de flujo), con un UUID de servicio fijo.
- Los dos celulares deben estar **emparejados** antes en los Ajustes de Bluetooth.
- El receptor publica el servicio y espera; el emisor recorre los dispositivos
  emparejados hasta encontrar el que acepta el UUID de NotiRelay.
- En Android 12+ pide los permisos **BLUETOOTH_CONNECT / BLUETOOTH_SCAN** al iniciar.

### Filtro de apps (emisor)

Botón **"Filtrar apps a reenviar"** → lista de apps instaladas con casillas.
Marca las que quieras reenviar. Si no marcas ninguna, se reenvían **todas**.
La selección se guarda en el dispositivo.

### Historial (receptor)

Botón **"Ver historial recibido"** → lista de las últimas 200 notificaciones
recibidas (app, título, texto, hora y dispositivo origen), con botón para limpiarlo.

## Requisitos de uso

1. Los dos celulares deben estar en la **misma red WiFi** (y la red no debe tener
   *AP isolation* activado, que bloquea la comunicación entre dispositivos).
2. En el celular **Emisor**, conceder el **acceso a notificaciones**:
   la app abre *Ajustes → Acceso a notificaciones* con el botón correspondiente.
3. En Android 13+ aceptar el permiso de **mostrar notificaciones** (se pide al iniciar).

### Pasos

1. En el **Celular B**: abre la app, elige **Receptor**, pulsa **Iniciar**.
   Verás "📡 Esperando al emisor…".
2. En el **Celular A**: abre la app, elige **Emisor**, concede el acceso a
   notificaciones, pulsa **Iniciar**. Se conectará solo y mostrará "✅ Conectado".
3. Cualquier notificación nueva del Celular A aparecerá en el Celular B.

## Compilar el APK (sin entorno local)

Este repo incluye un workflow de **GitHub Actions** que compila el APK automáticamente:

1. Sube el proyecto a un repositorio de GitHub.
2. Ve a la pestaña **Actions** → workflow **Build APK** (se ejecuta en cada push;
   también se puede lanzar a mano con *Run workflow*).
3. Cuando termine, descarga el artefacto **`notirelay-debug-apk`**.
4. Descomprímelo e instala el `.apk` en los dos celulares
   (hay que permitir "instalar apps de orígenes desconocidos").

## Compilar localmente (opcional)

Con Android Studio o el SDK instalado:

```bash
./gradlew assembleDebug
# APK en: app/build/outputs/apk/debug/app-debug.apk
```

## Limitaciones conocidas

- El reenvío transmite **título y texto** de la notificación (no imágenes, acciones
  ni respuestas rápidas).
- Se ignoran las notificaciones "en curso" (`isOngoing`) para reducir ruido; esto se
  puede ajustar en `NotiListenerService`.
- iOS no es compatible: Apple no permite leer/reenviar notificaciones de otras apps.

## Estructura

```
app/src/main/java/com/example/notirelay/
├── core/
│   ├── RelayManager.kt           Coordina transporte, rol y estado (singleton)
│   ├── Prefs.kt                  Tipo de transporte y filtro de apps (SharedPreferences)
│   └── HistoryStore.kt           Historial de notificaciones recibidas (máx 200)
├── model/NotificationPayload.kt  Modelo serializable (JSON) de una notificación
├── service/
│   ├── NotiListenerService.kt    Captura notificaciones del sistema (emisor) + filtro
│   └── RelayForegroundService.kt Mantiene viva la conexión, re-publica y guarda historial
├── transport/
│   ├── Transport.kt              Interfaz de transporte (abstracción)
│   ├── WifiTransport.kt          Implementación WiFi (NSD + sockets TCP)
│   └── BluetoothTransport.kt     Implementación Bluetooth (RFCOMM)
└── ui/
    ├── MainActivity.kt           Selector de rol/transporte, estado y permisos
    ├── AppFilterActivity.kt      Elegir qué apps reenviar (emisor)
    └── HistoryActivity.kt        Ver/limpiar historial recibido (receptor)
```
