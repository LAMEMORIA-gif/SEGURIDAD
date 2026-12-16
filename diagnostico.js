/* Seguridad La Memoria — Diagnóstico automático (menú, debajo de Análisis de riesgo).
   Se genera solo, con los datos que hay en el ERP en el momento de abrirlo (o de recargarlo tras importar/sincronizar).
   Siempre usa TODO el periodo, sin importar el filtro de Periodo activo. No modifica datos; solo guarda un resumen
   pequeño de cada corte (el mismo historial de "Conclusiones") para poder decir qué cambió desde la última vez.
   Imprimir / guardar PDF y Descargar para imprimir (archivo HTML). */
'use strict';
const DG_MES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const dgMes = m => DG_MES[+m.slice(5, 7) - 1] + ' ' + m.slice(0, 4);
const dgMesC = m => DG_MES[+m.slice(5, 7) - 1];
const dgDow = f => new Date(f + 'T12:00:00').getDay(); // 0 domingo … 6 sábado
const dgPct = (a, b) => b ? Math.round(a / b * 1000) / 10 : null;
const dgBase = c => String(c).replace(/^(Campo|Galeras)\s+/i, '');
const dgList = a => a.length <= 1 ? a.join('') : a.slice(0, -1).join(', ') + ' y ' + a[a.length - 1];

// Calcula con TODO el periodo (sin tocar el filtro que tenga el usuario)
function dgCompute() {
  const f0 = Object.assign({}, F);
  try { F.periodo = 'todo'; F.campo = ''; F.depto = ''; F.sub = ''; F.q = ''; F.desde = ''; F.hasta = ''; F.mesSel = ''; return rpCompute(); }
  finally { Object.assign(F, f0); }
}

