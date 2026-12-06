/* Seguridad La Memoria — pestaña "Accesos en el periodo" del Análisis de riesgo.
   Usa los mismos accesos y el mismo filtro de periodo/campo que la pantalla Control de acceso.
   No modifica datos ni el índice de riesgo: solo los resume y los pone en el análisis. */
'use strict';
const ACC_NOCHE = h => h >= 22 || h < 6;
// Permanencia excedida para el índice: solo cuenta si hay hora de salida y fue larga, o si la persona sigue dentro hace menos de 24 h.
// Un acceso sin salida con más de 24 h es falta de captura (se muestra aparte), no exceso de permanencia.
const accSinSalidaVieja = a => !a.horaSalida && Date.now() - a.horaIngreso > 864e5;
const accExcedidoIdx = a => a.horaSalida ? (tiempoDentroH(a) > 4 && !/transporte de personal/i.test(a.motivoVisita || '') && tiempoDentroH(a) > 14) : (!accSinSalidaVieja(a) && accesoExcedido(a));
function accStats() {
  const ac = V.accesos(), ahora = Date.now(), n = ac.length;
  const sinSalida = ac.filter(a => !a.horaSalida);
  const dentro = sinSalida.filter(a => ahora - a.horaIngreso <= 864e5);
  const olvidadas = sinSalida.filter(a => ahora - a.horaIngreso > 864e5); // sin hora de salida y con más de 24 h: falta capturar la salida
  const conSalida = ac.filter(a => a.horaSalida && a.horaSalida >= a.horaIngreso);
  const dur = conSalida.map(a => (a.horaSalida - a.horaIngreso) / 36e5), durOk = dur.filter(h => h <= 24);
  const largas = conSalida.filter(a => { const h = (a.horaSalida - a.horaIngreso) / 36e5; return h > 4 && h <= 24 && !/transporte de personal/i.test(a.motivoVisita || ''); });
  const noche = ac.filter(a => ACC_NOCHE(new Date(a.horaIngreso).getHours()));
  const foto = ac.filter(a => a.fotoID).length, qr = ac.filter(a => a.qrVerificado).length;
  const ts = ac.map(a => a.horaIngreso), dias = n ? Math.max(1, Math.round((Math.max(...ts) - Math.min(...ts)) / 864e5) + 1) : 0;
  return { ac, n, dias, porDia: dias ? Math.round(n / dias * 10) / 10 : 0, dentro, olvidadas, conSalida, largas, durProm: durOk.length ? Math.round(sum(durOk, x => x) / durOk.length * 60) : null, durExcl: dur.length - durOk.length, noche, foto, qr, restr: ac.filter(restringido) };
}
function accAjustaEval(o) {
  if (!o || !o.eval || o.eval._acc) return; o.eval._acc = 1;
  const s = accStats(); if (!s.n) return;
  const pF = pct(s.foto, s.n), pO = pct(s.olvidadas.length, s.n), pN = pct(s.noche.length, s.n);
  if (s.restr.length) o.eval.bad.push(s.restr.length + ' ingreso(s) de personas o vehículos de la lista restringida entre ' + rpFn(s.n) + ' accesos del periodo.');
  else o.eval.ok.push('Ningún ingreso de la lista restringida entre ' + rpFn(s.n) + ' accesos del periodo.');
  if (pO >= 5) o.eval.bad.push(rpFn(s.olvidadas.length) + ' accesos (' + pO + ' %) no tienen hora de salida y tienen más de 24 horas: no se puede medir cuánto tiempo estuvo dentro cada visitante.');
  if (pF < 90) o.eval.bad.push('Solo ' + pF + ' % de los accesos tiene foto de identificación.'); else o.eval.ok.push(pF + ' % de los accesos tiene foto de identificación.');
  if (pN >= 5) o.eval.bad.push(rpFn(s.noche.length) + ' accesos (' + pN + ' %) entraron entre las 22:00 y las 06:00; conviene revisar su motivo.');
}
function accKpi() { const s = accStats(); return s.n ? kpi(rpFn(s.n), 'Accesos en el periodo', '', s.porDia + ' por día en promedio') : ''; }

