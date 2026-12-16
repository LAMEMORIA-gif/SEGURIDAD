/* Fase 2 de auditoría: indicadores de eficiencia con definición, fórmula, meta y responsable; tiempo de respuesta a incidencias;
   y el plan de acción (seguimiento hasta el cierre) en la misma pantalla. Las metas y responsables se guardan en el módulo «metas»,
   que se sincroniza con la nube y queda en la bitácora. */
(function () {
  const hm = s => { const m = /^(\d{1,2}):(\d{2})/.exec(String(s || '')); return m ? (+m[1]) * 60 + (+m[2]) : null; };
  // minutos entre el reporte y la llegada del guardia; null si falta una hora; se descartan tiempos mayores a 12 h (error de captura)
  function respMin(i) {
    const a = hm(i.horaRep), b = hm(i.horaLleg); if (a == null || b == null) return null;
    let m = b - a; if (m < 0) m += 1440; return m > 720 ? null : m;
  }
  const med = a => { if (!a.length) return null; const s = a.slice().sort((x, y) => x - y), k = s.length >> 1; return s.length % 2 ? s[k] : (s[k - 1] + s[k]) / 2; };
  const p90 = a => { if (!a.length) return null; const s = a.slice().sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.ceil(s.length * 0.9) - 1)]; };
  const r1 = v => v == null ? null : Math.round(v * 10) / 10;
  const metaDe = d => { const r = (DATA.metas || []).find(x => x.id === 'ind_' + d.id); return r ? (r.meta === '' || r.meta == null ? null : Number(r.meta)) : d.metaDef; };
  const respDe = d => { const r = (DATA.metas || []).find(x => x.id === 'ind_' + d.id); return r && r.responsable ? r.responsable : ''; };
  const METAS_RESP = () => metaDe(IND[0]) || 15;

  const IND = [
    { id: 'resp_med', nombre: 'Tiempo mediano de respuesta', u: 'min', sentido: 'bajo', metaDef: 15, fuente: 'Incidencias', def: 'Minutos que pasan desde que se reporta una incidencia hasta que llega el guardia o personal de seguridad.', formula: 'Mediana de (hora de llegada − hora de reporte) de las incidencias con ambas horas.',
      calc: () => { const t = V.incidencias().map(respMin).filter(x => x != null); return { v: r1(med(t)), n: t.length }; } },
    { id: 'resp_pct', nombre: 'Incidencias atendidas dentro de la meta de tiempo', u: '%', sentido: 'alto', metaDef: 80, fuente: 'Incidencias', def: 'Proporción de incidencias en las que el personal llegó dentro del tiempo meta de respuesta.', formula: 'Incidencias con respuesta ≤ meta de respuesta ÷ incidencias con horas registradas × 100.',
      calc: () => { const t = V.incidencias().map(respMin).filter(x => x != null), m = METAS_RESP(); return { v: t.length ? r1(t.filter(x => x <= m).length / t.length * 100) : null, n: t.length }; } },
    { id: 'rond_cob', nombre: 'Cobertura de rondines', u: '%', sentido: 'alto', metaDef: 90, fuente: 'Control operativo', def: 'Rondines realizados frente a los programados.', formula: 'Σ rondines realizados ÷ Σ rondines programados × 100 (capturas semanales de control operativo).',
      calc: () => { const o = V.operativo(), p = o.reduce((s, x) => s + (Number(x.rondinesProg) || 0), 0), r = o.reduce((s, x) => s + (Number(x.rondinesReal) || 0), 0); return { v: p ? r1(Math.min(r / p, 1) * 100) : null, n: p }; } },
    { id: 'cp_cumpl', nombre: 'Cumplimiento de puntos de control', u: '%', sentido: 'alto', metaDef: 85, fuente: 'Rondines (app del guardia)', def: 'Promedio de puntos de control marcados en cada rondín terminado.', formula: 'Promedio de (puntos marcados ÷ puntos del rondín × 100) de los rondines terminados.',
      calc: () => { const r = V.rondines().filter(x => x.fin && (x.checkpoints || []).length); return { v: r.length ? r1(r.reduce((s, x) => s + cumplimientoRondin(x), 0) / r.length) : null, n: r.length }; } },
    { id: 'inc_1000', nombre: 'Incidencias por cada 1,000 accesos', u: '', sentido: 'bajo', metaDef: null, fuente: 'Incidencias y control de acceso', def: 'Qué tan frecuentes son los incidentes frente al movimiento de personas y vehículos.', formula: 'Incidencias del periodo ÷ accesos del periodo × 1,000. La meta debe fijarla la gerencia.',
      calc: () => { const a = V.accesos().length; return { v: a ? r1(V.incidencias().length / a * 1000) : null, n: a }; } },
    { id: 'inc_cierre', nombre: 'Incidencias concluidas', u: '%', sentido: 'alto', metaDef: 90, fuente: 'Incidencias', def: 'Proporción de incidencias del periodo que ya están concluidas.', formula: 'Incidencias con estatus «Concluido» ÷ incidencias del periodo × 100.',
      calc: () => { const i = V.incidencias(); return { v: i.length ? r1(i.filter(x => x.estatus === 'Concluido').length / i.length * 100) : null, n: i.length }; } },
    { id: 'acc_tiempo', nombre: 'Acciones correctivas cerradas a tiempo', u: '%', sentido: 'alto', metaDef: 80, fuente: 'Plan de acción', def: 'De las acciones cerradas que tenían fecha compromiso, cuántas se cerraron en o antes de esa fecha.', formula: 'Acciones «Hecha» cerradas ≤ fecha compromiso ÷ acciones «Hecha» con fecha compromiso × 100.',
      calc: () => { const c = (DATA.acciones || []).filter(a => rmATiempo(a) !== null); return { v: c.length ? r1(c.filter(a => rmATiempo(a)).length / c.length * 100) : null, n: c.length }; } },
    { id: 'acc_venc', nombre: 'Acciones correctivas vencidas', u: '', sentido: 'bajo', metaDef: 0, fuente: 'Plan de acción', def: 'Acciones abiertas cuya fecha compromiso ya pasó.', formula: 'Conteo de acciones sin cerrar con fecha compromiso anterior a hoy.',
      calc: () => { const l = DATA.acciones || []; return { v: l.filter(rmVencida).length, n: l.length }; } },
    { id: 'cal_global', nombre: 'Calidad del dato (verificaciones sin problema)', u: '%', sentido: 'alto', metaDef: 95, fuente: 'Calidad del dato', def: 'Qué proporción de las revisiones de completitud de los registros salen sin hallazgo.', formula: '(1 − hallazgos ÷ revisiones) × 100, sobre los 15 indicadores de la pantalla Calidad del dato.',
      calc: () => { const I = BITACORA.calidad(), t = I.reduce((a, x) => a + x.universo, 0), m = I.reduce((a, x) => a + x.casos.length, 0); return { v: t ? r1((1 - m / t) * 100) : null, n: t }; } },
    { id: 'cal_gps', nombre: 'Rondines con ruta GPS completa', u: '%', sentido: 'alto', metaDef: 95, fuente: 'Rondines (app del guardia)', def: 'Rondines terminados con al menos 10 puntos GPS; sin ellos la ruta no se puede comprobar.', formula: '(1 − rondines con menos de 10 puntos GPS ÷ rondines terminados) × 100.',
      calc: () => { const x = BITACORA.calidad().find(i => /muy pocos puntos GPS/.test(i.titulo)); return { v: x && x.universo ? r1((1 - x.casos.length / x.universo) * 100) : null, n: x ? x.universo : 0 }; } }
  ];
  const estado = (d, v) => {
    const m = metaDe(d); if (v == null) return ['Sin datos', '']; if (m == null) return ['Sin meta', ''];
    if (d.sentido === 'alto') return v >= m ? ['Cumple', 'ok'] : v >= m * 0.9 ? ['Cerca', 'warn'] : ['No cumple', 'mal'];
    return v <= m ? ['Cumple', 'ok'] : v <= m * 1.25 + (m === 0 ? 2 : 0) ? ['Cerca', 'warn'] : ['No cumple', 'mal'];
  };
  const fv = (d, v) => v == null ? '—' : v + (d.u ? ' ' + d.u : '');

  function respuestaHTML() {
    const m = METAS_RESP(), todas = V.incidencias(), con = todas.map(i => ({ i, t: respMin(i) })).filter(x => x.t != null), nuevas = todas.filter(i => i.origen !== 'legado');
    const sinHoras = todas.length - con.length, tt = con.map(x => x.t);
    let h = '<div class="kpis">' + kpi(tt.length ? r1(med(tt)) + ' min' : '—', 'Tiempo mediano de respuesta', tt.length && med(tt) <= m ? 'ok' : 'warn', 'meta: ' + m + ' min') + kpi(tt.length ? r1(tt.filter(x => x <= m).length / tt.length * 100) + ' %' : '—', 'Atendidas dentro de la meta', '', tt.filter(x => x <= m).length + ' de ' + tt.length) + kpi(tt.length ? r1(p90(tt)) + ' min' : '—', '9 de cada 10 se atienden en', '', 'percentil 90') + kpi(sinHoras, 'Incidencias sin horas', sinHoras > todas.length * 0.3 ? 'mal' : '', 'no entran al cálculo') + '</div>';
    const porCampo = {}; con.forEach(x => (porCampo[normCampo(x.i.campo)] = porCampo[normCampo(x.i.campo)] || []).push(x.t));
    const filas = Object.entries(porCampo).map(([c, t]) => ({ c, n: t.length, med: r1(med(t)), p90: r1(p90(t)), ok: r1(t.filter(x => x <= m).length / t.length * 100) })).sort((a, b) => b.med - a.med);
    h += card('Tiempo de respuesta por campo', '<p class="nota">Se calcula con las incidencias que tienen hora de reporte y de llegada, en el periodo y campo elegidos arriba. Un tiempo mayor a 12 horas se descarta por probable error de captura.</p>' + tabla([{ t: 'Campo', f: x => x.c }, { t: 'Incidencias', f: x => x.n }, { t: 'Mediana', f: x => x.med + ' min' }, { t: '9 de 10 en', f: x => x.p90 + ' min' }, { t: 'Dentro de la meta', h: 1, f: x => pill(x.ok + ' %', x.ok >= 80 ? 'ok' : x.ok >= 60 ? 'warn' : 'mal') }], filas));
    const meses = {}; con.forEach(x => { const d = new Date(x.i.fecha), k = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0'); (meses[k] = meses[k] || []).push(x.t); });
    const ks = Object.keys(meses).sort().slice(-12); if (ks.length > 1) h += card('Tiempo mediano de respuesta por mes (minutos)', lineas([{ nombre: 'Mediana', color: '#ffb35c', valores: ks.map(k => r1(med(meses[k]))) }, { nombre: 'Meta', color: '#6fe3a0', valores: ks.map(() => m) }], ks.map(k => k.slice(2))));
    const peores = con.slice().sort((a, b) => b.t - a.t).slice(0, 10);
    if (peores.length) h += card('Las 10 respuestas más lentas', tabla([{ t: 'Fecha', f: x => fmtFecha(x.i.fecha) }, { t: 'Campo', f: x => normCampo(x.i.campo) }, { t: 'Problema', f: x => x.i.problema || '' }, { t: 'Reporte', f: x => x.i.horaRep }, { t: 'Llegada', f: x => x.i.horaLleg }, { t: 'Tardó', h: 1, f: x => pill(x.t + ' min', 'mal') }], peores));
    if (nuevas.length && nuevas.some(i => respMin(i) == null)) h += '<p class="nota">Capturar la hora de reporte y la de llegada en cada incidencia es lo que permite medir esto; hoy faltan en ' + nuevas.filter(i => respMin(i) == null).length + ' de las ' + nuevas.length + ' incidencias nuevas del periodo.</p>';
    return h;
  }

  registrarVista({
    id: 'eficiencia', titulo: 'Indicadores de eficiencia', icono: '🎯', grupo: 'General', render(el) {
      const filas = IND.map(d => { let r; try { r = d.calc(); } catch (e) { r = { v: null, n: 0 }; } const e = estado(d, r.v); return { d, v: r.v, n: r.n, e, meta: metaDe(d), resp: respDe(d) }; });
      const cumple = filas.filter(x => x.e[1] === 'ok').length, medidos = filas.filter(x => x.e[0] !== 'Sin datos' && x.e[0] !== 'Sin meta').length;
      const editar = puedeEditar();
      el.innerHTML = '<div class="barra-acc"><button class="btn sec" id="efCsv">Descargar indicadores (CSV)</button></div><div class="kpis">' + kpi(cumple + ' de ' + medidos, 'Indicadores que cumplen su meta', medidos && cumple / medidos >= 0.8 ? 'ok' : 'warn') + kpi(filas.filter(x => x.e[1] === 'mal').length, 'No cumplen', filas.some(x => x.e[1] === 'mal') ? 'mal' : 'ok') + kpi(filas.filter(x => x.e[0] === 'Sin meta').length, 'Sin meta definida', '', 'la gerencia debe fijarla') + kpi(filas.filter(x => !x.resp).length, 'Sin responsable asignado', filas.some(x => !x.resp) ? 'warn' : 'ok') + '</div>' +
        '<details class="plan-acc"><summary>Hoja de indicadores</summary>' + card('', '<p class="nota">Cada indicador tiene su definición, su fórmula, una meta y un responsable. Se calculan con el periodo y campo elegidos arriba. Las metas son propuestas de partida para revisar con gerencia' + (editar ? '; toque una fila para cambiar la meta o asignar responsable.' : '.') + '</p>' +
          tabla([{ t: 'Indicador', f: x => x.d.nombre }, { t: 'Hoy', h: 1, f: x => '<b>' + esc(fv(x.d, x.v)) + '</b>' }, { t: 'Meta', f: x => x.meta == null ? 'Por definir' : (x.d.sentido === 'bajo' ? '≤ ' : '≥ ') + x.meta + (x.d.u ? ' ' + x.d.u : '') }, { t: 'Estado', h: 1, f: x => pill(x.e[0], x.e[1]) }, { t: 'Responsable', f: x => x.resp || 'Sin asignar' }, { t: 'Cómo se calcula', f: x => x.d.formula }, { t: 'Fuente', f: x => x.d.fuente }], filas, { click: editar ? 1 : 0, wrap: 1 })) + '</details>' +
        '<h3 class="sec">Tiempo de respuesta a incidencias</h3>' + respuestaHTML() +
        '<details class="plan-acc"><summary>Plan de acción: seguimiento hasta el cierre</summary>' + rmAccionesCard() + '</details>';
      let o = { recom: [] }; try { o = rpCompute(); } catch (e) { }
      try { rmPintarAcciones(el, o); } catch (e) { }
      if (editar) $$('tr.click', el).forEach(tr => tr.onclick = () => {
        const x = filas[+tr.dataset.i];
        dialogo('Meta y responsable', `<p><b>${esc(x.d.nombre)}</b></p><p class="nota">${esc(x.d.def)}</p><label>Meta ${x.d.u ? '(' + x.d.u + ')' : ''} — deje vacío si aún no se define<input type="number" step="any" id="efM" value="${x.meta == null ? '' : x.meta}"></label><label>Responsable del indicador<input id="efR" value="${esc(x.resp)}" placeholder="Nombre y puesto"></label>`,
          async d => { const mv = $('#efM', d).value.trim(); await dbPut('metas', { id: 'ind_' + x.d.id, meta: mv === '' ? '' : Number(mv), responsable: $('#efR', d).value.trim() }); render(el); });
      });
      $('#efCsv', el).onclick = () => { const q = v => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"'; descargar('Indicadores_eficiencia_' + isoDia(Date.now()) + '.csv', '﻿' + ['Indicador,Hoy,Meta,Estado,Responsable,Definición,Fórmula,Fuente'].concat(filas.map(x => [x.d.nombre, fv(x.d, x.v), x.meta == null ? 'Por definir' : x.meta, x.e[0], x.resp, x.d.def, x.d.formula, x.d.fuente].map(q).join(','))).join('\n'), 'text/csv;charset=utf-8'); };
    }
  });
  const render = el => VIEWS.find(v => v.id === 'eficiencia').render(el);
})();