// Redacta el diagnóstico: cada frase sale de los datos; si un dato no existe, la frase no aparece.
function dgBuild(o, c) {
  const k = o.kpi, inc = o.inc, op = o.op, tot = inc.length, out = { cambio: null };
  const ultMes = k.inc_hasta ? k.inc_hasta.slice(0, 7) : '';
  const finMes = k.inc_hasta && rpIso(rpU(k.inc_hasta) + 864e5).slice(8, 10) === '01'; // el corte es el último día del mes
  const meses = o.inc_mes_tot.filter(m => finMes || m.mes < ultMes); // meses completos
  const mesAct = o.inc_mes_tot.find(m => m.mes === ultMes && !finMes);
  const pico = meses.slice().sort((a, b) => b.n - a.n)[0], ultC = meses[meses.length - 1];

  // ---------- dónde está el riesgo ----------
  const riesgo = [];
  if (tot) {
    riesgo.push('Previsión Social concentra ' + rpPc(k.ps_pct) + ' de las incidencias y ' + rpPc(k.ps_pts_pct) + ' de los puntos de riesgo (' + rpFn(k.ps_n) + ' de ' + rpFn(tot) + ' casos).');
    const fin = inc.filter(r => { const d = dgDow(r.fecha); return d === 0 || d === 6; }).length, dom = inc.filter(r => dgDow(r.fecha) === 0).length;
    riesgo.push('Fines de semana: ' + rpPc(dgPct(fin, tot)) + ' de las incidencias ocurrieron en sábado o domingo; solo el domingo, ' + rpPc(dgPct(dom, tot)) + '.');
    const g = {}; inc.forEach(r => { const b = dgBase(r.campo); g[b] = (g[b] || 0) + 1; });
    const top = Object.entries(g).sort((a, b) => b[1] - a[1]).slice(0, 2);
    if (top.length) riesgo.push('Por campo (incluyendo sus galeras): ' + top.map(t => t[0] + ' ' + rpPc(dgPct(t[1], tot))).join(' y ') + ', que juntos suman ' + rpPc(dgPct(top.reduce((s, t) => s + t[1], 0), tot)) + ' de las incidencias.');
    riesgo.push('Perímetro: la malla perimetral interviene en ' + rpPc(k.malla_pct) + ' de las incidencias y el alcohol se menciona en ' + rpPc(k.alc_pct) + '.');
    const cats = o.inc_cat.slice().sort((a, b) => b.n - a.n).slice(0, 2);
    if (cats.length) {
      let t = 'Por tipo, las categorías más grandes son ' + cats.map(x => x.categoria.toLowerCase() + ' (' + x.n + ')').join(' y ') + '.';
      const alc = inc.filter(r => r.catn === 'Introducción de alcohol'), alcF = alc.filter(r => { const d = dgDow(r.fecha); return d === 0 || d === 6; }).length;
      if (alc.length) t += ' De los ' + alc.length + ' casos de introducción de alcohol, ' + alcF + ' fueron en fin de semana.';
      riesgo.push(t);
    }
    const rojos = o.campos.filter(x => x.indice != null && x.indice >= 70 && x.incidencias >= 5);
    if (rojos.length) riesgo.push('Campos con índice de riesgo en rojo (70 % o más): ' + rojos.map(x => x.campo + ' (' + rpPc(x.indice) + ', ' + x.incidencias + ' incidencias, ' + x.abiertas + ' abiertas)').join('; ') + '.');
    riesgo.push(o.resumenMA.criticas + ' alertas críticas y ' + o.resumenMA.atencion + ' de atención; ' + o.resumenMA.cumplen + ' de ' + o.resumenMA.total + ' metas cumplidas.');
  }

  // ---------- lo que funciona ----------
  const ok = [];
  if (pico && ultC && pico.mes !== ultC.mes && ultC.n < pico.n) ok.push('Las incidencias bajan frente al pico: ' + dgMesC(pico.mes) + ' tuvo ' + pico.n + ' y ' + dgMesC(ultC.mes) + ' cerró en ' + ultC.n + '.' + (mesAct ? ' ' + dgMesC(mesAct.mes).replace(/^./, x => x.toUpperCase()) + ' lleva ' + mesAct.n + ' hasta el ' + rpDl(k.inc_hasta) + ' (mes incompleto).' : ''));
  const e0 = c.efect[0]; if (e0 && e0.ahora != null && e0.antes != null && e0.ahora < e0.antes) ok.push('En las últimas 4 semanas completas hubo ' + e0.ahora + ' incidencias contra ' + e0.antes + ' en las 4 anteriores.');
  const accM = o.op_mes_tot.filter(m => m.acc_cumpl != null).slice(-4);
  if (accM.length && Math.min(...accM.map(m => m.acc_cumpl)) >= 95) ok.push('El control de accesos se cumple entre ' + rpPc(Math.min(...accM.map(m => m.acc_cumpl))) + ' y ' + rpPc(Math.max(...accM.map(m => m.acc_cumpl))) + ' en los últimos ' + accM.length + ' meses capturados.');
  const rm = {}; op.forEach(r => { const x = rm[r.mes] = rm[r.mes] || { d: 0, r: 0, pa: 0 }; x.d += r.dec; x.r += r.regReal; x.pa += r.puertasAbiertas; });
  const rmk = Object.keys(rm).sort().filter(m => rm[m].r > 0 && (finMes || m < (k.op_hasta || '').slice(0, 7) || true)), dm = rmk.map(m => ({ m, v: rm[m].d / rm[m].r * 1000 }));
  if (dm.length >= 3) { const mx = dm.slice().sort((a, b) => b.v - a.v)[0], ul = dm[dm.length - 1]; if (mx.m !== ul.m && ul.v < mx.v * .6) ok.push('Lo decomisado por cada 1,000 registros de acceso bajó de ' + Math.round(mx.v) + ' en ' + dgMesC(mx.m) + ' a ' + Math.round(ul.v) + ' en ' + dgMesC(ul.m) + '. En total hay ' + rpFn(k.decomisos) + ' artículos decomisados.'); }
  const pm = rmk.map(m => ({ m, v: rm[m].pa })); if (pm.length >= 3) { const mx = pm.slice().sort((a, b) => b.v - a.v)[0], ul = pm[pm.length - 1]; if (mx.m !== ul.m && ul.v < mx.v * .6) ok.push('Las puertas abiertas bajaron de ' + mx.v + ' en ' + dgMesC(mx.m) + ' a ' + ul.v + ' en ' + dgMesC(ul.m) + '.'); }
  if (k.pct_cierre != null && k.pct_cierre >= 85) { const v30 = o.abiertos.filter(r => (o.ref - rpU(r.fecha)) / 864e5 > 30).length; ok.push('Se cierra ' + rpPc(k.pct_cierre) + ' de los casos; quedan ' + k.abiertas + ' abiertos' + (v30 ? ', de los cuales ' + v30 + ' tienen más de 30 días' : '') + '.'); }
  if (typeof RECORRIDOS_TOTAL === 'number' && k.apoyo_pct != null) ok.push('La policía municipal y la guardia civil estatal registran ' + RECORRIDOS_TOTAL + ' recorridos en el año; ' + rpPc(k.apoyo_pct) + ' de las incidencias necesitó su intervención.');

  // ---------- lo que no funciona ----------
  const mal = [];
  const alcM = {}; inc.filter(r => r.catn === 'Introducción de alcohol').forEach(r => alcM[r.mes] = (alcM[r.mes] || 0) + 1);
  const am = meses.slice(-6).map(m => [m.mes, alcM[m.mes] || 0]);
  if (am.length >= 3 && am.some(x => x[1] > 0)) { const mx = am.slice().sort((a, b) => b[1] - a[1])[0], ul = am[am.length - 1]; if (ul[1] >= 10 || (mx[1] >= 10 && ul[1] >= mx[1] * .5)) mal.push('Alcohol: ' + am.map(x => dgMesC(x[0]) + ' ' + x[1]).join(', ') + '. Es de los problemas más grandes y sigue sin bajar al nivel de la meta.'); }
  if (mesAct && alcM[mesAct.mes]) mal.push('En ' + dgMesC(mesAct.mes) + ' ya hay ' + alcM[mesAct.mes] + (alcM[mesAct.mes] === 1 ? ' caso' : ' casos') + ' de introducción de alcohol hasta el ' + rpDl(k.inc_hasta) + '.');
  if (k.rond_cumpl != null) {
    const rmeses = o.op_mes_tot.filter(m => m.rond_cumpl != null), best = rmeses.slice().sort((a, b) => b.rond_cumpl - a.rond_cumpl)[0], ul = rmeses[rmeses.length - 1];
    const sem = {}; op.forEach(r => { const x = sem[r.inicio] = sem[r.inicio] || { p: 0, r: 0 }; x.p += r.rondProg; x.r += r.rondReal; }); const sw = Object.keys(sem).sort(), us = sw[sw.length - 1];
    if (ul && best && ul.rond_cumpl < 85 && ul.mes !== best.mes) mal.push('Rondines: ' + rpPc(k.rond_cumpl) + ' en el año, pero vienen cayendo: ' + rpPc(best.rond_cumpl) + ' en ' + dgMesC(best.mes) + ' y ' + rpPc(ul.rond_cumpl) + ' en ' + dgMesC(ul.mes) + (us && sem[us].p ? ', con ' + rpPc(dgPct(sem[us].r, sem[us].p)) + ' en la última semana capturada' : '') + '. Hay que confirmar si la caída es real o falta captura.');
    const bajos = o.alertas.filter(a => a.tema === 'Rondines bajos'); if (bajos.length) mal.push('Rondines bajos en las últimas 4 capturas: ' + bajos.map(a => a.campo + ' (' + (a.detalle.match(/[\d.]+ %/) || [''])[0] + ')').join(', ') + '.');
  }
  const rr = (DATA.rondines || []).filter(r => r.fin && (r.inicio || r.fin)); if (rr.length >= 20) { const w = rr.filter(r => { const d = new Date(r.inicio || r.fin).getDay(); return d === 0 || d === 6; }).length, wi = tot ? inc.filter(r => { const d = dgDow(r.fecha); return d === 0 || d === 6; }).length : 0; if (tot) mal.push('Rondines registrados en la app: solo ' + rpPc(dgPct(w, rr.length)) + ' son en fin de semana, cuando ocurre ' + rpPc(dgPct(wi, tot)) + ' de las incidencias.'); }
  const rob = o.alertas.filter(a => a.tema === 'Robos sin cerrar'); if (rob.length) mal.push(rob[0].detalle + ' (' + rob[0].campo + ').');
  const v30 = o.abiertos.filter(r => (o.ref - rpU(r.fecha)) / 864e5 > 30); if (v30.length) { const cc = {}; v30.forEach(r => cc[r.catn] = (cc[r.catn] || 0) + 1); const t = Object.entries(cc).sort((a, b) => b[1] - a[1]).slice(0, 2).map(x => x[0].toLowerCase()); mal.push(v30.length + ' casos abiertos con más de 30 días, sobre todo ' + dgList(t) + '.'); }
  const pu = o.campos.filter(x => x.puertas > 0).sort((a, b) => b.puertas - a.puertas), puT = pu.reduce((s, x) => s + x.puertas, 0);
  if (pu.length >= 3 && puT) { mal.push('Puertas abiertas en el año: ' + rpFn(puT) + '. Los campos con más puertas abiertas son ' + pu.slice(0, 2).map(x => x.campo + ' (' + x.puertas + ')').join(' y ') + '.'); }
  const sf = o.campos.filter(x => x.sin_ficha > 0).sort((a, b) => b.sin_ficha - a.sin_ficha); if (sf.length && k.sin_ficha) mal.push('Personas sin ficha: ' + rpFn(k.sin_ficha) + ' en total; ' + sf[0].campo + ' concentra ' + rpFn(sf[0].sin_ficha) + ' (' + rpPc(dgPct(sf[0].sin_ficha, k.sin_ficha)) + ').');
  // información
  const falt = o.campos.filter(x => x.semanas_op && x.semanas_op < o.maxSem).map(x => x.campo + ' (' + (o.maxSem - x.semanas_op) + ')');
  if (falt.length) mal.push('Información incompleta: faltan semanas de captura del control operativo en ' + falt.join(', ') + '. Mientras falten, las cifras de esos campos pueden cambiar.');
  else if (o.maxSem) ok.push('La captura del control operativo está completa en todos los campos (' + o.maxSem + ' semanas).');
  if (k.op_hasta && k.inc_hasta && rpU(k.inc_hasta) - rpU(k.op_hasta) > 7 * 864e5) mal.push('La captura operativa llega al ' + rpDl(k.op_hasta) + ' y las incidencias al ' + rpDl(k.inc_hasta) + ': falta capturar las semanas recientes del control operativo.');
  if (!mal.length) mal.push('Con las reglas actuales no hay puntos críticos adicionales.');
  if (!ok.length) ok.push('Por ahora no hay indicadores que destaquen como favorables.');

  // ---------- notas de datos ----------
  const notas = o.notas.filter(n => n.tipo === 'Dato' && !/semanas|numeran|excluidos/i.test(n.titulo)).map(n => n.titulo + ': ' + n.detalle);
  return { riesgo, ok, mal, notas };
}