function tabAccesosHTML(o) {
  const s = accStats(), n = s.n;
  if (!n) return card('Accesos en el periodo', '<p class="nota">No hay accesos en el periodo y campo seleccionados.</p>');
  const por = (f) => groupCount(s.ac, f);
  const campos = {}; s.ac.forEach(a => { const c = normCampo(a.campo) || 'Sin campo'; (campos[c] = campos[c] || []).push(a); });
  const rsk = {}; try { calcRiesgoPorCampo().forEach(r => rsk[r.campo] = r); } catch (e) { }
  const filaCampo = Object.keys(campos).map(c => {
    const l = campos[c], so = l.filter(a => !a.horaSalida && Date.now() - a.horaIngreso > 864e5).length, d = l.filter(a => a.horaSalida && a.horaSalida >= a.horaIngreso).map(a => (a.horaSalida - a.horaIngreso) / 36e5).filter(h => h <= 24);
    return { campo: c, n: l.length, pct: pct(l.length, n), perm: d.length ? Math.round(sum(d, x => x) / d.length * 60) : null, so, noche: l.filter(a => ACC_NOCHE(new Date(a.horaIngreso).getHours())).length, restr: l.filter(restringido).length, foto: pct(l.filter(a => a.fotoID).length, l.length), riesgo: rsk[c] && rsk[c].comp.acc != null ? Math.round(rsk[c].comp.acc) : null };
  }).sort((a, b) => b.n - a.n);
  const meses = {}; s.ac.forEach(a => { const m = isoDia(a.horaIngreso).slice(0, 7); meses[m] = (meses[m] || 0) + 1; });
  const mk = Object.keys(meses).sort();
  const horas = new Array(24).fill(0); s.ac.forEach(a => horas[new Date(a.horaIngreso).getHours()]++);
  const franjas = { 'Madrugada (00-05)': 0, 'Mañana (06-11)': 0, 'Tarde (12-17)': 0, 'Noche (18-23)': 0 }; horas.forEach((v, h) => franjas[h < 6 ? 'Madrugada (00-05)' : h < 12 ? 'Mañana (06-11)' : h < 18 ? 'Tarde (12-17)' : 'Noche (18-23)'] += v);
  const dsem = { Lun: 0, Mar: 0, 'Mié': 0, Jue: 0, Vie: 0, 'Sáb': 0, Dom: 0 }; const DN = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb']; s.ac.forEach(a => dsem[DN[new Date(a.horaIngreso).getDay()]]++);
  const emp = groupCount(s.ac.filter(a => a.empresaProcedencia), a => a.empresaProcedencia);
  let h = '<div class="kpis">' + kpi(rpFn(n), 'Accesos en el periodo', '', s.porDia + ' por día en promedio') + kpi(s.dentro.length, 'Dentro ahora (menos de 24 h)') +
    kpi(rpFn(s.olvidadas.length), 'Sin hora de salida (más de 24 h)', pct(s.olvidadas.length, n) >= 5 ? 'warn' : 'ok', pct(s.olvidadas.length, n) + ' % de los accesos') +
    kpi(s.durProm == null ? '—' : s.durProm + ' min', 'Permanencia promedio', '', s.durExcl ? s.durExcl + ' con más de 24 h no cuentan' : 'solo accesos con salida') +
    kpi(rpFn(s.largas.length), 'Permanencia de más de 4 h', '', 'sin contar transporte de personal') + kpi(s.restr.length, 'Lista restringida', s.restr.length ? 'mal' : 'ok') +
    kpi(rpFn(s.noche.length), 'Ingresos de 22:00 a 06:00', '', pct(s.noche.length, n) + ' % de los accesos') + kpi(pct(s.foto, n) + ' %', 'Con foto de identificación', pct(s.foto, n) < 90 ? 'warn' : 'ok') + kpi(pct(s.qr, n) + ' %', 'Ingresos con QR', '', rpFn(s.qr) + ' de ' + rpFn(n)) + '</div>';
  // lectura
  const top = filaCampo[0], tm = Object.entries(por(a => a.motivoVisita || 'Sin motivo')).sort((a, b) => b[1] - a[1])[0], pico = horas.indexOf(Math.max(...horas));
  const L = [];
  L.push(`Se registraron <b>${rpFn(n)}</b> accesos (${s.porDia} por día). ${esc(top.campo)} concentra ${top.pct} % y el motivo más frecuente es “${esc(tm[0])}” (${pct(tm[1], n)} %).`);
  L.push(`La hora con más ingresos es las ${String(pico).padStart(2, '0')}:00 (${horas[pico]} accesos); ${pct(s.noche.length, n)} % entra entre las 22:00 y las 06:00.`);
  if (s.olvidadas.length) L.push(`<b>Calidad de captura:</b> ${rpFn(s.olvidadas.length)} accesos (${pct(s.olvidadas.length, n)} %) no tienen hora de salida y llevan más de 24 horas. Mientras no se capture la salida no se puede saber cuánto tiempo estuvo dentro cada visitante. Estos registros se cuentan como falta de captura y no suben el índice de riesgo de accesos.`);
  if (s.restr.length) L.push(`<b>Alerta:</b> ${s.restr.length} ingreso(s) coinciden con la lista restringida. Revisar caso por caso.`);
  if (pct(s.foto, n) < 90) L.push(`Solo ${pct(s.foto, n)} % de los accesos tiene foto de identificación; la meta razonable es 90 % o más.`);
  h += card('Lectura de los accesos', '<ul>' + L.map(x => `<li>${x}</li>`).join('') + '</ul><div class="nota">Mismo periodo y filtro de campo que la pantalla Control de acceso. El detalle por visitante está en esa pantalla.</div>');
  h += '<div class="grid2">' + card('Accesos por mes', lineas([{ nombre: 'Accesos', color: '#4ea1ff', valores: mk.map(m => meses[m]) }], mk.map(m => rpMl(m)))) + card('Accesos por hora del día', barras(Object.fromEntries(horas.map((v, i) => [String(i).padStart(2, '0') + ':00', v]).filter(x => x[1] > 0)), { color: COL.azul, max: 24 })) + '</div>';
  h += '<div class="grid2">' + card('Accesos por franja', barras(franjas, { color: COL.naranja })) + card('Accesos por día de la semana', barras(dsem, { color: COL.verde })) + '</div>';
  h += card('Accesos por campo', tabla([{ t: 'Campo', f: r => r.campo }, { t: 'Accesos', h: 1, f: r => rpFn(r.n) }, { t: '% del total', h: 1, f: r => r.pct + ' %' }, { t: 'Permanencia prom.', h: 1, f: r => r.perm == null ? '—' : r.perm + ' min' }, { t: 'Sin salida +24 h', h: 1, f: r => r.so }, { t: 'De 22:00 a 06:00', h: 1, f: r => r.noche }, { t: 'Lista restringida', h: 1, f: r => r.restr ? pill(r.restr, 'mal') : '0' }, { t: 'Con foto ID', h: 1, f: r => r.foto + ' %' }, { t: 'Riesgo de accesos (0-100)', h: 1, f: r => r.riesgo == null ? '—' : pill(r.riesgo, nivelRiesgo(r.riesgo)[1]) }], filaCampo));
  h += '<div class="grid2">' + card('Motivos de visita', barras(por(a => a.motivoVisita || 'Sin motivo'), { color: COL.naranja })) + card('Tipo de visitante', barras(por(a => a.tipoPersona || 'Sin tipo'), { color: COL.verde })) + card('Empresas de procedencia (las 10 con más accesos)', barras(emp, { color: COL.azul, max: 10 })) + card('Área / persona visitada', barras(por(a => a.areaVisita || 'Sin dato'), { color: COL.gris, max: 10 })) + '</div>';
  h += '<div class="nota">El “riesgo de accesos” es el componente de accesos del índice por campo (permanencia excedida y lista restringida). Los accesos sin salida con más de 24 horas se cuentan como falta de captura y no como permanencia excedida; aun así conviene que la caseta capture siempre la salida.</div>';
  return h;
}
