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

/* ---- Accesos registrados en el control operativo (suma de las capturas semanales de los guardias) ----
   Son los mismos números de la pantalla Control operativo de campo: personas y vehículos que pasaron por las puertas
   (regionales + acasillados + visitantes + proveedores + vehiculares). No es lo mismo que la bitácora de la caseta
   (pestaña Accesos en el periodo), que registra una por una las visitas con su identificación. */
function accOpStats() {
  const op = V.operativo(), S = {}, tipos = [['regReal', 'regProg', 'Regionales'], ['acasReal', 'acasProg', 'Acasillados'], ['visReal', 'visProg', 'Visitantes'], ['provReal', 'provProg', 'Proveedores'], ['vehReal', 'vehProg', 'Vehiculares']];
  const sumar = l => { const v = {}; l.forEach(x => { const r = opRaw(x); ['regReal', 'regProg', 'acasReal', 'acasProg', 'visReal', 'visProg', 'provReal', 'provProg', 'vehReal', 'vehProg', 'saludosReal', 'saludosEsp', 'accesosSinRev', 'puertasAbiertas', 'golosinas', 'cigarros', 'articulos', 'drogas', 'envasesVidrio'].forEach(k => v[k] = (v[k] || 0) + (+r[k] || 0)); v.total = (v.total || 0) + accesosOp(x); }); return v; };
  const T = sumar(op), prog = T.regProg + T.acasProg + T.visProg + T.provProg + T.vehProg, real = T.regReal + T.acasReal + T.visReal + T.provReal + T.vehReal;
  const dec = T.golosinas + T.cigarros + T.articulos + T.drogas + T.envasesVidrio;
  return { op, T, tipos, prog, real, dec, sumar, caps: op.length, total: T.total };
}
function accOpKpi() { const s = accOpStats(); return s.caps ? kpi(rpFn(s.total), 'Accesos registrados (control operativo)', '', 'regionales + acasillados + visitantes + proveedores + vehiculares') : ''; }

