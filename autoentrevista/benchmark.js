/*
 * AIMS · Benchmark inmediato · motor de cálculo v0.1 (19-dic-2026)
 * Cálculo determinista: ningún número del benchmark lo produce un modelo de lenguaje.
 * La IA (cimiento C5) solo entrega el puntaje 1–10 por factor con su cita textual.
 * Funciona en el navegador (window.AIMSBenchmark) y en Node (module.exports).
 */
(function (raiz) {
  'use strict';

  var REGLAS = {
    coberturaMinima: 0.70,   // % del peso del perfil con evidencia para mostrar el ajuste
    poolMinimo: 10,          // personas con el mismo instrumento y versión para mostrar posición [por confirmar]
    margenCerca: 1,          // a 1 punto del objetivo = "cerca"
    moMinimoEmpresas: 5,     // empresas distintas (sin contar la propia) para publicar un dato del MO [por confirmar]
    moVersionAnterior: true  // si la edición en curso no llega al mínimo, se usa la anterior y se declara
  };

  function redondear(x, d) { var f = Math.pow(10, d || 0); return Math.round(x * f) / f; }

  /* ---------- 1. Candidato contra el perfil ---------- */
  // instrumento: { id, version, factores: [{ id, nombre, peso, objetivo|nivel_objetivo (1–10), critico, umbral_revision }] }
  // evaluacion:  { instrumento_id, version, factores: [{ id, puntaje (1–10 | null), citas: [texto] }] }
  function ajustePerfil(instrumento, evaluacion, reglas) {
    reglas = Object.assign({}, REGLAS, reglas || {});
    if (instrumento.id !== evaluacion.instrumento_id || instrumento.version !== evaluacion.version) {
      throw new Error('La evaluación no corresponde a este instrumento y versión');
    }
    var porId = {};
    (evaluacion.factores || []).forEach(function (f) { porId[f.id] = f; });

    var pesoTotal = 0, pesoConEvidencia = 0, suma = 0, criticosAbiertos = [];
    var factores = instrumento.factores.map(function (f0) {
      // Acepta el formato de la batería F1: nivel_objetivo y umbral_revision (p. ej. integridad ≤ 4).
      var f = Object.assign({}, f0, { objetivo: f0.objetivo != null ? f0.objetivo : f0.nivel_objetivo });
      pesoTotal += f.peso;
      var ev = porId[f.id];
      var tieneEvidencia = ev && typeof ev.puntaje === 'number' && (ev.citas || []).length > 0;
      if (!tieneEvidencia) {
        if (f.critico) criticosAbiertos.push(f.nombre);
        return { id: f.id, nombre: f.nombre, peso: f.peso, objetivo: f.objetivo, puntaje: null,
                 brecha: null, estado: 'sin_evidencia', citas: [] };
      }
      var p = Math.max(1, Math.min(10, ev.puntaje));
      pesoConEvidencia += f.peso;
      // La escala empieza en 1: cumplimiento = (puntaje − 1) / (objetivo − 1).
      // Pasar el objetivo no compensa otro factor: el cumplimiento se topa en 1.
      suma += f.peso * Math.min((p - 1) / Math.max(f.objetivo - 1, 1), 1);
      var brecha = Math.max(f.objetivo - p, 0);
      var estado = brecha === 0 ? 'cumple' : (brecha <= reglas.margenCerca ? 'cerca' : 'brecha');
      if ((f.critico && estado === 'brecha') || (typeof f.umbral_revision === 'number' && p <= f.umbral_revision)) {
        criticosAbiertos.push(f.nombre);
      }
      return { id: f.id, nombre: f.nombre, peso: f.peso, objetivo: f.objetivo, puntaje: p,
               brecha: brecha, estado: estado, citas: ev.citas };
    });

    var cobertura = pesoTotal ? pesoConEvidencia / pesoTotal : 0;
    var mostrable = cobertura >= reglas.coberturaMinima;
    // El ajuste se calcula sobre lo que tiene evidencia; la cobertura se muestra al lado.
    var ajuste = pesoConEvidencia ? 100 * suma / pesoConEvidencia : null;
    return {
      instrumento: instrumento.id + ' v' + instrumento.version,
      ajuste: mostrable ? redondear(ajuste, 0) : null,
      cobertura: redondear(100 * cobertura, 0),
      mostrable: mostrable,
      motivo: mostrable ? null : 'La entrevista no cubrió lo suficiente para calcular el ajuste',
      criticos_por_revisar: criticosAbiertos, // se señalan a la persona que decide; nunca descartan
      factores: factores,
      fortalezas: factores.filter(function (f) { return f.estado === 'cumple'; })
                          .sort(function (a, b) { return b.peso - a.peso; }).slice(0, 3),
      areas: factores.filter(function (f) { return f.estado === 'brecha' || f.estado === 'cerca'; })
                     .sort(function (a, b) { return (b.brecha * b.peso) - (a.brecha * a.peso); }).slice(0, 3)
    };
  }

  /* ---------- 2. Candidato contra el pool ---------- */
  // pool: ajustes (0–100) de otras personas con el MISMO instrumento y versión, con consentimiento,
  // de modo práctica u outplacement. Nunca los competidores de la misma búsqueda.
  function posicionPool(ajuste, pool, reglas) {
    reglas = Object.assign({}, REGLAS, reglas || {});
    var n = (pool || []).length;
    if (ajuste === null || n < reglas.poolMinimo) {
      return { mostrable: false, n: n, motivo: 'Aún no hay suficientes participantes para comparar (mínimo ' + reglas.poolMinimo + ')' };
    }
    var menores = 0, iguales = 0;
    pool.forEach(function (v) { if (v < ajuste) menores++; else if (v === ajuste) iguales++; });
    var percentil = 100 * (menores + 0.5 * iguales) / n; // rango medio
    var bandas = [
      [80, 'Entre el 20 % más alto'], [60, 'Por encima de la mitad'],
      [40, 'En la mitad'], [20, 'Por debajo de la mitad'], [0, 'Entre el 20 % más bajo']
    ];
    var banda = bandas.filter(function (b) { return percentil >= b[0]; })[0][1];
    // Solo se muestra la banda, no el percentil exacto ni el ranking.
    return { mostrable: true, n: n, banda: banda, quintil: Math.min(5, Math.floor(percentil / 20) + 1) };
  }

  /* ---------- 3. Empresa contra el mercado (Market Outlook) ---------- */
  function cuantil(ordenados, q) {
    var pos = (ordenados.length - 1) * q, b = Math.floor(pos), r = pos - b;
    return ordenados[b + 1] !== undefined ? ordenados[b] + r * (ordenados[b + 1] - ordenados[b]) : ordenados[b];
  }
  // empresa: { empresa_id, ejes: { H: 0–5, AS, E, PB, L, PS } }  (fórmula de la araña v0.3)
  // edicion / anterior: [{ empresa_id, ejes }] de la misma industria y país
  function benchmarkMO(empresa, edicion, anterior, reglas) {
    reglas = Object.assign({}, REGLAS, reglas || {});
    function otras(lista) { return (lista || []).filter(function (e) { return e.empresa_id !== empresa.empresa_id; }); }
    var fuente = 'edicion_en_curso', mercado = otras(edicion);
    if (mercado.length < reglas.moMinimoEmpresas && reglas.moVersionAnterior && otras(anterior).length >= reglas.moMinimoEmpresas) {
      mercado = otras(anterior); fuente = 'edicion_anterior';
    }
    var ejes = Object.keys(empresa.ejes).map(function (eje) {
      var valores = mercado.map(function (e) { return e.ejes[eje]; })
                           .filter(function (v) { return typeof v === 'number'; }).sort(function (a, b) { return a - b; });
      var propio = empresa.ejes[eje];
      if (valores.length < reglas.moMinimoEmpresas || typeof propio !== 'number') {
        return { eje: eje, propio: propio, mostrable: false, n: valores.length };
      }
      var p25 = cuantil(valores, 0.25), p50 = cuantil(valores, 0.5), p75 = cuantil(valores, 0.75);
      var posicion = propio > p75 ? 'Por encima del mercado' : (propio < p25 ? 'Por debajo del mercado' : 'En línea con el mercado');
      // Sin mínimo ni máximo: identificarían a una empresa.
      return { eje: eje, propio: redondear(propio, 2), p25: redondear(p25, 2), mediana: redondear(p50, 2),
               p75: redondear(p75, 2), n: valores.length, posicion: posicion, mostrable: true };
    });
    return { fuente: fuente, n_empresas: mercado.length, ejes: ejes };
  }

  var api = { REGLAS: REGLAS, ajustePerfil: ajustePerfil, posicionPool: posicionPool, benchmarkMO: benchmarkMO };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else raiz.AIMSBenchmark = api;
})(this);