function dgDelta(ahora, antes, menorMejor) {
  if (ahora == null || antes == null) return '—';
  const d = Math.round((ahora - antes) * 10) / 10; if (d === 0) return '＝ sin cambio';
  return pill((d > 0 ? '▲ +' : '▼ ') + d, (d < 0) === menorMejor ? 'ok' : 'mal');
}

// Qué cambió: compara contra la situación de hace 7 días, calculada con las fechas de los propios registros.
// No depende de lo que haya guardado cada equipo, así que sale igual en el celular y en la laptop.
function dgCambios(o) {
  const k = o.kpi; if (!k.inc_hasta || !o.inc.length) return null;
  const corte = rpIso(rpU(k.inc_hasta) - 7 * 864e5), corteOp = k.op_hasta ? rpIso(rpU(k.op_hasta) - 13 * 864e5) : null;
  const m = a => { const n = a.length, p = rpS(a, r => r.peso); return { n, indice: rpIdx(p, n), malla: rpPct(rpS(a, r => r.m), n), alc: rpPct(rpS(a, r => r.a), n), ps: rpPct(a.filter(r => r.depto === 'Previsión Social').length, n), graves: a.filter(r => r.peso >= 4).length }; };
  const rond = a => { const p = rpS(a, r => r.rondProg), q = rpS(a, r => r.rondReal); return p ? rpPct(q, p) : null; };
  const A = m(o.inc.filter(r => r.fecha <= corte)), H = m(o.inc);
  const filas = [['Incidencias registradas', A.n, H.n, true], ['Índice de riesgo (%)', A.indice, H.indice, true], ['Previsión Social (% de las incidencias)', A.ps, H.ps, true], ['Casos con malla perimetral (%)', A.malla, H.malla, true], ['Casos con alcohol (%)', A.alc, H.alc, true], ['Incidencias graves (peso 4-5)', A.graves, H.graves, true]];
  if (corteOp) filas.push(['Rondines realizados vs. programados, acumulado (%)', rond(o.op.filter(r => r.inicio <= corteOp)), rond(o.op), false]);
  return { corte, filas, nuevas: o.inc.filter(r => r.fecha > corte).sort((a, b) => a.fecha < b.fecha ? 1 : -1) };
}

