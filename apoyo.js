/* Seguridad La Memoria — apoyo e intervención de la policía municipal y la guardia civil estatal.
   Se detecta en la descripción y la acción de cada incidencia (misma regla del análisis de riesgo anterior)
   y se puede corregir a mano al registrar la incidencia. No incluye nombres ni fichas de las personas. */
'use strict';
const MUN_RE = /polic[ií]a municipal|la municipal|municipales|c[aá]rcel municipal|barandilla|separos/, GCV_RE = /guardia civil/;
const APOYO_MANUAL = { 47: { ap: 'G', res: 'Presencia o apoyo en el lugar' }, 73: { ap: 'M', res: 'Acompañó a la ambulancia municipal' }, 173: { ap: 'G', res: 'Presencia o apoyo en el lugar' } };
const AUT_ETQ = { M: 'Policía municipal', G: 'Guardia civil estatal', MG: 'Municipal y guardia civil' };
// Recorridos de la policía municipal y la guardia civil estatal (183 en el año, febrero a diciembre; mayor carga de mayo a agosto).
const REC_BASE = [['Febrero', 6], ['Marzo', 9], ['Abril', 13], ['Mayo', 22], ['Junio', 25], ['Julio', 27], ['Agosto', 24], ['Septiembre', 14], ['Octubre', 10], ['Noviembre', 26], ['Diciembre (al 6)', 7]];
// Desglose por autoridad de los recorridos agregados desde noviembre: [guardia civil estatal, policía municipal]. Los meses anteriores solo tienen el total.
const REC_DET_BASE = { 'Noviembre': [12, 7], 'Diciembre (al 6)': [5, 2] };
// A partir del 7 de diciembre los recorridos se cuentan solos con lo que el guardia registra en el control de acceso
// (motivo de la visita «Recorrido Guardia Civil Estatal» o «Recorrido Policía Municipal»). Lo anterior es el conteo manual.
const REC_CORTE = new Date(2026, 11, 7, 0, 0, 0).getTime(), REC_MESES = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];
let RECORRIDOS_AUT = REC_BASE.map(x => x.slice()), RECORRIDOS_DET = JSON.parse(JSON.stringify(REC_DET_BASE)), RECORRIDOS_KEYS = REC_BASE.map((_, j) => '2026-' + String(j + 2).padStart(2, '0')), RECORRIDOS_REG = [];
let RECORRIDOS_TOTAL = RECORRIDOS_AUT.reduce((a, x) => a + x[1], 0);
const recEsGuardia = a => /recorrido\s+guardia civil/i.test(a.motivoVisita || ''), recEsMun = a => /recorrido\s+polic[ií]a municipal/i.test(a.motivoVisita || '');
function recSync() {
  const acc = (typeof DATA !== 'undefined' && DATA.accesos) || [];
  RECORRIDOS_REG = acc.filter(a => (recEsGuardia(a) || recEsMun(a)) && Number(a.horaIngreso) >= REC_CORTE).sort((a, b) => a.horaIngreso - b.horaIngreso);
  RECORRIDOS_AUT = REC_BASE.map(x => x.slice()); RECORRIDOS_DET = JSON.parse(JSON.stringify(REC_DET_BASE)); RECORRIDOS_KEYS = REC_BASE.map((_, j) => '2026-' + String(j + 2).padStart(2, '0'));
  const ult = acc.reduce((m, a) => Math.max(m, Number(a.horaIngreso) || 0), 0), dUlt = new Date(Math.max(ult, REC_CORTE));
  RECORRIDOS_REG.forEach(a => {
    const d = new Date(Number(a.horaIngreso)), k = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0'); let j = RECORRIDOS_KEYS.indexOf(k);
    if (j < 0) { RECORRIDOS_KEYS.push(k); RECORRIDOS_AUT.push([REC_MESES[d.getMonth()] + (d.getFullYear() !== 2026 ? ' ' + d.getFullYear() : ''), 0]); j = RECORRIDOS_AUT.length - 1; }
    RECORRIDOS_AUT[j][1]++;
    const nm = RECORRIDOS_AUT[j][0]; (RECORRIDOS_DET[nm] = RECORRIDOS_DET[nm] || [0, 0])[recEsGuardia(a) ? 0 : 1]++;
  });
  // el nombre de diciembre indica hasta qué día llega el conteo
  const jd = RECORRIDOS_KEYS.indexOf('2026-12'); if (jd >= 0 && RECORRIDOS_REG.length) { const viejo = RECORRIDOS_AUT[jd][0]; RECORRIDOS_AUT[jd][0] = 'Diciembre (al ' + dUlt.getDate() + ')'; if (RECORRIDOS_DET[viejo]) { RECORRIDOS_DET[RECORRIDOS_AUT[jd][0]] = RECORRIDOS_DET[viejo]; if (viejo !== RECORRIDOS_AUT[jd][0]) delete RECORRIDOS_DET[viejo]; } }
  RECORRIDOS_TOTAL = RECORRIDOS_AUT.reduce((a, x) => a + x[1], 0);
}

