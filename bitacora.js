/* Fase 1 de auditoría: bitácora de cambios, huellas de fotos y calidad del dato.
   - Bitácora: cada alta, edición, borrado o vaciado queda anotado (quién, cuándo, qué cambió) y encadenado con un hash:
     si alguien altera o borra una anotación vieja, la verificación de la cadena lo detecta. Se sincroniza con la nube.
   - Huellas: se guarda la huella SHA-256 de cada foto para poder demostrar después que no se modificó.
   - Calidad del dato: qué registros están incompletos o sospechosos. */
(function () {
  const SKIP = new Set(['config', 'bitacora']);
  const RUIDO = new Set(['enNube', 'exportado', 'tsExportado', 'fotosOk']);
  const LSg = k => { try { return localStorage.getItem(k); } catch (e) { return null; } }, LSs = (k, v) => { try { localStorage.setItem(k, v); } catch (e) { } };
  let EQ = LSg('bit_equipo'); if (!EQ) { EQ = Math.random().toString(36).slice(2, 8); LSs('bit_equipo', EQ); }
  const esFoto = v => typeof v === 'string' && v.startsWith('data:image') && v.length > 200;
  async function sha(t) { const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(t)); return [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join(''); }
  const lig = o => JSON.parse(JSON.stringify(o, (k, v) => (typeof v === 'string' && v.startsWith('data:') && v.length > 200) ? 'data:foto' : v));
  const corto = v => { let s = typeof v === 'string' ? v : JSON.stringify(v); if (s === undefined) s = ''; return s.length > 160 ? s.slice(0, 160) + '…' : s; };
  function fotosDe(o) { const l = []; (function w(v, p) { if (esFoto(v)) l.push([p, v]); else if (Array.isArray(v)) v.forEach((x, i) => w(x, p + '.' + i)); else if (v && typeof v === 'object') for (const k of Object.keys(v)) w(v[k], p ? p + '.' + k : k); })(o, ''); return l; }
  const resumen = (s, o) => { try { if (s === 'rondines') return [o.guardia, o.area, o.turno].filter(Boolean).join(' · '); if (s === 'accesos') return [o.nombre, o.campo, o.motivoVisita].filter(Boolean).join(' · '); if (s === 'incidencias') return [o.problema, o.campo, o.fSol].filter(Boolean).join(' · '); return [o.nombre, o.campo, o.titulo].filter(Boolean).join(' · ') || String(o.id || ''); } catch (e) { return ''; } };

  // ---------- anotar ----------
  let prev = LSg('bit_prev') || '', cola = Promise.resolve();
  const usuario = () => (typeof SESION !== 'undefined' && SESION && SESION.nombre) || 'sistema';
  async function escribe(e) {
    const ts = Date.now(), id = 'bit_' + ts + '_' + Math.random().toString(36).slice(2, 7);
    const fotos = e.fotosRaw ? await Promise.all(e.fotosRaw.map(async ([r, v]) => ({ r, h: await sha(v) }))) : (e.fotos || []);
    const o = { id, ts, usuario: usuario(), equipo: EQ, accion: e.accion, store: e.store, regId: e.ref ? e.ref.id : (e.regId || ''), resumen: e.resumen || '', cambios: e.cambios || [], fotos, antes: e.antes || null, prev };
    o.hash = await sha(JSON.stringify([o.id, o.ts, o.usuario, o.equipo, o.accion, o.store, o.regId, o.resumen, o.cambios, o.fotos, o.antes, o.prev]));
    await window.dbPut('bitacora', o); prev = o.hash; LSs('bit_prev', prev);
  }
  const anota = e => { cola = cola.then(() => escribe(e)).catch(err => console.error('bitácora', err)); return cola; };

  function prepara(store, obj, ant) {
    if (!ant) { const f = fotosDe(obj); return { accion: 'crear', store, ref: obj, resumen: resumen(store, obj), fotosRaw: f.length ? f : null }; }
    const a = lig(ant), b = lig(obj), ca = [];
    new Set([...Object.keys(a), ...Object.keys(b)]).forEach(k => { if (RUIDO.has(k)) return; if (JSON.stringify(a[k]) !== JSON.stringify(b[k])) ca.push({ c: k, a: corto(a[k]), d: corto(b[k]) }); });
    if (!ca.length) return null;
    const f = fotosDe(obj), fa = new Set(fotosDe(ant).map(x => x[1]));
    return { accion: 'editar', store, ref: obj, resumen: resumen(store, obj), cambios: ca.slice(0, 40), fotosRaw: f.filter(x => !fa.has(x[1])).length ? f.filter(x => !fa.has(x[1])) : null };
  }
  const _put = window.dbPut, _many = window.dbPutMany, _del = window.dbDel, _clear = window.dbClear;
  window.dbPut = async function (store, obj) {
    if (SKIP.has(store) || !obj) return _put(store, obj);
    let info = null; try { const ant = obj.id ? DATA[store].find(x => x.id === obj.id) : null; info = prepara(store, obj, ant); } catch (e) { }
    const r = await _put(store, obj); if (info) anota(info); return r;
  };
  window.dbPutMany = async function (store, objs) {
    if (SKIP.has(store) || !objs || !objs.length) return _many(store, objs);
    let items = null;
    if (objs.length <= 300) { try { const m = new Map(DATA[store].map(x => [x.id, x])); items = objs.map(o => prepara(store, o, o.id ? m.get(o.id) : null)).filter(Boolean); } catch (e) { items = null; } }
    const r = await _many(store, objs);
    if (items && items.length <= 30) items.forEach(anota);
    else if (items === null || items.length) anota({ accion: 'importar', store, resumen: (items ? items.length : objs.length) + ' registros' + (items ? ' (' + items.filter(i => i.accion === 'crear').length + ' nuevos, ' + items.filter(i => i.accion === 'editar').length + ' modificados)' : '') });
    return r;
  };
  window.dbDel = async function (store, id) {
    if (SKIP.has(store)) return _del(store, id);
    const ant = DATA[store].find(x => x.id === id), r = await _del(store, id);
    if (ant) { let a = null; try { a = lig(ant); if (JSON.stringify(a).length > 20000) a = { nota: 'registro muy grande', resumen: resumen(store, ant) }; } catch (e) { } anota({ accion: 'borrar', store, regId: id, resumen: resumen(store, ant), antes: a }); }
    return r;
  };
  window.dbClear = async function (store) {
    if (SKIP.has(store)) return _clear(store);
    const n = DATA[store].length, r = await _clear(store); if (n) anota({ accion: 'vaciar', store, resumen: n + ' registros eliminados' }); return r;
  };

  // ---------- verificación de la cadena ----------
  async function verificar(prog) {
    const L = DATA.bitacora.slice().sort((a, b) => a.ts - b.ts), por = {}, rotos = [], salto = [];
    L.forEach(e => (por[e.equipo] = por[e.equipo] || []).push(e));
    let n = 0;
    for (const eq of Object.keys(por)) {
      let ant = null;
      for (const e of por[eq]) {
        const h = await sha(JSON.stringify([e.id, e.ts, e.usuario, e.equipo, e.accion, e.store, e.regId, e.resumen, e.cambios, e.fotos, e.antes, e.prev]));
        if (h !== e.hash) rotos.push({ e, motivo: 'El contenido de la anotación fue modificado' });
        else if (ant && e.prev !== ant.hash) salto.push({ e, motivo: 'Falta una anotación anterior de este equipo (borrada o aún sin sincronizar)' });
        ant = e; if (prog && ++n % 200 === 0) prog(n, L.length);
      }
    }
    return { total: L.length, equipos: Object.keys(por).length, rotos, salto };
  }

  // ---------- huellas de fotos ----------
  const STORES_FOTO = ['rondines', 'accesos', 'incidencias'];
  function indiceHuellas() {
    const m = new Map();
    DATA.bitacora.slice().sort((a, b) => a.ts - b.ts).forEach(e => (e.fotos || []).forEach(f => m.set(e.store + '|' + (f.i || e.regId) + '|' + f.r, f.h)));
    return m;
  }
  async function revisarFotos(prog) {
    const idx = indiceHuellas(), res = { ok: 0, modificadas: [], sinHuella: [], remotas: 0, total: 0 };
    const regs = []; STORES_FOTO.forEach(s => DATA[s].forEach(r => regs.push([s, r])));
    let n = 0;
    for (const [s, r] of regs) {
      for (const [p, v] of fotosDe(r)) {
        res.total++; const k = s + '|' + r.id + '|' + p, h = await sha(v), g = idx.get(k);
        if (!g) res.sinHuella.push({ s, r, p, h }); else if (g === h) res.ok++; else res.modificadas.push({ s, r, p, h, g });
      }
      if (prog && ++n % 40 === 0) { prog(n, regs.length); await new Promise(z => setTimeout(z, 0)); }
    }
    let rem = 0; regs.forEach(([s, r]) => JSON.stringify(r, (k, v) => { if (typeof v === 'string' && (v.startsWith('nube:') || v === 'data:omitido')) rem++; return v; })); res.remotas = rem;
    return res;
  }
  async function sellar(sin, prog) {
    const por = new Map(); sin.forEach(x => { const k = x.s + '|' + x.r.id; if (!por.has(k)) por.set(k, { s: x.s, id: x.r.id, f: [] }); por.get(k).f.push({ r: x.p, h: x.h }); });
    const L = [...por.values()]; let n = 0;
    for (const s of STORES_FOTO) {
      const de = L.filter(g => g.s === s);
      for (let i = 0; i < de.length; i += 20) {
        const lote = de.slice(i, i + 20), fotos = []; lote.forEach(g => g.f.forEach(f => fotos.push({ i: g.id, r: f.r, h: f.h })));
        await anota({ accion: 'sellado', store: s, regId: '(lote de ' + lote.length + ' registros)', resumen: fotos.length + ' fotos selladas', fotos });
        n += lote.length; if (prog) prog(n, L.length); await new Promise(z => setTimeout(z, 0));
      }
    }
    return L.length;
  }

  // ---------- calidad del dato ----------
  const vacio = v => v == null || String(v).trim() === '' || String(v) === 'None';
  function calidad() {
    const ahora = Date.now(), I = [];
    const add = (area, titulo, universo, casos, nota) => I.push({ area, titulo, universo, casos, nota: nota || '' });
    const A = V.accesos(), R = V.rondines(), N = V.incidencias();
    const ac = a => ({ f: a.horaIngreso, campo: a.campo, quien: a.nombre, det: [a.motivoVisita, a.empresaProcedencia].filter(Boolean).join(' · ') });
    add('Control de acceso', 'Entradas sin hora de salida (más de 18 h)', A.length, A.filter(a => vacio(a.horaSalida) && ahora - Number(a.horaIngreso) > 18 * 36e5).map(ac), 'El visitante o vehículo pudo salir sin registrarse; no se puede saber quién está dentro.');
    add('Control de acceso', 'Entradas sin foto de identificación', A.length, A.filter(a => vacio(a.fotoID)).map(ac), 'Sin foto no hay prueba de a quién se dejó entrar.');
    add('Control de acceso', 'Motivo de visita «Otro» (poco específico)', A.length, A.filter(a => /^otro$/i.test(a.motivoVisita || '')).map(ac), 'Con «Otro» no se puede analizar por qué entra la gente.');
    add('Control de acceso', 'Entradas sin guardia que las confirme', A.length, A.filter(a => vacio(a.guardiaConfirma)).map(ac));
    add('Control de acceso', 'Entradas capturadas después (retroactivas)', A.length, A.filter(a => a.registroRetroactivo).map(ac), 'Se permiten, pero deben ser pocas y justificadas.');
    const rd = r => ({ f: r.inicio, campo: r.area, quien: r.guardia, det: r.turno || '' }), gps = r => (r.ruta || []).filter(p => p.lat != null).length;
    const RF = R.filter(r => r.fin);
    add('Rondines', 'Rondines con muy pocos puntos GPS (menos de 10)', RF.length, RF.filter(r => gps(r) < 10).map(r => Object.assign(rd(r), { det: gps(r) + ' puntos GPS' })), 'La ruta no se puede comprobar.');
    add('Rondines', 'Rondines con duración sospechosa (menos de 3 min o más de 6 h)', RF.length, RF.filter(r => { const m = (r.fin - r.inicio) / 6e4; return m < 3 || m > 360; }).map(r => Object.assign(rd(r), { det: Math.round((r.fin - r.inicio) / 6e4) + ' min' })));
    add('Rondines', 'Rondines sin ningún punto de control marcado', RF.length, RF.filter(r => (r.checkpoints || []).length && !(r.checkpoints || []).some(c => c.marcado)).map(rd));
    const cps = RF.flatMap(r => (r.checkpoints || []).filter(c => c.marcado).map(c => [r, c]));
    add('Rondines', 'Puntos de control marcados sin foto', cps.length, cps.filter(([, c]) => vacio(c.foto)).map(([r, c]) => Object.assign(rd(r), { f: c.ts || r.inicio, det: c.nombre || '' })), 'Sin foto el punto solo se apoya en el GPS.');
    const nd = i => ({ f: i.fecha, campo: i.campo, quien: i.por || '', det: i.problema || '' }), nl = N.filter(i => i.origen !== 'legado');
    add('Incidencias', 'Descripción muy corta (menos de 25 caracteres)', N.length, N.filter(i => String(i.descripcion || '').trim().length < 25).map(nd));
    add('Incidencias', 'Sin acción registrada', N.length, N.filter(i => vacio(i.accion)).map(nd), 'No se sabe qué se hizo.');
    add('Incidencias', 'Sin hora de reporte o de llegada', nl.length, nl.filter(i => vacio(i.horaRep) || vacio(i.horaLleg)).map(nd), 'Sin estas horas no se puede medir el tiempo de respuesta.');
    add('Incidencias', 'Sin foto o evidencia (solo incidencias nuevas)', nl.length, nl.filter(i => !(i.fotos || []).length).map(nd));
    add('Incidencias', 'En proceso por más de 15 días', N.length, N.filter(i => i.estatus === 'En proceso' && ahora - i.fecha > 15 * 864e5).map(nd), 'Hallazgos abiertos sin cerrar.');
    add('Incidencias', 'Campo sin identificar («Sin campo» u «Otros»)', N.length, N.filter(i => /^(sin campo|otros)$/i.test(normCampo(i.campo))).map(nd));
    return I;
  }
  const sev = p => p < 2 ? ['Bien', 'ok'] : p < 10 ? ['Revisar', 'warn'] : ['Atender', 'mal'];

  // ---------- pantallas ----------
  const accTxt = { crear: 'Alta', editar: 'Edición', borrar: 'Borrado', vaciar: 'Vaciado', importar: 'Importación', sellado: 'Sellado de fotos' };
  registrarVista({
    id: 'bitacora', titulo: 'Bitácora y evidencia', icono: '🧾', grupo: 'Sistema', sinFiltros: true, soloAdmin: true, render(el) {
      const L = DATA.bitacora.slice().sort((a, b) => b.ts - a.ts), st = {}; L.forEach(e => st[e.store] = (st[e.store] || 0) + 1);
      el.innerHTML = '<div class="kpis">' + kpi(L.length, 'Anotaciones en la bitácora', '', L.length ? 'desde ' + fmtFH(L[L.length - 1].ts) : 'aún sin cambios') + kpi(L.filter(e => e.accion === 'borrar' || e.accion === 'vaciar').length, 'Borrados y vaciados', '', 'cada uno guarda el registro anterior') + kpi(L.filter(e => e.accion === 'editar').length, 'Ediciones') + kpi(new Set(L.map(e => e.equipo)).size, 'Equipos que anotan', '', 'cada equipo lleva su propia cadena') + '</div>' +
        card('Comprobar que nada se alteró', '<p class="nota">Cada anotación lleva una huella que depende de la anterior. Si alguien modifica o borra una anotación vieja, la comprobación lo detecta. También se comprueban las fotos: la huella guardada contra la foto actual.</p><div class="barra-acc"><button class="btn" id="btVer">Comprobar la bitácora</button> <button class="btn sec" id="btFot">Comprobar las fotos</button> <button class="btn sec" id="btCsv">Descargar la bitácora (CSV)</button></div><div id="btRes" class="nota" style="margin-top:10px"></div>') +
        card('Últimos cambios', '<div class="barra-acc"><select id="btF"><option value="">Todas las acciones</option>' + Object.keys(accTxt).map(k => `<option value="${k}">${accTxt[k]}</option>`).join('') + '</select> <select id="btS"><option value="">Todos los módulos</option>' + Object.keys(st).map(k => `<option>${esc(k)}</option>`).join('') + '</select></div><div id="btTab"></div>');
      // une los sellados seguidos del mismo equipo en una sola fila para que la lista sea legible
      const agrupa = rows => { const o = []; rows.forEach(e => { const u = o[o.length - 1]; if (e.accion === 'sellado' && u && u.accion === 'sellado' && u.usuario === e.usuario && u.equipo === e.equipo && u._min - e.ts < 6e5) { u._g.push(e); u._min = e.ts; } else o.push(e.accion === 'sellado' ? Object.assign({}, e, { _g: [e], _min: e.ts }) : e); }); return o.map(e => { if (!e._g || e._g.length < 2) return e; const nf = e._g.reduce((a, x) => a + (x.fotos || []).length, 0), ms = [...new Set(e._g.map(x => x.store))].join(', '); return Object.assign({}, e, { store: ms, resumen: nf + ' fotos selladas (' + e._g.length + ' lotes)', fotos: e._g.flatMap(x => x.fotos || []) }); }); };
      const pinta = () => {
        const f = $('#btF', el).value, s = $('#btS', el).value, rows = agrupa(L.filter(e => (!f || e.accion === f) && (!s || e.store === s))).slice(0, 300);
        $('#btTab', el).innerHTML = tabla([{ t: 'Fecha', f: e => fmtFH(e.ts) }, { t: 'Quién', f: e => e.usuario }, { t: 'Acción', h: 1, f: e => pill(accTxt[e.accion] || e.accion, e.accion === 'borrar' || e.accion === 'vaciar' ? 'mal' : e.accion === 'editar' ? 'warn' : 'ok') }, { t: 'Módulo', f: e => e.store }, { t: 'Registro', f: e => e.resumen }, { t: 'Qué cambió', f: e => e.accion === 'sellado' ? 'Huellas guardadas para comprobar que las fotos no se modifiquen' : (e.cambios || []).slice(0, 3).map(c => c.c + ': «' + c.a + '» → «' + c.d + '»').join(' | ') + ((e.fotos || []).length ? ' · ' + e.fotos.length + ' foto(s) con huella' : '') }], rows, { click: 1, max: 300 });
        $$('#btTab tr.click', el).forEach(tr => tr.onclick = () => {
          const e = rows[+tr.dataset.i], cb = e.cambios || [];
          dialogo('Detalle de la anotación', '<div class="kpis" style="margin-bottom:8px">' + [['Fecha', fmtFH(e.ts)], ['Quién', e.usuario], ['Acción', accTxt[e.accion] || e.accion], ['Módulo', e.store]].map(([a, b]) => `<div><div class="nota">${a}</div><b>${esc(b)}</b></div>`).join('') + '</div>' +
            `<p><b>${esc(e.resumen || '')}</b></p>` +
            (cb.length ? tabla([{ t: 'Campo', f: c => c.c }, { t: 'Antes', f: c => c.a }, { t: 'Después', f: c => c.d }], cb, { wrap: 1 }) : '') +
            (e.antes ? '<p class="nota">Así estaba el registro antes de borrarse:</p><pre style="white-space:pre-wrap;font-size:12px">' + esc(JSON.stringify(e.antes, null, 2)) + '</pre>' : '') +
            ((e.fotos || []).length ? `<p class="nota">${e.fotos.length} foto(s) con huella SHA-256 guardada.</p>` : '') +
            '<details><summary class="nota" style="cursor:pointer">Ver datos técnicos (huellas y cadena)</summary><pre style="white-space:pre-wrap;word-break:break-all;font-size:11px">' + esc(JSON.stringify(e._g ? e._g.map(x => ({ id: x.id, hash: x.hash, prev: x.prev, fotos: x.fotos })) : e, null, 2)) + '</pre></details>').querySelector('.modal').classList.add('ancho');
        });
      };
      $('#btF', el).onchange = pinta; $('#btS', el).onchange = pinta; pinta();
      $('#btCsv', el).onclick = () => { const q = v => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"'; descargar('Bitacora_' + isoDia(Date.now()) + '.csv', '﻿' + ['Fecha,Quién,Equipo,Acción,Módulo,Registro,Qué cambió,Fotos con huella,Huella'].concat(L.map(e => [fmtFH(e.ts), e.usuario, e.equipo, accTxt[e.accion] || e.accion, e.store, e.resumen, (e.cambios || []).map(c => c.c + ': ' + c.a + ' -> ' + c.d).join(' | '), (e.fotos || []).length, e.hash].map(q).join(','))).join('\n'), 'text/csv;charset=utf-8'); };
      $('#btVer', el).onclick = async () => {
        const o = $('#btRes', el); o.textContent = 'Comprobando…'; const r = await verificar((n, t) => { o.textContent = 'Comprobando ' + n + ' de ' + t + '…'; });
        o.innerHTML = (!r.rotos.length && !r.salto.length ? '<b style="color:#6fe3a0">✔ La bitácora está íntegra:</b> ' + r.total + ' anotaciones de ' + r.equipos + ' equipo(s), sin alteraciones.' : '<b style="color:#ffb4a8">⚠ Se encontraron problemas:</b> ' + r.rotos.length + ' anotación(es) alterada(s) y ' + r.salto.length + ' con anotaciones faltantes.<ul>' + r.rotos.concat(r.salto).slice(0, 15).map(x => '<li>' + esc(fmtFH(x.e.ts) + ' · ' + x.e.usuario + ' · ' + x.e.resumen + ' — ' + x.motivo) + '</li>').join('') + '</ul>');
      };
      $('#btFot', el).onclick = async () => {
        const o = $('#btRes', el); o.textContent = 'Calculando huellas de las fotos…'; const r = await revisarFotos((n, t) => { o.textContent = 'Revisando fotos: registro ' + n + ' de ' + t + '…'; });
        o.innerHTML = `<b>${r.total}</b> fotos en este equipo: <b style="color:#6fe3a0">${r.ok} íntegras</b>, <b style="color:${r.modificadas.length ? '#ffb4a8' : 'inherit'}">${r.modificadas.length} modificadas</b>, <b>${r.sinHuella.length}</b> sin huella todavía` + (r.remotas ? `, ${r.remotas} aún no descargadas de la nube (no se pueden comprobar aquí)` : '') + '.' +
          (r.modificadas.length ? '<ul>' + r.modificadas.slice(0, 10).map(x => '<li>' + esc(x.s + ' · ' + resumen(x.s, x.r) + ' · ' + x.p) + '</li>').join('') + '</ul><p class="nota">Una foto «modificada» es una cuya huella ya no coincide con la que se guardó cuando llegó al ERP.</p>' : '') +
          (r.sinHuella.length ? '<div class="barra-acc" style="margin-top:8px"><button class="btn" id="btSel">Sellar ' + r.sinHuella.length + ' fotos ahora</button></div><p class="nota">Sellar guarda la huella de cada foto con la fecha de hoy. A partir de ahí cualquier cambio se detecta; no prueba cómo estaba la foto antes de hoy.</p>' : '');
        const b = $('#btSel', el); if (b) b.onclick = async () => { b.disabled = true; await sellar(r.sinHuella, (n, t) => { o.textContent = 'Sellando: ' + n + ' de ' + t + ' registros…'; }); o.innerHTML = '<b style="color:#6fe3a0">✔ Fotos selladas.</b> Ya quedó la huella de ' + r.sinHuella.length + ' fotos en la bitácora.'; };
      };
    }
  });

  registrarVista({
    id: 'calidad', titulo: 'Calidad del dato', icono: '🔎', grupo: 'Sistema', render(el) {
      const I = calidad(), tot = I.reduce((a, x) => a + x.universo, 0), mal = I.reduce((a, x) => a + x.casos.length, 0), glob = tot ? Math.round((1 - mal / tot) * 1000) / 10 : 100;
      const filas = I.map((x, j) => Object.assign({ j }, x, { p: x.universo ? Math.round(x.casos.length / x.universo * 1000) / 10 : 0 }));
      el.innerHTML = '<div class="kpis">' + kpi(glob + ' %', 'Verificaciones sin problema', glob >= 95 ? 'ok' : glob >= 85 ? 'warn' : 'mal', mal + ' hallazgos en ' + tot + ' revisiones') + kpi(filas.filter(x => sev(x.p)[1] === 'mal').length, 'Indicadores a atender', '', 'con 10 % o más de casos') + kpi(filas.filter(x => sev(x.p)[1] === 'warn').length, 'Indicadores por revisar', '', 'entre 2 % y 10 %') + '</div>' +
        card('Qué tan completo y creíble es el registro', '<p class="nota">Se calcula con el periodo y campo elegidos arriba. Toque una fila para ver los casos concretos y corregirlos en origen. Un registro incompleto no se puede defender en una auditoría.</p>' +
          tabla([{ t: 'Módulo', f: x => x.area }, { t: 'Qué se revisa', f: x => x.titulo }, { t: 'Casos', f: x => x.casos.length + ' de ' + x.universo }, { t: '%', f: x => x.p + ' %' }, { t: 'Estado', h: 1, f: x => pill(sev(x.p)[0], sev(x.p)[1]) }, { t: 'Por qué importa', f: x => x.nota }], filas, { click: 1, wrap: 1 }));
      $$('tr.click', el).forEach(tr => tr.onclick = () => { const x = filas[+tr.dataset.i]; dialogo(x.titulo + ' (' + x.casos.length + ')', tabla([{ t: 'Fecha', f: c => fmtFH(c.f) }, { t: 'Campo', f: c => c.campo || '' }, { t: 'Persona / guardia', f: c => c.quien || '' }, { t: 'Detalle', f: c => c.det || '' }], x.casos.slice().sort((a, b) => b.f - a.f), { max: 200 })).querySelector('.modal').classList.add('ancho'); });
    }
  });
  window.BITACORA = { verificar, revisarFotos, sellar, calidad, anota };
})();