function tabAccesosRegHTML(o) {
  const s = accOpStats(); if (!s.caps) return card('Accesos registrados', '<p class="nota">No hay capturas de control operativo en el periodo y campo seleccionados.</p>');
  const { T, tipos, prog, real, dec } = s;
  const semanas = new Set(s.op.map(x => isoDia(x.fecha))).size, pcum = prog ? rp1(real / prog * 100) : null, ult = isoDia(Math.max(...s.op.map(x => x.fecha)));
  let h = '<div class="kpis">' + kpi(rpFn(s.total), 'Accesos registrados', '', 'regionales + acasillados + visitantes + proveedores + vehiculares') +
    tipos.map(t => kpi(rpFn(T[t[0]]), t[2], '', pct(T[t[0]], s.total) + ' % del total')).join('') +
    kpi(pcum == null ? '—' : pcum + ' %', 'Revisiones realizadas vs. programadas', pcum == null ? '' : pcum >= 90 ? 'ok' : pcum >= 75 ? 'warn' : 'mal', rpFn(real) + ' de ' + rpFn(prog)) +
    kpi(rpFn(T.accesosSinRev), 'Accesos sin revisión', T.accesosSinRev ? 'warn' : 'ok', prog ? rp1(T.accesosSinRev / Math.max(1, real) * 100) + ' % de lo revisado' : '') +
    kpi(rpFn(T.puertasAbiertas), 'Puertas abiertas detectadas') + kpi(rpFn(dec), 'Artículos decomisados', '', real ? rp1(dec / real * 1000) + ' por cada 1,000 revisiones' : '') +
    kpi(s.caps, 'Capturas semanales', '', semanas + ' semanas · última: ' + rpDl(ult)) + '</div>';
  const L = [];
  const pc = {}; s.op.forEach(x => (pc[x.campo] = pc[x.campo] || []).push(x));
  const filas = Object.keys(pc).map(c => { const t = s.sumar(pc[c]), pr = t.regProg + t.acasProg + t.visProg + t.provProg + t.vehProg, re = t.regReal + t.acasReal + t.visReal + t.provReal + t.vehReal, d = t.golosinas + t.cigarros + t.articulos + t.drogas + t.envasesVidrio; return { campo: c, caps: pc[c].length, total: t.total, pct: pct(t.total, s.total), cum: pr ? rp1(re / pr * 100) : null, sinRev: t.accesosSinRev, puertas: t.puertasAbiertas, dec: d, dec1000: re ? rp1(d / re * 1000) : null }; }).sort((a, b) => b.total - a.total);
  const f0 = filas[0], bajo = filas.filter(f => f.cum != null && f.cum < 90).sort((a, b) => a.cum - b.cum), alto = filas.filter(f => f.dec1000 != null).sort((a, b) => b.dec1000 - a.dec1000)[0];
  L.push(`Los guardias reportaron <b>${rpFn(s.total)}</b> accesos en ${s.caps} capturas semanales; ${esc(f0.campo)} concentra ${f0.pct} %.`);
  if (pcum != null) L.push(pcum >= 90 ? `Las revisiones realizadas llegan a ${pcum} % de las programadas.` : `Las revisiones realizadas llegan a ${pcum} % de las programadas; la meta es 90 % o más.`);
  if (bajo.length) L.push('Campos por debajo de 90 % de revisiones: ' + bajo.slice(0, 4).map(f => esc(f.campo) + ' (' + f.cum + ' %)').join(', ') + '.');
  if (alto && alto.dec1000 > 0) L.push(`Mayor tasa de decomisos: ${esc(alto.campo)}, con ${alto.dec1000} por cada 1,000 revisiones.`);
  L.push('Aviso de lectura: este total viene de la captura semanal de los guardias. Si faltan semanas por capturar, el total queda corto; no es lo mismo que la bitácora de visitas de la caseta (pestaña Accesos en el periodo).');
  h += card('Lectura de los accesos registrados', '<ul>' + L.map(x => `<li>${x}</li>`).join('') + '</ul>');
  const meses = {}; s.op.forEach(x => { const m = isoDia(x.fecha).slice(0, 7); (meses[m] = meses[m] || []).push(x); });
  const mk = Object.keys(meses).sort();
  h += '<div class="grid2">' + card('Accesos registrados por mes', lineas([{ nombre: 'Accesos', color: '#4ea1ff', valores: mk.map(m => s.sumar(meses[m]).total) }], mk.map(m => rpMl(m)))) +
    card('Accesos por tipo', barras(Object.fromEntries(tipos.map(t => [t[2], T[t[0]]])), { color: COL.azul })) + '</div>';
  h += card('Accesos registrados por campo', tabla([{ t: 'Campo', f: r => r.campo }, { t: 'Capturas', h: 1, f: r => r.caps }, { t: 'Accesos', h: 1, f: r => rpFn(r.total) }, { t: '% del total', h: 1, f: r => r.pct + ' %' }, { t: 'Revisiones vs. prog.', h: 1, f: r => r.cum == null ? '—' : pill(r.cum + ' %', r.cum >= 90 ? 'ok' : r.cum >= 75 ? 'warn' : 'mal') }, { t: 'Sin revisión', h: 1, f: r => rpFn(r.sinRev) }, { t: 'Puertas abiertas', h: 1, f: r => rpFn(r.puertas) }, { t: 'Decomisos', h: 1, f: r => rpFn(r.dec) }, { t: 'Decomisos por 1,000 rev.', h: 1, f: r => r.dec1000 == null ? '—' : r.dec1000 }], filas));
  return h;
}

