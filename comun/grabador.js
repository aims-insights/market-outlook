/**
 * AIMS Talento · Grabador por pregunta (C3) v0.1 · 19-dic-2026
 * Graba la cámara y el micrófono en el navegador, corta un clip por pregunta y lo sube al Drive de AIMS
 * mediante el backend Talento.gs. Sin dependencias.
 *
 * Uso:
 *   const g = AIMSGrabador.crear({ backend: URL_EXEC, token, onEstado: e => ... });
 *   await g.iniciar(stream);            // stream de getUserMedia({ video: true, audio: true })
 *   ...el agente hace la pregunta 2.1 y el candidato responde...
 *   const id = await g.cortar("2.1");   // cierra el clip de 2.1, empieza el siguiente; resuelve con el id de archivo de Drive
 *   await g.terminar("6.1");            // cierra el último clip (o terminar() para descartarlo) y espera todas las subidas
 *
 * Subida: primero intenta PUT directo del navegador a la URL reanudable de Drive (rápido).
 * Si el navegador lo bloquea (CORS), cambia solo al modo «puente»: partes de 4 MB en base64 por el backend.
 * Los clips se suben en cola, uno a la vez, mientras la entrevista sigue.
 */
(function (global) {
  "use strict";
  const PARTE_DIRECTA = 8 * 1024 * 1024; // múltiplo de 256 KB
  const REINTENTOS = 3;

  function elegirMime() {
    const c = ["video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus", "video/webm", "video/mp4;codecs=avc1,mp4a", "video/mp4"];
    return c.find(m => global.MediaRecorder && MediaRecorder.isTypeSupported(m)) || "";
  }
  const espera = ms => new Promise(r => setTimeout(r, ms));
  function b64(blob) {
    return new Promise((ok, mal) => { const fr = new FileReader(); fr.onload = () => ok(String(fr.result).split(",")[1] || ""); fr.onerror = () => mal(fr.error); fr.readAsDataURL(blob); });
  }

  function crear(opc) {
    const o = Object.assign({ videoBps: 1000000, audioBps: 64000, maxSeg: 300, onEstado: () => {} }, opc);
    if (!o.backend || !/^[a-f0-9]{20}$/.test(o.token || "")) throw new Error("Grabador: falta backend o token válido");
    let ops = Promise.resolve(); // serializa cortar/terminar/descartar para que no se pisen
    const enSerie = fn => { const p = ops.then(fn); ops = p.catch(() => {}); return p; };
    let stream = null, rec = null, trozos = [], inicioClip = 0, mime = "", modo = "directo", cola = Promise.resolve(), activo = false, tope = null;
    const pendientes = [];

    async function api(accion, datos) {
      for (let i = 0; ; i++) {
        try {
          const r = await fetch(o.backend, { method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" }, body: JSON.stringify(Object.assign({ accion, token: o.token }, datos)) });
          const j = await r.json(); if (!j.ok) throw Object.assign(new Error(j.error || "Error del servidor"), { definitivo: true }); return j;
        } catch (e) { if (e.definitivo || i >= REINTENTOS - 1) throw e; await espera(1500 * (i + 1)); }
      }
    }

    function arrancarClip() {
      trozos = []; inicioClip = Date.now();
      rec = new MediaRecorder(stream, { mimeType: mime || undefined, videoBitsPerSecond: o.videoBps, audioBitsPerSecond: o.audioBps });
      rec.ondataavailable = ev => { if (ev.data && ev.data.size) trozos.push(ev.data); };
      rec.start(1000);
      clearTimeout(tope); tope = setTimeout(() => o.onEstado({ tipo: "tope", mensaje: "La respuesta superó " + o.maxSeg + " s" }), o.maxSeg * 1000);
    }
    function pararClip() {
      return new Promise(ok => {
        if (!rec || rec.state === "inactive") return ok(null);
        const seg = Math.round((Date.now() - inicioClip) / 1000);
        rec.onstop = () => ok({ blob: new Blob(trozos, { type: (mime || "video/webm").split(";")[0] }), seg });
        rec.stop(); clearTimeout(tope);
      });
    }

    function putDirecto(url, blob, desde, hasta) {
      return new Promise((ok, mal) => {
        const x = new XMLHttpRequest();
        x.open("PUT", url);
        x.setRequestHeader("Content-Range", "bytes " + desde + "-" + (hasta - 1) + "/" + blob.size);
        x.onload = () => {
          if (x.status === 308) return ok({ completo: false });
          if (x.status === 200 || x.status === 201) { try { return ok({ completo: true, archivo_id: JSON.parse(x.responseText).id }); } catch (e) { return mal(new Error("Respuesta de Drive ilegible")); } }
          mal(Object.assign(new Error("Drive respondió " + x.status), { status: x.status }));
        };
        x.onerror = () => mal(Object.assign(new Error("Bloqueado por el navegador"), { status: 0 }));
        x.send(blob.slice(desde, hasta));
      });
    }

    async function subirDirecto(ini, blob, preguntaId) {
      let desde = 0, r = null;
      while (desde < blob.size) {
        const hasta = Math.min(desde + PARTE_DIRECTA, blob.size);
        r = await putDirecto(ini.url_directa, blob, desde, hasta);
        desde = hasta; o.onEstado({ tipo: "progreso", pregunta: preguntaId, modo: "directo", avance: desde / blob.size });
      }
      return r.archivo_id;
    }
    async function subirPuente(ini, blob, preguntaId) {
      const parte = ini.parte || 4 * 1024 * 1024; let desde = 0, r = null;
      while (desde < blob.size) {
        const hasta = Math.min(desde + parte, blob.size);
        r = await api("subir_parte", { subida_id: ini.subida_id, desde, datos_b64: await b64(blob.slice(desde, hasta)) });
        desde = r.completo ? blob.size : (r.recibido || hasta);
        o.onEstado({ tipo: "progreso", pregunta: preguntaId, modo: "puente", avance: desde / blob.size });
      }
      return r.archivo_id;
    }

    async function subir(clip, preguntaId) {
      const tipo = clip.blob.type || "video/webm";
      let ini = await api("iniciar_subida_video", { pregunta_id: preguntaId, mime: tipo, bytes: clip.blob.size });
      let archivo_id;
      if (modo === "directo" && ini.url_directa) {
        try { archivo_id = await subirDirecto(ini, clip.blob, preguntaId); }
        catch (e) {
          if (e.status !== 0) throw e;
          modo = "puente"; o.onEstado({ tipo: "modo", modo });
          api("abandonar_subida", { subida_id: ini.subida_id }).catch(() => {});
          ini = await api("iniciar_subida_video", { pregunta_id: preguntaId, mime: tipo, bytes: clip.blob.size });
        }
      } else modo = "puente";
      if (!archivo_id) archivo_id = await subirPuente(ini, clip.blob, preguntaId);
      await api("cerrar_video", { subida_id: ini.subida_id, archivo_id, segundos: clip.seg });
      o.onEstado({ tipo: "subido", pregunta: preguntaId, archivo_id, bytes: clip.blob.size, segundos: clip.seg });
      return archivo_id;
    }
    function encolar(clip, preguntaId) {
      const p = cola.then(() => subir(clip, preguntaId)).catch(e => { o.onEstado({ tipo: "error", pregunta: preguntaId, mensaje: e.message }); throw e; });
      cola = p.catch(() => {}); pendientes.push(p); return p;
    }

    return {
      mime: () => mime, modo: () => modo, activo: () => activo,
      async iniciar(s) {
        if (!global.MediaRecorder) throw new Error("Este navegador no puede grabar video; use solo audio");
        stream = s; mime = elegirMime(); activo = true; arrancarClip();
        o.onEstado({ tipo: "grabando", mime });
      },
      /** Cierra el clip en curso con el id de la pregunta respondida y empieza el siguiente. */
      cortar(preguntaId) {
        return enSerie(async () => {
          if (!activo) throw new Error("Grabador detenido");
          const clip = await pararClip(); arrancarClip();
          return clip && clip.blob.size ? { p: encolar(clip, String(preguntaId)) } : { p: null };
        }).then(x => x.p);
      },
      /** Detiene la cámara. Con preguntaId sube el último clip; sin él, lo descarta. Espera todas las subidas. */
      async terminar(preguntaId) {
        await enSerie(async () => {
          const clip = await pararClip(); activo = false;
          if (stream) stream.getTracks().forEach(t => t.stop());
          if (preguntaId && clip && clip.blob.size) encolar(clip, String(preguntaId));
        });
        const r = await Promise.allSettled(pendientes);
        return { subidos: r.filter(x => x.status === "fulfilled").length, fallidos: r.filter(x => x.status === "rejected").length };
      },
      /** Descarta el clip en curso (p. ej. si el agente repite la pregunta) y empieza otro. */
      descartar() { return enSerie(async () => { await pararClip(); if (activo) arrancarClip(); }); }
    };
  }

  global.AIMSGrabador = { crear, elegirMime };
})(typeof window !== "undefined" ? window : globalThis);
