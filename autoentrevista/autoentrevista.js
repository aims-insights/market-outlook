/* AIMS International · Autoentrevista con video y consentimiento (piloto F2, v0.1, 19-dic-2026)
   Flujo: bienvenida con aviso de IA → consentimiento → prueba de cámara y micrófono → preguntas (un video por pregunta)
   → subida al Google Drive de AIMS → resultado (benchmark de F3).
   El asistente de voz (ElevenLabs) lee cada pregunta y escucha; no evalúa ni opina. La IA evalúa después solo la
   transcripción, nunca imagen, acento ni gestos. Una persona de AIMS decide.
   Usa los cimientos de F0 (aims-insights/plataforma, talento/): backend Talento.gs (acciones cargar, consentimiento, sesion,
   guardar, iniciar_subida_video/subir_parte/cerrar_video y «resultado» de Autoentrevista.gs), consentimiento.js (C2) y
   grabador.js (C3, un clip por pregunta). El benchmark lo calcula benchmark.js (F3). */
(function () {
  "use strict";
  const CFG = window.AE_CONFIG || {};
  const qs = new URLSearchParams(location.search);
  const TOKEN = qs.get("t") || "";
  const DEMO = !TOKEN || qs.get("demo") === "1";
  const $ = s => document.querySelector(s);
  const el = (t, a = {}, ...h) => { const e = document.createElement(t); for (const k in a) { if (k === "class") e.className = a[k]; else if (k.startsWith("on")) e.addEventListener(k.slice(2), a[k]); else e.setAttribute(k, a[k]); } h.flat().forEach(x => x != null && e.append(x)); return e; };
  const pausa = ms => new Promise(r => setTimeout(r, ms));

  let INST = null, PREGS = [], CAND = {}, AVANCE = {}, CONSENT = null, META = { conversaciones: [], segundos_voz: 0 };
  let ultimoCorte = Promise.resolve(), grabando = false, respondiendo = false, stream = null, grabador = null, conv = null, convIni = 0, sinVoz = false;
  let actual = -1, iniPregunta = 0, relojInt = null, avisoTiempo = false, terminado = false;
  const subidas = { total: 0, hechas: 0, bytes: 0, bytesHechos: 0, errores: [] };

  // ---------- Backend ----------
  async function api(accion, datos = {}) {
    if (DEMO) return { ok: true, demo: true };
    if (!CFG.BACKEND_URL) throw new Error("Falta BACKEND_URL en config.js");
    let ultimo;
    for (let i = 0; i < 3; i++) {
      try {
        const r = await fetch(CFG.BACKEND_URL, { method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" }, body: JSON.stringify({ accion, token: TOKEN, ...datos }) });
        const j = await r.json(); if (!j.ok) throw Object.assign(new Error(j.error || "Error del servidor"), { definitivo: true }); return j;
      } catch (e) { ultimo = e; if (e.definitivo) break; await pausa(1500 * (i + 1)); }
    }
    throw ultimo;
  }
  function mostrar(id) { ["#s-bienvenida", "#s-consent", "#s-prueba", "#s-entrevista", "#s-cierre"].forEach(s => $(s).classList.toggle("oculto", s !== id)); window.scrollTo(0, 0); }
  function aviso(t) { $("#aviso-txt").textContent = t; $("#aviso").classList.remove("oculto"); }

  // ---------- 1. Carga y bienvenida ----------
  async function iniciar() {
    try {
      if (DEMO) {
        const n = (qs.get("inst") || "cfo-video-piloto").replace(/[^a-z0-9_-]/gi, "");
        INST = await (await fetch("instrumentos/" + n + ".json")).json();
        CAND = { nombre: qs.get("n") || "", puesto: INST.puesto || "" };
      } else {
        const j = await api("cargar");
        INST = j.instrumento; AVANCE = (j.meta && j.meta.preguntas) || {}; META = Object.assign(META, j.meta || {});
        CAND = { nombre: (j.participante && j.participante.nombre) || "", puesto: (j.busqueda && j.busqueda.puesto) || INST.puesto || "", modo: j.modo, industria_clave: (j.meta && j.meta.industria_clave) || "dispositivos_medicos" };
        if (j.estado === "terminada") { mostrar("#s-cierre"); $("#cierre-titulo").textContent = "Esta entrevista ya fue enviada"; $("#cierre-texto").textContent = "Gracias. Si necesita una copia o borrar su grabación, escriba a " + CFG.CORREO_PRIVACIDAD + "."; return; }
      }
    } catch (e) { mostrar("#s-bienvenida"); $("#b-puesto").textContent = "No pudimos abrir la entrevista"; $("#b-saludo").textContent = e.message + ". Revise el enlace o escriba a su consultor de AIMS."; $("#b-seguir").classList.add("oculto"); return; }
    INST.secciones.forEach(s => (s.preguntas || []).forEach(p => PREGS.push(Object.assign({}, p, { _sec: s }))));
    const puesto = CAND.puesto || INST.puesto || INST.titulo.replace(/^.*·\s*/, "");
    $("#titulo").textContent = "Entrevista · " + puesto + (DEMO ? " · DEMO" : "");
    $("#b-puesto").textContent = "Entrevista para " + puesto;
    $("#b-saludo").textContent = (CAND.nombre ? "Hola, " + CAND.nombre.split(" ")[0] + ". " : "Hola. ") + "Gracias por su tiempo. Esta es una entrevista grabada que puede hacer cuando le convenga." + (DEMO ? " Está en modo demostración: nada se guarda." : "");
    $("#b-npreg").textContent = PREGS.length; $("#b-dur").textContent = INST.duracion_min || Math.round(PREGS.reduce((a, p) => a + (p.tiempo_seg || 120), 0) / 60) + 3;
    $("#b-seguir").onclick = pedirConsentimiento;
    mostrar("#s-bienvenida");
  }

  // ---------- 2. Consentimiento (C2) ----------
  async function pedirConsentimiento() {
    mostrar("#s-consent");
    const modo = CAND.modo || (qs.get("modo") === "practica" ? "practica" : "busqueda");
    const video = (INST.grabacion && INST.grabacion.video) || "opcional";
    const c = await AIMSConsentimiento.mostrar($("#consent-ui"), { modo, video, cliente: "", puesto: CAND.puesto || INST.puesto || "", politicaUrl: CFG.POLITICA_URL || "" });
    try { await api("consentimiento", c); } catch (e) { aviso("No pudimos guardar su consentimiento: " + e.message + ". Intente de nuevo."); return pedirConsentimiento(); }
    CONSENT = Object.assign({}, c, { grabacion: c.acepta_video ? "video" : "audio" });
    if (!DEMO && CFG.BACKEND_URL) $("#s-prueba").append(el("p", { class: "nota" }, AIMSConsentimiento.botonRetiro(CFG.BACKEND_URL, TOKEN, () => location.reload())));
    prueba();
  }

  // ---------- 3. Prueba de cámara y micrófono ----------
  async function prueba() {
    mostrar("#s-prueba");
    const video = CONSENT.grabacion === "video";
    $("#p-audio-ico").classList.toggle("oculto", video); $("#p-video").classList.toggle("oculto", !video);
    $("#p-empezar").disabled = true; $("#p-estado").textContent = "Pidiendo permiso de " + (video ? "cámara y micrófono" : "micrófono") + "…";
    try {
      if (stream) stream.getTracks().forEach(t => t.stop());
      stream = await navigator.mediaDevices.getUserMedia({
        video: video ? { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: "user" } : false,
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }
      });
    } catch (e) {
      $("#p-estado").textContent = "No pudimos usar " + (video ? "la cámara o el micrófono" : "el micrófono") + ": revise los permisos del navegador y pulse Reintentar. (" + e.name + ")";
      $("#p-reintentar").onclick = prueba; return;
    }
    if (video) $("#p-video").srcObject = stream;
    let escuchado = false; medirNivel(stream, v => { $("#p-nivel").style.width = Math.min(100, v * 250) + "%"; if (v > 0.08 && !escuchado) { escuchado = true; $("#p-estado").textContent = "Le escuchamos bien. Cuando esté listo, empiece."; $("#p-empezar").disabled = false; } });
    $("#p-estado").textContent = "Diga algo en voz alta para probar el micrófono.";
    setTimeout(() => { if (!escuchado) { $("#p-estado").textContent = "No detectamos voz. Si el micrófono es el correcto, puede empezar igual."; $("#p-empezar").disabled = false; } }, 8000);
    $("#p-reintentar").onclick = prueba;
    if (!video) { $("#p-sinvoz").checked = false; $("#p-sinvoz").disabled = true; $("#p-sinvoz").parentNode.title = "Con solo audio, la entrevista se hace con el asistente de voz"; }
    $("#p-empezar").onclick = () => { sinVoz = $("#p-sinvoz").checked || qs.get("voz") === "0"; empezarEntrevista(); };
  }
  function medirNivel(s, cb) {
    try {
      const ac = new (window.AudioContext || window.webkitAudioContext)(), an = ac.createAnalyser(); an.fftSize = 512;
      ac.createMediaStreamSource(s).connect(an); const buf = new Uint8Array(an.fftSize);
      (function bucle() { if (!s.active) return ac.close(); an.getByteTimeDomainData(buf); let m = 0; for (const b of buf) m = Math.max(m, Math.abs(b - 128) / 128); cb(m); requestAnimationFrame(bucle); })();
    } catch (e) { cb(0.1); }
  }

  // ---------- 4. Entrevista ----------
  async function empezarEntrevista() {
    mostrar("#s-entrevista");
    if (CONSENT.grabacion === "video") $("#e-video").srcObject = stream; else $("#e-video").classList.add("oculto");
    grabador = CONSENT.grabacion !== "video" ? null : (DEMO ? grabadorDemo() : AIMSGrabador.crear({ backend: CFG.BACKEND_URL, token: TOKEN, onEstado: estadoGrabador }));
    window.addEventListener("beforeunload", e => { if (!terminado || subidas.hechas < subidas.total) { e.preventDefault(); e.returnValue = ""; } });
    // Retomar: saltar preguntas ya respondidas
    actual = PREGS.findIndex(p => !(AVANCE[p.id] && AVANCE[p.id].fin)) - 1; if (actual < -1) actual = PREGS.length - 1;
    $("#e-listo").onclick = terminoRespuesta; $("#e-responder").onclick = empezarRespuesta;
    if (sinVoz) { $("#e-voz-txt").textContent = "Sin asistente de voz"; $("#e-ayuda").textContent = "Lea la pregunta. Cuando esté listo, pulse «Responder»: ahí empieza la grabación. Al terminar, pulse «Terminé mi respuesta»."; siguientePregunta(); }
    else await conectarVoz();
  }

  function textoCaso(p) { const c = p._sec && p._sec.caso; if (!c) return ""; const ind = (CAND.industria_clave && c.variantes_industria && c.variantes_industria[CAND.industria_clave]) || ""; return c.texto + (ind ? " " + ind : ""); }

  /** Cierra la pregunta abierta (corta su video) y abre la siguiente. Devuelve la pregunta nueva o null si no quedan. */
  async function siguientePregunta() {
    await cerrarPregunta();
    actual++;
    if (actual >= PREGS.length) { finalizar(); return null; }
    const p = PREGS[actual];
    $("#e-num").textContent = "Pregunta " + (actual + 1) + " de " + PREGS.length;
    $("#e-barra").style.width = Math.round(100 * actual / PREGS.length) + "%";
    const caso = textoCaso(p);
    $("#e-texto").innerHTML = ""; if (caso) $("#e-texto").append(el("div", { class: "nota", style: "font-size:16px;margin-bottom:10px" }, el("b", {}, (p._sec.caso.titulo || "Caso") + ". "), caso));
    $("#e-texto").append(el("div", {}, p.texto));
    $("#e-sug").textContent = p.tiempo_seg ? "· sugerido " + Math.round(p.tiempo_seg / 60 * 2) / 2 + " min" : "";
    iniPregunta = Date.now(); avisoTiempo = false;
    clearInterval(relojInt); relojInt = setInterval(reloj, 1000); reloj();
    // Pedido de Roberto (19-dic-2026): no se graba mientras la IA lee; el clip empieza con «Responder».
    respondiendo = false; estadoRec(false); botones("responder");
    AVANCE[p.id] = { inicio: new Date().toISOString(), t_conv_ini: conv ? Math.round((Date.now() - convIni) / 1000) : null, conv: conv && conv._id || null };
    return p;
  }
  async function cerrarPregunta() {
    if (actual < 0 || actual >= PREGS.length) return;
    const p = PREGS[actual]; if (!AVANCE[p.id] || AVANCE[p.id].fin) return;
    clearInterval(relojInt); estadoRec(false); botones(null);
    AVANCE[p.id].fin = new Date().toISOString(); AVANCE[p.id].seg = Math.round((Date.now() - iniPregunta) / 1000);
    if (!AVANCE[p.id].resp_ini) AVANCE[p.id].sin_grabar = true;
    if (grabador && grabando && respondiendo) { subidas.total++; ultimoCorte = grabador.cortar(p.id).catch(() => {}); }   // la subida sigue en segundo plano
    respondiendo = false;
    guardar(false).catch(() => {});
  }
  function reloj() {
    const s = Math.floor((Date.now() - iniPregunta) / 1000), p = PREGS[actual];
    $("#e-reloj").textContent = String(Math.floor(s / 60)).padStart(2, "0") + ":" + String(s % 60).padStart(2, "0");
    if (p && p.tiempo_seg && s > p.tiempo_seg + 30 && !avisoTiempo) {
      avisoTiempo = true; $("#e-ayuda").textContent = "Pasó el tiempo sugerido. Puede ir cerrando su idea.";
      if (conv) conv.sendContextualUpdate("El candidato superó el tiempo sugerido de la pregunta " + p.id + ". Cuando haga una pausa, invítalo con amabilidad a cerrar la idea. No lo interrumpas a mitad de frase.");
    }
  }
  /** «Responder»: empieza el clip de esta pregunta. Lo grabado mientras la IA leía se descarta. */
  async function empezarRespuesta() {
    const p = PREGS[actual]; if (!p || respondiendo) return;
    botones(null);
    if (grabador) {
      try { if (!grabando) { await grabador.iniciar(stream); grabando = true; } else await grabador.descartar(); }
      catch (e) { grabador = null; $("#e-ayuda").textContent = e.message; }
    }
    respondiendo = true; estadoRec(!!grabador); botones("listo");
    iniPregunta = Date.now(); avisoTiempo = false; clearInterval(relojInt); relojInt = setInterval(reloj, 1000); reloj();
    AVANCE[p.id].resp_ini = new Date().toISOString();
    if (conv) { try { conv.sendContextualUpdate("El candidato pulsó «Responder» en la pregunta " + p.id + " y está grabando su respuesta. No hables ni lo interrumpas hasta que pulse «Terminé mi respuesta» o te hable directamente."); } catch (e) {} }
  }
  function botones(cual) {
    $("#e-responder").classList.toggle("oculto", cual === "listo"); $("#e-responder").disabled = cual !== "responder";
    $("#e-listo").classList.toggle("oculto", cual !== "listo"); $("#e-listo").disabled = cual !== "listo";
  }
  /** «Terminé»: cierra el clip ya. Con voz, el botón «Responder» vuelve por si el asistente hace su única repregunta
      (esa respuesta queda en otro clip de la misma pregunta); si no, el asistente pasa a la siguiente. */
  function terminoRespuesta() {
    botones(null);
    const p = PREGS[actual];
    if (p && respondiendo) {
      if (grabador && grabando) { subidas.total++; ultimoCorte = grabador.cortar(p.id).catch(() => {}); }
      respondiendo = false; estadoRec(false); clearInterval(relojInt);
      if (conv) { botones("responder"); relojInt = null; }
    }
    if (conv) { try { conv.sendUserMessage("(El candidato pulsó «Terminé mi respuesta» en la pregunta " + PREGS[actual].id + ".)"); } catch (e) { siguientePregunta(); } }
    else siguientePregunta();
  }
  function estadoRec(on) { $("#e-rec").className = "punto" + (on ? " rec" : ""); $("#e-rec-txt").textContent = on ? (CONSENT.grabacion === "video" ? "Grabando video" : "Grabando audio") : "En pausa"; }

  // ---------- Asistente de voz (ElevenLabs) ----------
  async function cargarSDK() {
    if (window.ElevenLabsClient) return;
    await new Promise((ok, mal) => { const s = document.createElement("script"); s.src = CFG.SDK_URL; s.onload = ok; s.onerror = () => mal(new Error("No cargó el asistente de voz")); document.head.append(s); });
  }
  const herramientas = {
    siguiente_pregunta: async () => {
      const p = await siguientePregunta();
      if (!p) return "No quedan preguntas. Agradece en una frase, di que AIMS revisará la entrevista y que una persona le contactará, y llama a terminar_entrevista.";
      return JSON.stringify({ numero: actual + 1, de: PREGS.length, id: p.id, texto: p.texto, cierre: p._sec.evalua === false, caso: textoCaso(p) || null, repregunta_permitida: (p.repreguntas || [])[0] || null, tiempo_sugerido_seg: p.tiempo_seg || null, ultima: actual === PREGS.length - 1 });
    },
    terminar_entrevista: async () => { setTimeout(() => { if (conv) conv.endSession(); }, 4000); if (!terminado) finalizar(); return "ok"; }
  };
  async function conectarVoz() {
    estadoVoz("Conectando con el asistente…", "");
    try {
      await cargarSDK();
      let origen;
      if (!DEMO) { const j = await api("sesion", { agente: CFG.AGENT_ID }); origen = { signedUrl: j.signed_url }; }
      else { if (!CFG.AGENT_ID) throw new Error("falta AGENT_ID para la demo"); origen = { agentId: CFG.AGENT_ID }; }
      conv = await ElevenLabsClient.Conversation.startSession({
        ...origen,
        clientTools: herramientas,
        dynamicVariables: {
          candidato: CAND.nombre || "", saludo_nombre: CAND.nombre ? ", " + CAND.nombre.split(" ")[0] : "", puesto: CAND.puesto || INST.puesto || "", n_preguntas: String(PREGS.length),
          retomando: actual >= 0 ? "sí" : "no", ya_respondidas: String(actual + 1), intro: introHablada(), duracion_min: String(duracionMin())
        },
        onConnect: ({ conversationId }) => { conv && (conv._id = conversationId); convIni = Date.now(); estadoVoz("Asistente conectado", "on"); META.conversaciones.push(conversationId); guardar(false).catch(() => {}); },
        onDisconnect: () => { conv = null; if (!terminado) { estadoVoz("El asistente se desconectó", ""); $("#e-ayuda").textContent = "El asistente se desconectó. Puede seguir con las preguntas en pantalla: pulse «Responder», conteste y pulse «Terminé mi respuesta»."; if (actual < 0) siguientePregunta(); else botones(respondiendo ? "listo" : "responder"); } },
        onModeChange: m => estadoVoz(m.mode === "speaking" ? "El asistente habla" : "El asistente le escucha", m.mode === "speaking" ? "habla" : "on"),
        onError: e => console.warn("voz", e)
      });
    } catch (e) {
      estadoVoz("Sin asistente de voz", "");
      $("#e-ayuda").textContent = "No pudimos conectar el asistente de voz (" + e.message + "). Siga con las preguntas en pantalla: pulse «Responder», conteste y pulse «Terminé mi respuesta».";
      conv = null; siguientePregunta();
    }
  }
  function duracionMin() { return INST.duracion_min || Math.round(PREGS.reduce((a, p) => a + (p.tiempo_seg || 120), 0) / 60) + 3; }
  /** Bienvenida hablada (primer mensaje del agente). Pedido de Roberto, 19-dic-2026: intro mejor y aviso de cuántas preguntas son. */
  function introHablada() {
    const nom = CAND.nombre ? ", " + CAND.nombre.split(" ")[0] : "", n = PREGS.length, puesto = CAND.puesto || INST.puesto || "este puesto";
    if (actual >= 0) return "Hola de nuevo" + nom + ". Retomamos donde quedamos: lleva " + (actual + 1) + " de " + n + " preguntas respondidas. ¿Seguimos?";
    return "Hola" + nom + ", bienvenido y gracias por su tiempo. Soy el asistente virtual de AIMS International, una inteligencia artificial, y le acompañaré en esta entrevista para el puesto de " + puesto + ". " +
      "Son " + n + " preguntas y toma unos " + duracionMin() + " minutos. Yo le leo cada pregunta, que también verá en pantalla. Cuando esté listo para contestar, pulse el botón «Responder»: solo ahí empieza la grabación de su respuesta. " +
      "Al terminar, pulse «Terminé mi respuesta». Si quiere que repita una pregunta, solo pídamelo. Al final tendrá un espacio para sus inquietudes. " +
      "Yo no califico sus respuestas: las revisa una persona de AIMS. ¿Le parece si empezamos?";
  }
  function estadoVoz(t, c) { $("#e-voz-txt").textContent = t; $("#e-voz").className = "punto " + c; }

  // ---------- Grabación (C3 de F0) ----------
  function grabadorDemo() {   // En demo no se sube nada: simula la cola para probar el flujo.
    return { async iniciar() {}, async descartar() {}, async cortar(id) { await pausa(300); subidas.hechas++; progresoSubida(); return "demo"; }, async terminar(id) { if (id) { subidas.total++; subidas.hechas++; } progresoSubida(); if (stream) stream.getTracks().forEach(t => t.stop()); return { subidos: subidas.hechas, fallidos: 0 }; } };
  }
  function estadoGrabador(e) {
    if (e.tipo === "subido") { subidas.hechas++; subidas.bytesHechos += e.bytes || 0; }
    if (e.tipo === "error") { subidas.hechas++; subidas.errores.push(e.pregunta + ": " + e.mensaje); }
    if (e.tipo === "tope") $("#e-ayuda").textContent = "Esta respuesta ya es larga. Cuando pueda, cierre la idea.";
    progresoSubida();
  }
  async function guardar(terminar) {
    if (conv && convIni) { /* el tiempo de voz se suma al cerrar */ }
    META.preguntas = AVANCE; META.industria_clave = CAND.industria_clave;
    return api("guardar", { respuestas: Object.fromEntries(Object.keys(AVANCE).filter(k => AVANCE[k].fin).map(k => [k, "respondida"])), meta: META, terminar: !!terminar });
  }
  function progresoSubida() {
    const t = subidas.total ? subidas.hechas + " de " + subidas.total + " respuestas guardadas" : "";
    $("#e-subidas").textContent = t + (subidas.errores.length ? " · " + subidas.errores.length + " con error" : "");
    if (subidas.total) $("#c-barra").style.width = Math.round(100 * subidas.hechas / subidas.total) + "%";
  }

  // ---------- 5. Cierre y resultado ----------
  async function finalizar() {
    if (terminado) return; terminado = true;
    await cerrarPregunta();
    clearInterval(relojInt);
    mostrar("#s-cierre"); progresoSubida();
    if (conv && convIni) META.segundos_voz = (META.segundos_voz || 0) + Math.round((Date.now() - convIni) / 1000);
    if (grabador && grabando) { await ultimoCorte; try { await grabador.terminar(); } catch (e) {} }   // cerrarPregunta ya cortó la última respuesta; sin id descarta el tramo que sigue
    if (stream) stream.getTracks().forEach(t => t.stop());
    if (conv) setTimeout(() => conv && conv.endSession(), 3000);
    if (subidas.errores.length) {
      $("#cierre-titulo").textContent = "Algunas respuestas no se guardaron";
      $("#cierre-texto").textContent = "No se pudieron subir: " + subidas.errores.join("; ") + ". Su consultor de AIMS le contactará para repetirlas. Disculpe la molestia.";
      guardar(true).catch(() => {});
      return;
    }
    try { await guardar(true); } catch (e) {}
    $("#cierre-titulo").textContent = "Gracias, su entrevista quedó registrada";
    $("#cierre-texto").textContent = DEMO ? "Demo terminada: en modo demostración no se guarda nada." : "Una persona de AIMS International revisará sus respuestas y le contactará. Si desea una copia o borrar su grabación, escriba a " + CFG.CORREO_PRIVACIDAD + ".";
    $("#c-barra").parentNode.classList.add("oculto");
    mostrarResultado();
  }
  /* Resultado (F3). Reglas de Roberto (19-dic-2026): en «busqueda» el candidato ve al instante solo fortalezas y áreas con cita,
     sin porcentaje, banda ni barras; el porcentaje lo valida un consultor en máx. 48 h. En «practica» (outplacement) ve todo.
     Los números salen del motor determinista AIMSBenchmark; la IA solo da puntaje 1–10 y cita por factor. */
  async function mostrarResultado() {
    const modo = qs.get("modo") === "practica" ? "practica" : (CAND.modo || INST.modo_resultado || "busqueda");
    const box = $("#resultado");
    if (window.AIMSResultado && AIMSResultado.mostrar) return AIMSResultado.mostrar(box, { api, token: TOKEN, demo: DEMO, modo, instrumento: INST });
    if (DEMO || !window.AIMSBenchmark) return;
    box.append(el("p", { class: "nota", id: "r-espera" }, "Estamos preparando sus fortalezas y áreas para profundizar. Toma unos minutos; puede esperar aquí."));
    for (let i = 0; i < 18; i++) {
      await pausa(CFG.SONDEO_MS || 10000);
      let r; try { r = await api("resultado"); } catch (e) { continue; }
      if (r.estado !== "listo" || !r.evaluacion) continue;
      let a; try { a = AIMSBenchmark.ajustePerfil(INST, r.evaluacion); } catch (e) { break; }
      box.innerHTML = "";
      const item = (f, conBrecha) => el("li", {}, el("b", {}, f.nombre), conBrecha && f.brecha ? " · a " + f.brecha + " punto" + (f.brecha === 1 ? "" : "s") + " del perfil" : "", (f.citas || [])[0] ? el("div", { class: "cita" }, "«" + String(f.citas[0]).replace(/^«|»$/g, "") + "»") : "");
      box.append(el("h2", {}, "Sus fortalezas y áreas para profundizar"));
      if (modo === "practica" && a.mostrable) {
        const pool = r.pool ? AIMSBenchmark.posicionPool(a.ajuste, r.pool) : null;
        box.append(el("p", {}, "Cumple el ", el("b", {}, a.ajuste + " %"), " de lo que pide el perfil, con evidencia en el " + a.cobertura + " % de los factores." + (pool && pool.mostrable ? " " + pool.banda + " de " + pool.n + " personas que hicieron esta misma entrevista." : "")));
      } else if (modo === "busqueda") box.append(el("p", { class: "pendiente" }, "Su porcentaje de ajuste lo valida una persona de AIMS y le llega en un máximo de 48 horas."));
      box.append(el("h3", {}, "Fortalezas"), el("ul", { class: "lista" }, a.fortalezas.length ? a.fortalezas.map(f => item(f, false)) : el("li", {}, "Las verá su consultor con usted.")));
      box.append(el("h3", {}, "Áreas para profundizar"), el("ul", { class: "lista" }, a.areas.length ? a.areas.map(f => item(f, modo === "practica")) : el("li", {}, "Ninguna destacada.")));
      if (modo === "practica") box.append(el("h3", {}, "Por factor"), ...a.factores.map(f => el("div", { class: "res-fact" }, el("div", {}, f.nombre, el("div", { class: "b" }, el("div", { style: "width:" + ((f.puntaje || 0) * 10) + "%" }))), el("div", {}, f.puntaje == null ? "s/e" : f.puntaje + "/10"))));
      box.append(el("p", { class: "legal" }, "Lo preparó un asistente de IA a partir de lo que usted dijo (no de su imagen, acento ni gestos), con la frase que sustenta cada punto. Es una recomendación: decide una persona de AIMS International."));
      return;
    }
    const e = $("#r-espera"); if (e) e.textContent = "Su resultado estará listo en unos minutos; se lo hará llegar su consultor de AIMS.";
  }

  iniciar();
})();
