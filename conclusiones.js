/* Seguridad La Memoria — botón "Actualizar conclusiones" (Análisis de riesgo > pestaña Conclusiones).
   Recalcula con los datos que hay en el ERP en este momento: qué cambió desde la última actualización, diagnóstico,
   metas y objetivos, efectividad (últimas 4 semanas vs. 4 anteriores) y escenarios a 4 semanas.
   No modifica ningún dato: solo guarda un resumen pequeño de cada actualización (historial) en la configuración. */
'use strict';
const CON_KEY = 'concl_hist';
const conHist = () => { const h = cfgGet(CON_KEY, []); return Array.isArray(h) ? h : []; };
const conFmt = ms => { const d = new Date(ms); return d.toLocaleDateString('es-MX', { day: 'numeric', month: 'short', year: 'numeric' }) + ' ' + d.toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit', hour12: false }); };
const conN = v => v == null || isNaN(v) ? '—' : String(Math.round(v * 10) / 10);

// Estado actual (todo calculado con rpCompute y los datos vivos)
function conBuild(o) {
  if (typeof accAjustaEval === 'function') accAjustaEval(o);
  const k = o.kpi, ref = o.ref, dia = 864e5;
  const semC = o.inc_sem_tot.slice().sort((a, b) => a.inicio < b.inicio ? 1 : -1).filter(r => rpIso(rpU(r.inicio) + 6 * dia) <= k.inc_hasta); // semanas completas, recientes primero
  const ult = semC.slice(0, 4), prev = semC.slice(4, 8);
  const incUlt = o.inc.filter(r => ult.some(w => w.inicio === r.inicio)), incPrev = o.inc.filter(r => prev.some(w => w.inicio === r.inicio));
  const opSem = {}; o.op.forEach(r => { const x = opSem[r.inicio] = opSem[r.inicio] || { p: 0, r: 0 }; x.p += r.rondProg; x.r += r.rondReal; });
  const opW = Object.keys(opSem).sort().reverse().filter(w => rpIso(rpU(w) + 6 * dia) <= k.op_hasta);
  const rond = ws => { let p = 0, r = 0; ws.forEach(w => { p += opSem[w].p; r += opSem[w].r; }); return p ? rpPct(r, p) : null; };
  const efect = [];
  const add = (nombre, ahora, antes, menorMejor, unidad) => {
    let v = 'Sin datos suficientes';
    if (ahora != null && antes != null) { const dif = ahora - antes, tol = Math.max(Math.abs(antes) * .15, unidad === '%' ? 2 : 1); v = Math.abs(dif) <= tol ? 'Sin cambio claro' : ((dif < 0) === menorMejor ? 'Mejora' : 'Empeora'); }
    efect.push({ nombre, ahora, antes, unidad, veredicto: v });
  };
  const hay = ult.length === 4 && prev.length === 4;
  add('Incidencias (4 semanas)', hay ? ult.reduce((s, r) => s + r.n, 0) : null, hay ? prev.reduce((s, r) => s + r.n, 0) : null, true, 'n');
  add('Introducción de alcohol', hay ? incUlt.filter(r => r.a).length : null, hay ? incPrev.filter(r => r.a).length : null, true, 'n');
  add('Casos con malla perimetral', hay ? incUlt.filter(r => r.m).length : null, hay ? incPrev.filter(r => r.m).length : null, true, 'n');
  add('Incidencias de peso 4-5 (graves)', hay ? incUlt.filter(r => r.peso >= 4).length : null, hay ? incPrev.filter(r => r.peso >= 4).length : null, true, 'n');
  add('Rondines realizados vs. programados', opW.length >= 8 ? rond(opW.slice(0, 4)) : null, opW.length >= 8 ? rond(opW.slice(4, 8)) : null, false, '%');
  // escenarios a 4 semanas con las sumas móviles de 4 semanas de las últimas 12 semanas completas
  const nn = semC.map(r => r.n), roll = []; for (let i = 0; i + 4 <= Math.min(nn.length, 12); i++) roll.push(nn.slice(i, i + 4).reduce((a, b) => a + b, 0));
  const esc4 = roll.length ? { tendencia: roll[0], mejor: Math.min(...roll), peor: Math.max(...roll), n: roll.length } : null;
  // objetivos: a 30 días la mitad del camino hacia la meta; a plazo mediano la meta
  const metas = o.metas_res.map((m, i) => {
    const def = o.metas[i], v = parseFloat(String(m.valor).replace(',', '.')); let obj30 = '—';
    if (m.estado !== 'Cumple' && m.estado !== 'Sin datos' && !isNaN(v)) { const mid = (v + def.meta) / 2, u = def.unidad === '%' ? ' %' : ''; obj30 = (def.sentido === 'mayor' ? '≥ ' : '≤ ') + (def.sentido === 'mayor' ? Math.ceil(mid * 10) / 10 : Math.floor(mid * 10) / 10) + u; }
    else if (m.estado === 'Cumple') obj30 = 'Mantener';
    return Object.assign({}, m, { obj30 });
  });
  const rs = calcRiesgoPorCampo(), glob = riesgoGlobal(rs);
  const fresco = (ms, lim) => ms == null ? null : Math.round((Date.now() - ms) / dia);
  const ult_ = a => a.length ? Math.max(...a) : null;
  const frescura = [
    ['Incidencias', DATA.incidencias.length, fresco(ult_(DATA.incidencias.map(i => i.fecha)))],
    ['Rondines', DATA.rondines.length, fresco(ult_(DATA.rondines.map(i => i.inicio)))],
    ['Accesos', DATA.accesos.length, fresco(ult_(DATA.accesos.map(i => i.horaIngreso)))],
    ['Control operativo (semanas capturadas)', DATA.operativo.length, fresco(ult_(DATA.operativo.map(i => i.fecha)))]
  ];
  const snap = {
    t: Date.now(), inc: k.incidencias, indice: k.indice, cierre: k.pct_cierre, abiertas: k.abiertas, malla: k.malla_pct, alc: k.alc_pct, rond: k.rond_cumpl, apoyo: k.apoyo_pct,
    cumplen: o.resumenMA.cumplen, metasTot: o.resumenMA.total, criticas: o.resumenMA.criticas, global: glob.puntos, accOp: accOpStats().total, nrond: DATA.rondines.length, nacc: DATA.accesos.length, nop: DATA.operativo.length,
    campos: o.campos.reduce((a, c) => { a[c.campo] = c.indice; return a; }, {})
  };
  return { o, k, efect, esc4, metas, glob, frescura, snap, ult, prev };
}

function conDelta(a, b, menorMejor) {
  if (a == null || b == null || isNaN(a) || isNaN(b)) return '<span class="nota">—</span>';
  const d = Math.round((a - b) * 10) / 10; if (d === 0) return '＝';
  return pill((d > 0 ? '▲ +' : '▼ ') + d, (d < 0) === menorMejor ? 'ok' : 'mal');
}
const conVer = v => pill(v, v === 'Mejora' ? 'ok' : v === 'Empeora' ? 'mal' : v === 'Sin cambio claro' ? 'warn' : '');

function conHTML(c, guardado) {
  const { o, k, efect, esc4, metas, glob, frescura, snap } = c, hist = conHist(), last = hist.length ? hist[hist.length - 1] : null;
  let h = `<div class="barra-acc"><button class="btn" id="conAct">🔄 Actualizar conclusiones</button><button class="btn sec" id="conPdf">Imprimir / guardar PDF</button></div>`;
  h += `<p class="nota">${last ? 'Última actualización guardada: <b>' + esc(conFmt(last.t)) + '</b>.' : 'Aún no se ha guardado ninguna actualización: al pulsar el botón se guarda la primera y a partir de ahí se compara contra ella.'} Después de cargar o importar datos nuevos (incidencias, rondines, accesos, control operativo), pulsa <b>Actualizar conclusiones</b>.</p>`;
  // 1. frescura
  h += card('1. Datos con los que se calcula (corte de hoy)', tabla([{ t: 'Fuente', f: r => r[0] }, { t: 'Registros', h: 1, f: r => rpFn(r[1]) }, { t: 'Último registro', f: r => r[2] == null ? '—' : r[2] <= 1 ? 'hoy / ayer' : 'hace ' + r[2] + ' días' }, { t: 'Aviso', h: 1, f: r => r[2] != null && r[2] > 10 ? pill('Más de 10 días sin captura', 'warn') : '' }], frescura) + `<div class="nota">Incidencias del ${esc(rpDl(k.inc_desde))} al ${esc(rpDl(k.inc_hasta))}; control operativo del ${esc(rpDl(k.op_desde))} al ${esc(rpDl(k.op_hasta))}. Si una fuente lleva días sin captura, las conclusiones de esa parte pueden verse mejor o peor de lo real.</div>`);
  // 2. qué cambió
  const fila = [['Incidencias registradas', 'inc', true], ['Índice de riesgo (%)', 'indice', true], ['Casos cerrados (%)', 'cierre', false], ['Casos abiertos', 'abiertas', true], ['Casos con malla (%)', 'malla', true], ['Casos con alcohol (%)', 'alc', true], ['Rondines realizados vs. programados (%)', 'rond', false], ['Incidencias con apoyo policial (%)', 'apoyo', true], ['Accesos registrados (control operativo)', 'accOp', false], ['Metas cumplidas', 'cumplen', false], ['Alertas críticas', 'criticas', true], ['Índice ponderado general', 'global', true]];
  h += card('2. Qué cambió desde la última actualización', last ? tabla([{ t: 'Indicador', f: r => r[0] }, { t: 'Antes (' + conFmt(last.t).split(' ').slice(0, 3).join(' ') + ')', h: 1, f: r => conN(last[r[1]]) }, { t: 'Ahora', h: 1, f: r => conN(snap[r[1]]) }, { t: 'Cambio', h: 1, f: r => conDelta(snap[r[1]], last[r[1]], r[2]) }], fila) + `<div class="nota">Registros nuevos desde entonces: ${snap.inc - last.inc >= 0 ? '+' : ''}${snap.inc - last.inc} incidencias, ${snap.nrond - (last.nrond || 0) >= 0 ? '+' : ''}${snap.nrond - (last.nrond || 0)} rondines, ${snap.nacc - (last.nacc || 0) >= 0 ? '+' : ''}${snap.nacc - (last.nacc || 0)} accesos, ${snap.nop - (last.nop || 0) >= 0 ? '+' : ''}${snap.nop - (last.nop || 0)} capturas de control operativo.</div>` : '<p class="nota">Todavía no hay una actualización anterior para comparar. Pulsa el botón para guardar la primera.</p>');
  // 3. diagnóstico
  const top = o.inc_cat.slice(0, 3), cp = o.campos.slice().sort((a, b) => b.puntos - a.puntos).slice(0, 3);
  h += card('3. Diagnóstico actual: ' + esc(o.eval.nivel), `<p class="take">${esc(o.eval.s)}</p><div class="grid2"><div><h4>Lo que va bien</h4><ul>${o.eval.ok.map(x => `<li>${esc(x)}</li>`).join('') || '<li>—</li>'}</ul></div><div><h4>Lo que preocupa</h4><ul>${o.eval.bad.map(x => `<li>${esc(x)}</li>`).join('') || '<li>—</li>'}</ul></div></div>` +
    `<h4>Categorías que más pesan</h4>` + tabla([{ t: 'Categoría', f: r => r.categoria }, { t: 'Casos', h: 1, f: r => r.n }, { t: 'Puntos de riesgo', h: 1, f: r => r.puntos }, { t: 'Casos abiertos', h: 1, f: r => r.abiertas }], top) +
    `<h4>Campos con más puntos de riesgo</h4>` + tabla([{ t: 'Campo', f: r => r.campo }, { t: 'Prioridad', f: r => r.prioridad }, { t: 'Motivo', f: r => r.motivo }], cp));
  // 4. metas y objetivos
  h += card('4. Metas y objetivos', `<p class="nota">La meta es la que ya tiene el ERP (pestaña Metas y alertas). El objetivo a 30 días es la mitad del camino entre el valor de hoy y la meta; el objetivo final es la meta. Son propuestas para revisar con gerencia.</p>` +
    tabla([{ t: 'Indicador', f: r => r.indicador }, { t: 'Periodo', f: r => r.periodo }, { t: 'Hoy', h: 1, f: r => r.valor }, { t: 'Objetivo a 30 días', h: 1, f: r => r.obj30 }, { t: 'Meta final', h: 1, f: r => r.meta }, { t: 'Estado', h: 1, f: r => pill(r.estado, r.estado === 'Cumple' ? 'ok' : r.estado === 'Cerca' ? 'warn' : r.estado === 'No cumple' ? 'mal' : '') }], metas) + `<div class="nota">${o.resumenMA.cumplen} de ${o.resumenMA.total} metas cumplidas.</div>`);
  // 5. efectividad
  h += card('5. Efectividad: últimas 4 semanas completas vs. las 4 anteriores', tabla([{ t: 'Indicador', f: r => r.nombre }, { t: 'Antes', h: 1, f: r => conN(r.antes) + (r.antes != null && r.unidad === '%' ? ' %' : '') }, { t: 'Ahora', h: 1, f: r => conN(r.ahora) + (r.ahora != null && r.unidad === '%' ? ' %' : '') }, { t: 'Lectura', h: 1, f: r => conVer(r.veredicto) }], efect) +
    `<div class="nota">"Sin cambio claro" significa que la diferencia es menor a 15 % (o 2 puntos en porcentajes). Esta lectura compara periodos; no prueba que una medida concreta sea la causa. Para atribuir un efecto a una medida hay que tener su fecha de inicio y comparar antes y después.</div>`);
  // 6. escenarios
  h += card('6. Escenarios para las próximas 4 semanas', esc4 ? tabla([{ t: 'Escenario', f: r => r[0] }, { t: 'Incidencias esperadas (4 semanas)', h: 1, f: r => r[1] }, { t: 'Cómo se calcula', f: r => r[2] }], [
    ['Sigue como las últimas 4 semanas', esc4.tendencia, 'Suma de las últimas 4 semanas completas'],
    ['Se repite la mejor racha reciente', esc4.mejor, 'La menor suma de 4 semanas entre las últimas ' + (esc4.n + 3) + ' semanas'],
    ['Se repite la peor racha reciente', esc4.peor, 'La mayor suma de 4 semanas entre las últimas ' + (esc4.n + 3) + ' semanas']]) + `<div class="nota">Son rangos con lo ocurrido; no son pronósticos. Sirven para dimensionar la carga de atención y la meta mensual de incidencias.</div>` : '<p class="nota">Se necesitan al menos 4 semanas completas de incidencias.</p>');
  // 7. historial
  h += card('7. Historial de actualizaciones', hist.length ? tabla([{ t: 'Fecha', f: r => conFmt(r.t) }, { t: 'Incidencias', h: 1, f: r => r.inc }, { t: 'Índice de riesgo %', h: 1, f: r => conN(r.indice) }, { t: 'Cierre %', h: 1, f: r => conN(r.cierre) }, { t: 'Rondines %', h: 1, f: r => conN(r.rond) }, { t: 'Metas cumplidas', h: 1, f: r => r.cumplen + ' de ' + r.metasTot }], hist.slice().reverse()) : '<p class="nota">Sin actualizaciones guardadas.</p>');
  return h;
}

function tabConclusionesHTML(o) { try { return conHTML(conBuild(o)); } catch (e) { return '<p class="nota">No se pudieron calcular las conclusiones: ' + esc(e.message) + '</p>'; } }

function conBind(el, o) {
  const a = $('#conAct', el); if (!a) return;
  a.onclick = async () => {
    a.disabled = true; a.textContent = 'Calculando…';
    try {
      const frescoO = rpCompute(), c = conBuild(frescoO), h = conHist().concat([c.snap]).slice(-30);
      await cfgSet(CON_KEY, h);
      if (typeof RP_TAB !== 'undefined') RP_TAB = 'tcon';
      toast('Conclusiones actualizadas con los datos de hoy', 'ok');
      const v = VIEWS.find(x => x.id === 'riesgo'); if (v) v.render(el);
    } catch (e) { toast('No se pudo actualizar: ' + e.message, 'error'); a.disabled = false; a.textContent = '🔄 Actualizar conclusiones'; }
  };
  const p = $('#conPdf', el); if (p) p.onclick = () => window.print();
}