function dgHTML(o, c, g, cam) {
  const k = o.kpi, ahora = new Date();
  let h = `<div class="informe-t"><h2>Diagnóstico de seguridad y protección · Rancho Agrícola La Memoria</h2><p>Incidencias del ${esc(rpDl(k.inc_desde))} al ${esc(rpDl(k.inc_hasta))} · control operativo del ${esc(rpDl(k.op_desde))} al ${esc(rpDl(k.op_hasta))} · Generado el ${esc(conFmt(ahora.getTime()))} con los datos que hay en el ERP.</p></div>`;
  h += `<p class="take"><b>${esc(o.eval.nivel)}.</b> ${esc(o.eval.s)}</p>`;
  h += '<div class="kpis">' + kpi(rpFn(k.incidencias), 'Incidencias registradas') + kpi(rpPc(k.indice), 'Índice de riesgo', k.indice == null ? '' : k.indice >= 70 ? 'mal' : k.indice >= 35 ? 'warn' : 'ok') + kpi(rpPc(k.pct_cierre), 'Casos cerrados', '', k.abiertas + ' abiertos') + kpi(rpPc(k.rond_cumpl), 'Rondines realizados vs. programados') + '</div>';
  if (cam) {
    h += card('Qué cambió en los últimos 7 días (del ' + esc(rpDl(cam.corte)) + ' al ' + esc(rpDl(o.kpi.inc_hasta)) + ')', tabla([{ t: 'Indicador', f: r => r[0] }, { t: 'Hace 7 días', h: 1, f: r => conN(r[1]) }, { t: 'Ahora', h: 1, f: r => conN(r[2]) }, { t: 'Cambio', h: 1, f: r => dgDelta(r[2], r[1], r[3]) }], cam.filas.filter(r => r[1] != null && r[2] != null)) +
      `<p class="nota">Se calcula con las fechas de los registros, por eso es igual en todos los equipos. Solo cuenta lo registrado hasta cada fecha; los estatus (abiertos y cerrados) son los de hoy.</p>` +
      (cam.nuevas.length ? `<h4>Incidencias nuevas en esos 7 días (${cam.nuevas.length})</h4>` + tabla([{ t: 'Fecha', f: r => rpDl(r.fecha) }, { t: 'Campo', f: r => r.campo }, { t: 'Categoría', f: r => r.catn }, { t: 'Estatus', f: r => r.estatus }], cam.nuevas.slice(0, 15)) : '<p class="nota">No hay incidencias nuevas en esos 7 días.</p>'));
  }
  h += card('1. Dónde está el riesgo', '<ul>' + g.riesgo.map(x => '<li>' + esc(x) + '</li>').join('') + '</ul>');
  h += card('2. Lo que funciona', '<ul>' + g.ok.map(x => '<li>' + esc(x) + '</li>').join('') + '</ul>');
  h += card('3. Lo que no está funcionando', '<ul>' + g.mal.map(x => '<li>' + esc(x) + '</li>').join('') + '</ul>');
  h += card('4. Metas y objetivos', `<p class="nota">La meta es la del ERP (pestaña Metas y alertas). El objetivo a 30 días es la mitad del camino entre el valor de hoy y la meta. Son propuestas para revisar con gerencia.</p>` +
    tabla([{ t: 'Indicador', f: r => r.indicador }, { t: 'Periodo', f: r => r.periodo }, { t: 'Hoy', h: 1, f: r => r.valor }, { t: 'Objetivo a 30 días', h: 1, f: r => r.obj30 }, { t: 'Meta final', h: 1, f: r => r.meta }, { t: 'Estado', h: 1, f: r => pill(r.estado, r.estado === 'Cumple' ? 'ok' : r.estado === 'Cerca' ? 'warn' : r.estado === 'Sin datos' ? '' : 'mal') }], c.metas));
  const rec = o.recom.slice(0, 6); if (rec.length) h += card('5. Acciones sugeridas', tabla([{ t: 'Prioridad', f: r => r.orden + ' · ' + r.plazo }, { t: 'Ámbito', f: r => r.ambito }, { t: 'Hallazgo', f: r => r.hallazgo }, { t: 'Acción', f: r => r.accion }, { t: 'Responsable', f: r => r.responsable }], rec));
  const ra = o.alertas.slice(0, 12); if (ra.length) h += card('6. Alertas activas', tabla([{ t: 'Severidad', h: 1, f: r => pill(r.severidad, r.severidad === 'Crítica' ? 'mal' : 'warn') }, { t: 'Tema', f: r => r.tema }, { t: 'Campo', f: r => r.campo }, { t: 'Detalle', f: r => r.detalle }], ra));
  if (g.notas.length) h += card('Notas sobre los datos', '<ul>' + g.notas.map(x => '<li>' + esc(x) + '</li>').join('') + '</ul><p class="nota">Revise estas notas antes de presentar cifras; las metas son propuestas, no compromisos.</p>');
  return h;
}

