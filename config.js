// Configuración del despliegue. BACKEND_URL = URL /exec del Apps Script en la cuenta de Google de AIMS.
// AGENT_ID solo se usa en modo demo (agente público); en producción el backend entrega una URL firmada.
window.MO_CONFIG = {
  BACKEND_URL: "https://script.google.com/macros/s/AKfycbxVufy1Xi5if5-bZ6sUnnWbBW63xlZiFEAbLbb4lOQWvBKRY0QhqOSKLnrPidfKJNf3lw/exec",
  AGENT_ID: "",
  SDK_URL: "https://cdn.jsdelivr.net/npm/@elevenlabs/client@1.40.1/dist/lib.iife.js",
  AUTOSAVE_MS: 4000
};
