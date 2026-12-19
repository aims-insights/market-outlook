// Configuración de la autoentrevista. BACKEND_URL = URL /exec del Apps Script «AIMS Talento» (Talento.gs de F0 + Autoentrevista.gs).
// AGENT_ID = agente de ElevenLabs de la autoentrevista; con token, el backend entrega una URL firmada (debe estar en AGENTES_PERMITIDOS o ser AGENT_ID).
window.AE_CONFIG = {
  BACKEND_URL: "https://script.google.com/macros/s/AKfycbw8zEgjg97qgS4kG1BmrcV3HSPWfYN-0FMmQH7DjitRMp7nhWXXRjnRqHExMARhWaMpJA/exec",
  AGENT_ID: "agent_8701ma7trr7beehbhy32r2rrajbm",
  SDK_URL: "https://cdn.jsdelivr.net/npm/@elevenlabs/client@1.40.1/dist/lib.iife.js",
  POLITICA_URL: "",            // política de privacidad publicada (F5) [por confirmar]
  CORREO_PRIVACIDAD: "privacidad@aimsinternational.com [por confirmar]"
};