/* ---- Exceso de velocidad: llamados de la captura operativa + incidencias formales ---- */
const VEL_KEY = 'vel_dist';
const velDist = () => { const c = cfgGet(VEL_KEY, null); const v = c ? +c.ing : NaN; return { ing: isNaN(v) || v < 0 || v > 100 ? 92 : v }; };
function velStats() {
  const op = V.operativo(), por = {}, mes = {};
  op.forEach(x => { const v = +(opRaw(x).excesoVel) || 0, c = normCampo(x.campo) || 'Sin campo', m = isoDia(x.fecha).slice(0, 7);
    const a = por[c] = por[c] || { c, caps: 0, llam: 0, conDato: 0 }; a.caps++; a.llam += v; if (opRaw(x).excesoVel !== undefined && opRaw(x).excesoVel !== '') a.conDato++;
    const b = mes[m] = mes[m] || { m, caps: 0, llam: 0 }; b.caps++; b.llam += v; });
  const total = Object.values(por).reduce((s, a) => s + a.llam, 0);
  const formales = V.incidencias().filter(i => /veloc/i.test(i.problema || ''));
  return { op, por: Object.values(por).sort((a, b) => b.llam - a.llam), meses: Object.keys(mes).sort().map(k => mes[k]), total, formales, caps: op.length };
}
function velKpi() { const s = velStats(); return s.caps ? kpi(rpFn(s.total), 'Llamados por exceso de velocidad', '', 'captura operativa · ' + velDist().ing + ' % ingenieros en moto') : ''; }
function tabVelocidadHTML(o) {
  const s = velStats(); if (!s.caps) return card('Exceso de velocidad', '<p class="nota">No hay capturas de control operativo en el periodo y campo seleccionados.</p>');
  const d = velDist(), ing = Math.round(s.total * d.ing / 100), otr = s.total - ing, mc = s.meses.filter(m => m.caps >= 3);
  const m12 = (o.metas_res || []).find(r => /velocidad/i.test(r.indicador || ''));
  const prom = m => m.caps ? Math.round(m.llam / m.caps * 10) / 10 : 0;
  let h = '<div class="kpis">' + kpi(rpFn(s.total), 'Llamados por exceso de velocidad', '', 'suma de las capturas semanales') + kpi(rpFn(s.formales.length), 'Incidencias formales de velocidad', '', s.total ? rp1(s.formales.length / s.total * 100) + ' % de los llamados quedó como incidencia' : '') +
    kpi(d.ing + ' %', 'Ingenieros de campo en moto', '', '≈ ' + rpFn(ing) + ' llamados') + kpi((100 - d.ing) + ' %', 'Proveedores, visitantes y transporte de personal', '', '≈ ' + rpFn(otr) + ' llamados') +
    (m12 ? kpi(m12.valor, 'Último mes con capturas', m12.estado === 'Cumple' ? 'ok' : m12.estado === 'Cerca' ? 'warn' : m12.estado === 'No cumple' ? 'mal' : '', 'meta ' + m12.meta) : '') + '</div>';
  const L = [], a = s.por[0];
  L.push(`La captura operativa suma <b>${rpFn(s.total)}</b> llamados por exceso de velocidad en ${s.caps} capturas semanales; ${esc(a.c)} concentra ${pct(a.llam, s.total)} %. Solo ${s.formales.length} quedaron como incidencia formal.`);
  L.push(`Del total, ${d.ing} % corresponde a ingenieros de campo en motocicleta y ${100 - d.ing} % a proveedores, visitantes y camiones de transporte de personal. Esta distribución la define Seguridad; el ERP todavía no registra el tipo de conductor en cada llamado.`);
  if (mc.length >= 6) { const rec = mc.slice(-3), ant = mc.slice(-6, -3), pr = rec.reduce((x, m) => x + m.llam, 0) / rec.reduce((x, m) => x + m.caps, 0), pa = ant.reduce((x, m) => x + m.llam, 0) / ant.reduce((x, m) => x + m.caps, 0);
    L.push(`Por captura semanal, los llamados pasaron de ${rp1(pa)} (${rpMl(ant[0].m)} a ${rpMl(ant[2].m)}) a ${rp1(pr)} (${rpMl(rec[0].m)} a ${rpMl(rec[2].m)}). <b>Antes de presentarlo como mejora, confirmar con los guardias que siguen registrando los llamados:</b> una baja tan marcada también puede deberse a que se dejó de capturar.`); }
  h += card('Lectura del exceso de velocidad', '<ul>' + L.map(x => `<li>${x}</li>`).join('') + '</ul>');
  h += '<div class="grid2">' + card('Llamados por mes', lineas([{ nombre: 'Llamados', color: '#f2a65a', valores: s.meses.map(m => m.llam) }], s.meses.map(m => rpMl(m.m)))) + card('Llamados por campo', barras(Object.fromEntries(s.por.map(x => [x.c, x.llam])), { color: COL.naranja })) + '</div>';
  h += card('Llamados por mes y por captura', tabla([{ t: 'Mes', f: r => rpMl(r.m) }, { t: 'Capturas', h: 1, f: r => r.caps }, { t: 'Llamados', h: 1, f: r => rpFn(r.llam) }, { t: 'Promedio por captura', h: 1, f: r => prom(r) }], s.meses.slice().reverse()) + '<div class="nota">El promedio por captura permite comparar meses con distinto número de semanas capturadas.</div>');
  h += card('Distribución por tipo de conductor', `<p class="nota">Porcentaje de los llamados que corresponde a ingenieros de campo en motocicleta. El resto se asigna a proveedores, visitantes y camiones de transporte de personal. Se aplica a los totales de esta pestaña.</p>` +
    (puedeEditar() ? `<div class="barra-acc"><label>Ingenieros en moto (%) <input type="number" id="velIng" min="0" max="100" value="${d.ing}" style="width:80px"></label><button class="btn" id="velGuardar">Guardar</button></div>` : soloLectura()) +
    '<div class="nota">Para medirlo en lugar de estimarlo, conviene que el guardia anote el tipo de conductor (ingeniero en moto, proveedor, visitante, transporte de personal) en cada llamado por exceso de velocidad.</div>');
  return h;
}
function velBind(el) {
  const b = $('#velGuardar', el); if (!b) return;
  b.onclick = async () => { const v = Math.round(+$('#velIng', el).value); if (isNaN(v) || v < 0 || v > 100) { toast('Escribe un porcentaje entre 0 y 100', 'error'); return; } await cfgSet(VEL_KEY, { ing: v }); if (typeof RP_TAB !== 'undefined') RP_TAB = 'tvel'; toast('Distribución guardada', 'ok'); const vw = VIEWS.find(x => x.id === 'riesgo'); if (vw) vw.render(el); };
}

