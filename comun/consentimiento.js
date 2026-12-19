/**
 * AIMS Talento · Consentimiento y aviso de IA (C2) v0.1 · 19-dic-2026
 * Muestra el aviso, pide las aceptaciones por separado (entrevista + IA, cámara o solo audio, pool de comparación)
 * y devuelve lo que hay que mandar a la acción «consentimiento» de Talento.gs.
 * BORRADOR: textos por revisar con asesoría legal de AIMS antes de usarse con candidatos reales [por confirmar].
 *
 * Uso:
 *   const c = await AIMSConsentimiento.mostrar(document.getElementById("caja"), {
 *     modo: "busqueda" | "practica" | "outplacement" | "sucesion",
 *     video: "no" | "opcional" | "requerido",      // del instrumento (grabacion.video)
 *     cliente: "Empresa X" | "",                    // se muestra solo si AIMS lo autoriza
 *     puesto: "CFO",
 *     politicaUrl: "https://…/privacidad.html"
 *   });
 *   // c = { version_aviso, hash_aviso, acepta_entrevista, acepta_ia, acepta_video, solo_audio, acepta_pool, navegador }
 */
(function (global) {
  "use strict";
  const VERSION = "0.1";
  const CONTACTO = "privacidad@aimsinternational.com [por confirmar]";
  const RESPONSABLE = "AIMS International Centroamérica y Caribe [razón social y cédula jurídica por confirmar]";

  function textos(op) {
    const busqueda = op.modo === "busqueda" || op.modo === "sucesion";
    const para = busqueda
      ? `evaluar su candidatura${op.puesto ? " al puesto de " + op.puesto : ""}${op.cliente ? " en " + op.cliente : ""}`
      : "darle una práctica de entrevista con retroalimentación inmediata";
    return {
      titulo: busqueda ? "Antes de empezar su entrevista" : "Antes de empezar su práctica",
      parrafos: [
        `Esta entrevista la conduce un asistente virtual con inteligencia artificial de AIMS International. No es una persona. Su objetivo es ${para}.`,
        busqueda
          ? "La inteligencia artificial ordena la información y propone una evaluación con citas de lo que usted dijo. Ninguna decisión sobre su candidatura la toma la inteligencia artificial: la toman personas del equipo de AIMS y de la empresa cliente."
          : "Al terminar verá una retroalimentación generada con inteligencia artificial a partir de sus respuestas. Es orientativa; si lo desea, un consultor de AIMS puede revisarla con usted.",
        "Se registran su voz, la transcripción y sus respuestas. Si usted lo acepta, también un video de cada respuesta. No se evalúan su imagen, edad, acento, tono de voz ni forma de hablar: solo el contenido de lo que responde.",
        `Responsable de sus datos: ${RESPONSABLE}. Se guardan en la cuenta de Google Workspace de AIMS y los procesan, por encargo de AIMS, proveedores de voz (ElevenLabs) e inteligencia artificial (Anthropic), con servidores que pueden estar fuera de Costa Rica.`,
        busqueda
          ? `Quién los ve: el equipo de AIMS a cargo de la búsqueda y, si usted llega a la terna, hasta cinco personas de la empresa cliente, con acceso registrado. Videos: se borran a los 180 días; respuestas: a los 24 meses, salvo que usted sea contratado [plazos por confirmar].`
          : `Quién los ve: usted y el equipo de AIMS que le acompaña. Videos: se borran a los 180 días; respuestas: a los 24 meses [plazos por confirmar].`,
        `Su participación es voluntaria. Puede pedir acceso, copia, corrección o borrado de sus datos, o retirarse en cualquier momento, escribiendo a ${CONTACTO} o con el botón «Retirarme y borrar mis datos». Ley 8968 de Protección de la Persona frente al Tratamiento de sus Datos Personales (Costa Rica).`
      ],
      casillas: {
        entrevista: "Acepto participar en esta entrevista y que mis respuestas, voz y transcripción se usen para el fin descrito.",
        ia: "Entiendo que hablaré con un asistente de inteligencia artificial y que la decisión final la toman personas.",
        video: "Acepto que se grabe un video de cada respuesta.",
        audio: "Prefiero solo audio, sin cámara.",
        pool: busqueda
          ? "Acepto que mis puntajes, sin mi nombre, se usen para comparar con otros participantes en procesos similares."
          : "Acepto que mis puntajes, sin mi nombre, se usen para compararme con otros participantes y mejorar la retroalimentación."
      }
    };
  }

  async function sha256(t) {
    if (!(global.crypto && crypto.subtle)) return "";
    const b = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(t));
    return Array.from(new Uint8Array(b)).map(x => x.toString(16).padStart(2, "0")).join("");
  }
  function el(tag, at, ...hijos) {
    const e = document.createElement(tag);
    Object.entries(at || {}).forEach(([k, v]) => k === "class" ? e.className = v : k.startsWith("on") ? e[k] = v : e.setAttribute(k, v));
    hijos.flat().forEach(h => e.append(h && h.nodeType ? h : document.createTextNode(h == null ? "" : String(h))));
    return e;
  }

  function mostrar(caja, op) {
    op = Object.assign({ modo: "busqueda", video: "opcional", cliente: "", puesto: "", politicaUrl: "" }, op);
    const T = textos(op);
    return new Promise(resolver => {
      const ck = (id, txt) => { const i = el("input", { type: "checkbox", id }); return [i, el("label", { class: "casilla", for: id }, i, " ", txt)]; };
      const [cE, lE] = ck("c-entrevista", T.casillas.entrevista), [cI, lI] = ck("c-ia", T.casillas.ia), [cP, lP] = ck("c-pool", T.casillas.pool);
      const rV = el("input", { type: "radio", name: "c-medio", id: "c-video", value: "video" }), rA = el("input", { type: "radio", name: "c-medio", id: "c-audio", value: "audio" });
      const medio = op.video === "no" ? null : el("fieldset", { class: "medio" }, el("legend", {}, "Cámara"),
        el("label", { class: "casilla", for: "c-video" }, rV, " ", T.casillas.video),
        el("label", { class: "casilla", for: "c-audio" }, rA, " ", T.casillas.audio));
      const btn = el("button", { class: "btn primario", disabled: "" }, "Aceptar y continuar");
      const nota = el("p", { class: "nota" }, "Versión del aviso " + VERSION + (op.politicaUrl ? " · " : ""), op.politicaUrl ? el("a", { href: op.politicaUrl, target: "_blank", rel: "noopener" }, "Política de privacidad") : "");
      const revisa = () => { btn.disabled = !(cE.checked && cI.checked && (op.video === "no" || rV.checked || rA.checked)); };
      [cE, cI, rV, rA].forEach(i => i.onchange = revisa);
      btn.onclick = async () => {
        btn.disabled = true;
        const texto = [T.titulo, ...T.parrafos, ...Object.values(T.casillas)].join("\n");
        resolver({
          version_aviso: VERSION, hash_aviso: await sha256(texto),
          acepta_entrevista: cE.checked, acepta_ia: cI.checked,
          acepta_video: op.video !== "no" && rV.checked, solo_audio: op.video === "no" || rA.checked,
          acepta_pool: cP.checked, navegador: navigator.userAgent.slice(0, 200)
        });
      };
      caja.replaceChildren(el("section", { class: "consentimiento", role: "dialog", "aria-labelledby": "c-titulo" },
        el("h1", { id: "c-titulo" }, T.titulo), ...T.parrafos.map(p => el("p", {}, p)),
        lE, lI, medio || "", lP, el("div", { class: "acciones" }, btn), nota));
    });
  }

  /** Botón de retiro: llama a «revocar» y muestra la confirmación. */
  function botonRetiro(backend, token, alTerminar) {
    const b = el("button", { class: "btn" }, "Retirarme y borrar mis datos");
    b.onclick = async () => {
      if (!confirm("Se borrarán sus respuestas y grabaciones de esta entrevista. ¿Desea continuar?")) return;
      b.disabled = true;
      const r = await fetch(backend, { method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" }, body: JSON.stringify({ accion: "revocar", token }) }).then(x => x.json());
      alert(r.ok ? r.mensaje : "No se pudo completar: " + r.error + ". Escriba a " + CONTACTO);
      if (r.ok && alTerminar) alTerminar();
    };
    return b;
  }

  global.AIMSConsentimiento = { VERSION, mostrar, botonRetiro, textos };
})(typeof window !== "undefined" ? window : globalThis);
