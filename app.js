/* AIMS International · Market Outlook conversado (prototipo v0.1)
   El agente de voz llena el cuestionario en vivo mediante herramientas de cliente (client tools)
   del SDK de ElevenLabs. El entrevistado puede corregir a mano; el agente recibe la corrección
   como actualización de contexto. El avance se guarda en el backend (Apps Script de AIMS). */
(function () {
  "use strict";
  const CFG = window.MO_CONFIG || {};
  const qs = new URLSearchParams(location.search);
  const TOKEN = qs.get("t") || "";
  const DEMO = !TOKEN || qs.get("demo") === "1";
  const LS = "aims-mo-voz:v02:" + (TOKEN || "demo") + (qs.get("inst") ? ":" + qs.get("inst") : "");
  const RUTA_INST = (qs.get("inst") ? "instrumento_" + qs.get("inst").replace(/[^a-z_-]/g, "") + ".json" : "instrumento.json") + "?v=" + Date.now();

  let INST = null;            // instrumento
  let IDX = {};               // id -> {preg, seccion}
  let R = {};                 // respuestas: id -> valor | {fila:{col:valor}}
  let FUENTE = {};            // id o id|fila|col -> "voz" | "mano"
  let NOTAS = {};             // id -> nota del agente
  let META = { conversaciones: [], segundos_voz: 0, seccion: null, entrevistado: "", empresa: "" };
  let conv = null, relojIni = 0, relojInt = null, sucio = false, guardando = false;

  const $ = (s, r = document) => r.querySelector(s);
  const el = (t, a = {}, ...h) => { const e = document.createElement(t); for (const k in a) { if (k === "class") e.className = a[k]; else if (k.startsWith("on")) e.addEventListener(k.slice(2), a[k]); else e.setAttribute(k, a[k]); } h.flat().forEach(x => x != null && e.append(x)); return e; };

  // ---------- Backend ----------
  async function api(accion, datos = {}) {
    if (!CFG.BACKEND_URL) throw new Error("Sin backend configurado");
    const r = await fetch(CFG.BACKEND_URL, { method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" }, body: JSON.stringify({ accion, token: TOKEN, ...datos }) });
    const j = await r.json(); if (!j.ok) throw new Error(j.error || "Error del servidor"); return j;
  }


  // ---------- Saludo y resumen para retomar ----------
  function resumenAvance() {
    const hechas = [], parciales = []; let siguiente = null;
    INST.secciones.forEach(s => {
      const vis = s.preguntas.filter(p => !p.complemento_de && visible(p)), tot = vis.length, ok = vis.filter(p => respondida(p)).length;
      if (tot && ok === tot) hechas.push(s.titulo); else if (ok) parciales.push(s.titulo);
      if (!siguiente) { const p = s.preguntas.find(p => !p.complemento_de && estadoPreg(p) !== "ok" && !marcada(p.id)); if (p) siguiente = { s, p }; }
    });
    if (!hechas.length && !parciales.length) return "";
    const corto = t => t.length > 90 ? t.slice(0, 87).replace(/\s+\S*$/, "") + "…" : t;
    let txt = hechas.length ? "Ya completamos " + hechas.join(", ") + "." : "";
    if (parciales.length) txt += (txt ? " " : "") + "Avanzamos en " + parciales.join(", ") + ".";
    if (siguiente) txt += " Nos quedamos en " + siguiente.s.titulo + ", en la pregunta: " + corto(siguiente.p.texto).replace(/[^.?!…]$/, "$&.");
    const m = Object.keys(META.pendientes || {}).filter(id => IDX[id]);
    if (m.length) txt += ` Además quedaron pendientes para después: ${m.slice(0, 4).map(id => corto(IDX[id].p.texto)).join("; ")}${m.length > 4 ? " y " + (m.length - 4) + " más" : ""}.`;
    return txt;
  }
  // Resumen al pausar o terminar: qué falta y desde qué pregunta se retoma
  function resumenPendientes() {
    const corto = t => t.length > 80 ? t.slice(0, 77).replace(/\s+\S*$/, "") + "…" : t;
    const sinResp = [], aMedias = [], marcadas = []; let siguiente = null;
    INST.secciones.forEach(s => s.preguntas.filter(p => !p.complemento_de).forEach(p => {
      const e = estadoPreg(p); if (e === "ok" || e === "oculta") return;
      if (marcada(p.id)) marcadas.push(p); else if (e === "parcial") aMedias.push(p); else sinResp.push(p);
      if (!siguiente && !marcada(p.id)) siguiente = { s, p };
    }));
    const secs = [...new Set(sinResp.map(p => IDX[p.id].s.titulo))];
    const lineas = [];
    if (!sinResp.length && !aMedias.length && !marcadas.length) return { texto: "No queda nada pendiente: el cuestionario está completo.", lineas: ["Cuestionario completo."], siguiente: null };
    if (sinResp.length) lineas.push(`${sinResp.length} preguntas sin responder, en ${secs.length > 3 ? secs.slice(0, 3).join(", ") + " y " + (secs.length - 3) + " secciones más" : secs.join(", ")}.`);
    if (aMedias.length) lineas.push(`${aMedias.length} a medias: ${aMedias.slice(0, 4).map(p => p.id + " (" + corto(p.texto) + ")").join("; ")}${aMedias.length > 4 ? "…" : ""}.`);
    if (marcadas.length) lineas.push(`Dejó para después: ${marcadas.map(p => p.id + " (" + corto(p.texto) + ")").join("; ")}.`);
    if (siguiente) lineas.push(`Retomaremos en ${siguiente.p.id}, ${siguiente.s.titulo}: ${corto(siguiente.p.texto).replace(/[^.?!…]$/, "$&.")}`);
    else if (marcadas.length) lineas.push(`Retomaremos con las que dejó para después, empezando por ${marcadas[0].id}.`);
    return { texto: lineas.join(" "), lineas, siguiente: siguiente ? siguiente.p.id : marcadas.length ? marcadas[0].id : null };
  }
  function mostrarResumenPantalla() {
    const r = resumenPendientes(), f = $("#formulario"); if (!f) return;
    const viejo = $("#resumen-pend"); if (viejo) viejo.remove();
    f.prepend(el("div", { class: "resumen-pend", id: "resumen-pend" }, el("b", {}, "Lo que queda pendiente"), ...r.lineas.map(l => el("div", {}, l))));
    f.scrollTop = 0; window.scrollTo(0, 0);
  }
  function saludo() {
    const n = (META.entrevistado || "").trim(), r = resumenAvance();
    if (r) return `Hola${n ? ", " + n : ""}, ¿cómo está? Qué bueno que seguimos. ${r} ¿Retomamos desde ahí?`;
    if (n) return `Hola, ${n}, ¿cómo está? Soy Roberto Aguirre, el asistente virtual de AIMS International. Mientras conversamos voy llenando el formulario que ve en pantalla, y lo puede corregir cuando quiera. ¿Empezamos?`;
    return "Hola, ¿qué tal? Soy Roberto Aguirre, el asistente virtual de AIMS International. Antes de empezar, ¿cómo se llama?";
  }

  // ---------- Migración entre versiones del instrumento ----------
  // Una entrevista empezada con otra versión conserva sus respuestas: los ids se cambian con la tabla del instrumento
  // y lo que ya no encaja en la pregunta nueva pasa a «Respuesta anterior» en la nota, sin perderse.
  function migrar() {
    const desde = META.version_inst || "0.2", mapa = (INST.migraciones || {})[desde];
    if (desde === INST.version) return;
    if (mapa) {
      const ren = id => mapa[id] || id, renK = k => { const [id, ...r] = k.split("|"); return [ren(id), ...r].join("|"); };
      const re = (o, f) => Object.fromEntries(Object.entries(o || {}).map(([k, v]) => [f(k), v]));
      R = re(R, ren); NOTAS = re(NOTAS, ren); FUENTE = re(FUENTE, renK); if (META.pendientes) META.pendientes = re(META.pendientes, ren);
      if (META.seccion && !INST.secciones.some(s => s.id === META.seccion)) META.seccion = null;
    }
    const anota = (id, t) => { NOTAS[id] = (NOTAS[id] ? NOTAS[id] + " · " : "") + "Respuesta anterior: " + t; };
    Object.keys(R).forEach(id => {
      const info = IDX[id]; if (!info) return; const p = info.p, v = R[id];
      if (p.tipo === "multiple" && !Array.isArray(v)) { if (!vacioV(v)) anota(id, v); delete R[id]; }
      else if (p.tipo === "unica" && (Array.isArray(v) || (v && !p.opciones.includes(v)))) { anota(id, [].concat(v).join("; ")); delete R[id]; }
      else if (p.tipo === "rejilla" && v && typeof v === "object") Object.keys(v).forEach(f => p.columnas.forEach(c => {
        const x = v[f] && v[f][c.id]; if (vacioV(x) || !c.opciones) return;
        const malo = c.tipo === "multi" ? !Array.isArray(x) || x.some(o => !c.opciones.includes(o)) : !c.opciones.includes(x);
        if (malo) { anota(id, f + ": " + [].concat(x).join("; ")); delete v[f][c.id]; }
      }));
    });
    META.version_inst = INST.version; sucio = true;
  }

  // ---------- Carga ----------
  async function iniciar() {
    try {
      if (!DEMO && CFG.BACKEND_URL) {
        const j = await api("cargar");
        INST = j.instrumento;
        // La página publicada manda: si su instrumento es el mismo estudio, se usa esa versión (evita copias viejas en la hoja)
        try { const web = await (await fetch(RUTA_INST)).json(); if (web && INST && web.id === INST.id) INST = web; } catch (e) { }
        Object.assign(META, j.meta || {}); R = j.respuestas || {}; FUENTE = j.fuente || {}; NOTAS = j.notas || {};
      } else {
        INST = await (await fetch(RUTA_INST)).json();
        const g = JSON.parse(localStorage.getItem(LS) || "null"); if (g) { R = g.R || {}; FUENTE = g.FUENTE || {}; NOTAS = g.NOTAS || {}; Object.assign(META, g.META || {}); }
      }
      if (qs.get("n")) META.entrevistado = qs.get("n").slice(0, 60);
    } catch (e) { return mostrarAviso("No pudimos abrir la entrevista: " + e.message + ". Verifique el enlace."); }
    INST.secciones.forEach(s => s.preguntas.forEach(p => IDX[p.id] = { p, s }));
    migrar();
    $("#titulo").textContent = INST.titulo + (DEMO ? " · DEMO" : "");
    $("#b-titulo").textContent = INST.titulo; $("#b-aviso").textContent = INST.aviso; $("#b-duracion").textContent = INST.duracion_min;
    if (Object.keys(R).length) return abrirApp();
    $("#bienvenida").classList.remove("oculto");
    $("#b-consent").onchange = e => $("#b-voz").disabled = !e.target.checked;
    $("#b-voz").onclick = () => { abrirApp(); iniciarVoz(); };
    $("#b-texto").onclick = () => abrirApp();
  }

  function abrirApp() {
    $("#bienvenida").classList.add("oculto"); $("#app").classList.remove("oculto");
    renderNav(); irASeccion(META.seccion || INST.secciones[0].id); actualizarAvance();
    const medir = () => { const v = $(".voz"), t = $(".top"); document.documentElement.style.setProperty("--hvoz", (v ? v.offsetHeight : 52) + "px"); document.documentElement.style.setProperty("--htop", (t ? t.offsetHeight : 46) + "px"); };
    medir(); window.addEventListener("resize", medir); setTimeout(medir, 300);
    $("#voz-iniciar").onclick = () => conv ? pausarVoz() : iniciarVoz();
    $("#voz-pausar").onclick = pausarVoz;
    setInterval(() => sucio && guardar(), CFG.AUTOSAVE_MS || 4000);
    window.addEventListener("beforeunload", e => { if (sucio) { guardar(); e.preventDefault(); } });
  }

  // ---------- Formulario ----------
  function renderNav() {
    const n = $("#secciones"); n.innerHTML = "";
    INST.secciones.forEach(s => n.append(el("a", { href: "#", "data-s": s.id, title: s.titulo, onclick: e => { e.preventDefault(); irASeccion(s.id, true); } },
      el("span", { class: "num" }, s.id), el("span", { class: "t" }, s.titulo), el("span", { class: "der" }, el("small", {}, ""), s.eje ? el("b", { class: "eje" }, s.eje) : null))));
  }
  function irASeccion(id, porMano) {
    const s = INST.secciones.find(x => x.id === id); if (!s) return false;
    META.seccion = id; document.querySelectorAll("#secciones a").forEach(a => a.classList.toggle("activa", a.dataset.s === id));
    const f = $("#formulario"); f.innerHTML = "";
    f.append(el("h2", {}, "Sección " + s.id + ". " + s.titulo), el("div", { class: "obj" }, s.objetivo || ""),
      el("div", { class: "codigo" }, ...[["var(--naranja)", "Sin responder"], ["var(--negro)", "Parcial o pendiente"], ["var(--gris-ok)", "Completa"]].map(([c, t]) => el("span", {}, el("i", { style: "background:" + c }), t))));
    f.append(el("div", { class: "arana-movil", "data-arana": "1" }));
    s.preguntas.forEach(p => { if (visible(p)) f.append(renderPreg(p)); });
    dibujarArana();
    f.scrollTop = 0;
    const act = document.querySelector("#secciones a.activa"), nav = $("#secciones");
    if (act && nav.scrollWidth > nav.clientWidth) nav.scrollLeft = act.offsetLeft - nav.clientWidth / 2 + act.offsetWidth / 2;
    if (porMano) window.scrollTo(0, 0);
    if (porMano && conv) conv.sendContextualUpdate("El entrevistado abrió en pantalla la sección " + s.id + " (" + s.titulo + ").");
    return true;
  }
  function renderPreg(p) {
    const box = el("div", { class: "preg", id: "q-" + p.id });
    box.append(el("div", { class: "et" }, p.complemento_de ? el("span", { class: "id amp" }, "Ampliación") : el("span", { class: "id" }, p.id), p.texto));
    if (p.complemento_de) box.classList.add("ampl");
    const v = R[p.id];
    const cambia = val => { setValor(p.id, val, "mano"); };
    if (p.tipo === "unica" || p.tipo === "multiple") {
      const ops = el("div", { class: "ops" });
      p.opciones.forEach(o => {
        const inp = el("input", { type: p.tipo === "unica" ? "radio" : "checkbox", name: "n-" + p.id, value: o });
        inp.checked = p.tipo === "unica" ? v === o : Array.isArray(v) && v.includes(o);
        inp.onchange = () => cambia(p.tipo === "unica" ? o : [...ops.querySelectorAll("input:checked")].map(i => i.value));
        ops.append(el("label", {}, inp, o));
      });
      box.append(ops);
    } else if (p.tipo === "abierta") {
      const t = el("textarea", {}); t.value = v || ""; t.onchange = () => cambia(t.value); box.append(t);
    } else if (p.tipo === "numero") {
      const t = el("input", { type: "number" }); t.value = v ?? ""; t.onchange = () => cambia(t.value === "" ? null : Number(t.value)); box.append(t);
    } else if (p.tipo === "rejilla") {
      const unaCol = p.columnas.length === 1, c0 = p.columnas[0];
      // Matriz (como en Zoho): una columna de opciones → cada opción es una columna para marcar por rol
      const matriz = unaCol && (c0.tipo === "opcion" || c0.tipo === "multi");
      if (matriz) box.append(el("div", { class: "leyenda" }, el("span", { class: "leyenda-t" }, c0.tipo === "multi" ? "Puede marcar varias por rol" : "Marque una por rol")));
      const tb = el("table", { class: "rej" + (unaCol && !matriz ? " una" : "") + (matriz ? " matriz" + (c0.opciones.length > 8 ? " densa" : "") : "") });
      if (matriz) tb.append(el("tr", {}, el("th", {}, ""), ...c0.opciones.map(o => el("th", {}, o))));
      else if (!unaCol) {
        // Encabezado agrupado: «Año 1 … Año 21» se muestra como «Año» una vez y debajo solo el número
        const g = p.columnas.map(c => /^(.*\S)\s+(\d+)$/.exec(c.etiqueta)), pref = g[0] && g[0][1];
        if (g.every(x => x && x[1] === pref)) {
          tb.classList.add("agrupada");
          tb.append(el("tr", {}, el("th", { rowspan: "2" }, ""), el("th", { colspan: String(p.columnas.length), class: "grupo" }, pref)),
            el("tr", {}, ...g.map(x => el("th", { class: "num" }, x[2]))));
        } else tb.append(el("tr", {}, el("th", {}, ""), ...p.columnas.map(c => el("th", {}, c.etiqueta))));
      }
      const marcas = (fila, c, val, tipo) => c.opciones.map(o => {
        const inp = el("input", { type: tipo === "multi" ? "checkbox" : "radio", name: "r-" + p.id + "-" + fila + "-" + c.id, value: o });
        inp.checked = tipo === "multi" ? Array.isArray(val) && val.includes(o) : val === o;
        inp.onchange = () => {
          const grupo = [...document.getElementsByName(inp.name)];
          setCelda(p.id, fila, c.id, tipo === "multi" ? grupo.filter(i => i.checked).map(i => i.value) : o, "mano");
        };
        return inp;
      });
      p.filas.forEach(fila => {
        if (filaEstado(p, fila)) return;   // rol inexistente o sin el beneficio: no se muestra
        const tr = el("tr", {}, el("td", {}, fila));
        if (matriz) {
          const val = (v && v[fila] && v[fila][c0.id]) ?? "";
          marcas(fila, c0, val, c0.tipo).forEach(inp => tr.append(el("td", { class: "mc" }, inp)));
          tb.append(tr); return;
        }
        p.columnas.forEach(c => {
          const val = (v && v[fila] && v[fila][c.id]) ?? "";
          let inp;
          if (c.tipo === "multi" || (c.tipo === "opcion" && c.opciones.length <= 8)) inp = el("div", { class: "casillas" }, ...marcas(fila, c, val, c.tipo).map(i => el("label", {}, i, i.value)));
          else if (c.tipo === "casilla") { inp = el("input", { type: "checkbox", class: "solo" }); inp.checked = val === true; inp.onchange = () => setCelda(p.id, fila, c.id, inp.checked ? true : "", "mano"); }
          else if (c.tipo === "opcion") { inp = el("select", {}, el("option", { value: "" }, ""), ...c.opciones.map(o => el("option", { value: o }, o))); inp.value = val; inp.onchange = () => setCelda(p.id, fila, c.id, inp.value, "mano"); }
          else { inp = el("input", { type: c.tipo === "numero" ? "number" : "text", placeholder: c.ayuda || "" }); inp.value = val; inp.onchange = () => setCelda(p.id, fila, c.id, c.tipo === "numero" && inp.value !== "" ? Number(inp.value) : inp.value, "mano"); }
          tr.append(el("td", { id: celdaId(p.id, fila, c.id) }, inp));
        });
        tb.append(tr);
      });
      box.append(el("div", { class: "rejwrap" }, tb));
    }
    if (NOTAS[p.id]) box.append(el("div", { class: "nota" }, "Nota del asistente: " + NOTAS[p.id]));
    const est = estadoPreg(p); if (est !== "vacia") box.classList.add(est);
    if (est === "parcial" && marcada(p.id)) box.querySelector(".et").append(el("span", { class: "pend" }, "Pendiente"));
    return box;
  }
  const celdaId = (id, fila, col) => "c-" + id + "-" + btoa(unescape(encodeURIComponent(fila))).replace(/=/g, "") + "-" + col;
  // ---------- Reglas del instrumento ----------
  const NA_RE = /^(no aplica|no se da|no tiene|no hay|n\/a)/i;
  const ROLES_ID = () => INST.roles_pregunta || "P02";
  function rolesOrg() { const v = R[ROLES_ID()]; return Array.isArray(v) && v.length ? v : null; }
  function rolesCatalogo() { return (IDX[ROLES_ID()] && IDX[ROLES_ID()].p.opciones) || []; }
  // null = fila habilitada; "oculta" = rol que la organización no tiene; otro texto = no aplica por una pregunta base
  function filaEstado(p, fila) {
    const org = rolesOrg();
    const rolBase = (INST.roles_equivalentes || {})[fila] || fila;   // «Sr Engineers» sigue a «Engineers»
    if (org && rolesCatalogo().includes(rolBase) && !org.includes(rolBase)) return "oculta";
    const d = p.depende_de; if (!d) return null;
    const bv = R[d.id] && R[d.id][fila] && R[d.id][fila].valor;
    const vacio = bv == null || bv === "" || (Array.isArray(bv) && !bv.length);
    if (d.solo_si_no_aplica) return !vacio && (Array.isArray(bv) ? bv : [bv]).every(x => NA_RE.test(String(x))) ? null : "oculta";
    if (vacio) return null;
    const vals = (Array.isArray(bv) ? bv : [bv]).map(x => String(x).toLowerCase());
    const extra = (d.no_aplica || []).map(x => x.toLowerCase());
    if (d.requiere) return vals.some(x => x.includes(d.requiere.toLowerCase())) ? null : "No aplica según " + d.id;
    return vals.every(x => NA_RE.test(x) || extra.includes(x)) ? "No aplica según " + d.id : null;
  }
  const filasActivas = p => p.filas.filter(f => !filaEstado(p, f));
  const vacioV = x => x == null || x === "" || (Array.isArray(x) && !x.length);
  // Una pregunta se oculta si: es ampliación o subpregunta de una oculta; es rejilla sin roles activos (ya contestada la base);
  // o su regla «mostrar_si» no se cumple con la base ya contestada. Mientras la base no se conteste, se muestra.
  function visible(p) {
    const madre = p.complemento_de || p.subpregunta_de;
    if (madre && IDX[madre] && !visible(IDX[madre].p)) return false;
    if (p.depende_de && IDX[p.depende_de.id] && !visible(IDX[p.depende_de.id].p)) return false;
    if (p.tipo === "rejilla" && !filasActivas(p).length) {
      if (p.depende_de && p.depende_de.solo_si_no_aplica) return false;
      if (p.depende_de || rolesOrg()) return false;
    }
    const m = p.mostrar_si; if (!m || !IDX[m.id]) return true;
    const b = IDX[m.id].p, bv = R[m.id];
    if (!visible(b)) return false;
    let vals;
    if (b.tipo === "rejilla") {
      const act = filasActivas(b); if (!act.length) return false;
      if (act.some(f => !bv || !bv[f] || vacioV(bv[f].valor))) return true;   // base incompleta: todavía no se sabe
      vals = act.flatMap(f => [].concat(bv[f].valor));
    } else { if (vacioV(bv)) return true; vals = [].concat(bv); }
    vals = vals.map(x => String(x).toLowerCase());
    if (m.requiere) return [].concat(m.requiere).some(r => vals.some(x => x.includes(r.toLowerCase())));
    if (m.alguna_fila_aplica || m.aplica) return vals.some(x => !NA_RE.test(x) && !/^no\b/.test(x));
    return true;
  }
  const esBase = id => id === ROLES_ID() || INST.secciones.some(s => s.preguntas.some(q => (q.depende_de && q.depende_de.id === id) || (q.mostrar_si && q.mostrar_si.id === id)));

  // Estado de una pregunta: "ok" (completa), "parcial" (a medias o marcada pendiente por el entrevistado) o "vacia"
  const marcada = id => !!(META.pendientes && META.pendientes[id]);
  function estadoPreg(p) {
    if (!visible(p)) return "oculta";
    const v = R[p.id];
    if (p.tipo === "rejilla") {
      const act = filasActivas(p); if (!act.length) return "ok";
      const n = act.filter(f => v && v[f] && Object.keys(v[f]).some(k => { const x = v[f][k]; return x != null && x !== "" && !(Array.isArray(x) && !x.length); })).length;
      return n === act.length ? "ok" : (n || marcada(p.id)) ? "parcial" : "vacia";
    }
    if (v != null && v !== "" && !(Array.isArray(v) && !v.length)) return "ok";
    return marcada(p.id) ? "parcial" : "vacia";
  }
  const respondida = p => { const e = estadoPreg(p); return e === "ok" || e === "oculta"; };
  function limpiarMarca(id) { if (marcada(id) && respondida(IDX[id].p)) delete META.pendientes[id]; }

  // ---------- Escritura (desde voz o a mano) ----------
  function setValor(id, val, fuente, nota) {
    R[id] = val; FUENTE[id] = fuente; if (nota) NOTAS[id] = nota; limpiarMarca(id); sucio = true; marcarGuardado("Cambios sin guardar");
    if (fuente === "mano" && conv) conv.sendContextualUpdate(`El entrevistado corrigió a mano ${id} («${IDX[id].p.texto}»): ${JSON.stringify(val)}. Tómalo como el dato válido.`);
    if (esBase(id) && META.seccion) { const f = $("#formulario"), st = f.scrollTop, sc = window.scrollY; irASeccion(META.seccion); f.scrollTop = st; window.scrollTo(0, sc); } else refrescar(id);
    actualizarAvance();
  }
  function setCelda(id, fila, col, val, fuente) {
    R[id] = R[id] || {}; R[id][fila] = R[id][fila] || {}; R[id][fila][col] = val; FUENTE[id + "|" + fila + "|" + col] = fuente; limpiarMarca(id); sucio = true; marcarGuardado("Cambios sin guardar");
    if (fuente === "mano" && conv) conv.sendContextualUpdate(`El entrevistado corrigió a mano ${id}, rol ${fila}, ${col}: ${JSON.stringify(val)}.`);
    if (esBase(id)) { const sc = window.scrollY, f = $("#formulario"), st = f.scrollTop; irASeccion(META.seccion); f.scrollTop = st; window.scrollTo(0, sc); } else refrescar(id);
    actualizarAvance();
  }
  function refrescar(id) {
    const info = IDX[id]; if (!info || META.seccion !== info.s.id) return;
    const viejo = document.getElementById("q-" + id); if (!viejo) return;
    const nuevo = renderPreg(info.p); viejo.replaceWith(nuevo);
    nuevo.scrollIntoView({ behavior: "smooth", block: "center" });
  }
  function actualizarAvance() {
    let tot = 0, ok = 0; const porSec = {};
    INST.secciones.forEach(s => {
      let a = 0, vac = 0, par = 0;
      let n = 0;
      s.preguntas.forEach(p => { const e = estadoPreg(p); if (e === "oculta" || p.complemento_de) return; tot++; n++; if (e === "ok") { ok++; a++; } else if (e === "parcial") par++; else vac++; });
      porSec[s.id] = { txt: a + "/" + n, est: vac ? "" : par ? "parcial" : "ok" };
    });
    $("#barra").style.width = Math.round(100 * ok / Math.max(tot, 1)) + "%"; $("#avance-txt").textContent = ok + " de " + tot + " preguntas";
    document.querySelectorAll("#secciones a").forEach(a => { const x = porSec[a.dataset.s]; a.querySelector("small").textContent = x.txt; a.classList.toggle("ok", x.est === "ok"); a.classList.toggle("parcial", x.est === "parcial"); });
    dibujarArana();
  }
  // ---------- Gráfico de araña: 6 ejes del reporte Market Outlook (H, AS, E, PB, L, PS) ----------
  // Hoy cada eje muestra la proporción de sus preguntas completas (una pendiente impide llegar al 100%).
  // El puntaje ponderado de Roberto se conecta aquí cuando el método esté aprobado (INST.ejes[].pesos).
  function valoresEjes() {
    return (INST.ejes || []).map(e => {
      let tot = 0, ok = 0;
      INST.secciones.filter(s => s.eje === e.id).forEach(s => s.preguntas.forEach(p => {
        if (p.complemento_de) return; const est = estadoPreg(p); if (est === "oculta") return;
        tot++; if (est === "ok" && !marcada(p.id)) ok++;
      }));
      return { e, v: tot ? ok / tot : 0, ok, tot };
    });
  }
  function dibujarArana() {
    if (!(INST.ejes || []).length) return;
    const vals = valoresEjes(), n = vals.length, c = 80, r = 56, NS = "http://www.w3.org/2000/svg";
    const pt = (i, k) => { const a = -Math.PI / 2 + 2 * Math.PI * i / n; return [c + r * k * Math.cos(a), c + r * k * Math.sin(a)]; };
    const svg = (t, a) => { const e = document.createElementNS(NS, t); for (const k in a) e.setAttribute(k, a[k]); return e; };
    const g = svg("svg", { viewBox: "0 0 160 160", class: "arana-svg", role: "img", "aria-label": "Avance por eje de beneficios" });
    [0.25, 0.5, 0.75, 1].forEach(k => g.append(svg("polygon", { points: vals.map((_, i) => pt(i, k).join(",")).join(" "), class: "malla" })));
    vals.forEach((x, i) => {
      const [x2, y2] = pt(i, 1), [lx, ly] = pt(i, 1.24);
      g.append(svg("line", { x1: c, y1: c, x2, y2, class: "eje-l" }));
      const t = svg("text", { x: lx, y: ly + 4, class: "eje-t", "text-anchor": "middle" }); t.textContent = x.e.id;
      const tt = svg("title", {}); tt.textContent = `${x.e.nombre} (${x.e.id}): ${x.ok} de ${x.tot} preguntas completas`; t.append(tt); g.append(t);
    });
    g.append(svg("polygon", { points: vals.map((x, i) => pt(i, Math.max(x.v, 0.02)).join(",")).join(" "), class: "relleno" }));
    vals.forEach((x, i) => { const [px, py] = pt(i, Math.max(x.v, 0.02)); g.append(svg("circle", { cx: px, cy: py, r: 2.4, class: "punto-a" })); });
    document.querySelectorAll("#arana,[data-arana]").forEach(cont => { cont.innerHTML = ""; cont.append(g.cloneNode(true), el("div", { class: "arana-ley" }, ...vals.map(x => el("span", { title: x.e.nombre }, el("b", {}, x.e.id), " " + x.e.nombre)))); });
  }
  function pendientes(secId) {
    const out = [];
    INST.secciones.filter(s => !secId || s.id === secId).forEach(s => s.preguntas.forEach(p => {
      if (!visible(p)) return;
      if (p.tipo === "rejilla") {
        const v = R[p.id] || {}; const faltan = filasActivas(p).filter(f => !v[f] || !Object.keys(v[f]).length);
        if (faltan.length) out.push(`${p.id} (rejilla): faltan ${faltan.length} roles: ${faltan.join("; ")}`);
      } else if (!respondida(p)) out.push(`${p.id}: ${p.texto}`);
      if (marcada(p.id) && out.length && out[out.length - 1].startsWith(p.id)) out[out.length - 1] += " [el entrevistado la dejó para después]";
    }));
    return out;
  }

  // ---------- Herramientas de cliente para el agente ----------
  function normalizarOpcion(p, val) {
    if (!p.opciones) return val;
    const norm = s => String(s).normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
    const SIN = { colones: "CRC", "colón": "CRC", colon: "CRC", "dólares": "USD", dolares: "USD", "dólar": "USD", dolar: "USD", si: "Sí" };
    const una0 = x => p.opciones.find(o => norm(o) === norm(x)) || p.opciones.find(o => norm(o).startsWith(norm(x)) || norm(x).startsWith(norm(o)));
    const una = x => una0(x) || (SIN[norm(x)] && una0(SIN[norm(x)])) || null;
    if (p.tipo === "multiple") { const arr = (Array.isArray(val) ? val : String(val).split(/[;|]/)).map(una).filter(Boolean); return arr.length ? [...new Set(arr)] : null; }
    return una(val) || null;
  }
  const herramientas = {
    registrar_respuesta: async ({ id, valor, nota }) => {
      const info = IDX[id]; if (!info) return `Error: no existe la pregunta ${id}.`;
      const p = info.p; if (p.tipo === "rejilla") return `Error: ${id} es una rejilla; usa registrar_celda.`;
      if (!visible(p)) return `Error: ${id} no aplica por respuestas anteriores (está oculta). No la preguntes.`;
      let v = valor;
      if (p.opciones) { v = normalizarOpcion(p, valor); if (v == null) return `Error: «${valor}» no es una opción válida de ${id}. Opciones: ${p.opciones.join(" | ")}.`; }
      if (p.tipo === "numero") { v = Number(String(valor).replace(/[^\d.-]/g, "")); if (isNaN(v)) return `Error: ${id} espera un número.`; }
      if (META.seccion !== info.s.id) irASeccion(info.s.id);
      setValor(id, v, "voz", nota); return `Registrado ${id} = ${JSON.stringify(v)}.`;
    },
    registrar_celda: async ({ id, rol, columna, valor }) => {
      const info = IDX[id]; if (!info || info.p.tipo !== "rejilla") return `Error: ${id} no es una rejilla.`;
      const p = info.p;
      if (!visible(p)) return `Error: ${id} no aplica por respuestas anteriores (está oculta). No la preguntes.`;
      const fila = p.filas.find(f => f.toLowerCase() === String(rol).toLowerCase()) || p.filas.find(f => f.toLowerCase().includes(String(rol).toLowerCase()) && f.startsWith("Sr ") === /^\s*sr\b/i.test(String(rol))) || p.filas.find(f => String(rol).toLowerCase().includes(f.toLowerCase().split(" (")[0]));
      if (!fila) return `Error: rol «${rol}» no reconocido. Roles: ${filasActivas(p).join(" | ")}.`;
      const est = filaEstado(p, fila);
      if (est === "oculta" && p.depende_de && p.depende_de.solo_si_no_aplica) return `Error: ${fila} no aplica aquí: esta pregunta solo se hace a los roles que no tienen el beneficio en ${p.depende_de.id}. No la preguntes para este rol.`;
      if (est === "oculta") return `Error: ${fila} no está entre los roles que la organización marcó en ${ROLES_ID()}. No lo anotes. Si el entrevistado dice que sí existe, agrégalo primero en ${ROLES_ID()}.`;
      if (est) return `Error: ${fila} no tiene este beneficio (${est}). No lo anotes. Si el entrevistado lo contradice, pregúntale con tacto cuál dato es el correcto y corrige primero ${p.depende_de.id}.`;
      const col = p.columnas.find(c => c.id === columna || c.etiqueta.toLowerCase() === String(columna).toLowerCase());
      if (!col) return `Error: columna «${columna}» no existe. Columnas: ${p.columnas.map(c => c.id + " (" + c.etiqueta + ")").join(", ")}.`;
      let v = valor;
      if (col.tipo === "casilla") v = /^(s[ií]|true|1|x|marcad)/i.test(String(valor).trim()) ? true : "";
      if (col.tipo === "numero") { v = Number(String(valor).replace(/[^\d.-]/g, "")); if (isNaN(v)) return "Error: se espera un número."; }
      if (col.tipo === "opcion" || col.tipo === "multi") { v = normalizarOpcion({ tipo: col.tipo === "multi" ? "multiple" : "unica", opciones: col.opciones }, valor); if (v == null) return `Error: opciones válidas: ${col.opciones.join(" | ")}.`; }
      if (META.seccion !== info.s.id) irASeccion(info.s.id);
      setCelda(id, fila, col.id, v, "voz"); return `Registrado ${id} · ${fila} · ${col.etiqueta} = ${JSON.stringify(v)}.`;
    },
    ir_a_seccion: async ({ seccion }) => irASeccion(String(seccion).toUpperCase()) ? `Mostrando sección ${seccion}.` : "Error: sección inexistente.",
    consultar_pendientes: async ({ seccion }) => { const l = pendientes(seccion ? String(seccion).toUpperCase() : null); return l.length ? "Pendientes:\n" + l.slice(0, 25).join("\n") : "No hay pendientes en " + (seccion || "el cuestionario") + "."; },
    leer_respuesta: async ({ id }) => IDX[id] ? `${id} = ${JSON.stringify(R[id] ?? null)}` : "Error: no existe.",
    marcar_pendiente: async ({ id, motivo }) => {
      const info = IDX[id]; if (!info) return `Error: no existe la pregunta ${id}.`;
      META.pendientes = META.pendientes || {}; META.pendientes[id] = String(motivo || "Lo responde después").slice(0, 200); sucio = true;
      if (META.seccion === info.s.id) refrescar(id); actualizarAvance();
      return `${id} quedó como pendiente en pantalla. Sigue con la siguiente pregunta.`;
    },
    resumen_pendientes: async () => resumenPendientes().texto,
    terminar_entrevista: async () => { mostrarResumenPantalla(); setTimeout(terminarVoz, 4000); return "Entrevista marcada para cierre."; }
  };

  // ---------- Voz ----------
  function textoInstrumento() {
    return INST.secciones.map(s => `## ${s.id}. ${s.titulo}\n` + s.preguntas.map(p => {
      if (p.tipo === "rejilla") return `- ${p.id} [rejilla] ${p.texto}. Columnas: ${p.columnas.map(c => c.id + "=" + c.etiqueta + (c.opciones ? " (" + c.opciones.join("/") + ")" : "")).join("; ")}. Roles: ${p.filas.join("; ")}` + (p.depende_de ? `. Depende de ${p.depende_de.id}` + (p.depende_de.solo_si_no_aplica ? " (solo se pregunta a los roles que NO tienen el beneficio en " + p.depende_de.id + ")" : p.depende_de.requiere ? ` (solo roles con «${p.depende_de.requiere}»)` : " (roles sin el beneficio se ocultan)") : "");
      return `- ${p.id} [${p.tipo}] ${p.texto}` + (p.opciones ? ` Opciones: ${p.opciones.join(" | ")}` : "") + (p.subpregunta_de ? ` (sigue a ${p.subpregunta_de})` : "") + (p.mostrar_si ? ` (solo si ${p.mostrar_si.id} ${p.mostrar_si.requiere ? "incluye «" + p.mostrar_si.requiere + "»" : "tiene el beneficio en algún rol"})` : "") + (p.complemento_de ? ` (ampliación de ${p.complemento_de})` : "");
    }).join("\n")).join("\n");
  }
  async function cargarSDK() {
    if (window.ElevenLabsClient) return;
    await new Promise((ok, mal) => { const s = document.createElement("script"); s.src = CFG.SDK_URL; s.onload = ok; s.onerror = () => mal(new Error("No cargó el SDK de voz")); document.head.append(s); });
  }
  async function iniciarVoz() {
    try {
      estadoVoz("Conectando…", ""); $("#voz-iniciar").disabled = true;
      await navigator.mediaDevices.getUserMedia({ audio: true });
      await cargarSDK();
      let origen;
      if (!DEMO && CFG.BACKEND_URL) { const j = await api("sesion"); origen = { signedUrl: j.signed_url }; }
      else { if (!CFG.AGENT_ID) throw new Error("Falta AGENT_ID en config.js para el modo demo"); origen = { agentId: CFG.AGENT_ID }; }
      const pend = pendientes();
      conv = await ElevenLabsClient.Conversation.startSession({
        ...origen,
        clientTools: herramientas,
        dynamicVariables: {
          entrevistado: META.entrevistado || "", empresa: META.empresa || "",
          cuestionario: textoInstrumento(),
          retomando: Object.keys(R).length ? "sí" : "no",
          saludo: saludo(), resumen_avance: resumenAvance(),
          pendientes: pend.slice(0, 40).join("\n") || "ninguno",
          seccion_actual: META.seccion || INST.secciones[0].id,
          minutos_previos: String(Math.round((META.segundos_voz || 0) / 60))
        },
        onConnect: ({ conversationId }) => { META.conversaciones.push(conversationId); sucio = true; estadoVoz("Conversando", "on"); arrancarReloj(); $("#voz-iniciar").disabled = false; $("#voz-iniciar").textContent = "Terminar"; $("#voz-pausar").disabled = false; log("sis", "Conversación iniciada."); },
        onDisconnect: () => { pararReloj(); conv = null; estadoVoz("Asistente desconectado", ""); $("#voz-iniciar").textContent = "Conversar"; $("#voz-pausar").disabled = true; log("sis", "Conversación cerrada. Su avance quedó guardado."); mostrarResumenPantalla(); guardar(); },
        onMessage: m => log(m.source === "ai" ? "ag" : "us", m.message),
        onModeChange: m => estadoVoz(m.mode === "speaking" ? "El asistente habla" : "Escuchando", m.mode === "speaking" ? "habla" : "on"),
        onError: e => log("sis", "Error: " + (e && e.message || e))
      });
    } catch (e) { $("#voz-iniciar").disabled = false; estadoVoz("Asistente desconectado", ""); log("sis", "No se pudo iniciar la voz: " + e.message); }
  }
  async function pausarVoz() {
    if (!conv) return;
    mostrarResumenPantalla(); $("#voz-pausar").disabled = true;
    log("sis", "Pausa: el asistente le dirá lo que queda pendiente. Puede retomar cuando quiera con el mismo enlace.");
    conv.sendContextualUpdate("El entrevistado pulsó Pausar. Dile en dos o tres frases lo que queda pendiente y desde qué pregunta retomarán (usa resumen_pendientes), despídete con calidez y llama a terminar_entrevista.");
    setTimeout(() => conv && terminarVoz(), 45000);
  }
  async function terminarVoz() { if (conv) await conv.endSession(); }
  function arrancarReloj() { relojIni = Date.now(); relojInt = setInterval(() => { const s = (META.segundos_voz || 0) + Math.floor((Date.now() - relojIni) / 1000); $("#voz-reloj").textContent = String(Math.floor(s / 60)).padStart(2, "0") + ":" + String(s % 60).padStart(2, "0"); }, 1000); }
  function pararReloj() { if (relojInt) { clearInterval(relojInt); relojInt = null; META.segundos_voz = (META.segundos_voz || 0) + Math.floor((Date.now() - relojIni) / 1000); sucio = true; } }
  function estadoVoz(t, c) { $("#voz-texto").textContent = t; $("#voz-punto").className = "punto " + c; }
  function log(c, t) { const l = $("#voz-log"); l.append(el("p", { class: c }, t)); l.scrollTop = l.scrollHeight; }

  // ---------- Guardado ----------
  async function guardar() {
    if (guardando) return; guardando = true; const snap = { respuestas: R, fuente: FUENTE, notas: NOTAS, meta: META }; sucio = false;
    try {
      if (!DEMO && CFG.BACKEND_URL) await api("guardar", snap);
      else localStorage.setItem(LS, JSON.stringify({ R, FUENTE, NOTAS, META }));
      marcarGuardado("Guardado " + new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }));
    } catch (e) { sucio = true; marcarGuardado("No se pudo guardar; reintentando"); }
    guardando = false;
  }
  function marcarGuardado(t) { $("#guardado").textContent = t; }
  function mostrarAviso(t) { const a = $("#aviso"); a.innerHTML = ""; a.append(el("div", {}, t)); a.classList.remove("oculto"); }

  // Exponer para pruebas automáticas
  window.__MO = { herramientas, get R() { return R; }, get META() { return META; }, pendientes, saludo, resumenAvance, resumenPendientes, estadoPreg: id => estadoPreg(IDX[id].p) };
  iniciar();
})();