/* ---- Robos: incidencias formales cuyo problema es un robo (combustible, fruta, prendas, vehículo, etc.) ---- */
const ROBO_ETQ = { RoboComb: 'Combustible', RoboFruta: 'Fruta', RoboPrendas: 'Prendas y pertenencias', 'Auto Robo': 'Vehículo', RoboMat: 'Material y herramienta' };
const roboTipo = p => ROBO_ETQ[p] || (/auto/i.test(p) ? 'Vehículo' : p.replace(/^robo\s*/i, '').trim() || 'Otro');
function robStats() {
  const l = V.incidencias().filter(i => /robo/i.test(i.problema || '')).map(i => ({ f: i.fecha, c: normCampo(i.campo) || 'Sin campo', t: roboTipo(i.problema || ''), est: i.estatus || '', ab: !/conclu|cerrad|resuelt/i.test(i.estatus || ''), peso: +i.peso || 0, mes: isoDia(i.fecha).slice(0, 7) }));
  const tipos = {}; l.forEach(r => { const a = tipos[r.t] = tipos[r.t] || { t: r.t, n: 0, ab: 0 }; a.n++; if (r.ab) a.ab++; });
  const op = V.operativo(), sOp = k => op.reduce((s, x) => s + (+opRaw(x)[k] || 0), 0);
  return { l, n: l.length, tipos: Object.values(tipos).sort((a, b) => b.n - a.n), ab: l.filter(r => r.ab), totInc: V.incidencias().length, op: { comb: sOp('roboComb'), fruta: sOp('roboFruta'), mat: sOp('roboMat') } };
}
function robKpi() { const s = robStats(); return kpi(s.n, 'Robos registrados', s.ab.length ? 'warn' : '', s.tipos.slice(0, 3).map(t => t.n + ' ' + t.t.toLowerCase()).join(' · ')); }
function tabRobosHTML(o) {
  const s = robStats(); if (!s.n) return card('Robos', '<p class="nota">No hay incidencias de robo en el periodo y campo seleccionados.</p>');
  const campos = [...new Set(s.l.map(r => r.c))].sort((a, b) => s.l.filter(r => r.c === b).length - s.l.filter(r => r.c === a).length);
  const conCasos = [...new Set(s.l.map(r => r.mes))].sort(), meses = []; // incluye los meses sin casos para que la gráfica no oculte los ceros
  for (let [y, m] = conCasos[0].split('-').map(Number); y * 12 + m <= +conCasos[conCasos.length - 1].slice(0, 4) * 12 + +conCasos[conCasos.length - 1].slice(5); m++) { if (m > 12) { m = 1; y++; } meses.push(y + '-' + String(m).padStart(2, '0')); }
  let h = '<div class="kpis">' + kpi(s.n, 'Robos registrados', '', rp1(s.n / Math.max(1, s.totInc) * 100) + ' % de las incidencias') + s.tipos.map(t => kpi(t.n, 'Robo de ' + t.t.toLowerCase(), t.ab ? 'warn' : '', t.ab ? t.ab + ' sin concluir' : 'todos concluidos')).join('') + kpi(s.ab.length, 'Sin concluir', s.ab.length ? 'warn' : 'ok', (s.n - s.ab.length) + ' concluidos') + '</div>';
  const L = [], tp = s.tipos[0], cp = campos[0], mp = meses.slice().sort((a, b) => s.l.filter(r => r.mes === b).length - s.l.filter(r => r.mes === a).length)[0];
  L.push(`Se han registrado <b>${s.n}</b> robos como incidencia formal: ` + s.tipos.map(t => `${t.n} de ${esc(t.t.toLowerCase())}`).join(', ') + '.');
  L.push(`${esc(cp)} concentra ${s.l.filter(r => r.c === cp).length} casos y el mayor tipo es ${esc(tp.t.toLowerCase())} (${pct(tp.n, s.n)} %). El mes con más casos fue ${rpMl(mp)} (${s.l.filter(r => r.mes === mp).length}).`);
  if (meses.length >= 6) { const rec = meses.slice(-3), ant = meses.slice(-6, -3), nr = s.l.filter(r => rec.includes(r.mes)).length, na = s.l.filter(r => ant.includes(r.mes)).length; L.push(`En los últimos 3 meses con casos (${rpMl(rec[0])} a ${rpMl(rec[2])}) hubo ${nr} robos contra ${na} en los 3 anteriores.`); }
  L.push(s.ab.length ? `${s.ab.length} caso(s) siguen sin concluir; el detalle está más abajo.` : 'Todos los casos están concluidos.');
  if (s.op.comb + s.op.fruta + s.op.mat) L.push(`Además, la captura operativa semanal reportó ${s.op.comb} robo(s) de combustible, ${s.op.fruta} de fruta y ${s.op.mat} de material. Pueden coincidir con las incidencias de arriba, por lo que no se suman.`);
  L.push('Solo cuenta las incidencias cuyo problema es un robo; un robo registrado bajo otra categoría (por ejemplo, alteración del orden) no aparece aquí.');
  h += card('Lectura de los robos', '<ul>' + L.map(x => `<li>${x}</li>`).join('') + '</ul>');
  h += '<div class="grid2">' + card('Robos por mes', lineas([{ nombre: 'Robos', color: '#e5675d', valores: meses.map(m => s.l.filter(r => r.mes === m).length) }], meses.map(rpMl))) + card('Robos por tipo', barras(Object.fromEntries(s.tipos.map(t => [t.t, t.n])), { color: COL.naranja })) + '</div>';
  h += card('Robos por tipo', tabla([{ t: 'Tipo de robo', f: r => r.t }, { t: 'Casos', h: 1, f: r => r.n }, { t: '% de los robos', h: 1, f: r => pct(r.n, s.n) + ' %' }, { t: 'Sin concluir', h: 1, f: r => r.ab ? pill(r.ab, 'warn') : '0' }, { t: 'Concluidos', h: 1, f: r => r.n - r.ab }], s.tipos));
  h += card('Robos por campo y tipo', tabla([{ t: 'Campo', f: r => r }, ...s.tipos.map(t => ({ t: t.t, h: 1, f: r => s.l.filter(x => x.c === r && x.t === t.t).length || '' })), { t: 'Total', h: 1, f: r => '<b>' + s.l.filter(x => x.c === r).length + '</b>' }], campos));
  h += card('Robos por mes y tipo', tabla([{ t: 'Mes', f: r => rpMl(r) }, ...s.tipos.map(t => ({ t: t.t, h: 1, f: r => s.l.filter(x => x.mes === r && x.t === t.t).length || '' })), { t: 'Total', h: 1, f: r => '<b>' + s.l.filter(x => x.mes === r).length + '</b>' }], meses.slice().reverse()));
  if (s.ab.length) h += card('Robos sin concluir', tabla([{ t: 'Fecha', f: r => rpDl(isoDia(r.f)) }, { t: 'Campo', f: r => r.c }, { t: 'Tipo', f: r => r.t }, { t: 'Estatus', f: r => r.est }, { t: 'Días abiertos', h: 1, f: r => Math.round((Date.now() - r.f) / 864e5) }], s.ab.sort((a, b) => a.f - b.f)) + '<div class="nota">El detalle de cada caso está en la pantalla Incidencias.</div>');
  return h;
}