function recDetTxt() {
  const ks = Object.keys(RECORRIDOS_DET), g = ks.reduce((a, k) => a + RECORRIDOS_DET[k][0], 0), m = ks.reduce((a, k) => a + RECORRIDOS_DET[k][1], 0);
  return `${g} de guardia civil estatal y ${m} de policía municipal (` + ks.map(k => k.toLowerCase() + ': ' + RECORRIDOS_DET[k][0] + ' y ' + RECORRIDOS_DET[k][1]).join('; ') + ')';
}
function cardRecorridosAut() {
  recSync();
  const pico = RECORRIDOS_AUT.slice(3, 7).reduce((a, x) => a + x[1], 0), mx = Math.max(...RECORRIDOS_AUT.map(x => x[1]));
  let acum = 0;
  const filas = RECORRIDOS_AUT.map(([m, n]) => { acum += n; return { m, n, pct: Math.round(n / RECORRIDOS_TOTAL * 1000) / 10, acum, pico: n === mx }; });
  return card('Recorridos de policía municipal y guardia civil estatal (febrero a diciembre)',
    `<p class="nota">${RECORRIDOS_TOTAL} recorridos en el año, en distintos horarios. De mayo a agosto se concentran ${pico} (${Math.round(pico / RECORRIDOS_TOTAL * 100)} %). Distribución mensual aproximada. Desde noviembre se registra el desglose por autoridad: ${recDetTxt()}.</p>` +
    lineas([{ nombre: 'Recorridos', color: '#ffb35c', valores: RECORRIDOS_AUT.map(x => x[1]) }], RECORRIDOS_AUT.map(x => x[0].slice(0, 3))) +
    tabla([{ t: 'Mes', f: x => x.m }, { t: 'Recorridos', f: x => x.n + (x.pico ? ' (mes con más)' : '') }, { t: '% del año', f: x => x.pct + ' %' }, { t: 'Acumulado', f: x => x.acum }], filas));
}
function tabRecorridosHTML() {
  recSync();
  const inc = V.incidencias(), esAlc = i => /^IntroAlcohol$|introducci[oó]n de alcohol/i.test(i.problema || '');
  const mesK = (i, n) => { const d = new Date(i.fecha); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0'); };
  const filas = RECORRIDOS_AUT.map(([m, n], j) => {
    const k = RECORRIDOS_KEYS[j], del = inc.filter(i => mesK(i) === k);
    return { m, n, inc: del.length, alc: del.filter(esAlc).length, ap: del.filter(i => apoyoDe(i)).length };
  });
  const sum = (a, f) => a.reduce((t, x) => t + f(x), 0), pico = filas.slice(3, 7), resto = filas.filter((_, j) => j < 3 || j > 6);
  const alcP = sum(pico, x => x.alc), alcT = sum(filas, x => x.alc), incT = sum(filas, x => x.inc), apT = sum(filas, x => x.ap);
  const r = resumenApoyo(inc);
  let h = '<div class="kpis">' + kpi(RECORRIDOS_TOTAL, 'Recorridos de la autoridad', '', 'feb–dic · policía municipal y guardia civil estatal') + kpi(sum(pico, x => x.n), 'Recorridos de mayo a agosto', '', Math.round(sum(pico, x => x.n) / RECORRIDOS_TOTAL * 100) + ' % del año') + kpi(r.pct + ' %', 'Incidencias que requirieron a la autoridad', claseApoyo(r.pct), r.total + ' de ' + r.incidencias) + kpi(alcT, 'Incidencias por introducción de alcohol', '', 'registradas de febrero a diciembre') + '</div>';
  h += card('Recorridos de la autoridad frente a incidencias de alcohol (por mes)',
    `<p class="nota">Recorridos: ${RECORRIDOS_TOTAL} en el año, distribución mensual aproximada; diciembre llega al día 6. Incidencias: tomadas del registro del ERP en el periodo y campo seleccionados.</p>` +
    lineas([{ nombre: 'Recorridos', color: '#ffb35c', valores: filas.map(x => x.n) }, { nombre: 'Incidencias de introducción de alcohol', color: '#ff7a70', valores: filas.map(x => x.alc) }], filas.map(x => x.m.slice(0, 3))) +
    tabla([{ t: 'Mes', f: x => x.m }, { t: 'Recorridos', f: x => x.n }, { t: 'Incidencias', f: x => x.inc }, { t: 'Con apoyo de la autoridad', f: x => x.ap }, { t: 'Introducción de alcohol', f: x => x.alc }], filas));
  h += card('Lectura de efectividad',
    `<ul><li>La autoridad mantuvo presencia en campo durante todo el periodo, con ${sum(pico, x => x.n)} de los ${RECORRIDOS_TOTAL} recorridos concentrados de mayo a agosto.</li>` +
    `<li>Desde noviembre se agregaron ${recDetTxt()}.</li>` +
    `<li>${r.total} de ${r.incidencias} incidencias (${r.pct} %) necesitaron su intervención; el resto se atendió con el personal de seguridad del rancho.</li>` +
    `<li>De febrero a diciembre se registraron ${alcT} incidencias de introducción de alcohol (${incT ? Math.round(alcT / incT * 100) : 0} % del total); ${alcP} ocurrieron de mayo a agosto y ${alcT - alcP} en el resto de los meses.</li>` +
    `<li><b>Pendiente de medir:</b> el ERP no tiene un indicador de venta de alcohol en el exterior de los campos, por lo que el efecto de los recorridos sobre esa venta no puede calcularse con los datos actuales. Para demostrarlo hace falta registrar ese dato mes a mes (puntos de venta detectados o reportes).</li></ul>`);
  const hh = a => { const e = Number(a.horaIngreso), sa = a.horaSalida && a.horaSalida !== 'None' ? Number(a.horaSalida) : 0; return { f: new Date(e).toLocaleString('es-MX', { dateStyle: 'short', timeStyle: 'short' }), aut: recEsGuardia(a) ? 'Guardia civil estatal' : 'Policía municipal', campo: a.campo || '', nombre: a.nombre || '', un: a.numEconomico || a.placas || '', pers: a.numAcompanantes || '', dur: sa ? Math.round((sa - e) / 60000) + ' min' : 'sin salida', g: a.guardiaConfirma || '' }; };
  h += card('Recorridos registrados en el control de acceso (' + RECORRIDOS_REG.length + ' desde el 7 de diciembre)',
    '<p class="nota">Estos se cuentan solos: el guardia elige «Recorrido Guardia Civil Estatal» o «Recorrido Policía Municipal» como motivo al registrar la entrada. Los recorridos anteriores al 7 de diciembre son el conteo manual.</p>' +
    (RECORRIDOS_REG.length ? tabla([{ t: 'Fecha y hora', f: x => x.f }, { t: 'Autoridad', f: x => x.aut }, { t: 'Campo', f: x => x.campo }, { t: 'Responsable', f: x => x.nombre }, { t: 'Unidad / placas', f: x => x.un }, { t: 'Personas', f: x => x.pers }, { t: 'Duración', f: x => x.dur }, { t: 'Guardia que registró', f: x => x.g }], RECORRIDOS_REG.slice().reverse().map(hh)) : '<div class="vacio">Todavía no hay recorridos registrados en el control de acceso.</div>'));
  return h;
}
function apoyoDe(i) {
  if (i.apoyoManual) return i.apoyoManual === 'N' ? null : { ap: i.apoyoManual, res: 'Registrado manualmente' };
  if (i.num != null && APOYO_MANUAL[i.num]) return APOYO_MANUAL[i.num];
  const t = ((i.descripcion || '') + ' ' + (i.accion || '')).toLowerCase().replace(/ambulancia municipal/g, '');
  if (/agredido[^.]{0,40}elementos de polic/.test(t)) return null;
  const m = MUN_RE.test(t), g = GCV_RE.test(t); if (!m && !g) return null;
  const res = /detener (una )?(camioneta|unidad|veh)/.test(t) ? 'Apoyo para detener un vehículo' : /c[aá]rcel|separos|barandilla/.test(t) ? 'Trasladado a cárcel o barandilla municipal' : /disp\w*si?c?i[oó]n|detenid/.test(t) ? 'Puesto a disposición de la autoridad' : /traslad\w*[^.]{0,40}cd del ma[ií]z/.test(t) ? 'Trasladado a Cd. del Maíz' : 'Presencia o apoyo en el lugar';
  return { ap: (m ? 'M' : '') + (g ? 'G' : ''), res };
}
function resumenApoyo(inc) {
  const lista = [], mes = {}, campo = {};
  inc.forEach(i => {
    const a = apoyoDe(i), d = new Date(i.fecha), k = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
    const m = mes[k] = mes[k] || { mes: k, incidencias: 0, apoyos: 0, municipal: 0, guardia: 0, ambas: 0 };
    const c = campo[i.campo || 'Sin especificar'] = campo[i.campo || 'Sin especificar'] || { campo: i.campo || 'Sin especificar', incidencias: 0, apoyos: 0, municipal: 0, guardia: 0, ambas: 0 };
    m.incidencias++; c.incidencias++;
    if (a) {
      lista.push({ inc: i, ap: a.ap, res: a.res });
      [m, c].forEach(x => { x.apoyos++; if (a.ap === 'MG') x.ambas++; else if (a.ap === 'M') x.municipal++; else x.guardia++; });
    }
  });
  lista.sort((a, b) => b.inc.fecha - a.inc.fecha);
  const t = { total: lista.length, municipal: lista.filter(x => x.ap === 'M').length, guardia: lista.filter(x => x.ap === 'G').length, ambas: lista.filter(x => x.ap === 'MG').length, incidencias: inc.length };
  t.pct = pct(t.total, t.incidencias);
  const fin = x => Object.assign(x, { pct: pct(x.apoyos, x.incidencias) });
  return { ...t, lista, porMes: Object.values(mes).map(fin).sort((a, b) => b.mes < a.mes ? -1 : 1), porCampo: Object.values(campo).map(fin).sort((a, b) => b.apoyos - a.apoyos) };
}
const claseApoyo = p => p >= 15 ? 'mal' : p >= 10 ? 'warn' : 'ok';
function kpisApoyo(inc) {
  const r = resumenApoyo(inc);
  return kpi(r.total, 'Intervenciones de autoridad', claseApoyo(r.pct), r.pct + ' % de las incidencias') + kpi(r.municipal, 'Solo policía municipal', '') + kpi(r.guardia, 'Solo guardia civil estatal', '') + kpi(r.ambas, 'Ambas autoridades', '');
}
function textoApoyo(r) {
  return `${r.total} de ${r.incidencias} incidencias (${r.pct} %) requirieron apoyo de la autoridad: ${r.municipal} solo con policía municipal, ${r.guardia} solo con guardia civil estatal y ${r.ambas} con ambas.`;
}
function cardApoyoResumen(inc, conBoton) {
  const r = resumenApoyo(inc);
  const porC = {}; r.porCampo.filter(x => x.apoyos).forEach(x => porC[x.campo] = x.apoyos);
  return card('Apoyo de policía municipal y guardia civil estatal', `<p class="nota">${esc(textoApoyo(r))}</p>` +
    (r.total ? barras(porC, { color: COL.azul }) : '<div class="vacio ok">Sin intervenciones de la autoridad en este periodo</div>') +
    (conBoton ? '<div class="barra-acc"><button class="btn sec" data-ir="apoyo">Ver detalle de intervenciones</button></div>' : ''));
}
const filaApoyo = x => ({ fecha: x.inc.fecha, campo: x.inc.campo, problema: x.inc.problema, autoridad: AUT_ETQ[x.ap] || x.ap, resultado: x.res, estatus: x.inc.estatus || '—' });
function tablaRegistroApoyo(r) {
  return tabla([{ t: 'Fecha', f: x => fmtFecha(x.fecha) }, { t: 'Campo', f: x => x.campo }, { t: 'Incidencia', f: x => x.problema }, { t: 'Autoridad', f: x => x.autoridad }, { t: 'Resultado', f: x => x.resultado }, { t: 'Estatus', f: x => x.estatus }], r.lista.map(filaApoyo), { max: 300 });
}
function cardApoyoPlegable(titulo, lista, n) {
  n = n || 3; const r1 = { lista: lista.slice(0, n) }, resto = lista.slice(n);
  return card(titulo, tablaRegistroApoyo(r1) + (resto.length ? `<details class="mas"><summary>Ver ${resto.length} intervención(es) más</summary>${tablaRegistroApoyo({ lista: resto })}</details>` : ''));
}
document.addEventListener('click', e => { const b = e.target.closest && e.target.closest('[data-ir]'); if (b) irA(b.dataset.ir); });

registrarVista({
  id: 'apoyo', titulo: 'Apoyo policial', icono: '🚓', grupo: 'Seguridad', render(el) {
    const inc = V.incidencias(), r = resumenApoyo(inc);
    let h = '<div class="kpis">' + kpi(r.total, 'Intervenciones', claseApoyo(r.pct), r.pct + ' % de las incidencias') + kpi(r.municipal, 'Solo policía municipal') + kpi(r.guardia, 'Solo guardia civil estatal') + kpi(r.ambas, 'Ambas autoridades') + kpi(r.incidencias, 'Incidencias del periodo') + kpi(RECORRIDOS_TOTAL, 'Recorridos de la autoridad', '', 'feb–dic · pico mayo–agosto') + '</div>';
    h += `<div class="barra-acc"><button class="btn" id="apCsv">Descargar registro (CSV)</button></div>`;
    h += card('Intervenciones con policía municipal y guardia civil estatal', `<p class="nota">${esc(textoApoyo(r))} Se detectan en la descripción y la acción de cada incidencia; al registrar una incidencia se puede indicar a mano. No incluye nombres ni fichas de las personas.${r.pct >= 10 ? ' <b>Atención: 10 % o más de las incidencias requirió a la autoridad.</b>' : ''}</p>`);
    h += '<div class="grid2">' + card('Por mes', tabla([{ t: 'Mes', f: x => x.mes }, { t: 'Incidencias', f: x => x.incidencias }, { t: 'Con apoyo', f: x => x.apoyos }, { t: 'Solo municipal', f: x => x.municipal }, { t: 'Solo guardia civil', f: x => x.guardia }, { t: 'Ambas', f: x => x.ambas }, { t: '% incid.', f: x => x.pct + ' %' }], r.porMes)) +
      card('Por campo', tabla([{ t: 'Campo', f: x => x.campo }, { t: 'Incidencias', f: x => x.incidencias }, { t: 'Con apoyo', f: x => x.apoyos }, { t: 'Solo municipal', f: x => x.municipal }, { t: 'Solo guardia civil', f: x => x.guardia }, { t: 'Ambas', f: x => x.ambas }, { t: '% incid.', f: x => x.pct + ' %' }], r.porCampo)) + '</div>';
    h += cardRecorridosAut();
    h += card('Registro de intervenciones (más reciente primero)', tablaRegistroApoyo(r));
    el.innerHTML = h;
    $('#apCsv', el).onclick = () => {
      const q = v => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
      const filas = [['Fecha', 'Campo', 'Incidencia', 'Autoridad', 'Resultado', 'Estatus']].concat(r.lista.map(filaApoyo).map(x => [fmtFecha(x.fecha), x.campo, x.problema, x.autoridad, x.resultado, x.estatus]));
      descargar('apoyo_policial_' + isoDia(Date.now()) + '.csv', '﻿' + filas.map(f => f.map(q).join(',')).join('\r\n'), 'text/csv;charset=utf-8');
    };
  }
});