registrarVista({
  id: 'diagnostico', titulo: 'Diagnóstico', icono: '📋', grupo: 'General', render(el) {
    let o, c, g, cam;
    try {
      o = dgCompute(); if (typeof accAjustaEval === 'function') accAjustaEval(o);
      c = conBuild(o); g = dgBuild(o, c); cam = dgCambios(o);
    } catch (e) { el.innerHTML = card('Diagnóstico', '<p class="nota">No se pudo calcular el diagnóstico: ' + esc(e.message) + '</p>'); return; }
    el.innerHTML = `<div class="barra-acc"><button class="btn" id="dgPrint">Imprimir / guardar PDF</button><button class="btn sec" id="dgHtml">Descargar para imprimir</button><button class="btn sec" id="dgAct">🔄 Actualizar</button></div><p class="nota">Se calcula solo con los datos que tiene el ERP ahora (todo el periodo, sin importar el filtro). Después de importar o sincronizar datos nuevos, abra esta pantalla otra vez o toque Actualizar. Los datos y el diagnóstico son los mismos en todos los equipos que estén sincronizados.</p><div id="dgInf">${dgHTML(o, c, g, cam)}</div>`;
    const doc = async () => { let css = ''; try { css = await (await fetch('app.css')).text(); } catch (e) { } return `<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><title>Diagnóstico de seguridad</title><style>${css}body{display:block;background:#fff;color:#111}</style></head><body class="informe-solo"><div style="max-width:1000px;margin:0 auto;padding:20px">${$('#dgInf', el).innerHTML.replace(/<details class="plan-acc"/g, '<details open class="plan-acc"')}</div></body></html>`; };
    plegarTarjetas(el, 'section.card');
    $('#dgAct', el).onclick = () => { const v = VIEWS.find(x => x.id === 'diagnostico'); v.render(el); toast('Diagnóstico actualizado', 'ok'); };
    $('#dgHtml', el).onclick = async () => descargar('Diagnostico_' + isoDia(Date.now()) + '.html', await doc(), 'text/html');
    $('#dgPrint', el).onclick = async () => {
      const f = document.createElement('iframe'); f.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0'; document.body.appendChild(f);
      f.srcdoc = await doc(); f.onload = () => { try { f.contentWindow.focus(); f.contentWindow.print(); } catch (e) { toast('No se pudo imprimir: ' + e.message, 'error'); } setTimeout(() => f.remove(), 60000); };
    };
  }
});
