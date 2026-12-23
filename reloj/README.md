# 🕐 Reloj

Reloj a pantalla completa para ver la hora mientras el dispositivo carga. Es una PWA de un solo HTML, sin dependencias, que funciona offline.

## Funciones

- ⏰ Hora en formato **12 horas** (con AM/PM) y números grandes
- ⏱️ **Segundos** sincronizados al borde exacto del segundo
- 📅 **Fecha** completa en español
- 🔋 **Estado de batería** (verde al cargar ⚡, rojo si baja de 20%)
- 🌑 **Modo oscuro** (fondo negro, ideal para OLED)
- 🔅 **Brillo reducido** (modo noche) con control deslizante, se recuerda entre sesiones
- 🔆 **Mantener la pantalla encendida** (Wake Lock)
- ⛶ **Pantalla completa** y arranque sin barras al instalarla como PWA

## Uso

Abrí la URL publicada (GitHub Pages) desde Chrome en Android:

```
https://thejuan939.github.io/Thejuan939/reloj/
```

Para la mejor experiencia, instalala: menú ⋮ → **Instalar app** (o *Agregar a pantalla de inicio*). Al abrirla desde el ícono arranca directo a pantalla completa.

## Compatibilidad

- **Chrome en Android**: todas las funciones (batería, wake lock, pantalla completa).
- **iOS / Safari**: la API de batería no existe, así que ese indicador se oculta; el resto funciona.

## Archivos

| Archivo | Para qué sirve |
|---|---|
| `index.html` | La app completa (HTML + CSS + JS) |
| `manifest.json` | Configuración PWA (pantalla completa, íconos) |
| `sw.js` | Service worker: funcionamiento offline |
| `icon-192.png` / `icon-512.png` | Íconos de la app |
